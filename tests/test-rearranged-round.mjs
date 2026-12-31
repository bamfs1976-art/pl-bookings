// Which matches the hourly record job logs when the fixture list is out of order.
//
// scripts/accas.mjs used to log the lowest round with a match left to play, so
// one match moved to March stopped its league's record until March. This runs
// the real commands, hour by hour, in a temporary copy of the repository with
// made-up squads, made-up fixtures, a made-up clock and a record in memory.
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const box = mkdtempSync(join(tmpdir(), 'rearranged-'));
process.on('exit', () => rmSync(box, { recursive: true, force: true }));
for (const d of ['scripts', 'assets', 'data']) mkdirSync(join(box, d));
for (const f of ['scripts/accas.mjs', 'assets/core.js', 'assets/accas.js', 'assets/plmodel.js', 'assets/pricing.js']) cpSync(join(root, f), join(box, f));

/* Eight clubs a league, twelve players each, no two priced alike. */
const CLUBS = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH'];
const squads = CLUBS.flatMap((c, i) => Array.from({ length: 12 }, (_, k) => {
  const yc = (i + k) % 7, min = 900 + 40 * k;
  return { n: `Player ${c}${k}`, c, p: ['D', 'M', 'F'][k % 3], min, yc, y: Math.round(yc / min * 9000) / 100 };
}));
const refs = [{ n: 'Rated Official', matches: 20, ypg: 5, cpf: 0.2, red: 0.2 }, { n: 'Other Official', matches: 20, ypg: 3, cpf: 0.15, red: 0.1 }];
const LG = { LL: ['laliga', 'LALIGA'], SA: ['seriea', 'SERIEA'] };
for (const [file, k] of Object.values(LG)) {
  writeFileSync(join(box, 'data', `${file}_data.js`), `const ${k}_PLAYERS = ${JSON.stringify(squads)};\nconst REFS = ${JSON.stringify(refs)};\n`);
}
writeFileSync(join(box, 'net.mjs'), `
import { readFileSync, writeFileSync } from 'node:fs';
Date.now = () => Number(process.env.BOX_NOW);
const F = process.env.BOX_DB, db = JSON.parse(readFileSync(F, 'utf8'));
const ok = (x) => ({ ok: true, status: 200, json: async () => x, text: async () => '' });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), t = db[u.pathname.split('/').pop()];
  if (u.hostname !== 'record.test') throw new Error('unexpected host ' + u.hostname);
  if (o.method !== 'POST') return ok(t.filter((r) => [...u.searchParams].every(([k, v]) => k === 'select'
    || (v.startsWith('eq.') ? String(r[k]) === v.slice(3) : v.includes('"' + r[k] + '"')))));
  const keys = u.searchParams.get('on_conflict').split(',');
  for (const r of JSON.parse(o.body)) {
    const i = t.findIndex((x) => keys.every((k) => String(x[k]) === String(r[k])));
    if (i < 0) t.push({ ...r, logged: Date.now() }); else if (/merge/.test(o.headers.Prefer)) t[i] = { ...t[i], ...r, rewritten: true };
  }
  writeFileSync(F, JSON.stringify(db));
  return ok([]);
};
`);
const DB = join(box, 'db.json');
const EMPTY = JSON.stringify({ plb_accas: [], plb_acca_legs: [], plb_card_predictions: [], plb_match_predictions: [] });
const T = (s) => Date.parse(`${s}Z`);
const iso = (s) => `${s}:00+00:00`;

/* Four matches a round. Rounds 18 to 21, Saturday to Monday, a week apart. */
const HOURS = ['T15:00', 'T15:00', 'T17:30'];
const DAYS = { 18: ['2027-01-02', '2027-01-04'], 19: ['2027-01-09', '2027-01-11'], 20: ['2027-01-16', '2027-01-18'], 21: ['2027-01-23', '2027-01-25'] };
/* Every match has its referee unless a check says otherwise, so that what is seen
   here is when a round opens and not the wait for a name. */
const season = (base, ref = 'Rated Official') => Object.entries(DAYS).flatMap(([r, [sat, mon]]) => [0, 1, 2, 3].map((i) => ({
  id: base + r * 10 + i, d: iso(i < 3 ? sat + HOURS[i] : `${mon}T20:00`), r: Number(r), h: CLUBS[(i * 2 + Number(r)) % 8], a: CLUBS[(i * 2 + 1 + Number(r)) % 8], ref, st: 'NS'
})));
/* What the feed says at one moment: started matches are in play for two hours,
   then finished. `fixed` holds a status whatever the clock says. */
