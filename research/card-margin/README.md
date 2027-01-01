# How big is the bookmaker's margin on a player card?

The desk assumes 6% (`TYPICAL_CARD_MARGIN` in `assets/core.js`). Nobody has measured it.

## Plan, written 1 January 2027 before any price was read

- **Why now:** a StrikerAPI summary for this season showed 5,321 priced players. The average price implied a 22.0% chance and 13.7% were carded. That is a gap of about 38%, but it mixes outsiders with likely players.
- **Sample:** every Premier League match of matchdays 16, 17 and 18 in 2026/27. 30 matches, fixed in advance.
- **Prices:** StrikerAPI closing price to be shown a card. Median across bookmakers. Prices taken after kick-off are dropped.
- **Results:** the official FPL feed. A player counts only if he played at least one minute. Carded means a yellow or a red.
- **Measure:** the margin that `accaPrice` needs, `1 - (share carded / average implied chance)`.
- **Main group:** players priced at an implied 25% or more. These are closest to the players the desk picks.
- **Also shown:** all players, and bands under 15%, 15% to 25%, 25% to 35%, and 35% or more.
- **Interval:** 95%, resampling whole matches 10,000 times.

## Change made before any result was read

The StrikerAPI account had 405 credits left after the first match, not enough for 30 matches at 20 credits each. The sample is now matchdays 17 and 18: 20 matches. Nothing else in the plan or the pass mark changed.

## Pass mark

1. The 6% assumption fails if the main group's interval sits wholly above 6%.
2. A new figure is proposed only if that interval is no wider than 30 points. The figure is the main group's result to the nearest 5 points.
3. If the first is met and the second is not, the result is "more than 6%, size unclear" and no figure is proposed.

Changing the live figure needs the owner's yes, whatever the result.

## Result, 1 January 2027

**More than 6%, size unclear. No new figure is proposed.**

20 matches, 604 priced players who played, 83 of them carded.

| Group | Players | Carded | Average implied chance | Share carded | Margin | 95% interval |
|---|---|---|---|---|---|---|
| **Main group, 25% or more** | 230 | 46 | 30.2% | 20.0% | **34%** | 16% to 53% |
| All players | 604 | 83 | 23.2% | 13.7% | 41% | 30% to 52% |
| Under 15% | 70 | 2 | 12.9% | 2.9% | 78% | 39% to 100% |
| 15% to 25% | 304 | 35 | 20.2% | 11.5% | 43% | 29% to 56% |
| 25% to 35% | 202 | 40 | 29.1% | 19.8% | 32% | 14% to 51% |
| 35% or more | 28 | 6 | 38.2% | 21.4% | 44% | -3% to 82% |

- **Pass mark 1, met.** The main group's interval sits wholly above 6%, so the 6% assumption fails.
- **Pass mark 2, not met.** The interval is 37 points wide. The limit was 30.

### Not in the plan, shown for context

- Main group, players with 60 minutes or more: 28%, interval 8% to 50%. 152 players.
- Main group by bookmaker: DraftKings 28% (9% to 49%), William Hill 42% (28% to 57%).

### Limits

- Two rounds of one season. Cards swing a lot from week to week.
- Two bookmakers, one of them American. UK card prices may be tighter.
- "Margin" here is the whole gap between price and result. It includes any error in the bookmaker's own estimate, and these two rounds may have had fewer cards than usual.
- 248 of 1,857 price rows were flagged stale by StrikerAPI. They were kept, because the plan did not exclude them.
- Two carded players had no price: Lucas Gourna-Douath and José María Andrés Baixauli. Both are left out.
- Seven priced names did not match an FPL player: Alex Borto (twice), Thomas McGill (twice), Rhys Chadwick-Chaplin (twice) and Reggie Walsh.
- Results came from a public GitHub copy of the FPL feed (olbauday/FPL-Core-Insights). Players, minutes, yellows and reds matched the official feed's totals for both rounds.

StrikerAPI is not in `docs/sources.md`. Only these totals are stored here. No price is.

Rerun: `python3 research/card-margin/analyse.py <price files> <FPL files>`.
