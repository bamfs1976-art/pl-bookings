#!/usr/bin/env node
/* One name everywhere a reader can see it, and nothing a reader has saved lost
 * to it.
 *
 * The site was renamed Flag & Card in December 2026. A rename fails quietly in
 * two directions, and this checks both:
 *
 *   1. THE OLD NAME IS LEFT BEHIND. In a page title, a share card, a phone
 *      icon's label, a notification, a file name or a link. A share card is the
 *      worst of these: it leaves the site and cannot be corrected afterwards.
 *   2. THE NEW NAME REACHES SOMETHING IT MUST NOT. A browser's storage key, a
 *      database table, an /api/ path, the connector's id or a calendar event's
 *      id. Change any of those and a reader's picks, stars, notes, alerts or
 *      connector are gone, with no error anywhere. The FROZEN lists below were
 *      read from the site as it stood before the rename.
 *
 *     node scripts/check-brand.mjs
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const problems = [];
const bad = (m) => problems.push(m);
const ok = (c, m) => { if (!c) bad(m); };

const NAME = 'Flag & Card', ADDRESS = 'flagandcard.netlify.app';

/* ---- 1. the old names are gone ------------------------------------------ */
const OLD = /Bookings Desk|BOOKINGS DESK|BookingsDesk|bookings?desk\.netlify|bookingsdesk|Matchday Desk|MATCHDAY DESK|matchday-desk|plbookings\.netlify\.app/g;
/* Every exception, with how many times it may appear and why. */
const ALLOWED = {
  /* The contact address push services were given when alerts were first set up.
     Changing it is a decision about the alerts, not about the name. */
  'netlify/functions/push-cron.js': [['mailto:alerts@plbookings.netlify.app', 1]],
  /* The live check has to work on either side of the change of address. */
  '.github/workflows/live-check.yml': [['https://bookingsdesk.netlify.app', 1]],
};
const SKIP = new Set(['scripts/check-brand.mjs']);
function walk(dir, out = []) {
  for (const f of readdirSync(join(root, dir))) {
    const p = join(dir, f);
    if (f === 'vendor' || f === 'node_modules') continue;
    if (statSync(join(root, p)).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const TEXT = /\.(html|js|mjs|cjs|css|svg|webmanifest|toml|yml|yaml|json|py|sh|txt)$|^_(redirects|headers)$/;
const files = [
  ...readdirSync(root).filter((f) => statSync(join(root, f)).isFile()),
  ...['assets', 'icons', 'netlify', '.github', 'scripts', 'tests', 'data', '.claude'].flatMap((d) => (existsSync(join(root, d)) ? walk(d) : [])),
].map((f) => f.split('\\').join('/')).filter((f) => TEXT.test(f) || f === 'README.md' || f === 'CLAUDE.md' || f.endsWith('SKILL.md'));
ok(files.length > 100, `only ${files.length} files found to read, so this check has lost the site`);

for (const f of files) {
  if (SKIP.has(f)) continue;
  let src = read(f);
  for (const [text, n] of ALLOWED[f] || []) {
    const seen = src.split(text).length - 1;
    ok(seen === n, `${f}: "${text}" appears ${seen} times, expected ${n}`);
    src = src.split(text).join('');
  }
  const lines = src.split('\n');
  lines.forEach((l, i) => {
    const m = l.match(OLD);
    if (m) bad(`${f}:${i + 1}: the old name "${m[0]}"`);
  });
}

/* ---- 2. the new name is written the right way in each place ------------- */
const pages = readdirSync(root).filter((f) => f.endsWith('.html') && f !== 'data-frame.html');
ok(pages.length >= 6, `only ${pages.length} pages found`);
for (const f of pages) {
  const src = read(f);
  const title = (/<title>([^<]*)<\/title>/.exec(src) || [])[1] || '';
  ok(/^Flag &amp; Card( · .+)?$/.test(title), `${f}: the page title is "${title}"`);
  ok(/<meta name="apple-mobile-web-app-title" content="Flag &amp; Card">/.test(src)
    || !/apple-mobile-web-app-title/.test(src), `${f}: the iPhone home screen label is not the name`);
  ok(/Flag &amp; Card/.test(src.replace(/<title>[^<]*<\/title>/, '')), `${f}: the name appears only in the title`);
}
for (const f of files) {
  if (SKIP.has(f)) continue;
  const src = read(f);
  if (/&amp;amp;/.test(src.replace(/['"]&amp;amp;['"]/g, ''))) bad(`${f}: an ampersand is escaped twice`);
  if (/\.svg$/.test(f) && /Flag & Card/i.test(src.replace(/<!--[\s\S]*?-->/g, ''))) bad(`${f}: a bare & makes this SVG unreadable`);
  /* In scripts, JSON and the manifest the name is text, not HTML. The escaped
     form would be printed as "&amp;" on a card, a title or a notification. */
  if (/\.(js|mjs|webmanifest|json)$/.test(f) && !/^(scripts|tests)\//.test(f)) {
    src.split('\n').forEach((l, i) => {
      if (/Flag &amp; Card/i.test(l) && !/aria-label="Flag &amp; Card/.test(l)) bad(`${f}:${i + 1}: "&amp;" where the name is plain text`);
    });
  }
}
/* A page's own scripts: canvas text and document.title are plain text too. */
for (const f of pages) {
  read(f).split('\n').forEach((l, i) => {
    if (/(fillText|document\.title|setAttribute|console\.|bits\.push)[^\n]*Flag &amp; Card/i.test(l)) bad(`${f}:${i + 1}: "&amp;" where the name is plain text`);
  });
}

{
  /* The titles and descriptions the Premier League views set are plain text. */
  const meta = (/ROUTE_META\s*=\s*\{[\s\S]*?\n\s*\};/.exec(read('index.html')) || [''])[0];
  ok(meta.length > 200, 'index.html: ROUTE_META was not read');
  ok(!/&amp;/.test(meta), 'index.html: "&amp;" in ROUTE_META, where the text is plain');
}

/* Titles set by script: seven Premier League views and nine Today views. */
{
  const t = read('today.html');
  const block = (/document\.title = route[\s\S]*?;\n/.exec(t) || [''])[0];
  const titles = [...block.matchAll(/[?:]\s*(['"])(.*?)\1(?=\s*[\n;])/g)].map((m) => m[2]);
  ok(titles.length >= 8, `today.html: read only ${titles.length} titles`);
  for (const s of titles) ok(/^Flag & Card · \S/.test(s), `today.html: the title "${s}"`);
  ok(/document\.title="Flag & Card · "\+m\.t/.test(read('index.html')), 'index.html: a view\'s title does not start with the name');
}

/* ---- 3. phone app and notifications ------------------------------------- */
{
  const m = JSON.parse(read('manifest.webmanifest'));
  ok(m.name.startsWith(NAME), `manifest: name is "${m.name}"`);
  ok(m.short_name === NAME, `manifest: short_name is "${m.short_name}"`);
  /* An installed app is recognised by these. */
  ok(!('id' in m), 'manifest: an id was added, which makes an installed app a different app');
  ok(m.start_url === FROZEN_START(), `manifest: start_url is "${m.start_url}"`);
  const sw = read('sw.js');
  const v = Number((/const VERSION = 'plb-v(\d+)'/.exec(sw) || [])[1]);
  ok(v >= 45, 'sw.js: VERSION must keep the plb- prefix and be 45 or more, or phones keep the old name');
  ok(/'Flag & Card'/.test(sw), 'sw.js: a notification with no title does not carry the name');
}
function FROZEN_START() { return '/'; }

/* ---- 4. share cards ----------------------------------------------------- */
{
  const box = { console, setTimeout, Promise, URL, document: { createElement: () => ({}) } };
  box.window = box; box.self = box; box.globalThis = box;
  vm.createContext(box);
  vm.runInContext(read('assets/share.js'), box);
  const T = box.PLDShare.THEMES;
  const want = {
    PL: ['PREMIER LEAGUE', 'PL BOOKINGS', 'flag-and-card-pl'],
    EFLC: ['EFL CHAMPIONSHIP', 'CHAMPIONSHIP BOOKINGS', 'flag-and-card-eflc'],
    LL: ['LA LIGA', 'LA LIGA BOOKINGS', 'flag-and-card-laliga'],
    SA: ['SERIE A', 'SERIE A BOOKINGS', 'flag-and-card-seriea'],
    ALL: ['ALL LEAGUES', 'FLAG & CARD', 'flag-and-card'],
    UCL: ['CHAMPIONS LEAGUE', 'CHAMPIONS LEAGUE', 'flag-and-card-ucl'],
  };
  ok(T && Object.keys(T).sort().join() === Object.keys(want).sort().join(), 'share.js: the set of card themes changed');
  for (const [k, [lg, mark, slug]] of Object.entries(want)) {
    const t = (T && T[k]) || {};
    ok(t.strap === `FLAG & CARD · ${lg}`, `share.js ${k}: the strap is "${t.strap}"`);
    ok(t.mark === mark, `share.js ${k}: the wordmark is "${t.mark}"`);
    ok(t.slug === slug, `share.js ${k}: the file name starts "${t.slug}"`);
  }
  /* The mark itself: a card on a pole, cut by three rising bars. Its corners
     are recorded and read back with the rule it is filled with. A pole drawn as
     a second shape would leave a hole where it crosses the card. */
  {
    const paths = []; let rule = null, tilt = null;
    const pt = (a, b) => paths[paths.length - 1].push([a, b]);
    const x = { save() {}, restore() {}, translate() {}, rotate(a) { tilt = a; }, beginPath() { paths.length = 0; }, closePath() {},
      moveTo(a, b) { paths.push([]); pt(a, b); }, lineTo: pt, arcTo: pt, fill(r) { rule = r; } };
    box.PLDShare.drawMark(x, 0, 0, 301.8);
    const filled = (a, b) => paths.reduce((n, p) => {
      let inside = false;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const [xi, yi] = p[i], [xj, yj] = p[j];
        if (yi > b !== yj > b && a < ((xj - xi) * (b - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return n + inside;
    }, 0) % 2 === 1;
    const at = (a, b) => filled(a - 69, b - 141.2);
    ok(paths.length === 4 && rule === 'evenodd' && Math.abs(tilt - Math.PI / 12) < 1e-9, 'share.js: the mark is not one outline with three holes, tilted 15 degrees');
    for (const [a, b, want, what] of [[12, 100, true, 'the pole where it meets the card'], [12, 200, true, 'the foot of the card on the pole'], [12, 290, true, 'the pole'],
      [80, 260, false, 'the space beside the pole'], [80, 30, true, 'the card'], [44, 165, false, 'the short bar'], [44, 120, true, 'the card above the short bar'],
      [78, 150, false, 'the middle bar'], [112, 90, false, 'the tall bar'], [112, 205, true, 'the card below the bars']]) {
      ok(at(a, b) === want, `share.js: the mark is wrong at ${what}`);
    }
  }
  ok(box.PLDShare.SITE === ADDRESS, `share.js: cards print the address "${box.PLDShare.SITE}"`);
  ok((read('index.html').match(/"FLAG & CARD · PREMIER LEAGUE"/g) || []).length === 2, 'index.html: its two card headings do not carry the name');
  ok(!/fanned/.test(read('index.html')), 'index.html: its own cards still draw the fanned cards, the logo before last');
  /* The five cards index.html draws itself. A long title must stop before the
     mark, and the footer, which carries the 18+ line, before the wordmark. */
  {
    const html = read('index.html');
    const src = ['shareBrandBand', 'shareFooter'].map((n) => (html.match(new RegExp('\\nfunction ' + n + '\\([\\s\\S]*?\\n}\\n')) || [''])[0]).join('');
    const drawn = []; let wide = 0.56; const px = (f) => +(/([\d.]+)px/.exec(f) || [0, 0])[1];
    const x = { font: '', textAlign: 'left', createLinearGradient: () => ({ addColorStop() {} }), fillRect() {},
      measureText(t) { return { width: String(t).length * px(this.font) * wide }; },
      fillText(t, a, y) { const w = this.measureText(t).width; drawn.push({ t, y, l: this.textAlign === 'right' ? a - w : a, r: this.textAlign === 'right' ? a : a + w }); } };
    const c = vm.createContext({ x, drawCardsMark() {}, note: '' });
    vm.runInContext(src, c);
    for (wide of [0.5, 0.53, 0.56, 0.6, 0.64]) {
      drawn.length = 0;
      vm.runInContext('shareBrandBand(x,1080,64,"b","d","Wolverhampton Wanderers v Brighton & Hove Albion","s")', c);
      const title = drawn.find((d) => d.y === 126);
      ok(title && title.t.startsWith('Wolverhampton Wanderers v ') && title.r <= 940, `index.html: a long card title runs to ${title && Math.round(title.r)}, into the mark at 955`);
    }
    wide = 0.56;
    const notes = [...html.matchAll(/shareFooter\(x,W,P,H,body,disp,"([^"]+)"(?:,cardMeta\(\))?\)/g)].map((m) => m[1]);
    ok(notes.length === 4, `index.html: expected four cards with the shared footer, found ${notes.length}`);
    /* The three beside the other leagues' cards on /cards take the shared foot. */
    ok((html.match(/,cardMeta\(\)\);/g) || []).length === 3, 'index.html: the booking heat, booking board and refs cards have not all got the shared foot');
    { const given = []; c.PLDShare = { cardFoot: (...a) => given.push(a) }; c.window = c; drawn.length = 0;
      vm.runInContext('shareFooter(x,1080,64,1350,"b","d","n",{resultsTo:"2026-12-29"})', c);
      ok(given.length === 1 && given[0][1] === 'PL' && given[0][2].resultsTo === '2026-12-29' && given[0][3] === 'n' && !drawn.length, 'index.html: the shared foot is not drawn, or both are');
      delete c.PLDShare; }
    for (const n of ['exportGameweekPNG', 'exportBookingBoardPNG', 'exportRefsToWatchPNG']) {
      const body = (html.match(new RegExp('\\nasync function ' + n + '\\([\\s\\S]*?\\n}\\n')) || [''])[0].replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '').replace(/toast\([^\n]*/g, '');
      ok(body && !/[\u2013\u2014]|hottest/i.test(body), `index.html: ${n} has a dash or "hottest" in its words`);
    }
    for (const n of notes) {
      drawn.length = 0; c.note = n; vm.runInContext('shareFooter(x,1080,64,1350,"b","d",note)', c);
      const mark = drawn.find((d) => d.t === 'PL BOOKINGS'), foot = drawn.find((d) => /^18\+/.test(d.t));
      ok(mark && foot && /begambleaware\.org/.test(foot.t) && foot.t.includes(n) && foot.r < mark.l, `index.html: the footer "${n.slice(0, 30)}..." runs under the wordmark`);
    }
  }
  /* Every card's file name. A literal or template ending .png that is handed
     to a download has to start with the name. */
  let names = 0;
  for (const f of ['index.html', 'today.html', 'eflc.html', 'laliga.html', 'seriea.html', 'corners.html', 'assets/share.js']) {
    read(f).split('\n').forEach((l, i) => {
      if (!/\.png[`'"]/.test(l) || !/dlBlob\(|download\(|building\(|filename:/.test(l)) return;
      names++;
      ok(/['"`]flag-and-card|filename: \(?(base|th\.slug|theme\()/.test(l), `${f}:${i + 1}: a card saved without the name: ${l.trim().slice(0, 110)}`);
    });
  }
  ok(names >= 10, `only ${names} card file names found, so this check has lost them`);
}

/* ---- 5. one address, held in one place per program ---------------------- */
{
  const require = createRequire(import.meta.url);
  const C = require('../assets/core.js');
  ok(C.SITE === ADDRESS, `core.js: SITE is "${C.SITE}"`);
  ok(C.PACK_FOOTER.endsWith(ADDRESS), 'core.js: the stats pack footer does not print the address');
  const OTHER = new Set(['gameweekedge.netlify.app', 'plsimulation.netlify.app', 'cornersdesk.netlify.app', 'playerbookings.netlify.app']);
  for (const f of files) {
    if (SKIP.has(f)) continue;
    let src = read(f);
    for (const [text] of ALLOWED[f] || []) src = src.split(text).join('');
    for (const m of src.matchAll(/\b([a-z0-9-]+\.netlify\.app)\b/g)) {
      ok(m[1] === ADDRESS || m[1].endsWith('--' + ADDRESS) || OTHER.has(m[1]), `${f}: an unknown address, ${m[1]}`);
    }
  }
  /* Nothing a page loads or fetches may name the address: the same files are
     served from the old one until the switch, and a preview from its own. */
  for (const f of [...pages, 'data-frame.html', 'sw.js', ...walk('assets').filter((x) => x.endsWith('.js'))]) {
    read(f).split('\n').forEach((l, i) => {
      if (/https:\/\/flagandcard\.netlify\.app/.test(l) && !/<meta (property|name)="(og|twitter):/.test(l)) {
        bad(`${f}:${i + 1}: a page depends on the full address, so it fails at any other one`);
      }
    });
  }
}

/* ---- 6. FROZEN: what must not be renamed -------------------------------- */
const KEYS = {
  'index.html': ['plb_signup_asked', 'pl_desk_v1', 'pl_desk_theme', 'pld_odds_v1', 'plb_fpl_v1', 'pl_desk_apview', 'pl_desk_acc_v1', 'pl_desk_refs_v1',
    'pl_desk_folded', 'pl_desk_wl_shut', 'pl_desk_gw_view', 'pl_desk_v1_backup', 'pl_desk_density', 'pl_desk_tour_seen_v2',
    'pl_desk_hint_seen_v1', 'pl_desk_ref_mode', 'pl_desk_legend_open'],
  'today.html': ['md-sort', 'today_desk_theme'],
  'corners.html': ['today_desk_theme'],
  'eflc.html': ['eflc_desk_theme', 'eflc_desk_watch_v1', 'eflc_desk_notes_v1', 'eflc_desk_refs_v1', 'eflc_tour_v1'],
  'laliga.html': ['laliga_desk_theme', 'laliga_desk_watch_v1', 'laliga_desk_notes_v1', 'laliga_desk_refs_v1', 'laliga_tour_v1'],
  'seriea.html': ['seriea_desk_theme', 'seriea_desk_watch_v1', 'seriea_desk_notes_v1', 'seriea_desk_refs_v1', 'seriea_tour_v1'],
  'assets/linelog.js': ['bd_lines_v1'],
};
for (const [f, keys] of Object.entries(KEYS)) {
  const src = read(f);
  for (const k of keys) ok(src.includes(`'${k}'`) || src.includes(`"${k}"`), `${f}: the storage key ${k} has gone, and what readers saved under it with it`);
}
/* The Beginner or Expert choice is saved under each desk's own short code. */
ok(/\(cfg\.code \|\| 'x'\) \+ '_density'/.test(read('assets/shell.js')), 'shell.js: the key for the Beginner or Expert choice changed');
/* No key may be read or written that is not listed above: a renamed key would
   otherwise pass as a new one beside an unused old one. */
{
  const known = new Set(Object.values(KEYS).flat());
  for (const f of [...pages, 'sw.js', ...walk('assets').filter((x) => x.endsWith('.js'))]) {
    const src = read(f);
    for (const m of src.matchAll(/localStorage\.(?:get|set|remove)Item\(\s*(['"]?)([\w.-]+)/g)) {
      if (m[1]) { ok(known.has(m[2]), `${f}: the storage key "${m[2]}" is not on the list in check-brand.mjs`); continue; }
      const defs = [...src.matchAll(new RegExp(`\\b${m[2].replace(/\./g, '\\.')}\\s*=\\s*(['"])([^'"]+)\\1`, 'g'))].map((d) => d[2]);
      for (const d of defs) ok(known.has(d), `${f}: the storage key "${d}" is not on the list in check-brand.mjs`);
    }
  }
}
const SLUGS = { 'eflc.html': 'eflc-bookings', 'laliga.html': 'laliga-bookings', 'seriea.html': 'seriea-bookings' };
for (const [f, s] of Object.entries(SLUGS)) ok(read(f).includes(`var LEAGUE_SLUG = '${s}';`), `${f}: LEAGUE_SLUG is no longer ${s}`);
const CODES = { 'eflc.html': 'CB', 'laliga.html': 'LL', 'seriea.html': 'SA' };
for (const [f, c] of Object.entries(CODES)) ok(read(f).includes(`code: '${c}', name:`), `${f}: the desk code ${c} changed, which loses the Beginner or Expert choice`);

const TABLES = {
  'index.html': ['plb_picks'],
  'today.html': ['plb_accas', 'plb_acca_legs'],
  'netlify/lib/record.mjs': ['plb_accas', 'plb_acca_legs'],
  'netlify/functions/insights.js': ['plb_ai_usage'],
  'netlify/functions/model-calibration.js': ['plb_card_predictions'],
  'netlify/functions/match-record.js': ['plb_match_predictions'],
  'netlify/functions/push-cron.js': ['plb_push_state', 'plb_push_subs'],
  'netlify/functions/push-subscribe.js': ['plb_push_subs'],
  'netlify/functions/push-unsubscribe.js': ['plb_push_subs'],
};
for (const [f, ts] of Object.entries(TABLES)) for (const t of ts) ok(new RegExp(`\\b${t}\\b`).test(read(f)), `${f}: the table ${t} is no longer read or written`);

const API = ['fpl/*', 'insights', 'model-calibration', 'match-record', 'live-cards', 'push-key', 'push-subscribe', 'push-unsubscribe'];
{
  const rules = read('_redirects').split('\n').map((l) => l.trim().split(/\s+/));
  for (const a of API) ok(rules.some((r) => r[0] === `/api/${a}` && r[1] === `/.netlify/functions/${a.replace('/*', '')}` && r[2] === '200'), `_redirects: /api/${a} is not routed`);
}
for (const [f, uid] of [['index.html', '`UID:plb-${fx.id}-${player?"p":"m"}@bookings-desk`'], ['assets/profile.js', "'@bookings-desk'"]]) {
  ok(read(f).includes(uid), `${f}: a calendar event's id changed, so saving it again adds a second event`);
}

/* The connector. Its id and tool names are how an assistant finds it. */
{
  const F = await import('../netlify/functions/mcp.mjs');
  const TOOLS = ['bookings_round_picks', 'bookings_player', 'bookings_fixture', 'bookings_referee', 'bookings_accas', 'bookings_record'];
  ok(F.SERVER.name === 'bookings-desk', `connector: the id is "${F.SERVER.name}"`);
  ok(F.config.path === '/api/mcp', `connector: the path is "${F.config.path}"`);
  ok(F.TOOLS.map((t) => t.name).join() === TOOLS.join(), 'connector: a tool was renamed');
  ok(F.SERVER.title === NAME, `connector: the title is "${F.SERVER.title}"`);
  ok(F.SERVER.instructions.startsWith(NAME + ' '), 'connector: the instructions do not start with the name');
  /* It answers with the address it was asked at, so its links work before the
     switch, after it, and on a preview. */
  for (const site of ['https://flagandcard.netlify.app', 'https://deploy-preview-1--flagandcard.netlify.app']) {
    const b = await (await F.default(new Request(site + '/api/mcp'))).json();
    ok(b.site === site && b.add_to_claude.endsWith(site + '/api/mcp'), `connector: asked at ${site}, it answers with ${b.site}`);
  }
  const odd = await (await F.default(new Request('https://example.com/api/mcp'))).json();
  ok(odd.site === 'https://' + ADDRESS, 'connector: it repeats back an address that is not a Netlify one');
}

/* ---- 7. the forwarding site for the old address ------------------------- */
{
  const dir = 'ops/old-address/';
  ok(existsSync(join(root, dir + '_redirects')) && existsSync(join(root, dir + 'sw.js')), `${dir} is missing its rules or its service worker`);
  if (existsSync(join(root, dir + '_redirects')) && existsSync(join(root, dir + 'sw.js'))) {
    const rules = read(dir + '_redirects').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/));
    const at = 'https://' + ADDRESS;
    const want = [
      ['/mcp', at + '/api/mcp', '200'], ['/api/*', at + '/api/:splat', '200'],
      ['/.netlify/functions/*', at + '/.netlify/functions/:splat', '200'], ['/data/*', at + '/data/:splat', '200'],
      ['/*', at + '/:splat', '302'],
    ];
    ok(JSON.stringify(rules) === JSON.stringify(want), `${dir}_redirects: ${JSON.stringify(rules)}`);
    ok(readdirSync(join(root, dir)).every((f) => ['_redirects', 'sw.js', 'netlify.toml'].includes(f)), `${dir} holds a file that would be served instead of being forwarded`);
    const w = read(dir + 'sw.js');
    ok(/registration\.unregister\(\)/.test(w) && /caches\.delete/.test(w) && !/'fetch'/.test(w), `${dir}sw.js does not take the old app away`);
  }
  /* Netlify publishes this whole repository. The forced rule keeps the folder
     off the real site, where its service worker has no business. */
  const first = read('_redirects').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  ok(/^\/ops\/\*\s+\/data-not-found\.txt\s+404!$/.test(first[0]), '_redirects: the first rule must keep /ops/ off the site');
}

if (problems.length) {
  console.error(`check-brand: ${problems.length} problem(s)`);
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log(`brand: ok. ${files.length} files carry only the new name, 6 card themes, ${Object.values(KEYS).flat().length} storage keys, `
  + `${new Set(Object.values(TABLES).flat()).size} tables, ${API.length + 1} /api paths, 6 connector tools and 2 calendar ids unchanged`);
