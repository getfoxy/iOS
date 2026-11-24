'use strict';
/* split-fixes.js — Split a Bill, held to the 2026-11-22 review's findings.
 *
 *     node tests/split-fixes.js
 *
 * The app class is the real one (build/foxy-app.js, so run after tools/join-sources.py), made with a stub React and
 * a synchronous setState; where money moves, the wallet is the real one on a test mint (tests/harness.js).
 *
 *   C4  a bill paid in full while no split screen was up is let go, so it never stays on file
 *   C1  a payment to a share's request ticks that share only on its own bill, unpaid, for at least its amount;
 *       anything else is an ordinary receive; a share's other requests close when it is paid, a bill's when it goes
 *   H9  a tap paid before the new bill's invoices exist does not tick an older bill on file
 *   C2  a history pass while a new bill's invoices are being made copies nothing from the bill on file
 *   L2  SPLIT A BILL with a bill still being collected asks first
 *   C3  the payer screen has no pencil; "Your share" is never $0.00 or less
 *   H4  a bill reopened after a relaunch shows its real amounts
 *   H7b a share whose card payment is still being checked is not paid by a second card
 *   H8  a share is not ticked on a scan taken with no route, nor on a token that nets less than the share
 *   M1  SHARE opens the share sheet, and says SHARED only once it has
 *   H5  STOP COLLECTING and leaving the all-paid screen stop the watchers
 *   H6  a slow earlier run of the invoices is dropped; a failure is shown on the payer screen with TRY AGAIN
 */
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const ROOT = path.join(__dirname, '..');
const MINT = 'https://m.test';
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (good) passed += 1; else failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 200); i++) await new Promise((r) => setTimeout(r, 0)); };

global.window = global.window || {};
global.React = { createRef: () => ({}), Component: class {} };
const SRC = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
const MARKUP = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
const App = new Function('DCLogic', 'React', SRC + '\n;return Component;')(class { constructor(p) { this.props = p; } }, global.React);

/* One app, its screens stubbed out: setState is synchronous, and what it toasts and logs is kept. */
function app(W, state) {
  window.FoxyWallet = W;
  const a = new App({});
  a.state = Object.assign({ screen: 'home', stack: [], contacts: [] }, state || {});
  a.setState = function (u, cb) {
    const p = typeof u === 'function' ? u(this.state) : u;
    this.state = Object.assign({}, this.state, p || {});
    if (typeof cb === 'function') cb();
  };
  a.toasts = [];
  a.toast = (m, bad) => { a.toasts.push(String(m)); };
  a.haptic = () => {}; a.refreshBalance = () => {}; a.loadHistory = () => {};
  a.showMelt = () => {}; a.hideMelt = () => {}; a.hideStage = () => {};
  a.closeReceive = () => {}; a.noteReceived = () => {}; a.tidyChangeNow = null; a.tapTalking = null;
  a.boltField = () => ''; a.qrLoadingSrc = () => '';
  a.px = () => 100000;      // dollars a bitcoin: $1.00 is 1,000 sats
  a.spInvoiceGapMs = 0;     // a bill's invoices asked at once here (they are a moment apart in the app: SPL-H11)
  return a;
}

/* A page with the real wallet on a test mint. */
function page() {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      if (m.action === 'inboxAnswer') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}

async function c4() {
  // a bill whose last share was paid while the phone was on home: the record says done
  let rec = { id: 'b1', ways: 3, done: true, rows: [{ hash: 'q1', sats: 100, paid: true }, { hash: 'q2', sats: 100, paid: true }] };
  const W = {
    splitRecord: () => rec, splitPending: () => null, splitClear: () => { rec = null; },
    splitReconcile: () => Promise.resolve(0),
  };
  const a = app(W, { screen: 'home' });
  a.resumeSplitNow();
  ok(rec === null, 'C4: a bill paid in full while no split screen was up is let go on launch');
  // on the all-paid screen it stays, for that screen to read
  rec = { id: 'b1', ways: 3, done: true, rows: [{ hash: 'q1', sats: 100, paid: true }] };
  const b = app(W, { screen: 'spAllPaid' });
  b.resumeSplitNow();
  ok(rec !== null, 'C4: on the all-paid screen the finished bill stays on file');
}