const feed = (list, now, fixed = {}) => list.map((f) => {
  const k = f.d ? Date.parse(f.d) : NaN;
  return { ...f, st: fixed[f.id] || (f.st !== 'NS' ? f.st : k > now || !f.d ? 'NS' : now - k < 72e5 ? '2H' : 'FT') };
});
function runAt(now, ll, sa = []) {
  for (const [code, list] of [['LL', ll], ['SA', sa]]) {
    writeFileSync(join(box, 'data', `${LG[code][0]}_fixtures.js`), `const ${LG[code][1]}_FIXTURES = ${JSON.stringify(list)};\n`);
  }
  for (const cmd of ['build', 'predict', 'match-predict']) {
    const r = spawnSync(process.execPath, ['--import', join(box, 'net.mjs'), join(box, 'scripts', 'accas.mjs'), cmd], {
      encoding: 'utf8', env: { PATH: process.env.PATH, BOX_DB: DB, BOX_NOW: String(now), SUPABASE_URL: 'https://record.test', SUPABASE_SERVICE_ROLE_KEY: 'x' }
    });
    assert.equal(r.status, 0, r.stderr);
  }
  return JSON.parse(readFileSync(DB, 'utf8'));
}
/* The job at each time given. */
function walk(times, ll, { sa = [], fixed } = {}) {
  let d;
  for (const s of times) { const now = T(s); d = runAt(now, feed(ll, now, fixed), feed(sa, now)); }
  return d;
}
const logged = (d, id) => d.plb_match_predictions.find((r) => r.fixture_id === id);
const players = (d, id) => d.plb_card_predictions.filter((r) => r.fixture_id === id);
const roundsOf = (d) => [...new Set(d.plb_card_predictions.map((r) => r.md))].sort();
const accaIds = (d) => d.plb_accas.map((a) => a.id).sort();
const move = (list, id, over) => list.map((f) => (f.id === id ? { ...f, ...over } : f));
/* Everything a match owes the record: both forecasts, once, before kick-off,
   under its own round and its present date. */
function properly(d, f) {
  const m = d.plb_match_predictions.filter((r) => r.fixture_id === f.id), p = players(d, f.id);
  assert.equal(m.length, 1, `match ${f.id} (round ${f.r}) has ${m.length} match forecasts`);
  assert.equal(p.length, 16, `match ${f.id} (round ${f.r}) has ${p.length} player forecasts`);
  for (const r of [...m, ...p]) {
    assert.equal(r.matchday ?? r.md, f.r, `match ${f.id} is filed under the wrong round`);
    assert.equal(r.kickoff, f.d, `match ${f.id} is filed under the wrong date`);
    assert.ok(r.logged < Date.parse(f.d), `match ${f.id} was logged after kick-off`);
  }
}

let n = 0;
const t = (name, fn) => {
  writeFileSync(DB, EMPTY);
  try { fn(); n++; console.log(`  ok - ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAILED - ${name}\n    ${String(e.message).split('\n')[0]}`); }
};
const S = season(0), MOVED = 181;
/* Every hour that matters across rounds 18 to 20. */
const WEEKS = ['2027-01-01T09:25', '2027-01-02T12:25', '2027-01-04T18:25', '2027-01-04T20:25', '2027-01-09T09:25', '2027-01-09T14:25', '2027-01-09T16:25',
  '2027-01-11T19:25', '2027-01-11T20:25', '2027-01-16T10:25', '2027-01-16T16:25', '2027-01-18T19:25'];

t('an ordinary week: a round opens when the one before has kicked off, not sooner', () => {
  /* With a referee named and with none: nameless, each match waits for its own last eighteen hours. */
  const none = season(0, null);
  let d = walk(['2027-01-04T20:25'], none);
  assert.ok(!logged(d, 190) && !players(d, 190).length, 'a match with no referee is logged more than eighteen hours ahead');
  d = walk(WEEKS.slice(4), none);
  none.filter((f) => f.r === 19 || f.r === 20).forEach((f) => properly(d, f));
  writeFileSync(DB, EMPTY);
  d = walk(['2027-01-04T19:25'], S);
  assert.deepEqual(roundsOf(d), [18]); assert.equal(d.plb_acca_legs.length, 0, 'one match left is not an acca');
  d = walk(['2027-01-04T20:25'], S);
  assert.deepEqual(roundsOf(d), [18, 19]);
  d = walk(WEEKS.slice(4), S);
  S.filter((f) => f.r === 19 || f.r === 20).forEach((f) => properly(d, f));
  assert.deepEqual(accaIds(d), ['LL:2026-27:19', 'LL:2026-27:20', 'LL:2026-27:21'].slice(0, accaIds(d).length));
});

