/* Targets: which matches and which clubs to look at first this round.
 *
 * WHY THIS EXISTS. The desk prices every market a fixture has (the card
 * board, the fouls board, the goals grid) but shows them one fixture at a
 * time. A reader with ten matches in front of them wants the opposite cut:
 * across the round, where does each market stand out? That is a ranking over
 * numbers the desk already publishes, not a new model, and it lives here so
 * it can be tested under node like everything else in assets/.
 *
 * NOTHING HERE PRICES ANYTHING. Every probability passed in comes from the
 * desk's own wiring (teamCardBoard, simFor), so a fixture reads the same on
 * this page as on its card. This file only compares them.
 *
 * THE SCORE. For each market, a fixture's chance is compared with the rest of
 * the round: (p - round mean) / round spread. The fixture's lead angle is the
 * market where it stands furthest above its peers, and its score is that
 * distance mapped onto 0-100 (50 is an ordinary fixture, each spread above the
 * mean adds 20). Relative by design: "over 4.5 cards at 41%" means little
 * until you know the round averages 28%.
 *
 * Every function is pure. Null in, null out, and a missing market drops out of
 * the comparison rather than counting as nought.
 */
(function (root) {
  'use strict';

  /* The markets compared, in display order. `get` reads one fixture's inputs:
     `board` is the card board, `sim` the match model's grid summary. */
  var MARKETS = [
    { id: 'cards45', label: 'Over 4.5 cards', short: 'O4.5 cards',
      get: function (m) { return m.board && m.board.over ? m.board.over[4.5] : null; } },
    { id: 'btc', label: 'Both teams carded', short: 'Both carded',
      get: function (m) { return m.board ? m.board.bothCarded : null; } },
    { id: 'goals25', label: 'Over 2.5 goals', short: 'O2.5 goals',
      get: function (m) { return m.sim && m.sim.over ? m.sim.over[2.5] : null; } },
    { id: 'btts', label: 'Both teams to score', short: 'BTTS',
      get: function (m) { return m.sim ? m.sim.btts : null; } },
    { id: 'fav', label: 'Favourite to win', short: 'Favourite',
      get: function (m) {
        if (!m.sim) return null;
        var h = Number(m.sim.home), a = Number(m.sim.away);
        return isFinite(h) && isFinite(a) ? Math.max(h, a) : null;
      } }
  ];

  /* A spread floor. Ten fixtures can sit within a point of each other on a
     market, and dividing by a near-zero spread would hand a trivial lead a
     score of 100. Two percentage points is the smallest gap worth reading. */
  var MIN_SPREAD = 0.02;

  function num(v) {
    var n = Number(v);
    return v != null && isFinite(n) ? n : null;
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  /* Decimal fair odds for a probability: what a price with no margin pays.
     Null for anything that is not a live chance. */
  function fairOdds(p) {
    var x = num(p);
    if (x == null || x <= 0 || x >= 1) return null;
    return Math.round((1 / x) * 100) / 100;
  }

  function meanSd(values) {
    var v = values.filter(function (x) { return x != null; });
    if (!v.length) return null;
    var mean = v.reduce(function (s, x) { return s + x; }, 0) / v.length;
    var varc = v.reduce(function (s, x) { return s + (x - mean) * (x - mean); }, 0) / v.length;
    return { mean: mean, sd: Math.max(MIN_SPREAD, Math.sqrt(varc)), n: v.length };
  }

  function scoreFromZ(z) { return Math.round(clamp(50 + 20 * z, 0, 100)); }

  /* Rank a round. `rows` is [{key, h, a, board, sim, ...anything}], one per
     fixture. Returns {rows, baseline, best}:
       rows      each input row plus markets{id:{p, odds, z}}, angle, score,
                 sorted by score, highest first
       baseline  each market's round mean and spread
       best      each market's leading fixture, for the "best by market" strip
     A fixture with no market at all keeps its place at the foot with a null
     score, so an unmodelled match is visible rather than missing. */
  function rankMatches(rows) {
    var list = Array.isArray(rows) ? rows.filter(Boolean) : [];
    var baseline = {};
    MARKETS.forEach(function (mk) {
      baseline[mk.id] = meanSd(list.map(function (r) { return num(mk.get(r)); }));
    });
    var out = list.map(function (r) {
      var markets = {}, angle = null;
      MARKETS.forEach(function (mk) {
        var p = num(mk.get(r)), b = baseline[mk.id];
        if (p == null || !b) return;
        var z = b.n > 1 ? (p - b.mean) / b.sd : 0;
        markets[mk.id] = { p: p, odds: fairOdds(p), z: z };
        if (!angle || z > angle.z) angle = { id: mk.id, label: mk.label, p: p, z: z, mean: b.mean };
      });
      var copy = {};
      Object.keys(r).forEach(function (k) { copy[k] = r[k]; });
      copy.markets = markets;
      copy.angle = angle;
      copy.score = angle ? scoreFromZ(angle.z) : null;
      return copy;
    });
    out.sort(function (x, y) {
      if (x.score == null && y.score == null) return 0;
      if (x.score == null) return 1;
      if (y.score == null) return -1;
      if (y.score !== x.score) return y.score - x.score;
      return (y.angle.p || 0) - (x.angle.p || 0);
    });
    var best = MARKETS.map(function (mk) {
      var top = null;
      out.forEach(function (r) {
        var m = r.markets[mk.id];
        if (m && (!top || m.p > top.p)) top = { row: r, p: m.p, odds: m.odds };
      });
      return top ? { id: mk.id, label: mk.label, row: top.row, p: top.p, odds: top.odds,
        mean: baseline[mk.id] ? baseline[mk.id].mean : null } : null;
    }).filter(Boolean);
    return { rows: out, baseline: baseline, best: best };
  }

  /* ---- teams ----------------------------------------------------------- */

  var FINISHED = { FT: 1, AET: 1, PEN: 1 };
  var CALLED_OFF = { PST: 1, CANC: 1, ABD: 1, AWD: 1, WO: 1 };   // will not be played as listed

  /* This season's per-club record, from the fixture list and the feed's
     per-fixture counts (the same two files the stats pack averages). Only
     finished fixtures where the feed carries BOTH sides count, because the
     "drawn" columns read the opponent's line and half a fixture cannot say
     what the other side did.

     Each field keeps its own count, so a feed row missing corners does not
     drag a club's corner average down by counting as nought. */
  function teamSeason(fixtures, fxstats) {
    var acc = {};
    var FIELDS = ['cards', 'cardsDrawn', 'fouls', 'foulsDrawn', 'corners', 'cornersAgainst'];
    function slot(c) {
      if (!acc[c]) {
        acc[c] = { played: 0 };
        FIELDS.forEach(function (f) { acc[c][f] = { s: 0, n: 0 }; });
      }
      return acc[c];
    }
    function add(o, f, v) { if (v != null) { o[f].s += v; o[f].n += 1; } }
    function cards(side) {
      if (!side) return null;
      var y = num(side.yc), r = num(side.rc);
      if (y == null && r == null) return null;
      return (y || 0) + (r || 0);
    }
    (Array.isArray(fixtures) ? fixtures : []).forEach(function (f) {
      if (!f || !FINISHED[f.st] || !fxstats) return;
      var st = fxstats[String(f.id)];
      if (!st || !st[f.h] || !st[f.a]) return;
      [[f.h, f.a], [f.a, f.h]].forEach(function (pair) {
        var me = st[pair[0]], them = st[pair[1]], o = slot(pair[0]);
        o.played += 1;
        add(o, 'cards', cards(me));
        add(o, 'cardsDrawn', cards(them));
        add(o, 'fouls', num(me.fouls));
        add(o, 'foulsDrawn', num(them.fouls));
        add(o, 'corners', num(me.corners));
        add(o, 'cornersAgainst', num(them.corners));
      });
    });
    var out = {};
    Object.keys(acc).forEach(function (c) {
      var o = acc[c], row = { played: o.played };
      FIELDS.forEach(function (f) {
        row[f] = o[f].n ? Math.round((o[f].s / o[f].n) * 100) / 100 : null;
      });
      out[c] = row;
    });
    return out;
  }

  /* The labels a club earns, each for sitting in the league's top four on one
     column. Four, not five: a fifth of the league is not a standout. Ties at
     the cut all qualify. `higherIsLeaky` columns (the model's defence rating,
     where a bigger number concedes more) rank the same way. */
  var TAGS = [
    { id: 'magnet', label: 'Card magnet', col: 'cards',
      why: 'Among the four most-carded sides this season' },
    { id: 'draws', label: 'Draws cards', col: 'cardsDrawn',
      why: 'Opponents pick up the most cards against this side' },
    { id: 'fouls', label: 'Foul-heavy', col: 'fouls',
      why: 'Among the four sides committing the most fouls' },
    { id: 'corners', label: 'Corner engine', col: 'corners',
      why: 'Among the four sides winning the most corners' },
    { id: 'attack', label: 'Goal threat', col: 'attack',
      why: 'Among the four strongest attacks in the match model' },
    { id: 'leaky', label: 'Leaky', col: 'defence',
      why: 'Among the four weakest defences in the match model' }
  ];
  var TOP_N = 4;

  /* One row per club: the season record, the match model's ratings and the
     next fixture. `sim` is SIM_MODEL; `next` is {CODE: {opp, home, when,
     win, expCards}} built by the page from whatever it knows about the next
     round. Returns rows sorted by club code; the page sorts for display. */
  function teamRows(season, sim, next, clubs) {
    var codes = Array.isArray(clubs) && clubs.length ? clubs.slice()
      : Object.keys(season || {});
    var teams = (sim && sim.teams) || {};
    var rows = codes.map(function (c) {
      var s = (season && season[c]) || {};
      var t = teams[c] || {};
      return {
        c: c,
        played: s.played || 0,
        cards: num(s.cards), cardsDrawn: num(s.cardsDrawn),
        fouls: num(s.fouls), foulsDrawn: num(s.foulsDrawn),
        corners: num(s.corners), cornersAgainst: num(s.cornersAgainst),
        attack: num(t.attack), defence: num(t.defence),
        next: (next && next[c]) || null,
        tags: []
      };
    });
    TAGS.forEach(function (tag) {
      var vals = rows.map(function (r) { return r[tag.col]; })
        .filter(function (v) { return v != null; })
        .sort(function (x, y) { return y - x; });
      if (vals.length <= TOP_N) return;
      var cut = vals[TOP_N - 1];
      rows.forEach(function (r) {
        if (r[tag.col] != null && r[tag.col] >= cut) r.tags.push({ id: tag.id, label: tag.label, why: tag.why });
      });
    });
    return rows.sort(function (x, y) { return x.c < y.c ? -1 : x.c > y.c ? 1 : 0; });
  }

  /* Each club's next unfinished fixture in the committed list: the earliest
     by kick-off that has not finished. Null for a club with none left. */
  function nextFixtures(fixtures) {
    var out = {};
    (Array.isArray(fixtures) ? fixtures : [])
      .filter(function (f) { return f && !FINISHED[f.st] && !CALLED_OFF[f.st]; })
      .sort(function (x, y) { return String(x.d || '').localeCompare(String(y.d || '')); })
      .forEach(function (f) {
        if (!out[f.h]) out[f.h] = { fx: f, opp: f.a, home: true };
        if (!out[f.a]) out[f.a] = { fx: f, opp: f.h, home: false };
      });
    return out;
  }

  var API = {
    MARKETS: MARKETS, TAGS: TAGS, MIN_SPREAD: MIN_SPREAD,
    fairOdds: fairOdds, rankMatches: rankMatches,
    teamSeason: teamSeason, teamRows: teamRows, nextFixtures: nextFixtures
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.PLDTargets = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
