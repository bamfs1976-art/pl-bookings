# Bzzoiro API probe (10 December 2026)

Key: `BZZOIRO_API_KEY` is a GitHub Actions secret, and a network secret on the
cloud environment for `sports.bzzoiro.com` (header `Authorization: Token ...`).
Free plan: 7,500 requests a day. Base URL `https://sports.bzzoiro.com/api/v2/`.
Licence: derived outputs fine, no raw redistribution.

League ids: Premier League 1, Championship 12, La Liga 3, Serie A 4, Champions League 7.

## (a) Referee history, La Liga and Serie A

| League | Seasons with a referee on every finished match |
|---|---|
| La Liga | 2024/25, 2025/26, 2026/27 so far (2023/24: 39 of 380, earlier: none) |
| Serie A | 2024/25, 2025/26, 2026/27 so far (2023/24: 30 of 380, earlier: none) |

Enough for a small version of the PL referee test: factor from 2024/25, tested
on 2025/26 (one full unseen season per league). Join to our football-data
cards by date and teams. `referees/{id}/matches/` and `events/?league_id=&season_id=`
carry `referee_id`.

## (b) Bookings counts against ours

Compared yellow cards per side on finished matches, November to 8 December:
LL 25 agree / 11 differ, SA 25 / 3, PL 12 / 5 (matches joined on kick-off time).
Bzzoiro was never lower than us. Checked Real Madrid v Alaves (28 Nov): Bzzoiro
lists 8 cards, and so does OUR card-by-card record (`laliga_cardevents.js`).
The gap is in our per-match team totals (`*_fxstats.js`, `yc`), not in Bzzoiro.

Our own two files against each other (fxstats `yc` v cardevents Y + Y2):

| League | Team-matches | Agree | Team total lower | Yellows missing | Higher |
|---|---|---|---|---|---|
| PL | 256 | 225 | 27 | 28 | 4 |
| EFLC | 424 | 384 | 30 | 32 | 10 |
| LL | 284 | 251 | 25 | 26 | 8 |
| SA | 246 | 234 | 10 | 10 | 2 |

Part of the gap is cards to managers (in cardevents, not in team stats, and
usually not counted by bookmakers). The rest looks like late cards the team
statistics feed missed (Bernardo Silva, 90+6). `fxstats.yc` feeds card
magnets (`drawTable`). Not fixed.

## (c) Predicted line-ups

`events/{id}/lineups/` gives `lineup_status: "predicted"` (beta) with a
formation, a confidence and an `ai_score` per player, a few days out. Not yet
measured against real XIs: needs collecting predictions before kick-off and
comparing after, over a few rounds.

## (d) Corners odds

`odds/?event_id=&market=total_corners` gives a consensus over/under price on
lines 7.5 to 11.5, from 2 or 3 bookmakers (Man City v Chelsea, 12 Dec: 9.5
over 1.647, 10.5 over 2.073). Per-bookmaker prices need a paid plan. No card
markets in the feed. Enough for the corners site to show "our chance v the
market's" on each line.
