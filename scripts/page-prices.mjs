/* What today.html prices every match at, for the record's checks.
 *
 * It runs the page's own code and none of the record's: data-frame.html decides
 * which files a league has and hands them over, readFrames() in today.html puts the
 * league together, and the page's own lines make the pricing. If either side is
 * wired differently from the other, the numbers differ and the check says so.
 * Reads files only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const cut = (src, from, to, what) => {
  const i = src.indexOf(from), j = i < 0 ? -1 : src.indexOf(to, i);
  if (j < 0) throw new Error(`page-prices: cannot find ${what}`);
  return src.slice(i, j + to.length);
};
const scripts = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

/* `now` is when the page is opened, which says how old the injury list is. */
export function pagePrices(root, now = Date.now()) {
  const read = (f) => readFileSync(join(root, f), 'utf8');
  const today = read('today.html'), [choose, publish] = scripts(read('data-frame.html').replace(/<\\\/script>/g, '<\\/ script>'));
  const frame = (hash) => {
    const files = [], box = { location: { hash: `#${hash}` }, document: { write: (s) => files.push(/src="([^"]+)"/.exec(s)[1]) }, console };
    box.window = box; vm.createContext(box); vm.runInContext(choose, box);
    vm.runInContext([...files.filter((f) => existsSync(join(root, f))).map(read), publish].join('\n;\n'), box);
    return box;
  };
  const frames = {};
  for (const [, id, hash] of today.matchAll(/<iframe id="([^"]+)"\s+src="data-frame\.html#([\w-]+)"/g)) {
    frames[id] = () => (frames[`${id}:`] = frames[`${id}:`] || frame(hash));
  }
  const page = { console, OPENED: now, document: { getElementById: (id) => ({ contentWindow: frames[id]() }) }, CC: { league: () => null } };
  page.window = page; page.globalThis = page; vm.createContext(page);
  /* The scripts the page loads for pricing, in the order it loads them. */
  for (const [, f] of today.matchAll(/<script src="((?:assets\/(?:core|plmodel|pricing)|data\/lineups)\.js)"/g)) {
    if (existsSync(join(root, f))) vm.runInContext(read(f), page);
  }
  vm.runInContext(`var C = PLDCore;
${cut(today, '\n  var SOURCES = [', '\n  ];', 'the list of leagues')}
${cut(today, '\n  function readFrames() {', '\n  }\n', 'readFrames()')}
${cut(today, '\n  var XI_SHEETS = ', ';', 'the team sheets')}
${cut(today, '\n  var PRICING = ', ';', 'the pricing')}
${cut(today, '\n  var prepare = PRICING.prepare', ';', 'the pricing functions')}`, page);
  const leagues = vm.runInContext('readFrames().map(function (L) { prepare(L); return L; })', page);
  return { C: page.PLDCore, leagues, price: page.price, status: page.playerStatus };
}

const r4 = (v) => Math.round(Number(v) * 10000) / 10000;
const CLOSE = 1e-9;

/* Every way the saved rows differ from the page. `saved` is { players, matches, legs }
   as the record's tables have them. Empty when every number is the page's. */
export function differences(page, saved) {
  const out = [], byFx = new Map();
  for (const L of page.leagues) for (const fx of L.fixtures) byFx.set(`${L.code}|${fx.id}`, { L, fx });
  const priced = (code, id) => {
    const e = byFx.get(`${code}|${id}`);
    if (!e) return null;
    return e.p || (e.p = page.price(e.L, e.fx));
  };
  const same = (where, what, got, want) => {
    const ok = typeof want === 'number' ? Math.abs(Number(got) - want) <= CLOSE : got === want;
    if (!ok) out.push(`${where}: ${what} saved ${got}, page ${want}`);
  };
  const side = (p, club) => (club === p.fx.h ? 'home' : club === p.fx.a ? 'away' : null);
  const player = (r, kind) => {
    const where = `${r.league} match ${r.fixture_id} ${kind} ${r.player}`, p = priced(r.league, r.fixture_id), k = p && side(p, r.club);
    const row = k && Array.from(p[k].all).find((t) => t.p.n === r.player && t.p.c === r.club);
    if (!row) { out.push(`${where}: not on the page`); return; }
    same(where, 'chance', r.prob, r4(row.prob));
    same(where, 'kick-off', r.kickoff, p.fx.d);
    same(where, 'referee', r.referee, p.fx.ref || null);
    same(where, 'referee figure', r.ref_factor, r4(p.factor));
    const s = page.status(p.L, p.fx, r.club)(row.p);
    if (!s.listed || (s.mark && s.mark.text === 'OUT')) out.push(`${where}: the page has him out`);
  };
  for (const r of saved.players || []) player(r, 'player');
  for (const r of saved.legs || []) player(r, 'leg');
  for (const r of saved.matches || []) {
    const where = `${r.league} match ${r.fixture_id}`, p = priced(r.league, r.fixture_id);
    if (!p) { out.push(`${where}: not on the page`); continue; }
    const { m, L, fx } = p, ref = p.ref.ref;
    const bp = page.C.bookingPointsMarkets(p.home.ps, p.away.ps, ref && ref.red != null ? Number(ref.red) : page.C.leagueRedRate(L.refs), [35.5, 45.5, 55.5]);
    const want = { matchday: fx.r, kickoff: fx.d, home: fx.h, away: fx.a, exp_cards: m.expected, exp_cards_home: m.expectedHome, exp_cards_away: m.expectedAway,
      p_over_3_5: r4(m.over[3.5]), p_over_4_5: r4(m.over[4.5]), p_over_5_5: r4(m.over[5.5]), p_both_carded: r4(m.bothCarded), p_both_two: r4(m.bothTwo),
      exp_points: bp.expected, p_points_over_35_5: r4(bp.over[35.5]), p_points_over_45_5: r4(bp.over[45.5]), p_points_over_55_5: r4(bp.over[55.5]),
      referee: fx.ref || null, ref_factor: r4(p.factor), ref_carded: !!ref };
    for (const k of Object.keys(want)) same(where, k, r[k], want[k]);
  }
  return out;
}
