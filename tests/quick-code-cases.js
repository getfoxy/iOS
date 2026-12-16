'use strict';
/* quick-code-cases.js: the QUICK CODE in the cases the review of 2026-11-20 found it wrong in, each its own scenario.
 *
 *     node tests/quick-code-cases.js
 *
 * tests/quick-code.js pins the lists, the rule and one payment of each kind between two wallets. These are the cases the
 * review (Local/reports/redteam-2026-11-20/quick-code, probes p2–p13) found the two sides showing different words, or
 * one side none, or the code costing more than it should:
 *
 *   F1  a till sale paid by Lightning: the payer, the cashier and the keeper show the same words (the invoice's payment
 *       hash), and a keeper reading a body from an older cashier that does not say how its sale was paid shows none (p13)
 *   F2  locked ecash taken offline, part handed on offline, the rest claimed online: the entry keeps the payer's words (p7)
 *   F3  a receive killed with its swap at the mint and finished at relaunch: the entry has the payer's words (p5)
 *   F4  a payment brought home over Lightning: its leg out is marked as one, so HISTORY never titles it by a code (p2)
 *   F5  a token's note is given its fingerprint by the caller: `tag` never reads a token's text for it (p11, p12)
 *   F6  no pieces, no fingerprint: '' and no code, never one constant every empty list shares
 *   F7  the vectors file catches a port that multiplies as 32-bit integers
 *   B6  an on-chain payout the mint answers PAID at once has its transaction id, and so its words (p9)
 *   K   nothing is keyed on a code: codes collide (about one 500-entry history in five holds a pair), and the only reader
 *       of the words is the screen that shows them */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./quick-code-lib');
const { page, MINT, HOME, CHAIN, WORDS2, WORDS3, WORDS4, PHONE_WORDS, storeSettled, until, wait, ok, eq, VEC } = L;
const { loadReal, fakeMint, nativePhone, noBooks } = L.H;
const ROOT = path.join(__dirname, '..');
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 400000).unref();