t('a match moved to March does not hold back the rounds after it', () => {
  const L = move(S, MOVED, { d: iso('2027-03-10T19:45') });
  let d = walk(WEEKS, L);
  L.filter((f) => f.r <= 20 && f.id !== MOVED).forEach((f) => properly(d, f));
  assert.ok(!logged(d, MOVED) && !players(d, MOVED).length, 'the March match is logged in January');
  assert.ok(!d.plb_acca_legs.some((l) => l.fixture_id === MOVED), 'the March match is a leg in January');
  const ids = accaIds(d);
  assert.deepEqual(ids, ['LL:2026-27:18', 'LL:2026-27:19', 'LL:2026-27:20']);
  d = walk(['2027-03-09T20:25', '2027-03-10T09:25', '2027-03-10T18:25'], L);
  properly(d, L.find((f) => f.id === MOVED));
  assert.deepEqual(accaIds(d).filter((i) => !/:21$/.test(i)), ids, 'the lone match made an acca');
});

for (const [name, d18] of [['on the same day as a newer round', '2027-01-16T12:30'], ['at the same minute as a newer round', '2027-01-16T15:00'],
  ['between two matches of a newer round', '2027-01-17T14:00'], ['between two rounds', '2027-01-13T19:45']]) {
  t(`a rearranged match ${name} is logged, and so is the round`, () => {
    const L = move(S, MOVED, { d: iso(d18) });
    const d = walk([...WEEKS, '2027-01-13T09:25', '2027-01-13T18:25', '2027-01-16T12:25', '2027-01-17T10:25', '2027-01-17T14:25'].sort(), L);
    L.filter((f) => f.r <= 20).forEach((f) => properly(d, f));
    assert.deepEqual(accaIds(d), ['LL:2026-27:18', 'LL:2026-27:19', 'LL:2026-27:20']);
    const legs = d.plb_acca_legs.filter((l) => l.acca_id.endsWith(':20'));
    assert.ok(legs.length === 3 && legs.every((l) => l.fixture_id >= 200 && l.fixture_id < 210), 'the round 20 acca has a leg from another round');
  });
}

t('a match brought forward is logged, and neither round suffers', () => {
  const L = move(S, 211, { d: iso('2027-01-10T14:00') });
  const d = walk([...WEEKS, '2027-01-10T10:25', '2027-01-10T14:25'].sort(), L);
  L.filter((f) => f.r <= 20 || f.id === 211).forEach((f) => properly(d, f));
  assert.deepEqual(roundsOf(d), [18, 19, 20, 21]);
  assert.deepEqual([...new Set(d.plb_card_predictions.filter((r) => r.md === 21).map((r) => r.fixture_id))], [211], 'the rest of round 21 was logged early');
  assert.ok(!accaIds(d).some((i) => /:21$/.test(i)), 'round 21 has an acca two weeks early');
});

t('a match brought forward past one still to be played does not stop that one', () => {
  const L = move(S, 201, { d: iso('2027-01-11T17:00') });
  const d = walk([...WEEKS, '2027-01-11T12:25', '2027-01-11T17:25'].sort(), L);
  L.filter((f) => f.r <= 20).forEach((f) => properly(d, f));
  assert.ok(players(d, 200).every((r) => r.logged >= T('2027-01-11T20:00')), 'round 20 opened before round 19 was done');
});

t('a match moved in among the following round does not log that round early', () => {
  const L = move(S, 182, { d: iso('2027-01-09T12:00') });
  const d = walk([...WEEKS, '2027-01-09T14:25', '2027-01-10T09:25'].sort(), L);
  L.filter((f) => f.r <= 20).forEach((f) => properly(d, f));
  assert.ok(d.plb_card_predictions.filter((r) => r.md === 19).every((r) => r.logged >= T('2027-01-08T03:00')), 'round 19 was logged with round 18');
});

/* GitHub starts the hourly job late: 24.8 hours apart at the worst measured. The
   referee is named here. A match with none waits for the last eighteen hours, which
   a gap like this can still jump clean over. */
const RARE = (from, to, gap) => { const a = []; for (let x = T(from); x < T(to); x += gap * 36e5) a.push(new Date(x).toISOString().slice(0, 16)); return a; };
const caught = (d, f) => {
  assert.ok(players(d, f.id).length && logged(d, f.id), `match ${f.id} (round ${f.r}) was missed`);
  properly(d, f);
};
/* The first run after the last match before `d` started, then nothing until
   just after it: the widest hole that gap can leave. */
