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
  `${['matchFromQuery', 'loggedRow', 'loggedCards'].map(fnSource).join('\n')}\n({ matchFromQuery, loggedCards })`,
  { URLSearchParams });
/* A plain copy: an object made in the vm has another realm's prototype. */
const matchFromQuery = (q) => { const m = pure.matchFromQuery(q); return m && { ...m }; };
const { loggedCards } = pure;

assert.deepEqual(matchFromQuery('?lg=PL&id=1557540'), { lg: 'PL', id: '1557540' });
for (const q of ['', '?lg=PL', '?lg=XX&id=1', '?lg=PL&id=1%3Cscript%3E', '?id=1557540']) assert.equal(matchFromQuery(q), null);
for (const lg of ['EFLC', 'LL', 'SA']) assert.equal(matchFromQuery(`?id=7&lg=${lg}`).lg, lg);
for (const q of ['?lg=PLX&id=1', '?lg=PL&id=1%0A', '?lg=__proto__&id=1', '?lg=PL&id=-1']) assert.equal(matchFromQuery(q), null, q);

const eve = { h: 'EVE', a: 'MCI', d: '2026-12-29T20:15:00+00:00' };
const rec = (over) => ({ league: 'PL', home: 'EVE', away: 'MCI', rated: 4.1, kickoff: '2026-12-29T20:15:00+00:00', ...over });
assert.equal(loggedCards([rec({ league: 'LL', rated: 9 }), rec()], 'PL', eve), 4.1);
assert.equal(loggedCards([], 'PL', eve), null);
assert.equal(loggedCards(null, 'PL', eve), null, 'no match record at all');
assert.equal(loggedCards([rec({ home: 'MCI', away: 'EVE' })], 'PL', eve), null, 'the return match is another match');
/* The endpoint serves the newest season it has graded, which in August is the last one. */
assert.equal(loggedCards([rec({ kickoff: '2025-12-29T20:15:00+00:00' })], 'PL', eve), null, 'the same pairing a year earlier is another match');
assert.equal(loggedCards([rec({ kickoff: '2026-05-10T14:00:00+00:00' })], 'PL', eve), null, 'a match from the season before is another match');
assert.equal(loggedCards([rec({ kickoff: '2027-03-02T19:45:00+00:00' })], 'PL', eve), 4.1, 'a match moved within its season keeps its number');
for (const kickoff of [undefined, null, '', 'soon']) assert.equal(loggedCards([rec({ kickoff })], 'PL', eve), null, `a row with kick-off ${kickoff}`);
assert.equal(loggedCards([rec()], 'PL', { ...eve, d: null }), null, 'a match with no date has no season to find it in');
/* A forecast that was never made leaves the endpoint as 0. */
for (const rated of [0, null, -1, 'x']) assert.equal(loggedCards([rec({ rated })], 'PL', eve), null, `a rating of ${rated} is not a number we gave`);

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
/* Every helper is the page's own except the pricing, which reports being asked,
   and the clock. `reply` is what /api/match-record answers: an object, or an
   Error for a request that fails. The match record must change three elements
   and leave the rest of the page, and the reader's focus, alone. */
const NOW = Date.parse('2026-12-29T12:00:00Z');
const HELPERS = ['calledOff', 'esc', 'n1', 'pct', 'band', 'clubName', 'fmtWhen', 'fmtDay', 'dayKey', 'kickoffText', 'kickoffUK', 'kickedOff', 'cornerOdds', 'cornersNote',
  'rolesFor', 'injuryMark', 'markHTML', 'availFlag', 'playerStatus', 'riskList', 'candHTML', 'shareFixture',
  'matchFromQuery', 'loggedRow', 'loggedCards', 'resultCells', 'matchHTML', 'renderMatch'].map(fnSource).join('\n');
