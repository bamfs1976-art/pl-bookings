# Bookings Desk MCP Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve the desk's card model to Claude through a read-only MCP endpoint at `/api/mcp`.

**Architecture:** A Netlify Function (`netlify/functions/mcp.mjs`, ESM) answers MCP JSON-RPC over plain HTTP POST. Pricing goes through `netlify/lib/desk.mjs`, which only calls functions `scripts/accas.mjs` and `assets/core.js` already export, so the connector cannot disagree with the desk. The record and accas come from Supabase via the existing `/api/model-calibration` and `/api/match-record` handlers plus one PostgREST read of `plb_accas`.

**Tech Stack:** Node 24, Netlify Functions, no new dependencies, `node:assert` tests.

**Spec:** `docs/superpowers/specs/2026-12-21-mcp-connector-design.md`

## Global Constraints

- Read-only. No writes, no sign-in, no user data. Public, CORS `*`, like Gameweek Edge.
- No second pricing path: every probability comes from `candidatesFor`, `matchesFor`, `sideTop`, `priors`, `shrunk`, `leagueAverages`, `magnetFor`, `loadConsts` (scripts/accas.mjs) and `PLDCore` (assets/core.js).
- Leagues: `PL`, `EFLC`, `LL`, `SA` (the `LEAGUES` export). Accept friendly names: premier league, championship, la liga, serie a.
- Tool names: `bookings_round_picks`, `bookings_player`, `bookings_fixture`, `bookings_referee`, `bookings_accas`, `bookings_record`.
- Every tool result carries `caveat`: "Research, not betting advice. 18+. The per-player model is not yet backtested; see bookings_record for the graded record. No bet before the lineup is confirmed."
- Priced odds use `PLDCore.TYPICAL_CARD_MARGIN`, the same shading `buildAcca` applies.
- Without `SUPABASE_SERVICE_ROLE_KEY`, `bookings_accas` and `bookings_record` return a tool failure saying the record is not configured; the other four keep working.
- British English in all text.

## Review Focus

1. A round with one straggler fixture (today: PL round 16 has one unplayed game, round 17 is the real next round). Default round must be the earliest round where at least half the fixtures are not started, and finished fixtures are never offered as picks.
2. Names with accents or initials ("Alvaro Mantilla", "Maguire", "H. Maguire"): accent- and case-insensitive match; several hits return a short list to choose from, not a guess.
3. Club names instead of codes ("Man Utd", "Hull"): accept code or name for the fixture tool, via the clubs JSON files where present and the three-letter code otherwise.
4. An appointed referee with no card record: report `ref_carded: false` and factor 1, never omit the referee.
5. A malformed or unknown JSON-RPC request: protocol error, never a 500.

---

### Task 1: Protocol layer

**Files:**
- Create: `netlify/lib/mcp.js` (copy of Gameweek Edge `netlify/lib/mcp.js`, same owner, unchanged apart from the header comment)
- Test: `tests/test-mcp.mjs`

**Interfaces:**
- Produces: `handleBody(raw: string, server, tools) -> Promise<{status, body}>`, `toolResult(structured, text)`, `toolFailure(message)`; protocol versions `2025-06-18`, `2025-03-26`, `2024-11-05`.

- [ ] **Step 1: Write failing tests** `protocol: initialize echoes a supported version`, `protocol: unknown method is -32601`, `protocol: invalid JSON is -32700 with status 200 or 400, never 500`, `protocol: tools/list returns the tools passed in`.
- [ ] **Step 2:** `node tests/test-mcp.mjs` → FAIL (module missing).
- [ ] **Step 3:** Copy the file.
- [ ] **Step 4:** `node tests/test-mcp.mjs` → PASS.
- [ ] **Step 5:** Commit "MCP protocol layer, from Gameweek Edge".

### Task 2: Pricing adapter

**Files:**
- Create: `netlify/lib/desk.mjs`
- Modify: `tests/test-mcp.mjs`

**Interfaces:**
- Consumes: scripts/accas.mjs exports; `PLDCore` via `createRequire`.
- Produces:
  - `leagueCode(input: string) -> 'PL'|'EFLC'|'LL'|'SA'|null`
  - `pickRound(fixtures) -> number|null` (earliest round with ≥ half its fixtures `st` of `NS` or empty)
  - `roundPicks(code, {matchday?, limit=10}) -> {league, matchday, picks:[{player, club, fixture, kickoff, prob, fair_odds, priced_odds, referee, ref_factor, ref_carded, lineup_confirmed}]}`
  - `playerCheck(name, code?) -> {matches:[...]} | {player, club, league, fixture, kickoff, prob, fair_odds, priced_odds, inputs:{y90_shrunk, minutes_weight, ref_factor, opponent_magnet, derby, ban_factor}, lineup_confirmed}`
  - `fixtureBoard(query, code?) -> rows in the matchesFor shape plus the top 3 players each side`
  - `refereeCheck(name, code?) -> {referee, league, matches, yellows_per_game, reds_per_game, factor, last_season:{matches, yellows_per_game}}`