for (const gap of [24, 24.8, 25]) {
  t(`runs ${gap} hours apart: a match after the last round is still logged`, () => {
    const L = move(S, MOVED, { d: iso('2027-01-28T19:45') }), hit = T('2027-01-28T19:46') - gap * 36e5;
    caught(walk([new Date(hit).toISOString().slice(0, 16)], L), L.find((f) => f.id === MOVED));
  });
  t(`runs ${gap} hours apart: a round moved to a Friday evening is still logged`, () => {
    /* Round 18 ends on the Thursday, so round 19 is not open the evening before. */
    const L = S.map((f) => (f.r === 19 ? { ...f, d: iso('2027-01-08T19:00') } : f.id === 183 ? { ...f, d: iso('2027-01-07T20:00') } : f));
    const d = walk([new Date(T('2027-01-08T19:01') - gap * 36e5).toISOString().slice(0, 16)], L);
    L.filter((f) => f.r === 19 || f.id === 183).forEach((f) => caught(d, f));
  });
  t(`runs ${gap} hours apart: rounds and a rearranged match are all logged`, () => {
    const L = move(S, MOVED, { d: iso('2027-01-13T19:45') });
    const d = walk(RARE('2027-01-01T19:46', '2027-01-26T00:00', gap), L);
    L.forEach((f) => caught(d, f));
  });
}

t('every match in a round off: the next round is logged, and the round when it is played', () => {
  let L = S.map((f) => (f.r === 19 ? { ...f, st: 'PST' } : f));
  let d = walk(WEEKS, L);
  assert.deepEqual(roundsOf(d), [18, 20]);
  L = S.map((f) => (f.r === 19 ? { ...f, d: f.d.replace('2027-01', '2027-02') } : f));
  d = walk(['2027-01-26T09:25', '2027-02-09T10:25', '2027-02-09T16:25', '2027-02-11T18:25'], L);
  L.filter((f) => f.r === 19).forEach((f) => properly(d, f));
  assert.ok(accaIds(d).includes('LL:2026-27:19'));
});

t('a lone match is not logged two days early, before the team news', () => {
  const L = move(S, MOVED, { d: iso('2027-01-28T19:45') });
  let d = walk(['2027-01-27T03:45'], L);
  assert.ok(!players(d, MOVED).length, 'logged 40 hours ahead');
  d = walk(['2027-01-27T08:45'], L);
  assert.ok(players(d, MOVED).length, 'not logged 35 hours ahead');
});

t('a match with no referee waits until eighteen hours before kick-off, players and all', () => {
  const L = move(S, MOVED, { d: iso('2027-01-28T19:45'), ref: null });
  let d = walk(['2027-01-28T00:45'], L);
  assert.ok(!players(d, MOVED).length && !logged(d, MOVED), 'logged 19 hours ahead with no referee');
  /* One who is named but has no card record is no more use to a price than none. */
  d = walk(['2027-01-28T00:45'], move(L, MOVED, { ref: 'Nobody Knows' }));
  assert.ok(!players(d, MOVED).length && !logged(d, MOVED), 'logged 19 hours ahead with a referee we have no record of');
  d = walk(['2027-01-28T02:45'], L);
  const row = logged(d, MOVED);
  assert.ok(row, 'not logged 17 hours ahead, and the next run can be too late');
  assert.equal(row.ref_carded, false);
  properly(d, L.find((f) => f.id === MOVED));
  /* And named, it does not wait. What was saved is what is graded: a name that comes later changes nothing. */
  const was = JSON.stringify([d.plb_card_predictions, d.plb_match_predictions]);
  d = walk(['2027-01-28T10:45'], move(L, MOVED, { ref: 'Rated Official' }));
  assert.equal(JSON.stringify([d.plb_card_predictions, d.plb_match_predictions]), was, 'saved again once the referee was named');
  writeFileSync(DB, EMPTY);
  d = walk(['2027-01-28T00:45'], move(L, MOVED, { ref: 'Rated Official' }));
  assert.ok(logged(d, MOVED).ref_carded && players(d, MOVED).every((r) => r.referee === 'Rated Official'), 'the referee is named, and it still waits');
});

t('a finished season logs nothing', () => {
  const d = walk(['2027-06-01T09:25'], S);
  assert.equal(d.plb_accas.length + d.plb_card_predictions.length + d.plb_match_predictions.length, 0);
});

