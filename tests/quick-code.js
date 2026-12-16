'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* quick-code.js: a payment's QUICK CODE, three everyday words both sides of the payment show.
 *
 *     node tests/quick-code.js
 *
 * The keeper's words of 2026-11-20. Every payment and receive gets a QUICK CODE, a feeling, a color and an animal
 * ("cheerful teal otter"), made from something both sides of the payment already hold, so two people can name one
 * payment over the phone and a shop's order can carry the same words (build/wallet/09a-payment-words.js). It shows as a
 * row QUICK CODE on the payment's detail, and on the payment's card in HISTORY where the person gave it nothing of their
 * own and the card's title is only the wallet's fallback ("Received", "Sent", "ecash", an invoice's text).
 *
 *   A  the lists and the rule, pinned, and held to tests/fixtures/quick-code-vectors.json, the file a shop's server and
 *      the Android app test against too
 *   B  what an entry's code is made from, on entries of every shape, and none where nothing was kept
 *   C  two wallets on one stand-in mint, a payment between them of each kind, and the two sides show the SAME words:
 *      C1 Lightning (payer and receiver), C2 ecash by token, C3 ecash by tap, C4 ecash to an Ecash ID, C5 a till (by
 *      request and by a scanned token, and the keeper it reaches), C6 on chain (the payer, told the transaction id by its
 *      mint; the receiver, who is not, has none)
 *   D  nothing leaves the phone: no request, no bridge message, no write, no log line with a code in it
 *   E  the page: the HISTORY card's title in every case, before and after, and the detail's QUICK CODE row */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.join(__dirname, '..');
const H = require('./harness');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = H;
const { storeSettled } = require('./page-store');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const eq = (got, want, name) => ok(JSON.stringify(got) === JSON.stringify(want), name,
  'got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want));
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 240000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };
const sha = (hex) => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const rnd = () => crypto.randomBytes(32).toString('hex');
const VEC = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'quick-code-vectors.json'), 'utf8'));
// the lists as they were first shown on 2026-11-12 (histfind): every code a person has seen was made with these
const LISTS_PIN = 'a957f86e9bb25ba9f2910f6d242f69a11431906f4fa2688ba6784bc5365c268f';
const THREE = /^[a-z]+ [a-z]+ [a-z]+$/;

/* A BOLT11 invoice that carries `hash` as its payment hash, its bech32 checksum right. The signature is not one: the code
 * reads the payment hash and nothing that needs a signature. */
const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i];
  }
  return chk;
}
function invoiceWith(hash, hrp) {
  const h = hrp || 'lnbc10u';
  const words = [];
  for (let i = 0; i < 7; i++) words.push((i * 5 + 3) % 32);
  words.push(1, 1, 20);                       // p, 52 words
  let acc = 0, bits = 0;
  for (const byte of Buffer.from(hash, 'hex')) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; words.push((acc >> bits) & 31); }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  for (let i = 0; i < 104; i++) words.push((i * 7) % 32);
  const exp = [...h].map((c) => c.charCodeAt(0) >> 5).concat([0], [...h].map((c) => c.charCodeAt(0) & 31));
  const mod = polymod(exp.concat(words, [0, 0, 0, 0, 0, 0])) ^ 1;
  const chk = [];
  for (let i = 0; i < 6; i++) chk.push((mod >> (5 * (5 - i))) & 31);
  return h + '1' + words.concat(chk).map((v) => BECH[v]).join('');
}

/* The stand-in mint's invoices are placeholders with no payment hash in them. Between the page and the mint, each is
 * swapped for a real-shaped invoice of the same amount that carries a payment hash of its own (and back again when a
 * payer asks the mint to pay one), so a Lightning payment between two wallets here has a payment hash on both sides, as
 * a real one does. */
const lnReal = {}, lnFake = {}, lnHash = {};
function lnSwap(text) {
  const t = String(text || '');
  if (lnReal[t]) return lnReal[t];
  const m = /^(lnbc\d+[munp]?)1/.exec(t);
  if (!m || lnFake[t]) return t;
  const hash = sha(rnd());
  const real = invoiceWith(hash, m[1]);
  lnReal[t] = real; lnFake[real] = t; lnHash[real] = hash;
  return real;
}
function mintAnswer(mint, m) {
  const url = String(m.url || '');
  let msg = m;
  if (/\/v1\/melt\/quote\/bolt11$/.test(url) && m.body) {
    try {
      const b = JSON.parse(m.body);
      if (b && lnFake[b.request]) msg = Object.assign({}, m, { body: JSON.stringify(Object.assign({}, b, { request: lnFake[b.request] })) });
    } catch (e) { /* as it came */ }
  }
  const out = mint.handle(msg);
  if (!/\/v1\/(mint|melt)\/quote\/bolt11/.test(url) || typeof out !== 'string') return out;
  const at = out.indexOf('\n');
  try {
    const j = JSON.parse(out.slice(at + 1));
    if (j && typeof j.request === 'string' && /^lnbc/.test(j.request)) j.request = lnSwap(j.request);
    return out.slice(0, at) + '\n' + JSON.stringify(j);
  } catch (e) { return out; }
}

// ==== the wallets ============================================================================================================
const MINT = 'https://m.test';
const HOME = 'https://home.test';
// a mint that settles on chain as well (NUT-30), for C6
const CHAIN = 'https://chain.test';
const WORDS2 = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const WORDS3 = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const WORDS4 = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const mints = {};
let relay = [];          // what went over Nostr: { target, body }
let link = null;         // the Bluetooth link between a payer and a receiver: { receiver }

