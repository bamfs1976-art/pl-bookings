# The chance that a player does not play

Written before the code it tests. The result is added below it.

## The question

A player's chance of a card was worked out as if he plays his usual share of every
match. Some weeks he does not play at all, and sometimes the injury list says so. Is
the chance better if it allows for that?

## The version tested

1. His chance of playing comes from his share of his club's minutes this season, and
   from an OUT or DOUBT mark on that match in the injury list.
2. If he plays, his share of the match also comes from his share of the minutes.
3. The minutes that absent players leave go to the team-mates with no mark, so a side's
   minutes add up to what they did before. Nobody is put above 97%. If that leaves
   minutes over, they count in the side's total and are given to nobody by name.
4. His chance of a card is his chance of playing, times his chance of a card in the
   minutes he would play.

The six numbers in it were fitted on matches from 12 October to 30 November 2026.
December was held back. The pull towards the league average stays at 20 matches.

## The test

Every match from 12 October to 31 December 2026 is priced from the files as they were
the evening before, once with the live code (`c3a525b1`) and once with this code. The
code itself is run, not a copy of the sums.

## The pass mark

For December, against the live code:

- the Brier score over all players is lower, by about 12 in 10,000, and the 95% range
  is all below zero;
- no league is worse;
- the match and side totals are no worse.

If the code does not repeat the research result within noise, it is not published.

## The age limit

The injury list is built four times a day. The limit is chosen on October and November
only: the marks from each match's evening before are swapped for the marks in older
files, and the limit is where they stop helping.

## What changed after the first run

The first code gave the absent minutes to everybody, marked men included. In a squad
with many out it pushed a man marked OUT back up to about 90%. Four ways of sharing were
then compared on October and November, and the one in rule 3 did best: 8.8 in 10,000
better than live, against 7.8 for the first code. December had already been run once
with the first code by then, and a list of single players from it had been seen. All
four score nearly the same in December (11.6 to 12.5 better), so the choice did not make
the December result.

## The result

21,116 prices, the same ones on both sides. Lower is better. Figures are in 10,000ths of
Brier score with the 95% range, drawn by match.

| | Prices | Live | New | Change |
|--|--|--|--|--|
| **December, all** | 8,516 | 776.9 | 764.5 | **-12.4 (-15.5 to -9.5)** |
| Premier League | 2,132 | 954.0 | 928.9 | -25.2 (-32.8 to -17.6) |
| Championship | 3,582 | 679.7 | 675.6 | -4.0 (-7.7 to -0.2) |
| La Liga | 1,450 | 827.8 | 812.9 | -14.8 (-21.1 to -7.1) |
| Serie A | 1,352 | 700.9 | 689.1 | -11.8 (-17.5 to -6.3) |
| October, all | 5,591 | 775.0 | 764.9 | -10.1 (-13.5 to -6.6) |
| November, all | 7,009 | 779.9 | 772.1 | -7.9 (-10.8 to -4.8) |

**Passed.** The research result for December was -12.1 (-15.1 to -9.2). The numbers in the
model were fitted on October and November, so only December is a fair test.

Totals in December: 787 cards expected by the live code, 785 by this one, 788 shown. The
error of a side's total moved by +0.0026 (-0.011 to +0.015) and of a match's by -0.0037
(-0.038 to +0.032), which is no change that can be told from chance.

High chances: the 107 men live put at 25% or more in December were expected to get 29.0
cards and got 18. This code gives the same men 23.3.

## The age limit, as chosen

October and November, prices against live, with older and older marks:

| Marks used | Change | Men marked OUT | Of them, played |
|--|--|--|--|
| None | -1.8 | | |
| The evening before | -8.4 | 1,099 | 5.3% |
| One day older | -7.1 | 983 | 6.1% |
| Two days older | -3.1 | 230 | 11.7% |
| Three days or more | -2.0 | 28 | 28.6% |

So a list is used for **48 hours**. These runs used the first code's sharing. A healthy
list is under a day old: the longest gap between builds was 16.9 hours, and a data change
goes live within six.

## Whose row it is

A row that fits two men at one club ("M. Rodriguez" at Alaves) marks neither. Two rules
were added after the first result:

- a row that is exactly one man's name is his, whoever else it might fit;
- a squad name of one word ("Moncayola") takes a row with that surname ("J. Moncayola")
  when nobody else at the club has it.

Over the season's list that changes 49 of 59,313 answers, for 15 men. All 49 gain a mark
and none loses one. Where we know who played, no man given an OUT mark by this played in
that match. The table above is with both rules. Before them December was -12.3, with La
Liga at -15.0 and Serie A at -11.4.

Of the list's 9,754 rows, 37 fit two men. Eight of them are exactly one man's name. The
other 29 are two pairs of men, and mark neither.

## Doubts

Of the men marked DOUBT, 42.7% played. The model assumes 30.4%, so it is too hard on
them. There is no proven gain from the DOUBT marks. The number was not changed after the test.

## Not proven

- That chances of 25% and over are now right. Even with this change, the 107 men above
  were expected to get 23.3 cards and got 18.
- That every single month and league gets better. Serie A in October and La Liga in
  November have ranges that include no change.
- That men who gain minutes are right one by one. In October and November those who rose
  by five points or more were booked a little less than the new price. In December it was
  more.
- August, September, and the weeks after the January window.
- Prices once both team sheets are in. This change does not touch them.
- European ties. There is no injury list for them here, so they allow for his share of the
  minutes and for no marks.
