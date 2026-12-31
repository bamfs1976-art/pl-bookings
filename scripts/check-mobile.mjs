// Guard the phone.
//
// Everything here failed SILENTLY on an iPhone. That is the common thread and
// the reason these are assertions rather than a checklist someone re-reads:
// none of them threw, logged, or looked wrong in a desktop browser, and the
// desks were shipped and deployed for weeks with the site's headline feature
// dead on the one device most people would open it on.
//
//   The share buttons. iOS Safari ignores `download` on a blob: URL, so every
//   card button on every desk was inert — the card rendered, the tap did
//   nothing, no error anywhere.
//
//   The layout viewport. A control wider than the screen does not overflow on
//   Safari; it makes Safari widen the layout viewport and shrink the entire
//   page to fit. A 428px date picker silently zoomed /today out.
//
//   The offline shell. addAll is atomic, so one renamed file took the whole
//   PWA offline rather than costing it one page.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['index.html', 'today.html', 'eflc.html', 'laliga.html', 'seriea.html', 'corners.html'];
const read = (f) => readFileSync(join(root, f), 'utf8');

/* Comments stripped before scanning for code patterns — this file has been
   fooled by its own explanatory prose before. */
function codeOnly(src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/* ---- 1. nothing saves a file through a bare anchor ----------------------- */
assert.ok(existsSync(join(root, 'assets', 'save.js')),
  'assets/save.js is missing — nothing routes a phone to the share sheet');
/* codeOnly, NOT the raw source. save.js explains AbortError at length in a
   comment, so the assertion below passed with the actual check renamed away —
   the guard was reading the prose about the behaviour instead of the
   behaviour. Third time this file's own comments have satisfied one of its
   assertions. */
const save = codeOnly(read('assets/save.js'));
assert.ok(/navigator\.canShare/.test(save) && /navigator\.share\(/.test(save),
  'save.js does not use the Web Share API, which is the only way an iPhone ' +
  'can save a generated file');
assert.ok(/AbortError/.test(save),
  'save.js does not special-case AbortError — dismissing the share sheet ' +
  'would fall through and download the file the user just declined');

for (const p of PAGES) {
  const code = codeOnly(read(p));
  /* The exact idiom that is dead on iOS. It is allowed in save.js, which owns
     the fallback, and nowhere else. */
  const anchors = code.match(/\.download\s*=/g) || [];
  assert.equal(anchors.length, 0,
    `${p} sets a.download directly (${anchors.length} site(s)) instead of going ` +
    'through PLDSave — that button does nothing on an iPhone, with no error');
  assert.ok(/assets\/save\.js/.test(read(p)),
    `${p} does not load assets/save.js`);
}
/* share.js keeps an inline anchor as its fallback, because the guard's VM
   loads it with no DOM modules — but it must PREFER PLDSave. */
const shareSrc = codeOnly(read('assets/share.js'));
assert.ok(/PLDSave/.test(shareSrc),
  'share.js does not delegate to PLDSave, so every desk card is inert on iOS');

/* ---- 2. installable, on every desk -------------------------------------- */
for (const p of PAGES) {
  const src = read(p);
  for (const [needle, why] of [
    ['rel="manifest"', 'cannot be installed to a home screen'],
    ['apple-touch-icon', 'installs with a screenshot thumbnail instead of an icon'],
    ['name="theme-color"', 'gets a default browser chrome colour'],
    ['viewport-fit=cover', 'is letterboxed instead of using the full screen'],
    ['serviceWorker', 'launches into a Safari tab rather than the installed app']
  ]) {
    assert.ok(src.includes(needle), `${p} has no ${needle} — it ${why}`);
  }
  /* viewport-fit=cover puts content under the notch and the home indicator.
     Opting in without padding back out is worse than not opting in. */
  /* BOTH ends, checked separately. `safe-area-inset` alone was satisfied by
     the left/right insets while the top padding was deleted — and top and
     bottom are the two that matter, because those are the notch and the home
     indicator. Left and right are only non-zero in landscape. */
  /* The bottom inset moved into the SHARED footer rule, so reading the page
     alone reported it missing on today.html — a guard aimed at a file the rule
     has left. Widened to the CSS the page loads, but NAMED: `src + tw.css`
     would be satisfied by the bottom-nav's own inset, so deleting the footer
     padding on every desk at once still passed. A rule is not a substitute for
     a different rule just because both mention the same property. */
  assert.ok(/env\(safe-area-inset-top/.test(src),
    `${p} opts into the full screen with viewport-fit=cover but never pads ` +
    'the top — content sits under the status bar and notch');
  const footer = read('assets/tw.css').match(/(^|\})\s*footer\s*\{([^}]*)\}/);
  assert.ok(footer && /env\(safe-area-inset-bottom/.test(footer[2]),
    'the shared footer rule in assets/tw.css no longer pads the bottom inset, ' +
    'so on every desk the last line of the page sits under the home indicator');
}

/* ---- 3. touch targets ---------------------------------------------------- */
for (const p of PAGES) {
  const src = read(p);
  assert.ok(/@media \(pointer: coarse\)/.test(src),
    `${p} has no coarse-pointer block — its controls stay at mouse size on a phone`);
  /* 16px on form controls is what stops iOS zooming the page on focus; a
     select then sizes to its longest option, which is what widened the layout
     viewport, so the cap has to travel with the font size. */
  const coarse = (/@media \(pointer: coarse\)\{([\s\S]*?)\n  \}/.exec(src) || [])[1] || '';
  assert.ok(/font-size:\s*16px/.test(coarse),
    `${p} does not raise form controls to 16px, so iOS zooms the page when ` +
    'one takes focus');
  assert.ok(/select\{[^}]*max-width:\s*100%/.test(coarse),
    `${p} raises the control font without capping select width — a select ` +
    'sizes to its longest option and Safari shrinks the whole page to fit it');
}

/* ---- 4. the offline shell ------------------------------------------------ */
const sw = read('sw.js');
const shell = (/const SHELL = \[([\s\S]*?)\];/.exec(sw) || [])[1] || '';
const paths = [...shell.matchAll(/'([^']+)'/g)].map((m) => m[1]);
assert.ok(paths.length > 10, 'the service worker shell looks truncated');
/* PRETTY ROUTES ARE NOT FILES. The shell precaches `/pl` and `/today` as well
   as the .html behind them, because caches.match() matches on URL and a
   rewrite never fetched at install time is a miss offline. So a path counts as
   real if it is a file OR a rewrite in _redirects — and resolving it through
   _redirects rather than allow-listing it means a precached route whose rule
   is deleted still fails here. */
const rules = read('_redirects').split('\n')
  .map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split(/\s+/));
const rewritten = (p) => {
  const hit = rules.find((r) => r[0] === p && /^2\d\d$/.test(r[2] || '200'));
  return hit ? existsSync(join(root, hit[1])) : false;
};
const missing = paths.filter((p) => p !== '/'
  && !existsSync(join(root, p)) && !rewritten(p));
assert.equal(missing.length, 0,
  `the service worker precaches paths that are neither files nor rewrites: ${missing.join(', ')}`);
for (const p of PAGES) {
  assert.ok(paths.includes('/' + p),
    `${p} is not in the offline shell — installed on a phone it is a blank ` +
    'screen with no connection');
}
/* EVERY ASSET A PAGE LOADS IS IN THE SHELL. The existing check runs the other
   way — that nothing precached is missing from disk — and that direction
   cannot see a NEW module which no one added. assets/metric.js shipped
   unlisted, and because marketStripHtml() calls PLDMetric.label() directly, an
   installed app offline would not have degraded: it would have thrown a
   ReferenceError and taken the whole fixture card render with it. */
for (const p of PAGES) {
  const loaded = [...read(p).matchAll(/<script src="\/?(assets\/[^"]+)"/g)].map((m) => '/' + m[1]);
  const unshelled = loaded.filter((a) => !paths.includes(a));
  assert.deepStrictEqual(unshelled, [],
    `${p} loads ${unshelled.join(', ')} but the service worker does not ` +
    'precache it. Installed and offline, the script 404s — and a module the ' +
    'page calls directly takes the render down with it rather than degrading.');
}

/* EVERY PRETTY ROUTE, not just the files behind them. The shell is matched by
   URL, so a rewrite that was never fetched at install time is a cache miss
   offline and falls through to the "/" fallback — which means the reader taps
   "Serie A" and gets the home page, with nothing on screen saying the app is
   showing them something they did not ask for.
   sw.js has carried a comment saying exactly this since the Season calendar
   hit it, and /eflc, /laliga, /seriea, /booked, /record and /season were still
   missing: the note was written and the list was not fixed. The check above
   only verifies that entries which ARE listed exist, which is why three
   quarters of the app could be unreachable offline with this guard green.
   Read from _redirects so a new route is covered the day it is added. */
const REWRITES = readFileSync(join(root, '_redirects'), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split(/\s+/))
  /* 200 rewrites only. A 301/302 sends the browser to a URL that IS in the
     shell, so it needs no entry of its own; and /api/* is deliberately never
     intercepted. Splats cannot be precached as a literal URL. */
  .filter(([from, , code]) => code === '200' && from.startsWith('/')
    && !from.includes('*') && !from.startsWith('/api'))
  .map(([from]) => from);
/* Narrowed to the routes THE APP ITSELF LINKS TO. _redirects also carries
   typed-alias spellings — /championship, /la-liga, /serie-a, /premier-league —
   that nothing navigates to; someone who types one offline and gets the home
   page has not been misled by the app. A tapped link that does it has. So the
   rule is "every route reachable by following this app's own navigation",
   which stays true as pages gain and lose links without anyone maintaining a
   second list. */
const linked = new Set();
for (const p of PAGES) {
  for (const m of read(p).matchAll(/href="(\/[a-z0-9/-]*)"/g)) linked.add(m[1]);
}
const unshelledRoutes = REWRITES.filter((r) => linked.has(r) && !paths.includes(r));
assert.deepStrictEqual(unshelledRoutes, [],
  `the app links to ${unshelledRoutes.join(', ')} and _redirects serves them, `
  + 'but the service worker does not precache the route itself. Installed and '
  + 'offline, each one is a cache miss and silently renders the home page.');

/* addAll is atomic: one 404 rejects the install and the app has NO offline
   shell rather than one page fewer. With four desks in the list that stopped
   being an acceptable failure mode. */
assert.ok(!/\.addAll\(/.test(sw),
  'the service worker installs its shell with addAll — a single missing file ' +
  'then takes the entire PWA offline instead of costing it one page');
assert.ok(/\.add\([^)]*\)\.catch/.test(sw),
  'the service worker does not tolerate an individual precache miss');

/* THE FIXTURE GRID MUST BE ABLE TO SHRINK. A plain `1fr` track cannot go
   below its widest card's content, and in December 2026 one La Liga card's
   referee dropdown, sized to the longest official's name, pushed every card
   15px past a 390px phone. Every phone-width rule for .fx-grid uses
   minmax(0,1fr). */
{
  const tw = read('assets/tw.css');
  const phone = [...tw.matchAll(/@media \(max-width:\s*(\d+)px\)\s*\{\s*\.fx-grid\s*\{([^}]*)\}/g)];
  assert.ok(phone.length, 'assets/tw.css has no phone-width rule for .fx-grid');
  for (const m of phone) {
    assert.ok(/grid-template-columns:\s*minmax\(0,\s*1fr\)/.test(m[2]),
      `assets/tw.css: the .fx-grid rule under ${m[1]}px uses "${m[2].trim()}". A plain 1fr cannot shrink ` +
      'below its widest card, which is how a long referee name widened the La Liga page past the phone');
  }
}

/* A TABLE OF NUMBERS SCROLLS INSIDE ITSELF. The record's two tables have seven
   columns and sat straight in the page, so /record measured 393px on a 390px
   phone and the whole page slid sideways. Each needs a wrapper that scrolls,
   and one that may be narrower than what is in it. */
{
  const today = codeOnly(read('today.html')), css = read('assets/tw.css');
  const tables = [...today.matchAll(/'(<div class="rec-scroll"[^>]*>)?<table class="rec-table">/g)];
  assert.ok(tables.length >= 2, 'today.html no longer draws the record tables this checks');
  for (const m of tables) assert.ok(m[1], 'today.html: a record table is not inside .rec-scroll, so a phone page grows to its width');
  assert.equal((today.match(/<\/table><\/div>'/g) || []).length >= tables.length, true, 'today.html: a .rec-scroll wrapper is not closed');
  assert.match(css, /\.rec-scroll\{[^}]*min-width:0[^}]*overflow-x:auto/, 'assets/tw.css: .rec-scroll does not scroll, or cannot be narrower than its table');
}

/* THE NARROWEST SCREENS, 320 and 360. Capping a select's width only for touch
   left a narrow window with a mouse as wide as the select's longest option:
   Today's date picker reached 392px and a La Liga referee list 345px. And the
   Premier League top bar let its two buttons wrap into a stack at 320, half
   above the screen and half over the league switcher.
   Read as rules, not measured: `within` is every declaration that applies to
   exactly this selector at this width, whatever the pointer. */
{
  const within = (css, width, selector) => {
    const out = [];
    const re = /@media\s*\(\s*max-width:\s*(\d+)px\s*\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g;
    for (const m of css.matchAll(re)) {
      if (+m[1] < width) continue;
      for (const r of m[2].matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (r[1].split(',').some((x) => x.trim() === selector)) out.push(r[2]);
      }
    }
    return out.join(';');
  };
  const css = codeOnly(read('assets/tw.css'));
  for (const w of [320, 360, 390, 391, 422]) {
    assert.match(within(css, w, 'select'), /max-width:\s*100%/,
      `assets/tw.css: nothing stops a select growing past a ${w}px screen without touch, so its longest option widens the page`);
  }
  assert.match(within(css, 320, '.rec-arrow'), /margin:\s*0 \.1rem/,
    'assets/tw.css: a track record row with a Championship badge is wider than a 320px screen');
  for (const p of PAGES) {
    assert.ok(/<link[^>]+href="\/?assets\/tw\.css/.test(read(p)), `${p} does not load assets/tw.css, so its selects are not capped`);
  }
  const pl = codeOnly(read('index.html'));
  assert.match(within(pl, 320, '.tb-right'), /flex-wrap:\s*nowrap/,
    'index.html: the top bar buttons can wrap at 320px, which stacks them off the top of the screen');
  /* Not wrapping is only safe if they fit. In a 300px row the menu button (44),
     the mark and its gap (33) and the two buttons (96) leave 127px for the
     wordmark and the three gaps, which its full 121px does not. */
  const word = /(?:^|;)\s*width:\s*(\d+)px/.exec(within(pl, 320, '.tb-logo .bd-word'));
  assert.ok(word && +word[1] <= 105,
    'index.html: the wordmark is not made smaller at 320px, so the top bar buttons are pushed off the screen');
}

console.log(
  `check-mobile OK: ${PAGES.length} pages installable and share-sheet capable, ` +
  `no bare download anchors, ${paths.length} shell entries all present`
);
