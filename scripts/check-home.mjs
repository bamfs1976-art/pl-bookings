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

/* ---- the page ------------------------------------------------------------ */
function open({ path = '/', hash = '', search = '', now = '2026-12-30T10:00:00Z', data = {}, sheets = null, stale = false, core = null }) {
  const at = Date.parse(now), went = [], logged = [], els = {}, fetched = [];
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(at); } static now() { return at; } }
  const make = (tag) => ({ tag, attrs: {}, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    innerHTML: '', get textContent() { return text(this.innerHTML); },
    set textContent(v) { this.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }, value: '', hidden: / hidden(?=[\s>=]|$)/.test(tag), disabled: false, listeners: {},
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(k, f) { this.listeners[k] = f; }, appendChild() {}, focus() {}, contains: () => false, querySelector: () => null,
    querySelectorAll: () => [], getContext: () => null, closest: () => null, parentNode: { insertBefore() {} } });
  const html = make('<html>');
  html.dataset.theme = 'light';
  /* Only what the markup really holds: a script reaching for an id that is not
     there gets null here, as it does in a browser. */
  const byId = (id) => {
    if (els[id]) return els[id];
    const tag = new RegExp(`<[a-z][^>]*\\sid="${id}"[^>]*>`).exec(markup);
    return tag ? (els[id] = make(tag[0])) : null;
  };
  const frames = { 'f-pl': 'pl', 'f-eflc': 'eflc', 'f-laliga': 'laliga', 'f-seriea': 'seriea' };
  for (const [id, key] of Object.entries(frames)) {
    els[id] = make('<iframe>');
    els[id].contentWindow = { __ready: true, __data: data[key] || {} };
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
    replace(u) { went.push(['replace', u]); }, reload() {}
  };
  const document = { documentElement: html, head: make('<head>'), body: make('<body>'), readyState: 'complete', title: '',
    visibilityState: 'visible', activeElement: null, querySelector: find, getElementById: byId, querySelectorAll: () => [],
    createElement: (t) => make(`<${t}>`), addEventListener() {}, removeEventListener() {} };
  const ctx = vm.createContext({ document, location, Date: Clock, URLSearchParams, URL, Promise,
    console: { log() {}, warn() {}, error: (...a) => logged.push(a.map((x) => (x && x.stack) || String(x)).join(' ')) },
    navigator: { userAgent: '', maxTouchPoints: 0 }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem() {} },
    addEventListener(k, f) { (ctx.heard = ctx.heard || {})[k] = f; }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout: (f) => { f(); return 0; }, clearTimeout() {}, requestAnimationFrame() {},
    fetch: (u) => { fetched.push(String(u)); return new Promise(() => {}); } });
  ctx.window = ctx; ctx.self = ctx;
  vm.runInContext(headScript, ctx);
  const route = html.getAttribute('data-route');
  const out = { route, title: document.title, went, logged, fetched, marks, ctx,
    el: (id) => { const e = byId(id); assert.ok(e, `today.html has no #${id}`); return e; } };
  if (went.some((w) => w[0] === 'replace')) return out;
  for (const f of files) {
    if (f === 'data/lineups.js') { if (sheets) ctx.LINEUP_SHEETS = sheets; continue; }
    if (existsSync(join(root, f))) vm.runInContext(read(f), ctx, { filename: f });
    if (f === 'assets/core.js' && stale) delete ctx.PLDCore.standouts;
    if (f === 'assets/core.js' && core) core(ctx.PLDCore);
  }
  vm.runInContext(pageScript, ctx, { filename: 'today.html' });
  return out;
}

