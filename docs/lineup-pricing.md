# What the sibling desks cannot do without a runtime feed

> Filed as `lineup-pricing.md` because a scheduled follow-up points at that
> path and the tool to edit it needed an approval that was not available. The
> file covers BOTH the lineup work and the live card ticker; they turned out
> to be one job. Rename it if you also fix the reference.

Two features, deferred together on the opening night of the 2026-27 season,
because they turn out to be one piece of infrastructure and two consumers of
it: pricing off the confirmed XI, and the live card ticker on the Championship
and La Liga desks.

Both were raised while the first fixtures were being played, and both were held
until after that weekend — the first because it changes published prices and
the worst moment to change published prices is during the round they apply to,
the second because it is new plumbing.

This note is what the next session needs to not start from nothing. It is not a
specification: the design questions are open and several are genuinely hard.

## THE SHARED DEPENDENCY, and the reason these are one job

`eflc.html` and `laliga.html` make **zero fetches at runtime**. Both are static
files by design — every number on them is whatever the last data refresh baked
in — and that is stated as a virtue in data-refresh.yml, not an accident.

Both features below need something those pages do not have: a source of truth
that changes during a match. The XI publishes about an hour before kick-off;
cards happen while people are watching. Neither can be baked at 04:10.

The Premier League desk already has the shape of the answer. It reads
`/api/fpl/...` through a Netlify function, and `assets/livecards.js` runs on
`/api/fpl/event/<gw>/live` — the only free feed carrying per-player cards in
play. FPL has no Championship or La Liga equivalent, so the sibling desks need
API-Football, which needs a key at request time and therefore a proxy function
of its own.

BUILD THAT ONCE. If the lineup work and the ticker each grow their own fetch
path, this repository will have done for the second time in a month what it did
with the referee-name join, which ended up with seven implementations that
disagreed with each other.

Two things to establish before writing any of it:

- **Quota.** The refresh already documents ~75 calls against a 7,500/day
  allowance. A live sweep should be one call per poll, not one per fixture
  (`/fixtures?live=all` returns every in-play match together) — CONFIRM THAT
  rather than assuming it, because per-fixture polling over a twelve-match
  Championship Saturday is a different order of cost.
- **Whether the static-file design survives.** Adding a runtime fetch to those
  two pages is a real architectural change and deserves to be a decision, not a
  side effect of a feature. Raise it with the user before doing it.

## The live card ticker on the sibling desks

`assets/livecards.js` exists, is tested, and is wired into `index.html` alone.
On the night the Championship opened, the desk still showed Cantwell at 33.3%
*to be booked* some minutes after he had been — which is the exact sentence the
ticker's own docstring calls the worst this product can produce. The feature is
live on the one division that had not started yet, and absent from the two that
had.

Read that docstring before extending it: the counting rules are considered
(totals from the feed's own club elements rather than the desk's baked squads,
because a January signing is not in the squads and the count would silently be
short) and the double-gameweek relabelling is a real caveat, not decoration.

What has to be decided for the other two leagues: whether API-Football's live
payload can attribute a card to a FIXTURE rather than a round — FPL cannot,
which is why the ticker relabels itself — and what the ticker shows when the
feed is unreachable, which for a paid API is a different failure from FPL's.

## Pricing off the confirmed XI

### The thing that used to exist, and has been removed

`assets/lineup.js` WAS a **confirmation flag**, not an XI: the reader's own
"I have seen the team sheet for this fixture", defaulting to unconfirmed, a
button on every fixture, travelling onto the share card so a probability
posted without that caveat could not overstate itself. It never touched a
number.

**It is gone**, removed on 17 August at the user's request, and the reasoning
this section used to give for keeping it did not survive the work below. It
argued the two were independent — "the flag answers *has anyone checked?*,
this work answers *who is actually playing?*" — and that a desk could sensibly
want both. That was true only while the desk could not answer the second
question. Now that it harvests the XI, a button asking the reader to confirm
what the app already knows is asking a person to do the app's job, and to do
it once per fixture.

