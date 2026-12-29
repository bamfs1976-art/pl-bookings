// Guard for the match page, /match?lg=PL&id=1557540, served by today.html.
//
// What it is for: a match page is opened from a link, so its league and id come
// from an address anyone can write, and it can be opened long after the match.
// The ways that goes wrong quietly are HTML in the address reaching the page, a
// league that never loaded being reported as a match that does not exist, and an
// old match shown with today's card model as though that were what we said
// before kick-off. The page is run here with made-up leagues, because patterns
// in its source would not show what a reader sees.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'today.html'), 'utf8');
const require = createRequire(import.meta.url);

/* One function's source, by counting braces from its name. */
function fnSource(name) {
  const at = src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `today.html has no ${name}()`);
  let depth = 0;
  for (let i = src.indexOf('{', at); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(at, i + 1);
  }
  return assert.fail(`today.html: ${name}() has no end`);
}

/* ---- 1. the two pure functions ------------------------------------------ */
const pure = vm.runInNewContext(
  `${fnSource('matchFromQuery')}\n${fnSource('loggedCards')}\n({ matchFromQuery, loggedCards })`,
  { URLSearchParams });
/* A plain copy: an object made in the vm has another realm's prototype. */
const matchFromQuery = (q) => { const m = pure.matchFromQuery(q); return m && { ...m }; };
const { loggedCards } = pure;

assert.deepEqual(matchFromQuery('?lg=PL&id=1557540'), { lg: 'PL', id: '1557540' });
for (const q of ['', '?lg=PL', '?lg=XX&id=1', '?lg=PL&id=1%3Cscript%3E', '?id=1557540']) assert.equal(matchFromQuery(q), null);
for (const lg of ['EFLC', 'LL', 'SA']) assert.equal(matchFromQuery(`?id=7&lg=${lg}`).lg, lg);
for (const q of ['?lg=PLX&id=1', '?lg=PL&id=1%0A', '?lg=__proto__&id=1', '?lg=PL&id=-1']) assert.equal(matchFromQuery(q), null, q);

assert.equal(loggedCards([{ league: 'LL', home: 'EVE', away: 'MCI', rated: 9 }, { league: 'PL', home: 'EVE', away: 'MCI', rated: 4.1 }], 'PL', { h: 'EVE', a: 'MCI' }), 4.1);
assert.equal(loggedCards([], 'PL', { h: 'EVE', a: 'MCI' }), null);
assert.equal(loggedCards(null, 'PL', { h: 'EVE', a: 'MCI' }), null, 'no match record at all');
assert.equal(loggedCards([{ league: 'PL', home: 'MCI', away: 'EVE', rated: 4 }], 'PL', { h: 'EVE', a: 'MCI' }), null, 'the return match is another match');
assert.equal(loggedCards([{ league: 'PL', home: 'EVE', away: 'MCI', rated: null }], 'PL', { h: 'EVE', a: 'MCI' }), null, 'a row with no number is not zero');

/* ---- 2. the page, run on made-up leagues --------------------------------- */
const C = require('../assets/core.js');
const CC = require('../assets/corners.js');
const CV = require('../assets/cornersviews.js');
const played = [];
for (let r = 0; r < 14; r++) {
  for (const [h, a] of [['AAA', 'BBB'], ['CCC', 'DDD'], ['EEE', 'FFF']]) {
    played.push([`2026-10-${String(r + 1).padStart(2, '0')}`, r % 2 ? h : a, r % 2 ? a : h, 7, 4]);
  }
}
const names = { AAA: 'Alpha', BBB: '<b>Beta</b>', CCC: 'Gamma', DDD: 'Delta', EEE: 'Epsilon', FFF: 'Zeta' };
const fixture = (id, over) => ({ id, d: '2026-12-30T15:00:00+00:00', r: 18, h: 'AAA', a: 'BBB', ref: null, st: 'NS', ...over });
function makeLeague(code, over) {
  const clubBy = Object.fromEntries(Object.entries(names).map(([short, name]) => [short, { short, name }]));
  return {
    code, name: C.LEAGUE_LABEL && C.LEAGUE_LABEL[code] || code, href: '/x', clubBy, players: [],
    fixtures: [fixture(1), fixture(2, { ref: 'A <i>Ref</i>' }), fixture(3, { st: 'FT', d: '2026-11-20T15:00:00+00:00' }),
      fixture(4, { st: 'PST' }), fixture(5, { st: 'CANC' }), fixture(6, { d: null })],
    fxstats: { 3: { AAA: { yc: 2, rc: 1, corners: 8 }, BBB: { yc: 4, rc: 0, corners: 5 } } },
    corners: { code, name: code, tested: code !== 'EFLC', clubs: clubBy, played, upcoming: [] },
    ...over
  };
}
/* Every helper is the page's own except the pricing, which reports being asked. */
const HELPERS = ['esc', 'n1', 'pct', 'band', 'clubName', 'fmtWhen', 'fmtDay', 'dayKey', 'cornerOdds',
  'matchFromQuery', 'loggedCards', 'matchHTML'].map(fnSource).join('\n');
