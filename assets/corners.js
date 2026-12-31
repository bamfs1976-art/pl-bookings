/* The corners model, moved from Corners Desk: the pure functions every
 * corners number comes from.
 *
 * The model is the one research/corners/backtest.py tests on 2,967 unseen matches:
 * each side's expected corners = the league's home (or away) corners a game
 * x its own corners won x the opponent's corners conceded, each shrunk
 * towards the league average with K games of weight. A match total is
 * priced with a negative binomial (dispersion R), because corners spread a
 * little wider than a Poisson.
 *
 * The pages feed it from the desk's own files: rowsFrom() and league() turn
 * a league's fixtures and fixture stats into rows, and priceIn() is what
 * pages and cards call for a price.
 *
 * tests/test-corners.mjs replays the backtest through THESE functions and
 * checks they reproduce the Python figures, so the site and the test cannot
 * drift apart.
 *
 * Works in the browser (window.CornersCore) and in Node (import).
 */
(function (root) {
  'use strict';

  var K = 30;            // shrinkage, in games (fitted on 2018/19-2022/23)
  var R = 60;            // negative binomial dispersion (fitted the same way)
  var MIN_LEAGUE = 30;   // league matches before any match is priced
  var MIN_TEAM = 5;      // games a club needs before its match is priced
  var LINES = [8.5, 9.5, 10.5, 11.5];
  var ACCA_LINES = [8.5, 9.5, 10.5];
  var ACCA_FOLDS = [6, 7, 8, 9, 10];
  var TESTED = ['PL', 'LL', 'SA'];   // leagues the backtest covers
  var NAMES = { PL: 'Premier League', EFLC: 'EFL Championship', LL: 'La Liga', SA: 'Serie A' };
  var FINISHED = ['FT', 'AET', 'PEN'];
  var CALLED_OFF = ['PST', 'CANC', 'ABD', 'AWD', 'WO'];   // never listed as upcoming
  var SINCE = 3 * 36e5;   // a match stays listed for three hours after kick-off
  var AHEAD = 8 * 864e5;  // and appears eight days before it
  var FRESH = 24 * 36e5;  // a market chance older than this is not shown

  function isTested(code) { return TESTED.indexOf(code) !== -1; }

  /* The rows dated strictly before the day of `iso`, so a match day, or a
     full kick-off time, never counts its own result. No date, no rows. */
  function before(rows, iso) {
    if (!iso) return [];
    var day = String(iso).slice(0, 10);
    return (rows || []).filter(function (r) { return String(r[0]) < day; });
  }

  /* rows: [[date, home, away, homeCorners, awayCorners], ...] already played.
     Given a date, only rows from before that day count (see before()), so a
     match is priced from what was known at kick-off. No date, every row. */
  function buildTable(rows, iso) {
    var t = { n: 0, hc: 0, ac: 0, teams: {} };
    (iso ? before(rows, iso) : rows || []).forEach(function (r) {
      var hc = Number(r[3]), ac = Number(r[4]);
      if (!isFinite(hc) || !isFinite(ac)) return;
      t.n += 1; t.hc += hc; t.ac += ac;
      side(t, r[1], hc, ac); side(t, r[2], ac, hc);
    });
    return t;
  }

  function side(t, code, won, conceded) {
    var x = t.teams[code] || (t.teams[code] = { n: 0, f: 0, a: 0 });
    x.n += 1; x.f += won; x.a += conceded;
  }

  /* Expected corners for each side, or null when the league or either club
     has too little history to price honestly. */
  function expected(table, home, away, k) {
    k = k == null ? K : k;
    if (!table || table.n < MIN_LEAGUE) return null;
    var th = table.teams[home], ta = table.teams[away];
    if (!th || !ta || th.n < MIN_TEAM || ta.n < MIN_TEAM) return null;
    var lh = table.hc / table.n, la = table.ac / table.n, L = (lh + la) / 2;
    var sh = function (x, key) { return (x[key] + k * L) / (x.n + k) / L; };
    var mh = lh * sh(th, 'f') * sh(ta, 'a');
    var ma = la * sh(ta, 'f') * sh(th, 'a');
    return { home: mh, away: ma, total: mh + ma, base: lh + la };
  }

  function lgamma(x) {
    // Lanczos approximation, accurate to ~1e-13 for x > 0.
    var g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
      771.32342877765313, -176.61502916214059, 12.507343278686905,
      -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
    x -= 1;
    var a = c[0], t = x + g + 0.5;
    for (var i = 1; i < g + 2; i++) a += c[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }

  function nbLogPmf(k, mu, r) {
    r = r == null ? R : r;
    var p = r / (r + mu);
    return lgamma(k + r) - lgamma(r) - lgamma(k + 1) + r * Math.log(p) + k * Math.log(1 - p);
  }

  /* P(total corners > line), for a .5 line. */
  function pOver(line, mu, r) {
    var s = 0;
    for (var k = 0; k <= Math.floor(line); k++) s += Math.exp(nbLogPmf(k, mu, r));
    return Math.min(1, Math.max(0, 1 - s));
  }

  /* The market's over chance from a pair of decimal prices, with the
     bookmaker's margin taken out in proportion. null if either is missing. */
  function marketOver(overOdds, underOdds) {
    var o = Number(overOdds), u = Number(underOdds);
    if (!(o > 1) || !(u > 1)) return null;
    var po = 1 / o, pu = 1 / u;
    return po / (po + pu);
  }

  /* One match's market chances, {line: over chance}, from data/corner_odds.js
     (margin already removed). null with no file, no build time, a file over
     24 hours old or nothing for this match. */
  function marketFor(odds, fixtureId, now) {
    if (!odds || !odds.fixtures) return null;
    var age = new Date(now).getTime() - Date.parse(odds.built);
    if (!(age <= FRESH)) return null;
    return Object.prototype.hasOwnProperty.call(odds.fixtures, fixtureId) ? odds.fixtures[fixtureId] : null;
  }

  /* Which side is expected to win more corners. Tested in the backtest as
     a direction only (the side with more expected corners), never as a
     probability. */
  function lean(exp) {
    if (!exp) return null;
    if (Math.abs(exp.home - exp.away) < 0.25) return 'even';
    return exp.home > exp.away ? 'home' : 'away';
  }

  /* Last n games for one club at one venue ('home', 'away' or 'all'):
     corners won and conceded a game, and the games themselves, newest first. */
  function form(rows, code, venue, n) {
    n = n || 5;
    var games = (rows || []).filter(function (r) {
      return (venue !== 'away' && r[1] === code) || (venue !== 'home' && r[2] === code);
    }).slice().sort(function (a, b) { return String(b[0]).localeCompare(String(a[0])); })
      .slice(0, n).map(function (r) {
        var home = r[1] === code;
        return { d: r[0], opp: home ? r[2] : r[1], home: home,
                 won: home ? r[3] : r[4], conceded: home ? r[4] : r[3] };
      });
    var w = 0, c = 0;
    games.forEach(function (g) { w += g.won; c += g.conceded; });
    return { games: games, won: games.length ? w / games.length : null,
             conceded: games.length ? c / games.length : null };
  }

  /* One fixture, priced end to end: what the pages show. odds, if any, is
     what marketFor() returned. */
  function priceFixture(rows, fx, odds) {
    var table = buildTable(before(rows, fx.d));
    var exp = expected(table, fx.h, fx.a);
    if (!exp) return null;
    var lines = LINES.map(function (line) {
      var ours = pOver(line, exp.total);
      var q = odds && odds[String(line)];
      var mkt = typeof q === 'number' ? q : null;
      return { line: line, ours: ours, market: mkt, diff: mkt == null ? null : ours - mkt };
    });
    return { exp: exp, lines: lines, lean: lean(exp) };
  }

  /* Played matches with both corner counts, as rows, oldest first. */
  function rowsFrom(fixtures, fxstats) {
    if (!fixtures || !fxstats) return [];
    return fixtures.slice().sort(byKickOff).map(function (f) {
      var s = fxstats[f.id] || {};
      var hc = (s[f.h] || {}).corners, ac = (s[f.a] || {}).corners;
      return FINISHED.indexOf(f.st) !== -1 && hc != null && ac != null
        ? [String(f.d).slice(0, 10), f.h, f.a, Number(hc), Number(ac)] : null;
    }).filter(Boolean);
  }

  function byKickOff(a, b) { return String(a.d).localeCompare(String(b.d)) || a.id - b.id; }

  /* One league as the corners pages use it, from a data frame's __data.
     null when the frame has no fixtures, so one league failing to load
     leaves the others working. */
  function league(code, data, now) {
    if (!data || !data.fixtures) return null;
    var at = new Date(now).getTime();
    var tbc = root.PLDCore ? root.PLDCore.kickoffTbc(data.fixtures) : null;
    var clubs = {};
    (data.CLUBS || []).forEach(function (c) { clubs[c.short] = { name: c.name, img: c.img }; });
    /* ahead is every match still to come this season, for the share card. */
    var ahead = data.fixtures.filter(function (f) {
      return FINISHED.indexOf(f.st) === -1 && CALLED_OFF.indexOf(f.st) === -1 && Date.parse(f.d) >= at - SINCE;
    }).sort(byKickOff).map(function (f) {
      return { id: f.id, d: f.d, r: f.r, h: f.h, a: f.a, tbc: !!(tbc && tbc.has(String(f.id))) };
    });
    var upcoming = ahead.filter(function (f) { return Date.parse(f.d) <= at + AHEAD; });
    return { code: code, name: NAMES[code], ahead: ahead, tested: isTested(code), clubs: clubs,
             played: rowsFrom(data.fixtures, data.fxstats), upcoming: upcoming };
  }

  /* The price of a match in a league, or null when there is no league data or
     the league is not tested. Pages and cards call this, never priceFixture. */
  function priceIn(L, fx, odds) {
    return L && L.tested ? priceFixture(L.played, fx, odds) : null;
  }

  /* A weekly acca for one line: the `folds` matches with the highest model
     chance of going over, one leg per match. cands: [{d, ours, market}, ...]
     (market may be null). The combined chance is the legs multiplied, as if
     the matches were independent; research/corners/backtest.py tests exactly this.
     null when the week has fewer matches than folds. */
  function acca(cands, folds) {
    var picked = (cands || []).filter(function (c) { return c && c.ours != null; })
      .slice().sort(function (a, b) { return b.ours - a.ours || String(a.d).localeCompare(String(b.d)); })
      .slice(0, folds);
    if (!folds || picked.length < folds) return null;
    var ours = 1, mkt = 1;
    picked.forEach(function (c) {
      ours *= c.ours;
      mkt = mkt == null || c.market == null ? null : mkt * c.market;
    });
    return { legs: picked, ours: ours, market: mkt };
  }

  /* The matches for one share card: the next round. A round here is three or
     more matches with one round number inside four days, the first of them
     within eight days of now; the soonest such round is the one shown. So one
     or two rearranged matches never stand for a round, and neither does a match
     played well before or after the rest of its own. With no such round it is
     every match in the next four days of play, one per club. */
  function nextRound(upcoming, now) {
    var at = new Date(now).getTime(), start = function (f) { return new Date(f.d).getTime(); };
    var fx = (upcoming || []).filter(function (f) { return start(f) > at; })
      .slice().sort(function (a, b) { return a.d.localeCompare(b.d); });
    var due = fx.filter(function (f) { return start(f) <= at + AHEAD; });
    if (!due.length) return [];
    var best = {};
    due.forEach(function (f) {
      var group = fx.filter(function (g) { return g.r === f.r && start(g) >= start(f) && start(g) <= start(f) + 4 * 864e5; });
      if (group.length >= 3 && !(best[f.r] && best[f.r].length >= group.length)) best[f.r] = group;
    });
    var rounds = Object.keys(best).map(function (r) { return best[r]; })
      .sort(function (a, b) { return a[0].d.localeCompare(b[0].d); });
    if (rounds.length) return rounds[0];
    var seen = {};
    return due.filter(function (f) {
      if (start(f) > start(due[0]) + 4 * 864e5 || seen[f.h] || seen[f.a]) return false;
      seen[f.h] = seen[f.a] = true;
      return true;
    });
  }

  /* Kinds of run, each tested on one game from the club's side. */
  var RUNS = [
    { key: 'conceded5', text: 'conceding 5+ corners', bad: true, test: function (g) { return g.conceded >= 5; }, show: function (g) { return String(g.conceded); } },
    { key: 'won6', text: 'winning 6+ corners', test: function (g) { return g.won >= 6; }, show: function (g) { return String(g.won); } },
    { key: 'more', text: 'winning the corner count', test: function (g) { return g.won > g.conceded; }, show: function (g) { return g.won + '-' + g.conceded; } },
    { key: 'total11', text: 'games with 11+ corners', test: function (g) { return g.won + g.conceded >= 11; }, show: function (g) { return String(g.won + g.conceded); } },
    { key: 'total8', text: 'games with 8 or fewer', test: function (g) { return g.won + g.conceded <= 8; }, show: function (g) { return String(g.won + g.conceded); } }
  ];

  /* A club's current run of one kind: the games, oldest first. */
  function run(rows, code, kind) {
    var games = form(rows, code, 'all', 999).games, out = [];
    for (var i = 0; i < games.length && kind.test(games[i]); i++) out.unshift(games[i]);
    return out;
  }

  /* Everything one league's share card shows. null when there is no league
     data, the league is not tested, no match is due or none can be priced.
     `chosen` is a round the reader picked, in place of the next one. */
  function shareCard(L, now, chosen) {
    if (!L) return null;
    var fixtures = (chosen || nextRound(L.ahead || L.upcoming, now)).map(function (fx) {
      var p = priceIn(L, fx, null);
      return p && { fx: fx, exp: p.exp, home: form(L.played, fx.h, 'home', 999), away: form(L.played, fx.a, 'away', 999) };
    }).filter(Boolean).sort(function (a, b) { return b.exp.total - a.exp.total; });
    if (!fixtures.length) return null;
    var totals = L.played.map(function (r) { return r[3] + r[4]; }), n = totals.length;
    var over = function (line) { return totals.filter(function (x) { return x > line; }).length / n; };
    var clubs = Object.keys(L.clubs).map(function (c) {
      var f = form(L.played, c, 'all', 999);
      return { code: c, n: f.games.length, won: f.won, conceded: f.conceded };
    }).filter(function (c) { return c.n; });
    var top = function (key) { return clubs.slice().sort(function (a, b) { return b[key] - a[key] || a.code.localeCompare(b.code); }).slice(0, 5); };

    // Longest run of each kind among clubs on the card, one run per club.
    var playing = {}, used = {}, runs = [];
    fixtures.forEach(function (f) { playing[f.fx.h] = playing[f.fx.a] = true; });
    RUNS.map(function (k) {
      return Object.keys(playing).map(function (c) { return { code: c, kind: k, games: run(L.played, c, k) }; });
    }).reduce(function (a, b) { return a.concat(b); }, [])
      .filter(function (r) { return r.games.length >= 3; })
      .sort(function (a, b) { return b.games.length - a.games.length || a.code.localeCompare(b.code); })
      .forEach(function (r) {
        if (runs.length === 4 || used[r.code] || used[r.kind.key]) return;
        used[r.code] = used[r.kind.key] = true;
        runs.push({ code: r.code, text: r.kind.text, bad: !!r.kind.bad, n: r.games.length, games: r.games.map(r.kind.show) });
      });

    // Every club's venue averages, so a colour means the same on any card.
    var venue = function (v, key) {
      return clubs.map(function (c) { return form(L.played, c.code, v, 999)[key]; })
        .filter(function (x) { return x != null; });
    };
    var gap = function (f) { return Math.abs(f.exp.home - f.exp.away); };
    var fits = [];
    fixtures.forEach(function (f) {
      fits.push({ code: f.fx.h, opp: f.fx.a, venue: 'home', won: f.home.won, conceded: f.away.conceded });
      fits.push({ code: f.fx.a, opp: f.fx.h, venue: 'away', won: f.away.won, conceded: f.home.conceded });
    });
    return {
      spread: { hw: venue('home', 'won'), hc: venue('home', 'conceded'), aw: venue('away', 'won'), ac: venue('away', 'conceded') },
      fixtures: fixtures, games: n, average: totals.reduce(function (a, b) { return a + b; }, 0) / n,
      over95: over(9.5), over105: over(10.5), won: top('won'), conceded: top('conceded'), runs: runs,
      oneWay: fixtures.slice().sort(function (a, b) { return gap(b) - gap(a); })[0],
      fit: fits.sort(function (a, b) { return (b.won + b.conceded) - (a.won + a.conceded); })[0]
    };
  }

  /* The order of matches on Today, as a new array. 'cards' is most expected
     cards first. 'corners' is most expected corners first, with ties and the
     matches that have no corner number (cornersOf gives null) in card order. */
  function sortMatches(rows, key, cardsOf, cornersOf) {
    var out = rows.slice().sort(function (a, b) { return cardsOf(b) - cardsOf(a); });
    if (key !== 'corners') return out;
    return out.map(function (row) {
      var c = cornersOf(row);
      return { row: row, c: c == null ? -Infinity : c };
    }).sort(function (a, b) { return a.c === b.c ? 0 : b.c - a.c; })
      .map(function (x) { return x.row; });
  }

  var api = {
    nextRound: nextRound, RUNS: RUNS, run: run, shareCard: shareCard,
    AHEAD: AHEAD, K: K, R: R, MIN_LEAGUE: MIN_LEAGUE, MIN_TEAM: MIN_TEAM, LINES: LINES,
    ACCA_LINES: ACCA_LINES, ACCA_FOLDS: ACCA_FOLDS, acca: acca,
    buildTable: buildTable, expected: expected, nbLogPmf: nbLogPmf, pOver: pOver,
    marketOver: marketOver, marketFor: marketFor, lean: lean, form: form, priceFixture: priceFixture,
    lgamma: lgamma, TESTED: TESTED, isTested: isTested, before: before,
    rowsFrom: rowsFrom, league: league, priceIn: priceIn, sortMatches: sortMatches,
    CALLED_OFF: CALLED_OFF
  };
  root.CornersCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
