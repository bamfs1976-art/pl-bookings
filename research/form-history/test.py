"""Should a player's booking price use his card history from before this season?

python3 -I research/form-history/test.py <folder with <season>.csv (vaastav merged_gw) and raw_<season>.csv (players_raw)>

Prompted by StatsHub/bet365 (20 Dec 2026): bookmakers price Florentino at 35%
and Yates at 27% on long histories; the desk, on this season alone pulled towards
the position average (shrink K=6 games), had them at 8% and 10%.

Walk forward a match at a time. For every appearance, each model forecasts a
yellow-card rate per 90 from games BEFORE it; expected yellows = rate x minutes.
Scored by Poisson log-likelihood. Settings are chosen on 2017-18 to 2020-21 and
judged, unchanged, on 2021-22 to 2025-26.

  A (the desk): this season's yellows, pulled to the position mean with K=6.
  B: the same, but pulled towards the player's OWN last-season rate (itself
     pulled to the position mean with K2) instead of the position mean.
  C: his last N appearances across seasons, pulled to the position mean with K.
"""
import csv, sys, os, math, collections
D = sys.argv[1]
seasons = sorted(f[:-4] for f in os.listdir(D) if f[:4].isdigit() and f.endswith('.csv'))
num = lambda x: float(x) if x not in (None, '', 'nan') else 0.0
apps = []   # (season_idx, kickoff, code, pos, mins, y)
for si, s in enumerate(seasons):
    raw = {r['id']: r for r in csv.DictReader(open(os.path.join(D, 'raw_' + s + '.csv'), encoding='utf-8', errors='replace'))}
    for r in csv.DictReader(open(os.path.join(D, s + '.csv'), encoding='utf-8', errors='replace')):
        m = num(r['minutes'])
        if m <= 0: continue
        p = raw.get(r['element'])
        if not p: continue
        apps.append((si, r['kickoff_time'], p['code'], p['element_type'], m, num(r['yellow_cards'])))
apps.sort(key=lambda a: (a[0], a[1]))

def run(K=6.0, K2=6.0, N=50, Kc=6.0, KA=6.0):
    """Returns per-season log-likelihood for A, B, C."""
    ll = {k: collections.defaultdict(float) for k in 'ABC'}
    n = collections.defaultdict(int)
    cur = {}                # code -> [y, mins] this season
    last = {}               # code -> [y, mins] last season
    hist = collections.defaultdict(collections.deque)  # code -> deque of (y, mins)
    pos_tot = collections.defaultdict(lambda: [0.0, 0.0])   # pos -> [y, mins] all seasons so far
    si_prev = -1
    for si, ko, code, pos, m, y in apps:
        if si != si_prev:
            last = cur; cur = {}; si_prev = si
        pt = pos_tot[pos]
        pm = pt[0] / (pt[1] / 90) if pt[1] > 900 else 0.17
        c = cur.get(code, [0.0, 0.0]); l = last.get(code)
        rA = (c[0] + KA * pm) / (c[1] / 90 + KA)   # the desk, K=6 unless asked
        prior = pm if not l else (l[0] + K2 * pm) / (l[1] / 90 + K2)
        rB = (c[0] + K * prior) / (c[1] / 90 + K)
        h = hist[code]; hy = sum(a for a, _ in h); hm = sum(b for _, b in h)
        rC = (hy + Kc * pm) / (hm / 90 + Kc)
        if si >= 1:
            for k, r in (('A', rA), ('B', rB), ('C', rC)):
                mu = max(r, 1e-6) * m / 90
                ll[k][si] += y * math.log(mu) - mu
            n[si] += 1
        cur.setdefault(code, [0.0, 0.0]); cur[code][0] += y; cur[code][1] += m
        h.append((y, m))
        if len(h) > N: h.popleft()
        pt[0] += y; pt[1] += m
    return ll, n

split = next(i for i, s in enumerate(seasons) if s >= '2021')
fit = range(1, split); test = range(split, len(seasons))
tot = lambda ll, k, rng: sum(ll[k][s] for s in rng)
# choose settings on the fit seasons
bestB = max(((tot(run(K=k, K2=k2)[0], 'B', fit) - tot(run(K=k, K2=k2)[0], 'A', fit)), k, k2)
            for k in (6, 10, 15, 25) for k2 in (3, 6, 10))
bestC = max(((tot(run(N=nn, Kc=kc)[0], 'C', fit) - tot(run(N=nn, Kc=kc)[0], 'A', fit)), nn, kc)
            for nn in (38, 76, 114, 152, 228) for kc in (3, 6, 10, 15))
print(f"seasons {seasons[0]}..{seasons[-1]}; fitted on {seasons[1]}..{seasons[split-1]}, judged on {seasons[split]}..{seasons[-1]}")
print(f"B chosen: K={bestB[1]} (weight on the prior), K2={bestB[2]}; fit gain {bestB[0]:+.1f}")
print(f"C chosen: last {bestC[1]} appearances, K={bestC[2]}; fit gain {bestC[0]:+.1f}")
llB, n = run(K=bestB[1], K2=bestB[2]); llC, _ = run(N=bestC[1], Kc=bestC[2])
print("unseen seasons, log-likelihood gain over the desk (A):")
for s in test:
    print(f"  {seasons[s]}: appearances {n[s]:5d}  B {llB['B'][s]-llB['A'][s]:+7.1f}   C {llC['C'][s]-llC['A'][s]:+7.1f}")
