#!/usr/bin/env node
/* The links Supabase emails, and what the page does with them.
 *
 * WHY THIS EXISTS. "Forgot password?" sent people to the home page, which has
 * no account code, and said "sent" even when Supabase had refused. Nobody could
 * set a new password and nothing reported it. On top of that the Premier
 * League page's own router rewrites the address on load, so the sign-in in the
 * link was wiped before the Supabase client was ever made.
 *
 * It runs the page's own code (the address reader in the head, the router, the
 * account section) in the page's own order, with the REAL vendored client over
 * a made-up network. No request leaves the machine and no date is real.
 *
 *     node scripts/check-accounts.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = readFileSync(join(root, 'index.html'), 'utf8');
const client = readFileSync(join(root, 'assets/vendor/supabase.js'), 'utf8');
const problems = [];
let count = 0;
const ok = (c, m) => { count++; if (!c) problems.push(m); };

function between(a, b) {
  const i = page.indexOf(a), j = page.indexOf(b, i);
  if (i < 0 || j < 0) { problems.push(`index.html no longer has "${a}" to "${b}", so this check has lost its code`); return ''; }
  return page.slice(i, j);
}
const headAt = page.indexOf('window.PLDAuthLink=');
const headTag = headAt < 0 ? -1 : page.lastIndexOf('<script>', headAt);
const HEAD = headTag < 0 ? '' : page.slice(headTag + 8, page.indexOf('</script>', headTag));
ok(headTag > -1, 'nothing in the head takes an emailed link out of the address');
const firstScript = page.search(/<script\b/);
ok(headTag === firstScript, 'the address reader must be the first script on the page, before anything can fail or read the address');
const ROUTER = between('// ---- URL state ----', '// ---- events ----');
const ACCOUNT = between('const SUPA=', 'function toast(');

const SITE = 'https://desk.example';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (who, life = 3600) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'id-' + who, exp: Math.floor(Date.now() / 1000) + life })}.${b64('sig-' + who)}`;
const refresh = (who) => 'refresh-' + who;
const linkFor = (who, type) => `#access_token=${token(who)}&expires_at=${Math.floor(Date.now() / 1000) + 3600}&expires_in=3600&refresh_token=${refresh(who)}&token_type=bearer&type=${type}&sb=`;
const EXPIRED = '#error=access_denied&error_code=otp_expired&error_description=Email+link+RAWTEXT+is+invalid&sb=';
/* 'odd' has an address no real person has, to catch one printed unescaped. */
const mail = (who) => (who === 'odd' ? '<i>odd</i>' : who) + '@example.test';
const pages = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const store = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, dump: () => [...m.entries()].join('\n'), copy: () => Object.fromEntries(m) };
};
const signedIn = (who) => ({ 'sb-knodunjnsxelmpziupwk-auth-token': JSON.stringify({ access_token: token(who), refresh_token: refresh(who), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'id-' + who, email: mail(who) } }) });

