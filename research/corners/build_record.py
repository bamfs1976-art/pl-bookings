#!/usr/bin/env python3
"""Build research/corners/record.json: 8 seasons (2018/19-2025/26) of the
Premier League, La Liga and Serie A, one row per match with corners and goals.

Source: football-data.co.uk via the DataHub mirror
(github.com/datasets/football-datasets), PDDL, the same source and licence as
tests/magnet_record.json. Committed so the backtest runs offline.

    python3 research/corners/build_record.py
"""
import csv, io, json, urllib.request
from pathlib import Path

BASE = "https://raw.githubusercontent.com/datasets/football-datasets/main/datasets/"
LEAGUES = {"PL": "premier-league", "LL": "la-liga", "SA": "serie-a"}
SEASONS = ["1819", "1920", "2021", "2122", "2223", "2324", "2425", "2526"]

out = {"source": "football-data.co.uk via the DataHub mirror (PDDL)",
       "columns": ["d", "h", "a", "hc", "ac", "hg", "ag"], "seasons": []}
for code, slug in LEAGUES.items():
    for s in SEASONS:
        raw = urllib.request.urlopen(f"{BASE}{slug}/season-{s}.csv", timeout=30).read().decode("utf-8")
        rows = [[r["Date"], r["HomeTeam"], r["AwayTeam"], int(r["HC"]), int(r["AC"]), int(r["FTHG"]), int(r["FTAG"])]
                for r in csv.DictReader(io.StringIO(raw)) if r.get("HC") not in (None, "")]
        out["seasons"].append({"league": code, "season": f"20{s[:2]}/{s[2:]}", "matches": rows})
        print(code, s, len(rows))
Path(__file__).with_name("record.json").write_text(json.dumps(out) + "\n")
