/* Flag & Card: what a match and its players are priced at.
 *
 * ONE PLACE. today.html (every shared page), scripts/accas.mjs (the record) and
 * netlify/lib/desk.mjs (the connector) all call these functions, so the number
 * saved is the number shown. The maths itself is in core.js and plmodel.js. This
 * file decides which of it applies to a match, and in what order.
 *
 * It was in today.html, and the record had a copy of its own. The two drifted:
 * the record left out the Premier League's own model, its playing time rule, the
 * derby increase on players and who was out.
 *
 * make(core, plmodel, sheets) gives the functions. `sheets` is the team sheets by
 * match, or null. A league `L` is { code, clubs, refs, players, fixtures, fxstats,
 * bookings, injuries, injuriesBuilt, model, sim, now }, and prepare(L) goes first.
 * `now` is when the page was opened or the job ran: the age of the injury list is
 * judged then. Left out, it is the time of the call.
 */
(function (root) {
  'use strict';

  function make(C, PLModel, XI_SHEETS) {
  var SHRINK_MATCHES = C.SHRINK_MATCHES;

  function prepare(L) {
    /* The injury list, if it is fresh enough to price with. Read once, so no number
       changes while the page is open. An old or missing one gives no marks. */
    if (!L.injuryList) {
      L.injuryList = typeof C.injuryList === 'function' ? C.injuryList(L.injuries, L.injuriesBuilt, L.now)
        : { rows: L.injuries, ok: true };
      L.injuries = L.injuryList.rows;
    }
    L.clubBy = {};
    L.clubs.forEach(function (c) { L.clubBy[c.short] = c; });
    L.refBy = {};
    (L.refs || []).forEach(function (r) { L.refBy[r.n] = r; });

    /* THE APPOINTMENT AND THE CARD RECORD ARE IN DIFFERENT NAME SPACES, and
       this page was the only one of the four that did not know it.
       Appointments arrive as the competition publishes them — "J. Brooks" from
       the Premier League feed, "Adam Herczeg" from the EFL — and the card
       records are keyed on whatever the history carries: "John Brooks",
       "A Herczeg". An exact lookup on that mismatch returns undefined, which
       is indistinguishable from no appointment at all, so the fixture priced
       at refFactor = 1 AND drew "Ref —".

       28 of the 50 appointed fixtures across the three divisions were in that
       state — 25 of them resolvable — while the desk beside this page priced
       the same match with the official applied. The referee is the largest
       single multiplier any of these desks uses: QPR v Bolton should carry
       Ed Duckworth at 1.571 and read here as neutral; Charlton v Derby should
       carry Ben Speedie at 0.539.

       C.matchRefName is the rule the three desks already resolve through, and
       it REFUSES an abbreviation that could be two different officials rather
       than guessing — which is why Tony Harrington and the two La Liga
       officials with no card record still come back null. That is the correct
       answer for them, and it is now a different state from "not appointed".
       Memoised because a season of fixtures asks the same handful of names
       over and over. */
    var refNames = (L.refs || []).map(function (r) { return r.n; });
    var refCache = {};
    L.refFor = function (published) {
      if (!published) return null;
      if (Object.prototype.hasOwnProperty.call(L.refBy, published)) {
        return L.refBy[published];
      }
      if (!Object.prototype.hasOwnProperty.call(refCache, published)) {
        var hit = C.matchRefName(published, refNames);
        refCache[published] = hit ? (L.refBy[hit] || null) : null;
      }
      return refCache[published];
    };

    /* The Premier League desk prices a fixture through a fitted GLM, a
       referee factor, a derby boost, a venue term and the match model's
       game-state term. assets/plmodel.js is that wiring, shared with the desk
       itself, so this page cannot print a different number for the same
       match. The other two desks have no such model and use the shrink-then-
       hazard path below, which is what THEY show. */
    if (L.code === 'PL' && PLModel) {
      /* The same card-magnet factor the desk prices with: the opponent's
         cards drawn, from this season's finished fixtures. */
      var plDraw = (C.drawTable && L.fxstats) ? C.drawTable(L.fixtures, L.fxstats) : null;
      L.pl = PLModel.create({
        model: L.model, sim: L.sim, refs: L.refs, players: L.players, ledger: L.bookings, fixtures: L.fixtures, injuries: L.injuries,
        magnet: function (opp) { return plDraw ? C.magnetFactor(plDraw, opp).value : 1; }
      });
      L.shareMin = L.pl.shareMin;
      return;
    }
    /* Whose minutes a share of a match is worked out from: one rule in core.js,
       for every league. His rate below keeps the figures it has. */
    L.shareMin = typeof C.shareMinutes === 'function'
      ? C.shareMinutes(L.players, L.bookings, L.fixtures) : function (p) { return p.min; };
    var acc = {};
    L.players.forEach(function (p) {
      var m = Number(p.min) || 0;
      if (!(m > 0) || p.y == null) return;
      var a = acc[p.p] || (acc[p.p] = { w: 0, m: 0 });
      a.w += p.y * m; a.m += m;
    });
    L.prior = function (pos) {
      return acc[pos] && acc[pos].m ? acc[pos].w / acc[pos].m : 0.15;
    };
    L.players.forEach(function (p) {
      var m = Number(p.min) || 0;
      p._y90 = (m > 0 && p.yc != null)
        ? C.shrinkRate(p.yc, m, L.prior(p.p), SHRINK_MATCHES) : null;
    });
    /* The league's own average card rate, which the referee factor is
       relative to. Match-weighted, and computed by the one implementation in
       core.js — which is also what excludes an official BORROWED from another
       division, whose matches belong to that league's baseline and not this
       one's. See data/cross_refs.py. */
    L.leagueRates = C.leagueRates(L.refs);
  }

  /* The one rule every page uses, so a match has one total wherever it is
     shown: this season's record, pulled towards the league's average. */
  function refFactor(L, ref) { return ref ? C.refCardFactor(ref, L.leagueRates, {}) : 1; }

  /* One club's roles for a fixture, or null to price it the way it always was.
     Null covers no file, no sheet for this fixture, and a sheet whose XI does
     not fully resolve against the squad — the answer to all three is the same.
     Squad names come from the league the fixture belongs to, so a name is
     never joined against another division's players. */
  function rolesFor(L, fx, short) {
    if (!XI_SHEETS || !fx || fx.id == null) return null;
    if (typeof C.unknownStarters !== 'function') return null;
    var sheet = XI_SHEETS[String(fx.id)];
    if (!sheet || !sheet[short]) return null;
    return C.lineupRoles(sheet[short], L.players
      .filter(function (p) { return p.c === short; })
      .map(function (p) { return p.n; }));
  }

  /* fxId: the match, for the injury list. A European tie has none: the lists are for
     league matches only. */
  function sideProbs(L, short, factor, roles, opponent, fxId) {
    /* PLDCore.sideCards has the sums, which the league pages and the connector use
       too. `rest` is men in the total and on no list. */
    if (typeof C.sideCards === 'function') {
      return C.sideCards({ players: L.players, share: L.shareMin, club: short, factor: factor, opponent: opponent, roles: roles,
        injuries: L.injuries, fxId: fxId });
    }
    /* Beside a core.js from before the last release: as the page did then. */
    var squad = L.players.filter(function (p) { return p.c === short && p._y90 != null; });
    if (!squad.length) return null;
    var named = squad.map(function (p) { return (roles && roles[p.n]) || null; });
    var w = roles ? C.xiWeights(named, C.unknownStarters(roles))
      : C.minuteWeights(squad.map(function (p) { return p.min; }), 11);
    var rows = squad.map(function (p, i) {
      return { p: p, prob: C.pCardFromLambda(C.cardLambda(p._y90, Math.max(0, w[i]) * 90, { ref: factor, opponent: opponent })) || 0, weight: w[i] };
    });
    var ps = rows.map(function (r) { return r.prob; });
    return { ps: roles ? C.fillUnknownStarter(ps, named, roles, C.unlistedScale(roles, short, L.players)) : ps, all: rows,
      top: rows.slice().sort(function (a, b) { return b.prob - a.prob; }).slice(0, 4) };
  }

  /* CARD MAGNETS, as the La Liga and Serie A desks price them: the opponent's
     cards drawn from fixtures that kicked off before this one, cached by
     kick-off. Neutral outside PLDCore.MAGNET_LEAGUES (the Championship has no
     history to test it on). The Premier League gets it through plmodel.js. */
  function magnetFor(L, fx, opp) {
    if (!C.MAGNET_LEAGUES || C.MAGNET_LEAGUES.indexOf(L.code) < 0 || !L.fxstats) return 1;
    var key = String(fx.d || '');
    L.drawCache = L.drawCache || {};
    var t = L.drawCache[key] || (L.drawCache[key] = C.drawTable(L.fixtures, L.fxstats,
      { before: fx.d || '9999' }));
    return C.magnetFactor(t, opp).value;
  }


  /* ONE PLAYER, ONE CHANCE. The Premier League's names, each with his chance in
     this match, which is what its total is made of. candidates() has his chance
     over a full match, which is for the Premier League page only: set beside this
     page's totals, or beside the other leagues, it reads too high.
     A plmodel.js from before the last release has a board with no names on it. Then
     the same sum is done here with the same functions, so the two never mix. */
  function inMatch(short, board, cands, roles, players, shareMin) {
    var ps, all;
    if (board && board.all) { ps = board.ps; all = board.all; } else {
      var mins = shareMin || function (p) { return p.min; };
      var mine = cands.filter(function (c) {
        return c.p.c === short && (!shareMin || mins(c.p) > 0 || !!(roles && roles[c.p.n]));
      });
      var full = mine.map(function (c) { return c.prob; });
      var named = mine.map(function (c) { return (roles && roles[c.p.n]) || null; });
      ps = typeof C.sideFromFull === 'function'
        ? C.sideFromFull({ full: full, mins: mine.map(function (c) { return mins(c.p); }), named: named, roles: roles,
            scale: C.unlistedScale(roles, short, players) }).ps
        : roles ? C.fillUnknownStarter(C.lambdasFromWeights(full, C.xiWeights(named, C.unknownStarters(roles))),
            named, roles, C.unlistedScale(roles, short, players))
        : C.matchLambdas(full, mine.map(function (c) { return mins(c.p); }));
      all = mine.map(function (c, i) { return { p: c.p, prob: ps[i], full: c.prob }; });
    }
    all = all.slice().sort(function (a, b) { return b.prob - a.prob; });
    return { ps: ps, top: C.likeliest ? C.likeliest(all) : all.slice(0, 4), all: all };
  }

  function price(L, fx) {
    /* BOTH SIDES OR NEITHER, on either path below: the match total is the sum
       of two halves, and pricing one off a real XI and the other off last
       season's minutes would make them answer different questions. */
    var rh = rolesFor(L, fx, fx.h), ra = rolesFor(L, fx, fx.a);
    if (!rh || !ra) { rh = null; ra = null; }
    if (L.pl) {
      var pref = L.refFor(fx.ref);
      var derby = L.pl.isDerby(fx.h, fx.a);
      var b = L.pl.board(fx.h, fx.a, pref, derby, undefined, undefined,
                         rh ? { home: rh, away: ra } : null, fx.r, fx.id);
      if (!b) return null;
      var cands = b.home && b.away ? null : L.pl.candidates(fx.h, fx.a, pref, derby, undefined, fx.r);
      return {
        L: L, fx: fx, ref: { ref: pref, name: fx.ref || null, appointed: !!fx.ref },
        factor: L.pl.refFactor(pref), derby: derby, inMatch: true,
        roles: rh ? { home: rh, away: ra } : null,
        home: inMatch(fx.h, b.home, cands, rh, L.players),
        away: inMatch(fx.a, b.away, cands, ra, L.players),
        m: b
      };
    }
    var ref = L.refFor(fx.ref);
    var factor = refFactor(L, ref);
    var mh = magnetFor(L, fx, fx.a), ma = magnetFor(L, fx, fx.h);
    /* The league pages' derby increase. Kept out of `factor`, which is shown
       as the referee's own figure. */
    var priced = factor * (C.isDerby(fx.h, fx.a, L.code) ? 1.08 : 1);
    var home = sideProbs(L, fx.h, priced, rh, mh, fx.id), away = sideProbs(L, fx.a, priced, ra, ma, fx.id);
    if (!home || !away) return null;
    var m = C.teamCardMarkets(home.ps, away.ps, [3.5, 4.5, 5.5]);
    /* Whether a harvested team sheet was actually used, so a shared card can
       say which basis it was priced on. The Premier League path gets this from
       plmodel.board; this is the sibling half of the same fact. */
    m.xi = !!(rh && ra);
    m.xiUnknown = m.xi ? C.unknownStarters(rh) + C.unknownStarters(ra) : 0;
    return {
      L: L, fx: fx, ref: { ref: ref, name: fx.ref || null, appointed: !!fx.ref },
      factor: factor, home: home, away: away, m: m, inMatch: true,
      roles: rh ? { home: rh, away: ra } : null
    };
  }

  /* What the injury feed says about a player for one match, from the one join
     in core.js: the same rule the team sheets use, because the feed and the
     squads spell a player differently and this repository has been bitten by
     that join more than any other. Null when the feed says nothing, or when the
     league has no injuries file yet. */
  function injuryMark(L, pl, fxId) {
    if (!L || !L.injuries) return null;
    /* THIS fixture's rows only: the file is every absence of the season. */
    var lab = C.availabilityLabel(C.unavailable(pl.n, pl.c, L.injuries, fxId,
      L.players.filter(function (q) { return q.c === pl.c; }).map(function (q) { return q.n; })));
    return lab && { text: lab.text, cls: lab.out ? 'avail-out' : 'avail-doubt', title: lab.title };
  }

  /* WHO IS LISTED FOR ONE SIDE, on every page and card here. Returns a
     function from a player to { listed, mark, canStart }.
     No usable team sheet for the side: everyone is listed, marked by the feed.
     With one, the sheet wins: a starter has no mark, a substitute is SUB, and a
     player who is not in the squad is not listed.
     "Not in the squad" has to be certain. rolesFor has already found all eleven
     starters, but it skips a bench name it cannot place, and that name may be
     this player. So he stays, marked by the feed, when
       the sheet has no bench;
       a name on the sheet would match him by the usual rule; or
       a bench name nobody was matched to shares a part with his, or starts its first
       two parts with the same letters (Yarmoliuk is Yarmolyuk on some sheets),
       or either of the two is a single word, which could be anybody's
       nickname.
     He can only be on the bench, though: the eleven starters are all known to be
     other players.
     ONE STARTER NOT IN OUR LIST. lineupRoles has ruled out every squad player
     he might be, so a man the sheet does not name is not him, and cannot start.
     He is still listed, because that sheet was not read in full, and marked
     NOT IN unless a bench name we could not place may be his. */
  function playerStatus(L, fx, short) {
    var roles = rolesFor(L, fx, short);
    /* No team sheet, or an older core.js that cannot read one for this: the feed
       alone, and while a sheet is out nobody is offered as a leg. */
    if (!roles || typeof C.squadStatus !== 'function') {
      return function (pl) { return { listed: true, mark: injuryMark(L, pl, fx.id), canStart: !roles }; };
    }
    var says = C.squadStatus({ club: short, sheet: XI_SHEETS[String(fx.id)][short], injuries: L.injuries, fxId: fx.id,
      squad: L.players.filter(function (q) { return q.c === short; }).map(function (q) { return q.n; }) });
    return function (pl) {
      var s = says(pl.n), m = s.mark;
      return m ? Object.assign({}, s, { mark: { text: m.text, title: m.title,
        cls: m.text === 'OUT' ? 'avail-out' : m.text === 'DOUBT' ? 'avail-doubt' : 'avail-sub' } }) : s;
    };
  }

  /* The likeliest players to be booked on one side ('home' or 'away'), three
     unless told otherwise, with their marks. `keep` can turn a player down by
     his status. New rows: the priced ones are shared and stay as they are. */
  function riskList(p, k, n, keep) {
    /* Reading a team sheet is slow, so it is done once for each side. */
    var status = p[k].status || (p[k].status = playerStatus(p.L, p.fx, p.fx[k === 'home' ? 'h' : 'a'])), out = [];
    (p[k].all || p[k].top || []).slice().sort(function (a, b) { return b.prob - a.prob; })
      .some(function (t) {
        var s = status(t.p);
        if (s.listed && (!keep || keep(s))) out.push({ p: t.p, prob: t.prob, mark: s.mark });
        return out.length === (n || 3);
      });
    return out;
  }

  /* One side's players who can go into a double or treble, up to four. A player
     who cannot be starting, or is marked OUT, is passed over. A DOUBT stays, with
     the mark. */
  function legList(p, k) {
    return riskList(p, k, 4, function (s) {
      return s.canStart && !(s.mark && s.mark.text === 'OUT');
    });
  }

  /* WHO THE RECORD TAKES from one side, likeliest first: the names the page
     lists, less anyone marked OUT. The page shows him with the mark, but a man
     who is not playing cannot be booked, and that is not a forecast. */
  function recordList(p, k, n) {
    return riskList(p, k, n, function (s) { return !(s.mark && s.mark.text === 'OUT'); })
      .filter(function (t) { return t.prob > 0; });
  }
  /* Who can be a leg in a saved acca: legList's rule, and he must have played
     this season unless the team sheet has him starting. */
  function slipList(p, k) {
    var roles = p.roles && p.roles[k];
    return legList(p, k).filter(function (t) {
      return t.prob > 0 && (p.L.shareMin(t.p) > 0 || !!(roles && roles[t.p.n] === 'start'));
    });
  }

  return { prepare: prepare, refFactor: refFactor, rolesFor: rolesFor, sideProbs: sideProbs, magnetFor: magnetFor,
    inMatch: inMatch, price: price, injuryMark: injuryMark, playerStatus: playerStatus, riskList: riskList,
    legList: legList, recordList: recordList, slipList: slipList };
  }

  var api = { make: make };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PLDPricing = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