print(f"  total:            B {tot(llB,'B',test)-tot(llB,'A',test):+7.1f}   C {tot(llC,'C',test)-tot(llC,'A',test):+7.1f}")
# also: does the desk's own K=6 beat a different K on this-season only? (sanity)
for k in (3, 10, 15):
    a = run(KA=k)[0]
    print(f"  (this season only, K={k}: {tot(a,'A',test)-tot(llB,'A',test):+.1f} against the desk's K=6)")
# calibration of the winner on the unseen seasons: forecast v actual by fifth
def calib(N, Kc):
    rows = []
    cur = {}; hist = collections.defaultdict(collections.deque); pos_tot = collections.defaultdict(lambda: [0.0, 0.0])
    for si, ko, code, pos, m, y in apps:
        pt = pos_tot[pos]; pm = pt[0] / (pt[1] / 90) if pt[1] > 900 else 0.17
        h = hist[code]; hy = sum(a for a, _ in h); hm = sum(b for _, b in h)
        rC = (hy + Kc * pm) / (hm / 90 + Kc)
        if si >= split: rows.append((rC * m / 90, y))
        h.append((y, m))
        if len(h) > N: h.popleft()
        pt[0] += y; pt[1] += m
    rows.sort(); k = len(rows) // 5
    for i in range(5):
        part = rows[i * k:(i + 1) * k]
        print(f"  fifth {i+1}: forecast {sum(a for a,_ in part)/len(part):.3f} a game, actual {sum(b for _,b in part)/len(part):.3f}")
print("C on unseen seasons, forecast against actual yellows per appearance:")
calib(bestC[1], bestC[2])

# THE FAIR COMPARISON. Part of any gain above is only "pull harder towards the
# position mean": this season alone with a larger K also beats K=6. So tune the
# this-season-only K on the fit seasons too, and ask whether history adds
# anything beyond THAT.
bestA = max((tot(run(KA=k)[0], 'A', fit), k) for k in (6, 10, 15, 20, 25, 35, 50))
base = run(KA=bestA[1])[0]
llB2, _ = run(K=bestB[1], K2=bestB[2]); llC2, _ = run(N=bestC[1], Kc=bestC[2])
print(f"this season only, best K on the fit seasons: {bestA[1]}")
print("unseen seasons, gain over THAT (history's own contribution):")
for s in test:
    print(f"  {seasons[s]}: B {llB2['B'][s]-base['A'][s]:+7.1f}   C {llC2['C'][s]-base['A'][s]:+7.1f}")
print(f"  total: B {tot(llB2,'B',test)-tot(base,'A',test):+7.1f}   C {tot(llC2,'C',test)-tot(base,'A',test):+7.1f}")

# BUILDABLE VARIANT (22 Dec 2026). The last-N-appearances window needs each
# player's appearances this season, one FPL request per player per refresh.
# Season TOTALS are what FPL and the archive publish, so test the shape the
# desk can actually ship: this season so far plus the previous S full seasons'
# totals, pulled to the position mean with K.
def run_seasons(S=1, K=15.0):
    ll = collections.defaultdict(float)
    tot_s = {}      # (season, code) -> [y, mins] full-season totals
    for si, ko, code, pos, m, y in apps:
        t = tot_s.setdefault((si, code), [0.0, 0.0]); t[0] += y; t[1] += m
    cur = {}; pos_tot = collections.defaultdict(lambda: [0.0, 0.0]); si_prev = -1
    for si, ko, code, pos, m, y in apps:
        if si != si_prev: cur = {}; si_prev = si
        pt = pos_tot[pos]; pm = pt[0] / (pt[1] / 90) if pt[1] > 900 else 0.17
        c = cur.get(code, [0.0, 0.0]); hy, hm = c[0], c[1]
        for back in range(1, S + 1):
            t = tot_s.get((si - back, code))
            if t: hy += t[0]; hm += t[1]
        r = (hy + K * pm) / (hm / 90 + K)
        if si >= 1:
            mu = max(r, 1e-6) * m / 90
            ll[si] += y * math.log(mu) - mu
        cur.setdefault(code, [0.0, 0.0]); cur[code][0] += y; cur[code][1] += m
        pt[0] += y; pt[1] += m
    return ll
print("buildable: this season + previous S full seasons' totals")
for S in (1, 2):
    best = max((sum(run_seasons(S, k)[s] for s in fit), k) for k in (6, 10, 15, 25))
    ll = run_seasons(S, best[1])
    per = ' '.join(f"{ll[s]-base['A'][s]:+.0f}" for s in test)
    print(f"  S={S} K={best[1]}: v best this-season-only {sum(ll[s] for s in test)-tot(base,'A',test):+.1f}  (by season {per});"
          f"  v C {sum(ll[s] for s in test)-tot(llC2,'C',test):+.1f}")