function page(words, o) {
  const opts = o || {};
  const phone = nativePhone({ words: words || PHONE_WORDS });
  const said = { posts: [], answers: [], keyMake: [] };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      said.posts.push(m.action);
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        return reply(w, m.id, mintAnswer(url.indexOf('home.test') >= 0 ? mints.home : url.indexOf('chain.test') >= 0 ? mints.chain : mints.main, m));
      }
      if (m.action === 'nostrSend') { relay.push({ target: m.target, body: m.body }); return reply(w, m.id, '3'); }
      if (m.action === 'inboxAnswer') { said.answers.push({ answer: m.answer, status: Number(m.status), text: m.text }); return reply(w, m.id, 'ok'); }
      if (m.action === 'tapSend') {
        // the payment over the link, answered as the receiver's phone seals its answer (TapLink.swift `sealResult`)
        const rx = link && link.receiver;
        if (!rx) return reply(w, m.id, null, 'That phone is no longer connected.');
        const began = rx.said.answers.length;
        setTimeout(() => rx.W._requestPaid(String(m.body || ''), 'wire', 'tap'), 0);
        const t = setInterval(() => {
          if (rx.said.answers.length <= began) return;
          clearInterval(t);
          const last = rx.said.answers[rx.said.answers.length - 1];
          reply(w, m.id, JSON.stringify(last.status === 200 ? { v: 2, ok: true, code: 200 }
            : { v: 2, ok: false, code: last.status, why: String(last.text || '').slice(0, 160) }));
        }, 2);
        return null;
      }
      if (/^(tapChangeDue|tapAsking|tapChange|tapChangeKept)$/.test(m.action)) return reply(w, m.id, 'ok');
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'tillKeyMake') {
        said.keyMake.push(String(m.id));
        const tail = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
        return reply(w, m.id, 'nprofile1' + tail + tail);
      }
      if (m.action === 'tillKeyDrop' || m.action === 'tillInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'tillInboxOpen') return reply(w, m.id, String((m.ids || []).length));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mints.main) mints.main = fakeMint(w, { p2pk: true });
      if (!mints.home) mints.home = fakeMint(w, { p2pk: true, fill: 9, quoteFrom: 50000 });
      if (!mints.chain) mints.chain = fakeMint(w, { p2pk: true, onchain: true, fill: 21, quoteFrom: 80000 });
    },
    storage: opts.storage || undefined,
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdRetryMs = 40;
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.W._tillRetryMs = 40;
  ctx.said = said;
  ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  ctx.rows = () => ctx.store('foxy.cashu.log', []) || [];
  ctx.row = (hash) => ctx.rows().find((e) => e && e.hash === hash) || null;
  // the code as the HISTORY screen asks for it: the entry, and the note kept beside it
  ctx.code = (r) => (r ? ctx.W.paymentWords(r, ctx.W.tagsFor(r.hash)) : '');
  return ctx;
}
const plainJson = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x)
  : (x && typeof x === 'object' && typeof x.toNumber === 'function' && !Array.isArray(x) ? x.toNumber() : x))));

// ==== A. the lists and the rule ==============================================================================================
function partA(W) {
  console.log('A. the lists and the rule, pinned');
  const L = W.paymentWordLists();
  ok(L.feelings.length === 128 && L.colors.length === 32 && L.animals.length === 128, '128 feelings, 32 colors, 128 animals: 524,288 codes',
     [L.feelings.length, L.colors.length, L.animals.length].join());
  const all = L.feelings.concat(L.colors, L.animals);
  ok(all.every((x) => /^[a-z]+$/.test(x)) && new Set(all).size === all.length, 'plain small letters, and no word twice in any list');
  const pin = crypto.createHash('sha256').update([L.feelings, L.colors, L.animals].map((l) => l.join(',')).join('|')).digest('hex');
  eq(pin, LISTS_PIN, 'the lists and their order are the ones every code was made with since 2026-11-12');
  eq(VEC.listsSha256, LISTS_PIN, 'and the shared vectors file names the same');
  eq(L, VEC.lists, 'the shared file holds the three lists word for word, in order');
  eq(VEC.label, 'foxy-words/1', 'the label is foxy-words/1');
  ok(VEC.vectors.length >= 12, 'a dozen vectors or more', String(VEC.vectors.length));
  eq(VEC.vectors.map((v) => W.paymentWordsOf(v.input)), VEC.vectors.map((v) => v.words), 'every vector: the wallet gives the words the file says');
  // and the file is right by a second implementation: node's own SHA-256 over the file's own lists
  const second = (input) => {
    const d = crypto.createHash('sha256').update(VEC.label + input, 'utf8').digest();
    return [VEC.lists.feelings[d[0] & 127], VEC.lists.colors[d[1] & 31], VEC.lists.animals[d[2] & 127]].join(' ');
  };
  eq(VEC.vectors.map((v) => second(v.input)), VEC.vectors.map((v) => v.words), 'and node’s SHA-256 over the file’s lists agrees: the file stands alone');
  eq(['ln:' + '00'.repeat(32), 'ecash:abcdefghijklmn', 'chain:' + '11'.repeat(32)].map((x) => W.paymentWordsOf(x)),
     ['fluffy apricot kiwi', 'brave pink clam', 'bubbly copper hummingbird'], 'the three codes pinned on 2026-11-12 are the same today');
  eq(VEC.pieces.map((p) => W.piecesFingerprint(p.secrets.map((s) => ({ secret: s })))), VEC.pieces.map((p) => p.fingerprint),
     'the ecash inputs: the wallet’s fingerprint of each set of secrets is the file’s');
  eq(VEC.pieces.map((p) => W.piecesFingerprint(p.secrets.slice().reverse().map((s) => ({ secret: s })))), VEC.pieces.map((p) => p.fingerprint),
     'in any order');
  ok(VEC.vectors.some((v) => /^ln:/.test(v.input)) && VEC.vectors.some((v) => /^ecash:/.test(v.input)) && VEC.vectors.some((v) => /^chain:/.test(v.input))
     && VEC.pieces.every((p) => VEC.vectors.some((v) => v.input === 'ecash:' + p.fingerprint)), 'the file covers all three kinds, and each set of pieces end to end');
  eq(W.paymentWordsOf(''), '', 'nothing makes no code');
}

