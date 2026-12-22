# Handover: where things stand (9 December 2026)

For the next session. Branch `claude/scouting-stats-premier-league-zrqp53`; main is live at bookingsdesk.netlify.app.

## On the branch, NOT yet merged (owner says "merge" to ship)

1. **Price top-up** (`data/topup_cards.py`, commit "Price files no longer trail the cards"): price files raised to the card-by-card record; runs in data-refresh (PL before build-model) and extra-feeds (EFLC/LL/SA). Test: `data/test_topup.py`.
2. **Share strongest games** (home page button, `PLDCore.strongestGames`, `kickoffTbc`, `PLDShare.strongestCard`, `scripts/check-strongest.mjs`); also brings the card-magnet factor to the home page and `assets/plmodel.js`. Service worker v33.
3. **Corners research** (`research/corners/`): see its README.
4. `share/strongest-games-5-7-dec.png`: a one-off card image (can be deleted).

Merge routine: merge origin/main into the branch (take theirs on data, re-run `data/build_bookings.py` for all 4 leagues if ledgers conflict), `node scripts/check-all.mjs`, `node tests/test-core.mjs`, the `data/test_*.py` files, then open the PR with `gh api`, wait for checks, squash-merge with the head sha, verify the live site, reset the branch to origin/main.

5. **One yellow from a ban** (owner's decision, 18 Dec 2026; NOT yet merged): `PLDCore.banRiskFactor` x0.90 for a PL player on exactly 4 league yellows, rounds 1-19 (tested in `research/ban-risk/`). Count = FPL's official `lyc`, written by `scripts/league-yellows.mjs` (data-refresh and fixtures workflows) and the live feed on the desk, never `yc`. Wired into index.html `fixtureProb` (and its Why breakdown, key `ban`), `assets/plmodel.js` (today.html passes `fx.r`), `scripts/accas.mjs`. Service worker v37.

6. **History rate** (owner's decision, 22 Dec 2026; NOT yet merged when written): Premier League players are priced on this season plus the two before (`PLDCore.historyRate`, HISTORY_K = 25; research/form-history). `data/pl_history.json` holds 2024-25 and 2025-26 league yellows and minutes by FPL code: REBUILD EACH SUMMER with `python3 -I scripts/build-pl-history.py <new season>`, or `check-pl-history.mjs` fails the build. `league-yellows.mjs` writes `py`/`pm` on each row. Other divisions unchanged. Service worker v39.

## Open items, in suggested order

1. **Europe view basis bug**: FIXED on the branch (not yet merged). `europeSide()` in today.html now lists Premier League players at the same minute-share chance that feeds the team total. Guarded in `check-ucl.mjs`.
2. **Corners sister site**: LIVE at cornersdesk.netlify.app (repo `bamfs1976-art/corners-desk`, branch `main`). First version: this week's matches, club tables, method page, market column from Bzzoiro. Deployed once by hand through the Netlify connector. Owner actions still open: (a) link the Netlify site to the GitHub repo so the twice-daily data commits deploy; (b) add `BZZOIRO_API_KEY` as a secret on the corners-desk repo too (repo secrets are per repo). Until (a), the live data stays at 10 Dec.
3. **Bzzoiro API probe**: DONE, results in `research/bzzoiro-probe.md`. Key saved (GitHub secret and cloud network secret). Referee history for La Liga and Serie A covers 2024/25 onwards (enough for a one-season test). Corners odds available (consensus, lines 7.5 to 11.5). A suspected gap in our per-match team yellow totals turned out to be manager cards, correctly left out. No fix needed (details in the probe note).
4. **Derby photo bug**: FIXED on the branch (not yet merged). `attach_photos` now requires every piece of a hyphenated surname on both spellings, so "C. Taylor" no longer gives Charlie Taylor's face to Corey Blackett-Taylor. Side effect: Spurs' L. Williams-Barnett gains his own photo. Tests in `data/test_bookings.py`.
4b. **Corey Blackett-Taylor two rows**: FIXED on the branch. `identities()` in build_bookings.py now joins two spellings only when each is the other's single BEST match (most written-out words shared), so "C. Blackett-Taylor" joins Corey, and "C. Taylor" (a tie) joins nobody. Also folded Lecce's N'Dri spellings and a Coventry Thomas-Asante appearance row; card totals unchanged in all four ledgers. Found along the way: `data/test_bookings.py` reported failures before its "one row per player" checks, so those could never fail. Moved the verdict to the end.
5. Decided and done, for reference: card magnets live (PL/LL/SA, ±10%); referee factor now priced from THIS season's record, shrunk towards the league (K=10), on every desk since 13 Dec 2026 (owner's decision): `scripts/ref-season.mjs` writes it onto the REFS rows (last season kept in l* columns) in the data refresh, fixtures and extra-feeds workflows; `check-ref-factor.mjs` tests it (+73 over last season's record, level with no factor).

## Owner preferences (keep)

Plain British English, segmented, short sentences, no em dashes or semicolons; betting answers end with "18+ only. Bet only what you're happy to lose. Help: BeGambleAware." Show the plan before building features; "merge" means ship. Never share the owner's email.

**Bookings reads (owner's choice, 14 December 2026).** Premier League reads price on fplcopilot's predicted XIs by default: call the fplcopilot connector's `get_predicted_lineups` for both clubs, match each name to the squad (`PLDCore.matchSquadName`, then surname), and price with `PLDCore.xiWeights` (starters `start`, bench `sub`) through the same `cardLambda`/`pCardFromLambda`/`teamCardMarkets` path as `scripts/accas.mjs` (referee via `refCardFactor`, opponent via `magnetFor`). Report any name that does not match, because a 10-man side prices low. fplcopilot covers only the next fantasy gameweek and the Premier League; for other leagues, or when it has moved on, use the owner's line-up screenshots or usual minutes and say which. Football Charts is for context only (possession, shots, corners); Scoutics adds nothing the desk lacks.

## Small open issue

- laliga.html was 405px wide on a 390px phone: FIXED on the branch (.fx-grid phone track minmax(0,1fr); guarded in check-mobile.mjs).