// ==== F1. a till sale paid by Lightning ======================================================================================
async function f1() {
  console.log('\nF1. a till sale paid by Lightning: payer, cashier and keeper');
  const P = page(WORDS2), K = page(WORDS3), C = page(WORDS4);
  noBooks(C, 'a cashier’s till rows are the keeper’s money (forKeeper)');
  await P.W.connect(MINT, { remember: true });
  await P.W.claim((await P.W.invoice(5000, '')).hash);
  await K.W.connect(MINT, { remember: true });
  await C.W.connect(MINT, { remember: true });
  await K.W.primeLocks();
  const pass = K.W.tillDecode((await K.W.tillPassMake()).text);
  await C.W.tillJoin(pass);
  const sale = async (sats, alter) => {
    const inv = await C.W.invoice(sats, '', { lockPub: pass.lock });
    L.relay = [];
    const paid = await P.W.pay(inv.bolt11).then((r) => r, (e) => ({ why: e.message }));
    await C.W.claim(inv.hash).then(null, () => null);
    await until(() => L.relay.length >= 1, 3000);
    const before = K.rows().map((e) => e.hash);
    const bodies = L.relay.map((r) => (alter ? alter(r.body) : r.body));
    const took = [];
    for (const b of bodies) took.push(await K.W._tillArrived(pass.id, b).then((r) => r, (e) => 'threw ' + e.message));
    await until(() => K.rows().some((e) => e.dir === 'in' && e.till && before.indexOf(e.hash) < 0), 3000);
    await storeSettled(K); await storeSettled(C); await storeSettled(P);
    return { inv, paid, took, bodies: L.relay.map((r) => r.body),
             p: P.rows().find((e) => e.dir === 'out' && e.bolt11 === inv.bolt11),
             c: (C.W.tillSession ? C.W.tillSession() : []).find((e) => e && e.till && e.hash === inv.hash) || C.rows().find((e) => e.till && e.hash === inv.hash),
             k: K.rows().find((e) => e.dir === 'in' && e.till && before.indexOf(e.hash) < 0) };
  };
  const one = await sale(30);
  ok(!one.paid.why && !!one.p && !!one.c && !!one.k && one.took[0] === 'taken', '(set-up) paid, sent on and taken',
     JSON.stringify({ why: one.paid.why, took: one.took }));
  const body = JSON.parse(one.bodies[0] || '{}');
  ok(body.payHash === one.c.payHash && /^[0-9a-f]{64}$/.test(body.payHash) && body.codeOf === undefined,
     'the cashier says how the sale was paid: the invoice’s payment hash, in the body it sends the keeper', JSON.stringify(Object.keys(body)));
  const codes = [P.code(one.p), C.code(one.c), K.code(one.k)];
  ok(L.THREE.test(codes[0]) && codes[0] === codes[1] && codes[1] === codes[2], 'the payer, the cashier and the keeper show the same three words',
     JSON.stringify(codes));
  ok(!one.k.fp && one.k.saleHash === body.payHash, 'the keeper’s row keeps the payment hash its cashier said, and no fingerprint of pieces the payer never held',
     JSON.stringify({ fp: one.k.fp, saleHash: !!one.k.saleHash }));
  /* The cashier's word, which the keeper cannot check: it names the sale for the code and is never the row's PAYMENT HASH
   * (the detail's row reads `payHash`, 16-history-lists.js) (round-2 review N1) */
  ok(one.k.payHash === undefined, 'and never as the row’s own payment hash: the detail shows no PAYMENT HASH taken from a cashier’s body',
     JSON.stringify(one.k.payHash));
  // a cashier that says another hash: the keeper's words are what the cashier said (named, never proved)
  const lie = await sale(25, (b) => JSON.stringify(Object.assign(JSON.parse(b), { payHash: 'ab'.repeat(32) })));
  ok(lie.took[0] === 'taken' && K.code(lie.k) === K.W.paymentWordsOf('ln:' + 'ab'.repeat(32)) && lie.k.payHash === undefined,
     'a dishonest cashier chooses the keeper’s words, and that is all: no PAYMENT HASH row, the money as it came',
     JSON.stringify({ took: lie.took, code: K.code(lie.k) }));

  // the same body again, with another payment hash written in: seen already by its pieces, and nothing changes
  const forged = JSON.stringify(Object.assign({}, body, { payHash: crypto.randomBytes(32).toString('hex') }));
  const again = await K.W._tillArrived(pass.id, forged);
  await storeSettled(K);
  ok(again === 'seen' && K.code(K.row(one.k.hash)) === codes[2], 'the same pieces sent again with another payment hash are seen already, by their secrets: the row and its words stay',
     again + ' ' + K.code(K.row(one.k.hash)));

  // an older cashier: the body says nothing of how the sale was paid
  const old = await sale(21, (b) => { const j = JSON.parse(b); delete j.payHash; delete j.codeOf; return JSON.stringify(j); });
  ok(old.took[0] === 'taken' && !!old.k, '(set-up) an older cashier’s body is taken as before', JSON.stringify(old.took));
  ok(K.code(old.k) === '' && old.k.noCode === true && !old.k.fp,
     'a body that does not say how its sale was paid: the keeper shows no code, never one the payer and the cashier do not have',
     JSON.stringify({ code: K.code(old.k), noCode: old.k.noCode, fp: old.k.fp }));
  ok(L.THREE.test(P.code(old.p)) && P.code(old.p) === C.code(old.c), '(and the payer and the cashier still show theirs, the same)');
  // (a sale paid by ecash, whose body says `codeOf: 'pieces'`: tests/quick-code.js C5, the keeper's words the payer's)
}