// ==== B. what an entry's code is made from ===================================================================================
function partB(W, CT) {
  console.log('\nB. what an entry’s code is made from');
  const P = rnd(), HASH = sha(P), TXID = rnd();
  const ln = W.paymentWordsOf('ln:' + HASH);
  ok(THREE.test(ln), 'three words', ln);
  eq(W.paymentWords({ hash: 'q1', dir: 'in', payHash: HASH }, {}), ln, 'a Lightning receive: from the payment hash it kept');
  eq(W.paymentWords({ hash: 'q2', dir: 'out', bolt11: invoiceWith(HASH) }, {}), ln, 'a Lightning payment: from the invoice it paid');
  eq(W.paymentWords({ hash: 'q3', dir: 'out', preimage: P }, {}), ln, 'or from its proof of payment, hashed');
  eq(W.paymentWords({ hash: 'q4', dir: 'in', payHash: HASH.toUpperCase() }, {}), ln, 'hex in capitals reads the same');
  eq(W.paymentWords({ hash: 'q5', dir: 'out', bolt11: 'lightning:' + invoiceWith(HASH).toUpperCase() }, {}), ln, 'an invoice with lightning: in front, in capitals');
  const chain = W.paymentWordsOf('chain:' + TXID);
  eq(W.paymentWords({ hash: 'onchain-x', dir: 'out', network: 'ON-CHAIN' }, { txid: TXID }), chain, 'on chain: from the transaction id its note kept');
  eq(W.paymentWords({ hash: 'onchain-x', dir: 'out' }, { txid: TXID + ':1' }), chain, 'kept as txid:vout too');
  eq(W.paymentWords({ hash: 'onchain-q-0', dir: 'in', network: 'ON-CHAIN' }, { to: 'on chain' }), '', 'an on-chain deposit has none: the receiver’s mint names no transaction id');
  eq(W.paymentWords({ hash: 'onchain-y', dir: 'out' }, { txid: 'deadbeef' }), '', 'nor does a transaction id that is not one');
  const F = W.piecesFingerprint([{ secret: 's1' }, { secret: 's2' }]);
  const ec = W.paymentWordsOf('ecash:' + F);
  eq(W.paymentWords({ hash: 'token-1', dir: 'in', fp: F }, {}), ec, 'ecash: from the fingerprint the entry kept');
  eq(W.paymentWords({ hash: 'token-2', dir: 'out' }, { to: 'ecash', fp: F }), ec, 'or the one its note kept');
  eq(W.paymentWords({ hash: 'till-' + F, dir: 'in' }, {}), ec, 'an entry named by its pieces (a till’s) reads it from its name');
  eq(W.paymentWords({ hash: 'req-scan-' + F, dir: 'in' }, {}), ec, 'and a scanned token’s');
  eq(W.paymentWords({ hash: 'till-0a1b2c3d', dir: 'in' }, {}), '', 'a till sale named by its request (eight hex) is not read as pieces');
  const tok = CT.getEncodedToken({ mint: MINT, unit: 'sat',
    proofs: [{ amount: 8, secret: 's1', C: '02' + '11'.repeat(32), id: '009a1f293253e41e' }, { amount: 2, secret: 's2', C: '02' + '22'.repeat(32), id: '009a1f293253e41e' }] });
  eq(W.paymentWords({ hash: 'old-sent', dir: 'out' }, { to: 'ecash', token: tok }), ec, 'a token sent before notes kept a fingerprint: from the token’s text, while it is kept');
  eq(W.paymentWords({ hash: 'old-kept', dir: 'out' }, { to: 'ecash', kept: tok }), ec, 'or the text kept after it was claimed');
  eq(W.paymentWords({ hash: 'token-1700000000', dir: 'in', memo: 'ecash' }, {}), '', 'an ecash entry from before entries kept a fingerprint has none: never a made-up code');
  eq(W.paymentWords({ hash: 'q-old', dir: 'in', memo: '' }, {}), '', 'nor a Lightning receive from before receives kept their payment hash');
  eq(W.paymentWords({ hash: 'x', dir: 'out', bolt11: 'lnbc10n1pvjluezpp5qqqsyqcy' }, {}), '', 'nor an invoice with no payment hash in it');
  eq(W.paymentWords(null), '', 'nor nothing');
  eq(W.paymentWords({ hash: 'both', dir: 'out', bolt11: invoiceWith(HASH), fp: F }, { txid: TXID }), ln, 'Lightning first: a card’s payment names its invoice');
}