/* One page load. `net` answers a request: (method, path, headers, body). */
async function open(address, { local = store(), session = store(), net = {}, boot = true, lib = true } = {}) {
  const entries = [new URL(address, SITE).href];
  const seen = [...entries], calls = [], logs = [], toasts = [], listeners = {}, onDoc = {}, late = [];
  const here = () => entries[entries.length - 1];
  const fire = (n) => (listeners[n] || []).forEach((f) => f({}));
  const location = {
    get href() { return here(); }, get origin() { return new URL(here()).origin; },
    get pathname() { return new URL(here()).pathname; }, get search() { return new URL(here()).search; },
    get hostname() { return new URL(here()).hostname; }, get protocol() { return 'https:'; },
    get hash() { return new URL(here()).hash; },
    set hash(h) { const u = new URL(here()); if (u.hash.slice(1) === String(h).replace(/^#/, '')) return; u.hash = h; entries.push(u.href); seen.push(u.href); fire('hashchange'); },
    toString() { return here(); }
  };
  const history = { state: null, replaceState(_s, _t, u) { entries[entries.length - 1] = new URL(u, here()).href; } };
  const ids = {};
  let focused = '';
  function el(id) {
    const cls = new Set(), on = {};
    let html = '', kids = [];
    const e = {
      id, value: '', textContent: '', disabled: false, checked: false, type: '', options: [], style: {}, attrs: {}, on,
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, f) => (f ? cls.add(c) : cls.delete(c)) },
      addEventListener: (n, f) => { (on[n] = on[n] || []).push(f); },
      hidden: false, setAttribute: (k, v) => { e.attrs[k] = String(v); }, getAttribute: (k) => e.attrs[k] ?? null,
      querySelector: (q) => (id === 'acctModal' && q.includes('input') ? ids.acctBody.first(q) : null), focus() { focused = id; },
      first: (q) => kids.map((k) => ids[k]).find((k) => (/^input$/.test(k.tag) && !(k.hidden && q.includes(':not([hidden])'))) || k.tag === 'button') || null, select() {}, closest: () => null,
      async fire(n, ev = {}) { for (const f of on[n] || []) await f({ preventDefault() {}, target: e, ...ev }); },
      get innerHTML() { return html; },
      set innerHTML(h) {
        html = h; kids.forEach((k) => delete ids[k]); kids = [];
        for (const m of h.matchAll(/<(\w+)([^>]*?)\bid="([^"]+)"([^>]*)>([^<]*)/g)) {
          const k = el(m[3]), a = m[2] + m[4]; k.textContent = m[5]; k.tag = m[1]; k.hidden = /(^|\s)hidden(\s|$)/.test(a);
          for (const x of a.matchAll(/([\w-]+)="([^"]*)"/g)) { k.attrs[x[1]] = x[2]; if (x[1] === 'type' || x[1] === 'value') k[x[1]] = x[2]; }
          ids[m[3]] = k; kids.push(m[3]);
        }
      }
    };
    return e;
  }
  for (const i of ['acctModal', 'acctBody', 'acctBtn', 'acctLabel', 'trackerSyncNote', 'clubFilter', 'posFilter', 'search', 'hideLow', 'watchOnly', 'gwSelect']) ids[i] = el(i);
  ids.clubFilter.value = ids.posFilter.value = 'all'; ids.hideLow.checked = true;
  const keyHandlers = [];
  const document = { visibilityState: 'visible', getElementById: (i) => ids[i] || null, addEventListener: (n, f) => { if (n === 'keydown') keyHandlers.push(f); (onDoc[n] = onDoc[n] || []).push(f); }, createElement: () => el('x') };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' } });
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url)), headers = new Headers(init.headers);
    const who = Buffer.from((headers.get('authorization') || '').split('.')[1] || '', 'base64url').toString().match(/id-(\w+)/)?.[1] || null;
    const c = { method: init.method || 'GET', path: u.pathname, query: u.searchParams, who, url: String(url), body: init.body ? JSON.parse(init.body) : null };
    calls.push(c);
    const custom = net[`${c.method} ${c.path}`];
    if (custom) { const r = await custom(c); if (r) return reply(r[0], r[1]); }
    if (c.path === '/auth/v1/user') return reply(200, { id: 'id-' + who, email: mail(who) });
    if (c.path === '/auth/v1/token') {
      const w = String(c.body?.refresh_token).replace('refresh-', '');
      return reply(200, { access_token: token(w, 9e4), refresh_token: refresh(w), token_type: 'bearer', expires_in: 9e4, expires_at: Math.floor(Date.now() / 1000) + 9e4, user: { id: 'id-' + w, email: mail(w) } });
    }
    if (c.path === '/rest/v1/plb_picks') return reply(200, []);
    return reply(200, {});
  };
  const log = (...a) => logs.push(a.map((x) => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' '));
  const g = {
    location, history, document, localStorage: local, sessionStorage: session, fetch, Headers, Response, Request, URL, URLSearchParams, AbortController, TextEncoder, TextDecoder,
    atob, btoa, crypto: globalThis.crypto,
    /* A timer of over a minute is held for the check to run itself. */
    setTimeout: (f, ms, ...a) => (ms > 6e4 ? late.push(f) : setTimeout(f, ms, ...a)), clearTimeout, setInterval: () => 0, clearInterval() {}, navigator: { userAgent: 'check' }, WebSocket: class {},
    console: { log, warn: log, error: log, info: log, debug: log, trace: log },
    addEventListener: (n, f) => { (listeners[n] = listeners[n] || []).push(f); }, removeEventListener() {},
    /* What the account section and the router borrow from the rest of the page. */
    $: (i) => ids[i] || null, esc: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    $clock: { skew: 0 }, toast: (m) => toasts.push(m), renderTracker() {}, renderPlayers() {}, renderFixtures() {}, saveState() {},
    PANELMAP: { 'panel-gameweek': 1, 'panel-players': 1 }, resolvePanel: (p) => p, opened: []
  };
  g.window = g; g.self = g; g.globalThis = g;
  vm.createContext(g);
  const run = (code, name) => vm.runInContext(code, g, { filename: name });
  run('Date.now=(f=>()=>f()+$clock.skew)(Date.now);', 'clock');
  run(HEAD, 'head');
  run('var state={picks:[{id:"p1",fixture:"Red v Blue",status:"pending",ts:5,uat:5}]},currentPanel="panel-gameweek",DK_VIEW="",LIVE=null,gwInit=false;function openPanel(p){opened.push(p);currentPanel=p;writeHash();}', 'stubs');
  run(ROUTER, 'router');
  run(ACCOUNT, 'account');
  run('applyHash();HASH_READY=true;writeHash();', 'boot');
  const atRouter = entries.slice();
  if (lib) run(client, 'client');
  if (boot) run('initAuth();', 'initAuth');
  await wait(25);
  pages.push(calls);
  return {
    focus: async () => { await wait(70); return focused; }, picks: () => calls.filter((c) => c.path === '/rest/v1/plb_picks'),
    g, ids, calls, logs, toasts, entries, atRouter, local, session, run,
    body: () => ids.acctBody.innerHTML, shown: () => ids.acctModal.classList.contains('show'),
    err: () => (ids.acctErr ? ids.acctErr.textContent : ''),
    timers: async () => { late.splice(0).forEach((f) => f()); await wait(5); }, visible: async () => { (onDoc.visibilitychange || []).forEach((f) => f({})); await wait(5); },
    key: (key) => keyHandlers.forEach((f) => f({ key })),
    follow: async (hash) => { location.hash = hash; await wait(25); },
    who: () => run('SESSION&&SESSION.user?SESSION.user.id:null'),
    async save(pw) { ids.acctNew.value = pw; await ids.acctNewForm.fire('submit'); await wait(25); }
  };
}
const leaked = (p) => p.entries.concat(p.logs, p.calls.map((c) => c.url), p.body(), p.toasts).some((s) => /refresh-|eyJ|access_token/.test(s));
const FORM = /Set a new password/;