/* A wallet that records what the split screens ask of it. `rec` is the bill on file. */
function billWallet(rec) {
  const W = {
    rec: rec, marked: [], closed: [], cleared: 0,
    splitRecord: () => W.rec, splitPending: () => (W.rec && W.rec.rows.some(r => !r.paid) ? W.rec : null),
    splitMarkPaid: (h) => { W.marked.push(h); (W.rec && W.rec.rows || []).forEach(r => { if (r.hash === h) r.paid = true; }); },
    splitClear: () => { W.cleared += 1; W.rec = null; },
    splitSave: (o) => { W.rec = o; return o; },
    closeRequests: (p) => { W.closed.push(p); return 1; },
    amountOf: () => 0, classify: () => 'invoice', mintUrl: MINT, qr: () => 'qr',
  };
  return W;
}

async function c1() {
  // ---- the wallet: a closed request is refused, nothing taken
  const ctx = page();
  const RW = ctx.W;
  await RW.connect(MINT, { remember: true });
  await RW.claim((await RW.invoice(2000, '')).hash);
  const req = RW.decodeRequest(RW.paymentRequest(100, { purpose: 'split:b1:0' }));
  const other = RW.decodeRequest(RW.paymentRequest(100, { purpose: 'split:b1:1' }));
  const closed = typeof RW.closeRequests === 'function' ? RW.closeRequests('split:b1:0') : -1;
  let refused = null;
  try { RW.readPayment(JSON.stringify({ id: req.id, mint: MINT, unit: 'sat', proofs: [] })); } catch (e) { refused = e; }
  ok(closed === 1 && refused && /already been paid, or the bill was closed/.test(refused.message),
    'C1: a share\u2019s request closed by the bill is refused, nothing taken', refused ? refused.message : 'closed ' + closed);
  let otherErr = null;
  try { RW.readPayment(JSON.stringify({ id: other.id, mint: MINT, unit: 'sat', proofs: [] })); } catch (e) { otherErr = e; }
  ok(!otherErr || !/bill was closed/.test(otherErr.message), 'C1: the bill\u2019s other share stays open');
  // a bill stopped (splitClear) closes every request of it
  RW.splitSave({ id: 'b1', ways: 3, rows: [{ hash: 'h0', sats: 100, paid: false }, { hash: 'h1', sats: 100, paid: false }] });
  RW.splitClear();
  let gone = null;
  try { RW.readPayment(JSON.stringify({ id: other.id, mint: MINT, unit: 'sat', proofs: [] })); } catch (e) { gone = e; }
  ok(gone && /bill was closed/.test(gone.message), 'C1: STOP COLLECTING (splitClear) closes every request of the bill', gone && gone.message);
  // a share paid by its invoice (splitMarkPaid) closes that share's requests
  const r2 = RW.decodeRequest(RW.paymentRequest(100, { purpose: 'split:b2:0' }));
  RW.splitSave({ id: 'b2', ways: 2, rows: [{ hash: 'h0', sats: 100, paid: false }] });
  RW.splitMarkPaid('h0');
  let paidErr = null;
  try { RW.readPayment(JSON.stringify({ id: r2.id, mint: MINT, unit: 'sat', proofs: [] })); } catch (e) { paidErr = e; }
  ok(paidErr && /bill was closed/.test(paidErr.message), 'C1: a share paid by its invoice closes its Cashu requests', paidErr && paidErr.message);
  // a new bill in place of an old one closes the old one's
  const r3 = RW.decodeRequest(RW.paymentRequest(100, { purpose: 'split:b3:0' }));
  RW.splitSave({ id: 'b3', ways: 2, rows: [{ hash: 'x0', sats: 100, paid: false }] });
  RW.splitSave({ id: 'b4', ways: 2, rows: [{ hash: 'y0', sats: 100, paid: false }] });
  let newErr = null;
  try { RW.readPayment(JSON.stringify({ id: r3.id, mint: MINT, unit: 'sat', proofs: [] })); } catch (e) { newErr = e; }
  ok(newErr && /bill was closed/.test(newErr.message), 'C1: a new bill closes the requests of the bill it replaces', newErr && newErr.message);

  // ---- the app: which payments tick a share
  const billB = () => ({ id: 'bb', ways: 2, rows: [{ hash: 'hashB0', bolt11: 'lnB0', sats: 1000, paid: false }] });
  const paidTo = (W, purpose, sats, extra) => {
    const a = app(W, Object.assign({ screen: 'spPayer', spIdx: 0, spBill: 'bb', spWays: 2, spInvoices: ['lnB0'], spPaid: [] }, extra || {}));
    a._seenSeeded = true; a._seenTx = {};
    a.requestPaidHere({ stage: 'paid', purpose: purpose, id: 'r' + sats, sats: sats, unit: 'sat' });
    return a;
  };
  let W = billWallet(billB());
  let a = paidTo(W, 'split:0', 1000);
  ok(!W.marked.length && a.txIsNew('req-r1000'), 'C1: a payment to a share\u2019s request of the old form ticks nothing and is announced',
    'marked ' + JSON.stringify(W.marked));
  W = billWallet(billB());
  a = paidTo(W, 'split:aa:0', 1000);
  ok(!W.marked.length && a.txIsNew('req-r1000'), 'C1: a payment to another bill\u2019s request ticks nothing and is announced');
  W = billWallet(billB());
  a = paidTo(W, 'split:bb:0', 100);
  ok(!W.marked.length && a.txIsNew('req-r100'), 'C1: a payment short of the share ticks nothing and is announced');
  W = billWallet(billB()); W.rec.rows[0].paid = true;
  a = paidTo(W, 'split:bb:0', 1000);
  ok(!W.marked.length && a.txIsNew('req-r1000'), 'C1: a second payment to a paid share ticks nothing and is announced');
  W = billWallet(billB());
  a = paidTo(W, 'split:bb:0', 1000);
  ok(W.marked.join() === 'hashB0' && !a.txIsNew('req-r1000') && W.closed.indexOf('split:bb:0') >= 0,
    'C1: the payment for the share on its own bill ticks it, is not announced again, and closes its other requests',
    JSON.stringify({ marked: W.marked, closed: W.closed }));
  // the tap offer on a share names its bill, and a paid share offers nothing
  W = billWallet(billB());
  const purposes = [];
  a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'bb', spWays: 2, spInvoices: ['lnB0'], spPaid: [] });
  W.amountOf = () => 1000;
  a.tapOnlyRequest = (n, p) => { purposes.push(p); return 'creqT'; };
  a.railRequest = (n, p) => { purposes.push(p); return 'creqR'; };
  a.railRequestPending = () => false;
  a.tapOffering();
  ok(purposes.length && purposes.every(p => p === 'split:bb:0'), 'C1: a share\u2019s tap and Cashu requests name its bill', JSON.stringify(purposes));
  a.setState({ spPaid: [true] });
  ok(a.tapOffering() === null, 'C1: a paid share offers no tap');
}