// ==== C. two wallets, one payment, the same words ============================================================================
async function partC() {
  const R = page(PHONE_WORDS);   // receives
  const P = page(WORDS2);        // pays
  await R.W.connect(MINT, { remember: true });
  await P.W.connect(MINT, { remember: true });
  await P.W.claim((await P.W.invoice(5000, '')).hash);
  ok((await P.W.balanceSats()) === 5000, '(set-up) the payer holds 5,000 sats');
  partA(R.W);
  partB(R.W, R.window.CashuTS);

  console.log('\nC1. Lightning: the payer pays the receiver’s invoice');
  {
    const inv = await R.W.invoice(300, '');
    ok(!!lnHash[inv.bolt11], '(set-up) the receiver’s invoice carries a payment hash', String(inv.bolt11).slice(0, 30));
    const paid = await P.W.pay(inv.bolt11);
    await R.W.claim(inv.hash);
    await storeSettled(R); await storeSettled(P);
    const rRow = R.row(inv.hash);
    const pRow = P.rows().find((e) => e.dir === 'out' && e.bolt11 === inv.bolt11);
    ok(!!rRow && rRow.payHash === lnHash[inv.bolt11], 'the receiver’s entry keeps the invoice’s payment hash', JSON.stringify(rRow && rRow.payHash));
    ok(!!pRow && !!paid, 'the payer’s entry keeps the invoice it paid', JSON.stringify(pRow && pRow.hash));
    const a = R.code(rRow), b = P.code(pRow);
    ok(THREE.test(a) && a === b, 'the receiver and the payer show the same three words', a + ' | ' + b);
    eq(a, R.W.paymentWordsOf('ln:' + lnHash[inv.bolt11]), 'made from the payment hash');
  }

  console.log('\nC2. ecash by token');
  {
    const sent = await P.W.sendToken(120, { unit: 'sat' });
    const got = await R.W.receiveToken(sent.token);
    await storeSettled(R); await storeSettled(P);
    const rRow = R.row(got.hash), pRow = P.row(sent.hash);
    const F = R.W.piecesFingerprint(R.W.tokenInfo(sent.token).proofs);
    ok(!!rRow && rRow.fp === F, 'the receiver’s entry keeps the fingerprint of the pieces it took, and nothing that spends', JSON.stringify(rRow && rRow.fp));
    ok(!!pRow && pRow.fp === F, 'the payer’s entry keeps the fingerprint of the pieces it sent', JSON.stringify(pRow && pRow.fp));
    eq(P.W.tagsFor(sent.hash).fp, F, 'and so does the payer’s note on the token, for when the text is let go');
    const a = R.code(rRow), b = P.code(pRow);
    ok(THREE.test(a) && a === b, 'the receiver and the payer show the same three words', a + ' | ' + b);
    eq(a, R.W.paymentWordsOf('ecash:' + F), 'made from the fingerprint of the pieces paid');
    // the payer's token is claimed and its text let go: the code stays
    P.W.forgetClaimedToken(sent.token);
    await storeSettled(P);
    eq(P.code(P.row(sent.hash)), a, 'once the token is claimed and its text let go, the payer’s code stays');
    eq(P.W.paymentWords(Object.assign({}, pRow, { fp: undefined }), { to: 'ecash', fp: F }), a, 'and the note alone is enough');
    // a usd token, at a two-unit mint, is the same
    const other = await P.W.sendToken(40, { unit: 'sat' });
    const C3 = page(WORDS3);
    await C3.W.connect(MINT, { remember: true });
    const got3 = await C3.W.receiveToken(other.token);
    ok(C3.code(C3.row(got3.hash)) === P.code(P.row(other.hash)) && C3.code(C3.row(got3.hash)) !== a,
       'a second token is another payment: its own code, the same on both sides', C3.code(C3.row(got3.hash)));
  }

  console.log('\nC3. ecash by tap: the payer pays the receiver’s request over the link');
  {
    await R.W.primeLocks();
    const ask = R.W.decodeRequest(R.W.paymentRequest(64, { purpose: 'receive' })) || {};
    link = { receiver: R };
    const made = await P.W.payRequest(Object.assign({}, ask, { sats: 64, unit: 'sat', viaTap: true }), () => {}, {})
      .then((r) => r, (e) => ({ why: (e && e.message) || String(e) }));
    link = null;
    ok(!!made && !made.why && !!made.hash, '(set-up) the payment went over the link', JSON.stringify(made && (made.why || made.hash)));
    await until(() => !!R.row('req-' + ask.id) && R.row('req-' + ask.id).settled === true, 4000);
    await storeSettled(R); await storeSettled(P);
    const rRow = R.row('req-' + ask.id), pRow = P.row(made.hash);
    ok(!!rRow && typeof rRow.fp === 'string' && rRow.fp.length === 14, 'the receiver’s entry for the request keeps the fingerprint', JSON.stringify(rRow && rRow.fp));
    const a = R.code(rRow), b = P.code(pRow);
    ok(THREE.test(a) && a === b, 'the receiver and the payer show the same three words', a + ' | ' + b);
  }

  console.log('\nC4. ecash to an Ecash ID');
  {
    const mine = await R.W.cashuIdMine();
    await P.W.cashuIdAdd(mine.text, 'Alice');
    relay = [];
    const paid = await P.W.cashuIdPay(mine.text, 90);
    ok(relay.length >= 1, '(set-up) one message went over Nostr', String(relay.length));
    const took = await R.W._cashuIdArrived(relay[0].body);
    await until(() => R.rows().some((e) => e.dir === 'in' && e.cid === 'in' && e.settled), 4000);
    await storeSettled(R); await storeSettled(P);
    const rRow = R.rows().find((e) => e.dir === 'in' && e.cid === 'in');
    const pRow = P.row(paid.hash);
    ok(took === 'taken' && !!rRow && !!pRow, '(set-up) taken in, and both sides have an entry', String(took));
    const a = R.code(rRow), b = P.code(pRow);
    ok(THREE.test(a) && a === b, 'the receiver and the payer show the same three words', a + ' | ' + b);
    ok(/^From /.test(rRow.memo) && /^To /.test(pRow.memo), 'and each still names the other (From …, To …)', rRow.memo + ' | ' + pRow.memo);
    // what part E's Ecash ID cases stand on: the payer's note says "ecash", its entry the contact
    eq([P.W.tagsFor(paid.hash).to, !!pRow.cid, !!rRow.cid], ['ecash', true, true], 'the payer’s note says ecash, and both entries are marked an Ecash ID’s');
  }

  console.log('\nC5. a till: a cashier takes a payment for its keeper');
  {
    const K = page(WORDS3);
    const C = page(WORDS4);
    noBooks(C, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    await K.W.connect(MINT, { remember: true });
    await C.W.connect(HOME, { remember: true });
    await K.W.primeLocks();
    await P.W.primeLocks();
    const made = await K.W.tillPassMake();
    const pass = K.W.tillDecode(made.text);
    await C.W.tillJoin(pass);
    ok(C.W.tillCashier() && C.W.tillCashier().pass.id === pass.id, '(set-up) the cashier works the keeper’s till');
    // by request: the payer's locked ecash, delivered to the cashier's request
    const req = C.W.decodeRequest(C.W.paymentRequest(21, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const sent = await P.W.sendToken(21, { unit: 'sat', lockTo: req.lockTo });
    relay = [];
    await C.W._requestPaid(JSON.stringify({ id: req.id, mint: MINT, unit: 'sat', proofs: plainJson(P.W.tokenInfo(sent.token).proofs) }), 'a1', '');
    await storeSettled(C); await storeSettled(P);
    const cRow = (C.W.tillSession ? C.W.tillSession() : []).find((e) => e && e.hash === 'till-' + req.id) || C.row('till-' + req.id);
    ok(!!cRow && cRow.till === true && typeof cRow.fp === 'string', 'the cashier’s till row keeps the fingerprint of what it took', JSON.stringify(cRow && { hash: cRow.hash, fp: cRow.fp }));
    const a = C.code(cRow), b = P.code(P.row(sent.hash));
    ok(THREE.test(a) && a === b, 'by request: the cashier and the payer show the same three words', a + ' | ' + b);
    // and by a token scanned at the till
    const reqS = C.W.decodeRequest(C.W.paymentRequest(9, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const scan = await P.W.sendToken(9, { unit: 'sat', lockTo: reqS.lockTo });
    const took = await C.W.tillTakeToken(scan.token);
    await storeSettled(C);
    const sRow = (C.W.tillSession ? C.W.tillSession() : []).find((e) => e && e.hash === took.hash) || C.row(took.hash);
    const c = C.code(sRow), d = P.code(P.row(scan.hash));
    ok(THREE.test(c) && c === d && c !== a, 'by a scanned token: the cashier and the payer show the same three words', c + ' | ' + d);
    // the keeper takes what the cashier sends on: the same pieces, so the same words
    await until(() => relay.length >= 1, 3000);
    const bodies = relay.map((r) => r.body);
    let keeperRows = [];
    for (const body of bodies) { try { await K.W._tillArrived(pass.id, body); } catch (e) { /* not this one's */ } }
    await until(() => K.rows().filter((e) => e.dir === 'in').length >= 1, 3000);
    await storeSettled(K);
    keeperRows = K.rows().filter((e) => e.dir === 'in');
    const kCodes = keeperRows.map((e) => K.code(e)).filter(Boolean);
    ok(kCodes.length >= 1 && kCodes.every((x) => x === a || x === c), 'the keeper, taking it in, shows the same words as the payer and the cashier', kCodes.join(' | ') + ' of ' + keeperRows.length);
  }

  console.log('\nC6. on chain');
  {
    await P.W.connect(CHAIN, { remember: true });
    await P.W.claim((await P.W.invoice(40000, '')).hash);
    const plan = await P.W.onchainQuote('bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', 20000);
    const fee = plan.options[0];
    const done = await P.W.onchainPay(plan, fee.index);
    /* As the app does with the mint's word (26b-onchain.js `ocTxidOf`): the transaction id, on the payment's note. The
     * melt's own answer here names none (`onchainPay` reads `outpoint` off the top of cashu-ts's answer, which nests the
     * quote), so it comes from the first watch pass, as the app's `onchainFollow` pass tags it. */
    const followed = await P.W.onchainFollow(done.quote);
    const txid = String(done.outpoint || followed.outpoint || '').split(':')[0].toLowerCase();
    if (/^[0-9a-f]{64}$/.test(txid)) P.W.tag('onchain-' + done.quote, { txid: txid });
    await storeSettled(P);
    const pRow = P.row('onchain-' + done.quote);
    ok(/^[0-9a-f]{64}$/.test(txid) && !!pRow, '(set-up) the payer’s mint named the transaction id', String(followed.outpoint));
    eq(P.code(pRow), P.W.paymentWordsOf('chain:' + txid), 'the payer’s code is made from the transaction id its mint gave');
    ok(THREE.test(P.code(pRow)), 'three words', P.code(pRow));
    eq(R.W.paymentWordsOf('chain:' + txid), P.code(pRow), 'a receiver that knows the transaction id (from its explorer) works out the same words');
    // the receiver's side: a deposit to its own address, which its mint names no transaction id for
    await R.W.connect(CHAIN, { remember: true });
    const addr = await R.W.onchainAddress();
    mints.chain.onchainCredit(addr.quote, 6);
    const claimed = await R.W.onchainClaim(addr.quote);
    await storeSettled(R);
    const rRow = R.row(claimed.hash);
    ok(!!rRow && rRow.dir === 'in', '(set-up) the receiver took a deposit on chain', JSON.stringify(claimed));
    eq(R.code(rRow), '', 'the receiver’s deposit shows no code: it does not know the transaction id');
  }
  return { R, P };
}

// ==== D. nothing leaves the phone ============================================================================================
async function partD(ctx) {
  console.log('\nD. nothing leaves the phone');
  const said = [];
  const was = {};
  ['log', 'warn', 'error', 'info'].forEach((k) => { was[k] = ctx.window.console[k]; ctx.window.console[k] = (...a) => said.push(a.map(String).join(' ')); });
  let fetched = 0;
  const realFetch = ctx.window.fetch;
  ctx.window.fetch = () => { fetched += 1; return Promise.reject(new Error('no')); };
  const before = ctx.said.posts.length;
  const dump = () => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); o[k] = ctx.storage.getItem(k); } return JSON.stringify(o); };
  const snap = dump();
  const codes = ctx.rows().map((r) => ctx.code(r)).filter(Boolean);
  ctx.rows().forEach((r) => ctx.W.paymentWords(r));
  await wait(30);
  ['log', 'warn', 'error', 'info'].forEach((k) => { ctx.window.console[k] = was[k]; });
  ctx.window.fetch = realFetch;
  ok(codes.length >= 3, '(set-up) the wallet has payments with codes', String(codes.length));
  ok(fetched === 0 && ctx.said.posts.length === before, 'working the codes out asks nothing: no request and no message to the phone’s native side',
     fetched + ' fetches, ' + (ctx.said.posts.length - before) + ' posts');
  ok(dump() === snap, 'and writes nothing');
  ok(!said.some((l) => codes.some((n) => l.indexOf(n) >= 0)), 'and no log line carries a code', said.filter((l) => codes.some((n) => l.indexOf(n) >= 0)).join(' | ').slice(0, 200));
  const rowsText = JSON.stringify(ctx.rows()) + JSON.stringify(ctx.store('foxy.txmeta', {}));
  ok(!codes.some((n) => rowsText.indexOf(n) >= 0), 'nor is a code kept on any entry or note: it is worked out each time it is shown');
  const src = fs.readFileSync(path.join(ROOT, 'build', 'wallet', '09a-payment-words.js'), 'utf8');
  ok(!/console\.|fetch\(|bridgeAsk|FoxyStore|save\(|mustSave\(|logTx\(/.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')),
     'the rule’s own code logs nothing, asks nothing and writes nothing');
}

// ==== E. the page ============================================================================================================
const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'page.json'), 'utf8'));
const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'manifest.json'), 'utf8'));
const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
const RENDERER = fs.readFileSync(path.join(ROOT, 'build', 'foxy-render.js'), 'utf8');
const unpack = (uuid) => fs.readFileSync(path.join(ROOT, assets.find((a) => a.uuid === uuid).file), 'utf8');
const REACT = unpack('8d4aa6b2-16cb-4c42-a6f2-d85feb8c0047');
const REACT_DOM = unpack('93c76fbd-259d-463c-a60d-5ed97ad7e690');
const shellOpen = shell.open.replace(/data-props="([^"]*)"/, (m, v) => {
  const props = JSON.parse(v.replace(/&quot;/g, '"'));
  props.startStatic = { default: true };
  return 'data-props="' + JSON.stringify(props).replace(/"/g, '&quot;') + '"';
});
const pageHtml = markup
  .replace(/<script src="64b433ba-[^"]*"><\/script>/, '')
  .replace(shell.marker, () => shellOpen + app + '</script>');

