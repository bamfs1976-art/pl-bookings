#!/usr/bin/env python3
"""Stay awake and fetch team sheets in the hour before each kick-off.

WHY THIS EXISTS. lineups.yml asked GitHub for 39 runs a day and got one to
four. In December 2026 only 7 of 173 finished matches had a run in the hour
before kick-off, which is the only hour a team sheet is any use. No choice of
cron fixes that, because GitHub drops or delays scheduled runs by hours. So
one run now STAYS AWAKE and does its own timekeeping: any start in the five
and a half hours before a match is good enough. Replayed over December's real
start times, that covers 171 of the 173.

WHAT IT DOES. Sleeps until a match is an hour away, asks the feed every ten
minutes until the sheet is in, looks once more shortly before kick-off for a
late change, and returns when there is something worth publishing.
The workflow checks, commits and pushes, then calls it again.

WHY IT WAITS BEFORE PUBLISHING. Every release costs 15 Netlify credits. So a
sheet is held for matches kicking off up to half an hour after it, but goes on
the first look inside the last half hour before its own kick-off. A run that finds nothing new
publishes nothing.

    python3 data/watch_lineups.py --until 2026-12-29T23:30:00Z

Exit 0: data/lineups.js has been rewritten, publish it and call again.
Exit 10: finished, nothing left to watch.
"""
import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

DATA = Path(__file__).resolve().parent
sys.path.insert(0, str(DATA))
import harvest_apifootball as H  # noqa: E402
import leagues  # noqa: E402

LEAGUES = ["PL", "EFLC", "LL", "SA"]
WINDOW = dt.timedelta(hours=1)        # sheets publish about an hour before
PLAYED = dt.timedelta(hours=2)        # keep a sheet while its match is on
GROUP = dt.timedelta(minutes=30)      # hold for kick-offs this close behind
DEADLINE = dt.timedelta(minutes=30)   # but never hold later than this
RECHECK = (dt.timedelta(minutes=10), dt.timedelta(minutes=20))  # the late-change look
POLL = 600                            # seconds between looks in the window
LONGEST_NAP = 1800                    # wake to re-read moved kick-offs
FINISHED = 10


def due(kickoffs, now, have=()):
    """Matches to ask about now, soonest first: in their last hour, and either
    without a sheet or due their one late-change look. Asking about every match
    every time would put a peak day over the API budget's ceiling."""
    def wanted(f, k):
        return now < k <= now + WINDOW and (
            f not in have or RECHECK[0] < k - now <= RECHECK[1])
    return sorted((f for f, k in kickoffs.items() if wanted(f, k)),
                  key=lambda f: (kickoffs[f], f))


def ready(kickoffs, released, held, now):
    """Whether what is held is worth a release now."""
    new = [f for f, s in held.items()
           if f in kickoffs and kickoffs[f] > now and released.get(f) != s]
    if not new:
        return False
    first = min(kickoffs[f] for f in new)
    if first - now <= DEADLINE:
        return True
    group = [f for f, k in kickoffs.items() if now < k <= first + GROUP]
    return all(f in held for f in group)


def merge(kickoffs, released, held, now):
    """The sheets the file should hold: the newest of each, for matches still
    to come or being played."""
    both = {**released, **held}
    return {f: s for f, s in both.items()
            if f in kickoffs and now - PLAYED <= kickoffs[f]}


def nap(kickoffs, now, end):
    """Seconds to sleep before the next look, or None when finished."""
    ahead = [k for k in kickoffs.values() if k > now and k - WINDOW < end]
    if now >= end or not ahead:
        return None
    opens = (min(ahead) - WINDOW - now).total_seconds()
    wait = POLL if opens <= 0 else min(opens, LONGEST_NAP)
    return min(wait, (end - now).total_seconds())


def watch(end, *, kickoffs, fetch, released, write, sleep, now):
    """Look and sleep until there is a release (True) or no more to do (False)."""
    held = {}
    while True:
        ko, out = kickoffs(), released()
        ids = due(ko, now(), {**out, **held})
        if ids:
            try:
                held.update(fetch(ids))
            except (Exception, SystemExit) as e:  # noqa: BLE001
                # One failed look is not the end of the evening. The harvester
                # exits on a refusal, so SystemExit is caught here too.
                print(f"::warning::team sheet look failed, trying again: {e}", flush=True)
        # Checked on every wake, not only after a look: a held sheet can reach
        # its deadline while nothing needs asking about.
        if ready(ko, out, held, now()):
            write(merge(ko, out, held, now()))
            return True
        wait = nap(ko, now(), end)
        if wait is None:
            return False
        print(f"{now():%H:%M} UTC: asked about {len(ids)} match(es), "
              f"{sum(f in held for f in ids)} with sheets. "
              f"Next look in {wait / 60:.0f} min", flush=True)
        sleep(wait)


def read_kickoffs(codes=LEAGUES):
    """Kick-off time by fixture id, from the committed fixture files."""
    out = {}
    for code in codes:
        path = DATA / H.FIXTURE_FILES[code][1]
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            m = re.search(r'\bid:(\d+).*?\bd:"([^"]+)".*?\bst:"([^"]*)"', line)
            if not m or m.group(3) in H.FINISHED or m.group(3) in ("PST", "CANC", "TBD"):
                continue
            when = dt.datetime.fromisoformat(m.group(2))
            out[m.group(1)] = when if when.tzinfo else when.replace(tzinfo=dt.timezone.utc)
    return out


def read_sheets(path=None):
    """The published sheets, read back from the file emit_lineups writes."""
    path = path or DATA / "lineups.js"
    out = {}
    if not path.exists():
        return out
    string = r'"(?:[^"\\]|\\.)*"'
    names = rf'\[(?:{string}(?:, )?)*\]'
    for line in path.read_text(encoding="utf-8").splitlines():
        row = re.match(r'  "(\d+)":\{(.*)\},$', line)
        if row:
            out[row.group(1)] = {
                json.loads(c): {"start": json.loads(a), "sub": json.loads(b)}
                for c, a, b in re.findall(
                    rf'({string}):\{{start:({names}),sub:({names})\}}', row.group(2))}
    return out


def pull():
    """Take the latest fixture times. A failed pull keeps what is on disk."""
    got = subprocess.run(["git", "pull", "--ff-only", "-q"], cwd=DATA.parent,
                         capture_output=True, text=True)
    if got.returncode:
        print(f"::warning::could not refresh fixtures: {got.stderr.strip()[:200]}", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--until", required=True, help="UTC time to stop, ISO 8601")
    args = ap.parse_args()
    end = dt.datetime.fromisoformat(args.until.replace("Z", "+00:00"))
    key = os.environ.get("API_FOOTBALL_KEY", "").strip().strip('"').strip("'")
    if not key:
        sys.exit("ERROR: API_FOOTBALL_KEY is not set, so no team sheet can be fetched.")
    host = H.env_or("API_FOOTBALL_HOST", H.DEFAULT_HOST)

    def kickoffs():
        pull()
        return read_kickoffs()

    def fetch(ids):
        got = {}
        for code in LEAGUES:
            mine = read_kickoffs([code])
            wanted = [i for i in ids if i in mine]
            if wanted:
                got.update(H.harvest_lineups(host, key, leagues.get(code), wanted))
        return got

    found = watch(end, kickoffs=kickoffs, fetch=fetch, released=read_sheets,
                  write=lambda s: H.emit_lineups(
                      s, dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")),
                  sleep=time.sleep, now=lambda: dt.datetime.now(dt.timezone.utc))
    if not found:
        print("Nothing left to watch.")
        sys.exit(FINISHED)


if __name__ == "__main__":
    main()