async function h9() {
  // bill A on file, half collected; bill B on screen, its invoices still being made
  const W = billWallet({ id: 'aa', ways: 3, rows: [{ hash: 'a0', bolt11: 'lnA0', sats: 2000, paid: false }, { hash: 'a1', bolt11: 'lnA1', sats: 2000, paid: false }] });
  const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'bb', spWays: 3, spAmt: '300', spShares: null, spInvoices: [], spPaid: [] });
  a._seenSeeded = true; a._seenTx = {};
  const want = a.spShareSats(0);
  a.requestPaidHere({ stage: 'paid', purpose: 'split:bb:0', id: 'tapB', sats: want, unit: 'sat' });
  ok(!W.marked.length && !W.rec.rows[0].paid && a.state.spPaid[0] === true,
    'H9: a tap paid before the new bill\u2019s invoices exist ticks the new bill on screen, not the old bill on file',
    JSON.stringify({ marked: W.marked, spPaid: a.state.spPaid, want: want }));
}

async function c2() {
  // an unfinished bill on file, its first share paid; a new bill's invoices being made over Tor
  const W = billWallet({ id: 'aa', ways: 3, rows: [{ hash: 'o0', bolt11: 'lnO0', sats: 50, paid: true }, { hash: 'o1', bolt11: 'lnO1', sats: 50, paid: false }] });
  let release = null;
  const gate = new Promise((r) => { release = r; });
  let k = 0;
  W.invoice = (sats) => { const n = k++; return gate.then(() => ({ hash: 'n' + n, bolt11: 'lnN' + n, sats: sats, mint: MINT })); };
  const watched = [];
  W.watch = (h) => { watched.push(h); return () => {}; };
  W.expiry = { split: 900 }; W.reason = (e) => String(e);
  const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'bb', spWays: 3, spAmt: '300', spShares: null, spInvoices: [], spPaid: [] });
  a.spMakeInvoices();
  a.spSyncPaid();             // a history pass while they are made
  release();
  await settle(20);
  const rows = (W.rec && W.rec.id === 'bb') ? W.rec.rows : [];
  ok(rows.length === 2 && rows.every(r => !r.paid) && watched.length === 2,
    'C2: a history pass while a new bill\u2019s invoices are made copies no tick from the bill on file, and every new invoice is watched',
    JSON.stringify({ paid: rows.map(r => !!r.paid), watched: watched }));
  clearTimeout(a._spResumeT);
}

