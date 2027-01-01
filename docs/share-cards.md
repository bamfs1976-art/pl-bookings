# Share cards, and the combined view

> Rewritten on 31 December 2026, when the set was cut to ten. Card Clashes came on
> 1 January 2027 and made it eleven. The reasons for the
> cards that went are in the git history of this file.

## The eleven cards

One question each, and one design for each question. All eleven are on `/cards`.

| # | Card | The question | Drawn by (`assets/share.js`) | Where |
|---|---|---|---|---|
| 1 | The day's matches | What is on that day? | `matchdaySpec`, `matchdayCard` | home, `/matches`, `/season` dates, `/cards` |
| 2 | Week ahead | Which matches should have most cards this week? | `weekSpec`, `strongestCard` | `/matches`, `/cards` |
| 3 | Refs to Watch | Which referees book more or fewer than their league? | `dayRefsSpec`, `dayRefsCard` | home and `/cards` for a day, the league pages for a round |
| 4 | Match card | What do we expect in this match? | `jointMatchSpec`, `jointMatchCard` | everywhere a match can be shared |
| 5 | Stat sheet | What is behind it? | `deskStatSheetSpec`, `statSheetCard` | the league pages, `/match`, `/cards` |
| 6 | League round | What do we expect in this round? | `leagueRoundSpec`, `cheatSheetSpec`, `cheatSheetCard` | the league pages, `/corners`, `/cards` |
| 7 | Players to watch | Who is likeliest to be booked in this round? | `deskBoardSpec`, `bookingBoardCard` | the league pages, `/cards` |
| 8 | Recommended acca | What is the logged acca? | `accaRowSpec`, `accaCard` | `/accas`, `/cards` |
| 9 | Most booked this season | Who has most cards? | `rankCard` | `/booked`, `/cards` |
| 10 | Booking streaks | Who keeps being booked? | `streakCard` | `/booked`, `/cards` |
| 11 | Card Clashes | Which side that is often carded meets one whose opponents often are? | `clashSpec`, `clashCard` | `/cards` |

Before you add a twelfth, say which question it answers that these do not.

## Rules for every card

- One heading and one foot. The foot has the results date, when the card was made,
  18+, begambleaware.org and the site's address.
- A card with one league on it says "Results to 30 Dec 2026" in the foot. A card with two
  or more gives each its own date in the line above, "Results: Premier League to 30 Dec,
  La Liga to 21 Dec.", and the foot says only when it was made. `resultsMeta` in `share.js`
  decides, from the leagues the card shows, and every card uses it. A European card has the
  league of each club. A league with no date says "date not available". The date is the
  last finished match with corner counts, from `PLDCore.resultsTo`.
- Portrait, 1080 wide. The stat sheet is the one landscape card.
- UK dates and times.
- **No player photos and no club badges.** We have not confirmed the right to
  publish them. Cards use the coloured club code chips. The pages keep theirs, and
  `share.js` loads no pictures at all.
- A name is never cut with dots. It wraps or shrinks.
- A percentage says what it is: a player's chance of a card in this match, "allowing for
  his likely minutes", in every league. A priced row says so with `inMatch`. A Premier
  League row without it comes from a page of the last release, and its card says "if he
  plays the full match", which is what that page's number is.
- A card made on `/pl` gives a player the chance `/cards` gives him, not the full-match
  chance in that page's own lists. Its match total is that page's own until both team
  sheets are in. Then the names, the total and the line-up words all come off the sheets,
  as on `/cards`.
- Who is out, a doubt or on the bench comes from `PLDCore.squadStatus` on every card: the
  team sheet first, then `data/<league>_injuries.js`. The prices use that list, so each
  page loads it before it prices and reads it once. A card uses the same copy, so its
  marks and its numbers agree. On a league page and `/pl`, if the file did not load there
  is no card with players on it, and the page says so.
- A browser keeps `core.js` and `share.js` for five minutes, so a new page can meet the
  last release's. Then no card is offered and `/cards` says to reload in five minutes. The
  rest of the page works. A new function that a page calls outside the cards needs its
  own guard.
- A double or treble is on the acca card only.
- An appointed referee is named as the match names him.
- A canvas does not make a browser fetch a font, so `ready()` asks for every weight the
  cards use before drawing, and waits three seconds at most.

## Notes on single cards

**The day's matches.** One date, up to ten rows and then "10 of 22 matches". A finished
match keeps its row but not its card number, which would be today's rating.

**Refs to Watch.** Yellow cards a game this season against the average of the league the
match is in, at most three on each side. A referee needs five matches in that league, and
the card needs three referees. Otherwise there is no card. The same design does a day or
one league's round. The choice of referees is `PLDCore.dayReferees`.

**Match card.** Cards and corners side by side, and three players a side. On `/match` the
players and their OUT, DOUBT or SUB marks are the ones the page lists, and a league page's
card names the same players with the same marks. A match that has kicked off says so. A finished
or called off match has no card. European ties use this design from `uclMatchSpec`.

**League round.** The Premier League, La Liga and Serie A show expected cards and corners,
most corners first. The Championship's corners are not tested, so it shows expected cards,
over 3.5 and both carded, most cards first. Early in a season, when most of a round has no
corner number yet, the other leagues use the Championship's form and say why.
`/today?sheet=PL`, `LL` and `SA` still open it, which is what the buttons on `/corners` use.
A round there is three or more matches with one round number inside four days.

