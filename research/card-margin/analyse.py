"""Card margin test. Plan and pass mark: README.md.
Usage: python3 analyse.py <folder of StrikerAPI price files> <folder of FPL files>
The price files are licensed data and stay out of this public repo."""
import csv, glob, json, random, re, statistics as st, sys, unicodedata
from collections import defaultdict

GAMES = {17: '401878735 401879195 401878736 401878732 401878733 401878731 401878734 401879196 401879197 401878737'.split(),
         18: '401879189 401879194 401878730 401879187 401879188 401879191 401879193 401879192 401879186 401879190'.split()}
MD = {g: md for md, gs in GAMES.items() for g in gs}
# Spellings that differ between the price feed and FPL, checked by hand.
# Two of them also join one player whom the bookmakers name differently.
ALIAS = {'Yeremi Pino': 'Yeremy Pino', 'Ben Gannondoak': 'Ben Doak', 'Kaine Kesler': 'Kaine Hayden'}
EXTRA = {'ø': 'o', 'đ': 'd', 'ł': 'l', 'ı': 'i', 'ß': 'ss', 'æ': 'ae'}

def toks(s):
    s = ''.join(EXTRA.get(c, c) for c in s.lower())
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if not unicodedata.combining(c))
    return [t for t in re.split(r'[^a-z]+', s.replace("'", '').replace('’', '')) if len(t) > 1]

def implied(a):
    return 100 / (a + 100) if a > 0 else -a / (-a + 100)

def load_prices(folder):
    out = defaultdict(dict); meta = {}; late = 0; seen = set()
    for f in glob.glob(folder + '/*.txt'):
        try: d = json.load(open(f))
        except ValueError: continue
        d = d[0] if isinstance(d, list) else d
        if not isinstance(d, dict) or 'props' not in d: continue
        for p in d['props']:
            if p['game_id'] not in MD or p['market'] != 'player_to_receive_card': continue
            k = (p['game_id'], ALIAS.get(p['player_name'], p['player_name']), p['bookmaker'])
            if k in seen: continue
            seen.add(k)
            if p['minutes_before_scheduled_start'] <= 0 and not p['is_pregame']: late += 1; continue
            out[k[:2]][p['bookmaker']] = implied(p['over_odds']); meta[k[:2]] = p['team']
    return out, meta, late

def load_results(folder, md):
    teams = {r['player_id']: r.get('team_code') for r in csv.DictReader(open(f'{folder}/2026-2027-{md}-players.csv'))}
    rows = list(csv.DictReader(open(f'{folder}/2026-2027-{md}-player_gameweek_stats.csv')))
    return [dict(name=r['first_name'] + ' ' + r['second_name'], web=r['web_name'], team=teams.get(r['id']),
                 min=int(float(r['minutes'])), card=(int(float(r['yellow_cards'])) + int(float(r['red_cards']))) > 0,
                 y=int(float(r['yellow_cards'])), r=int(float(r['red_cards']))) for r in rows]

def score(a, b, web):
    A, B, W = set(toks(a)), set(toks(b)), set(toks(web))
    return len(A & B) * 2 + len(A & W) + (1 if toks(a)[-1:] == toks(b)[-1:] else 0) + (1 if toks(a)[:1] == toks(b)[:1] else 0)

def summarise(rows):
    i = st.mean(r['imp'] for r in rows); a = st.mean(r['card'] for r in rows); return i, a, 1 - a / i

def boot(rows, n=10000, seed=1):
    by = defaultdict(list)
    for r in rows: by[r['game']].append(r)
    S = [(sum(r['imp'] for r in v), sum(r['card'] for r in v)) for v in by.values()]
    rnd = random.Random(seed); o = []
    for _ in range(n):
        s = [rnd.choice(S) for _ in S]; o.append(1 - sum(x[1] for x in s) / sum(x[0] for x in s))
    o.sort(); return o[int(.025 * n)], o[int(.975 * n)]

def main(pf, rf):
    prices, team, late = load_prices(pf)
    print('matches', len({k[0] for k in prices}), 'priced players', len(prices), 'late prices dropped', late)
    code = {}; rows = []; unmatched = []; notplayed = 0
    for md in (17, 18):
        res = load_results(rf, md); played = [r for r in res if r['min'] > 0]
        print('MD', md, 'played', len(played), 'minutes', sum(r['min'] for r in played), 'yellow', sum(r['y'] for r in played), 'red', sum(r['r'] for r in played), 'carded', sum(r['card'] for r in played))
        used = {}
        cand = [(score(k[1], r['name'], r['web']), k, j) for k in prices if MD[k[0]] == md for j, r in enumerate(res)]
        cand = sorted((c for c in cand if c[0] >= 4), key=lambda c: -c[0]); done = {}
        for s, k, j in cand:
            if k in done or j in used: continue
            done[k] = j; used[j] = k
        for k in prices:
            if MD[k[0]] != md: continue
            if k not in done: unmatched.append((md, k[1], team[k])); continue
            r = res[done[k]]
            if r['min'] == 0: notplayed += 1; continue
            rows.append(dict(game=k[0], player=k[1], fpl=r['name'], imp=st.median(prices[k].values()), card=int(r['card']), books=prices[k], min=r['min']))
        miss = [r['name'] for j, r in enumerate(res) if r['card'] and j not in used]
        print('   carded with no price matched:', miss)
    print('unmatched priced names', len(unmatched), unmatched)
    print('weak links', [(r['player'], r['fpl']) for r in rows if toks(r['player'])[-1:] != toks(r['fpl'])[-1:]])
    print('first names differ', sorted({(r['player'], r['fpl']) for r in rows if toks(r['player'])[:1] != toks(r['fpl'])[:1]}))
    print('did not play', notplayed, 'graded', len(rows))
    bands = [('MAIN 25%+', .25, 2), ('all', 0, 2), ('<15', 0, .15), ('15-25', .15, .25), ('25-35', .25, .35), ('35+', .35, 2)]
    for n, lo, hi in bands:
        v = [r for r in rows if lo <= r['imp'] < hi]
        if len(v) < 5: print(n, len(v)); continue
        i, a, m = summarise(v); l, h = boot(v)
        print(f'{n:10} n={len(v):4} carded={sum(r["card"] for r in v):3} implied={i:.3f} actual={a:.3f} margin={m:.3f} [{l:.3f}, {h:.3f}]')
    print('Extra, not in the plan: 60 minutes or more')
    for n, lo in (('25%+', .25), ('all', 0)):
        v = [r for r in rows if r['min'] >= 60 and r['imp'] >= lo]; i, a, m = summarise(v); l, h = boot(v)
        print(f'{n:10} n={len(v)} implied={i:.3f} actual={a:.3f} margin={m:.3f} [{l:.3f}, {h:.3f}]')
    for b in ('draftkings', 'williamhill'):
        v = [dict(r, imp=r['books'][b]) for r in rows if b in r['books']]; w = [r for r in v if r['imp'] >= .25]
        for n, x in ((b + ' all', v), (b + ' 25%+', w)):
            i, a, m = summarise(x); l, h = boot(x); print(f'{n:18} n={len(x)} implied={i:.3f} actual={a:.3f} margin={m:.3f} [{l:.3f}, {h:.3f}]')

main(*sys.argv[1:3])
