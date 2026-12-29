/* The corners views: pure functions that return HTML strings. No page state,
 * no events and no maths of their own: every number comes from
 * assets/corners.js (load it first), and every price goes through priceIn().
 *
 *   matches(Ls, odds, now, {lg})                 /corners
 *   accas(Ls, odds, now, {line, folds, result})  /corners/accas
 *   clubIndex(Ls, lg)                            /corners/clubs (no c in the link)
 *   club(L, code, now)                           /corners/clubs?lg=PL&c=ARS
 *   method(result)                               /corners/method
 *   panel(L, fx, odds, now)                      the corners block for one match
 *   line(L, fx, odds, now)                       one line for Today
 *   one(x), pct(p), esc(s)
 *
 * Ls is {PL: league, EFLC: league, LL: league, SA: league}: what
 * CornersCore.league() returned for each league the page loaded, with null for
 * one that failed to load. odds is CORNER_ODDS (or null) and result is the
 * parsed research/corners/result.json (or null). club() takes one league, so
 * for a lg that is not in Ls call clubIndex(), which says it was not found.
 * now is not used by club(): every played match counts.
 *
 * Buttons for the page to wire, each with aria-pressed. On a click, render the
 * view again with the value:
 *   data-cn-lg="ALL|PL|EFLC|LL|SA"   matches(), as opts.lg
 *   data-cn-line="8.5|9.5|10.5"      accas(), as opts.line
 *   data-cn-folds="6" to "10"        accas(), as opts.folds
 * Keep the other accas choice when one changes. Club and league choices are
 * ordinary links.
 *
 * The page supplies the 18+ and BeGambleAware line, once for every view.
 * Crests show when assets/profile.js is loaded (the page then calls
 * PLDProfile.wire()).
 *
 * Works in the browser (window.CornersViews) and in Node (import).
 */
