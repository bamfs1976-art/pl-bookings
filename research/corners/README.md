# Corners: research for a sister site

Status on 9 December 2026: **backtest done, site not started.** The owner chose a
separate sister site (not part of Bookings Desk), stats-first.

Update, 29 December 2026: the site was built as Corners Desk and is now moving into
this app. The model is in `assets/corners.js`, and `tests/test-corners.mjs` checks it
reproduces the backtest figures in `result.json`. The sections below are the
record of 9 December.

## What the backtest found

`python3 research/corners/backtest.py` (record: `record.json`, built by `build_record.py`, PDDL source; add `--write` to refresh `result.json`)

- Model: each side's expected corners = league home/away corners a game × own corners won × opponent's corners conceded, shrunk towards the league (K≈30 games); totals scored with a negative binomial (r=60).
- Unseen 2023/24–2025/26 (2,967 matches): beats the league-average baseline in all three leagues, modestly. Brier on the 8.5–11.5 lines 0.2281 → 0.2255 (~1.1%). PL is the weakest of the three.
- Calibration good (45% said → 46.5% happened); slightly too spread (8.6 → 8.9 actual at the low end, 11.0 → 10.7 at the top).
- "Which side wins more corners": 66.4% right v 60.6% for always-home, naming a side only when the expected gap is at least 0.25 (2,433 matches). An earlier figure of 65.4% had no threshold.
- Team strength adds nothing beyond corners won/conceded.
- This season (2026-27, small samples, from data/*_fxstats.js): LL and SA beat the baseline again; PL (80 matches) and Championship level or slightly worse.

## The agreed plan (owner said "go ahead with your recommendations")

1. **New repository** for the sister site (the owner creates it on GitHub; this session cannot create repos). Suggested name: `corners-desk`.
2. **Stats-first, honest about the small edge**: team corners won/conceded (home/away, last 5), calibrated over/under chances for 8.5–11.5, "which side wins more corners", per match and per club.
3. **Leagues**: Premier League, La Liga, Serie A (Championship later, untested).
4. **Same rules as Bookings Desk**: every number from tested pure functions; this backtest as the first CI guard (it asserts); 18+ framing on every page; no bet slips, affiliate links or accounts; works signed-out on mobile.
5. **Data**: the per-fixture corners the Bookings Desk harvest already writes (`data/*_fxstats.js`, field `corners`) and fixtures (`data/*_fixtures.js`). Reuse the harvest rather than a second API key, or copy the files across in the sister site's workflow.
6. **Later**: a bookmaker corners line to compare against. Bzzoiro's free API lists `total_corners` odds (needs the `BZZOIRO_API_KEY` secret; probe not yet run).

## Not done

- cornerhunter.co.uk was never reviewed: the cloud environment's network blocks it. Screenshots or an allowed-domain change would let a session compare features.