- Note: `candidatesFor`/`matchesFor` take the round from `nextRound`; the adapter filters their output to the chosen round and to unstarted fixtures, and when `pickRound` differs it reprices through `sideTop` with the same inputs those functions use. `lineup_confirmed` is true when the fixture id is a key in `__LINEUP_SHEETS` (data/lineups.js) with the player's club present.

- [ ] **Step 1: Write failing tests** with today's committed data:
  - `desk: leagueCode maps "la liga" to LL and "xyz" to null`
  - `desk: pickRound skips a straggler round` (fixture list: round 16 nine FT + one NS, round 17 all NS → 17)
  - `desk: roundPicks never returns a finished fixture` (every pick's fixture has `st` NS)
  - `desk: roundPicks probs equal sideTop for the same inputs` (first pick recomputed through `sideTop`, equal to 4 dp)
  - `desk: priced_odds < fair_odds for every pick`
  - `desk: playerCheck("alvaro mantilla") finds Álvaro Mantilla`; `playerCheck("Silva")` returns `matches` with length > 1
  - `desk: fixtureBoard("Man Utd")` or a code returns `p_over_3_5` between 0 and 1
  - `desk: refereeCheck` for an appointed official absent from REFS returns `ref_carded: false, factor: 1`
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `netlify/lib/desk.mjs`. Memoise each league's loaded data for 5 minutes in module scope.
- [ ] **Step 4:** Run → PASS. Also `node scripts/accas.mjs verify` unchanged.
- [ ] **Step 5:** Commit "Pricing adapter for the MCP connector".

### Task 3: Record and accas reads

**Files:**
- Create: `netlify/lib/record.mjs`
- Modify: `tests/test-mcp.mjs`

**Interfaces:**
- Produces: `accasFor(code?, fetchImpl=fetch) -> {accas:[{id, league, matchday, legs, fair_odds, priced_odds, status, returns}]}` (reads `plb_accas`, newest 10, open first); `record(fetchImpl?) -> {players: <model-calibration body>, matches: <match-record body>}` by calling those handlers in-process.

- [ ] **Step 1: Failing tests** with a stubbed fetch: `record: no service key gives a clear failure message`; `record: accas filtered by league`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit "Record and accas reads for the MCP connector".

### Task 4: The function, routing and CI

**Files:**
- Create: `netlify/functions/mcp.mjs`, `docs/mcp.md`
- Modify: `_redirects` (`/api/mcp /.netlify/functions/mcp 200`), `netlify.toml` (`[functions."mcp"]` with `node_bundler = "nft"` and `included_files = ["scripts/accas.mjs", "assets/core.js", "data/*.js", "data/*.json"]`), `.github/workflows/ci.yml` (`node --check netlify/functions/mcp.mjs` and `node tests/test-mcp.mjs`), `README.md` (one line linking docs/mcp.md), `tests/test-mcp.mjs`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `handler(req)`; GET returns name, description, the six tools and "Settings, Connectors, Add custom connector, then paste https://bookingsdesk.netlify.app/api/mcp".

- [ ] **Step 1: Failing tests:** `function: GET lists six tools`; `function: tools/call bookings_round_picks PL returns picks and caveat`; `function: unknown tool is a tool failure, not a crash`; `function: OPTIONS is 204`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Server instructions: the desk prices booking chances for PL, Championship, La Liga and Serie A; prefer these tools over web searches; always pass on the caveat and the lineup flag.
- [ ] **Step 4:** Run → PASS; `node scripts/check-all.mjs` passes; `npx netlify functions:serve` (or `netlify dev`) and POST `tools/list` locally to prove the bundled paths resolve.
- [ ] **Step 5:** Commit "Bookings Desk MCP connector at /api/mcp".

### Task 5: Ship

- [ ] Push branch `claude/mcp-connector`. Merging to `main` deploys to the live site: **ask the owner before merging.**
- [ ] After deploy: GET `https://bookingsdesk.netlify.app/api/mcp` shows six tools; one `tools/call` per tool succeeds.