function draw(search, leagues, logged) {
  const priced = [];
  const player = (c, n, prob) => ({ prob, p: { n: `${c} player ${n}`, c, p: 'MID' } });
  const context = {
    URLSearchParams, C, PLDCore: C, CC, CV, S: {}, LEAGUES: leagues,
    SOURCES: ['PL', 'EFLC', 'LL', 'SA'].map((code) => ({ code, name: code })),
    PLDProfile: { crest: () => '' },
    candHTML: (p, t) => `<div class="cand cand-open">${t.p.n}</div>`,
    price: (L, fx) => {
      priced.push(fx.id);
      return { L, fx, ref: { ref: null, name: fx.ref, appointed: !!fx.ref },
        home: { top: [1, 2, 3, 4].map((n) => player('AAA', n, 0.4)) }, away: { top: [1, 2, 3, 4].map((n) => player('BBB', n, 0.3)) },
        m: { expected: 4.3, expectedHome: 1.9, expectedAway: 2.4, over: { 3.5: 0.61, 4.5: 0.42, 5.5: 0.23 }, bothCarded: 0.71, xi: false } };
    }
  };
  Object.assign(context, { search, logged: logged || { state: 'loading', matches: null } });
  return { html: vm.runInNewContext(`${HELPERS}\nmatchHTML(matchFromQuery(search), logged)`, context), priced };
}
const all = ['PL', 'EFLC', 'LL', 'SA'].map((c) => makeLeague(c));
const has = (html, text, why) => assert.ok(html.includes(text), `${why}: the page does not say "${text}"`);
const lacks = (html, re, why) => assert.ok(!re.test(html), why);