async function draw(search, leagues, reply, now = NOW, { sheets = null, share = null, tops = null } = {}) {
  const priced = [], page = { html: '', draws: 0 };
  class Clock extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const $ = (sel) => sel === '#matchBody'
    ? { set innerHTML(v) { page.html = v; page.draws++; } }
    : { set textContent(v) {
      const at = new RegExp(`(<(\\w+)[^>]* id="${sel.slice(1)}"[^>]*>)[^<]*(</\\2>)`);
      assert.match(page.html, at, `the page has no ${sel}`);
      page.html = page.html.replace(at, (_, open, tag, close) => open + String(v).replace(/</g, '&lt;') + close);
    } };
  const player = (c, n, prob) => ({ prob, p: { n: `${c} player ${n}`, c, p: 'MID' } });
  const context = {
    URLSearchParams, C, PLDCore: C, CC, CV, S: share || {}, LEAGUES: leagues, XI_SHEETS: sheets, SHARE_META: {}, console,
    SOURCES: ['PL', 'EFLC', 'LL', 'SA'].map((code) => ({ code, name: code })),
    PLDProfile: { crest: () => '' },
    pipMeter: () => '', paletteFor: () => ({}), cornersOf: () => null,
    price: (L, fx) => {
      priced.push(fx.id);
      if (tops) return tops(L, fx);
      return { L, fx, ref: { ref: null, name: fx.ref, appointed: !!fx.ref },
        home: { top: [1, 2, 3, 4].map((n) => player('AAA', n, 0.4)) }, away: { top: [1, 2, 3, 4].map((n) => player('BBB', n, 0.3)) },
        m: { expected: 4.3, expectedHome: 1.9, expectedAway: 2.4, over: { 3.5: 0.61, 4.5: 0.42, 5.5: 0.23 }, bothCarded: 0.71, xi: false } };
    }
  };
  context.pricedFor = () => context.price(leagues[0], leagues[0].fixtures[0]);
  Object.assign(context, {
    $, Date: Clock, document: {}, location: { search },
    fetch: async () => {
      if (!reply || reply instanceof Error) throw reply || new Error('offline');
      return { ok: true, json: async () => reply };
    }
  });
  vm.runInNewContext(`${HELPERS}\nrenderMatch()${share ? "\nshareFixture('1', 'PL', null)" : ''}`, context);
  const first = page.html;
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(page.draws, 1, 'the page is drawn again when the match record arrives, which loses the reader\'s place');
  return { html: page.html, first, priced };
}
const all = ['PL', 'EFLC', 'LL', 'SA'].map((c) => makeLeague(c));
const has = (html, text, why) => assert.ok(html.includes(text), `${why}: the page does not say "${text}"`);
const lacks = (html, re, why) => assert.ok(!re.test(html), why);

