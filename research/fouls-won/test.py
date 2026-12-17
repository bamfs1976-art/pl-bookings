import csv, sys, math, glob, os
D = sys.argv[1]
num = lambda x: float(x) if x not in (None, '', 'nan', 'NaN') else None
team_of = {}
for r in csv.DictReader(open(os.path.join(D, 'players.csv'), encoding='utf-8')):
    team_of[r['player_id']] = r['team_code']
matches = {}
for g in range(1, 39):
    for r in csv.DictReader(open(os.path.join(D, f'm_{g}.csv'), encoding='utf-8')):
        if r.get('finished') not in ('True', 'true', '1'): continue
        h, a = str(int(float(r['home_team']))), str(int(float(r['away_team'])))
        matches[r['match_id']] = dict(d=r['kickoff_time'], h=h, a=a, hy=num(r['home_yellow_cards']), ay=num(r['away_yellow_cards']), starters={h: [], a: []}, rows=[])
for g in range(1, 39):
    for r in csv.DictReader(open(os.path.join(D, f'pms_{g}.csv'), encoding='utf-8')):
        m = matches.get(r['match_id'])
        if not m: continue
        mins, wf = num(r['minutes_played']), num(r['was_fouled'])
        if mins is None or mins <= 0: continue
        m['rows'].append((r['player_id'], mins, wf or 0.0))
        t = team_of.get(r['player_id'])
        if num(r['start_min']) == 0 and t in m['starters']: m['starters'][t].append(r['player_id'])
order = sorted(matches.values(), key=lambda m: m['d'])
K = 5.0
P = {}  # player -> [mins, fouled]
T = {}  # team -> [n, earned, drawn]
lY = lN = 0; lMin = lWf = 0.0
units = []; short = 0
i = 0
while i < len(order):
    day = order[i]['d'][:10]; batch = []
    while i < len(order) and order[i]['d'][:10] == day: batch.append(order[i]); i += 1
    if lN >= 30:
        L = lY / (2 * lN); mu = lWf / (lMin / 90)
        for m in batch:
            for x, o, oy in ((m['h'], m['a'], m['ay']), (m['a'], m['h'], m['hy'])):
                X, O = T.get(x), T.get(o)
                if not X or not O or X[0] < 5 or O[0] < 5 or oy is None: continue
                st = m['starters'][x]
                if len(st) < 10: short += 1; continue
                fw = 0.0
                for p in st:
                    mm, ff = P.get(p, [0.0, 0.0])
                    fw += (ff + K * mu) / (mm / 90 + K)
                fw *= 11 / len(st)
                base = (O[1] + K * L) / (O[0] + K) * ((X[2] + K * L) / (X[0] + K)) / L
                units.append(dict(y=oy, base=base, fw=fw, late=m['d'][5:7] in ('01','02','03','04','05')))
    for m in batch:
        if m['hy'] is None: continue
        for x, mine, theirs in ((m['h'], m['hy'], m['ay']), (m['a'], m['ay'], m['hy'])):
            t = T.setdefault(x, [0, 0, 0]); t[0] += 1; t[1] += mine; t[2] += theirs
        lY += m['hy'] + m['ay']; lN += 1
        for p, mins, wf in m['rows']:
            q = P.setdefault(p, [0.0, 0.0]); q[0] += mins; q[1] += wf; lMin += mins; lWf += wf
c0 = sum(u['y'] for u in units) / sum(u['base'] for u in units)
res = lambda a: sum(u['y'] - c0 * u['base'] for u in a) / len(a)
s = sorted(units, key=lambda u: u['fw']); n3 = len(s) // 3
print(f"{len(units)} team-matches ({short} skipped for an incomplete sheet); league {lWf/(lMin/90):.2f} fouls won per 90")
print(f"XI fouls won a game: bottom-third median {s[n3//2]['fw']:.1f}, top-third median {s[-1-n3//2]['fw']:.1f}")
b, mid, t = res(s[:n3]), res(s[n3:2*n3]), res(s[-n3:])
print(f"opponent yellows v the team-level baseline: bottom {b:+.2f}, middle {mid:+.2f}, top {t:+.2f}; gap {t-b:+.2f} (gate +0.20)")
mf = sum(u['fw'] for u in units) / len(units)
def ll(u, beta):
    sy = sum(v['y'] for v in u); sm = sum(v['base'] * (v['fw'] / mf) ** beta for v in u); c = sy / sm
    return sum(v['y'] * math.log(c * v['base'] * (v['fw'] / mf) ** beta) - c * v['base'] * (v['fw'] / mf) ** beta for v in u)
tr = [u for u in units if not u['late']]; te = [u for u in units if u['late']]
best = max((ll(tr, b / 10), b / 10) for b in range(-10, 31))
print(f"fitted on Aug-Dec ({len(tr)}): exponent {best[1]:.1f}; unseen Jan-May ({len(te)}): log-likelihood gain {ll(te, best[1]) - ll(te, 0):+.2f} over the team-level baseline")
for lab, u in (('Aug-Dec', tr), ('Jan-May', te)):
    s2 = sorted(u, key=lambda v: v['fw']); k = len(s2) // 3
    print(f"  {lab}: top-third minus bottom-third {res(s2[-k:]) - res(s2[:k]):+.2f}")
