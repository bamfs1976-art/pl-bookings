# Should a player's price use his card history from before this season? (tested 20 December 2026)

Prompted by StatsHub and bet365 on 20 Dec 2026: bookmakers priced Florentino at 35%
and Yates at 27%, on long records (16 and 15 bookings in their last 50 starts). The
desk had them at 8% and 10%: no yellows yet this season, so their rate sat near the
position average.

## Method

`python3 -I research/form-history/test.py <folder>` on ten Premier League seasons,
2016-17 to 2025-26 (vaastav/Fantasy-Premier-League: `gws/merged_gw.csv` saved as
`<season>.csv` and `players_raw.csv` as `raw_<season>.csv`; FPL's `code` links a player
across seasons). Walked forward match by match. Every model forecasts a yellow-card
rate per 90 from games before the match, times minutes played; scored by Poisson
log-likelihood. Settings chosen on 2017-18 to 2020-21, judged unchanged on 2021-22 to
2025-26 (56,000+ appearances).

- A, the desk: this season's yellows pulled to the position mean with K = 6 games.
- B: pulled towards the player's own last-season rate instead.
- C: his last N Premier League appearances across seasons, pulled to the position mean.

## Result

| Unseen season | B v desk | C v desk | C v best this-season-only (K=35) |
|---|---|---|---|
| 2021-22 | +52 | +79 | +20 |
| 2022-23 | +89 | +98 | +30 |
| 2023-24 | +86 | +94 | +32 |
| 2024-25 | +94 | +103 | +43 |
| 2025-26 | +71 | +79 | +25 |
| Total | +391 | +453 | +150 |

- Two findings. First, the desk pulls too weakly: this season alone with K = 35 instead
  of 6 already gains about +300 (K = 15: +258). Second, history adds on top of that:
  C, the last 76 appearances pulled to the position mean with K = 15, beats the best
  this-season-only setting in every unseen season (+150 in total).
- C's forecasts still run a little wide at the extremes (lowest fifth 0.018 a game
  against 0.046 actual, highest 0.237 against 0.215), mostly short substitute cameos.

## Verdict

Passes. Not yet in the desk: it needs each player's last 76 league appearances
(yellows and minutes), which the FPL per-match history (`data/harvest_history.py`)
can supply. Players new to the league fall back to the position average.
