/* The chance a player plays, worked out a second way, for the checks.
 *
 * PLDCore.playingShares goes round and round until a side's minutes add up. This
 * looks for the one number that makes them add up, from the rule as it is written in
 * research/playing-chance/README.md, so a check does not test the code with itself.
 *
 * `w` is each man's usual share of a match and `marks` his mark for this one.
 * It gives { plays, mins, share, short }, as the site's own does. */
export function byHand(w, marks = []) {
  const mins = w.map((x) => 0.416 + 0.532 * x);
  const start = w.map((x, i) => {
    if (!x) return 0;
    const odds = -0.547 + 2.049 * x + 1.996 * Math.min(0.4, x) - ({ OUT: 3.879, DOUBT: 2.098 }[marks[i]] || 0);
    return Math.exp(odds) / (1 + Math.exp(odds));
  });
  const at = (g) => start.map((x, i) => (marks[i] ? x : Math.min(0.97, x * g)));
  const total = (p) => p.reduce((t, x, i) => t + x * mins[i], 0), want = w.reduce((a, b) => a + b, 0);
  let lo = 0, hi = 1e6;
  for (let n = 0; n < 200; n++) { const g = (lo + hi) / 2; if (total(at(g)) < want) lo = g; else hi = g; }
  const plays = at(hi);
  return { plays, mins, share: plays.map((x, i) => x * mins[i]), short: Math.max(0, want - total(plays)) };
}
