'use strict';
/* request-paid-twice.js — a Cashu payment request paid a second time inside the 90 s answering window.
 *
 *     node tests/request-paid-twice.js
 *
 * Covers:
 *   1. The receive screen (`syncInbox`, `railRequest`, `requestPaidHere`, `forgetRequests`, `inboxWake`):
 *      leaving the screen after a payment still holds the inbox open for 90 s (`closeInbox(90)`), while
 *      an unused address still closes at once (`closeInbox(0)`).
 *   2. Ordinary Cashu requests (`dropOpenRequest`, `notePaidRequest`, `paidRequests`, `paidAgainFor`,
 *      `paidAgainOpen`, `loggedPieces`, `PAID_AGAIN_MOST`, `PAID_AGAIN_MS`):
 *      - a second locked payment to the same request lands once and credits the receiver's balance;
 *      - replaying either payment's proofs is refused with 409 (no double credit);
 *      - unlocked ecash to the closed request is refused with 422;
 *      - openRequests and lockKeys for both payments are cleared once swapped;
 *      - additional payments are capped at PAID_AGAIN_MOST and expire after PAID_AGAIN_MS.
 *   3. Guest till requests (`tillRequestPaid`, `tillKeysWanted`):
 *      - a second locked payment to a paid till request is taken for the keeper as extra (422 with
 *        `[keeper] ` mark) rather than lost, and a replay is refused with 409.
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
const fs = require('fs');
const path = require('path');

const MINT = 'https://m.test';
const ONION = 'http://' + 'a'.repeat(55) + 'd.onion/' + 'ab'.repeat(8);
const PASS_WORDS = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const PAYER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

let failed = 0;
const ok = (good, what, more) => {
  console.log((good ? 'ok   ' : 'FAIL ') + what + (good || more == null ? '' : ' :: ' + more));
  if (!good) failed += 1;
};

/* ---- lifted app methods for the 90 s inbox hold checks ---- */
const SRC = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
function method(sig) {
  const at = SRC.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  let i = SRC.indexOf('{', at), depth = 0, j = i;
  for (; j < SRC.length; j++) {
    if (SRC[j] === '{') depth++;
    else if (SRC[j] === '}') { depth--; if (depth === 0) break; }
  }
  return SRC.slice(at + 3, j + 1);
}
const lifted = new Function('return {'
  + method('railRequest(sats, purpose, usdCents) {') + ',\n'
  + method('inboxWake() {') + ',\n'
  + method('inboxWakeArm() {') + ',\n'
  + method('inboxWakeStop() {') + ',\n'
  + method('forgetRequests(paid) {') + ',\n'
  + method('syncInbox() {') + ',\n'
  + method('requestPaidHere(ev) {') + ',\n'
  + method('recvPicked(unit) {') + ',\n'
  + method('txIsNew(hash) {') + '}')();

function makeWalletPage(sharedMint, words) {
  const phone = nativePhone({ words });
  const answers = [];
  const nostrSent = [];
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, sharedMint.handle(m));
      if (m.action === 'inboxOpen') return reply(w, m.id, JSON.stringify({ onion: ONION }));
      if (m.action === 'inboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'inboxAnswer') {
        answers.push({ answer: m.answer, status: m.status, text: m.text });
        return reply(w, m.id, 'ok');
      }
      if (m.action === 'tillKeyMake') {
        const tail = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
        return reply(w, m.id, 'nprofile1' + tail + tail);
      }
      if (m.action === 'tillKeyDrop' || m.action === 'tillInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'tillInboxOpen') return reply(w, m.id, String((m.ids || []).length));
      if (m.action === 'nostrSend') { nostrSent.push({ target: m.target, body: m.body }); return reply(w, m.id, '2'); }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test: ' + m.action);
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!sharedMint.attached) {
        sharedMint.attach(w);
        sharedMint.attached = true;
      }
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  const store = (k, def) => {
    try { const v = ctx.window.FoxyStore.getItem(k); return v == null ? def : JSON.parse(v); } catch (e) { return def; }
  };
  return Object.assign(ctx, { answers, nostrSent, phone, store });
}

async function waitFor(fn, ms) {
  const end = Date.now() + (ms || 3000);
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 15));
  }
  return !!fn();
}