function mount() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', (...a) => errors.push(a.map(String).join(' ').slice(0, 300)));
  vc.on('jsdomError', (e) => errors.push('jsdom: ' + String(e && e.message).slice(0, 300)));
  const dom = new JSDOM(pageHtml, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://foxy.test/index.html', virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.IntersectionObserver = w.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.scrollTo = () => {};
  const run = (text) => { const s = w.document.createElement('script'); s.textContent = text; w.document.head.appendChild(s); };
  run('(function(){var n=Number.prototype.toLocaleString;Number.prototype.toLocaleString=function(l,o){return n.call(this,l===undefined?"en-US":l,o);};})();');
  run(REACT);
  run(REACT_DOM);
  const dc = w.document.querySelector('script[type="text/x-dc"]');
  run('window.__foxyComponentFactory = function (DCLogic, StreamableLogic, React) {\n' + dc.textContent
    + '\n;return (typeof Component!=="undefined"&&Component)||undefined;\n};');
  run('(function(){var f=window.__foxyComponentFactory;window.__foxyComponentFactory=function(a,b,R){'
    + 'var C=f(a,b,R);return class extends C{constructor(p){super(p);window.__logic=this;}};};})();');
  run(RENDERER);
  return { dom, w, errors };
}

/* A stand-in wallet with the rows of every case, whose codes are the real wallet's (`real`, from part C): the entries and
 * notes go to it as the HISTORY screen hands them over. */