// ==== F2. part handed on offline, the rest claimed ===========================================================================
async function f2() {
  console.log('\nF2. locked ecash taken offline, part handed on offline, the rest claimed online');
  const settle = async () => { for (let i = 0; i < 400; i++) await new Promise((r) => setTimeout(r, 0)); };
  const dump = (c) => { const o = {}; for (let i = 0; i < c.storage.length; i++) o[c.storage.key(i)] = c.storage.getItem(c.storage.key(i)); return o; };
  const log = (c) => JSON.parse(c.storage.getItem('foxy.cashu.log') || '[]');
  const code = (c, r) => (r ? c.W.paymentWords(r, c.W.tagsFor(r.hash)) : '');
  function pg(o) {
    const opts = o || {};
    const phone = nativePhone({ words: opts.words || PHONE_WORDS });
    let mint = null;
    let ctx = null;
    const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
    ctx = loadReal({
      storage: opts.storage,
      bridge: (w, m) => {
        if (m.action === 'mintRequest') {
          if (ctx.deaf) return reply(w, m.id, null, 'The Internet connection appears to be offline');
          return reply(w, m.id, mint.handle(m));
        }
        if (m.action === 'inboxAnswer') return reply(w, m.id, 'ok');
        const got = phone.answer(w, m);
        if (!got) return reply(w, m.id, null, 'not in this test');
        return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
      },
      before: (w) => { phone.attach(w); mint = opts.sharedMint || fakeMint(w, { p2pk: true }); },
    });
    ctx.deaf = false;
    ctx.mint = mint;
    ctx.W._nodeProbeDelay = [86400000, 86400000];
    return ctx;
  }
  const seed = pg({});
  await seed.W.connect(MINT, null, null, { remember: true });
  await seed.W.claim((await seed.W.invoice(2000, '')).hash);
  const payer = pg({ sharedMint: seed.mint, words: WORDS2 });
  await payer.W.connect(MINT, null, null, { remember: true });
  await payer.W.claim((await payer.W.invoice(2000, '')).hash);
  const stall = pg({ storage: dump(seed), sharedMint: seed.mint });
  await stall.W.connect(MINT, null, null, { remember: true });
  await stall.W.primeLocks();
  const ask = stall.W.decodeRequest(stall.W.paymentRequest(28, { purpose: 'receive' })) || {};
  stall.deaf = true;
  stall.W._privacy({ tor: 'connecting', progress: 0, everUp: false, unprotected: false, transport: 'direct', network: 'none' });
  stall.W.setOffline(true);
  await stall.W.connect(MINT, null, null, { remember: true });
  const paid = await payer.W.sendToken(28, { unit: 'sat', lockTo: ask.lockTo });
  const bits = stall.W.tokenInfo(paid.token);
  stall.W._requestPaid(JSON.stringify({ id: ask.id, mint: String(bits.mint || '').replace(/\/+$/, ''), unit: 'sat',
    proofs: bits.proofs.map((pr) => Object.assign({ id: pr.id, amount: pr.amount, secret: pr.secret, C: pr.C }, pr.dleq ? { dleq: pr.dleq } : {})) }), 'offline-take', 'tap');
  await settle();
  const pRow = log(payer).find((e) => e.hash === paid.hash);
  const r0 = log(stall).find((e) => e.hash === 'req-' + ask.id);
  ok(!!r0 && code(stall, r0) === code(payer, pRow) && L.THREE.test(code(payer, pRow)), '(set-up) on arrival, both show the payer’s words',
     code(stall, r0) + ' / ' + code(payer, pRow));
  const out = await stall.W.sendToken(4, { unit: 'sat' }).then((r) => ({ made: r }), (e) => ({ why: e.message }));
  ok(!!out.made, '(set-up) 4 sats of it handed on, offline', out.why);
  stall.deaf = false;
  stall.W.setOffline(false);
  stall.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
  await stall.W.connect(MINT, null, null, { remember: true });
  await stall.W.claimUnclaimed(); await settle();
  const r1 = log(stall).find((e) => e.hash === 'req-' + ask.id);
  ok(!!r1 && r1.settled === true, '(set-up) the rest claimed online, into the same entry', JSON.stringify(r1 && { state: r1.state, sats: r1.sats }));
  ok(!!r1 && r1.fp === r0.fp && code(stall, r1) === code(payer, pRow),
     'the entry keeps the payer’s fingerprint, and its words, when what was left of it is claimed', JSON.stringify({ before: r0.fp, after: r1 && r1.fp }));
}

// ==== F3. a receive killed with its swap at the mint =========================================================================
async function f3() {
  console.log('\nF3. a receive killed after its swap reached the mint, finished at relaunch');
  const R = page(PHONE_WORDS), P = page(WORDS2);
  await R.W.connect(MINT, { remember: true });
  await P.W.connect(MINT, { remember: true });
  await P.W.claim((await P.W.invoice(5000, '')).hash);
  const sent = await P.W.sendToken(150, { unit: 'sat' });
  global.__lose = (w, url) => w === R.window && /\/v1\/(swap|restore)$/.test(url);
  await Promise.race([R.W.receiveToken(sent.token).then(() => null, () => null), wait(8000)]);
  await storeSettled(R);
  global.__lose = null;
  const recs = R.store('foxy.cashu.swaps', []) || [];
  const rec = recs.find((x) => x.kind === 'receive');
  ok(!!rec && rec.fp === P.row(sent.hash).fp, 'the receive’s swap record keeps the fingerprint of the pieces (a field on the write it always made)',
     JSON.stringify(rec && { kind: rec.kind, fp: rec.fp }));
  const R2 = page(PHONE_WORDS, { storage: R.storage });
  await R2.W.connect(MINT, { remember: true });
  await R2.W.recoverSwaps();
  await storeSettled(R2); await storeSettled(P);
  const rRows = R2.rows().filter((e) => e.dir === 'in' && e.sats === 150);
  const pCode = P.code(P.row(sent.hash));
  ok(rRows.length === 1, '(set-up) one entry, written at relaunch', JSON.stringify(rRows));
  ok(rRows.length === 1 && R2.code(rRows[0]) === pCode && L.THREE.test(pCode), 'the entry the relaunch writes shows the payer’s words',
     JSON.stringify({ receiver: rRows[0] && R2.code(rRows[0]), payer: pCode }));
}