async function deliver(receiverCtx, body, id) {
  const before = receiverCtx.answers.length;
  receiverCtx.W._requestPaid(JSON.stringify(body), id);
  await waitFor(() => receiverCtx.answers.length > before, 3000);
  return receiverCtx.answers[receiverCtx.answers.length - 1];
}

async function run() {
  /* =========================================================================
   * 1. App-side 90-second answering window after a paid request
   * ========================================================================= */
  {
    const closed = [];
    const ways = { onion: ONION, nostr: 'nprofile1test' };
    global.FoxyStore = { MODE: 0 };
    global.window = {
      FoxyStore: global.FoxyStore,
      FoxyWallet: {
        mintUrl: MINT,
        openInbox: () => Promise.resolve(ways),
        closeInbox: (hold) => closed.push(hold),
        paymentRequest: () => 'creqAtest',
        primeLocks: () => Promise.resolve(1),
      },
    };
    const app = Object.assign({
      state: { screen: 'confirm', flow: 'receive' },
      _seenSeeded: true,
      _inboxUrl: ways,
      offlineNow: () => false,
      setState(o) { Object.assign(this.state, typeof o === 'function' ? o(this.state) : o); },
      refreshBalance() {}, hideMelt() {}, showMelt() {}, toast() {},
      loadHistory() {}, spMarkPaid() {}, closeReceive() { this.state.screen = 'home'; }, noteReceived() {},
    }, lifted);

    // build and show a Cashu request naming the open inbox
    app.railRequest(50, 'receive', 0);
    await app._creqs[Object.keys(app._creqs)[0]].ready;
    ok(Object.keys(app._creqs).length === 1, 'app: request is cached while on screen');

    // first payment lands: forgetRequests() empties _creqs and screen leaves confirm
    app.requestPaidHere({ stage: 'paid', purpose: 'receive', id: 'req1', sats: 50 });
    ok(Object.keys(app._creqs).length === 0, 'app: paid request is cleared from _creqs so it is not offered again');

    // syncInbox runs after the 1.5 s debounce
    app._inboxLeftAt = Date.now() - 2000;
    app.syncInbox();
    ok(closed.length === 1 && closed[0] === 90,
      'app: leaving after a paid request still holds the inbox open for 90 s', JSON.stringify(closed));

    // next inbox where no request is ever shown closes immediately (hold 0)
    app._inboxUrl = ways;
    app._inboxLeftAt = Date.now() - 2000;
    app.syncInbox();
    ok(closed.length === 2 && closed[1] === 0,
      'app: an unused inbox after that still closes at once (hold 0)', JSON.stringify(closed));

    // backgrounding resets the shown flag so a fresh inbox after wake does not inherit it
    app._inboxUrl = ways;
    app._inboxShown = true;
    app.inboxWake();
    app._inboxUrl = ways;
    app._inboxLeftAt = Date.now() - 2000;
    app.syncInbox();
    ok(closed.length === 3 && closed[2] === 0,
      'app: inboxWake resets _inboxShown for the next inbox', JSON.stringify(closed));
  }

  /* =========================================================================
   * 2. Ordinary Cashu request paid twice (and replays, unlocked, cap, expiry)
   * ========================================================================= */
  {
    // one shared fake mint for receiver and payers
    let mint = null;
    const sharedMint = {
      attached: false,
      attach(w) { mint = fakeMint(w, { p2pk: true }); },
      handle(m) { return mint.handle(m); },
    };
    const R = makeWalletPage(sharedMint, PHONE_WORDS);
    const P = makeWalletPage(sharedMint, PAYER_WORDS);

    await R.W.connect(MINT, { remember: true });
    await P.W.connect(MINT, { remember: true });
    const inv = await P.W.invoice(1000, '');
    await P.W.claim(inv.hash);

    // receiver creates a locked Cashu request for 50 sats
    await R.W.primeLocks();
    const reqText = R.W.paymentRequest(50, { purpose: 'receive', deliverTo: { onion: ONION } });
    const req = R.W.decodeRequest(reqText);
    ok(!!req && !!req.id && !!req.lockTo, 'wallet: receiver built a locked payment request', JSON.stringify(req && { id: req.id, lockTo: req.lockTo }));

    // helper: payer mints 50 sats locked (or unlocked) to req.lockTo
    async function makePayment(lock) {
      const sent = await P.W.sendToken(50, lock ? { lockTo: req.lockTo } : {});
      const dec = P.window.CashuTS.getDecodedToken(sent.token, []);
      return { id: req.id, mint: MINT, unit: 'sat', proofs: dec.proofs };
    }

    // first payment lands
    const pay1 = await makePayment(true);
    const ans1 = await deliver(R, pay1, 'a1');
    await waitFor(() => Object.keys(R.store('foxy.req.unclaimed', {})).length === 0, 3000);
    const bal1 = await R.W.balanceSats();
    ok(ans1 && ans1.status === 200 && bal1 === 50,
      'wallet: first payment lands and credits 50 sats', JSON.stringify({ ans1, bal1 }));
    ok(!R.store('foxy.req.open', {})[req.id], 'wallet: first payment closes the open request');
    ok(!R.store('foxy.req.lockkeys', {})[req.id], 'wallet: first payment drops its lock key after swap');

    // second payment (different proofs, same request id, locked to the same key) lands too
    const pay2 = await makePayment(true);
    const ans2 = await deliver(R, pay2, 'a2');
    await waitFor(() => Object.keys(R.store('foxy.req.unclaimed', {})).length === 0, 3000);
    const bal2 = await R.W.balanceSats();
    const log2 = R.store('foxy.cashu.log', []).filter((e) => e && e.dir === 'in');
    ok(ans2 && ans2.status === 200 && bal2 === 100,
      'wallet: second payment to the same request lands and credits 100 sats total', JSON.stringify({ ans2, bal2 }));
    ok(log2.length === 2 && log2[0].hash !== log2[1].hash,
      'wallet: both payments have distinct history entries', JSON.stringify(log2.map((e) => e.hash)));
    ok(Object.keys(R.store('foxy.req.open', {})).length === 0,
      'wallet: openRequests is empty after the second payment swaps');
    ok(Object.keys(R.store('foxy.req.lockkeys', {})).length === 0,
      'wallet: lockKeys is empty after the second payment swaps');

    // replay of payment 1 or payment 2 is refused with 409 and never double-credits
    const dup1 = await deliver(R, pay1, 'dup1');
    const dup2 = await deliver(R, pay2, 'dup2');
    const balDup = await R.W.balanceSats();
    ok(dup1 && dup1.status === 409 && dup2 && dup2.status === 409 && balDup === 100,
      'wallet: replaying either payment is refused with 409 and does not double credit', JSON.stringify({ dup1, dup2, balDup }));

    // unlocked payment to the closed request is refused with 422
    const unlocked = await makePayment(false);
    const ansUnlocked = await deliver(R, unlocked, 'un1');
    const balUnlocked = await R.W.balanceSats();
    ok(ansUnlocked && ansUnlocked.status === 422 && balUnlocked === 100,
      'wallet: unlocked ecash to a closed request is still refused with 422', JSON.stringify({ ansUnlocked, balUnlocked }));

    // cap at PAID_AGAIN_MOST (3 additional payments: pay2 was #1, pay3 #2, pay4 #3, pay5 refused)
    const pay3 = await makePayment(true);
    const ans3 = await deliver(R, pay3, 'a3');
    await waitFor(() => Object.keys(R.store('foxy.req.unclaimed', {})).length === 0, 3000);
    const pay4 = await makePayment(true);
    const ans4 = await deliver(R, pay4, 'a4');
    await waitFor(() => Object.keys(R.store('foxy.req.unclaimed', {})).length === 0, 3000);
    const pay5 = await makePayment(true);
    const ans5 = await deliver(R, pay5, 'a5');
    const balCap = await R.W.balanceSats();
    ok(ans3.status === 200 && ans4.status === 200 && ans5.status === 422 && balCap === 200,
      'wallet: additional payments are capped at PAID_AGAIN_MOST (3)', JSON.stringify({ s3: ans3.status, s4: ans4.status, s5: ans5.status, balCap }));

    // expiry after PAID_AGAIN_MS: a fresh request paid once refuses a second payment once the window passes
    await R.W.primeLocks();
    const reqText2 = R.W.paymentRequest(50, { purpose: 'receive', deliverTo: { onion: ONION } });
    const req2 = R.W.decodeRequest(reqText2);
    const pA = await P.W.sendToken(50, { lockTo: req2.lockTo });
    const ansA = await deliver(R, { id: req2.id, mint: MINT, unit: 'sat', proofs: P.window.CashuTS.getDecodedToken(pA.token, []).proofs }, 'exp1');
    await waitFor(() => Object.keys(R.store('foxy.req.unclaimed', {})).length === 0, 3000);
    const pB = await P.W.sendToken(50, { lockTo: req2.lockTo });
    const realNow = R.window.Date.now;
    R.window.Date.now = () => realNow() + 5 * 60 * 1000;
    const ansB = await deliver(R, { id: req2.id, mint: MINT, unit: 'sat', proofs: P.window.CashuTS.getDecodedToken(pB.token, []).proofs }, 'exp2');
    R.window.Date.now = realNow;
    ok(ansA.status === 200 && ansB.status === 422,
      'wallet: after PAID_AGAIN_MS expires, a second payment is refused with 422', JSON.stringify({ ansA, ansB }));
  }

  /* =========================================================================
   * 3. Guest till request paid twice -> taken for keeper as extra, not lost
   * ========================================================================= */
  {
    let mint = null;
    const sharedMint = {
      attached: false,
      attach(w) { mint = fakeMint(w, { p2pk: true }); },
      handle(m) { return mint.handle(m); },
    };
    const K = makeWalletPage(sharedMint, PHONE_WORDS);
    const C = makeWalletPage(sharedMint, PASS_WORDS);
    const P = makeWalletPage(sharedMint, PAYER_WORDS);

    await K.W.connect(MINT, { remember: true });
    await C.W.connect(MINT, { remember: true });
    await P.W.connect(MINT, { remember: true });
    const inv = await P.W.invoice(500, '');
    await P.W.claim(inv.hash);

    const made = await K.W.tillPassMake();
    const joined = await C.W.tillJoin(made.text);
    const reqText = C.W.paymentRequest(40, { unit: 'sat', lockPub: joined.pass.lock, purpose: 'till', deliverTo: { onion: ONION } });
    const req = C.W.decodeRequest(reqText);

    const t1 = await P.W.sendToken(40, { lockTo: req.lockTo });
    const body1 = { id: req.id, mint: MINT, unit: 'sat', proofs: P.window.CashuTS.getDecodedToken(t1.token, []).proofs };
    const a1 = await deliver(C, body1, 'till1');
    ok(a1 && a1.status === 200, 'till: first payment to till request succeeds (200)', JSON.stringify(a1));

    const t2 = await P.W.sendToken(40, { lockTo: req.lockTo });
    const body2 = { id: req.id, mint: MINT, unit: 'sat', proofs: P.window.CashuTS.getDecodedToken(t2.token, []).proofs };
    const a2 = await deliver(C, body2, 'till2');
    await waitFor(() => C.nostrSent.length >= 2, 3000);
    const tillRows = C.store('foxy.cashu.log', []).filter((e) => e && e.till);
    ok(a2 && a2.status === 422 && /^\[keeper\] /.test(String(a2.text || '')) && /already paid/i.test(String(a2.text || '')),
      'till: second payment is taken for the keeper as extra with [keeper] already-paid word', JSON.stringify(a2));
    ok(tillRows.length === 2 && tillRows.some((x) => x && x.tillNotSale === true) && C.nostrSent.length === 2,
      'till: cashier logs and forwards both payments to the keeper (second marked tillNotSale)',
      JSON.stringify({ rows: tillRows.map((x) => ({ hash: x.hash, tillNotSale: !!x.tillNotSale })), sent: C.nostrSent.length }));

    const dup = await deliver(C, body2, 'till2-dup');
    ok(dup && dup.status === 409 && C.store('foxy.cashu.log', []).filter((e) => e && e.till).length === 2,
      'till: replaying the second payment is refused with 409 and not added again', JSON.stringify(dup));
  }

  console.log('');
  console.log(failed ? failed + ' request-paid-twice check(s) failed' : 'all request-paid-twice checks pass');
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.error(e); process.exit(1); });