{
  const { html } = await draw('?lg=PL&id=1', all);
  has(html, 'Referee not named', 'no referee');
  for (const text of ['Alpha', '&lt;b&gt;Beta&lt;/b&gt;', 'Over 3.5', 'Over 4.5', 'Over 5.5', 'Both carded', '4.3', '1.9', '2.4', '61.0%']) has(html, text, 'an upcoming match');
  lacks(html, /<b>Beta|<i>Ref/, 'a name from a data file reaches the page as HTML');
  assert.equal((html.match(/cand-open/g) || []).length, 6, 'the page lists three risks a side');
  const order = ['Referee not named', 'Over 3.5', '<h3>Corners', 'data-share-fx'].map((t) => html.indexOf(t));
  assert.ok(order.every((n, i) => n >= 0 && (!i || n > order[i - 1])), 'the page is header, cards, corners, buttons, in that order');
  lacks((await draw('?lg=PL&id=2', all)).html, /Referee not named|<i>Ref/, 'a named referee is missing, or not escaped');
  has((await draw('?lg=PL&id=6', all)).html, 'Time to be confirmed', 'no kick-off time');
}
{ // One league's corners failing leaves its cards.
  const { html } = await draw('?lg=PL&id=1', [makeLeague('PL', { corners: null, fxstats: null })]);
  has(html, 'Over 4.5', 'corner data failed'); has(html, 'Corners: no data', 'corner data failed');
}
{ // Priced corners carry the caveat /corners gives; numbers with no chance beside them do not.
  const CAVEAT = /only by a small margin[^.]*<a href="\/corners\/method">/;
  for (const id of [1, 3]) assert.match((await draw(`?lg=PL&id=${id}`, all)).html, CAVEAT, 'priced corners have no caveat or no link to the method');
  const early = makeLeague('PL'); early.corners = { ...early.corners, played: played.slice(0, 6) };
  for (const [q, leagues] of [['?lg=EFLC&id=1', all], ['?lg=PL&id=4', all], ['?lg=PL&id=1', [early]]]) {
    lacks((await draw(q, leagues)).html, /small margin/, `${q}: a caveat about chances the page does not show`);
  }
}
{ // The Championship: cards, and corner averages only.
  const { html } = await draw('?lg=EFLC&id=1', all);
  has(html, 'Over 4.5', 'the Championship'); has(html, 'not tested', 'the Championship');
  lacks(html.slice(html.indexOf('<h3>Corners')), /%|Expected total/, 'the Championship shows a corner chance');
}
{ // Past kick-off, no result yet: say so, and take nothing away.
  const before = await draw('?lg=PL&id=1', all);
  lacks(before.html, /Kicked off/, 'a match still to come is called kicked off');
  const { html } = await draw('?lg=PL&id=1', all, null, Date.parse('2026-12-30T15:20:00Z'));
  has(html.replace(/<\/?b>/g, ''), 'Kicked off. These numbers do not use the live match.', 'a match being played');
  for (const text of ['Over 4.5', 'cand-open', 'data-share-fx', 'Line-ups not confirmed']) has(html, text, 'a match being played');
  lacks((await draw('?lg=PL&id=4', all, null, Date.parse('2026-12-30T15:20:00Z'))).html, /Kicked off/, 'a postponed match is called kicked off');
}

