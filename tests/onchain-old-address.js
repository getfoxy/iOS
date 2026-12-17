'use strict';
/* onchain-old-address.js: an on-chain address keeps working, and Foxy keeps asking about it.
 *
 *     node tests/onchain-old-address.js
 *
 * A mint gives an address no expiry and takes any number of payments to it, so
 * a payment can confirm a week after the address was made, or a second payment
 * can come a month later. The watcher is the only thing that claims one, and a
 * claim needs the address's NUT-20 key, which is in its record and nowhere
 * else. So:
 *
 *   - every address on file is asked about for as long as it is on file, less
 *     often as it ages: as before in its first week, about daily up to a month,
 *     about weekly after that (16a-onchain.js `onchainDuePass`).
 *   - one pass asks about a few addresses at most, the longest overdue first,
 *     and when each was asked is on disk, so a relaunch does not ask again.
 *   - a record that holds a key is never dropped, and an old quiet one is made
 *     smaller.
 *   - an address is shown once. Every RECEIVE > ON-CHAIN makes a new one,
 *     however many unpaid ones the mint has on file, and the screen lets it go
 *     when it is left (26b-onchain.js `syncOcAddr`).
 *   - a mint where an old address has money not yet issued is held on the list
 *     (`mintRemoveHolds`).
 *   - RECEIVE > ON-CHAIN says the address keeps working (`ocReceiveNote`).
 *
 * The real wallet in jsdom against the fake mint (tests/harness.js), and the
 * watcher's own methods lifted out of build/foxy-app.js and run on it with a
 * clock the test holds. FOXY_WALLET_JS and FOXY_APP_JS point it at other
 * builds. */
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const DAY = 86400000;
const KEY = 'foxy.cashu.onchain';
const APP = fs.readFileSync(process.env.FOXY_APP_JS || path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');

const created = { n: 0 };   // addresses asked of the mint
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ': ' + detail));
  if (good) passed += 1; else failed += 1;
};

/* ---- the app's watcher, lifted --------------------------------------------- */

function block(start) {
  let i = APP.indexOf('{', start), depth = 0;
  for (; i < APP.length; i++) {
    if (APP[i] === '{') depth++;
    else if (APP[i] === '}') { depth--; if (depth === 0) break; }
  }
  return APP.slice(start, i + 1);
}
function method(sig) {
  const at = APP.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  return block(at + 3);
}
const SIGS = ['onchainWatch() {', 'onchainWatchLater(ms) {', 'ocReceiveNote() {'];

/* The watcher on one page: its timers go to a list the test reads, never to a real clock, and `window` is the page's. */
function watcher(ctx) {
  const timers = [];
  const setT = (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; };
  const clearT = (id) => { if (timers[id - 1]) timers[id - 1].live = false; };
  const methods = new Function('setTimeout', 'clearTimeout', 'window',
    'return {' + SIGS.map(method).join(',\n') + '}')(setT, clearT, { FoxyWallet: ctx.W });
  const said = [];
  const app = Object.assign({
    timers, said, state: {},
    setState(p) { Object.assign(app.state, typeof p === 'function' ? p(app.state) : p); },
    refreshBalance() { said.push('balance'); },
    loadHistory() {},
    announcePayment(ev) { said.push('announce ' + ev.sats); },
    toast(m) { said.push('toast ' + m); },
    group(n) { return String(n); },
    ocTxidOf() { return ''; },
  }, methods);
  /* One pass, to its end: the pass's last act is to set the next one. */
  app.pass = async () => {
    const before = timers.length;
    app.onchainWatch();
    const until = Date.now() + 8000;
    while (timers.length === before && Date.now() < until) await new Promise((r) => setTimeout(r, 2));
    if (timers.length === before) throw new Error('the pass never finished');
    await settle(20);
  };
  return app;
}

/* ---- a page ------------------------------------------------------------------ */

const settle = async (n) => { for (let i = 0; i < (n || 200); i++) await new Promise((r) => setImmediate(r)); };

