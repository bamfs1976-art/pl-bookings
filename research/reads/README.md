# Bookings-read scripts (chat reads, not the site)

Run from the repo root. They reuse the desk's own pricing (scripts/accas.mjs, assets/core.js).

- `node research/reads/xigw2.mjs research/reads/gw16b.json 16` : Premier League round 16 on
  predicted XIs (JSON: club -> {xi, bench}, from fplcopilot). Referees named off-feed are set in
  REFOVR at the top of the loop.
- `node research/reads/xiday.mjs <xi.json> <YYYY-MM-DD> <PL|LL|SA|EFLC>` : one day's games on
  supplied XIs (no bench = starters only).
- `node research/reads/d17ll.mjs` : the La Liga round 17 clash games on usual minutes.
