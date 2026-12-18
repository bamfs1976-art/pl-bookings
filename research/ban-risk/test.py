"""Do players one yellow from a Premier League ban get booked more or less than their record says?

python3 -I research/ban-risk/test.py <folder of vaastav merged_gw.csv files named <season>.csv>
Walks each season forward by kickoff. A player's expected rate for an appearance is his yellows per 90 in his LATER games that
season with no ban close, pulled towards the league rate with K games. (A rate from earlier
games is biased: reaching 4 yellows early partly means bad luck, so it overstates him.)
Expected yellows = that rate x minutes played. Groups by his league yellows going in and the
club's match number (ban cut-offs: 5 yellows within 19 club games, 10 within 32).
"""
import csv, sys, os, math, collections
D = sys.argv[1]; K = 10.0
seasons = sorted(f[:-4] for f in os.listdir(D) if f[:4].isdigit() and f.endswith('.csv'))
G = collections.defaultdict(lambda: [0.0, 0.0, 0, 0.0])  # group -> obs, exp, n, mins
def add(key, y, e, mins):
    g = G[key]; g[0] += y; g[1] += e; g[2] += 1; g[3] += mins
for s in seasons:
    rows = list(csv.DictReader(open(os.path.join(D, s + '.csv'), encoding='utf-8', errors='replace')))
    opp = collections.defaultdict(dict)  # fixture -> {home?: opponent}
    for r in rows: opp[r['fixture']][r['was_home'] in ('True', 'true', '1')] = r['opponent_team']
    def team(r):
        h = r['was_home'] in ('True', 'true', '1'); o = opp[r['fixture']]
        return o.get(False) if h else o.get(True)  # home side = opponent of the away rows
    tfix = collections.defaultdict(dict)
    for r in rows:
        t = team(r)
        if t: tfix[t][r['fixture']] = r['kickoff_time']
    idx = {}
    for t, fx in tfix.items():
        for i, f in enumerate(sorted(fx, key=fx.get), 1): idx[(t, f)] = i
    live = [r for r in rows if float(r['minutes'] or 0) > 0]
    r0 = sum(float(r['yellow_cards']) for r in live) / (sum(float(r['minutes']) for r in live) / 90)
    P = collections.defaultdict(lambda: [0, 0.0]); apps = []
    for r in sorted(live, key=lambda r: r['kickoff_time']):
        t = team(r); m = idx.get((t, r['fixture'])); c = P[r['element']][0]
        risk = bool(m) and ((c == 4 and m <= 19) or (c == 9 and m <= 32))
        apps.append((r, m, c, risk)); P[r['element']][0] += int(float(r['yellow_cards'])); P[r['element']][1] += float(r['minutes'])
    # baseline: the player's yellows per 90 in his LATER games this season with no ban close
    after = collections.defaultdict(lambda: [0.0, 0.0]); base = [None] * len(apps)
    for i in range(len(apps) - 1, -1, -1):
        r, m, c, risk = apps[i]; a = after[r['element']]
        base[i] = (a[0] + K * r0) / (a[1] / 90 + K)
        if not risk: a[0] += float(r['yellow_cards']); a[1] += float(r['minutes'])
    for i, (r, m, c, risk) in enumerate(apps):
        y = float(r['yellow_cards']); mins = float(r['minutes'])
        e = base[i] * mins / 90
        half = 'early' if s < '2021' else 'late'
        if m and m <= 19 and c in (2, 3, 4):
            add(('cut19', c), y, e, mins); add(('cut19', c, half), y, e, mins)
            if c == 4: add(('cut19-4', 'games 17-19' if m >= 17 else 'games 1-16'), y, e, mins)
        if m and 20 <= m <= 32 and c == 4: add(('after19', 4), y, e, mins)
        if m and m <= 32 and c in (8, 9): add(('cut32', c), y, e, mins); add(('cut32', c, half), y, e, mins)
print(f"seasons {seasons[0]} to {seasons[-1]} ({len(seasons)})")
def show(k):
    o, e, n, mins = G[k]
    if not n: return
    se = math.sqrt(max(o, 1)) / e
    print(f"  {str(k):34s} apps {n:5d}  avg mins {mins/n:4.0f}  booked {o:5.0f} v expected {e:6.1f}  ratio {o/e:.2f} (+/- {1.96*se:.2f})")
print("Before the 19-game cut-off (5 yellows = 1-match ban), by yellows going in:")
for c in (2, 3, 4): show(('cut19', c))
for c in (2, 3, 4):
    for h in ('early', 'late'): show(('cut19', c, h))
print("On 4 yellows, by timing:"); show(('cut19-4', 'games 1-16')); show(('cut19-4', 'games 17-19')); show(('after19', 4))
print("Before the 32-game cut-off (10 yellows = 2-match ban):")
for c in (8, 9): show(('cut32', c))
for c in (8, 9):
    for h in ('early', 'late'): show(('cut32', c, h))
