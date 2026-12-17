'use strict';
const { storeSettled } = require('./page-store');   // a payment's answer leaves a commit later once the file is the truth
/* till-wallet.js — point of sale, the wallet's half (build/wallet/08d-till.js).
 *
 *     node tests/till-wallet.js
 *
 * A keeper makes a CASHIER CODE; a cashier joins the till by it, and every
 * payment the cashier takes is locked to the keeper's key, kept in an outbox
 * (never in the cashier's pile) and sent to the keeper over Nostr; the keeper
 * takes what arrives into its own wallet. Three pages on harness.js's fake
 * mints: a keeper, a cashier, and a payer. The phone's side of the till
 * (tillKeyMake, tillKeyDrop, tillInboxOpen, tillInboxClose) and the relays
 * (nostrSend) are stubbed here; what goes over a relay is caught and handed
 * to the keeper as the phone would hand it (`_tillArrived`).
 *
 * The cashier's books are not judged by the harness: its till rows are the
 * keeper's money (`forKeeper`) and the harness's sum does not know that yet.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks, tillSaleKey, tillSaleSecret } = require('./harness');
// a till sale's key, made three ways and held to one set of numbers (tests/fixtures/till-key-vectors-generate.js)
const VEC = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'till-key-vectors.json'), 'utf8'));

const MINT = 'https://m.test';
const HOME = 'https://home.test';
// a third mint, issuing dollars as well, for a till at several mints
const USDM = 'https://usd.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const PAYER_WORDS = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const URL0 = 'https://getfoxy.io/till#';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// waits until `fn` says yes, or `ms` have passed
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

const mints = {};
// the sale whose delivery was set aside (review 2026-11-20 M1): its key stays
let asideSale = '';
let relay = [];          // what went over Nostr: { target, body }
let relayDown = false;   // nostrSend refuses while true

function page(words) {
  const phone = nativePhone({ words });
  const said = { keyMake: [], keyDrop: [], open: [], since: [], close: 0, answers: [], mintCalls: [] };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        // any other host (x0.test …, for a till of eight) answered by a fake mint of its own, made the first time it is asked
        const host = new URL(url).host;
        const extra = /^x\d+\.test$/.test(host) ? (mints[host] || (mints[host] = fakeMint(w, { p2pk: true, fill: 13 + Number(host.slice(1, -5)), quoteFrom: 90000 }))) : null;
        const mint = extra || (url.indexOf('home.test') >= 0 ? mints.home : url.indexOf('usd.test') >= 0 ? mints.usd : mints.main);
        said.mintCalls.push(url);
        // a test's own answer for this request, before the fake mint's (`ctx.fate`)
        const f = ctx.fate ? ctx.fate(m) : null;
        if (f) return reply(w, m.id, f);
        return reply(w, m.id, mint.handle(m));
      }
      // the code's id is the message's own, as FoxyBridge+Till.swift reads it, and the answer goes to it
      if (m.action === 'tillKeyMake') {
        said.keyMake.push(String(m.id));
        const tail = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.split('').sort(() => Math.random() - 0.5).join('');
        return reply(w, m.id, /^[0-9a-f]{16}$/.test(String(m.id)) ? 'nprofile1' + tail + tail : null, /^[0-9a-f]{16}$/.test(String(m.id)) ? undefined : 'That is not a cashier code.');
      }
      if (m.action === 'tillKeyDrop') { said.keyDrop.push(String(m.id)); return reply(w, m.id, 'ok'); }
      if (m.action === 'tillInboxOpen') { said.open.push(m.ids); said.since.push(m.since); return reply(w, m.id, String((m.ids || []).length)); }
      if (m.action === 'tillInboxClose') { said.close += 1; return reply(w, m.id, 'ok'); }
      if (m.action === 'nostrSend') {
        if (relayDown) return reply(w, m.id, null, 'no relay answered');
        relay.push({ target: m.target, body: m.body });
        return reply(w, m.id, '2');
      }
      if (m.action === 'inboxAnswer') { said.answers.push({ answer: m.answer, status: m.status, text: m.text }); return reply(w, m.id, ''); }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mints.main) mints.main = fakeMint(w, { p2pk: true });
      if (!mints.home) mints.home = fakeMint(w, { p2pk: true, fill: 9, quoteFrom: 50000 });
      if (!mints.usd) mints.usd = fakeMint(w, { p2pk: true, fill: 11, quoteFrom: 70000, units: ['sat', 'usd'] });
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._tillRetryMs = 40;
  ctx.said = said;
  ctx.phone = phone;
  ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  return ctx;
}

// a token's proofs as plain JSON, as a payer's wallet would post them
function proofsOf(ctx, token) {
  const info = ctx.W.tokenInfo(token);
  return JSON.parse(JSON.stringify(info.proofs, (k, v) => (typeof v === 'bigint' ? Number(v)
    : (v && typeof v === 'object' && typeof v.toNumber === 'function' && !Array.isArray(v) ? v.toNumber() : v))));
}
const lockOf = (pr) => { try { return JSON.parse(pr.secret)[1].data; } catch (e) { return ''; } };
const bodyFor = (id, proofs, extra) => JSON.stringify(Object.assign({ id, mint: MINT, unit: 'sat', proofs }, extra || {}));
/* A sale of a code's own, as a cashier's request makes one: a fresh nonce and the key it moves the code's key to
 * (harness.js's arithmetic), for a delivery made by hand. */
const saleOf = (pass) => { const n = crypto.randomBytes(16).toString('hex'); return { n, key: tillSaleKey(pass.lock, n) }; };