function standIn(real, txs, tags) {
  const W = {
    connected: true, mintUrl: MINT,
    mintHost: () => 'm.test', mints: () => [MINT],
    switchTo: () => Promise.resolve({}), connect: () => Promise.resolve({}),
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    classify: () => 'unknown',
    tagsFor: (h) => tags[h] || {},
    tag() {},
    backedUp: () => true, pinIsSet: () => false,
    reason: (e) => String((e && e.message) || e),
    formatAmount: (a, u) => a + ' ' + u, unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 9000, mint: MINT }],
    balanceAt: () => 9000, balanceSats: () => Promise.resolve(9000), balanceOf: () => 9000,
    rate: () => Promise.resolve(75000), agreedRate: () => Promise.resolve(75000),
    transactions: () => Promise.resolve(txs.slice()),
    book: () => [], remember() {}, listen: () => () => {},
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: () => ['sat'], twoUnits: () => false,
    walletChoice: () => ({ hold: 'both', recv: '', send: '' }), setWalletChoice() {},
    heldSats: () => 0, heldIn: () => 0, recoveringIn: () => 0, recoveringSats: () => 0, topUpFeeSats: () => 0, meltingIn: () => 0,
    arriving: () => [], lastToken: () => ({}), clearLastToken() {}, pendingMelts: () => [], splitPending: () => null,
    cardSession() {}, cardOwed: () => [], auditTrail: () => [],
    invoiceHash: (t) => real.invoiceHash(t),
    legacyName: (t) => real.legacyName(t),
    cardName: () => '',
    paymentWords: (t, m) => real.paymentWords(t, m),
  };
  return W;
}