// ==== F4. a payment brought home: its leg out is marked =======================================================================
async function f4() {
  console.log('\nF4. a payment brought home over Lightning: the leg out is this phone’s own');
  const R = page(PHONE_WORDS), P = page(WORDS2);
  await R.W.connect(HOME, { remember: true });
  await P.W.connect(MINT, { remember: true });
  await P.W.claim((await P.W.invoice(5000, '')).hash);
  const mine = await R.W.cashuIdMine();
  await P.W.cashuIdAdd(mine.text, 'Alice');
  L.relay = [];
  const paid = await P.W.cashuIdPay(mine.text, 300).then((r) => r, (e) => ({ why: e.message }));
  ok(!paid.why && L.relay.length >= 1, '(set-up) paid by Ecash ID', paid.why);
  await R.W._cashuIdArrived(L.relay[0].body).then(null, () => null);
  const v = R.W.cashuIdWaiting()[0];
  // (BRING IT HOME twice: the first asks the way home's fee, as nothing is asked of a mint before the receiver answers; the second takes it)
  await R.W.cashuIdDecide(v.key, 'home', false).then(null, () => null);
  await R.W.cashuIdDecide(v.key, 'home', false).then(null, () => null);
  for (let i = 0; i < 6; i++) { try { await R.W.carryResume(); } catch (e) { /* none */ } await wait(300); }
  await storeSettled(R); await storeSettled(P);
  const legs = R.rows().filter((e) => e.dir === 'out' && e.bolt11);
  ok(legs.length === 1 && legs[0].leg === true, 'the melt that brought it home is marked as one leg of this phone’s own money (`leg`)',
     JSON.stringify(legs.map((e) => ({ memo: e.memo, leg: e.leg }))));
  const kept = R.rows().find((e) => e.dir === 'in' && e.cid === 'in' && e.fp);
  ok(!!kept && R.code(kept) === P.code(P.rows().find((e) => e.cid === 'out')), 'the payment itself still shows the payer’s words');
  const home = R.rows().find((e) => e.dir === 'in' && e.cid === 'in' && e.mint === HOME);
  ok(!!home && R.code(home) === P.code(P.rows().find((e) => e.cid === 'out')) && L.THREE.test(R.code(home)),
     'and the row it landed as at home shows them too, where the person looks', JSON.stringify(home && { memo: home.memo, code: R.code(home) }));
  const payerLegs = P.rows().filter((e) => e.leg);
  ok(payerLegs.length === 0, 'no payment the person made is marked as a leg', JSON.stringify(payerLegs.map((e) => e.hash)));
  // a leg has no code at all, on its card or its detail: its invoice is this phone's own (round-2 review N2)
  ok(legs.length === 1 && R.code(legs[0]) === '', 'the leg has no QUICK CODE: none on its detail either', JSON.stringify(legs[0] && R.code(legs[0])));
}