/* Each case is named so a failure says which arrival broke. */
async function test(name, fn) {
  const before = problems.length;
  try { await fn((c, m) => ok(c, `${name}: ${m}`)); } catch (e) { problems.push(`${name}: threw ${e.message.split('\n')[0]}`); }
  if (problems.length === before) console.log('  ok - ' + name);
}

await test('asking for a link', async (is) => {
  const ask = async (net, email = 'ann@example.test') => {
    const p = await open('/pl', { net: { 'POST /auth/v1/recover': net } });
    p.run('openAccount()'); p.ids.acctEmail.value = email; await p.ids.acctReset.fire('click'); await wait(5); return p;
  };
  const good = await ask(() => null);
  const call = good.calls.find((c) => c.path === '/auth/v1/recover');
  is(call && call.query.get('redirect_to') === SITE + '/pl', 'the link does not come back to /pl');
  is(/^If that address has an account/.test(good.err()) && /junk/.test(good.err()) && !/\bsent\b|on its way/.test(good.err()), 'the answer claims a link was sent, or says whether the address has an account');
  /* Every one of these only ever happens to an address that HAS an account. */
  for (const [status, code, message] of [[429, 'over_email_send_rate_limit', 'email rate limit exceeded'], [429, 'over_email_send_rate_limit', 'For security purposes, you can only request this after 42 seconds.'], [500, 'unexpected_failure', 'Error sending recovery email'], [503, 'x', 'RAWTEXT'], [400, 'email_address_not_authorized', 'RAWTEXT']]) {
    const p = await ask(() => [status, { code, message }]);
    is(p.err() === good.err(), `${status} ${code} gets a different answer, which gives away that the address has an account`);
  }
  const limit = await ask(() => [429, { code: 'over_request_rate_limit', message: 'RAWTEXT' }]);
  is(/too many/i.test(limit.err()) && !/RAWTEXT/.test(limit.err()), 'too many requests is not explained');
  const off = await ask(() => { throw new TypeError('fetch failed'); });
  is(/connection/.test(off.err()), 'no connection is not explained');
  const none = await ask(() => null, 'nonsense');
  is(!none.calls.some((c) => c.path === '/auth/v1/recover') && none.err(), 'a bad address is sent');
});

await test('creating an account', async (is) => {
  const p = await open('/pl');
  p.run('openAccount()'); p.ids.acctEmail.value = 'ann@example.test'; p.ids.acctPass.value = 'secret1'; await p.ids.acctCreate.fire('click'); await wait(5);
  is(p.calls.find((c) => c.path === '/auth/v1/signup')?.query.get('redirect_to') === SITE + '/pl', 'the confirmation link does not come back to /pl');
  is(/^If this address is new/.test(p.err()), 'it claims an email was sent, which is untrue for an address that already has an account');
});

await test('a reset link', async (is) => {
  const p = await open('/pl' + linkFor('ann', 'recovery'));
  is(p.atRouter.length === 1 && p.atRouter[0] === SITE + '/pl', 'the token is still in the address when the router runs');
  is(p.entries.length === 1 && p.entries[0] === SITE + '/pl', 'the token is left in the address or the history');
  is(p.g.opened.every((x) => x === 'panel-gameweek'), 'the token was read as a page');
  is(p.shown() && FORM.test(p.body()), 'the window does not open on "Set a new password"');
  is(/ann@example\.test/.test(p.body()), 'it does not say whose password');
  is(/Gameweek Edge/.test(p.body()), 'it does not say the password is shared with Gameweek Edge');
  is(/<label[^>]*for="acctNew"/.test(p.body()) && p.ids.acctNew?.attrs.autocomplete === 'new-password', 'the field has no label, or no new-password hint');
  is(p.who() === null && !/ann/.test(p.local.dump()), 'opening the link signs in before a password is saved');
  is((await p.focus()) === 'acctNew', 'the focus does not go to the password field');
  is(/added to that account/.test(p.body()) && !p.picks().length, 'it does not say before Save that picks join the account, or sends them early');
  p.ids.acctShow.checked = true; await p.ids.acctShow.fire('change');
  is(p.ids.acctNew.type === 'text', 'the password cannot be shown');
  await p.save('five5');
  is(/6/.test(p.err()) && !p.calls.some((c) => c.method === 'PUT'), 'a short password is sent');
  is(p.ids.acctNew.attrs['aria-invalid'] === 'true', 'the refused field is not marked');
  await p.save('longer-one');
  const put = p.calls.filter((c) => c.method === 'PUT');
  is(put.length === 1 && put[0].who === 'ann' && put[0].body.password === 'longer-one', 'the new password is not sent, or for the wrong person');
  is(/is saved/.test(p.body()) && /Gameweek Edge/.test(p.body()), 'it does not say the password is saved');
  is(p.who() === 'id-ann', 'the person is not signed in afterwards');
  is(!/refresh-/.test(p.session.dump()), 'the reset sign-in is kept after it is used');
  is(p.run('state.picks.length') === 1, 'picks were lost');
  is(!leaked(p) && !p.logs.some((l) => /longer-one/.test(l)), 'a token or the password reached the address, a log, a URL or the page');
});

