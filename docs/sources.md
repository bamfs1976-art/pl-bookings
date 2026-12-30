# Source data and licences

> Moved unchanged from the old README.md on 8 September 2026 ("Source data note"). The README is now an orientation page; this file keeps the full prose.

## Source data note

Player form via API-Football. Club card rates come from API-Football for the Premier League and from football-data.co.uk for the other three leagues. The Premier League home and away card splits come from football-data.co.uk, 2025-26. Referee data from public sources. Built for research, not a betting guarantee.

Permitted data sources are: the MIT-licensed [epldata](https://github.com/pssguy/epldata) package, the [DataHub English Premier League mirror](https://github.com/datasets/football-datasets) of football-data.co.uk (PDDL), [openfootball](https://github.com/openfootball) (CC0), the official FPL API through this site's own proxy, [API-Football](https://www.api-football.com) and [Bzzoiro](https://sports.bzzoiro.com). **Nothing here is fetched, scraped or derived from FBref, WhoScored, FootyStats or Understat.** Bookmaker prices do reach this repository, by way of two APIs: the card lines in `data/*_odds.js` (API-Football) and the corner market chances below (Bzzoiro). Where a feature needs data only those carry, it takes the number by hand and says so — the promoted clubs' fouls-drawn figure goes in through the Import view, and the per-player backtest simply does not run. The full position is in the app's **Sources & licences** view.

## Penalties a game

The figures in `data/ref_pens.json` are typed in by hand from Betting Village Stats fixture cards, which are named in that file. No licence is claimed for them. They are shown in the referee tables and no price or chance uses them.

## Corner market chances

`data/corner_odds.js` comes from [Bzzoiro](https://sports.bzzoiro.com)'s free API (`data/fetch_corner_odds.py`), which gives a consensus total-corners price read from bookmakers. Its licence allows derived outputs and no raw redistribution (`research/bzzoiro-probe.md`). So only the over chance with the margin removed is stored: never a price, a bookmaker's name or a link. The site shows it on Corners and on each match page.