WHAT THE FLAG WAS FOR SURVIVES, in better form. The caveat on the share card
was the part that mattered — a card is read by people who cannot see the desk,
so a price posted without its condition claims more than the model supports.
That caveat is now `pricedOffXI` in `deskMatchSpec`, derived from whether the
pricing actually used a harvested sheet, and it says which of the two it was
rather than only flagging the bad case. Guarded in `scripts/check-share.mjs`,
including the third state: a desk that reports no basis must have the card say
nothing rather than invent a caveat.

### What the pricing does today

Every desk spreads an expected eleven across the squad by last season's
minutes:

- `eflc.html` / `laliga.html` — `sideProbs()`, via `C.minuteWeights(mins, 11)`
- `index.html` — `gwCandidates()` and `teamCardBoard()`, same primitive
- `scripts/accas.mjs` — the pages' own pricing, through `assets/pricing.js`

So a player's expected minutes are a function of what he played LAST season.
On WOL v BLB that priced Mosquera at 56 expected minutes and João Gomes at 75
whether or not either started. A rested player prices exactly like a starter,
and nothing on the page distinguishes them.

The replacement is not complicated in itself: when an XI is known, a starter's
expected minutes are ~90 and a substitute's are ~20, rather than a share of
eleven derived from history.

### The two open questions are now SETTLED

Both were put to the user on 17 August and answered; the reasoning is recorded
here so the next session does not reopen them by accident.

**SUBSTITUTES — conserve the eleven.** A team plays 990 player-minutes and
`minuteWeights(mins, 11)` already spreads exactly that (measured across the 24
shipped Championship squads: 10.95 to 11.00 per club). So the XI weighting must
land on the same total, or fixtures with a lineup would run systematically
hotter or cooler than fixtures without one — an artefact of HAVING the team
sheet rather than of anything on it.

The bench collectively gets `SUBS_USED x SUB_MINUTES` = 100 minutes; the
starters get the remaining 890. Divided by the actual squad shape that is 80.9
minutes a starter and, for a bench of nine, 11.1 a substitute — and for a
Championship bench of seven, 14.3, because it is the same pool over a smaller
denominator. The bench size comes from the lineup payload; hardcoding either
league's would misprice the other.

The numbers this note originally suggested are wrong and it is worth saying
why. "90 for a starter, 20 for a sub" totals 13.0 elevens — eighteen per cent
more football than gets played, inflating every over-line on exactly the
fixtures the desk knows most about. "90 and 0" conserves the total but prices a
named substitute as unbookable. Both are pinned as wrong in
`scripts/check-lineup-pricing.mjs`.

`PLDCore.lineupMinutes` / `PLDCore.xiWeights`.

**THE ACCA — it keeps its logged price.** The XI weighting lives in `PLDCore`,
so the desk and the acca run ONE implementation; the acca simply records what
that implementation returned at logging time, with no XI, and never revises.

The note below called that "two numbers for one fixture, the drift this repo
keeps being bitten by". That framing was wrong, and the distinction matters:
DRIFT is two code paths disagreeing about one question. One code path evaluated
at two times, with different information, is not drift — it is a record and an
estimate, and they are allowed to differ as long as each says which it is. So
the acca card carries its pricing time.

The alternative — moving the logging to about an hour before kick-off — was
rejected because it would cut the recommendation's availability from roughly a
week to roughly an hour. `cmdBuild` logs as soon as a round has any unplayed
fixture, which is usually right after the previous round ends.

### The remaining open question

**Where the XI comes from.** API-Football has `/fixtures/lineups`, and
`data/harvest_apifootball.py` already calls `/fixtures` for the same ids, so
this is one more endpoint on a key already paid for. It publishes about an
hour before kick-off — which is late enough that the harvest cadence matters
more than the parsing does. The three-times-a-day `fixtures.yml` schedule will
usually miss the window; something closer to kick-off would be needed, or the
desk fetches at render time (which no desk currently does — all three are
static files by design, and breaking that is a bigger decision than this
feature).

**CONSERVING MINUTES DOES NOT CONSERVE EXPECTED CARDS**, and this is the thing
to decide next. Measured across the Championship's opening round, pricing off a
plausible XI comes out 0.13 cards COOLER than pricing off squad weights
(median; max 0.18) — every fixture, same direction.