async function l2() {
  const W = billWallet({ id: 'aa', ways: 3, rows: [{ hash: 'o0', bolt11: 'lnO0', sats: 50, paid: true }, { hash: 'o1', bolt11: 'lnO1', sats: 50, paid: false }] });
  const a = app(W, { screen: 'home' });
  let card = null;
  a.blockedCard = (kind, spec) => { card = Object.assign({ kind: kind }, spec); };
  a.splitVals(a.state, 'home').goSplit();
  ok(!!card && a.state.screen === 'home' && card.retry === 'KEEP COLLECTING' && card.shut && card.shut.label === 'START A NEW BILL',
    'L2: SPLIT A BILL with a bill still being collected asks first', card ? card.title + ' | ' + card.reason : 'no card, screen ' + a.state.screen);
  if (!card) return;
  card.go();
  ok(a.state.screen === 'spWaiting' && W.rec && W.rec.id === 'aa', 'L2: KEEP COLLECTING opens the bill on file');
  const b = app(W, { screen: 'home' });
  b.spStopWatch = () => { b.stopped = true; };
  b.blockedCard = (kind, spec) => { card = spec; };
  b.splitVals(b.state, 'home').goSplit();
  card.shut.tap();
  ok(W.rec === null && W.cleared === 1 && b.stopped && b.state.screen === 'spAmount',
    'L2: START A NEW BILL stops the one on file (its watchers and record) and starts afresh');
  // and with nothing on file, straight in
  const c = app(billWallet(null), { screen: 'home' });
  c.splitVals(c.state, 'home').goSplit();
  ok(c.state.screen === 'spAmount', 'L2: with no bill on file SPLIT A BILL goes straight to the amount');
}

async function c3() {
  // the payer screen's markup: its amount is a figure, with nothing to tap
  const at = MARKUP.indexOf('{{ spPayerTitle }}');
  const payer = at > 0 ? MARKUP.slice(at, MARKUP.indexOf('{{ spPickNetwork }}', at)) : '';
  ok(payer && payer.indexOf('{{ spPayerAmtDisp }}') > 0 && !/spEditPayerAmt/.test(MARKUP),
    'C3: the payer screen shows its amount with no pencil to change it');
  const W = billWallet(null);
  // $100 four ways; payer 2 typed up to $90: "Your share" would be -$40.00
  const a = app(W, { screen: 'spShares', spAmt: '10000', spWays: 4, spShares: null, spEditIdx: 1, spEditBuf: '9000' });
  a.splitVals(a.state, 'spShares').spEditDone();
  ok(a.state.spShares === null && a.state.spEditIdx === 1 && /nothing for your share/.test(a.toasts.join()),
    'C3: a share that leaves "Your share" at $0.00 or less is refused, and says why', JSON.stringify(a.toasts));
  a.toasts.length = 0;
  a.setState({ spEditBuf: '5000' });          // leaves exactly $0.00
  a.splitVals(a.state, 'spShares').spEditDone();
  ok(a.state.spShares === null && a.toasts.length === 1, 'C3: a "Your share" of exactly $0.00 is refused too', JSON.stringify(a.state.spShares));
  a.setState({ spShares: null, spEditIdx: 1, spEditBuf: '2000' });
  a.splitVals(a.state, 'spShares').spEditDone();
  ok(a.state.spShares && a.state.spShares.join() === '3000,2000,2500,2500', 'C3: a share that leaves something for you is taken',
    JSON.stringify(a.state.spShares));
  // once the invoices exist (the payer screen), the editor changes nothing
  const b = app(W, { screen: 'spPayer', spIdx: 0, spAmt: '10000', spWays: 4, spShares: null, spEditIdx: 1, spEditBuf: '4000', spInvoices: ['ln1', 'ln2', 'ln3'] });
  b.splitVals(b.state, 'spPayer').spEditDone();
  ok(b.state.spShares === null, 'C3: on the payer screen a share\u2019s amount cannot be changed');
}