t('a match with no date waits for one, and holds nothing back', () => {
  let d = walk(WEEKS, move(S, MOVED, { d: null }));
  assert.ok(!logged(d, MOVED) && !players(d, MOVED).length && !d.plb_acca_legs.some((l) => l.fixture_id === MOVED));
  S.filter((f) => f.r <= 20 && f.id !== MOVED).forEach((f) => properly(d, f));
  const L = move(S, MOVED, { d: iso('2027-03-10T19:45') });
  d = walk(['2027-03-10T18:25'], L);
  properly(d, L.find((f) => f.id === MOVED));
});

t('matches in play or already kicked off are never new legs or forecasts', () => {
  /* First run of the week at 16:25 on Saturday: three played or in play. The
     Sunday match is there so that two are left for an acca. */
  const L = move(S, 182, { d: iso('2027-01-03T15:00') });
  let d = walk(['2027-01-02T16:25'], L);
  const left = new Set([182, 183]);
  assert.ok(d.plb_acca_legs.length === 2 && d.plb_acca_legs.every((l) => left.has(l.fixture_id)), 'a leg had kicked off');
  assert.deepEqual(new Set(d.plb_card_predictions.map((r) => r.fixture_id)), left);
  /* The same hour with a feed that has not caught up. */
  writeFileSync(DB, EMPTY);
  d = walk(['2027-01-02T16:25'], L, { fixed: { 180: 'NS', 181: 'NS' } });
  assert.ok(d.plb_acca_legs.length === 2 && d.plb_acca_legs.every((l) => left.has(l.fixture_id)), 'a leg had kicked off, by the clock');
});

t('a stale "not started" opens no round early, and stops none for good', () => {
  const stale = { fixed: { 183: 'NS' } };
  let d = walk(['2027-01-04T19:25', '2027-01-04T21:25', '2027-01-05T06:25'], S, stale);
  assert.deepEqual(roundsOf(d), [18], 'round 19 was logged before the feed had caught up');
  /* The following round starts the next day, and the feed is late past midnight. */
  const L = move(S, 190, { d: iso('2027-01-05T17:00') });
  d = walk(['2027-01-05T00:25'], L, stale);
  const early = new Set(d.plb_card_predictions.filter((r) => r.md === 19).map((r) => r.fixture_id));
  assert.deepEqual([...early], [190], 'round 19 was logged before the feed had caught up, beyond the match about to start');
  d = walk(['2027-01-05T12:25'], L);
  properly(d, L.find((f) => f.id === 190));
  writeFileSync(DB, EMPTY);
  d = walk(WEEKS.slice(4), S, stale);
  S.filter((f) => f.r === 19 || f.r === 20).forEach((f) => properly(d, f));
  assert.ok(accaIds(d).includes('LL:2026-27:20'));
});

t('the cross-league acca keeps its day and never uses a match that has kicked off', () => {
  const sa = season(1000);
  let d = walk(['2027-01-01T09:25', '2027-01-02T16:25', '2027-01-02T18:25', '2027-01-04T09:25'], S, { sa });
  assert.deepEqual(accaIds(d).filter((i) => /^ALL/.test(i)), ['ALL:2026-27:2027-01-02'], 'a second cross-league acca for one weekend');
  writeFileSync(DB, EMPTY);
  d = walk(['2027-01-02T18:25'], S, { sa });
  assert.ok(!accaIds(d).some((i) => /^ALL/.test(i)), 'a cross-league acca was logged after its matches had started');
  /* A rearranged match is never what makes a cross-league day. */
  writeFileSync(DB, EMPTY);
  d = walk(['2027-01-11T20:25', '2027-01-13T09:25'], move(S, MOVED, { d: iso('2027-01-13T19:45') }), { sa: sa.map((f) => (f.r === 20 ? { ...f, d: f.d.replace(/-16T|-18T/, '-13T') } : f)) });
  assert.ok(!d.plb_acca_legs.some((l) => l.fixture_id === MOVED) && !accaIds(d).some((i) => /^ALL/.test(i)));
});

t('no logged row is ever rewritten', () => {
  const L = move(S, MOVED, { d: iso('2027-01-13T19:45') });
  walk(WEEKS.slice(0, 5), S); const was = JSON.parse(readFileSync(DB, 'utf8'));
  const d = walk(WEEKS.slice(5), L);
  for (const k of Object.keys(was)) assert.deepEqual(d[k].slice(0, was[k].length), was[k], `${k} was rewritten`);
});

console.log(process.exitCode ? 'SOME CHECKS FAILED' : `${n} checks: rearranged matches are logged once, and hold nothing back`);