**Refs to Watch.** Under each referee's yellow card average are two counts: his matches with
four or more cards, and his matches where both sides were shown two or more. They come from
`PLDCore.refCardCounts`.

- The average is yellows only. The counts are yellows and reds. The card says so.
- Both are the same matches: this season, in that league only. A referee who also works in
  another of our leagues, or in a cup, has more matches elsewhere, so our number can be
  lower than another site's. If the count of matches is not the one in his record, one file
  is behind the other, and he keeps his average and has no counts.
- He also has no counts if two different names in the fixtures both fit his record ("E Bell"
  for an Elliot and an Edward; Sam and Samuel, or Andy and Andrew, are one man), or if more than one in ten of his matches has no stats.
- The five matches he needs to be on the card at all is the least for the counts too.
- `bookings_referee` in the connector gives the same counts.

**Card Clashes.** It looks at the next seven days, as Week ahead does, and it is in counts
because it is what has happened. `PLDCore.cardClashes` picks the matches.

- It pairs a side often shown 2+ cards with one whose opponents often are. Each count must
  be two matches in three or more, from eight matches or more, and above the league's own
  share. In La Liga two in three is below average. League matches this season.
- The order is the average of the two shares. Each is first pulled to its league's own share
  by ten matches of it, so 8 of 8 does not pass 17 of 18. Level ones go by kick-off, then
  league, then the match's number.
- A match has one row, the stronger way round. Three to six rows. With fewer there is no
  card, and the page says so in a line. If no counts loaded, the line says that instead.
- A finished match with no stats is in neither count. Past one in ten of a side's matches,
  the side is left out. A league with no stats file is named on the card.
- Our chances already allow for an opponent who draws cards (`MAGNET_LEAGUES`) in the
  Premier League, La Liga and Serie A. They do not in the Championship, where this
  season's matches show no effect so far. The card says which, for the leagues it shows.
- It is not Week ahead. That card ranks by the total we expect, which the league, the
  referee and both sides' players move. This one looks only at how one side's record fits
  the other's. On 1 January 2027 two of the six matches were on both.

**How the feed counts a second yellow.** A side's cards are its yellows and reds added
together, from `data/<league>_fxstats.js`. When a man is sent off for a second yellow, the
feed is not consistent. He can be one, two or three cards, most often one. Cards shown to
managers and staff are not in these counts.

**A known feed fault.** At Alavés v Atlético Madrid on 10 October 2026 that file gives Alavés a
yellow and a red. `data/laliga_cardevents.js`, which lists the cards man by man, has only the
red. So Card Clashes counts one match more for Atlético's opponents than there probably was
(15 on 1 January 2027, probably 14). We do not correct it by hand.

**Recommended acca.** Accas from the record only, never one a reader builds.

**Most booked and streaks.** Both end at the last round a league has really played, from
`PLDCore.roundsPlayed`. A match brought forward does not make its round the latest one:
the label says "through round 17, and 2 matches from later rounds".

## How a page gets a card

`share.js` knows nothing of how a number was worked out. A *theme* holds a league's
colours. A *spec* function turns what a page has already priced into what a card draws.
The league pages and the Premier League page call `leagueCards(ctx)`, which gives
`match`, `sheet`, `round`, `board` and `refs`. Each returns a card, or the words that say
why there is none.

The stats packs are text for Reddit and Discord. They have no pictures.

## `/cards`

Five parts: the day, the week, one match, one league, and players. Every card comes from
the function its own button uses. A card with nothing to draw has no place on the page. Card Clashes also
leaves a line to say so.

- Only the match and the league that are picked are worked out.
- The work is split into steps, so a slow phone gets its turn back between them.
- Pictures are drawn one at a time as they come near the screen. Each is tried once and
  given fifteen seconds.
- The page loads again by the homepage's rule, and is never more than an hour old.

## The combined view

`/today` shows one date and every league that plays on it, ranked by expected cards or
corners. `/season` lists every date. They are two renderings of one set of priced rows:
one `rowHTML`, one `rowsFor` and one builder for the day's card. `shareDay` takes the date
as an **argument**. If it read the date picker instead, every button in the season list
would work and send the wrong day.

A match must never have two prices, so the numbers come from the same `PLDCore` calls the
league pages make. The Premier League's are in `assets/plmodel.js`, which its own page and
`/today` both call, and its derby list is `PLModel.DERBIES`.

Two notes worth keeping:

- Every dataset declares `const CLUBS` and `const REFS`, which is fatal in a page that wants
  two. `/today` loads each league in a hidden same-origin iframe (`data-frame.html`), which
  is a separate global scope.
- A top-level `const` never becomes a property of the global object, so
  `frame.contentWindow.CLUBS` is always `undefined`. The frame publishes `window.__data`.

## The checks

`check-share-cards` draws all eleven on a stub canvas and reads the text: the shared heading and
foot, the notes, whole names, and that nothing loads a picture. `check-share` covers the
numbers and the pages' buttons, and `check-home` covers `/cards` and the homepage.