/* ---- 1. which page each address opens ------------------------------------ */
const stamped = (path) => open({ path, data: {} });
for (const [path, want] of [['/', 'front'], ['/matches', 'home'], ['/matches/', 'home'], ['/today', 'season'], ['/season', 'season'],
  ['/accas', 'accas'], ['/record', 'record'], ['/booked', 'booked'], ['/derbies', 'derbies'], ['/europe', 'europe'],
  ['/match', 'match'], ['/anything-else', 'home']]) {
  const p = stamped(path);
  assert.equal(p.route, want, `${path} is stamped "${p.route}", not "${want}"`);
}
const titles = ['/', '/matches'].map((p) => stamped(p).title);
assert.notEqual(titles[0], titles[1], 'the homepage and the match list share a tab title');
assert.match(titles[1], /Today's matches$/, 'the match list lost its tab title');
for (const [path, mark] of [['/', '.lb-home'], ['/matches', '.lb-today']]) {
  const p = open({ path, data: { laliga: league('LL', [{ id: 1, h: 'AAA', a: 'BBB', d: '2026-12-30T20:00:00+00:00' }]) } });
  assert.deepEqual(Object.keys(p.marks).filter((m) => p.marks[m].getAttribute('aria-current')), [mark], `${path} does not mark ${mark} as the page you are on`);
}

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
const day = (over) => ({
  laliga: league('LL', [
    { id: 1, h: 'AAA', a: 'BBB', d: '2026-12-30T17:00:00+00:00' }, { id: 2, h: 'CCC', a: 'DDD', d: '2026-12-30T20:00:00+00:00' },
    { id: 3, h: 'AAA', a: 'CCC', d: '2027-01-02T15:00:00+00:00' }, { id: 4, h: 'BBB', a: 'DDD', d: '2027-01-02T17:30:00+00:00' }]),
  seriea: league('SA', [{ id: 1, h: 'EEE', a: 'FFF', d: '2026-12-30T19:45:00+00:00' }]),
  eflc: league('EFLC', [{ id: 7, h: 'GGG', a: 'HHH', d: '2026-12-30T19:45:00+00:00' }]), pl: real('pl'), ...over });
const three = () => { const d = day(); d.pl.fixtures = d.pl.fixtures.filter((f) => f.st === 'FT'); return d; };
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
  assert.match(text(got.corners), /\d\d:\d\d\. An? \d+% chance of ten corners or more\.$/);
  assert.match(text(got.double), /%\s?About 1 in \d+\. More likely to lose than win\.$/);
  for (const [k, n] of [['player', 1], ['cards', 1], ['corners', 1], ['double', 2]]) {
    assert.equal((got[k].match(/href="\/match\?lg=[A-Z]+&amp;id=\d+"/g) || []).length, n, `the ${k} pick does not link to its match${n > 1 ? 'es' : ''}`);
  }
  assert.deepEqual(p.went, [], '/ wrote to its own address');
  assert.equal(p.el('list').innerHTML, '', 'the match list was built underneath the homepage');
  assert.equal(p.el('accaCard').hidden && p.el('trackCard').hidden && p.el('nineCard').hidden, true, "another view's card is showing on the homepage");
  assert.deepEqual(p.fetched, [], 'the homepage makes a network request the picks do not need');
  assert.equal(p.el('frontAll').attrs.href || /id="frontAll"[^>]*href="([^"]+)"|href="([^"]+)"[^>]*id="frontAll"/.exec(markup).slice(1).find(Boolean), '/matches');
  assert.match(text(p.el('frontAll').innerHTML), /^All of today's matches 4/);
}

/* ---- 4. the same numbers as the list ------------------------------------- */
/* On the shipped data, on the next day it has with matches still to play. The
   list is the page people check the homepage against. */
let compared = 0;
{
  const data = () => Object.fromEntries(Object.keys(LEAGUES).map((k) => [k, real(k)]));
  const C = open({ path: '/match', data: {} }).ctx.PLDCore;
  const all = Object.values(data()).flatMap((d) => { const tbc = C.kickoffTbc(d.fixtures); return d.fixtures.filter((f) => f.d && f.st === 'NS' && !tbc.has(String(f.id))); });
  const last = Object.values(data()).flatMap((d) => d.fixtures.filter((f) => f.st === 'FT').map((f) => f.d)).sort().pop() || '';
  const date = all.map((f) => f.d.slice(0, 10)).filter((d) => d >= last.slice(0, 10)).sort()[0];
  if (date) {
    const now = `${date}T06:00:00Z`;
    const front = open({ data: data(), now }), list = open({ path: '/matches', data: data(), now });
    clean(front, `the shipped data on ${date}`);
    assert.deepEqual(list.logged, [], 'the match list failed on the shipped data');
    assert.equal(list.el('day').value, date);
    const listed = list.el('list').innerHTML, got = picks(front);
    const big = (html) => /class="fr-n(?: cn)?">([^<]+)</.exec(html)[1];
    const rows = listed.split('<div class="fx" ').slice(1);
    const rowOf = (html) => { const id = /\/match\?lg=[A-Z]+&amp;id=\d+/.exec(html)[0]; return rows.find((r) => r.includes(id + '"')); };
    const heat = (r) => Number(/class="fx-heat[^>]*>([\d.]+)</.exec(r)?.[1]), heats = rows.map(heat);
    assert.ok(heats.length && heats.every((n) => n > 0), 'this check can no longer read the expected cards off the list');
    assert.equal(Number(big(got.cards)), Math.max(...heats), 'the most cards on the homepage is not the most cards on the list');
    assert.equal(heat(rowOf(got.cards)), Number(big(got.cards)), 'the cards pick is not that match on the list');
    const over = Number(/Over 3\.5 <b>([\d.]+)%/.exec(rowOf(got.cards))[1]);
    assert.ok(Math.abs(over - Number(/(\d+)% chance/.exec(got.cards)[1])) <= 0.55, 'four cards or more is not the list\'s over 3.5');
    if (got.corners) {
      const line = text(/<div class="cn-line">[\s\S]*?<\/div>/.exec(rowOf(got.corners))[0]);
      assert.ok(line.includes(`Corners ${big(got.corners)} expected`), `the corners pick is ${big(got.corners)} and the list says "${line}"`);
      assert.ok(Math.abs(Number(/Over 9\.5: ([\d.]+)%/.exec(line)[1]) - Number(/(\d+)% chance/.exec(got.corners)[1])) <= 0.55, 'ten corners or more is not the list\'s over 9.5');
    }
    /* A row names its five likeliest. A pick behind five who rarely play is
       not there, and then cannot be above any of them. */
    const name = /class="fr-name">([^<]+)</.exec(got.player)[1];
    const named = [...rowOf(got.player).matchAll(/<span class="nm">([^<]+) <span[\s\S]*?<span class="pc band[^>]*>([^<]+)</g)].map((m) => [m[1].trim(), m[2]]);
    assert.ok(named.length >= 2, 'this check can no longer read the players off the list');
    const his = named.find((c) => c[0] === name);
    if (his) assert.equal(his[1], big(got.player), `${name} has one number on the homepage and another on the list`);
    else assert.ok(named.every((c) => parseFloat(c[1]) >= parseFloat(big(got.player))), `${name} should be on his row of the list and is not`);
    const count = Number(/\d+/.exec(text(front.el('frontAll').innerHTML))[0]);
    assert.equal(count, rows.length, 'the link to the list counts a different number of matches from the list');
    compared = 4;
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
    const d = { pl: real('pl') }, f = d.pl.fixtures.filter((x) => x.st === 'FT').pop();
    d.pl.fixtures = d.pl.fixtures.filter((x) => x.st === 'FT' && x !== f).concat([{ ...f, id: 77, st: 'NS', d: '2026-12-30T20:00:00+00:00' }]);
    d.pl.bookings = null; d.pl.injuries = null;
    d.pl.players = d.pl.players.filter((x) => x.c !== f.h || x.b === 'PL');
    const man = d.pl.players.filter((x) => x.c === f.h).sort((x, y) => y.min - x.min)[0];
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

  /* Five minutes of an older core.js. */
  p = open({ data: three(), stale: true }); clean(p, 'an older core.js');
  assert.equal(p.el('frontPicks').innerHTML, '');
  assert.match(text(p.el('frontIntro').innerHTML), /^The standouts could not be worked out\. Reload the page in five minutes, or use the links below\.$/);

  const evil = three(); evil.laliga.CLUBS.concat(evil.seriea.CLUBS, evil.eflc.CLUBS).forEach((c) => { c.name = '<b onx=1>&"'; });
  Object.values(evil).slice(0, 3).forEach((l) => l.players.forEach((q) => { q.n = '<img src=x>' + q.n; }));
  p = open({ data: evil });
  assert.ok(!/<b onx|<img/.test(p.el('frontPicks').innerHTML), 'a name reaches the page as HTML');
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

console.log(`check-home OK: 12 addresses, 8 old links, the four picks${compared ? ' match the shipped list' : ' (no match day left to compare)'}, `
  + 'only regular players lead, only this season is printed, the day is named, and a missing league is said');