(function (root) {
  'use strict';

  var TZ = 'Europe/London';
  var ORDER = ['PL', 'EFLC', 'LL', 'SA'];
  var SHORT = { PL: 'Premier League', EFLC: 'Championship', LL: 'La Liga', SA: 'Serie A' };
  var OFF = { PST: 'Postponed', CANC: 'Cancelled', ABD: 'Abandoned', AWD: 'Awarded without play', WO: 'Walkover' };
  var DASH = '\u2013';
  var NO_RECORD = 'Test figures could not be loaded';

  function core() { return root.CornersCore; }
  function has(obj, key) { return !!obj && Object.prototype.hasOwnProperty.call(obj, key); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function one(x) { return x == null ? DASH : (Math.round(x * 10) / 10).toFixed(1); }
  function pct(p) { return p == null ? DASH : Math.round(p * 100) + '%'; }
  /* Small chances (accas): one decimal under 10%, two under 1%. */
  function pctFine(p) {
    if (p == null) return DASH;
    var v = p * 100;
    return (v >= 10 ? Math.round(v) : v >= 1 ? v.toFixed(1) : v.toFixed(2)) + '%';
  }
  function oneIn(p) {
    if (!(p > 0)) return '';
    var n = 1 / p;
    return 'about 1 in ' + (n < 20 ? Math.round(n) : Math.round(n / 5) * 5).toLocaleString('en-GB');
  }
  /* Our chance less the market's, as the reader would work it out from the two
     whole percentages beside it. */
  function gap(l) { return l.market == null ? null : Math.round(l.ours * 100) - Math.round(l.market * 100); }
  function times(n) { return n === 0 ? 'never' : n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times'; }
  function matchesWord(n) { return n + ' priced match' + (n === 1 ? '' : 'es'); }

  function date(iso, opts) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    opts.timeZone = TZ;
    return d.toLocaleDateString('en-GB', opts);
  }
  function dayLabel(iso) { return date(iso, { weekday: 'long', day: 'numeric', month: 'long' }); }
  function shortDay(iso) { return date(iso, { weekday: 'short', day: 'numeric', month: 'short' }); }
  function shortDate(d) { return date(d + 'T12:00:00Z', { day: 'numeric', month: 'short' }); }
  function dayKey(iso) { return new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ }); }
  function clock(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ });
  }

  // ---- clubs ---------------------------------------------------------------
  function clubName(L, code) { return L && has(L.clubs, code) && L.clubs[code].name || String(code); }
  function crest(L, code) {
    var P = root.PLDProfile;
    if (!P || !P.crest) return '';
    return P.crest({ short: code, name: clubName(L, code), img: has(L.clubs, code) ? L.clubs[code].img : '' }) + ' ';
  }
  function clubsUrl(lg, code) {
    return '/corners/clubs?lg=' + encodeURIComponent(lg) + (code == null ? '' : '&amp;c=' + encodeURIComponent(code));
  }
  function clubLink(L, code) {
    var name = esc(clubName(L, code));
    return has(L.clubs, code) ? '<a href="' + clubsUrl(L.code, code) + '">' + name + '</a>' : name;
  }
  function badge(code) { return '<span class="lg ' + esc(code) + '">' + esc(code) + '</span>'; }

  // ---- shared markup -------------------------------------------------------
  function note(html) { return '<p class="note">' + html + '</p>'; }
  function empty(html) { return '<p class="empty">' + html + '</p>'; }
  /* label and head are plain or already escaped text; a row's first cell is its header. */
  function table(label, head, rows) {
    return '<div class="bk-scroll"><table class="cn-table" aria-label="' + label + '"><thead><tr><th scope="col">' +
      head.join('</th><th scope="col">') + '</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }
  function row(cells, cls) {
    return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><th scope="row">' + cells[0] + '</th><td>' +
      cells.slice(1).join('</td><td>') + '</td></tr>';
  }
  /* The newest result behind the numbers, per league, so old data shows. */
  function resultsTo(leagues) {
    var out = leagues.map(function (L) {
      var last = L.played.reduce(function (d, r) { return r[0] > d ? r[0] : d; }, '');
      return last ? SHORT[L.code] + ' ' + esc(shortDate(last)) : '';
    }).filter(Boolean);
    return out.length ? 'Results to: ' + out.join(', ') + '.' : '';
  }
  function marketNote(odds) {
    return 'Market: the chance from consensus total-corners prices with the margin removed, as of ' +
      esc(shortDay(odds.built) + ', ' + clock(odds.built)) + ' UK time.';
  }
  function clubNote(L) {
    return note('Past corners do not guarantee future ones. This season\'s league matches only. ' + resultsTo([L]));
  }
  function button(attr, value, label, on) {
    return '<button class="btn cn-chip" type="button" ' + attr + '="' + value + '" aria-pressed="' + !!on + '">' + label + '</button>';
  }
  function chips(label, items) {
    return '<div class="cn-chips" role="group" aria-label="' + label + '">' + items.join('') + '</div>';
  }

  // ---- one match -----------------------------------------------------------
  function untested(L) { return (L.code === 'EFLC' ? 'Championship' : esc(L.name)) + ' corners: not tested'; }

  /* The price of one match, with today's market chances only. */
  function price(L, fx, odds, now) { return core().priceIn(L, fx, core().marketFor(odds, fx.id, now)); }

  /* The expected corners and the lines, or why there are none. */
  function numbers(L, fx, odds, now) {
    if (!L.tested) return note(untested(L) + '. Corners won and conceded only.');
    var p = price(L, fx, odds, now);
    if (!p) return note('Not enough games yet to price this match.');
    var lean = p.lean === 'even' ? 'too close to call' : esc(clubName(L, p.lean === 'home' ? fx.h : fx.a));
    var market = p.lines.some(function (l) { return l.market != null; });
    var rows = p.lines.map(function (l) {
      var cells = ['Over ' + l.line, pct(l.ours)];
      if (market) {
        var d = gap(l), cls = d == null ? '' : d >= 5 ? 'cn-up' : d <= -5 ? 'cn-down' : '';
        cells.push(pct(l.market), d == null ? DASH : '<span class="' + cls + '">' + (d > 0 ? '+' : '') + d + '</span>');
      }
      return row(cells);
    });
    return '<div class="cn-sum">' +
      '<span>Expected total <b>' + one(p.exp.total) + '</b></span>' +
      '<span>' + esc(clubName(L, fx.h)) + ' <b>' + one(p.exp.home) + '</b></span>' +
      '<span>' + esc(clubName(L, fx.a)) + ' <b>' + one(p.exp.away) + '</b></span>' +
      '<span>League average total <b>' + one(p.exp.base) + '</b></span>' +
      '<span>More corners: <b>' + lean + '</b></span></div>' +
      table('Chances for each corners line', ['Total corners', 'Our chance'].concat(market ? ['Market', 'Diff.'] : []), rows) +
      (market ? note(marketNote(odds) + ' Diff. is in percentage points.') : '');
  }

  /* Each club's last five at this venue, from before the day of the match. */
  function lastFive(L, fx, listed) {
    var rows = core().before(L.played, fx.d);
    return '<div class="cn-form">' + [[fx.h, 'home', 'at home'], [fx.a, 'away', 'away']].map(function (s) {
      var f = core().form(rows, s[0], s[1], 5), n = f.games.length;
      var name = esc(clubName(L, s[0]));
      if (!n) return '<div><p>' + name + ': no ' + s[1] + ' games yet.</p></div>';
      return '<div><p>' + name + ', last ' + n + ' ' + s[2] + ': won <b>' + one(f.won) + '</b>, conceded <b>' +
        one(f.conceded) + '</b> a game</p>' +
        (listed ? table(name + ', last ' + n + ' ' + s[2], ['Date', 'Opponent', 'Won', 'Conceded'], f.games.map(function (g) {
          return row([esc(shortDate(g.d)), clubLink(L, g.opp), esc(g.won), esc(g.conceded)]);
        })) : '') + '</div>';
    }).join('') + '</div>';
  }

  function panel(L, fx, odds, now) {
    var body = !L ? note('Corners: no data for this match.')
      : has(OFF, fx.st) ? note(OFF[fx.st] + '. No corner chances.')
        : numbers(L, fx, odds, now) +
          (L.tested && price(L, fx, odds, now) ? note('The model beats a simple league average in testing, but only by a small margin ' +
            '(<a href="/corners/method">how it works</a>).') : '') + lastFive(L, fx, true);
    return '<section class="cn-panel"><h3>Corners</h3>' + body + '</section>';
  }

  /* For an untested league's line: what each side has averaged of late, at
     this venue and before the day of the match. Averages only, no forecast. */
  function recent(L, fx) {
    var rows = core().before(L.played, fx.d);
    return [[fx.h, 'home', 'at home'], [fx.a, 'away', 'away']].map(function (s) {
      var f = core().form(rows, s[0], s[1], 5);
      return f.games.length ? esc(s[0]) + ' ' + s[2] + ', last ' + f.games.length + ': won ' + one(f.won) +
        ', conceded ' + one(f.conceded) : '';
    }).filter(Boolean);
  }

  function line(L, fx, odds, now) {
    var parts;
    if (!L) parts = ['Corners: no data'];
    else if (has(OFF, fx.st)) parts = ['Corners: ' + OFF[fx.st].toLowerCase()];
    else if (!L.tested) parts = [untested(L)].concat(recent(L, fx));
    else {
      var p = price(L, fx, odds, now);
      if (!p) parts = ['Corners: not enough games yet'];
      else {
        var over = p.lines.filter(function (l) { return l.line === 9.5; })[0];
        parts = ['Corners ' + one(p.exp.total) + ' expected', 'Over 9.5: ' + pct(over.ours),
          'More: ' + (p.lean === 'even' ? 'too close to call' : esc(p.lean === 'home' ? fx.h : fx.a))];
      }
    }
    return '<div class="cn-line"><span>' + parts.join('</span> <span>') + '</span></div>';
  }

  // ---- /corners ------------------------------------------------------------
  function present(Ls) { return ORDER.filter(function (k) { return has(Ls, k); }); }

  function matchCard(L, fx, odds, now) {
    return '<article class="fx cn-match" aria-label="' + esc(clubName(L, fx.h) + ' v ' + clubName(L, fx.a)) + '"><div class="fx-top"><div class="fx-topl">' +
      '<div class="fx-teams"><span class="cn-side">' + crest(L, fx.h) + clubLink(L, fx.h) + '</span> <span class="faint">v</span> ' +
      '<span class="cn-side">' + crest(L, fx.a) + clubLink(L, fx.a) + '</span></div>' +
      '<div class="fx-when">' + (fx.tbc ? 'time TBC' : esc(clock(fx.d))) + '</div></div>' +
      '<div class="fx-topr">' + badge(L.code) + '</div></div>' +
      numbers(L, fx, odds, now) + lastFive(L, fx, false) + '</article>';
  }

  function matches(Ls, odds, now, opts) {
    var codes = present(Ls);
    var pick = opts && codes.indexOf(opts.lg) !== -1 ? opts.lg : 'ALL';
    var out = chips('League', [button('data-cn-lg', 'ALL', 'All', pick === 'ALL')].concat(codes.map(function (k) {
      return button('data-cn-lg', k, SHORT[k], pick === k);
    })));
    out += note('The model beats a simple league average in testing, but only by a small margin. Read ' +
      '<a href="/corners/method">how it works</a> before you rely on it.');
    var list = [], shown = [];
    codes.forEach(function (k) {
      var L = Ls[k];
      if (pick !== 'ALL' && pick !== k) return;
      if (!L) { out += note(SHORT[k] + ': no data. Try again shortly.'); return; }
      shown.push(L);
      L.upcoming.forEach(function (fx) { list.push({ L: L, fx: fx }); });
    });
    out += note(resultsTo(shown) + ' Times are UK time.');
    /* Links, because the picture needs the card numbers and Today has them. */
    out += '<div class="cn-sheets"><span id="cnSheets">Cheat sheet to share</span><span class="cn-sheet-row" role="group" aria-labelledby="cnSheets">' +
      ORDER.filter(function (k) { return core().TESTED.indexOf(k) !== -1; }).map(function (k) {
        return '<a class="btn" href="/today?sheet=' + k + '">' + SHORT[k] + '</a>';
      }).join('') + '</span></div>';
    if (!list.length) return out + empty('No matches in the next eight days.');
    list.sort(function (a, b) {
      return String(a.fx.d).localeCompare(String(b.fx.d)) || ORDER.indexOf(a.L.code) - ORDER.indexOf(b.L.code);
    });
    var day = null;
    list.forEach(function (m) {
      var key = dayKey(m.fx.d);
      if (key !== day) {
        out += (day === null ? '' : '</div>') + '<h2 class="cn-day">' + esc(dayLabel(m.fx.d)) + '</h2><div class="fx-grid">';
        day = key;
      }
      out += matchCard(m.L, m.fx, odds, now);
    });
    return out + '</div>';
  }

  // ---- /corners/accas ------------------------------------------------------
  function addDays(key, n) {
    var t = new Date(key + 'T12:00:00Z');
    t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
  }
  /* The Friday of the weekend containing key, or the next one. */
  function friday(key) {
    var dow = new Date(key + 'T12:00:00Z').getUTCDay();
    return addDays(key, dow === 0 ? -2 : dow === 6 ? -1 : 5 - dow);
  }

  /* Priced matches not yet kicked off, Friday to Sunday UK time: this weekend,
     or the next when only that one has any, or when no match is left in this
     one. Fixtures load eight days ahead, so the next weekend counts only once
     its Sunday is wholly inside that. Before then it would be a part list. */
  function weekend(Ls, odds, now) {
    var at = new Date(now).getTime();
    var from = function (fri) {
      var sun = addDays(fri, 2), out = [], left = false;
      present(Ls).forEach(function (k) {
        var L = Ls[k];
        if (!L) return;
        L.upcoming.forEach(function (fx) {
          var day = dayKey(fx.d);
          if (day < fri || day > sun || !(Date.parse(fx.d) > at)) return;
          if (L.tested) left = true;
          var p = price(L, fx, odds, now);
          if (p) out.push({ L: L, fx: fx, p: p });
        });
      });
      return { fri: fri, sun: sun, cands: out, left: left };
    };
    var w = from(friday(dayKey(at)));
    if (w.cands.length || dayKey(at + core().AHEAD) <= addDays(w.fri, 9)) return w;
    var next = from(addDays(w.fri, 7));
    return next.cands.length || !w.left ? next : w;
  }

  /* The tested record for this acca, with a warning when it is thin (under 5
     wins) or landed under 80% as often as the model said. */
  function record(result, lineNo, folds) {
    var by = result && result.acca && result.acca[String(lineNo)];
    var t = by && by.folds && by.folds[String(folds)];
    if (!t || !(t.weeks > 0) || !numeric([t.landed, t.predicted, t.leg_won, by.all_rate])) {
      return '<p class="cn-warn"><b>' + NO_RECORD + '</b>, so we cannot say how often an acca like this has landed. ' +
        'Accas lose far more often than they land.</p>';
    }
    var rate = t.landed / t.weeks, low = rate < 0.8 * t.predicted, out = '';
    if (t.landed < 5 || low) {
      out += '<p class="cn-warn"><b>Warning: this acca rarely lands.</b> In ' + t.weeks + ' past weekends it ' +
        (t.landed ? 'landed only ' : '') + times(t.landed) + (t.landed ? '' : ' landed') + '.' +
        (low ? ' The model was too hopeful: it said ' + pctFine(t.predicted) + ' a weekend' +
          (t.landed ? ', but it landed ' + pctFine(rate) + '.' : '.') : '') +
        ' Treat the chance shown here as a best case.</p>';
    }
    var landed = t.landed ? 'landed <b>' + times(t.landed) + '</b> (' + pctFine(rate) + ')' : '<b>never landed</b>';
    return out + note('<b>Tested on ' + t.weeks + ' past weekends</b> (2023/24 to 2025/26, Friday to Sunday): ' +
      (folds === 8 ? 'an ' : 'a ') + folds + '-fold built this way ' + landed +
      '. The model said ' + pctFine(t.predicted) + ' a weekend on average. Single legs went over ' + pct(t.leg_won) +
      ' of the time, against ' + pct(by.all_rate) + ' for all matches.');
  }

  function accas(Ls, odds, now, opts) {
    var C = core();
    opts = opts || {};
    var lineNo = C.ACCA_LINES.indexOf(Number(opts.line)) === -1 ? C.ACCA_LINES[0] : Number(opts.line);
    var folds = C.ACCA_FOLDS.indexOf(Number(opts.folds)) === -1 ? C.ACCA_FOLDS[0] : Number(opts.folds);
    var out = chips('Corners line', C.ACCA_LINES.map(function (l) {
      return button('data-cn-line', l, 'Over ' + l, l === lineNo);
    })) + chips('Number of legs', C.ACCA_FOLDS.map(function (f) {
      return button('data-cn-folds', f, f + ' legs', f === folds);
    })) + note('An acca only wins if every leg wins, so the chances multiply. ' +
      'Six legs at 70% each land about 1 weekend in 8.');
    present(Ls).forEach(function (k) {
      if (!Ls[k] && C.isTested(k)) out += note(SHORT[k] + ' data did not load, so its matches are left out.');
    });

    var w = weekend(Ls, odds, now), n = w.cands.length;
    var days = esc(shortDay(w.fri + 'T12:00:00Z')) + ' to ' + esc(shortDay(w.sun + 'T12:00:00Z'));
    var tested = present(Ls).filter(function (k) { return Ls[k] && C.isTested(k); }).map(function (k) { return Ls[k]; });
    out += note(matchesWord(n) + ', ' + days + '. ' + resultsTo(tested) + ' Times are UK time.');
    var a = C.acca(w.cands.map(function (c) {
      var l = c.p.lines.filter(function (x) { return x.line === lineNo; })[0];
      return { d: c.fx.d, ours: l.ours, market: l.market, c: c };
    }), folds);

    out += '<article class="fx cn-acca"><h2>Over ' + lineNo + ' corners, ' + folds + '-fold</h2>' +
      note('Each match needs ' + Math.ceil(lineNo) + ' or more corners in total.');
    if (!a) {
      out += empty((n ? 'Only ' + matchesWord(n) : 'No priced matches') + ' from ' + days + ', not enough for ' + folds +
        ' legs.' + (n >= C.ACCA_FOLDS[0] ? ' Pick fewer legs.' : ''));
    } else {
      var market = a.legs.some(function (g) { return g.market != null; });
      out += '<div class="cn-sum"><span>Our chance all ' + folds + ' land <b>' + pctFine(a.ours) + '</b> ' + oneIn(a.ours) + '</span>' +
        (a.market != null ? '<span>Market <b>' + pctFine(a.market) + '</b></span>' : '') + '</div>' +
        table('The legs, over ' + lineNo + ' corners', ['Match', 'Kick-off', 'Our chance'].concat(market ? ['Market'] : []), a.legs.map(function (g) {
          var c = g.c;
          var cells = [clubLink(c.L, c.fx.h) + ' v ' + clubLink(c.L, c.fx.a) + ' ' + badge(c.L.code),
            '<span class="cn-date">' + esc(shortDay(c.fx.d)) + '</span>' + esc(c.fx.tbc ? ', time TBC' : ' ' + clock(c.fx.d)), pct(g.ours)];
          if (market) cells.push(pct(g.market));
          return row(cells, 'cn-leg');
        })) +
        (market && a.market == null ? note('No market total: not every leg has a market chance.') : '') +
        (market ? note(marketNote(odds)) : '') +
        record(opts.result, lineNo, folds);
    }
    return out + '</article>' + note('How the legs are picked: every Premier League, La Liga and Serie A match that weekend ' +
      '(Friday to Sunday, UK time) that has not kicked off, ranked by our chance of going over the line, one leg per match. The combined chance ' +
      'treats the matches as independent. Championship matches are never used.');
  }

  // ---- /corners/clubs ------------------------------------------------------
  function averages(L, code, venue) {
    var f = core().form(L.played, code, venue, 999);
    return { n: f.games.length, won: f.won, conceded: f.conceded };
  }

  function clubIndex(Ls, lg) {
    var codes = present(Ls);
    var pick = lg == null || lg === '' ? codes[0] : codes.indexOf(lg) === -1 ? null : lg;
    var nav = '<nav class="cn-chips" aria-label="League">' + codes.map(function (k) {
      return '<a class="btn cn-chip" href="' + clubsUrl(k) + '"' + (k === pick ? ' aria-current="page"' : '') + '>' + SHORT[k] + '</a>';
    }).join('') + '</nav>';
    if (!pick) return nav + empty('No league found. Choose one above.');
    var L = Ls[pick];
    if (!L) return nav + empty('Corners: no data for ' + SHORT[pick] + '. Try again shortly.');
    var rows = Object.keys(L.clubs).map(function (c) {
      return { c: c, all: averages(L, c, 'all'), home: averages(L, c, 'home'), away: averages(L, c, 'away') };
    }).filter(function (r) { return r.all.n; })
      .sort(function (a, b) { return (b.all.won - b.all.conceded) - (a.all.won - a.all.conceded) || a.c.localeCompare(b.c); });
    var out = nav + '<h2>' + esc(L.name) + ' corner table</h2>' + (L.tested ? '' : note(untested(L) + '. Averages only.'));
    if (!rows.length) return out + empty('No club table yet: no league matches with corner counts.');
    return out + clubNote(L) + table(esc(L.name) + ' corner table', ['Club', 'P', 'Won', 'Conceded', 'Home won', 'Away won'], rows.map(function (r) {
      return row(['<span class="cn-side">' + crest(L, r.c) + clubLink(L, r.c) + '</span>', r.all.n, one(r.all.won), one(r.all.conceded), one(r.home.won), one(r.away.won)]);
    })) + note('Corners a game this season, sorted by corners won minus conceded. Choose a club for its matches.');
  }

  /* What /corners/clubs shows for ?lg= and ?c=. A club needs its league: two
     leagues can use the same code. */
  function clubs(Ls, lg, c, now) {
    if (!c) return clubIndex(Ls, lg);
    return has(Ls, lg) && Ls[lg] ? club(Ls[lg], c, now) : clubIndex(Ls, lg || 'none');
  }

  function club(L, code) {
    if (!L) return empty('Corners: no data for this league. Try again shortly.');
    var back = note('<a href="' + clubsUrl(L.code) + '">Back to the ' + esc(L.name) + ' table</a>');
    if (!has(L.clubs, code)) return empty('No club found.') + back;
    var games = core().form(L.played, code, 'all', 999).games;
    var out = '<h2>' + crest(L, code) + esc(clubName(L, code)) + '</h2>' +
      (L.tested ? '' : note(untested(L) + '. Averages only, with no expected total or chances.')) + clubNote(L);
    if (!games.length) return out + empty('No league matches with corner counts yet.') + back;
    var name = esc(clubName(L, code));
    out += table(name + ' averages', ['Venue', 'Games', 'Won a game', 'Conceded a game'], [['All', 'all'], ['Home', 'home'], ['Away', 'away']].map(function (v) {
      var a = averages(L, code, v[1]);
      return row([v[0], a.n, one(a.won), one(a.conceded)]);
    }));
    out += table(name + ' matches', ['Date', 'Venue', 'Opponent', 'Won', 'Conceded', 'Total'], games.map(function (g) {
      return row(['<span class="cn-date">' + esc(shortDate(g.d)) + '</span>', g.home ? 'Home' : 'Away', clubLink(L, g.opp), esc(g.won), esc(g.conceded), esc(g.won + g.conceded)]);
    }));
    return out + back;
  }

  // ---- /corners/method -----------------------------------------------------
  function numeric(values) { return values.every(function (v) { return typeof v === 'number' && isFinite(v); }); }

  /* Whether result has every field tested() reads, for every tested league. */
  function complete(r) {
    var C = core();
    if (!r || !r.acca || !r.by_league) return false;
    return C.TESTED.every(function (k) { return has(r.by_league, k) && r.by_league[k] && numeric([r.by_league[k].gain]); }) &&
      numeric([r.test_matches, r.brier_base, r.brier_model, r.direction_right, r.always_home]) && r.brier_base > 0 &&
      C.ACCA_LINES.every(function (l) {
        var by = r.acca[String(l)], t = by && by.folds && by.folds['6'];
        return !!t && t.weeks > 0 && numeric([t.landed, t.predicted, t.leg_won, by.all_rate]);
      });
  }

  /* The tested figures, all from research/corners/result.json. */
  function tested(r) {
    var by = r.by_league, leagues = Object.keys(by);
    var smallest = leagues.slice().sort(function (a, b) { return by[a].gain - by[b].gain; })[0];
    var beat = leagues.every(function (k) { return by[k].gain > 0; });
    var six = function (l) { return r.acca[l].folds['6']; };
    var a = six('8.5');
    var better = core().ACCA_LINES.every(function (l) { return six(String(l)).leg_won > r.acca[String(l)].all_rate; });
    return '<p>The settings were chosen on five seasons (2018/19 to 2022/23) of the Premier League, La Liga and Serie A. ' +
      'The model was then tested on ' + r.test_matches.toLocaleString('en-GB') + ' matches it had never seen ' +
      '(2023/24 to 2025/26), using only what was known before each match day.</p><ul>' +
      '<li>Over and under accuracy on lines 8.5 to 11.5 (Brier score, lower is better): ' + r.brier_base.toFixed(4) +
      ' for the league average, ' + r.brier_model.toFixed(4) + ' for this model. That is about ' +
      Math.round((r.brier_base - r.brier_model) / r.brier_base * 100) + '% better.</li>' +
      (beat ? '<li>It beat the league average in all ' + (leagues.length === 3 ? 'three' : leagues.length) + ' leagues. The ' + esc(SHORT[smallest]) +
        ' gain was the smallest.</li>' : '') +
      '<li>"More corners" names the side expected to win more corners when the gap is at least a quarter of a corner. ' +
      'It was right ' + pct(r.direction_right) + ' of the time, against ' + pct(r.always_home) +
      ' for always picking the home side.</li>' +
      '<li>Team strength (goal difference) added nothing beyond corners won and conceded, so it is left out.</li></ul>' +
      '<p>The code behind these pages has to reproduce these figures.</p>' +
      '<h2>Weekend accas</h2><p>The accas tab takes the coming weekend\'s matches (Friday to Sunday, UK time) with the highest ' +
      'chance of going over 8.5, 9.5 or 10.5 corners, one leg per match, and multiplies their chances. The same method ' +
      'was tested on ' + a.weeks + ' unseen weekends. A 6-fold over 8.5 landed ' + times(a.landed) + ' (' +
      pct(a.landed / a.weeks) + '), and the model said ' + pct(a.predicted) + '. A 6-fold over 9.5 landed ' +
      times(six('9.5').landed) + ' and over 10.5 ' + times(six('10.5').landed) + '. ' + (better ? 'The legs it picks go over more often than matches in general, but most ' +
      'weekends an acca still loses.' : 'Most weekends an acca loses.') + ' The tab ' +
      'warns on any acca that landed fewer than 5 times in testing, or clearly less often than the model said.</p>';
  }

  function method(result) {
    var C = core();
    return '<div class="cn-prose">' +
      note('The edge this model shows in testing is small. Treat every number as one input, not an answer.') +
      '<h2>What the model does</h2><p>Each side\'s expected corners is the league\'s average for a home (or away) side, ' +
      'adjusted by two things:</p><ul><li>how many corners that club wins a game, compared with the league;</li>' +
      '<li>how many corners the opponent concedes a game, compared with the league.</li></ul>' +
      '<p>Early in a season, a few games can mislead. So each club\'s numbers are pulled towards the league average, as if ' +
      'it had also played ' + C.K + ' average games. A match is only priced once the league has ' + C.MIN_LEAGUE +
      ' games played and both clubs have ' + C.MIN_TEAM + '.</p>' +
      '<p>Total corners spread a little wider than a simple count model expects. So chances for each line use a negative ' +
      'binomial spread, tuned on past seasons.</p>' +
      '<p>Championship corners are not tested. Those clubs show corners won and conceded only.</p>' +
      '<h2>How it was tested</h2>' +
      (complete(result) ? tested(result) : '<p>' + NO_RECORD + '. Try again shortly.</p>') +
      '<h2>The market column</h2><p>Where there is one, "Market" is the chance implied by a consensus of a few bookmakers\' ' +
      'total-corners prices, with the margin taken out. A figure more than 24 hours old is hidden. "Diff." is our chance minus the market\'s, in ' +
      'percentage points. A difference is not a reason to bet. The market knows things this model does not, such as team ' +
      'news.</p>' +
      '<h2>Limits</h2><ul><li>No team news, line-ups, weather or referee. A changed line-up can move corners a lot.</li>' +
      '<li>Each club\'s numbers rest on this season only, so a limited number of games.</li>' +
      '<li>Corners are noisy. Even a well judged 60% chance loses 4 times in 10.</li></ul>' +
      '<h2>Data</h2><p>Past seasons: football-data.co.uk through the DataHub mirror (PDDL). This season: this site\'s own ' +
      'match harvest (API-Football). Market chances: derived from Bzzoiro\'s consensus prices.</p></div>';
  }

  var api = {
    matches: matches, accas: accas, clubs: clubs, clubIndex: clubIndex, club: club, method: method,
    panel: panel, line: line, off: OFF, one: one, pct: pct, esc: esc
  };
  root.CornersViews = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
