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
