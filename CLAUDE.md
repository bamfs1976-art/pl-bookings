# Flag & Card: brief for Claude

Player-bookings research at flagandcard.netlify.app, for the Premier League, Championship, La Liga and Serie A.
Static pages and vanilla JavaScript. No build step.

## Merging and releasing

- Work on a branch. Pushing to `main` deploys the live site.
- Merge only when the owner says so. A yes covers that change only, not later ones.
- Bots commit data to `main` all day. Fetch and bring in `origin/main` before you push. On data conflicts, take theirs.
- Raise `VERSION` in `sw.js` when an asset changes, or phones keep the old one.
- Before you call work done, run the `verify` skill (`.claude/skills/verify/SKILL.md`).

## Changing the card model

- Write the test and its pass mark down before you run it. Put both in `research/<topic>/README.md`.
- Judge on seasons the change wasn't fitted on. Compare with the live model, the base rate and "leave this factor out".
- A factor that only ties with leaving it out hasn't earned its place. Tell the owner so.
- Report results that failed as well.
- Changing any price needs the owner's yes, even when it passes.
- Change one thing at a time where you can. Give each new version its own record name and never pool two versions of one league. The all-leagues total adds each league on its own current version, and says so.
- Say how many graded forecasts the live version has before quoting its record. An older version's results aren't its results.
- All maths lives in `assets/core.js` as pure, tested functions. Pages, accas and the connector reuse it. Never copy it.

## Data

- Check the data is current before you trust it. A failed job can leave old data looking normal.
- Tell the owner about stale or missing data straight away, before anything else.
- Never fill a gap with an invented number. Report any player or referee name that doesn't match.
- Never edit generated files in `data/` by hand. The next refresh overwrites them. There are two exceptions. `transfers.json` is kept by hand. `appointments.json` takes hand edits too, but the fixtures job also writes it, and a published appointment replaces a hand entry for the same match.
- Use only the sources allowed in `docs/sources.md`.

## Fixed decisions

- No pick is live until the line-up is confirmed.
- Every page and card with a probability carries the 18+ line. No tipping language.
- Grade on players' cards only. Cards for managers and staff don't count.
- No European desk.
- No secrets in the repo or the browser. This repo is public.

## Writing

British English, plain words and short sentences. No em dashes and no hype.

## Where to look

- `README.md`: overview and index of the docs.
- `docs/model.md`: the model. Its dated section on the full-match conversion (21 December 2026) replaces older formulas there and in the README.
- `docs/guards.md`: what each check protects.
- `docs/HANDOFF.md`: open items, but it is dated. Check `git log` before you believe "not merged".