async function run() {
  const K = page(PHONE_WORDS);
  const C = page(OTHER_WORDS);
  const P = page(PAYER_WORDS);
  noBooks(C, 'a cashier’s till rows are the keeper’s money (forKeeper)');

  await K.W.connect(MINT, { remember: true });
  await C.W.connect(HOME, { remember: true });
  await P.W.connect(MINT, { remember: true });
  ok((await K.W.primeLocks()) > 0, 'the keeper derived lock keys');
  ok((await P.W.primeLocks()) > 0, 'the payer derived lock keys of its own');
  await P.W.claim((await P.W.invoice(2000, '')).hash);
  ok(P.W.balanceSats() === 2000 || (await P.W.balanceSats()) === 2000, 'the payer holds 2,000 sats');

  /* ---- the keeper makes a cashier code --------------------------------- */
  const made = await K.W.tillPassMake();
  ok(typeof made.text === 'string' && made.text.indexOf(URL0) === 0, 'tillPassMake answers the code as https://getfoxy.io/till#…', made.text && made.text.slice(0, 40));
  ok(/^[0-9a-f]{16}$/.test(made.id), 'with a 16-hex id', made.id);
  const nowS = Math.floor(Date.now() / 1000);
  ok(Math.abs(made.exp - (nowS + 72 * 3600)) <= 5, 'and it ends 72 hours from now', String(made.exp - nowS));
  ok(K.said.keyMake.length === 1 && K.said.keyMake[0] === made.id, 'the phone was asked to make the code’s Nostr key, by the code’s id', JSON.stringify(K.said.keyMake));
  const pass = K.W.tillDecode(made.text);
  ok(!!pass && pass.v === 2 && pass.id === made.id && pass.mint === MINT && pass.unit === 'sat', 'the code decodes to its pass', JSON.stringify(pass));
  const rows = K.store('foxy.till.passes', []);
  ok(rows.length === 1 && rows[0].id === made.id && rows[0].lock === pass.lock && rows[0].lockId === 'till-' + made.id && rows[0].to === pass.to,
    'the pass row is kept with its lock, lock id and Nostr key', JSON.stringify(rows[0] || {}).slice(0, 120));
  const lockRows = K.store('foxy.req.lockkeys', {});
  ok(lockRows['till-' + made.id] && lockRows['till-' + made.id].pub === pass.lock && Number.isInteger(lockRows['till-' + made.id].i),
    'its lock is a seed-derived key on a row named till-<id>');
  ok(K.W.classify(made.text) === 'till', 'classify says till');
  ok(K.W.tillProblem(made.text) === '', 'tillProblem says nothing about a good code');
  ok(K.W.tillPasses().length === 1 && K.W.tillPasses()[0].text === made.text, 'tillPasses lists it, with its text');
  await wait(30);
  ok(K.said.open.length >= 1 && K.said.open[K.said.open.length - 1].indexOf(made.id) >= 0, 'and the phone is told to listen on it', JSON.stringify(K.said.open));
  ok(JSON.stringify(rows[0]).indexOf('privkey') < 0 && !/"key"/.test(JSON.stringify(rows[0])), 'no private key is in the page for it');

  /* ---- decoding: malformed codes are null, never a throw ----------------- */
  const enc = (o) => URL0 + Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const good = Object.assign({}, pass);
  ok(!!K.W.tillDecode(enc(good)), 'a pass built by hand from the same fields decodes');
  const bad = [
    Object.assign({}, good, { v: 3 }), Object.assign({}, good, { v: 1 }), Object.assign({}, good, { id: 'abc' }), Object.assign({}, good, { id: good.id.toUpperCase() }),
    Object.assign({}, good, { mint: 'http://m.test' }), Object.assign({}, good, { mint: 'ftp://x' }), Object.assign({}, good, { unit: 'eur' }),
    Object.assign({}, good, { lock: '04' + good.lock.slice(2) }), Object.assign({}, good, { lock: good.lock.slice(0, 60) }),
    Object.assign({}, good, { to: 'npub1' + 'q'.repeat(50) }), Object.assign({}, good, { to: 'nprofile1BAD' }),
    Object.assign({}, good, { exp: nowS - 1 }), Object.assign({}, good, { exp: nowS + 30 * 24 * 3600 }), Object.assign({}, good, { exp: String(good.exp) }),
    Object.assign({}, good, { exp: good.exp + 0.5 }), [], null, 'text', 7,
  ];
  ok(bad.every((b) => K.W.tillDecode(enc(b)) === null), 'each hand-broken pass decodes to null', bad.map((b) => !!K.W.tillDecode(enc(b))).join(','));
  ok(/expired/.test(K.W.tillProblem(enc(Object.assign({}, good, { exp: nowS - 60 })))), 'an ended code is said to have expired');
  // a code of version 1 locked every sale to its one key: refused in words a cashier can act on
  ok(/older Foxy\. Ask the keeper for a new one/.test(K.W.tillProblem(enc(Object.assign({}, good, { v: 1 })))), 'a code of the version before is refused: from an older Foxy, ask the keeper for a new one',
    K.W.tillProblem(enc(Object.assign({}, good, { v: 1 }))));
  ok(/newer Foxy/.test(K.W.tillProblem(enc(Object.assign({}, good, { v: 3 })))), 'and one of a version after is from a newer Foxy');
  let joinOld = '';
  try { await C.W.tillJoin(enc(Object.assign({}, good, { v: 1 }))); } catch (e) { joinOld = e.message; }
  ok(/older Foxy/.test(joinOld) && C.W.tillCashier() === null, 'a cashier is refused a code of the version before, and works no till', joinOld);

  /* ---- a sale's key, three ways: the page, harness.js's BigInt and the fixture (FoxyTests/TillSaleKeyTests.swift
   * holds libsecp256k1 and P2PK.swift to the same fixture) ---- */
  const vOk = VEC.cases.map((c) => {
    const page = K.W._tillSaleKey(c.L, c.n);
    return page.pub === c.K && page.t === c.t && tillSaleKey(c.L, c.n) === c.K && tillSaleSecret(c.l, c.L, c.n) === c.k
      && K.W._lockPubOf(c.k) === c.K;
  });
  ok(VEC.cases.length >= 4 && vOk.every(Boolean) && VEC.cases.some((c) => c.L.startsWith('02')) && VEC.cases.some((c) => c.L.startsWith('03')),
    'the page’s sale key and move, the harness’s and the fixture’s agree, and l + t is the key K, for L of either parity', JSON.stringify(vOk));
  ok(VEC.cases[0].L === pass.lock, 'the fixture’s first L is this phone’s first lock key, the one its first code carries', pass.lock.slice(0, 12));
  const vBad = ['', 'zz', '00'.repeat(15), '00'.repeat(17)].every((n) => { try { K.W._tillSaleKey(pass.lock, n); return false; } catch (e) { return true; } });
  ok(vBad, 'a nonce that is not 16 bytes of hex makes no key');
  ok(K.W.tillDecode(made.text + 'A'.repeat(2100)) === null, 'a code longer than 2,048 characters is null');
  ok(K.W.tillDecode('till:' + made.text.slice(URL0.length)) === null && K.W.tillDecode(made.text.replace('https://', 'http://')) === null,
    'only the https://getfoxy.io/till# form is read');
  let threw = 0, nonNull = 0;
  const rnd = (n) => { let s = ''; const cs = 'abcdefABCDEF0123456789-_+/=#{}":,'; for (let i = 0; i < n; i++) s += cs[Math.floor(Math.random() * cs.length)]; return s; };
  for (let i = 0; i < 400; i++) {
    let t;
    const k = i % 4;
    if (k === 0) t = URL0 + rnd(Math.floor(Math.random() * 300));
    else if (k === 1) { const cut = made.text.slice(0, URL0.length + Math.floor(Math.random() * (made.text.length - URL0.length))); t = cut; }
    else if (k === 2) { const a = made.text.split(''); const at = URL0.length + Math.floor(Math.random() * (a.length - URL0.length)); a[at] = rnd(1); t = a.join(''); }
    else {
      const o = Object.assign({}, good);
      const f = ['v', 'id', 'mint', 'unit', 'lock', 'to', 'exp'][i % 7];
      o[f] = [null, 0, -1, '', 'x', [], {}, true, 1e308, 'https://', good.lock + 'a'][Math.floor(Math.random() * 11)];
      t = enc(o);
    }
    try { const d = K.W.tillDecode(t); if (d && t !== made.text) nonNull += (k === 2 ? 0 : 1); } catch (e) { threw += 1; }
    try { K.W.tillProblem(t); K.W.classify(t); } catch (e) { threw += 1; }
  }
  ok(threw === 0, 'four hundred malformed codes: nothing throws', String(threw));
  ok(nonNull === 0, 'and none of the truncated or field-broken ones decodes', String(nonNull));
  ok(K.W.classify('cashuA' + 'x'.repeat(30)) === 'token' && K.W.classify('lnbc10n1' + 'q'.repeat(30)) === 'invoice', 'classify still names tokens and invoices');

  /* ---- the cashier joins ----------------------------------------------- */
  ok(C.W.tillCashier() === null, 'a phone not in a till has no cashier row');
  let joinBad = '';
  try { await C.W.tillJoin(Object.assign({}, pass, { exp: nowS - 5 })); } catch (e) { joinBad = e.message; }
  ok(/expired/.test(joinBad), 'an ended pass is refused at join', joinBad);
  const joined = await C.W.tillJoin(pass);
  ok(joined && joined.pass.id === pass.id && joined.since > 0, 'tillJoin answers the till');
  ok(C.W.mintUrl === MINT, 'and the cashier is at the code’s mint', C.W.mintUrl);
  ok((C.store('foxy.till.home', {}) || {}).mint === HOME, 'the mint it banks at is kept', JSON.stringify(C.store('foxy.till.home', null)));
  ok(String(C.store('foxy.cashu.mint', '')) === HOME, 'and stays the mint on file, so a relaunch is home', String(C.store('foxy.cashu.mint', '')));
  ok(C.W.tillCashier() && C.W.tillCashier().pass.lock === pass.lock, 'tillCashier answers the pass');
  const again = await C.W.tillJoin(made.text);
  ok(again.since === joined.since && (C.store('foxy.till.home', {}) || {}).mint === HOME, 'joining again by the text keeps the start and the home');

  /* ---- a till request ---------------------------------------------------- */
  const poolBefore = JSON.stringify(C.store('foxy.req.lockpool', []));
  const keysBefore = JSON.stringify(C.store('foxy.req.lockkeys', {}));
  const reqText = C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock, purpose: 'till' });
  const req = C.W.decodeRequest(reqText) || {};
  const open = C.store('foxy.req.open', {})[req.id] || {};
  ok(!!reqText && /^[0-9a-f]{32}$/.test(String(open.tillNonce)) && req.lockTo === tillSaleKey(pass.lock, open.tillNonce) && req.lockTo !== pass.lock,
    'a till request is locked to a key of its own: the code’s key moved by the request’s nonce, never the code’s key', String(req.lockTo));
  ok(open.purpose === 'till' && open.tillLock === req.lockTo && open.tillPass === pass.id && open.tillTo === pass.to, 'and is open with purpose till, its key and where to send', JSON.stringify(open));
  ok(reqText.indexOf(open.tillNonce) < 0 && JSON.stringify(req).indexOf(pass.lock) < 0, 'the request names neither the nonce nor the code’s key');
  ok(JSON.stringify(C.store('foxy.req.lockpool', [])) === poolBefore && JSON.stringify(C.store('foxy.req.lockkeys', {})) === keysBefore,
    'no key of the cashier’s is taken or filed for it');
  ok(C.W.paymentRequest(21, { unit: 'sat', lockPub: '02' + 'ab'.repeat(32) }) === '', 'a request with any other key is not made');
  ok(C.W.paymentRequest(21, { unit: 'usd', lockPub: pass.lock }) === '', 'nor one in the other unit');

  const paidSaid = [];
  C.W.onRequestPaid((x) => paidSaid.push(x));
  const pileBefore = await C.W.balanceSats();
  const send21 = await P.W.sendToken(21, { unit: 'sat', lockTo: req.lockTo });
  const proofs21 = proofsOf(P, send21.token);
  ok(proofs21.every((pr) => lockOf(pr) === req.lockTo), 'the payer’s ecash is locked to the request’s key');
  relay = [];
  await C.W._requestPaid(bodyFor(req.id, proofs21), 'a1', ''); await storeSettled(C);
  const ans1 = C.said.answers.find((a) => a.answer === 'a1') || {};
  ok(ans1.status === 200, 'an exact locked payment is answered 200', JSON.stringify(ans1));
  ok(paidSaid.some((x) => x.stage === 'paid' && x.amount === 21 && x.purpose === 'till'), 'and the screen is told paid, 21', JSON.stringify(paidSaid.map((x) => x.stage)));
  ok((await C.W.balanceSats()) === pileBefore, 'nothing went into the cashier’s pile');
  let out = C.store('foxy.till.outbox', []);
  ok(out.length === 1 && out[0].amount === 21 && out[0].passId === pass.id && out[0].to === pass.to && out[0].proofs.length === proofs21.length,
    'one outbox row, 21, for the keeper', JSON.stringify(out.map((r) => [r.amount, r.passId])));
  let hist = C.store('foxy.till.session', []);
  const row1 = hist.find((e) => e.hash === 'till-' + req.id) || {};
  ok(row1.dir === 'in' && row1.sats === 21 && row1.till === true && row1.who === 'cashier' && row1.forKeeper === true && !C.store('foxy.cashu.log', []).some((e) => e.hash === 'till-' + req.id),
    'one session row: in, 21, till, cashier, the keeper’s (never in foxy.cashu.log)', JSON.stringify(row1));
  ok(!(req.id in C.store('foxy.req.open', {})), 'and the request is closed');
  await wait(60);
  out = C.store('foxy.till.outbox', []);
  ok(relay.length === 1 && relay[0].target === pass.to, 'it went to the keeper’s Nostr key at once', JSON.stringify(relay.map((r) => r.target.slice(0, 12))));
  const sent1 = relay[0] ? JSON.parse(relay[0].body) : {};
  ok(sent1.id === 'till:' + pass.id + ':1' && sent1.mint === MINT && sent1.unit === 'sat' && sent1.memo === 'till' && sent1.proofs.length === proofs21.length,
    'as a NUT-18 payment named till:<id>:<n>', JSON.stringify({ id: sent1.id, mint: sent1.mint }));
  ok(sent1.n === open.tillNonce, 'naming the request’s nonce, for the keeper to find its key by', String(sent1.n));
  ok(out[0] && out[0].sentAt > 0, 'the row is marked sent');
  hist = C.store('foxy.till.session', []);
  ok((hist.find((e) => e.hash === 'till-' + req.id) || {}).tillSent === true, 'and its session row says sent');

  // the same payment again, to a new request
  const req2 = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  ok(req2.lockTo && req2.lockTo !== req.lockTo, 'the next request has a key of its own');
  await C.W._requestPaid(bodyFor(req2.id, proofs21), 'a2', ''); await storeSettled(C);
  const ans2 = C.said.answers.find((a) => a.answer === 'a2') || {};
  ok(ans2.status === 422 && /locked to another payment/.test(ans2.text) && C.store('foxy.till.outbox', []).length === 1,
    'the same ecash at another request is refused: it is locked to the first request’s key', JSON.stringify(ans2));

  // refusals, each with nothing kept
  const outN = () => C.store('foxy.till.outbox', []).length;
  const n0 = outN();
  const plain = await P.W.sendToken(21, { unit: 'sat' });
  const req3 = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  await C.W._requestPaid(bodyFor(req3.id, proofsOf(P, plain.token)), 'a3', ''); await storeSettled(C);
  const ans3 = C.said.answers.find((a) => a.answer === 'a3') || {};
  ok(ans3.status === 422 && /not locked to the keeper/.test(ans3.text), 'unlocked ecash is refused', JSON.stringify(ans3));
  ok(paidSaid.some((x) => x.stage === 'failed' && x.id === req3.id && /not locked/.test(x.refused || '')), 'and the screen is told it failed');

  const own = P.W.decodeRequest(P.W.paymentRequest(21, { purpose: 'receive' })) || {};
  ok(!!own.lockTo && own.lockTo !== pass.lock, 'the payer has a key of its own');
  const elsewhere = await P.W.sendToken(21, { unit: 'sat', lockTo: own.lockTo });
  await C.W._requestPaid(bodyFor(req3.id, proofsOf(P, elsewhere.token)), 'a4', ''); await storeSettled(C);
  const ans4 = C.said.answers.find((a) => a.answer === 'a4') || {};
  ok(ans4.status === 422 && /locked to another payment/.test(ans4.text), 'ecash locked to another key is refused', JSON.stringify(ans4));
  // and ecash locked to the code's own key, which no request carries: the one thing a payer could hand to two tills
  const atRoot = await P.W.sendToken(21, { unit: 'sat', lockTo: pass.lock });
  await C.W._requestPaid(bodyFor(req3.id, proofsOf(P, atRoot.token)), 'a4r', ''); await storeSettled(C);
  const ans4r = C.said.answers.find((a) => a.answer === 'a4r') || {};
  ok(ans4r.status === 422 && /locked to another payment/.test(ans4r.text), 'ecash locked to the code’s own key is refused at a request', JSON.stringify(ans4r));

  const send25 = await P.W.sendToken(25, { unit: 'sat' });
  const p25 = proofsOf(P, send25.token);
  await C.W._requestPaid(bodyFor(req3.id, p25), 'a5', ''); await storeSettled(C);
  const ans5 = C.said.answers.find((a) => a.answer === 'a5') || {};
  ok(ans5.status === 422 && /cannot give change/.test(ans5.text), 'a plain over-payment the payer did not mark is refused, still the payer’s', JSON.stringify(ans5));

  C.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
  const send21b = await P.W.sendToken(21, { unit: 'sat', lockTo: req3.lockTo });
  const p21b = proofsOf(P, send21b.token);
  await C.W._requestPaid(bodyFor(req3.id, p21b), 'a6', ''); await storeSettled(C);
  const ans6 = C.said.answers.find((a) => a.answer === 'a6') || {};
  ok(ans6.status === 422 && /needs a connection/.test(ans6.text), 'with no route, a till takes nothing', JSON.stringify(ans6));
  C.W._privacy({ tor: 'up', progress: 100, everUp: true });

  // spent: the keeper, which holds the key, takes it in first (delivered by hand, naming the request's nonce)
  const send21c = await P.W.sendToken(21, { unit: 'sat', lockTo: req3.lockTo });
  const n3 = (C.store('foxy.req.open', {})[req3.id] || {}).tillNonce;
  ok((await K.W._tillArrived(pass.id, bodyFor('till:' + pass.id + ':h', proofsOf(P, send21c.token), { n: n3 }))) === 'taken', '(set-up) the keeper takes it in first');
  ok(!!K.store('foxy.req.lockkeys', {})['till-' + pass.id], 'a payment to a sale of a code’s, taken in, leaves the code’s lock row');
  await C.W._requestPaid(bodyFor(req3.id, proofsOf(P, send21c.token)), 'a7', ''); await storeSettled(C);
  const ans7 = C.said.answers.find((a) => a.answer === 'a7') || {};
  ok(ans7.status === 409 && /spent/.test(ans7.text), 'ecash already spent is refused, as not confirmed (409)', JSON.stringify(ans7));
  ok(outN() === n0, 'none of those refusals put anything in the outbox', outN() + ' vs ' + n0);

  /* Over, unmarked, and locked to the keeper: a refusal would strand it (the payer cannot spend it back), so it is taken
   * whole into the outbox, its row saying what came, as the keeper's own till takes one at another mint (below). */
  const reqOver = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  const lock25 = proofsOf(P, (await P.W.sendToken(25, { unit: 'sat', lockTo: reqOver.lockTo })).token);
  await C.W._requestPaid(bodyFor(reqOver.id, lock25), 'a5l', ''); await storeSettled(C);
  const ans5l = C.said.answers.find((a) => a.answer === 'a5l') || {};
  const rowOverC = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + reqOver.id) || {};
  ok(ans5l.status === 200 && rowOverC.amount === 25 && outN() === n0 + 1,
    'a locked over-payment is taken whole for the keeper, the outbox row saying 25, never refused and stranded', JSON.stringify([ans5l, rowOverC.amount]));

  // the over-payment, marked: taken, no change
  const p25m = proofsOf(P, (await P.W.sendToken(25, { unit: 'sat', lockTo: req3.lockTo })).token);
  await C.W._requestPaid(bodyFor(req3.id, p25m, { overpaid: true }), 'a8', ''); await storeSettled(C);
  const ans8 = C.said.answers.find((a) => a.answer === 'a8') || {};
  ok(ans8.status === 200 && outN() === n0 + 2, 'an over-payment the payer marked is taken, whole', JSON.stringify(ans8));
  await wait(60);

  /* ---- delivery: sent only on success, tried again ------------------------ */
  relayDown = true;
  const req4 = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  const p21d = proofsOf(P, (await P.W.sendToken(21, { unit: 'sat', lockTo: req4.lockTo })).token);
  await C.W._requestPaid(bodyFor(req4.id, p21d), 'a9', ''); await storeSettled(C);
  await wait(30);
  let row4 = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + req4.id) || {};
  ok(row4.amount === 21 && !row4.sentAt && Number(row4.tries) >= 1, 'a send no relay took is not marked sent, and counts a try', JSON.stringify({ s: row4.sentAt, t: row4.tries }));
  ok((C.store('foxy.till.session', []).find((e) => e.hash === 'till-' + req4.id) || {}).tillSent === false, 'its session row still says not sent');
  await wait(120);
  row4 = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + req4.id) || {};
  ok(Number(row4.tries) >= 2, 'and it is tried again by itself', String(row4.tries));
  relayDown = false;
  await wait(150);
  row4 = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + req4.id) || {};
  ok(row4.sentAt > 0, 'once a relay answers it is sent');
  const relayed = relay.length;
  await wait(150);
  ok(relay.length === relayed, 'and with nothing left to send nothing more is sent (no poller left running)', relay.length + ' vs ' + relayed);

  /* ---- a till invoice ---------------------------------------------------- */
  let invBad = '';
  try { await C.W.invoice(13, '', { unit: 'sat', lockPub: '03' + 'cd'.repeat(32) }); } catch (e) { invBad = e.message; }
  ok(/not the till/.test(invBad), 'an invoice locked to any other key is refused', invBad);
  const pileB = await C.W.balanceSats();
  const outB = outN();
  const inv = await C.W.invoice(13, '', { unit: 'sat', lockPub: pass.lock });
  const qrec = (C.store('foxy.cashu.quotes', []).find((q) => q.quote === inv.hash) || {});
  ok(/^[0-9a-f]{32}$/.test(String(qrec.tillNonce)) && qrec.lockPub === tillSaleKey(pass.lock, qrec.tillNonce) && qrec.till === true && qrec.tillTo === pass.to && qrec.tillPass === pass.id,
    'the invoice’s record names a key of its own, the code’s key moved by its nonce', JSON.stringify(qrec).slice(0, 160));
  const got13 = await C.W.claim(inv.hash);
  ok(got13 === 13, 'claimed, it resolves the amount', String(got13));
  ok((await C.W.balanceSats()) === pileB, 'and nothing is in the cashier’s pile');
  const row13 = C.store('foxy.till.outbox', []).find((r) => r.hash === inv.hash) || {};
  ok(outN() === outB + 1 && row13.amount === 13, 'one outbox row, 13');
  ok((row13.proofs || []).length > 0 && row13.proofs.every((pr) => lockOf(pr) === qrec.lockPub) && row13.nonce === qrec.tillNonce,
    'every piece minted is locked to the invoice’s key, and its outbox row keeps the nonce');
  const h13 = C.store('foxy.till.session', []).filter((e) => e.hash === inv.hash);
  ok(h13.length === 1 && h13[0].till === true && h13[0].forKeeper === true && h13[0].sats === 13, 'one session row, the keeper’s', JSON.stringify(h13));
  ok(!C.store('foxy.cashu.quotes', []).some((q) => q.quote === inv.hash), 'and the quote’s record is gone');
  const again13 = await C.W.claim(inv.hash);
  ok(again13 === 13 && outN() === outB + 1, 'a claim a moment later is told it landed, and adds nothing');

  // a claim whose answer is lost: the outputs were on the record first, and are rebuilt
  const inv2 = await C.W.invoice(8, '', { unit: 'sat', lockPub: pass.lock });
  mints.main.dropAnswerOf('mint');
  let lost = '';
  try { await C.W.claim(inv2.hash); } catch (e) { lost = e.message || String(e); }
  const rec2 = C.store('foxy.cashu.quotes', []).find((q) => q.quote === inv2.hash) || {};
  ok(!!lost && Array.isArray(rec2.tillLocked) && rec2.tillLocked.length > 0, 'a lost answer leaves its locked outputs on the record', lost.slice(0, 60));
  const got8 = await C.W.claim(inv2.hash);
  const row8 = C.store('foxy.till.outbox', []).find((r) => r.hash === inv2.hash) || {};
  ok(got8 === 8 && row8.amount === 8 && row8.proofs.every((pr) => lockOf(pr) === rec2.lockPub) && rec2.lockPub !== qrec.lockPub,
    'and the next claim rebuilds them for the keeper, locked to that invoice’s own key', String(got8));
  await wait(60);

  /* POS-H1 part 3 (red team 2026-11-22): a claim whose ecash comes back unlocked. It threw and was asked about on every
   * connection for good, the keeper never getting it; the cashier holds its secrets, so it is swapped at the mint into
   * ecash locked to the sale's key and sent as any other. Here the claim's outputs are made plain once (one-shot), as
   * a library that dropped the lock would make them. */
  const plainOnce = () => {
    const OD = C.window.CashuTS.OutputData;
    const real = { many: OD.createP2PKData, one: OD.createSingleP2PKData };
    const back = () => { OD.createP2PKData = real.many; OD.createSingleP2PKData = real.one; };
    OD.createP2PKData = function (p2pk, amount, keyset, split) { back(); return OD.createRandomData(amount, keyset, split); };
    OD.createSingleP2PKData = function (p2pk, amount, keysetId) { back(); return OD.createSingleRandomData(amount, keysetId); };
  };
  const inv3 = await C.W.invoice(11, '', { unit: 'sat', lockPub: pass.lock });
  const rec3 = C.store('foxy.cashu.quotes', []).find((q) => q.quote === inv3.hash) || {};
  plainOnce();
  const gotU11 = await C.W.claim(inv3.hash).then((n) => n, (e) => 'refused: ' + (e.message || e));
  const row11 = C.store('foxy.till.outbox', []).find((r) => r.hash === inv3.hash) || {};
  ok(gotU11 === 11 && row11.amount === 11 && (row11.proofs || []).length > 0 && row11.proofs.every((pr) => lockOf(pr) === rec3.lockPub)
     && !C.store('foxy.cashu.quotes', []).some((q) => q.quote === inv3.hash),
    'POS-H1 an invoice’s ecash that came back unlocked is locked to the sale’s key and goes to the outbox', JSON.stringify([gotU11, row11.amount]));
  // and the swap that locks it, its answer lost: rebuilt from the outputs written on the record first
  const inv4 = await C.W.invoice(6, '', { unit: 'sat', lockPub: pass.lock });
  const rec4 = C.store('foxy.cashu.quotes', []).find((q) => q.quote === inv4.hash) || {};
  plainOnce();
  let swapLost = false;
  C.fate = (m) => {
    if (swapLost || String(m.url || '').indexOf('/v1/swap') < 0) return null;
    swapLost = true;
    mints.main.handle(m);
    return '504\n{"detail":"the answer was lost on the way back"}';
  };
  const lost4 = await C.W.claim(inv4.hash).then(() => '', (e) => e.message || String(e));
  C.fate = null;
  const keptR = C.store('foxy.cashu.quotes', []).find((q) => q.quote === inv4.hash) || {};
  ok(swapLost && !!lost4 && Array.isArray(keptR.tillRelocked) && keptR.tillRelocked.length > 0,
    'POS-H1 a lost answer to the locking swap leaves its outputs on the record', lost4.slice(0, 80));
  const got6 = await C.W.claim(inv4.hash).then((n) => n, (e) => 'refused: ' + (e.message || e));
  const row6 = C.store('foxy.till.outbox', []).find((r) => r.hash === inv4.hash) || {};
  ok(got6 === 6 && row6.amount === 6 && row6.proofs.every((pr) => lockOf(pr) === rec4.lockPub),
    'POS-H1 and the next claim rebuilds the locked ecash for the keeper', String(got6));
  await wait(60);

  /* M2 (review 2026-11-23): a request that reaches the mint late. The first try's request is held on the way (the phone
   * hears nothing, the mint has not seen it); the next try finds nothing signed and asks again with new outputs; then
   * the first request lands and is the one signed, and the second is refused. The first try's outputs were written over
   * by the second's, and the sale reached no one. Every try's outputs are kept, and recovery asks for each. */
  const lateRace = async (path, amount, plain) => {
    const inv = await C.W.invoice(amount, '', { unit: 'sat', lockPub: pass.lock });
    const rec = C.store('foxy.cashu.quotes', []).find((q) => q.quote === inv.hash) || {};
    let held = null, tries = 0;
    C.fate = (m) => {
      if (String(m.url || '').indexOf(path) < 0) return null;
      tries += 1;
      if (tries === 1) { held = m; return '504\n{"detail":"no answer"}'; }
      if (tries === 2 && held) mints.main.handle(held);
      return null;
    };
    if (plain) plainOnce();
    const a1 = await C.W.claim(inv.hash).then(() => '', (e) => e.message || String(e));
    const a2 = await C.W.claim(inv.hash).then(() => '', (e) => e.message || String(e));
    C.fate = null;
    const a3 = await C.W.claim(inv.hash).then((n) => n, (e) => 'refused: ' + (e.message || e));
    const row = C.store('foxy.till.outbox', []).find((r) => r.hash === inv.hash) || {};
    return { a1, a2, a3, tries, row, rec };
  };
  const raceC = await lateRace('/v1/mint/bolt11', 7, false);
  ok(raceC.tries >= 2 && !!raceC.a1 && !!raceC.a2 && raceC.a3 === 7 && raceC.row.amount === 7 && (raceC.row.proofs || []).every((pr) => lockOf(pr) === raceC.rec.lockPub),
    'M2 a claim asked again whose first request the mint signed late: the first try’s outputs are rebuilt for the keeper', JSON.stringify([raceC.a1.slice(0, 40), raceC.a2.slice(0, 40), raceC.a3, raceC.tries]));
  await wait(60);
  const raceS = await lateRace('/v1/swap', 9, true);
  ok(raceS.tries >= 2 && !!raceS.a1 && !!raceS.a2 && raceS.a3 === 9 && raceS.row.amount === 9 && (raceS.row.proofs || []).every((pr) => lockOf(pr) === raceS.rec.lockPub),
    'M2 a locking swap asked again whose first request the mint signed late: the first swap’s locked ecash is rebuilt for the keeper', JSON.stringify([raceS.a1.slice(0, 40), raceS.a2.slice(0, 40), raceS.a3, raceS.tries]));
  await wait(60);

  /* ---- a token scanned at the till ---------------------------------------- */
  const scanRoot = await P.W.sendToken(9, { unit: 'sat', lockTo: pass.lock });
  const rootNo = await C.W.tillTakeToken(scanRoot.token).then(() => 'taken', (e) => e.message);
  ok(/locked to the till’s code/.test(rootNo), 'a token locked to the code’s own key is refused at the till', rootNo);
  const reqS = C.W.decodeRequest(C.W.paymentRequest(9, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
  const nS = (C.store('foxy.req.open', {})[reqS.id] || {}).tillNonce;
  const scan = await P.W.sendToken(9, { unit: 'sat', lockTo: reqS.lockTo });
  const took = await C.W.tillTakeToken(scan.token);
  ok(took && took.till === true && took.amount === 9, 'a token locked to an open request’s key, scanned at the till, is taken for the keeper', JSON.stringify(took));
  const scanRow = C.store('foxy.till.outbox', []).find((r) => r.hash === took.hash) || {};
  ok(scanRow.nonce === nS && !(reqS.id in C.store('foxy.req.open', {})), 'into the outbox with that request’s nonce, and the request is closed', JSON.stringify({ n: scanRow.nonce }));
  let scanTwice = '';
  try { await C.W.tillTakeToken(scan.token); } catch (e) { scanTwice = e.message; }
  ok(/already/.test(scanTwice), 'and not twice', scanTwice);
  const scanPlain = await P.W.sendToken(5, { unit: 'sat' });
  let scanNo = '';
  try { await C.W.tillTakeToken(scanPlain.token); } catch (e) { scanNo = e.message; }
  ok(/not locked to the keeper/.test(scanNo), 'an unlocked token is refused at the till', scanNo);
  ok((await C.W.balanceSats()) === pileB, 'still nothing in the cashier’s pile');
  await wait(60);

  /* ---- the keeper takes what arrives ---------------------------------------- */
  const kBefore = await K.W.balanceSats();
  const first = relay.find((r) => JSON.parse(r.body).id === 'till:' + pass.id + ':1');
  /* PERF-APP-12: each piece that arrives has its DLEQ checked once, not once for `invalid` and again for `mintSigned`. */
  const ctOrig = K.window.CashuTS, ctCopy = {}, dleqAsked = {};
  for (const k of Object.keys(ctOrig)) ctCopy[k] = ctOrig[k];
  ctCopy.hasValidDleq = function (pr) { if (pr && pr.secret) dleqAsked[pr.secret] = (dleqAsked[pr.secret] || 0) + 1; return ctOrig.hasValidDleq.apply(this, arguments); };
  K.window.CashuTS = ctCopy;
  const t1 = await K.W._tillArrived(pass.id, first.body);
  K.window.CashuTS = ctOrig;
  const firstSecrets = JSON.parse(first.body).proofs.map((pr) => pr.secret);
  ok(firstSecrets.length > 0 && firstSecrets.every((sec) => dleqAsked[sec] === 1), 'each piece of a delivery has its DLEQ checked once (PERF-APP-12)',
    JSON.stringify(firstSecrets.map((sec) => dleqAsked[sec] || 0)));
  ok(t1 === 'taken', 'the keeper takes a delivery', t1);
  ok((await K.W.balanceSats()) === kBefore + 21, 'into its own pile', (await K.W.balanceSats()) + ' vs ' + kBefore);
  const kRow = K.store('foxy.cashu.log', []).find((e) => e.till === true) || {};
  ok(kRow.dir === 'in' && kRow.who === 'cashier' && kRow.sats === 21, 'with a history row tagged till, cashier', JSON.stringify(kRow));
  ok(!!K.store('foxy.req.lockkeys', {})['till-' + pass.id], 'and the code’s lock row is kept for the next payment');
  ok(JSON.parse(first.body).proofs.every((pr) => K.store('foxy.till.seen', []).indexOf(pr.secret) >= 0), 'its secrets are noted');
  ok((await K.W._tillArrived(pass.id, first.body)) === 'seen', 'the same delivery read again is taken once');
  ok((await K.W.balanceSats()) === kBefore + 21, 'and the balance is unchanged by it');
  const firstJ = JSON.parse(first.body);
  ok((await K.W._tillArrived('0123456789abcdef', first.body)) === 'refused', 'a delivery for a code it never made is refused');
  ok((await K.W._tillArrived(pass.id, JSON.stringify(Object.assign({}, firstJ, { mint: HOME })))) === 'refused', 'one at another mint is refused');
  const ownK = await P.W.sendToken(4, { unit: 'sat', lockTo: own.lockTo });
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:9', proofsOf(P, ownK.token)))) === 'refused', 'one locked to another key is refused');
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:9', proofsOf(P, ownK.token), { n: saleOf(pass).n }))) === 'refused', 'and so is one naming a sale whose key it is not locked to');
  const rootK = await P.W.sendToken(4, { unit: 'sat', lockTo: pass.lock });
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:10', proofsOf(P, rootK.token)))) === 'refused', 'one locked to the code’s own key, naming no sale, is refused by a code of version 2');
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:11', proofsOf(P, rootK.token), { n: 'zz' }))) === 'refused', 'as is one whose nonce is not one');
  ok((await K.W._tillArrived(pass.id, 'not json')) === 'refused', 'and something that is not a payment');

  // at another mint, with a route: taken at the code's mint by a wallet made for it, the phone staying where it is
  const second = relay.find((r) => JSON.parse(r.body).id === 'till:' + pass.id + ':2');
  await K.W.connect(HOME, { remember: true });
  const atMintBefore = K.W.balanceAt(MINT);
  const homeBefore = await K.W.balanceSats();
  ok((await K.W._tillArrived(pass.id, second.body)) === 'taken', 'a delivery while the keeper is at another mint is taken at the code’s mint');
  ok(K.W.mintUrl === HOME && K.W.balanceAt(MINT) === atMintBefore + 25 && (await K.W.balanceSats()) === homeBefore,
    'into that mint’s pile, the phone not moving and its own balance as it was', K.W.balanceAt(MINT) + ' vs ' + atMintBefore);
  // and with no route: kept, and taken on the next listen once there is one
  const third = relay.find((r) => JSON.parse(r.body).id === 'till:' + pass.id + ':3');
  K.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
  ok((await K.W._tillArrived(pass.id, third.body)) === 'kept', 'a delivery with no route is kept');
  ok(K.store('foxy.till.inbox', []).length === 1, 'in the till’s inbox');
  K.W._privacy({ tor: 'up', progress: 100, everUp: true });
  await K.W.connect(MINT, { remember: true });
  const kMid = await K.W.balanceSats();
  const thirdSum = JSON.parse(third.body).proofs.reduce((n, pr) => n + Number(pr.amount), 0);
  await K.W.tillListen();
  await wait(50);
  ok(K.store('foxy.till.inbox', []).length === 0 && (await K.W.balanceSats()) === kMid + thirdSum, 'and taken on the next listen with a route',
    (await K.W.balanceSats()) + ' vs ' + kMid + ' + ' + thirdSum + ', inbox ' + K.store('foxy.till.inbox', []).length);
  const opens = K.said.open.length;
  await K.W.tillListen();
  ok(K.said.open.length === opens + 1 && K.said.open[K.said.open.length - 1].length === 1, 'listening asks the phone for the code’s inbox each time');
  ok((await K.W.tillHush()) === true && K.said.close >= 1, 'tillHush closes them');

  /* ---- review w4: the relays are asked from the code's start ---------------- */
  const kRows = K.store('foxy.till.passes', []);
  const wantSince = Math.floor(Math.min(...kRows.map((r) => r.made)) / 1000) - 2 * 86400;
  ok(K.said.since[K.said.since.length - 1] === wantSince, 'tillInboxOpen names since: the oldest listened code’s start less two days',
    K.said.since[K.said.since.length - 1] + ' vs ' + wantSince);

  /* ---- review w3: what anybody who has seen the QR code can send ------------- */
  const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
  const realKeyset = firstJ.proofs[0].id;
  const fSale = saleOf(pass);
  const forged = (n, kid) => Array.from({ length: n }, () => ({
    id: kid || realKeyset, amount: 1, C: '02' + hex(64),
    secret: JSON.stringify(['P2PK', { nonce: hex(64), data: fSale.key, tags: [] }]),
  }));
  const fN = { n: fSale.n };
  let mintAsked = K.said.mintCalls.length;
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:1', forged(3), fN))) === 'refused' && K.said.mintCalls.length === mintAsked,
    'ecash locked to a sale’s key that the mint never signed is refused, and the mint is not asked', String(K.said.mintCalls.length - mintAsked));
  const unsigned = JSON.parse(second.body).proofs.map((pr) => Object.assign({}, pr, { dleq: undefined }));
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:2', unsigned, { n: JSON.parse(second.body).n }))) === 'refused', 'and real pieces with their DLEQ taken off are refused too');
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:3', forged(3, '00ffeeddccbbaa99'), fN))) === 'refused', 'as are pieces of a keyset the code’s mint does not have');
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:4', forged(101), fN))) === 'refused', 'more than a hundred pieces is refused');
  ok((await K.W._tillArrived(pass.id, JSON.stringify({ id: 'till:x:5', mint: MINT, unit: 'sat', proofs: forged(1), n: fSale.n, pad: 'x'.repeat(70000) }))) === 'refused',
    'and a body over 64 KB, before it is read');
  await K.W.connect(HOME, { remember: true });
  K.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
  ok((await K.W._tillArrived(pass.id, bodyFor('till:x:6', forged(3), fN))) === 'refused' && K.store('foxy.till.inbox', []).length === 0,
    'at another mint with no route a forged body is refused, not kept for later');
  const lateS = saleOf(pass);
  const late = await P.W.sendToken(6, { unit: 'sat', lockTo: lateS.key });
  const lateP = proofsOf(P, late.token);
  ok((await K.W._tillArrived(pass.id, bodyFor('till:' + pass.id + ':7', lateP, { n: lateS.n }))) === 'kept', 'a real one there is kept, checked by the mint’s keys on file');
  ok((await K.W._tillArrived(pass.id, bodyFor('till:' + pass.id + ':8', lateP, { n: lateS.n }))) === 'kept' && K.store('foxy.till.inbox', []).length === 1,
    'the same pieces under another id are kept once', String(K.store('foxy.till.inbox', []).length));
  const junkRows = Array.from({ length: 50 }, (_, i) => ({ key: 'j' + i, pass: pass.id, body: '{"proofs":[]}', at: 1 }));
  const realRow = K.store('foxy.till.inbox', [])[0];
  K.storage.setItem('foxy.till.inbox', JSON.stringify(junkRows));
  const late2S = saleOf(pass);
  const late2 = await P.W.sendToken(7, { unit: 'sat', lockTo: late2S.key });
  const late2Body = bodyFor('till:' + pass.id + ':9', proofsOf(P, late2.token), { n: late2S.n });
  ok((await K.W._tillArrived(pass.id, late2Body)) === 'refused' && K.store('foxy.till.inbox', []).length === 50
    && K.store('foxy.till.inbox', []).every((r) => /^j/.test(r.key)), 'a full inbox (50) refuses the next and pushes none out');
  K.storage.setItem('foxy.till.inbox', JSON.stringify([realRow]));
  K.W._privacy({ tor: 'up', progress: 100, everUp: true });
  await K.W.connect(MINT, { remember: true });
  const kTook = await K.W.balanceSats();
  await K.W.tillListen();
  await wait(50);
  ok(K.store('foxy.till.inbox', []).length === 0 && (await K.W.balanceSats()) === kTook + 6, 'and what was kept is taken at the code’s mint', String((await K.W.balanceSats()) - kTook));

  /* the mint turns one down: one answer never drops a delivery (review 2026-11-20, M1): kept, and taken on a later listen;
   * a busy mint is tried again */
  const nvS = saleOf(pass);
  const nvTok = await P.W.sendToken(8, { unit: 'sat', lockTo: nvS.key });
  const nvBody = bodyFor('till:' + pass.id + ':10', proofsOf(P, nvTok.token), { n: nvS.n });
  mints.main.lockRefuse(1, 'Proof could not be verified');
  ok((await K.W._tillArrived(pass.id, nvBody)) === 'kept' && K.store('foxy.till.inbox', []).length === 1,
    'a delivery the mint refuses once as unverified is kept, to be asked again', String(K.store('foxy.till.inbox', []).length));
  ok((K.store('foxy.till.inbox', [])[0].nv || {}).n === 1, 'with the refusal written on its row', JSON.stringify(K.store('foxy.till.inbox', [])[0].nv));
  await K.W.tillListen();
  await wait(50);
  ok(K.store('foxy.till.inbox', []).length === 0 && K.store('foxy.till.seen', []).indexOf(JSON.parse(nvBody).proofs[0].secret) >= 0,
    'and taken on the next listen');
  mints.main.lockRefuse(3);
  const busy = await K.W._tillArrived(pass.id, late2Body);
  ok(busy === 'kept' || busy === 'taken', 'one a busy mint turns away is kept to try again', busy);
  mints.main.lockRefuse(0);
  if (busy === 'kept') { await K.W.tillListen(); await wait(50); }
  ok(K.store('foxy.till.inbox', []).length === 0 && K.store('foxy.till.seen', []).indexOf(JSON.parse(late2Body).proofs[0].secret) >= 0,
    'and is taken once the mint answers');

  /* ---- review 2026-11-20 (M1, M2): an answer that is not "spent by NUT-07" never drops a delivery ------------------------
   * What a till did with a cashier's delivery its mint answered with a proxy's page, outputs pending or already signed past
   * the skip budget, one "not verified", "no secret in proofs", or gonuts's "proof is pending" (11001): dropped as refused,
   * or marked seen and never taken. Each is kept now, and taken on the next listen once the mint answers as itself. */
  {
    const J = (code, detail) => '400\n' + JSON.stringify({ code, detail });
    const cases = [
      ['a proxy’s HTML 403', '403\n<html>Attention Required</html>', 1],
      ['a proxy’s HTML 408', '408\n<html>Request Timeout</html>', 1],
      ['CDK 11004 outputs pending, every try', J(11004, 'Outputs are pending'), 999],
      ['Nutshell 11003 outputs already signed, every try', J(11003, 'outputs already signed'), 999],
      ['CDK 10001 Token not verified, once', J(10001, 'Token not verified'), 1],
      ['Nutshell 10001 no secret in proofs, once', J(10001, 'no secret in proofs'), 1],
      ['gonuts 11001 proof is pending, once', J(11001, 'proof is pending'), 1],
      ['11001 Token already spent, while NUT-07 says unspent', J(11001, 'Token already spent'), 1],
    ];
    for (const [name, say, times] of cases) {
      const s1 = saleOf(pass);
      const t1 = await P.W.sendToken(5, { unit: 'sat', lockTo: s1.key });
      const b1 = bodyFor('till:' + pass.id + ':m' + crypto.randomBytes(3).toString('hex'), proofsOf(P, t1.token), { n: s1.n });
      const before = await K.W.balanceSats();
      let left = times;
      K.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) && left-- > 0 ? say : null);
      const got = await K.W._tillArrived(pass.id, b1);
      K.fate = null;
      const kept = K.store('foxy.till.inbox', []).length;
      const seenNot = K.store('foxy.till.seen', []).indexOf(JSON.parse(b1).proofs[0].secret) < 0;
      ok(got === 'kept' && kept === 1 && seenNot, 'M1 ' + name + ': kept in the inbox, not marked taken', got + ', inbox ' + kept + ', seen ' + !seenNot);
      await K.W.tillListen(); await wait(50);
      ok(K.store('foxy.till.inbox', []).length === 0 && (await K.W.balanceSats()) === before + 5, 'M1 ' + name + ': and taken on the next listen',
        String((await K.W.balanceSats()) - before));
    }
    // spent, and the mint's NUT-07 says so: dropped as taken already
    const s2 = saleOf(pass);
    const t2 = await P.W.sendToken(5, { unit: 'sat', lockTo: s2.key });
    const p2 = proofsOf(P, t2.token);
    ok((await K.W._tillArrived(pass.id, bodyFor('till:' + pass.id + ':s1', p2, { n: s2.n }))) === 'taken', 'M1: a delivery taken');
    K.storage.setItem('foxy.till.seen', JSON.stringify(K.store('foxy.till.seen', []).filter((x) => p2.every((pr) => pr.secret !== x))));
    ok((await K.W._tillArrived(pass.id, bodyFor('till:' + pass.id + ':s2', p2, { n: s2.n }))) === 'refused' && K.store('foxy.till.inbox', []).length === 0
      && K.store('foxy.till.seen', []).indexOf(p2[0].secret) >= 0, 'M1: the same pieces again, spent by NUT-07 as well as by the swap’s answer, are dropped as taken already');
    // refused so over days: set aside, out of the balance, and marked seen
    const s3 = saleOf(pass);
    const t3 = await P.W.sendToken(9, { unit: 'sat', lockTo: s3.key });
    const b3 = bodyFor('till:' + pass.id + ':a1', proofsOf(P, t3.token), { n: s3.n });
    K.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? J(10001, 'Token not verified') : null);
    ok((await K.W._tillArrived(pass.id, b3)) === 'kept', 'M1: refused, and kept');
    const rows3 = K.store('foxy.till.inbox', []);
    rows3[0].nv = { n: 3, first: Date.now() - 4 * 86400000, last: Date.now() - 86400000 };
    K.storage.setItem('foxy.till.inbox', JSON.stringify(rows3));
    const aside0 = K.W.unprovedAside().reduce((n, a) => n + a.amount, 0);
    await K.W.tillListen(); await wait(50);
    K.fate = null;
    const aside1 = K.W.unprovedAside().reduce((n, a) => n + a.amount, 0);
    ok(K.store('foxy.till.inbox', []).length === 0 && aside1 - aside0 === 9 && K.store('foxy.till.seen', []).indexOf(JSON.parse(b3).proofs[0].secret) >= 0,
      'M1: refused the fourth time over three days, it is set aside where it can be seen, and not asked again', String(aside1 - aside0));
    asideSale = String(s3.key).slice(-64);
    ok(Object.keys(K.store('foxy.till.sales', {})).some((k) => k.slice(-64) === asideSale), 'M1: and its sale’s key is kept: the pieces set aside are locked to it');
  }

  /* ---- the cashier leaves; the outbox stays ------------------------------- */
  relayDown = true;
  const req5 = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  const send21d = await P.W.sendToken(21, { unit: 'sat', lockTo: req5.lockTo });
  await C.W._requestPaid(bodyFor(req5.id, proofsOf(P, send21d.token)), 'a10', ''); await storeSettled(C);
  await wait(30);
  const left = await C.W.tillLeave();
  ok(left.left === true && C.W.mintUrl === HOME, 'leaving takes the cashier home', C.W.mintUrl);
  /* Home lands at once now (`connect`'s `lazy`), so the send the leave started is still trying the relay that is down:
   * let it end, as the walk home used to give it time to, before the relay comes back. */
  await wait(30);
  ok(C.W.tillCashier() === null && C.store('foxy.till.home', null) === null, 'with no till and no home row left');
  const unsent = C.store('foxy.till.outbox', []).filter((r) => !r.sentAt);
  ok(unsent.length === 1 && unsent[0].hash === 'till-' + req5.id, 'what was not sent is still in the outbox');
  relayDown = false;
  await C.W.tillDeliver();
  ok(C.store('foxy.till.outbox', []).every((r) => r.sentAt > 0), 'and it still goes, after the till');
  ok(C.W.tillOutbox().every((r) => !('proofs' in r)), 'tillOutbox lists rows without their proofs');
  ok(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock }) === '', 'out of the till, no till request is made');

  /* ---- review w1: one payment at two requests at once ------------------------ */
  await C.W.tillJoin(pass);
  const wr1 = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  const wr2 = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  const twin = proofsOf(P, (await P.W.sendToken(21, { unit: 'sat', lockTo: wr1.lockTo })).token);
  const outW = outN();
  await Promise.all([C.W._requestPaid(bodyFor(wr1.id, twin), 'w1a', ''), C.W._requestPaid(bodyFor(wr2.id, twin), 'w1b', '')]);
  await storeSettled(C);
  const wst = ['w1a', 'w1b'].map((n) => (C.said.answers.find((a) => a.answer === n) || {}).status);
  ok(wst[0] === 200 && (wst[1] === 409 || wst[1] === 422) && outN() === outW + 1, 'the same ecash at two requests at once: one 200, one refused, one outbox row',
    JSON.stringify(wst) + ', outbox +' + (outN() - outW));
  ok(/being taken already|locked to another payment/.test((C.said.answers.find((a) => a.answer === 'w1b') || {}).text || ''),
    'the second is told it is being taken already, or is another payment’s');
  const wr3 = C.W.decodeRequest(C.W.paymentRequest(9, { unit: 'sat', lockPub: pass.lock })) || {};
  const tw9 = await P.W.sendToken(9, { unit: 'sat', lockTo: wr3.lockTo });
  const outW2 = outN();
  const scanBeside = await Promise.all([
    C.W._requestPaid(bodyFor(wr3.id, proofsOf(P, tw9.token)), 'w1c', ''),
    C.W.tillTakeToken(tw9.token).then(() => 'taken', (e) => e.message),
  ]);
  ok(outN() === outW2 + 1 && /being (taken|paid) already/.test(scanBeside[1]), 'and posted and scanned at once, one row; the scan is told', scanBeside[1]);
  await wait(60);

  /* ---- review w6: a send with no route, and the route's return ---------------- */
  const wr4 = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  const tw21 = proofsOf(P, (await P.W.sendToken(21, { unit: 'sat', lockTo: wr4.lockTo })).token);
  const relayW = relay.length;
  /* The route goes as the payment's outbox row lands, before the send that follows it (`tillDeliverSoon`) can start:
   * once the file is the truth the payment's answer waits for the write to be on disk, and the send must not go
   * in that wait. */
  const SPw = C.window.Storage.prototype, setW = SPw.setItem;
  let shutAtRow = false;
  SPw.setItem = function (k, v) {
    const r = setW.call(this, k, v);
    if (!shutAtRow && String(k) === 'foxy.till.outbox' && String(v).indexOf('till-' + wr4.id) >= 0) {
      shutAtRow = true;
      C.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
    }
    return r;
  };
  await C.W._requestPaid(bodyFor(wr4.id, tw21), 'w6', ''); await storeSettled(C);
  SPw.setItem = setW;
  ok(shutAtRow && (C.said.answers.find((a) => a.answer === 'w6') || {}).status === 200, 'the payment is taken, and the route goes as its row lands',
    JSON.stringify(C.said.answers.find((a) => a.answer === 'w6')));
  await wait(150);
  let rowW6 = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + wr4.id) || {};
  ok(!rowW6.sentAt && Number(rowW6.tries) >= 2 && relay.length === relayW, 'with no route a send counts a try, and is tried again by itself',
    JSON.stringify({ tries: rowW6.tries, sent: rowW6.sentAt }));
  C.W._tillRetryMs = 60000;
  await wait(100);
  C.W._privacy({ tor: 'up', progress: 100, everUp: true });
  await wait(200);
  rowW6 = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + wr4.id) || {};
  ok(rowW6.sentAt > 0 && relay.length === relayW + 1, 'the route’s return sends it at once, not at the next minute', JSON.stringify({ tries: rowW6.tries }));
  C.W._tillRetryMs = 40;

  /* ---- item 7: a tap refusal goes back to the payer, as the main path's does ---- */
  let dueCalls = 0;
  const dueBefore = C.W.tapChangeDue;
  C.W.tapChangeDue = () => { dueCalls += 1; };
  const wr5 = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock })) || {};
  const plainOver = proofsOf(P, (await P.W.sendToken(21, { unit: 'sat' })).token);
  const payerKey = (P.W.decodeRequest(P.W.paymentRequest(1, { purpose: 'receive' })) || {}).lockTo;
  await C.W._requestPaid(bodyFor(wr5.id, plainOver, { changeTo: payerKey }), 'w7a', ''); await storeSettled(C);
  ok(dueCalls === 0, 'a refusal that came over a relay sends nothing back');
  await C.W._requestPaid(bodyFor(wr5.id, plainOver, { changeTo: payerKey }), 'w7b', 'tap'); await storeSettled(C);
  ok(dueCalls === 1 && (C.said.answers.find((a) => a.answer === 'w7b') || {}).status === 422,
    'a till refusal over a tap starts the refund to the payer (refundRefused)', String(dueCalls));
  await wait(150);
  C.W.tapChangeDue = dueBefore;

  /* ---- item 7: leaving twice ----------------------------------------------- */
  const leaves = await Promise.all([C.W.tillLeave(), C.W.tillLeave()]);
  const leaveAgain = await C.W.tillLeave();
  const shape = (x) => Object.keys(x || {}).sort().join();
  ok(leaves[0] === leaves[1] && shape(leaveAgain) === shape(leaves[0]) && leaveAgain.left === true && C.W.mintUrl === HOME,
    'tillLeave twice at once is one leave, and once more does nothing in the same shape', JSON.stringify([leaves[0], leaveAgain]));

  /* ---- review w2 part 2: a week to send, then stranded, never lost ------------ */
  const stuckProofs = [{ id: 'x', amount: 5, C: '02' + 'ab'.repeat(32), secret: 'stranded-1' }];
  const dayS = 86400;
  const tNow = Math.floor(Date.now() / 1000);
  C.W._tillOutboxAdd({ proofs: stuckProofs, mint: MINT, unit: 'sat', amount: 5, to: pass.to, passId: pass.id, exp: tNow - 8 * dayS, hash: 'w2-stranded' });
  const sendable = proofsOf(P, (await P.W.sendToken(4, { unit: 'sat', lockTo: pass.lock })).token);
  C.W._tillOutboxAdd({ proofs: sendable, mint: MINT, unit: 'sat', amount: 4, to: pass.to, passId: pass.id, exp: tNow - 6 * dayS, hash: 'w2-late' });
  const relayS = relay.length;
  await C.W.tillDeliver();
  await wait(30);
  const stuck = C.store('foxy.till.outbox', []).find((r) => r.hash === 'w2-stranded') || {};
  const lateRow = C.store('foxy.till.outbox', []).find((r) => r.hash === 'w2-late') || {};
  ok(lateRow.sentAt > 0, 'a row whose code ended six days ago is still sent');
  ok(stuck.stranded === true && !stuck.sentAt && stuck.proofs.length === 1 && relay.length === relayS + 1,
    'one whose code ended over a week ago is not sent, and kept with its proofs as stranded', JSON.stringify({ s: stuck.stranded, sent: stuck.sentAt }));
  ok((C.W.tillOutbox().find((r) => r.hash === 'w2-stranded') || {}).stranded === true, 'tillOutbox says stranded');
  const oldSent = C.store('foxy.till.outbox', []);
  oldSent.forEach((r) => { if (r.hash === 'w2-late') r.exp = tNow - 8 * dayS; });
  C.storage.setItem('foxy.till.outbox', JSON.stringify(oldSent));
  C.W._tillOutboxAdd({ proofs: [{ id: 'x', amount: 1, C: '02' + 'cd'.repeat(32), secret: 'tidy-1' }], mint: MINT, unit: 'sat', amount: 1, to: pass.to, passId: pass.id, exp: tNow + dayS, hash: 'w2-tidy' });
  const tidied = C.store('foxy.till.outbox', []);
  ok(tidied.some((r) => r.hash === 'w2-late') && tidied.some((r) => r.hash === 'w2-stranded'),
    'an unconfirmed row stays even a week after its code ends; a stranded one stays too');
  C.storage.setItem('foxy.till.outbox', JSON.stringify(tidied.filter((r) => r.hash !== 'w2-stranded' && r.hash !== 'w2-tidy' && r.hash !== 'w2-late')));
  await C.W.tillDeliver();
  await wait(60);
  ok(relay.length >= relayS + 1, '(set-up) the outbox is left as it was');

  /* ---- a code that ends while the cashier works it -------------------------- */
  await C.W.tillJoin(pass);
  ok(C.W.mintUrl === MINT, 'the cashier joins again');
  const row = C.store('foxy.till.cashier', null);
  row.pass.exp = Math.floor(Date.now() / 1000) - 1;
  C.storage.setItem('foxy.till.cashier', JSON.stringify(row));
  ok(C.W.tillCashier() === null, 'once its code has ended, tillCashier is null');
  ok(C.store('foxy.till.cashier', null) === null, 'and the row is cleared');
  await wait(80);
  // the wallet does not start the trip home itself: asked mid-payment, that switched mints under a payment being paid (the screen asks tillLeave once nothing is on screen)
  ok(C.W.mintUrl === MINT, 'and the phone stays where it is until the screen asks to leave', C.W.mintUrl);
  await C.W.tillLeave();
  ok(C.W.mintUrl === HOME, 'tillLeave then takes it home', C.W.mintUrl);

  /* ---- one code per cashier, and a live code is never dropped ----------------- */
  const makes0 = K.said.keyMake.length;
  const again4 = [];
  for (let i = 0; i < 4; i++) again4.push(await K.W.tillPassMake());
  const decoded4 = again4.map((m) => K.W.tillDecode(m.text) || {});
  ok(new Set(again4.map((m) => m.id).concat([made.id])).size === 5 && new Set(decoded4.map((d) => d.lock).concat([pass.lock])).size === 5
    && new Set(decoded4.map((d) => d.to).concat([pass.to])).size === 5,
    'every ask makes a new code, each with its own id, lock key and Nostr key: no two cashiers share one', JSON.stringify(again4.map((m) => m.id)));
  ok(K.said.keyMake.length === makes0 + 4 && K.said.keyDrop.indexOf(pass.id) < 0 && K.store('foxy.till.passes', []).length === 5,
    'four keys made, none dropped, five pass rows', String(K.store('foxy.till.passes', []).length));
  ok(K.W.tillPassList().live.length === 5, 'and the list of codes shows all five');
  // (those four go again, keys and all, so the rows below are as they were)
  const sNow = () => Math.floor(Date.now() / 1000);
  /* A code run out by hand a week and more ago, so the eight a keeper may have out at once leave room for the next: one
   * ended within its week no longer makes room (red team M3, below). */
  const runOut = (id) => { const rr = K.store('foxy.till.passes', []); rr.forEach((x) => { if (x.id === id) x.exp = sNow() - 8 * 86400; }); K.storage.setItem('foxy.till.passes', JSON.stringify(rr)); };
  let pr = K.store('foxy.till.passes', []).filter((r) => r.id === pass.id);
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  pr[0].exp = sNow() - 3600;
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  const twoAsks = await Promise.all([K.W.tillPassMake(), K.W.tillPassMake()]);
  ok(twoAsks[0].id !== twoAsks[1].id && twoAsks[0].id !== pass.id && K.said.keyMake.length === makes0 + 6,
    'two asks at once are two codes');
  pr = K.store('foxy.till.passes', []);
  ok(pr.length === 3 && pr.some((r) => r.id === pass.id), 'the ended one is kept, still listened for');
  ok(K.W.tillPasses().length === 2 && K.W.tillPasses().every((p) => p.id !== pass.id), 'tillPasses lists only the live ones');

  // a code that ended six days ago is still the keeper's: its key kept, a late payment taken
  const fresh1 = K.W.tillDecode(twoAsks[0].text);
  pr = K.store('foxy.till.passes', []);
  pr.forEach((r) => { if (r.id === fresh1.id) r.exp = sNow() - 6 * 86400; });
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  K.W.tillPasses();
  ok(K.store('foxy.till.passes', []).some((r) => r.id === fresh1.id) && K.said.keyDrop.indexOf(fresh1.id) < 0, 'a code ended six days ago is kept with its key');
  const k6 = await K.W.balanceSats();
  const late6S = saleOf(fresh1);
  const late6 = await P.W.sendToken(5, { unit: 'sat', lockTo: late6S.key });
  ok((await K.W._tillArrived(fresh1.id, bodyFor('till:' + fresh1.id + ':1', proofsOf(P, late6.token), { n: late6S.n }))) === 'taken'
    && (await K.W.balanceSats()) === k6 + 5, 'and a payment sent to it then is taken');

  /* Eight in use at most, and forty kept, live or ended within their week; none is dropped for a new one. The oldest ended
   * one went, keys and all, and its cashier's late sales were read by nobody (red team 2026-11-12, till M3); and eight in
   * all made a keeper with three cashiers wait days for a ninth (review of 9a4478a1, M3). */
  pr = K.store('foxy.till.passes', []);   // the first code (ended an hour ago), one ended six days ago, and one in use
  const base = pr.find((r) => r.id === pass.id);
  const fid = (n) => 'e' + String(n).padStart(15, '0');
  /* (the stand-ins by their ids, never by their "e0" start: a code this phone made has a random id, and one in 256 of them
   * starts so too, and went with them) */
  const fakes = new Set();
  const fake = (n, live) => (fakes.add(fid(n)), Object.assign({}, base, { id: fid(n), made: base.made + n, exp: live ? sNow() + 3600 * n : sNow() - 600 * n, lockId: 'till-' + fid(n) }));
  pr.push(fake(1), fake(2), fake(3), fake(4), fake(5));
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  const drops9 = K.said.keyDrop.length;
  const ninth = await K.W.tillPassMake().then((r) => r, (e) => ({ no: (e.tillFull ? '[full] ' : '') + e.message }));
  const kept9 = K.store('foxy.till.passes', []);
  ok(!!ninth.id && kept9.length === 9 && kept9.some((r) => r.id === pass.id) && K.said.keyDrop.length === drops9
    && K.store('foxy.req.lockkeys', {})['till-' + pass.id],
    'M3: eight kept but one in use: a ninth is made, and no code ended inside its week is dropped for it (rows, keys, lock rows)', JSON.stringify(ninth.no || kept9.length));
  // six more in use: eight in use, and the next waits for one to be ENDed or run out
  pr = K.store('foxy.till.passes', []);
  for (let n = 6; n <= 11; n++) pr.push(fake(n, true));
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  const inUse = await K.W.tillPassMake().then((r) => 'made ' + r.id, (e) => (e.tillFull ? '[full] ' : '') + e.message);
  ok(/^\[full\] You have 8 cashier codes in use\. END one you no longer need, or wait for one to run out in \d+ (hours?|days)\.$/.test(inUse),
    'M3: with eight in use, another is refused, saying END one or wait for one to run out, and when', inUse);
  ok(K.W.tillPassEnd(fid(6)) === true, '(set-up) one of them ENDed');
  const afterEnd = await K.W.tillPassMake().then((r) => r, (e) => ({ no: e.message }));
  ok(!!afterEnd.id && K.store('foxy.till.passes', []).some((r) => r.id === fid(6)),
    'M3: ENDing one frees its place in use; the ENDed code itself is kept and listened on', JSON.stringify(afterEnd.no || afterEnd.id));
  // forty kept: the forty-first waits for one a week past its end
  ok(K.W.tillPassEnd(fid(7)) === true, '(set-up) another ENDed');
  pr = K.store('foxy.till.passes', []);
  for (let n = 20; pr.length < 40; n++) pr.push(fake(n));
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  const forty = await K.W.tillPassMake().then((r) => 'made ' + r.id, (e) => (e.tillFull ? '[full] ' : '') + e.message);
  ok(/^\[full\] You have 40 cashier codes\. That counts the ones in use and the ones ended or run out in the last week\. Their cashiers may still send sales with them\. You can make a new one in \d+ (hours?|days)\.$/.test(forty),
    'M3: with forty kept, a forty-first is refused until one is a week past its end', forty);
  await K.W.tillListen(); await K.W.tillListen();
  ok(K.said.open[K.said.open.length - 1].length === 40, 'M3: and the phone is asked to listen on all forty', String(K.said.open[K.said.open.length - 1].length));
  // the stand-ins go, a week past their end, with their keys; the codes made here run out
  pr = K.store('foxy.till.passes', []);
  pr.forEach((r) => { if (fakes.has(r.id) || r.id === ninth.id || r.id === afterEnd.id) r.exp = sNow() - 8 * 86400; });
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  K.W.tillPasses();
  await storeSettled(K);
  const kept4 = K.store('foxy.till.passes', []);
  ok(kept4.length === 3 && kept4.some((r) => r.id === pass.id) && K.said.keyDrop.indexOf(pass.id) < 0 && K.said.keyDrop.indexOf(fid(5)) >= 0,
    'codes a week past their end go with their keys, and only they', kept4.map((r) => r.id.slice(0, 4)).join());

  // the relays are asked from the oldest listened code's start, and never more than twelve days back
  await K.W.tillListen();
  const oldestMade = Math.min(...kept4.map((r) => r.made));
  ok(K.said.since[K.said.since.length - 1] === Math.floor(oldestMade / 1000) - 2 * 86400, 'tillInboxOpen’s since follows the oldest code listened on');
  pr = K.store('foxy.till.passes', []);
  pr[0].made = Date.now() - 20 * 86400 * 1000;
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  await K.W.tillListen();
  const sinceNow = K.said.since[K.said.since.length - 1];
  ok(sinceNow >= sNow() - 12 * 86400 && sinceNow <= sNow() - 12 * 86400 + 600, 'and is held inside the twelve days the phone takes', String(sNow() - sinceNow));

  // past a week after it ended, a code goes with its keys
  pr = K.store('foxy.till.passes', []);
  pr.forEach((r) => { if (r.id === fresh1.id) r.exp = sNow() - 8 * 86400; });
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  K.W.tillPasses();
  await storeSettled(K);
  ok(!K.store('foxy.till.passes', []).some((r) => r.id === fresh1.id) && K.said.keyDrop.indexOf(fresh1.id) >= 0, 'a code ended over a week ago is dropped with its key');

  /* ---- a dollar code ------------------------------------------------------ */
  // (asked once no code is live: while one is, that one is answered)
  pr = K.store('foxy.till.passes', []);
  pr.forEach((r) => { r.exp = Math.min(r.exp, sNow() - 8 * 86400); });
  K.storage.setItem('foxy.till.passes', JSON.stringify(pr));
  const usdNo = await K.W.tillPassMake({ unit: 'usd' }).then(() => '', (e) => e.message);
  ok(/does not issue dollars/.test(usdNo), 'a dollar code at a mint without dollars is refused', usdNo);

  /* ---- a code in the unit asked ------------------------------------------- */
  const satCode = await K.W.tillPassMake({ unit: 'sat' });
  ok(/^[0-9a-f]{16}$/.test(satCode.id) && K.store('foxy.till.passes', []).some((r) => r.id === satCode.id && r.unit === 'sat'), 'tillPassMake({ unit }) makes a code in that unit once none is live in it', satCode.id);
  const satAgain = await K.W.tillPassMake({ unit: 'sat' });
  ok(satAgain.id !== satCode.id && K.W.tillDecode(satAgain.text).lock !== K.W.tillDecode(satCode.text).lock, 'asked again, another code with another key, for the next cashier', satAgain.id);
  runOut(satAgain.id);

  /* ---- the keeper's till at another of its mints ---------------------------- */
  const atBefore = K.W.mintUrl;
  const opened = await K.W.tillKeeperOpen(HOME);
  ok(opened.moved === true && K.W.mintUrl === HOME, 'tillKeeperOpen visits the mint named for the till', K.W.mintUrl);
  const wayHome = K.store('foxy.till.keeper.home', null);
  ok(wayHome && String(wayHome.mint).replace(/\/+$/, '') === String(atBefore).replace(/\/+$/, ''), 'and keeps the way home', JSON.stringify(wayHome));
  ok((await K.W.tillKeeperOpen(HOME)).moved === false && K.store('foxy.till.keeper.home', null), 'opened again where it is: nothing moves, the way home stays');
  const closed = await K.W.tillKeeperClose();
  ok(closed.moved === true && K.W.mintUrl === atBefore && !K.store('foxy.till.keeper.home', null), 'tillKeeperClose comes home and forgets the way', K.W.mintUrl);
  ok((await K.W.tillKeeperClose()).moved === false && K.W.mintUrl === atBefore, 'closed again: nothing to do');
  ok((await K.W.tillKeeperOpen(atBefore)).moved === false && !K.store('foxy.till.keeper.home', null), 'opened at the mint it is on: no visit, and no way home kept');


  /* ---- the till at several mints -------------------------------------------- */
  const sumOf = (list) => (Array.isArray(list) ? list.reduce((n, pr) => n + Number(pr.amount), 0) : -1);
  const MINTc = String(MINT).replace(/\/+$/, '');
  ok(K.W.mintUrl === MINT, '(set-up) the keeper is at its own mint', K.W.mintUrl);
  const set2 = await K.W.tillKeeperOpen([MINT, HOME], MINT);
  ok(set2.moved === false && JSON.stringify(set2.mints) === JSON.stringify([MINT, HOME]) && set2.def === MINT,
    'tillKeeperOpen([MINT, HOME], MINT) opens the till at both, the default first, with no visit', JSON.stringify(set2));
  const kRec = K.store('foxy.till.keeper', null);
  ok(kRec && JSON.stringify(kRec.mints) === JSON.stringify([MINT, HOME]) && kRec.def === MINT && JSON.stringify(K.W.tillKeeper()) === JSON.stringify({ mints: [MINT, HOME], def: MINT }),
    'and keeps the till as foxy.till.keeper, read back by tillKeeper()', JSON.stringify(kRec));
  ok(!!K.store('foxy.cashu.mint.cache', {})[HOME], 'every mint of the till has its keys on file');
  const openNo = async (a, d) => K.W.tillKeeperOpen(a, d).then(() => '', (e) => e.message);
  ok(/default mint has to be one/.test(await openNo([MINT, HOME], USDM)), 'a default that is not among the mints is refused');
  ok(/at most/.test(await openNo(Array.from({ length: 9 }, (_, i) => 'https://m' + i + '.test'))), 'more than eight mints is refused');
  ok(/not a mint address/.test(await openNo([MINT, 'http://plain.test'])), 'a mint address Foxy would not use is refused');
  K.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
  const unseen = await openNo([MINT, USDM], MINT);
  ok(/usd\.test has not been seen/.test(unseen) && K.store('foxy.till.keeper', null).mints.length === 2 && K.store('foxy.till.keeper', null).mints[1] === HOME,
    'with no route, a mint never seen is refused by name, and the open till is left as it was', unseen);
  K.W._privacy({ tor: 'up', progress: 100, everUp: true });

  // the cashier code carries the set; a live code for another set is not answered for this one
  const liveSat = K.W.tillPasses().find((r) => r.id === satCode.id);
  const code2 = await K.W.tillPassMake({ unit: 'sat' });
  ok(code2.id !== satCode.id && JSON.stringify(code2.mints) === JSON.stringify([MINT, HOME]), 'a code for the two mints is a new code, answered with its mints', JSON.stringify(code2.mints));
  const pass2 = K.W.tillDecode(code2.text);
  ok(pass2 && pass2.mint === MINT && JSON.stringify(pass2.mints) === JSON.stringify([MINT, HOME]), 'it decodes to mint: the default, and mints: both', JSON.stringify(pass2 && pass2.mints));
  const raw2 = JSON.parse(Buffer.from(code2.text.slice(URL0.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  ok(raw2.mint === MINT && JSON.stringify(raw2.mints) === JSON.stringify([MINT, HOME]), 'and its text says so, mint first for a Foxy from before');
  const code2b = await K.W.tillPassMake({ unit: 'sat' });
  ok(code2b.id !== code2.id && JSON.stringify(code2b.mints) === JSON.stringify([MINT, HOME]), 'asked again, another code for the same two mints');
  runOut(code2b.id);
  ok(!!liveSat && K.W.tillPasses().some((r) => r.id === satCode.id), 'and the one-mint code stays live for the cashiers already on it');
  const oldShape = Object.assign({}, pass2); delete oldShape.mints;
  ok(JSON.stringify((K.W.tillDecode(enc(oldShape)) || {}).mints) === JSON.stringify([MINT]), 'a code with no mints reads as its one mint');
  ok(K.W.tillDecode(enc(Object.assign({}, pass2, { mints: [HOME] }))) === null, 'a code whose mints leave out its mint is null');
  ok(K.W.tillDecode(enc(Object.assign({}, pass2, { mints: Array.from({ length: 9 }, (_, i) => 'https://m' + i + '.test').concat([MINT]) }))) === null,
    'one with more than eight mints is null');
  ok(K.W.tillDecode(enc(Object.assign({}, pass2, { mints: [MINT, 'http://plain.test'] }))) === null && K.W.tillDecode(enc(Object.assign({}, pass2, { mints: 'x' }))) === null,
    'one naming an address Foxy would not use, or no list at all, is null');

  // the keeper's request names both, the default first
  const kReq = K.W.decodeRequest(K.W.paymentRequest(30, { unit: 'sat', mints: [HOME, MINT] })) || {};
  ok(JSON.stringify(kReq.mints) === JSON.stringify([MINT, HOME]) && !!kReq.lockTo, 'a request from the till lists both mints, the one the phone is on first', JSON.stringify(kReq.mints));
  ok(JSON.stringify((K.store('foxy.req.open', {})[kReq.id] || {}).mints) === JSON.stringify([MINT, HOME]), 'and its open row keeps them');
  const kReq1 = K.W.decodeRequest(K.W.paymentRequest(30, { unit: 'sat' })) || {};
  ok(JSON.stringify(kReq1.mints) === JSON.stringify([MINT]) && !('mints' in (K.store('foxy.req.open', {})[kReq1.id] || {})), 'one with no mints named lists the phone’s own, as ever');
  ok(K.W.paymentRequest(30, { unit: 'sat', mints: [HOME, USDM] }) === '', 'one whose mints leave out the mint the phone is on is not made');

  // the payer pays at HOME: read, and kept in HOME's pile, the keeper staying at MINT
  await P.W.connect(HOME, { remember: true });
  await P.W.claim((await P.W.invoice(500, '')).hash);
  const atHome = proofsOf(P, (await P.W.sendToken(30, { unit: 'sat', lockTo: kReq.lockTo })).token);
  const kHome0 = K.W.balanceAt(HOME), kMint0 = await K.W.balanceSats();
  const paidK = [];
  K.W.onRequestPaid((x) => paidK.push(x));
  await K.W._requestPaid(JSON.stringify({ id: kReq.id, mint: HOME, unit: 'sat', proofs: atHome }), 'k1', ''); await storeSettled(K);
  await until(() => K.W.balanceAt(HOME) > kHome0);
  const ansK1 = K.said.answers.find((a) => a.answer === 'k1') || {};
  ok(ansK1.status === 200 && paidK.some((x) => x.stage === 'paid' && x.id === kReq.id && x.amount === 30), 'a payment at HOME is answered 200 and told paid, 30', JSON.stringify(ansK1));
  ok(K.W.mintUrl === MINT && K.W.balanceAt(HOME) === kHome0 + 30 && (await K.W.balanceSats()) === kMint0,
    'and swapped into HOME’s pile, the phone at MINT and MINT’s balance as it was', K.W.balanceAt(HOME) + ' vs ' + kHome0 + ', MINT ' + (await K.W.balanceSats()) + ' vs ' + kMint0);
  const kRowH = K.store('foxy.cashu.log', []).find((e) => e.hash === 'req-' + kReq.id) || {};
  ok(kRowH.dir === 'in' && kRowH.sats === 30 && String(kRowH.mint).replace(/\/+$/, '') === HOME && kRowH.settled === true, 'one history row, in, 30, at HOME', JSON.stringify(kRowH));
  ok(!Object.keys(K.store('foxy.req.unclaimed', {})).length, 'with nothing left waiting');

  // at a mint the request does not name: refused; and one naming a single mint is answered only there
  const kReq2 = K.W.decodeRequest(K.W.paymentRequest(30, { unit: 'sat', mints: [MINT, HOME] })) || {};
  await K.W._requestPaid(JSON.stringify({ id: kReq2.id, mint: USDM, unit: 'sat', proofs: atHome }), 'k2', ''); await storeSettled(K);
  ok((K.said.answers.find((a) => a.answer === 'k2') || {}).status === 422 && /not at the mint the request named/.test((K.said.answers.find((a) => a.answer === 'k2') || {}).text),
    'a payment at a third mint is refused');
  const rpNo = (b) => { try { K.W.readPayment(b); return ''; } catch (e) { return e.message; } };
  ok(/not at the mint the request named/.test(rpNo(JSON.stringify({ id: kReq1.id, mint: HOME, unit: 'sat', proofs: atHome }))),
    'readPayment refuses HOME for a request that names MINT alone');
  ok(rpNo(JSON.stringify({ id: kReq2.id, mint: HOME, unit: 'sat', proofs: atHome })) === '' && /not at the mint/.test(rpNo(JSON.stringify({ id: kReq2.id, mint: USDM, unit: 'sat', proofs: atHome }))),
    'and reads HOME for one that names it, but not a mint it leaves out');

  /* A payment at HOME over what was asked, not marked: no change can be made there. Plain, it is refused, and the payer
   * keeps it; locked to the keeper, a refusal would strand it (the payer cannot spend it back), so it is kept whole, as an
   * over-payment no change can be made for is at the mint the phone is on (review). */
  const kReqP = K.W.decodeRequest(K.W.paymentRequest(30, { unit: 'sat', mints: [MINT, HOME] })) || {};
  const plain35 = proofsOf(P, (await P.W.sendToken(35, { unit: 'sat' })).token);
  await K.W._requestPaid(JSON.stringify({ id: kReqP.id, mint: HOME, unit: 'sat', proofs: plain35 }), 'k3p', 'tap'); await storeSettled(K);
  ok((K.said.answers.find((a) => a.answer === 'k3p') || {}).status === 422 && /cannot give change at home\.test/.test((K.said.answers.find((a) => a.answer === 'k3p') || {}).text),
    'a plain over-payment at another mint is refused: no change can be made there, and the ecash is still the payer’s');
  const hOver = K.W.balanceAt(HOME);
  const over35 = proofsOf(P, (await P.W.sendToken(35, { unit: 'sat', lockTo: kReq2.lockTo })).token);
  await K.W._requestPaid(JSON.stringify({ id: kReq2.id, mint: HOME, unit: 'sat', proofs: over35 }), 'k3', 'tap'); await storeSettled(K);
  await until(() => K.W.balanceAt(HOME) > hOver);
  const rowOver = K.store('foxy.cashu.log', []).find((e) => e.hash === 'req-' + kReq2.id) || {};
  ok((K.said.answers.find((a) => a.answer === 'k3') || {}).status === 200 && K.W.balanceAt(HOME) === hOver + 35 && rowOver.sats === 35
     && String(rowOver.mint).replace(/\/+$/, '') === HOME && K.W.mintUrl === MINT,
    'a locked over-payment at another mint is taken whole into its pile, the row saying 35, never refused and stranded',
    JSON.stringify([K.said.answers.find((a) => a.answer === 'k3'), K.W.balanceAt(HOME) - hOver, rowOver.sats]));

  // offline: a locked HOME token is kept under HOME, and swept there when the route returns, the phone not moving
  const kReq3 = K.W.decodeRequest(K.W.paymentRequest(20, { unit: 'sat', mints: [MINT, HOME] })) || {};
  const lock20 = proofsOf(P, (await P.W.sendToken(20, { unit: 'sat', lockTo: kReq3.lockTo })).token);
  const plain20 = proofsOf(P, (await P.W.sendToken(20, { unit: 'sat' })).token);
  K.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
  await K.W._requestPaid(JSON.stringify({ id: kReq3.id, mint: HOME, unit: 'sat', proofs: plain20 }), 'k4', 'tap'); await storeSettled(K);
  ok((K.said.answers.find((a) => a.answer === 'k4') || {}).status === 422 && /offline/.test((K.said.answers.find((a) => a.answer === 'k4') || {}).text),
    'with no route, plain ecash at another mint is refused', JSON.stringify(K.said.answers.find((a) => a.answer === 'k4')));
  const kHome1 = K.W.balanceAt(HOME);
  await K.W._requestPaid(JSON.stringify({ id: kReq3.id, mint: HOME, unit: 'sat', proofs: lock20 }), 'k5', 'tap'); await storeSettled(K);
  await wait(60);
  const unc = K.store('foxy.req.unclaimed', {})[kReq3.id] || {};
  ok((K.said.answers.find((a) => a.answer === 'k5') || {}).status === 200 && String(unc.mint).replace(/\/+$/, '') === HOME && unc.away === true && unc.amount === 20,
    'with no route, ecash at HOME locked to the keeper is taken, kept unclaimed under HOME', JSON.stringify(unc).slice(0, 120));
  ok(K.W.unclaimedSats(HOME) === 20 && K.W.unclaimedSats(MINTc) === 0 && K.W.balanceAt(HOME) === kHome1, 'counted as waiting at HOME, nowhere else');
  K.W._privacy({ tor: 'up', progress: 100, everUp: true });
  await K.W.claimUnclaimed();
  await until(() => K.W.balanceAt(HOME) > kHome1);
  ok(K.W.balanceAt(HOME) === kHome1 + 20 && !K.store('foxy.req.unclaimed', {})[kReq3.id] && K.W.mintUrl === MINT,
    'and swept into HOME’s pile when the route returns, the phone still at MINT', K.W.balanceAt(HOME) + ' vs ' + kHome1 + ', at ' + K.W.mintUrl);

  // at a mint of sats alone, a dollar request is not made, whatever mints it names: the mint the phone is on asks it
  ok(K.W.paymentRequest(500, { unit: 'usd', mints: [MINT, USDM] }) === '', 'a dollar request at the mint the phone is on, which issues no dollars, is not made');
  // and a code for both is refused there: a cashier's dollar invoices are made at the default
  const bothNo = await K.W.tillPassMake({ unit: 'both' }).then(() => '', (e) => e.message);
  ok(/m\.test does not issue dollars/.test(bothNo), 'a code for both at a default of sats alone is refused, naming it', bothNo);

  // a till at a dollar mint and HOME, which issues sats alone: HOME drops off a dollar request's list, and stays on a sat one's
  await K.W.tillKeeperClose();
  const usdOpen = await K.W.tillKeeperOpen([USDM, HOME], USDM);
  ok(usdOpen.moved === true && K.W.mintUrl === USDM, '(set-up) a till opened at a dollar mint and HOME', K.W.mintUrl);
  const usdReq = K.W.decodeRequest(K.W.paymentRequest(500, { unit: 'usd', mints: [USDM, HOME] })) || {};
  ok(usdReq.unit === 'usd' && JSON.stringify(usdReq.mints) === JSON.stringify([USDM]) && JSON.stringify((K.store('foxy.req.open', {})[usdReq.id] || {}).mints) === JSON.stringify([USDM]),
    'a dollar request naming HOME, which issues no dollars, is made with HOME dropped from its list, the open row too', JSON.stringify(usdReq.mints));
  const satReqU = K.W.decodeRequest(K.W.paymentRequest(30, { unit: 'sat', mints: [USDM, HOME] })) || {};
  ok(JSON.stringify(satReqU.mints) === JSON.stringify([USDM, HOME]), 'a sat request at the same till lists both', JSON.stringify(satReqU.mints));
  const usdCode = await K.W.tillPassMake({ unit: 'usd' }).then((c) => c, (e) => ({ no: e.message }));
  const usdPass = usdCode.text ? K.W.tillDecode(usdCode.text) : null;
  ok(!!usdPass && usdPass.unit === 'usd' && JSON.stringify(usdPass.mints) === JSON.stringify([USDM, HOME]),
    'a dollar code for the set is made: its default issues dollars, and HOME may issue sats alone', usdCode.no || JSON.stringify(usdPass));
  // (tips to one ID, so a sale may carry a tip: any valid-shaped ID, none of these tips is passed on here)
  const bothTips = { on: true, to: 'one', ids: [{ id: '02' + crypto.randomBytes(32).toString('hex'), nostr: crypto.randomBytes(32).toString('hex'), name: 'Staff' }] };
  const bothCode = await K.W.tillPassMake({ unit: 'both', tips: bothTips }).then((c) => c, (e) => ({ no: e.message }));
  const bothPass = bothCode.text ? K.W.tillDecode(bothCode.text) : null;
  ok(!!bothPass && bothPass.unit === 'both' && bothCode.id !== usdCode.id && JSON.stringify(bothPass.mints) === JSON.stringify([USDM, HOME]),
    'a code for both at a default issuing both is a code of its own, unit both, at the set', bothCode.no || JSON.stringify(bothPass));
  const rawBoth = bothCode.text ? JSON.parse(Buffer.from(bothCode.text.slice(URL0.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()) : {};
  ok(rawBoth.unit === 'both', 'and its text says both', JSON.stringify(rawBoth.unit));
  const bothB = await K.W.tillPassMake({ unit: 'both' }), usdB = await K.W.tillPassMake({ unit: 'usd' });
  ok(bothB.id !== bothCode.id && usdB.id !== usdCode.id && (K.W.tillDecode(bothB.text) || {}).unit === 'both' && (K.W.tillDecode(usdB.text) || {}).unit === 'usd',
    'each asked again is another code in its own unit: no live code is handed out twice');
  runOut(bothB.id); runOut(usdB.id);

  /* A till in both, its main said on the code: `main` on a code for both alone (sats on one from before it said), and a code
   * for both with dollars first is a code of its own. */
  ok(rawBoth.main === 'sat' && bothPass.main === 'sat' && !('main' in (usdCode.text ? JSON.parse(Buffer.from(usdCode.text.slice(URL0.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()) : { main: 1 })),
    'a code for both says its main, sats where none was asked; a dollar code says nothing of one', JSON.stringify([rawBoth.main, bothPass.main]));
  const bothUsdCode = await K.W.tillPassMake({ unit: 'both', main: 'usd' }).then((c) => c, (e) => ({ no: e.message }));
  const bothUsdPass = bothUsdCode.text ? K.W.tillDecode(bothUsdCode.text) : null;
  ok(!!bothUsdPass && bothUsdPass.unit === 'both' && bothUsdPass.main === 'usd' && bothUsdCode.main === 'usd' && bothUsdCode.id !== bothCode.id
    && (K.W.tillDecode((await K.W.tillPassMake({ unit: 'both', main: 'sat' })).text) || {}).main === 'sat',
    'a code for both, dollars first, is a code of its own, and one asked with sats first says sats', bothUsdCode.no || JSON.stringify(bothUsdPass));
  const noMain = Object.assign({}, rawBoth); delete noMain.main;
  ok((K.W.tillDecode(URL0 + Buffer.from(JSON.stringify(noMain)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')) || {}).main === 'sat'
    && K.W.tillDecode(URL0 + Buffer.from(JSON.stringify(Object.assign({}, rawBoth, { main: 'eur' }))).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')) === null,
    'a code for both from before codes said a main reads as sats first; one naming another main is null');

  /* The keeper's pair: one price, a request in each currency, each naming the other (12-receive.js `tillTwinRequest`). A payment
   * to either is taken in its own unit, and the other is closed: paid to as well, it is refused as already paid. */
  await P.W.connect(USDM, { remember: true });
  await P.W.claim((await P.W.invoice(300, '')).hash);
  await P.W.claim((await P.W.invoice(800, '', { unit: 'usd' })).hash);
  const kpSatText = K.W.paymentRequest(30, { unit: 'sat', mints: [USDM, HOME], kept: true });
  const kpSat = K.W.decodeRequest(kpSatText) || {};
  const kpUsd = K.W.decodeRequest(K.W.paymentRequest(150, { unit: 'usd', mints: [USDM, HOME], kept: true, twin: kpSatText })) || {};
  const openK = () => K.store('foxy.req.open', {});
  ok(kpSat.unit === 'sat' && kpUsd.unit === 'usd' && openK()[kpSat.id].twin === kpUsd.id && openK()[kpUsd.id].twin === kpSat.id && !!kpSat.lockTo && !!kpUsd.lockTo,
    'a pair is made: a sat request and a dollar one, each naming the other, each locked to this phone', JSON.stringify([openK()[kpSat.id], openK()[kpUsd.id]]));
  const kU0 = K.W.balanceOf('usd'), kS0 = K.W.balanceOf('sat');
  const payUsd = proofsOf(P, (await P.W.sendToken(150, { unit: 'usd', lockTo: kpUsd.lockTo })).token);
  await K.W._requestPaid(JSON.stringify({ id: kpUsd.id, mint: USDM, unit: 'usd', proofs: payUsd }), 'kp1', ''); await storeSettled(K);
  await until(() => K.W.balanceOf('usd') >= kU0 + 150);
  const ansKp = (k) => K.said.answers.find((a) => a.answer === k) || {};
  ok(ansKp('kp1').status === 200 && K.W.balanceOf('usd') === kU0 + 150 && K.W.balanceOf('sat') === kS0,
    'a dollar payment to the pair lands in dollars, the sats as they were', JSON.stringify([ansKp('kp1'), K.W.balanceOf('usd') - kU0, K.W.balanceOf('sat') - kS0]));
  ok(openK()[kpSat.id] && openK()[kpSat.id].twinPaid === kpUsd.id && !openK()[kpUsd.id], 'and its sat twin is closed, the dollar one gone as paid', JSON.stringify(openK()[kpSat.id]));
  const paySat = proofsOf(P, (await P.W.sendToken(30, { unit: 'sat', lockTo: kpSat.lockTo })).token);
  await K.W._requestPaid(JSON.stringify({ id: kpSat.id, mint: USDM, unit: 'sat', proofs: paySat }), 'kp2', ''); await storeSettled(K);
  await wait(150);
  ok(ansKp('kp2').status === 422 && /already been paid/.test(ansKp('kp2').text) && K.W.balanceOf('sat') === kS0,
    'a second payment, to the closed twin, is refused as already paid, and nothing taken', JSON.stringify([ansKp('kp2'), K.W.balanceOf('sat') - kS0]));
  // and the other way round: sats paid, the dollar twin closed
  const kq = K.W.paymentRequest(25, { unit: 'sat', mints: [USDM, HOME], kept: true });
  const kqSat = K.W.decodeRequest(kq) || {};
  const kqUsd = K.W.decodeRequest(K.W.paymentRequest(120, { unit: 'usd', mints: [USDM, HOME], kept: true, twin: kqSat.id })) || {};
  const kS1 = K.W.balanceOf('sat'), kU1 = K.W.balanceOf('usd');
  await P.W.claim((await P.W.invoice(200, '')).hash);
  const paySat2 = proofsOf(P, (await P.W.sendToken(25, { unit: 'sat', lockTo: kqSat.lockTo })).token);
  await K.W._requestPaid(JSON.stringify({ id: kqSat.id, mint: USDM, unit: 'sat', proofs: paySat2 }), 'kp3', ''); await storeSettled(K);
  await until(() => K.W.balanceOf('sat') >= kS1 + 25);
  ok(ansKp('kp3').status === 200 && K.W.balanceOf('sat') === kS1 + 25 && K.W.balanceOf('usd') === kU1 && openK()[kqUsd.id] && openK()[kqUsd.id].twinPaid === kqSat.id,
    'a sat payment to a pair (paired by id) lands in sats, and its dollar twin is closed', JSON.stringify([ansKp('kp3'), K.W.balanceOf('sat') - kS1, openK()[kqUsd.id]]));
  const payUsd2 = proofsOf(P, (await P.W.sendToken(120, { unit: 'usd', lockTo: kqUsd.lockTo })).token);
  await K.W._requestPaid(JSON.stringify({ id: kqUsd.id, mint: USDM, unit: 'usd', proofs: payUsd2 }), 'kp4', ''); await storeSettled(K);
  await wait(150);
  ok(ansKp('kp4').status === 422 && K.W.balanceOf('usd') === kU1, 'and dollars sent to it after are refused', JSON.stringify(ansKp('kp4')));
  // nothing pairs a request that is not open here, nor one with itself
  const lone = K.W.decodeRequest(K.W.paymentRequest(10, { unit: 'sat', twin: 'ffffffffffffffff' })) || {};
  ok(!!lone.id && !('twin' in (openK()[lone.id] || {})), 'a request named the twin of one not open here is made unpaired');

  // a cashier on the code for both takes sats and dollars, each in its own unit, and the keeper takes both in
  ok(C.W.mintUrl === HOME && C.W.tillCashier() === null, '(set-up) the cashier is home, out of the till', C.W.mintUrl);
  const jBoth = await C.W.tillJoin(bothCode.text);
  ok(jBoth && jBoth.pass.unit === 'both' && C.W.mintUrl === USDM, 'the cashier joins the code for both, at its default', C.W.mintUrl);
  await P.W.connect(USDM, { remember: true });
  await P.W.claim((await P.W.invoice(300, '')).hash);
  await P.W.claim((await P.W.invoice(800, '', { unit: 'usd' })).hash);
  const cbSat = C.W.decodeRequest(C.W.paymentRequest(30, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const cbUsd = C.W.decodeRequest(C.W.paymentRequest(150, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const saleKeyOf = (rq) => tillSaleKey(bothPass.lock, (C.store('foxy.req.open', {})[rq.id] || {}).tillNonce || '00'.repeat(16));
  ok(cbSat.unit === 'sat' && cbSat.lockTo === saleKeyOf(cbSat) && JSON.stringify(cbSat.mints) === JSON.stringify([USDM, HOME]),
    'its sat request: locked to the keeper, at both mints', JSON.stringify([cbSat.unit, cbSat.mints]));
  ok(cbUsd.unit === 'usd' && cbUsd.lockTo === saleKeyOf(cbUsd) && cbUsd.lockTo !== cbSat.lockTo && JSON.stringify(cbUsd.mints) === JSON.stringify([USDM]),
    'its dollar request: locked to the keeper, at the dollar mint alone', JSON.stringify([cbUsd.unit, cbUsd.mints]));
  const cbInv = await C.W.invoice(150, '', { unit: 'usd', lockPub: bothPass.lock }).then((q) => q, (e) => ({ no: e.message }));
  ok(!cbInv.no && cbInv.unit === 'usd', 'and a dollar invoice is made for it, in the unit of the receive', cbInv.no || JSON.stringify(cbInv.unit));
  const pbSat = proofsOf(P, (await P.W.sendToken(30, { unit: 'sat', lockTo: cbSat.lockTo })).token);
  const pbUsd = proofsOf(P, (await P.W.sendToken(150, { unit: 'usd', lockTo: cbUsd.lockTo })).token);
  relay = [];
  await C.W._requestPaid(JSON.stringify({ id: cbSat.id, mint: USDM, unit: 'sat', proofs: pbSat }), 'cb1', ''); await storeSettled(C);
  await C.W._requestPaid(JSON.stringify({ id: cbUsd.id, mint: USDM, unit: 'usd', proofs: pbUsd }), 'cb2', ''); await storeSettled(C);
  const ansB = (k) => C.said.answers.find((a) => a.answer === k) || {};
  ok(ansB('cb1').status === 200 && ansB('cb2').status === 200, 'the cashier takes a sat payment and a dollar one on the one code', JSON.stringify([ansB('cb1'), ansB('cb2')]));
  const obSat = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + cbSat.id) || {};
  const obUsd = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + cbUsd.id) || {};
  ok(obSat.unit === 'sat' && obSat.amount === 30 && obUsd.unit === 'usd' && obUsd.amount === 150 && obUsd.passId === bothPass.id,
    'into the outbox, each in its own unit, for the keeper', JSON.stringify([[obSat.unit, obSat.amount], [obUsd.unit, obUsd.amount]]));
  const cbUsd40 = C.W.decodeRequest(C.W.paymentRequest(40, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const tokUsd = await P.W.sendToken(40, { unit: 'usd', lockTo: cbUsd40.lockTo });
  const tookUsd = await C.W.tillTakeToken(tokUsd.token).then((r) => r, (e) => ({ no: e.message }));
  ok(tookUsd.till === true && tookUsd.unit === 'usd' && tookUsd.amount === 40, 'a dollar token scanned at the till is taken for the keeper too', tookUsd.no || JSON.stringify(tookUsd));
  await until(() => relay.length >= 3);
  const kbSat = K.W.balanceOf('sat'), kbUsd = K.W.balanceOf('usd');
  const bodiesB = relay.map((r) => r.body).filter((b) => { try { return JSON.parse(b).id.indexOf('till:' + bothPass.id + ':') === 0; } catch (e) { return false; } });
  const tookB = [];
  for (const b of bodiesB) tookB.push(await K.W._tillArrived(bothPass.id, b));
  await until(() => K.W.balanceOf('usd') >= kbUsd + 190);
  ok(bodiesB.length === 3 && tookB.every((x) => x === 'taken') && K.W.balanceOf('sat') === kbSat + 30 && K.W.balanceOf('usd') === kbUsd + 190,
    'the keeper takes all three in: 30 sats and $1.90, each into its own balance', JSON.stringify([tookB, K.W.balanceOf('sat') - kbSat, K.W.balanceOf('usd') - kbUsd]));
  const eurBody = Object.assign(JSON.parse(bodiesB[0] || '{}'), { unit: 'eur' });
  ok((await K.W._tillArrived(bothPass.id, JSON.stringify(eurBody))) === 'refused', 'and a delivery in neither unit is refused');
  // the cashier's pair, both locked to the keeper: the dollar half paid goes to the outbox in dollars, and the sat half is closed
  const cpSatText = C.W.paymentRequest(20, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till', kept: true });
  const cpSat = C.W.decodeRequest(cpSatText) || {};
  const cpUsd = C.W.decodeRequest(C.W.paymentRequest(100, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till', kept: true, twin: cpSatText })) || {};
  const openC = () => C.store('foxy.req.open', {});
  ok(cpSat.lockTo === saleKeyOf(cpSat) && cpUsd.lockTo === saleKeyOf(cpUsd) && cpSat.lockTo !== cpUsd.lockTo && openC()[cpSat.id].twin === cpUsd.id && openC()[cpUsd.id].twin === cpSat.id,
    'a cashier’s pair: each locked to a key of its own, each naming the other', JSON.stringify([cpSat.lockTo, cpUsd.lockTo]));
  const cpPayUsd = proofsOf(P, (await P.W.sendToken(100, { unit: 'usd', lockTo: cpUsd.lockTo })).token);
  await C.W._requestPaid(JSON.stringify({ id: cpUsd.id, mint: USDM, unit: 'usd', proofs: cpPayUsd }), 'cp1', ''); await storeSettled(C);
  const obCp = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + cpUsd.id) || {};
  ok(ansB('cp1').status === 200 && obCp.unit === 'usd' && obCp.amount === 100 && openC()[cpSat.id] && openC()[cpSat.id].twinPaid === cpUsd.id,
    'its dollar half paid: into the outbox in dollars, for the keeper, and the sat half closed', JSON.stringify([ansB('cp1'), obCp.unit, obCp.amount, openC()[cpSat.id]]));
  const cpPaySat = proofsOf(P, (await P.W.sendToken(20, { unit: 'sat', lockTo: cpSat.lockTo })).token);
  await C.W._requestPaid(JSON.stringify({ id: cpSat.id, mint: USDM, unit: 'sat', proofs: cpPaySat }), 'cp2', ''); await storeSettled(C);
  ok(ansB('cp2').status === 422 && /already been paid/.test(ansB('cp2').text) && !C.store('foxy.till.outbox', []).some((r) => r.hash === 'till-' + cpSat.id),
    'a payment to the closed sat half after: refused as already paid, nothing in the outbox', JSON.stringify(ansB('cp2')));
  /* ---- one payment pays a sale: in its own unit at face, or in the other unit its code takes at what it is worth at the
   * till's fresh bitcoin price, rounded down. Payments are never added up. One that does not pay the sale (short, at a
   * mint it did not name, with no fresh price, the other unit toward a sale with no amount) is locked to the keeper and
   * nobody else could ever spend it, so it is taken for the keeper; but it counts nothing, carries no tip, is marked no
   * sale for the keeper to give back, and the sale stays open asking its whole price. Open or closed, by post or scan. ---- */
  await P.W.claim((await P.W.invoice(70000, '')).hash);
  await P.W.claim((await P.W.invoice(1500, '', { unit: 'usd' })).hash);
  const issuedOf = (rq) => (C.store('foxy.till.issued', []) || []).find((x) => x.k === rq.lockTo) || {};
  const outOf = (h) => (C.store('foxy.till.outbox', []) || []).find((r) => r.hash === h) || {};
  const takeT = (t) => C.W.tillTakeToken(t).then((r) => r, (e) => ({ no: e.message }));
  const priceAt = (rate, at) => { C.W._rate = rate; C.W._rateAt = at; };
  const bodyOf = (n) => { const r = relay.find((x) => { try { return JSON.parse(x.body).id === 'till:' + bothPass.id + ':' + n; } catch (e) { return false; } }); return r ? r.body : ''; };
  const arrive = async (row) => {
    await until(() => !!bodyOf(row.n), 3000);
    const body = bodyOf(row.n);
    const got = body ? await K.W._tillArrived(bothPass.id, body) : 'no body';
    return { got, body: body ? JSON.parse(body) : {} };
  };
  priceAt(100000, Date.now());   // a bitcoin at $100,000: 1,000 sats are $1.00
  const wuReq = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const wsReq = C.W.decodeRequest(C.W.paymentRequest(1000, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till' })) || {};
  ok(JSON.stringify(issuedOf(wuReq).mints) === JSON.stringify([USDM]) && issuedOf(wuReq).unit === 'usd' && !('mints' in issuedOf(wsReq)) && issuedOf(wsReq).unit === 'sat',
    'a sale’s note keeps its unit, and the mints it named where they are not the code’s own', JSON.stringify([issuedOf(wuReq), issuedOf(wsReq)]));
  relay = [];
  // the same number in the other unit: 500 sats for a $5.00 sale are worth $0.50 here, and pay nothing
  const wuTok = await P.W.sendToken(500, { unit: 'sat', lockTo: wuReq.lockTo });
  const wuTook = await takeT(wuTok.token);
  ok(wuTook.unit === 'sat' && wuTook.amount === 500 && wuTook.short === true && wuTook.value === 50 && wuTook.asked === 500
     && wuTook.notFor === 'That payment is ₿ 500, worth $ 0.50 at this till’s bitcoin price, and this sale is $ 5.00.'
     && (wuReq.id in openC()) && !issuedOf(wuReq).paidAt && !issuedOf(wuReq).got,
    '500 sats locked to a $5.00 sale, a bitcoin at $100,000: worth $0.50, taken for the keeper as sats, the sale not paid and still open', JSON.stringify([wuTook, issuedOf(wuReq)]));
  const wuRow = outOf(wuTook.hash);
  ok(wuRow.unit === 'sat' && wuRow.amount === 500 && !wuRow.tip && wuRow.notSale === true && !wuRow.forUnit && wuRow.nonce === issuedOf(wuReq).n,
    'into the outbox in sats, with its key’s nonce, no tip, marked no sale', JSON.stringify(wuRow));
  const kWu = K.W.balanceOf('sat');
  const wuArr = await arrive(wuRow);
  ok(wuArr.got === 'taken' && wuArr.body.notSale === true && K.W.balanceOf('sat') === kWu + 500,
    'and the keeper takes it into sats, its own money, told it is no sale', wuArr.got + ' ' + JSON.stringify(wuArr.body.notSale) + ' ' + (K.W.balanceOf('sat') - kWu));
  const kNo = (K.store('foxy.cashu.log', []) || []).filter((e) => e && e.dir === 'in' && e.till && e.tillNotSale);
  ok(kNo.length === 1 && kNo[0].sats === 500 && !kNo[0].tillFor, 'the keeper’s row of it says no sale, to give back', JSON.stringify(kNo.map((e) => [e.sats, e.tillNotSale])));
  const cNo = (C.store('foxy.till.session', []) || []).find((e) => e && e.hash === wuTook.hash) || {};
  ok(cNo.tillNotSale === true && cNo.forKeeper === true, 'and so does the cashier’s', JSON.stringify(cNo));
  // short by more than a rounding: 4,989 sats are $4.989, counted as $4.98, rounded down, never up, and two cents short
  const wu4989 = await takeT((await P.W.sendToken(4989, { unit: 'sat', lockTo: wuReq.lockTo })).token);
  ok(wu4989.short === true && wu4989.value === 498 && /worth \$ 4\.98/.test(wu4989.notFor) && (wuReq.id in openC()) && !issuedOf(wuReq).paidAt,
    '4,989 sats are counted as $4.98, rounded down: two cents short, the sale still open', JSON.stringify(wu4989));
  // one payment worth the price pays it, in its own unit
  const wuPay = await takeT((await P.W.sendToken(5000, { unit: 'sat', lockTo: wuReq.lockTo })).token);
  const wuIss = issuedOf(wuReq);
  ok(wuPay.unit === 'sat' && wuPay.amount === 5000 && !wuPay.short && !wuPay.notFor && wuPay.value === 500 && wuPay.forUnit === 'usd' && wuPay.rate === 100000
     && !(wuReq.id in openC()) && wuIss.paidAt > 0,
    '5,000 sats, worth $5.00, pay the $5.00 sale and close it, the payments before it counting nothing', JSON.stringify([wuPay, wuIss]));
  ok(wuIss.got === 500 && wuIss.gotUnit === 'sat' && wuIss.gotAmount === 5000 && wuIss.rate === 100000,
    'the sale’s note says what paid it: $5.00, as 5,000 sats at $100,000', JSON.stringify(wuIss));
  const wuPayRow = outOf(wuPay.hash);
  ok(wuPayRow.unit === 'sat' && wuPayRow.amount === 5000 && wuPayRow.forUnit === 'usd' && wuPayRow.value === 500 && wuPayRow.rate === 100000 && !wuPayRow.notSale,
    'its outbox row is in sats, and says the sale’s unit, what it counted as there and the price', JSON.stringify(wuPayRow));
  const kPay0 = K.W.balanceOf('sat'), kPayU = K.W.balanceOf('usd');
  const wuPayArr = await arrive(wuPayRow);
  ok(wuPayArr.got === 'taken' && wuPayArr.body.forUnit === 'usd' && wuPayArr.body.value === 500 && wuPayArr.body.rate === 100000 && !wuPayArr.body.notSale
     && K.W.balanceOf('sat') === kPay0 + 5000 && K.W.balanceOf('usd') === kPayU,
    'the keeper gets the 5,000 sats as sats, nothing turned into dollars', JSON.stringify([wuPayArr.got, wuPayArr.body.forUnit, K.W.balanceOf('sat') - kPay0, K.W.balanceOf('usd') - kPayU]));
  const kFor = (K.store('foxy.cashu.log', []) || []).filter((e) => e && e.dir === 'in' && e.till && e.tillFor === 'usd');
  ok(kFor.length === 1 && kFor[0].sats === 5000 && kFor[0].tillValue === 500 && kFor[0].tillRate === 100000 && !kFor[0].tillNotSale,
    'and the keeper’s row says it paid a $5.00 sale at $100,000', JSON.stringify(kFor));
  // one more to the paid key: extra, no sale, whatever its unit
  const wuExtra = await takeT((await P.W.sendToken(40, { unit: 'usd', lockTo: wuReq.lockTo })).token);
  ok(wuExtra.extra === true && !wuExtra.notFor && outOf(wuExtra.hash).notSale === true && !outOf(wuExtra.hash).tip,
    'a payment to a sale paid already is extra, taken for the keeper and marked no sale', JSON.stringify([wuExtra, outOf(wuExtra.hash)]));
  // the other way round: dollars to a sale asked in sats, at the same price
  const ws99 = await takeT((await P.W.sendToken(99, { unit: 'usd', lockTo: wsReq.lockTo })).token);
  ok(ws99.unit === 'usd' && ws99.short === true && ws99.value === 990 && ws99.notFor === 'That payment is $ 0.99, worth ₿ 990 at this till’s bitcoin price, and this sale is ₿ 1,000.'
     && (wsReq.id in openC()) && !issuedOf(wsReq).paidAt,
    '99 cents to a 1,000-sat sale are worth 990 sats: short, still open', JSON.stringify(ws99));
  const wsPay = await takeT((await P.W.sendToken(100, { unit: 'usd', lockTo: wsReq.lockTo })).token);
  ok(wsPay.unit === 'usd' && !wsPay.short && wsPay.value === 1000 && wsPay.forUnit === 'sat' && !(wsReq.id in openC()) && issuedOf(wsReq).paidAt > 0 && issuedOf(wsReq).got === 1000,
    'and $1.00 to it, worth 1,000 sats, pays it', JSON.stringify([wsPay, issuedOf(wsReq)]));
  // no fresh price: a price over a day old, or none, counts nothing in the other unit
  const stReq = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  priceAt(100000, Date.now() - 25 * 3600 * 1000);
  const stOld = await takeT((await P.W.sendToken(6000, { unit: 'sat', lockTo: stReq.lockTo })).token);
  ok(stOld.notFor === 'This till has no fresh bitcoin price, so it can’t count sats toward a sale in dollars.' && stOld.short === true && stOld.value === 0
     && (stReq.id in openC()) && !issuedOf(stReq).paidAt && outOf(stOld.hash).notSale === true && !outOf(stOld.hash).forUnit,
    'a price a day and more old: 6,000 sats to a $5.00 sale are taken for the keeper and count nothing', JSON.stringify(stOld));
  priceAt(null, 0);
  const stNone = await takeT((await P.W.sendToken(6000, { unit: 'sat', lockTo: stReq.lockTo })).token);
  ok(/no fresh bitcoin price/.test(stNone.notFor) && (stReq.id in openC()) && !issuedOf(stReq).paidAt, 'no price at all: the same', JSON.stringify(stNone));
  const stUsd = await takeT((await P.W.sendToken(500, { unit: 'usd', lockTo: stReq.lockTo })).token);
  ok(!stUsd.notFor && !stUsd.short && issuedOf(stReq).paidAt > 0, 'its own unit needs no price: $5.00 pays it', JSON.stringify(stUsd));
  priceAt(100000, Date.now());
  /* ---- a sale asked in dollars with no route (red team 2026-11-12 till M1; the keeper, 2026-11-19: "if more different
   * than 2%, ask"). It went out for no amount, and one sat closed a $5.00 sale. Now it asks in sats at the cashier's last
   * price, says that price beside the dollars, and a payment more than 2% under it is the cashier's to say. ---- */
  const wzText = C.W.paymentRequest(0, { usd: 90, lockPub: bothPass.lock, purpose: 'till' });
  const wzReq = C.W.decodeRequest(wzText) || {};
  ok(wzReq.unit === 'sat' && wzReq.amount === 900 && wzReq.usd === 90 && wzReq.theirRate === 100000 && !wzReq.theirRateAt
     && /^\$0\.90 · foxy1 usd=90 rate=100000$/.test(wzReq.description)
     && openC()[wzReq.id].tillUsd === 90 && openC()[wzReq.id].tillRate === 100000 && issuedOf(wzReq).amount === 900
     && issuedOf(wzReq).askUsd === 90 && issuedOf(wzReq).askRate === 100000,
    'M1: $0.90 asked with no figure in sats is asked as 900 sats at the cashier’s last price, with the dollars and that price said, and no time', JSON.stringify([wzReq.amount, wzReq.description, issuedOf(wzReq)]));
  const o0 = outN();
  const wz1Tok = (await P.W.sendToken(1, { unit: 'sat', lockTo: wzReq.lockTo })).token;
  const wz1 = await takeT(wz1Tok);
  ok(wz1.ask === true && wz1.amount === 1 && wz1.asked === 900 && wz1.priced && wz1.priced.rate === 100000 && outN() === o0 && (wzReq.id in openC()) && !issuedOf(wzReq).paidAt
     && wz1.words === 'Paid $ 0.00 of $ 0.90 (₿ 1 of ₿ 900).\nPriced offline at $ 100,000 a bitcoin.',
    'M1: one sat scanned for it is put to the cashier, and nothing is taken until they answer', JSON.stringify(wz1));
  const wz1No = await C.W.tillTakeToken(wz1Tok, { short: 'not' }).then((r) => r, (e) => ({ no: e.message }));
  ok(wz1No.short === true && /this sale is ₿ 900/.test(wz1No.notFor) && outOf(wz1No.hash).notSale === true && (wzReq.id in openC()) && !issuedOf(wzReq).paidAt,
    'M1: NOT PAID: taken for the keeper as no sale, the sale still open', JSON.stringify(wz1No));
  const wzUsd = await takeT((await P.W.sendToken(25, { unit: 'usd', lockTo: wzReq.lockTo })).token);
  ok(wzUsd.ask === true && wzUsd.value === 250 && wzUsd.forUnit === 'sat' && (wzReq.id in openC())
     && wzUsd.words === 'Paid $ 0.25 of $ 0.90. The sale is ₿ 900.\nPriced offline at $ 100,000 a bitcoin.',
    'M1: 25 cents, worth 250 sats, is put to the cashier too, in dollars', JSON.stringify(wzUsd));
  // in the sale's own unit its figure is exact (review of 9a4478a1, L1): 885 sats for 900 is put to the cashier
  const wzSame = await takeT((await P.W.sendToken(885, { unit: 'sat', lockTo: wzReq.lockTo })).token);
  ok(wzSame.ask === true && (wzReq.id in openC()) && !issuedOf(wzReq).paidAt,
    'M1 (L1): 885 sats for a sale asked as 900 sats, its own unit, is not within any slack: the cashier is asked', JSON.stringify(wzSame));
  // in the other unit, at this till's price now, within 2% under pays it
  const wzNear = await takeT((await P.W.sendToken(89, { unit: 'usd', lockTo: wzReq.lockTo })).token);
  ok(!wzNear.ask && !wzNear.short && !wzNear.notFor && wzNear.value === 890 && !(wzReq.id in openC()) && issuedOf(wzReq).paidAt > 0,
    'M1: 89 cents, worth 890 sats, within 2% under 900, pay it with nothing asked', JSON.stringify(wzNear));
  const wyReq = C.W.decodeRequest(C.W.paymentRequest(0, { usd: 500, lockPub: bothPass.lock, purpose: 'till' })) || {};
  const wyTok = (await P.W.sendToken(4000, { unit: 'sat', lockTo: wyReq.lockTo })).token;
  const wyAsk = await takeT(wyTok);
  const wyYes = await C.W.tillTakeToken(wyTok, { short: 'paid' }).then((r) => r, (e) => ({ no: e.message }));
  ok(wyAsk.ask === true && !wyYes.short && !wyYes.notFor && !(wyReq.id in openC()) && issuedOf(wyReq).paidAt > 0 && outOf(wyYes.hash).notSale !== true,
    'M1: TAKE AS PAID: 4,000 sats for a $5.00 sale asked at 5,000 close it, as a sale', JSON.stringify([wyAsk.ask, wyYes]));
  // by post: within 2% pays; further under waits on the cashier, whose yes pays and whose no keeps the sale open
  await P.W.claim((await P.W.invoice(40000, '')).hash);
  await P.W.claim((await P.W.invoice(2000, '', { unit: 'usd' })).hash);
  const asks = [];
  let askSay = null;
  C.W.onRequestPaid((ev) => { if (ev.stage === 'ask') { asks.push(ev); if (askSay !== null) setTimeout(() => ev.decide(askSay), 5); } });
  C.W._tillAskMs = 300;
  const pReq = () => C.W.decodeRequest(C.W.paymentRequest(0, { usd: 500, lockPub: bothPass.lock, purpose: 'till' })) || {};
  const postP = async (rq, n, k) => {
    const pr = proofsOf(P, (await P.W.sendToken(n, { unit: 'sat', lockTo: rq.lockTo })).token);
    await C.W._requestPaid(JSON.stringify({ id: rq.id, mint: USDM, unit: 'sat', proofs: pr }), k, ''); await storeSettled(C);
    return ansB(k);
  };
  const pa = pReq();
  const paUsd = proofsOf(P, (await P.W.sendToken(495, { unit: 'usd', lockTo: pa.lockTo })).token);
  await C.W._requestPaid(JSON.stringify({ id: pa.id, mint: USDM, unit: 'usd', proofs: paUsd }), 'm1a', ''); await storeSettled(C);
  const paNear = ansB('m1a');
  ok(paNear.status === 200 && !(pa.id in openC()) && issuedOf(pa).paidAt > 0 && asks.length === 0,
    'M1: by post, $4.95 (4,950 sats at the till’s price) to a sale asked at 5,000 sats pays it with nothing asked', JSON.stringify(paNear));
  // in its own unit, 4,900 sats for 5,000 is short: asked, and with no answer, not paid (review of 9a4478a1, W2)
  const pe = pReq();
  const peSame = await postP(pe, 4900, 'm1e');
  ok(peSame.status === 422 && asks.length === 1 && (pe.id in openC()) && !issuedOf(pe).paidAt,
    'M1 (L1): by post, 4,900 sats to a sale asked at 5,000 sats, its own unit, is put to the cashier, and unanswered is not paid', JSON.stringify(peSame));
  asks.length = 0;
  const pb = pReq();
  askSay = true;
  const pbYes = await postP(pb, 1000, 'm1b');
  ok(pbYes.status === 200 && asks.length === 1 && asks[0].asked === 5000 && asks[0].amount === 1000 && /^Paid \$ 1\.00 of \$ 5\.00 \(₿ 1,000 of ₿ 5,000\)\.\nPriced offline at \$ 100,000 a bitcoin\.$/.test(asks[0].words)
     && !(pb.id in openC()) && issuedOf(pb).paidAt > 0 && outOf('till-' + pb.id).notSale !== true,
    'M1: by post, 1,000 sats to it are put to the cashier; TAKE AS PAID answers the payer 200 and closes the sale', JSON.stringify([pbYes, asks.length]));
  const pc = pReq();
  askSay = false;
  const pcNo = await postP(pc, 1000, 'm1c');
  const lastOut = () => (C.store('foxy.till.outbox', []) || []).slice(-1)[0] || {};
  ok(pcNo.status === 422 && /doesn’t cover this sale/.test(pcNo.text) && (pc.id in openC()) && !issuedOf(pc).paidAt && lastOut().notSale === true
     && lastOut().amount === 1000 && lastOut().hash !== 'till-' + pc.id,
    'M1: NOT PAID by post: taken for the keeper as no sale, on a row of its own, the payer refused in words, the sale still open', JSON.stringify(pcNo));
  // the whole price after it, to the same sale: its own row, under the sale's own hash, and paid (review of 9a4478a1, H1b)
  askSay = null;
  const pcPay = await postP(pc, 5000, 'm1c2');
  const pcRows = (C.store('foxy.till.session', []) || []).filter((e) => e.till && e.tillPass === bothPass.id && (e.hash === 'till-' + pc.id || e.sats === 1000 && e.tillNotSale));
  ok(pcPay.status === 200 && !(pc.id in openC()) && outOf('till-' + pc.id).amount === 5000 && outOf('till-' + pc.id).notSale !== true
     && pcRows.filter((e) => e.hash === 'till-' + pc.id).length === 1,
    'M1 (H1b): the whole price after a NOT PAID pays the sale on a row of its own; the NOT PAID row is another', JSON.stringify([pcPay, pcRows.map((e) => [e.hash.slice(0, 12), e.sats, !!e.tillNotSale])]));
  const pd = pReq();
  askSay = null;
  const pdNone = await postP(pd, 1000, 'm1d');
  ok(pdNone.status === 422 && (pd.id in openC()) && !issuedOf(pd).paidAt, 'M1: no answer from the cashier in time is NOT PAID', JSON.stringify(pdNone));
  /* a whole payment posted while a short one waits on the cashier waits for that answer, then pays the sale; it was
   * answered 409 at once, its ecash held by nobody (review of 9a4478a1, L3) */
  const pq = pReq();
  C.W._tillAskMs = 250;
  const pqShort = proofsOf(P, (await P.W.sendToken(1000, { unit: 'sat', lockTo: pq.lockTo })).token);
  const pqWhole = proofsOf(P, (await P.W.sendToken(5000, { unit: 'sat', lockTo: pq.lockTo })).token);
  const pqFirst = C.W._requestPaid(JSON.stringify({ id: pq.id, mint: USDM, unit: 'sat', proofs: pqShort }), 'm1q1', '');
  await wait(40);
  await C.W._requestPaid(JSON.stringify({ id: pq.id, mint: USDM, unit: 'sat', proofs: pqWhole }), 'm1q2', '');
  await pqFirst; await storeSettled(C);
  const pqHeld = C.store('foxy.till.outbox', []).some((r) => (r.proofs || []).some((x) => x.secret === pqWhole[0].secret));
  ok(ansB('m1q1').status === 422 && ansB('m1q2').status === 200 && pqHeld && !(pq.id in openC()) && issuedOf(pq).paidAt > 0,
    'M1 (L3): a whole payment posted while a short one is asked about waits, then pays the sale', JSON.stringify([ansB('m1q1'), ansB('m1q2')]));
  // and one that waits while the short one is TAKEN AS PAID is the keeper's as extra, the payer told so
  const pr2 = pReq();
  askSay = true;
  const prShort = proofsOf(P, (await P.W.sendToken(1000, { unit: 'sat', lockTo: pr2.lockTo })).token);
  const prWhole = proofsOf(P, (await P.W.sendToken(5000, { unit: 'sat', lockTo: pr2.lockTo })).token);
  const prFirst = C.W._requestPaid(JSON.stringify({ id: pr2.id, mint: USDM, unit: 'sat', proofs: prShort }), 'm1r1', '');
  await wait(1);
  await C.W._requestPaid(JSON.stringify({ id: pr2.id, mint: USDM, unit: 'sat', proofs: prWhole }), 'm1r2', '');
  await prFirst; await storeSettled(C);
  const prRow = C.store('foxy.till.outbox', []).find((r) => (r.proofs || []).some((x) => x.secret === prWhole[0].secret)) || {};
  ok(ansB('m1r1').status === 200 && ansB('m1r2').status === 422 && /This sale was already paid\./.test(ansB('m1r2').text) && prRow.notSale === true,
    'M1 (L3): one waiting while the first is TAKEN AS PAID goes to the keeper as no sale, and the payer is told the sale was paid', JSON.stringify([ansB('m1r1'), ansB('m1r2')]));
  // over a tap nobody is asked: the tap's own check refuses a short payment before it is made, and the receiver's clock has no room
  const pt = pReq();
  askSay = true;
  const asksT = asks.length;
  const ptPr = proofsOf(P, (await P.W.sendToken(1000, { unit: 'sat', lockTo: pt.lockTo })).token);
  await C.W._requestPaid(JSON.stringify({ id: pt.id, mint: USDM, unit: 'sat', proofs: ptPr }), 'm1t', 'tap'); await storeSettled(C);
  ok(ansB('m1t').status === 422 && asks.length === asksT && (pt.id in openC()), 'M1 (M2): a short payment over a tap is not paid, with nobody asked', JSON.stringify(ansB('m1t')));
  askSay = null;
  /* R7 (review 2 of b19/till): a second short payment while the cashier is asked about the first is answered at once,
   * not after the first's question and a question of its own, which ran past the payer's thirty seconds */
  const p7 = pReq();
  C.W._tillAskMs = 400;
  const asks7 = asks.length;
  const p7a = proofsOf(P, (await P.W.sendToken(1000, { unit: 'sat', lockTo: p7.lockTo })).token);
  const p7b = proofsOf(P, (await P.W.sendToken(1100, { unit: 'sat', lockTo: p7.lockTo })).token);
  const p7first = C.W._requestPaid(JSON.stringify({ id: p7.id, mint: USDM, unit: 'sat', proofs: p7a }), 'm1u1', '');
  await until(() => asks.length > asks7, 2000);
  const t7 = Date.now();
  await C.W._requestPaid(JSON.stringify({ id: p7.id, mint: USDM, unit: 'sat', proofs: p7b }), 'm1u2', '');
  const fast7 = Date.now() - t7;
  const firstOpen7 = !ansB('m1u1').status;
  await p7first; await storeSettled(C);
  const p7row = C.store('foxy.till.outbox', []).find((r) => (r.proofs || []).some((x) => x.secret === p7b[0].secret)) || {};
  ok(ansB('m1u2').status === 422 && firstOpen7 && fast7 < 350 && asks.length === asks7 + 1 && p7row.notSale === true && ansB('m1u1').status === 422,
    'R7: a second short payment while the cashier is asked about the first is not paid at once, and not asked about', JSON.stringify({ fast7, firstOpen7, a: ansB('m1u1').status, b: ansB('m1u2').status }));
  /* R6: a payment to a sale's other half in the other currency, while a payment to the first is being taken, waits for
   * it, then pays (it was 409) */
  const q6a = pReq();
  const q6b = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till', twin: q6a.id })) || {};
  ok(!!openC()[q6a.id] && openC()[q6a.id].twin === q6b.id, '(set-up) a sale and its other half in dollars');
  askSay = null;   // nobody answers: the first is asked about for the whole clock, and the second comes meanwhile
  C.W._tillAskMs = 300;
  const q6short = proofsOf(P, (await P.W.sendToken(1000, { unit: 'sat', lockTo: q6a.lockTo })).token);
  const q6whole = proofsOf(P, (await P.W.sendToken(500, { unit: 'usd', lockTo: q6b.lockTo })).token);
  const q6first = C.W._requestPaid(JSON.stringify({ id: q6a.id, mint: USDM, unit: 'sat', proofs: q6short }), 'm1v1', '');
  await wait(30);
  await C.W._requestPaid(JSON.stringify({ id: q6b.id, mint: USDM, unit: 'usd', proofs: q6whole }), 'm1v2', '');
  await q6first; await storeSettled(C);
  ok(ansB('m1v1').status === 422 && ansB('m1v2').status === 200 && !(q6b.id in openC()) && issuedOf(q6b).paidAt > 0,
    'R6: the other half paid in dollars while the first is being taken waits for it, then pays the sale', JSON.stringify([ansB('m1v1'), ansB('m1v2')]));
  /* T1 (review 2, round 2): the first TAKEN AS PAID while a payment to the other half waits: the waiting one is read
   * against its own request's key, and taken for the keeper as no sale, the payer told the sale was paid. It was read
   * against the first request's key, refused with no keeper's mark, and taken by nobody. */
  const t1a = pReq();
  const t1b = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till', twin: t1a.id })) || {};
  askSay = true;
  C.W._tillAskMs = 300;
  const t1short = proofsOf(P, (await P.W.sendToken(1000, { unit: 'sat', lockTo: t1a.lockTo })).token);
  const t1whole = proofsOf(P, (await P.W.sendToken(500, { unit: 'usd', lockTo: t1b.lockTo })).token);
  const t1first = C.W._requestPaid(JSON.stringify({ id: t1a.id, mint: USDM, unit: 'sat', proofs: t1short }), 'm1w1', '');
  await wait(1);
  await C.W._requestPaid(JSON.stringify({ id: t1b.id, mint: USDM, unit: 'usd', proofs: t1whole }), 'm1w2', '');
  await t1first; await storeSettled(C);
  const t1held = C.store('foxy.till.outbox', []).find((r) => (r.proofs || []).some((x) => x.secret === t1whole[0].secret)) || {};
  ok(ansB('m1w1').status === 200 && ansB('m1w2').status === 422 && /^\[keeper\] This sale was already paid\./.test(ansB('m1w2').text || '')
     && t1held.notSale === true,
    'T1: the other half paid while the first was TAKEN AS PAID is read against its own key: taken for the keeper as no sale, the payer told the sale was paid',
    JSON.stringify([ansB('m1w1'), ansB('m1w2'), !!t1held.notSale]));
  askSay = null;
  askSay = null;
  C.W._requestPaidListeners.splice(C.W._requestPaidListeners.length - 1, 1);
  delete C.W._tillAskMs;
  // a phone that has never had a price makes no dollar request with no figure: it asks in sats only
  priceAt(null, 0);
  const noPx = C.W.paymentRequest(0, { usd: 500, lockPub: bothPass.lock, purpose: 'till' });
  const satsOk = C.W.paymentRequest(5000, { lockPub: bothPass.lock, purpose: 'till' });
  priceAt(100000, Date.now());
  ok(noPx === '' && !!satsOk, 'M1: with no bitcoin price ever seen, no dollar request is made; one in sats is', JSON.stringify([noPx, !!satsOk]));
  // by post: the request's own check holds the other unit to its worth the same way
  const poReq = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const post = async (n, k) => {
    const pr = proofsOf(P, (await P.W.sendToken(n, { unit: 'sat', lockTo: poReq.lockTo })).token);
    await C.W._requestPaid(JSON.stringify({ id: poReq.id, mint: USDM, unit: 'sat', proofs: pr }), k, ''); await storeSettled(C);
    return ansB(k);
  };
  // asked first over a tap: the same worth, before the payer makes anything
  const askT = (amount, unit) => {
    let out = null;
    const keep = C.W.tapTerms;
    C.W.tapTerms = (b) => { out = JSON.parse(b); return Promise.resolve('ok'); };
    C.W._tapQuote(JSON.stringify({ intend: { id: poReq.id, unit: unit || 'sat', amount, mint: USDM, locked: true } }));
    C.W.tapTerms = keep;
    return out || {};
  };
  const in4 = askT(4000), in5 = askT(5000);
  ok(in4.go === false && in4.why === 'That payment would be ₿ 4,000, worth $ 4.00 at this till’s bitcoin price. The request is for $ 5.00.' && in5.go === true,
    'a tap asking first: 4,000 sats for $5.00 told no, with their worth, before anything is made; 5,000 told go', JSON.stringify([in4, in5]));
  priceAt(100000, Date.now() - 25 * 3600 * 1000);
  const inOld = askT(9000);
  priceAt(100000, Date.now());
  ok(inOld.go === false && /no fresh bitcoin price/.test(inOld.why), 'and with a price over a day old, told no', JSON.stringify(inOld));
  // ecash that is not locked to the keeper is refused for that, whatever it is worth (a till makes no change)
  const poPlain = proofsOf(P, (await P.W.sendToken(5000, { unit: 'sat' })).token);
  await C.W._requestPaid(JSON.stringify({ id: poReq.id, mint: USDM, unit: 'sat', proofs: poPlain }), 'poP', ''); await storeSettled(C);
  ok(ansB('poP').status === 422 && /not locked to the keeper/.test(ansB('poP').text) && (poReq.id in openC()),
    '5,000 sats not locked to the keeper, posted to a $5.00 sale: refused as not locked, not as change', JSON.stringify(ansB('poP')));
  const po4 = await post(4000, 'po4');
  ok(po4.status === 422 && po4.text === 'That payment is ₿ 4,000, worth $ 4.00 at this till’s bitcoin price. The request was for $ 5.00.' && (poReq.id in openC()),
    '4,000 sats posted to a $5.00 sale: refused, saying what they are worth', JSON.stringify(po4));
  priceAt(100000, Date.now() - 25 * 3600 * 1000);
  const poOld = await post(6000, 'po6');
  ok(poOld.status === 422 && /no fresh bitcoin price/.test(poOld.text) && (poReq.id in openC()), 'with a price over a day old: refused', JSON.stringify(poOld));
  priceAt(100000, Date.now());
  const po5 = await post(5000, 'po5');
  const poRow = outOf('till-' + poReq.id);
  ok(po5.status === 200 && !(poReq.id in openC()) && poRow.unit === 'sat' && poRow.amount === 5000 && poRow.forUnit === 'usd' && poRow.value === 500 && poRow.rate === 100000
     && issuedOf(poReq).paidAt > 0 && issuedOf(poReq).got === 500 && issuedOf(poReq).gotUnit === 'sat',
    '5,000 sats posted to it pay it, in sats, with what they counted as and the price', JSON.stringify([po5, poRow, issuedOf(poReq)]));
  // a post in sats that pays a dollar sale with a tip: the tip goes in sats, at the price
  const ptReq = C.W.decodeRequest(C.W.paymentRequest(600, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till', tillTip: 100 })) || {};
  const ptPay = proofsOf(P, (await P.W.sendToken(6000, { unit: 'sat', lockTo: ptReq.lockTo })).token);
  await C.W._requestPaid(JSON.stringify({ id: ptReq.id, mint: USDM, unit: 'sat', proofs: ptPay }), 'pt6', ''); await storeSettled(C);
  const ptRow = outOf('till-' + ptReq.id);
  ok(ansB('pt6').status === 200 && ptRow.unit === 'sat' && ptRow.amount === 6000 && ptRow.tip === 1000 && ptRow.base === 5000 && ptRow.value === 600,
    '6,000 sats posted to a $6.00 sale with $1.00 of tip: the tip goes as 1,000 sats', JSON.stringify([ansB('pt6'), ptRow.tip, ptRow.base]));
  /* ---- a rounding's worth short: in the other unit, a payment's worth is worked out at a price and rounded down, so
   * the price paid exactly can come out a cent or a sat under. Up to one cent (a dollar sale) or one sat (a sat sale)
   * under still pays it, by scan, post or tap; never two, never a payment worth nothing, and never in the sale's own
   * unit, which is paid in full. ---- */
  await P.W.claim((await P.W.invoice(30000, '')).hash);
  await P.W.claim((await P.W.invoice(800, '', { unit: 'usd' })).hash);
  priceAt(100000, Date.now());
  const r1Req = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till', tillTip: 100 })) || {};
  const r1 = await takeT((await P.W.sendToken(4999, { unit: 'sat', lockTo: r1Req.lockTo })).token);
  const r1Row = outOf(r1.hash);
  ok(!r1.short && !r1.notFor && r1.value === 499 && r1.forUnit === 'usd' && !(r1Req.id in openC()) && issuedOf(r1Req).paidAt > 0 && issuedOf(r1Req).got === 499,
    'scanned: 4,999 sats to a $5.00 sale, worth $4.99 rounded down, a cent under: they pay it', JSON.stringify([r1, issuedOf(r1Req)]));
  ok(r1Row.unit === 'sat' && r1Row.amount === 4999 && !r1Row.notSale && r1Row.forUnit === 'usd' && r1Row.value === 499 && r1Row.tip === 1000,
    'and its outbox row is a sale, the $1.00 tip going as 1,000 sats', JSON.stringify(r1Row));
  // a cent under the price in dollars, to a dollar sale: its own unit, no rounding in it, so short
  const r2Req = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const r2 = await takeT((await P.W.sendToken(499, { unit: 'usd', lockTo: r2Req.lockTo })).token);
  ok(r2.short === true && !!r2.notFor && (r2Req.id in openC()) && !issuedOf(r2Req).paidAt && outOf(r2.hash).notSale === true,
    'scanned: $4.99 in dollars to a $5.00 sale: short, its own unit is paid in full', JSON.stringify(r2));
  // a sat sale paid in dollars: $1.00 at $100,010 is 999.9 sats, 999 rounded down, a sat under: it pays
  priceAt(100010, Date.now());
  const r3Req = C.W.decodeRequest(C.W.paymentRequest(1000, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const r3 = await takeT((await P.W.sendToken(100, { unit: 'usd', lockTo: r3Req.lockTo })).token);
  ok(!r3.short && !r3.notFor && r3.value === 999 && !(r3Req.id in openC()) && issuedOf(r3Req).paidAt > 0,
    'scanned: $1.00 to a 1,000-sat sale at $100,010, worth 999 sats: a sat under, it pays', JSON.stringify(r3));
  // at $100,200 the same dollar is 998 sats: two under, short
  priceAt(100200, Date.now());
  const r4Req = C.W.decodeRequest(C.W.paymentRequest(1000, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const r4 = await takeT((await P.W.sendToken(100, { unit: 'usd', lockTo: r4Req.lockTo })).token);
  ok(r4.short === true && r4.value === 998 && /worth ₿ 998/.test(r4.notFor) && (r4Req.id in openC()) && !issuedOf(r4Req).paidAt,
    'and at $100,200, worth 998 sats: two under, short, still open', JSON.stringify(r4));
  // 999 sats to a 1,000-sat sale: its own unit, short
  priceAt(100000, Date.now());
  const r5 = await takeT((await P.W.sendToken(999, { unit: 'sat', lockTo: r4Req.lockTo })).token);
  ok(r5.short === true && (r4Req.id in openC()) && !issuedOf(r4Req).paidAt, 'scanned: 999 sats to a 1,000-sat sale: short, its own unit is paid in full', JSON.stringify(r5));
  // a one-cent sale: 9 sats are worth $0.009, nothing rounded down, and a payment worth nothing pays nothing
  const r6Req = C.W.decodeRequest(C.W.paymentRequest(1, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const r6 = await takeT((await P.W.sendToken(9, { unit: 'sat', lockTo: r6Req.lockTo })).token);
  ok(r6.short === true && r6.value === 0 && (r6Req.id in openC()) && !issuedOf(r6Req).paidAt,
    'scanned: 9 sats to a one-cent sale are worth nothing: short, still open', JSON.stringify(r6));
  const r6b = await takeT((await P.W.sendToken(10, { unit: 'sat', lockTo: r6Req.lockTo })).token);
  ok(!r6b.short && r6b.value === 1 && !(r6Req.id in openC()), 'and 10 sats, worth one cent, pay it', JSON.stringify(r6b));
  // by post: the same
  const postTo = async (rq, n, unit, k) => {
    const pr = proofsOf(P, (await P.W.sendToken(n, { unit, lockTo: rq.lockTo })).token);
    await C.W._requestPaid(JSON.stringify({ id: rq.id, mint: USDM, unit, proofs: pr }), k, ''); await storeSettled(C);
    return ansB(k);
  };
  const p1Req = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const p1No = await postTo(p1Req, 4989, 'sat', 'tolP1');
  ok(p1No.status === 422 && /worth \$ 4\.98/.test(p1No.text) && (p1Req.id in openC()), 'posted: 4,989 sats to a $5.00 sale, two cents under: refused', JSON.stringify(p1No));
  const p1Ok = await postTo(p1Req, 4999, 'sat', 'tolP2');
  const p1Row = outOf('till-' + p1Req.id);
  ok(p1Ok.status === 200 && !(p1Req.id in openC()) && p1Row.value === 499 && p1Row.forUnit === 'usd' && issuedOf(p1Req).paidAt > 0,
    'posted: 4,999 sats to it, a cent under: taken, the sale paid', JSON.stringify([p1Ok, p1Row]));
  const p2Req = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const p2No = await postTo(p2Req, 499, 'usd', 'tolP3');
  ok(p2No.status === 422 && (p2Req.id in openC()), 'posted: $4.99 in dollars to a $5.00 sale: refused, its own unit is paid in full', JSON.stringify(p2No));
  priceAt(100010, Date.now());
  const p3Req = C.W.decodeRequest(C.W.paymentRequest(1000, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const p3Ok = await postTo(p3Req, 100, 'usd', 'tolP4');
  ok(p3Ok.status === 200 && !(p3Req.id in openC()), 'posted: $1.00 to a 1,000-sat sale at $100,010 (999 sats): taken', JSON.stringify(p3Ok));
  priceAt(100000, Date.now());
  // asked first over a tap: the same, before the payer makes anything
  const askFor = (rq, amount, unit) => {
    let out = null;
    const keep = C.W.tapTerms;
    C.W.tapTerms = (b) => { out = JSON.parse(b); return Promise.resolve('ok'); };
    C.W._tapQuote(JSON.stringify({ intend: { id: rq.id, unit, amount, mint: USDM, locked: true } }));
    C.W.tapTerms = keep;
    return out || {};
  };
  const t1Req = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const t4999 = askFor(t1Req, 4999, 'sat'), t4989 = askFor(t1Req, 4989, 'sat'), t499 = askFor(t1Req, 499, 'usd');
  ok(t4999.go === true && t4989.go === false && /worth \$ 4\.98/.test(t4989.why) && t499.go === false,
    'a tap asking first: 4,999 sats for $5.00 told go, 4,989 told no, $4.99 in dollars told no', JSON.stringify([t4999, t4989, t499]));
  priceAt(100010, Date.now());
  const t2Req = C.W.decodeRequest(C.W.paymentRequest(1000, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const tSat = [askFor(t2Req, 100, 'usd'), askFor(t2Req, 999, 'sat')];
  priceAt(100200, Date.now());
  tSat.push(askFor(t2Req, 100, 'usd'));
  priceAt(100000, Date.now());
  ok(tSat[0].go === true && tSat[1].go === false && tSat[2].go === false,
    'and for 1,000 sats: $1.00 at $100,010 told go, 999 sats told no, $1.00 at $100,200 told no', JSON.stringify(tSat));
  // and a request that is not a till's still takes its own unit only
  const plainReq = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lock: false })) || {};
  let plainNo = '';
  if (plainReq.id) {
    try { C.W.readPayment(JSON.stringify({ id: plainReq.id, mint: USDM, unit: 'sat', proofs: proofsOf(P, (await P.W.sendToken(9000, { unit: 'sat' })).token) })); }
    catch (e) { plainNo = e.message; }
  }
  ok(!!plainReq.id && plainNo === 'That payment is not in dollars.', 'a request that is not a till’s refuses the other unit, whatever it is worth', plainNo);
  // closed: the key's own note holds it the same
  const wiReq = C.W.decodeRequest(C.W.paymentRequest(130, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const wiSat = await P.W.sendToken(130, { unit: 'sat', lockTo: wiReq.lockTo });
  const wiUsd = await P.W.sendToken(130, { unit: 'usd', lockTo: wiReq.lockTo });
  const wtReq = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'usd', lockPub: bothPass.lock, purpose: 'till' })) || {};
  const wtSat = await P.W.sendToken(5000, { unit: 'sat', lockTo: wtReq.lockTo });
  const wmReq = C.W.decodeRequest(C.W.paymentRequest(40, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till' })) || {};
  await P.W.connect(HOME, { remember: true });
  await P.W.claim((await P.W.invoice(200, '')).hash);
  const wmHome = await P.W.sendToken(40, { unit: 'sat', lockTo: wmReq.lockTo });
  const wmHome2 = await P.W.sendToken(40, { unit: 'sat', lockTo: wmReq.lockTo });
  await P.W.connect(USDM, { remember: true });
  const nowW = C.window.Date.now;
  C.window.Date.now = () => nowW.call(C.window.Date) + 25 * 3600 * 1000;
  try {
    priceAt(100000, C.window.Date.now());
    C.W.paymentRequest(5, { unit: 'sat', lockPub: bothPass.lock, purpose: 'till' });
    ok(!(wiReq.id in openC()) && !(wmReq.id in openC()) && !(wtReq.id in openC()), '(set-up) twenty-five hours on, those requests have closed');
    const wiNo = await takeT(wiSat.token);
    ok(wiNo.notFor === 'That payment is ₿ 130, worth $ 0.13 at this till’s bitcoin price, and this sale is $ 1.30.' && wiNo.amount === 130 && !issuedOf(wiReq).paidAt && !issuedOf(wiReq).got,
      'a closed $1.30 sale: 130 sats locked to its key are worth $0.13, taken for the keeper, and pay nothing', JSON.stringify([wiNo, issuedOf(wiReq)]));
    const wiOk = await takeT(wiUsd.token);
    ok(wiOk.unit === 'usd' && !wiOk.notFor && !wiOk.short && issuedOf(wiReq).paidAt > 0, 'and $1.30 in dollars to it pays it', JSON.stringify(wiOk));
    // a closed sale with a $1.00 tip in it, paid in sats: the tip rides on the paying payment, in sats, at the price
    const tRows = C.store('foxy.till.issued', []);
    tRows.forEach((x) => { if (x.k === wtReq.lockTo) x.tip = 100; });
    C.storage.setItem('foxy.till.issued', JSON.stringify(tRows));
    const wtOk = await takeT(wtSat.token);
    const wtRow = outOf(wtOk.hash);
    ok(!wtOk.notFor && wtOk.value === 500 && issuedOf(wtReq).paidAt > 0 && wtRow.tip === 1000 && wtRow.base === 4000 && wtRow.unit === 'sat',
      'a closed $5.00 sale with $1.00 of tip, paid with 5,000 sats: the tip goes as 1,000 sats, the sale as 4,000', JSON.stringify([wtOk, wtRow.tip, wtRow.base]));
    // a note naming the default alone: a sat token at HOME, the code's other mint, pays nothing toward it
    const rows = C.store('foxy.till.issued', []);
    rows.forEach((x) => { if (x.k === wmReq.lockTo) x.mints = [USDM]; });
    C.storage.setItem('foxy.till.issued', JSON.stringify(rows));
    const wmNo = await takeT(wmHome.token);
    ok(wmNo.notFor === 'That payment is not at the mint the request named.' && wmNo.amount === 40 && String(wmNo.mint).replace(/\/+$/, '') === HOME && !issuedOf(wmReq).paidAt,
      'a sat token at a mint its sale did not name: taken for the keeper there, and pays nothing', JSON.stringify(wmNo));
    // and one whose note names both (none written: the code's own) is paid there
    rows.forEach((x) => { if (x.k === wmReq.lockTo) delete x.mints; });
    C.storage.setItem('foxy.till.issued', JSON.stringify(rows));
    const wmOk = await takeT(wmHome2.token);
    ok(!wmOk.notFor && !wmOk.short && issuedOf(wmReq).paidAt > 0, 'with no mints on its note, the code’s own: the same token pays it', JSON.stringify(wmOk));
  } finally { C.window.Date.now = nowW; priceAt(100000, Date.now()); }

  await C.W.tillLeave();
  ok(C.W.mintUrl === HOME && C.W.tillCashier() === null, 'the cashier leaves for home', C.W.mintUrl);
  // (and forgets the dollar mint's keys, for the join below that finds a mint it never saw)
  { const c = C.store('foxy.cashu.mint.cache', {}); delete c[USDM]; C.storage.setItem('foxy.cashu.mint.cache', JSON.stringify(c)); }

  await K.W.tillKeeperClose();
  ok(K.W.mintUrl === MINT && K.store('foxy.till.keeper', null) === null, 'tillKeeperClose comes home and forgets the till', K.W.mintUrl);
  await K.W.tillKeeperOpen([MINT, HOME], MINT);

  // the cashier: a join loads the keys of every mint the code takes, and refuses one it cannot ask
  await P.W.connect(MINT, { remember: true });
  ok(C.W.mintUrl === HOME && C.W.tillCashier() === null, '(set-up) the cashier is home, out of the till', C.W.mintUrl);
  const withUsd = Object.assign({}, pass2, { mints: [MINT, USDM] });
  C.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
  const joinNo = await C.W.tillJoin(withUsd).then(() => '', (e) => e.message);
  ok(/usd\.test/.test(joinNo) && C.W.tillCashier() === null && C.W.mintUrl === HOME, 'with no route, a code naming a mint the cashier never saw is refused by name, nothing written', joinNo);
  C.W._privacy({ tor: 'up', progress: 100, everUp: true });
  await C.W.tillJoin(withUsd);
  ok(!!C.store('foxy.cashu.mint.cache', {})[USDM] && C.W.mintUrl === MINT, 'with one, the join puts that mint’s keys on file and goes to the default', C.W.mintUrl);
  await C.W.tillLeave();
  const j2 = await C.W.tillJoin(code2.text);
  const cache2 = C.store('foxy.cashu.mint.cache', {});
  ok(j2 && JSON.stringify(j2.pass.mints) === JSON.stringify([MINT, HOME]) && C.W.mintUrl === MINT && !!cache2[MINTc] && !!cache2[HOME],
    'joined by the two-mint code: at MINT, both mints’ keys on file', C.W.mintUrl);
  const cReq = C.W.decodeRequest(C.W.paymentRequest(30, { unit: 'sat', lockPub: pass2.lock, purpose: 'till' })) || {};
  ok(JSON.stringify(cReq.mints) === JSON.stringify([MINT, HOME]) && cReq.lockTo === tillSaleKey(pass2.lock, (C.store('foxy.req.open', {})[cReq.id] || {}).tillNonce),
    'the cashier’s request lists the code’s mints, locked to its own sale key', JSON.stringify(cReq.mints));
  // a token to a sale of the cashier's: a request asked for, its key the payer locks to (a payer who could not deliver shows it)
  const saleTok = async (n, ps, unit) => {
    const rq = C.W.decodeRequest(C.W.paymentRequest(n, { unit: unit || 'sat', lockPub: ps.lock, purpose: 'till' })) || {};
    return P.W.sendToken(n, { unit: unit || 'sat', lockTo: rq.lockTo });
  };
  await P.W.connect(HOME, { remember: true });
  const cHome = proofsOf(P, (await P.W.sendToken(30, { unit: 'sat', lockTo: cReq.lockTo })).token);
  relay = [];
  const cPile = await C.W.balanceSats();
  await C.W._requestPaid(JSON.stringify({ id: cReq.id, mint: HOME, unit: 'sat', proofs: cHome }), 'c1', ''); await storeSettled(C);
  await until(() => relay.length > 0);
  ok((C.said.answers.find((a) => a.answer === 'c1') || {}).status === 200, 'a HOME payment to the cashier is answered 200', JSON.stringify(C.said.answers.find((a) => a.answer === 'c1')));
  const cRow = C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + cReq.id) || {};
  ok(String(cRow.mint).replace(/\/+$/, '') === HOME && cRow.amount === 30 && cRow.passId === pass2.id && (await C.W.balanceSats()) === cPile,
    'into the outbox under HOME, for the keeper, nothing in the cashier’s pile', JSON.stringify({ m: cRow.mint, a: cRow.amount }));
  const cSent = relay.map((r) => JSON.parse(r.body)).find((b) => b.id === 'till:' + pass2.id + ':' + cRow.n) || {};
  ok(String(cSent.mint).replace(/\/+$/, '') === HOME && (C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + cReq.id) || {}).sentAt > 0,
    'and delivered, the body naming HOME', JSON.stringify({ id: cSent.id, m: cSent.mint }));
  const cScan = await saleTok(7, pass2);
  const cTook = await C.W.tillTakeToken(cScan.token);
  ok(cTook.till === true && cTook.amount === 7 && String(cTook.mint).replace(/\/+$/, '') === HOME, 'a HOME token scanned at the till is taken for the keeper, at HOME', JSON.stringify(cTook));
  await wait(80);
  const kHome2 = K.W.balanceAt(HOME), kMint2 = await K.W.balanceSats();
  const forK = relay.find((r) => JSON.parse(r.body).id === 'till:' + pass2.id + ':' + cRow.n);
  ok(!!forK, '(set-up) the delivery is on the relay');
  const kTake = forK ? await K.W._tillArrived(pass2.id, forK.body) : '';
  ok(kTake === 'taken' && K.W.balanceAt(HOME) === kHome2 + 30 && (await K.W.balanceSats()) === kMint2 && K.W.mintUrl === MINT,
    'the keeper takes it into HOME’s pile, staying at MINT', kTake + ', ' + K.W.balanceAt(HOME) + ' vs ' + kHome2);
  const kTill = K.store('foxy.cashu.log', []).filter((e) => e.till === true && String(e.mint).replace(/\/+$/, '') === HOME);
  ok(kTill.length >= 1 && kTill.some((e) => e.sats === 30 && e.who === 'cashier'), 'with a till row at HOME', JSON.stringify(kTill.map((e) => [e.sats, e.mint])));
  ok((await K.W._tillArrived(pass2.id, JSON.stringify(Object.assign(JSON.parse(forK.body), { mint: USDM })))) === 'refused', 'a delivery naming a mint the code does not take is refused');

  /* ---- one till at a time: a code that has not ended is not put over by another ---------------------------------- */
  // a sale asked for under the code worked now, its token not shown yet (a payer who could not deliver shows it later)
  const heldTok = await saleTok(11, pass2);
  const otherJoin = await C.W.tillJoin(made.text).then(() => '', (e) => String(e.message) + (e.tillOther ? ' [other]' : ''));
  const heldRow = C.W.tillCashier();
  ok(/another till/.test(otherJoin) && / \[other\]$/.test(otherJoin) && !!heldRow && heldRow.pass.id === pass2.id,
    'a second code while the one worked has not ended is refused, marked, and the till worked stays as it was', otherJoin + ' / ' + (heldRow && heldRow.pass.id));
  const otherText = await C.W.tillJoin(pass).then(() => '', (e) => String(e.message));
  ok(/another till/.test(otherText) && C.W.tillCashier().pass.id === pass2.id, 'by the decoded code as by its text', otherText);
  // said before any other mint of the new code is asked for: with no route, the words are still about the till worked
  C.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
  const otherFar = await C.W.tillJoin(Object.assign({}, pass, { mints: [MINT, 'https://x7.test'] })).then(() => '', (e) => String(e.message));
  C.W._privacy({ tor: 'up', progress: 100, everUp: true });
  ok(/another till/.test(otherFar) && C.W.tillCashier().pass.id === pass2.id, 'refused for the till worked before a mint the new code names is asked', otherFar);
  const heldTook = await C.W.tillTakeToken(heldTok.token).then((r) => r, (e) => ({ no: e.message }));
  ok(heldTook.till === true && heldTook.amount === 11, 'and a token to a sale under it is still taken for its keeper', JSON.stringify(heldTook));
  const sameAgain = await C.W.tillJoin(code2.text).then((r) => r.pass.id, (e) => e.message);
  ok(sameAgain === pass2.id && C.W.tillCashier().pass.id === pass2.id, 'the same code again is joined as before', sameAgain);
  // a code that has ended holds nothing: another is joined over it
  const endedRow = C.store('foxy.till.cashier', null);
  C.storage.setItem('foxy.till.cashier', JSON.stringify(Object.assign({}, endedRow, { pass: Object.assign({}, endedRow.pass, { exp: Math.floor(Date.now() / 1000) - 5 }) })));
  const overEnded = await C.W.tillJoin(pass).then((r) => r.pass.id, (e) => e.message);
  ok(overEnded === pass.id && C.W.tillCashier().pass.id === pass.id, 'a code that has ended is no hold: the next is joined', overEnded);
  await C.W.tillLeave();
  /* two codes joined at once: the one-mint code is written while the two-mint code still loads its other mint's keys,
   * and that one, coming to write after it, is refused rather than put over it */
  const both2 = await Promise.all([C.W.tillJoin(code2.text), C.W.tillJoin(pass)].map((j) => j.then((r) => r.pass.id, (e) => 'no: ' + e.message)));
  ok(both2[1] === pass.id && /^no: .*another till/.test(both2[0]) && C.W.tillCashier().pass.id === pass.id,
    'two codes joined at once: one is worked, the other refused, never one silently over the other', JSON.stringify(both2));
  await C.W.tillLeave();
  const backTo2 = await C.W.tillJoin(code2.text).then((r) => r.pass.id, (e) => e.message);
  ok(backTo2 === pass2.id && C.W.mintUrl === MINT, '(set-up) the cashier back on the two-mint code', backTo2 + ' at ' + C.W.mintUrl);

  /* ---- a code that copies the worked code's id, with another key or address, is another till -------------------- */
  {
    const oldTok = await saleTok(17, pass2);   // a sale asked for under the keeper's code; its payer shows the token later
    const stranger = page(PAYER_WORDS.replace('letter advice', 'abandon ability'));
    await stranger.W.connect(MINT, { remember: true });
    await stranger.W.primeLocks();
    const theirs = stranger.W.tillDecode((await stranger.W.tillPassMake({ unit: 'sat' })).text);
    const forged = enc(Object.assign({}, raw2, { lock: theirs.lock, to: theirs.to }));   // the keeper's id, mints and expiry
    const forgedNo = await C.W.tillJoin(forged).then((r) => 'joined ' + r.pass.id, (e) => String(e.message) + (e.tillOther ? ' [other]' : ''));
    const still = C.W.tillCashier();
    ok(/another till/.test(forgedNo) && / \[other\]$/.test(forgedNo) && still.pass.to === pass2.to && still.pass.lock === pass2.lock,
      'a code with the worked code’s id but another key and address is another till: refused, the keeper’s stays', forgedNo);
    const toOnly = await C.W.tillJoin(enc(Object.assign({}, raw2, { to: theirs.to }))).then(() => 'joined', (e) => String(e.message));
    const mintsOnly = await C.W.tillJoin(enc(Object.assign({}, raw2, { mints: [MINT] }))).then(() => 'joined', (e) => String(e.message));
    ok(/another till/.test(toOnly) && /another till/.test(mintsOnly) && C.W.tillCashier().pass.to === pass2.to,
      'so is one changing only the address, or only the mints', toOnly + ' / ' + mintsOnly);
    // left, then the copy joined: a late token to the keeper's old sale still goes to the keeper, not to the copy's address
    await C.W.tillLeave();
    const joinedCopy = await C.W.tillJoin(forged).then((r) => r.pass.to === theirs.to, (e) => e.message);
    const late = await C.W.tillTakeToken(oldTok.token).then((r) => r, (e) => ({ no: e.message }));
    const lateRow = C.store('foxy.till.outbox', []).filter((r) => r.passId === pass2.id && r.amount === 17).pop() || {};
    ok(joinedCopy === true && late.till === true && lateRow.to === pass2.to,
      'with the copy joined after leaving, a late token to one of the keeper’s sales is sent to the keeper’s address',
      JSON.stringify({ joinedCopy, late: late.no || late.amount, to: lateRow.to === pass2.to ? 'keeper' : lateRow.to === theirs.to ? 'STRANGER' : lateRow.to }));
    await C.W.tillLeave();
    const back = await C.W.tillJoin(code2.text).then((r) => r.pass.id, (e) => e.message);
    ok(back === pass2.id, '(set-up) the cashier back on the keeper’s two-mint code', back);
  }

  /* ---- a late token for a sale of a code the cashier left, that ended, or that is not the one worked now (hub red team
   * F4 a): it was refused ("This phone is not working a till"), and the payer's ecash, locked to the keeper, was stuck. It
   * is taken for that code's keeper, to the address its key was issued for. ---- */
  {
    const outRow = (n, id) => C.store('foxy.till.outbox', []).filter((r) => r.passId === id && r.amount === n).pop() || {};
    const lt = await saleTok(13, pass2);
    const plain = await P.W.sendToken(3, { unit: 'sat' });
    await C.W.tillLeave();
    ok(!!C.W.tillLateToken && C.W.tillLateToken(lt.token) === true && C.W.tillLateToken(plain.token) === false,
      'F4a: a token locked to a sale this phone issued is known as one after leaving; a plain one is not');
    const left = await C.W.tillTakeToken(lt.token).then((r) => r, (e) => ({ no: e.message }));
    const ltRow = outRow(13, pass2.id);
    ok(left.till === true && left.late === true && !left.notFor && ltRow.to === pass2.to && /^[0-9a-f]{32}$/.test(String(ltRow.nonce)),
      'F4a: after LEAVE, a token for a sale of the code left is taken for its keeper, to its address, with the sale’s nonce', JSON.stringify(left.no || left));
    // while working another code of the same keeper
    const back2 = await C.W.tillJoin(code2.text).then((r) => r.pass.id, (e) => e.message);
    const lt2 = await saleTok(14, pass2);
    await C.W.tillLeave();
    const onOther = await C.W.tillJoin(pass).then((r) => r.pass.id, (e) => e.message);
    const other = await C.W.tillTakeToken(lt2.token).then((r) => r, (e) => ({ no: e.message }));
    ok(back2 === pass2.id && onOther === pass.id && other.late === true && outRow(14, pass2.id).to === pass2.to,
      'F4a: working another code, a token for a sale of the first is taken for the first code’s keeper', JSON.stringify(other.no || other));
    await C.W.tillLeave();
    // and once the code has ended (the cashier's clock 73 hours on)
    await C.W.tillJoin(code2.text);
    const lt3 = await saleTok(15, pass2);
    const real = C.window.Date.now;
    C.window.Date.now = () => real.call(C.window.Date) + 73 * 3600 * 1000;
    let ended;
    try { ended = await C.W.tillTakeToken(lt3.token).then((r) => r, (e) => ({ no: e.message })); }
    finally { C.window.Date.now = real; }
    ok(ended.late === true && outRow(15, pass2.id).to === pass2.to,
      'F4a: and after the code has ended, the same', JSON.stringify(ended.no || ended));
    await C.W.tillLeave();

    /* ---- a key noted before keys carried their address (main-night F6): sent only where this phone knows that code's
     * address, never to whatever code with that id is worked now ---- */
    const code3 = await K.W.tillPassMake({ unit: 'sat' });
    const pass3 = K.W.tillDecode(code3.text);
    const raw3 = JSON.parse(Buffer.from(code3.text.slice(URL0.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    await C.W.tillJoin(code3.text);
    const strip = (tok) => {
      const k = lockOf(proofsOf(P, tok.token)[0]);
      const rows = C.store('foxy.till.issued', []);
      rows.forEach((r) => { if (r.k === k) { delete r.to; delete r.cm; } });
      C.storage.setItem('foxy.till.issued', JSON.stringify(rows));
    };
    const old1 = await saleTok(21, pass3); strip(old1);
    const old2 = await saleTok(22, pass3); strip(old2);
    // worked without a break since the key was issued: the code worked is the code that issued it
    const same3 = await C.W.tillTakeToken(old1.token).then((r) => r, (e) => ({ no: e.message }));
    ok(same3.till === true && outRow(21, pass3.id).to === pass3.to, 'F6: a key with no address, shown at the code worked since it was issued, goes to that code', JSON.stringify(same3.no || same3));
    await C.W.tillLeave();
    // a copy of its id with another address, joined after leaving: the address the code's sales went to before, never the copy's
    const evilTo = 'nprofile1' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(2);
    const copy3 = enc(Object.assign({}, raw3, { to: evilTo }));
    const joined3 = await C.W.tillJoin(copy3).then((r) => r.pass.to === evilTo, (e) => e.message);
    const via = await C.W.tillTakeToken(old2.token).then((r) => r, (e) => ({ no: e.message }));
    ok(joined3 === true && via.till === true && outRow(22, pass3.id).to === pass3.to,
      'F6: with a copy of its id joined after leaving, it goes to the address that code’s sales went to before', JSON.stringify({ via: via.no || via.amount, to: outRow(22, pass3.id).to === pass3.to ? 'keeper' : outRow(22, pass3.id).to }));
    await C.W.tillLeave();
    // and where this phone has sent nothing by that code, nowhere: refused, not sent to the copy
    const code4 = await K.W.tillPassMake({ unit: 'sat' });
    const raw4 = JSON.parse(Buffer.from(code4.text.slice(URL0.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    await C.W.tillJoin(code4.text);
    const old4 = await saleTok(23, K.W.tillDecode(code4.text)); strip(old4);
    await C.W.tillLeave();
    await C.W.tillJoin(enc(Object.assign({}, raw4, { to: evilTo })));
    const none4 = await C.W.tillTakeToken(old4.token).then((r) => r, (e) => ({ no: e.message }));
    ok(/no address for that till’s keeper/.test(String(none4.no)) && !C.store('foxy.till.outbox', []).some((r) => r.to === evilTo),
      'F6: with no address known for that code, the token is refused and nothing goes to the copy’s address', JSON.stringify(none4));
    await C.W.tillLeave();

    /* ---- a copy of the worked code changing only its end, currency or tips is another till (sweep LOW) ---- */
    await C.W.tillJoin(code3.text);
    const nowS3 = Math.floor(Date.now() / 1000);
    const tries3 = [{ exp: nowS3 + 72 * 3600 + 60 }, { unit: 'both' }, { tips: true }];
    const said3 = [];
    for (const t of tries3) said3.push(await C.W.tillJoin(enc(Object.assign({}, raw3, t))).then(() => 'joined', (e) => String(e.message) + (e.tillOther ? ' [other]' : '')));
    const held3 = C.W.tillCashier();
    ok(said3.every((x) => /another till.* \[other\]$/.test(x)) && held3.pass.exp === pass3.exp && held3.pass.unit === pass3.unit && !held3.pass.tips,
      'LOW: a copy of the worked code changing only its end, its currency or its tips is another till; the code worked stays as it was', JSON.stringify(said3));
    const again3 = await C.W.tillJoin(code3.text).then((r) => r.pass.id, (e) => e.message);
    ok(again3 === pass3.id, 'and the same code word for word is joined as before', again3);
    await C.W.tillLeave();
    runOut(code3.id); runOut(code4.id);
    const back = await C.W.tillJoin(code2.text).then((r) => r.pass.id, (e) => e.message);
    ok(back === pass2.id, '(set-up) the cashier back on the keeper’s two-mint code', back);
  }

  /* ---- a till's mints keep their keys, and fetch them again when they have gone (review, cache-evict) -------------- */
  const CACHE = 'foxy.cashu.mint.cache';
  const dropKeys = (ctx, m) => { const c = ctx.store(CACHE, {}); delete c[m]; ctx.storage.setItem(CACHE, JSON.stringify(c)); };
  // a cache full of other mints, HOME's entry the oldest of all: the oldest of the rest go, never a till mint's
  const filled = K.store(CACHE, {});
  const homeEntry = filled[HOME];
  for (let i = 0; i < 14; i++) filled['https://old' + i + '.test'] = Object.assign({}, homeEntry, { at: 1000 + i });
  filled[HOME] = Object.assign({}, homeEntry, { at: 10 });
  K.storage.setItem(CACHE, JSON.stringify(filled));
  await K.W.connect(MINT, { remember: true });
  const cacheNow = K.store(CACHE, {});
  ok(Object.keys(cacheNow).length === 12 && !!cacheNow[HOME] && !!cacheNow[MINTc] && !cacheNow['https://old0.test'] && !!cacheNow['https://old13.test'],
    'a full mint cache keeps twelve, dropping the oldest of the rest and never the open till’s mints', Object.keys(cacheNow).join(' '));
  await K.W.tillKeeperClose();
  filled[HOME] = Object.assign({}, cacheNow[HOME], { at: 10 });
  K.storage.setItem(CACHE, JSON.stringify(Object.assign({}, cacheNow, { 'https://old0.test': filled['https://old0.test'], [HOME]: filled[HOME] })));
  await K.W.connect(MINT, { remember: true });
  ok(!!K.store(CACHE, {})[HOME], 'with the till closed, a cashier code still listened on keeps its mints’ keys', Object.keys(K.store(CACHE, {})).join(' '));
  await K.W.tillKeeperOpen([MINT, HOME], MINT);

  // the cashier's next HOME payments, delivered: the keeper's copy of HOME's keys gone
  const deliver = async (n) => {
    relay = [];
    const t = await saleTok(n, pass2);
    await C.W.tillTakeToken(t.token);
    await until(() => relay.some((r) => sumOf(JSON.parse(r.body).proofs) === n));
    return (relay.find((r) => sumOf(JSON.parse(r.body).proofs) === n) || {}).body;
  };
  const body9 = await deliver(9);
  dropKeys(K, HOME);
  const h9 = K.W.balanceAt(HOME);
  const got9 = body9 ? await K.W._tillArrived(pass2.id, body9) : '';
  ok(got9 === 'taken' && K.W.balanceAt(HOME) === h9 + 9 && !!K.store(CACHE, {})[HOME] && K.W.mintUrl === MINT,
    'a cashier’s HOME payment, HOME’s keys gone: asked for once, and taken into HOME’s pile', got9 + ', ' + (K.W.balanceAt(HOME) - h9));
  const body11 = await deliver(11);
  const notSigned = JSON.parse(body9);
  notSigned.proofs = notSigned.proofs.map((pr, i) => Object.assign({}, pr, { secret: pr.secret.replace(/"nonce":"[0-9a-f]+"/, '"nonce":"' + 'ab'.repeat(16) + String(i) + '"') }));
  dropKeys(K, HOME);
  K.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
  const h11 = K.W.balanceAt(HOME);
  const got11 = body11 ? await K.W._tillArrived(pass2.id, body11) : '';
  const gotF = await K.W._tillArrived(pass2.id, JSON.stringify(notSigned));
  ok(got11 === 'kept' && gotF === 'kept' && K.store('foxy.till.inbox', []).length === 2,
    'with no route and no keys for HOME, a delivery is kept in the inbox, not refused', got11 + ' ' + gotF + ', inbox ' + K.store('foxy.till.inbox', []).length);
  K.W._privacy({ tor: 'up', progress: 100, everUp: true });
  await K.W.tillListen();
  await until(() => K.W.balanceAt(HOME) >= h11 + 11 && !K.store('foxy.till.inbox', []).length);
  ok(K.W.balanceAt(HOME) === h11 + 11 && K.store('foxy.till.inbox', []).length === 0 && !!K.store(CACHE, {})[HOME],
    'when the route returns the keys are asked for: the real one taken at HOME, the one HOME never signed refused and let go',
    (K.W.balanceAt(HOME) - h11) + ', inbox ' + K.store('foxy.till.inbox', []).length);

  // the keeper's own request at HOME, HOME's keys gone: asked for once and read again
  const kReq4 = K.W.decodeRequest(K.W.paymentRequest(25, { unit: 'sat', mints: [MINT, HOME] })) || {};
  const pay25 = proofsOf(P, (await P.W.sendToken(25, { unit: 'sat', lockTo: kReq4.lockTo })).token);
  dropKeys(K, HOME);
  const h25 = K.W.balanceAt(HOME);
  await K.W._requestPaid(JSON.stringify({ id: kReq4.id, mint: HOME, unit: 'sat', proofs: pay25 }), 'k6', 'tap'); await storeSettled(K);
  await until(() => K.W.balanceAt(HOME) > h25);
  ok((K.said.answers.find((a) => a.answer === 'k6') || {}).status === 200 && K.W.balanceAt(HOME) === h25 + 25 && !!K.store(CACHE, {})[HOME],
    'a payment at HOME to the keeper’s request, HOME’s keys gone: the keys asked for once, the payment read again and taken',
    JSON.stringify(K.said.answers.find((a) => a.answer === 'k6')));
  // and the cashier's
  const cReq5 = C.W.decodeRequest(C.W.paymentRequest(15, { unit: 'sat', lockPub: pass2.lock, purpose: 'till' })) || {};
  const pay15 = proofsOf(P, (await P.W.sendToken(15, { unit: 'sat', lockTo: cReq5.lockTo })).token);
  dropKeys(C, HOME);
  await C.W._requestPaid(JSON.stringify({ id: cReq5.id, mint: HOME, unit: 'sat', proofs: pay15 }), 'c5', ''); await storeSettled(C);
  await until(() => (C.said.answers.find((a) => a.answer === 'c5') || {}).status > 0);
  ok((C.said.answers.find((a) => a.answer === 'c5') || {}).status === 200 && !!C.store('foxy.till.outbox', []).find((r) => r.hash === 'till-' + cReq5.id),
    'and the cashier’s, the same: taken for the keeper, into the outbox', JSON.stringify(C.said.answers.find((a) => a.answer === 'c5')));
  await C.W.tillLeave();
  await K.W.tillKeeperClose();

  /* ---- a till of eight: every key on file at the end, or the true reason (review, cache-evict) ------------------- */
  const eight = [MINT, HOME].concat(Array.from({ length: 6 }, (_, i) => 'https://x' + i + '.test'));
  const open8 = await K.W.tillKeeperOpen(eight, MINT).then((r) => r, (e) => ({ no: e.message }));
  const cache8 = K.store(CACHE, {});
  ok(!open8.no && eight.every((m) => !!cache8[String(m).replace(/\/+$/, '')]), 'a till of eight mints opens with every one’s keys on file', open8.no || Object.keys(cache8).join(' '));
  ok(!!K.W.paymentRequest(30, { unit: 'sat', mints: eight }), 'and its request names all eight');
  await K.W.tillKeeperClose();
  // keys lost between their loading and the end of the opening (the store dropping one): refused by that, by name
  const SP = K.window.Storage.prototype;
  const setItem0 = SP.setItem;
  SP.setItem = function (k, v) {
    if (k === CACHE && /x5\.test/.test(String(v))) { const all = JSON.parse(v); delete all[HOME]; v = JSON.stringify(all); }
    return setItem0.call(this, k, v);
  };
  dropKeys(K, 'https://x5.test');
  const open8b = await K.W.tillKeeperOpen(eight, MINT).then(() => '', (e) => e.message);
  SP.setItem = setItem0;
  ok(/keys of home\.test could not be kept/.test(open8b) && K.store('foxy.till.keeper', null) === null,
    'keys gone by the end of the opening: refused for that, naming the mint, no till written', open8b);

  /* ---- one locked payment, two tills: taken at most once ------------------------------------------------------------
   * A payer makes its own locked pieces, so it holds a copy of what it paid with. Two tills by one code once each took
   * the same payment as a sale (the mint says UNSPENT until the keeper swaps, hours later), and every cashier who asked
   * was handed that one code. Now each cashier gets a code of its own, and each request a key of its own: the copy is
   * refused at the second till, by request and by scan, and the keeper hears one sale. */
  const C2 = page('zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong');
  noBooks(C2, 'a cashier’s till rows are the keeper’s money (forKeeper)');
  await C2.W.connect(HOME, { remember: true });
  await K.W.connect(MINT, { remember: true });
  await P.W.connect(MINT, { remember: true });
  await P.W.claim((await P.W.invoice(400, '')).hash);
  const codeA = await K.W.tillPassMake(), codeB = await K.W.tillPassMake();
  const passA = K.W.tillDecode(codeA.text), passB = K.W.tillDecode(codeB.text);
  ok(codeA.id !== codeB.id && passA.lock !== passB.lock && passA.to !== passB.to,
    'two cashiers asking for a code get two codes, with two ids, two locks and two Nostr keys', JSON.stringify([codeA.id, codeB.id]));
  // the worst case: one code on two tills (a cashier handing its code on)
  await C.W.tillJoin(passA);
  await C2.W.tillJoin(passA);
  const rA = C.W.decodeRequest(C.W.paymentRequest(40, { unit: 'sat', lockPub: passA.lock, purpose: 'till' })) || {};
  const tokA = await P.W.sendToken(40, { unit: 'sat', lockTo: rA.lockTo });
  const pA = proofsOf(P, tokA.token);
  relay = [];
  const kA0 = K.W.balanceAt(MINT);
  await C.W._requestPaid(bodyFor(rA.id, pA), 'rp1', ''); await storeSettled(C);
  const rA2 = C2.W.decodeRequest(C2.W.paymentRequest(40, { unit: 'sat', lockPub: passA.lock, purpose: 'till' })) || {};
  await C2.W._requestPaid(bodyFor(rA2.id, pA), 'rp2', ''); await storeSettled(C2);
  const scan2 = await C2.W.tillTakeToken(tokA.token).then((x) => 'taken ' + x.amount, (e) => e.message);
  const ansR = (k, ctx) => (ctx.said.answers.find((a) => a.answer === k) || {});
  ok(ansR('rp1', C).status === 200, 'till 1 takes the payment to its request', JSON.stringify(ansR('rp1', C)));
  ok(ansR('rp2', C2).status === 422 && /another payment/.test(ansR('rp2', C2).text || ''), 'the same pieces at till 2’s request, on the same code, are refused', JSON.stringify(ansR('rp2', C2)));
  ok(!/^taken/.test(scan2), 'and scanned at till 2 they are refused too', scan2);
  ok(C2.store('foxy.till.outbox', []).length === 0, 'till 2 holds nothing for the keeper');
  // and at a till on another code
  await C2.W.tillLeave();
  await C2.W.tillJoin(passB);
  const rB = C2.W.decodeRequest(C2.W.paymentRequest(40, { unit: 'sat', lockPub: passB.lock, purpose: 'till' })) || {};
  await C2.W._requestPaid(JSON.stringify({ id: rB.id, mint: MINT, unit: 'sat', proofs: pA }), 'rp3', ''); await storeSettled(C2);
  const scan3 = await C2.W.tillTakeToken(tokA.token).then((x) => 'taken ' + x.amount, (e) => e.message);
  ok(ansR('rp3', C2).status === 422 && !/^taken/.test(scan3) && C2.store('foxy.till.outbox', []).length === 0,
    'at a till on another code: refused by request and by scan', JSON.stringify([ansR('rp3', C2).status, scan3]));
  await until(() => relay.some((x) => x.target === passA.to));
  await wait(60);
  const heard = relay.filter((x) => x.target === passA.to || x.target === passB.to).map((x) => x.body);
  const tookA = [];
  for (const b of heard) tookA.push(await K.W._tillArrived(passA.id, b));
  ok(heard.length === 1 && tookA[0] === 'taken' && K.W.balanceAt(MINT) === kA0 + 40, 'the keeper hears one sale of 40, and its balance rises by 40',
    JSON.stringify([heard.length, tookA, K.W.balanceAt(MINT) - kA0]));
  ok((await K.W._tillArrived(passB.id, heard[0])) === 'refused', 'the same delivery sent as another code’s is refused: its sale’s key is not that code’s');
  await C2.W.tillLeave();

  /* ---- a sale's key kept for the code's life: a payer's token taken long after its request closed, once ---------------
   * Only the till knows a request's nonce, and a request is open an hour. A payer whose post was refused, or whose
   * answer was lost, holds pieces only l + t opens: the till keeps every key it put in a request, and takes a token
   * locked to one it has not been paid on, however late, once. */
  const rLate = C.W.decodeRequest(C.W.paymentRequest(20, { unit: 'sat', lockPub: passA.lock, purpose: 'till' })) || {};
  const tokLate = await P.W.sendToken(20, { unit: 'sat', lockTo: rLate.lockTo });
  const tokLate2 = await P.W.sendToken(20, { unit: 'sat', lockTo: rLate.lockTo });
  const issuedRow = (C.store('foxy.till.issued', []) || []).find((x) => x.k === rLate.lockTo) || {};
  ok(issuedRow.n === (C.store('foxy.req.open', {})[rLate.id] || {}).tillNonce && issuedRow.pass === passA.id && issuedRow.amount === 20,
    'the till keeps the request’s key and nonce on its own list, apart from the open request', JSON.stringify(issuedRow));
  const realNow = C.window.Date.now;
  const shift = 25 * 3600 * 1000;
  C.window.Date.now = () => realNow.call(C.window.Date) + shift;
  try {
    C.W.paymentRequest(5, { unit: 'sat', lockPub: passA.lock, purpose: 'till' });
    ok(!(rLate.id in C.store('foxy.req.open', {})), '(set-up) twenty-five hours on, the request has closed');
    const late1 = await C.W.tillTakeToken(tokLate.token).then((x) => 'taken ' + x.amount, (e) => e.message);
    ok(late1 === 'taken 20', 'a token locked to its key, scanned two hours on, is taken for the keeper', late1);
    const rowL = C.store('foxy.till.outbox', []).find((x) => x.nonce === issuedRow.n) || {};
    ok(rowL.amount === 20 && rowL.passId === passA.id, 'into the outbox with that key’s nonce, for the keeper to spend', JSON.stringify({ a: rowL.amount }));
    // a second, different token to the paid key: the payer paying twice; extra money for the keeper, no sale, no tip, never stranded
    const late2 = await C.W.tillTakeToken(tokLate2.token).then((x) => x, (e) => ({ no: e.message }));
    const rowsL = C.store('foxy.till.outbox', []).filter((x) => x.nonce === issuedRow.n);
    ok(late2.amount === 20 && late2.extra === true && rowsL.length === 2 && !rowsL[1].tip, 'a second token to the same key, paid already, is taken as extra, with no tip', JSON.stringify(late2));
    const late3 = await C.W.tillTakeToken(tokLate2.token).then((x) => 'taken', (e) => e.message);
    ok(/already/.test(late3), 'and the same token a third time is refused, taken already', late3);
  } finally { C.window.Date.now = realNow; }

  /* ---- either prefix: the mint reads a lock by its x alone (NUT-11), so a payer who writes K with the other prefix pays
   * K, and the keeper must find K's key for it ---- */
  const flip = (h) => (h.slice(0, 2) === '02' ? '03' : '02') + h.slice(2);
  await until(() => relay.some((x) => x.target === passA.to));
  relay = [];
  const rF = C.W.decodeRequest(C.W.paymentRequest(30, { unit: 'sat', lockPub: passA.lock, purpose: 'till' })) || {};
  const tokF = await P.W.sendToken(30, { unit: 'sat', lockTo: flip(rF.lockTo) });
  const tookF = await C.W.tillTakeToken(tokF.token).then((x) => 'taken ' + x.amount, (e) => e.message);
  const rF2 = C.W.decodeRequest(C.W.paymentRequest(31, { unit: 'sat', lockPub: passA.lock, purpose: 'till' })) || {};
  const pF2 = proofsOf(P, (await P.W.sendToken(31, { unit: 'sat', lockTo: flip(rF2.lockTo) })).token);
  await C.W._requestPaid(bodyFor(rF2.id, pF2), 'flip2', ''); await storeSettled(C);
  ok(tookF === 'taken 30' && ansR('flip2', C).status === 200, 'a token and a post locked to the request’s key with the other prefix are taken', JSON.stringify([tookF, ansR('flip2', C)]));
  const flipBodies = () => relay.filter((x) => x.target === passA.to).map((x) => x.body)
    .filter((b) => [30, 31].indexOf(sumOf(JSON.parse(b).proofs)) >= 0);
  await until(() => flipBodies().length >= 2);
  const kF0 = K.W.balanceAt(MINT);
  const gotFl = [];
  for (const b of flipBodies()) gotFl.push(await K.W._tillArrived(passA.id, b));
  ok(gotFl.length === 2 && gotFl.every((x) => x === 'taken') && K.W.balanceAt(MINT) === kF0 + 61, 'and the keeper spends both: their key found by its x', JSON.stringify([gotFl, K.W.balanceAt(MINT) - kF0]));
  // (the late 20 delivered too, so every note is spent)
  for (const b of relay.filter((x) => x.target === passA.to).map((x) => x.body)) await K.W._tillArrived(passA.id, b);
  // (all but the one set aside above, whose pieces are locked to its key: review 2026-11-20 M1)
  ok(Object.keys(K.store('foxy.till.sales', {})).filter((k) => k.slice(-64) !== asideSale).length === 0, 'each sale’s note goes once its swap lands', JSON.stringify(Object.keys(K.store('foxy.till.sales', {}))));

  /* ---- a token short of its request: taken (locked to the keeper, a refusal would strand it), but it closes nothing, and
   * short ones never add up: one payment pays a sale ---- */
  const rS = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'sat', lockPub: passA.lock, purpose: 'till' })) || {};
  const tokS = await P.W.sendToken(1, { unit: 'sat', lockTo: rS.lockTo });
  const tookS = await C.W.tillTakeToken(tokS.token).then((x) => x, (e) => ({ no: e.message }));
  ok(tookS.amount === 1 && tookS.short === true && (rS.id in C.store('foxy.req.open', {})), 'a 1-sat token for a 500-sat request is taken as 1 sat, and the request stays open', JSON.stringify(tookS));
  ok(tookS.notFor === 'That payment is ₿ 1, and this sale is ₿ 500.' && tookS.asked === 500, 'its answer says what it is against the price, for the screen', JSON.stringify([tookS.notFor, tookS.asked]));
  const tokS2 = await P.W.sendToken(300, { unit: 'sat', lockTo: rS.lockTo });
  const tookS2 = await C.W.tillTakeToken(tokS2.token).then((x) => x, (e) => ({ no: e.message }));
  ok(tookS2.amount === 300 && tookS2.short === true && tookS2.value === 300 && (rS.id in C.store('foxy.req.open', {})), 'short tokens do not add up: 300 is short of 500 by itself, still open', JSON.stringify(tookS2));
  // (a running total an older build wrote on the note is not added to either)
  { const rowsS = C.store('foxy.till.issued', []); rowsS.forEach((x) => { if (x.k === rS.lockTo) x.got = 301; }); C.storage.setItem('foxy.till.issued', JSON.stringify(rowsS)); }
  const tokS3 = await P.W.sendToken(199, { unit: 'sat', lockTo: rS.lockTo });
  const tookS3 = await C.W.tillTakeToken(tokS3.token).then((x) => x, (e) => ({ no: e.message }));
  ok(tookS3.amount === 199 && tookS3.short === true && (rS.id in C.store('foxy.req.open', {})),
    'nor does the one that would have brought them to the price close it', JSON.stringify(tookS3));
  const shortRows = (C.store('foxy.till.outbox', []) || []).filter((r) => [tookS.hash, tookS2.hash, tookS3.hash].indexOf(r.hash) >= 0);
  ok(shortRows.length === 3 && shortRows.every((r) => r.notSale === true && !r.tip), 'each is in the outbox for the keeper, marked no sale', JSON.stringify(shortRows.map((r) => [r.amount, r.notSale])));
  const tokS4 = await P.W.sendToken(500, { unit: 'sat', lockTo: rS.lockTo });
  const tookS4 = await C.W.tillTakeToken(tokS4.token).then((x) => x, (e) => ({ no: e.message }));
  ok(tookS4.amount === 500 && !tookS4.short && !(rS.id in C.store('foxy.req.open', {})), 'one payment of the whole price closes it', JSON.stringify(tookS4));
  const iS = (C.store('foxy.till.issued', []) || []).find((x) => x.k === rS.lockTo) || {};
  ok(iS.got === 500 && iS.paidAt > 0 && !iS.gotUnit, 'its key paid, with 500 counted', JSON.stringify(iS));

  /* ---- the issued keys: past five thousand, only those paid or of a code that has ended go; a live code's unpaid key never ---- */
  const nowS9 = Math.floor(Date.now() / 1000);
  const fakeK = (i, o) => Object.assign({ k: '02' + i.toString(16).padStart(64, '0'), n: i.toString(16).padStart(32, '0'), pass: passA.id, exp: passA.exp, at: i, amount: 1, unit: 'sat', tip: 0 }, o || {});
  const many = [];
  for (let i = 1; i <= 4990; i++) many.push(fakeK(i));
  for (let i = 4991; i <= 4995; i++) many.push(fakeK(i, { paidAt: 1 }));
  for (let i = 4996; i <= 5000; i++) many.push(fakeK(i, { pass: '0123456789abcdef', exp: nowS9 - 60 }));
  C.storage.setItem('foxy.till.issued', JSON.stringify(many));
  await C.W.tillJoin(passA);
  for (let i = 0; i < 12; i++) C.W.paymentRequest(7, { unit: 'sat', lockPub: passA.lock, purpose: 'till' });
  const after9 = C.store('foxy.till.issued', []);
  ok(after9.filter((x) => x.paidAt === 1).length === 0 && after9.filter((x) => x.exp === nowS9 - 60).length === 0
    && after9.filter((x) => x.at <= 4990).length === 4990 && after9.length === 5002,
    'twelve more past 5,000: the five paid go, then the five whose code ended, and every unpaid key of the live code stays (5,002 kept)',
    JSON.stringify([after9.length, after9.filter((x) => x.at <= 4990).length]));
  C.storage.setItem('foxy.till.issued', JSON.stringify(after9.filter((x) => x.at > 5000)));
  await C.W.tillLeave();

  /* ---- a mint address is an address (red team 2026-11-12 bridge F1; review of 9a4478a1, L4) ---- */
  {
    const takes = ['https://mint.minibits.cash/Bitcoin', 'https://mint.example.com:3338/path/to/', 'https://[2001:db8::1]:3338',
      'http://' + 'a'.repeat(56) + '.onion', 'https://mint.example.com/my%20mint', 'https://mint.bücher.example', 'https://xn--bcher-kva.example'];
    const more = ['https://user:pw@mint.example.com', 'https://@mint.example.com', 'https://mint.example.com/?x=1', 'https://mint.example.com/#f',
      'https://evil.example\\@good.example'];
    const odd = ['https://evil.example/m<style>', 'https://evil.example/m"onx=1', "https://evil.example/m'x", 'https://mint.example.com/a b'];
    const tookAll = takes.every((u) => K.W.mintProblem(u) === null);
    const moreAll = more.every((u) => K.W.mintProblem(u) === 'That’s more than a mint address. Check it and try again.');
    const oddAll = odd.every((u) => K.W.mintProblem(u) === 'That mint address has characters a mint address can’t have. Check it and try again.');
    ok(tookAll && moreAll && oddAll, 'L4: mint addresses as people write them are taken, an IDN among them; sign-in (even an empty @), a query or a fragment is more than an address; markup is refused',
      JSON.stringify({ took: takes.map((u) => K.W.mintProblem(u)), more: more.map((u) => K.W.mintProblem(u)), odd: odd.map((u) => K.W.mintProblem(u)) }));
    ok(K.W.canonicalMint('https://Mint.Bücher.example/') === 'https://mint.xn--bcher-kva.example', 'L4: and an IDN is kept in punycode', K.W.canonicalMint('https://Mint.Bücher.example/'));
    const evilM = 'https://evil.example/m<style>x</style>';
    K.W.chooseMint(evilM);
    ok(!K.W.mintChosen(evilM) && !(K.store('foxy.cashu.mints.chosen', []) || []).some((u) => /<style>/.test(String(u))), 'F1: a mint address with markup in it is never saved as chosen');
  }

  /* ---- R1 and R5 (review 2 of b19/till): the payer of a till that took its payment for the keeper as no sale ----
   * Over the onion a 422 was read as a delivery that failed: the token screen, "Show them this token instead", and a
   * watch that later said it was taken. Over a tap it was HIGH RISK for good. Both are a refusal now, the keeper's to
   * give back: no token to show, no risk, and the row settled. */
  {
    const NOT = 'That payment doesn’t cover this sale. It went to the till’s keeper, who can give it back.';
    const ONION = 'http://' + 'a'.repeat(55) + 'd.onion/' + 'ab'.repeat(8);
    const KEEPER = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
    const payer = (status, words) => {
      const phone = nativePhone({ words: OTHER_WORDS });
      let mint = null;
      const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
      const ctx = loadReal({
        bridge: (w, m) => {
          if (m.action === 'onionPost') return reply(w, m.id, status + '\n' + JSON.stringify({ error: words }));
          if (m.action === 'tapSend') return reply(w, m.id, JSON.stringify({ code: status, why: words }));
          if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
          const got = phone.answer(w, m);
          if (!got) return reply(w, m.id, null, 'not in this test');
          return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
        },
        before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
      });
      ctx.W._nodeProbeDelay = [86400000, 86400000];
      ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
      return ctx;
    };
    const payOnce = async (status, words, viaTap) => {
      const X = payer(status, words);
      noBooks(X, 'a payer refused by a till');
      await X.W.connect(MINT, { remember: true });
      await X.W.claim((await X.W.invoice(3000, '')).hash);
      const PRq = X.window.CashuTS.PaymentRequest;
      const req = X.W.decodeRequest(new PRq([{ type: 'post', target: ONION }], 'c0ffee0' + (viaTap ? '2' : '1'), 1000, 'sat', [MINT], undefined, true,
        { kind: 'P2PK', data: KEEPER, tags: [] }).toEncodedRequest());
      if (viaTap) req.viaTap = true;
      let threw = null;
      try { await X.W.payRequest(req, () => {}); } catch (e) { threw = e; }
      const made = threw && threw.foxyToken;
      const meta = (X.store('foxy.txmeta', {}) || {})[made && made.hash] || {};
      const row = (X.store('foxy.cashu.log', []) || []).find((e) => made && e.hash === made.hash) || {};
      return { threw, meta, row };
    };
    const on = await payOnce(422, '[keeper] ' + NOT, false);
    // Foxy's own words, the till's kept apart for "They said:" (red team 2026-11-22, TAP-M12)
    ok(on.threw && on.threw.foxyRefused && on.threw.foxyKeeperHas && /^Their till did not take this as a sale/.test(on.threw.message)
       && on.threw.theySaid === NOT && !on.meta.token && on.meta.keeperHas === true
       && !on.row.highRisk && on.row.settled === true,
      'R1: over the onion a till’s NOT PAID is a refusal the keeper has: Foxy’s words, theirs apart, no token left to show or watch, not at risk, the row settled',
      JSON.stringify({ refused: on.threw && on.threw.foxyRefused, keeper: on.threw && on.threw.foxyKeeperHas, msg: on.threw && on.threw.message, token: !!on.meta.token, risk: on.row.highRisk, settled: on.row.settled }));
    const tap = await payOnce(422, '[keeper] ' + NOT, true);
    ok(tap.threw && tap.threw.foxyKeeperHas && !tap.meta.token && !tap.row.highRisk,
      'R5: over a tap the same: the keeper has it, no token to show, and no HIGH RISK row left for good',
      JSON.stringify({ keeper: tap.threw && tap.threw.foxyKeeperHas, token: !!tap.meta.token, risk: tap.row.highRisk }));
    const plain = await payOnce(422, 'That payment answers no request open here.', false);
    ok(plain.threw && plain.threw.foxyRefused && !plain.threw.foxyKeeperHas && plain.threw.foxyLockedRefusal,
      'R1: any other onion 422 is a refusal too (locked to them: the locked refusal, as over a tap)', JSON.stringify({ refused: plain.threw && plain.threw.foxyRefused }));
  }

  /* ---- R4: a mint saved under its name in another script, from before names were kept in punycode, is one mint ---- */
  {
    const IDN = 'https://mint.bücher.example', PUNY = 'https://mint.xn--bcher-kva.example';
    const old = { 'foxy.cashu.mints': JSON.stringify([IDN, PUNY, 'https://m.test/']), 'foxy.cashu.mints.chosen': JSON.stringify([IDN]), 'foxy.cashu.mint': JSON.stringify(IDN) };
    const Y = loadReal({ storage: old });
    noBooks(Y, 'storage written by hand');
    const listY = JSON.parse(Y.storage.getItem('foxy.cashu.mints'));
    ok(JSON.stringify(listY) === JSON.stringify([PUNY, 'https://m.test']) && Y.W.mintChosen(PUNY) && JSON.parse(Y.storage.getItem('foxy.cashu.mint')) === PUNY,
      'R4: the mint list, the choices and the saved mint are in each mint’s own spelling, each once, as the page opens', JSON.stringify(listY));
  }

  /* ---- POS-H16: a sale too large for one delivery goes in parts ----
   * A cashier takes a payment of up to 500 pieces (`readPayment`), the phone sends at most 32,767 bytes over Nostr, and the
   * keeper reads at most 100 pieces in one delivery. A sale past either was refused on every try and sat on the cashier's
   * phone, locked to the keeper. Now it goes in parts, each within both, and the keeper takes every part. */
  {
    const K2 = page('zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong');
    const C2 = page('scissors invite lock maple supreme raw rapid void congress muscle digital elegant little brisk hair mango congress clump');
    const P2 = page('vessel ladder alter error federal sibling chat ability sun glass valve picture');
    noBooks(C2, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    await K2.W.connect(MINT, { remember: true });
    await C2.W.connect(HOME, { remember: true });
    await P2.W.connect(MINT, { remember: true });
    await K2.W.primeLocks();
    await P2.W.claim((await P2.W.invoice(400, '')).hash);
    const made2 = await K2.W.tillPassMake();
    const pass2 = K2.W.tillDecode(made2.text);
    const sale = saleOf(pass2);
    // 130 pieces of one sat, each locked to the sale's key, as a payer's wallet of small change would pay
    let pieces = [];
    for (let i = 0; i < 130; i++) pieces = pieces.concat(proofsOf(P2, (await P2.W.sendToken(1, { unit: 'sat', lockTo: sale.key })).token));
    const wholeBody = bodyFor('till:' + pass2.id + ':1', pieces, { n: sale.n });
    ok(pieces.length === 130 && wholeBody.length > 32767, '(set-up) a sale of 130 pieces, too large for one Nostr delivery', pieces.length + ' pieces, ' + wholeBody.length + ' characters');
    C2.storage.setItem('foxy.till.outbox', JSON.stringify([{ n: 1, passId: pass2.id, to: pass2.to, mint: MINT, unit: 'sat', amount: 130,
      proofs: pieces, hash: 'h-big', exp: pass2.exp, at: Date.now(), sentAt: null, tries: 0, nonce: sale.n, tip: 40, base: 90, ecash: true }]));
    const relayAt = relay.length;
    // the relay takes the first part, then answers nobody: only what is left is sent on the next try
    let taken = 0;
    relayDown = false;
    const realPush = relay.push.bind(relay);
    relay.push = (x) => { taken += 1; if (taken === 1) relayDown = true; return realPush(x); };
    await C2.W.tillDeliver();
    relay.push = realPush;
    const rowHalf = C2.store('foxy.till.outbox', [])[0] || {};
    ok(!rowHalf.sentAt && rowHalf.partsSent === 1, 'a try that stops part way: the row is not sent, and the part a relay took is marked', JSON.stringify({ sentAt: rowHalf.sentAt, parts: rowHalf.partsSent }));
    relayDown = false;
    await C2.W.tillDeliver();
    const parts = relay.slice(relayAt).filter((x) => x.target === pass2.to).map((x) => x.body);
    const rowSent = C2.store('foxy.till.outbox', [])[0] || {};
    const partsJ = parts.map((b) => JSON.parse(b));
    const secrets = new Set();
    partsJ.forEach((j) => j.proofs.forEach((p) => secrets.add(p.secret)));
    ok(!!rowSent.sentAt && parts.length >= 2, 'and the next sends the rest: the row is sent, in parts', parts.length + ' parts, sentAt ' + rowSent.sentAt);
    ok(parts.every((b) => b.length <= 32767) && partsJ.every((j) => j.proofs.length <= 100 && j.n === sale.n),
      'each part within the phone’s 32,767 bytes and the keeper’s 100 pieces, naming the sale', JSON.stringify(partsJ.map((j, k) => [parts[k].length, j.proofs.length])));
    const sentPieces = partsJ.reduce((n, j) => n + j.proofs.length, 0);
    ok(secrets.size === 130 && sentPieces === 130, 'every piece goes, once', secrets.size + ' distinct of ' + sentPieces);
    const tips = partsJ.reduce((n, j) => n + (j.tip || 0), 0), bases = partsJ.reduce((n, j) => n + (j.base != null ? j.base : j.proofs.reduce((m, p) => m + Number(p.amount), 0) - (j.tip || 0)), 0);
    ok(tips === 40 && bases === 90 && partsJ.every((j) => !j.tip || j.base > 0), 'the tip and the sale said across the parts add up to the row’s (a part that says no sale is all sale), no part all tip', JSON.stringify(partsJ.map((j) => [j.tip, j.base])));
    const kb = await K2.W.balanceSats();
    const got = [];
    for (const b of parts) got.push(await K2.W._tillArrived(pass2.id, b));
    ok(got.every((g) => g === 'taken') && (await K2.W.balanceSats()) === kb + 130, 'the keeper takes every part: all 130 sats', JSON.stringify(got) + ' ' + ((await K2.W.balanceSats()) - kb));
    ok((await K2.W._tillArrived(pass2.id, parts[0])) === 'seen', 'a part read again is taken once');
    // a sale that fits is one delivery, as it always was
    const small = proofsOf(P2, (await P2.W.sendToken(5, { unit: 'sat', lockTo: saleOf(pass2).key })).token);
    C2.storage.setItem('foxy.till.outbox', JSON.stringify([{ n: 2, passId: pass2.id, to: pass2.to, mint: MINT, unit: 'sat', amount: 5,
      proofs: small, hash: 'h-small', exp: pass2.exp, at: Date.now(), sentAt: null, tries: 0, nonce: sale.n }]));
    const at2 = relay.length;
    await C2.W.tillDeliver();
    const one = relay.slice(at2).filter((x) => x.target === pass2.to);
    ok(one.length === 1 && JSON.parse(one[0].body).id === 'till:' + pass2.id + ':2' && !('partsSent' in (C2.store('foxy.till.outbox', [])[0] || {})),
      'a sale that fits goes in one delivery, under its own id', JSON.stringify(one.map((x) => JSON.parse(x.body).id)));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exitCode = 1;
}

run().then(() => setTimeout(() => process.exit(process.exitCode || 0), 50), (e) => {
  console.log('FAIL  the suite stopped: ' + (e && e.stack || e));
  process.exit(1);
});