That is not a bug and it is not a rounding error. Expected cards is a sum of
`1 - exp(-lambda)`, which is concave, so concentrating the same total minutes
into fewer players produces fewer expected bookings. The squad weighting
spreads minutes over twenty-odd men and slightly OVERSTATES the total; the XI
weighting is the more correct number.

But it does mean the desk will read about three per cent cooler on the fixtures
where a lineup is known, and that difference is visible between two fixtures on
one page. Either the page says so, or the weighting is calibrated on cards
rather than minutes. Not settled.

### The name of the harvested global, and why it is ugly

`data/lineups.js` exposes `window.LINEUP_SHEETS` from a file-level
`var __LINEUP_SHEETS`. The obvious name was `LINEUPS` and it was tried first;
it took index.html down.

index.html already had a top-level `const LINEUPS` — the wrapper around
`assets/lineup.js`, the reader's confirmation flag, a different thing with a
name that sounded identical. (That module has since been removed, so the
collision no longer exists; the naming rule stands anyway, and the guard is
written against the emitter rather than against any one page's globals.) Two top-level `const`s of one name in one
document is a parse error, not a shadow: the whole inline script fails to
compile and the desk renders blank. eflc.html and laliga.html survived it only
because their copies sit inside an IIFE and are function-scoped.

Nothing in the pricing was wrong; the page simply never ran. It is worth
remembering as a class of bug — a data file is not inert just because it only
declares data, and a page that renders blank looks like a fetch failure rather
than a naming one.

`scripts/check-lineup-pricing.mjs` reads the declaration out of the EMITTER and
sweeps every page's top-level bindings for it. Asserted against the emitter and
not against `data/lineups.js`, because that file is usually absent — a check
that read it would pass vacuously on nearly every run.

### What must not change

When no XI is known, every published number must be **byte-identical** to
today's. That is the guard to write first: same fixture, no lineup, same
expected cards to the decimal the page prints. A feature that silently
re-prices the fixtures it has no new information about is not this feature.

And the usual one for this repo: whatever resolves a lineup's player names
against the squad must be ONE implementation. Player-name joins have already
been the cause of a season-opening bug (`PLDCore.matchRefName`, and the three
copies of the referee join that disagreed with each other); the fouls-won fill
in `data/build_pl_data.py` has a two-stage key for exactly this problem.
Reuse, do not re-derive.

### Is it worth the cadence problem? Measured: yes, but not by much

The test this note set was "if it moves a fixture by less than a tenth of a
card, the cadence problem is not worth solving". Measured over the
Championship's whole opening round, substituting a most-used XI for the squad
weighting moves expected cards by a median of **0.13** and a maximum of 0.18 —
over the bar, but not far over.

TWO CAVEATS ON THAT NUMBER, both pushing the same way. It is a LOWER bound: the
XI used is the eleven with the most minutes, which is the lineup closest to the
squad weighting by construction, so a rotated side moves further. And it is a
weighting sensitivity, not a forecast — it says what the change is worth, not
what any fixture will produce.

WOL v BLB specifically: 4.88 on squad weights against 4.73 on a most-used XI,
a change of 0.15. (The 4.07 quoted below was from the desk's live path with the
appointed referee folded in; the figures here come from the guard's own
reduced path at the league-average whistle, so they are comparable with each
other and not with that number.)

### Where the numbers stood when this was deferred

WOL v BLB, 14 August, referee Farai Hallam (factor 1.049): 4.07 expected
cards, O3.5 60%, both-carded 79%. Priced off squad minute-weights.

## One awkward name on the sheet (31 December 2026)

One starter the join could not place used to void his whole side, and with it
the match. On 30 December that was 4 of 14 sides. `PLDCore.lineupRoles` now
does two more things. `matchSquadName` and its other callers are unchanged.

**It tries leftover starters against squad players nobody on the sheet has
claimed.** One squad player fits, and no other leftover name fits him, or there
is no match. A name fits when:

- the squad lists him by surname alone (Catena, Bremer, Hermoso), and nobody
  else at the club has that surname;
- the surname is the same once spaces and two ways of writing Cyrillic are set
  aside (yu / iu, and ie / e after the first syllable), and the first names
  agree as far as we can see;
- the surname is the same, the squad's first name is "Junior", and nobody else
  at the club has that surname.

Two simpler rules were tested on all 804 different side sheets in the history
of `data/lineups.js`, each against that commit's squads, and turned down:

- **Same surname, only one left.** It pairs M. James with A. James (Wrexham)
  and Arnau Martínez with M. Martinez (Valencia).
- **One letter out.** Our four squad files hold 63 pairs of different surnames
  of six letters or more that are one letter apart, such as Kamada and Kamara,
  or Hernández and Fernández.

**It carries one starter who is not in our list.** The side still has eleven
starters, so nobody else's minutes move, and he counts as the average of the
other ten. Tested by hiding each starter in turn on the 626 sides
where we list and rate all eleven:

| Side total, average miss in cards | PL | Championship | La Liga | Serie A |
|---|---|---|---|---|
| Leave him out | 0.166 | 0.164 | 0.189 | 0.133 |
| Average starter (used) | 0.049 | 0.051 | 0.053 | 0.043 |
| Ignore the sheet (as before) | 0.067 | 0.075 | 0.074 | 0.052 |

Leaving him out is also low every time. For an outfield player the average
misses by about 0.04. For a goalkeeper it is always too high, by 0.12 to 0.16.
So if none of the ten we list is a goalkeeper, he is the goalkeeper, and the
average is scaled by how often that league's keepers are booked against its
other players (`PLDCore.unlistedScale`). That misses by 0.01 to 0.02. It moves
3 of the 37 sides, by 0.10 to 0.16 cards. This measures the miss against our own
full-sheet price, not against cards shown.

Two such starters void the side. So does one who might be somebody we do list:
he shares a surname or a full first name with an unclaimed player (Álvaro
Carreras is our Álvaro Fernández), or one of the two is a single word with the
same first letter (Djené is D. Dakonam). Otherwise that player would be shown
as not playing. This cannot catch everything. Known limits, where the
real man counts as not playing:

- Sevilla's "Miguel Ángel" is probably our M. Sierra.
- A surname spelled another way that no rule covers, such as Mudryk for Mudrik.
  None was found in the history.

One limit goes the other way: two real surnames that differ only by "ie" and "e"
after the start, such as Gabriel and Gabrel or Oliviera and Olivera, are read as
one. None was found in the history.

A man that side's sheet does not name is marked NOT IN on the site, unless the
feed has him OUT or a bench name we could not place may be his. He is never put
in a double or a treble, and is left off the connector's picks.

Sides used went from 669 to 728 of 804: 22 by a new match and 37 with an
unlisted starter. No side that was already used changed. The logged record does
not move: `scripts/accas.mjs` never reads a team sheet, so the model version
stays as it is.

## How the sheets arrive in time (29 December 2026)

GitHub ran the line-ups job one to four times a day out of the 39 asked for.
In December 2026 only 7 of 173 finished matches had a run in the hour before
kick-off. Moving or adding cron lines had already been tried and did not help.

Now one run stays awake for up to 5 hours 30 minutes and does its own timing
(`data/watch_lineups.py`). It is started whenever the fixtures job or the
extra-feeds job finishes, and the newest run takes over from the last.

- It asks for a sheet every ten minutes from an hour before kick-off. Once the
  sheet is in, it looks once more shortly before kick-off for a late change.
- It holds a new sheet for matches kicking off within half an hour of it, but
  stops holding on its first look inside the last half hour, so 20 to 30
  minutes before kick-off at the latest. A later sheet goes straight out. An
  unchanged sheet is never republished. Each release is 15 Netlify credits.
- Replayed over December's real start times, 171 of 173 matches had a watcher
  awake before kick-off. That tests the timing, not the feed.
- To start one by hand, run "Confirmed team sheets" from the Actions tab. It
  looks straight away and then keeps watching.
- If a run goes red, a guard refused a sheet. The sheet was not published.