/* A page on the fake mint, with the phone. `from`: a page whose storage and mint this one opens onto (a relaunch). */
function page(from) {
  const phone = from ? from.phone : nativePhone({ words: PHONE_WORDS });
  const asked = from ? from.asked : [];
  let mint = from ? from.mint() : null;
  const storage = {};
  if (from) for (let i = 0; i < from.storage.length; i++) storage[from.storage.key(i)] = from.storage.getItem(from.storage.key(i));
  const ctx = loadReal({
    storage,
    bridge: (w, m) => {
      const reply = (text, err) => setTimeout(() => w.FoxyWallet._scanResult(m.id, text, err), 0);
      if (m.action === 'mintRequest') {
        const p = new URL(String(m.url)).pathname;
        if (p.indexOf('/v1/mint/quote/onchain/') === 0) asked.push(p.split('/').pop());
        if (p === '/v1/mint/quote/onchain') created.n += 1;
        return reply(mint.handle(m));
      }
      if (m.action === 'inboxAnswer') return reply('ok');
      const got = phone.answer(w, m);
      if (!got) return reply(null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!mint) mint = fakeMint(w, { p2pk: true, onchain: true }); else mint.rebind && mint.rebind(w); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.phone = phone;
  ctx.asked = asked;
  ctx.mint = () => mint;
  ctx.rows = () => JSON.parse(ctx.storage.getItem(KEY) || '[]');
  ctx.row = (q) => ctx.rows().filter((r) => r && r.quote === q)[0] || null;
  ctx.edit = (fn) => ctx.storage.setItem(KEY, JSON.stringify(ctx.rows().map((r) => fn(r) || r)));
  ctx.age = (q, fields) => ctx.edit((r) => (r.quote === q ? Object.assign({}, r, fields) : r));
  ctx.mintSays = (q) => ctx.W.onchainSeen(q);
  return ctx;
}

const quotesOf = (list) => (list || []).map((r) => r.quote);

/* ---- 1. a payment that confirms after the first week ------------------------- */

async function lateDeposit() {
  const P = page();
  const W = P.W;
  await W.connect(MINT, { remember: true });
  const app = watcher(P);
  const A = await W.onchainAddress();           // given out to a slow payer
  P.age(A.quote, { at: Date.now() - 8 * DAY }); // eight days later the payment confirms
  const B = await W.onchainAddress();           // a fresh address, as a control
  P.mint().onchainCredit(A.quote, 20000);
  P.mint().onchainCredit(B.quote, 20000);

  const due = quotesOf(W.onchainDue());
  ok(due.indexOf(A.quote) >= 0, 'an address eight days old is due to be asked about', JSON.stringify(due));
  await app.pass();
  const a = await P.mintSays(A.quote);
  ok(a.issued === 20000, 'one watcher pass claims a payment that confirmed after the first week',
    'the mint about A: paid ' + a.paid + ' issued ' + a.issued);
  ok((await W.balanceSats()) === 40000, 'and both payments are in the balance', String(await W.balanceSats()));
  ok(P.asked.indexOf(A.quote) >= 0 && P.asked.indexOf(B.quote) >= 0, 'both addresses were asked about',
    JSON.stringify(P.asked));

  // thirty more addresses over the following weeks (each RECEIVE > ON-CHAIN visit makes one)
  for (let i = 0; i < 30; i++) {
    const made = await W.onchainAddress();
    P.mint().onchainCredit(made.quote, 0);
  }
  const recA = P.row(A.quote);
  ok(!!recA, 'after thirty more addresses the old address is still on file', 'records ' + P.rows().length);
  ok(!!(recA && /^[0-9a-f]{64}$/.test(String(recA.privkey))), 'with the key a payment to it needs',
    JSON.stringify(recA));
  ok(P.rows().length === 32, 'and no record was dropped', 'records ' + P.rows().length);

  // a second payment to A, forty days on: the record is old and was last asked about eight days ago
  P.mint().onchainCredit(A.quote, 15000);
  P.edit((r) => (r.quote === A.quote ? Object.assign({}, r, { at: Date.now() - 40 * DAY, checked: Date.now() - 8 * DAY, seenAt: Date.now() - 8 * DAY })
    : Object.assign({}, r, { checked: Date.now(), seenAt: Date.now() })));
  const due2 = quotesOf(W.onchainDue());
  ok(due2.indexOf(A.quote) >= 0, 'a forty-day-old address last asked eight days ago is due', JSON.stringify(due2));
  await app.pass();
  const a2 = await P.mintSays(A.quote);
  ok(a2.issued === 35000, 'and a second payment to it is claimed', 'paid ' + a2.paid + ' issued ' + a2.issued);
  ok((await W.balanceSats()) === 55000, 'into the balance', String(await W.balanceSats()));
  ok(app.timers.filter((t) => t.live).length === 1, 'and the pass left exactly one timer behind',
    String(app.timers.filter((t) => t.live).length));
}

/* ---- 2. how often, by age, and across a relaunch ---------------------------- */

async function pacing() {
  const P = page();
  const W = P.W;
  await W.connect(MINT, { remember: true });
  const now = Date.now();
  const row = (quote, ageDays, checkedAgo, seenAgo) => ({ quote, mint: MINT, address: 'bc1q' + quote, privkey: 'ab'.repeat(32), issued: 0,
    at: now - ageDays * DAY, checked: now - checkedAgo, seenAt: now - (seenAgo === undefined ? checkedAgo : seenAgo) });
  P.storage.setItem(KEY, JSON.stringify([
    row('w3-61m', 3, 61 * 60000),          // first week: hourly, as before
    row('w3-30m', 3, 30 * 60000),
    row('d10-2h', 10, 2 * 3600000),         // up to a month: about daily
    row('d10-25h', 10, 25 * 3600000),
    row('m40-2d', 40, 2 * DAY),             // after a month: about weekly
    row('m40-8d', 40, 8 * DAY),
    row('m40-fail', 40, 25 * 3600000, 9 * DAY), // asked a day ago, no answer: asked again within a day
    row('m400-8d', 400, 8 * DAY),           // a year on: still asked
  ]));
  const due = quotesOf(W.onchainDue()).sort();
  const want = ['d10-25h', 'm40-8d', 'm40-fail', 'm400-8d', 'w3-61m'];
  ok(JSON.stringify(due) === JSON.stringify(want), 'each address is due by its age: hourly, daily, weekly, for ever',
    JSON.stringify(due) + ' wanted ' + JSON.stringify(want));
  ok(W.onchainWatching().length === 8, 'every address at this mint is watched, however old',
    String(W.onchainWatching().length));

  // a pass asks the five, and a relaunch straight after asks none of them again
  const app = watcher(P);
  const before = P.asked.length;
  await app.pass();
  const first = P.asked.slice(before);
  ok(JSON.stringify(first.slice().sort()) === JSON.stringify(want), 'a pass asks the mint about exactly those',
    JSON.stringify(first));
  const R = page(P);
  await R.W.connect(MINT, { remember: true });
  ok(R.W.onchainDue().length === 0, 'after a relaunch none of them is due again', JSON.stringify(quotesOf(R.W.onchainDue())));
  const app2 = watcher(R);
  const mark = R.asked.length;
  await app2.pass();
  ok(R.asked.length === mark, 'and the relaunched watcher asks nothing', JSON.stringify(R.asked.slice(mark)));
}

/* ---- 3. a pass asks a few at most, and the rest in the passes after it ------ */

async function bounded() {
  const P = page();
  const W = P.W;
  await W.connect(MINT, { remember: true });
  const made = [];
  for (let i = 0; i < 40; i++) made.push((await W.onchainAddress()).quote);
  // all forty a month and more old, and never asked about since
  P.edit((r) => Object.assign({}, r, { at: Date.now() - 45 * DAY, checked: 0, seenAt: 0 }));
  const app = watcher(P);
  const counts = [];
  for (let k = 0; k < 6; k++) {
    const before = P.asked.length;
    await app.pass();
    counts.push(P.asked.length - before);
  }
  ok(counts.every((n) => n <= 8), 'no pass asks about more than eight addresses', JSON.stringify(counts));
  const once = {};
  P.asked.forEach((q) => { once[q] = (once[q] || 0) + 1; });
  ok(made.every((q) => once[q] === 1), 'within six passes every one of the forty was asked about, and none twice',
    JSON.stringify(counts) + ' ' + made.filter((q) => once[q] !== 1).length + ' not once');

  // a new address made while that backlog waits is asked about on the very next pass
  P.edit((r) => Object.assign({}, r, { checked: 0, seenAt: 0 }));
  const fresh = (await W.onchainAddress()).quote;
  const mark = P.asked.length;
  await app.pass();
  ok(P.asked.slice(mark).indexOf(fresh) >= 0, 'a new address is asked about at once, ahead of the backlog',
    JSON.stringify(P.asked.slice(mark)));
}

/* ---- 4. the list stays bounded, and no key is dropped ----------------------- */

async function store() {
  const P = page();
  const W = P.W;
  await W.connect(MINT, { remember: true });
  const A = await W.onchainAddress();   // paid and claimed, then quiet
  const O = await W.onchainAddress();   // paid, not yet claimed when last asked
  P.mint().onchainCredit(A.quote, 20000);
  await W.onchainClaim(A.quote);
  P.mint().onchainCredit(O.quote, 20000);
  P.age(A.quote, { at: Date.now() - 40 * DAY });
  P.age(O.quote, { at: Date.now() - 40 * DAY, paid: 20000, seenIssued: 0, seenAt: Date.now() - DAY });
  ok(!!(P.row(A.quote).answer && P.row(A.quote).outputs), 'a claimed record carries the mint’s answer and its counter ranges',
    JSON.stringify(Object.keys(P.row(A.quote))));
  await W.onchainAddress();             // any write of the list
  const a = P.row(A.quote);
  ok(!!a && !a.answer && !a.outputs, 'an old quiet record is made smaller on the next write', JSON.stringify(a));
  ok(!!a && a.quote === A.quote && a.mint === MINT && /^[0-9a-f]{64}$/.test(a.privkey) && !!a.address && a.at > 0 && a.issued === 20000,
    'and keeps the quote, the mint, the key, the address, when it was made and what was issued', JSON.stringify(a));
  const o = P.row(O.quote);
  ok(!!o && !!o.answer, 'a record the mint owes money on is kept whole', JSON.stringify(o && Object.keys(o)));
  const size = JSON.stringify(Object.assign({}, a, {
    quote: 'q'.repeat(64), mint: 'https://' + 'm'.repeat(60) + '.example/Bitcoin', address: 'bc1p' + 'q'.repeat(58),
    at: 1e13, shown: 1e13, checked: 1e13, seenAt: 1e13, paid: 21e14, issued: 21e14, seenIssued: 21e14,
  })).length;
  ok(size <= 512, 'an old quiet record, with every field at its longest, is at most 512 bytes', size + ' bytes');

  // an old quiet address nobody paid keeps no amounts of nought, and a payment to it later is still claimed
  const U = page();
  await U.W.connect(MINT, { remember: true });
  const N = await U.W.onchainAddress();
  U.age(N.quote, { at: Date.now() - 40 * DAY, checked: Date.now() - DAY, seenAt: Date.now() - DAY, paid: 0, seenIssued: 0 });
  await U.W.onchainAddress();
  const n = U.row(N.quote);
  ok(!!n && !('paid' in n) && !('issued' in n) && !('seenIssued' in n) && !n.answer && /^[0-9a-f]{64}$/.test(n.privkey) && n.checked > 0 && n.seenAt > 0,
    'an old unpaid quiet record keeps no amounts of nought, and keeps its key and when it was asked', JSON.stringify(n));
  const nSize = JSON.stringify(Object.assign({}, n, { quote: 'q'.repeat(36), mint: 'https://mint.minibits.cash/Bitcoin', address: 'bc1p' + 'q'.repeat(58) })).length;
  ok(nSize <= 320, 'and with a real mint, quote and address it is at most 320 bytes', nSize + ' bytes');
  U.mint().onchainCredit(N.quote, 12000);
  U.edit((r) => (r.quote === N.quote ? Object.assign({}, r, { checked: Date.now() - 8 * DAY, seenAt: Date.now() - 8 * DAY }) : r));
  const uApp = watcher(U);
  await uApp.pass();
  ok((await U.mintSays(N.quote)).issued === 12000 && (await U.W.balanceSats()) === 12000 && U.row(N.quote).issued === 12000,
    'a payment to it weeks later is claimed in full', JSON.stringify(U.row(N.quote)));

  // an address is never shown twice: however many unpaid addresses a mint has on file, RECEIVE gets a new one each time
  const Q = page();
  await Q.W.connect(MINT, { remember: true });
  for (let i = 0; i < 50; i++) await Q.W.onchainAddress();
  // twenty days old, newest first as made, a second apart, all unpaid
  const T = Date.now();
  Q.storage.setItem(KEY, JSON.stringify(Q.rows().map((r, i) => Object.assign({}, r,
    { at: T - 20 * DAY - i * 1000, checked: T, seenAt: T, paid: 0, seenIssued: 0 }))));
  // (one quote is one address at a mint; the fake mint's address strings repeat every 32 quotes, so the quotes are compared)
  const before = Q.rows().map((r) => r.quote);
  const keysBefore = Q.rows().map((r) => r.privkey);
  const shown = [];
  for (let i = 0; i < 10; i++) shown.push(await Q.W.onchainAddress());
  const all = before.concat(shown.map((x) => x.quote));
  ok(shown.every((x) => before.indexOf(x.quote) < 0) && new Set(all).size === all.length,
    'with fifty unpaid addresses at a mint, ten more visits get ten new addresses, none shown before', JSON.stringify(shown.map((x) => x.quote)));
  ok(Q.rows().length === 60 && !Q.rows().some((r) => Number(r.shown) > 0), 'the list grows by one a visit, and no address is marked shown again',
    String(Q.rows().length));
  const kept = Q.rows();
  ok(keysBefore.every((k) => kept.some((r) => r.privkey === k)) && kept.every((r) => /^[0-9a-f]{64}$/.test(String(r.privkey))),
    'and every key is still on file', String(kept.length));
  ok(shown.every((x) => quotesOf(Q.W.onchainWatching()).indexOf(x.quote) >= 0), 'each new one is watched',
    JSON.stringify(quotesOf(Q.W.onchainWatching()).length));
}

/* ---- 5. a mint with money still owed on an old address stays on the list ---- */

async function hold() {
  const P = page();
  const W = P.W;
  await W.connect(MINT, { remember: true });
  const OTHER = 'https://other.test';
  const now = Date.now();
  P.storage.setItem(KEY, JSON.stringify([{ quote: 'old', mint: OTHER, address: 'bc1qold', privkey: 'cd'.repeat(32),
    at: now - 60 * DAY, checked: now - DAY, seenAt: now - DAY, paid: 30000, seenIssued: 0, issued: 0 }]));
  const holds = W.mintRemoveHolds(OTHER);
  ok(holds.some((h) => /on-chain/i.test(h)), 'an old address the mint said was paid and not issued holds the mint on the list',
    JSON.stringify(holds));
  P.edit((r) => Object.assign({}, r, { issued: 30000 }));
  ok(!W.mintRemoveHolds(OTHER).some((h) => /on-chain/i.test(h)), 'and once it is claimed it holds nothing',
    JSON.stringify(W.mintRemoveHolds(OTHER)));
  P.edit((r) => Object.assign({}, r, { issued: 0, paid: 0 }));
  ok(!W.mintRemoveHolds(OTHER).some((h) => /on-chain/i.test(h)), 'nor does an old address nothing was paid to',
    JSON.stringify(W.mintRemoveHolds(OTHER)));
  P.edit((r) => Object.assign({}, r, { at: now - DAY }));
  ok(W.mintRemoveHolds(OTHER).some((h) => /on-chain/i.test(h)), 'while an address in its first week holds it, as before',
    JSON.stringify(W.mintRemoveHolds(OTHER)));
  /* DELETE ALL DATA says so first when an address money may still arrive at is on file: its key is only on this phone
   * (ONC-H2). Made in the last month, or paid more than issued. */
  const wipeSays = () => {
    const d = P.window.document;
    const m = new Function('window', 'document', 'return {' + method('askDeleteAll(overlay) {') + '}')(P.window, d);
    // (Build 34/35) DELETE ALL DATA's first ask also names SEND ALL's unclaimed tokens, locked tokens, unsent Ecash IDs, and pending till rows: none here
    m.askDeleteAll.call({ wipeAndRestart() {}, sendAllTokensWords() { return ''; }, lockedTokensWords() { return ''; }, cidUnsentWords() { return ''; }, tillPendingWords() { return ''; }, deleteAllRefused() { return false; } }, null);
    const text = d.body.textContent;
    Array.from(d.body.children).forEach((c) => c.remove());
    return text;
  };
  P.edit((r) => Object.assign({}, r, { at: now - DAY, paid: 0, issued: 0 }));
  ok(W.onchainAtRisk() === 1 && /on-chain addresses work only on this phone/i.test(wipeSays()),
    'a wipe with an address from the last month says money sent to it after is lost', String(W.onchainAtRisk()));
  P.edit((r) => Object.assign({}, r, { at: now - 60 * DAY, paid: 30000, issued: 0 }));
  ok(W.onchainAtRisk() === 1, 'and so does an old one paid and not collected', String(W.onchainAtRisk()));
  P.edit((r) => Object.assign({}, r, { at: now - 60 * DAY, paid: 0, issued: 0 }));
  const quiet = wipeSays();
  ok(W.onchainAtRisk() === 0 && !/on-chain/i.test(quiet) && /Every mint balance on this phone is erased/i.test(quiet),
    'an old address nothing waits on adds nothing to the wipe’s words', quiet);
  // removed from the list, its old addresses are still asked about, about weekly: an address there can still be paid
  P.edit((r) => Object.assign({}, r, { at: now - 60 * DAY, paid: 0, issued: 0, checked: now - 2 * DAY, seenAt: now - 2 * DAY }));
  W.removeMint(OTHER);
  ok(W.mintHidden(OTHER) && !!P.row('old'), '(set-up) the mint is removed and its address still on file');
  ok(quotesOf(W.onchainDueAway()).indexOf('old') < 0, 'asked two days ago: not due yet', JSON.stringify(quotesOf(W.onchainDueAway())));
  P.edit((r) => Object.assign({}, r, { checked: now - 8 * DAY, seenAt: now - 8 * DAY }));
  ok(quotesOf(W.onchainDueAway()).indexOf('old') >= 0, 'asked eight days ago: due again, removed or not', JSON.stringify(quotesOf(W.onchainDueAway())));
}

/* ---- 6. the screen shows an address once ------------------------------------- */

async function screenOnce() {
  const m = new Function('window', 'return {' + method('ocReceiveAddress() {') + ',\n' + method('syncOcAddr() {') + '}');
  let n = 0;
  const pend = [];
  const W = { mintUrl: MINT, reason: (e) => String((e && e.message) || e),
    onchainAddress: () => new Promise((res) => { n += 1; pend.push(() => res({ quote: 'q' + n, address: 'bc1qaddress' + n, mint: MINT })); }) };
  const a = Object.assign(m({ FoxyWallet: W }), {
    state: {}, onchainAsk: () => ({ receive: { min: 10000 } }), onchainWatchLater() {}, toast() {},
    setState(p) { Object.assign(this.state, p); this.syncOcAddr(); },
  });
  const land = async () => { while (pend.length) pend.shift()(); await settle(20); };
  const visit = async () => { a.setState({ screen: 'confirm', flow: 'receive', recvRail: 'ON-CHAIN' }); a.ocReceiveAddress(); await land(); return a.ocReceiveAddress(); };
  const first = await visit();
  ok(first === 'bc1qaddress1' && a.ocReceiveAddress() === first && n === 1, 'one visit to RECEIVE > ON-CHAIN: one address, the same on every redraw', first + ' ' + n);
  a.setState({ screen: 'home', flow: '' });
  const second = await visit();
  ok(second === 'bc1qaddress2' && n === 2, 'left and opened again: a new address, the first not shown again', second);
  a.setState({ recvRail: 'LIGHTNING' });
  a.setState({ recvRail: 'ON-CHAIN' });
  a.ocReceiveAddress(); await land();
  ok(a.ocReceiveAddress() === 'bc1qaddress3', 'another network and back: a new address', a.ocReceiveAddress());
  a.setState({ screen: 'amount' });
  a.setState({ screen: 'confirm' });
  a.ocReceiveAddress(); await land();
  ok(a.ocReceiveAddress() === 'bc1qaddress4', 'back to the amount and on again: a new address', a.ocReceiveAddress());
  // one being made when the screen is left is never shown: it lands with nobody looking, and the next visit makes another
  a.setState({ screen: 'home' });
  a.setState({ screen: 'confirm' });
  a.ocReceiveAddress();
  a.setState({ screen: 'home' });
  await land();
  ok(!a._ocAddr, 'an address that lands after the screen was left is not kept for the next visit', JSON.stringify(a._ocAddr));
  const next = await visit();
  ok(next === 'bc1qaddress6' && n === 6, 'and the next visit makes a new one', next + ' ' + n);
}

/* ---- 7. what RECEIVE > ON-CHAIN says ------------------------------------------ */

function note() {
  const m = new Function('return {' + method('ocReceiveNote() {') + '}')();
  const said = m.ocReceiveNote.call({ onchainAsk: () => ({ receive: { min: 10000, confirmations: 3 } }), group: String, state: {} });
  ok(/keeps working/i.test(said) && /less often/i.test(said), 'RECEIVE > ON-CHAIN says the address keeps working, checked less often as it ages', said);
  const bare = m.ocReceiveNote.call({ onchainAsk: () => ({ receive: { min: 0 } }), group: String, state: {} });
  ok(/keeps working/i.test(bare), 'and says it with no floor too', bare);
  // its key is random and on this phone only: the words cannot claim it elsewhere (ONC-H2)
  ok(/keeps working on this phone/i.test(said) && /on this phone/i.test(bare), 'and says it works on this phone, not anywhere the words go', said);
}

/* ---- 8. no room: nothing is asked of the mint --------------------------------- */

async function noRoom() {
  const P = page();
  const W = P.W;
  await W.connect(MINT, { remember: true });
  const have = await W.onchainAddress();
  const S = P.window.FoxyStore;
  const reserveOf = () => { const v = P.storage.getItem('foxy.store.reserve'); return v ? 'foxy.store.reserve'.length + v.length : 0; };
  const used = () => S.bytes() - reserveOf();
  const need = W._storeRoom.address;
  ok(need > W._storeRoom.small && need > W._storeRoom.melt, 'an address needs a small payment’s room and its own row on top', String(need));
  const told = [];
  W._onStorageFull = (r) => told.push(r);
  const rowsBefore = P.rows();
  // one byte short of room for the row and a payment: refused, the mint asked nothing, no key made, nothing dropped
  W._storeCap = used() + need - 1;
  const n0 = created.n;
  let err = null;
  try { await W.onchainAddress(); } catch (e) { err = e; }
  ok(!!(err && err.storageFull && err.unsent), 'with a row and one payment’s room not under the cap, the address is refused as store full', err && err.message);
  ok(!!(err && /storage/i.test(err.message) && /Clearing history/.test(err.message)), 'with the store-full words', err && err.message);
  ok(P.rows().length === rowsBefore.length && JSON.stringify(P.rows()) === JSON.stringify(rowsBefore), 'no key was made and no record was dropped', String(P.rows().length));
  ok(created.n === n0, 'the mint was asked for nothing', created.n + ' vs ' + n0);
  // the card is told on a timer (roomFor), which a loaded machine runs after more than twenty turns: wait for it, up to 3 s
  for (let i = 0; i < 300 && !told.length; i++) await new Promise((r) => setTimeout(r, 10));
  await settle(20);
  ok(told.length === 1, 'and the store-full card is told', String(told.length));
  // exactly enough: made
  W._storeCap = used() + need;
  const n1 = created.n;
  const made = await W.onchainAddress().then((x) => x, (e) => e);
  ok(!!(made && made.address), 'with exactly the room for the row and a payment, it is made', made && made.message);
  ok(created.n === n1 + 1, 'and the mint is asked once', created.n + ' vs ' + n1);
  ok(P.rows().length === rowsBefore.length + 1 && !!P.row(have.quote), 'the new record is added and the old one stays', String(P.rows().length));
  // a tiny cap: refused, old rows all stay
  W._storeCap = 1024;
  let e2 = null;
  try { await W.onchainAddress(); } catch (e) { e2 = e; }
  ok(!!(e2 && e2.storageFull), 'a nearly full store refuses it too', e2 && e2.message);
  ok(created.n === n1 + 1, 'and asks the mint nothing then either', String(created.n));
  ok(P.rows().length === rowsBefore.length + 1, 'and still drops nothing', String(P.rows().length));
  // the payment that the room was kept for still goes: a claim needs only a claim's room
  W._storeCap = used() + W._storeRoom.mint + 8192;
  P.mint().onchainCredit(have.quote, 12000);
  const got = await W.onchainClaim(have.quote).then((x) => x, (e) => e);
  ok(Number(got && got.sats !== undefined ? got.sats : got) === 12000, 'a payment to an address already made is still claimed in the room an address would not use', String(got && got.message || got));
  // the screen: refused once, not asked again at every redraw, asked again on the next visit
  const m = new Function('window', 'return {' + method('ocReceiveAddress() {') + ',\n' + method('syncOcAddr() {') + '}');
  let n = 0, toasts = 0;
  const WW = { mintUrl: MINT, reason: (x) => String((x && x.message) || x),
    onchainAddress: () => { n += 1; const x = new Error('full'); x.storageFull = true; return Promise.reject(x); } };
  const a = Object.assign(m({ FoxyWallet: WW }), {
    state: {}, onchainAsk: () => ({ receive: { min: 0 } }), onchainWatchLater() {}, toast() { toasts += 1; },
    setState(p) { Object.assign(this.state, p); this.syncOcAddr(); },
  });
  a.setState({ screen: 'confirm', flow: 'receive', recvRail: 'ON-CHAIN' });
  for (let i = 0; i < 5; i++) { a.ocReceiveAddress(); await settle(5); }
  ok(n === 1 && toasts === 1, 'the screen is refused once and says so once, however often it redraws', n + ' asks, ' + toasts + ' toasts');
  a.setState({ screen: 'home' });
  a.setState({ screen: 'confirm' });
  a.ocReceiveAddress(); await settle(5);
  ok(n === 2, 'and tries again on the next visit', String(n));
}

async function run() {
  for (const [name, fn] of [['late deposit', lateDeposit], ['pacing', pacing], ['bounded', bounded], ['store', store], ['hold', hold], ['screen once', screenOnce], ['note', note], ['no room', noRoom]]) {
    try { await fn(); } catch (e) { ok(false, name + ' ran to the end', (e && e.stack) || String(e)); }
  }
  console.log('\n' + (failed ? failed + ' of ' + (failed + passed) + ' old-address check(s) failed'
    : 'all ' + passed + ' old-address checks pass'));
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
