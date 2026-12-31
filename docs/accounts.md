# Accounts, pick sync and the AI review

> Moved unchanged from the old README.md on 8 September 2026 ("Accounts and pick sync (Supabase)" and "AI review of picks (optional)"). The README is now an orientation page; this file keeps the full prose.

## Accounts and pick sync (Supabase)

Sign-in is optional and everything works signed out. The app uses the same Supabase project as Gameweek Edge (the publishable key is public-safe; RLS does the protecting). Picks live in `plb_picks`, locked to `auth.uid() = user_id` on every policy. On first sign-in, local and cloud picks merge (a settled result beats pending), then the merged set is pushed back up.

One-time setup in the Supabase project: run `supabase/plb_picks.sql` in the SQL editor, and add the deployed site URL, followed by `/**`, to Authentication → URL Configuration → Redirect URLs so confirmation and reset emails return here. Leave the Site URL alone, because it belongs to Gameweek Edge. Until the table exists, sign-in still works and picks simply stay local.

### Links in emails

Password reset and sign-up confirmation both return to `/pl`, the only page with account code. `scripts/check-accounts.mjs` checks all of this.

- The first script in `index.html` (`PLDAuthLink`) takes the sign-in out of the address before the router runs. The Supabase client's own `detectSessionInUrl` is off. It reads the address too late, and it clears it by adding a history entry, which leaves the token one Back away.
- A reset link's sign-in is held by a separate client, not the shared one, until a password is saved. So a sign-in in another tab can't change whose password is set, and opening a link signs nobody out.
- Escape or a tap outside hides the form, and the account button brings it back. Cancel ends it, and so does signing out while it is hidden. A reload keeps it, in that tab, for an hour from opening the link. After the hour the link and the form are dropped, by a timer or on coming back to the tab.
- An ordinary new tab does not see the form. A duplicated tab does, because browsers copy `sessionStorage`, and it can also save a password for the same account until the hour is up.
- If the browser is already signed in as somebody else, that person stays signed in and is named. Swapping them would merge one person's picks into the other's account.
- Anybody can write a link that carries the sign-in of an account they own. So a sign-up link signs in by itself only if this browser asked for that same address in the last 24 hours (`plb_signup_asked`, cleared once used, when out of date, and on any sign-in or sign-out). Otherwise it asks "Sign in as X?" and says that picks saved in this browser will be added. Until the click, nothing is stored or uploaded. A confirmation opened in another browser gets the question too. The reset form names the account and says the same about picks before Save.
- `adopt()` is the only code that signs a browser in from a link. It needs a click on "Sign in", Save on a form that said so, or that note. The click counts only for the account named and for who was signed in when the words were drawn. An error, or not knowing who is signed in, is never a yes.
- If somebody signs in or out while a window is open, its words are redrawn. Save checks again first, and if the words are out of date it redraws them and changes nothing.
- A server fault or no connection while a link is checked offers "Try again" and keeps a reset link, over a reload too. Only a refusal is called an expired link.
- "Forgot password?" gives one answer for every outcome that could depend on the address. Supabase only reaches its email limits, or a failed send, for an address that has an account. Only "too many requests" from this connection and no connection get their own words.

## AI review of picks (optional)

The one feature worth keeping from a retired sibling app (see [decisions.md](decisions.md)), ported with the key handled properly. With three or more settled picks, the Tracker tab can send them to `netlify/functions/insights.js` (routed at `/api/insights`), which calls the Anthropic API **server-side** with `ANTHROPIC_API_KEY` from the Netlify environment and returns a short performance read — strongest and weakest markets, odds and staking patterns, three concrete adjustments. The key never reaches the browser, the prompts are fixed in the function, and only whitelisted pick fields are sent. Without the environment variable the function answers 501 and the app explains the feature is off; nothing else depends on it.

The endpoint is protected: it **requires a signed-in Supabase session** (the client sends the access token, the function verifies it against `SUPABASE_URL/auth/v1/user`), CORS is scoped to the site's own origin rather than `*`, and there's a per-user daily cap (default 10, override with `AI_DAILY_CAP`). The cap uses the `plb_ai_usage` table — run `supabase/plb_ai_usage.sql` once (RLS deny-all; only the service role touches it) and set `SUPABASE_SERVICE_ROLE_KEY` in the Netlify environment. Without the service key the review stays auth-required but uncapped. Optional envs: `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (both default sensibly). The function falls back to a pinned secondary model if the primary id disappears, and surfaces the upstream error reason on failure.
