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
3. The minutes that absent players leave go to the rest of the side, so a side's
   minutes add up to what they did before.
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
