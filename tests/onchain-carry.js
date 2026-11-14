'use strict';
/* onchain-carry.js: on-chain addresses an older version made keep working on a phone that starts on the file.
 *
 *     node tests/onchain-carry.js
 *
 * A phone that starts on the native file over the previous version's store, which holds nothing that may be money,
 * gets that store's on-chain address records in its new file and nothing else of it (WebStore.carryOnchain,
 * StoreLaunch: tests in FoxyTests/StoreLaunchTests.swift and WebStoreTests.swift). Each record holds the random key a
 * claim on its address is signed with. This suite takes it from there, in the page:
 *
 *   - the watcher asks about the carried records as about any record, by their age, each at its own mint, one at a
 *     mint the new wallet has no list entry for included (16a-onchain.js `onchainDuePass`, `onchainClaimAway`);
 *   - a payment sent later to an old address is claimed in full, signed with the record's own key (the mint checks
 *     the signature here, NUT-20);
 *   - money claimed at a mint not on the list puts it on the list, shown and not chosen, as a visit does
 *     (`rememberMint`), so the money shows there;
 *   - records that may still be money come the same way (an address shown an hour before the move, one the mint
 *     said was paid more than it issued): a payment that arrives after the move is claimed, and so is what was owed.
 *
 * The real wallet in jsdom against the fake mint (tests/harness.js), the previous version played by a page on the
 * same phone, and the watcher's own methods lifted out of build/foxy-app.js. FOXY_WALLET_JS and FOXY_APP_JS point it
 * at other builds. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const HOME = 'https://m.test';
const OTHER = 'https://other.test';
const DAY = 86400000;
const KEY = 'foxy.cashu.onchain';
const APP = fs.readFileSync(process.env.FOXY_APP_JS || path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ': ' + detail));
  if (good) passed += 1; else failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 200); i++) await new Promise((r) => setImmediate(r)); };

/* ---- the app's watcher, lifted ------------------------------------------------- */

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