{
  const { html } = draw('?lg=PL&id=1', all);
  has(html, 'Referee not named', 'no referee');
  for (const text of ['Alpha', '&lt;b&gt;Beta&lt;/b&gt;', 'Over 3.5', 'Over 4.5', 'Over 5.5', 'Both carded', '4.3', '1.9', '2.4', '61.0%']) has(html, text, 'an upcoming match');
  lacks(html, /<b>Beta|<i>Ref/, 'a name from a data file reaches the page as HTML');
  assert.equal((html.match(/cand-open/g) || []).length, 6, 'the page lists three risks a side');
  const order = ['Referee not named', 'Over 3.5', '<h3>Corners', 'data-share-fx'].map((t) => html.indexOf(t));
  assert.ok(order.every((n, i) => n >= 0 && (!i || n > order[i - 1])), 'the page is header, cards, corners, buttons, in that order');
  lacks(draw('?lg=PL&id=2', all).html, /Referee not named|<i>Ref/, 'a named referee is missing, or not escaped');
  has(draw('?lg=PL&id=6', all).html, 'Time to be confirmed', 'no kick-off time');
}
{ // One league's corners failing leaves its cards.
  const { html } = draw('?lg=PL&id=1', [makeLeague('PL', { corners: null, fxstats: null })]);
  has(html, 'Over 4.5', 'corner data failed'); has(html, 'Corners: no data', 'corner data failed');
}
{ // The Championship: cards, and corner averages only.
  const { html } = draw('?lg=EFLC&id=1', all);
  has(html, 'Over 4.5', 'the Championship'); has(html, 'not tested', 'the Championship');
  lacks(html.slice(html.indexOf('<h3>Corners')), /%|Expected total/, 'the Championship shows a corner chance');
}
for (const [logged, what] of [[{ state: 'done', matches: [] }, 'nothing saved'], [{ state: 'failed', matches: null }, 'the match record failed']]) {
  const { html, priced } = draw('?lg=PL&id=3', all, logged);
  assert.deepEqual(priced, [], 'a finished match is priced again with today\'s model, which is not what we said before it');
  has(html, 'No pre-match card number was saved', what);
  lacks(html, /cand-open|data-share-fx|data-sheet-fx|Market/, 'a finished match shows risks, a re-priced share card or a market chance');
}
{
  const { html } = draw('?lg=PL&id=3', all, { state: 'done', matches: [{ league: 'PL', home: 'AAA', away: 'BBB', rated: 4.1 }] });
  has(html, '4.1', 'the saved card number'); lacks(html, /No pre-match card number/, 'a saved number is there, and the page says it is not');
  for (const row of [/Cards<\/th><td>2\syellow, 1\sred<\/td><td>4\syellow<\/td><td>6\syellow, 1\sred<\/td><td>4\.1</, /Corners<\/th><td>8<\/td><td>5<\/td><td>13<\/td><td>\d+\.\d</]) {
    assert.match(html, row, 'the real counts are not beside the pre-match numbers');
  }
  // The match's own corners must not reach its pre-match number.
  const own = makeLeague('PL');
  own.corners = { ...own.corners, played: played.concat([['2026-11-20', 'AAA', 'BBB', 30, 30]]) };
  const logged = { state: 'done', matches: [] };
  assert.equal(draw('?lg=PL&id=3', [own], logged).html, draw('?lg=PL&id=3', all, logged).html, 'a finished match uses its own result');
}
for (const [id, word] of [[4, 'Postponed'], [5, 'Cancelled']]) {
  const { html, priced } = draw(`?lg=PL&id=${id}`, all);
  has(html, word, 'called off');
  assert.deepEqual(priced, [], `${word}: the match is priced`);
  lacks(html, /%|cand-open|data-share-fx/, `${word}: the page still shows chances`);
}
for (const q of ['?lg=PL&id=999', '?lg=PL&id=1%3Cimg%20src=x%20onerror=alert(1)%3E', '?lg=<b>&id=1', '']) {
  const { html } = draw(q, all);
  has(html, 'Match not found', q); assert.match(html, /href="\/"/, 'no link to Today');
  lacks(html, /<img|onerror|<b>&/, 'text from the address reaches the page');
}
{ // A league that did not load is not a missing match.
  const { html } = draw('?lg=SA&id=1', [makeLeague('PL')]);
  has(html, 'could not be loaded', 'a league that never loaded'); lacks(html, /Match not found/, 'a league that never loaded is called a missing match');
}

/* ---- 3. the page around it ----------------------------------------------- */
const row = fnSource('rowHTML');
assert.match(row, /href="\/match\?lg='/, 'a Today row has no link to its match page');
assert.match(row, /class="fx-teams" href="' \+ esc\(p\.L\.href/, 'the team link no longer opens the league page');
assert.match(fnSource('bootFailed'), /matchBody/, 'a page that fails to start says nothing on /match');
assert.match(src, /id="matchBody"/, 'today.html has nowhere to draw a match');
/* The 18+ line sits in the footer, which no route hides. */
const footer = /<footer[\s\S]*?<\/footer>/.exec(src);
assert.ok(footer && /18\+/.test(footer[0]) && /Over 18s only/.test(footer[0]) && !/data-for/.test(footer[0]),
  'the match page has chances on it and no 18+ line');

console.log('match page: address, states, saved numbers and links hold');
