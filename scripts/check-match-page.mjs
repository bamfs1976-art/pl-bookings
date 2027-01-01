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
/* With the pricing it loads, which is in a file of its own. */
const src = readFileSync(join(root, 'today.html'), 'utf8') + readFileSync(join(root, 'assets', 'pricing.js'), 'utf8');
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
  `${['matchFromQuery', 'loggedRow'].map(fnSource).join('\n')}\n({ matchFromQuery, loggedRow })`,
  { URLSearchParams });
/* A plain copy: an object made in the vm has another realm's prototype. */
const matchFromQuery = (q) => { const m = pure.matchFromQuery(q); return m && { ...m }; };
const loggedCards = (...a) => { const row = pure.loggedRow(...a); return row ? Number(row.rated) : null; };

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
require('../assets/share.js');
const REAL = globalThis.PLDShare;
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
const PAGE = ['unlistedNote', 'calledOff', 'unconfirmed', 'esc', 'n1', 'pct', 'band', 'clubName', 'fmtWhen', 'fmtDay', 'dayKey', 'kickoffText', 'kickoffUK', 'kickedOff', 'cornerOdds', 'cornersNote',
  'rolesFor', 'injuryMark', 'markHTML', 'playerStatus', 'riskList', 'rowList', 'legList', 'cardName', 'candidates', 'forCard', 'candHTML', 'rowHTML', 'matchCardFor', 'sendCard', 'shareFixture',
  'matchFromQuery', 'loggedRow', 'resultCells', 'matchHTML', 'renderMatch'];
