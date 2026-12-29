#!/usr/bin/env python3
"""Corners backtest: does a simple corners model beat the league average?

    python3 research/corners/backtest.py

Walks research/corners/record.json forward a day at a time (only what was
known before kick-off). Each side's expected corners = the league's home or
away corners a game x its own corners won (weighted towards the league with K
games) x the opponent's corners conceded. Totals are scored with a negative
binomial (dispersion r) because corners spread a little wider than Poisson.
K and r are fitted on 2018/19-2022/23; 2023/24-2025/26 are the unseen test.

RESULT (current, K=30, as in result.json): the model beats the league-average
baseline on the unseen seasons in all three leagues, but modestly: Brier on the
8.5-11.5 lines 0.2281 -> 0.2255 (about 1.1%), log-likelihood +26.4 over 2,967
matches (PL +5.3, LL +13.1, SA +7.9); "which side wins more corners", naming a
side only when the expected gap is at least 0.25, right 66.4% v 60.6% for
always-home. The first run (9 December 2026, K=20) is superseded: it found
calibration good (45% said, 46.5% happened) and predictions slightly too spread
(8.6 -> 8.9 actual, 11.0 -> 10.7). Team strength (goal difference) added
nothing. The asserts below fail if a rebuilt record changes that picture, so
the sister site's claims stay true.
"""
import datetime, json, math, sys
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
                    out.append(dict(d=d, lg=S["league"], train=int(S["season"][2:4]) < 23, hc=hc, ac=ac,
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

# THE DIRECTION CLAIM. The site names the side expected to win more corners
# (when the expected gap is at least 0.25). Measured on the unseen seasons,
# ties in actual corners left out; it must beat always picking the home side.
dec = [v for v in test if v["hc"] != v["ac"] and abs(v["mh"] - v["ma"]) >= 0.25]
right = sum((v["mh"] > v["ma"]) == (v["hc"] > v["ac"]) for v in dec) / len(dec)
nonties = [v for v in test if v["hc"] != v["ac"]]
home = sum(v["hc"] > v["ac"] for v in nonties) / len(nonties)
print(f"  more corners: named side right {right:.1%} of {len(dec)} matches "
      f"(always-home {home:.1%})")
assert right > home, "naming the side with more expected corners no longer beats always-home"

# THE WEEKLY ACCAS. The site builds a 6-fold (or longer) acca for over 8.5,
# 9.5 and 10.5 total corners from the week's highest model chances, one leg
# per match, from the weekend's matches (Friday to Sunday). Tested on the
# unseen seasons, one weekend at a time across the three leagues: the combined chance is the legs' chances multiplied, as the
# site shows it. The picked legs must go over more often than matches in
# general, and their chances must stay calibrated (within 3 points), or the
# site's acca chances are not honest.
ACCA_LINES, ACCA_FOLDS = (8.5, 9.5, 10.5), (6, 7, 8, 9, 10)
weeks = {}
for v in test:
    if datetime.date.fromisoformat(v["d"]).weekday() < 4:
        continue
    weeks.setdefault(datetime.date.fromisoformat(v["d"]).isocalendar()[:2], []).append(v)
acca = {}
for L in ACCA_LINES:
    all_rate = sum(v["hc"] + v["ac"] > L for v in test) / len(test)
    acca[str(L)] = dict(all_rate=round(all_rate, 4), folds={})
    for F in ACCA_FOLDS:
        n = pred = land = legp = legh = 0
        for wk in sorted(weeks):
            vs = sorted(weeks[wk], key=lambda v: (-p_over(L, v["mh"] + v["ma"], R), v["d"]))
            if len(vs) < F:
                continue
            ps = [p_over(L, v["mh"] + v["ma"], R) for v in vs[:F]]
            hits = [v["hc"] + v["ac"] > L for v in vs[:F]]
            n += 1; pred += math.prod(ps); land += all(hits); legp += sum(ps); legh += sum(hits)
        acca[str(L)]["folds"][str(F)] = dict(weeks=n, predicted=round(pred / n, 4), landed=land,
                                             leg_said=round(legp / (n * F), 4), leg_won=round(legh / (n * F), 4))
        if F == 6:
            print(f"  over {L} 6-fold: {n} weekends, said {pred / n:.1%} a weekend, landed {land} ({land / n:.1%}); "
                  f"legs said {legp / (n * F):.1%}, went over {legh / (n * F):.1%} (all matches {all_rate:.1%})")
            assert legh / (n * F) > all_rate, f"over {L}: the acca legs no longer beat matches in general"
            assert abs(legh - legp) / (n * F) < 0.03, f"over {L}: the acca leg chances are no longer calibrated"

# What the site quotes, and what tests/test-corners.mjs must reproduce through
# assets/corners.js. Written only when asked, so a CI run never dirties the tree.
result = dict(K=K, R=R, test_matches=len(test), brier_base=round(bb, 6), brier_model=round(mb, 6),
              loglik_gain=round(ml - bl, 3), direction_right=round(right, 4), direction_n=len(dec),
              always_home=round(home, 4), acca=acca,
              by_league={lg: dict(n=len([v for v in test if v["lg"] == lg]),
                                  gain=round(score([v for v in test if v["lg"] == lg], True, R)[0]
                                             - score([v for v in test if v["lg"] == lg], False, R)[0], 2))
                         for lg in ("PL", "LL", "SA")})
if "--write" in sys.argv:
    Path(__file__).with_name("result.json").write_text(json.dumps(result, indent=1) + "\n")
print("corners backtest OK")