async function h4() {
  // $40.00 four ways, the shares set by hand: 7.00 for you, 11.00, 12.00 and 10.00
  const W = billWallet(null);
  let k = 0;
  W.invoice = (sats) => Promise.resolve({ hash: 'h' + k, bolt11: 'ln' + (k++), sats: sats, mint: MINT });
  W.watch = () => () => {}; W.expiry = { split: 900 }; W.reason = (e) => String(e);
  const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'cc', spWays: 4, spAmt: '4000', spShares: [700, 1100, 1200, 1000], spInvoices: [], spPaid: [] });
  a.spMakeInvoices();
  await settle(10);
  clearTimeout(a._spResumeT);
  // a relaunch: a fresh app, nothing in its state, the bill opened from history
  const b = app(W, { screen: 'history' });
  b.openPendingSplit();
  const v = b.splitVals(b.state, 'spWaiting');
  ok(b.state.spWays === 4 && v.spWaitRows.map(r => r.amt).join() === '$ 11.00,$ 12.00,$ 10.00',
    'H4: a bill reopened after a relaunch shows its real shares', v.spWaitRows.map(r => r.amt).join() + ' ways ' + JSON.stringify(b.state.spWays));
  b.setState({ screen: 'spPayer', spIdx: 1, spFromWaiting: true });
  ok(b.splitVals(b.state, 'spPayer').spPayerAmtDisp === '$ 12.00' && b.spShareSats(1) === 12000, 'H4: and its payer screen the share\u2019s own amount',
    b.splitVals(b.state, 'spPayer').spPayerAmtDisp);
  // a bill kept before its amounts were: the shares from each invoice's sats at this phone's price
  const old = billWallet({ id: 'dd', ways: '4', total: undefined, rows: [0, 1, 2].map(i => ({ hash: 'q' + i, bolt11: 'lnq' + i, sats: 10000, paid: false })) });
  const c = app(old, { screen: 'history' });
  c.openPendingSplit();
  const cv = c.splitVals(c.state, 'spWaiting');
  ok(cv.spWaitRows.every(r => r.amt === '$ 10.00') && c.state.spWays === 4, 'H4: an older bill\u2019s shares come from its invoices\u2019 sats',
    cv.spWaitRows.map(r => r.amt).join());
}

