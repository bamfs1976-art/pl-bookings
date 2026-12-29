---
name: verify
description: Check a Bookings Desk change by running the tests and guards and opening the pages in a browser. Use before calling any code, model or data change done, and again after a deploy. Not needed for documents alone.
---

# Verify a Bookings Desk change

Run everything from the repo root. This skill checks. It never merges, pushes or deploys.

## 1. Tests and guards

```bash
fail=0
for t in tests/test-*.mjs; do node "$t" || { echo "FAILED $t"; fail=1; }; done
for t in data/test_*.py; do python3 "$t" || { echo "FAILED $t"; fail=1; }; done
node scripts/check-all.mjs || fail=1
[ $fail = 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED"
```

This takes about a minute. Never weaken or skip a guard to get a pass. If a data update broke one, check whether the data is wrong first.

## 2. Open the pages

```bash
python3 -m http.server 8123 > /tmp/desk.log 2>&1 & SERVER=$!
sleep 1
NODE_PATH="$(npm root -g)" node .claude/skills/verify/page-check.cjs http://127.0.0.1:8123 today.html index.html eflc.html laliga.html seriea.html corners.html
kill $SERVER
```

This loads each page at phone width and reports script errors and sideways overflow. It needs Playwright and Chrome. The local server has no `/api` routes, so the Premier League page uses its saved data.

Then open the screen you changed and try to break it:

- a match with no referee named, and one with a referee we have no record for
- a promoted club, and a player with very few minutes
- line-ups pending, then confirmed
- a postponed match, and a round with no matches
- 390px wide, in light and dark

## 3. If a price changed

- Run the test in `research/<topic>/` and quote its interval.
- List five players and three matches before and after. Explain any big move.
- Check the same player shows the same price on his league page and on Today.
- Confirm the record version changed, so old and new results stay apart.

## 4. After a deploy the owner approved

- Confirm Netlify's live commit matches the merged commit.
- Ask the Bookings Desk connector for the next round. Check the round, dates and referees are current.
- Data-only commits can wait up to 6 hours to go live. That is expected, not a fault. Team sheets (`data/lineups.js`) are the exception: they deploy straight away, so look into a late one.

Some cloud sessions can't reach the live site. If a check is refused, don't retry another way. Report "live site not checked".

## 5. Report

Keep it short:

- **Result:** pass, fail or part checked.
- **Ran:** each command and what it showed.
- **Tried to break:** what you tried and what happened.
- **Not checked:** anything skipped and why.

If something failed, give the actual error. Never report a check you didn't run.