await test('Supabase refuses the password', async (is) => {
  for (const [code, status, words] of [['same_password', 422, /already your password/], ['weak_password', 422, /stronger/], ['over_request_rate_limit', 429, /too many/i], ['unexpected', 500, /could not/]]) {
    const p = await open('/pl' + linkFor('ann', 'recovery'), { net: { 'PUT /auth/v1/user': () => [status, { code, message: 'RAWTEXT', weak_password: { reasons: ['length'] } }] } });
    await p.save('longer-one');
    is(words.test(p.err()) && !/RAWTEXT/.test(p.err()) && FORM.test(p.body()), `${code} is not explained in the form (${p.err()})`);
    is(p.who() === null && p.ids.acctSave && !p.ids.acctSave.disabled, `${code} signs in anyway, or leaves Save stuck`);
  }
  const gone = await open('/pl' + linkFor('ann', 'recovery'), { net: { 'PUT /auth/v1/user': () => [403, { code: 'session_not_found', message: 'RAWTEXT' }] } });
  await gone.save('longer-one');
  is(/expired/.test(gone.body()) && gone.ids.acctReset, 'a session that ended does not offer a new link');
});

await test('an expired or used link', async (is) => {
  for (const [name, at] of [['hash', '/pl' + EXPIRED], ['query', '/pl' + EXPIRED.replace('#', '?')], ['no token', '/pl#type=recovery'], ['half a token', '/pl#type=recovery&access_token=abc']]) {
    const p = await open(at);
    is(p.entries.length === 1 && p.entries[0] === SITE + '/pl', `${name}: the address is not cleaned`);
    is(p.shown() && /link/i.test(p.body()) && p.ids.acctReset && p.ids.acctEmail, `${name}: no plain message with a way to ask again`);
    is(!/RAWTEXT|otp_expired|access_denied/.test(p.body()), `${name}: raw words from the address are printed`);
    p.ids.acctEmail.value = 'ann@example.test'; await p.ids.acctReset.fire('click'); await wait(5);
    is(p.calls.some((c) => c.path === '/auth/v1/recover'), `${name}: the new link is not asked for`);
  }
  const dead = await open('/pl' + linkFor('ann', 'recovery'), { net: { 'GET /auth/v1/user': () => [403, { code: 'bad_jwt', message: 'RAWTEXT' }] } });
  is(/expired/.test(dead.body()) && dead.ids.acctReset && !leaked(dead), 'a token Supabase refuses does not offer a new link');
  const keep = await open('/pl' + EXPIRED, { local: store(signedIn('bob')) });
  is(keep.who() === 'id-bob', 'a dead link signs out the person who was signed in');
});

await test('no connection while the link is checked', async (is) => {
  let down = true;
  const p = await open('/pl' + linkFor('ann', 'recovery'), { net: { 'GET /auth/v1/user': () => { if (down) throw new TypeError('fetch failed'); } } });
  is(/connection/.test(p.body()) && p.ids.acctRetry, 'the link is called expired, or cannot be tried again');
  down = false; if (p.ids.acctRetry) await p.ids.acctRetry.fire('click'); await wait(25);
  is(FORM.test(p.body()), 'trying again does not open the form');
  /* A server fault says nothing about the link. */
  for (const status of [429, 500, 503]) {
    let bad = true;
    const net = { 'GET /auth/v1/user': () => (bad ? [status, { code: 'x', message: 'RAWTEXT' }] : null) };
    const f = await open('/pl' + linkFor('ann', 'recovery'), { net });
    is(!/expired|RAWTEXT/.test(f.body()) && f.ids.acctRetry, `${status}: the link is called expired`);
    const re = await open('/pl', { net, session: store(f.session.copy()) });
    bad = false; await f.ids.acctRetry?.fire('click'); await wait(25);
    is(FORM.test(f.body()), `${status}: trying again does not open the form`);
    await re.ids.acctRetry?.fire('click'); await wait(25);
    is(FORM.test(re.body()), `${status}: a reload loses the link`);
  }
  const hang = await open('/pl' + linkFor('ann', 'recovery'), { net: { 'GET /auth/v1/user': () => new Promise(() => {}) } });
  const back = await open('/pl', { session: hang.session });
  is(back.shown() && FORM.test(back.body()), 'a reload while the link is being checked loses it');
  is(!/access/.test(back.session.dump().split('\n').filter((l) => /plb_reset_link/.test(l)).join()), 'the link is kept after it is checked');
  const noLib = await open('/pl' + linkFor('ann', 'recovery'), { lib: false });
  is(noLib.shown() && noLib.entries[0] === SITE + '/pl', 'without the client the link does nothing, or stays in the address');
});

