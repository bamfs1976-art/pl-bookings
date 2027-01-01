/* Share cards, for every desk.
 *
 * The Premier League desk grew a canvas exporter inline — brand band, match
 * card, gameweek card, acca builder — hardwired to that page's globals and its
 * purple. The Championship and La Liga desks had none, and copying 180 lines of
 * canvas into each of them twice would guarantee three cards that drift apart
 * the first time anyone changes a colour.
 *
 * So this is the one implementation, and the desks differ only by a THEME and
 * an ADAPTER:
 *
 *   theme    what it looks like: two gradient stops, an ink colour and the strap
 *            across the top.
 *   adapter  what it says: the caller hands over a plain object describing one
 *            match or one round, already priced. Nothing in here knows how a
 *            probability was arrived at, which is why the same file can draw a
 *            fixture from a live FPL feed and one from a committed .js file.
 *
 * Everything is drawn on a 1080×1350 canvas — the portrait 4:5 that Instagram,
 * X and WhatsApp all crop kindly.
 *
 * NO NETWORK, NO DEPENDENCIES. It renders from data already on the page and
 * hands back a Blob. A share card that needed a fetch would fail exactly when
 * someone wanted it.
 */
(function (root) {
  'use strict';

  var W = 1080, H = 1350, P = 64;
  var DISP = "'Bricolage Grotesque',sans-serif";
  var BODY = "'Hanken Grotesk',sans-serif";

  /* Per-desk identity. `strap` runs above the title in the brand band and says
     whose card it is at thumbnail size.
     ---------------------------------------------------------------------
     THE COLOURS HERE ARE A COPY, and the only copy of the palette that a
     stylesheet cannot supply — this draws to a canvas, where var(--ll) means
     nothing. So they are pinned to assets/tw.css by scripts/check-palette.mjs,
     under two rules it enforces in both directions:

         to  === the league's own mark   (--pl / --eflc / --ll / --all)
         ink === that desk's light --accent
         lg  === the class its page puts on <html>

     Without the guard this file is exactly where a rebrand goes unnoticed: a
     share card is the one artefact that LEAVES the site, so nobody who sees
     one can hold it up against the page it came from. */
  var THEMES = {
    PL: {
      from: '#3d195b', to: '#e90052', ink: '#3d195b',
      strap: 'FLAG & CARD · PREMIER LEAGUE',
      slug: 'flag-and-card-pl', tag: 'PL', lg: 'lg-pl'
    },
    EFLC: {
      /* ink was #4c1d95 — a violet a shade off the #4b2e83 the desk itself
         wears. Near enough to look deliberate and far enough to be wrong. */
      from: '#1e1b4b', to: '#7c3aed', ink: '#4b2e83',
      strap: 'FLAG & CARD · EFL CHAMPIONSHIP',
      slug: 'flag-and-card-eflc', tag: 'EFLC', lg: 'lg-eflc'
    },
    LL: {
      from: '#7f1d1d', to: '#ea580c', ink: '#9a3412',
      strap: 'FLAG & CARD · LA LIGA',
      slug: 'flag-and-card-laliga', tag: 'LL', lg: 'lg-ll'
    },
    SA: {
      from: '#052e16', to: '#16a34a', ink: '#14532d',
      strap: 'FLAG & CARD · SERIE A',
      slug: 'flag-and-card-seriea', tag: 'SA', lg: 'lg-sa'
    },
    ALL: {
      from: '#0f172a', to: '#0891b2', ink: '#0e7490',
      strap: 'FLAG & CARD · ALL LEAGUES',
      slug: 'flag-and-card', tag: 'ALL', lg: 'lg-all'
    },
    /* THE ONE THEME WITHOUT A DESK BEHIND IT. Europe is not a division: the
       club list changes with the draw, there is no table, no season card
       record and no evidenced suspension ladder, so it has no page of its own
       and `lg` names the page that ISSUES the card, which is the combined
       view. The guard checks it against --ucl and --ucl-ink rather than
       against a desk accent for the same reason. */
    UCL: {
      from: '#0b1437', to: '#2563eb', ink: '#1d4ed8',
      strap: 'FLAG & CARD · CHAMPIONS LEAGUE',
      slug: 'flag-and-card-ucl', tag: 'UCL', lg: 'lg-all'
    }
  };
  function theme(code) { return THEMES[code] || THEMES.ALL; }

  /* ---- primitives ------------------------------------------------------- */

  function roundRect(x, a, b, w, h, r) {
    /* CLAMPED. arcTo does not bound its radius: hand it 999 for a pill and it
       sweeps arcs far outside the rectangle, which paints a swirl across the
       whole card rather than failing. Half the shorter side is the largest
       radius a rectangle can actually have, so `999` now means "fully round"
       exactly as a caller would expect. */
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    x.beginPath();
    x.moveTo(a + r, b);
    x.arcTo(a + w, b, a + w, b + h, r);
    x.arcTo(a + w, b + h, a, b + h, r);
    x.arcTo(a, b + h, a, b, r);
    x.arcTo(a, b, a + w, b, r);
    x.closePath();
  }

  function textOn(hex) {
    var r = parseInt(hex.slice(1, 3), 16),
        g = parseInt(hex.slice(3, 5), 16),
        b = parseInt(hex.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#0c1322' : '#ffffff';
  }

  /* EVERY NAME IN A LIST, never cut. today.html adds a mark to a name, "M. Crooks
     (DOUBT)", so three of them can be wider than the space. Smaller first, then
     two lines. Sets the font and returns the lines. */
  function nameLines(x, list, sep, max, weight, sizes, family) {
    var i, k, two, small = sizes[sizes.length - 1], all = sizes.slice();
    var fits = function (t) { return x.measureText(t).width <= max; };
    while (small > 9) all.push(--small);
    for (i = 0; i < all.length; i++) {
      x.font = weight + ' ' + all[i] + 'px ' + family;
      if (fits(list.join(sep))) return [list.join(sep)];
      if (i < sizes.length - 1) continue;
      for (k = list.length - 1; k > 0; k--) {
        two = [list.slice(0, k).join(sep) + sep.replace(/ $/, ''), list.slice(k).join(sep)];
        if (two.every(fits)) return two;
      }
      /* A line each, before going smaller than can be read. */
      if (list.every(function (t) { return fits(t + sep); })) return list.map(function (t, n) { return n < list.length - 1 ? t + sep.replace(/ $/, '') : t; });
    }
    return [list.join(sep)];
  }

  /* A NAME, WHOLE. It gets smaller through the sizes given, then takes two lines
     about the same middle, and then gets smaller again. It is never cut. `flat`
     keeps it on one line, for a row with no room for two. Every name on every
     card goes through here. */
  function whole(x, text, left, y, max, weight, sizes, family, flat) {
    var t = String(text == null ? '' : text), s, lines, i;
    var font = function (n) { s = n; x.font = weight + ' ' + n + 'px ' + family; };
    var fits = function (l) { return x.measureText(l).width <= max; };
    for (i = 0; i < sizes.length; i++) {
      font(sizes[i]);
      if (fits(t)) { x.fillText(t, left, y); return; }
    }
    for (i = s; i > 6; i--) {
      font(i);
      if (fits(t)) break;
      lines = flat ? [t] : wrapLines(x, t, max);
      if (lines.length === 2 && lines.every(fits)) {
        x.fillText(lines[0], left, y - s * 0.62);
        x.fillText(lines[1], left, y + s * 0.5);
        return;
      }
    }
    x.fillText(t, left, y);
  }

  /* WHAT A PLAYER'S PERCENTAGE IS, given the leagues on the card. It allows for
     the minutes he is likely to get, in every league, and a priced row says so with
     `inMatch`. A Premier League row without it came from a page of the last release,
     which a browser can hold for five minutes. That is his chance over a full match,
     and the card must not call it anything else. */
  function basisOf(row, code) { return row && row.inMatch ? null : code; }
  function chanceText(codes) {
    var pl = codes.indexOf('PL') >= 0, rest = codes.some(function (c) { return c !== 'PL'; });
    return pl && rest ? 'A player\u2019s % is his chance of a card. Premier League: if he plays the full match.'
      : 'A player\u2019s % is his chance of a card, ' + (pl ? 'if he plays the full match.' : 'allowing for his likely minutes.');
  }
  /* The record's own legs: scripts/accas.mjs prices every league on likely minutes, and
     keeps the chances it picked on. The same man's match card moves on with the news. */
  var LOGGED_CHANCE = 'A player\u2019s % is his chance of a card as saved when picked, allowing for his likely minutes.';

  /* The brand mark: the Flag & Card logo (December 2026). A Card Yellow card on
     a pole, as a corner flag, tilted 15 degrees and cut by three rising bars.
     The bars are HOLES, filled with the even-odd rule, so the band's own
     gradient shows through them exactly as the reversed logo shows the page
     behind it. Card and pole are ONE outline: drawn as two shapes, the even-odd
     rule would cut a hole where they overlap. Drawn rather than loaded, so a
     card never waits on an image that may not arrive.
     Geometry is icons/brand.svg's, in the logo kit's units before the tilt. */
  function drawMark(x, cx, cy, h) {
    var s = h / 301.8;                       /* the tilted mark's full height */
    var ox = -69 * s, oy = -141.2 * s;       /* its middle, from the card's top left */
    var CW = 147.68 * s, CH = 213.9 * s, r = 17.8 * s, pw = 24 * s, foot = CH + 97.05 * s, pr = 9 * s;
    var bars = [[32.84, 142.55], [66.84, 109.45], [100.84, 71.25]];
    function sub(a, b, w, hh, q) {
      x.moveTo(a + q, b);
      x.arcTo(a + w, b, a + w, b + hh, q); x.arcTo(a + w, b + hh, a, b + hh, q);
      x.arcTo(a, b + hh, a, b, q); x.arcTo(a, b, a + w, b, q); x.closePath();
    }
    /* Scaled by hand rather than with ctx.scale(), so the card draws the same
       through every canvas the share adapters and their guard use. */
    x.save(); x.translate(cx, cy); x.rotate(15 * Math.PI / 180);
    x.beginPath();
    x.moveTo(ox + r, oy);
    x.arcTo(ox + CW, oy, ox + CW, oy + CH, r);
    x.arcTo(ox + CW, oy + CH, ox + pw, oy + CH, r);
    x.lineTo(ox + pw, oy + CH);
    x.arcTo(ox + pw, oy + foot, ox, oy + foot, pr);
    x.arcTo(ox, oy + foot, ox, oy, pr);
    x.arcTo(ox, oy, ox + CW, oy, r);
    x.closePath();
    for (var i = 0; i < bars.length; i++) {
      sub(ox + bars[i][0] * s, oy + bars[i][1] * s, 23 * s, (188.45 - bars[i][1]) * s, 4.8 * s);
    }
    x.fillStyle = '#FFC72C'; x.fill('evenodd');
    x.restore();
  }

  /* Heat and probability colours. Deliberately the same thresholds the pages
     use for their on-screen chips: a card that colours a fixture differently
     from the page it came from is worse than one with no colour at all. */
  function heatHex(heat, mid, hot) {
    hot = hot == null ? 4.2 : hot;
    mid = mid == null ? 3.5 : mid;
    return heat >= hot ? '#16a34a' : heat >= mid ? '#d97706' : '#64748b';
  }
  function probHex(p) { return p >= 0.50 ? '#dc2626' : p >= 0.30 ? '#d97706' : '#64748b'; }

  /* A club's colour, from a palette the caller supplies. Falls back to the
     desk's ink so a club with no colour still reads as a badge. */
  function clubColour(short, palette, th) {
    return (palette && palette[short]) || th.ink;
  }

  function badge(x, cx, mid, short, palette, th, w, h) {
    w = w || 46; h = h || 32;
    var col = clubColour(short, palette, th);
    x.fillStyle = col;
    roundRect(x, cx, mid - h / 2, w, h, 7); x.fill();
    x.fillStyle = textOn(col);
    x.font = '800 ' + Math.round(h * 0.44) + 'px ' + BODY;
    x.textAlign = 'center';
    x.fillText(short, cx + w / 2, mid + h * 0.16);
    x.textAlign = 'left';
    return cx + w;
  }

  /* WIDTH AND HEIGHT ARE ARGUMENTS NOW, defaulting to the portrait card every
     existing caller draws. The stat sheet is landscape, and the alternative —
     its own band and its own footer — would have put a second copy of the 18+
     line on the page. That line is the one piece of text on a share card that
     is not allowed to drift, so there is still exactly one of it. */
  function brandBand(x, th, title, subtitle, w, pill, sizes) {
    w = w || W;
    var g = x.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, th.from); g.addColorStop(1, th.to);
    x.fillStyle = g; x.fillRect(0, 0, w, 168);
    drawMark(x, w - P - 30, 84, 86);
    x.fillStyle = 'rgba(255,255,255,.82)'; x.font = '700 22px ' + BODY;
    x.fillText(th.strap, P, 66);
    x.fillStyle = '#ffffff'; x.font = '800 46px ' + DISP;
    whole(x, title, P, 126, w - P - 150, '800', sizes || [46, 42, 38, 34], DISP);
    x.fillStyle = '#586275'; x.font = '600 22px ' + BODY;
    /* THE LINEUP PILL, right-aligned on the subtitle row. Whether a price
       rests on the confirmed team sheet or on expected minutes is the
       condition every number on the card is computed under, and as a clause
       at the end of the subtitle it was the part a reader skipped. A pill is
       read first: green for the confirmed XI, amber while lineups are out. */
    var room = w - 2 * P;
    if (pill && pill.text) {
      x.font = '800 17px ' + BODY;
      var pw = x.measureText(pill.text).width + 32;
      x.fillStyle = pill.on ? '#15803d' : '#b45309';
      roundRect(x, w - P - pw, 210 - 26, pw, 36, 18); x.fill();
      x.fillStyle = '#ffffff'; x.textAlign = 'center';
      x.fillText(pill.text, w - P - pw / 2, 208); x.textAlign = 'left';
      room -= pw + 20;
      x.fillStyle = '#586275'; x.font = '600 22px ' + BODY;
    }
    whole(x, subtitle, P, 210, room, '600', [22, 21, 20, 19, 18], BODY, true);
  }

  function canvas(w, h) {
    w = w || W; h = h || H;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
    x.textAlign = 'left'; x.textBaseline = 'alphabetic';
    return { c: c, x: x };
  }

  /* THE SITE'S OWN FONTS. A browser fetches a font only when the page uses it,
     and a canvas does not count: it draws in a fallback instead. So every weight
     the cards use is asked for first, with letters from both halves of the
     alphabet the font files are split into, because names need both. A font that
     has not come in three seconds does not stop the card. */
  var FONT_MS = 3000, FONTS = null;
  function ready() {
    if (FONTS) return FONTS;
    var asked;
    try {
      var f = document.fonts;
      asked = !f ? null : Promise.all((f.load ? ['700 24px ' + DISP, '800 24px ' + DISP, '600 24px ' + BODY, '700 24px ' + BODY] : [])
        .map(function (font) { return f.load(font, 'a\u00e9\u010d\u0142'); })).then(function () { return f.ready; });
    } catch (e) { /* a browser without the font API just draws sooner */ }
    FONTS = new Promise(function (ok) {
      var limit = asked && document.fonts.load ? setTimeout(ok, FONT_MS) : 0;
      var done = function () { if (limit) clearTimeout(limit); ok(); };
      Promise.resolve(asked).then(done, done);
    });
    return FONTS;
  }

  function toBlob(c) {
    return new Promise(function (res) { c.toBlob(res, 'image/png'); });
  }

  /* ---- cards and corners for one match ----------------------------------- */
  var CORNERS_INK = '#0b6e4f', SITE = 'flagandcard.netlify.app', NONE = '\u2013';

  /* An expected number or a chance as the match page prints it. one() is
     CornersViews.one, and check-share.mjs holds the two together. */
  function one(v) { return v == null ? NONE : (Math.round(v * 10) / 10).toFixed(1); }
  function n1Text(v) { return v == null ? NONE : Number(v).toFixed(1); }
  function chance(v) { return v == null ? NONE : Math.round(v * 100) + '%'; }

  /* "28 Dec 2026". The time a card was made is UK time on every device, and
     says so: whoever reads the card cannot know where it was made. */
  var UK = 'Europe/London';
  function longDate(d, zone) {
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zone });
  }
  /* "Sun 4 Apr", which is how every newer card writes a day. */
  function shortDate(d) {
    return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: UK }).replace(',', '');
  }
  function ukTime(d) {
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: UK });
  }
  /* THE RESULTS DATE OF A CARD, for the leagues that are on it. One league goes in
     the foot: "Results to 30 Dec 2026". Two or more have a line above the foot with
     a date each: "Results: Premier League to 30 Dec, La Liga to 21 Dec." One date
     for them all is older than some have or newer than others have. `to` gives the
     date for a list of codes. A page from before this rule sends one date for them
     all, and its card says what it always did. */
  function resultsLine(codes, to) {
    var known = Object.keys(LEAGUE_NAME);
    return 'Results: ' + known.filter(function (c) { return codes.indexOf(c) >= 0; })
      .concat(codes.filter(function (c) { return known.indexOf(c) < 0; })).map(function (c) {
        var day = to([c]), d = new Date(day + 'T12:00:00Z');
        return (LEAGUE_NAME[c] || c) + (day && !isNaN(d) ? ' to ' + d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ' date not available');
      }).join(', ') + '.';
  }
  function resultsMeta(codes, to, madeAt) {
    codes = codes.filter(function (c, i) { return c && c !== 'ALL' && codes.indexOf(c) === i; });
    if (typeof to !== 'function') return { resultsTo: to, madeAt: madeAt };
    return codes.length > 1 ? { dated: true, results: resultsLine(codes, to), madeAt: madeAt }
      : { resultsTo: codes.length ? to(codes) : null, madeAt: madeAt };
  }
  /* That line as it is drawn: one row, or two when four leagues need them. */
  function resultsRows(x, meta, w) {
    if (!meta || !meta.results) return [];
    x.font = '600 18px ' + BODY;
    return wrapLines(x, meta.results, (w || W) - 2 * P);
  }
  function dataTime(meta) {
    /* The line above has the results dates. */
    if (meta.dated && !isNaN(new Date(meta.madeAt || NaN))) return 'Made ' + longDate(new Date(meta.madeAt), UK) + ', ' + ukTime(new Date(meta.madeAt)) + ' UK time';
    var to = meta.resultsTo ? new Date(meta.resultsTo + 'T12:00:00Z') : null, made = new Date(meta.madeAt || NaN);
    return (to && !isNaN(to) ? 'Results to ' + longDate(to, 'UTC') : 'Results date not available')
      + (isNaN(made) ? '' : ' · made ' + longDate(made, UK) + ', ' + ukTime(made) + ' UK time');
  }

  /* Text broken at spaces to fit, as a list of lines. */
  function wrapLines(x, text, max) {
    return String(text).split(' ').reduce(function (out, word) {
      var last = out[out.length - 1], longer = last ? last + ' ' + word : word;
      if (last && x.measureText(longer).width <= max) out[out.length - 1] = longer;
      else out.push(word);
      return out;
    }, []);
  }

  /* THE FOOT OF EVERY CARD. meta = { resultsTo: 'YYYY-MM-DD', madeAt: ISO time },
     or { dated: true, results: a date for each league, madeAt } (see resultsMeta),
     and `notes` are the caveats above it, the last one lowest. The 18+ line and
     the address have the last line to themselves, so neither can be cut. */
  function jointFooter(x, th, meta, notes, w, h) {
    w = w || W; h = h || H; meta = meta || {};
    var lines = (notes || [meta.warning, meta.note]).filter(Boolean).concat(resultsRows(x, meta, w));
    x.fillStyle = '#586275';
    lines.forEach(function (n, i) {
      whole(x, n, P, h - 102 - (lines.length - 1 - i) * 28, w - 2 * P, '600', [24, 22, 20, 18], BODY, true);
    });
    x.font = '600 24px ' + BODY;
    x.fillText(dataTime(meta), P, h - 70);
    x.fillStyle = '#0c1322'; x.font = '700 26px ' + BODY;
    x.fillText('18+ · begambleaware.org', P, h - 32);
    x.fillStyle = th.ink; x.font = '800 26px ' + DISP;
    x.textAlign = 'right'; x.fillText(SITE, w - P, h - 32); x.textAlign = 'left';
  }
  var ESTIMATE = 'Research estimates, not a guarantee.';
  /* The feed names some of the men out of a club's later matches, and not all. */
  var LATER = 'For matches after each club\u2019s next one, we know only some of the players who are out.';

  /* One of the two equal panels: a total, each side's share of it, then either
     the chances or the reason there are none. */
  function jointPanel(x, pn, sides, left, top, w, h) {
    var in1 = left + 24, in2 = left + w - 24, room = w - 48;
    x.fillStyle = '#f4f6fa'; roundRect(x, left, top, w, h, 16); x.fill();
    x.fillStyle = pn.ink; roundRect(x, left, top, w, 60, 16); x.fill();
    x.fillRect(left, top + 30, w, 30);
    x.fillStyle = '#ffffff'; x.font = '800 28px ' + DISP;
    x.fillText(pn.title, in1, top + 40);

    var line = function (label, value, y) {
      x.font = '800 28px ' + DISP;
      var vw = x.measureText(value).width;
      x.fillStyle = '#0c1322'; x.textAlign = 'right'; x.fillText(value, in2, y); x.textAlign = 'left';
      x.fillStyle = '#334155';
      whole(x, label, in1, y, room - vw - 16, '600', [26, 24, 22], BODY, true);
    };
    x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
    x.fillText('Expected total', in1, top + 104);
    x.fillStyle = pn.ink; x.font = '800 84px ' + DISP;
    x.fillText(pn.total, in1, top + 186);
    line(sides[0].name, pn.home, top + 236);
    line(sides[1].name, pn.away, top + 276);
    x.fillStyle = '#c2c8d4'; x.fillRect(in1, top + 298, room, 2);
    if (pn.rows.length) {
      pn.rows.forEach(function (r, i) { line(r.label, r.value, top + 338 + i * 40); });
    } else {
      x.fillStyle = '#334155'; x.font = '600 26px ' + BODY;
      wrapLines(x, pn.note, room).slice(0, 4).forEach(function (t, i) { x.fillText(t, in1, top + 342 + i * 36); });
    }
  }

  /*
   * spec = jointMatchSpec(p, corners, ctx). p is a priced fixture, corners is
   * what CornersCore.priceIn() gave for it or null, and ctx is
   *   league, seasonLabel, roundWord, clubBy, palette, whenText
   *   pricedOffXI         whether the prices rest on a confirmed team sheet
   *   resultsTo, madeAt   the data time (see jointFooter)
   *   cornersNote         why corners is null
   *   cardNote            a warning about this match, before the usual note
   *   risks               { SHORT: [{ name, prob, mark }] }, the players the
   *                       page lists, mark being OUT, DOUBT, SUB or null. A
   *                       page that sends none gets the likeliest three.
   */
  function jointMatchSpec(p, corners, ctx) {
    var f = p.fx, m = p.m || {}, over = m.over || {}, r = p.ref || {};
    var name = function (short) { return ((ctx.clubBy && ctx.clubBy[short]) || {}).name || short; };
    var listed = candidatesOf(p);
    var risks = function (short) {
      return ((ctx.risks && ctx.risks[short]) || listed.filter(function (c) { return c.club === short; })
        .map(function (c) { return { name: c.name, prob: c.prob }; })).slice(0, 3);
    };
    var refName = r.name || (r.ref && r.ref.n), exp = (corners && corners.exp) || {};
    return {
      league: ctx.league, title: name(f.h) + ' v ' + name(f.a), palette: ctx.palette,
      filename: theme(ctx.league).slug + '-' + slug(f.h) + '-' + slug(f.a) + '.png',
      subtitle: [ctx.seasonLabel, f.r ? (ctx.roundWord || 'Matchday') + ' ' + f.r : null].filter(Boolean).join(' · '),
      when: (ctx.whenText && ctx.whenText(f.d)) || 'Time to be confirmed',
      lineup: lineupPill(p, ctx.pricedOffXI),
      /* In parts, because they are not cut in the order they are read. */
      ref: !refName ? { name: 'Referee not named', rate: '', note: '' } : {
        name: 'Referee: ' + refDisplay(refName, ctx.league),
        rate: r.ref && r.ref.ypg != null ? ' · ' + Number(r.ref.ypg).toFixed(2) + ' yellows a game' : '',
        note: !r.ref ? ' (no card record yet, so the league rate is used)'
          : r.ref.borrowed ? ' (card record from another league)' : ''
      },
      sides: [f.h, f.a].map(function (s) { return { short: s, name: name(s), risks: risks(s) }; }),
      cards: {
        total: n1Text(m.expected), home: n1Text(m.expectedHome), away: n1Text(m.expectedAway),
        rows: [3.5, 4.5, 5.5].map(function (n) { return { label: 'Over ' + n, value: chance(over[n]) }; })
          .concat([{ label: 'Both carded', value: chance(m.bothCarded) }])
      },
      corners: {
        total: one(exp.total), home: one(exp.home), away: one(exp.away),
        rows: ((corners && corners.lines) || []).map(function (l) { return { label: 'Over ' + l.line, value: chance(l.ours) }; }),
        note: ctx.cornersNote || 'Corners: no data for this match.'
      },
      chance: chanceText([basisOf(p, ctx.league)]),
      meta: { resultsTo: ctx.resultsTo, madeAt: ctx.madeAt, warning: ctx.cardNote || null, note: ESTIMATE }
    };
  }

  /* Each word is on the card, so the colour is only an extra. */
  var MARK_INK = { OUT: '#b91c1c', DOUBT: '#92400e' };

  function jointMatchCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      /* A line of results dates takes 28px. The players give half, from the space
         around their rows, and move up by the rest. */
      var line = 28 * resultsRows(x, spec.meta).length, up = line / 2, step = 69 - line / 7, from = 340 - line / 7, deep = 480 - line / 7;
      var gap = 24, pw = (W - 2 * P - gap) / 2, right = P + pw + gap;
      brandBand(x, th, spec.title, spec.subtitle, W, null, [46, 42, 38, 34, 30, 27, 24]);

      x.font = '800 24px ' + BODY;
      var lw = x.measureText(spec.lineup.text).width + 40;
      x.fillStyle = spec.lineup.on ? '#15803d' : '#b45309';
      roundRect(x, W - P - lw, 234, lw, 46, 23); x.fill();
      x.fillStyle = '#ffffff'; x.textAlign = 'center';
      x.fillText(spec.lineup.text, W - P - lw / 2, 265); x.textAlign = 'left';
      x.fillStyle = '#0c1322';
      whole(x, spec.when, P, 266, W - 2 * P - lw - 20, '800', [30, 27, 24], DISP, true);
      x.fillStyle = '#334155';
      whole(x, spec.ref.name + spec.ref.rate + spec.ref.note, P, 312, W - 2 * P, '600', [26, 24, 22, 20], BODY, true);

      var c = spec.cards, n = spec.corners;
      jointPanel(x, { title: 'CARDS', ink: th.ink, total: c.total, home: c.home, away: c.away, rows: c.rows },
                 spec.sides, P, from, pw, deep);
      jointPanel(x, { title: 'CORNERS', ink: CORNERS_INK, total: n.total, home: n.home, away: n.away, rows: n.rows, note: n.note },
                 spec.sides, right, from, pw, deep);

      x.fillStyle = '#0c1322'; x.font = '800 30px ' + DISP;
      x.fillText('Most likely to be booked', P, 862 - up);
      x.fillStyle = '#586275';
      whole(x, spec.chance, P, 890 - up, W - 2 * P, '600', [21, 20, 19], BODY, true);
      spec.sides.forEach(function (s, i) {
        var box = i ? right : P, left = box + 24, room = pw - 48;
        /* Outlined, not filled: the amber chance needs white behind it. */
        x.strokeStyle = '#d5dae3'; x.lineWidth = 2;
        roundRect(x, box + 1, 906 - up, pw - 2, 284 - up, 16); x.stroke();
        badge(x, left, 942 - up, s.short, spec.palette, th, 72, 44);
        x.fillStyle = '#0c1322';
        whole(x, s.name, left + 88, 951 - up, room - 88, '700', [26, 24, 22], BODY, true);
        if (!s.risks.length) {
          x.fillStyle = '#586275'; x.font = '600 26px ' + BODY;
          x.fillText('No rated players.', left, 1016 - up);
        }
        s.risks.forEach(function (r, j) {
          var y = 1016 - up + j * step, value = chance(r.prob);
          x.fillStyle = '#e3e7ee'; x.fillRect(left, y - 44, room, 2);
          x.font = '800 40px ' + DISP;
          var vw = x.measureText(value).width;
          x.fillStyle = probHex(r.prob); x.textAlign = 'right';
          x.fillText(value, left + room, y + 4); x.textAlign = 'left';
          x.fillStyle = '#0c1322';
          whole(x, r.name, left, r.mark ? y - 13 : y, room - vw - 20, '700', [30, 27, 24], BODY, !!r.mark);
          if (r.mark) {
            x.fillStyle = MARK_INK[r.mark] || '#334155'; x.font = '800 24px ' + BODY;
            x.fillText(r.mark, left, y + 16);
          }
        });
      });
      jointFooter(x, th, spec.meta);
      return toBlob(k.c);
    });
  }

  /* A EUROPEAN TIE, on the same card. Three things are different. Each side is
     priced on its own league's season, because a few European matches are not a
     sample, and the card says so. The referee's record is his European one or
     none: what he does at home is another competition's. And nothing works out
     corners for a tie, so that panel says so. The round is UEFA's own name for
     it. */
  function uclMatchSpec(p, ctx) {
    var u = p.uref, r = p.ref || {}, named = r.name || (p.fx && p.fx.ref) || null;
    var spec = jointMatchSpec(Object.assign({}, p, { ref: { name: named } }), null, Object.assign({}, ctx, {
      league: 'UCL', pricedOffXI: false, cornersNote: 'Corners: not worked out for European matches.',
      whenText: function (d) { return (d && ctx.whenText ? ctx.whenText(d) : '') || 'Kick-off not published yet'; },
      cardNote: 'Each side is priced on its own league form' + (ctx.formSeason ? ', ' + ctx.formSeason : '') + '.'
    }));
    spec.subtitle = [ctx.seasonLabel, p.fx.r].filter(Boolean).join(' \u00b7 ');
    /* Two leagues, or one when both clubs are from it. */
    spec.meta = Object.assign({ warning: spec.meta.warning, note: spec.meta.note },
      resultsMeta([p.Lh, p.La].map(function (L) { return L && L.code; }), ctx.resultsTo, ctx.madeAt));
    if (named) {
      spec.ref.rate = u && u.ypg != null ? ' \u00b7 ' + Number(u.ypg).toFixed(2) + ' yellows a game in ' + u.matches + ' Champions League matches' : '';
      spec.ref.note = spec.ref.rate ? '' : ' (no European record, so the average is used)';
    }
    return spec;
  }

  /* ---- the stat sheet --------------------------------------------------- */
  /*
   * A LANDSCAPE THREE-COLUMN DOSSIER, in the shape the betting-graphic houses
   * use: each club down one side, the match itself down the middle. It reads
   * at a glance in a timeline, which the portrait card does not — that one is
   * a ranked list and answers "who is likeliest booked", where this answers
   * "what am I looking at".
   *
   * EVERY PANEL IS A BOOKINGS PANEL. The graphics this borrows its shape from
   * rank goals, assists, shots and saves, none of which this desk models or
   * has any business implying it does. The columns here are the four things
   * that actually drive a card — yellows per 90, fouls committed, fouls won,
   * and the season's cautions — plus the desk's own P(card) for this fixture,
   * which is the one number a stats graphic cannot print.
   *
   * The referee panel drops "penalties per game" for CARDS PER FOUL. Penalties
   * are not in the match records this desk builds referees from, so that field
   * is null for every official in all three divisions; cards per foul is both
   * available and the better question — how readily this official reaches for
   * the card once a foul has been given.
   *
   * spec = {
   *   league, title, subtitle, lineup, palette, filename, meta,
   *   home / away: { short, name, rank, panels: [{label, unit, rows: [{n, v, dots}]}] },
   *   ref:   { line, stats: [{label, value}] },
   *   match: { expected, cells: [{label, value}] },
   *   h2h:   { label, rows: [{left, right}] },
   *   trends:{ label, rows: [{label, home: [true|false|null], away: [...]}] },
   *   basis: 'a line saying what the numbers are drawn from', chance
   * }
   */
  var SW = 1600, SH = 1120;

  /* A MARK PER PANEL, in the heading's own ink. The reference layouts this
     borrows its shape from put a glyph on every heading, and it does more than
     decorate: four headings in a column of identical type read as one block,
     and the eye has to parse words to find the one it wants. Drawn rather than
     loaded — a card must never wait on an icon font — and keyed off the label
     so a panel that is renamed keeps its meaning or falls back to nothing
     rather than to the wrong picture. */
  function panelIcon(x, label, cx, cy, s) {
    var l = String(label || '').toLowerCase();
    x.save();
    x.translate(cx, cy);
    if (/booked|card|yellow|red/.test(l)) {
      /* A card, angled — the desk's own mark, in miniature. */
      x.rotate(-0.18);
      roundRect(x, -s * 0.32, -s * 0.5, s * 0.64, s, s * 0.14);
      x.fill();
    } else if (/foul(s)? committed|committed/.test(l)) {
      /* A whistle: body and spout. */
      x.beginPath(); x.arc(-s * 0.1, 0, s * 0.42, 0, Math.PI * 2); x.fill();
      roundRect(x, s * 0.2, -s * 0.2, s * 0.5, s * 0.34, s * 0.1); x.fill();
    } else if (/won|win/.test(l)) {
      /* An open hand — the foul is being taken, not given. */
      roundRect(x, -s * 0.34, -s * 0.18, s * 0.68, s * 0.6, s * 0.12); x.fill();
      for (var i = 0; i < 3; i++) {
        roundRect(x, -s * 0.34 + i * s * 0.25, -s * 0.52, s * 0.16, s * 0.4,
                  s * 0.08);
        x.fill();
      }
    } else {
      /* Unknown heading: a dot, which reads as deliberate where a wrong
         pictogram would read as a mistake. */
      x.beginPath(); x.arc(0, 0, s * 0.22, 0, Math.PI * 2); x.fill();
    }
    x.restore();
  }

  function panelStack(x, th, side, cx, cy, cw, palette, avail) {
    var col = clubColour(side.short, palette, th);
    x.fillStyle = col; roundRect(x, cx, cy, cw, 62, 14); x.fill();

    /* The club's code sits in the colour bar, on a tinted plate in the bar's own
       ink: the usual chip is the club's colour, and would not show on it. */
    var bd = 46, nx = cx, nw = cw, bx = cx + 10, by = cy + (62 - 46) / 2;
    x.save();
    x.globalAlpha = 0.2; x.fillStyle = textOn(col);
    roundRect(x, bx, by, bd, bd, 10); x.fill();
    x.restore();
    x.fillStyle = textOn(col); x.font = '800 15px ' + DISP;
    x.textAlign = 'center';
    x.fillText(side.short || '', bx + bd / 2, by + bd / 2 + 5);
    x.textAlign = 'left';
    nx = cx + 10 + bd; nw = cw - (10 + bd) - 12;

    x.fillStyle = textOn(col);
    x.textAlign = 'center';
    /* THE CLUB'S LEAGUE RANK rides under its name when the desk has one —
       "2.53 cards a game at home · 14th". A rate alone asks the reader to
       know the league; the rank says whether it is a lot. */
    whole(x, (side.name || side.short || '').toUpperCase(), nx + nw / 2, cy + (side.rank ? 33 : 42), nw - 16,
          '800', side.rank ? [26, 24, 22, 20] : [30, 27, 24, 21], DISP, true);
    if (side.rank) {
      x.globalAlpha = 0.86;
      whole(x, side.rank, nx + nw / 2, cy + 53, nw - 16, '600', [14, 13, 12], BODY, true);
      x.globalAlpha = 1;
    }
    x.textAlign = 'left';

    var panels = (side.panels || []).slice(0, 4);
    if (!panels.length) return;
    var gap = 14, top = cy + 62 + gap;
    var ph = Math.floor((avail - (cy + 62 + gap) - (panels.length - 1) * gap) / panels.length);
    panels.forEach(function (pn, i) {
      var py = top + i * (ph + gap);
      x.fillStyle = '#f4f6fa'; roundRect(x, cx, py, cw, ph, 12); x.fill();
      /* THE HEADING WEARS THE CLUB'S COLOUR. It was grey on grey, which left
         four panels a side reading as one undifferentiated column and made the
         only coloured thing on each half the name bar at the top — so at a
         glance a reader had to work out which side of the card they were on
         from the club names alone. The strip is square along its bottom edge
         so it meets the rows rather than floating above them. */
      var hh = 30;
      x.fillStyle = col;
      x.beginPath();
      x.moveTo(cx, py + hh); x.lineTo(cx, py + 12);
      x.arcTo(cx, py, cx + 12, py, 12);
      x.lineTo(cx + cw - 12, py);
      x.arcTo(cx + cw, py, cx + cw, py + 12, 12);
      x.lineTo(cx + cw, py + hh); x.closePath(); x.fill();
      x.fillStyle = textOn(col);
      panelIcon(x, pn.label, cx + 14, py + hh / 2, 15);
      x.font = '700 15px ' + BODY;
      x.fillText(pn.label.toUpperCase(), cx + 36, py + 21);
      var hasDots = (pn.rows || []).some(function (r) { return r && r.dots; });
      if (pn.unit) {
        x.textAlign = 'right';
        /* The unit is a qualifier, not a heading — held back so "PER 90" does
           not read with the same weight as "FOULS COMMITTED". */
        x.globalAlpha = 0.72;
        x.fillText(((hasDots ? 'last 5 · ' : '') + pn.unit).toUpperCase(), cx + cw - 14, py + 21);
        x.globalAlpha = 1;
        x.textAlign = 'left';
      }
      var rows = (pn.rows || []).slice(0, 5);
      /* A panel with nothing in it says so. A desk with no rated players is an
         ordinary early-season state, and five blank lines read as a broken
         card rather than a thin squad. */
      if (!rows.length) {
        x.fillStyle = '#a8b0be'; x.font = '600 17px ' + BODY;
        x.fillText('no rated players yet', cx + 14, py + 54);
        return;
      }
      var rh = Math.min(30, (ph - 34) / rows.length);
      rows.forEach(function (r, j) {
        var ry = py + 32 + j * rh + rh - 8;
        var tx = cx + 14;
        x.fillStyle = '#c2c8d4'; x.font = '700 15px ' + DISP;
        x.fillText(String(j + 1) + '.', tx, ry);
        tx += 26;
        /* THE LAST FIVE, as dots before the figure: filled for a game that
           counted (booked, or at least one foul), hollow for one that did not,
           most recent on the left. A row with no strip leaves the space blank
           rather than drawing five hollow dots that would read as five clean
           games. */
        var dotsW = hasDots ? 5 * 9 + 4 * 4 + 12 : 0;
        if (r.dots) {
          var dx = cx + cw - 74 - dotsW + 6;
          r.dots.slice(0, 5).forEach(function (on, k) {
            x.beginPath(); x.arc(dx + k * 13 + 4.5, ry - 6, 4.5, 0, Math.PI * 2);
            if (on) { x.fillStyle = pn.dotInk || th.ink; x.fill(); }
            else { x.strokeStyle = '#c2c8d4'; x.lineWidth = 1.5; x.stroke(); }
          });
        }
        x.fillStyle = '#0c1322';
        whole(x, r.n, tx, ry, cx + cw - 74 - dotsW - tx, '600', [19, 18, 17, 16, 15, 14], BODY, true);
        x.fillStyle = th.ink; x.font = '800 19px ' + DISP;
        x.textAlign = 'right'; x.fillText(String(r.v), cx + cw - 14, ry);
        x.textAlign = 'left';
      });
    });
  }

  function statSheetCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(SW, SH), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle, SW, spec.lineup && { on: spec.lineup.on, text: spec.lineup.text.toUpperCase() });

      var P2 = 40, gap = 20, sideW = 450;
      var centreX = P2 + sideW + gap;
      var centreW = SW - 2 * P2 - 2 * sideW - 2 * gap;
      var top = 232, bottom = SH - 142;

      panelStack(x, th, spec.home || {}, P2, top, sideW, spec.palette, bottom);
      panelStack(x, th, spec.away || {}, SW - P2 - sideW, top, sideW, spec.palette, bottom);

      /* ---- the middle column ---- */
      var cy = top;
      /* THE REFEREE, first and largest, because he is the biggest single
         multiplier this desk applies and the reason two identical squads price
         differently on two weekends. */
      var rf = spec.ref || {};
      var seasons = (rf.seasons || []).filter(function (z) { return z && z.ypg != null; });
      var rfH = seasons.length ? 164 : 132;
      x.fillStyle = '#0c1322'; roundRect(x, centreX, cy, centreW, rfH, 14); x.fill();
      x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '700 15px ' + BODY;
      x.textAlign = 'center';
      x.fillText('REFEREE', centreX + centreW / 2, cy + 28);
      x.fillStyle = '#ffffff';
      whole(x, rf.line || 'Not yet appointed', centreX + centreW / 2, cy + 64, centreW - 28, '800', [30, 27, 24, 21], DISP, true);
      var rs = (rf.stats || []).slice(0, 4), rw = centreW / Math.max(1, rs.length);
      rs.forEach(function (st, i) {
        var sx = centreX + i * rw + rw / 2;
        x.fillStyle = '#ffd84d'; x.font = '800 26px ' + DISP;
        x.fillText(String(st.value), sx, cy + 106);
        /* 12px, measured: "YELLOWS PER GAME" is the longest of the four and
           at 13px it ran a hair over its quarter of the panel and came out as
           "YELLOWS PER GA…". The labels are not abbreviated instead, because
           three of these four are per game and one — cards per foul — is a
           ratio, and a blanket "per game" heading would be wrong about it. */
        x.fillStyle = 'rgba(255,255,255,.55)';
        whole(x, st.label.toUpperCase(), sx, cy + 124, rw - 8, '600', [12, 11, 10], BODY, true);
      });
      /* THIS SEASON NEXT TO LAST. The four figures above are this season's. */
      if (seasons.length) {
        x.fillStyle = 'rgba(255,255,255,.12)';
        x.fillRect(centreX + 20, cy + 138, centreW - 40, 1);
        var sl = seasons.map(function (z) {
          return z.label + ': ' + Number(z.ypg).toFixed(2) + ' yellows a game ('
            + z.n + (z.n === 1 ? ' game' : ' games') + (z.from ? ', ' + z.from : '') + ')';
        }).join('   ·   ');
        x.fillStyle = 'rgba(255,255,255,.82)';
        whole(x, sl, centreX + centreW / 2, cy + 156, centreW - 28, '600', [14, 13, 12], BODY, true);
      }
      x.textAlign = 'left';
      cy += rfH + 18;

      /* ---- the match itself ---- */
      /* IT TAKES WHATEVER THE HEAD TO HEAD DOES NOT NEED. This was the other
         way round — the match box was a fixed 150 and h2h took the rest of the
         column — and it left white space in both directions. The combined page
         has no h2h files at all, so a card shared from there drew a third of
         the middle column empty; and every desk emits h2h as ONE summary line
         rather than a list of meetings, so even with h2h the row sat at the
         top of a box three hundred pixels tall. Sizing the smaller, fixed
         panel first and giving the surplus to the bigger one settles both. */
      var m = spec.match || {};
      var hRows = ((spec.h2h && spec.h2h.rows) || []).slice(0, 5);
      var hasH2H = !!hRows.length;
      var hh = hasH2H ? 46 + hRows.length * 34 : 0;
      /* THE FORM GRID takes a fixed height and the match panel gives it up.
         Same reasoning as the head to head above: size the fixed thing first
         and let the elastic one absorb what is left. The expected-cards figure
         had grown to fill a box three hundred pixels tall and was reading as
         one number adrift in white, so this costs nothing it was using. */
      var tRows = ((spec.trends && spec.trends.rows) || []).slice(0, 4);
      var hasTrends = !!tRows.length;
      var tSt = 46 + 22;                       // heading + the two club names
      var th2 = hasTrends ? tSt + tRows.length * 30 + 10 : 0;
      var mh = bottom - cy - (hasH2H ? hh + 18 : 0) - (hasTrends ? th2 + 18 : 0);
      x.fillStyle = '#f4f6fa'; roundRect(x, centreX, cy, centreW, mh, 14); x.fill();
      x.textAlign = 'center';
      /* CENTRED IN WHATEVER HEIGHT THE BOX HAS. Anchored to the top it sat
         with a hole under it whenever the panel grew to fill a missing head to
         head. At the box's natural 150 this puts it within a pixel of where it
         always was, so the two cases are one expression rather than a branch. */
      var midY = cy + (mh - 26) / 2;
      /* AND IT GROWS WITH THE BOX. Centring alone left the number its old
         62px in a box three times the height, so the panel read as one small
         figure adrift in white. The floor is the height it has always been at
         the natural 150, so the head-to-head case is unchanged. */
      var efs = Math.max(62, Math.min(140, Math.round(mh * 0.32)));
      x.fillStyle = '#8b94a5'; x.font = '700 15px ' + BODY;
      x.fillText('EXPECTED CARDS', centreX + centreW / 2, midY - efs * 0.45);
      x.fillStyle = m.expected != null ? heatHex(m.expected, spec.heatMid, spec.heatHot) : '#64748b';
      x.font = '800 ' + efs + 'px ' + DISP;
      x.fillText(m.expected != null ? Number(m.expected).toFixed(1) : NONE,
                 centreX + centreW / 2, midY + efs * 0.48);
      var cells = (m.cells || []).slice(0, 4), cwid = centreW / Math.max(1, cells.length);
      /* Pinned to the BOTTOM of the box, not to a fixed offset from its top —
         otherwise they stay up by the big number and float in a tall box. */
      var cellY = cy + mh - 28;
      cells.forEach(function (cl, i) {
        var sx = centreX + i * cwid + cwid / 2;
        x.fillStyle = '#0c1322'; x.font = '800 22px ' + DISP;
        x.fillText(String(cl.value), sx, cellY);
        x.fillStyle = '#586275';
        whole(x, cl.label.toUpperCase(), sx, cellY + 18, cwid - 10, '600', [13, 12, 11], BODY, true);
      });
      x.textAlign = 'left';
      cy += mh + 18;

      /* ---- what each side has actually been doing ----
         The reference layout carries a "betting trends" grid of goals, corners
         and both-teams-to-score. This desk models none of those and must not
         imply it does, so the grid asks the same QUESTION in the only currency
         here: was this club carded, and how heavily, in each of its last five.
         A tick is a fact about a played match, not a forecast. */
      if (hasTrends) {
        var tr = spec.trends;
        x.fillStyle = '#f4f6fa'; roundRect(x, centreX, cy, centreW, th2, 14); x.fill();
        x.textAlign = 'center';
        x.fillStyle = '#8b94a5'; x.font = '700 15px ' + BODY;
        x.fillText((tr.label || 'LAST 5 · CARDS').toUpperCase(),
                   centreX + centreW / 2, cy + 26);

        /* Each half wears its own club's colour, which is what lets a reader
           tell the two columns apart at a glance rather than by position. */
        var halfW = (centreW - 36) / 2;
        [['home', centreX + 12], ['away', centreX + 24 + halfW]]
          .forEach(function (pair) {
            var side = spec[pair[0]] || {};
            var col2 = clubColour(side.short, spec.palette, th);
            x.fillStyle = col2;
            roundRect(x, pair[1], cy + 36, halfW, 22, 6); x.fill();
            x.fillStyle = textOn(col2); x.font = '800 13px ' + DISP;
            x.fillText((side.short || '').toUpperCase(), pair[1] + halfW / 2, cy + 52);
          });

        /* SIZED FROM THE BOX, not from a constant. The label allowance was a
           hard 96px and every row came out as "2+ TEAM CAR…" — the pills take
           a known width, so what is left is arithmetic and there is no reason
           to guess at it. */
        var d2 = 18, gap2 = 4, nMarks = 5;
        var pillsW = nMarks * (d2 + gap2);
        var labW = halfW - pillsW - 10;
        tRows.forEach(function (row, i) {
          var ry = cy + tSt + i * 30;
          x.textAlign = 'left';
          x.fillStyle = '#586275'; x.font = '600 12px ' + BODY;
          var lab = String(row.label || '').toUpperCase();
          [['home', centreX + 12], ['away', centreX + 24 + halfW]]
            .forEach(function (pair) {
              x.textAlign = 'left';
              x.fillStyle = '#586275';
              whole(x, lab, pair[1] + 4, ry + 18, labW, '600', [12, 11, 10], BODY, true);
              var marks = (row[pair[0]] || []).slice(0, nMarks);
              var startX = pair[1] + halfW - (marks.length * (d2 + gap2)) + gap2;
              marks.forEach(function (v, j) {
                var mx = startX + j * (d2 + gap2);
                /* THREE STATES, not two. null is "not applicable" — a club
                   with fewer than five completed matches, which is every club
                   in August — and drawing it as a No would state that it kept
                   a clean sheet in a game it has not played. The reference
                   layout makes the same distinction and it is the honest one. */
                x.fillStyle = v === null || v === undefined ? '#c2c8d4'
                  : v ? '#16a34a' : '#dc2626';
                x.beginPath(); x.arc(mx + d2 / 2, ry + 12, d2 / 2, 0, Math.PI * 2);
                x.fill();
                x.fillStyle = '#ffffff'; x.font = '800 12px ' + DISP;
                x.textAlign = 'center';
                x.fillText(v === null || v === undefined ? '–' : (v ? 'Y' : 'N'),
                           mx + d2 / 2, ry + 16);
              });
            });
        });
        x.textAlign = 'left';
        cy += th2 + 18;
      }

      /* ---- head to head, in CARDS ---- */
      var h = spec.h2h;
      if (hasH2H) {
        x.fillStyle = '#f4f6fa'; roundRect(x, centreX, cy, centreW, hh, 14); x.fill();
        x.fillStyle = '#8b94a5'; x.font = '700 15px ' + BODY;
        x.textAlign = 'center';
        x.fillText((h.label || 'HEAD TO HEAD').toUpperCase(), centreX + centreW / 2, cy + 26);
        x.textAlign = 'left';
        var hr = hRows;
        var rh2 = Math.min(34, (hh - 40) / Math.max(1, hr.length));
        hr.forEach(function (r, i) {
          var ry = cy + 36 + i * rh2 + rh2 - 10;
          x.font = '800 18px ' + DISP;
          var rightW = x.measureText(String(r.right)).width;
          x.fillStyle = '#586275';
          whole(x, r.left, centreX + 16, ry, centreW - 48 - rightW, '600', [18, 17, 16, 15, 14], BODY, true);
          x.fillStyle = '#0c1322'; x.font = '800 18px ' + DISP;
          x.textAlign = 'right'; x.fillText(String(r.right), centreX + centreW - 16, ry);
          x.textAlign = 'left';
        });
      }

      /* WHAT THE NUMBERS ARE DRAWN FROM, on the card. The reference layouts
         carry it along the bottom — "ALL DATA FROM 2026-27 DOMESTIC SEASON" —
         and they are right to: a card outlives the page it came from, and a
         rate with no stated season is a rate a reader cannot check or date. */
      jointFooter(x, th, spec.meta, [[spec.chance, spec.basis && spec.basis + '.', ESTIMATE].filter(Boolean).join(' ')], SW, SH);
      return toBlob(k.c);
    });
  }

  /* ---- most booked this season -------------------------------------------- */
  /*
   * spec = { title, subtitle, meta, palettes: { PL: {...} },
   *   panels: [{ code, title, sub, rows: [{ n, c, v }] }] }, a panel to a league.
   *
   * Two panels to a row, so a name has room to be read whole. One league has the
   * whole width.
   */
  function rankCard(spec) {
    return ready().then(function () {
      var th = theme('ALL'), k = canvas(), x = k.x;
      var panels = (spec.panels || []).slice(0, 4), cols = panels.length > 1 ? 2 : 1;
      var gap = 20, top = 240, bottom = H - 150 - 28 * resultsRows(x, spec.meta).length, deep = Math.ceil(panels.length / cols) || 1;
      var cw = (W - 2 * P - gap * (cols - 1)) / cols, ch = (bottom - top - gap * (deep - 1)) / deep;
      brandBand(x, th, spec.title, spec.subtitle);
      panels.forEach(function (p, i) {
        var cx = P + (i % cols) * (cw + gap), cy = top + Math.floor(i / cols) * (ch + gap);
        var own = (spec.palettes || {})[p.code], rows = (p.rows || []).slice(0, 10);
        x.fillStyle = '#f4f6fa'; roundRect(x, cx, cy, cw, ch, 14); x.fill();
        var after = leagueChip(x, cx + 14, cy + 28, p.code);
        x.fillStyle = '#0c1322'; x.font = '800 24px ' + DISP;
        x.fillText(p.title || '', after + 4, cy + 36);
        x.fillStyle = '#586275';
        whole(x, p.sub || '', cx + 14, cy + 64, cw - 28, '600', [18, 17, 16, 15, 14], BODY, true);
        if (!rows.length) {
          x.font = '600 20px ' + BODY; x.fillText('Nobody booked yet.', cx + 14, cy + 108);
          return;
        }
        var rh = Math.min(64, (ch - 84) / rows.length), big = rh > 50 ? 28 : 22;
        rows.forEach(function (r, j) {
          var mid = cy + 76 + j * rh + rh / 2, base = mid + big * 0.35;
          x.fillStyle = '#8b94a5'; x.font = '700 ' + (big - 4) + 'px ' + BODY; x.textAlign = 'right';
          x.fillText(String(j + 1), cx + 40, base); x.textAlign = 'left';
          var tx = badge(x, cx + 50, mid, r.c, own, th, 48, Math.min(32, rh - 8)) + 10;
          x.fillStyle = '#0c1322'; x.font = '800 ' + (big + 2) + 'px ' + DISP; x.textAlign = 'right';
          x.fillText(String(r.v), cx + cw - 14, base); x.textAlign = 'left';
          var vw = x.measureText(String(r.v)).width;
          whole(x, r.n, tx, base, cx + cw - 14 - vw - 12 - tx, '700', big > 22 ? [28, 25, 22, 20] : [22, 20, 18, 17], BODY, rh < 40);
        });
      });
      jointFooter(x, th, spec.meta, ['Cards shown this season. In one match, a second yellow counts once.']);
      return toBlob(k.c);
    });
  }

  /* ---- the matchday card -------------------------------------------------- */
  /*
   * One date: each match with its expected cards and corners, in the order the
   * page has them. Up to ten rows, then "10 of 22 matches".
   *
   * spec = matchdaySpec(rows, meta). rows are all the date's matches that are
   * on, in order: { time, tag, home, away, cards, corners, state }, where time
   * is UK time or 'TBC', tag is the league's code, cards and corners are numbers
   * or null, and state is 'finished', 'live' or null.
   * meta = { key: 'YYYY-MM-DD', sort: 'cards' or 'corners', total, resultsTo,
   * madeAt }; the last two are for jointFooter.
   */
  var DAY_ROWS = 10;
  var LEAGUE_NAME = { PL: 'Premier League', EFLC: 'Championship', LL: 'La Liga', SA: 'Serie A' };

  function matchdaySpec(rows, meta) {
    var shown = rows.slice(0, DAY_ROWS), total = meta.total == null ? rows.length : meta.total;
    var day = new Date(meta.key + 'T12:00:00Z');
    var any = function (test) { return shown.some(test); };
    /* The model is not tested on the Championship, so nothing a page sends for
       it is printed. */
    var untested = function (r) { return r.tag === 'EFLC'; };
    var corner = function (r) { return untested(r) ? null : r.corners; };
    return {
      league: 'ALL',
      title: isNaN(day) ? String(meta.key) : day.toLocaleDateString('en-GB',
        { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(',', ''),
      subtitle: 'Ranked by expected ' + (meta.sort === 'corners' ? 'corners' : 'cards'),
      rows: shown.map(function (r) {
        return {
          teams: r.home + ' v ' + r.away,
          when: [r.time || 'TBC', LEAGUE_NAME[r.tag] || r.tag,
            r.state === 'finished' ? 'Finished' : r.state === 'live' ? 'Kicked off' : null].filter(Boolean).join(' \u00b7 '),
          /* The model prices a finished match with today's ratings, which is
             not what it said before the match, so there is no number. */
          cards: r.state === 'finished' ? NONE : n1Text(r.cards),
          corners: one(corner(r))
        };
      }),
      count: total > shown.length ? shown.length + ' of ' + total + ' matches' : null,
      notes: [
        any(untested) ? 'Championship corners: not tested' : null,
        any(function (r) { return r.corners == null && !untested(r); }) ? 'A dash under corners means there is no number for that match.' : null,
        meta.sort === 'corners' && any(function (r) { return corner(r) == null; }) ? 'Matches with no corner number come last.' : null,
        any(function (r) { return r.state === 'finished'; }) 
          ? 'Finished matches: no card number.' + (meta.sort === 'corners' ? '' : ' Order uses today\u2019s ratings.') : null
      ].filter(Boolean),
      /* The leagues of the matches it shows, not of all there are that day. */
      meta: Object.assign(resultsMeta(shown.map(function (r) { return r.tag; }), meta.resultsTo, meta.madeAt), {
        note: ESTIMATE, warning: any(function (r) { return r.state === 'live'; }) ? 'Kicked off: these numbers do not use the live match.' : null
      })
    };
  }

  /* One to three matches, a block each: the teams across the card with the two
     numbers under them, sized so that the blocks fill the space ten rows do. A
     match on its own has a line for each team. */
  function quietDay(x, th, rows, top, bottom) {
    var n = rows.length, gap = 16, wide = W - 2 * P, bw = (wide - gap) / 2, between = 36;
    var h = (bottom - top - (n - 1) * between) / n, head = n === 1 ? 72 : n === 2 ? 60 : 48;
    var lines = rows.map(function (r) {
      var cut = r.teams.indexOf(' v ') + 2;
      return n === 1 ? [r.teams.slice(0, cut), r.teams.slice(cut + 1)] : [r.teams];
    });
    var size = n === 1 ? 84 : n === 2 ? 54 : 46;
    var fits = function (t) { x.font = '700 ' + size + 'px ' + BODY; return x.measureText(t).width <= wide; };
    while (size > 30 && !lines.every(function (l) { return l.every(fits); })) size--;
    var small = n === 1 ? 38 : n === 2 ? 30 : 26;
    rows.forEach(function (r, i) {
      var y = top + i * (h + between);
      if (i) { x.fillStyle = '#d5dae3'; x.fillRect(P, y - between / 2 - 1, wide, 2); }
      x.fillStyle = '#0c1322';
      lines[i].forEach(function (t) { y += size; whole(x, t, P, y, wide, '700', [size, 28, 26, 24], BODY, true); y += Math.round(size * 0.1); });
      x.fillStyle = '#586275';
      y += Math.round(small * 1.2);
      whole(x, r.when, P, y, wide, '600', [small, 24, 22, 20], BODY, true);
      y += Math.round(small * 0.7);
      var box = top + i * (h + between) + h - y;
      [{ t: 'CARDS', key: 'cards', ink: th.ink }, { t: 'CORNERS', key: 'corners', ink: CORNERS_INK }].forEach(function (c, j) {
        var left = P + j * (bw + gap), big = Math.round(Math.min(230, (box - head) * 0.86));
        x.fillStyle = '#f4f6fa'; roundRect(x, left, y, bw, box, 16); x.fill();
        x.fillStyle = c.ink; roundRect(x, left, y, bw, head, 16); x.fill();
        x.fillRect(left, y + head / 2, bw, head / 2);
        x.textAlign = 'center';
        x.fillStyle = '#ffffff'; x.font = '800 ' + Math.round(head * 0.54) + 'px ' + DISP;
        x.fillText(c.t, left + bw / 2, y + Math.round(head * 0.69));
        x.fillStyle = r[c.key] === NONE ? '#586275' : c.ink; x.font = '800 ' + big + 'px ' + DISP;
        x.fillText(r[c.key], left + bw / 2, y + head + (box - head) / 2 + Math.round(big * 0.35));
        x.textAlign = 'left';
      });
    });
  }

  function matchdayCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle, W, null, [46, 42, 38, 34]);

      var under = (spec.count ? [spec.count] : []).concat(spec.notes);
      var up = 28 * resultsRows(x, spec.meta).length, top = 304, n = spec.rows.length, cw = n > 4 ? 144 : 190, gap = 16, quiet = n > 0 && n < 4;
      /* Ten rows fill the card. Fewer get taller rows and larger type. */
      var rh = Math.min(230, (1186 - up - under.length * 30 - top) / Math.max(1, n));
      var big = Math.max(1, Math.min(1.7, rh / 86)), px = function (v) { return Math.round(v * big); };
      var cols = [{ t: 'CARDS', key: 'cards', ink: th.ink, x: W - P - 2 * cw - gap },
                  { t: 'CORNERS', key: 'corners', ink: CORNERS_INK, x: W - P - cw }];
      var room = cols[0].x - 24 - P;
      /* One size for every pair of teams, as large as they all fit at. Only
         very long names go below 24px, and then only their own row does. */
      var size = px(30);
      var fits = function (r) { x.font = '700 ' + size + 'px ' + BODY; return x.measureText(r.teams).width <= room; };
      while (size > 24 && !spec.rows.every(fits)) size--;
      var small = Math.min(px(23), size - 3);

      x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
      x.fillText('Expected totals \u00b7 UK time', P, 278);
      if (quiet) {
        rh = (1180 - up - under.length * 30 - top) / n;
        quietDay(x, th, spec.rows, top, top + n * rh);
      } else cols.forEach(function (c) {
        x.fillStyle = '#f4f6fa'; roundRect(x, c.x, 240, cw, top + n * rh - 240, 16); x.fill();
        x.fillStyle = c.ink; roundRect(x, c.x, 240, cw, 56, 16); x.fill();
        x.fillRect(c.x, 268, cw, 28);
        x.fillStyle = '#ffffff'; x.font = '800 ' + (n > 4 ? 24 : 28) + 'px ' + DISP; x.textAlign = 'center';
        x.fillText(c.t, c.x + cw / 2, 277); x.textAlign = 'left';
      });

      if (!quiet) spec.rows.forEach(function (r, i) {
        var y = top + i * rh, mid = y + rh / 2;
        if (i) { x.fillStyle = '#d5dae3'; x.fillRect(P, y - 1, W - 2 * P, 2); }
        x.fillStyle = '#0c1322';
        whole(x, r.teams, P, mid - px(3), room, '700', [size, 23, 22, 21, 20], BODY, true);
        x.fillStyle = '#586275';
        whole(x, r.when, P, mid + px(26), room, '600', [small, 21, 20], BODY, true);
        x.textAlign = 'center';
        cols.forEach(function (c) {
          x.fillStyle = r[c.key] === NONE ? '#586275' : c.ink; x.font = '800 ' + px(42) + 'px ' + DISP;
          x.fillText(r[c.key], c.x + cw / 2, mid + px(15));
        });
        x.textAlign = 'left';
      });

      under.forEach(function (t, i) {
        x.fillStyle = spec.count && !i ? '#0c1322' : '#586275';
        whole(x, t, P, top + n * rh + 30 + i * 30, W - 2 * P, spec.count && !i ? '800' : '600', [24, 22, 20], BODY, true);
      });
      jointFooter(x, th, spec.meta);
      return toBlob(k.c);
    });
  }

  /* ---- the day's referees -------------------------------------------------
   * Every league on one day, so a referee is set against his own league's
   * average: a raw rate would only rank the leagues. PLDCore.dayReferees says
   * who is on it, and this puts it into words.
   *
   * rows = [{ ref, league, home, away, time, counts }], in the page's order, counts
   * being his from PLDCore.refCardCounts, or nothing. meta =
   * { key: 'YYYY-MM-DD', madeAt } and resultsTo, a date or a function given the
   * league codes on the card. Null when there is no card to draw.
   *
   * One league's round is the same card: meta.round = { league, text: 'Matchday
   * 25' } in place of key, and each row also has its day. */
  function dayRefsSpec(rows, meta, C) {
    var got = C && C.dayReferees ? C.dayReferees(rows) : null;
    if (!got) return null;
    var averages = {}, round = meta.round;
    var row = function (r) {
      var open = !r.time || r.time === 'TBC';
      averages[r.league] = r.average;
      return {
        name: refDisplay(r.name || r.ref.n, r.league), fixture: r.home + ' v ' + r.away,
        kick: round && r.day ? r.day + (open ? ', time to be confirmed' : ', ' + r.time) : open ? 'Time to be confirmed' : r.time,
        often: r.counts ? '4+ cards in ' + r.counts.four + ' of ' + r.counts.n + ' matches \u00b7 both sides 2+ in ' + r.counts.both + ' of ' + r.counts.n : null,
        when: (round && r.day ? r.day + (open ? ', time to be confirmed' : ', ' + r.time) : open ? 'Time to be confirmed' : r.time) + ' \u00b7 ' + r.ref.matches + ' matches this season',
        rate: r.rate.toFixed(2), diff: (r.diff > 0 ? '+' : '\u2212') + Math.abs(r.diff).toFixed(2)
      };
    };
    var groups = [
      { more: true, title: 'More yellows than average', rows: got.more.map(row) },
      { more: false, title: 'Fewer yellows than average', rows: got.fewer.map(row) }
    ].filter(function (g) { return g.rows.length; });
    var codes = Object.keys(averages).sort(function (a, b) { return (LEAGUE_NAME[a] || a) < (LEAGUE_NAME[b] || b) ? -1 : 1; });
    var day = new Date(meta.key + 'T12:00:00Z');
    return {
      league: round ? round.league : 'ALL', title: 'Refs to Watch',
      subtitle: round ? round.text + ' \u00b7 each against the league\u2019s average' : (isNaN(day) ? String(meta.key) : day.toLocaleDateString('en-GB',
        { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(',', ''))
        + ' \u00b7 each against their league\u2019s average',
      groups: groups,
      notes: [
        /* Two sentences: on one line if they fit, or a line each. */
        ['League averages: ' + codes.map(function (c, i) {
          return (LEAGUE_NAME[c] || c) + ' ' + averages[c].toFixed(2) + (i ? '' : ' yellows a game');
        }).join(', ') + '.', 'Five league matches or more this season.'],
        got.more.concat(got.fewer).some(function (r) { return r.counts; })
          ? 'The averages are yellows only. 4+ and 2+ count yellows and reds.' : null,
        'Past yellows, not a forecast. Our test found a referee\u2019s record barely predicts bookings.'
      ].filter(Boolean),
      meta: resultsMeta(codes, meta.resultsTo, meta.madeAt),
      filename: round ? theme(round.league).slug + '-refs-' + slug(round.text) + '.png' : 'flag-and-card-refs-' + slug(meta.key) + '.png'
    };
  }

  function dayRefsCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle, W, null, [46, 42, 38, 34]);
      var groups = spec.groups.filter(function (g) { return g.rows.length; });
      var n = groups.reduce(function (t, g) { return t + g.rows.length; }, 0);
      x.font = '600 22px ' + BODY;
      /* Wrapped, never cut: four leagues' averages do not fit on one line. */
      var fits = function (t) { return x.measureText(t).width <= W - 2 * P; };
      var notes = spec.notes.reduce(function (all, t) {
        return all.concat(Array.isArray(t) && fits(t.join(' ')) ? t.join(' ') : t);
      }, []).reduce(function (all, t) { return all.concat(wrapLines(x, t, W - 2 * P)); }, []);
      var top = 236, foot = 1222 - 28 * Math.max(0, resultsRows(x, spec.meta).length - 1) - notes.length * 30, head = 62, gap = 22;
      var rh = Math.min(230, (foot - top - groups.length * head - (groups.length - 1) * gap) / Math.max(1, n));
      var c1 = W - P - 190, c2 = W - P, y = top;
      groups.forEach(function (g) {
        var ink = g.more ? '#b45309' : '#0e7490';
        x.fillStyle = ink; roundRect(x, P, y, W - 2 * P, 50, 14); x.fill();
        x.fillStyle = '#ffffff'; x.font = '800 24px ' + DISP; x.fillText(g.title, P + 20, y + 33);
        x.font = '700 19px ' + BODY; x.textAlign = 'right';
        x.fillText('YELLOWS A GAME', c1, y + 32); x.fillText('V AVERAGE', c2 - 20, y + 32); x.textAlign = 'left';
        y += head;
        g.rows.forEach(function (r, i) {
          var mid = y + rh / 2;
          if (i) { x.fillStyle = '#d5dae3'; x.fillRect(P, y - 1, W - 2 * P, 2); }
          x.fillStyle = '#0c1322';
          /* Three lines, or four when the match and its time do not fit on one. */
          var line = r.often ? r.fixture + ' \u00b7 ' + r.kick : '';
          x.font = '600 20px ' + BODY;
          var four = !!line && x.measureText(line).width > 620;
          whole(x, r.name, P, mid - (four ? 28 : 16), 520, '700', four ? [30, 27, 24] : [34, 30, 27, 24], BODY, true);
          x.fillStyle = '#586275';
          whole(x, line && !four ? line : r.fixture, P, mid + (four ? -3 : 15), line ? 620 : 560, '600', four ? [22, 21, 20] : [24, 22, 20], BODY, true);
          if (!line || four) whole(x, line ? r.kick : r.when, P, mid + (four ? 21 : 43), 560, '600', [21, 20], BODY, true);
          if (line) {
            x.fillStyle = '#0c1322';
            whole(x, r.often, P, mid + (four ? 47 : 43), W - 2 * P, '700', four ? [22, 20] : [23, 22, 20], BODY, true);
          }
          x.textAlign = 'right';
          x.fillStyle = '#0c1322'; x.font = '800 44px ' + DISP; x.fillText(r.rate, c1, mid + 15);
          x.fillStyle = ink; x.font = '800 36px ' + DISP; x.fillText(r.diff, c2 - 20, mid + 13);
          x.textAlign = 'left';
          y += rh;
        });
        y += gap;
      });
      x.fillStyle = '#586275'; x.font = '600 22px ' + BODY;
      notes.forEach(function (t, i) { x.fillText(t, P, foot + 24 + i * 30); });
      jointFooter(x, th, spec.meta);
      return toBlob(k.c);
    });
  }

  /* ---- one league's round -------------------------------------------------
   * On a tall picture, for a phone screen. Every corner figure comes from
   * CornersCore.shareCard and every card figure from the page that asked, so
   * nothing is worked out here.
   *
   * L is the league's corner data, card is shareCard's answer or null when
   * corners are not tested or there are too few games yet, cardsById[match id] = { cards, over35,
   * both, time, state, referee }, and ctx = { fixtures, roundWord, total,
   * resultsTo, madeAt, palette }. Without corners it shows the chance of over
   * 3.5 cards and of both sides being carded, most expected cards first. */
  var CS_H = 1920;

  function cheatSheetSpec(L, card, cardsById, ctx) {
    var name = LEAGUE_NAME[L.code] || L.name;
    var club = function (c) { return (L.clubs[c] && L.clubs[c].name) || c; };
    var day = function (d) {
      return new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: UK });
    };
    var fixtures = card ? card.fixtures : ctx.fixtures.map(function (f) { return { fx: f }; }), dates = fixtures.map(function (f) { return f.fx.d; }).sort();
    var first = day(dates[0]), last = day(dates[dates.length - 1]), round = fixtures[0].fx.r;
    var oneRound = round != null && fixtures.every(function (f) { return f.fx.r === round; });
    var rows = fixtures.map(function (f) {
      var c = cardsById[f.fx.id] || {};
      var side = function (code, avg) {
        return { code: code, name: club(code), won: avg && one(avg.won), conceded: avg && one(avg.conceded) };
      };
      return {
        home: side(f.fx.h, f.home), away: side(f.fx.a, f.away), state: c.state || null,
        line: [day(f.fx.d), c.time || 'TBC', c.state === 'finished' ? 'Finished' : c.state === 'live' ? 'Kicked off' : null,
          c.referee ? 'Referee: ' + c.referee : 'Referee not named'].filter(Boolean).join(' \u00b7 '),
        /* No card number for a finished match, as on the matchday card. */
        cards: c.state === 'finished' ? NONE : n1Text(c.cards),
        over35: c.state === 'finished' ? NONE : chance(c.over35), both: c.state === 'finished' ? NONE : chance(c.both),
        corners: f.exp ? one(f.exp.total) : null, by: c.state === 'finished' || c.cards == null ? -1 : c.cards
      };
    });
    if (!card) rows.sort(function (a, b) { return b.by - a.by; });
    var leaders = function (list, key) { return list.map(function (c) { return { name: club(c.code), value: one(c[key]) }; }); };
    var share = function (v) { return Math.round(v * 100) + '%'; };
    return {
      league: L.code, palette: ctx.palette || {},
      title: name + ' round',
      subtitle: [oneRound ? (ctx.roundWord || 'Matchday') + ' ' + round : null,
        first === last ? first : first + ' to ' + last, 'UK time'].filter(Boolean).join(' \u00b7 '),
      corners: !!card, order: card ? 'Most expected corners first' : 'Most expected cards first',
      tiles: !card ? [] : [
        { value: one(card.average), label: 'Corners a game', sub: card.games + ' games' },
        { value: share(card.over95), label: 'Games over 9.5', sub: share(card.over105) + ' over 10.5' },
        { value: one(card.won[0].won), label: club(card.won[0].code), sub: 'most won a game' },
        { value: one(card.conceded[0].conceded), label: club(card.conceded[0].code), sub: 'most conceded' }
      ],
      rows: rows,
      count: ctx.total > rows.length ? rows.length + ' of ' + ctx.total + ' matches' : null,
      notes: [
        card ? 'Cards and corners: expected totals. Won and conceded: corners a game this season, at home for the home side and away for the away side.'
          : 'Cards: the expected total. Over 3.5: the chance of four cards or more. Both carded: the chance that each side gets a card.',
        card ? null : name + ' corners: ' + (L.tested ? 'not enough games yet' : 'not tested'),
        rows.some(function (r) { return r.cards === NONE && r.state !== 'finished'; }) ? 'A dash under cards means there is no number for that match.' : null,
        rows.some(function (r) { return r.state === 'finished'; }) ? 'Finished matches: no card number.' : null
      ].filter(Boolean),
      won: card ? leaders(card.won, 'won') : [], conceded: card ? leaders(card.conceded, 'conceded') : [],
      runs: !card ? [] : card.runs.map(function (r) { return { name: club(r.code), text: r.text, n: r.n + ' in a row' }; }),
      meta: {
        resultsTo: ctx.resultsTo, madeAt: ctx.madeAt, note: ESTIMATE,
        warning: rows.some(function (r) { return r.state === 'live'; }) ? 'Kicked off: these numbers do not use the live match.' : null
      },
      start: new Date(dates[0]).getTime(),
      filename: 'flag-and-card-' + slug(name) + '-round-' + new Date(dates[0]).toLocaleDateString('en-CA', { timeZone: UK }) + '.png'
    };
  }

  /* The same card for every page that offers it. ctx = { corners: CC.league()'s
   * answer, CC, fixtures: the league's matches, row: a match to its cardsById
   * entry, roundWord, palette, resultsTo, now }. `list` is a round the reader
   * chose. Without it, it is the next round. A string says why there is none. */
  function leagueRoundSpec(ctx) {
    var L = ctx.corners, CC = ctx.CC, now = ctx.now || new Date(), at = now.toISOString(), list = ctx.list;
    var off = function (f) { return CC.CALLED_OFF.indexOf(f.st) >= 0; };
    if (list) {
      /* A match that has kicked off has no place among the chances of the rest. */
      list = list.filter(function (f) { return !off(f) && new Date(f.d) > now; });
      if (!list.length) return 'No match left to play in this round.';
    } else {
      list = CC.nextRound(L.ahead || L.upcoming, at);
      /* One or two matches are not a round, and nor are parts of two. */
      if (list.length < 3 || list.some(function (f) { return f.r !== list[0].r; })) return 'No round to share yet';
    }
    var card = L.tested ? CC.shareCard(L, at, list) : null;
    /* Early in a season corners cannot be worked out yet. The cards can. */
    if (card && card.fixtures.length < Math.min(3, list.length)) card = null;
    var byId = {}, rounds = {};
    (card ? card.fixtures.map(function (f) { return f.fx; }) : list).forEach(function (f) {
      var fx = ctx.fixtures.filter(function (g) { return g.id === f.id; })[0];
      byId[fx.id] = Object.assign({}, ctx.row(fx), { referee: fx.ref ? refDisplay(fx.ref, L.code) : null });
      rounds[fx.r] = true;
    });
    return cheatSheetSpec(L, card, byId, {
      fixtures: list, roundWord: ctx.roundWord, palette: ctx.palette,
      /* The size of the round, without the called-off matches. */
      total: (ctx.list || ctx.fixtures.filter(function (f) { return rounds[f.r]; })).filter(function (f) { return !off(f); }).length,
      resultsTo: ctx.resultsTo, madeAt: at
    });
  }

  function cheatSheetCard(spec) {
    var rows = spec.rows;
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(W, CS_H), x = k.x, wide = W - 2 * P;
      var text = function (t, left, y, font, ink, align) {
        x.font = font; x.fillStyle = ink; x.textAlign = align || 'left'; x.fillText(t, left, y); x.textAlign = 'left';
      };
      var fitted = function (t, left, y, max, weight, sizes, family, ink) {
        x.fillStyle = ink; whole(x, t, left, y, max, weight, sizes, family, true);
      };
      var INK = '#0c1322', DIM = '#586275';
      brandBand(x, th, spec.title, spec.subtitle, W, null, [46, 42, 38]);

      /* Four figures for the league. */
      var tw = (wide - 36) / 4;
      spec.tiles.forEach(function (t, i) {
        var left = P + i * (tw + 12);
        x.fillStyle = '#f4f6fa'; roundRect(x, left, 234, tw, 112, 14); x.fill();
        text(t.value, left + 14, 276, '800 38px ' + DISP, CORNERS_INK);
        x.fillStyle = INK;
        whole(x, t.label, left + 14, 307, tw - 24, '700', [22, 21, 20], BODY);
        fitted(t.sub, left + 14, 332, tw - 24, '600', [20], BODY, DIM);
      });

      /* From the foot of the picture up, so the matches get what is left. */
      var few = !spec.corners ? 0 : rows.length > 8 ? 3 : 5, runs = spec.runs.slice(0, rows.length > 8 ? 3 : 4);
      var y = CS_H - (spec.meta.warning ? 168 : 142);
      var runsTop = runs.length ? y - 40 - runs.length * 34 : y;
      var listTop = few ? (runs.length ? runsTop - 26 : runsTop) - 40 - few * 34 : runsTop;
      x.font = '600 20px ' + BODY;
      var notes = spec.notes.reduce(function (a, n) { return a.concat(wrapLines(x, n, wide)); }, []);
      var notesTop = listTop - 30 - notes.length * 26;

      /* Every match. */
      var top = spec.corners ? 432 : 312, rh = Math.min(240, (notesTop - 8 - top) / rows.length);
      var s = Math.floor(Math.min(44, (rh - 34) / 2.4)), lh = s * 1.2, small = rh > 120 ? 24 : 20;
      var cols = spec.corners ? [{ t: 'CARDS', at: 828, w: 112, ink: th.ink, key: 'cards' }, { t: 'CORNERS', at: 952, w: 128, ink: CORNERS_INK, key: 'corners' }]
        : [{ t: 'CARDS', at: 672, w: 112, ink: th.ink, key: 'cards' }, { t: 'OVER 3.5', at: 800, w: 124, ink: th.ink, key: 'over35' }, { t: 'BOTH CARDED', at: 942, w: 144, ink: th.ink, key: 'both' }];
      var col = { won: 640, conc: 722, name: spec.corners ? 600 : cols[0].at - 72, line: cols[0].at - 64 };
      text(spec.order, P, spec.count ? top - 42 : top - 20, '700 22px ' + BODY, INK);
      if (spec.count) text(spec.count, P, top - 14, '600 20px ' + BODY, DIM);
      if (spec.corners) {
        text('WON', col.won, 412, '700 20px ' + BODY, DIM, 'center');
        text('CONC.', col.conc, 412, '700 20px ' + BODY, DIM, 'center');
      }
      cols.forEach(function (c) {
        x.fillStyle = '#f4f6fa'; x.fillRect(c.at - c.w / 2, top - 32, c.w, 32 + rh * rows.length);
        x.fillStyle = c.ink; roundRect(x, c.at - c.w / 2, top - 60, c.w, 48, 12); x.fill();
        x.fillRect(c.at - c.w / 2, top - 32, c.w, 20);
        text(c.t, c.at, top - 28, '800 ' + (c.t.length > 8 ? 18 : 22) + 'px ' + DISP, '#ffffff', 'center');
      });
      rows.forEach(function (r, i) {
        var at = top + i * rh, base = at + (rh - 2 * lh - small - 8) / 2 + s;
        if (i) { x.fillStyle = '#d5dae3'; x.fillRect(P, at, wide, 2); }
        [r.home, r.away].forEach(function (t, j) {
          var b = base + j * lh, d = Math.round(Math.max(44, s * 1.7));
          badge(x, P, b - s * 0.36, t.code, spec.palette, th, d, Math.round(s * 1.02));
          fitted(t.name, P + d + 12, b, col.name - P - d - 12, '700', [s, s - 2, s - 4, 22, 20], BODY, INK);
          if (!spec.corners) return;
          text(t.won, col.won, b, '700 ' + (s - 2) + 'px ' + BODY, INK, 'center');
          text(t.conceded, col.conc, b, '700 ' + (s - 2) + 'px ' + BODY, INK, 'center');
        });
        fitted(r.line, P, base + lh + small + 8, col.line - P, '600', [small, 22, 20], BODY, DIM);
        var big = Math.round(Math.min(54, s * 1.5)), mid = at + rh / 2 + big * 0.35;
        cols.forEach(function (c) {
          var v = r[c.key], n = c.key === 'over35' || c.key === 'both' ? Math.min(big, 44) : big;
          text(v, c.at, mid, '800 ' + n + 'px ' + DISP, v === NONE ? DIM : c.ink, 'center');
        });
      });
      notes.forEach(function (n, i) { text(n, P, notesTop + 22 + i * 26, '600 20px ' + BODY, DIM); });

      /* The league's leaders, then runs among the clubs above. */
      var half = (wide - 40) / 2;
      if (few) [['MOST WON', spec.won], ['MOST CONCEDED', spec.conceded]].forEach(function (l, i) {
        var left = P + i * (half + 40);
        text(l[0], left, listTop + 24, '800 22px ' + DISP, CORNERS_INK);
        text('corners a game', left + half, listTop + 24, '600 20px ' + BODY, DIM, 'right');
        l[1].slice(0, few).forEach(function (c, j) {
          var b = listTop + 62 + j * 34;
          fitted(c.name, left, b, half - 70, '700', [24, 22, 20], BODY, INK);
          text(c.value, left + half, b, '800 24px ' + DISP, INK, 'right');
        });
      });
      if (runs.length) text('CURRENT RUNS', P, runsTop + 24, '800 22px ' + DISP, CORNERS_INK);
      runs.forEach(function (r, j) {
        var b = runsTop + 62 + j * 34;
        fitted(r.name, P, b, 400, '700', [24, 22, 20], BODY, INK);
        text(r.text, P + 420, b, '600 22px ' + BODY, DIM);
        text(r.n, W - P, b, '800 24px ' + DISP, INK, 'right');
      });
      jointFooter(x, th, spec.meta, null, W, CS_H);
      return toBlob(k.c);
    });
  }

  var LEAGUE_TINT = {
    PL: '#e90052', EFLC: '#7c3aed', LL: '#ea580c', SA: '#16a34a', ALL: '#0891b2',
    UCL: '#2563eb'
  };

  function leagueChip(x, cx, mid, code, w) {
    var col = LEAGUE_TINT[code] || '#64748b';
    x.font = '800 15px ' + BODY;
    w = w || x.measureText(code).width + 20;
    x.globalAlpha = 0.14; x.fillStyle = col;
    roundRect(x, cx, mid - 13, w, 26, 13); x.fill();
    x.globalAlpha = 1; x.fillStyle = col;
    x.textAlign = 'center'; x.fillText(code, cx + w / 2, mid + 6); x.textAlign = 'left';
    return cx + w + 6;
  }

  /* SPANISH OFFICIALS WITH THEIR ACCENTS, on the card only. The referee
     tables store names the way the match feeds write them, mostly without
     diacritics, and those strings are join keys across the pipeline, so they
     stay as they are. A card printed for Spanish football fans is where
     "Gonzalez" reads as a typo, so the printed name is restored here, word
     by word, from names whose accent Spanish spelling requires. Only for La
     Liga, and never over a word that already carries one. */
  var ES_ACCENTS = {
    gonzalez: 'González', martinez: 'Martínez', sanchez: 'Sánchez',
    hernandez: 'Hernández', garcia: 'García', lopez: 'López', perez: 'Pérez',
    rodriguez: 'Rodríguez', fernandez: 'Fernández', gomez: 'Gómez', diaz: 'Díaz',
    jimenez: 'Jiménez', ramirez: 'Ramírez', alvarez: 'Álvarez', gutierrez: 'Gutiérrez',
    dominguez: 'Domínguez', vazquez: 'Vázquez', benitez: 'Benítez', mendez: 'Méndez',
    velazquez: 'Velázquez', suarez: 'Suárez', marquez: 'Márquez', martin: 'Martín',
    nunez: 'Núñez', ibanez: 'Ibáñez', guzman: 'Guzmán',
    jose: 'José', maria: 'María', angel: 'Ángel', adrian: 'Adrián', victor: 'Víctor',
    cesar: 'César', jesus: 'Jesús', ivan: 'Iván', alvaro: 'Álvaro', ruben: 'Rubén',
    joaquin: 'Joaquín', sebastian: 'Sebastián', andres: 'Andrés', raul: 'Raúl',
    oscar: 'Óscar', nicolas: 'Nicolás', tomas: 'Tomás', hector: 'Héctor',
    ramon: 'Ramón', julian: 'Julián', fermin: 'Fermín', agustin: 'Agustín'
  };
  /* An appointed referee is named as the match names him, "Elliot Bell", not as
     his card record does, "E Bell". One the reader picked has only the record. */
  function refName(p) {
    var r = p.ref || {}, published = r.appointed && (r.name || (p.fx && p.fx.ref));
    return published || (r.ref && r.ref.n) || r.name || null;
  }
  function refDisplay(name, league) {
    if (league !== 'LL' || !name) return name;
    return String(name).replace(/[A-Za-z]+/g, function (w) {
      var a = ES_ACCENTS[w.toLowerCase()];
      return a && w[0] === w[0].toUpperCase() ? a : w;
    });
  }

  /* Every rated player in a match, the likeliest first. */
  function candidatesOf(priced) {
    var out = [];
    ['home', 'away'].forEach(function (sideKey) {
      var side = priced[sideKey] || {}, short = priced.fx[sideKey === 'home' ? 'h' : 'a'];
      (side.top || []).forEach(function (t) {
        out.push({
          /* The player's own row goes too, for the stat sheet's form dots. */
          name: t.p.n, club: short, prob: t.prob, p: t.p
        });
      });
    });
    return out.sort(function (a, b) { return b.prob - a.prob; });
  }

  /* Whether the prices rest on the confirmed team sheet or on expected minutes.
     The pricing knows which it used, so the card says that and asks nobody. */
  function lineupPill(priced, confirmed) {
    var n = (priced.m && priced.m.xiUnknown) || 0;
    return confirmed ? { on: true, text: 'Line-ups confirmed' + (n ? ', ' + n + ' not listed' : '') }
      : { on: false, text: 'Line-ups not confirmed' };
  }

  /* The stat sheet, from the same priced fixture jointMatchSpec reads.
   *
   * ONE ADAPTER PER CARD, both fed by the desks' own `priced` row, so a figure
   * on the dossier and the same figure on the portrait card come from one
   * pricing rather than two readings of it.
   *
   * `squadOf(short)` is the desk's own player list for a club — the adapter
   * cannot reach into three different globals, so the caller passes the lookup
   * it already has.
   */
  /* THE FORM GRID'S RULE, in one place. Each desk knows its own fixture stats
     and hands over a club's last five as {tc, mc} — team cards and match cards
     — and the QUESTIONS asked of them are decided here, so three desks cannot
     come to disagree about what "both carded" means.
     
     THEY MIRROR THE MARKET CELLS ABOVE THEM ON THE CARD, deliberately. Those
     say what the model expects of this fixture; these say what actually
     happened in the last five. Over 3.5 is four or more, so the row is "4+ in
     match" rather than a second way of writing the same line. A reader can
     hold the forecast against the record without doing arithmetic. */
  function trendRows(home, away) {
    function marks(list, f) {
      var out = (list || []).slice(0, 5).map(f);
      /* PADDED WITH NULL, NOT WITH NO. A club with three completed matches has
         not kept two clean sheets; it has not played them. The draw shows a
         null as a dash for exactly this reason. */
      while (out.length < 5) out.push(null);
      return out;
    }
    var q = [
      ['2+ team cards', function (g) { return g.tc >= 2; }],
      ['4+ in match', function (g) { return g.mc >= 4; }],
      ['Both carded', function (g) { return !!g.both; }]
    ];
    return q.map(function (pair) {
      return { label: pair[0], home: marks(home, pair[1]), away: marks(away, pair[1]) };
    });
  }

  function deskStatSheetSpec(priced, ctx) {
    var n2 = function (v) { return v == null ? NONE : Number(v).toFixed(2); };
    var f = priced.fx, m = priced.m || {}, over = m.over || {};
    var ch = (ctx.clubBy && ctx.clubBy[f.h]) || {}, ca = (ctx.clubBy && ctx.clubBy[f.a]) || {};
    var squadOf = ctx.squadOf || function () { return []; };

    /* Top five by one field, dropping anyone the desk has no number for.
       A null is not a zero: a player with no minutes has no rate, and ranking
       him last would state that he never fouls. */
    function top(short, key, dp) {
      return squadOf(short)
        .filter(function (p) { return p && p[key] != null && !p.ls; })
        .sort(function (a, b) { return b[key] - a[key]; })
        .slice(0, 5)
        .map(function (p) {
          var f = key === 'f' && ctx.foulsOf ? ctx.foulsOf(p) : null;
          return { n: p.n, c: p.c || short,
                   v: dp === 0 ? String(p[key]) : Number(p[key]).toFixed(dp),
                   dots: f ? f.dots : null };
        });
    }
    /* The desk's own read on THIS fixture, which is the panel a stats graphic
       cannot print: not a season rate but a probability for tonight. */
    var cands = candidatesOf(priced);
    function risk(short) {
      return cands
        .filter(function (c) { return c.club === short; })
        .slice(0, 5)
        .map(function (c) {
          var f = ctx.formOf && c.p ? ctx.formOf(c.p) : null;
          return { n: c.name, c: short,
                   v: chance(c.prob), dots: f ? f.dots : null };
        });
    }
    /* The club's card rate at this venue, ranked against the league's at the
       same venue: the home side among home rates, the away side among away. */
    function rankOf(short, venue) {
      var key = venue === 'home' ? 'caH' : 'caA';
      var all = Object.keys(ctx.clubBy || {}).map(function (k) { return ctx.clubBy[k]; })
        .filter(function (c) { return c && c[key] != null; });
      var mine = ctx.clubBy && ctx.clubBy[short] && ctx.clubBy[short][key];
      if (mine == null || all.length < 4) return null;
      var pos = 1 + all.filter(function (c) { return c[key] > mine; }).length;
      return Number(mine).toFixed(2) + ' cards a game ' + (venue === 'home' ? 'at home' : 'away')
        + ' · ' + (pos === 1 ? '' : ordinal(pos) + ' ') + 'highest of the ' + all.length
        + ' clubs with ' + (venue === 'home' ? 'a home' : 'an away') + ' rate';
    }
    function side(short, club, venue) {
      return {
        short: short, name: club.name || short,
        rank: rankOf(short, venue),
        panels: [
          { label: 'Most likely to be booked', unit: 'chance', rows: risk(short), dotInk: '#e0a800' },
          { label: 'Yellows', unit: 'per 90', rows: top(short, 'y', 2) },
          { label: 'Fouls committed', unit: 'per 90', rows: top(short, 'f', 2) },
          { label: 'Fouls won', unit: 'per 90', rows: top(short, 'fw', 2) }
        ]
      };
    }

    var r = priced.ref && priced.ref.ref;
    /* THIS SEASON NEXT TO LAST. A referee's own fields are this season's and the
       ones with an l in front are last season's. A table that has never been
       switched to this season (scripts/ref-season.mjs) has no l fields, and its
       own are last season's. This season is the page's count of the matches, or
       the table's when the page has no match counts. */
    function refSeasons(ref) {
      if (!ref || !ctx.refThisSeason) return null;
      var both = 'lmatches' in ref;
      var m = /(\d{4})-(\d{2})/.exec(ctx.seasonLabel || '');
      if (!m) return null;
      var y = Number(m[1]);
      var last = (y - 1) + '-' + String(y % 100).padStart(2, '0');
      var cur = ctx.refThisSeason(ref.n) || {};
      var out = [];
      if (!cur.n && both) cur = { n: ref.matches, ypg: ref.ypg };
      if (cur.n && cur.ypg != null) out.push({ label: m[0], ypg: cur.ypg, n: cur.n });
      var was = both ? { n: ref.lmatches, ypg: ref.lypg } : { n: ref.matches, ypg: ref.ypg };
      if (was.n && was.ypg != null) {
        out.push({ label: last, ypg: was.ypg, n: was.n });
        /* A season in another league says which. */
        var away = both ? ref.lborrowed : ref.borrowed;
        if (away) out[out.length - 1].from = LEAGUE_NAME[away] || away;
      }
      return out.length ? out : null;
    }
    return {
      league: ctx.league,
      title: (ch.name || f.h) + '  v  ' + (ca.name || f.a),
      subtitle: [ctx.seasonLabel, f.r ? (ctx.roundWord || 'Matchday') + ' ' + f.r : null,
                 ctx.whenText ? ctx.whenText(f.d) : null].filter(Boolean).join(' · '),
      lineup: lineupPill(priced, ctx.pricedOffXI), chance: chanceText([basisOf(priced, ctx.league)]), meta: ctx.meta,
      home: side(f.h, ch, 'home'), away: side(f.a, ca, 'away'),
      ref: {
        seasons: refSeasons(r),
        line: refDisplay(refName(priced), ctx.league) || 'Not yet appointed',
        /* CARDS PER FOUL, not penalties per game. Penalties are not in the
           match records the referee table is built from, so that field is null
           for every official in all three divisions — and how readily a
           referee cards a foul is the better question for this desk anyway. */
        stats: [
          { label: 'fouls per game', value: r ? n2(r.fpg) : NONE },
          { label: 'yellows per game', value: r ? n2(r.ypg) : NONE },
          { label: 'cards per foul', value: r && r.cpf != null ? Number(r.cpf).toFixed(3) : NONE },
          { label: 'reds per game', value: r ? n2(r.red) : NONE }
        ]
      },
      match: {
        expected: m.expected,
        cells: [
          { label: 'over 3.5', value: chance(over[3.5]) },
          { label: 'over 4.5', value: chance(over[4.5]) },
          { label: 'both carded', value: chance(m.bothCarded) },
          { label: 'both 2+', value: chance(m.bothTwo) }
        ]
      },
      h2h: ctx.h2hRows && ctx.h2hRows.length
        ? { label: 'Head to head · cards', rows: ctx.h2hRows } : null,
      /* Absent unless the desk offers the history — a grid of five dashes says
         nothing and takes the room the expected-cards figure was using. */
      trends: ctx.recentFor
        ? (function () {
            var hh2 = ctx.recentFor(f.h) || [], aa = ctx.recentFor(f.a) || [];
            return (hh2.length || aa.length)
              ? { label: 'Last 5 · cards', rows: trendRows(hh2, aa) } : null;
          }())
        : null,
      basis: ctx.basis || null,
      heatMid: ctx.heatMid, heatHot: ctx.heatHot,
      palette: ctx.palette,
      filename: (theme(ctx.league).slug + '-sheet-' + slug(f.h) + '-' + slug(f.a) + '.png')
    };
  }

  /* ---- players to watch ------------------------------------------------- */
  /*
   * The ten likeliest bookings of a league's round, whichever match they are in,
   * each with the price the chance is worth (1 divided by it). ctx = { league,
   * round, roundWord, seasonLabel, clubBy, palette, meta }.
   *
   * spec = { league, title, subtitle, palette, chance, meta,
   *          rows: [{ name, club, fixture, prob }] }
   */
  function deskBoardSpec(list, ctx) {
    var club = function (c) { return ((ctx.clubBy && ctx.clubBy[c]) || {}).name || c; };
    var rows = [], round = (ctx.roundWord || 'Matchday') + ' ' + ctx.round;
    (list || []).forEach(function (p) {
      candidatesOf(p).forEach(function (c) {
        if (c.prob > 0) rows.push({ name: c.name, club: c.club, prob: c.prob, fixture: club(p.fx.h) + ' v ' + club(p.fx.a) });
      });
    });
    return {
      league: ctx.league, title: 'Players to watch',
      subtitle: [ctx.seasonLabel, round].filter(Boolean).join(' · '),
      rows: rows.sort(function (a, b) { return b.prob - a.prob; }).slice(0, 10),
      palette: ctx.palette, chance: chanceText((list || []).map(function (p) { return basisOf(p, ctx.league); })), meta: ctx.meta,
      filename: theme(ctx.league).slug + '-' + slug(round) + '-players.png'
    };
  }

  function bookingBoardCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);

      var top = 272, bottom = H - 190, rows = (spec.rows || []).slice(0, 10);
      x.fillStyle = '#586275'; x.font = '700 18px ' + BODY;
      x.fillText('PLAYER', P + 100, top - 16);
      x.textAlign = 'right'; x.fillText('CHANCE OF A CARD', W - P, top - 16); x.textAlign = 'left';
      if (!rows.length) {
        x.font = '600 24px ' + BODY;
        x.fillText('No players to show yet.', P, top + 40);
      }
      var rh = Math.min(100, (bottom - top) / Math.max(1, rows.length));
      rows.forEach(function (r, i) {
        var y = top + i * rh, mid = y + rh / 2;
        if (i % 2 === 0) {
          x.fillStyle = '#f4f6fa';
          roundRect(x, P - 16, y + 4, W - 2 * (P - 16), rh - 8, 14); x.fill();
        }
        x.fillStyle = i < 3 ? th.ink : '#8b94a5'; x.font = '800 28px ' + DISP;
        x.textAlign = 'right'; x.fillText(String(i + 1), P + 26, mid + 9); x.textAlign = 'left';
        badge(x, P + 38, mid, r.club, spec.palette, th, 50, 34);
        x.fillStyle = '#0c1322';
        whole(x, r.name, P + 100, mid - 4, 600, '700', [30, 27, 24, 22], DISP, true);
        x.fillStyle = '#586275';
        whole(x, r.fixture, P + 100, mid + 26, 600, '600', [20, 19, 18, 17], BODY, true);
        var pct = chance(r.prob);
        x.font = '800 28px ' + DISP;
        var pw = x.measureText(pct).width + 34;
        x.fillStyle = probHex(r.prob); roundRect(x, W - P - pw, mid - 24, pw, 48, 24); x.fill();
        x.fillStyle = '#ffffff'; x.textAlign = 'center';
        x.fillText(pct, W - P - pw / 2, mid + 10);
        x.fillStyle = '#586275'; x.font = '600 20px ' + BODY; x.textAlign = 'right';
        x.fillText('fair odds ' + (1 / r.prob).toFixed(1), W - P - pw - 14, mid + 7);
        x.textAlign = 'left';
      });
      jointFooter(x, th, spec.meta, [spec.chance, 'Not yet tested on past matches. Line-ups may change.', ESTIMATE]);
      return toBlob(k.c);
    });
  }

  /* ---- download --------------------------------------------------------- */
  /* Delegates to assets/save.js, which routes a phone to the native share
     sheet — iOS Safari ignores `download` on a blob: URL, so the anchor below
     is a dead button on an iPhone and every card on every desk went out
     through it. The inline anchor is KEPT as a fallback rather than made a
     hard dependency: share.js is loaded on its own inside the guard's VM,
     where no DOM module exists. */
  function download(blob, name) {
    if (root.PLDSave) return root.PLDSave.file(blob, name, 'image/png');
    var u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = name; a.click();
    setTimeout(function () { URL.revokeObjectURL(u); }, 2000);
    return name;
  }

  function ordinal(n) {
    var t = n % 100, u = n % 10;
    return n + (t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th');
  }

  function slug(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'card';
  }

  /* ---- booking streaks --------------------------------------------------
   * The players booked most often in the last five matches they played, in any
   * league, and what is next for each: the match, its referee, and the page's
   * own chance of a card in it.
   *
   * spec = { title, subtitle, palettes: { PL: {...} }, meta,
   *          rows: [{ n, c, code, dots: [bool], hit: '4/5', season,
   *          next: 'Sat 2 Jan v TOT (H) \u00b7 Attwell', prob: 0.31|null }] }
   */
  function streakCard(spec) {
    var rows = (spec.rows || []).slice(0, 10);
    return ready().then(function () {
      var th = theme('ALL'), k = canvas(), x = k.x, top = 280, bottom = H - 170 - 28 * resultsRows(x, spec.meta).length;
      brandBand(x, th, spec.title, spec.subtitle);
      x.fillStyle = '#586275'; x.font = '700 18px ' + BODY;
      x.fillText(rows.length ? 'PLAYER' : 'No player is on a streak of three or more yet.', P + (rows.length ? 40 : 0), top - 18);
      if (rows.length) {
        x.fillText('LAST 5', 560, top - 18);
        x.textAlign = 'right'; x.fillText('NEXT MATCH', W - P, top - 18); x.textAlign = 'left';
      }
      var rh = Math.min(100, (bottom - top) / Math.max(1, rows.length));
      rows.forEach(function (r, i) {
        var y = top + i * rh, mid = y + rh / 2, left = P + 40;
        if (i % 2 === 0) { x.fillStyle = '#f4f6fa'; roundRect(x, P - 16, y + 4, W - 2 * (P - 16), rh - 8, 14); x.fill(); }
        x.fillStyle = '#8b94a5'; x.font = '800 26px ' + DISP; x.textAlign = 'right';
        x.fillText(String(i + 1), P + 24, mid + 9); x.textAlign = 'left';
        x.fillStyle = '#0c1322';
        whole(x, r.n, left, mid - 6, 540 - left, '700', [28, 26, 24, 22, 20], DISP, true);
        var sx = leagueChip(x, left, mid + 24, r.code);
        sx = badge(x, sx, mid + 24, r.c, (spec.palettes || {})[r.code], th, 46, 26) + 8;
        x.fillStyle = '#586275';
        whole(x, r.season || '', sx, mid + 30, 540 - sx, '600', [18, 17, 16], BODY, true);
        /* Five dots, most recent on the left, the badge's own reading. */
        (r.dots || []).slice(0, 5).forEach(function (on, d) {
          x.beginPath(); x.arc(568 + d * 22, mid, 8, 0, Math.PI * 2);
          if (on) { x.fillStyle = '#e0a800'; x.fill(); }
          else { x.strokeStyle = '#8b94a5'; x.lineWidth = 2; x.stroke(); }
        });
        x.fillStyle = '#0c1322'; x.font = '800 28px ' + DISP;
        x.fillText(r.hit || '', 680, mid + 10);
        x.textAlign = 'right';
        x.fillStyle = r.prob != null ? probHex(r.prob) : '#586275'; x.font = '800 32px ' + DISP;
        x.fillText(chance(r.prob), W - P, mid + 2);
        x.fillStyle = '#586275';
        whole(x, r.next || 'No match listed yet', W - P, mid + 30, W - P - 750, '600', [18, 17, 16, 15, 14], BODY, true);
        x.textAlign = 'left';
      });
      jointFooter(x, th, spec.meta, [chanceText(rows.map(function (r) { return basisOf(r, r.code); })), ESTIMATE]);
      return toBlob(k.c);
    });
  }

  /* ---- the recommended acca ----------------------------------------------
   * Open, it is the recommendation. Settled, it is the result, and WON and LOST
   * are drawn the same way, each with its profit or loss.
   *
   * spec: { league, title, subtitle, legs: [{ player, club, league, prob, odds,
   *         carded }], stake, odds, fairOdds, status, pl, chance, meta }
   */
  function accaCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);

      /* Seven is what fits. The price is the whole acca's, so a card that
         leaves a player out has to say so. */
      var all = spec.legs || [], legs = all.slice(0, 7), cut = all.length - legs.length;
      var settled = spec.status === 'won' || spec.status === 'lost', won = spec.status === 'won';
      var MONEY_H = 132, MONEY_TOP = 1020 - 28 * resultsRows(x, spec.meta).length, EV_H = 112, EV_TOP = MONEY_TOP - 22 - EV_H, LEGS_TOP = 340;

      /* Whether it came in is first and large: a phone shows the card small. */
      var y = 300;
      if (settled) {
        var lab = won ? 'WON' : 'LOST';
        x.font = '800 46px ' + DISP;
        var lw = x.measureText(lab).width + 52;
        x.fillStyle = won ? '#15803d' : '#b91c1c';
        roundRect(x, P, y - 44, lw, 62, 16); x.fill();
        x.fillStyle = '#fff'; x.textAlign = 'center';
        x.fillText(lab, P + lw / 2, y); x.textAlign = 'left';
        if (spec.pl != null) {
          x.fillStyle = won ? '#15803d' : '#b91c1c';
          x.font = '800 40px ' + DISP;
          x.textAlign = 'right';
          x.fillText((Number(spec.pl) < 0 ? '\u2212£' : '+£') + Math.abs(Number(spec.pl)).toFixed(2), W - P, y);
          x.textAlign = 'left';
        }
      } else {
        x.fillStyle = '#586275'; x.font = '700 26px ' + BODY;
        x.fillText('OPEN · ' + all.length + ' PLAYERS TO BE BOOKED', P, y - 8);
      }

      /* The legs, in the middle of the space there is, larger when there are
         few. Marked once settled, so a reader sees which one failed. */
      var avail = EV_TOP - 22 - LEGS_TOP - (cut ? 30 : 0);
      var rowH = Math.min(190, avail / Math.max(1, legs.length));
      var legsTop = LEGS_TOP + (avail - rowH * legs.length) / 2;
      var big = Math.min(1.35, Math.max(0.8, rowH / 118));
      var px = function (v) { return Math.round(v * big); };
      legs.forEach(function (l, i) {
        var mid = legsTop + (i + 0.5) * rowH, bh = Math.min(rowH - 8, px(112));
        x.fillStyle = '#f4f6fa';
        roundRect(x, P - 12, mid - bh / 2, W - 2 * P + 24, bh, 14); x.fill();
        x.fillStyle = '#8b94a5'; x.font = '800 30px ' + DISP;
        x.fillText(String(i + 1), P, mid + 8);
        x.fillStyle = '#0c1322';
        whole(x, l.player, P + 44, mid - px(4), W - 2 * P - 44 - (settled ? 210 : 150), '800', [px(34), px(31), px(28), px(25)], DISP, true);
        var after = l.league && l.league !== spec.league ? leagueChip(x, P + 44, mid + px(22), l.league) : P + 44;
        x.fillStyle = '#586275'; x.font = '600 ' + px(20) + 'px ' + BODY;
        x.fillText(String(l.club || ''), after + 4, mid + px(28));
        /* The chance is the claim and the price is what it is worth. */
        var rx = W - P - (settled ? 62 : 0);
        x.textAlign = 'right';
        x.fillStyle = probHex(l.prob); x.font = '800 ' + px(34) + 'px ' + DISP;
        x.fillText(chance(l.prob), rx, mid - px(2));
        x.fillStyle = '#586275'; x.font = '700 ' + px(22) + 'px ' + BODY;
        x.fillText(Number(l.odds).toFixed(2), rx, mid + px(28));
        if (settled && l.carded != null) {
          x.fillStyle = l.carded ? '#15803d' : '#b91c1c'; x.font = '800 40px ' + DISP;
          x.textAlign = 'center'; x.fillText(l.carded ? '\u2713' : '\u2717', W - P - 22, mid + 14);
        }
        x.textAlign = 'left';
      });
      if (cut) {
        x.fillStyle = '#b91c1c'; x.font = '700 22px ' + BODY;
        x.fillText(cut + ' more player' + (cut > 1 ? 's' : '') + ' not shown. The price is for all ' + all.length + '.', P, EV_TOP - 18);
      }

      /* ---- what the price is actually worth ------------------------------
       * The one number that makes this card research rather than a tip. A
       * treble at 60.36 needs to land 1.66% of the time to break even; the
       * model says 1.38%; the difference is the edge, and here it is negative.
       * Printing the price without it is how a share card becomes an advert.
       *
       * The combined chance comes from the FAIR odds where the row carries
       * them, so the card cannot disagree with the database that logged it;
       * the product of the legs is a fallback, and it is only defensible
       * because these accas take at most one leg per match — two bookings in
       * one match share a flashpoint and are not independent.
       */
      var p = spec.fairOdds ? 1 / Number(spec.fairOdds)
        : all.reduce(function (t, l) { return t * Number(l.prob); }, 1);
      var oddsN = Number(spec.odds || 0);
      var be = oddsN ? 1 / oddsN : 0;
      var edge = oddsN ? p * oddsN - 1 : 0;
      x.fillStyle = '#f2f5f9';
      roundRect(x, P - 12, EV_TOP, W - 2 * P + 24, EV_H, 18); x.fill();
      var ev = [
        ['MODEL CHANCE', (p * 100).toFixed(2) + '%', '#0c1322'],
        ['BREAK-EVEN', (be * 100).toFixed(2) + '%', '#0c1322'],
        ['EDGE', (edge < 0 ? '\u2212' : '+') + Math.round(Math.abs(edge) * 100)
          + 'p in £1', edge < 0 ? '#b91c1c' : '#15803d']
      ];
      var evw = (W - 2 * P + 24) / ev.length;
      ev.forEach(function (c, i) {
        var cx = P - 12 + evw * i + evw / 2;
        x.textAlign = 'center';
        x.fillStyle = '#7c8698'; x.font = '700 17px ' + BODY;
        x.fillText(c[0], cx, EV_TOP + 40);
        x.fillStyle = c[2]; x.font = '800 34px ' + DISP;
        x.fillText(c[1], cx, EV_TOP + 84);
        x.textAlign = 'left';
      });

      /* The money. Stake, price, and what it returns — stated once, plainly,
         so the card cannot be read as a bigger claim than it is. */
      x.fillStyle = th.ink;
      roundRect(x, P - 12, MONEY_TOP, W - 2 * P + 24, MONEY_H, 18); x.fill();
      var stake = Number(spec.stake || 0.5);
      var cells = [
        ['STAKE', '£' + stake.toFixed(2)],
        ['ODDS', oddsN.toFixed(2)],
        /* Three labels, not two. "WOULD HAVE RETURNED" on a winner is wrong —
           it did return — and "RETURNS" on a loser implies it still might. */
        [spec.status === 'won' ? 'RETURNED'
          : spec.status === 'lost' ? 'WOULD HAVE RETURNED' : 'RETURNS',
         '£' + (stake * oddsN).toFixed(2)]
      ];
      var cw = (W - 2 * P + 24) / cells.length;
      cells.forEach(function (c, i) {
        var cx = P - 12 + cw * i + cw / 2;
        x.textAlign = 'center';
        x.fillStyle = 'rgba(255,255,255,.72)'; x.font = '700 17px ' + BODY;
        x.fillText(c[0], cx, MONEY_TOP + 44);
        x.fillStyle = '#ffffff'; x.font = '800 40px ' + DISP;
        x.fillText(c[1], cx, MONEY_TOP + 96);
        x.textAlign = 'left';
      });

      /* The price has a margin taken off for each player, and the card must say
         so: nobody could have had the fair one. */
      jointFooter(x, th, spec.meta, ['Our own price, less a bookmaker\u2019s margin on each player. Set before kick-off.', spec.chance, ESTIMATE]);
      /* A BLOB, like every other card here. Returning the canvas would have
         worked right up to `download()`, which hands it to PLDSave.file() and
         gets a File constructed from an object with no bytes — a 0-byte PNG
         that saves without erroring. */
      return toBlob(k.c);
    });
  }

  /* A logged acca row (and its legs) as a card spec.
   *
   * HERE RATHER THAN IN THE PAGE. The tracker is the only reader today, but
   * the row shape is the database's, not the page's, and every time this
   * project has kept a mapping next to one of its readers a second reader has
   * appeared and copied it. The columns are named once, in the module that
   * draws them.
   *
   * Titles come from the row, not from a lookup: `matchday` is null for the
   * cross-league acca by design, and that null is the thing that distinguishes
   * "across the leagues on one date" from "matchday 3", so it is read rather
   * than defaulted away.
   */
  function accaRowSpec(row, legs, meta) {
    var th = theme(row.league);
    var md = row.matchday == null;
    var day = String(row.kickoff_first || '').slice(0, 10);
    return {
      league: row.league,
      title: 'Recommended acca',
      /* One saved on the older method is marked, because the page beside it now
         shows other numbers. */
      subtitle: [row.season && row.season + ' season', md ? null : 'Matchday ' + row.matchday, shortDate(new Date(row.kickoff_first || NaN)),
        meta && meta.older ? 'Older method' : null].filter(Boolean).join(' · '),
      meta: resultsMeta((legs || []).map(function (l) { return l.league || row.league; }), (meta || {}).resultsTo, (meta || {}).madeAt), chance: LOGGED_CHANCE,
      legs: (legs || []).map(function (l) {
        return {
          player: l.player, club: l.club, league: l.league || null,
          prob: Number(l.prob),
          odds: Number(l.priced_odds),
          carded: l.carded
        };
      }),
      stake: Number(row.stake), odds: Number(row.priced_odds),
      /* Carried so the card's "model chance" is the number the job logged,
         not one the card recomputes from rounded leg probabilities and then
         quietly disagrees with the row it came from. */
      fairOdds: Number(row.fair_odds) || null,
      status: row.status, pl: row.pl,
      filename: th.slug + '-acca-' + slug(md ? 'all-' + day : 'md' + row.matchday) + '.png'
    };
  }

  /* ---- week ahead --------------------------------------------------------
   *
   * Up to six matches in any league, the most cards expected first, chosen by
   * PLDCore.strongestGames from the page's own prices. A match whose referee is
   * doing much of the work is marked, because our own test found a referee's
   * record barely predicts bookings once the teams are known (Methodology).
   *
   * rows: [{ code, homeName, awayName, when, ref, refFactor, refDriven, exp,
   *          o35, picks: [{ name, prob }] }]. o = { days, flag, resultsTo,
   *          madeAt, noList }, flag being the adjustment that earns the mark. With
   *          noList a league has no up-to-date list of who is out, and the line
   *          about later matches is left off.
   */
  function weekSpec(rows, o) {
    return {
      title: 'Week ahead', subtitle: 'Next ' + o.days + ' days · most cards expected first',
      rows: rows, meta: resultsMeta(rows.map(function (r) { return r.code; }), o.resultsTo, o.madeAt),
      notes: [
        rows.some(function (r) { return r.refDriven; })
          ? 'Referee-driven: he adds ' + Math.round((o.flag - 1) * 100) + '% or more. Our test found that barely predicts bookings.' : null,
        chanceText(rows.map(function (r) { return basisOf(r, r.code); })), o.noList ? null : LATER, ESTIMATE
      ],
      filename: 'flag-and-card-week-ahead.png'
    };
  }
  function strongestCard(spec) {
    return ready().then(function () {
      var th = theme('ALL'), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);
      var rows = (spec.rows || []).slice(0, 6), up = 28 * resultsRows(x, spec.meta).length, top = 268 - Math.min(18, up), wide = W - 2 * P - 300;
      /* The rows stop above the notes, however many there are. */
      var bottom = H - 102 - 28 * Math.max(3, (spec.notes || []).filter(Boolean).length) - up;
      if (!rows.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No matches left to play in the week ahead.', P, top + 40);
      }
      var rh = Math.min(150, (bottom - top) / Math.max(1, rows.length));
      if (rows.length) {
        x.fillStyle = '#586275'; x.font = '700 15px ' + BODY; x.textAlign = 'right';
        x.fillText('EXPECTED CARDS', W - P - 150, top - 12);
        x.fillText('OVER 3.5 CARDS', W - P, top - 12); x.textAlign = 'left';
      }
      rows.forEach(function (r, i) {
        var y = top + i * rh;
        x.fillStyle = i % 2 === 0 ? '#f4f6fa' : '#ffffff';
        roundRect(x, P - 16, y + 4, W - 2 * (P - 16), rh - 8, 16); x.fill();
        var nx = leagueChip(x, P, y + 34, r.code) + 4;
        x.fillStyle = '#0c1322';
        whole(x, r.homeName + ' v ' + r.awayName, nx, y + 43, P + wide - nx, '800', [29, 27, 25, 23, 21], DISP, true);
        x.fillStyle = '#586275';
        whole(x, r.when + ' · ' + (r.ref ? 'Referee: ' + r.ref : 'Referee not named'), P, y + 74, wide, '600', [20, 19, 18], BODY, true);
        var picks = (r.picks || []).map(function (q) { return q.name + ' ' + chance(q.prob); });
        x.fillStyle = '#334155';
        if (picks.length) nameLines(x, picks, ' · ', wide, '700', [20, 19, 18, 17, 16], BODY)
          .forEach(function (t, n, all) { x.fillText(t, P, all.length > 2 ? y + 98 + n * Math.min(19, (rh - 107) / 2) : y + 104 + n * 24); });
        x.textAlign = 'right';
        var mid = y + rh / 2 + (r.refDriven ? 2 : 14);
        x.fillStyle = heatHex(r.exp, 3.6, 4.4); x.font = '800 44px ' + DISP;
        x.fillText(Number(r.exp).toFixed(2), W - P - 150, mid);
        x.fillStyle = '#0c1322'; x.font = '800 40px ' + DISP;
        x.fillText(chance(r.o35), W - P, mid);
        x.textAlign = 'left';
        if (r.refDriven) {
          var tag = 'REFEREE-DRIVEN ×' + Number(r.refFactor).toFixed(2);
          x.font = '800 16px ' + BODY;
          var tw = x.measureText(tag).width + 24;
          x.fillStyle = '#fef3c7'; roundRect(x, W - P - tw, mid + 18, tw, 30, 15); x.fill();
          x.fillStyle = '#92400e'; x.fillText(tag, W - P - tw + 12, mid + 39);
        }
      });
      jointFooter(x, th, spec.meta, spec.notes);
      return toBlob(k.c);
    });
  }

  /* ---- card clashes -------------------------------------------------------
   * A side often shown 2+ cards against one whose opponents often are, in counts.
   * PLDCore.cardClashes picks the matches and their order, and this puts them into
   * words. It is what has happened, so there is no chance on it anywhere.
   *
   * o = { C, name(code, club), when(code, match), resultsTo(codes), madeAt }. Null
   * when there are too few. */
  function clashSpec(got, o) {
    if (!got || !got.rows.length) return null;
    var codes = got.rows.reduce(function (all, r) { return all.indexOf(r.code) < 0 ? all.concat(r.code) : all; }, []);
    var of = function (n) { return n + (/s$/.test(n) ? '\u2019' : '\u2019s'); };
    var allows = codes.filter(function (c) { return o.C.MAGNET_LEAGUES.indexOf(c) >= 0; });
    var not = codes.filter(function (c) { return allows.indexOf(c) < 0; }).map(function (c) { return LEAGUE_NAME[c] || c; }).join(' or ');
    var gone = got.without.map(function (c) { return LEAGUE_NAME[c] || c; });
    return {
      title: 'Card Clashes', subtitle: 'Next ' + o.C.STRONGEST_DAYS + ' days \u00b7 teams often shown cards, against teams whose opponents often are',
      rows: got.rows.map(function (r) {
        var name = function (c) { return o.name(r.code, c); };
        return { code: r.code, match: name(r.fx.h) + ' v ' + name(r.fx.a), when: o.when(r.code, r.fx),
          facts: [
            { count: r.shown + ' of ' + r.of + ' matches', text: name(r.side) + ' shown 2+ cards' },
            { count: r.drew + ' of ' + r.rivalOf + ' matches', text: of(name(r.rival)) + ' opponents shown 2+ cards' }
          ] };
      }),
      notes: [
        gone.length ? 'Not here: ' + gone.join(', ') + '. We have no card counts for ' + (gone.length > 1 ? 'them.' : 'it.') : null,
        'League matches this season. Yellows and reds added together.',
        'Strongest first. ' + o.C.CLASH_MATCHES + ' matches or more a side. What has happened, not a forecast.',
        (allows.length ? 'Our chances already allow for opponents who draw cards'
          + (not ? ', but not in the ' + not + '.' : '.') : 'Our ' + not + ' chances do not use this.')
      ],
      meta: resultsMeta(codes, o.resultsTo, o.madeAt),
      filename: 'flag-and-card-clashes.png'
    };
  }
  function clashCard(spec) {
    return ready().then(function () {
      var th = theme('ALL'), k = canvas(), x = k.x, rows = spec.rows, top = 236, split = 440;
      brandBand(x, th, spec.title, spec.subtitle);
      var bottom = H - 102 - 28 * Math.max(3, spec.notes.filter(Boolean).length + resultsRows(x, spec.meta).length);
      var rh = Math.min(168, (bottom - top) / rows.length);
      rows.forEach(function (r, i) {
        var y = top + i * rh, left = P - 16, wide = W - 2 * left;
        x.fillStyle = '#f4f6fa'; roundRect(x, left, y + 5, wide, rh - 10, 16); x.fill();
        x.fillStyle = '#586275'; x.textAlign = 'right';
        x.font = '600 20px ' + BODY; x.fillText(r.when, W - P, y + 42);
        var room = W - P - x.measureText(r.when).width - 20; x.textAlign = 'left';
        var nx = leagueChip(x, P, y + 36, r.code) + 4;
        x.fillStyle = '#0c1322';
        whole(x, r.match, nx, y + 44, room - nx, '800', [28, 26, 24, 22, 20], DISP, true);
        x.fillStyle = '#d5dae3'; x.fillRect(P + split - 12, y + 64, 2, rh - 84);
        r.facts.forEach(function (f, n) {
          var fx = P + n * (split + 12), mid = y + 64 + (rh - 84) / 2;
          x.fillStyle = '#f2b705'; roundRect(x, fx, mid - 27, 20, 28, 4); x.fill();
          x.fillStyle = '#0c1322'; x.font = '800 36px ' + DISP; x.fillText(f.count, fx + 32, mid);
          x.fillStyle = '#334155';
          whole(x, f.text, fx, mid + 29, n ? W - P - fx : split - 36, '600', [22, 21, 20, 19, 18, 17], BODY, true);
        });
      });
      jointFooter(x, th, spec.meta, spec.notes);
      return toBlob(k.c);
    });
  }

  /* A kick-off in UK time, as a card says it. A date nobody has set a time for
     yet has a placeholder time, and that is not printed. */
  function kickoffUK(C, fixtures, fx) {
    var tbc = C.kickoffTbc(fixtures).has(String(fx.id)), d = new Date(fx.d || NaN);
    if (isNaN(d)) return 'Time to be confirmed';
    return shortDate(d) + ', ' + (tbc ? 'time to be confirmed' : ukTime(d));
  }

  /* THE CARDS OF ONE LEAGUE'S PAGE, the same on all four, so they cannot drift.
   * ctx: C, CC, league, seasonLabel, roundWord, clubBy, palette, fixtures and
   * fxstats (the league's files), price (a match to the page's own numbers),
   * what the stat sheet needs, sheets (the team sheets), and inRound when the
   * page lists its rounds in its own way. Each answer is { spec, file, draw }, or
   * the words for why there is no card. Null when core.js is too old for them.
   *
   * WHO IS OUT is read the way /cards reads it, C.squadStatus, so a match has one
   * answer. The injuries file is big and only the cards here need it, so it is
   * loaded when a card with players on it is drawn, and that card is made again
   * from what came. Until then its spec has nobody marked. If the file will not
   * load there is no card, and the error's `say` is the reason. */
  var NO_LIST = 'We could not load who is out. Try again in a minute.';
  var OUT_FILE = {
    PL: ['pl', function () { return typeof PL_INJURIES === 'undefined' ? null : PL_INJURIES; }],
    EFLC: ['eflc', function () { return typeof EFLC_INJURIES === 'undefined' ? null : EFLC_INJURIES; }],
    LL: ['laliga', function () { return typeof LALIGA_INJURIES === 'undefined' ? null : LALIGA_INJURIES; }],
    SA: ['seriea', function () { return typeof SERIEA_INJURIES === 'undefined' ? null : SERIEA_INJURIES; }]
  };
  var asking = {};
  function injuriesOf(code) { return OUT_FILE[code] ? OUT_FILE[code][1]() : null; }
  function loadInjuries(code) {
    if (injuriesOf(code)) return Promise.resolve();
    return asking[code] || (asking[code] = new Promise(function (ok, no) {
      var tag = document.createElement('script');
      tag.src = '/data/' + OUT_FILE[code][0] + '_injuries.js';
      tag.onload = function () { asking[code] = null; ok(); };
      tag.onerror = function () { asking[code] = null; no(new Error('could not load ' + tag.src)); };
      document.head.appendChild(tag);
    }));
  }
  function leagueCards(ctx) {
    var C = ctx.C, CC = ctx.CC, word = ctx.roundWord || 'Matchday';
    if (!C.resultsTo || !C.squadStatus) return null;
    var clock = function () { return ctx.now || new Date(); };
    var name = function (c) { return ((ctx.clubBy || {})[c] || {}).name || c; };
    var off = function (f) { return CC.CALLED_OFF.indexOf(f.st) >= 0; };
    var tbc = function (f) { return C.kickoffTbc(ctx.fixtures).has(String(f.id)); };
    var begun = function (f) { return !tbc(f) && Date.parse(f.d) <= clock().getTime(); };
    var inRound = ctx.inRound || function (r) { return ctx.fixtures.filter(function (f) { return f.r === r; }); };
    var left = function (r) { return inRound(r).filter(function (f) { return !off(f) && !C.isPlayed(f) && !begun(f); }); };
    var meta = function () { return { resultsTo: C.resultsTo(ctx.fixtures, ctx.fxstats), madeAt: clock().toISOString() }; };
    var corners = function () {
      return CC.league(ctx.league, { fixtures: ctx.fixtures, fxstats: ctx.fxstats,
        CLUBS: Object.keys(ctx.clubBy || {}).map(function (c) { return { short: c, name: name(c) }; }) }, clock());
    };
    /* A referee the league has named goes by the name it published, not the one
       our records have him under. */
    var priced = function (fx) {
      var p = ctx.price(fx);
      return p && p.ref && p.ref.appointed && fx.ref ? Object.assign({}, p, { ref: Object.assign({}, p.ref, { name: fx.ref }) }) : p;
    };
    var row = function (fx) {
      var p = ctx.price(fx) || {}, m = p.m || {};
      return { time: tbc(fx) ? 'TBC' : ukTime(new Date(fx.d)), cards: m.expected, over35: (m.over || {})[3.5], both: m.bothCarded };
    };
    var made = function (spec, card) { return { spec: spec, file: spec.filename, draw: function () { return card(spec); } }; };
    var listOut = ctx.injuries || function () { return injuriesOf(ctx.league); };
    var load = ctx.loadInjuries || function () { return loadInjuries(ctx.league); };
    var statusOf = function (fx, club) {
      return C.squadStatus({ club: club, sheet: ((ctx.sheets || {})[String(fx.id)] || {})[club], injuries: listOut(), fxId: fx.id,
        squad: ctx.squadOf(club).map(function (q) { return q.n; }) });
    };
    /* A side's likeliest `n`, best first, of those `keep` lets through. */
    var pickFrom = function (p, fx, k, n, keep) {
      var says = statusOf(fx, fx[k === 'home' ? 'h' : 'a']), list = [];
      ((p[k] || {}).all || (p[k] || {}).top || []).slice().sort(function (a, b) { return b.prob - a.prob; }).some(function (t) {
        var s = says(t.p.n);
        if (s.listed && (!keep || keep(s))) list.push({ p: t.p, prob: t.prob, mark: s.mark ? s.mark.text : null });
        return list.length === n;
      });
      return list;
    };
    /* These cards have nowhere to draw a mark, so it goes with the name. */
    var named = function (p, fx, keep) {
      var side = function (k) {
        return { top: pickFrom(p, fx, k, 4, keep).map(function (t) {
          var q = Object.create(t.p);
          q.n = t.p.n + (t.mark ? ' (' + t.mark + ')' : ''); q.row = t.p;
          return { p: q, prob: t.prob };
        }) };
      };
      return Object.assign({}, p, { home: side('home'), away: side('away') });
    };
    var playing = function (s) { return s.canStart && !(s.mark && s.mark.text === 'OUT'); };
    var known = function (s) { return !s.unnamed; };
    var withPlayers = function (make) {
      return function (what) {
        var first = make(what);
        if (typeof first === 'string') return first;
        return { spec: first.spec, file: first.file, draw: function () {
          return Promise.resolve().then(load).catch(function (e) { throw Object.assign(e || new Error(NO_LIST), { say: (e && e.say) || NO_LIST }); })
            .then(function () {
              var now = make(what);
              if (typeof now === 'string') throw Object.assign(new Error(now), { say: now });
              return now.draw();
            });
        } };
      };
    };
    var NOTHING = 'No match left to play in this round.';
    return {
      match: withPlayers(function (fx) {
        if (!fx) return 'No match to share.';
        if (off(fx)) return 'This match is off.';
        if (C.isPlayed(fx)) return 'This match has finished.';
        var p = priced(fx), L = corners(), to = meta();
        if (!p) return 'No numbers for this match yet.';
        /* The same men and marks as on /match. */
        var risks = {};
        ['home', 'away'].forEach(function (k) {
          risks[fx[k === 'home' ? 'h' : 'a']] = pickFrom(p, fx, k, 3).map(function (t) { return { name: t.p.n, prob: t.prob, mark: t.mark }; });
        });
        return made(jointMatchSpec(p, CC.priceIn(L, fx, null), {
          league: ctx.league, seasonLabel: ctx.seasonLabel, roundWord: word, clubBy: ctx.clubBy, palette: ctx.palette,
          risks: risks, pricedOffXI: !!(p.m && p.m.xi), whenText: function () { return kickoffUK(C, ctx.fixtures, fx); },
          cornersNote: !L.tested ? (LEAGUE_NAME[ctx.league] || L.name) + ' corners: not tested' : 'Not enough games yet to price this match.',
          cardNote: begun(fx) ? 'Kicked off. These numbers do not use the live match.' : null,
          resultsTo: to.resultsTo, madeAt: to.madeAt
        }), jointMatchCard);
      }),
      sheet: withPlayers(function (fx) {
        if (!fx) return 'No match to share.';
        if (off(fx)) return 'This match is off.';
        var p = priced(fx);
        if (!p) return 'No numbers for this match yet.';
        var status = {};
        [fx.h, fx.a].forEach(function (c) { status[c] = statusOf(fx, c); });
        return made(deskStatSheetSpec(named(p, fx, known), Object.assign({}, ctx, {
          squadOf: function (c) {
            return ctx.squadOf(c).filter(function (q) { var s = status[c](q.n); return s.listed && known(s); });
          },
          formOf: ctx.formOf && function (q) { return ctx.formOf(q.row || q); },
          h2hRows: ctx.h2hRows ? ctx.h2hRows(fx) : [], pricedOffXI: !!(p.m && p.m.xi), meta: meta(),
          whenText: function () { return kickoffUK(C, ctx.fixtures, fx); }
        })), statSheetCard);
      }),
      round: function (r) {
        var spec = leagueRoundSpec({ corners: corners(), CC: CC, fixtures: ctx.fixtures, list: inRound(r), row: row,
          roundWord: word, palette: ctx.palette, resultsTo: meta().resultsTo, now: clock() });
        return typeof spec === 'string' ? spec : made(spec, cheatSheetCard);
      },
      board: withPlayers(function (r) {
        var list = left(r);
        if (!list.length) return NOTHING;
        /* Nobody who is out, or cannot be starting. */
        var spec = deskBoardSpec(list.map(function (fx) {
          var p = ctx.price(fx);
          return p && named(p, fx, playing);
        }).filter(Boolean), { league: ctx.league, round: r, roundWord: word,
          seasonLabel: ctx.seasonLabel, clubBy: ctx.clubBy, palette: ctx.palette, meta: meta() });
        return spec.rows.length ? made(spec, bookingBoardCard) : 'No players to show for this round yet.';
      }),
      refs: function (r) {
        var list = left(r), to = meta();
        if (!list.length) return NOTHING;
        /* Named by the league. One the reader picked on the page is a guess. */
        var counts = C.refCardCounts && ctx.refs ? C.refCardCounts(ctx.fixtures, ctx.fxstats, ctx.refs) : {};
        var spec = dayRefsSpec(list.map(function (fx) {
          var ref = (priced(fx) || {}).ref || {};
          return { ref: ref.appointed ? ref.ref : null, counts: ref.appointed && ref.ref ? counts[ref.ref.n] : null, name: ref.name, league: ctx.league, home: name(fx.h), away: name(fx.a),
            day: shortDate(new Date(fx.d)), time: tbc(fx) ? 'TBC' : ukTime(new Date(fx.d)) };
        }), { round: { league: ctx.league, text: word + ' ' + r }, resultsTo: to.resultsTo, madeAt: to.madeAt }, C);
        return spec ? made(spec, dayRefsCard) : 'No card yet. It needs three named referees with five matches or more.';
      }
    };
  }

  root.PLDShare = {
    /* For a page to ask: this file reads `inMatch` off a priced row. */
    IN_MATCH: true,
    W: W, H: H, SHEET_W: SW, SHEET_H: SH, THEMES: THEMES, theme: theme,
    /* The eleven cards, and what builds each one. */
    resultsMeta: resultsMeta, matchdaySpec: matchdaySpec, matchdayCard: matchdayCard,
    weekSpec: weekSpec, strongestCard: strongestCard,
    clashSpec: clashSpec, clashCard: clashCard,
    dayRefsSpec: dayRefsSpec, dayRefsCard: dayRefsCard,
    jointMatchSpec: jointMatchSpec, uclMatchSpec: uclMatchSpec, jointMatchCard: jointMatchCard,
    deskStatSheetSpec: deskStatSheetSpec, trendRows: trendRows, statSheetCard: statSheetCard,
    leagueRoundSpec: leagueRoundSpec, cheatSheetSpec: cheatSheetSpec, cheatSheetCard: cheatSheetCard,
    deskBoardSpec: deskBoardSpec, bookingBoardCard: bookingBoardCard,
    accaRowSpec: accaRowSpec, accaCard: accaCard,
    rankCard: rankCard, streakCard: streakCard,
    refDisplay: refDisplay, ukTime: ukTime, kickoffUK: kickoffUK, leagueCards: leagueCards, injuriesOf: injuriesOf, loadInjuries: loadInjuries, download: download, slug: slug, drawMark: drawMark, SITE: SITE
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