async function partE(real) {
  console.log('\nE. the page: the HISTORY card and the detail');
  const NOW = Math.floor(Date.now() / 1000);
  const H1 = sha(rnd()), H2 = sha(rnd()), H3 = sha(rnd()), TX = rnd();
  const INV = invoiceWith(H2);
  const F1 = real.piecesFingerprint([{ secret: 'e1' }]), F2 = real.piecesFingerprint([{ secret: 'e2' }]);
  const F3 = real.piecesFingerprint([{ secret: 'e3' }]), F4 = real.piecesFingerprint([{ secret: 'e4' }]);
  const F5 = real.piecesFingerprint([{ secret: 'e5' }]), F6 = real.piecesFingerprint([{ secret: 'e6' }]);
  const code = (input) => real.paymentWordsOf(input);
  const r = (hash, dir, sats, extra, ago) => Object.assign({ hash, dir, sats, settled: true, state: 'success', mint: MINT, at: NOW - (ago || 60), memo: '' }, extra || {});
  /* Every case of the card's title: [the row, its note, what the title said before, what it says now]. Now (the keeper,
   * 2026-11-27): the note the person wrote, else the payment's QUICK CODE (`OWN`: its own, worked out by the wallet), else what
   * it said before; a swap between this phone's own balances keeps its word, a code nobody else holds naming nothing, and so
   * does a title that warns or says how the payment stands (reclaimed, offline, refused, not completed: the review of
   * 2026-11-27). */
  const OWN = '(its own QUICK CODE)';
  const cases = [
    ['a Lightning receive, no memo', r('c-ln-in', 'in', 500, { payHash: H1 }), {}, 'Received', code('ln:' + H1)],
    ['a Lightning receive whose invoice had a description', r('c-ln-memo', 'in', 400, { payHash: H3, memo: 'Rent for May' }), {}, 'Rent for May', OWN],
    ['a Lightning payment of a pasted invoice', r('c-ln-out', 'out', 300, { bolt11: INV }), { to: INV, note: '' }, INV, code('ln:' + H2)],
    ['a Lightning payment to an address', r('c-ln-addr', 'out', 200, { bolt11: invoiceWith(sha(rnd())) }), { to: 'alice@getfoxy.io', note: '' }, 'alice@getfoxy.io', OWN],
    ['a payment with a note the person wrote', r('c-noted', 'out', 150, { bolt11: invoiceWith(sha(rnd())) }), { to: INV, note: 'Coffee' }, 'Coffee', 'Coffee'],
    ['an ecash token received', r('c-ec-in', 'in', 120, { memo: 'ecash', fp: F1 }), {}, 'ecash', code('ecash:' + F1)],
    ['an ecash token sent', r('c-ec-out', 'out', 110, { memo: 'ecash', fp: F2 }), { to: 'ecash', fp: F2 }, 'ecash', code('ecash:' + F2)],
    ['ecash from an Ecash ID contact', r('c-cid-in', 'in', 90, { memo: 'From Alice', cid: 'in', fp: F3 }), {}, 'From Alice', OWN],
    // (its note's `to` says "ecash" over the entry's "To Bob"; the contact's name is on the entry, so the title is left as it was)
    ['ecash to an Ecash ID contact', r('c-cid-out', 'out', 80, { memo: 'To Bob', cid: 'out', fp: F4 }), { to: 'ecash', fp: F4 }, 'ecash', OWN],
    /* (its memo is the wallet's word "till": THIS SESSION names it by its QUICK CODE so the sale can be told by it at the
     * counter, red team POS-M10, and HISTORY names it the same, so the two lists agree) */
    ['a till’s sale', r('till-0a1b2c3d', 'in', 21, { memo: 'till', till: true, fp: F5 }), {}, 'till', code('ecash:' + F5)],
    ['ecash taken offline', r('req-scan-' + F6, 'in', 30, { memo: 'ecash, offline', trusted: true, settled: false, state: 'pending' }), {}, 'ecash, offline', 'ecash, offline'],
    ['a shop’s memo', r('c-shop', 'in', 70, { memo: 'Shop order 1042', fp: F1 }), {}, 'Shop order 1042', OWN],
    ['an on-chain payment', r('onchain-p1', 'out', 20000, { network: 'ON-CHAIN' }), { to: 'bc1qxy2kgdyg…x0wlh', address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', txid: TX }, 'bc1qxy2kgdyg…x0wlh', code('chain:' + TX)],
    ['an on-chain deposit', r('onchain-q-0', 'in', 15000, { network: 'ON-CHAIN', to: 'on chain' }), { to: 'on chain' }, 'on chain', 'on chain'],
    ['an ecash receive from before fingerprints were kept', r('token-1700000000', 'in', 16, { memo: 'ecash' }), {}, 'ecash', 'ecash'],
    ['a Lightning receive from before payment hashes were kept', r('c-old-ln', 'in', 12, {}), {}, 'Received', 'Received'],
    ['reclaimed ecash', r('reclaim-1', 'in', 10, { memo: 'reclaimed', fp: F2 }), {}, 'reclaimed', 'reclaimed'],
    /* (the review of 2026-11-27: a title that warns or says how the payment stands keeps its words, the code or none) */
    ['ecash a receiver refused', r('c-refused', 'out', 11, { memo: 'ecash, refused', fp: F3 }), {}, 'ecash, refused', 'ecash, refused'],
    ['ecash sent back', r('c-sentback', 'in', 13, { memo: 'ecash, sent back', fp: F4 }), {}, 'ecash, sent back', 'ecash, sent back'],
    ['a card payment not completed', r('c-card-nc', 'in', 14, { memo: 'card, not completed', fp: F5 }), {}, 'Card, not completed', 'Card, not completed'],
    ['a swap between balances', r('c-swap', 'out', 9, { memo: 'swap', bolt11: invoiceWith(sha(rnd())) }), {}, 'swap', 'swap'],
    // its invoice is this phone's own (a TRANSFER, a payment brought home, a crossing, PAY FROM: the wallet's `leg`)
    ['one leg of this phone’s own money moving between mints', r('c-leg', 'out', 8, { bolt11: invoiceWith(sha(rnd())), leg: true }), {}, 'Sent', 'Sent'],
  ];
  const txs = cases.map((c, i) => Object.assign({}, c[1], { at: NOW - 60 - i * 30 }));
  const tags = {};
  cases.forEach((c) => { tags[c[1].hash] = c[2]; });

  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(300);
  const A = w.__logic;
  if (!A) { ok(false, 'the app mounts', errors.join(' | ')); return; }
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) { /* none */ }
  const W = standIn(real, txs, tags);
  w.FoxyWallet = W;
  A.toast = (m) => { A._toasts = (A._toasts || []).concat([m]); };
  A.nextPaidScreen = () => {};
  A.announcePayment = () => {};
  A.setState({ walletLive: true, fresh: false, balSats: 9000, livePrice: 75000, satUsd: 75000 / 1e8, screen: 'home', stack: [] });
  for (let i = 0; i < 6; i++) await wait(15);
  A.go('history');
  A.loadHistory();
  for (let i = 0; i < 10; i++) await wait(15);
  const rows = [].concat(...(A.renderVals().historyGroups || []).map((g) => g.items));
  const byHash = {};
  [].concat(...(A.state.history || []).map((g) => g.items)).forEach((t) => { byHash[t.hash] = t; });
  const titleOf = (hash) => { const i = txs.findIndex((t) => t.hash === hash); return rows[i] ? rows[i].name : '(none)'; };
  ok(rows.length === cases.length, '(set-up) every case is a card in HISTORY', rows.length + ' of ' + cases.length);
  cases.forEach((c) => {
    if (c[4] === OWN) c[4] = real.paymentWords(c[1], c[2]);
    const t = byHash[c[1].hash] || {};
    // before: what the title was, the note or the name (the expression the card had until now)
    const before = (t.note && String(t.note).trim()) || t.name;
    ok(before === c[3] && titleOf(c[1].hash) === c[4], c[0] + ': ' + JSON.stringify(c[3].slice(0, 24)) + ' → ' + JSON.stringify(c[4].slice(0, 24)),
       'before ' + JSON.stringify(before) + ', now ' + JSON.stringify(titleOf(c[1].hash)));
  });
  const text = (w.document.getElementById('dc-root') || w.document.body).textContent;
  ok(text.indexOf(code('ln:' + H1)) >= 0 && text.indexOf(code('ecash:' + F1)) >= 0, 'drawn on the cards');
  /* One name for a payment wherever it is listed: home's recent list, a till's session (review F9). HISTORY's round tile says
   * the payment's currency, not a letter of its name ($ or \u20bf: tests/history-find.js B2), so no letter there can disagree. */
  const badInitial = rows.filter((x) => x.initial !== (byHash[(txs[rows.indexOf(x)] || {}).hash] && byHash[txs[rows.indexOf(x)].hash].unit === 'usd' ? '$' : '\u20bf'))
    .map((x) => x.name + '/' + x.initial);
  ok(rows.length > 0 && badInitial.length === 0, 'each HISTORY card’s tile says its currency, never a letter of another name', JSON.stringify(badInitial));
  const recent = A.state.txs || [];
  ok(recent.length > 0 && recent.every((x) => x.name === titleOf(x.hash)), 'home’s recent list names each payment as its HISTORY card does',
     JSON.stringify(recent.map((x) => [x.name, titleOf(x.hash)])));
  A.tillRole = () => 'keeper';
  const tv = A.tillHistory({ s: Object.assign({}, A.state, { till: { since: 0 } }), sc: 'history' });
  const tillRows = [].concat(...((tv && tv.historyGroups) || []).map((g) => g.items || []));
  /* the payments in a keeper's till lists: every one in, but its own money that came by ways no till takes (its Ecash ID, on
   * chain: `ownWay`, red team POS-M5), in HISTORY's order, each named by its HISTORY card */
  const tillOwn = (t) => !!t.cid || t.network === 'ON-CHAIN' || /^onchain-/.test(String(t.hash || ''));
  const ins = txs.filter((t) => t.dir === 'in' && !tillOwn(t)).map((t) => titleOf(t.hash));
  ok(txs.filter((t) => t.dir === 'in' && tillOwn(t)).map((t) => t.hash).join() === 'c-cid-in,onchain-q-0',
     '(set-up) the till leaves out exactly the Ecash ID payment and the on-chain deposit');
  ok(tillRows.length === ins.length && tillRows.every((x, i) => x.name === ins[i] && x.initial === String(ins[i]).slice(0, 1).toUpperCase()),
     'a till’s session list names each payment in as HISTORY does, initial and all', JSON.stringify(tillRows.map((x, i) => [x.name, x.initial, ins[i]])));

  // the detail: QUICK CODE, near the payment's own references, copied on a tap
  const copied = [];
  A.copyText = (t) => { copied.push(t); return true; };
  const openOf = (hash) => { const i = txs.findIndex((t) => t.hash === hash); rows[i].open(); };
  openOf('c-ln-in');
  await wait(30);
  let v = A.renderVals();
  ok(v.txHasQuick === true && v.txQuick === code('ln:' + H1), 'the detail has its QUICK CODE', v.txQuick);
  const dtext = (w.document.getElementById('dc-root') || w.document.body).textContent;
  ok(/QUICK CODE/.test(dtext) && dtext.indexOf(code('ln:' + H1)) >= 0, 'drawn as a row QUICK CODE');
  // (a receive shows no PAYMENT ID, its mint's quote id: the review of 2026-11-27)
  ok(dtext.indexOf('QUICK CODE') < dtext.indexOf('PAYMENT HASH') && dtext.indexOf('PAYMENT ID') < 0,
     'beside the payment’s own references: above the payment hash');
  v.txCopyQuick();
  ok(copied[copied.length - 1] === code('ln:' + H1) && (A._toasts || []).slice(-1)[0] === 'Quick code copied', 'tapped, it is copied, as the other references are', JSON.stringify(A._toasts));
  A.back ? A.back() : A.setState({ screen: 'history' });
  await wait(30);
  openOf('c-noted');
  await wait(30);
  v = A.renderVals();
  ok(v.txHasQuick === true && THREE.test(v.txQuick), 'a payment with a note still has its QUICK CODE on its detail', v.txQuick);
  A.setState({ screen: 'history' });
  await wait(20);
  openOf('token-1700000000');
  await wait(30);
  v = A.renderVals();
  const otext = (w.document.getElementById('dc-root') || w.document.body).textContent;
  ok(v.txHasQuick === false && !/QUICK CODE/.test(otext), 'an entry that kept nothing to make one from has no QUICK CODE row: never a made-up code');
  ok(errors.length === 0, 'no errors', errors.join(' | ').slice(0, 300));
}

(async () => {
  const { R } = await partC();
  await partD(R);
  await partE(R.W);
  console.log('\n' + (failed ? failed + ' quick-code check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' quick-code checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  the run threw: ' + (e && e.stack)); process.exit(1); });