await test('signed in as somebody else', async (is) => {
  const local = store(signedIn('bob'));
  const p = await open('/pl' + linkFor('ann', 'recovery'), { local });
  is(p.who() === 'id-bob', 'opening the link signs the other person out');
  is(/bob@example\.test/.test(p.body()) && /ann@example\.test/.test(p.body()), 'the form does not name both accounts');
  await p.save('longer-one');
  is(p.calls.filter((c) => c.method === 'PUT').every((c) => c.who === 'ann'), "the other person's password was changed");
  is(p.who() === 'id-bob' && /still signed in/.test(p.body()), 'the other person is swapped out without a word');
  is(!p.calls.some((c) => c.path === '/rest/v1/plb_picks' && c.who === 'ann'), "one person's picks were sent to the other's account");
  /* Another tab signs in as somebody else while the form is open. */
  const shared = store(), q = await open('/pl' + linkFor('ann', 'recovery'), { local: shared });
  Object.entries(signedIn('bob')).forEach(([k, v]) => shared.setItem(k, v));
  await q.save('longer-one');
  is(!q.calls.some((c) => c.method === 'PUT') && FORM.test(q.body()) && /signed in here as <b>bob/.test(q.body()) && q.err(), 'Save acts although the words on screen are out of date');
  is(q.ids.acctNew.value === 'longer-one', 'the new words wipe the password that was typed');
  await q.ids.acctNewForm.fire('submit'); await wait(25);
  is(q.calls.filter((c) => c.method === 'PUT').map((c) => c.who).join() === 'ann', "a sign-in in another tab changed whose password was set");
  is(/bob/.test(shared.dump()) && !/ann/.test(shared.dump()), "a sign-in in another tab was replaced");
});

/* The words on the screen are what the person agreed to. */
await test('who is signed in changes while a window is open', async (is) => {
  const KEY = 'sb-knodunjnsxelmpziupwk-auth-token', JOINS = /added to that account/;
  const puts = (p) => p.calls.filter((c) => c.method === 'PUT').length;
  const told = await open('/pl' + linkFor('ann', 'recovery'), { local: store(signedIn('bob')) });
  told.local.removeItem(KEY); told.run('onAuthChange(null)');
  is(FORM.test(told.body()) && JOINS.test(told.body()) && !/bob/.test(told.body()), 'a sign-out in another tab leaves the old words in the form');
  const lapsed = await open('/pl', { local: store(signedIn('bob')), net: { 'POST /auth/v1/token': (c) => (c.body.refresh_token === 'refresh-bob' ? [400, { code: 'refresh_token_not_found', message: 'RAWTEXT' }] : null) } });
  lapsed.g.$clock.skew = 7200e3; await lapsed.follow(linkFor('ann', 'recovery'));
  is(FORM.test(lapsed.body()) && JOINS.test(lapsed.body()), 'after a refused old sign-in the form does not say that Save adds picks');
  const quiet = await open('/pl' + linkFor('ann', 'recovery'), { local: store(signedIn('bob')) });
  quiet.local.removeItem(KEY); await quiet.save('longer-one');
  is(!puts(quiet) && quiet.who() !== 'id-ann' && !quiet.picks().some((c) => c.who === 'ann') && JOINS.test(quiet.body()), 'Save signs in and sends picks without having said so');
  await quiet.ids.acctNewForm?.fire('submit'); await wait(25);
  is(puts(quiet) === 1 && quiet.who() === 'id-ann', 'Save does not work once the words are right');
  /* It changes after Save was pressed, while the password is on its way. */
  const local = store(signedIn('bob'));
  const mid = await open('/pl' + linkFor('ann', 'recovery'), { local, net: { 'PUT /auth/v1/user': () => { local.removeItem(KEY); } } });
  await mid.save('longer-one');
  is(puts(mid) === 1 && !mid.picks().some((c) => c.who === 'ann') && /Sign in as/.test(mid.body()) && /password is saved/.test(mid.body()), 'a sign-out during Save signs the visitor in without asking');
  await mid.ids.acctYes?.fire('click'); await wait(25);
  is(mid.who() === 'id-ann', 'the question after Save does not work');
  /* The save fails, and somebody signed out meanwhile. */
  let page = null;
  page = await open('/pl' + linkFor('ann', 'recovery'), { local: store(signedIn('bob')), net: { 'PUT /auth/v1/user': () => { page.local.removeItem(KEY); page.run('onAuthChange(null)'); return [500, { code: 'x', message: 'RAWTEXT' }]; } } });
  await page.save('longer-one');
  is(JOINS.test(page.body()) && /could not save/.test(page.err()), 'after a failed save the old words are still there');
  const ask = await open('/pl' + linkFor('mal', 'signup'));
  const bob = signedIn('bob'); ask.local.setItem(KEY, bob[KEY]); ask.run(`onAuthChange(${bob[KEY]})`); await wait(25);
  is(!ask.ids.acctYes && /still signed in here as bob/.test(ask.body()), 'the question stays although somebody else signed in');
  const yes = await open('/pl' + linkFor('mal', 'signup'));
  yes.local.setItem(KEY, bob[KEY]); await yes.ids.acctYes.fire('click'); await wait(25);
  is(!/mal/.test(yes.local.dump()) && !yes.picks().some((c) => c.who === 'mal') && /still signed in here as bob/.test(yes.body()), 'Sign in swaps out somebody who signed in meanwhile');
  /* Nobody can tell who is signed in: say so, and sign nobody in. */
  const dark = await open('/pl' + linkFor('mal', 'signup'));
  dark.run('sb.auth.getSession=async()=>({data:{session:null},error:{name:"AuthRetryableFetchError",status:503}})');
  await dark.ids.acctYes.fire('click'); await wait(25);
  is(!/refresh-/.test(dark.local.dump()) && dark.ids.acctYes && /could not check/.test(dark.err()), 'Sign in goes ahead without knowing who is signed in');
});

