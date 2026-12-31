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
 *   theme    what it looks like: two gradient stops, an ink colour, the strap
 *            across the top and the wordmark in the corner.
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

  /* Per-desk identity. `strap` runs above the title in the brand band and
     `mark` sits bottom-right; both are what makes a card recognisable at
     thumbnail size, so they are the only things a desk MUST supply.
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
      strap: 'FLAG & CARD · PREMIER LEAGUE', mark: 'PL BOOKINGS',
      slug: 'flag-and-card-pl', tag: 'PL', lg: 'lg-pl'
    },
    EFLC: {
      /* ink was #4c1d95 — a violet a shade off the #4b2e83 the desk itself
         wears. Near enough to look deliberate and far enough to be wrong. */
      from: '#1e1b4b', to: '#7c3aed', ink: '#4b2e83',
      strap: 'FLAG & CARD · EFL CHAMPIONSHIP', mark: 'CHAMPIONSHIP BOOKINGS',
      slug: 'flag-and-card-eflc', tag: 'EFLC', lg: 'lg-eflc'
    },
    LL: {
      from: '#7f1d1d', to: '#ea580c', ink: '#9a3412',
      strap: 'FLAG & CARD · LA LIGA', mark: 'LA LIGA BOOKINGS',
      slug: 'flag-and-card-laliga', tag: 'LL', lg: 'lg-ll'
    },
    SA: {
      from: '#052e16', to: '#16a34a', ink: '#14532d',
      strap: 'FLAG & CARD · SERIE A', mark: 'SERIE A BOOKINGS',
      slug: 'flag-and-card-seriea', tag: 'SA', lg: 'lg-sa'
    },
    ALL: {
      from: '#0f172a', to: '#0891b2', ink: '#0e7490',
      strap: 'FLAG & CARD · ALL LEAGUES', mark: 'FLAG & CARD',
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
      strap: 'FLAG & CARD · CHAMPIONS LEAGUE', mark: 'CHAMPIONS LEAGUE',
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

  /* Truncates to fit and appends an ellipsis only if it actually cut. A name
     that fits must not gain a "…" — that reads as missing data. */
  function fit(x, text, max) {
    var t = String(text == null ? '' : text);
    if (x.measureText(t).width <= max) return t;
    while (t.length > 3 && x.measureText(t + '…').width > max) t = t.slice(0, -1);
    return t + '…';
  }

  /* SHRINK BEFORE TRUNCATING. fit() above cuts a string that will not fit, and
     for a stat line that is right: the label is short and the alternative is a
     column of different sizes. For a CLUB NAME it is wrong — "WOLVERHAMPTON
     WANDERERS" came out as "WOLVERHAMPTON W…" beside a "MANCHESTER UNITED"
     that fitted whole, which reads as a card that could not be bothered with
     one of the two teams. Steps down through the sizes given and only then
     falls back to fit(), so a name long enough to be unreadable at the floor
     is still cut rather than drawn at four points. */
  function fitFont(x, text, max, weight, sizes, family) {
    var t = String(text == null ? '' : text);
    for (var i = 0; i < sizes.length; i++) {
      x.font = weight + ' ' + sizes[i] + 'px ' + family;
      if (x.measureText(t).width <= max) return t;
    }
    return fit(x, t, max);
  }

  /* EVERY NAME IN A LIST, never cut. today.html adds a mark to a name, "M. Crooks
     (DOUBT)", so three of them can be wider than the space, and a combo priced on
     a player it does not name is wrong. Smaller first, then two lines, then the
     same without the marks. Sets the font and returns the lines. Only names no
     size will hold are cut, and then each keeps its start. */
  function nameLines(x, list, sep, max, weight, sizes, family) {
    var i, j, k, two, sets = [list, list.map(function (n) { return n.replace(/ \((SUB|OUT|DOUBT)\)/, ''); })];
    var fits = function (t) { return x.measureText(t).width <= max; };
    for (j = 0; j < sets.length; j++) {
      for (i = 0; i < sizes.length; i++) {
        x.font = weight + ' ' + sizes[i] + 'px ' + family;
        if (fits(sets[j].join(sep))) return [sets[j].join(sep)];
      }
      for (i = 0; i < sizes.length; i++) {
        x.font = weight + ' ' + sizes[i] + 'px ' + family;
        for (k = list.length - 1; k > 0; k--) {
          two = [sets[j].slice(0, k).join(sep) + sep.replace(/ $/, ''), sets[j].slice(k).join(sep)];
          if (two.every(fits)) return two;
        }
      }
    }
    var room = max / Math.ceil(list.length / 2) - x.measureText(sep).width;
    two = sets[1].map(function (n) { return fit(x, n, room); });
    k = Math.ceil(list.length / 2);
    return [two.slice(0, k).join(sep), two.slice(k).join(sep)].filter(Boolean);
  }

  /* The "Top risk" column: the name, and his chance under it. A mark that says
     he may not play is never cut with a long name: nameLines shortens the name
     instead, and the mark moves to the line below. */
  function topRisk(x, top, left, y1, y2, max, sizes, small) {
    var mark = / \((SUB|OUT|DOUBT)\)$/.exec(top.name);
    x.fillStyle = '#0c1322';
    var name = nameLines(x, [top.name], '', max, '700', sizes, DISP)[0];
    x.fillText(name, left, y1);
    x.fillStyle = probHex(top.prob); x.font = '700 ' + small + 'px ' + BODY;
    x.fillText((top.prob * 100).toFixed(0) + '% card'
      + (mark && name.indexOf(mark[0]) < 0 ? ' \u00b7 ' + mark[1] : ''), left, y2);
  }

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
    /* `sizes` lets a card shrink a title of two full club names before cutting it. */
    x.fillText(sizes ? fitFont(x, title, w - P - 150, '800', sizes, DISP)
                     : fit(x, title, w - P - 150), P, 126);
    x.fillStyle = '#586275'; x.font = '600 22px ' + BODY;
    /* FITTED, like the title above it. This was a bare fillText, so a subtitle
       wider than the card ran off the right edge and simply vanished: no
       error, no ellipsis, no clue that the sentence had a second half. The
       European card found it, because its subtitle carries the basis the
       price was computed on and the basis was the half that fell off. Every
       card shares this band, so every card had the same silent cut waiting
       for a long enough season label. */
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
    x.fillText(fit(x, subtitle, room), P, 210);
  }

  function footer(x, th, note, w, h) {
    w = w || W; h = h || H;
    /* MEASURE the wordmark rather than reserving a guessed width for it.
       A fixed 300px reserve was fine for "PL BOOKINGS" and ran straight
       through "CHAMPIONSHIP BOOKINGS" — the note is the piece that must give
       way, since the mark is what identifies the card. */
    /* The 18+ / BeGambleAware line is drawn FIRST and never truncated; the
       explanatory note takes whatever room is left. Putting the note first
       and trimming the tail is what the earlier version did, and it cut
       "begambleaware.org" clean off every card that had a long note — the one
       piece of text on here that is not allowed to be the part that gives
       way. */
    x.font = '800 20px ' + DISP;
    var markW = x.measureText(th.mark).width;
    var fixed = '18+ · begambleaware.org';
    x.fillStyle = '#8b94a5'; x.font = '600 18px ' + BODY;
    x.fillText(fixed, P, h - 50);
    var used = x.measureText(fixed + ' · ').width;
    var room = w - 2 * P - markW - 24 - used;
    /* A NOTE THAT WILL NOT FIT GETS ITS OWN LINE rather than an ellipsis.
       The match card's "research, not a guarantee" was the half that fell
       off, which is the half that matters. It moves up a line, full width,
       a size smaller; only a note too long for that is trimmed. */
    x.fillStyle = '#a8b0be';
    if (note && x.measureText(note).width <= room) {
      x.fillText(note, P + used, h - 50);
    } else if (note) {
      x.font = '600 16px ' + BODY;
      x.fillText(fit(x, note, w - 2 * P), P, h - 78);
    }
    x.fillStyle = th.ink; x.font = '800 20px ' + DISP;
    x.textAlign = 'right'; x.fillText(th.mark, w - P, h - 50); x.textAlign = 'left';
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

  /* ---- faces and badges on the canvas ------------------------------------
   *
   * The one rule that matters here: `crossOrigin = 'anonymous'` IS WHAT MAKES
   * THIS SAFE, and it is not an optimisation. Draw a cross-origin image onto a
   * canvas without it and the canvas becomes TAINTED — every later toBlob()
   * throws SecurityError, so a single unlucky badge does not lose a badge, it
   * loses the whole card, and it does so in a way that looks like the export
   * button is broken. With the attribute set the browser refuses the image
   * unless the host sent Access-Control-Allow-Origin, and a refused image
   * fires `error` and is never drawn. So the canvas cannot be tainted, and the
   * worst case is the monogram this file drew before any of this existed.
   *
   * WHETHER THE HOSTS SEND THAT HEADER IS NOT KNOWN HERE — both are blocked
   * from the sandbox this was written in, so the fallback is not a nicety, it
   * is the branch that was actually tested. Nothing about the card depends on
   * a photograph arriving.
   *
   * AND IT NEVER BLOCKS. A share card that waited on a dead host would fail
   * exactly when someone wanted it (see the file header), so every load is
   * raced against a deadline and a slow image simply loses. Results are cached
   * for the session: the club card asks for the same twenty badges every time.
   */
  var IMG_MS = 2500;
  var imgCache = {};
  function loadImage(url) {
    if (!url) return Promise.resolve(null);
    if (imgCache[url]) return imgCache[url];
    var p = new Promise(function (res) {
      var done = false, img = new Image();
      var settle = function (v) { if (!done) { done = true; res(v); } };
      img.crossOrigin = 'anonymous';
      img.onload = function () { settle(img.naturalWidth ? img : null); };
      img.onerror = function () { settle(null); };
      setTimeout(function () { settle(null); }, IMG_MS);
      img.src = url;
    });
    imgCache[url] = p;
    return p;
  }

  /* Every image a spec asks for, resolved before a pixel is drawn — the draw
     itself stays synchronous, which is what keeps the layout arithmetic in one
     readable pass rather than scattered across callbacks. */
  function loadAll(urls) {
    var want = [];
    (urls || []).forEach(function (u) { if (u && want.indexOf(u) < 0) want.push(u); });
    return Promise.all(want.map(loadImage)).then(function (imgs) {
      var by = {};
      want.forEach(function (u, i) { by[u] = imgs[i]; });
      return by;
    });
  }

  /* A spec field naming ONE picture or a LADDER of them. Two of the three
     desks have a choice of feed for the same player — the official cutout the
     page prefers and the baked vendor portrait behind it — and each has gaps
     the other covers. A single URL would make the card pick one feed's gaps
     and draw initials over the picture the other feed has; a ladder tries them
     in order and only falls back to the monogram when every rung is empty.
     Cheap, because loadImage caches and races each URL anyway. */
  function urlsOf(v) { return v == null ? [] : (Array.isArray(v) ? v.filter(Boolean) : [v]); }
  function pickImg(pics, v) {
    var us = urlsOf(v);
    for (var i = 0; i < us.length; i++) if (pics[us[i]]) return pics[us[i]];
    return null;
  }

  /* A round portrait, or the initials in a coloured disc. The monogram is the
     SAME answer the page gives for the same player (assets/profile.js), which
     is the point: a card that drew a blank where the page draws initials would
     read as a card that failed to load rather than a face nobody has. */
  function initials(name) {
    /* today.html adds a player's mark to the name: "R. Bentancur (SUB)". */
    var parts = String(name || '').replace(/ \([A-Z]+\)$/, '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function hueOf(seed) {
    var s = String(seed || ''), h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }

  function face(x, img, name, seed, cx, cy, d) {
    var r = d / 2;
    x.save();
    x.beginPath(); x.arc(cx + r, cy + r, r, 0, Math.PI * 2); x.clip();
    if (img) {
      /* COVER, not fit. The feed's portraits are head-and-shoulders on a wide
         plate, and letterboxing one into a circle puts the face in the middle
         third with grey above and below it. */
      var s = Math.max(d / img.naturalWidth, d / img.naturalHeight);
      var iw = img.naturalWidth * s, ih = img.naturalHeight * s;
      x.drawImage(img, cx + (d - iw) / 2, cy + (d - ih) / 2, iw, ih);
    } else {
      x.fillStyle = 'hsl(' + hueOf(seed || name) + ' 45% 38%)';
      x.fillRect(cx, cy, d, d);
      x.fillStyle = '#ffffff';
      x.font = '800 ' + Math.round(d * 0.4) + 'px ' + BODY;
      x.textAlign = 'center';
      x.fillText(initials(name), cx + r, cy + r + d * 0.14);
      x.textAlign = 'left';
    }
    x.restore();
  }

  /* A club badge, or the code on the club's own colour — the same ladder the
     text badge() already walked, with one rung added on top. */
  function crestOn(x, img, short, palette, th, cx, cy, d) {
    if (!img) return badge(x, cx, cy + d / 2, short, palette, th, d, d);
    var s = Math.min(d / img.naturalWidth, d / img.naturalHeight);
    var iw = img.naturalWidth * s, ih = img.naturalHeight * s;
    /* CONTAIN for a badge, where cover is right for a face: a crest is a
       designed shape and cropping it is how a club's mark stops being its
       mark. */
    x.drawImage(img, cx + (d - iw) / 2, cy + (d - ih) / 2, iw, ih);
    return cx + d;
  }

  /* ---- the acca strip --------------------------------------------------- */
  /* Combined chance assumes the legs are independent, which is a research
     estimate rather than a price: two bookings in the SAME match are
     correlated (one flashpoint, two cards), and the note under every card
     says so. Cross-match legs are much closer to genuinely independent, which
     is why the combined and matchday cards can carry the same strip honestly. */
  function accaStrip(x, th, legs, y, heading, rightLabel) {
    /* ONE LEG PER PLAYER, and the cut to three AFTER that — the rule that
       stopped a calendar card printing "Lundstram + Cuenca + Lundstram", and
       the one that stopped it printing "not enough rated players for a combo"
       over eight rated fixtures.

       IT LIVES IN assets/accas.js NOW. It was here, and separately inline in
       index.html twice, and only this copy had the de-duplication — the other
       two were correct only because their inputs happened to hold one leg per
       player. The /accas page renders the same combos as HTML, which would
       have made a fourth copy. */
    var A = root.PLDAccas
      || (typeof require === 'function' ? require('./accas.js') : null);
    if (!A) throw new Error('share.js needs assets/accas.js loaded before it');
    var rows = A.comboRows(legs);
    x.fillStyle = '#8b94a5'; x.font = '700 16px ' + BODY;
    x.fillText(heading, P, y - 18);
    x.textAlign = 'right'; x.fillText(rightLabel, W - P, y - 18); x.textAlign = 'left';

    if (!rows.length) {
      x.fillStyle = '#586275'; x.font = '600 22px ' + BODY;
      x.fillText('Not enough rated players for a combo.', P, y + 34);
      return;
    }
    var rh = 110;
    rows.forEach(function (row, i) {
      var ry = y + i * rh, mid = ry + rh / 2;
      x.fillStyle = '#f6f4fb'; roundRect(x, P - 16, ry + 4, W - 2 * (P - 16), rh - 14, 14); x.fill();
      x.fillStyle = th.ink; roundRect(x, P, mid - 18, 104, 36, 9); x.fill();
      x.fillStyle = '#ffffff'; x.font = '800 18px ' + BODY;
      x.textAlign = 'center'; x.fillText(row.tag, P + 52, mid + 6); x.textAlign = 'left';

      x.fillStyle = '#0c1322';
      var names = nameLines(x, row.legs.map(function (l) { return l.name; }), ' + ', W - P - 430, '700', [26, 24, 22, 20, 18], DISP);
      names.forEach(function (t, n) { x.fillText(t, P + 124, mid - 2 - (names.length - 1 - n) * 24); });
      x.fillStyle = '#586275'; x.font = '600 18px ' + BODY;
      x.fillText(fit(x, row.legs.map(function (l) { return l.club; }).join(' · '),
                     W - P - 430), P + 124, mid + 24);

      var cp = row.legs.reduce(function (s, l) { return s * l.prob; }, 1);
      x.fillStyle = probHex(cp); x.font = '800 38px ' + DISP;
      x.textAlign = 'right'; x.fillText((cp * 100).toFixed(0) + '%', W - P, mid - 4);
      x.fillStyle = '#586275'; x.font = '600 18px ' + BODY;
      x.fillText('~' + (1 / cp).toFixed(1) + ' fair odds', W - P, mid + 24);
      x.textAlign = 'left';
    });
  }

  /* ---- one match -------------------------------------------------------- */
  /*
   * spec = {
   *   league, title, subtitle,
   *   refLine,                        e.g. "Referee: Tim Robinson · 4.86 c/g (×1.12)"
   *   heat, heatLabel, chips: [str],
   *   candidates: [{name, club, sub, prob}],
   *   markets: [{label, value}]       optional, drawn as a strip
   * }
   */
  function matchCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle, W, spec.lineup);

      var ry = 256;
      x.fillStyle = '#0c1322'; x.font = '700 22px ' + BODY;
      x.fillText(fit(x, spec.refLine || 'Referee: not yet appointed', W - 2 * P - 260), P, ry);

      if (spec.heat != null) {
        var chips = (spec.chips || []).filter(Boolean);
        var ht = spec.heat.toFixed(1) + ' ' + (spec.heatLabel || '')
               + (chips.length ? ' · ' + chips.join(' · ') : '');
        x.font = '800 22px ' + DISP;
        var hw = x.measureText(ht).width + 40;
        x.fillStyle = heatHex(spec.heat, spec.heatMid, spec.heatHot);
        roundRect(x, W - P - hw, ry - 28, hw, 38, 19); x.fill();
        x.fillStyle = '#fff'; x.textAlign = 'center';
        x.fillText(ht, W - P - hw / 2, ry - 1); x.textAlign = 'left';
      }

      var top = 322, cands = (spec.candidates || []).slice(0, 5);
      x.fillStyle = '#8b94a5'; x.font = '700 16px ' + BODY;
      x.fillText('MOST LIKELY BOOKED', P, top - 16);
      x.textAlign = 'right'; x.fillText('P(CARD)', W - P, top - 16); x.textAlign = 'left';

      var hasMk = !!(spec.markets && spec.markets.length);
      var listBottom = hasMk ? 780 : 958;
      if (!cands.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No rated players yet.', P, top + 40);
      }
      var rh = Math.min(122, (listBottom - top) / Math.max(1, cands.length));
      cands.forEach(function (cd, i) {
        var y = top + i * rh, mid = y + rh / 2;
        if (i % 2 === 0) {
          x.fillStyle = '#f4f6fa';
          roundRect(x, P - 16, y + 6, W - 2 * (P - 16), rh - 10, 14); x.fill();
        }
        x.fillStyle = i < 3 ? th.ink : '#c2c8d4'; x.font = '800 26px ' + DISP;
        x.textAlign = 'center'; x.fillText(String(i + 1), P + 14, mid + 8); x.textAlign = 'left';
        badge(x, P + 36, mid, cd.club, spec.palette, th, 52, 40);
        x.fillStyle = '#0c1322'; x.font = '700 30px ' + DISP;
        x.fillText(fit(x, cd.name, W - P - 470), P + 108, mid - 2);
        x.fillStyle = '#586275'; x.font = '600 18px ' + BODY;
        x.fillText(fit(x, cd.sub || '', W - P - 470), P + 108, mid + 24);
        var pc = probHex(cd.prob);
        x.fillStyle = pc; x.font = '800 40px ' + DISP;
        x.textAlign = 'right'; x.fillText((cd.prob * 100).toFixed(0) + '%', W - P, mid - 4);
        x.textAlign = 'left';
        var bw = 190, bx = W - P - bw, by = mid + 12;
        x.fillStyle = '#e3e7ee'; roundRect(x, bx, by, bw, 8, 4); x.fill();
        x.fillStyle = pc; roundRect(x, bx, by, bw * Math.min(1, cd.prob), 8, 4); x.fill();
      });

      /* The team card markets, when the desk has them. This is the strip the
         Championship and La Liga desks show under every fixture and the
         Premier League one does not — so it is optional rather than assumed. */
      if (hasMk) {
        var my = 838;
        x.fillStyle = '#8b94a5'; x.font = '700 16px ' + BODY;
        x.fillText('TEAM CARD MARKETS', P, my - 18);
        var cols = Math.min(3, spec.markets.length);
        var cw = (W - 2 * P) / cols;
        spec.markets.slice(0, 6).forEach(function (m, i) {
          var cx = P + (i % cols) * cw, cy = my + Math.floor(i / cols) * 74;
          x.fillStyle = '#f4f6fa'; roundRect(x, cx, cy, cw - 14, 62, 12); x.fill();
          x.fillStyle = '#586275'; x.font = '600 17px ' + BODY;
          x.fillText(fit(x, m.label, cw - 40), cx + 16, cy + 26);
          x.fillStyle = th.ink; x.font = '800 26px ' + DISP;
          x.fillText(m.value, cx + 16, cy + 52);
        });
      }

      var legs = cands.filter(function (c) { return c.prob > 0; }).slice(0, 3);
      accaStrip(x, th, legs, 1034, 'ACCA BUILDER · SAME MATCH', 'ALL BOOKED');
      footer(x, th, spec.note ||
        'Same-match combos assume independent bookings · research, not a guarantee');
      return toBlob(k.c);
    });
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
  function dataTime(meta) {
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

  /* The foot of every card that carries corners. meta = { resultsTo:
     'YYYY-MM-DD', madeAt: ISO time, note, and warning for a
     sentence on the line above it }. The 18+ line and the address have
     the last line to themselves, so neither can be cut. */
  function jointFooter(x, th, meta, w, h) {
    w = w || W; h = h || H;
    x.fillStyle = '#586275';
    [meta.warning, meta.note].filter(Boolean).forEach(function (n, i, all) {
      x.fillText(fitFont(x, n, w - 2 * P, '600', [24, 22, 20, 18], BODY), P, h - (i === all.length - 1 ? 102 : 130));
    });
    x.font = '600 24px ' + BODY;
    x.fillText(dataTime(meta), P, h - 70);
    x.fillStyle = '#0c1322'; x.font = '700 26px ' + BODY;
    x.fillText('18+ · begambleaware.org', P, h - 32);
    x.fillStyle = th.ink; x.font = '800 26px ' + DISP;
    x.textAlign = 'right'; x.fillText(SITE, w - P, h - 32); x.textAlign = 'left';
  }

  /* The older cards' foot. Given the results date and the time it was made, the
     same one the newer cards have. A nine-fold sends neither and keeps its own. */
  function eitherFooter(x, th, meta, note) {
    if (meta) jointFooter(x, th, { resultsTo: meta.resultsTo, madeAt: meta.madeAt, note: note });
    else footer(x, th, note);
  }

  /* The same foot for the cards the Premier League page draws itself. */
  function cardFoot(x, league, meta, note) { eitherFooter(x, theme(league), meta, note); }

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
      x.fillText(fitFont(x, label, room - vw - 16, '600', [26, 24, 22], BODY), in1, y);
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
   * what CornersCore.priceIn() gave for it or null, and ctx is what
   * deskMatchSpec takes plus
   *   resultsTo, madeAt   the data time (see jointFooter)
   *   cornersNote         why corners is null
   *   cardNote            a warning about this match, before the usual note
   *   risks               { SHORT: [{ name, prob, mark }] }, the players the
   *                       page lists, mark being OUT, DOUBT, SUB or null. A
   *                       page that sends none gets the likeliest three.
   */
  function jointMatchSpec(p, corners, ctx) {
    var base = deskMatchSpec(p, ctx), f = p.fx, m = p.m || {}, over = m.over || {}, r = p.ref || {};
    var name = function (short) { return ((ctx.clubBy && ctx.clubBy[short]) || {}).name || short; };
    var risks = function (short) {
      return ((ctx.risks && ctx.risks[short]) || base.candidates.filter(function (c) { return c.club === short; })).slice(0, 3);
    };
    var refName = r.name || (r.ref && r.ref.n), exp = (corners && corners.exp) || {};
    return {
      league: ctx.league, title: base.title, palette: ctx.palette, filename: base.filename,
      subtitle: [ctx.seasonLabel, f.r ? (ctx.roundWord || 'Matchday') + ' ' + f.r : null].filter(Boolean).join(' · '),
      when: (ctx.whenText && ctx.whenText(f.d)) || 'Time to be confirmed',
      lineup: ctx.pricedOffXI ? { on: true, text: 'Line-ups confirmed' + notListed(p) } : { on: false, text: 'Line-ups not confirmed' },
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
      meta: { resultsTo: ctx.resultsTo, madeAt: ctx.madeAt,  warning: ctx.cardNote || null, note: 'Research estimates, not a guarantee.' }
    };
  }

  /* The referee line, with the font it fits in left set. Too long at the
     smallest size, it loses the rate, then the end of the name, and never the
     note, which says whose record the match is priced on. */
  function refereeLine(x, r, max) {
    var sizes = [26, 24, 22, 20], whole = fitFont(x, r.name + r.rate + r.note, max, '600', sizes, BODY);
    if (whole === r.name + r.rate + r.note) return whole;
    var noRate = fitFont(x, r.name + r.note, max, '600', sizes, BODY);
    return noRate === r.name + r.note ? noRate : fit(x, r.name, max - x.measureText(r.note).width) + r.note;
  }

  /* Each word is on the card, so the colour is only an extra. */
  var MARK_INK = { OUT: '#b91c1c', DOUBT: '#92400e' };

  function jointMatchCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      var gap = 24, pw = (W - 2 * P - gap) / 2, right = P + pw + gap;
      brandBand(x, th, spec.title, spec.subtitle, W, null, [46, 42, 38, 34, 30, 27, 24]);

      x.font = '800 24px ' + BODY;
      var lw = x.measureText(spec.lineup.text).width + 40;
      x.fillStyle = spec.lineup.on ? '#15803d' : '#b45309';
      roundRect(x, W - P - lw, 234, lw, 46, 23); x.fill();
      x.fillStyle = '#ffffff'; x.textAlign = 'center';
      x.fillText(spec.lineup.text, W - P - lw / 2, 265); x.textAlign = 'left';
      x.fillStyle = '#0c1322';
      x.fillText(fitFont(x, spec.when, W - 2 * P - lw - 20, '800', [30, 27, 24], DISP), P, 266);
      x.fillStyle = '#334155';
      x.fillText(refereeLine(x, spec.ref, W - 2 * P), P, 312);

      var c = spec.cards, n = spec.corners;
      jointPanel(x, { title: 'CARDS', ink: th.ink, total: c.total, home: c.home, away: c.away, rows: c.rows },
                 spec.sides, P, 340, pw, 480);
      jointPanel(x, { title: 'CORNERS', ink: CORNERS_INK, total: n.total, home: n.home, away: n.away, rows: n.rows, note: n.note },
                 spec.sides, right, 340, pw, 480);

      x.fillStyle = '#0c1322'; x.font = '800 30px ' + DISP;
      x.fillText('Most likely to be booked', P, 872);
      spec.sides.forEach(function (s, i) {
        var box = i ? right : P, left = box + 24, room = pw - 48;
        /* Outlined, not filled: the amber chance needs white behind it. */
        x.strokeStyle = '#d5dae3'; x.lineWidth = 2;
        roundRect(x, box + 1, 892, pw - 2, 298, 16); x.stroke();
        badge(x, left, 934, s.short, spec.palette, th, 72, 44);
        x.fillStyle = '#0c1322';
        x.fillText(fitFont(x, s.name, room - 88, '700', [26, 24, 22], BODY), left + 88, 943);
        if (!s.risks.length) {
          x.fillStyle = '#586275'; x.font = '600 26px ' + BODY;
          x.fillText('No rated players.', left, 1010);
        }
        s.risks.forEach(function (r, j) {
          var y = 1010 + j * 72, value = chance(r.prob);
          x.fillStyle = '#e3e7ee'; x.fillRect(left, y - 46, room, 2);
          x.font = '800 40px ' + DISP;
          var vw = x.measureText(value).width;
          x.fillStyle = probHex(r.prob); x.textAlign = 'right';
          x.fillText(value, left + room, y + 4); x.textAlign = 'left';
          x.fillStyle = '#0c1322';
          x.fillText(fitFont(x, r.name, room - vw - 20, '700', [30, 27, 24], BODY), left, r.mark ? y - 13 : y);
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
   *   league, title, subtitle, note, palette, filename,
   *   home / away: { short, name, img, panels: [{label, unit, rows: [{n, v, ph}]}] },
   *   ref:   { line, stats: [{label, value}] },
   *   match: { expected, heatLabel, cells: [{label, value, tone}] },
   *   h2h:   { label, rows: [{left, right}] },
   *   trends:{ label, rows: [{label, home: [true|false|null], away: [...]}] },
   *   basis: 'a line saying what the numbers are drawn from'
   * }
   *
   * `side.img` is the club badge and `row.ph` a player portrait. Both are
   * OPTIONAL and both degrade to the mark the page itself draws when the
   * picture is missing — the club's code on its own colour, the player's
   * initials in a disc — because these two feeds have real gaps (a promoted
   * club with no baked crest, a player the photo feed has no portrait for)
   * and a hole where a face should be reads as a broken card.
   */
  var SW = 1600, SH = 1000;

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

  function panelStack(x, th, side, cx, cy, cw, palette, avail, pics) {
    pics = pics || {};
    var col = clubColour(side.short, palette, th);
    x.fillStyle = col; roundRect(x, cx, cy, cw, 62, 14); x.fill();

    /* THE BADGE SITS IN THE COLOUR BAR, not above it. The bar is already the
       club's own colour, so a crest anywhere else would name the club twice in
       two places; here the two say it once. The name then centres in what the
       badge leaves rather than in the whole bar, so a long one ("WOLVERHAMPTON
       WANDERERS") shrinks toward the middle of its own space instead of
       sliding under the crest. */
    var bd = 46, nx = cx, nw = cw, bx = cx + 10, by = cy + (62 - 46) / 2;
    var badgeImg = pickImg(pics, side.img);
    if (badgeImg) {
      crestOn(x, badgeImg, side.short || '', palette, th, bx, by, bd);
    } else {
      /* NOT crestOn's usual fallback here. That one draws the club's code on
         the club's own colour, which is right everywhere else on this canvas
         and invisible in this one place: the bar behind it is already that
         colour, so Swansea's chip came out black on black. A tinted plate in
         the bar's own ink reads against any club colour, light or dark. */
      x.save();
      x.globalAlpha = 0.2; x.fillStyle = textOn(col);
      roundRect(x, bx, by, bd, bd, 10); x.fill();
      x.restore();
      x.fillStyle = textOn(col); x.font = '800 15px ' + DISP;
      x.textAlign = 'center';
      x.fillText(fit(x, side.short || '', bd - 6), bx + bd / 2, by + bd / 2 + 5);
      x.textAlign = 'left';
    }
    nx = cx + 10 + bd; nw = cw - (10 + bd) - 12;

    x.fillStyle = textOn(col);
    x.textAlign = 'center';
    /* THE CLUB'S LEAGUE RANK rides under its name when the desk has one —
       "2.53 cards a game at home · 14th". A rate alone asks the reader to
       know the league; the rank says whether it is a lot. */
    var nm = fitFont(x, (side.name || side.short || '').toUpperCase(), nw - 16,
                     '800', side.rank ? [26, 24, 22, 20] : [30, 27, 24, 21], DISP);
    x.fillText(nm, nx + nw / 2, cy + (side.rank ? 33 : 42));
    if (side.rank) {
      x.globalAlpha = 0.86; x.font = '600 14px ' + BODY;
      x.fillText(fit(x, side.rank, nw - 16), nx + nw / 2, cy + 53);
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
      /* THE FACE IS SIZED OFF THE ROW, and dropped entirely when the row is
         too short to hold one. Four panels of five in a 450px column give
         rows around 21px, so the portrait comes out a shade taller than the
         name beside it — which is what a compact list wants. The floor is
         there for the other direction: a panel squeezed by a taller header
         reaches a size where a face is a smudge, and a smudge beside a name
         is worse than the name alone. */
      var fd = Math.min(24, Math.floor(rh) - 2);
      var withFace = fd >= 14 && rows.some(function (r) { return r.ph; });
      rows.forEach(function (r, j) {
        var ry = py + 32 + j * rh + rh - 8;
        var tx = cx + 14;
        x.fillStyle = '#c2c8d4'; x.font = '700 15px ' + DISP;
        x.fillText(String(j + 1) + '.', tx, ry);
        tx += 26;
        if (withFace) {
          face(x, pickImg(pics, r.ph), r.n, r.c || side.short,
               tx, ry - fd + Math.round(fd * 0.22), fd);
          tx += fd + 8;
        }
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
        x.fillStyle = '#0c1322'; x.font = '600 19px ' + BODY;
        x.fillText(fit(x, r.n, cx + cw - 74 - dotsW - tx), tx, ry);
        x.fillStyle = th.ink; x.font = '800 19px ' + DISP;
        x.textAlign = 'right'; x.fillText(String(r.v), cx + cw - 14, ry);
        x.textAlign = 'left';
      });
    });
  }

  function statSheetCard(spec) {
    /* Every picture the sheet asks for, gathered before a pixel is drawn — the
       two badges and one portrait per ranked row. loadImage races each one
       against a deadline and caches per session, so a slow feed costs the card
       its faces rather than its render. */
    var wanted = [];
    ['home', 'away'].forEach(function (key) {
      var side = spec[key] || {};
      urlsOf(side.img).forEach(function (u) { wanted.push(u); });
      (side.panels || []).forEach(function (pn) {
        (pn.rows || []).forEach(function (r) {
          if (r) urlsOf(r.ph).forEach(function (u) { wanted.push(u); });
        });
      });
    });
    return Promise.all([ready(), loadAll(wanted)]).then(function (got) {
      var pics = got[1];
      var th = theme(spec.league), k = canvas(SW, SH), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle, SW);

      var P2 = 40, gap = 20, sideW = 450;
      var centreX = P2 + sideW + gap;
      var centreW = SW - 2 * P2 - 2 * sideW - 2 * gap;
      var top = 232, bottom = SH - 96;

      panelStack(x, th, spec.home || {}, P2, top, sideW, spec.palette, bottom, pics);
      panelStack(x, th, spec.away || {}, SW - P2 - sideW, top, sideW, spec.palette, bottom, pics);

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
      x.fillStyle = '#ffffff'; x.font = '800 30px ' + DISP;
      x.fillText(fit(x, rf.line || 'Not yet appointed', centreW - 28), centreX + centreW / 2, cy + 64);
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
        x.fillStyle = 'rgba(255,255,255,.55)'; x.font = '600 12px ' + BODY;
        x.fillText(fit(x, st.label.toUpperCase(), rw - 8), sx, cy + 124);
      });
      /* THIS SEASON NEXT TO LAST. The four figures above are last season's
         full record; an official who has changed shows up only here. */
      if (seasons.length) {
        x.fillStyle = 'rgba(255,255,255,.12)';
        x.fillRect(centreX + 20, cy + 138, centreW - 40, 1);
        var sl = seasons.map(function (z) {
          return z.label + ': ' + Number(z.ypg).toFixed(2) + ' yellows a game ('
            + z.n + (z.n === 1 ? ' game' : ' games') + ')';
        }).join('   ·   ');
        x.fillStyle = 'rgba(255,255,255,.82)'; x.font = '600 14px ' + BODY;
        x.fillText(fit(x, sl, centreW - 28), centreX + centreW / 2, cy + 156);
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
      x.fillText(m.expected != null ? Number(m.expected).toFixed(1) : '—',
                 centreX + centreW / 2, midY + efs * 0.48);
      var cells = (m.cells || []).slice(0, 4), cwid = centreW / Math.max(1, cells.length);
      /* Pinned to the BOTTOM of the box, not to a fixed offset from its top —
         otherwise they stay up by the big number and float in a tall box. */
      var cellY = cy + mh - 28;
      cells.forEach(function (cl, i) {
        var sx = centreX + i * cwid + cwid / 2;
        x.fillStyle = '#0c1322'; x.font = '800 22px ' + DISP;
        x.fillText(String(cl.value), sx, cellY);
        x.fillStyle = '#8b94a5'; x.font = '600 13px ' + BODY;
        x.fillText(fit(x, cl.label.toUpperCase(), cwid - 10), sx, cellY + 18);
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
            x.fillText(fit(x, (side.short || '').toUpperCase(), halfW - 8),
                       pair[1] + halfW / 2, cy + 52);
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
          var lab = fit(x, String(row.label || '').toUpperCase(), labW);
          [['home', centreX + 12], ['away', centreX + 24 + halfW]]
            .forEach(function (pair) {
              x.textAlign = 'left';
              x.fillStyle = '#586275'; x.font = '600 12px ' + BODY;
              x.fillText(lab, pair[1] + 4, ry + 18);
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
          x.fillStyle = '#586275'; x.font = '600 18px ' + BODY;
          x.fillText(fit(x, r.left, centreW - 120), centreX + 16, ry);
          x.fillStyle = '#0c1322'; x.font = '800 18px ' + DISP;
          x.textAlign = 'right'; x.fillText(String(r.right), centreX + centreW - 16, ry);
          x.textAlign = 'left';
        });
      }

      /* WHAT THE NUMBERS ARE DRAWN FROM, on the card. The reference layouts
         carry it along the bottom — "ALL DATA FROM 2026-27 DOMESTIC SEASON" —
         and they are right to: a card outlives the page it came from, and a
         rate with no stated season is a rate a reader cannot check or date. */
      footer(x, th, spec.basis
        ? spec.basis + ' · research, not a guarantee'
        : (spec.note
           || 'Every figure is this desk’s own model · research, not a guarantee'),
        SW, SH);
      return toBlob(k.c);
    });
  }

  /* ---- one round -------------------------------------------------------- */
  /*
   * spec = {
   *   league, title, subtitle,
   *   fixtures: [{home, away, heat, heatLabel, chips, top:{name, prob}, tag}],
   *   legs: [{name, club, sub, prob}]      one per fixture, for the acca strip
   * }
   * `tag` is drawn as a small league flag — used only by the combined card,
   * where a row's league is not implied by the header.
   */
  /* ---- a ranked leaderboard, one to many panels ------------------------- */
  /*
   * spec = {
   *   league, title, subtitle, note,
   *   panels: [{ title, sub, code, rows: [{n, c, v}] }]
   * }
   *
   * ONE BUILDER FOR ALL THREE SECTIONS on /booked — the divisions, the last
   * five rounds, and every club. They differ only in how many panels there
   * are and what is in them, and a second builder is how the club card would
   * come to count a second yellow differently from the league card beside it.
   *
   * THE CANVAS FOLLOWS THE PANEL COUNT rather than the other way round. Three
   * panels of ten fit the portrait card every other share here uses; twenty-four
   * panels of five do not, at any font a phone can read. So a card with more
   * than four panels is drawn landscape on a grid, and the caller does not
   * choose — the shape of the data does. A fixed portrait card would have
   * produced twenty-four unreadable columns, and a fixed landscape one would
   * have made the three-division card mostly white.
   */
  function rankCard(spec) {
    var panels0 = (spec.panels || []).filter(function (p) { return p && p.rows; });
    var wanted = [];
    panels0.forEach(function (p) {
      if (p.img) wanted.push(p.img);
      (p.rows || []).forEach(function (r) {
        if (r.ph) wanted.push(r.ph);
        if (r.img) wanted.push(r.img);
      });
    });
    return Promise.all([ready(), loadAll(wanted)]).then(function (got) {
      var pics = got[1];
      var panels = panels0;
      var many = panels.length > 4;
      var w = many ? SW : W, pad = many ? 40 : P;
      /* 240 EITHER WAY. The landscape grid started at 210 and the subtitle
         brandBand draws at ~203 was overlapped by the first row of panels —
         the band is the same height on both canvases, so the content must
         start at the same place on both. */
      var top = 240, gap = many ? 14 : 18;
      /* The caller may fix the column count, and the last-five card does:
         its rows carry a cell per round and need the width, so three leagues
         are stacked rather than set side by side. Everything else lets the
         panel count decide. */
      var cols = spec.cols ? Math.max(1, spec.cols)
               : many ? Math.min(6, Math.ceil(Math.sqrt(panels.length * 1.6)))
                      : Math.max(1, panels.length);
      var rowsOf = Math.ceil(panels.length / cols) || 1;
      var cw = (w - 2 * pad - gap * (cols - 1)) / cols;

      /* THE CANVAS IS SIZED TO THE CONTENT, not the content to the canvas.
         Ten names in a panel a thousand pixels tall is the same defect the
         stat sheet's middle column had — a card that reads as though it
         failed to finish. Every other share here is a fixed portrait because
         its content is fixed; this one holds anywhere from five rows to
         twenty-four panels of five, so the height follows. */
      var rh = many ? 26 : 34;
      var limit = spec.limit || 10;
      var deepest = panels.reduce(function (m, p) {
        return Math.max(m, Math.min(p.rows.length, limit) || 1);
      }, 1);
      var headH = panels.some(function (p) { return p.sub; }) ? (many ? 52 : 58) : 44;
      var ch = headH + deepest * rh + 12;
      var footH = many ? 84 : 108;
      var h = Math.round(top + rowsOf * ch + gap * (rowsOf - 1) + footH);

      var th = theme(spec.league), k = canvas(w, h), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle, w);

      panels.forEach(function (p, i) {
        var cx = pad + (i % cols) * (cw + gap);
        var cy = top + Math.floor(i / cols) * (ch + gap);
        x.fillStyle = '#f4f6fa'; roundRect(x, cx, cy, cw, ch, 14); x.fill();

        var hy = cy + 26;
        if (p.code) {
          var after = leagueChip(x, cx + 12, hy - 2, p.code);
          x.fillStyle = '#0c1322'; x.font = '800 17px ' + DISP;
          x.fillText(fit(x, p.title || '', cx + cw - 12 - after), after + 4, hy + 6);
        } else {
          /* The club card's panels are clubs, so the badge belongs in the
             heading — it is the only thing that names the club besides the
             text, and twenty-four text headings read as a spreadsheet. */
          var tx = cx + 12;
          if (p.img || p.short) {
            var bd = many ? 22 : 26;
            crestOn(x, p.img ? pics[p.img] : null, p.short || '',
                    spec.palette, th, tx, hy - bd + 4, bd);
            tx += bd + 8;
          }
          x.fillStyle = '#0c1322'; x.font = '800 ' + (many ? 16 : 19) + 'px ' + DISP;
          x.fillText(fit(x, p.title || '', cx + cw - 12 - tx), tx, hy + 4);
        }
        if (p.sub) {
          x.fillStyle = '#8b94a5'; x.font = '600 12px ' + BODY;
          x.fillText(fit(x, p.sub, cw - 24), cx + 12, hy + (p.code ? 24 : 22));
        }

        var listTop = cy + headH;
        var rows = p.rows.slice(0, limit);
        if (!rows.length) {
          x.fillStyle = '#8b94a5'; x.font = '600 13px ' + BODY;
          x.fillText('Nobody booked yet', cx + 12, listTop + 16);
          return;
        }
        var fs = many ? 14 : 17;
        /* WHICH ROUNDS, not just how many. A leaderboard says a man has two
           cards; the cells say he was booked in the last round and the one
           before, which is the shape of a run rather than a total. Drawn only
           when the caller supplies them, and reserved for BEFORE the name is
           fitted so a long name is truncated rather than drawn over them. */
        var cellW = 30, cellGap = 5;
        var cellsW = p.cells && p.cells.length
          ? p.cells.length * cellW + (p.cells.length - 1) * cellGap + 14 : 0;
        if (p.cells && p.cells.length) {
          x.fillStyle = '#8b94a5'; x.font = '600 11px ' + BODY;
          x.textAlign = 'center';
          p.cells.forEach(function (label, ci) {
            x.fillText(String(label),
              cx + cw - 12 - cellsW + 14 + ci * (cellW + cellGap) + cellW / 2,
              listTop - 8);
          });
          x.textAlign = 'left';
        }
        rows.forEach(function (r, j) {
          var ry = listTop + j * rh + rh - 9;
          x.fillStyle = '#b6bdca'; x.font = '700 ' + (fs - 3) + 'px ' + BODY;
          x.fillText(String(j + 1), cx + 12, ry);
          /* The value is drawn first, at the right edge, and the name fitted
             to what is left — so a long name is truncated and a card is never
             printed with its numbers overlapped by them. */
          x.textAlign = 'right';
          x.fillStyle = '#0c1322'; x.font = '800 ' + fs + 'px ' + DISP;
          x.fillText(String(r.v), cx + cw - 12, ry);
          var vw = x.measureText(String(r.v)).width;
          x.textAlign = 'left';
          if (r.cells) {
            r.cells.forEach(function (n, ci) {
              var bx = cx + cw - 12 - vw - 10 - cellsW + 14 + ci * (cellW + cellGap);
              var by = ry - rh + 10, bh = rh - 8;
              if (n > 0) {
                x.fillStyle = n > 1 ? '#b91c1c' : '#f2c200';
                roundRect(x, bx, by, cellW, bh, 6); x.fill();
                x.fillStyle = n > 1 ? '#fff' : '#3a2f00';
                x.font = '800 ' + (fs - 3) + 'px ' + DISP;
                x.textAlign = 'center';
                x.fillText(String(n), bx + cellW / 2, by + bh - 5);
                x.textAlign = 'left';
              } else {
                /* An empty round is drawn, not skipped: five cells always,
                   so the columns line up down the panel and a gap reads as a
                   match he got through rather than a missing round. */
                x.fillStyle = '#e6e9ef';
                roundRect(x, bx, by, cellW, bh, 6); x.fill();
              }
            });
          }
          /* THE FACE, between the rank and the name. Sized off the row so the
             portrait card's 34px rows and the landscape grid's 26px ones both
             hold one without crowding the text. */
          var nameX = cx + 12 + (fs > 15 ? 24 : 20);
          var fd = Math.min(rh - 8, many ? 20 : 26);
          face(x, r.ph ? pics[r.ph] : null, r.n, r.c, nameX, ry - fd + 4, fd);
          nameX += fd + 8;
          x.fillStyle = '#0c1322'; x.font = '700 ' + fs + 'px ' + BODY;
          var label = r.c ? r.n + '  ' + r.c : r.n;
          x.fillText(fit(x, label, cx + cw - 12 - vw - 10 - cellsW - 10 - nameX),
                     nameX, ry);
        });
      });

      footer(x, th, spec.note || 'Cards shown \u00b7 a second yellow counts once',
             w, h);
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
        { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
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
      meta: {
        resultsTo: meta.resultsTo, madeAt: meta.madeAt, note: 'Research estimates, not a guarantee.',
        warning: any(function (r) { return r.state === 'live'; }) ? 'Kicked off: these numbers do not use the live match.' : null
      }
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
      lines[i].forEach(function (t) { y += size; x.fillText(fitFont(x, t, wide, '700', [size, 28, 26, 24], BODY), P, y); y += Math.round(size * 0.1); });
      x.fillStyle = '#586275';
      y += Math.round(small * 1.2);
      x.fillText(fitFont(x, r.when, wide, '600', [small, 24, 22, 20], BODY), P, y);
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
      var top = 304, n = spec.rows.length, cw = n > 4 ? 144 : 190, gap = 16, quiet = n > 0 && n < 4;
      /* Ten rows fill the card. Fewer get taller rows and larger type. */
      var rh = Math.min(230, (1186 - under.length * 30 - top) / Math.max(1, n));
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
        rh = (1180 - under.length * 30 - top) / n;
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
        x.fillText(fitFont(x, r.teams, room, '700', [size, 23, 22, 21, 20], BODY), P, mid - px(3));
        x.fillStyle = '#586275';
        x.fillText(fitFont(x, r.when, room, '600', [small, 21, 20], BODY), P, mid + px(26));
        x.textAlign = 'center';
        cols.forEach(function (c) {
          x.fillStyle = r[c.key] === NONE ? '#586275' : c.ink; x.font = '800 ' + px(42) + 'px ' + DISP;
          x.fillText(r[c.key], c.x + cw / 2, mid + px(15));
        });
        x.textAlign = 'left';
      });

      under.forEach(function (t, i) {
        x.fillStyle = spec.count && !i ? '#0c1322' : '#586275';
        x.fillText(fitFont(x, t, W - 2 * P, spec.count && !i ? '800' : '600', [24, 22, 20], BODY), P, top + n * rh + 30 + i * 30);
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
   * rows = [{ ref, league, home, away, time }], in the page's order. meta =
   * { key: 'YYYY-MM-DD', madeAt } and resultsTo, a date or a function given the
   * league codes on the card. Null when there is no card to draw. */
  function dayRefsSpec(rows, meta, C) {
    var got = C && C.dayReferees ? C.dayReferees(rows) : null;
    if (!got) return null;
    var averages = {};
    var row = function (r) {
      averages[r.league] = r.average;
      return {
        name: refDisplay(r.name || r.ref.n, r.league), fixture: r.home + ' v ' + r.away,
        when: (!r.time || r.time === 'TBC' ? 'Time to be confirmed' : r.time) + ' \u00b7 ' + r.ref.matches + ' matches this season',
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
      league: 'ALL', title: 'Refs to Watch',
      subtitle: (isNaN(day) ? String(meta.key) : day.toLocaleDateString('en-GB',
        { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(',', ''))
        + ' \u00b7 each against their league\u2019s average',
      groups: groups,
      notes: [
        /* Two sentences: on one line if they fit, or a line each. */
        ['League averages: ' + codes.map(function (c, i) {
          return (LEAGUE_NAME[c] || c) + ' ' + averages[c].toFixed(2) + (i ? '' : ' yellows a game');
        }).join(', ') + '.', 'Five matches or more only.'],
        'Past yellows, not a forecast. Our test found a referee\u2019s record barely predicts bookings.'
      ],
      meta: { resultsTo: typeof meta.resultsTo === 'function' ? meta.resultsTo(codes) : meta.resultsTo, madeAt: meta.madeAt },
      filename: 'flag-and-card-refs-' + slug(meta.key) + '.png'
    };
  }

  function dayRefsCard(spec) {
    return ready().then(function () {
      var th = theme('ALL'), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle, W, null, [46, 42, 38, 34]);
      var groups = spec.groups.filter(function (g) { return g.rows.length; });
      var n = groups.reduce(function (t, g) { return t + g.rows.length; }, 0);
      x.font = '600 22px ' + BODY;
      /* Wrapped, never cut: four leagues' averages do not fit on one line. */
      var fits = function (t) { return x.measureText(t).width <= W - 2 * P; };
      var notes = spec.notes.reduce(function (all, t) {
        return all.concat(Array.isArray(t) && fits(t.join(' ')) ? t.join(' ') : t);
      }, []).reduce(function (all, t) { return all.concat(wrapLines(x, t, W - 2 * P)); }, []);
      var top = 236, foot = 1186 - notes.length * 30, head = 62, gap = 22;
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
          x.fillText(fitFont(x, r.name, 520, '700', [34, 30, 27, 24], BODY), P, mid - 16);
          x.fillStyle = '#586275';
          x.fillText(fitFont(x, r.fixture, 560, '600', [24, 22, 20], BODY), P, mid + 15);
          x.fillText(fitFont(x, r.when, 560, '600', [21, 20], BODY), P, mid + 43);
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

  /* ---- the league cheat sheet --------------------------------------------
   * One league's next round on a tall picture, for a phone screen. Every corner
   * figure comes from CornersCore.shareCard and every card figure from the page
   * that asked, so nothing is worked out here.
   *
   * L is the league's corner data, cardsById[match id] = { cards, time, state,
   * referee }, and ctx = { roundWord, total, resultsTo, madeAt, palette }. */
  var CS_H = 1920;

  function cheatSheetSpec(L, card, cardsById, ctx) {
    var club = function (c) { return (L.clubs[c] && L.clubs[c].name) || c; };
    var img = function (c) { return (L.clubs[c] && L.clubs[c].img) || null; };
    var day = function (d) {
      return new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: UK });
    };
    var fixtures = card.fixtures, dates = fixtures.map(function (f) { return f.fx.d; }).sort();
    var first = day(dates[0]), last = day(dates[dates.length - 1]), round = fixtures[0].fx.r;
    var oneRound = round != null && fixtures.every(function (f) { return f.fx.r === round; });
    var rows = fixtures.map(function (f) {
      var c = cardsById[f.fx.id] || {};
      var side = function (code, avg) {
        return { code: code, name: club(code), img: img(code), won: one(avg.won), conceded: one(avg.conceded) };
      };
      return {
        home: side(f.fx.h, f.home), away: side(f.fx.a, f.away), state: c.state || null,
        line: [day(f.fx.d), c.time || 'TBC', c.state === 'finished' ? 'Finished' : c.state === 'live' ? 'Kicked off' : null,
          c.referee ? 'Referee: ' + c.referee : 'Referee not named'].filter(Boolean).join(' \u00b7 '),
        /* No card number for a finished match, as on the matchday card. */
        cards: c.state === 'finished' || c.cards == null ? NONE : n1Text(c.cards),
        corners: one(f.exp.total)
      };
    });
    var leaders = function (list, key) { return list.map(function (c) { return { name: club(c.code), value: one(c[key]) }; }); };
    var share = function (v) { return Math.round(v * 100) + '%'; };
    return {
      league: L.code, palette: ctx.palette || {},
      title: L.name + ' cheat sheet',
      subtitle: [oneRound ? (ctx.roundWord || 'Matchday') + ' ' + round : null,
        first === last ? first : first + ' to ' + last, 'UK time'].filter(Boolean).join(' \u00b7 '),
      tiles: [
        { value: one(card.average), label: 'Corners a game', sub: card.games + ' games' },
        { value: share(card.over95), label: 'Games over 9.5', sub: share(card.over105) + ' over 10.5' },
        { value: one(card.won[0].won), label: club(card.won[0].code), sub: 'most won a game' },
        { value: one(card.conceded[0].conceded), label: club(card.conceded[0].code), sub: 'most conceded' }
      ],
      rows: rows,
      count: ctx.total > rows.length ? rows.length + ' of ' + ctx.total + ' matches' : null,
      notes: [
        rows.some(function (r) { return r.cards === NONE && r.state !== 'finished'; }) ? 'A dash under cards means there is no number for that match.' : null,
        rows.some(function (r) { return r.state === 'finished'; }) ? 'Finished matches: no card number.' : null
      ].filter(Boolean),
      won: leaders(card.won, 'won'), conceded: leaders(card.conceded, 'conceded'),
      runs: card.runs.map(function (r) { return { name: club(r.code), text: r.text, n: r.n + ' in a row' }; }),
      meta: {
        resultsTo: ctx.resultsTo, madeAt: ctx.madeAt, note: 'Research estimates, not a guarantee.',
        warning: rows.some(function (r) { return r.state === 'live'; }) ? 'Kicked off: these numbers do not use the live match.' : null
      },
      filename: 'flag-and-card-' + slug(L.name) + '-cheat-sheet-' + new Date(dates[0]).toLocaleDateString('en-CA', { timeZone: UK }) + '.png'
    };
  }

  function cheatSheetCard(spec) {
    var rows = spec.rows, sides = rows.reduce(function (a, r) { return a.concat(r.home, r.away); }, []);
    return Promise.all([ready(), loadAll(sides.map(function (s) { return s.img; }))]).then(function (got) {
      var pics = got[1], th = theme(spec.league), k = canvas(W, CS_H), x = k.x, wide = W - 2 * P;
      var text = function (t, left, y, font, ink, align) {
        x.font = font; x.fillStyle = ink; x.textAlign = align || 'left'; x.fillText(t, left, y); x.textAlign = 'left';
      };
      var fitted = function (t, left, y, max, weight, sizes, family, ink) {
        x.fillStyle = ink; x.fillText(fitFont(x, t, max, weight, sizes, family), left, y);
      };
      var INK = '#0c1322', DIM = '#586275';
      brandBand(x, th, spec.title, spec.subtitle, W, null, [46, 42, 38]);

      /* Four figures for the league. */
      var tw = (wide - 36) / 4;
      spec.tiles.forEach(function (t, i) {
        var left = P + i * (tw + 12);
        x.fillStyle = '#f4f6fa'; roundRect(x, left, 234, tw, 112, 14); x.fill();
        text(t.value, left + 14, 276, '800 38px ' + DISP, CORNERS_INK);
        fitted(t.label, left + 14, 306, tw - 24, '700', [22, 21, 20], BODY, INK);
        fitted(t.sub, left + 14, 332, tw - 24, '600', [20], BODY, DIM);
      });

      /* From the foot of the picture up, so the matches get what is left. */
      var few = rows.length > 8 ? 3 : 5, runs = spec.runs.slice(0, rows.length > 8 ? 3 : 4);
      var y = CS_H - (spec.meta.warning ? 168 : 142);
      var runsTop = runs.length ? y - 40 - runs.length * 34 : y;
      var listTop = (runs.length ? runsTop - 26 : runsTop) - 40 - few * 34;
      x.font = '600 20px ' + BODY;
      var notes = ['Cards and corners: expected totals. Won and conceded: corners a game this season, at home for the home side and away for the away side.']
        .concat(spec.notes).reduce(function (a, n) { return a.concat(wrapLines(x, n, wide)); }, []);
      var notesTop = listTop - 30 - notes.length * 26;

      /* Every match, most corners first. */
      var top = 432, rh = Math.min(240, (notesTop - 8 - top) / rows.length);
      var s = Math.floor(Math.min(44, (rh - 34) / 2.4)), lh = s * 1.2, small = rh > 120 ? 24 : 20;
      var col = { won: 640, conc: 722, cards: 828, corners: 952 };
      text('Most expected corners first', P, spec.count ? 390 : 412, '700 22px ' + BODY, INK);
      if (spec.count) text(spec.count, P, 418, '600 20px ' + BODY, DIM);
      text('WON', col.won, 412, '700 20px ' + BODY, DIM, 'center');
      text('CONC.', col.conc, 412, '700 20px ' + BODY, DIM, 'center');
      [{ t: 'CARDS', at: col.cards, w: 112, ink: th.ink }, { t: 'CORNERS', at: col.corners, w: 128, ink: CORNERS_INK }].forEach(function (c) {
        x.fillStyle = '#f4f6fa'; x.fillRect(c.at - c.w / 2, 400, c.w, top - 400 + rh * rows.length);
        x.fillStyle = c.ink; roundRect(x, c.at - c.w / 2, 372, c.w, 48, 12); x.fill();
        x.fillRect(c.at - c.w / 2, 400, c.w, 20);
        text(c.t, c.at, 404, '800 22px ' + DISP, '#ffffff', 'center');
      });
      rows.forEach(function (r, i) {
        var at = top + i * rh, base = at + (rh - 2 * lh - small - 8) / 2 + s;
        if (i) { x.fillStyle = '#d5dae3'; x.fillRect(P, at, wide, 2); }
        [r.home, r.away].forEach(function (t, j) {
          var b = base + j * lh, d = Math.round(s * 1.1);
          crestOn(x, t.img ? pics[t.img] : null, t.code, spec.palette, th, P, b - s * 0.36 - d / 2, d);
          fitted(t.name, P + d + 12, b, col.won - 40 - P - d - 12, '700', [s, s - 2, s - 4, 22, 20], BODY, INK);
          text(t.won, col.won, b, '700 ' + (s - 2) + 'px ' + BODY, INK, 'center');
          text(t.conceded, col.conc, b, '700 ' + (s - 2) + 'px ' + BODY, INK, 'center');
        });
        fitted(r.line, P, base + lh + small + 8, col.cards - 64 - P, '600', [small, 22, 20], BODY, DIM);
        var big = Math.round(Math.min(54, s * 1.5)), mid = at + rh / 2 + big * 0.35;
        text(r.cards, col.cards, mid, '800 ' + big + 'px ' + DISP, r.cards === NONE ? DIM : th.ink, 'center');
        text(r.corners, col.corners, mid, '800 ' + big + 'px ' + DISP, r.corners === NONE ? DIM : CORNERS_INK, 'center');
      });
      notes.forEach(function (n, i) { text(n, P, notesTop + 22 + i * 26, '600 20px ' + BODY, DIM); });

      /* The league's leaders, then runs among the clubs above. */
      var half = (wide - 40) / 2;
      [['MOST WON', spec.won], ['MOST CONCEDED', spec.conceded]].forEach(function (l, i) {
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
      jointFooter(x, th, spec.meta, W, CS_H);
      return toBlob(k.c);
    });
  }

  function roundCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);

      var top = 272, rows = (spec.fixtures || []).slice(0, 8);
      x.fillStyle = '#8b94a5'; x.font = '700 16px ' + BODY;
      x.fillText('FIXTURE', P + 92, top - 16);
      x.fillText('TOP RISK', P + 430, top - 16);
      x.textAlign = 'right'; x.fillText('HEAT', W - P, top - 16); x.textAlign = 'left';

      if (!rows.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No fixtures to show.', P, top + 40);
      }
      var rh = Math.min(92, (968 - top) / Math.max(1, rows.length));
      rows.forEach(function (f, i) {
        var y = top + i * rh, mid = y + rh / 2;
        if (i % 2 === 0) {
          x.fillStyle = '#f4f6fa';
          roundRect(x, P - 16, y + 6, W - 2 * (P - 16), rh - 10, 14); x.fill();
        }
        x.fillStyle = '#c2c8d4'; x.font = '800 26px ' + DISP;
        x.textAlign = 'right'; x.fillText(String(i + 1), P + 12, mid + 8); x.textAlign = 'left';
        badge(x, P + 30, mid, f.home, spec.palette, th);
        x.fillStyle = '#586275'; x.font = '600 18px ' + BODY; x.fillText('v', P + 84, mid + 6);
        badge(x, P + 102, mid, f.away, spec.palette, th);
        var nx = P + 158;
        if (f.tag) {
          x.fillStyle = '#eef2f7'; roundRect(x, nx, mid - 13, 58, 26, 6); x.fill();
          x.fillStyle = '#586275'; x.font = '700 14px ' + BODY;
          x.textAlign = 'center'; x.fillText(f.tag, nx + 29, mid + 5); x.textAlign = 'left';
          nx += 66;
        }
        (f.chips || []).slice(0, 1).forEach(function (ch) {
          x.fillStyle = th.to; x.font = '700 14px ' + BODY; x.fillText(ch, nx, mid + 5);
        });
        if (f.top) {
          topRisk(x, f.top, P + 430, mid - 2, mid + 22, 250, [22, 20, 18, 16], 17);
        } else {
          x.fillStyle = '#8b94a5'; x.font = '600 18px ' + BODY;
          x.fillText('No player to list', P + 430, mid + 6);
        }
        x.fillStyle = heatHex(f.heat, spec.heatMid, spec.heatHot);
        x.font = '800 36px ' + DISP; x.textAlign = 'right';
        x.fillText(f.heat.toFixed(1), W - P, mid - 2);
        x.font = '700 15px ' + BODY; x.fillText(f.heatLabel || '', W - P, mid + 22);
        x.textAlign = 'left';
      });

      accaStrip(x, th, (spec.legs || []), 1002,
                spec.accaHeading || 'ACCA BUILDER · CROSS-MATCH', 'ALL BOOKED');
      eitherFooter(x, th, spec.meta, spec.note ||
        'Cross-match combos assume independent bookings · research, not a guarantee');
      return toBlob(k.c);
    });
  }

  /* ---- the calendar card ------------------------------------------------- */
  /*
   * The match card is about a fixture, the matchday card about a date. This one
   * is about the whole CALENDAR, which will not fit on a card at any density:
   * ~1,300 fixtures over ~128 dates against room for eight rows. So it does two
   * things — states the calendar's shape in a stat band, then ranks the single
   * hottest fixtures in it, each stamped with the date it falls on.
   *
   * IT DOES NOT RANK DATES, and that was the first attempt. Ranking a date by
   * the cards expected across it sounds like "the biggest booking day" and is
   * really "the day with the most matches scheduled": with per-match
   * expectation nearly constant across a division, the eleven 22-match
   * Saturdays came out at 77.1, 76.9, 76.9, 76.9, 76.8, 76.8 — a top six
   * separated by less than half a card in seventy-seven, which is noise
   * presented as a ranking. Fixture heat has real spread, so that is what gets
   * ranked, and the date rides along as a column.
   *
   * spec = {
   *   league, title, subtitle,
   *   stats: [{ value, label }],
   *   fixtures: [{ date, home, away, tag, heat, top:{name,prob} }],
   *   legs, accaHeading, note, coverage: { dates, matches, shown, filter }
   * }
   */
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

  /* The calendar's shape, which is the part a ranked list cannot carry: how
     many dates there are, how many of them stack leagues, how big it all is. */
  function statBand(x, th, stats, y) {
    var n = stats.length; if (!n) return;
    var gap = 12, w = (W - 2 * P - gap * (n - 1)) / n;
    stats.forEach(function (s, i) {
      var cx = P + i * (w + gap);
      x.fillStyle = '#f4f6fa'; roundRect(x, cx, y, w, 76, 13); x.fill();
      x.fillStyle = th.ink; x.font = '800 30px ' + DISP;
      x.textAlign = 'center';
      x.fillText(fit(x, String(s.value), w - 16), cx + w / 2, y + 38);
      x.fillStyle = '#8b94a5'; x.font = '600 14px ' + BODY;
      x.fillText(fit(x, s.label, w - 12), cx + w / 2, y + 60);
      x.textAlign = 'left';
    });
  }

  function calendarCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);
      statBand(x, th, (spec.stats || []).slice(0, 4), 232);

      var top = 366, rows = (spec.fixtures || []).slice(0, 8);
      x.fillStyle = '#8b94a5'; x.font = '700 16px ' + BODY;
      x.fillText('DATE', P + 34, top - 16);
      x.fillText('FIXTURE', P + 210, top - 16);
      x.fillText('TOP RISK', P + 560, top - 16);
      x.textAlign = 'right'; x.fillText('CARDS', W - P, top - 16); x.textAlign = 'left';

      if (!rows.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No fixtures to show.', P, top + 40);
      }
      var rh = Math.min(76, (900 - top) / Math.max(1, rows.length));
      rows.forEach(function (f, i) {
        var y = top + i * rh, mid = y + rh / 2;
        if (i % 2 === 0) {
          x.fillStyle = '#f4f6fa';
          roundRect(x, P - 16, y + 4, W - 2 * (P - 16), rh - 8, 13); x.fill();
        }
        x.fillStyle = '#c2c8d4'; x.font = '800 22px ' + DISP;
        x.textAlign = 'right'; x.fillText(String(i + 1), P + 8, mid + 7); x.textAlign = 'left';

        x.fillStyle = '#586275'; x.font = '700 17px ' + BODY;
        x.fillText(fit(x, f.date || '', 150), P + 34, mid + 6);

        badge(x, P + 210, mid, f.home, spec.palette, th);
        x.fillStyle = '#586275'; x.font = '600 16px ' + BODY;
        x.fillText('v', P + 264, mid + 5);
        badge(x, P + 282, mid, f.away, spec.palette, th);
        if (f.tag) leagueChip(x, P + 342, mid, f.tag, 62);

        if (f.top) {
          topRisk(x, f.top, P + 560, mid - 1, mid + 20, 210, [20, 18, 16], 15);
        } else {
          x.fillStyle = '#8b94a5'; x.font = '600 17px ' + BODY;
          x.fillText('—', P + 560, mid + 6);
        }

        x.fillStyle = heatHex(f.heat, spec.heatMid, spec.heatHot);
        x.font = '800 32px ' + DISP; x.textAlign = 'right';
        x.fillText(f.heat.toFixed(1), W - P, mid + 1);
        x.textAlign = 'left';
      });

      /* WHAT IS NOT ON THE CARD, on the card. Eight of 1,312 is a severe cut
         and the reader cannot tell eight-of-eight from eight-of-1,312 by
         looking, so the denominator is drawn rather than left to whoever
         writes the caption. */
      var cov = spec.coverage || {};
      if (cov.matches) {
        x.fillStyle = '#8b94a5'; x.font = '600 17px ' + BODY;
        var line = 'Most cards expected: ' + rows.length + ' of ' + cov.matches + ' match'
          + (cov.matches === 1 ? '' : 'es') + ' across ' + cov.dates + ' date'
          + (cov.dates === 1 ? '' : 's') + (cov.filter ? ' · ' + cov.filter : '');
        x.fillText(fit(x, line, W - 2 * P), P, 924);
      }

      accaStrip(x, th, (spec.legs || []), 1002,
                spec.accaHeading || 'ACCA BUILDER · ACROSS DATES', 'ALL BOOKED');
      eitherFooter(x, th, spec.meta, spec.note ||
        'Legs on different days · research, not a guarantee');
      return toBlob(k.c);
    });
  }

  /* ---- adapters for the committed-data desks ---------------------------- */
  /*
   * The Championship and La Liga desks price a fixture identically — both call
   * the same priceFixture() over the same shapes — so the translation from
   * "what the desk computed" to "what a card draws" lives here once rather
   * than in two near-identical pages that would drift the first time either
   * was touched.
   *
   * ctx = { league, clubBy, whenText, seasonLabel, roundWord }
   * priced = the object priceFixture() returns:
   *   { fx, ref:{ref, name, appointed}, factor, home:{ps,top}, away:{ps,top}, m }
   */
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

  function refLineOf(priced, n2, league) {
    var r = priced.ref || {};
    if (r.ref) {
      return 'Referee: ' + refDisplay(refName(priced), league)
        + (r.ref.ypg != null ? ' · ' + n2(r.ref.ypg) + ' y/g (×' + n2(priced.factor) + ')' : '')
        + (r.appointed ? ' · appointed' : '');
    }
    if (r.appointed && r.name) return 'Referee: ' + refDisplay(r.name, league) + ' · appointed, no card record yet';
    return 'Referee: not yet appointed';
  }

  /* `formOf`, when the desk passes one, is its PLDCore.bookedForm lookup:
     "booked 2 of last 5" rides the sub-line, the one place on a fixed layout
     with room for a few more words. A desk without a ledger passes nothing
     and the line reads as it always has. */
  function candidatesOf(priced, clubBy, formOf) {
    var out = [];
    ['home', 'away'].forEach(function (sideKey) {
      var side = priced[sideKey] || {}, short = priced.fx[sideKey === 'home' ? 'h' : 'a'];
      (side.top || []).forEach(function (t) {
        var club = (clubBy && clubBy[short]) || {};
        var form = formOf ? formOf(t.p) : null;
        out.push({
          /* THE PLAYER ROW ITSELF travels with the candidate. Adapters need
             more than a name and a price — the stat sheet builds a portrait
             URL off whatever id field the desk's feed uses — and rebuilding
             the lookup from the name is how two cards come to disagree about
             which Rodrigo this is. */
          name: t.p.n, club: short, prob: t.prob, p: t.p,
          sub: (t.p.p || '') + ' · ' + (club.name || short)
             + (t.p.f != null ? ' · ' + t.p.f.toFixed(1) + ' fls/90' : '')
             + (form ? ' · booked in ' + form.x + ' of last ' + form.n : '')
        });
      });
    });
    return out.sort(function (a, b) { return b.prob - a.prob; });
  }

  /* The line-up pill's ending when a starter is not in our list. */
  function notListed(priced) {
    var n = (priced.m && priced.m.xiUnknown) || 0;
    return n ? ', ' + n + ' not listed' : '';
  }

  function deskMatchSpec(priced, ctx) {
    var n1 = function (v) { return v == null ? '—' : Number(v).toFixed(1); };
    var n2 = function (v) { return v == null ? '—' : Number(v).toFixed(2); };
    var f = priced.fx, m = priced.m || {};
    var ch = (ctx.clubBy && ctx.clubBy[f.h]) || {}, ca = (ctx.clubBy && ctx.clubBy[f.a]) || {};
    var over = m.over || {};
    return {
      league: ctx.league,
      title: (ch.name || f.h) + ' v ' + (ca.name || f.a),
      /* THE CAVEAT TRAVELS WITH THE CARD. A card is read by people who cannot
         see the desk it came from, so a probability posted without the
         condition it was computed under is a stronger claim than the model can
         support: unless a team sheet is out, these prices assume expected
         minutes, which is a guess about who plays. It was a clause at the
         end of the subtitle and read as small print; it is now the `lineup`
         pill on the subtitle row, clear of the heat pill below it.

         `pricedOffXI` REPLACED `lineupsConfirmed`, and the difference is who
         is answering. The old flag was the READER'S mark — a button on each
         fixture reading "Lineups unconfirmed" that they clicked once they had
         seen the team sheet — so the card asserted something nobody had
         checked unless somebody remembered to check it. The desks now harvest
         the XI, so the pricing itself knows which basis it used and the card
         states that instead of asking.
         `undefined` means the desk does not report a basis and the card says
         nothing, which is why this is an explicit true/false test. */
      subtitle: [ctx.seasonLabel, f.r ? (ctx.roundWord || 'Matchday') + ' ' + f.r : null,
                 ctx.whenText ? ctx.whenText(f.d) : null]
                .filter(Boolean).join(' · '),
      /* The basis as a pill rather than a clause (see brandBand). Three
         states, because a desk that reports no basis gets no pill at all. */
      lineup: ctx.pricedOffXI === true ? { on: true, text: 'CONFIRMED XI' + notListed(priced).toUpperCase() }
            : ctx.pricedOffXI === false ? { on: false, text: 'LINEUPS NOT OUT' }
            : null,
      refLine: refLineOf(priced, n2, ctx.league),
      heat: m.expected, heatLabel: 'cards',
      heatMid: ctx.heatMid, heatHot: ctx.heatHot,
      candidates: candidatesOf(priced, ctx.clubBy, ctx.formOf),
      palette: ctx.palette,
      markets: [
        { label: 'Home expected', value: n1(m.expectedHome) },
        { label: 'Away expected', value: n1(m.expectedAway) },
        { label: 'Both teams carded', value: m.bothCarded != null
            ? (m.bothCarded * 100).toFixed(0) + '%' : '—' },
        { label: 'Over 3.5', value: over[3.5] != null ? (over[3.5] * 100).toFixed(0) + '%' : '—' },
        { label: 'Over 4.5', value: over[4.5] != null ? (over[4.5] * 100).toFixed(0) + '%' : '—' },
        { label: 'Over 5.5', value: over[5.5] != null ? (over[5.5] * 100).toFixed(0) + '%' : '—' }
      ],
      filename: (theme(ctx.league).slug + '-' + slug(f.h) + '-' + slug(f.a) + '.png')
    };
  }


  /* A CHAMPIONS LEAGUE tie, from the same priced row, with three things said
     differently and one thing removed.
   *
   * It delegates to deskMatchSpec rather than restating the market cells,
   * because a European card and a domestic one must answer the same six
   * questions in the same order or a reader cannot hold one against the other.
   * What changes is everything the competition makes untrue:
   *
   *   THE BASIS. Eight matches is not a sample, so each side is priced off its
   *   own DOMESTIC season and the card says so on its face. That is not a
   *   caveat added for politeness: the two halves of this total come out of
   *   two different data files, and a reader who assumes a European record is
   *   reading a number nobody computed.
   *
   *   THE ROUND. "League Stage - 3" is UEFA's own label and is kept whole. A
   *   bare number would lose which phase it names once the knockouts start.
   *
   *   THE KICK-OFF, WHEN THERE IS ONE. A tie whose date the feed has not
   *   published carries none here either; the harvest writes null and the card
   *   prints nothing rather than a placeholder somebody would diarise.
   *
   *   THE REFEREE'S RATE, REMOVED. The name is drawn because it is a fact
   *   about the tie. The rate is not, because a referee's cards-per-foul is
   *   competition-specific and these desks hold domestic records: Michael
   *   Oliver's Premier League figure is not his Champions League figure. The
   *   line says which it is, so the absence reads as a decision rather than
   *   as missing data.
   *
   * There is no suspension strip on this card and there is not meant to be.
   * UEFA runs its own accumulation rules and this project does not draw a rung
   * it has not evidenced.
   */
  function uclMatchSpec(priced, ctx) {
    var base = deskMatchSpec(priced, ctx);
    var f = priced.fx, r = priced.ref || {};
    var when = f.d && ctx.whenText ? ctx.whenText(f.d) : null;
    base.league = 'UCL';
    /* SHORT ENOUGH TO FIT WHOLE. The strap above already says CHAMPIONS
       LEAGUE, so repeating the competition here cost the line the one clause
       that cannot be dropped: the basis.

       AND THE BASIS NAMES ITS SEASON. This read "2026-27 · ... ·
       domestic-season rates", which puts the FIXTURE's season next to the word
       rates and so states, to anyone reading the card on its own, that the
       rates are this season's whether or not they are. The season now comes from
       ctx.formSeason and defaults to 2026-27, the form the desks are mostly built
       on; some rows still carry 2025-26 form. */
    base.subtitle = [
      ctx.seasonLabel || null,
      f.r || null,
      when || 'kick-off not published yet',
      (ctx.formSeason || '2026-27') + ' domestic form'
    ].filter(Boolean).join(' · ');
    /* His EUROPEAN record when there is one, said as such: a reader would
       otherwise take the rate for his domestic one. */
    /* priced.uref ONLY: the European record the /europe page attached. Never
       r.ref, which on any other row is a DOMESTIC record (check-share pins
       that a domestic 4.86 cannot reach this card). */
    var u = priced.uref;
    base.refLine = u && u.ypg != null && r.name
      ? 'Referee: ' + r.name + ' · ' + u.ypg + ' cards a game in ' + u.matches
        + ' UCL matches (\u00d7' + (Math.round((priced.factor || 1) * 100) / 100) + ')'
      : r.name
        ? 'Referee: ' + r.name + ' · no European card record, priced neutral'
        : 'Referee: not yet appointed';
    base.filename = theme('UCL').slug + '-' + slug(f.h) + '-' + slug(f.a) + '.png';
    return base;
  }


  /* The stat sheet, from the same priced fixture deskMatchSpec reads.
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
    var n1 = function (v) { return v == null ? '—' : Number(v).toFixed(1); };
    var n2 = function (v) { return v == null ? '—' : Number(v).toFixed(2); };
    var pc = function (v) { return v == null ? '—' : (v * 100).toFixed(0) + '%'; };
    var f = priced.fx, m = priced.m || {}, over = m.over || {};
    var ch = (ctx.clubBy && ctx.clubBy[f.h]) || {}, ca = (ctx.clubBy && ctx.clubBy[f.a]) || {};
    var squadOf = ctx.squadOf || function () { return []; };
    /* THE URLS ARE THE DESK'S TO BUILD, not this module's. Each division names
       its players and clubs in a different feed — the PL desk has an FPL photo
       reference and an official badge code, the EFL and La Liga decks a baked
       crest on the club row — so the adapter asks the caller for a URL and
       draws the fallback mark when there is no hook or no picture. */
    var photoUrl = ctx.photoUrl || function () { return null; };
    var crestUrl = ctx.crestUrl || function (short, club) {
      return (club && club.img) || null;
    };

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
          return { n: p.n, c: p.c || short, ph: photoUrl(p) || null,
                   v: dp === 0 ? String(p[key]) : Number(p[key]).toFixed(dp),
                   dots: f ? f.dots : null };
        });
    }
    /* The desk's own read on THIS fixture, which is the panel a stats graphic
       cannot print: not a season rate but a probability for tonight. */
    var cands = candidatesOf(priced, ctx.clubBy);
    function risk(short) {
      return cands
        .filter(function (c) { return c.club === short; })
        .slice(0, 5)
        .map(function (c) {
          var f = ctx.formOf && c.p ? ctx.formOf(c.p) : null;
          return { n: c.name, c: short, ph: (c.p && photoUrl(c.p)) || null,
                   v: (c.prob * 100).toFixed(0) + '%', dots: f ? f.dots : null };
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
        + ' · ' + ordinal(pos) + ' highest of ' + all.length;
    }
    function side(short, club, venue) {
      return {
        short: short, name: club.name || short, img: crestUrl(short, club) || null,
        rank: rankOf(short, venue),
        panels: [
          { label: 'Booked tonight', unit: 'p(card)', rows: risk(short), dotInk: '#e0a800' },
          { label: 'Yellows', unit: 'per 90', rows: top(short, 'y', 2) },
          { label: 'Fouls committed', unit: 'per 90', rows: top(short, 'f', 2) },
          { label: 'Fouls won', unit: 'per 90', rows: top(short, 'fw', 2) }
        ]
      };
    }

    var r = priced.ref && priced.ref.ref;
    /* This season from the desk's own fixtures, last season from the table.
       The table is the previous season's record, so its label is the season
       before the one the card is for. */
    function refSeasons(ref) {
      if (!ref || !ctx.refThisSeason) return null;
      var m = /(\d{4})-(\d{2})/.exec(ctx.seasonLabel || '');
      if (!m) return null;
      var y = Number(m[1]);
      var last = (y - 1) + '-' + String(y % 100).padStart(2, '0');
      var cur = ctx.refThisSeason(ref.n) || {};
      var out = [];
      if (cur.n) out.push({ label: m[0], ypg: cur.ypg, n: cur.n });
      if (ref.ypg != null && ref.matches) out.push({ label: last, ypg: ref.ypg, n: ref.matches });
      return out.length ? out : null;
    }
    return {
      league: ctx.league,
      title: (ch.name || f.h) + '  v  ' + (ca.name || f.a),
      subtitle: [ctx.seasonLabel, f.r ? (ctx.roundWord || 'Matchday') + ' ' + f.r : null,
                 ctx.whenText ? ctx.whenText(f.d) : null].filter(Boolean).join(' · '),
      home: side(f.h, ch, 'home'), away: side(f.a, ca, 'away'),
      ref: {
        seasons: refSeasons(r),
        line: refDisplay(refName(priced), ctx.league) || 'Not yet appointed',
        /* CARDS PER FOUL, not penalties per game. Penalties are not in the
           match records the referee table is built from, so that field is null
           for every official in all three divisions — and how readily a
           referee cards a foul is the better question for this desk anyway. */
        stats: [
          { label: 'fouls per game', value: r ? n2(r.fpg) : '—' },
          { label: 'yellows per game', value: r ? n2(r.ypg) : '—' },
          { label: 'cards per foul', value: r && r.cpf != null ? Number(r.cpf).toFixed(3) : '—' },
          { label: 'reds per game', value: r ? n2(r.red) : '—' }
        ]
      },
      match: {
        expected: m.expected,
        cells: [
          { label: 'over 3.5', value: pc(over[3.5]) },
          { label: 'over 4.5', value: pc(over[4.5]) },
          { label: 'both carded', value: pc(m.bothCarded) },
          { label: 'both 2+', value: pc(m.bothTwo) }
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

  function deskRoundSpec(list, ctx) {
    var fixtures = list.map(function (p) {
      var cands = candidatesOf(p, ctx.clubBy);
      return {
        home: p.fx.h, away: p.fx.a,
        heat: (p.m || {}).expected, heatLabel: 'cards',
        top: cands[0] ? { name: cands[0].name, prob: cands[0].prob } : null,
        tag: ctx.rowTag ? ctx.rowTag(p) : null,
        _leg: cands[0] || null
      };
    });
    var legs = fixtures.map(function (r) { return r._leg; })
      .filter(function (l) { return l && l.prob > 0; })
      .sort(function (a, b) { return b.prob - a.prob; });
    return {
      league: ctx.league,
      title: ((ctx.roundWord || 'Matchday') + ' ' + ctx.round) + ' · Booking Heat',
      subtitle: [ctx.seasonLabel, 'Most cards expected first'].filter(Boolean).join(' · '),
      fixtures: fixtures, legs: legs, palette: ctx.palette,
      heatMid: ctx.heatMid, heatHot: ctx.heatHot, meta: ctx.meta,
      filename: theme(ctx.league).slug + '-'
        + slug((ctx.roundWord || 'matchday') + '-' + ctx.round) + '.png'
    };
  }

  /* ---- the booking board ------------------------------------------------ */
  /*
   * A sibling of the round card, but player-first. The round card ranks the
   * round's FIXTURES by heat and names the top risk in each; this flattens
   * every candidate across the round into one ranking, so the ten most likely
   * bookings in the matchday stand together regardless of which match they
   * are in. It carries fair odds (1/p) next to each chance, because the number
   * people hold a card probability up against is a price — a probability read
   * beside its implied price is harder to over-read.
   *
   * spec = { league, title, subtitle, palette,
   *          rows: [{ name, club, fixture, prob, sub }], note }
   */
  function deskBoardSpec(list, ctx) {
    var rows = [];
    (list || []).forEach(function (p) {
      var fixture = p.fx.h + ' v ' + p.fx.a;
      candidatesOf(p, ctx.clubBy, ctx.formOf).forEach(function (c) {
        if (c.prob > 0) rows.push({
          name: c.name, club: c.club, prob: c.prob, fixture: fixture, sub: c.sub
        });
      });
    });
    rows.sort(function (a, b) { return b.prob - a.prob; });
    rows = rows.slice(0, 10);
    return {
      league: ctx.league,
      title: ((ctx.roundWord || 'Matchday') + ' ' + ctx.round) + ' · Booking Board',
      subtitle: [ctx.seasonLabel, 'Most likely booked'].filter(Boolean).join(' · '),
      rows: rows, palette: ctx.palette,
      note: 'Player booking model, not yet backtested · lineups may change', meta: ctx.meta,
      filename: theme(ctx.league).slug + '-'
        + slug((ctx.roundWord || 'matchday') + '-' + ctx.round + '-board') + '.png'
    };
  }

  function bookingBoardCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);

      var top = 272, rows = (spec.rows || []).slice(0, 10);
      x.fillStyle = '#8b94a5'; x.font = '700 16px ' + BODY;
      x.fillText('PLAYER', P + 92, top - 16);
      x.textAlign = 'right'; x.fillText('CARD CHANCE', W - P, top - 16); x.textAlign = 'left';

      if (!rows.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No candidates to show.', P, top + 40);
      }
      var rh = Math.min(88, (1000 - top) / Math.max(1, rows.length));
      rows.forEach(function (r, i) {
        var y = top + i * rh, mid = y + rh / 2;
        if (i % 2 === 0) {
          x.fillStyle = '#f4f6fa';
          roundRect(x, P - 16, y + 6, W - 2 * (P - 16), rh - 10, 14); x.fill();
        }
        /* rank — the top three in the desk accent, the rest in grey */
        x.fillStyle = i < 3 ? th.ink : '#c2c8d4'; x.font = '800 28px ' + DISP;
        x.textAlign = 'right'; x.fillText(String(i + 1), P + 14, mid + 9); x.textAlign = 'left';
        badge(x, P + 30, mid, r.club, spec.palette, th);
        x.fillStyle = '#0c1322'; x.font = '700 26px ' + DISP;
        x.fillText(fit(x, r.name, 440), P + 92, mid - 4);
        x.fillStyle = '#8b94a5'; x.font = '600 17px ' + BODY;
        x.fillText(fit(x, r.fixture, 440), P + 92, mid + 22);
        /* the chance pill, with the implied fair price to its left */
        var pc = probHex(r.prob), pct = (r.prob * 100).toFixed(0) + '%';
        x.font = '800 22px ' + DISP;
        var pw = x.measureText(pct).width + 34;
        x.fillStyle = pc; roundRect(x, W - P - pw, mid - 20, pw, 40, 20); x.fill();
        x.fillStyle = '#ffffff'; x.textAlign = 'center';
        x.fillText(pct, W - P - pw / 2, mid + 7); x.textAlign = 'left';
        x.fillStyle = '#8b94a5'; x.font = '600 15px ' + BODY; x.textAlign = 'right';
        x.fillText('~' + (1 / r.prob).toFixed(1) + ' fair', W - P - pw - 12, mid + 6);
        x.textAlign = 'left';
      });

      eitherFooter(x, th, spec.meta, spec.note ||
        'Player booking model, not yet backtested · lineups may change');
      return toBlob(k.c);
    });
  }

  /* ---- refs to watch ---------------------------------------------------- */
  /*
   * The referees actually APPOINTED to this round's fixtures, ranked by their
   * season card record. Not the whole official list, and not a projection —
   * it is gated on real appointments. A round with none appointed yet returns
   * no rows, and the page declines to draw rather than inventing a list. The
   * cards-per-game figure is coloured by the ref's strictness ×factor, the
   * same tiers the page's own referee table uses (≥1.08 strict, ≤0.94
   * lenient), so the colour means the same thing on the card as on the page.
   *
   * spec = { league, title, subtitle, palette,
   *          rows: [{ name, fixture, ypg, matches, factor }], note }
   */
  function deskRefsSpec(list, ctx) {
    var seen = {}, rows = [];
    (list || []).forEach(function (p) {
      var r = p.ref || {};
      if (!(r.appointed && r.ref && r.ref.n && r.ref.ypg != null)) return;
      var name = r.ref.n;
      if (seen[name]) return;
      seen[name] = 1;
      rows.push({
        name: refDisplay(refName(p), ctx.league),
        fixture: p.fx.h + ' v ' + p.fx.a,
        ypg: r.ref.ypg, matches: r.ref.matches || 0, factor: p.factor
      });
    });
    rows.sort(function (a, b) { return b.ypg - a.ypg; });
    rows = rows.slice(0, 10);
    return {
      league: ctx.league,
      title: ((ctx.roundWord || 'Matchday') + ' ' + ctx.round) + ' · Refs to Watch',
      subtitle: [ctx.seasonLabel, 'Appointed referees by card record'].filter(Boolean).join(' · '),
      rows: rows, palette: ctx.palette,
      note: 'Season card record · a second yellow to one player counts once · appointments as published', meta: ctx.meta,
      filename: theme(ctx.league).slug + '-'
        + slug((ctx.roundWord || 'matchday') + '-' + ctx.round + '-refs') + '.png'
    };
  }

  function refsToWatchCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);

      var top = 272, rows = (spec.rows || []).slice(0, 10);
      x.fillStyle = '#8b94a5'; x.font = '700 16px ' + BODY;
      x.fillText('REFEREE', P + 54, top - 16);
      x.textAlign = 'right';
      x.fillText('×FACTOR', W - P, top - 16);
      x.fillText('YELLOWS A GAME', W - P - 150, top - 16);
      x.textAlign = 'left';

      if (!rows.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No referee appointments published for this round yet.', P, top + 40);
      }
      var rh = Math.min(88, (1000 - top) / Math.max(1, rows.length));
      rows.forEach(function (r, i) {
        var y = top + i * rh, mid = y + rh / 2;
        if (i % 2 === 0) {
          x.fillStyle = '#f4f6fa';
          roundRect(x, P - 16, y + 6, W - 2 * (P - 16), rh - 10, 14); x.fill();
        }
        x.fillStyle = i < 3 ? th.ink : '#c2c8d4'; x.font = '800 28px ' + DISP;
        x.textAlign = 'right'; x.fillText(String(i + 1), P + 36, mid + 9); x.textAlign = 'left';
        x.fillStyle = '#0c1322'; x.font = '700 26px ' + DISP;
        x.fillText(fit(x, r.name, 420), P + 54, mid - 4);
        x.fillStyle = '#8b94a5'; x.font = '600 17px ' + BODY;
        x.fillText(fit(x, r.fixture + (r.matches ? ' · ' + r.matches + ' games' : ''), 420),
                   P + 54, mid + 22);
        var fc = r.factor >= 1.08 ? '#dc2626' : r.factor <= 0.94 ? '#64748b' : '#d97706';
        x.fillStyle = fc; x.font = '800 32px ' + DISP; x.textAlign = 'right';
        x.fillText(r.ypg.toFixed(2), W - P - 150, mid + 8);
        x.fillStyle = '#586275'; x.font = '800 22px ' + DISP;
        x.fillText('×' + r.factor.toFixed(2), W - P, mid + 6);
        x.textAlign = 'left';
      });

      eitherFooter(x, th, spec.meta, spec.note || 'Season card record · appointments as published');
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

  /* ---- the acca card ------------------------------------------------------
   * One recommended acca as a 4:5 portrait PNG. Two states from one drawing:
   * OPEN is the recommendation, SETTLED is the result — and the second is the
   * one worth having, because anyone can post a tip and almost nobody posts
   * the tip that lost. A card that can only show winners is an advert; this
   * one draws WON and LOST identically and puts the P/L on both.
   *
   * spec: { league, title, subtitle, legs:[{player,club,prob,odds,carded}],
   *         stake, odds, status, pl, note }
   */
  /* ---- the streaks card ------------------------------------------------
   * "Booked in 3+ of last 5": the players booked most often in the games
   * they actually played, across every desk, with what is next for each.
   * The reference is a stats account's offside streaks; what this one adds
   * is the price — the desk's chance of a card in that next match, with the
   * referee who will take it — because a run of form without tonight's
   * number is a tally, not a tip.
   *
   * spec = { title, subtitle, note, rows: [{ n, c, code, ph, dots:[bool],
   *          hit:'4/5', season:'6 yc · 0.42 per 90',
   *          next:'Sat v TOT (H) · Attwell', prob: 0.31|null }] }
   */
  function streakCard(spec) {
    var rows0 = (spec.rows || []).slice(0, 10);
    var wanted = rows0.map(function (r) { return r.ph; }).filter(Boolean);
    return Promise.all([ready(), loadAll(wanted)]).then(function (got) {
      var pics = got[1];
      var th = theme(spec.league || 'ALL'), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);
      var top = 286, bottom = H - 104;
      x.fillStyle = '#8b94a5'; x.font = '700 15px ' + BODY;
      x.fillText('PLAYER', P + 76, top - 18);
      x.fillText('LAST 5', 566, top - 18);
      x.fillText('HIT', 718, top - 18);
      x.textAlign = 'right'; x.fillText('NEXT · P(CARD)', W - P, top - 18); x.textAlign = 'left';
      if (!rows0.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No player is on a streak of three or more yet.', P, top + 60);
      }
      var rh = Math.min(100, (bottom - top) / Math.max(1, rows0.length));
      rows0.forEach(function (r, i) {
        var y = top + i * rh, mid = y + rh / 2;
        if (i % 2 === 0) { x.fillStyle = '#f4f6fa'; roundRect(x, P - 16, y + 4, W - 2 * (P - 16), rh - 8, 14); x.fill(); }
        x.fillStyle = '#c2c8d4'; x.font = '800 26px ' + DISP; x.textAlign = 'right';
        x.fillText(String(i + 1), P + 14, mid + 9); x.textAlign = 'left';
        var fd = Math.min(46, rh - 30);
        face(x, pickImg(pics, r.ph), r.n, r.c, P + 26, mid - fd / 2, fd);
        var tx = P + 26 + fd + 14;
        x.fillStyle = '#0c1322'; x.font = '700 25px ' + DISP;
        x.fillText(fit(x, r.n, 552 - tx), tx, mid - 4);
        var sx = leagueChip(x, tx, mid + 22, r.code || '', null);
        x.fillStyle = '#586275'; x.font = '600 16px ' + BODY;
        x.fillText(fit(x, (r.c || '') + (r.season ? ' · ' + r.season : ''), 552 - sx), sx, mid + 28);
        /* Five dots, most recent on the left, the badge's own reading. */
        (r.dots || []).slice(0, 5).forEach(function (on, d) {
          var cx = 574 + d * 24;
          x.beginPath(); x.arc(cx, mid, 8, 0, Math.PI * 2);
          if (on) { x.fillStyle = '#e0a800'; x.fill(); }
          else { x.strokeStyle = '#c2c8d4'; x.lineWidth = 2; x.stroke(); }
        });
        x.fillStyle = '#0c1322'; x.font = '800 32px ' + DISP;
        x.fillText(r.hit || '', 714, mid + 11);
        x.textAlign = 'right';
        x.fillStyle = r.prob != null ? probHex(r.prob) : '#8b94a5'; x.font = '800 30px ' + DISP;
        x.fillText(r.prob != null ? Math.round(r.prob * 100) + '%' : '—', W - P, mid + 2);
        x.fillStyle = '#586275'; x.font = '600 15px ' + BODY;
        x.fillText(fit(x, r.next || 'no fixture yet', W - P - 790), W - P, mid + 28);
        x.textAlign = 'left';
      });
      footer(x, th, spec.note || 'Booked in 3+ of the last 5 games played · P(card) is the desk\'s price for the next match · research, not a guarantee');
      return toBlob(k.c);
    });
  }

  function accaCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title, spec.subtitle);

      /* Ten is what fits above the money block without colliding with the
         footer, once the rows go single-line (see `compact` below). It was
         seven while every acca here was a treble; the nine-folds made eight
         and nine reachable, and truncating a nine-fold to seven under a price
         for all nine would have been the exact false claim this cap exists to
         prevent. Above ten the card must still SAY it was cut, because the
         price below it is the price of the whole acca. */
      var all = spec.legs || [], legs = all.slice(0, 10);
      var cut = all.length - legs.length;
      var settled = spec.status === 'won' || spec.status === 'lost';

      /* The blocks below the legs are BOTTOM-ANCHORED and the leg rows stretch
         to meet them. Laid out top-down instead, a three-leg acca — which is
         every acca this desk builds — left the bottom third of the card empty,
         and a 4:5 portrait with a third of it blank reads as a card that
         failed to load. */
      var MONEY_H = 132, MONEY_TOP = 1048;
      var EV_H = 112, EV_TOP = MONEY_TOP - 22 - EV_H;
      var LEGS_TOP = 340;

      /* Status first and large. On a phone timeline the card is read at about
         a third of this size, so the one thing that must survive the shrink is
         whether it came in. */
      /* 300, not 244: brandBand puts the subtitle's baseline at 210, and a
         ribbon drawn at 244 sat its box straight through it — the season and
         date were struck out by the word LOST on every settled card. */
      var y = 300;
      if (settled) {
        var won = spec.status === 'won';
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
          var pl = (Number(spec.pl) < 0 ? '\u2212£' : '+£')
                 + Math.abs(Number(spec.pl)).toFixed(2);
          x.textAlign = 'right'; x.fillText(pl, W - P, y); x.textAlign = 'left';
        }
      } else {
        x.fillStyle = '#8b94a5'; x.font = '700 26px ' + BODY;
        /* all.length, not legs.length: the count is the acca's, and taking it
           from the drawn list would make a truncated card describe itself as
           complete. */
        x.fillText('OPEN · ' + all.length + ' LEGS', P, y - 8);
      }

      /* The legs. Numbered, because an acca is an ordered thing people read
         down, and marked once settled so a reader can see WHICH leg failed —
         "it lost" tells you nothing about the model. */
      var avail = EV_TOP - 22 - LEGS_TOP;
      /* TWO ROW SHAPES, chosen by what actually fits rather than by leg count.
         The stacked row draws a name and a second line 30px below it, which
         needs about 76px of slot; at eight legs and up there is not that much
         to give, and the second line lands outside its own stripe. So below
         the stacked minimum the row goes single-line: the two texts sit side
         by side and the price moves up beside the percentage.

         A THRESHOLD, not a leg count, so this cannot drift out of step with
         the geometry above it. At three legs `ideal` is 191 and the card is
         drawn exactly as it was before any of this. */
      var STACKED_MIN = 76;
      var ideal = Math.floor(avail / Math.max(1, legs.length));
      var compact = ideal < STACKED_MIN;
      var rowH = Math.max(compact ? 56 : STACKED_MIN, Math.min(190, ideal));
      /* What the rows leave is shared above and below them, and a taller row
         has larger words, so two or three legs still fill the card. */
      var legsTop = LEGS_TOP + Math.max(0, (avail - rowH * legs.length) / 2);
      var big = compact ? 1 : Math.min(1.35, Math.max(1, rowH / 118));
      var px = function (v) { return Math.round(v * big); };
      legs.forEach(function (l, i) {
        var top = legsTop + i * rowH, mid = top + rowH / 2;
        /* The stripe is capped rather than filling the row slot: a 158px panel
           around two small lines reads as a box that failed to load. Its cap
           grows with the words in it. */
        var bh = Math.min(rowH - (compact ? 8 : 12), compact ? 104 : px(112));
        x.fillStyle = compact && i % 2 === 0 ? '#ffffff' : '#f7f9fc';
        roundRect(x, P - 12, mid - bh / 2, W - 2 * P + 24, bh, 14); x.fill();

        x.fillStyle = '#c3cad6'; x.font = '800 30px ' + DISP;
        x.fillText(String(i + 1), P, mid + (compact ? 10 : 8));

        /* `line1`/`line2` when the leg is a MATCH market — the fixture and the
           market it is a leg on. `player`/`club` when it is a player, which is
           what every acca here was until the nine-folds. Read in that order so
           neither caller has to pretend to be the other: a fixture is not a
           player and calling it one is how the next reader of this file
           mis-labels a card. */
        var line1 = l.line1 != null ? l.line1 : l.player;
        var line2 = l.line2 != null ? l.line2 : l.club;
        var tagged = l.legLeague && l.legLeague !== spec.league;

        /* THE TAG IS MEASURED BEFORE ANYTHING IS PLACED. In a compact row it
           sits in front of the fixture, so the fixture's x depends on it —
           drawing the tag afterwards at the same x painted the chip straight
           over the first two characters of every tagged row ("ARS v COV" read
           as "PL⟩S v COV"). Caught by rendering a card and looking at it. */
        var tagW = 0, tag = tagged ? String(l.legLeague) : '';
        if (tagged && compact) {
          x.font = '800 15px ' + DISP;
          tagW = x.measureText(tag).width + 18 + 12;   // chip padding, then a gap
        }
        var textX = P + 44 + tagW;

        if (tagged && compact) {
          x.fillStyle = '#e6eaf1';
          roundRect(x, P + 44, mid - 12, tagW - 12, 24, 8); x.fill();
          x.fillStyle = '#586275'; x.font = '800 15px ' + DISP; x.textAlign = 'center';
          x.fillText(tag, P + 44 + (tagW - 12) / 2, mid + 5); x.textAlign = 'left';
        }

        x.fillStyle = '#0c1322'; x.font = '800 ' + (compact ? 28 : px(34)) + 'px ' + DISP;
        /* The right-hand reserve is the percentage, the price and the gap
           between them — bigger in a compact row because they sit side by side
           there rather than stacked. */
        var nameMax = W - P - textX - (compact ? 210 : 200);
        var name = fit(x, line1, nameMax);
        x.fillText(name, textX, mid + (compact ? 10 : -px(4)));

        if (compact) {
          /* The market beside the fixture, not under it. Measured off the DRAWN
             name so the gap holds whether or not the fixture was truncated. */
          var nw = x.measureText(name).width;
          x.fillStyle = '#586275'; x.font = '600 19px ' + BODY;
          x.fillText(fit(x, String(line2 || ''), W - P - textX - nw - 224),
                     textX + nw + 14, mid + 10);
        } else {
          x.fillStyle = '#586275'; x.font = '600 ' + px(20) + 'px ' + BODY;
          x.fillText(String(line2 || ''), P + 44, mid + px(28));
        }

        /* The league tag, when the leg is not from the card's own division.
           On the cross-league acca no leg matches, so every row is tagged —
           which is the point: without it that card is three club codes and a
           reader guessing which competition each came from, the same defect
           the combined round card is already guarded against. Omitted when
           the row never recorded a league, rather than guessed at. */
        /* Stacked rows tag AFTER the club, on the second line, where there is
           room — the compact branch above has already drawn its own. */
        if (tagged && !compact) {
          x.font = '600 ' + px(20) + 'px ' + BODY;
          var tw = x.measureText(String(line2 || '')).width;
          x.font = '800 15px ' + DISP;
          var tgw = x.measureText(tag).width + 18;
          x.fillStyle = '#e6eaf1';
          roundRect(x, P + 56 + tw, mid + px(28) - 18, tgw, 24, 8); x.fill();
          x.fillStyle = '#586275'; x.textAlign = 'center';
          x.fillText(tag, P + 56 + tw + tgw / 2, mid + px(28) - 1); x.textAlign = 'left';
        }

        /* Probability and price on the right, price under it: the percentage
           is the model's claim and the price is what it is worth, and putting
           them apart invites reading one without the other. */
        x.textAlign = 'right';
        var rx = W - P - (settled ? 62 : 0);
        if (compact) {
          /* Side by side rather than stacked, for the same reason the texts
             are: there is no second baseline in a 63px row. */
          x.fillStyle = '#586275'; x.font = '700 21px ' + BODY;
          x.fillText(Number(l.odds).toFixed(2), rx, mid + 10);
          x.fillStyle = probHex(l.prob); x.font = '800 30px ' + DISP;
          x.fillText(Math.round(l.prob * 100) + '%', rx - 84, mid + 10);
        } else {
          x.fillStyle = probHex(l.prob);
          x.font = '800 ' + px(34) + 'px ' + DISP;
          x.fillText(Math.round(l.prob * 100) + '%', rx, mid - px(2));
          x.fillStyle = '#586275'; x.font = '700 ' + px(22) + 'px ' + BODY;
          x.fillText(Number(l.odds).toFixed(2), rx, mid + px(28));
        }
        x.textAlign = 'left';

        if (settled && l.carded != null) {
          x.fillStyle = l.carded ? '#15803d' : '#b91c1c';
          x.font = '800 40px ' + DISP;
          x.textAlign = 'center';
          x.fillText(l.carded ? '\u2713' : '\u2717', W - P - 22, mid + 14);
          x.textAlign = 'left';
        }
      });
      if (cut > 0) {
        x.fillStyle = '#b91c1c'; x.font = '700 19px ' + BODY;
        x.fillText('+ ' + cut + ' more leg' + (cut > 1 ? 's' : '')
          + ' not shown — the price below is for all ' + all.length + '.',
          P, legsTop + legs.length * rowH + 24);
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
        : legs.reduce(function (t, l) { return t * Number(l.prob); }, 1);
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

      /* The margin note is NOT optional decoration. These odds are the fair
         price shaded by a typical card-market margin, taken once per leg, and
         a card that shows a 60.00 treble without saying so is advertising a
         number nobody could have backed. */
      /* Kept short on purpose: footer() gives the note whatever room the 18+
         line and the wordmark leave, and the longer first draft was cut off
         mid-word on every card. */
      /* Short enough to survive the widest wordmark ("CHAMPIONSHIP BOOKINGS"),
         which is the one that truncated the previous draft mid-word. */
      eitherFooter(x, th, spec.meta, spec.note || (spec.meta
        ? 'Model price, with a margin on each leg. Set before kick-off.' : 'Model price, margin per leg. Set pre-KO.'));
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
      title: md ? 'Across the leagues' : 'Matchday ' + row.matchday,
      subtitle: [row.season && row.season + ' season', shortDate(new Date(row.kickoff_first || NaN))].filter(Boolean).join(' · '),
      meta: meta || null,
      legs: (legs || []).map(function (l) {
        return {
          player: l.player, club: l.club, legLeague: l.league || null,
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

  /* A NINE-FOLD as a card spec. The legs are MATCH markets, not players, so
   * they fill line1/line2 (the fixture, then the market) rather than
   * player/club — see the row drawing above.
   *
   * HERE RATHER THAN IN THE PAGES, for the reason accaRowSpec is: two pages
   * build a nine-fold now, the goals one on the Premier League desk and the
   * card one on /today, and a mapping kept beside one reader has been copied
   * by the next one every time this project has tried it.
   *
   * NO STAKE FIELD. accaCard defaults it to the 50p the logged accas use, and
   * these are not logged, staked or settled — they are a view of what the
   * model currently likes. The card's status stays open and its legs carry no
   * `carded`, so nothing draws a tick or a cross.
   *
   * spec in: { league, title, subtitle, legs:[{fx, market, code, prob}],
   *            price (an accaPrice result), note }
   */
  function nineFoldSpec(spec) {
    var th = theme(spec.league);
    var price = spec.price || {};
    return {
      league: spec.league,
      title: spec.title,
      subtitle: spec.subtitle,
      legs: (spec.legs || []).map(function (l) {
        return {
          line1: l.fx, line2: l.market,
          /* Tagged with its division only when it differs from the card's own
             — the drawing applies that rule, and passing the code always is
             what lets it. On the cross-league card every row is tagged; on the
             Premier League goals card none is, because the band already says
             it once. */
          legLeague: l.code || null,
          prob: Number(l.prob),
          /* FAIR odds per leg, which is what both pages print beside each leg.
             The whole-acca price below is the MARGINED one, so the two columns
             are not the same kind of number and the footer says which is
             which — a card whose legs and total disagreed about that would
             read as an arithmetic error. */
          odds: 1 / Number(l.prob),
          carded: null
        };
      }),
      odds: Number(price.pricedOdds) || 0,
      /* The whole acca's own fair odds, so MODEL CHANCE is the number the page
         printed rather than one the card recomputes from rounded legs and then
         quietly disagrees with. */
      fairOdds: Number(price.fairOdds) || null,
      status: 'open',
      note: spec.note || 'Fair odds per leg; margined total.',
      filename: th.slug + '-' + slug(spec.title || 'ninefold') + '.png'
    };
  }

  /* ---- the weekly stat pack card -------------------------------------- */
  /*
   * Five fixtures a card, as many cards as the matchday needs. Every string
   * on it is built by PLDCore.statPackCardRows from the same pack as the
   * Reddit and Discord text, so the card only lays out; it formats nothing.
   *
   * spec = { league, title, subtitle, rows: [statPackCardRows row],
   *          page, pages, palette, filename }
   */
  function statPackCard(spec) {
    return ready().then(function () {
      var th = theme(spec.league), k = canvas(), x = k.x;
      brandBand(x, th, spec.title,
        spec.subtitle + (spec.pages > 1 ? ' · card ' + spec.page + ' of ' + spec.pages : ''));
      var top = 244, bh = 184, rows = (spec.rows || []).slice(0, 5);
      rows.forEach(function (r, i) {
        var y = top + i * bh;
        if (i % 2 === 0) {
          x.fillStyle = '#f4f6fa';
          roundRect(x, P - 16, y, W - 2 * (P - 16), bh - 10, 14); x.fill();
        }
        var mid = y + 30;
        badge(x, P, mid, r.home, spec.palette, th);
        x.fillStyle = '#586275'; x.font = '600 18px ' + BODY; x.fillText('v', P + 54, mid + 6);
        badge(x, P + 72, mid, r.away, spec.palette, th);
        x.fillStyle = '#0c1322'; x.font = '800 24px ' + DISP;
        x.fillText(fit(x, r.homeName + ' v ' + r.awayName, 520), P + 134, mid + 8);
        x.fillStyle = '#586275'; x.font = '600 17px ' + BODY;
        x.fillText(fit(x, r.kickoff, 230), P + 134, mid + 34);
        x.fillStyle = '#0c1322'; x.font = '800 40px ' + DISP; x.textAlign = 'right';
        x.fillText(r.expected, W - P, mid + 12);
        x.fillStyle = '#586275'; x.font = '700 14px ' + BODY;
        x.fillText('EXPECTED CARDS', W - P, mid + 34); x.textAlign = 'left';
        x.fillStyle = '#334155'; x.font = '600 17px ' + BODY;
        x.fillText(fit(x, r.ref, W - 2 * P - 260), P + 380, mid + 34);
        x.font = '600 17px ' + BODY; x.fillStyle = '#334155';
        x.fillText(fit(x, r.homeLine, W - 2 * P), P, y + 92);
        x.fillText(fit(x, r.awayLine, W - 2 * P), P, y + 116);
        x.fillStyle = th.ink; x.font = '700 17px ' + BODY;
        x.fillText(fit(x, r.model, W - 2 * P), P, y + 142);
        x.fillStyle = '#0c1322'; x.font = '600 17px ' + BODY;
        x.fillText(fit(x, 'Highest-priced: ' + r.top, W - 2 * P), P, y + 164);
      });
      if (!rows.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No fixtures to show.', P, top + 40);
      }
      footer(x, th, spec.note || 'Research, not advice · averages are per game, for / against');
      return toBlob(k.c);
    });
  }

  /* One spec per card, five fixtures each. `C` is PLDCore, passed in because
     this file is also loaded on its own inside the guard's VM. */
  function statPackSpecs(pack, C, ctx) {
    var rows = C.statPackCardRows(pack), per = C.PACK_PER_CARD || 5;
    var pages = Math.max(1, Math.ceil(rows.length / per)), out = [];
    var base = theme(pack.league).slug + '-' + slug((pack.roundWord || 'matchday') + '-' + pack.round) + '-pack';
    for (var i = 0; i < pages; i++) {
      out.push({
        league: pack.league,
        title: (pack.roundWord || 'Matchday') + ' ' + pack.round + ' · Stats pack',
        subtitle: C.packAvgLine(pack),
        rows: rows.slice(i * per, (i + 1) * per),
        page: i + 1, pages: pages, palette: ctx && ctx.palette,
        filename: base + (pages > 1 ? '-' + (i + 1) : '') + '.png'
      });
    }
    return out;
  }

  /* ---- the strongest games card ------------------------------------------
   *
   * Up to six fixtures across every league, the most cards expected first,
   * chosen by PLDCore.strongestGames from the home page's own prices: the card
   * prints the numbers the rows on screen print. A game whose referee
   * adjustment is large enough to be doing much of the work carries a
   * "referee-driven" tag, because the desk's own test found a referee's record
   * barely predicts bookings once the teams are known (Methodology).
   *
   * spec = { title, subtitle, rows: [{ code, homeName, awayName, when, ref,
   *          refFactor, refDriven, exp, o35, picks: [{ name, prob }] }], note }
   */
  function strongestCard(spec) {
    return ready().then(function () {
      var th = theme('ALL'), k = canvas(), x = k.x;
      brandBand(x, th, spec.title || 'Strongest card games', spec.subtitle || '');
      var rows = (spec.rows || []).slice(0, 6);
      var top = 250, bottom = H - 120;
      if (!rows.length) {
        x.fillStyle = '#586275'; x.font = '600 24px ' + BODY;
        x.fillText('No unplayed fixtures in the window.', P, top + 40);
      }
      var rh = Math.min(150, (bottom - top) / Math.max(1, rows.length));
      x.fillStyle = '#8b94a5'; x.font = '700 15px ' + BODY;
      x.textAlign = 'right';
      x.fillText('EXP. CARDS', W - P - 150, top - 12);
      x.fillText('OVER 3.5', W - P, top - 12);
      x.textAlign = 'left';
      rows.forEach(function (r, i) {
        var y = top + i * rh;
        x.fillStyle = i % 2 === 0 ? '#f4f6fa' : '#ffffff';
        roundRect(x, P - 16, y + 4, W - 2 * (P - 16), rh - 8, 16); x.fill();
        var nx = leagueChip(x, P, y + 34, r.code);
        x.fillStyle = '#0c1322'; x.font = '800 30px ' + DISP;
        x.fillText(fit(x, (r.homeName || r.home) + ' v ' + (r.awayName || r.away), W - P - 330 - nx), nx + 6, y + 44);
        var sub = (r.when || '') + ' · ' + (r.ref ? r.ref : 'referee not yet named');
        x.fillStyle = '#586275'; x.font = '600 18px ' + BODY;
        var subW = W - P - 330 - P;
        if (r.refDriven) {
          var tag = 'REFEREE-DRIVEN ×' + Number(r.refFactor).toFixed(2);
          x.font = '800 13px ' + BODY;
          var tw = x.measureText(tag).width + 18;
          x.font = '600 18px ' + BODY;
          var st = fit(x, sub, subW - tw - 10);
          x.fillText(st, P, y + 76);
          var tx = P + x.measureText(st).width + 10;
          x.fillStyle = '#fef3c7'; roundRect(x, tx, y + 59, tw, 24, 12); x.fill();
          x.fillStyle = '#92400e'; x.font = '800 13px ' + BODY;
          x.fillText(tag, tx + 9, y + 76);
        } else {
          x.fillText(fit(x, sub, subW), P, y + 76);
        }
        var picks = (r.picks || []).map(function (q) {
          return q.name + ' ' + Math.round(q.prob * 100) + '%';
        });
        if (picks.length) {
          picks[0] = 'Top: ' + picks[0];
          x.fillStyle = '#334155';
          nameLines(x, picks, ' · ', W - P - 330 - P, '700', [18, 17, 16], BODY)
            .forEach(function (t, n) { x.fillText(t, P, y + 108 + n * 22); });
        }
        x.textAlign = 'right';
        x.fillStyle = heatHex(r.exp, 3.6, 4.4); x.font = '800 44px ' + DISP;
        x.fillText(Number(r.exp).toFixed(2), W - P - 150, y + rh / 2 + 14);
        x.fillStyle = probHex(r.o35); x.font = '800 40px ' + DISP;
        x.fillText(r.o35 == null ? '—' : Math.round(r.o35 * 100) + '%', W - P, y + rh / 2 + 14);
        x.textAlign = 'left';
      });
      var note = spec.note || 'Research, not advice · prices are model estimates';
      if (spec.meta) jointFooter(x, th, Object.assign({}, spec.meta, { note: note }));
      else footer(x, th, note);
      return toBlob(k.c);
    });
  }

  root.PLDShare = {
    W: W, H: H, PAD: P,
    THEMES: THEMES, theme: theme,
    matchdaySpec: matchdaySpec, matchdayCard: matchdayCard, dayRefsSpec: dayRefsSpec, dayRefsCard: dayRefsCard,
    cheatSheetSpec: cheatSheetSpec, cheatSheetCard: cheatSheetCard,
    jointMatchSpec: jointMatchSpec, jointMatchCard: jointMatchCard, jointFooter: jointFooter, ukTime: ukTime,
    matchCard: matchCard, roundCard: roundCard, calendarCard: calendarCard,
    strongestCard: strongestCard,
    statSheetCard: statSheetCard, SHEET_W: SW, SHEET_H: SH,
    trendRows: trendRows,
    rankCard: rankCard, streakCard: streakCard,
    accaCard: accaCard, accaRowSpec: accaRowSpec, nineFoldSpec: nineFoldSpec,
    deskMatchSpec: deskMatchSpec, uclMatchSpec: uclMatchSpec,
    deskRoundSpec: deskRoundSpec,
    bookingBoardCard: bookingBoardCard, deskBoardSpec: deskBoardSpec,
    refsToWatchCard: refsToWatchCard, deskRefsSpec: deskRefsSpec, cardFoot: cardFoot,
    statPackCard: statPackCard, statPackSpecs: statPackSpecs,
    deskStatSheetSpec: deskStatSheetSpec,
    refDisplay: refDisplay,
    download: download, slug: slug,
    heatHex: heatHex, probHex: probHex, textOn: textOn,
    roundRect: roundRect, fit: fit, drawMark: drawMark, SITE: SITE
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