/* ---- 2b. who is listed, and how they are marked --------------------------
   A team sheet that is out beats the injury feed: the feed had men OUT who
   were starting. /match and its card must give the same names, in order, with
   the same marks. Names below are from 29 December 2026, prices made up. */
{
  const XI = (c) => Array.from({ length: 11 }, (_, i) => `${c} ${'abcdefghijk'[i]}son`);
  /* Every name here is in the squad; `prob` is only for the rated ones. */
  async function lists(rated, { sheet, injuries = [], awaySheet } = {}) {
    const L = makeLeague('PL'), squad = [...rated.map(([n]) => n), ...XI('AAA'), 'A. Reserve'];
    L.players = squad.map((n) => ({ c: 'AAA', n, p: 'MID' })).concat(XI('BBB').map((n) => ({ c: 'BBB', n, p: 'MID' })));
    L.injuries = injuries.map(([n, type, fx = 1]) => ({ c: 'AAA', n, type, reason: 'Knock', fx }));
    const sheets = sheet || awaySheet ? { 1: { ...(sheet && { AAA: sheet }), ...(awaySheet && { BBB: awaySheet }) } } : null;
    const row = (c) => ([n, prob]) => ({ prob, p: L.players.find((p) => p.c === c && p.n === n) });
    /* Out of order, as the squad-order leagues send it. */
    const all = rated.map(row('AAA')).reverse(), away = XI('BBB').slice(0, 4).map((n, i) => row('BBB')([n, 0.2 - i / 100]));
    const before = JSON.stringify(all);
    const tops = (_, fx) => ({ L, fx, ref: { ref: null, name: null }, home: { all, top: rated.map(row('AAA')).slice(0, 4) }, away: { all: away, top: away },
      m: { expected: 4, expectedHome: 2, expectedAway: 2, over: {}, bothCarded: 0.5, xi: false } });
    let ctx = null;
    const share = { deskMatchSpec() {}, matchCard() {}, download() {}, jointMatchSpec: (_p, _c, x) => { ctx = x; return {}; }, jointMatchCard: async () => {} };
    const { html } = await draw('?lg=PL&id=1', [L], null, NOW, { sheets, share, tops });
    const page = html.split('class="cand ').slice(1).map((r) => ({
      name: /data-pk="AAA\|([^"]*)"/.exec(r), prob: Number(/data-prob="([^"]*)"/.exec(r)[1]),
      mark: (/class="avail [^>]*>([^<]*)</.exec(r) || [])[1] || null, label: /aria-label="([^"]*)"/.exec(r)[1]
    })).filter((r) => r.name).map((r) => ({ ...r, name: r.name[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'") }));
    lacks(html, /<i>/, 'a player\'s name reaches the page as HTML');
    assert.deepEqual(page.map(({ name, prob, mark }) => ({ name, prob, mark })), JSON.parse(JSON.stringify(ctx.risks.AAA)), 'the page and its card list different players or marks');
    for (const r of page) assert.equal(new RegExp(`, ${r.mark}\\b`).test(r.label), !!r.mark, `the mark on ${r.name} is not read out`);
    assert.equal(JSON.stringify(all), before, 'listing the players changed the priced rows');
    return page.map((r) => r.name + (r.mark ? ` ${r.mark}` : ''));
  }
  const sheet = (start, sub, rest = 'AAA') => ({ start: [...start, ...XI(rest)].slice(0, 11), sub });
  const bench = ['A. Reserve'];
  const hull = [['T. Iroegbunam', 0.31], ['B. Norton-Cuffy', 0.29], ['R. Slater', 0.25], ['J. Egan', 0.21], ['M. Crooks', 0.18]];
  const out = [['T. Iroegbunam', 'Missing Fixture'], ['B. Norton-Cuffy', 'Missing Fixture'], ['R. Slater', 'Questionable']];

  assert.deepEqual(await lists(hull), ['T. Iroegbunam', 'B. Norton-Cuffy', 'R. Slater']);
  assert.deepEqual(await lists(hull, { injuries: out }), ['T. Iroegbunam OUT', 'B. Norton-Cuffy OUT', 'R. Slater DOUBT'], 'no sheet: the feed marks, and nobody is dropped');
  assert.deepEqual(await lists(hull, { injuries: [['T. Iroegbunam', 'Missing Fixture', 99]] }), ['T. Iroegbunam', 'B. Norton-Cuffy', 'R. Slater'], 'another match\'s absence is shown');
  assert.deepEqual(await lists(hull, { injuries: out, awaySheet: { start: XI('BBB'), sub: ['X'] } }), ['T. Iroegbunam OUT', 'B. Norton-Cuffy OUT', 'R. Slater DOUBT'], 'the other side\'s sheet was used');
  // Out of the squad: left out, and the next rated players move up.
  assert.deepEqual(await lists(hull, { injuries: out, sheet: sheet(['R. Slater', 'J. Egan', 'M. Crooks'], bench) }), ['R. Slater', 'J. Egan', 'M. Crooks']);
  // Hull's real bench names a boy our squad list does not have. He is plainly neither man.
  assert.deepEqual(await lists(hull, { injuries: out, sheet: sheet(['R. Slater', 'J. Egan', 'M. Crooks'], [...bench, 'Ben Robinson']) }), ['R. Slater', 'J. Egan', 'M. Crooks']);
  const spurs = [['K. Danso', 0.4], ['R. Bentancur', 0.35], ['O. Boscagli', 0.3], ['J. Maddison', 0.25], ['M. Wieffer', 0.2]];
  assert.deepEqual(await lists(spurs, { sheet: sheet(['K. Danso'], ['R. Bentancur', 'J. Maddison', 'M. Wieffer']) }), ['K. Danso', 'R. Bentancur SUB', 'J. Maddison SUB'], 'not in the squad, with no injury flag');
  // The feed says OUT and the sheet says he starts.
  for (const name of ['Gady Beyuku', 'M. Kvistgaarden']) {
    assert.deepEqual(await lists([[name, 0.3], ['A. Other', 0.2]], { injuries: [[name, 'Missing Fixture'], ['A. Other', 'Missing Fixture']], sheet: sheet([name], ['A. Other']) }), [name, 'A. Other SUB']);
  }
  // Not sure he is missing: he stays, and the feed speaks for him.
  const lawal = [['Bosun Lawal', 0.3], ['Zed Unrelated', 0.2]];
  const feed = [['Bosun Lawal', 'Questionable']];
  assert.deepEqual(await lists(lawal, { injuries: feed, sheet: sheet([], [...bench, 'Mohammed Olabosun Lawal']) }), ['Bosun Lawal DOUBT'], 'a bench name that may be his was read as his absence');
  assert.deepEqual(await lists([['Jack Smith', 0.3], ['James Smith', 0.2]], { sheet: sheet([], [...bench, 'J. Smith']) }), ['Jack Smith', 'James Smith'], 'one bench name that fits two men');
  assert.deepEqual(await lists([['Jack Smith', 0.3], ['J. Smith', 0.2]], { sheet: sheet([], [...bench, 'J. Smith']) }), ['Jack Smith', 'J. Smith SUB'], 'a short bench name that fits a second man');
  assert.deepEqual(await lists([['Pepinho', 0.3]], { sheet: sheet([], [...bench, 'Eduardo Costa']) }), ['Pepinho'], 'a one-word name cannot be ruled out against an unknown bench name');
  assert.deepEqual(await lists([['Eduardo Costa', 0.3]], { sheet: sheet([], [...bench, 'Pepinho']) }), ['Eduardo Costa'], 'nor against a one-word bench name');
  assert.deepEqual(await lists(lawal, { injuries: feed, sheet: sheet([], []) }), ['Bosun Lawal DOUBT', 'Zed Unrelated'], 'a sheet with no bench says nothing about who is missing');
  /* The same man spelled two ways shares no whole word. The first two pairs are
     our squad list against the feed's spelling. */
  for (const [squad, onSheet] of [['Yehor Yarmoliuk', 'Y. Yarmolyuk'], ['F. Kadıoğlu', 'F. Kadioglu'], ['I. NDiaye', "I. N'Diaye"],
    ['T. Müller', 'T. Mueller'], ['M. Ødegaard', 'M. Oedegaard'], ["D. O'Shea", 'D. OShea'], ['S. McDonald', 'S. Mc Donald']]) {
    const kept = async (name, bencher) => (await lists([[name, 0.3], ['Zed Unrelated', 0.2]], { sheet: sheet([], [...bench, bencher]) })).map((n) => n.replace(/ SUB$/, ''));
    assert.deepEqual(await kept(squad, onSheet), [squad], `${squad} was read as absent, but the bench has ${onSheet}`);
    assert.deepEqual(await kept(onSheet, squad), [onSheet], `${onSheet} was read as absent, but the bench has ${squad}`);
  }
  assert.deepEqual(await lists([['Yehor Yarmoliuk', 0.3]], { sheet: sheet([], [...bench, 'Tom Yates', 'Yan Tielemans']) }), [], 'one matching first letter is not enough');
  // Eleven starters that do not all resolve: no sheet at all.
  assert.deepEqual(await lists(lawal, { injuries: feed, sheet: sheet(['Who Isthis'], bench) }), ['Bosun Lawal DOUBT', 'Zed Unrelated']);
  assert.deepEqual(await lists([['Bad <i>Man', 0.3]], { sheet: sheet([], ['Bad <i>Man']) }), ['Bad <i>Man SUB']);
}

/* The function's own replies, so a change there is a change here. */
process.env.SUPABASE_SERVICE_ROLE_KEY = 'not-a-key';
const { handler } = require('../netlify/functions/match-record.js');
async function endpoint(answer) {
  const real = globalThis.fetch;
  globalThis.fetch = answer;
  try { return JSON.parse((await handler({})).body); } finally { globalThis.fetch = real; }
}
const rows = (list) => async () => new Response(JSON.stringify(list), { status: 200, headers: { 'content-range': `0-${list.length - 1}/${list.length}` } });
const graded = (over) => ({ season: '2026-27', league: 'PL', matchday: 12, kickoff: '2026-11-20T15:00:00+00:00', home: 'AAA', away: 'BBB', exp_cards: 4.12, cards_total: 6, model_version: 'v', ...over });
const failed = await endpoint(async () => { throw new Error('database down'); });
assert.ok(failed.configured === true && !('matches' in failed), 'the endpoint\'s failure reply has changed, so this no longer tests it');
const other = await endpoint(rows([graded({ home: 'CCC', away: 'DDD' })]));
const matched = await endpoint(rows([graded()]));
assert.equal(matched.matches.length, 1, 'the endpoint\'s reply has changed, so this no longer tests it');

const NONE = 'No pre-match card number is available for this match.';
const LOST = 'The pre-match card number could not be loaded.';
for (const [reply, says, not] of [[other, NONE, LOST], [failed, LOST, NONE], [new Error('offline'), LOST, NONE], [{ configured: false, n: 0 }, LOST, NONE]]) {
  const { html, first, priced } = await draw('?lg=PL&id=3', all, reply);
  assert.deepEqual(priced, [], 'a finished match is priced again with today\'s model, which is not what we said before it');
  has(first, 'Looking for the pre-match card number.', 'before the record arrives');
  has(html, says, 'no saved number'); assert.ok(!html.includes(not), `the page says both "${says}" and "${not}"`);
  assert.match(html, /<p[^>]*id="matchNote"[^>]*role="status"/, 'the note that changes is not announced');
  assert.match(html, /Cards<\/th><td>2\syellow, 1\sred<\/td><td>4\syellow<\/td><td id="matchTotal">6\syellow, 1\sred<\/td><td id="matchPre">–</, 'with no saved number, the total keeps yellow and red apart');
  lacks(html, /cand-open|data-share-fx|data-sheet-fx|Market|Kicked off/, 'a finished match shows risks, a re-priced share card or a market chance');
}
{ // A saved number goes beside the total it was graded against.
  const { html } = await draw('?lg=PL&id=3', all, matched);
  lacks(html, /No pre-match card number|could not be loaded|Looking for/, 'a saved number is there, and the page says it is not');
  for (const row of [/Cards<\/th><td>2\syellow, 1\sred<\/td><td>4\syellow<\/td><td id="matchTotal">6<\/td><td id="matchPre">4\.1</, /Corners<\/th><td>8<\/td><td>5<\/td><td>13<\/td><td>\d+\.\d</]) {
    assert.match(html, row, 'the real counts are not beside the pre-match numbers');
  }
  has(html, 'players only', 'the total does not say what it counts');
  assert.match(html, /<table[^>]*aria-label="[^"]+"/, 'the result table has no name');
  const levels = [...html.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]));
  assert.ok(levels[0] === 1 && levels.every((n, i) => !i || n <= levels[i - 1] + 1), `headings skip a level: ${levels}`);
  // The match's own corners must not reach its pre-match number.
  const own = makeLeague('PL');
  own.corners = { ...own.corners, played: played.concat([['2026-11-20', 'AAA', 'BBB', 30, 30]]) };
  assert.equal((await draw('?lg=PL&id=3', [own], matched)).html, html, 'a finished match uses its own result');
}
for (const [id, word] of [[4, 'Postponed'], [5, 'Cancelled']]) {
  const { html, priced } = await draw(`?lg=PL&id=${id}`, all);
  has(html, word, 'called off');
  assert.deepEqual(priced, [], `${word}: the match is priced`);
  lacks(html, /%|cand-open|data-share-fx/, `${word}: the page still shows chances`);
}
for (const q of ['?lg=PL&id=999', '?lg=PL&id=1%3Cimg%20src=x%20onerror=alert(1)%3E', '?lg=<b>&id=1', '']) {
  const { html } = await draw(q, all);
  has(html, 'Match not found', q); assert.match(html, /href="\/"/, 'no link to Today');
  lacks(html, /<img|onerror|<b>&/, 'text from the address reaches the page');
}
{ // A league that did not load is not a missing match.
  const { html } = await draw('?lg=SA&id=1', [makeLeague('PL')]);
  has(html, 'could not be loaded', 'a league that never loaded'); lacks(html, /Match not found/, 'a league that never loaded is called a missing match');
}

/* ---- 3. the page around it ----------------------------------------------- */
const row = fnSource('rowHTML');
/* A Today or calendar row is always priced with today's model, so a match that
   is over, or was called off, has to say what its numbers are not. */
function drawRow(st, S = null, tbc = false) {
  const L = makeLeague('PL');
  const player = (c) => ({ prob: 0.4, p: { n: `${c} player`, c } });
  const p = { L, fx: fixture(9, { st }), ref: { ref: null, name: null, appointed: false },
    home: { top: [player('AAA')] }, away: { top: [player('BBB')] },
    m: { expected: 4.3, over: { 3.5: 0.6, 4.5: 0.4 }, bothCarded: 0.7, bothTwo: 0.3 } };
  /* A placeholder is a whole round at one time, with later rounds still to come. */
  L.fixtures = [p.fx, ...[21, 22, 23, 24, 25].map((id) => fixture(id, { d: tbc ? p.fx.d : `2027-01-0${id - 20}T15:00:00+00:00` })), fixture(99, { r: 60, d: '2027-05-30T15:00:00+00:00' })];
  return vm.runInNewContext(`${['esc', 'n1', 'pct', 'calledOff', 'unconfirmed', 'rowHTML'].map(fnSource).join('\n')}\nrowHTML(p)`, {
    p, C, CV, S, PLDProfile: { crest: () => '' }, refAbbr: (n) => n, fmtTime: () => '15:00',
    candHTML: (_, t) => `<div class="cand">${t.p.n}</div>`, cornersLine: () => ''
  }).replace(/&rsquo;/g, "'").replace(/<\/?b>/g, '');
}
has(drawRow('NS'), '15:00', 'a row with its time');
lacks(drawRow('NS'), /to be confirmed/i, 'a confirmed time is called unconfirmed');
has(drawRow('NS', null, true), 'Time to be confirmed', 'a row with a placeholder time');
lacks(drawRow('NS', null, true), /15:00/, 'a placeholder is shown as a kick-off time');
const AFTER = "Finished. These card numbers are today's ratings, not the pre-match ones.";
for (const st of ['FT', 'AET', 'PEN']) has(drawRow(st), AFTER, `a finished row (${st})`);
for (const [st, word] of Object.entries(CV.off)) {
  has(drawRow(st), `${word}. These card numbers do not apply.`, `a called-off row (${st})`);
  lacks(drawRow(st), /Finished\./, `a called-off row (${st}) is called finished`);
}
for (const st of ['NS', '1H', 'TBD']) lacks(drawRow(st), /fx-note/, `a row still to finish (${st}) carries a note about a finished or called-off match`);
/* A finished match is priced with today's model, so its card would pass that off
   as a pre-match number. Its stat sheet stays. A match in play keeps both. */
const cards = { statSheetCard() {} };
for (const st of ['FT', 'AET', 'PEN']) {
  lacks(drawRow(st, cards), /data-share-fx/, `a finished row (${st}) offers a match card`);
  has(drawRow(st, cards), 'data-sheet-fx', `a finished row (${st})`);
}
for (const st of ['NS', '1H']) has(drawRow(st, cards), 'data-share-fx', `a row still to finish (${st})`);
assert.match(row, /href="\/match\?lg='/, 'a Today row has no link to its match page');
assert.match(row, /class="fx-teams" href="' \+ esc\(p\.L\.href/, 'the team link no longer opens the league page');
assert.match(fnSource('bootFailed'), /matchBody/, 'a page that fails to start says nothing on /match');
assert.match(src, /id="matchBody"/, 'today.html has nowhere to draw a match');
/* The 18+ line sits in the footer, which no route hides. */
const footer = /<footer[\s\S]*?<\/footer>/.exec(src);
assert.ok(footer && /18\+/.test(footer[0]) && /Over 18s only/.test(footer[0]) && !/data-for/.test(footer[0]),
  'the match page has chances on it and no 18+ line');

console.log('match page: address, states, saved numbers and links hold');