// ==== F5, F6, F7: the note, the fingerprint, the vectors =====================================================================
async function f567() {
  console.log('\nF5. a token’s note is given its fingerprint; F6. no pieces, no fingerprint; F7. the vectors catch an integer port');
  // (a seed of its own: the stand-in mint has seen the others' counters)
  const P = page('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
  const W = P.W, CT = P.window.CashuTS;
  const pieces = (n) => Array.from({ length: n }, () => ({ id: '009a1f293253e41e', amount: 1, secret: crypto.randomBytes(32).toString('hex'), C: '02' + crypto.randomBytes(32).toString('hex') }));
  const big = pieces(10000);
  const tok = CT.getEncodedToken({ mint: MINT, unit: 'sat', proofs: big });
  // a token's text is read for its pieces by way of `unwrap` (09a-payment-words.js `piecesOfText`): counted here
  let reads = 0;
  const real = W.unwrap;
  W.unwrap = function (x) { if (x === tok) reads += 1; return real.apply(this, arguments); };
  const t0 = process.hrtime.bigint();
  W.tag('f5-big', { to: 'ecash', token: tok });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  W.unwrap = real;
  ok(reads === 0, '`tag` with a token of 10,000 pieces reads none of it (it took 825 ms, every send)', reads + ' reads, ' + ms.toFixed(1) + ' ms');
  ok(W.tagsFor('f5-big').fp === undefined, 'and keeps no fingerprint it was not given');
  const F = W.piecesFingerprint(big);
  W.tag('f5-given', { to: 'ecash', token: tok, fp: F });
  ok(W.tagsFor('f5-given').fp === F, 'the fingerprint the caller gives is kept');
  W.tag('f5-given', { token: 'cashuBother', fp: W.piecesFingerprint(pieces(2)) });
  ok(W.tagsFor('f5-given').fp === F, 'and never written over: a note given another token later keeps the payment’s');
  W.tag('f5-junk', { fp: 'not a fingerprint' });
  ok(W.tagsFor('f5-junk').fp === undefined, 'a fingerprint not of the shape is not kept');

  // a token sent: the note's fingerprint is the entry's, given by the send that made it
  await P.W.connect(MINT, { remember: true });
  await P.W.claim((await P.W.invoice(500, '')).hash);
  const sent = await P.W.sendToken(60, { unit: 'sat' });
  await storeSettled(P);
  const row = P.row(sent.hash);
  ok(!!row && typeof row.fp === 'string' && row.fp.length === 14 && W.tagsFor(sent.hash).fp === row.fp,
     'a token sent: its note and its entry keep the same fingerprint, of the pieces in it', JSON.stringify({ row: row && row.fp, note: W.tagsFor(sent.hash).fp }));
  ok(row.fp === W.piecesFingerprint(W.tokenInfo(sent.token).proofs), 'the fingerprint of the pieces the token holds');

  // F6
  const none = [[], [{}], [{ secret: '' }], [{ secret: null }], [null], null, undefined, 'x', {}];
  ok(none.every((x) => W.piecesFingerprint(x) === ''), 'no pieces, or pieces with no secret: the fingerprint is \'\'',
     JSON.stringify(none.map((x) => W.piecesFingerprint(x))));
  ok(W.paymentWords({ hash: 'f6', dir: 'in', fp: W.piecesFingerprint([]) }, {}) === '', 'and an entry written with it has no code');
  ok(W.piecesFingerprint([{ secret: 'a' }]) !== W.piecesFingerprint([{ secret: 'b' }]) && W.piecesFingerprint([{ secret: 'a' }]).length === 14,
     '(pieces with secrets are fingerprinted as before)');

  // F7
  const imul = (secrets) => {
    const parts = secrets.slice().sort().join('|');
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < parts.length; i++) { const c = parts.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 + c, 2654435761) >>> 0; }
    return ('0000000' + h1.toString(36)).slice(-7) + ('0000000' + h2.toString(36)).slice(-7);
  };
  const port = VEC.fingerprintIntegerPort || {};
  eq(VEC.pieces.map((p) => imul(p.secrets)), port.integerFingerprints, 'the vectors file says what a 32-bit integer port gives for its three sets of pieces');
  ok(VEC.pieces.every((p) => imul(p.secrets) !== p.fingerprint && W.piecesFingerprint(p.secrets.map((s) => ({ secret: s }))) === p.fingerprint),
     'and all three catch it: the wallet’s floating-point fold gives the file’s fingerprints, an integer one none of them');
  ok(/bit for bit/.test(String(port.about || '')) && /floating-point/i.test(String(port.about || '')), 'the file says a port must reproduce the floating-point arithmetic bit for bit');
}

