# The MCP connector

`https://flagandcard.netlify.app/api/mcp` lets Claude (or any assistant that
speaks MCP) answer card questions from this desk's own model. Add it once:
Claude, Settings, Connectors, Add custom connector, paste the address.

## Tools

| Tool | Answers |
|---|---|
| `bookings_round_picks` | The likeliest bookings in a league's next round, with fair and priced odds, referee, derby and lineup status. |
| `bookings_player` | One player's chance in his next fixture and every input behind it. |
| `bookings_fixture` | A fixture's card board: expected cards, over lines, both teams carded, booking points, top risks each side. |
| `bookings_referee` | An official's card record, how often his matches had 4+ cards or 2+ for both sides, the factor applied for him and his next appointment. |
| `bookings_accas` | The logged trebles and how each leg went. |
| `bookings_record` | The graded player and match record, the same numbers `/record` shows. |

Every answer carries the caveat: research not advice, 18+, the per-player
model is not yet backtested, no bet before the lineup is confirmed.

## How it stays honest

- No maths in the connector. `netlify/lib/desk.mjs` calls only what
  `scripts/accas.mjs`, `assets/core.js` and `assets/plmodel.js` export.
- The Premier League is priced through `assets/plmodel.js`, the model the
  Premier League page and `/today` use. `prob` is a player's chance in that match, his
  likely minutes and the chance that he does not play allowed for, in every league, and matches the shared pages. A Premier
  League player also has `prob_full_match`, his chance if he plays the full match, which
  matches the Premier League page. The
  other three divisions use the shrink-then-hazard path their desks use.
  The pages, the record and the connector all price through `assets/pricing.js`,
  so the record saves the number the pages show.
- One deliberate difference from the acca logger: the default round is the
  earliest with at least half its fixtures unstarted (a lone straggler is not
  "this round").
- The record began again at zero when it started saving the pages'
  numbers. Results from before are given apart, as `older`, and never added in.
- A confirmed team sheet reprices a fixture the way the pages do: both
  sheets must resolve against the squads (`PLDCore.lineupRoles`), and then
  the named XI's minutes replace last season's. One starter a side may be
  missing from our list. He counts in the match totals as an average starter,
  or as an average goalkeeper if the ten we list have none. Players that sheet
  does not name are left off round picks and top risks. The board
  says so in `starters_not_listed` and `note_lineup`. Asked about one of those
  players, it gives `starting: null` and says so in `note_lineup`.
- A player the injury feed lists as out for that match (injured or banned) is
  left off round picks and top risks, and gets no price of his own. He is named
  under `out` with the reason. A doubt stays, flagged in `availability`. A
  confirmed team sheet that names him beats the feed. Until the sheets are in, most of
  his minutes go to his team-mates, so their chances rise a little and the match total
  stays about where it was. A doubt's own chance is lower.
- `chance_plays` in a player's `inputs` is the chance that he plays at all. It is left
  out once the team sheets are in.
- `note_injuries` appears when the injury list is missing or more than 48 hours old. No
  marks are used then.
- `availability_listed: false` means the feed names nobody for that match yet.
  It does not mean everyone is fit.
- The record tool needs `SUPABASE_SERVICE_ROLE_KEY` (already set for
  `/api/model-calibration`). The accas tool reads with the public key.

## Files

`netlify/functions/mcp.mjs` (tools and HTTP), `netlify/lib/mcp.js` (protocol,
shared with Gameweek Edge), `netlify/lib/desk.mjs` (pricing),
`netlify/lib/record.mjs` (record and accas), `tests/test-mcp.mjs`.
The function uses Netlify Functions API v2 (a default export, routed by its own `config.path`), because the v1 `handler` form is transpiled to CommonJS and cannot carry the top-level await in `scripts/accas.mjs`. The bundler inlines `accas.mjs` into the function file, so `accas.mjs` finds the repository root by looking for `assets/core.js` rather than assuming `..`.