async function h7b() {
  const ctx = page();
  noBooks(ctx, 'history written by hand: card entries with no money behind them');
  const RW = ctx.W;
  const log = [{ dir: 'in', sats: 100, hash: 'req-c1', settled: false, state: '', at: Date.now() },
               { dir: 'in', sats: 100, hash: 'req-c2', settled: false, state: 'failed', at: Date.now() }];
  ctx.storage.setItem('foxy.cashu.log', JSON.stringify(log));
  ok(typeof RW.splitCardOpen === 'function' && RW.splitCardOpen('req-c1') === true && RW.splitCardOpen('req-c2') === false
    && RW.splitCardOpen('req-none') === false, 'H7b: the wallet says whether a card payment noted on a share still stands');
  /* SPL-H7b (red team 2026-11-23): before its entry is written the payment is its pieces' row, signed by the card and not
   * yet answered by the mint, or the record of one kept with no route. Each stands; a row going back to the card, and a
   * kept one that is over, do not. */
  ctx.storage.setItem('foxy.flashcard.taken', JSON.stringify([{ id: 'card-t1', card: 'k1', token: 'x' },
                                                              { id: 'card-t2', card: 'k1', token: 'x', refund: true }]));
  ctx.storage.setItem('foxy.flashcard.kept', JSON.stringify([{ id: 'card-k1', state: 'kept' }, { id: 'card-k2', state: 'posting' },
                                                             { id: 'card-k3', state: 'unwound' }, { id: 'card-k4', state: 'spent' }]));
  ok(RW.splitCardOpen('card-t1') === true && RW.splitCardOpen('card-t2') === false,
    'SPL-H7b: a card payment the mint has not answered yet stands; one going back to the card does not');
  /* A payment kept with no route is noted under its entry's name, 'req-' and its row's id (08a-flashcard.js, app
   * 26f-flashcard.js `fcShareNote` with the result's hash), while its record names the row's id bare. */
  ok(RW.splitCardOpen('req-card-k1') === true && RW.splitCardOpen('req-card-k2') === true
    && RW.splitCardOpen('req-card-k3') === false && RW.splitCardOpen('req-card-k4') === false,
    'SPL-H7b: one kept with no route stands until it is over, under the name its entry is written as');
  ok(RW.splitCardOpen('card-k1') === true && RW.splitCardOpen('card-k3') === false,
    'SPL-H7b: and under its row\'s bare id, as it was noted while the card was checked');
  ok(RW.splitCardOpen('req-card-t1') === true && RW.splitCardOpen('req-card-t2') === false,
    'SPL-H7b: a row the mint has not answered stands under either name');
  ctx.storage.removeItem('foxy.flashcard.taken');
  ctx.storage.removeItem('foxy.flashcard.kept');
  const rowsWith = (card) => ({ id: 'ee', ways: 2, rows: [{ hash: 'e0', bolt11: 'lnE0', sats: 1000, paid: false, card: card }] });
  const W = billWallet(rowsWith('req-c1'));
  W.splitCardOpen = (e) => RW.splitCardOpen(e);
  const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'ee', spWays: 2, spInvoices: ['lnE0'], spPaid: [] });
  let began = 0;
  a.fcW = () => W; a.fcPayBegin = () => { began += 1; };
  a.payShareByCard(0);
  ok(began === 0 && /already paying that share/.test(a.toasts.join()), 'H7b: a share whose card payment is being checked is not paid by a second card',
    JSON.stringify(a.toasts));
  W.rec = rowsWith('req-c2');
  a.payShareByCard(0);
  ok(began === 1, 'H7b: one whose card payment was refused can be paid by a card again');
}

async function h8() {
  const bill = () => ({ id: 'ff', ways: 2, mint: MINT, rows: [{ hash: 'f0', bolt11: 'lnF0', sats: 1000, paid: false }] });
  const scanCase = async (o) => {
    const W = billWallet(bill());
    let received = 0;
    W.mintUrl = o.at || MINT;
    W.scan = () => { if (o.during) o.during(W); return Promise.resolve('cashuBtoken'); };
    W.classify = () => 'token';
    W.tokenInfo = () => ({ mint: o.tokenMint || MINT, unit: 'sat', sats: o.face, proofs: [{}, {}] });
    W.receiveToken = () => { received += 1; return Promise.resolve({ sats: o.net, trusted: !!o.trusted, hash: 'req-x' }); };
    const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'ff', spWays: 2, spInvoices: ['lnF0'], spPaid: [] });
    a.offlineNow = () => !!o.offline;
    a.mintNameOf = (u) => String(u || ''); a.group = (n) => String(n); a.claimFailed = (e) => { a.toasts.push('FAILED ' + (e && e.message)); };
    a.spScanToken(0);
    await settle(10);
    return { W: W, a: a, received: received, ticked: W.marked.indexOf('f0') >= 0 };
  };
  let r = await scanCase({ offline: true, face: 1000, net: 1000 });
  ok(!r.received && !r.ticked && /only with a connection/.test(r.a.toasts.join()), 'H8: with no route a share is not taken as a token, and says why',
    JSON.stringify(r.a.toasts));
  r = await scanCase({ face: 1000, net: 1000, trusted: true });
  ok(r.received && !r.ticked, 'H8: a token taken on trust does not tick the share', JSON.stringify(r.a.toasts));
  r = await scanCase({ face: 1001, net: 999 });
  ok(r.received && !r.ticked && /after the mint\u2019s fee/.test(r.a.toasts.join()), 'H8: a token that nets less than the share does not tick it',
    JSON.stringify(r.a.toasts));
  r = await scanCase({ face: 1002, net: 1000 });
  ok(r.received && r.ticked, 'H8: a token that covers the share and the mint\u2019s fee ticks it', JSON.stringify(r.a.toasts));
  r = await scanCase({ face: 1500, net: 1500 });
  ok(!r.received && !r.ticked && /is for 1500 sats; this share is 1000 sats/.test(r.a.toasts.join()), 'H8: a token for more than the share and its fee is refused, and stays the payer\u2019s',
    JSON.stringify(r.a.toasts));
  r = await scanCase({ face: 1000, net: 1000, during: (W) => { W.rec.rows[0].paid = true; } });
  ok(!r.received && !r.ticked && /paid while the camera was open/.test(r.a.toasts.join()), 'H8: a share paid while the camera was open is not taken again',
    JSON.stringify(r.a.toasts));
  r = await scanCase({ face: 1000, net: 1000, at: 'https://other.test', tokenMint: 'https://other.test' });
  ok(!r.received && !r.ticked, 'H8: a token from the mint the wallet is on now, not the bill\u2019s, is refused', JSON.stringify(r.a.toasts));
}

