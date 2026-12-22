# Bookings Desk MCP connector: design

Approved by the owner in chat, 21 December 2026.

## Intent

Let Claude (or any assistant that speaks MCP) answer card-market questions from
Bookings Desk's own model, rather than from web searches and other people's
tipsters. The owner asks in chat; the connector returns the desk's numbers. This
is the "odds, data, projections" recipe from the Monster.bet pitch, applied to
the markets the desk covers.

## Goals

- One address, `https://bookingsdesk.netlify.app/api/mcp`, added once as a
  custom connector.
- Six read-only tools across PL, Championship, La Liga and Serie A:
  1. **Round picks**: the top card candidates for a league's next round, with
     probability, fair odds, priced odds (desk margin), referee and fixture.
  2. **Player check**: one player's card chance in his next fixture, with the
     inputs behind it (shrunk yellows per 90, expected minutes weight, referee
     factor, opponent magnet, derby, ban-risk factor).
  3. **Fixture board**: expected cards, over 3.5/4.5/5.5, both teams carded,
     both sides 2+, booking points over 35.5/45.5/55.5, referee, derby.
  4. **Referee check**: an official's card record and the factor he applies.
  5. **Accas**: the accas logged for the round, as `scripts/accas.mjs` writes them.
  6. **Track record**: the graded player and match record, from the same reads
     `/api/model-calibration` and `/api/match-record` serve.
- Every pick carries whether the lineup is confirmed, and every answer carries
  the standing caveats: research not advice, 18+, and the per-player model is
  not yet backtested (docs/backtest.md).

## Non-goals

- No writes, no sign-in, no user data, no bet placement.
- No new modelling. No Champions League.
- Not listed or promoted on the site for now (owner did not ask; can follow).

## Anti-goals

- A second pricing path. If a number the connector returns differs from the
  desk, the connector is wrong. It must call the same functions
  `scripts/accas.mjs` and `assets/core.js` already export.
- Hiding the record. Picks without the track record beside them repeat the
  weakness criticised in the Monster pitch.

## Constraints

- Static site plus Netlify Functions (Node 24), deployed by git push to `main`.
- Data files are committed by the daily workflows; the function must bundle
  `data/**`, `assets/core.js` and `scripts/accas.mjs` through `included_files`.
- Supabase reads need `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (already
  set for the record functions). Without them the record and accas tools say so
  and the pricing tools keep working.

## Approaches

1. **Reuse `scripts/accas.mjs` in a Netlify Function, protocol copied from
   Gameweek Edge's `netlify/lib/mcp.js`** (chosen). One pricing path, already
   verified against the desks by `verify` and the guards. Stateless JSON-RPC
   over HTTP, same shape as the GWE connector the owner already uses.
2. Restate the maths inside the function. Rejected: a second pricing path is
   the anti-goal.
3. Prebuild a JSON snapshot in the daily workflow and serve it. Rejected for
   now: adds a build artefact and loses freshness on appointments between runs;
   the live computation is cheap (four datasets, memoised).

## Decided

- Public, read-only, unauthenticated, like the GWE connector (owner's GWE
  precedent; everything returned is already on the public site).
- Same tool naming style as GWE: `bookings_round_picks`, `bookings_player`,
  `bookings_fixture`, `bookings_referee`, `bookings_accas`, `bookings_record`.
- GET on the address returns a short human-readable description.

## Left to the builder

- Exact JSON field names in tool output (keep short; include units).
- Memo TTL (GWE uses 5 minutes).
- Fuzzy matching for player, club and referee names (use `C.matchRefName` for
  referees; accent- and case-insensitive substring for players).