// ==== B6. an on-chain payout answered PAID at once ===========================================================================
async function b6() {
  console.log('\nB6. an on-chain payout the mint answers PAID at once');
  const P = page(WORDS2);
  await P.W.connect(CHAIN, { remember: true });
  await P.W.claim((await P.W.invoice(40000, '')).hash);
  L.mints.chain.paidAtOnce(true);
  const plan = await P.W.onchainQuote('bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', 20000);
  const done = await P.W.onchainPay(plan, plan.options[0].index).then((r) => r, (e) => ({ why: e.message }));
  L.mints.chain.paidAtOnce(false);
  ok(done.state === 'PAID', '(set-up) the mint answered PAID', JSON.stringify(done.why || done.state));
  const txid = String(done.outpoint || '').split(':')[0];
  ok(/^[0-9a-f]{64}$/.test(txid), 'the payout says the transaction the mint broadcast (cashu-ts keeps it on the quote)', JSON.stringify(done.outpoint));
  // as the app does right after paying (26b-onchain.js `ocPay`)
  P.W.tag('onchain-' + done.quote, { txid: txid });
  await storeSettled(P);
  const row = P.row('onchain-' + done.quote);
  ok(!!row && P.code(row) === P.W.paymentWordsOf('chain:' + txid) && L.THREE.test(P.code(row)), 'and so its entry has its words, made from the transaction id',
     JSON.stringify(row && P.code(row)));
  ok((P.W.onchainSending() || []).every((r) => r.quote !== done.quote), '(nothing follows it after this: it is PAID)');
}

// ==== K. nothing is keyed on a code ==========================================================================================
async function k() {
  console.log('\nK. nothing is keyed on a code');
  const P = page(WORDS2);
  const W = P.W;
  // two payments with the same words: they happen, and often
  const seen = {};
  let pair = null;
  for (let i = 0; i < 20000 && !pair; i++) {
    const input = 'ln:' + crypto.createHash('sha256').update('k' + i).digest('hex');
    const w = W.paymentWordsOf(input);
    if (seen[w]) pair = [seen[w], input, w]; else seen[w] = input;
  }
  ok(!!pair, 'two payments with the same three words are found in a few hundred: codes collide, by design', JSON.stringify(pair));
  let p500 = 1;
  for (let i = 0; i < 500; i++) p500 *= (524288 - i) / 524288;
  ok(Math.abs((1 - p500) - 0.21) < 0.01, 'about one history of 500 entries in five holds a pair (' + ((1 - p500) * 100).toFixed(1) + '%)');
  /* The only readers of the words: the export, and HISTORY, which shows them, and HISTORY's SEARCH (`findPayment` in
   * 20-helpers.js), which lists every payment a code names and acts on none (tests/history-find.js A2b, B5). Any other reader
   * is something keyed on a code, which must never be: no match, refund or settlement. A new reader fails this. */
  const readers = [];
  for (const dir of ['build/wallet', 'build/app']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((x) => /\.js$/.test(x))) {
      const lines = fs.readFileSync(path.join(ROOT, dir, f), 'utf8').split('\n');
      lines.forEach((ln, i) => {
        if (/\b(paymentWords|paymentWordsOf|wordsOf)\s*\(|\bwordsInputOf\s*\(|\b(t|tx)\.quick\b|txQuick|\bwordsMemo\b/.test(ln) && !/^\s*(\/\/|\*|\/\*)/.test(ln)) readers.push(dir + '/' + f + ':' + (i + 1));
      });
    }
  }
  /* (Build 34) and ASK FOXY's help (26x-help-flows.js), which shows a picked payment's code as the title of its own line in
   * the chat, as HISTORY does: never kept with the case (its line is kept as PAYMENT), never in what the chat asks the server
   * (26x-help-chat.js sends the question alone), never compared or looked up (tests/help-flows.js Q) */
  const allowed = /^build\/wallet\/(09a-payment-words|20-helpers)\.js:|^build\/app\/(16-history-lists|26-render-history-and-contacts|26m-till|26x-help-flows)\.js:/;
  const others = readers.filter((r) => !allowed.test(r));
  ok(readers.length > 0 && others.length === 0, 'the words are read only where they are made and where HISTORY shows them', JSON.stringify(others));
  const shown = readers.filter((r) => /^build\/app\//.test(r)).map((r) => {
    const [f, n] = r.split(':');
    return fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n')[Number(n) - 1].trim();
  });
  ok(shown.every((ln) => !/===|!==|indexOf|find\(|filter\(|\[[^\]]*quick[^\]]*\]\s*=/.test(ln.replace(/t\.whoPlain && t\.quick/g, ''))),
     'and HISTORY only shows them: no comparison, lookup or key made of them', JSON.stringify(shown));
}

(async () => {
  await f1();
  await f2();
  await f3();
  await f4();
  await f567();
  await b6();
  await k();
  const s = L.stats();
  console.log('\n' + (s.failed ? s.failed + ' quick-code case check(s) failed, ' + s.passed + ' passed' : 'all ' + s.passed + ' quick-code case checks pass'));
  process.exit(s.failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  the run threw: ' + (e && e.stack)); process.exit(1); });
