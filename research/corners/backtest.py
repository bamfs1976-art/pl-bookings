#!/usr/bin/env python3
"""Corners backtest: does a simple corners model beat the league average?

    python3 research/corners/backtest.py

Walks research/corners/record.json forward a day at a time (only what was
known before kick-off). Each side's expected corners = the league's home or
away corners a game x its own corners won (weighted towards the league with K
games) x the opponent's corners conceded. Totals are scored with a negative
binomial (dispersion r) because corners spread a little wider than Poisson.
K and r are fitted on 2018/19-2022/23; 2023/24-2025/26 are the unseen test.

RESULT (9 December 2026, first run K=20; the committed grid now picks K=30, a
little better again): model beats the league-average baseline on the
unseen seasons in all three leagues, but modestly: Brier on the 8.5-11.5 lines
0.2281 -> 0.2256 (about 1.1%), log-likelihood +24.5 over 2,967 matches
(PL +4.2, LL +13.6, SA +6.6); calibration good (45% said, 46.5% happened);
predictions slightly too spread (8.6 -> 8.9 actual, 11.0 -> 10.7); "which side
wins more corners" right 65.4% v 60.6% for always-home. Team strength (goal
difference) adds nothing. The asserts below fail if a rebuilt record changes
that picture, so the sister site's claims stay true.
"""
import json, math
from pathlib import Path

REC = json.loads(Path(__file__).with_name("record.json").read_text())
LINES = (8.5, 9.5, 10.5, 11.5)


def walk(K):
    out = []
    for S in REC["seasons"]:
        rows = sorted(S["matches"], key=lambda r: r[0])
        T, lh, la, n, i = {}, 0, 0, 0, 0
        while i < len(rows):
            day, batch = rows[i][0], []
            while i < len(rows) and rows[i][0] == day:
                batch.append(rows[i]); i += 1
            if n >= 30:
                Lh, La = lh / n, la / n
                L = (Lh + La) / 2
                for d, h, a, hc, ac, hg, ag in batch:
                    th, ta = T.get(h), T.get(a)
                    if not th or not ta or th["n"] < 5 or ta["n"] < 5:
                        continue
                    sh = lambda t, k: (t[k] + K * L) / (t["n"] + K) / L
                    out.append(dict(lg=S["league"], train=int(S["season"][2:4]) < 23, hc=hc, ac=ac,
                                    base=Lh + La,
                                    mh=Lh * sh(th, "f") * sh(ta, "a"), ma=La * sh(ta, "f") * sh(th, "a")))
            for d, h, a, hc, ac, hg, ag in batch:
                for t, f_, a_ in ((h, hc, ac), (a, ac, hc)):
                    x = T.setdefault(t, dict(n=0, f=0, a=0)); x["n"] += 1; x["f"] += f_; x["a"] += a_
                lh += hc; la += ac; n += 1
    return out


def nb(k, mu, r):
    p = r / (r + mu)
    return math.lgamma(k + r) - math.lgamma(r) - math.lgamma(k + 1) + r * math.log(p) + k * math.log(1 - p)


def p_over(line, mu, r):
    return 1 - sum(math.exp(nb(k, mu, r)) for k in range(int(line) + 1))


def score(u, model, r):
    ll = br = 0.0
    for v in u:
        mu = v["mh"] + v["ma"] if model else v["base"]
        t = v["hc"] + v["ac"]
        ll += nb(t, mu, r)
        br += sum((p_over(L, mu, r) - (t > L)) ** 2 for L in LINES)
    return ll, br / (4 * len(u))


best = max(((score([v for v in walk(K) if v["train"]], True, r)[0], K, r)
            for K in (5, 12, 20, 30) for r in (40, 60, 80)))
_, K, R = best
U = walk(K)
test = [v for v in U if not v["train"]]
bl, bb = score(test, False, R)
ml, mb = score(test, True, R)
print(f"fitted K={K}, r={R}; unseen {len(test)} matches: log-lik gain {ml - bl:+.1f}, Brier {bb:.4f} -> {mb:.4f}")
for lg in ("PL", "LL", "SA"):
    u = [v for v in test if v["lg"] == lg]
    a, b = score(u, False, R), score(u, True, R)
    print(f"  {lg}: {len(u)} matches, log-lik gain {b[0] - a[0]:+.1f}, Brier {a[1]:.4f} -> {b[1]:.4f}")
    assert b[0] > a[0], f"{lg}: the corners model no longer beats the league average on unseen seasons"
assert mb < bb, "the corners model no longer improves the line probabilities"
print("corners backtest OK")