async function m1() {
  const W = billWallet({ id: 'gg', ways: 2, rows: [{ hash: 'g0', bolt11: 'lnG0', sats: 1000, paid: false }] });
  const shared = [];
  W.share = (t) => { shared.push(t); return true; };
  const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'gg', spWays: 2, spAmt: '200', spInvoices: ['lnG0'], spPaid: [], spRail: 'LIGHTNING', spShared: -1 });
  a.splitVals(a.state, 'spPayer').spShareInv();
  ok(shared.join() === 'lnG0' && a.state.spShared === 0 && a.splitVals(a.state, 'spPayer').spShareLabel === 'SHARED',
    'M1: SHARE opens the share sheet with the share\u2019s code, and then says SHARED', JSON.stringify(shared));
  W.share = () => false;
  const b = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'gg', spWays: 2, spAmt: '200', spInvoices: ['lnG0'], spPaid: [], spRail: 'LIGHTNING', spShared: -1 });
  b.splitVals(b.state, 'spPayer').spShareInv();
  ok(b.state.spShared === -1 && /only available in the app/.test(b.toasts.join()), 'M1: where no share sheet opens it does not say SHARED');
}

async function h5() {
  const armed = async (how) => {
    const W = billWallet(null);
    const live = {};
    let k = 0;
    W.connected = true; W.expiry = { split: 900 }; W.reason = (e) => String(e);
    W.invoice = (sats) => Promise.resolve({ hash: 'w' + k, bolt11: 'lnw' + (k++), sats: sats, mint: MINT });
    W.watch = (h) => { live[h] = true; return () => { delete live[h]; }; };
    W.defaultMint = MINT;
    const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'hh', spWays: 4, spAmt: '4000', spShares: null, spInvoices: [], spPaid: [] });
    a.retryConnect = () => {};
    a.spMakeInvoices();
    await settle(10);
    const before = Object.keys(live).length;
    how(a);
    const timer = !!a._spResumeT && a._spResumeT._destroyed === false;
    clearTimeout(a._spResumeT);
    return { before: before, after: Object.keys(live).length, timer: timer };
  };
  let r = await armed((a) => a.spDiscardNow());
  ok(r.before === 3 && r.after === 0 && !r.timer, 'H5: STOP COLLECTING stops every watcher of the bill, and its re-watch timer', JSON.stringify(r));
  r = await armed((a) => a.goSendScanFromSplit());
  ok(r.before === 3 && r.after === 0 && !r.timer, 'H5: leaving EVERYONE HAS PAID stops them too', JSON.stringify(r));
  r = await armed((a) => a.wipedAndRestarting(null, { removed: 0 }));
  ok(r.before === 3 && r.after === 0 && !r.timer, 'H5: and so does erasing the wallet', JSON.stringify(r));
}

