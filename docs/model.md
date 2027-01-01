# The model

> Moved unchanged from the old README.md on 8 September 2026 ("Booking risk", "Implied probability and value", "The match model (game state)", "2026-27 lineup and data basis" and "The models are converged"). The README is now an orientation page; this file keeps the full prose.

## Booking risk

    risk = yellow cards per 90 × 2 + fouls committed per 90

Yellow rate is weighted double because the market pays on cards. Fouls per 90 carries the volume signal. Both are 2025-26 rates. Players under 450 minutes are flagged low sample.

## Implied probability and value

The desk maps each risk score to a model-implied chance of a card in a match with a logistic curve calibrated on the shipped data: the league base booking rate is total yellows per player-match, and the curve is anchored so the minutes-weighted league-average player lands on that base rate (`PLDCore.calibrate` / `PLDCore.impliedProb` in `assets/core.js`). Fair odds are the probability inverse; the value check reports `(odds × p − 1)` as an edge %. It's a season-average estimate and a screen for research — not a price, and framed that way in the Guide.

## The match model (game state)

The desk models cards, not football matches — so it vendors one. [Plsimulator](https://plsimulation.netlify.app) refits a Dixon–Coles attack/defence model weekly and publishes the ratings as a CORS-open bundle (`model.json`); `scripts/build-sim-model.mjs` takes the constants and per-team attack / defence / home-advantage / Elo ratings, rekeys the clubs from full names to the desk's short codes, and writes `data/sim_model.js`. `PLDCore.simFixture` reproduces the source model's arithmetic — the same lambdas, the same Dixon–Coles low-score correction, the same 10-goal grid — and a frozen golden-value test in `tests/test-core.mjs` pins the port to output taken from Plsimulator's own `plsim/models.py`, so the two products cannot drift.

It drives one factor: **game state**. A side being outplayed chases the game and fouls tactically; a comfortable favourite does not. Every player's fixture booking chance is scaled by *his own side's* expected result share — `P(win) + P(draw)/2`, not the raw win probability, because a win probability averages ~0.37 in a three-way market and feeding it raw would mark up **both** sides of an even fixture and drift the whole league off the base rate the logistic is anchored to. Result share is 0.5 on a level fixture and the two sides' factors are mirror images about 1.0, so a mismatch redistributes risk instead of inflating it. It runs ×0.89–×1.11 on the shipped ratings, clamped to ×0.85–×1.20, and applies on the log-odds scale like every other fixture factor.

Each fixture card also shows **tight** — the fitted `P(margin ≤ 1)`. Cards follow games that stay live, so this is the better closeness signal and the natural replacement for the hardcoded derby list, but it is **displayed and not yet used**: swapping what orders the fixture list is a decision for `scripts/backtest.mjs`, not a refactor. Every path degrades to neutral — an unrated fixture, a missing `data/sim_model.js` or a stale `core.js` all leave the desk behaving exactly as it did before the wiring, rather than assuming an average match.

## 2026-27 lineup and data basis

- 20 confirmed clubs: 17 staying up, plus Coventry, Ipswich and Hull (promoted). Burnley, West Ham and Wolves went down.
- Stats are 2025-26 form, the pre-season basis for an August launch. 17 clubs from Premier League data, the 3 promoted clubs from their 2025-26 Championship data, flagged EFL.
- **Whose minutes.** A player up from the division below (marked EFL, L1, SEG or SB) has last season's minutes there. They set his rate, but not his share of a match once the squads are on this season's record (about round six). From then his share comes from his minutes at this club this season: for the Premier League the minutes `data/pl_bookings.js` has for him, which are his last five games, and `sm` for every man in the Championship, La Liga and Serie A files. Nothing written down counts as none. A man with none is on no match list and in no total, unless both team sheets are in and his names him. Before round six every row is last season's, so all of them count alike, and a ledger from another season is not read. A club with fewer than eleven men on this season's minutes also stays as it was. The rule is `PLDCore.shareMinutes(players, ledger, fixtures)`.
- **Real shares in the Championship, La Liga and Serie A.** `PLDCore.sideCards` prices a side for every page and the connector. A man's share is his minutes over the minutes his club has had (eleven men, ninety minutes, each match played), so nobody is given more of a match than he has played. A man with no rate (NEW) plays his share too. He counts in the total at the average for his position and is on no list. Minutes the squad file cannot account for, as when a man has been sold, count at the average of the men who are listed. A man who changed clubs inside the division has his old club's games in `min` and `yc`, and sometimes a few of this club's: `data/topup_cards.py` adds a booking the season figures lack, with that game's minutes, or ninety if none are written down. He is rated on `sc` and `sm` once they are the longer record; his full-match price still uses `min` and `yc`. The Premier League does not do this yet: a NEW man there has no part in a match, and his minutes go to his team-mates.
- **How that was tested.** Each match day from 12 October to 30 December 2026 was priced from the files as they were the evening before, and scored against what happened: 378 matches, 23,768 player prices. The error per player price (Brier score) fell from 0.05770 to 0.05731, and at the three clubs promoted to each of La Liga and Serie A from 0.05806 to 0.05521. The Championship improved by less, 0.05918 to 0.05901. Match totals were no better and no worse. Rating a NEW man on his own few games was no better than the average for his position.
- **The chance that he does not play.** A player's chance in a match is his chance of playing times his chance of a card in the minutes he would play (`PLDCore.playingShares`, all four leagues). His chance of playing comes from his share of the minutes and from an OUT or DOUBT mark on that match in the injury list. The minutes that absent men leave go to the team-mates with no mark, and nobody is put above 97%, so a side's minutes add up as before. Once both team sheets are in they say who plays, and the marks no longer count. A list more than 48 hours old is not used, and the page says so. Nor is one that comes more than half a second after the rest of a league page, so no number changes while the page is open. For matches after each club's next one the list has only some of the men who are out, and the page says that. A few men marked OUT do play, so OUT is a small chance and not nought; he is left off lists of the likeliest. The full-match chance on `/pl` is not changed. Test: `research/playing-chance/README.md`.
- Club team rates are shown for Premier League clubs only. Championship data mixes cup minutes, so the promoted clubs' team rate is not comparable and is omitted, though their players still appear with per-90 rates.
- Referee figures are computed from the full 2025-26 match records (all 380 games) in the free football-data.co.uk mirror at [datasets/football-datasets](https://github.com/datasets/football-datasets) — yellows and reds per game for every official with 3+ matches. Penalty rates carry over from earlier public data where available (not in this source).

### The full-match conversion and stronger smoothing (21 December 2026)

**What changed.** A player's shrunk yellows per 90 is now read as his *chance of
a booking in a full match*, not as a Poisson mean. A player is booked at most
once a match (a second yellow is a red), so the rate already is the chance; the
old `1 − exp(−rate)` read a 0.30 rate as 26%. Minutes still enter as a constant
hazard: `P = 1 − (1 − rate × factors)^(minutes/90)`, capped at 90% for a full
match (`PLDCore.cardLambda`, `CARD_CONVERSION = 'full90'`). The smoothing
towards the position average went from 6 matches of evidence to **20**
(`PLDCore.SHRINK_MATCHES`, one value everywhere, `scripts/check-shrink.mjs`).
The record's model version became `desk-full90/k20`, so nothing pools with
`desk-hazard/k6`. (It is now `play-full90/k20`: the record saves
the pages' own numbers, through `assets/pricing.js`, with the chance that a player
does not play allowed for. See `RECORD_BASIS` in `assets/core.js`. A saved price uses
the OUT and DOUBT marks known when it was saved and is never revised. When the injury
list is missing or more than 48 hours old the match is not held back: it is saved with no
marks, as the page shows it then.) Results are graded on **players' cards only**: cards shown to
managers and staff no longer count, as in bookmakers' card markets.

**Why.** The logged match record had the desks at 3.59 cards a match against
4.24 actual, under in every division and every heat band. Rebuilding the
season's finished fixtures, the conversion alone closed nearly all of it:

| | old model | full-match conversion | actual, all cards | actual, players only |
|---|---:|---:|---:|---:|
| Premier League | 3.79 | 4.30 | 4.52 | 4.35 |
| Championship | 3.65 | 4.11 | 4.15 | 4.01 |
| La Liga | 4.30 | 4.94 | 4.95 | 4.71 |
| Serie A | 3.15 | 3.50 | 3.72 | 3.51 |

(In sample: player rates include the fixtures being tested. The new record
version is the out-of-sample test.)

The conversion alone made individual prices *worse*: it lifts everyone, most of
all the few-minutes, many-yellows players the old smoothing let run (Matt Crooks
at 64%, Fábio Carvalho at 51% on two yellows in 44 minutes). Tested out of
sample on the Premier League, gameweeks 6–16 of 2026/27 (3,088 appearances, each
predicted only from earlier gameweeks, official FPL minutes and yellows), Brier
skill over the base rate:

| smoothing | old conversion | full-match conversion |
|---:|---:|---:|
| 6 matches | 1.24% | 0.52% |
| 10 | 1.74% | 1.46% |
| 20 | 1.99% | **1.99%** |
| 30 | 1.99% | 2.05% |
| 50 | 1.93% | 2.00% |

Players were booked in 13.5% of appearances; the old model averaged 11.6%, the
new 12.9%. From 20 matches up the scores are level within noise; 20 keeps the
most of each player's own record. The section below is kept as history: its
claim that `1 − exp(−0.174)` reproduces a division's rate was the error.

### The models are converged

The three desks used to price a booking two different ways: the Premier League
through a logistic over yellows, fouls and position; the Championship and La
Liga through a Poisson hazard over the shrunk yellow rate. On separate pages
that was invisible. On one page it was not — the same day's card showed
Premier League names at 43–59% beside Championship names at 19–23%.

That gap was **the model, not the league**. Measured over the shipped squads:

| | observed cards/90 | logistic mean | logistic max | hazard mean | hazard max |
|---|---:|---:|---:|---:|---:|
| Premier League | 17.4% | 20.2% | 62.4% | **16.0%** | 40.1% |
| Championship | 17.9% | 21.5% | 70.2% | **16.6%** | 43.1% |

Run the logistic over *Championship* data and it prints 70% too, which is what
settled it. All three desks now price through `PLDCore.pCardSeason` — the
Poisson hazard, `1 − exp(−rate)` — for three reasons: it reproduces a division's
own card rate by construction (`1 − exp(−0.174)` **is** 16.0%); its top end
matches reality, where the most-carded players manage about twelve yellows in
thirty-eight games; and the logistic's foul term dominated its top end, which is
the same finding that took the Championship off foul-heavy pricing a year ago.
Fouls still drive the **risk score**, which is what the desks rank by. They no
longer set the price.

The knock-on: the Premier League desk's match totals fell from 4.1 to **3.5
expected cards**, against the 3.76 the free records show the division produced —
about 8% conservative, the same direction and size as the Championship (3.51
against 3.71). Every published Premier League number moved down.

`scripts/check-models.mjs` pins this. It is a *calibration* check, not a
same-numbers check: each desk must land within a tenth of the card rate its own
division produced, no desk may price a player above 55%, and the desks'
calibration errors must not differ by more than 8 points. It also asserts that
neither `assets/plmodel.js` nor `index.html` has gone back to `glmProb` — the
convergence has to be pinned in both, and for one commit during this change it
was pinned in only one.