await test('what is kept, and for how long', async (is) => {
  const down = { 'GET /auth/v1/user': () => [503, { code: 'x', message: 'RAWTEXT' }] };
  for (const [name, wake] of [['a timer', 'timers'], ['coming back to the tab', 'visible']]) {
    for (const [what, net] of [['link', down], ['form', {}]]) {
      const p = await open('/pl' + linkFor('ann', 'recovery'), { net });
      is(/refresh-/.test(p.session.dump()), `${name}: the ${what} is not kept at all`);
      await p[wake]();
      is(/refresh-/.test(p.session.dump()), `${name}: the ${what} is dropped before its hour`);
      p.g.$clock.skew = 3602e3; await p[wake]();
      is(!/refresh-|plb_reset/.test(p.session.dump()) && /expired/.test(p.body()), `${name}: the ${what} outlives its hour in storage`);
    }
    const shut = await open('/pl' + linkFor('ann', 'recovery'), { net: down });
    shut.key('Escape'); shut.g.$clock.skew = 3602e3; await shut[wake]();
    is(!/refresh-/.test(shut.session.dump()) && !shut.shown(), `${name}: a closed window keeps the link, or opens by itself`);
  }
  const note = (ago) => ({ plb_signup_asked: JSON.stringify({ email: 'cat@example.test', at: Date.now() - ago }) });
  const has = (p) => /plb_signup_asked/.test(p.local.dump());
  is(!has(await open('/pl', { local: store(note(25 * 3600e3)) })), 'the sign-up note outlives its day');
  is(!has(await open('/pl', { local: store({ plb_signup_asked: '{' }) })), 'a broken sign-up note is kept');
  const p = await open('/pl', { local: store(note(1e3)) });
  is(has(p), 'a fresh sign-up note is lost on an ordinary visit');
  is(p.run('[askedFor("cat@example.test"),askedFor("cat@example.test")].join()') === 'true,false', 'a sign-up note works more than once');
  p.local.setItem('plb_signup_asked', note(1e3).plb_signup_asked);
  p.run('openAccount()'); p.run(`onAuthChange(${Object.values(signedIn('bob'))[0]})`);
  is(!has(p), 'the sign-up note stays after a sign-in');
  p.local.setItem('plb_signup_asked', note(1e3).plb_signup_asked); p.run('onAuthChange(null)');
  is(!has(p), 'the sign-up note stays after a sign-out');
});

await test('closing, reloading and a second tab', async (is) => {
  const p = await open('/pl' + linkFor('ann', 'recovery'));
  p.key('Escape');
  is(!p.shown() && p.who() === null && p.run('state.picks.length') === 1, 'Escape does not simply close the window');
  await p.ids.acctBtn.fire('click');
  is(p.shown() && FORM.test(p.body()), 'the account button does not bring the form back');
  const again = await open('/pl', { local: p.local, session: p.session });
  is(again.shown() && FORM.test(again.body()), 'a reload loses the one-use link');
  const other = await open('/pl', { local: p.local });
  is(!other.shown(), 'a second tab opens the form as well');
  await again.save('longer-one');
  is(again.who() === 'id-ann', 'the form does not work after a reload');
  await p.ids.acctCancel.fire('click'); await p.ids.acctBtn.fire('click');
  is(!FORM.test(p.body()) && !/refresh-/.test(p.session.dump()), 'Cancel keeps the reset');
  /* An hour is as long as an emailed link lasts. */
  const old = store(p.session.copy()), r = await open('/pl' + linkFor('ann', 'recovery'), { session: old });
  r.g.sessionStorage.setItem('plb_reset_at', String(Date.now() - 3601e3));
  const late = await open('/pl', { session: old });
  is(!late.shown() && !/refresh-/.test(old.dump()), 'a reset left for over an hour is still open');
  /* The same hour without a reload. */
  const still = await open('/pl' + linkFor('ann', 'recovery'));
  still.g.$clock.skew = 3601e3; await still.save('longer-one');
  is(!still.calls.some((x) => x.method === 'PUT') && /expired/.test(still.body()), 'Save works after the hour is up');
  const left = await open('/pl' + linkFor('ann', 'recovery'));
  left.key('Escape'); left.g.$clock.skew = 3601e3; await left.ids.acctBtn.fire('click');
  is(!FORM.test(left.body()), 'the account button brings back a form over an hour old');
  /* Somebody signs out while another person's form is hidden. */
  const out = await open('/pl' + linkFor('ann', 'recovery'), { local: store(signedIn('bob')) });
  out.key('Escape'); out.run('onAuthChange(null)'); await out.ids.acctBtn.fire('click');
  is(!FORM.test(out.body()) && !/refresh-/.test(out.session.dump()), 'signing out leaves a hidden reset for the next person');
  /* Closed while Save is on its way. */
  const c = await open('/pl' + linkFor('ann', 'recovery'));
  c.ids.acctNew.value = 'longer-one'; const going = c.ids.acctNewForm.fire('submit'); c.key('Escape'); await going; await wait(25);
  is(c.shown() && /password is saved/.test(c.body()), 'a save that lands after closing says nothing');
  const f = await open('/pl' + linkFor('ann', 'recovery'), { net: { 'PUT /auth/v1/user': () => [500, { code: 'unexpected', message: 'RAWTEXT' }] } });
  f.ids.acctNew.value = 'longer-one'; const fail = f.ids.acctNewForm.fire('submit'); f.key('Escape'); await fail; await wait(25);
  is(f.shown() && /could not save/.test(f.err()), 'a save that fails after closing says nothing');
});