async function h6() {
  // run 1's invoices are slow; TRY AGAIN starts run 2, which comes back first; run 1 comes back after it
  const W = billWallet(null);
  const gates = [];
  let k = 0;
  W.invoice = (sats) => {
    const n = k++, run = n < 2 ? 1 : 2;
    let release = null;
    const g = new Promise((r) => { release = r; });
    gates.push(release);
    return g.then(() => ({ hash: 'r' + run + '-' + n, bolt11: 'lnR' + run + '-' + n, sats: sats, mint: MINT }));
  };
  const watched = [];
  W.watch = (h) => { watched.push(h); return () => {}; };
  W.expiry = { split: 900 }; W.reason = (e) => String(e && e.message || e);
  const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'ee', spWays: 3, spAmt: '300', spShares: null, spInvoices: [], spPaid: [] });
  a.spMakeInvoices();             // run 1: invoices 0 and 1
  a.spMakeInvoices();             // run 2: invoices 2 and 3
  gates[2](); gates[3]();
  await settle(20);
  gates[0](); gates[1]();
  await settle(20);
  clearTimeout(a._spResumeT);
  const rows = (W.rec && W.rec.rows) || [];
  ok(a.state.spInvoices.join() === 'lnR2-2,lnR2-3' && rows.map(r => r.hash).join() === 'r2-2,r2-3'
      && watched.join() === 'r2-2,r2-3' && String(a._spWatching) === 'r2-2,r2-3',
    'H6: invoices of an earlier run that come back late overwrite neither the screen, the saved bill nor the watchers',
    JSON.stringify({ shown: a.state.spInvoices, saved: rows.map(r => r.hash), watched: watched }));

  // a failure: the payer screen says why and offers TRY AGAIN, which makes the invoices again
  const F = billWallet(null);
  let fail = true, asked = 0;
  F.invoice = (sats) => { asked += 1; return fail ? Promise.reject(new Error('The mint did not answer.')) : Promise.resolve({ hash: 'f' + asked, bolt11: 'lnF' + asked, sats: sats, mint: MINT }); };
  F.watch = () => () => {}; F.expiry = { split: 900 }; F.reason = (e) => String(e && e.message || e); F.connected = true;
  const b = app(F, { screen: 'spPayer', spIdx: 0, spBill: 'ff', spWays: 3, spAmt: '300', spShares: null, spInvoices: [], spPaid: [] });
  b.spMakeInvoices();
  await settle(20);
  let v = b.splitVals(b.state, 'spPayer');
  ok(v.spErrShown === true && v.spQrShown === false && v.spErrText === 'The mint did not answer.' && typeof v.spTryAgain === 'function',
    'H6: invoices that could not be made are shown on the payer screen, with why', JSON.stringify({ err: b.state.spErr, shown: v.spErrShown }));
  const at = MARKUP.indexOf('{{ spPayerTitle }}');
  const payer = at > 0 ? MARKUP.slice(at, MARKUP.indexOf('{{ spPayerNext }}', at)) : '';
  ok(/\{\{ spErrShown \}\}[\s\S]*\{\{ spErrText \}\}[\s\S]*sc-camel-on-click="\{\{ spTryAgain \}\}"[^>]*>TRY AGAIN</.test(payer),
    'H6: the payer screen’s markup has the error line and a TRY AGAIN button');
  fail = false;
  v.spTryAgain();
  await settle(20);
  clearTimeout(b._spResumeT);
  v = b.splitVals(b.state, 'spPayer');
  ok(!b.state.spErr && v.spErrShown === false && b.state.spInvoices.length === 2 && v.spInvoiceReady,
    'H6: TRY AGAIN makes the invoices, and the error goes', JSON.stringify({ err: b.state.spErr, inv: b.state.spInvoices }));
  // a run stopped with its bill comes back to nothing
  const S = billWallet(null);
  let rel = null;
  S.invoice = (sats) => new Promise((r) => { rel = r; }).then(() => ({ hash: 's0', bolt11: 'lnS0', sats: sats, mint: MINT }));
  S.watch = () => () => {}; S.expiry = { split: 900 }; S.reason = (e) => String(e);
  const c = app(S, { screen: 'spPayer', spIdx: 0, spBill: 'gg', spWays: 2, spAmt: '200', spShares: null, spInvoices: [], spPaid: [] });
  c.spMakeInvoices();
  c.spStopBill('test');
  rel();
  await settle(20);
  clearTimeout(c._spResumeT);
  ok(!(c.state.spInvoices || []).length && !(S.rec && S.rec.id === 'gg'), 'H6: invoices of a bill stopped while they were made are dropped',
    JSON.stringify({ inv: c.state.spInvoices, rec: S.rec }));
}

async function l3() {
  const a = app(billWallet(null), { screen: 'tokenOut', spInvoices: [] });
  const v = a.splitVals(a.state, 'tokenOut');
  ok(v.spQrBolt === false && v.spQrEcash === true, 'L3: the ecash token\u2019s code wears the ecash mark, not a Lightning bolt');
}

async function run() {
  await c4();
  await c1();
  await h9();
  await c2();
  await l2();
  await c3();
  await h4();
  await h7b();
  await h8();
  await m1();
  await h5();
  await h6();
  await l3();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
