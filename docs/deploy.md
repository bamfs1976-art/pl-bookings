# Deploy to Netlify

> Moved unchanged from the old README.md on 8 September 2026 ("Deploy to Netlify"). The README is now an orientation page; this file keeps the full prose.

## Deploy to Netlify

Connect the `pl-bookings` repo (preferred — the `/api/fpl/*` proxy needs the Netlify Function, which a drag-and-drop deploy of the root also carries in `netlify/functions/`). Publish directory is the root, no build command. Only the raw harvest JSON in `data/` is gitignored — the generated `data/pl_data.js` is committed and deployed, and `index.html` loads it directly. No environment variables are required — optionally set `ANTHROPIC_API_KEY` to switch on the AI review of tracker picks (plus `SUPABASE_SERVICE_ROLE_KEY` for the daily cap, `AI_DAILY_CAP` to change it, and `SUPABASE_URL`/`SUPABASE_PUBLISHABLE_KEY` if not using the defaults). The same `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` also switch on the **Live prediction accuracy** calibration loop (run `supabase/plb_predictions.sql` once); the hourly logger and its schedule are declared in `netlify.toml`.

## The old address

The site moved to `flagandcard.netlify.app` with the change of name. The old
address is kept by a second, tiny Netlify site made from `ops/old-address`. It
answers programs with the new site's data and sends people to the same page at
the new address. Its `sw.js` clears the saved copy out of phones and browsers.

- Put it in the same Netlify team as the main site. Netlify refuses a proxy
  between teams.
- Drag the folder on to Netlify, or link the repository and set the base
  directory to `ops/old-address`.
- The main site publishes this whole repository, so the first rule in
  `_redirects` answers 404 for `/ops/`.
- Settings saved in a browser, and alerts, belong to an address. They do not
  move with the site.
