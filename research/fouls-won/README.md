# Does an XI that wins fouls get its opponents booked? (tested 17 December 2026)

Prompted by Mark O'Haire's player-level "card magnets" (opponents booked for
fouling one player). The desk cannot price that directly: no feed it uses links
a card to the player who was fouled. The nearest testable version: does the
fouls-won rate of a side's starting XI predict its opponents' yellows BEYOND the
team-level card magnet the desks already use?

## Method

`python3 -I research/fouls-won/test.py <folder>` on one Premier League season
from FPL-Core-Insights (github.com/olbauday/FPL-Core-Insights, used with a link
back): per-player match stats (`was_fouled`, `start_min`, minutes) and per-match
yellow cards. Walked forward a day at a time. Each starter's fouls won per 90 is
built only from games BEFORE the match, pulled towards the league with 5 games.
Baseline: the opponent's yellows a game to date x this side's yellows drawn a
game to date (the card-magnet idea). Pass mark: the one card magnets cleared,
opponents of the top third of XIs taking 0.20+ more yellows than of the bottom
third, plus a gain on unseen games (fitted Aug-Dec, judged Jan-May).

Download (per season): `players.csv` and, per gameweek, `playermatchstats.csv`
and `matches.csv` into one folder as `players.csv`, `pms_<gw>.csv`, `m_<gw>.csv`.
2025-26 lives under `By Tournament/Premier League/GW<n>/`; 2024-25 under
`playermatchstats/GW<n>/`, `matches/GW<n>/` and `players/players.csv`.

## Result: does not pass

| Season | Team-matches | Top third minus bottom third | Unseen Jan-May gain |
|---|---|---|---|
| 2025-26 | 611 | +0.21 (middle third lowest; Aug-Dec +0.07, Jan-May +0.33) | +0.9 |
| 2024-25 | 660 | -0.02 | -0.6 |

2025-26 scrapes the pass mark only with an uneven pattern; 2024-25 shows nothing.
Card magnets cleared 0.35 across eight seasons in three leagues. A first,
leaky run on 2025-26 (season-total fouls won, which include the match itself,
and a quarter of starters missing) showed +0.35 and still lost on unseen games.

Decision: not added. The team-level card magnet already carries this signal.
Revisit if a feed ever links a card to the fouled player.
