/* For the guards only: every league, the Premier League too, priced down the path
 * the other three share in assets/pricing.js. The breakdown, the text pack and the
 * live card arithmetic are the same for any league, so the guards run them on all
 * four squads. The site prices the Premier League through plmodel.js.
 */
export function sharedPath(A, C, file) {
  const real = A.loadLeague(file);
  if (!real) return null;
  /* No code, no Premier League model. MAGNET_LEAGUES still has to know the league. */
  const L = { ...real, pl: undefined, drawCache: {}, shareMin: (p) => p.min };
  if (real.pl) {
    A.PRICING.prepare(Object.assign(L, { code: '', bookings: null }));
    L.code = real.code; L.pl = undefined; L.shareMin = (p) => p.min;
    /* Its rate covers the two seasons before as well (PLDCore.historyRate). */
    for (const p of L.players) if (p._y90 != null && p.pm !== undefined) p._y90 = C.historyRate(p.yc, p.min, p.py, p.pm, L.prior(p.p));
  }
  const side = (short, factor, magnet) => {
    const s = A.PRICING.sideProbs(L, short, factor, null, magnet == null ? 1 : magnet);
    return s ? s.all.slice().sort((a, b) => b.prob - a.prob) : [];
  };
  const refOf = (fx) => L.refFor(fx.ref);
  return { L, players: L.players, refs: L.refs, fixtures: L.fixtures, avgs: C.leagueRates(L.refs), refOf, side,
    magnetFor: (fx, opp) => A.PRICING.magnetFor(L, fx, opp) };
}
