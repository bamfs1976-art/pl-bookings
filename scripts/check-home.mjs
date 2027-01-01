// Guard for the homepage, `/`, and for the match list it took the address from.
//
// `/` opens on the day's standouts: four picks taken from the rows the match
// list prices. The list itself lives at /matches. Both are views of today.html.
//
// The ways this goes wrong quietly: the script not knowing the new route and
// building the whole list underneath it; an old link with a date in it landing
// on a page that ignores the date; a rarely used, doubtful or absent player
// leading the page; last season's minutes printed as this season's; a title
// that says today over another day's matches; and a league that failed to load
// being passed over without a word. So the page's own scripts are run here, in
// the order the page loads them, against a small stand-in for the document.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

/* Kick-off times are printed in the reader's own time, as the list prints them. */
process.env.TZ = 'Europe/London';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const src = read('today.html');
const markup = src.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '');
const inline = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const headScript = inline.find((s) => s.includes("setAttribute('data-route'"));
const pageScript = inline.find((s) => s.includes('function readFrames('));
assert.ok(headScript && pageScript, 'today.html has lost its head script or its page script');
const files = [...src.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
const text = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/&#39;|&rsquo;|\u2019/g, "'").replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim();

/* ---- a league's data, as its frame publishes it -------------------------- */
const LEAGUES = { pl: 'PL', eflc: 'EFLC', laliga: 'LALIGA', seriea: 'SERIEA' };
function shipped(key) {
  const ctx = vm.createContext({});
  ctx.window = ctx;
  const parts = key === 'pl' ? ['data/model.js', 'data/sim_model.js'] : [];
  for (const f of parts.concat(['data', 'fixtures', 'bookings', 'fxstats', 'injuries'].map((n) => `data/${key}_${n}.js`))) {
    if (existsSync(join(root, f))) vm.runInContext(read(f), ctx);
  }
  const get = (n) => vm.runInContext(`typeof ${n} === 'undefined' ? null : ${n}`, ctx);
  const N = LEAGUES[key];
  /* A plain copy, so a case can change it without touching the next one. */
  return JSON.parse(JSON.stringify({
    CLUBS: get('CLUBS'), REFS: get('REFS'), players: get(`${N}_PLAYERS`), fixtures: get(`${N}_FIXTURES`),
    bookings: get(`${N}_BOOKINGS`), fxstats: get(`${N}_FXSTATS`), injuries: get(`${N}_INJURIES`),
    model: get('CARD_MODEL'), sim: get('SIM_MODEL')
  }));
}
const cache = {};
/* What the site ships today. ONLY section 4 may use this: the data changes every
   few hours, and a case that leans on it fails on a day when nothing is wrong. */
const real = (key) => JSON.parse(cache[key] || (cache[key] = JSON.stringify(shipped(key))));

/* A made-up league: two clubs a match, a finished round each week, and squads
   with one clear likeliest player a side. */
function league(tag, matches, over = {}) {
  /* Three idle pairs, so the league has the history the corners model asks for. */
  const shorts = [...new Set(matches.flatMap((m) => [m.h, m.a]).concat(['T', 'U', 'V', 'W', 'X', 'Y'].map((x) => x + x + x)))];
  const players = shorts.flatMap((c) => Array.from({ length: 14 }, (_, i) => {
    const min = 1200 - i * 20, yc = Math.max(0, 6 - i);
    return { c, n: `${'ABCDEFGHIJKLMN'[i]}. ${c}${tag}${'abcdefghijklmn'[i]}`, p: 'MF', min, yc, sm: min, sc: yc, rc: 0,
      y: yc / min * 90, f: 1, fw: 1, r: 1, ls: false, b: tag };
  }));
  const played = [];
  for (let r = 0; r < 14; r++) {
    for (let i = 0; i + 1 < shorts.length; i += 2) {
      played.push({ id: 9000 + played.length, d: `2026-10-${String(r + 1).padStart(2, '0')}T15:00:00+00:00`, r: r + 1,
        h: shorts[i], a: shorts[i + 1], ref: null, st: 'FT' });
    }
  }
  const fxstats = Object.fromEntries(played.map((f) => [f.id, { [f.h]: { yc: 2, rc: 0, corners: 6 }, [f.a]: { yc: 2, rc: 0, corners: 4 } }]));
  return { CLUBS: shorts.map((short) => ({ short, name: over.names?.[short] || `${short} Town` })), REFS: [], players,
    fixtures: played.concat(matches.map((m) => ({ r: 18, ref: null, st: 'NS', ...m }))), bookings: null, fxstats, injuries: null };
}

/* The Premier League, made up too, in the shape its own files have: one pair of
   figures with `b` to say whose they are, two seasons of history, a referee, and
   the card and match models. The models are copies that never change. */
const CARDS = { basis: 'match-fit', baseRate: 0.19,
  shrink: { strengthMatches: 20, ycMean: { GK: 0.05, DF: 0.2, MF: 0.22, FW: 0.18 }, foulMean: { GK: 0.01, DF: 0.98, MF: 1.27, FW: 1.37 }, ycLeague: 0.19, foulLeague: 1.08 },
  glm: { intercept: -3.85, weights: { yc90: 0.05, foul90: 0.79, DF: 1.19, MF: 0.94, FW: 0.48 } }, twoStage: { baseHazard: 0.2, refPivotYpg: 3.7 }, nbFouls: { dispersion: 6 } };
function premier(matches = []) {
  const d = league('PL', matches);
  for (const p of d.players) { delete p.sm; delete p.sc; Object.assign(p, { lyc: p.yc, py: 4, pm: 2400, ph: null }); }
  d.REFS = [['Ann Whistle', 4.4], ['Bo Whistle', 3.4]].map(([n, ypg]) => ({ n, region: '', matches: 20, ypg, red: 0.1, pen: 0.2, fpg: 21, cpf: ypg / 21, sy: 70, sl: ypg, lmatches: 8, lypg: ypg, lred: 0, lfpg: 21, lcpf: ypg / 21 }));
  d.model = CARDS;
  d.sim = { version: 'made up', constants: { BASE_H: 1.6, BASE_A: 1.3, DC_RHO: -0.1 }, meta: {},
    teams: Object.fromEntries(d.CLUBS.map((c, i) => [c.short, { attack: 1 + i / 50, defence: 1 - i / 50, home: 1, elo: 1600 + i }])) };
  return d;
}

/* ---- the page ------------------------------------------------------------ */
/* A page that draws one card for ever never gives the test its turn back, so
   this says so and stops, instead of a build that hangs until it is cancelled. */
function stuck(path) {
  console.error(`check-home FAILED: ${path} never stops. A card that cannot be drawn is being tried again and again.`);
  process.exit(1);
}
function open({ path = '/', hash = '', search = '', now = '2026-12-30T10:00:00Z', data = {}, sheets = null, stale = false, disk = false, core = null, late = [], share = null, reply = null, nav = {}, store = {}, near = null, ties = null, without = [] }) {
  let at = Date.parse(now), queue = [];
  const went = [], logged = [], els = {}, fetched = [], frames_ = [], drawn = [], saved = [], files_ = new Map();
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(at); } static now() { return at; } }
  const make = (tag) => ({ tag, attrs: Object.fromEntries([...tag.matchAll(/ (data-[\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? ''])), style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    innerHTML: '', get textContent() { return text(this.innerHTML); },
    set textContent(v) { this.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }, options: [], value: '', hidden: / hidden(?=[\s>=]|$)/.test(tag), disabled: false, listeners: {},
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; }, removeAttribute(k) { delete this.attrs[k]; if (k === 'src') delete this.src; },
    click() { if (this.download) saved.push({ blob: files_.get(this.href), name: this.download }); },
    addEventListener(k, f) { this.listeners[k] = f; }, appendChild() {}, focus() {}, contains: () => false, querySelector: () => null,
    querySelectorAll: () => [], getContext: () => null, closest: () => null, parentNode: { insertBefore() {}, removeChild() {} } });
  const html = make('<html>');
  html.dataset.theme = 'light';
  /* Only what the markup really holds: a script reaching for an id that is not
     there gets null here, as it does in a browser. */
  const byId = (id) => {
    if (els[id]) return els[id];
    const tag = new RegExp(`<[a-z][^>]*\\sid="${id}"[^>]*>`).exec(markup);
    return tag ? (els[id] = Object.assign(make(tag[0]), { id })) : null;
  };
  const frames = { 'f-pl': 'pl', 'f-eflc': 'eflc', 'f-laliga': 'laliga', 'f-seriea': 'seriea' };
  for (const [id, key] of Object.entries(frames)) {
    els[id] = make('<iframe>');
    els[id].contentWindow = { __ready: true, __data: data[key] || {} };
    /* Not there yet: a frame starts as a finished about:blank. */
    if (late.includes(key)) els[id].contentWindow = { location: { href: 'about:blank' }, document: { readyState: 'complete' } };
  }
  const marks = {};
  const find = (sel) => {
    if (/^#[\w-]+$/.test(sel)) return byId(sel.slice(1));
    if (/^\.lb-[a-z]+$/.test(sel)) {
      return new RegExp(`class="lb-item ${sel.slice(1)}"`).test(markup) ? (marks[sel] = marks[sel] || make('<a>')) : null;
    }
    return /^\.hero/.test(sel) ? make('<h1>') : null;
  };
  let hashNow = hash;
  const location = {
    pathname: path, search, protocol: 'https:', hostname: 'flagandcard.netlify.app', origin: 'https://flagandcard.netlify.app',
    get hash() { return hashNow; }, set hash(v) { hashNow = '#' + String(v).replace(/^#/, ''); went.push(['hash', hashNow]); },
    replace(u) { went.push(['replace', u]); }, reload() { went.push(['reload']); }
  };
  const seen = {};
  let timers = 0; const turn = { n: 0 };
  const document = { documentElement: html, head: make('<head>'), body: make('<body>'), readyState: 'complete', title: '',
    visibilityState: 'visible', activeElement: null, querySelector: find, getElementById: byId, querySelectorAll: () => [],
    createElement: (t) => make(`<${t}>`), addEventListener(k, f) { (seen[k] = seen[k] || []).push(f); }, removeEventListener() {} };
  const ctx = vm.createContext({ document, location, Date: Clock, URLSearchParams, Promise,
    URL: class extends URL { static createObjectURL(b) { const u = `blob:${files_.size}`; files_.set(u, b); return u; } static revokeObjectURL() {} },
    File: class { constructor(parts, name, o) { Object.assign(this, { blob: parts[0], name, type: o.type }); } },
    FileReader: class { readAsDataURL(b) { this.result = `data:image/png;base64,${b.id}`; this.onload(); } },
    console: { log() {}, warn() {}, error: (...a) => logged.push(a.map((x) => (x && x.stack) || String(x)).join(' ')) },
    navigator: { userAgent: '', maxTouchPoints: 0, ...nav }, history: { replaceState() {} }, localStorage: { getItem: (k) => store[k] ?? null, setItem() {} },
    addEventListener(k, f) { (ctx.heard = ctx.heard || {})[k] = f; (seen[k] = seen[k] || []).push(f); }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    /* A long wait, such as the limit on a drawing, only ends when `run` says so. */
    setTimeout: (f, ms) => { if (++timers > 20000) stuck(path); if (late.length || ms >= 1000) queue.push([at + (ms || 0), f]); else f(); return 0; }, clearTimeout() {}, requestAnimationFrame(f) { frames_.push(f); },
    fetch: (u) => { fetched.push(String(u)); return reply ? reply(u) : new Promise(() => {}); } });
  ctx.window = ctx; ctx.self = ctx;
  /* What is near the screen: nothing until `look` says so. */
  let looking = null;
  if (near) ctx.IntersectionObserver = class { constructor(f) { looking = f; } observe() {} unobserve() {} };
  const look = (id) => looking([{ target: byId(id), isIntersecting: true }]);
  vm.runInContext(headScript, ctx);
  const route = html.getAttribute('data-route');
  const run = (ms) => {
    const end = at + ms;
    for (;;) {
      queue.sort((a, b) => a[0] - b[0]);
      if (!queue.length || queue[0][0] > end) break;
      const [t, f] = queue.shift(); at = Math.max(at, t); turn.n++; f();   // overdue after a sleep: run now, not then
    }
    at = end;
  };
  const arrive = (key, d) => { els[`f-${key}`].contentWindow = { __ready: true, __data: d || {} }; };
  /* Something that is not the frame: an error page in its place. */
  const fail = (key) => { els[`f-${key}`].contentWindow = { location: { href: '/data-frame.html' }, document: { readyState: 'complete' } }; };
  /* Seen again: away, the clock moved, and back. */
  const resume = (when, event = 'visibilitychange') => {
    at = Date.parse(when);
    document.visibilityState = 'hidden'; (seen.visibilitychange || []).forEach((f) => f({}));
    document.visibilityState = 'visible'; (seen[event] || []).forEach((f) => f({ persisted: true }));
  };
  /* The browser puts the page on the screen, and then runs what waited for it. */
  const paint = async () => {
    for (let i = 0; i < 6; i++) { frames_.splice(0).forEach((f) => f(at)); if (late.length) run(0); await new Promise((ok) => setImmediate(ok)); }
  };
  const out = { route, turn, run, look, paint, drawn, saved, arrive, fail, resume, title: document.title, went, logged, fetched, marks, ctx,
    el: (id) => { const e = byId(id); assert.ok(e, `today.html has no #${id}`); return e; } };
  if (went.some((w) => w[0] === 'replace')) return out;
  for (const f of files) {
    if (f === 'data/lineups.js') { if (sheets) ctx.LINEUP_SHEETS = sheets; continue; }
    if (f === 'data/ucl_ties.js' && ties) { ctx.UCL_TIES = ties; continue; }
    /* The other data files are the site's own too: only section 4 reads them. */
    if (f.startsWith('data/') && !disk) continue;
    if (without.includes(f)) continue;
    if (existsSync(join(root, f))) vm.runInContext(read(f), ctx, { filename: f });
    if (f === 'assets/core.js' && stale) delete ctx.PLDCore.standouts;
    if (f === 'assets/core.js' && core) core(ctx.PLDCore);
    /* The specs are the real ones. Only the drawing, which needs a canvas, is
       stood in for: each picture knows the spec it was made from. */
    if (f === 'assets/share.js') {
      for (const [name, kind] of [['matchdayCard', 'day'], ['jointMatchCard', 'match'], ['dayRefsCard', 'refs'], ['strongestCard', 'strongest'], ['accaCard', 'acca'],
        ['statSheetCard', 'statsheet'], ['cheatSheetCard', 'sheet'], ['bookingBoardCard', 'board'], ['rankCard', 'rank'], ['streakCard', 'streak'], ['clashCard', 'clash']]) {
        ctx.PLDShare[name] = (spec) => { const blob = { id: drawn.length, kind, spec: JSON.parse(JSON.stringify(spec)) }; drawn.push(blob); return Promise.resolve(blob); };
      }
      if (share) share(ctx.PLDShare, drawn);
    }
  }
  vm.runInContext(pageScript, ctx, { filename: 'today.html' });
  return out;
}

/* ---- 1. which page each address opens ------------------------------------ */
const stamped = (path) => open({ path, data: {} });
for (const [path, want] of [['/', 'front'], ['/matches', 'home'], ['/matches/', 'home'], ['/today', 'season'], ['/season', 'season'],
  ['/accas', 'accas'], ['/accas.html', 'accas'], ['/record', 'record'], ['/booked', 'booked'], ['/derbies', 'derbies'], ['/europe', 'europe'],
  ['/match', 'match'], ['/cards', 'cards'], ['/cards.html', 'cards'], ['/anything-else', 'home']]) {
  const p = stamped(path);
  assert.equal(p.route, want, `${path} is stamped "${p.route}", not "${want}"`);
}
const titles = ['/', '/matches'].map((p) => stamped(p).title);
assert.notEqual(titles[0], titles[1], 'the homepage and the match list share a tab title');
assert.match(titles[1], /Today's matches$/, 'the match list lost its tab title');
for (const [path, mark] of [['/', '.lb-home'], ['/matches', '.lb-today'], ['/cards', '.lb-home']]) {
  const p = open({ path, data: { laliga: league('LL', [{ id: 1, h: 'AAA', a: 'BBB', d: '2026-12-30T20:00:00+00:00' }]) } });
  assert.deepEqual(Object.keys(p.marks).filter((m) => p.marks[m].getAttribute('aria-current')), [mark], `${path} does not mark ${mark} as the page you are on`);
}

/* A slash on the end makes every relative file on the page the wrong address, so
   the page moves to the address without it. `/` is not one of those. */
for (const path of ['/matches', '/today', '/season', '/accas', '/derbies', '/record', '/booked', '/europe', '/match', '/cards']) {
  assert.deepEqual(open({ path: `${path}/`, search: '?a=1', hash: '#d=2026-12-31' }).went, [['replace', `${path}?a=1#d=2026-12-31`]], `${path}/ stays where none of its files load`);
}
assert.deepEqual([open({ path: '/' }).went, open({ path: '/matches//' }).went], [[], [['replace', '/matches']]]);
assert.deepEqual(open({ path: '//elsewhere.example/' }).went, [['replace', '/elsewhere.example']], 'a doubled slash sends the reader to another site');

/* ---- 2. old addresses land where they always did -------------------------- */
for (const [hash, search, want] of [
  ['#d=2026-12-31', '', '/matches#d=2026-12-31'],
  ['#d=2026-12-31', '?utm_source=x', '/matches?utm_source=x#d=2026-12-31'],
  ['#all', '', '/today'], ['#accas', '', '/accas'], ['#all', '?a=1', '/today?a=1'],
  /* Alerts already on people's phones, and the older Premier League links. */
  ['#p=gameweek', '', '/pl#p=gameweek'], ['#p=fixtures&gw=7', '', '/pl#p=fixtures&gw=7'], ['#guide', '', '/pl#p=guide']]) {
  const p = open({ path: '/', hash, search });
  assert.deepEqual(p.went, [['replace', want]], `/${search}${hash} should go to ${want}, and went ${JSON.stringify(p.went)}`);
  /* Tapped while the homepage is already open, only the part after # changes. */
  const q = open({ path: '/', search, data: {} });
  q.went.length = 0;
  q.ctx.location.hash = hash; q.went.length = 0;
  assert.ok(q.ctx.heard && q.ctx.heard.hashchange, 'the homepage does not notice an old link opened over itself');
  q.ctx.heard.hashchange();
  assert.deepEqual(q.went, [['replace', want]], `${hash} opened over the homepage goes nowhere`);
}
for (const hash of ['', '#', '#main', '#nonsense', '#d=soon']) assert.deepEqual(open({ path: '/', hash }).went, [], `/${hash} left the homepage`);
for (const [hash, want] of [['#all', '/today'], ['#accas', '/accas']]) {
  const p = open({ path: '/matches', hash, data: { laliga: league('LL', [{ id: 1, h: 'AAA', a: 'BBB', d: '2026-12-30T20:00:00+00:00' }]) } });
  assert.deepEqual(p.went[0], ['replace', want], `/matches${hash} no longer goes to ${want}`);
}

/* ---- 3. the made-up day --------------------------------------------------- */
/* The Premier League is there, with its season so far and no match to come. */
const three = () => ({
  laliga: league('LL', [
    { id: 1, h: 'AAA', a: 'BBB', d: '2026-12-30T17:00:00+00:00' }, { id: 2, h: 'CCC', a: 'DDD', d: '2026-12-30T20:00:00+00:00' },
    { id: 3, h: 'AAA', a: 'CCC', d: '2027-01-02T15:00:00+00:00' }, { id: 4, h: 'BBB', a: 'DDD', d: '2027-01-02T17:30:00+00:00' }]),
  seriea: league('SA', [{ id: 1, h: 'EEE', a: 'FFF', d: '2026-12-30T19:45:00+00:00' }]),
  eflc: league('EFLC', [{ id: 7, h: 'GGG', a: 'HHH', d: '2026-12-30T19:45:00+00:00' }]), pl: premier() });
const star = (d, key, club, over) => Object.assign(d[key].players.find((p) => p.c === club), over);
const picks = (p) => Object.fromEntries(p.el('frontPicks').innerHTML.split(/(?=<(?:a|div) class="fr-card")/).filter(Boolean)
  .map((card) => [/data-pick="(\w+)"/.exec(card)[1], card]));
const clean = (p, why) => {
  assert.deepEqual(p.logged, [], `${why}: the page reported ${p.logged[0]}`);
  const all = ['frontTitle', 'frontIntro', 'frontPicks'].map((id) => p.el(id).innerHTML).join(' ');
  assert.ok(!/undefined|NaN|null|Infinity|\[object/.test(all), `${why}: ${/.{0,60}(undefined|NaN|null|Infinity|\[object).{0,30}/.exec(all)}`);
};
{
  const d = three(), p = open({ data: d }), got = picks(p);
  clean(p, 'an ordinary day');
  assert.deepEqual(Object.keys(got), ['player', 'cards', 'corners', 'double'], 'the four picks, in the order of the picture');
  assert.equal(text(p.el('frontTitle').innerHTML), "Today's standouts");
  assert.equal(text(p.el('frontIntro').innerHTML), 'Wednesday 30 December. 4 matches priced, first kick-off 17:00.');
  assert.match(text(got.player), /Booked \d times in 1,\d{3} minutes this season\. Team sheets are not out yet\.$/);
  assert.match(text(got.cards), /\d\d:\d\d\. An? \d+% chance of four cards or more\.$/);
  assert.match(text(got.corners), /\d\d:\d\d\. An? \d+% chance of ten corners or more\. Only 3 of 4 matches have a corners number\.$/, 'the most corners of three matches passes for the most of four');
  assert.match(text(got.corners), /^Most corners expected/); assert.match(text(got.cards), /^Most cards expected/);
  assert.match(text(got.double), /%\s?About 1 in \d+\. More likely to lose than win\.$/);
  for (const [k, n] of [['player', 1], ['cards', 1], ['corners', 1], ['double', 2]]) {
    assert.equal((got[k].match(/href="\/match\?lg=[A-Z]+&amp;id=\d+"/g) || []).length, n, `the ${k} pick does not link to its match${n > 1 ? 'es' : ''}`);
  }
  assert.deepEqual(p.went, [], '/ wrote to its own address');
  assert.equal(p.el('list').innerHTML, '', 'the match list was built underneath the homepage');
  assert.equal(p.el('accaCard').hidden && p.el('trackCard').hidden && p.el('nineCard').hidden, true, "another view's card is showing on the homepage");
  assert.deepEqual(p.fetched, [], 'the homepage makes a network request before the picks are on the screen');
  assert.equal(p.el('frontAll').attrs.href || /id="frontAll"[^>]*href="([^"]+)"|href="([^"]+)"[^>]*id="frontAll"/.exec(markup).slice(1).find(Boolean), '/matches');
  assert.match(text(p.el('frontAll').innerHTML), /^All of today's matches 4/);
}

/* ---- 4. the same numbers as the list ------------------------------------- */
/* The list is the page people check the homepage against. */

/* Each player in the double, by his chance on his own match's row of the list. */
const legsOn = (double, rows) => [...double.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => {
  const row = rows.find((r) => r.includes(`${m[1]}"`));
  assert.ok(row, `${m[2]} is in the double and his match is not on the list`);
  const him = [...row.matchAll(/<span class="nm">([^<]+) <span[\s\S]*?<span class="pc band[^>]*>([^<]+)</g)].find((c) => c[1].trim() === m[2]);
  return him ? parseFloat(him[2]) : null;
});
/* All three are rounded to a tenth. */
const isProduct = (shown, legs) => Math.abs(parseFloat(shown) - legs[0] * legs[1] / 100) <= 0.11;

/* Holds the four picks for `date` against the list. A pick the page leaves out
   has to be one it could not have made, and is returned, with the reason. */
function matchesList(data, date, now, disk) {
  const missing = [], C = open({ path: '/match', data: {} }).ctx.PLDCore;
  let given;
  const front = open({ data: data(), now, disk, core: (c) => { const was = c.standouts; c.standouts = (r) => was(given = r); } });
  const list = open({ path: '/matches', data: data(), now, disk });
  clean(front, `the matches on ${date}`);
  assert.deepEqual(list.logged, [], `the match list failed on ${date}`);
  assert.equal(list.el('day').value, date);
  const listed = list.el('list').innerHTML, got = picks(front);
  const big = (html) => /class="fr-n(?: cn)?">([^<]+)</.exec(html)[1];
  const all = listed.split('<div class="fx" ').slice(1);
  /* The list keeps the day's finished and called-off matches. The picks are
     chosen from the ones still to start, so only those are compared. */
  const ids = new Set(Object.values(data()).flatMap((d) => d.fixtures || []).filter((f) => f.d && f.d.startsWith(date) && ['NS', 'TBD'].includes(f.st)).map((f) => String(f.id)));
  const rows = all.filter((r) => ids.has(/\/match\?lg=[A-Z]+&amp;id=(\d+)"/.exec(r)[1]));
  const rowOf = (html) => { const id = /\/match\?lg=[A-Z]+&amp;id=\d+/.exec(html)[0], row = rows.find((r) => r.includes(id + '"')); assert.ok(row, `${id} is a pick and is not a match still to start on the list`); return row; };
  const heat = (r) => Number(/class="fx-heat[^>]*>([\d.]+)</.exec(r)?.[1]), heats = rows.map(heat);
  assert.ok(heats.length && heats.every((n) => n > 0), 'this check can no longer read the expected cards off the list');
  assert.equal(Number(big(got.cards)), Math.max(...heats), 'the most cards on the homepage is not the most cards on the list');
  assert.equal(heat(rowOf(got.cards)), Number(big(got.cards)), 'the cards pick is not that match on the list');
  const over = Number(/Over 3\.5 <b>([\d.]+)%/.exec(rowOf(got.cards))[1]);
  assert.ok(Math.abs(over - Number(/(\d+)% chance/.exec(got.cards)[1])) <= 0.55, 'four cards or more is not the list\'s over 3.5');

  const corners = rows.map((r) => Number(/Corners ([\d.]+) expected/.exec(text(/<div class="cn-line">[\s\S]*?<\/div>/.exec(r)?.[0] || ''))?.[1] || 0));
  if (got.corners) {
    const line = text(/<div class="cn-line">[\s\S]*?<\/div>/.exec(rowOf(got.corners))[0]);
    assert.ok(line.includes(`Corners ${big(got.corners)} expected`), `the corners pick is ${big(got.corners)} and the list says "${line}"`);
    assert.equal(Number(big(got.corners)), Math.max(...corners), 'the most corners on the homepage is not the most corners on the list');
    assert.ok(Math.abs(Number(/Over 9\.5: ([\d.]+)%/.exec(line)[1]) - Number(/(\d+)% chance/.exec(got.corners)[1])) <= 0.55, 'ten corners or more is not the list\'s over 9.5');
  } else {
    assert.ok(corners.every((n) => !n), 'the list has a corners number and the homepage has no corners pick');
    missing.push('corners, as no match has a number');
  }

  const may = given.filter((r) => !r.started && !r.off && r.players.some((x) => x.prob > 0 && !x.mark && C.isRegular(x))).length;
  assert.deepEqual([!!got.player, !!got.double], [may > 0, may > 1], `${may} matches have a player who may lead, and the page shows ${Object.keys(got)}`);
  if (got.player) {
    /* A row names its five likeliest. A pick behind five who rarely play is
       not there, and then cannot be above any of them. */
    const name = /class="fr-name">([^<]+)</.exec(got.player)[1];
    const named = [...rowOf(got.player).matchAll(/<span class="nm">([^<]+) <span[\s\S]*?<span class="pc band[^>]*>([^<]+)</g)].map((m) => [m[1].trim(), m[2]]);
    assert.ok(named.length >= 2, 'this check can no longer read the players off the list');
    const his = named.find((c) => c[0] === name);
    if (his) assert.equal(his[1], big(got.player), `${name} has one number on the homepage and another on the list`);
    else assert.ok(named.every((c) => parseFloat(c[1]) >= parseFloat(big(got.player))), `${name} should be on his row of the list and is not`);
  } else missing.push('the player, as no regular player is priced');
  /* The double: both players on their own rows, and the two chances multiplied,
     not either one of them. A man behind five who rarely play is not on his row
     to compare. */
  if (got.double) {
    const legs = legsOn(got.double, rows);
    assert.equal(legs.length, 2);
    if (legs.every((x) => x != null)) assert.ok(isProduct(big(got.double), legs), `the double says ${big(got.double)} for ${legs.join('% and ')}%`);
    else missing.push('the sum in the double, as one player is not among the five on his row');
  } else missing.push(`the double, as it needs players in two matches and there ${may === 1 ? 'is 1' : 'are none'}`);
  const count = Number(/\d+/.exec(text(front.el('frontAll').innerHTML))[0]);
  assert.equal(count, all.length, 'the link to the list counts a different number of matches from the list');
  return missing;
}

/* The made-up day has all four to compare, whatever the season. Its matches are
   alike, so here each is given its own numbers: the right match is then the only
   one that passes. The first kick-off has the least of everything. */
{
  const uneven = () => {
    const d = three();
    [['laliga', 'CCC', 2, 3], ['seriea', 'EEE', 3, 1], ['eflc', 'GGG', 1, 2]].forEach(([key, club, yellows, corners]) => {
      d[key].players.filter((p) => p.c === club).forEach((p) => { p.yc += yellows; p.sc = p.yc; p.y = p.yc / p.min * 90; });
      Object.values(d[key].fxstats).forEach((x) => { if (x[club]) x[club].corners += corners; });
    });
    return d;
  };
  assert.deepEqual(matchesList(uneven, '2026-12-30', '2026-12-30T10:00:00Z'), [], 'the made-up day no longer has all four picks to compare');
  const got = picks(open({ data: uneven() })), row = (k) => /\/match\?lg=([A-Z]+)&amp;id=(\d+)/.exec(got[k]).slice(1).join(' ');
  assert.deepEqual(['player', 'cards', 'corners', 'double'].map(row), ['SA 1', 'SA 1', 'LL 2', 'SA 1'], 'the picks are not the matches with the most');
}

/* The shipped data, on the next day it has with matches still to play. What it
   could not compare is said on the last line. */
let compared;
{
  const data = () => Object.fromEntries(Object.keys(LEAGUES).map((k) => [k, real(k)]));
  const dates = (st) => Object.values(data()).flatMap((d) => (d.fixtures || []).filter((f) => f.d && st.includes(f.st)).map((f) => f.d.slice(0, 10))).sort();
  const none = Object.keys(LEAGUES).filter((k) => !(real(k).fixtures || []).length), last = dates(['FT']).pop() || '', date = dates(['NS', 'TBD']).find((d) => d >= last);
  if (date) {
    const missing = matchesList(data, date, `${date}T06:00:00Z`, true).concat(none.map((k) => `${k}, which has no fixture list`));
    compared = `the shipped picks match the list on ${date}${missing.length ? ` (NOT COMPARED: ${missing.join('; ')})` : ''}`;
  } else {
    /* The season is over, or its next fixtures are not in yet. */
    const p = open({ data: data(), now: `${last || '2026-12-30'}T23:00:00Z`, disk: true });
    clean(p, 'the shipped data with no match to come');
    assert.equal(text(p.el('frontIntro').innerHTML), none.length < 4 ? 'There are no more matches to show yet.' : 'The match data could not be loaded. Reload the page to try again.');
    assert.equal(p.el('frontPicks').innerHTML, '');
    compared = 'the picks match the list on the made-up day only (NOT COMPARED: the shipped data has no match to come)';
  }
}

/* ---- 5. who may lead the page --------------------------------------------- */
const top = (p) => /class="fr-name">([^<]+)</.exec(picks(p).player || '')?.[1];
{
  /* The likeliest man in the country by a distance. Each case below is a
     reason he should not lead. */
  const hot = { n: 'Z. Hothead', y: 2, yc: 25, sc: 25, min: 1100, sm: 1100 };
  const case_ = (change, more) => { const d = three(); const pl = star(d, 'laliga', 'AAA', hot); if (change) change(pl, d); return open({ data: d, ...more }); };
  assert.equal(top(case_()), 'Z. Hothead', 'the case itself: he leads when nothing is against him');
  assert.notEqual(top(case_((pl) => { pl.sm = 300; })), 'Z. Hothead', 'a man with 300 minutes of 1,260 leads the page');
  assert.notEqual(top(case_((pl) => { pl.sm = null; pl.sc = null; pl.b = 'SEG'; })), 'Z. Hothead', "last season's minutes made a man regular");
  /* The feed's shape is core.js's business, so its answer is fixed here. */
  for (const [type, label, out] of [['doubtful', 'DOUBT', false], ['out', 'OUT', true]]) {
    const p = case_((pl, d) => { d.laliga.injuries = [{}]; }, { core: (c) => {
      c.unavailable = (n) => (n === 'Z. Hothead' ? { type } : null);
      c.availabilityLabel = (u) => u && { text: label, out, title: '' };
    } });
    clean(p, `a man who is ${type}`);
    assert.notEqual(top(p), 'Z. Hothead', `a man who is ${type} leads the page`);
    assert.ok(!text(picks(p).double).includes('Hothead'), `a man who is ${type} is in the double`);
  }
  /* A sheet: eleven starters and a bench. He is on the bench, then nowhere. */
  const squad = (d, c) => d.laliga.players.filter((p) => p.c === c).map((p) => p.n);
  const sheetFor = (d, side) => ({ 1: { AAA: side, BBB: { start: squad(d, 'BBB').slice(0, 11), sub: squad(d, 'BBB').slice(11) } } });
  for (const [why, build] of [
    ['on the bench', (n) => ({ start: n.slice(1, 12), sub: [n[0], ...n.slice(12)] })],
    ['not in the squad', (n) => ({ start: n.slice(1, 12), sub: n.slice(12) })]]) {
    const d = three(); star(d, 'laliga', 'AAA', hot);
    const p = open({ data: d, sheets: sheetFor(d, build(squad(d, 'AAA'))) });
    clean(p, `a man ${why}`);
    assert.notEqual(top(p), 'Z. Hothead', `a man ${why} leads the page`);
    assert.ok(!text(picks(p).double).includes('Hothead'), `a man ${why} is in the double`);
  }
  /* What the chooser is handed, because a man it is given without a mark is one
     it may pick. A sheet with no bench leaves everyone else possibly on it: he
     is still listed on the match list, has no mark, and cannot be starting. */
  for (const [why, build] of [
    ['off a sheet with no bench', (n) => ({ start: n.slice(1, 12), sub: [] })],
    ['not in the squad', (n) => ({ start: n.slice(1, 12), sub: n.slice(12) })],
    ['on the bench', (n) => ({ start: n.slice(1, 12), sub: [n[0], ...n.slice(12)] })]]) {
    const d = three(); star(d, 'laliga', 'AAA', hot);
    let given;
    open({ data: d, sheets: sheetFor(d, build(squad(d, 'AAA'))), core: (c) => { const was = c.standouts; c.standouts = (rows) => was(given = rows); } });
    const names = given.find((r) => r.league === 'LL' && r.id === 1).players.filter((x) => x.club === 'AAA');
    assert.equal(names.length, 11, `a man ${why}: ${names.length} of his side can lead, not the eleven who start`);
    assert.ok(names.every((x) => x.confirmed && x.name !== 'Z. Hothead'), `a man ${why} reaches the chooser`);
  }
  /* Named to start, a man who has hardly played may lead, and says why. His
     match has its sheets, so the page must not say they are not out. */
  {
    const d = three(); star(d, 'laliga', 'AAA', { ...hot, sm: 200, sc: 3 });
    const p = open({ data: d, sheets: sheetFor(d, { start: squad(d, 'AAA').slice(0, 11), sub: squad(d, 'AAA').slice(11) }) });
    assert.equal(top(p), 'Z. Hothead', 'a confirmed starter cannot lead');
    assert.match(text(picks(p).player), /Booked 3 times in 200 minutes this season\. Named in the starting team\.$/);
  }
  /* A SHEET THAT IS OUT AND CANNOT BE READ IN FULL: one starter who is not in
     our list, then two, which is too many to price from. Either way a man
     absent from it must not lead the page. */
  for (const lost of [1, 2]) {
    const real_ = (lead, more = {}) => {
      const d = three(); star(d, 'laliga', 'AAA', { ...hot, ...more });
      const gone = squad(d, 'AAA').slice(5, 5 + lost);
      const n = squad(d, 'AAA').map((x) => (gone.includes(x) ? ['Nobody Known', 'Someone Else'][gone.indexOf(x)] : x));
      let given;
      const p = open({ data: d, sheets: sheetFor(d, lead ? { start: n.slice(0, 11), sub: n.slice(11) } : { start: n.slice(1, 12), sub: n.slice(12) }),
        core: (c) => { const was = c.standouts; c.standouts = (rows) => was(given = rows);
          const r = c.lineupRoles({ start: n.slice(0, 11), sub: [] }, squad(d, 'AAA')); assert.equal(r && c.unknownStarters(r), lost === 1 ? 1 : null, 'the case no longer has a sheet that cannot be read'); } });
      clean(p, 'a sheet that cannot be read');
      return { p, side: given.find((r) => r.league === 'LL' && r.id === 1).players.filter((x) => x.club === 'AAA') };
    };
    let { p, side } = real_(false);
    assert.notEqual(top(p), 'Z. Hothead', 'a man who is not on a sheet that cannot be read leads the page');
    assert.ok(!text(picks(p).double).includes('Hothead'));
    assert.equal(side.length, 11 - lost, 'the starters who can be placed, and nobody else');
    assert.ok(side.every((x) => x.confirmed && !x.mark));
    ({ p, side } = real_(true, { sm: 200, sc: 3 }));
    assert.equal(top(p), 'Z. Hothead', 'a starter named on a sheet that cannot be read is not confirmed');
    assert.match(text(picks(p).player), /this season\. Named in the starting team\.$/);
  }
  /* Rarely used men can fill a side's top four. The real pick is behind them. */
  {
    const d = three();
    for (const c of ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH']) {
      const key = c < 'EEE' ? 'laliga' : c < 'GGG' ? 'seriea' : 'eflc';
      d[key].players.filter((p) => p.c === c).slice(0, 5).forEach((p, i) => Object.assign(p, { yc: 14 - i, y: 1, sm: 90 }));
    }
    assert.ok(top(open({ data: d })), 'five rarely used men a side hide every regular behind them');
  }
  /* A club changed in mid-season. The feed keeps one figure for the season and
     moves it with the man, so his last appearances for THIS club have to be
     able to hold the minutes. */
  {
    const ledger = (form) => (pl, d) => { d.laliga.bookings = { rounds: 17, players: [], form: Object.fromEntries(d.laliga.players.map((p) => [`${p.c}|${p.n}`, '00000'])) }; if (form == null) delete d.laliga.bookings.form['AAA|Z. Hothead']; else d.laliga.bookings.form['AAA|Z. Hothead'] = form; };
    assert.equal(top(case_(ledger('10110'))), 'Z. Hothead', 'a man with five appearances for this club was turned away');
    assert.notEqual(top(case_(ledger('10'))), 'Z. Hothead', '1,100 minutes in two appearances: they were played for another club');
    assert.notEqual(top(case_(ledger(null))), 'Z. Hothead', 'a man who has not appeared for this club leads on minutes from his last one');
  }
}

/* ---- 6. whose minutes the page prints ------------------------------------- */
{
  const said = (over) => {
    const key = 'laliga', club = 'AAA', d = three(); star(d, key, club, { n: 'Z. Hothead', y: 2, yc: 25, sc: 25, min: 1100, sm: 1100, ...over });
    /* Named to start, so he leads whatever is known of his season. */
    const n = d[key].players.filter((p) => p.c === club).map((p) => p.n), m = d[key].fixtures.find((f) => f.st === 'NS' && f.h === club);
    const o = d[key].players.filter((p) => p.c === m.a).map((p) => p.n);
    const p = open({ data: d, sheets: { [m.id]: { [club]: { start: n.slice(0, 11), sub: n.slice(11) }, [m.a]: { start: o.slice(0, 11), sub: o.slice(11) } } } });
    clean(p, JSON.stringify(over));
    assert.equal(top(p), 'Z. Hothead');
    return text(picks(p).player);
  };
  assert.match(said({ sc: 1, sm: 950 }), /Booked once in 950 minutes this season\./);
  assert.match(said({ sc: 0, sm: 950 }), /Not booked in 950 minutes this season\./);
  assert.match(said({ sc: 2, sm: 1, }), /Booked twice in 1 minute this season\./);
  for (const over of [{ sc: null, sm: null, min: 3333 }, { sc: 0, sm: 0, min: 3333 }]) {
    const t = said(over);
    assert.ok(!/3,?333|minutes|season/.test(t), `with this season unknown the page says "${t}"`);
  }
  assert.match(said({ min: 3333, yc: 25, sm: 700, sc: 4 }), /Booked 4 times in 700 minutes this season\./, "a promoted player's figures are last season's");

  /* The Premier League file has one pair of figures, and `b` says whose they are. */
  const pl = (b) => {
    const d = { pl: premier([{ id: 77, h: 'PPP', a: 'QQQ', d: '2026-12-30T20:00:00+00:00', ref: 'Ann Whistle' }]) };
    const man = d.pl.players.find((x) => x.c === 'PPP');
    Object.assign(man, { n: 'Z. Hothead', p: 'MF', yc: 14, y: 0.9, f: 5, r: 6.8, min: 1400, b });
    d.pl.players.forEach((x) => { if (x !== man) Object.assign(x, { yc: 0, y: 0, f: 0.2, r: 0.2 }); });
    const p = open({ data: d }); clean(p, `a Premier League man marked ${b}`);
    return { name: top(p), said: text(picks(p).player || '') };
  };
  assert.equal(pl('PL').name, 'Z. Hothead');
  assert.match(pl('PL').said, /Booked 14 times in 1,400 minutes this season/);
  assert.notEqual(pl('EFL').name, 'Z. Hothead', "a Premier League man leads on last season's minutes in the division below");
}

/* ---- 7. which day --------------------------------------------------------- */
{
  const at = (now, change) => { const d = three(); if (change) change(d); const p = open({ data: d, now }); clean(p, now); return p; };
  const say = (p) => [text(p.el('frontTitle').innerHTML), text(p.el('frontIntro').innerHTML)];
  let p = at('2026-12-30T19:50:00Z');
  assert.deepEqual(say(p), ["Today's standouts", 'Wednesday 30 December. 1 match still to start, kick-off 20:00.']);
  assert.deepEqual(Object.keys(picks(p)), ['player', 'cards', 'corners'], 'one match cannot make a double');
  assert.match(text(p.el('frontAll').innerHTML), /^All of today's matches 4/, 'the list still holds the matches that have started');

  assert.match(text(picks(p).cards), /^Cards expected .*four cards or more\.$/, 'the only match there is has the most cards');
  assert.match(text(picks(p).corners), /^Corners expected .*ten corners or more\.$/, 'the only match there is has the most corners');

  p = at('2026-12-30T20:01:00Z');
  assert.deepEqual(say(p), ["Saturday's standouts", "Today's matches have all started. These are for Saturday 2 January. 2 matches priced, first kick-off 15:00."]);
  assert.equal(p.el('frontAll').attrs.href, '/matches#d=2027-01-02', 'the link does not open the day the page is showing');
  assert.match(text(p.el('frontAll').innerHTML), /^All of Saturday's matches 2/);

  const st = (s) => (d) => Object.values(d).forEach((l) => l.fixtures.forEach((f) => { if (f.d.startsWith('2026-12-30')) f.st = s; }));
  assert.deepEqual(say(at('2026-12-30T10:00:00Z', st('PST'))), ["Saturday's standouts", "Today's matches have all been called off. These are for Saturday 2 January. 2 matches priced, first kick-off 15:00."]);
  assert.match(say(at('2026-12-30T10:00:00Z', st('1H')))[1], /^Today's matches have all started\./, 'a match in play by its status counts as still to come');
  assert.deepEqual(say(at('2026-12-30T18:00:00Z', (d) => { d.laliga.fixtures.forEach((f) => { if (f.id === 2) f.st = 'PST'; }); d.seriea.fixtures.pop(); d.eflc.fixtures.pop(); }))[1].split('. ')[0],
    "Today's matches have all started or been called off");
  assert.match(say(at('2026-12-31T10:00:00Z'))[1], /^No matches today\. These are for Saturday 2 January\./);
  assert.equal(say(at('2026-12-20T10:00:00Z'))[0], 'Standouts for Wednesday 30 December', 'a weekday ten days off does not say which one');
  /* UK time decides what today is, not the clock of the machine. */
  assert.equal(say(at('2026-12-29T23:59:00Z'))[0], "Wednesday's standouts");

  /* Summer: 23:30 UTC on Friday is half past midnight on Saturday here. */
  const spring = () => { const d = three(); d.laliga.fixtures = d.laliga.fixtures.filter((f) => f.st === 'FT').concat(
    [{ id: 80, r: 30, h: 'AAA', a: 'BBB', d: '2027-04-10T14:00:00+00:00', st: 'NS', ref: null }]); return d; };
  p = open({ data: spring(), now: '2027-04-09T23:30:00Z' }); clean(p, 'summer time');
  assert.deepEqual(say(p), ["Today's standouts", 'Saturday 10 April. 1 match priced, kick-off 15:00.'], 'today is not the UK day in summer time');
  assert.equal(say(open({ data: spring(), now: '2027-04-09T22:30:00Z' }))[0], "Saturday's standouts");

  p = at('2027-01-03T10:00:00Z');
  assert.equal(say(p)[1], 'There are no more matches to show yet.');
  assert.ok(!/today/i.test(say(p)[0]) && p.el('frontPicks').innerHTML === '', 'an empty page claims a day');
  assert.equal(p.el('frontAll').attrs.href || '/matches', '/matches');

  /* A kick-off time the league has not set is not printed as one. */
  const tbc = three();
  tbc.laliga.fixtures = tbc.laliga.fixtures.filter((f) => f.st === 'FT').concat(
    [1, 2, 3, 4, 5].map((id) => ({ id, r: 2, h: 'AAA', a: 'BBB', d: '2026-12-30T16:00:00+00:00', st: 'NS', ref: null })).map((f) => ({ ...f, r: 20 })),
    [{ id: 60, r: 38, h: 'CCC', a: 'DDD', d: '2027-05-20T16:00:00+00:00', st: 'NS', ref: null }]);
  tbc.seriea.fixtures = tbc.seriea.fixtures.filter((f) => f.st === 'FT'); tbc.eflc.fixtures = tbc.eflc.fixtures.filter((f) => f.st === 'FT');
  p = open({ data: tbc }); clean(p, 'no time set');
  assert.ok(!text(p.el('frontIntro').innerHTML + p.el('frontPicks').innerHTML).includes('16:00'), 'a placeholder kick-off time is printed');
  assert.match(text(picks(p).cards), /Kick-off time to be confirmed\./);
}

/* ---- 8. what is missing is said, and what is absent is left out ------------ */
{
  const d = three(); d.seriea = {};
  let p = open({ data: d }); clean(p, 'no Serie A');
  assert.equal(Object.keys(picks(p)).length, 4, 'one missing league took the page down');
  assert.equal(p.el('frontNote').hidden, false);
  assert.equal(text(p.el('frontNote').innerHTML), 'The Serie A data could not be loaded, so these standouts do not cover it.');
  delete d.eflc;
  assert.equal(text(open({ data: d }).el('frontNote').innerHTML), 'The EFL Championship and Serie A data could not be loaded, so these standouts do not cover them.');
  assert.equal(open({ data: three() }).el('frontNote').hidden, true, 'a full page says a league is missing');
  /* With a league missing, the page cannot say ALL of today's have started. */
  const late = open({ data: d, now: '2026-12-30T21:00:00Z' });
  assert.match(text(late.el('frontIntro').innerHTML), /^Every match we could load for today has started\./);
  /* Present but broken, which throws rather than being absent. */
  const bad = three(); bad.seriea.players = [null];
  p = open({ data: bad });
  assert.equal(Object.keys(picks(p)).length, 4, 'one broken league file blanked the page');
  assert.match(text(p.el('frontNote').innerHTML), /Serie A data could not be loaded/);
  /* Nothing at all. */
  p = open({ data: {} }); clean(p, 'no data');
  assert.equal(text(p.el('frontIntro').innerHTML), 'The match data could not be loaded. Reload the page to try again.');
  assert.equal(p.el('frontPicks').innerHTML, '');

  const none = three(); for (const k of ['laliga', 'seriea', 'eflc']) none[k].fxstats = null;
  p = open({ data: none }); clean(p, 'no corners');
  assert.deepEqual(Object.keys(picks(p)), ['player', 'cards', 'double'], 'a pick with no number is shown');

  /* Fewer numbers than matches is said, for corners and for cards. */
  none.seriea.fxstats = three().seriea.fxstats;
  p = open({ data: none }); clean(p, 'one corners number');
  assert.match(text(picks(p).corners), /^Corners expected .* Only 1 of 4 matches has a corners number\.$/, 'one match of four is called the most corners');
  for (const [left, label, line] of [[3, 'Most cards expected', 'Only 3 of 4 matches have a cards number.'], [1, 'Cards expected', 'Only 1 of 4 matches has a cards number.']]) {
    p = open({ data: three(), core: (c) => { const was = c.standouts; c.standouts = (rows) => { rows.slice(left).forEach((x) => { x.cards = null; }); return was(rows); }; } });
    assert.ok(text(picks(p).cards).startsWith(label) && text(picks(p).cards).endsWith(line), text(picks(p).cards));
  }

  /* The picks' place is held until the page is first drawn, and never after. */
  assert.match(src, /\.fr-grid\[data-wait\]:empty\{display:block;min-height:\d{3}px\}/, 'no place is held for the picks');
  const waits = (q) => 'data-wait' in q.el('frontPicks').attrs;
  assert.ok(waits(open({ late: ['pl'], data: { ...three(), pl: {} } })), 'nothing holds the place before the picks come');
  for (const [why, more] of [['drawn', { data: three() }], ['no data', { data: {} }], ['no more matches', { data: three(), now: '2027-01-03T10:00:00Z' }], ['failed', { data: three(), core: (c) => { c.standouts = () => { throw new Error('planted'); }; } }]]) {
    assert.ok(!waits(open(more)), `${why}: the place held for the picks stays as a gap`);
  }

  /* Five minutes of an older core.js. */
  p = open({ data: three(), stale: true }); clean(p, 'an older core.js');
  /* A FILE THAT DID NOT ARRIVE. Without pricing.js there is no card number, and the page
     says that and not that there are no matches. Without plmodel.js there still are.
     An older plmodel.js or core.js has neither the names on its board nor whose minutes
     count. */
  for (const path of ['/', '/matches', '/season', '/accas', '/derbies', '/record', '/booked', '/europe', '/cards']) {
    const q = open({ path, data: three(), without: ['assets/pricing.js'] }); await q.paint(); clean(q, `${path} without pricing.js`);
    assert.equal(q.el('noPrices').hidden, false, `${path}: pricing.js did not load and the page does not say so`);
    if (['/matches', '/season', '/accas'].includes(path)) {
      assert.match(q.el('list').innerHTML, /href="\/match\?lg=LL&amp;id=1">AAA Town v BBB Town</, `${path}: without card numbers the matches have gone too`);
      assert.equal(q.el('empty').hidden, true, `${path}: says there are no matches`);
    }
    if (path === '/') assert.match(q.el('frontIntro').textContent, /^The standouts need the card numbers\./);
    if (path === '/derbies') assert.ok(q.el('statsDerbies').innerHTML.includes('derby fixtures'));
  }
  for (const [why, more] of [['every file', {}], ['no plmodel.js', { without: ['assets/plmodel.js'] }], ['an older core.js', { core: (c) => { for (const k of ['shareMinutes', 'recordVersion', 'onPageBasis', 'squadStatus']) delete c[k]; } }]]) {
    const q = open({ path: '/matches', data: three(), ...more }); clean(q, why);
    assert.equal(q.el('noPrices').hidden, true, why); assert.match(q.el('list').innerHTML, /class="fx-grid"/, `${why}: the matches are not priced`);
  }
  assert.equal(p.el('frontPicks').innerHTML, '');
  assert.match(text(p.el('frontIntro').innerHTML), /^The standouts could not be worked out\. Reload the page in five minutes, or use the links below\.$/);

  const evil = three(); evil.laliga.CLUBS.concat(evil.seriea.CLUBS, evil.eflc.CLUBS).forEach((c) => { c.name = '<b onx=1>&"'; });
  Object.values(evil).slice(0, 3).forEach((l) => l.players.forEach((q) => { q.n = '<img src=x>' + q.n; }));
  p = open({ data: evil });
  assert.ok(!/<b onx|<img/.test(p.el('frontPicks').innerHTML), 'a name reaches the page as HTML');
}

/* ---- 8b. a slow league is not a missing one ------------------------------- */
{
  const keys = Object.keys(LEAGUES), say = (p) => ['frontTitle', 'frontIntro', 'frontNote'].map((id) => text(p.el(id).innerHTML));
  const nothing = (p, why) => { assert.equal(p.el('frontPicks').innerHTML, '', why); assert.ok(!/could not|No matches|Today/.test(say(p).slice(1).join(' ')), `${why}: ${say(p)}`); };
  const whole = open({ data: three() });

  /* Everything arrives at 18.9 seconds, one by one. */
  let d = three(), p = open({ late: keys, data: {} });
  p.run(15000); nothing(p, 'drawn before any league was in');
  p.arrive('laliga', d.laliga); p.arrive('eflc', d.eflc); p.arrive('seriea', d.seriea); p.run(3900);
  nothing(p, 'drawn with the Premier League still to come');
  p.arrive('pl', d.pl); p.run(100); clean(p, 'a slow load');
  assert.deepEqual([say(p), p.el('frontPicks').innerHTML], [say(whole), whole.el('frontPicks').innerHTML], 'a slow load draws a different page');

  /* The place held for the picks. Past the wait with nothing to show but words,
     it stays, or the links below jump up and then down again. */
  const held_ = (q) => 'data-wait' in q.el('frontPicks').attrs;
  const four = () => open({ late: keys, data: {} });
  p = four(); p.run(23000); nothing(p, 'past the wait'); assert.match(say(p)[1], /^This is taking longer/);
  assert.ok(held_(p), 'the place held for the picks is let go with every league still to come');
  keys.forEach((k) => p.arrive(k, three()[k])); p.run(1100); assert.deepEqual([held_(p), Object.keys(picks(p)).length], [false, 4], 'the picks came and the place stays');
  p = four(); p.run(23000); keys.forEach((k) => p.fail(k)); p.run(1100); assert.match(say(p)[1], /could not be loaded/); assert.ok(!held_(p), 'every league failed and the gap stays');
  p = four(); p.run(23000); keys.forEach((k) => p.arrive(k, k === 'pl' ? {} : { ...three()[k], fixtures: three()[k].fixtures.filter((f) => f.st === 'FT') })); p.run(1100);
  assert.equal(say(p)[1], 'There are no more matches to show yet.'); assert.ok(!held_(p), 'no matches at all and the gap stays');
  p = open({ late: ['pl'], data: { ...three(), pl: {} } }); p.run(23000); assert.deepEqual([held_(p), Object.keys(picks(p)).length], [false, 4]);
  p = open({ late: ['pl'], data: { ...three(), pl: {} }, core: (c) => { c.standouts = () => { throw new Error('planted'); }; } }); p.run(23000); assert.ok(!held_(p), 'the picks could not be worked out and the gap stays');

  /* The league with today's matches is the one that is late, past the wait. */
  d = three(); d.eflc.fixtures = d.eflc.fixtures.filter((f) => f.st === 'FT'); d.seriea.fixtures = d.seriea.fixtures.filter((f) => f.st === 'FT');
  d.eflc.fixtures.push({ id: 90, r: 20, h: 'GGG', a: 'HHH', d: '2027-01-01T15:00:00+00:00', st: 'NS', ref: null });
  p = open({ late: ['laliga'], data: { ...d, laliga: {} } });
  p.run(25000); nothing(p, "another day's matches were shown with a league still to come"); clean(p, 'past the wait');
  assert.match(say(p)[1], /^This is taking longer than usual\./);
  assert.equal(p.el('frontNote').hidden, false); assert.equal(say(p)[2], 'Still loading: La Liga.');
  assert.ok(held_(p), 'the place is let go with only words in it');
  p.arrive('laliga', d.laliga); p.run(1100); clean(p, 'after the wait');
  assert.deepEqual(say(p), ["Today's standouts", 'Wednesday 30 December. 2 matches priced, first kick-off 17:00.', ''], 'a league arriving after the wait does not correct the page');
  assert.equal(p.el('frontNote').hidden, true); assert.ok(!held_(p));
  /* The same, and the late league fails; or never answers at all. */
  p = open({ late: ['laliga'], data: { ...d, laliga: {} } }); p.run(23000); assert.ok(held_(p));
  p.fail('laliga'); p.run(1100); assert.deepEqual([held_(p), say(p)[0]], [false, "Friday's standouts"], 'the late league failed and the gap stays');
  p = open({ late: ['laliga'], data: { ...d, laliga: {} } }); p.run(59000); assert.ok(held_(p)); p.run(2100);
  assert.ok(!held_(p), 'a league that never answers keeps an empty screen for good'); nothing(p, 'after a minute'); assert.match(say(p)[1], /^This is taking longer/);
  p.arrive('laliga', d.laliga); p.run(1100); assert.equal(Object.keys(picks(p)).length, 4, 'a league in after a minute is ignored');

  /* Late with matches today already to show: shown, and then shown again with
     nothing counted twice. */
  d = three(); p = open({ late: ['laliga', 'seriea'], data: { ...d, laliga: {}, seriea: {} } });
  p.run(21000); clean(p, 'half the leagues');
  assert.equal(say(p)[1], 'Wednesday 30 December. 1 match priced, kick-off 19:45.');
  assert.equal(say(p)[2], 'Still loading: La Liga and Serie A.');
  p.arrive('laliga', d.laliga); p.run(1100);
  assert.match(say(p)[1], /3 matches priced/); assert.equal(say(p)[2], 'Still loading: Serie A.');
  p.arrive('seriea', d.seriea); p.run(1100);
  assert.deepEqual([say(p), p.el('frontPicks').innerHTML, p.el('frontAll').innerHTML],
    [say(whole), whole.el('frontPicks').innerHTML, whole.el('frontAll').innerHTML], 'drawn again, the page is not the page drawn once');

  /* Truly failed: an error page where the frame should be. No need to wait. */
  d = three(); p = open({ late: ['seriea'], data: { ...d, seriea: {} } });
  p.run(500); nothing(p, 'drawn before Serie A had failed'); p.fail('seriea'); p.run(100); clean(p, 'a failed frame');
  assert.equal(say(p)[2], 'The Serie A data could not be loaded, so these standouts do not cover it.');
  assert.equal(Object.keys(picks(p)).length, 4);
  p = open({ late: keys, data: {} }); keys.forEach((k) => p.fail(k)); p.run(100);
  assert.equal(say(p)[1], 'The match data could not be loaded. Reload the page to try again.');

  /* The other pages keep the wait they had. */
  p = open({ path: '/matches', late: ['pl'], data: { ...three(), pl: {} } }); p.run(3100);
  assert.ok(p.el('list').innerHTML.includes('class="fx"'), '/matches waits longer than it did');
}

/* ---- 8c. a page left open -------------------------------------------------- */
/* Without the Premier League file, which is the slow one to price: none of this
   turns on it. */
const small = () => ({ ...three(), pl: {} });
for (const event of ['visibilitychange', 'pageshow']) {
  const page = (now = '2026-12-30T10:00:00Z', more = {}) => open({ data: small(), now, ...more });
  const count = (p) => { let n = 0, v = p.el('frontPicks').innerHTML; Object.defineProperty(p.el('frontPicks'), 'innerHTML', { get: () => v, set(x) { n++; v = x; } }); return () => n; };
  /* Whole sheets for both sides of a match, or for the home side alone, or
     with two names on the away side that the squad does not have. */
  const sheet = (id, key, h, a, how) => {
    const squad = small()[key].players, side = (c) => { const n = squad.filter((x) => x.c === c).map((x) => x.n); return { start: n.slice(0, 11), sub: n.slice(11) }; };
    const out = { [h]: side(h) };
    if (how !== 'one side') out[a] = side(a);
    if (how === 'unread') out[a].start.splice(4, 2, 'Nobody Known', 'Someone Else');
    return { [id]: out };
  };
  const first = (how) => sheet(1, 'laliga', 'AAA', 'BBB', how);

  /* Nothing has changed: hours from kick-off, nothing moves. */
  let p = page(), n = count(p);
  p.resume('2026-12-30T10:20:00Z', event); p.resume('2026-12-30T15:29:00Z', event);
  assert.deepEqual([p.went, n()], [[], 0], `${event}: the page moved when nothing had changed`);

  /* A new day, on an old page and on one fifteen minutes old. */
  p.resume('2026-12-31T09:00:00Z', event);
  assert.deepEqual(p.went, [['reload']], `${event}: still on yesterday's standouts the next morning`);
  p = page('2026-12-30T23:50:00Z'); p.resume('2026-12-31T00:05:00Z', event);
  assert.deepEqual(p.went, [['reload']], `${event}: a new day was drawn from the old day's data`);
  p = page('2026-12-30T21:00:00Z'); p.resume('2026-12-31T08:00:00Z', event); assert.deepEqual(p.went, [['reload']]);

  /* A counted match has started. The page's team sheets are as old as it is, so
     it loads again however young it is, and never draws from what it holds. */
  for (const from of ['2026-12-30T10:00:00Z', '2026-12-30T16:40:00Z', '2026-12-30T16:55:00Z']) {
    p = page(from, { sheets: first() }); n = count(p); p.resume('2026-12-30T17:01:00Z', event);
    assert.deepEqual([p.went, n()], [[['reload']], 0], `${event}: loaded ${from}, a match has started, and the page did not load again`);
  }

  /* Nothing has started, but a team sheet may be out that the page has not
     seen: ninety minutes to kick-off, and ten since it was loaded. */
  const due = (from, when, sheets) => { const q = page(from, { sheets }); q.resume(when, event); return q.went.length; };
  assert.equal(due('2026-12-30T15:00:00Z', '2026-12-30T15:30:00Z'), 1, `${event}: ninety minutes from kick-off, the page keeps the sheets it was loaded with`);
  assert.equal(due('2026-12-30T15:00:00Z', '2026-12-30T15:29:00Z'), 0, `${event}: loaded again before a sheet could be out`);
  assert.equal(due('2026-12-30T16:00:00Z', '2026-12-30T16:10:00Z'), 0, `${event}: a page ten minutes old loaded again, which is how it would go round and round`);
  assert.equal(due('2026-12-30T16:00:00Z', '2026-12-30T16:10:01Z'), 1);
  assert.equal(due('2026-12-30T15:45:00Z', '2026-12-30T16:10:00Z', first()), 0, `${event}: both sheets are in and the page loaded again for them`);
  assert.equal(due('2026-12-30T15:45:00Z', '2026-12-30T16:10:00Z', first('one side')), 1, `${event}: one side's sheet is still to come`);
  assert.equal(due('2026-12-30T15:45:00Z', '2026-12-30T16:10:00Z', first('unread')), 1, `${event}: a sheet that cannot be read is counted as in`);

  /* Asleep before anything was drawn, and woken the next day: the leagues come
     in then, but the page and its sheets are from the day before. */
  p = open({ data: {}, late: Object.keys(LEAGUES), now: '2026-12-30T23:00:00Z' }); p.run(1000);
  p.resume('2026-12-30T23:05:00Z', event); assert.deepEqual(p.went, [], `${event}: a page still loading was loaded again`);
  p = open({ data: {}, late: Object.keys(LEAGUES), now: '2026-12-30T23:00:00Z' }); p.run(1000);
  p.resume('2026-12-31T08:00:00Z', 'nothing'); const d = small(); Object.keys(LEAGUES).forEach((k) => p.arrive(k, d[k])); p.run(1100);
  assert.notEqual(p.el('frontPicks').innerHTML, '', 'the case no longer draws after waking');
  assert.match(text(p.el('frontIntro').innerHTML), /^No matches today/, 'the case no longer draws on the day it woke');
  p.resume('2026-12-31T08:00:05Z', event);
  assert.deepEqual(p.went, [['reload']], `${event}: drawn today from yesterday's load, the page takes itself for today's`);
}
/* Both events come with one return, and the page loads once. */
{
  const p = open({ data: small() }); p.resume('2026-12-31T09:00:00Z'); p.resume('2026-12-31T09:00:00Z', 'pageshow');
  assert.deepEqual(p.went, [['reload']], 'one return loads the page more than once');
}
assert.deepEqual((() => { const p = open({ path: '/matches', data: small() }); p.went.length = 0; p.resume('2026-12-31T09:00:00Z'); return p.went; })(), [], '/matches reloads itself');

/* ---- 8d. the cards to share ------------------------------------------------ */
const SLOTS = [['fcDay', 'day'], ['fcMatch', 'match']];
const shownCards = (p) => (p.el('frontCards').hidden ? [] : SLOTS.filter(([id]) => !p.el(id).hidden && !p.el(`${id}Img`).hidden && p.el(`${id}Img`).src).map(([, k]) => k));
const blobOn = (p, id) => p.drawn[Number(p.el(`${id}Img`).src.split(',')[1])];
const canTap = (p, id) => ['Share', 'Save'].map((b) => p.el(id + b).attrs['aria-disabled'] !== 'true');
const tap = async (p, id) => { p.el(id).listeners.click({}); await p.paint(); };
const held = () => { const jobs = []; return { jobs, hook: (S) => { for (const n of ['matchdayCard', 'jointMatchCard']) { const was = S[n]; S[n] = (x) => { const b = was(x); return new Promise((ok) => jobs.push(() => b.then(ok))); }; } } }; };
const light = () => ({ ...three(), pl: {} });
{
  assert.ok(/id="frontPicks"[\s\S]*id="frontCards"[\s\S]*id="frontRecord"[\s\S]*See more/.test(markup), 'no pictures: the homepage has no cards to share and no record between the picks and the links');
  /* The picks first: the slots are there with them, empty and at their full
     size, and nothing is drawn or fetched until the picks are on the screen. */
  let p = open({ data: light() }); clean(p, 'cards to come');
  assert.notEqual(p.el('frontPicks').innerHTML, '');
  await new Promise((ok) => setImmediate(ok));
  assert.deepEqual([p.drawn.length, p.fetched.length, p.el('frontCards').hidden, p.el('fcDay').hidden, p.el('fcMatch').hidden, shownCards(p).length], [0, 0, false, false, false, 0], 'a card is drawn before the picks are on the screen, or its place is not held');
  assert.deepEqual(SLOTS.flatMap(([id]) => canTap(p, id)), [false, false, false, false], 'a card can be sent before there is one');
  await p.paint(); clean(p, 'the cards');
  assert.deepEqual(shownCards(p), ['day', 'match'], 'no pictures');
  assert.deepEqual(SLOTS.flatMap(([id]) => canTap(p, id)), [true, true, true, true]);
  assert.ok(/\.fc-pic\{[^}]*aspect-ratio:4\/5/.test(src), 'no fixed space is held for a picture');
  for (const [rule] of src.matchAll(/\.fc[\w-]*[^{}]*\{[^}]*\}/g)) assert.ok(!/display:none|visibility:hidden/.test(rule), `the cards are hidden by ${rule}`);
  assert.ok(/<div class="fc-strip"[^>]*role="region"[^>]*tabindex="0"|<div class="fc-strip"[^>]*tabindex="0"[^>]*role="region"/.test(markup) && /\.fc-strip\{[^}]*overflow-x:auto/.test(src), 'the strip of cards cannot be scrolled with the keyboard, or scrolls the page');
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(src)[1];
  assert.ok(!/blob:/.test(csp), 'the security policy was loosened for the pictures');
  for (const [id] of SLOTS) assert.match(p.el(`${id}Img`).src, /^data:image\/png/, 'a picture the security policy does not allow');

  /* One at a time. */
  const h = held(); p = open({ data: light(), share: h.hook }); await p.paint();
  assert.deepEqual(p.drawn.map((b) => b.kind), ['day'], 'both cards are drawn at once'); h.jobs.shift()(); await p.paint();
  assert.deepEqual([p.drawn.map((b) => b.kind), shownCards(p)], [['day', 'match'], ['day']]); h.jobs.shift()(); await p.paint();
  assert.deepEqual(shownCards(p), ['day', 'match']);
}
/* The same pictures as the share buttons on the list, in either order. */
for (const sort of ['cards', 'corners']) {
  const store = { 'md-sort': sort }, p = open({ data: light(), store }); await p.paint();
  const list = open({ path: '/matches', data: light(), store });
  list.el('shareBtn').listeners.click(); await list.paint();
  const pick = /id=(\d+)"/.exec(picks(p).cards), lg = /lg=([A-Z]+)/.exec(picks(p).cards)[1];
  const btn = { attrs: { 'data-share-fx': pick[1], 'data-lg': lg }, getAttribute(k) { return this.attrs[k] ?? null; }, setAttribute() {} };
  list.el('list').listeners.click({ target: { closest: (q) => (q === '[data-share-fx]' ? btn : null) } }); await list.paint();
  assert.deepEqual(list.saved.map((s) => s.blob.kind), ['day', 'match'], 'the case no longer presses both buttons');
  const mine = SLOTS.map(([id]) => blobOn(p, id));
  assert.deepEqual(mine[0].spec, list.saved[0].blob.spec, `in ${sort} order, the day's card is not the one its share button makes`);
  assert.deepEqual(mine[1].spec, list.saved[1].blob.spec, "the match's card is not the one its share button makes");
  assert.equal(mine[1].spec.title, /class="fr-name">([^<]+)</.exec(picks(p).cards)[1], 'the match card is not for the match with the most cards expected');
  for (const [i, id] of SLOTS.map((s) => s[0]).entries()) {
    await tap(p, `${id}Save`);
    assert.equal(p.saved[i].blob, mine[i], 'Save does not send the picture on the screen'); assert.equal(p.saved[i].name, list.saved[i].name, 'the file has another name');
    assert.equal(p.el(`${id}Say`).textContent, '');
  }
  const alt = SLOTS.map(([id]) => p.el(`${id}Img`).alt), r = mine[0].spec.rows[0], m = mine[1].spec;
  assert.ok(alt[0].includes('Wednesday 30 December 2026') && alt[0].includes(r.teams) && alt[0].includes(sort === 'corners' ? r.corners : r.cards), `the day's picture is described as "${alt[0]}"`);
  assert.ok(alt[1].includes(m.title) && alt[1].includes(`${m.cards.total} cards`) && alt[1].includes(m.sides[0].risks[0].name), `the match's picture is described as "${alt[1]}"`);
  assert.ok(alt.every((a) => a.length < 260 && !/undefined|null|\u2013|\u2014/.test(a)), alt.join('\n'));
}
{ // The day the page shows, and nothing for a day it does not have.
  let p = open({ data: light(), now: '2026-12-30T20:01:00Z' }); await p.paint();
  assert.deepEqual([blobOn(p, 'fcDay').spec.title, blobOn(p, 'fcDay').spec.rows.length], ['Saturday 2 January 2027', 2], "the day's card is for another day");
  assert.match(blobOn(p, 'fcMatch').spec.when, /2 Jan/);
  p = open({ data: light(), now: '2027-01-03T10:00:00Z' }); await p.paint(); clean(p, 'no day to draw');
  assert.deepEqual([p.el('frontCards').hidden, p.drawn.length], [true, 0], 'cards for a day with no matches');
  p = open({ data: light(), core: (c) => { const was = c.standouts; c.standouts = (rows) => ({ ...was(rows), cards: null }); } }); await p.paint(); clean(p, 'no cards pick');
  assert.deepEqual([shownCards(p), p.el('fcMatch').hidden, p.drawn.length], [['day'], true, 1], 'a match card with no match picked');
  p = open({ data: light(), share: (S) => { const was = S.jointMatchSpec; S.jointMatchSpec = (...a) => { const s = was(...a); s.sides.forEach((x) => { x.risks[0].mark = 'OUT'; x.risks[0].prob = 0.9; }); return s; }; } }); await p.paint();
  { const s = blobOn(p, 'fcMatch').spec; assert.ok(s.sides.every((x) => !p.el('fcMatchImg').alt.includes(x.risks[0].name)), 'the description leads with a player who is out'); }
  const evil = light(); evil.laliga.CLUBS.concat(evil.seriea.CLUBS, evil.eflc.CLUBS).forEach((c) => { c.name = `<b>&"${c.short}`; });
  p = open({ data: evil }); await p.paint(); assert.ok(p.el('fcMatchImg').alt.includes('<b>&"'), 'the description is not plain text');
}
/* One card that will not draw. */
for (const [bad, id, other, left] of [['matchday', 'fcDay', 'fcMatch', 'match'], ['jointMatch', 'fcMatch', 'fcDay', 'day']]) {
  for (const [why, hook] of [['throws', (S) => { S[`${bad}Spec`] = () => { throw new Error('planted'); }; }], ['fails', (S) => { S[`${bad}Card`] = () => Promise.reject(new Error('planted')); }],
    ['is empty', (S) => { S[`${bad}Card`] = () => Promise.resolve(null); }]]) {
    const p = open({ data: light(), share: hook }); await p.paint();
    assert.deepEqual([p.el('frontCards').hidden, p.el(id).hidden, shownCards(p)], [false, true, [left]], `the ${bad} card ${why} and the other goes with it, or its place stays`);
    assert.equal(Object.keys(picks(p)).length, 4); await tap(p, `${other}Save`); assert.equal(p.saved.length, 1);
  }
}
{
  const p = open({ data: light(), share: (S) => { S.matchdayCard = S.jointMatchCard = () => Promise.reject(new Error('planted')); } }); await p.paint();
  assert.equal(p.el('frontCards').hidden, true, 'a heading over no cards at all');
}
for (const lose of ['matchdaySpec', 'matchdayCard', 'jointMatchSpec', 'jointMatchCard']) {
  const p = open({ data: light(), share: (S) => { delete S[lose]; } }); await p.paint(); clean(p, `an older share.js without ${lose}`);
  assert.deepEqual([p.el('frontCards').hidden, p.drawn.length, Object.keys(picks(p)).length], [true, 0, 4], `with no ${lose} the section stays`);
}
/* A late league: drawn again from the new numbers, and a card from the old
   ones that is still being drawn never lands. */
for (const stage of ['the day is being drawn', 'the match is being drawn', 'both are on the screen']) {
  const d = light(), h = held(), p = open({ late: ['laliga'], data: { ...d, laliga: {} }, share: h.hook });
  p.run(21000); await p.paint(); assert.equal(p.drawn.length, 1);
  if (stage !== 'the day is being drawn') { h.jobs.shift()(); await p.paint(); }
  if (stage === 'both are on the screen') { h.jobs.shift()(); await p.paint(); assert.deepEqual(shownCards(p), ['day', 'match']); }
  const before = p.drawn.length;
  p.arrive('laliga', d.laliga); p.run(1100);
  assert.deepEqual([shownCards(p), SLOTS.flatMap(([id]) => canTap(p, id))], [[], [false, false, false, false]], `${stage}: an old card can still be seen or sent`);
  await p.paint();
  /* The old one finishes last. */
  while (h.jobs.length) { h.jobs.pop()(); await p.paint(); }
  clean(p, stage);
  assert.deepEqual(SLOTS.map(([id]) => Number(p.el(`${id}Img`).src.split(',')[1]) >= before), [true, true], `${stage}: an old card landed after a new one`);
  assert.equal(blobOn(p, 'fcDay').spec.rows.length, 4);
  for (const [i, [id]] of SLOTS.entries()) { await tap(p, `${id}Save`); assert.equal(p.saved[i].blob, blobOn(p, id), `${stage}: Save sends an old card`); }
}
/* Sending: each card by itself. */
{
  const asks = [], nav = { canShare: () => true, share: ({ files }) => new Promise((ok, no) => asks.push({ file: files[0], ok, no })) };
  let p = open({ data: light(), nav, now: '2026-12-30T23:58:00Z' }); await p.paint();
  p.el('fcDayShare').listeners.click({});
  assert.equal(asks.length, 1, 'the picture is not shared inside the tap, so a phone refuses it');
  await p.paint();
  assert.equal(asks[0].file.blob, blobOn(p, 'fcDay')); assert.deepEqual([canTap(p, 'fcDay'), canTap(p, 'fcMatch')], [[false, false], [true, true]], 'one card being shared blocks the other');
  await tap(p, 'fcDayShare'); await tap(p, 'fcDaySave'); assert.deepEqual([asks.length, p.saved.length], [1, 0], 'one card is sent twice at once');
  await tap(p, 'fcMatchSave'); assert.deepEqual([p.saved.length, canTap(p, 'fcDay'), canTap(p, 'fcMatch')], [1, [false, false], [true, true]], "one card's Save lets the other be sent twice");
  /* The share sheet hides the page and shows it again. */
  p.resume('2026-12-31T00:00:30Z'); assert.deepEqual(p.went, [], 'the page loads again in the middle of a Share');
  asks[0].ok(); await p.paint(); assert.deepEqual([p.went, p.el('fcDaySay').textContent], [[['reload']], ''], 'and never afterwards');
  /* A share that never answers: some browsers lose it. After three minutes the
     button works and the page may load again. The lost one answering late does
     not undo a newer one. */
  p = open({ data: light(), nav }); await p.paint(); asks.length = 0; await tap(p, 'fcDayShare'); const lost = asks.pop();
  p.resume('2026-12-30T10:02:00Z'); await tap(p, 'fcDaySave'); assert.deepEqual([p.went, p.saved.length], [[], 0], 'a share two minutes old is given up on');
  p.resume('2026-12-30T10:03:30Z'); await tap(p, 'fcDayShare'); assert.equal(asks.length, 1, 'a share that never answers blocks the card for good');
  lost.no(new Error('late')); await p.paint(); assert.deepEqual([canTap(p, 'fcDay'), p.el('fcDaySay').textContent], [[false, false], ''], 'an old share ends a newer one');
  asks.pop().ok(); await p.paint(); assert.deepEqual(canTap(p, 'fcDay'), [true, true]);
  p = open({ data: light(), nav }); await p.paint(); await tap(p, 'fcDayShare'); asks.pop();
  p.resume('2026-12-31T09:00:00Z'); assert.deepEqual(p.went, [['reload']], 'a share that never answers keeps the page on yesterday');
  p = open({ data: light(), nav, late: ['nothing'] }); p.run(100); await p.paint(); await tap(p, 'fcDayShare'); asks.pop();
  p.run(179000); assert.deepEqual(canTap(p, 'fcDay'), [false, false]); p.run(2000); assert.deepEqual(canTap(p, 'fcDay'), [true, true], 'the button never comes back');
  /* Closing the share sheet is a choice. */
  p = open({ data: light(), nav }); await p.paint(); await tap(p, 'fcMatchShare');
  asks.pop().no(Object.assign(new Error('closed'), { name: 'AbortError' })); await p.paint(); clean(p, 'closed');
  assert.deepEqual([p.saved.length, p.el('fcMatchSay').textContent, canTap(p, 'fcMatch')], [0, '', [true, true]], 'closing the share sheet is treated as a fault');
  /* An iPhone saves from its share sheet. */
  p = open({ data: light(), nav: { ...nav, userAgent: 'iPhone' } }); await p.paint(); const n = asks.length; await tap(p, 'fcDaySave'); assert.deepEqual([asks.length - n, p.saved.length], [1, 0]);
  /* No file sharing here. */
  p = open({ data: light() }); await p.paint(); await tap(p, 'fcDayShare');
  assert.equal(p.saved[0]?.blob, blobOn(p, 'fcDay'), 'Share does nothing where files cannot be shared');
  assert.match(p.el('fcDaySay').textContent, /so it was saved\.$/); assert.equal(p.el('fcMatchSay').textContent, '');
  /* Nothing works. */
  p = open({ data: light() }); await p.paint(); p.ctx.PLDSave.anchor = p.ctx.PLDSave.file = () => { throw new Error('planted'); };
  await tap(p, 'fcMatchSave'); assert.match(p.el('fcMatchSay').textContent, /could not be saved\. Try again\.$/);
  await tap(p, 'fcDayShare'); assert.match(p.el('fcDaySay').textContent, /could not be shared\. Try again\.$/); assert.deepEqual(canTap(p, 'fcMatch'), [true, true], 'a card that failed to send cannot be tried again');
}

/* The third card: the day's referees, each against his own league. */
const whistle = (d, key, id, n, ypg, over) => {
  const sl = { laliga: 4.5, seriea: 3.3, eflc: 3.8, pl: 4.1 }[key];
  d[key].REFS.push({ n, region: '', matches: 9, ypg, red: 0.1, pen: 0.2, fpg: 21, cpf: ypg / 21, sy: Math.round(ypg * 9), sl, lmatches: 8, lypg: sl, lred: 0, lfpg: 21, lcpf: sl / 21, ...over });
  d[key].fixtures.find((f) => f.id === id).ref = n;
};
const officials = () => { const d = three(); whistle(d, 'laliga', 1, 'Ann High', 5.5); whistle(d, 'laliga', 2, 'Bea Low', 3.5); whistle(d, 'seriea', 1, 'Cal High', 4); whistle(d, 'laliga', 3, 'Dee Later', 7); return d; };
{
  let p = open({ data: light() }); await p.paint();
  assert.equal(p.el('fcRefs').hidden, true, 'a place is held for a referee card there is not'); assert.ok(!/referee/i.test(p.el('fcRefsSay').textContent));
  const h = { jobs: [] }; p = open({ data: officials(), share: (S) => { const was = S.dayRefsCard; S.dayRefsCard = (x) => { const b = was(x); return new Promise((ok) => h.jobs.push(() => b.then(ok))); }; } });
  assert.equal(p.el('fcRefs').hidden, false, 'the place of the third card is not held'); await p.paint(); clean(p, 'the third card');
  assert.deepEqual([p.drawn.map((b) => b.kind), canTap(p, 'fcRefs'), shownCards(p)], [['day', 'match', 'refs'], [false, false], ['day', 'match']]); h.jobs.shift()(); await p.paint();
  const b = blobOn(p, 'fcRefs');
  assert.match(b.spec.subtitle, /^Wednesday 30 December 2026/, 'the referees are for another day than the picks');
  assert.deepEqual(b.spec.groups.map((g) => g.rows.map((x) => x.name)), [['Ann High', 'Cal High'], ['Bea Low']]);
  assert.deepEqual([b.spec.groups[0].rows[0].fixture, b.spec.groups[0].rows[0].when, b.spec.meta.results], ['AAA Town v BBB Town', '17:00 \u00b7 9 matches this season', 'Results: La Liga to 14 Oct, Serie A to 14 Oct.']);
  assert.match(p.el('fcRefsImg').alt, /^Card for Refs to Watch, .*More yellows than average: Ann High 5\.50 yellows a game \(\+1\.00\), .*Bea Low 3\.50 yellows a game/); assert.ok(!/cards a game/i.test(p.el('fcRefsImg').alt), 'yellow cards are called cards'); assert.ok(!/undefined|null|\u2013|\u2014/.test(p.el('fcRefsImg').alt));
  assert.deepEqual(canTap(p, 'fcRefs'), [true, true]); await tap(p, 'fcRefsSave'); assert.deepEqual([p.saved[0].blob, p.saved[0].name], [b, 'flag-and-card-refs-2026-12-30.png']);
  await tap(p, 'fcRefsShare'); assert.match(p.el('fcRefsSay').textContent, /so it was saved\.$/); assert.equal(p.el('fcDaySay').textContent, '');
  /* One league further behind than another. Until 1 January 2027 this card gave both the
     older date. Now each has its own, so neither is overstated and neither is understated. */
  const d = officials(); d.seriea.fixtures = d.seriea.fixtures.filter((f) => f.st !== 'FT' || f.r < 13); p = open({ data: d }); await p.paint();
  assert.equal(blobOn(p, 'fcRefs').spec.meta.results, 'Results: La Liga to 14 Oct, Serie A to 12 Oct.', 'the card says it has results that one of its leagues has not'); assert.equal(blobOn(p, 'fcRefs').spec.meta.resultsTo, undefined);
  assert.equal(blobOn(p, 'fcDay').spec.meta.results, 'Results: Championship to 14 Oct, La Liga to 14 Oct, Serie A to 12 Oct.', "the day's card says it has results that one of its leagues has not");
  /* The record says E Bell and the match says Elliot Bell. Every card says the second. */
  const bell = officials(); whistle(bell, 'eflc', 7, 'E Bell', 6); bell.eflc.fixtures.find((f) => f.id === 7).ref = 'Elliot Bell';
  p = open({ data: bell }); await p.paint(); assert.deepEqual(blobOn(p, 'fcRefs').spec.groups[0].rows.map((x) => x.name), ['Elliot Bell', 'Ann High', 'Cal High']);
  /* It fails, or share.js or core.js is five minutes old: the other two stay. */
  for (const [why, over] of [['fails', { share: (S) => { S.dayRefsCard = () => Promise.reject(new Error('planted')); } }], ['throws', { share: (S) => { S.dayRefsSpec = () => { throw new Error('planted'); }; } }],
    ['has an older share.js', { share: (S) => { delete S.dayRefsSpec; } }], ['has an older core.js', { core: (c) => { delete c.dayReferees; } }]]) {
    p = open({ data: officials(), ...over }); await p.paint();
    assert.deepEqual([p.el('fcRefs').hidden, shownCards(p), Object.keys(picks(p)).length], [true, ['day', 'match'], 4], `the referee card ${why}, and more than it goes`);
  }
  /* How often his matches get their cards, of the matches in his record. */
  const often = officials(); often.laliga.fixtures.filter((f) => f.st === 'FT').slice(0, 9).forEach((f, i) => { f.ref = 'Ann High'; if (i < 3) often.laliga.fxstats[f.id][f.h].yc = 1; });
  p = open({ data: often }); await p.paint(); const ann = blobOn(p, 'fcRefs').spec.groups.flatMap((g) => g.rows);
  assert.deepEqual(ann.map((x) => x.often || null), ['4+ cards in 6 of 9 matches \u00b7 both sides 2+ in 6 of 9', null, null]);
  assert.ok(p.el('fcRefsImg').alt.includes('Ann High 5.50 yellows a game (+1.00), 4+ cards in 6 of 9 matches, both sides 2+ in 6 of 9, Cal High')); assert.ok(!/undefined|null/.test(p.el('fcRefsImg').alt));
  p = open({ data: often, core: (c) => { delete c.refCardCounts; } }); await p.paint(); assert.equal(blobOn(p, 'fcRefs').spec.groups[0].rows[0].often, null, 'an older core.js loses the referee card'); clean(p, 'an older core.js');
  p = open({ data: often, core: (c) => { c.refCardCounts = () => { throw new Error('planted'); }; } }); await p.paint(); assert.equal(blobOn(p, 'fcRefs').spec.groups[0].rows[0].often, null, 'counts that fail lose the card');
  /* A share of it holds the page as the others do. */
  const asks = [], nav = { canShare: () => true, share: () => new Promise((ok) => asks.push(ok)) };
  p = open({ data: officials(), nav }); await p.paint(); await tap(p, 'fcRefsShare');
  p.resume('2026-12-30T10:01:00Z'); p.resume('2026-12-30T10:02:00Z'); assert.deepEqual([asks.length, p.went], [1, []]);
  p = open({ data: officials(), nav, now: '2026-12-30T16:59:00Z' }); await p.paint(); await tap(p, 'fcRefsShare');
  p.resume('2026-12-30T17:00:30Z'); assert.deepEqual(p.went, [], 'the page loads again in the middle of sharing the third card');
  asks.pop()(); await p.paint(); assert.deepEqual(p.went, [['reload']], 'and never afterwards');
  assert.match(/<section id="frontCards"[\s\S]*?<\/section>/.exec(markup)[0], /<a[^>]*href="\/cards"[^>]*>See all share cards<\/a>/, 'the homepage does not lead to the rest of the cards');
}

/* ---- 8d2. all share cards: /cards ------------------------------------------ */
/* The cards that can have more than one league, and do in this made-up data. */
const MANY = ['scAll', 'scRefs', 'scAcca', 'scStrong', 'scClash', 'scRank', 'scStreak'];
const PLACES = ['scAll', 'scRefs', 'scAcca', 'scStrong', 'scClash', 'scMatch', 'scSheet', 'scRound', 'scBoard', 'scRank', 'scStreak'];
const KINDS = ['day', 'refs', 'acca', 'strongest', 'clash', 'match', 'statsheet', 'sheet', 'board', 'rank', 'streak'];
const PARTS = ['scDay', 'scWeek', 'scOne', 'scLeague', 'scPlayers'];
const there = (p) => PLACES.filter((id) => !p.el(id).hidden);
const parts = (p) => PARTS.filter((id) => !p.el(id).hidden);
const pictured = (p) => PLACES.filter((id) => p.el(`${id}Img`).src && !p.el(`${id}Img`).hidden);
const ready = (p, id) => p.el(`${id}Send`).attrs['aria-disabled'] === 'false';
const send = async (p, id) => { p.el(`${id}Send`).listeners.click({}); await p.paint(); };
const pick = async (p, id, value) => { const e = p.el(id); e.value = value; e.listeners.change.call(e, {}); await p.paint(); };
const full = async (p) => { for (let i = 0; i < 8; i++) await p.paint(); };
const listed = (p, id) => [...p.el(id).innerHTML.matchAll(/value="([^"]+)"/g)].map((m) => m[1]);
const said = (p) => ['scNote', 'scDayHead', 'scMatchPick', 'scLeaguePick', ...PLACES.flatMap((id) => [`${id}Name`, `${id}What`, `${id}Say`].filter((x) => markup.includes(`id="${x}"`)))].map((id) => p.el(id).innerHTML).concat(PLACES.map((id) => p.el(`${id}Img`).alt || '')).join(' | ');
const sound = (p, why) => { assert.deepEqual(p.logged, [], `${why}: ${p.logged[0]}`); assert.ok(!/undefined|NaN|null|Infinity|\[object|\u2013|\u2014/.test(said(p)), `${why}: ${said(p)}`); };
/* Two leagues with a booking record, and a Championship round of four. */
const everything = () => {
  const d = officials(), more = league('EFLC', [{ id: 7, h: 'GGG', a: 'HHH', d: '2026-12-30T19:45:00+00:00' }, ...['UV', 'WX', 'TY'].map(([h, a], i) => ({ id: 11 + i, h: h.repeat(3), a: a.repeat(3), d: '2026-12-30T20:15:00+00:00' }))]);
  d.eflc = more;
  /* Two quiet clubs in each league, so the rest are carded more often than its average. */
  for (const L of [d.laliga, d.seriea, d.eflc]) for (const st of Object.values(L.fxstats)) for (const c of ['TTT', 'UUU']) if (st[c]) st[c] = { ...st[c], yc: 1 };
  for (const [key, a, b] of [['laliga', 'AAA', 'BBB'], ['seriea', 'EEE', 'FFF']]) {
    const men = [a, b].flatMap((c) => d[key].players.filter((p) => p.c === c).slice(0, 7));
    d[key].bookings = { rounds: 14, players: men.map((m, i) => ({ n: m.n, c: m.c, rds: Object.fromEntries(Array.from({ length: 8 - (i % 7) }, (_, r) => [r + 1, 1])) })),
      form: Object.fromEntries(men.map((m, i) => [`${m.c}|${m.n}`, ['11011', '01110', '10000'][i % 3]])) };
  }
  return d;
};
/* The accas on record, as the database sends them. */
const RECORD = (accas) => (u) => Promise.resolve({ ok: true, json: () => Promise.resolve(String(u).includes('/plb_accas') ? accas.map(({ legs_, ...a }) => a) : accas.flatMap((a) => a.legs_.map((l, i) => ({ acca_id: a.id, leg: i + 1, ...l })))) });
const bet = (d, over = {}) => {
  const man = (key, club) => d[key].players.find((x) => x.c === club).n;
  const l = (league, key, club, fixture_id) => ({ league, player: man(key, club), club, fixture_id, prob: 0.3, priced_odds: 3.1, kickoff: '2026-12-30T17:00:00+00:00' });
  return { id: 'ALL:1', league: 'ALL', season: '2026-27', matchday: null, kickoff_first: '2026-12-30T17:00:00+00:00', legs: 3, stake: 0.5, fair_odds: 41.49, priced_odds: 34.52, status: 'open',
    legs_: [l('LL', 'laliga', 'AAA', 1), l('SA', 'seriea', 'EEE', 1), l('EFLC', 'eflc', 'GGG', 7)], ...over };
};
const cards = (over = {}) => { const d = over.data || everything(); return open({ path: '/cards', data: d, reply: 'reply' in over ? null : RECORD([bet(everything())]), ...over }); };
{
  const p = cards();
  assert.equal(p.route, 'cards'); assert.match(p.title, /All share cards$/);
  assert.deepEqual(p.fetched, [], 'the page asks the network for something before it has shown anything');
  await full(p); sound(p, 'all the cards');
  assert.deepEqual([parts(p), there(p), pictured(p)], [PARTS, PLACES, PLACES], 'one of the eleven cards is missing'); assert.ok(PLACES.every((id) => ready(p, id)));
  assert.deepEqual(PLACES.map((id) => blobOn(p, id).kind), KINDS, 'a card is in another card\'s place');
  assert.equal((markup.match(/<\w+[^>]* id="sc\w+Send"/g) || []).length, 11, '/cards does not hold eleven cards');
  for (const id of PLACES) assert.ok(p.el(`${id}Img`).alt.length > 40 && /\d/.test(p.el(`${id}Img`).alt), `${id} has no real description: ${p.el(`${id}Img`).alt}`);
  assert.equal(new Set(PLACES.map((id) => p.el(`${id}Img`).alt)).size, 11, 'two pictures have one description');
  assert.equal(p.el('scNote').textContent, ''); assert.equal(text(p.el('scDayHead').innerHTML), 'The day: Wednesday 30 December');
  /* The same cards as the homepage draws for the same day and match. */
  const home = open({ data: everything() }); await home.paint();
  for (const [a, b] of [['scRefs', 'fcRefs'], ['scAll', 'fcDay'], ['scMatch', 'fcMatch']]) assert.deepEqual(blobOn(p, a).spec, blobOn(home, b).spec, `${a} is not the homepage's card`);
  assert.equal(p.el('scMatchName').textContent, blobOn(p, 'scMatch').spec.title);
  /* Every card says when its results end and when it was made. */
  for (const id of PLACES) { const { meta: m } = blobOn(p, id).spec, own = MANY.includes(id); if (own) assert.match(m.results, /^Results: ([A-Z][a-z A-Z]+ to 14 Oct(, )?){2,4}\.$/, id); assert.deepEqual([own ? '2026-10-14' : m.resultsTo, m.madeAt.slice(0, 10)], ['2026-10-14', '2026-12-30'], `${id} does not date itself`); }
  assert.ok(blobOn(p, 'scStrong').spec.rows.every((r) => /^(Wed 30 Dec|Sat 2 Jan), \d\d:\d\d$/.test(r.when)), 'a date on the week ahead card is not written as the others are');
  assert.ok(!/hottest/i.test(JSON.stringify(PLACES.map((id) => blobOn(p, id).spec))));
  assert.equal(p.el('scRefsWhat').textContent, 'Yellow cards a game for the referees on Wednesday 30 December, each against their league\'s average.');
  /* The words of the page. */
  const page = /<section class="front" data-for="cards">[\s\S]*?(?=<section class="hero")/.exec(markup)[0];
  assert.ok(text(page).includes('Pick a card, then share it or save it. Every card uses the latest numbers.'));
  assert.ok(/18\+/.test(page) && /href="https:\/\/www\.begambleaware\.org\/"/.test(page), 'the page has lost its 18+ line');
  assert.ok(!/\btips?\b|sure thing|guaranteed|banker|hottest/i.test(text(page) + said(p)), 'the page sells');
  for (const id of PLACES) assert.match(page, new RegExp(`id="${id}Say" role="status"`), `${id} does not say what happened`);
  assert.ok(!/lb-cards/.test(markup), 'the tab bar has a new tab');
  assert.match(/<section class="hero" data-for="home">[\s\S]*?<\/section>/.exec(markup)[0], /<a href="\/cards">/, '/matches does not lead to the cards');
}
{ /* One league at a time: which it opens on, what each has, and its own numbers. */
  const p = cards(); await full(p);
  assert.deepEqual(listed(p, 'scLeaguePick'), ['EFLC', 'LL', 'SA'], 'a league with no match to come is in the list, or one with matches is not');
  assert.equal(p.el('scLeaguePick').value, 'EFLC');
  const champ = blobOn(p, 'scRound').spec; assert.deepEqual([champ.title, champ.corners, champ.rows.length, champ.league], ['Championship round', false, 4, 'EFLC']);
  assert.ok(champ.notes.includes('Championship corners: not tested'));
  /* Whole club names, not three letters: the list on /match has them too. */
  assert.ok(blobOn(p, 'scBoard').spec.rows.every((r) => /^[A-Z]{3} Town v [A-Z]{3} Town$/.test(r.fixture)), `a club is three letters on players to watch: ${blobOn(p, 'scBoard').spec.rows[0].fixture}`);
  await pick(p, 'scLeaguePick', 'LL'); await full(p); sound(p, 'La Liga');
  const round = blobOn(p, 'scRound').spec, board = blobOn(p, 'scBoard').spec, dayCard = blobOn(p, 'scAll').spec;
  assert.deepEqual([round.title, round.corners, round.rows.length, board.league, board.rows.length], ['La Liga round', true, 4, 'LL', 10]);
  assert.ok(dayCard.rows.some((r) => r.teams === 'AAA Town v BBB Town' && r.cards === round.rows.find((x) => x.home.code === 'AAA' && x.away.code === 'BBB').cards), 'one match has two numbers');
  assert.ok(p.el('scRoundImg').alt.includes('La Liga') && p.el('scBoardWhat').textContent.includes('La Liga'), 'the words are still another league\'s');
  await send(p, 'scBoard'); assert.equal(p.saved.at(-1).blob, blobOn(p, 'scBoard'), 'the button sends the league picked before');
  /* One match is not a round, and its players can still be booked. */
  await pick(p, 'scLeaguePick', 'SA'); await full(p); sound(p, 'Serie A');
  assert.deepEqual([p.el('scRound').hidden, p.el('scBoard').hidden, blobOn(p, 'scBoard').spec.league], [true, false, 'SA']);
  await pick(p, 'scLeaguePick', 'EFLC'); await full(p); assert.deepEqual(blobOn(p, 'scRound').spec.rows, champ.rows, 'a league is not the same the second time');
  /* A match called off is on neither card, and no referee makes no card. */
  const d = everything(); d.laliga.fixtures.find((f) => f.id === 1 && f.st === 'NS').st = 'PST';
  const q = cards({ data: d }); await full(q); await pick(q, 'scLeaguePick', 'LL'); await full(q);
  assert.equal(blobOn(q, 'scRound').spec.rows.length, 3); assert.ok(!/AAA Town v BBB Town/.test(JSON.stringify([blobOn(q, 'scRound').spec, blobOn(q, 'scBoard').spec])), 'a match called off is on a league card');
  /* Nothing to open on in the first league: the next one is shown. */
  const none = cards({ data: { ...everything(), eflc: {} } }); await full(none); assert.deepEqual([none.el('scLeaguePick').value, none.el('scRound').hidden], ['LL', false]);
}
{ /* Card Clashes: the week's matches, in club names and counts, from what was played. */
  const d = everything(), set = (L, c, yc) => { for (const f of L.fixtures) if (f.st === 'FT' && L.fxstats[f.id][c]) L.fxstats[f.id][c].yc = yc; };
  /* AAA is shown one card a match, so a match of AAA's can only be the other way round. */
  set(d.laliga, 'AAA', 1);
  let p = cards({ data: d }); await full(p); sound(p, 'card clashes'); const s = blobOn(p, 'scClash').spec;
  assert.ok(s.rows.length >= 3 && s.rows.length <= 6); assert.ok(s.rows.every((r) => / v /.test(r.match) && r.facts.length === 2 && r.facts.every((f) => /^\d+ of \d+ matches$/.test(f.count))));
  const a = s.rows.find((r) => r.match === 'AAA Town v BBB Town' && r.code === 'LL'); assert.equal(a?.facts[0].text, 'BBB Town shown 2+ cards', 'the match where only the other side is often carded');
  assert.ok(!s.rows.some((r) => r.facts[0].text.startsWith('AAA Town') && r.code === 'LL'), 'a side shown one card a match is on the card for its cards');
  assert.ok(s.rows.every((r) => p.el('scClashImg').alt.includes(`${r.match}, ${r.when.replace(' \u00b7', ',')}: ${r.facts[0].text} in ${r.facts[0].count}`)), 'the description leaves a row out');
  assert.ok(p.el('scClashImg').alt.endsWith(s.meta.results) && /^Results: .+,.+\.$/.test(s.meta.results), 'the description leaves out the results dates');
  assert.match(p.el('scClashImg').alt, /What has happened, not a forecast\./); assert.match(p.el('scClashWhat').textContent, /not a forecast\.$/); assert.equal(p.el('scClashNone').hidden, true);
  await send(p, 'scClash'); assert.deepEqual([p.saved.at(-1).blob, p.saved.at(-1).name], [blobOn(p, 'scClash'), 'flag-and-card-clashes.png']);
  /* Each league's own results date, when one is behind. */
  { const behind = everything(); behind.seriea.fixtures = behind.seriea.fixtures.filter((f) => f.st !== 'FT' || f.r < 13);
    p = cards({ data: behind }); await full(p); const s = blobOn(p, 'scClash').spec, said = s.meta.results, on = new Set(s.rows.map((r) => r.code));
    for (const [code, t] of [['EFLC', 'Championship to 14 Oct'], ['LL', 'La Liga to 14 Oct'], ['SA', 'Serie A to 12 Oct']]) assert.equal(said.includes(t), on.has(code), `card clashes: ${said}`); assert.ok(on.size > 1);
    /* And so has every other card with two leagues or more on it. */
    for (const id of MANY.filter((x) => x !== 'scClash')) { const line = blobOn(p, id).spec.meta.results; assert.ok(/Serie A to 12 Oct/.test(line) && /(La Liga|Championship) to 14 Oct/.test(line) && !/(La Liga|Championship) to 12|Serie A to 14/.test(line), `${id}: ${line}`); }
    /* A share.js from before the rule: the oldest date of them all, and nothing breaks. */
    p = cards({ data: behind, share: (S) => { delete S.resultsMeta; } }); await full(p); assert.deepEqual(p.logged, []);
    for (const id of ['scAcca', 'scRank', 'scStreak']) assert.equal(blobOn(p, id).spec.meta.resultsTo, '2026-10-12', `${id} beside an old share.js`); }
  /* Too few: no card, a plain line, and the week ahead stays. */
  const few = everything(); for (const k of ['laliga', 'seriea', 'eflc']) for (const c of few[k].CLUBS) set(few[k], c.short, 1);
  p = cards({ data: few }); await full(p); sound(p, 'no clashes'); assert.deepEqual([p.el('scClash').hidden, p.el('scClashNone').hidden, p.el('scStrong').hidden], [true, false, false], 'too few clashes is not said');
  assert.equal(p.el('scClashNone').textContent, 'There is no Card Clashes card this week. Fewer than three matches fit it.');
  few.seriea.fxstats = null; p = cards({ data: few }); await full(p); assert.equal(p.el('scClashNone').textContent, 'There is no Card Clashes card this week. Fewer than three matches fit it. We could not load the card counts for Serie A.');
  /* No counts at all: that is the reason, and not that too few matches fit. */
  const nil = everything(); for (const k of ['laliga', 'seriea', 'eflc']) nil[k].fxstats = null; p = cards({ data: nil }); await full(p); sound(p, 'no counts'); assert.deepEqual([p.el('scClash').hidden, p.el('scClashNone').hidden, p.el('scClashNone').textContent], [true, false, 'There is no Card Clashes card this week. We could not load the card counts.']);
  /* A match that kicked off within the last two hours and still says "not started". */
  const late = everything(), m1 = late.laliga.fixtures.find((f) => f.id === 1 && f.st === 'NS'); m1.d = '2026-12-30T08:30:00+00:00'; p = cards({ data: late }); await full(p); assert.ok(!blobOn(p, 'scClash').spec.rows.some((r) => r.match === 'AAA Town v BBB Town' && r.code === 'LL'), 'a match that has kicked off is on Card Clashes');
  /* One league has no stats file: it is named, and the rest are there. */
  const bare = everything(); bare.seriea.fxstats = null; p = cards({ data: bare }); await full(p); assert.ok(blobOn(p, 'scClash').spec.notes.includes('Not here: Serie A. We have no card counts for it.')); assert.ok(!blobOn(p, 'scClash').spec.rows.some((r) => r.code === 'SA'));
  /* Files of the last release: no card, no line, and nothing else is lost. */
  for (const over of [{ core: (c) => { delete c.cardClashes; } }, { share: (S) => { delete S.clashSpec; } }]) { p = cards(over); await full(p); sound(p, 'an old file'); assert.deepEqual([p.el('scClash').hidden, p.el('scClashNone').hidden, there(p).length], [true, true, 10]); }
  /* The homepage stays at three. */
  p = open({ data: everything() }); await p.paint(); assert.ok(!p.drawn.some((b) => b.kind === 'clash') && p.drawn.length === 3);
}
{ /* The players' cards. */
  const p = cards(); await full(p); const rank = blobOn(p, 'scRank').spec, streak = blobOn(p, 'scStreak').spec;
  assert.deepEqual(rank.panels.map((x) => [x.code, x.title, x.rows[0].v]), [['LL', 'La Liga', 8], ['SA', 'Serie A', 8]]);
  assert.ok(rank.panels.every((x) => x.rows.every((r, i, all) => !i || all[i - 1].v >= r.v)), 'not most cards first');
  assert.ok(streak.rows.length > 3 && streak.rows.every((r) => Number(r.hit[0]) >= 3), 'a player without a streak is on the streaks card');
  assert.match(p.el('scStreakImg').alt, /4\/5/);
  const calm = everything(); for (const k of ['laliga', 'seriea']) for (const id in calm[k].bookings.form) calm[k].bookings.form[id] = '10000';
  const c = cards({ data: calm }); await full(c); assert.deepEqual([c.el('scRank').hidden, c.el('scStreak').hidden], [false, true], 'an empty card of streaks');
  const q = cards({ data: officials() }); await full(q); assert.deepEqual([q.el('scPlayers').hidden, there(q).includes('scAll')], [true, true], 'cards of a booking record there is not');
}
{ /* Only what is near the screen is drawn, and one at a time. */
  const jobs = [], kinds = ['dayRefsCard', 'matchdayCard', 'strongestCard', 'accaCard', 'jointMatchCard', 'statSheetCard'];
  const p = cards({ near: true, share: (S) => { for (const n of kinds) { const was = S[n]; S[n] = (x) => { const b = was(x); return new Promise((ok) => jobs.push(() => b.then(ok))); }; } } });
  await full(p); assert.equal(p.drawn.length, 0, 'a picture is drawn before it is near the screen');
  p.look('scStrong'); p.look('scRefs'); await full(p); assert.deepEqual(p.drawn.map((b) => b.kind), ['strongest'], 'two pictures are drawn at once');
  jobs.shift()(); await full(p); assert.deepEqual(p.drawn.map((b) => b.kind), ['strongest', 'refs']); jobs.shift()(); await full(p);
  assert.deepEqual([pictured(p), p.drawn.length], [['scRefs', 'scStrong'], 2], 'pictures nowhere near the screen are drawn');
  /* Another match while the first is being drawn: the first never lands. */
  p.look('scMatch'); await full(p); const first = p.drawn.length - 1; await pick(p, 'scMatchPick', 'SA|1'); jobs.shift()(); await full(p);
  assert.deepEqual([pictured(p).includes('scMatch'), ready(p, 'scMatch')], [false, false], 'the match picked before is shown under the name of the new one');
  jobs.shift()(); await full(p); assert.ok(p.drawn.indexOf(blobOn(p, 'scMatch')) > first); assert.equal(p.el('scMatchName').textContent, 'EEE Town v FFF Town'); assert.ok(p.el('scMatchImg').alt.includes('EEE Town v FFF Town'));
  sound(p, 'near the screen');
}
{ /* The list of matches, and both cards that follow it. */
  const p = cards(); await full(p);
  assert.deepEqual(listed(p, 'scMatchPick').sort(), ['EFLC|11', 'EFLC|12', 'EFLC|13', 'EFLC|7', 'LL|1', 'LL|2', 'LL|3', 'LL|4', 'SA|1']); assert.equal(p.el('scMatchPick').value, /lg=([A-Z]+)&amp;id=(\d+)/.exec(picks(open({ data: everything() })).cards).slice(1).join('|'), 'the list does not open on the match with the most cards expected');
  assert.deepEqual([...p.el('scMatchPick').innerHTML.matchAll(/optgroup label="([^"]+)"/g)].map((m) => m[1]), ['Wednesday 30 December', 'Saturday 2 January']);
  await pick(p, 'scMatchPick', 'LL|3'); await full(p);
  assert.equal(blobOn(p, 'scMatch').spec.title, 'AAA Town v CCC Town'); assert.deepEqual([blobOn(p, 'scSheet').spec.home.short, blobOn(p, 'scSheet').spec.away.short], ['AAA', 'CCC'], 'the stat sheet is for the match picked before');
  assert.ok(p.el('scSheetImg').alt.includes('AAA Town v CCC Town'));
  { const s = blobOn(p, 'scMatch').spec, of = (c) => everything().laliga.players.filter((x) => x.c === c).map((x) => x.n);
    for (const [side, club] of [[0, 'AAA'], [1, 'CCC']]) assert.ok(s.sides[side].risks.length && s.sides[side].risks.every((x) => of(club).includes(x.name)), `the match card gives ${club} the other club's players`); }
  for (const id of ['scMatch', 'scSheet']) { await send(p, id); assert.equal(p.saved.at(-1).blob, blobOn(p, id), 'the button sends the match picked before'); }
  { /* The name the match gives him, on the day's card, the league's and the match's. */
    const d = everything(); whistle(d, 'eflc', 7, 'E Bell', 6); d.eflc.fixtures.find((f) => f.id === 7).ref = 'Elliot Bell';
    const b = cards({ data: d }); await full(b); await pick(b, 'scMatchPick', 'EFLC|7'); await full(b);
    assert.deepEqual([blobOn(b, 'scRefs').spec.groups[0].rows[0].name, blobOn(b, 'scMatch').spec.ref.name], ['Elliot Bell', 'Referee: Elliot Bell']);
    assert.ok(blobOn(b, 'scStrong').spec.rows.some((r) => r.ref === 'Elliot Bell')); assert.ok(blobOn(b, 'scRound').spec.rows.some((r) => r.line.endsWith('Referee: Elliot Bell'))); assert.ok(JSON.stringify(blobOn(b, 'scSheet').spec.ref).includes('Elliot Bell'));
  }
  { /* Only the league on show is worked out: a slow phone stood still for seconds. */
    const calls = {}, count = (S) => { for (const n of ['deskBoardSpec', 'leagueRoundSpec']) { const was = S[n]; S[n] = (...a) => { calls[n] = (calls[n] || 0) + 1; return was(...a); }; } };
    const b = cards({ share: count }); await full(b); assert.deepEqual(calls, { leagueRoundSpec: 1, deskBoardSpec: 1 }, 'cards nobody has picked are worked out');
    await pick(b, 'scLeaguePick', 'LL'); assert.deepEqual(calls, { leagueRoundSpec: 2, deskBoardSpec: 2 });
  }
  { /* One league, or one card, at a time: the phone gets its turn back in between. */
    const at = { price: new Set(), refs: new Set(), round: new Set() }, dates = []; let b = null;
    const mark = (k, f) => (...a) => { if (b) at[k].add(b.turn.n); return f(...a); };
    b = cards({ late: ['nothing'],
      core: (c) => { c.teamCardMarkets = mark('price', c.teamCardMarkets); const was = c.strongestGames; c.strongestGames = (rows, o) => { dates.push(...rows.map((r) => typeof Object.getOwnPropertyDescriptor(r, 'when').get)); return was(rows, o); }; },
      share: (S) => { S.dayRefsSpec = mark('refs', S.dayRefsSpec); S.leagueRoundSpec = mark('round', S.leagueRoundSpec); } });
    assert.ok('data-wait' in b.el('scNote').attrs, 'nothing holds the place of the cards, so the foot of the page jumps');
    b.run(100); await full(b); assert.ok(!('data-wait' in b.el('scNote').attrs)); assert.ok(pictured(b).length > 5, 'the cards do not come when the work is split up');
    assert.equal(at.price.size, 4, 'the four leagues are not worked out one at a time');
    assert.ok(![...at.refs, ...at.round].some((n) => at.price.has(n)) && ![...at.refs].some((n) => at.round.has(n)), 'the cards are worked out in one go with the numbers');
    assert.ok(dates.length && dates.every((t) => t === 'function'), 'the date is written out for every match of the season');
  }
  /* No referee named anywhere: no card of them for the day. */
  const q = cards({ data: light() }); await full(q); assert.ok(!there(q).includes('scRefs') && there(q).includes('scAll'));
  /* The likeliest man of a side is out: he is on no league card. */
  const d = everything(); const out = star(d, 'laliga', 'AAA', {}); d.laliga.injuries = [];
  const r = cards({ data: d, core: (c) => { const was = c.unavailable; c.unavailable = (n, club, list, id) => (n === out.n ? { out: true } : was(n, club, list, id)); c.availabilityLabel = (u) => (u && u.out ? { out: true, text: 'OUT', title: '' } : null); } });
  await full(r); await pick(r, 'scLeaguePick', 'LL'); await full(r); assert.ok(!JSON.stringify(blobOn(r, 'scBoard').spec).includes(out.n), 'a player who is out is one to watch');
  assert.ok(!there(r).includes('scAcca'), 'an acca with a player who is out is still recommended');
}
{ /* The acca: which one, and what it says. */
  const d = everything(), see = async (accas, over = {}) => { const p = cards({ data: d, reply: RECORD(accas), ...over }); await full(p); sound(p, 'acca'); return p; };
  let p = await see([bet(d)]); const what = p.el('scAccaWhat').textContent;
  assert.match(what, /^3 players to be booked\. Each chance is as saved when the acca was picked\. Our numbers make the chance 2\.41%, so it is more likely to lose than win\.$/);
  assert.ok(p.el('scAccaImg').alt.includes('2.41%')); assert.equal(blobOn(p, 'scAcca').spec.fairOdds, 41.49);
  p = await see([bet(d, { fair_odds: 1.6 })]); assert.match(p.el('scAccaWhat').textContent, /Our numbers make the chance 62\.50%\. It can still lose\.$/);
  p = await see([bet(d, { fair_odds: 2.01 })]); assert.match(p.el('scAccaWhat').textContent, /make the chance 49\.75%, so it is more likely to lose/);
  const league = bet(d, { id: 'LL:1', league: 'LL', matchday: 18, kickoff_first: '2026-12-30T16:00:00+00:00' });
  p = await see([league, bet(d)]); assert.equal(blobOn(p, 'scAcca').spec.league, 'ALL', 'the acca across the leagues does not come first');
  p = await see([league]); assert.match(blobOn(p, 'scAcca').spec.subtitle, /Matchday 18/);
  /* The record prices every leg on likely minutes, a Premier League player's too,
     so the picture, its description and the line under it never say otherwise. */
  {
    const legs_ = bet(d).legs_, pl = [{ ...legs_[0], league: 'PL' }, ...legs_.slice(1)], price = 'A player\u2019s % is his chance of a card as saved when picked, allowing for his likely minutes.';
    const q = everything(); q.pl.players.push({ ...q.pl.players[0], n: pl[0].player, c: 'AAA' }); q.pl.fixtures.push({ ...q.laliga.fixtures.find((f) => f.id === 1 && f.st === 'NS'), id: 901 }); pl[0].fixture_id = 901;
    const v = cards({ data: q, reply: RECORD([bet(d, { legs_: pl })]) }); await full(v);
    const said_ = [blobOn(v, 'scAcca').spec.chance, v.el('scAccaImg').alt, v.el('scAccaWhat').textContent];
    assert.equal(said_[0], price); assert.ok(said_[1].includes(price), said_[1]); assert.ok(!/full match/.test(said_.join(' ')), said_.join(' | '));
  }
  for (const [why, accas] of [['settled', [bet(d, { status: 'lost' })]], ['started', [bet(d, { kickoff_first: '2026-12-30T09:00:00+00:00' })]], ['short of a leg', [bet(d, { legs: 4 })]], ['without a price', [bet(d, { fair_odds: null })]],
    ['on a match nobody knows', [bet(d, { legs_: bet(d).legs_.map((l) => ({ ...l, fixture_id: 555 })) })]], ['not there', []]]) {
    p = await see(accas); assert.ok(!there(p).includes('scAcca'), `an acca ${why} is on the page`); assert.ok(there(p).includes('scAll'));
  }
  const off = everything(); off.seriea.fixtures.find((f) => f.id === 1 && f.st === 'NS').st = 'PST'; p = cards({ data: off }); await full(p); assert.ok(!there(p).includes('scAcca'), 'an acca on a called off match is on the page');
  for (const reply of [() => Promise.reject(new Error('offline')), () => Promise.resolve({ ok: false })]) { p = cards({ reply }); await full(p); sound(p, 'no record'); assert.ok(!there(p).includes('scAcca') && there(p).length === 10); }
}
{ /* What cannot be drawn is left out, and its part of the page with it. */
  const no = (n) => (S) => { S[n] = () => Promise.reject(new Error('planted')); };
  let p = cards({ share: no('strongestCard') }); await full(p); assert.deepEqual([p.el('scStrong').hidden, p.el('scWeek').hidden, pictured(p).length], [true, false, 10], 'a card that will not draw keeps its place');
  /* The two lists stay, so another league or match can be tried. */
  p = cards({ share: (S) => { no('cheatSheetCard')(S); no('bookingBoardCard')(S); } }); await full(p); assert.deepEqual([p.el('scRound').hidden, p.el('scBoard').hidden, p.el('scLeague').hidden], [true, true, false]);
  { /* Tried once. */
    let tries = 0; p = cards({ share: (S) => { S.strongestCard = () => { tries++; return Promise.reject(new Error('planted')); }; } }); await full(p); assert.equal(tries, 1, 'a card that will not draw is tried again');
  }
  { /* A drawing that never finishes: the rest wait for it, and then carry on. */
    p = cards({ share: (S) => { S.matchdayCard = () => new Promise(() => {}); } }); await full(p); assert.deepEqual(pictured(p), []);
    p.run(5000); await full(p); assert.deepEqual([pictured(p), p.el('scAll').hidden], [[], false], 'a slow phone is not given time to draw');
    for (let i = 0; i < 20; i++) { p.run(1000); await full(p); } assert.deepEqual([pictured(p).length, p.el('scAll').hidden], [10, true], 'a drawing that never finishes blocks the rest');
    p = open({ data: officials(), share: (S) => { S.matchdayCard = () => new Promise(() => {}); } }); await p.paint(); assert.deepEqual(shownCards(p), []);
    for (let i = 0; i < 20; i++) { p.run(1000); await p.paint(); } assert.deepEqual([shownCards(p), p.el('fcDay').hidden, !!p.el('fcRefsImg').src], [['match'], true, true], 'on the homepage, a drawing that never finishes blocks the rest');
    /* A page put away in the middle: the time away does not count. */
    let land; p = cards({ share: (S) => { const was = S.dayRefsCard; S.dayRefsCard = (x) => { const b = was(x); return new Promise((ok) => { land = () => b.then(ok); }); }; } }); await full(p);
    p.run(2000); p.resume('2026-12-30T10:08:00Z'); p.run(1000); await full(p); land(); await full(p); assert.ok(pictured(p).includes('scRefs'), 'a card is given up on because the phone was put away');
  }
  for (const lose of ['dayRefsSpec', 'jointMatchSpec', 'strongestCard', 'accaRowSpec', 'deskBoardSpec', 'leagueRoundSpec', 'rankCard', 'weekSpec', 'deskStatSheetSpec', 'cheatSheetSpec', 'clashSpec', 'clashCard']) {
    p = cards({ share: (S) => { delete S[lose]; } }); await full(p); assert.ok(!/undefined|NaN|null/.test(said(p)), lose); assert.ok(pictured(p).length >= 7, `an older share.js without ${lose} loses the other cards`);
  }
  p = cards({ now: '2027-01-03T10:00:00Z' }); await full(p); sound(p, 'no matches to come'); assert.deepEqual([parts(p), p.el('scNote').textContent], [['scPlayers'], ''], 'only the players\' cards need no match to come');
  p = cards({ data: officials(), now: '2027-01-03T10:00:00Z' }); await full(p); assert.deepEqual([parts(p), p.el('scNote').textContent], [[], 'There are no cards to share yet.']);
  p = cards({ data: {}, reply: null }); await full(p); assert.deepEqual([parts(p), p.el('scNote').textContent], [[], 'The match data could not be loaded. Reload the page to try again.']);
  const { seriea, ...rest } = everything(); p = cards({ data: rest, reply: null }); await full(p); assert.match(p.el('scNote').textContent, /^The Serie A data could not be loaded, so these cards do not cover it\.$/);
  /* A slow league is waited for, and what was picked stays. */
  const d = everything(); p = open({ path: '/cards', late: ['seriea'], data: { ...d, seriea: {} } }); p.run(5000); await p.paint(); assert.deepEqual(parts(p), []); assert.equal(p.el('scNote').innerHTML, '');
  p.run(16000); await full(p); assert.match(p.el('scNote').textContent, /Still loading: Serie A\./); assert.deepEqual(listed(p, 'scLeaguePick'), ['EFLC', 'LL']); await pick(p, 'scLeaguePick', 'LL'); await pick(p, 'scMatchPick', 'LL|3');
  p.arrive('seriea', d.seriea); p.run(1100); await full(p);
  assert.deepEqual([p.el('scLeaguePick').value, blobOn(p, 'scRound').spec.league, p.el('scMatchPick').value, p.el('scMatchName').textContent, blobOn(p, 'scSheet').spec.away.short, listed(p, 'scLeaguePick'), p.el('scNote').textContent], ['LL', 'LL', 'LL|3', 'AAA Town v CCC Town', 'CCC', ['EFLC', 'LL', 'SA'], '']);
  /* The leagues that were there first are still there, with their own numbers and names. */
  for (const [code, n] of [['EFLC', 4], ['LL', 4]]) { await pick(p, 'scLeaguePick', code); await full(p); assert.equal(blobOn(p, 'scRound').spec.rows.length, n); assert.match(blobOn(p, 'scBoard').spec.rows[0].fixture, / Town v /, `${code}: names are lost when a slow league comes in`); }
}
{ /* Share or save. */
  const asks = [], nav = { canShare: () => true, share: ({ files }) => new Promise((ok, no) => asks.push({ file: files[0], ok, no })) };
  let p = cards(); await full(p); await send(p, 'scRefs');
  assert.deepEqual([p.saved.length, p.saved[0].blob, p.el('scRefsSay').textContent, p.el('scAllSay').textContent], [1, blobOn(p, 'scRefs'), 'Saved to your device.', '']);
  p = cards({ nav, now: '2026-12-30T16:59:00Z' }); await full(p); p.el('scAllSend').listeners.click({}); assert.equal(asks.length, 1, 'the picture is not shared inside the tap'); await p.paint();
  assert.equal(asks[0].file.blob, blobOn(p, 'scAll')); assert.deepEqual([ready(p, 'scAll'), ready(p, 'scRefs')], [false, true]); await send(p, 'scAll'); assert.equal(asks.length, 1, 'one card is sent twice');
  p.resume('2026-12-30T17:00:30Z'); assert.deepEqual(p.went, [], 'the page loads again in the middle of a share');
  asks[0].ok(); await p.paint(); assert.deepEqual([p.went, p.el('scAllSay').textContent], [[['reload']], 'Shared.']);
  p = cards({ nav }); await full(p); await send(p, 'scAcca'); asks.pop().no(Object.assign(new Error('x'), { name: 'AbortError' })); await p.paint(); assert.deepEqual([p.saved.length, p.el('scAccaSay').textContent, ready(p, 'scAcca')], [0, 'Not shared.', true]);
  p = cards(); await full(p); p.ctx.PLDSave.file = () => { throw new Error('planted'); }; await send(p, 'scStreak'); assert.deepEqual([p.el('scStreakSay').textContent, ready(p, 'scStreak')], ['The card could not be shared or saved. Try again.', true]);
  /* Seen again. */
  for (const [when, want] of [['2026-12-30T10:20:00Z', 0], ['2026-12-30T11:10:00Z', 1], ['2026-12-31T00:01:00Z', 1]]) { p = cards(); await full(p); p.resume(when); assert.equal(p.went.length, want, `seen again at ${when}`); }
  /* The homepage's own rule: over ten minutes old, with a match inside ninety minutes and no team sheets. */
  for (const [when, want] of [['2026-12-30T15:49:00Z', 0], ['2026-12-30T15:51:00Z', 1]]) for (const path of ['/cards', '/']) {
    p = path === '/' ? open({ data: officials(), now: '2026-12-30T15:40:00Z' }) : cards({ now: '2026-12-30T15:40:00Z' }); await full(p); p.resume(when); assert.equal(p.went.length, want, `${path} seen again at ${when}, before the team sheets`);
  }
  p = cards({ now: '2026-12-30T16:50:00Z' }); await full(p); p.resume('2026-12-30T17:01:00Z'); assert.deepEqual(p.went, [['reload']], 'a match that has started is still offered');
}
{ /* Two cards a row on a phone 390 or 360 wide, one when it is narrower than about 350, and wider ones on a computer. */
  const at = (w) => {
    const room = w - 32, rules = [...src.matchAll(/(?:@media \(min-width:(\d+)px\)\{ )?\.sc-grid\{[^}]*minmax\(min\(100%,(\d+)px\),1fr\)[^}]*\}/g)].filter((m) => w >= Number(m[1] || 0));
    const gap = Number(/\.sc-grid\{[^}]*gap:\d+px (\d+)px/.exec(src)[1]), min = Math.min(room, Number(rules.at(-1)[2]));
    return Math.floor((room + gap) / (min + gap));
  };
  assert.deepEqual([320, 340, 360, 390].map(at), [1, 1, 2, 2], 'the cards are not two a row on a phone, or are squeezed on a narrow one'); assert.ok(at(1080) <= 4);
}
{ /* The address with .html on it, which people type, and the plain one. */
  const rules = read('_redirects').split('\n').map((l) => l.trim().split(/\s+/)).filter((r) => r[0].startsWith('/'));
  const goes = (path) => { const r = rules.find(([a]) => a === path || (a.endsWith('/*') && path.startsWith(a.slice(0, -1)))); return r.slice(1); };
  for (const path of ['/cards', '/cards.html', '/accas', '/accas.html']) assert.deepEqual(goes(path), ['/today.html', '200'], `${path} opens another page`);
}
{ /* THE FIVE MINUTES AFTER A RELEASE. A browser keeps core.js and share.js for five
     minutes, so a new page can meet the old ones. The names below came in with
     the ten cards. Without them every page still shows its data, offers no
     card, and /cards says when to come back. */
  const old = { core: (c) => { for (const n of ['resultsTo', 'roundsPlayed', 'roundsText', 'dayReferees', 'squadStatus']) delete c[n]; },
    share: (S) => { for (const n of ['weekSpec', 'dayRefsSpec', 'dayRefsCard', 'leagueRoundSpec', 'kickoffUK', 'leagueCards']) delete S[n]; } };
  const SHOWS = { '/booked': ['bookedLeagues', 'bookedRecent', 'bookedClubs'], '/': ['frontPicks'], '/matches': ['list'], '/season': ['list'], '/match': ['matchBody'] };
  const ties = [{ id: 1, d: '2027-01-20T20:00:00+00:00', r: 'League Stage - 7', h: 'AAA', hl: 'LL', a: 'EEE', al: 'SA', ref: null, st: 'NS' }];
  for (const [why, hooks] of [['an old core.js', { core: old.core }], ['an old share.js', { share: old.share }], ['both old', old]]) {
    for (const [path, ids] of Object.entries(SHOWS)) {
      const search = path === '/match' ? '?lg=LL&id=1' : '', over = { path, search, data: everything(), ties };
      const p = open({ ...over, ...hooks }), fresh = open(over); await p.paint(); await fresh.paint();
      assert.deepEqual(p.logged, [], `${path} with ${why}: ${p.logged[0]}`);
      for (const id of ids) {
        const size = (x) => text(x.el(id).innerHTML.replace(/<button[\s\S]*?<\/button>/g, '')).length;
        assert.ok(size(fresh) > 60 && size(p) > size(fresh) * 0.9, `${path} with ${why} loses #${id}: ${size(p)} letters of ${size(fresh)}`);
        assert.ok(/data-(share|sheet)/.test(fresh.el(id).innerHTML) || !['/matches', '/season', '/match'].includes(path), `${path} has no share button to lose`);
        assert.ok(!/data-(share|sheet)/.test(p.el(id).innerHTML), `${path} with ${why} offers a card it cannot draw`);
      }
      assert.deepEqual(shownCards(p), [], `${path} with ${why} shows a card made with old parts`);
    }
    const p = cards(hooks); await full(p); assert.deepEqual(p.logged, [], `/cards with ${why}: ${p.logged[0]}`);
    assert.deepEqual([there(p), p.el('scNote').textContent], [[], 'This page was updated a moment ago. Reload it in five minutes to see the cards.'], `/cards with ${why}`);
  }
}
{ /* A European tie that has been played, or is off, has no card, as in a league. */
  const tie = (id, st) => ({ id, d: '2026-12-0' + id + 'T20:00:00+00:00', r: 'League Stage - 6', h: 'AAA', hl: 'LL', a: 'EEE', al: 'SA', ref: null, st });
  const p = open({ path: '/europe', data: three(), ties: [tie(1, 'FT'), tie(2, 'AET'), tie(3, 'PEN'), tie(4, 'PST'), tie(5, 'NS')] }); await p.paint(); clean(p, '/europe');
  const html = p.el('uclBody').innerHTML; assert.equal(html.split('class="fx"').length - 1, 5, 'a tie is missing from the list');
  assert.deepEqual([...html.matchAll(/data-share-ucl="(\d+)"/g)].map((m) => m[1]), ['5'], 'a tie that is over offers a card');
  /* Its card: the date of each club's own league, or of the one they share. */
  const data = three(); data.seriea.fixtures = data.seriea.fixtures.filter((f) => f.st !== 'FT' || f.r < 13);
  for (const [over, meta] of [[{}, { dated: true, results: 'Results: La Liga to 14 Oct, Serie A to 12 Oct.' }], [{ a: 'CCC', al: 'LL' }, { resultsTo: '2026-10-14' }], [{ h: 'FFF', hl: 'SA' }, { resultsTo: '2026-10-12' }]]) {
    const q = open({ path: '/europe', data, ties: [{ ...tie(5, 'NS'), ...over }] }); await q.paint();
    const btn = { getAttribute: () => '5', textContent: '', disabled: false, classList: { add() {}, remove() {} } };
    q.el('uclBody').listeners.click({ target: { closest: () => btn } }); await q.paint();
    const { resultsTo, dated, results } = q.saved.at(-1).blob.spec.meta; assert.deepEqual(JSON.parse(JSON.stringify({ resultsTo, dated, results })), meta, 'a European card');
  }
}

/* ---- 8e. how we are doing --------------------------------------------------- */
{
  /* The live reply of 30 December 2026, less what the page does not read. */
  const part = (topHits, topTot, mds) => ({ n: topTot * 9, mds, topHits, topTot, brier: 0.11, buckets: [] });
  const real_ = { configured: true, season: '2026-27', league: null, n: 1893, ...part(15, 53, 3), gws: 3, byLeague: { PL: part(5, 20, 1), EFLC: part(10, 33, 2) } };
  const says = async (over, reply) => {
    const p = open({ data: light(), reply: reply || (() => Promise.resolve({ ok: true, json: () => Promise.resolve(over && !Array.isArray(over) && typeof over === 'object' ? { ...real_, ...over } : over) })) });
    assert.equal(p.fetched.length, 0); await p.paint(); clean(p, JSON.stringify(over)); assert.deepEqual(p.fetched, ['/api/model-calibration'], 'the record is asked for more than once, or not at all');
    return p.el('frontRecord').hidden ? null : [p.el('frontRecHead').textContent, p.el('frontRecWhy').textContent];
  };
  const of = (byLeague) => { const all = Object.values(byLeague), sum = (k) => all.reduce((n, x) => n + x[k], 0); return { ...part(sum('topHits'), sum('topTot'), sum('mds')), byLeague }; };
  assert.deepEqual(await says({}), ['15 of 53 top-rated players booked', 'That is 28%, from the Premier League (1 round) and the Championship (2 rounds). Too few to judge yet.']);
  for (const [byLeague, from] of [
    [{ PL: part(5, 20, 1) }, 'That is 25%, from the Premier League (1 round).'],
    [{ EFLC: part(10, 33, 2) }, 'That is 30%, from the Championship (2 rounds).'],
    [{ EFLC: part(5, 20, 1), LL: part(4, 20, 1), SA: part(6, 40, 2) }, 'That is 19%, from the Championship (1 round), La Liga (1 round) and Serie A (2 rounds).'],
    [{ SA: part(5, 20, 1), LL: part(5, 20, 1), EFLC: part(5, 20, 1), PL: part(5, 20, 1) }, 'That is 25%, from the Premier League (1 round), the Championship (1 round), La Liga (1 round) and Serie A (1 round).'],
    [{ PL: part(5, 20, 1), LL: part(0, 0, 0) }, 'That is 25%, from the Premier League (1 round).']]) {
    assert.equal((await says(of(byLeague)))[1], `${from} Too few to judge yet.`);
  }
  /* The leagues add up to the total. A reply where they do not is one the page
     cannot explain, so no league is named. */
  for (const byLeague of [undefined, null, {}, [], 'x', { PL: null }, { PL: part(5, 20, 1) }, { PL: part(5, 20, 1), LL: part(8, 40, 2) }, { PL: part(5, 20, 1), EFLC: part(9, 33, 2) },
    { PL: part(5, 20, 1), XX: part(10, 33, 2) }, { PL: part(5, 20, 0), EFLC: part(10, 33, 2) }, { PL: part('5', 20, 1), EFLC: part(10, 33, 2) }]) {
    assert.deepEqual(await says({ byLeague }), ['15 of 53 top-rated players booked', 'That is 28%. Too few to judge yet.'], `leagues guessed from ${JSON.stringify(byLeague)}`);
  }
  assert.match((await says(of({ PL: part(50, 199, 10) })))[1], /Too few to judge yet\.$/, 'under 200 picks, the page does not say they are too few');
  assert.deepEqual(await says(of({ PL: part(60, 200, 10) })), ['60 of 200 top-rated players booked', 'That is 30%, from the Premier League (10 rounds).']);
  assert.deepEqual(await says(of({ SA: part(0, 20, 1) })), ['0 of 20 top-rated players booked', 'That is 0%, from Serie A (1 round). Too few to judge yet.']);
  for (const over of [{ topTot: 0, topHits: 0 }, { topHits: 60 }, { topHits: -1 }, { topHits: null }, { topTot: '53' }, { topTot: NaN }, { topHits: 1.5 }, { configured: false }, null, 'x', []]) {
    assert.equal(await says(over), null, `the record is shown for ${JSON.stringify(over)}`);
  }
  for (const reply of [() => Promise.reject(new Error('offline')), () => { throw new Error('refused'); }, () => Promise.resolve({ ok: false, json: () => Promise.resolve(real_) }), () => Promise.resolve({ ok: true, json: () => Promise.reject(new Error('html')) })]) {
    assert.equal(await says({}, reply), null, 'a failed request leaves the section up');
  }
  /* What the figures are, held to the function that counts them. */
  const fnSrc = read('netlify/functions/model-calibration.js');
  assert.match(fnSrc, /byMd\[md\]\.sort\(\(a, b\) => b\.p - a\.p\)\.slice\(0, 20\)/, 'the page says up to 20 a round, and the record counts something else');
  assert.match(fnSrc, /const md = r\.league \+ ' ' \+ r\.md;/, 'the page says 20 for each league in each round, and the record shares one 20 between leagues');
  const section = /<section[^>]*id="frontRecord"[\s\S]*?<\/section>/.exec(markup)[0];
  assert.match(fnSrc, /score\(inSeason\.filter\(\(r\) => r\.league === code\)\)/, 'byLeague is no longer counted the way the total is');
  assert.match(read('scripts/accas.mjs'), /const fresh = pool\.filter\(\(r\) => !r\.kickoff \|\| new Date\(r\.kickoff\)\.getTime\(\) > now\)/, 'the page says saved before kick-off');
  assert.match(text(section), /highest booking chances we saved before kick-off, up to 20 for each league in each round\. Players we knew were out are not on it\. It is usually saved before team sheets are out, so some of them may not have played\. It is not checked for regular starters, so it differs from the standouts above\./);
  /* THE METHOD HAS CHANGED. The new record leads, from nought, and the older one is
     on a line of its own with the reason. The two are never added up. */
  {
    const older = { ...part(15, 69, 4), byLeague: {} }, apart = 'Older method, kept apart: 15 of 69 top-rated players booked (22%). '
      + 'Those numbers were worked out separately from the ones on our pages, and the two did not always match.';
    const front = async (d) => { const p = open({ data: light(), reply: () => Promise.resolve({ ok: true, json: () => Promise.resolve(d) }) }); await p.paint(); clean(p, 'the older method');
      return p.el('frontRecord').hidden ? null : [p.el('frontRecHead').textContent, p.el('frontRecWhy').textContent, p.el('frontRecOld').hidden ? null : p.el('frontRecOld').textContent]; };
    assert.deepEqual(await front({ configured: true, n: 0, season: '2026-27', byLeague: {}, rounds: [], older }),
      ['Our record starts again from zero', 'We now save the same numbers our pages show. No match saved this way has finished yet.', apart]);
    assert.deepEqual(await front({ ...real_, older }), ['15 of 53 top-rated players booked', 'That is 28%, from the Premier League (1 round) and the Championship (2 rounds). Too few to judge yet.', apart]);
    assert.equal((await front({ ...real_, older: null }))[2], null, 'an older method nobody has');
    assert.equal(await front({ configured: true, n: 0 }), null, 'nothing graded at all is called a new start');
    for (const bad of [{}, { topHits: 70, topTot: 69 }, 'x']) assert.equal(await front({ configured: true, n: 0, older: bad }), null, 'a figure is made of an answer that does not add up');
  }
  assert.ok(!/all leagues together|current method|top picks|first \w+ rounds?/i.test(text(section) + pageScript.slice(pageScript.indexOf('function recordWords('), pageScript.indexOf('function recordAsk('))), 'the record claims one method or one run of rounds for every league'); assert.match(section, /href="\/record"/);
  /* Drawn again for a late league, it is not asked for again. */
  const d = light(), p = open({ late: ['laliga'], data: { ...d, laliga: {} }, reply: () => Promise.resolve({ ok: true, json: () => Promise.resolve(real_) }) });
  p.run(15000); await p.paint(); assert.deepEqual([p.fetched, p.el('frontRecord').hidden], [[], true], 'the record is asked for before the picks');
  p.run(6000); await p.paint(); p.arrive('laliga', d.laliga); p.run(1100); await p.paint();
  assert.deepEqual([p.fetched.length, p.el('frontRecHead').textContent, p.el('frontRecord').hidden], [1, '15 of 53 top-rated players booked', false]);
}

/* ---- 9. small sums and small words ---------------------------------------- */
{
  const d = three();
  const run = (result) => { const p = open({ data: d, core: (c) => { const was = c.standouts; c.standouts = (rows) => result(was(rows)); } }); clean(p, 'words'); return picks(p); };
  const dbl = (prob) => text(run((r) => { r.double.prob = prob; return r; }).double);
  assert.match(dbl(0.141), /About 1 in 7\. More likely to lose than win\.$/);
  assert.match(dbl(0.45), /About 1 in 2\. More likely to lose than win\.$/);
  for (const prob of [0.5, 0.62, 0.8]) assert.ok(!/lose/.test(dbl(prob)), `a double at ${prob} is called more likely to lose`);
  assert.ok(!/1 in 1\b/.test(dbl(0.8)));
  const cards = (v) => text(run((r) => { r.cards.over35 = v; return r; }).cards);
  assert.match(cards(0.7), /A 70% chance of four cards or more\.$/);
  for (const v of [0.8, 0.88, 0.11, 0.18]) assert.match(cards(v), /An \d+% chance/, `${v} takes "an"`);
  assert.ok(!/chance/.test(cards(null)), 'a missing chance is described');
  assert.match(cards(0.999), /More than a 99% chance/);
}

/* ---- 10. /matches is the page `/` was ------------------------------------- */
{
  const p = open({ path: '/matches', data: three() });
  assert.deepEqual(p.logged, []);
  assert.equal((p.el('list').innerHTML.match(/<div class="fx" /g) || []).length, 4, 'the match list lost matches in the move');
  assert.deepEqual(p.went, [['hash', '#d=2026-12-30']], '/matches no longer keeps its date in the address');
  assert.equal(p.el('accaCard').hidden, false, "the day's acca did not move with the list");
  assert.ok(p.el('stats').innerHTML.includes('desks priced'), "the list's own numbers did not move with it");
  assert.equal(open({ path: '/matches', hash: '#d=2027-01-02', data: three() }).el('day').value, '2027-01-02', 'a date in a /matches link is ignored');
  assert.ok(/<section class="hero" data-for="home">/.test(markup) && /id="listCard"[^>]*data-for="[^"]*\bhome\b/.test(markup));
  /* Every card the script draws for the list names the list's route. */
  for (const m of pageScript.matchAll(/onRoute\('([^']+)'\)/g)) {
    assert.ok(!/\bfront\b/.test(m[1]) || !/\bhome\b/.test(m[1]), 'a list card is drawn on the homepage too');
  }
  const rd = read('_redirects').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/));
  const rule = (from) => rd.findIndex((r) => r[0] === from);
  assert.deepEqual(rd[rule('/matches')], ['/matches', '/today.html', '200']);
  assert.ok(rule('/matches') < rule('/*'));
  assert.deepEqual(rd[rule('/')], ['/', '/today.html', '200!']);
  assert.ok(/^\s*'\/matches',/m.test(read('sw.js')), 'the installed app has no match list offline');
}

/* ---- 11. the words, and the 18+ line --------------------------------------- */
const block = /<section[^>]*data-for="front"[\s\S]*?<!-- END OF THE HOMEPAGE -->/.exec(src);
assert.ok(block, 'the homepage block is not in today.html');
{
  const shown = [text(block[0]), text(open({ data: three() }).el('frontPicks').innerHTML)].join(' ');
  for (const w of [/\btips?\b/i, /best bets?/i, /\bbankers?\b/i, /\bbet365|paddy|sky ?bet|william hill|ladbrokes|coral|betfair|betway|unibet\b/i, /\bstakes?\b/i, /\bodds\b/i, /\u2014/]) {
    assert.ok(!w.test(shown), `the homepage says ${w}`);
  }
  assert.match(text(block[0]), /18\+ only\. Research, not betting advice\. BeGambleAware\.org/, 'the homepage has lost its 18+ line');
  assert.ok(/data-route="front"\] \[data-for\]:not\(\[data-for~="front"\]\)/.test(read('assets/tw.css')), 'nothing hides the other views on the homepage');
  assert.equal((block[0].match(/<h1/g) || []).length, 1);
}

/* ---- 12. a link that means the list goes to the list ------------------------ */
for (const f of ['today.html', 'index.html', 'eflc.html', 'laliga.html', 'seriea.html', 'corners.html']) {
  const page = read(f);
  for (const m of page.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const words = text(m[2]);
    if (/today's (matches|combined card)/i.test(words)) assert.equal(m[1], '/matches', `${f}: "${words}" goes to ${m[1]}`);
    if (m[1] === '/') assert.match(words, /^Home/, `${f}: "${words}" goes to the homepage`);
  }
}
{
  const cron = read('netlify/functions/push-cron.js');
  assert.ok(!/'\/#/.test(cron), 'an alert opens the homepage with an address it does not read');
  assert.ok(!/'\/#/.test(read('assets/metric.js')), 'the Guide link opens the homepage');
}

console.log(`check-home OK: 12 addresses, 8 old links, ${compared}, `
  + 'only regular players lead, only this season is printed, the day is named, a slow league is waited for, a page left open moves on, a missing league is said, the two pictures are the share buttons\' own, and the record has its sample size');