function watcher(ctx) {
  const timers = [];
  const setT = (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; };
  const clearT = (id) => { if (timers[id - 1]) timers[id - 1].live = false; };
  const methods = new Function('setTimeout', 'clearTimeout', 'window',
    'return {' + ['onchainWatch() {', 'onchainWatchLater(ms) {'].map(method).join(',\n') + '}')(setT, clearT, { FoxyWallet: ctx.W });
  const said = [];
  const app = Object.assign({
    timers, said, state: {},
    setState(p) { Object.assign(app.state, typeof p === 'function' ? p(app.state) : p); },
    refreshBalance() {},
    loadHistory() {},
    announcePayment(ev) { said.push(ev); },
    toast(m) { said.push({ toast: m }); },
    group(n) { return String(n); },
    ocTxidOf() { return ''; },
  }, methods);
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

/* ---- a page on the phone, with the mint checking every claim's signature ------------ */

/* NUT-20: a claim's signature, by the quote's key, over the message the spec names now (a tagged hash of the quote and
 * each output's amount and B_) or the one before it (the quote and every B_ run together), as a mint takes either. */
function signedByQuoteKey(w, pub, body) {
  if (!pub || typeof body.signature !== 'string') return false;
  const C = w.CashuTS;
  if (C.verifyMintQuoteSignature(pub, body.quote, body.outputs || [], body.signature)) return true;
  const be32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const h = crypto.createHash('sha256');
  h.update(Buffer.from('Cashu_MintQuoteSig_v1', 'utf8'));
  const q = Buffer.from(String(body.quote), 'utf8');
  h.update(be32(q.length)); h.update(q);
  for (const o of body.outputs || []) {
    const n = BigInt(o.amount);
    const hex = n === 0n ? '' : n.toString(16);
    const amt = Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex');
    h.update(be32(amt.length)); h.update(amt);
    const B = Buffer.from(String(o.B_), 'hex');
    h.update(be32(B.length)); h.update(B);
  }
  try { return !!C.schnorrVerifyDigest(body.signature, h.digest('hex'), pub); } catch (e) { return false; }
}

/* `shared`: the phone, the mint and what it was asked, one for every page on this phone. `storage`: what the page
 * opens onto. */
function page(shared, storage) {
  let ctx = null;
  ctx = loadReal({
    storage: storage || {},
    bridge: (w, m) => {
      const reply = (text, err) => setTimeout(() => w.FoxyWallet._scanResult(m.id, text, err), 0);
      if (m.action === 'mintRequest') {
        const url = new URL(String(m.url));
        const p = url.pathname;
        const body = m.body ? JSON.parse(m.body) : {};
        if (p.indexOf('/v1/mint/quote/onchain/') === 0) shared.asked.push(url.origin + ' ' + p.split('/').pop());
        // a claim the address's key does not sign is refused, as a mint with NUT-20 refuses it, before anything is issued
        if (p === '/v1/mint/onchain') {
          const good = signedByQuoteKey(w, shared.pubkeys[body.quote], body);
          shared.claims.push({ origin: url.origin, quote: body.quote, signed: good });
          if (!good) return reply('400\n' + JSON.stringify({ code: 20008, detail: 'Mint quote with pubkey but no valid signature provided.' }));
        }
        const answer = shared.mint.handle(m);
        // the mint's answer to a claim lost on the way back, once, when a test asks: issued at the mint, never seen here
        if (p === '/v1/mint/onchain' && shared.loseNext) {
          shared.loseNext = false;
          return reply('504\n{"detail":"the answer was lost on the way back"}');
        }
        // the key the address was made with, as the mint keeps it
        if (p === '/v1/mint/quote/onchain') {
          try { const q = JSON.parse(String(answer).replace(/^\d+\n/, '')); if (q && q.quote) shared.pubkeys[q.quote] = body.pubkey; } catch (e) {}
        }
        return reply(answer);
      }
      if (m.action === 'inboxAnswer') return reply('ok');
      const got = shared.phone.answer(w, m);
      if (!got) return reply(null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(r[0], r[1]));
    },
    before: (w) => {
      shared.phone.attach(w);
      if (!shared.mint) shared.mint = fakeMint(w, { p2pk: true, onchain: true });
      else if (shared.mint.rebind) shared.mint.rebind(w);
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.rows = () => JSON.parse(ctx.storage.getItem(KEY) || '[]');
  ctx.row = (q) => ctx.rows().filter((r) => r && r.quote === q)[0] || null;
  return ctx;
}

function sameMint(a, b) { return String(a || '').replace(/\/+$/, '') === String(b || '').replace(/\/+$/, ''); }

/* ---- 1. addresses the previous version made, carried, then paid ------------------ */

async function carried() {
  const shared = { phone: nativePhone({ words: PHONE_WORDS }), mint: null, asked: [], claims: [], pubkeys: {} };

  // the previous version: an address at a mint it visited, and one at its own mint, given out a month ago
  const old = page(shared);
  await old.W.connect(OTHER, { remember: true });
  const A = await old.W.onchainAddress();
  await old.W.connect(HOME, { remember: true });
  const B = await old.W.onchainAddress();
  const now = Date.now();
  old.storage.setItem(KEY, JSON.stringify(old.rows().map((r) => Object.assign({}, r,
    { at: now - 40 * DAY, checked: now - 8 * DAY, seenAt: now - 8 * DAY, paid: 0, issued: 0, seenIssued: 0 }))));
  const value = old.storage.getItem(KEY);
  ok(old.rows().every((r) => /^[0-9a-f]{64}$/.test(String(r.privkey))), 'the previous version kept a key in each record',
    JSON.stringify(old.rows().map((r) => r.privkey)));

  // the new file: the records as the old store held them (one store's list comes as it is), and nothing else
  const P = page(shared, { [KEY]: value });
  const opened = [];
  for (let i = 0; i < P.storage.length; i++) opened.push(P.storage.key(i));
  ok(P.storage.getItem(KEY) === value && opened.filter((k) => /onchain/.test(k)).length === 1,
    'the page opens on the carried records, as they were', JSON.stringify(opened));
  await P.W.connect(HOME, { remember: true });
  ok(!(P.W.mints() || []).some((u) => sameMint(u, OTHER)), 'the new wallet has no list entry for the other mint',
    JSON.stringify(P.W.mints()));
  ok(P.storage.getItem(KEY) === value, 'connecting leaves the records as they were carried', P.storage.getItem(KEY));

  const pass = P.W.onchainDuePass();
  const quotes = (l) => l.map((r) => r.quote);
  ok(quotes(pass.here).indexOf(B.quote) >= 0, 'the watcher asks about the carried address at this mint',
    JSON.stringify(quotes(pass.here)));
  ok(quotes(pass.away).indexOf(A.quote) >= 0, 'and about the one at a mint not on the list, at its own mint',
    JSON.stringify(quotes(pass.away)));

  // a month after they were given out, both are paid
  shared.mint.onchainCredit(A.quote, 30000);
  shared.mint.onchainCredit(B.quote, 15000);
  const app = watcher(P);
  const mark = shared.asked.length;
  await app.pass();
  const asked = shared.asked.slice(mark);
  ok(asked.indexOf(OTHER + ' ' + A.quote) >= 0 && asked.indexOf(HOME + ' ' + B.quote) >= 0,
    'one pass asks each mint about its own address', JSON.stringify(asked));
  const seenA = (shared.mint.handle({ url: OTHER + '/v1/mint/quote/onchain/' + A.quote, method: 'GET' }) || '');
  ok(/"amount_issued":30000/.test(seenA), 'the payment to the old address at the other mint is claimed in full', seenA.slice(0, 200));
  const seenB = (shared.mint.handle({ url: HOME + '/v1/mint/quote/onchain/' + B.quote, method: 'GET' }) || '');
  ok(/"amount_issued":15000/.test(seenB), 'and the one at this mint', seenB.slice(0, 200));
  ok(shared.claims.length >= 2 && shared.claims.every((c) => c.signed), 'every claim is signed with the carried key',
    JSON.stringify(shared.claims));
  const bal = (m) => (P.W.balances() || []).filter((b) => sameMint(b.mint, m) && b.unit === 'sat').reduce((n, b) => n + b.amount, 0);
  ok(bal(OTHER) === 30000 && bal(HOME) === 15000, 'the ecash is in the wallet, each at its mint',
    JSON.stringify(P.W.balances()));
  ok(app.said.some((e) => e && e.sats === 30000 && sameMint(e.awayAt, OTHER)), 'the payment at the other mint is announced as there',
    JSON.stringify(app.said));
  ok((P.W.mints() || []).some((u) => sameMint(u, OTHER)), 'money landed there: the other mint is on the list, so it shows',
    JSON.stringify(P.W.mints()));
  const listed = (P.W.mints() || []).map((u) => String(u).replace(/\/+$/, ''));
  ok(listed.length === new Set(listed).size, 'and every mint is on the list once, this one too', JSON.stringify(P.W.mints()));
  ok(!P.W.mintChosen(OTHER), 'and is not chosen: adding it as this phone\u2019s own still asks', String(P.W.mintChosen(OTHER)));
  ok(!!P.row(A.quote) && P.row(A.quote).privkey === JSON.parse(value).filter((r) => r.quote === A.quote)[0].privkey,
    'the record keeps its key after the claim', JSON.stringify(P.row(A.quote)));

  // a second payment to the old address weeks later: asked about again in its turn, and claimed
  shared.mint.onchainCredit(A.quote, 5000);
  P.storage.setItem(KEY, JSON.stringify(P.rows().map((r) => (r.quote === A.quote
    ? Object.assign({}, r, { checked: Date.now() - 8 * DAY, seenAt: Date.now() - 8 * DAY }) : r))));
  await app.pass();
  const again = (shared.mint.handle({ url: OTHER + '/v1/mint/quote/onchain/' + A.quote, method: 'GET' }) || '');
  ok(/"amount_issued":35000/.test(again) && bal(OTHER) === 35000, 'a second payment to it is claimed too', again.slice(0, 200));
  ok(shared.claims.every((c) => c.signed), 'signed with the same key', JSON.stringify(shared.claims));
}

/* ---- 1b. records that may still be money, carried, then paid ---------------------- */

/* A wallet emptied in the previous version just before the move: an address shown an hour before, and another the
 * mint already said was paid more than it issued, both with their keys. The new file holds them as the old store did;
 * the watcher asks about both on its next pass, claims what was owed, and claims the payment that arrives after. */
async function lately() {
  const shared = { phone: nativePhone({ words: PHONE_WORDS }), mint: null, asked: [], claims: [], pubkeys: {} };
  const old = page(shared);
  await old.W.connect(HOME, { remember: true });
  const A = await old.W.onchainAddress();
  const B = await old.W.onchainAddress();
  shared.mint.onchainCredit(B.quote, 8000);
  const now = Date.now();
  old.storage.setItem(KEY, JSON.stringify(old.rows().map((r) => Object.assign({}, r, r.quote === A.quote
    ? { at: now - 2 * DAY, shown: now - 3600000, checked: now - 20 * 60000, seenAt: now - 20 * 60000 }
    : { at: now - 20 * DAY, checked: now - 2 * DAY, seenAt: now - 2 * DAY, paid: 8000, issued: 0, seenIssued: 0 }))));
  const value = old.storage.getItem(KEY);
  ok(old.rows().every((r) => /^[0-9a-f]{64}$/.test(String(r.privkey))), 'each record shown lately or owed holds its key',
    JSON.stringify(old.rows().map((r) => r.privkey)));

  const P = page(shared, { [KEY]: value });
  await P.W.connect(HOME, { remember: true });
  ok(P.storage.getItem(KEY) === value, 'the page opens on them as the old store held them', P.storage.getItem(KEY));
  const due = P.W.onchainDuePass().here.map((r) => r.quote);
  ok(due.indexOf(A.quote) >= 0 && due.indexOf(B.quote) >= 0, 'the watcher asks about both on its next pass', JSON.stringify(due));

  // the payment to the address shown an hour before arrives after the move
  shared.mint.onchainCredit(A.quote, 21000);
  const app = watcher(P);
  await app.pass();
  const seen = (q) => (shared.mint.handle({ url: HOME + '/v1/mint/quote/onchain/' + q, method: 'GET' }) || '');
  ok(/"amount_issued":21000/.test(seen(A.quote)), 'the payment that arrived after the move is claimed in full', seen(A.quote).slice(0, 200));
  ok(/"amount_issued":8000/.test(seen(B.quote)), 'and what the mint owed before it', seen(B.quote).slice(0, 200));
  ok(shared.claims.length >= 2 && shared.claims.every((c) => c.signed), 'each claim signed with its carried key', JSON.stringify(shared.claims));
  const bal = (P.W.balances() || []).filter((b) => sameMint(b.mint, HOME) && b.unit === 'sat').reduce((n, b) => n + b.amount, 0);
  ok(bal === 29000, 'the ecash is in the wallet, once', JSON.stringify(P.W.balances()));
  await app.pass();
  const again = (P.W.balances() || []).filter((b) => sameMint(b.mint, HOME) && b.unit === 'sat').reduce((n, b) => n + b.amount, 0);
  ok(again === 29000, 'a second pass claims nothing twice', JSON.stringify(P.W.balances()));
  ok(P.rows().filter((r) => r && r.quote === A.quote).length === 1 && P.row(A.quote).privkey === JSON.parse(value).filter((r) => r.quote === A.quote)[0].privkey,
    'the record is kept once, with its key', JSON.stringify(P.rows()));
}

/* ---- 2. a record whose key did not come is not claimable ----------------------------- */

/* The checks above mean something only if a record whose key is not the address's cannot claim: one carried with its
 * key altered is never signed by the address's key (the library will not sign with it, and the mint here refuses
 * what is not signed), and nothing is issued for it. */
async function wrongKey() {
  const shared = { phone: nativePhone({ words: PHONE_WORDS }), mint: null, asked: [], claims: [], pubkeys: {} };
  const old = page(shared);
  await old.W.connect(HOME, { remember: true });
  const A = await old.W.onchainAddress();
  const now = Date.now();
  const rows = old.rows().map((r) => Object.assign({}, r, { at: now - 40 * DAY, checked: now - 8 * DAY, seenAt: now - 8 * DAY,
    privkey: (r.privkey.slice(0, 63) + (r.privkey.slice(63) === '1' ? '2' : '1')) }));
  const P = page(shared, { [KEY]: JSON.stringify(rows) });
  await P.W.connect(HOME, { remember: true });
  shared.mint.onchainCredit(A.quote, 20000);
  await watcher(P).pass();
  ok(shared.claims.every((c) => !c.signed), 'no claim signed by the address\u2019s key leaves with another key in the record',
    JSON.stringify(shared.claims));
  const seen = (shared.mint.handle({ url: HOME + '/v1/mint/quote/onchain/' + A.quote, method: 'GET' }) || '');
  ok(/"amount_issued":0\b/.test(seen) && !(await P.W.balanceSats()), 'and is refused: nothing is issued for it', seen.slice(0, 200));
}

/* ---- 3. a claim at a mint not on the list whose answer was lost -------------------- */

/* The mint issued, the answer never came: the next pass rebuilds the ecash from the counters the claim wrote down
 * (`restoreRanges`), and that money landing puts the mint on the list as a claim's does. */
async function lostAnswer() {
  const shared = { phone: nativePhone({ words: PHONE_WORDS }), mint: null, asked: [], claims: [], pubkeys: {}, loseNext: false };
  const old = page(shared);
  await old.W.connect(OTHER, { remember: true });
  const A = await old.W.onchainAddress();
  const now = Date.now();
  const value = JSON.stringify(old.rows().map((r) => Object.assign({}, r, { at: now - 40 * DAY, checked: now - 8 * DAY, seenAt: now - 8 * DAY })));
  const P = page(shared, { [KEY]: value });
  await P.W.connect(HOME, { remember: true });
  shared.mint.onchainCredit(A.quote, 25000);
  shared.loseNext = true;
  const app = watcher(P);
  await app.pass();
  const seen = (shared.mint.handle({ url: OTHER + '/v1/mint/quote/onchain/' + A.quote, method: 'GET' }) || '');
  ok(/"amount_issued":25000/.test(seen), 'the mint issued for the old address, and its answer was lost', seen.slice(0, 200));
  const bal = () => (P.W.balances() || []).filter((b) => sameMint(b.mint, OTHER) && b.unit === 'sat').reduce((n, b) => n + b.amount, 0);
  ok(bal() === 0 && !(P.W.mints() || []).some((u) => sameMint(u, OTHER)), 'nothing has landed here yet, and the list is as it was',
    bal() + ' ' + JSON.stringify(P.W.mints()));
  P.storage.setItem(KEY, JSON.stringify(P.rows().map((r) => Object.assign({}, r, { checked: Date.now() - 8 * DAY, seenAt: Date.now() - 8 * DAY }))));
  await app.pass();
  ok(bal() === 25000, 'the next pass rebuilds it in full from the counters the claim wrote down', JSON.stringify(P.W.balances()));
  ok((P.W.mints() || []).some((u) => sameMint(u, OTHER)) && !P.W.mintChosen(OTHER),
    'and the mint goes on the list, shown and not chosen', JSON.stringify(P.W.mints()));
}

async function run() {
  for (const [name, fn] of [['carried', carried], ['shown lately or owed', lately], ['wrong key', wrongKey], ['lost answer', lostAnswer]]) {
    try { await fn(); } catch (e) { ok(false, name + ' ran to the end', (e && e.stack) || String(e)); }
  }
  console.log('\n' + (failed ? failed + ' of ' + (failed + passed) + ' carried-address check(s) failed'
    : 'all ' + passed + ' carried-address checks pass'));
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