const HELPERS = PAGE.map(fnSource).join('\n');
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
    pipMeter: () => '', paletteFor: () => ({}), cornersOf: () => null, cornersLine: () => '', refAbbr: String, fmtTime: () => '15:00',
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
  vm.runInNewContext(`${HELPERS}\nrenderMatch()${share ? "\nshareFixture('1', 'PL', null)\nvar ROW = rowHTML(pricedFor())" : ''}`, context);
  const first = page.html;
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(page.draws, 1, 'the page is drawn again when the match record arrives, which loses the reader\'s place');
  return { html: page.html, first, priced, row: context.ROW };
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
    const all = rated.map(row('AAA')).reverse(), away = XI('BBB').slice(0, 4).map((n, i) => row('BBB')([n, 0.04 - i / 100]));
    const before = JSON.stringify(all);
    const tops = (_, fx) => ({ L, fx, ref: { ref: null, name: null }, home: { all, top: rated.map(row('AAA')).slice(0, 4) }, away: { all: away, top: away },
      m: { expected: 4, expectedHome: 2, expectedAway: 2, over: {}, bothCarded: 0.5, xi: false } });
    let ctx = null;
    const share = { kickoffUK: REAL.kickoffUK, download() {}, jointMatchSpec: (_p, _c, x) => { ctx = x; return {}; }, jointMatchCard: async () => {} };
    const { html, row: today } = await draw('?lg=PL&id=1', [L], null, NOW, { sheets, share, tops });
    const read = (text) => text.split('class="cand ').slice(1).map((r) => ({
      name: /data-pk="AAA\|([^"]*)"/.exec(r), prob: Number(/data-prob="([^"]*)"/.exec(r)[1]),
      mark: (/class="avail [^>]*>([^<]*)</.exec(r) || [])[1] || null, label: /aria-label="([^"]*)"/.exec(r)[1]
    })).filter((r) => r.name).map((r) => ({ ...r, name: r.name[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'") }));
    const page = read(html);
    const seen = (rows) => rows.map(({ name, prob, mark }) => ({ name, prob, mark }));
    /* The spoken label is compared too: a mark that is drawn is read out. */
    assert.deepEqual(read(today).slice(0, 3), page, 'the row and the match page list different players, order or marks');
    lacks(html, /<i>/, 'a player\'s name reaches the page as HTML');
    assert.deepEqual(seen(page), JSON.parse(JSON.stringify(ctx.risks.AAA)), 'the page and its card list different players or marks');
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
  // Two starters who are not in our list: the sheet cannot be used, and the feed decides.
  assert.deepEqual(await lists(lawal, { injuries: feed, sheet: sheet(['Who Isthis', 'Nor Himeither'], bench) }), ['Bosun Lawal DOUBT', 'Zed Unrelated'], 'a sheet that cannot be used says who is not on it');
  // One starter is not in our list, and the sheet names neither of these. They are listed, and say so.
  assert.deepEqual(await lists(lawal, { injuries: feed, sheet: sheet(['Who Isthis'], bench) }), ['Bosun Lawal NOT IN', 'Zed Unrelated NOT IN']);
  // With one starter we do not list, the men the sheet names are marked, and so are the rest.
  assert.deepEqual(await lists(spurs, { injuries: [['K. Danso', 'Missing Fixture']], sheet: sheet(['Who Isthis', 'K. Danso'], ['R. Bentancur']) }), ['K. Danso', 'R. Bentancur SUB', 'O. Boscagli NOT IN']);
  // The feed's OUT says more than NOT IN does.
  assert.deepEqual(await lists(spurs, { injuries: [['O. Boscagli', 'Missing Fixture'], ['J. Maddison', 'Questionable']], sheet: sheet(['Who Isthis', 'K. Danso'], bench) }), ['K. Danso', 'R. Bentancur NOT IN', 'O. Boscagli OUT'], 'NOT IN hides an OUT');
  /* A bench name that may be his, on the same kind of sheet: we cannot say he is
     not on it, so the feed speaks for him, or nobody does. */
  assert.deepEqual(await lists(lawal, { sheet: sheet(['Pepinho'], bench) }), ['Bosun Lawal NOT IN', 'Zed Unrelated NOT IN'], 'a one-word starter we do not list is taken for everybody');
  const maybeSheet = sheet(['Who Isthis'], [...bench, 'Mohammed Olabosun Lawal']);
  assert.deepEqual(await lists(lawal, { injuries: feed, sheet: maybeSheet }), ['Bosun Lawal DOUBT', 'Zed Unrelated NOT IN'], 'a man who may be on the bench is marked NOT IN');
  assert.deepEqual(await lists(lawal, { sheet: maybeSheet }), ['Bosun Lawal', 'Zed Unrelated NOT IN'], 'a man who may be on the bench is marked NOT IN');
  assert.deepEqual(await lists([['Bad <i>Man', 0.3]], { sheet: sheet([], ['Bad <i>Man']) }), ['Bad <i>Man SUB']);
}

/* ---- 2c. the rows, the doubles and trebles, and the cards ----------------
   Once a team sheet is out they name the same players as /match. AAA has one
   here and the others do not. A leg is priced as if the player is on the pitch
   for the match, so a substitute or a player marked OUT is never a leg. */
{
  const A = require('../assets/accas.js');
  const FULL = ['Al Start', 'Ed Next', 'Flo Later', ...Array.from({ length: 8 }, (_, i) => `Xi ${'abcdefgh'[i]}son`)];
  /* Likeliest first. Bosun Lawal may or may not be the Mohammed Olabosun Lawal
     on the bench; Cy Gone is certainly not in the squad, and nothing else says so. */
  const RATED = {
    AAA: [['Cy Gone', 0.5], ['Di Bench', 0.45], ['Al Start', 0.4], ['Bosun Lawal', 0.35], ['Ed Next', 0.3], ['Flo Later', 0.25]],
    BBB: [['Bo Out', 0.48], ['Bo Doubt', 0.38], ['Bo Fit', 0.28], ['Bo Four', 0.1], ['Bo Five', 0.05]],
    CCC: [['Ca Out', 0.6], ['Ca Fit', 0.2]], DDD: [['Da Fit', 0.15]]
  };
  const FEED = { 'Al Start': 'Missing Fixture', 'Bosun Lawal': 'Questionable', 'Bo Out': 'Missing Fixture', 'Bo Doubt': 'Questionable', 'Ca Out': 'Missing Fixture' };
  function today({ feed = FEED, rated = RATED, sheet = { start: FULL, sub: ['Di Bench', 'Mohammed Olabosun Lawal'] }, awaySheet, squad = [] } = {}) {
    const L = makeLeague('PL'), els = {}, specs = {};
    L.players = [...Object.entries(rated).flatMap(([c, list]) => list.map(([n], i) => ({ c, n, p: 'MID', y: 0.9 - i / 10, f: 3 - i / 10, fw: 2 - i / 10 }))),
      ...FULL.filter((n) => !rated.AAA.some(([m]) => m === n)).map((n) => ({ c: 'AAA', n, p: 'DEF', y: 0.1, f: 0.1, fw: 0.1 })),
      ...squad.map((n) => ({ c: 'BBB', n, p: 'DEF', y: 0.1, f: 0.1, fw: 0.1 }))];
    L.injuries = Object.entries(feed).map(([n, type]) => { const q = L.players.find((x) => x.n === n); return { c: q.c, n, type, reason: 'Knock', fx: q.c < 'CCC' ? 1 : 2 }; });
    L.fixtures = [fixture(1), fixture(2, { h: 'CCC', a: 'DDD' })];
    const side = (c) => { const all = rated[c].map(([n, prob]) => ({ prob, p: L.players.find((q) => q.c === c && q.n === n) })); return { all, top: all.slice(0, 4) }; };
    const ALL = L.fixtures.map((fx, i) => ({ L, fx, ref: { ref: null, name: null }, factor: 1, home: side(fx.h), away: side(fx.a),
      m: { expected: 5 - i, expectedHome: 2, expectedAway: 2, over: { 3.5: 0.6, 4.5: 0.4, 5.5: 0.2 }, bothCarded: 0.7, bothTwo: 0.3, xi: false } }));
    const box = {
      C, PLDCore: C, CC, CV, PLDAccas: A, LEAGUES: [L], ALL, XI_SHEETS: sheet && { 1: { AAA: sheet, ...(awaySheet && { BBB: awaySheet }) } }, SHARE_META: {}, console, window: {}, WEEK_DAYS: 7, showPast: false,
      PLDProfile: { crest: () => '' }, pipMeter: () => '', paletteFor: () => ({}), cornersOf: () => null, cornersLine: () => '', recentCards: () => null,
      refAbbr: String, fmtTime: () => '15:00', shortDay: String, onRoute: () => true, leaguesOn: () => ['PL'], calendarKeys: () => ['2026-12-30'],
      rowsFor: () => ALL, building() {}, pricedFor: (id) => ALL.find((p) => String(p.fx.id) === String(id)),
      $: (sel) => (els[sel] = els[sel] || { value: '2026-12-30', hidden: false, innerHTML: '', textContent: '' }),
      /* The adapters as they are, and drawing that keeps what it was given. */
      S: { slug: String, ukTime: REAL.ukTime, kickoffUK: REAL.kickoffUK, download() {}, jointMatchSpec: REAL.jointMatchSpec, deskStatSheetSpec: REAL.deskStatSheetSpec, deskBoardSpec: REAL.deskBoardSpec,
        jointMatchCard: async (x) => { specs.match = x; }, statSheetCard: async (x) => { specs.sheet = x; } }
    };
    vm.createContext(box);
    const names = [...PAGE, 'chanceNote', 'playable', 'hottest', 'comboLegHTML', 'comboBlock', 'renderCombos', 'strongestRows', 'shareSheet', 'sheetCardFor', 'cardDay', 'resultsTo', 'resultsFor'];
    vm.runInContext(names.map(fnSource).join('\n'), box);
    const before = JSON.stringify(ALL.map((p) => [p.home, p.away, p.m]));
    const run = (code) => vm.runInContext(code, box);
    const marked = (html, name) => [...html.matchAll(name)].map((m) => m[1] + (m[2] ? ` ${m[2]}` : ''));
    run("shareFixture('1', 'PL', null); shareSheet('1', 'PL', null); renderCombos()");
    const combos = (els['#comboBody'] || { innerHTML: '' }).innerHTML, hidden = els['#comboCard'].hidden;
    const out = {
      run, box, specs, hidden,
      row: run('rowHTML(ALL[0])').split('class="cand ').slice(1).map((r) => /data-pk="[A-Z]+\|([^"]*)"/.exec(r)[1] + ((/class="avail [^>]*>([^<]*)</.exec(r) || [, ''])[1] && ` ${/class="avail [^>]*>([^<]*)</.exec(r)[1]}`)),
      combos: combos.split('class="acca-combo"').slice(1).map((c) => ({ legs: marked(c, /class="acca-fx">([^<]*?)(?: <span class="avail [^>]*>([^<]*)<\/span>)?<\/span>/g), prob: /booked<\/span><span class="v">([^<]*)</.exec(c)[1] })),
      picks: run('strongestRows()')[0].picks,
      /* Players to watch, as /cards builds it. */
      board: run("S.deskBoardSpec(ALL.map(function (p) { return forCard(p, legList(p, 'home'), legList(p, 'away')); }), { league: 'PL', round: 18 }).rows")
    };
    assert.equal(JSON.stringify(ALL.map((p) => [p.home, p.away, p.m])), before, 'listing the players changed the priced rows');
    return out;
  }
  const list = (x) => JSON.parse(JSON.stringify(x));
  const named = (l) => list(l).map((t) => t.name || t.n);

  /* THE LEAGUE PAGES' CARDS, from the same rows, name the same players with the
     same marks, whatever the feed and the team sheets say. */
  for (const [why, over] of [['a sheet for one side', {}], ['no sheet', { sheet: null }], ['no feed', { feed: {} }], ['nothing', { sheet: null, feed: {} }],
    ['a starter we do not list', { sheet: { start: [...FULL.slice(0, 10), 'Who Isthis'], sub: ['Di Bench', 'Mohammed Olabosun Lawal'] } }],
    ['a sheet that cannot be read', { sheet: { start: [...FULL.slice(0, 9), 'Who Isthis', 'Nor Himeither'], sub: ['Di Bench'] } }]]) {
    const d = today(over), L = d.box.LEAGUES[0], ALL = d.box.ALL, box = d.box;
    const cards = REAL.leagueCards({ C, CC, league: 'PL', roundWord: 'Matchday', clubBy: L.clubBy, palette: {}, fixtures: L.fixtures, fxstats: {}, now: new Date('2026-12-30T10:00:00Z'),
      price: (fx) => ALL.find((p) => p.fx.id === fx.id), squadOf: (c) => L.players.filter((q) => q.c === c), sheets: box.XI_SHEETS, injuries: () => L.injuries, loadInjuries: () => Promise.resolve() });
    const risks = (spec) => list(spec.sides.map((s) => s.risks.map((r) => [r.name, r.prob, r.mark]))), panels = (spec) => list([spec.home, spec.away].map((s) => s.panels.map((p) => p.rows.map((r) => [r.n, r.v]))));
    assert.deepEqual(risks(cards.match(L.fixtures[0]).spec), risks(d.specs.match), `${why}: the match card`);
    assert.deepEqual(panels(cards.sheet(L.fixtures[0]).spec), panels(d.specs.sheet), `${why}: the stat sheet`);
    assert.deepEqual(list(cards.board(L.fixtures[0].r).spec.rows.map((r) => [r.name, r.prob])), list(d.board.map((r) => [r.name, r.prob])), `${why}: players to watch`);
  }

  const t = today();
  assert.deepEqual(t.row, ['Bo Out OUT', 'Di Bench SUB', 'Al Start', 'Bo Doubt DOUBT', 'Bosun Lawal DOUBT'], 'the row');
  /* Same match, then across matches. The next player moves up for each one left out. */
  assert.deepEqual(t.combos.map((c) => c.legs), [['Al Start', 'Bo Doubt DOUBT'], ['Al Start', 'Bo Doubt DOUBT', 'Ed Next'], ['Al Start', 'Ca Fit']], 'the doubles and trebles');
  assert.deepEqual(t.combos.map((c) => c.prob), [0.4 * 0.38, 0.4 * 0.38 * 0.3, 0.4 * 0.2].map((x) => `${(x * 100).toFixed(1)}%`), 'a double or treble is not priced on the players it names');
  // The cards have nowhere to draw a mark, so it goes with the name.
  assert.deepEqual(named(t.picks), ['Di Bench (SUB)', 'Al Start', 'Bo Doubt (DOUBT)'], 'the strongest games card names a player who is out, or does not move the next one up');
  const panels = t.specs.sheet.home.panels.map((p) => named(p.rows));
  assert.deepEqual(panels[0], ['Di Bench (SUB)', 'Al Start', 'Bosun Lawal (DOUBT)', 'Ed Next'], 'the stat sheet');
  assert.deepEqual(named(t.specs.sheet.away.panels[0].rows), ['Bo Out (OUT)', 'Bo Doubt (DOUBT)', 'Bo Fit', 'Bo Four'], 'the stat sheet, no team sheet');
  for (const p of panels) { assert.equal(p.length >= 4, true); assert.ok(!p.includes('Cy Gone'), 'the stat sheet names a player who is not in the squad'); }
  /* Players to watch names nobody who is out or cannot be starting. */
  assert.deepEqual(named(t.board), ['Al Start', 'Bo Doubt (DOUBT)', 'Ed Next', 'Bo Fit', 'Flo Later', 'Ca Fit', 'Da Fit', 'Bo Four', 'Bo Five'], 'players to watch');
  // No sheet: the feed's marks as ever, nobody left out of a row.
  const none = today({ sheet: null });
  assert.deepEqual(none.row, ['Cy Gone', 'Bo Out OUT', 'Di Bench', 'Al Start OUT', 'Bo Doubt DOUBT'], 'a row with no team sheet has changed');
  assert.deepEqual(none.combos[1].legs, ['Cy Gone', 'Di Bench', 'Bo Doubt DOUBT'], 'no team sheet: OUT is a leg, or DOUBT is not');
  /* Not sure of him, and all eleven starters are known to be other men: he can
     only be on the bench. In the row, never a leg, whatever the feed says. */
  for (const [feed, mark] of [[{}, ''], [{ 'Bosun Lawal': 'Missing Fixture' }, ' OUT']]) {
    const maybe = today({ feed });
    assert.ok(maybe.row.includes(`Bosun Lawal${mark}`), 'an uncertain player left the row');
    assert.ok(!/Lawal/.test(JSON.stringify([maybe.combos, maybe.board])), 'a player who cannot be starting is a leg');
  }
  // Two starters we cannot place: either could be him, so the feed decides.
  const unread = today({ sheet: { start: [...FULL.slice(0, 9), 'Who Isthis', 'Nor Himeither'], sub: ['Di Bench', 'Mohammed Olabosun Lawal'] }, feed: { 'Cy Gone': 'Missing Fixture', 'Di Bench': 'Missing Fixture', 'Al Start': 'Missing Fixture', 'Bosun Lawal': 'Questionable', 'Bo Out': 'Missing Fixture', 'Bo Doubt': 'Missing Fixture' } });
  assert.deepEqual(unread.combos[0].legs, ['Bosun Lawal DOUBT', 'Ed Next'], 'a starter is unknown, and a player who could be him is no leg');
  /* One starter is not in our list. When this was written such a sheet could not
     be used, so the feed decided and a man it does not name could be a leg. The
     sheet is used now, and a man it does not name is never one. */
  const eleven = today({ sheet: { start: [...FULL.slice(0, 10), 'Who Isthis'], sub: ['Di Bench', 'Mohammed Olabosun Lawal'] }, feed: { 'Cy Gone': 'Missing Fixture', 'Di Bench': 'Missing Fixture', 'Al Start': 'Missing Fixture', 'Bosun Lawal': 'Questionable', 'Bo Out': 'Missing Fixture', 'Bo Doubt': 'Missing Fixture' } });
  assert.deepEqual(eleven.combos[0].legs, ['Ed Next', 'Bo Fit'], 'a player who is not on the team sheet is a leg');
  assert.ok(!/Lawal|Cy Gone/.test(JSON.stringify([eleven.combos, eleven.board])), 'a player who is not on the team sheet is a leg on a card');
  assert.ok(!/Lawal|Cy Gone/.test(JSON.stringify([eleven.picks, eleven.specs.sheet.home.panels])), 'a player who is not on the team sheet is named on a card');
  /* A man that sheet names as a starter, and the feed calls a doubt, is a leg. */
  const starts = today({ sheet: { start: [...FULL.slice(0, 10), 'Who Isthis'], sub: ['Di Bench'] }, feed: { 'Al Start': 'Questionable' } });
  assert.deepEqual(list(starts.combos[0].legs), ['Bo Out', 'Al Start'], 'a named starter the feed doubts is no leg');
  /* The away side's sheet is read the same way: no name it leaves out is on the stat sheet. */
  const awayXI = Array.from({ length: 9 }, (_, i) => `By ${'abcdefghi'[i]}son`);
  const away = today({ squad: awayXI, awaySheet: { start: ['Bo Fit', ...awayXI, 'Who Isthis'], sub: ['Bo Four'] } });
  assert.deepEqual(named(away.specs.sheet.away.panels[0].rows).filter((n) => /^Bo /.test(n)), ['Bo Fit', 'Bo Four (SUB)'], 'the stat sheet names an away player who is not on the team sheet');
  // Too few left: the section goes, as it does on a date with too few players.
  const few = { AAA: [['Di Bench', 0.4], ['Al Start', 0.3]], BBB: [['Bo Out', 0.4]], CCC: [['Ca Out', 0.4]], DDD: [] };
  assert.equal(today({ rated: few, feed: { 'Bo Out': 'Missing Fixture', 'Ca Out': 'Missing Fixture' } }).hidden, true, 'one leg left, and the section is still there');
  /* The season has over a thousand rows, so the sheet is read only for a match that has one. */
  t.run('ALL.forEach(function (p) { delete p.home.status; delete p.away.status; })');
  t.run('var asked = 0, real = playerStatus; playerStatus = function (L, fx, c) { asked++; return real(L, fx, c); }; rowHTML(ALL[1])');
  assert.equal(t.box.asked, 0, 'a row with no team sheet goes looking for one');
  t.run('rowHTML(ALL[0])');
  assert.equal(t.box.asked, 1, 'a row reads a team sheet for a side that has none');
  t.run('rowHTML(ALL[0]); renderCombos(); renderCombos()');
  assert.equal(t.box.asked, 4, 'a team sheet is read again each time the list is drawn');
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
const graded = (over) => ({ season: '2026-27', league: 'PL', matchday: 12, kickoff: '2026-11-20T15:00:00+00:00', home: 'AAA', away: 'BBB', exp_cards: 4.12, cards_total: 6, model_version: require('../netlify/lib/versions.js').currentVersion('PL'), ...over });
const failed = await endpoint(async () => { throw new Error('database down'); });
assert.ok(failed.configured === true && !('matches' in failed), 'the endpoint\'s failure reply has changed, so this no longer tests it');
const other = await endpoint(rows([graded({ home: 'CCC', away: 'DDD' })]));
const changed = await endpoint(rows([graded({ model_version: 'retired' })]));   // every league has just changed method
const matched = await endpoint(rows([graded()]));
assert.equal(matched.matches.length, 1, 'the endpoint\'s reply has changed, so this no longer tests it');

const NONE = 'No pre-match card number is available for this match.';
const LOST = 'The pre-match card number could not be loaded.';
for (const [reply, says, not] of [[other, NONE, LOST], [changed, NONE, LOST], [failed, LOST, NONE], [new Error('offline'), LOST, NONE], [{ configured: false, n: 0 }, LOST, NONE]]) {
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
  has(html, 'Match not found', q); assert.match(html, /href="\/matches"/, 'no link to Today');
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
  return vm.runInNewContext(`${['esc', 'n1', 'pct', 'calledOff', 'unconfirmed', 'rowList', 'rowHTML'].map(fnSource).join('\n')}\nrowHTML(p)`, {
    p, C, CV, S, PLDProfile: { crest: () => '' }, refAbbr: (n) => n, fmtTime: () => '15:00', XI_SHEETS: null,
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
