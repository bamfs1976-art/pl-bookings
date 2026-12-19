# Do players one yellow from a ban get booked less? (tested 18 December 2026)

Prompted by Ben's "one card from missing Christmas" lists. Premier League rule: 5 league
yellows within a club's first 19 league games is a 1-match ban, 10 within 32 is 2 matches.

## Method

`python3 -I research/ban-risk/test.py <folder>` on ten seasons, 2016-17 to 2025-26, of
per-player per-match FPL data from vaastav/Fantasy-Premier-League (`data/<season>/gws/merged_gw.csv`,
saved as `<season>.csv`; used with a link back). Each player's club and the club's match
number come from the fixture and home/away fields.

Expected yellows for an appearance = the player's yellows per 90 in his LATER games that
season with no ban close, pulled towards the league rate with 10 games, x minutes played.
A first run used his EARLIER games instead and showed players on 4 booked 31% less than
expected. That was mostly a mirage: reaching 4 yellows early is partly bad luck, so the
earlier games overstate him (the ratio fell on 2 and 3 yellows too).

The later-games baseline has a small bias of its own (players on 2 or 3 yellows come out
about 15% above it), so the fair comparison is players on 4 against those controls.

## Result

| Before the 19-game cut-off | Appearances | Booked v expected |
|---|---|---|
| On 2 yellows | 6,689 | 1.13 |
| On 3 yellows | 3,309 | 1.17 |
| On 4 yellows (one from a ban) | 1,686 | 0.94 |
| On 4 yellows after game 19 (no ban close) | 3,700 | 1.02 |

- On 4 against the 2-and-3 controls: about 0.80 to 0.82, roughly 95% range 0.66 to 0.95.
  Same direction in both halves: 2016-21 about 0.87, 2021-26 about 0.79.
- On 4 against the same count once the cut-off has passed: 0.92.
- Fitted on 2016-21 (factor 0.87) and judged on 2021-26: Poisson log-likelihood +4.3 for
  the 1,023 unseen at-risk appearances. Small but positive.
- No sign of players taking a card on purpose before Christmas: games 17-19 come out 0.95,
  games 1-16 0.93.
- Minutes do not drop (80 a game on 4 yellows, 78 on 3), so managers are not resting them.
- Two-match ban (9 yellows before game 32): 0.72 against 0.97 on 8, but only 165
  appearances, too few to trust.

## Verdict

A real but modest effect: a player one yellow from a ban gets booked roughly 10 to 20%
less than his record says. It passes the out-of-sample check, but the size is uncertain.

ADDED 18 December 2026 (owner's decision): `PLDCore.banRiskFactor`, x0.90 for a Premier
League player on exactly 4 league yellows when the match priced is in rounds 1-19. Only
the tested rule; the other divisions and the 10-in-32 rule are neutral. The count is FPL's
official league figure (`lyc`, from `scripts/league-yellows.mjs`, and the live feed on the
desk), not the form feed's `yc`, which said 5 for Janelt and Barcola (FPL: 4) and 4 for
João Gomes (FPL: 3; he also has a red, most likely a second yellow, whose yellows do not
count towards the ban).
