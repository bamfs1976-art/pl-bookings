/* Flag & Card: service worker (PWA)
   Precaches the app shell so it launches offline, and serves static assets
   cache-first. Live FPL data (/api/fpl/*) and Supabase calls are never
   touched here — the app's own data layer decides what is fresh vs cached. */

const VERSION = 'plb-v58';
/* Every desk, not just the Premier League one. The shell decides what opens
   with no connection: installed on a phone, a page missing from here is a
   blank screen on the Underground even though it works perfectly on wifi.
   The three newer desks and the shared modules were never added when they
   were built, so the app was installable but only one quarter offline. */
const SHELL = [
  '/',
  /* THE PRETTY ROUTES, not just the files behind them. `caches.match(req)`
     matches on URL, so a rewrite that was never fetched at install time is a
     cache miss offline and falls through to the fallback below — which meant
     tapping "Season calendar" on the Underground silently produced the
     Premier League desk. */
  '/pl',
  '/matches',
  '/today',
  '/accas',
  '/derbies',
  /* THE OTHER THREE DESKS AND THE OTHER THREE VIEWS, which this list had never
     carried even though the comment above is precisely about them. _redirects
     rewrites /eflc, /laliga and /seriea to their pages and /booked, /record
     and /season to today.html; none was ever fetched at install time, so each
     was a cache miss offline and fell through to the fallback. Installed on a
     phone with no connection, tapping "Serie A" in the league bar produced the
     Premier League home page — the exact failure the Season calendar had, left
     in place for three quarters of the app. */
  '/eflc',
  '/laliga',
  '/seriea',
  '/booked',
  '/record',
  '/season',
  /* Europe. The route, because the Champions League ties are a view of
     today.html and `caches.match` matches on URL. */
  '/europe',
  /* One match. Its address carries a query, which the offline fallback drops. */
  '/match',
  '/cards',
  /* The corners area and its three other tabs, one file behind all four. */
  '/corners',
  '/corners/accas',
  '/corners/clubs',
  '/corners/method',
  '/index.html',
  '/today.html',
  '/eflc.html',
  '/laliga.html',
  '/seriea.html',
  '/corners.html',
  '/data-frame.html',
  '/data/pl_data.js',
  '/data/ref_history.js',
  '/data/h2h.js',
  '/data/eflc_h2h.js',
  '/data/laliga_h2h.js',
  '/data/seriea_h2h.js',
  '/data/model.js',
  '/data/sim_model.js',
  '/data/core_insights.js',
  '/data/eflc_data.js',
  '/data/eflc_fixtures.js',
  '/data/eflc_fxstats.js',
  '/data/laliga_data.js',
  '/data/laliga_fixtures.js',
  '/data/laliga_fxstats.js',
  '/data/seriea_data.js',
  '/data/seriea_fixtures.js',
  '/data/seriea_fxstats.js',
  /* Corner chances from the market, and the test figures the corners pages quote. */
  '/data/corner_odds.js',
  '/research/corners/result.json',
  /* The Champions League tie list, written once a day by data/harvest_ucl.py.
     Listed only once the file existed. Each entry is cached on its own, so a
     missing one costs that file and not the whole shell. */
  '/data/ucl_ties.js',
  '/data/pl_fixtures.js',
  /* Who is out. Prices use it. */
  '/data/pl_injuries.js',
  '/data/eflc_injuries.js',
  '/data/laliga_injuries.js',
  '/data/seriea_injuries.js',
  '/data/pl_fxstats.js',
  /* The 2025/26 match record the Methodology view scores the model against.
     Offline it is the difference between a backtest and an apology. */
  '/data/pl_backtest_2526.js',
  '/assets/accas.js',
  '/assets/clubcolours.js',
  '/assets/rotation.js',
  '/assets/core.js',
  '/assets/corners.js',
  '/assets/cornersviews.js',
  '/assets/save.js',
  '/assets/leaguebar.js',
  '/assets/profile.js',
  '/assets/share.js',
  '/assets/statpack.js',
  '/assets/linelog.js',
  '/assets/inplay.js',
  '/assets/why.js',
  '/assets/refalerts.js',
  '/assets/plmodel.js',
  '/assets/pricing.js',
  '/assets/targets.js',
  '/assets/suspension.js',
  '/assets/metric.js',
  '/assets/refpicker.js',
  '/assets/a11y.js',
  '/assets/livecards.js',
  '/assets/charts.js',
  '/assets/push.js',
  '/assets/price.js',
  /* The library-backed modules. index.html calls all four directly, so a 404
     here is not a missing feature, it is a throw during boot. */
  '/assets/cardmodel.js',
  '/assets/screener.js',
  '/assets/backtest.js',
  '/assets/adminimport.js',
  /* The Supabase client, vendored and deferred. Offline, sign-in cannot reach
     the project anyway, but a 404 here would throw at the script tag rather
     than fail quietly in initAuth. */
  '/assets/vendor/supabase.js',
  /* Tabulator, loaded by index.html the first time the Screener opens. Not a
     <script src> in the markup, so nothing else lists it: without this entry
     the installed app opens the Screener offline to "could not be loaded". */
  '/assets/vendor/tabulator.js',
  '/icons/icon-16.png',
  '/icons/icon-32.png',
  '/assets/palette.js',
  '/assets/shell.js',
  '/assets/tour.js',
  '/assets/tw.css',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/favicon.ico',
  '/logo.svg',
  /* The brand sprite. Every page header draws its mark and wordmark from
     this one file, so without it the offline shell has no name in the bar. */
  '/icons/brand.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  /* Cached one at a time, because the all-in-one call is atomic: a single 404
     rejects the whole promise, the install fails, and the app has no offline
     shell at all — so a renamed data file would take the entire PWA down
     rather than costing it one page. With 28 entries across four desks that
     stopped being an acceptable trade. Each miss is skipped; the rest install. */
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* Never intercept the API or cross-origin calls (Supabase, CDNs) —
     freshness is the data layer's job. */
  if (url.pathname.startsWith('/api/')) return;
  if (url.origin !== self.location.origin) return;

  /* Code and data (the page, the scripts, the dataset, the model, the CSS):
     network-first so a deploy reaches the app immediately and index.html can
     never end up newer than the core.js it depends on. Falls back to cache
     when offline. Everything under /data, /assets or /research, plus .js/.css/.html and
     the manifest, is treated as code. */
  const p = url.pathname;
  const isCode = req.mode === 'navigate' ||
    p === '/' || p === '/manifest.webmanifest' ||
    p.startsWith('/data/') || p.startsWith('/assets/') || p.startsWith('/research/') ||
    /\.(?:js|css|html|webmanifest)$/.test(p);

  if (isCode) {
    /* Kept without the #part. The worker is given the whole address, and an
       emailed account link carries its sign-in token there. */
    const key = url.hash ? url.href.slice(0, -url.hash.length) : req;
    e.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(key, copy)).catch(() => {});
        return res;
      /* Last resort is `/` — the home page. It used to be '/index.html', which
         WAS the home page until today's matches took that URL; leaving it
         would have made the offline fallback the Premier League desk, a page
         the reader did not ask for and cannot tell is a fallback.

         Before that, a page load tries its own path without the query: the
         shell holds /corners/clubs, not /corners/clubs?lg=PL&c=ARS. The path
         still has to match, so one page never stands in for another. */
      }).catch(() => caches.match(req)
        .then((hit) => hit || (req.mode === 'navigate' ? caches.match(req, { ignoreSearch: true }) : undefined))
        .then((hit) => hit || caches.match('/')))
    );
    return;
  }

  /* Everything else (icons, logos, images): cache-first, then network. */
  e.respondWith(
    caches.match(req).then((hit) =>
      hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      })
    )
  );
});

/* ── Web Push ──────────────────────────────────────────────────────────
   Referee appointments for watchlisted players. The payload is JSON from
   netlify/functions/push-cron.js: {title, body, url, tag}.

   EVERY BRANCH SHOWS SOMETHING. A push event that resolves without calling
   showNotification is a visible failure on Android and iOS — the browser
   posts its own "This site has been updated in the background" notice
   instead, which looks like a bug to the reader and cannot be styled or
   suppressed. So a malformed or empty payload still shows the generic
   fallback rather than returning early. */
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = {}; }
  const title = d.title || 'Flag & Card';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || 'A referee appointment has been published.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    /* Tagged per fixture so a re-appointment REPLACES the earlier notice for
       that match rather than stacking a second, contradictory one. */
    tag: d.tag || 'plb',
    renotify: true,
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || '/';
  /* Focus an open tab rather than opening a second one. A notification that
     opens a duplicate desk every time is how people end up with nine tabs and
     no alerts. */
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) {
          if ('navigate' in c) { try { c.navigate(target); } catch (_) {} }
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