await test('a link opened in a tab that is already on the page', async (is) => {
  const p = await open('/pl#p=players');
  await p.follow(linkFor('ann', 'recovery'));
  is(p.shown() && FORM.test(p.body()), 'the form does not open');
  is(!p.entries.some((u) => /access_token/.test(u)) && p.run('currentPanel') === 'panel-players', 'the token stays in the history, or moved the page');
});

/* Anybody can write a link with the sign-in of an account they own. */
await test('a sign-up link this browser did not ask for', async (is) => {
  const asks = (p) => /Sign in as/.test(p.body()) && p.ids.acctYes && p.ids.acctNo;
  const quiet = (p) => p.who() === null && !p.picks().length && !/refresh-/.test(p.local.dump() + p.session.dump());
  const p = await open('/pl' + linkFor('mal', 'signup'));
  is(p.shown() && asks(p) && /mal@example\.test/.test(p.body()) && /picks saved in this browser will be added/.test(p.body()), 'it does not ask, name the account and say what happens to picks');
  is(quiet(p), 'it signs in, stores a sign-in or sends picks before a click');
  is(p.ids.acctYes?.attrs.class === p.ids.acctNo?.attrs.class && (await p.focus()) === 'acctNo', 'No is not an equal choice');
  await p.ids.acctNo?.fire('click'); await wait(25);
  is(!p.shown() && quiet(p), 'No does not forget the sign-in');
  await p.ids.acctBtn.fire('click');
  is(!asks(p), 'the question comes back after No');
  const e = await open('/pl' + linkFor('mal', 'signup')); e.key('Escape'); await e.ids.acctBtn.fire('click');
  is(!asks(e) && quiet(e), 'Escape is not a No');
  const y = await open('/pl' + linkFor('cat', 'signup')); await y.ids.acctYes?.fire('click'); await wait(25);
  is(y.who() === 'id-cat' && y.picks().some((c) => c.method === 'POST' && c.who === 'cat') && /signed in as/.test(y.body()), 'Sign in does not sign in and say so');
  const asked = (email, ago) => store({ plb_signup_asked: JSON.stringify({ email, at: Date.now() - ago }) });
  for (const [name, local] of [['another address', asked('ann@example.test', 1e3)], ['over a day ago', asked('mal@example.test', 24 * 3600e3 + 1e3)], ['a broken note', store({ plb_signup_asked: '{' })]]) {
    const q = await open('/pl' + linkFor('mal', 'signup'), { local });
    is(asks(q) && q.who() === null, `${name}: it signs in without asking`);
  }
  /* The old sign-in in an open tab has lapsed, and Supabase refuses it just as
     the link is followed. An error is not a yes. */
  for (const status of [400, 403]) {
    const t = await open('/pl', { local: store(signedIn('bob')), net: { 'POST /auth/v1/token': (c) => (c.body.refresh_token === 'refresh-bob' ? [status, { code: 'refresh_token_not_found', message: 'RAWTEXT' }] : null) } });
    t.g.$clock.skew = 7200e3; await t.follow(linkFor('mal', 'signup'));
    is(asks(t) && !/refresh-mal/.test(t.local.dump()) && !t.picks().some((c) => c.who === 'mal'), `${status}: a lapsed sign-in is taken for a yes`);
    await t.ids.acctYes?.fire('click'); await wait(25);
    is(t.who() === 'id-mal', `${status}: the question does not work after a lapsed sign-in`);
  }
  /* The one place that signs in from a link refuses anything but a yes. */
  is((page.match(/\bsb\.auth\.setSession\(/g) || []).length === 1 && /async function adopt\([^]*?\bsb\.auth\.setSession\([^]*?\n\}/.test(page), 'a link can sign in somewhere other than adopt()');
  const d = await open('/pl');
  d.g.$mal = { access_token: token('mal'), refresh_token: refresh('mal'), user: { id: 'id-mal', email: mail('mal') } };
  for (const c of ['undefined', '{}', 'true', '{why:"other",id:"id-mal",here:""}', '{why:"yes",id:"id-ann",here:""}', '{why:"yes",id:"id-mal",here:"id-bob"}', '{why:"save",id:"id-mal"}', '{why:"save",id:"id-mal",here:null}']) {
    const r = await d.run(`adopt($mal,${c})`);
    is(r.ask && !r.ok && !/refresh-/.test(d.local.dump()), `adopt() takes ${c} for a yes`);
  }
  for (const f of ['async()=>({data:{session:null},error:{name:"AuthRetryableFetchError",status:503}})', 'async()=>{throw new Error("x")}']) {
    d.run(`sb.auth.getSession=${f}`);
    const r = await d.run('adopt($mal,{why:"yes",id:"id-mal",here:""})');
    is(r.ask && !/refresh-/.test(d.local.dump()), 'adopt() signs in without knowing who is signed in');
  }
});

await test('a sign-up confirmation', async (is) => {
  const first = await open('/pl');
  first.run('openAccount()'); first.ids.acctEmail.value = 'Cat@Example.test'; first.ids.acctPass.value = 'secret1'; await first.ids.acctCreate.fire('click'); await wait(5);
  const p = await open('/pl' + linkFor('cat', 'signup'), { local: first.local });
  is(p.who() === 'id-cat' && p.shown() && /confirmed/.test(p.body()) && /signed in/.test(p.body()), 'it does not sign in and say so');
  is(p.entries.join() === SITE + '/pl' && !leaked(p) && !FORM.test(p.body()), 'the token stays, or a reset form opens');
  is(!/plb_signup_asked/.test(p.local.dump()), 'the note that this browser asked is not cleared once used');
  const b = await open('/pl' + linkFor('cat', 'signup'), { local: store(signedIn('bob')) });
  is(b.who() === 'id-bob' && /still signed in/.test(b.body()), 'it swaps out the person already signed in');
});

await test('an address with HTML in it', async (is) => {
  const clean = (p, where) => is(/odd/.test(p.body()) && !/<i>/.test(p.body()), `${where} prints the address as HTML`);
  const f = await open('/pl' + linkFor('odd', 'recovery')); clean(f, 'the form'); await f.save('longer-one'); clean(f, 'the saved message');
  const o = await open('/pl' + linkFor('ann', 'recovery'), { local: store(signedIn('odd')) }); clean(o, 'the other-account line'); await o.save('longer-one'); clean(o, 'the still-signed-in line');
  const a = await open('/pl' + linkFor('odd', 'signup')); clean(a, 'the question'); await a.ids.acctYes?.fire('click'); await wait(25); clean(a, 'the signed-in message');
  const c = await open('/pl' + linkFor('odd', 'signup'), { local: store(signedIn('bob')) }); clean(c, 'the confirmation');
});

await test('ordinary addresses', async (is) => {
  const p = await open('/pl?admin=1#p=players&q=error');
  is(!p.shown() && p.entries[0] === SITE + '/pl?admin=1#p=players&q=error', 'an ordinary view is treated as an emailed link');
  const s = await open('/pl', { local: store(signedIn('bob')) });
  is(s.who() === 'id-bob' && !s.shown(), 'a normal visit does not keep the person signed in');
});

/* The browser hands the service worker the WHOLE address, token included, and
   the worker keeps pages by address. */
await test('the offline copy', async (is) => {
  const on = {}, kept = [];
  const cache = { put: async (k) => { kept.push(typeof k === 'string' ? k : k.url); }, add: async () => {} };
  const sw = { self: { addEventListener: (n, f) => { on[n] = f; }, location: { origin: SITE }, registration: {}, clients: {} }, caches: { open: async () => cache, match: async () => null, keys: async () => [] }, fetch: async () => ({ clone: () => ({}) }), URL, Promise, console };
  vm.createContext(sw); vm.runInContext(readFileSync(join(root, 'sw.js'), 'utf8'), sw);
  for (const req of [{ method: 'GET', mode: 'navigate', url: SITE + '/pl' + linkFor('ann', 'recovery') }, { method: 'GET', mode: 'navigate', url: SITE + '/corners/clubs?lg=PL' }]) {
    let out; on.fetch({ request: req, respondWith: (p) => { out = p; } }); await out; await wait(1);
  }
  is(kept.length === 2 && kept[0] === SITE + '/pl', 'the token is saved with the offline copy');
  /* Only this removes an address an older version stored, token and all. */
  const now = readFileSync(join(root, 'sw.js'), 'utf8').match(/VERSION = '([^']+)'/)?.[1], gone = [];
  sw.caches.keys = async () => ['plb-old', now]; sw.caches.delete = async (k) => { gone.push(k); return true; };
  sw.self.clients.claim = async () => {};
  let work; on.activate({ waitUntil: (p) => { work = p; } }); await work;
  is(gone.join() === 'plb-old', 'an update does not delete the older copies, or deletes its own');
  is(kept[1] === SITE + '/corners/clubs?lg=PL', 'an ordinary page is saved under the wrong address');
});

/* A sign-out here would end the session just handed over, on every device. */
ok(!pages.flat().some((c) => c.path === '/auth/v1/logout'), 'an emailed link sends a sign-out to Supabase');

if (problems.length) {
  console.error(`check-accounts: ${problems.length} problem(s)`);
  problems.forEach((p) => console.error('  - ' + p));
  process.exit(1);
}
console.log(`check-accounts OK (${count} assertions)`);
process.exit(0);
