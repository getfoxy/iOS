'use strict';
/* neon-web-b32.js — the page-side fixes of the neon audit for build 3 (web card, till, Ecash ID, receive, melt).
 *
 *     node tests/neon-web-b32.js
 *
 *   H14  FOXY-HIGH-14: no card is asked for under FOXY IS LOCKED or with Foxy put away (`fcTap`); the 2.5 s sheet asked again
 *        (`fcResumeNow`, `fcWriteAgain`, `fcReceiveNow`) is let go with its PIN as the app locks (`fcPinsForget`), and what each
 *        says when no card is read is said after the unlock, with no PIN; Foxy put away moves the card flow's mark on (`putAway`)
 *   B4-H11 (Build 30): with a keeper's sale code up, every arrival that is not the sale's own (its invoice, a request on its screen,
 *        what the keeper did there) is held, and said once the code is down; a payment to another request leaves the code up
 *   H15  FOXY-HIGH-15: a keeper's till holds an Ecash ID (or on-chain, take-back, own-move) arrival while a sale's QR is up
 *        (`tillHoldsPaid`); "is arriving" is never said in a till (`cidArrivingSaid`); the cards a till shows are a list of
 *        its own (`tillLaterCard`), every other kept for after it
 *   C32  REL-CONN-32, the page: the boot's listen sets the hook that asks about a payment to the ID key itself (`listenWallet`);
 *        closing a receive does not end the wallet's listen (`closeReceive`); the page going ends it and its hooks
 *        (`componentWillUnmount`)
 *   C36  REL-CONN-36: an address that failed to open is asked for again a few seconds on with no render (`inboxRetryLater`), and
 *        a request made without it is made again naming it once it opens (`inboxOpened`)
 *   C27  REL-CONN-27, the page: an address that opens after its receive screen was left is closed (`syncInbox` runs on its answer)
 *   P01  PERF-CARD-01: the next sheet of a card flow waits only as long as the last sheet needs: none on Android, none once an iPhone's
 *        sheet is known gone, else what is left of 1.3 s from the card's release; and only for the same flow, unlocked
 *   C24  REL-CONN-24: a melt answered 408, 425 or 429 is no proof the mint read it: an UNPAID quote then keeps the ecash held;
 *        and the quote is asked about on a circuit of its own, not the one that just failed (16-sending.js, `pay`)
 *
 * What these run: 26f-flashcard.js's fcTap, fcPinsForget and the sheets' lost answers (_fcResumeLost, _fcReceiveLost); and
 * (tests/https-delivery.js) 07-request-delivery.js's deliverOverHttps.
 */
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail !== undefined && !good ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 300000).unref();

function method(sig) {
  const at = SRC.indexOf('\n  ' + sig);
  if (at < 0) return null;
  let i = SRC.indexOf('{', at), depth = 0;
  for (; i < SRC.length; i++) {
    if (SRC[i] === '{') depth++;
    else if (SRC[i] === '}') { depth--; if (depth === 0) break; }
  }
  return SRC.slice(at + 3, i + 1);
}
const SIGS = ['fcTap(o, fn) {', 'fcResumeNow(sats, pin, offline, share, send, usd, terms) {', 'fcReceiveNow(sats, paid, o) {', 'fcWriteAgain(o, w) {',
  'fcPinsForget() {', 'fcLostHeld(sats, offline, share, send, usd, terms) {', 'fcLostRelease(forHash) {', 'putAway(on) {', 'tillHoldsPaid(ev) {', 'tillSaleOwn(ev, hash) {', 'tillSaleReqIds() {', 'tillForeignRequest(ev) {', 'tillHoldPaid(ev) {', 'tillQrHeldLetGo() {', 'tillHeldLetGo() {', 'tillQrUp() {', 'tillOwnWay(ev, row) {', 'tillRole() {', 'cidArrivingSaid(v) {',
  'tillLaterCard(kind, over) {', 'listenWallet() {', 'closeReceive(paidBy) {', 'componentWillUnmount() {', 'syncInbox() {',
  'inboxRetryLater() {', 'inboxOpened(url) {', 'fcSheetWaitMs() {'];
const missing = SIGS.filter((s) => !method(s));
ok(missing.length === 0, 'every method this suite lifts is in the app', missing.join(', '));

/* An app of the lifted methods, over a window of its own. Any method it does not have is a no-op that is counted (`calls`). */
function app(extra, win) {
  const calls = {};
  const lifted = {};
  SIGS.forEach((s) => {
    const src = method(s);
    if (!src) return;
    const name = s.slice(0, s.indexOf('('));
    lifted[name] = new Function('window', 'document', 'FoxyStore', 'return ({' + src + '}).' + name + ';')(win, win.document, undefined);
  });
  // (the app's own fields a lifted method reads: 26f-flashcard.js FC_SHEET_SETTLE_MS)
  const target = Object.assign({ state: {}, FC_SHEET_SETTLE_MS: 1300 }, lifted, extra || {});
  target.setState = target.setState || function (p) { const v = typeof p === 'function' ? p(this.state) : p; this.state = Object.assign({}, this.state, v); };
  const self = new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'symbol' || /^_/.test(k) || k === 'then') return undefined;
      return (...a) => { (calls[k] = calls[k] || []).push(a); return undefined; };
    },
  });
  target.calls = calls;
  return self;
}
function win(W) {
  const doc = { getElementById: () => null, querySelectorAll: () => [], body: { children: [] } };
  return { FoxyWallet: W || {}, document: doc, crypto: { getRandomValues: (b) => { for (let i = 0; i < b.length; i++) b[i] = (i * 37) & 255; return b; } },
           navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }, removeEventListener() {}, addEventListener() {} };
}

(async () => {
  console.log('H14  no card under the lock, and no sheet back by itself with its PIN');
  {
    let sessions = 0;
    const W = { cardSession: () => { sessions += 1; return Promise.resolve(); }, onCard() {} };
    for (const how of ['_pinLocked', '_putAway']) {
      const a = app({ fcW: () => W }, win(W));
      a[how] = true;
      let e = null;
      await a.fcTap({ flow: 'read' }, () => 'read').catch((x) => { e = x; });
      ok(e && e.card === 'cancelled' && e.quiet === true && sessions === 0 && !(a._fcTaps > 0),
        'H14: fcTap with ' + how + ' asks for no card, and ends as a sheet that read none', JSON.stringify({ e: e && { card: e.card, quiet: e.quiet }, sessions, taps: a._fcTaps }));
    }
  }
  {
    // a payment's sheet asked again in 2.5 s; the lock comes up in the pause
    const runs = [], held = [];
    let unlock;
    const a = app({ fcPayRun: (...x) => runs.push(x), fcHeldCard: (...x) => held.push(x), fcPayLook: () => ({ amount: '$1' }),
                    pinUnlocked: () => new Promise((r) => { unlock = r; }) }, win({}));
    a.fcResumeNow(100, '1234', false, null, null, null, null);
    await wait(10);
    a.fcPinsForget();
    await wait(2700);
    const quietLocked = runs.length === 0 && held.length === 0;
    if (unlock) unlock();
    await wait(10);
    ok(quietLocked, 'H14: fcResumeNow’s sheet does not come back over the lock with its PIN', JSON.stringify({ runs: runs.length, held: held.length }));
    ok(held.length === 1 && held[0][0] === 100 && held[0][1] === '', 'H14: after the unlock, NOT PAID YET with TAP CARD, and no PIN kept for it',
      JSON.stringify(held.map((h) => h.slice(0, 2))));
  }
  {
    // a payment's change: TAP TO CONFIRM's sheet in 2.5 s; Foxy put away in the pause
    const writes = [], released = [];
    const a = app({ fcWriteRun: (...x) => writes.push(x), fcReleaseConfirm: (w) => released.push(w), fcReceiveLook: () => ({}), fcOwedAfterPaying: () => true,
                    fcW: () => ({}), pinUnlocked: () => Promise.resolve() }, win({}));
    a.fcReceiveNow(30, 100, { paidPin: '1234', only: 'card1' });
    a.fcPinsForget();
    await wait(2700);
    ok(writes.length === 0 && released.length === 1 && !a._fcReceiveT,
      'H14: fcReceiveNow’s sheet is let go with its PIN; what waits stays owed to the card', JSON.stringify({ writes: writes.length, released }));
  }
  {
    const asks = [];
    const a = app({ fcWriteAsk: (o) => asks.push(o), fcReceiveLook: () => ({}), pinUnlocked: () => Promise.resolve() }, win({}));
    a.fcWriteAgain({ receive: true, pin: '1234', paid: 1, sats: 1 });
    a.fcPinsForget();
    await wait(2700);
    ok(asks.length === 0, 'H14: fcWriteAgain’s sheet is let go with its PIN', 'asked ' + asks.length);
  }
  {
    const a = app({ fcPinsForget() { this._forgot = (this._forgot || 0) + 1; } }, win({}));
    a._fcFlowGen = 4;
    a.putAway(true);
    ok(a._fcFlowGen === 5 && a._forgot === 1, 'H14: Foxy put away moves the card flow’s mark on and lets the PINs go', JSON.stringify({ gen: a._fcFlowGen, forgot: a._forgot }));
  }

  console.log('P01  the wait before a card flow’s next sheet');
  {
    const ios = win({});
    const a = app({ FC_SHEET_SETTLE_MS: 1300 }, ios);
    const now = Date.now();
    a._fcTapO = null;
    const none = a.fcSheetWaitMs();
    a._fcTapO = { t: { goneAt: now - 2000 } };
    const long = a.fcSheetWaitMs();
    a._fcTapO = { t: { goneAt: now - 500 } };
    const part = a.fcSheetWaitMs();
    a._fcTapO = { t: { goneAt: now - 200, sheetGoneAt: now - 100 } };
    const gone = a.fcSheetWaitMs();
    ok(none === 1300 && long === 0 && part > 700 && part <= 800 && gone === 0,
      'P01: an iPhone waits what is left of 1.3 s after the card was let go, and nothing once its sheet is gone', JSON.stringify({ none, long, part, gone }));
    const droid = win({});
    droid.navigator = { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 wv' };
    const b = app({ FC_SHEET_SETTLE_MS: 1300 }, droid);
    b._fcTapO = { t: { goneAt: Date.now() } };
    const said = win({});
    said.FoxyPlatform = 'android';
    const c = app({ FC_SHEET_SETTLE_MS: 1300 }, said);
    ok(b.fcSheetWaitMs() === 0 && c.fcSheetWaitMs() === 0, 'P01: Android waits nothing (its WebView, or the native side saying so)');
  }
  {
    // the change tap on Android: asked at once; a newer card flow in the pause: not asked
    const droid = win({});
    droid.FoxyPlatform = 'android';
    const writes = [];
    const a = app({ FC_SHEET_SETTLE_MS: 1300, fcWriteRun: (...x) => writes.push(x), fcReceiveLook: () => ({}), fcOwedAfterPaying: () => true, fcW: () => ({}) }, droid);
    a._fcFlowGen = 1;
    a.fcReceiveNow(30, 100, {});
    await wait(30);
    const atOnce = writes.length;
    a.fcReceiveNow(30, 100, {});
    a._fcFlowGen = 2;
    await wait(30);
    ok(atOnce === 1 && writes.length === 1, 'P01: the change tap comes at once on Android, and not at all once another card flow began', JSON.stringify({ atOnce, after: writes.length }));
  }
  {
    // a payment's sheet again on an iPhone whose sheet has gone: at once, not 2.5 s on
    const runs = [];
    const a = app({ FC_SHEET_SETTLE_MS: 1300, fcPayRun: (...x) => runs.push(x), fcPayLook: () => ({ amount: '$1' }) }, win({}));
    a._fcTapO = { t: { goneAt: Date.now() - 300, sheetGoneAt: Date.now() - 10 } };
    a.fcResumeNow(100, '1234', false, null, null, null, null);
    await wait(40);
    ok(runs.length === 1, 'P01: a payment’s next sheet comes at once once the last has gone', 'runs ' + runs.length);
  }

  console.log('H15  the keeper’s till');
  {
    const rows = { r1: { till: false, forKeeper: false, cid: true }, r2: { till: true, forKeeper: false, cid: false } };
    const W = { tillRowOf: (h) => rows[h] || null };
    const a = app({}, win(W));
    a.state = { till: { role: 'keeper' }, screen: 'confirm' };
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'x', cid: 'in', sats: 1 }) === true, 'H15: a payment to the Ecash ID with a sale’s QR up is held');
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'r1', sats: 1 }) === true, 'H15: and one whose history row has the ID’s mark');
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'onchain-abc', sats: 1 }) === true, 'H15: and one on chain');
    // (B4-H11, Build 30: the sale's own is what its screen shows, here its invoice)
    a.state = { till: { role: 'keeper' }, screen: 'confirm', invoiceHash: 'sale' };
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'sale', sats: 21 }) === false, 'H15: a sale’s own payment is not held');
    /* (was "nor a till row": not held. Replaced by B4-H11, the outside audit's finding the keeper put in Build 30: a till row that is
     * not the sale's own, a cashier's delivery, raised PAYMENT RECEIVED over the sale's code; it is held now while the code is up) */
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'r2', cid: 'in', sats: 1 }) === true, 'H15 / B4-H11: a till row that is not the sale’s own is held while its code is up');
    a.state = { till: { role: 'keeper' }, screen: 'amount' };
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'x', cid: 'in', sats: 1 }) === false, 'H15: with no QR up, the keeper’s own arrival is said as before');
    a.state = { till: { role: 'cashier' }, screen: 'amount' };
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'x', sats: 1 }) === true, 'H15: a cashier still holds every arrival of its own');
    a.state = {};
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'x', cid: 'in', sats: 1 }) === false, 'H15: out of the till, nothing is held');
  }
  console.log('B4-H11  the keeper’s till: only the sale’s own arrival is said over its code');
  {
    // the requests on screen: their text decodes to their id (the wallet's decodeRequest)
    const W = { tillRowOf: () => null, decodeRequest: (t) => ({ id: String(t).replace(/^creq-/, '') }) };
    const a = app({}, win(W));
    a._creqs = { 'm|500|receive|$0': { text: 'creq-now1' } };
    a.state = { till: { role: 'keeper' }, screen: 'confirm', invoiceHash: 'inv-now' };
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'req-old7', sats: 100 }) === true, 'B4-H11: a payment to an earlier request of the keeper’s, with a sale’s code up, is held');
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'inv-old', sats: 100 }) === true, 'B4-H11: and an earlier invoice swept in meanwhile');
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'req-now1', sats: 500 }) === false, 'B4-H11: the sale’s own request is not held');
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'inv-now', sats: 500 }) === false, 'B4-H11: nor the sale’s own invoice');
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'tok', sats: 500, force: true }) === false, 'B4-H11: nor a token the keeper scanned on this screen');
    ok(a.tillHoldsPaid({ dir: 'in', hash: 'tok', sats: 500, force: true, again: true }) === true, 'B4-H11: but one said again is not taken as the keeper’s own act');
    ok(a.tillForeignRequest({ id: 'old7', stage: 'paid' }) === true && a.tillForeignRequest({ id: 'now1', stage: 'paid' }) === false,
      'B4-H11: a payment to another request than the one on screen is told apart from the sale’s');
    // held while the code is up, and said once it is down, not before
    const queued = [];
    a.nextPaidScreen = () => { queued.push((a._paidQueue || []).map((q) => q.hash).join(',')); };
    a.tillHoldPaid({ dir: 'in', hash: 'req-old7', sats: 100 });
    a.tillQrHeldLetGo();
    const whileUp = queued.length;
    a.state = { till: { role: 'keeper' }, screen: 'amount' };
    a.tillQrHeldLetGo();
    ok(whileUp === 0 && queued.length === 1 && /req-old7/.test(queued[0]) && !(a._tillHeldPaid || []).length,
      'B4-H11: held while the code is up, said once it is down (not kept to the end of the till)', JSON.stringify({ whileUp, queued }));
    // and the till's end says both kinds held: the code's and the shift's
    queued.length = 0;
    a._paidQueue = [];
    a.state = { till: { role: 'keeper' }, screen: 'confirm', invoiceHash: 'inv-now' };
    a.tillHoldPaid({ dir: 'in', hash: 'req-old8', sats: 100 });
    a.tillHoldPaid({ dir: 'in', hash: 'onchain-x', sats: 100 });
    a.state = {};
    a.tillHeldLetGo();
    ok(queued.length === 1 && /req-old8/.test(queued[0]) && /onchain-x/.test(queued[0]) && !(a._tillHeldQr || []).length && !(a._tillHeldPaid || []).length,
      'B4-H11: the till’s end says what either hold kept', JSON.stringify(queued));
    a.state = { till: { role: 'cashier' }, screen: 'confirm' };
    /* (was "a cashier's till is left as it was": B4-H11 is the cashier's till's too since Build 32, VERIFY-E H12 and the keeper's
     * 2026-12-04 decision; tests/till-ui.js 36 holds both roles to it) */
    ok(a.tillForeignRequest({ id: 'old7', stage: 'paid' }) === true && a.tillForeignRequest({ id: 'now1', stage: 'paid' }) === false,
      'B4-H11: a cashier’s till tells another request from the sale’s as well (H12)');
  }
  {
    const toasts = [];
    const a = app({ toast: (t) => toasts.push(t), stageMoney: (n) => n + ' sats' }, win({}));
    a.state = { till: { role: 'keeper' } };
    a.cidArrivingSaid({ amount: 21, unit: 'sat', name: 'Bob' });
    const inTill = toasts.length;
    a.state = {};
    a.cidArrivingSaid({ amount: 21, unit: 'sat', name: 'Bob' });
    ok(inTill === 0 && toasts.length === 1, 'H15: "is arriving" is never said in a till, and still is outside one', JSON.stringify({ inTill, after: toasts }));
  }
  {
    const a = app({}, win({}));
    const shown = ['tillShort:abc', 'tillBadCode', 'fc-held', 'fc-short', 'fc-change', 'priceTooOld', 'storageFull', 'torConnection', 'cidBad'];
    const kept = ['stuckInvoice', 'mintDown:m.test', 'cidBare-k', 'cidOffer-k', 'fc-money-waiting', 'fc-drop', 'spread', 'carryHome', 'atRiskTaken',
      'fc-restore', 'fc-reset', 'someCardNotYetWritten'];
    const wrong = shown.filter((k) => a.tillLaterCard(k)).concat(kept.filter((k) => !a.tillLaterCard(k)));
    ok(wrong.length === 0, 'H15: the till shows its own cards and keeps every other for after it, a new one too', wrong.join(', '));
    ok(a.tillLaterCard('fc-wrong-pin', { tapRefusal: true }) === false && a.tillLaterCard('fc-wrong-pin') === true,
      'H15: a card’s refusal of a tap the till made is shown there');
    /* (review R1, the till-kinds probe) a token the keeper's till scanned or was pasted fails into `claimFailed` (11-cards.js), whose
     * five refusals are shown in the till: kept for after it, the cashier saw the spinner go and nothing else */
    const refusals = ['tokenSpent', 'tokenMine', 'lockedElsewhere', 'mintUnreachable', 'mintTrouble', 'tillTokenRefused'];
    const hidden = refusals.filter((k) => a.tillLaterCard(k, {}));
    ok(hidden.length === 0 && a.tillLaterCard('cidBare-x', {}) === true,
      'H15: a scanned token’s refusal is shown in the till (spent, already here, locked to another, mint not reached, bad signatures)', hidden.join(', '));
  }

  console.log('C32  the listen that asks about a payment to the ID key itself');
  {
    const W = { listen: () => () => {} };
    const a = app({}, win(W));
    a.listenWallet();
    ok(typeof W._onCashuIdUnblinded === 'function', 'C32: listenWallet sets the hook at boot');
    let cards = 0;
    a.cidBareCard = () => { cards += 1; };
    W._onCashuIdUnblinded({ key: 'k' });
    ok(cards === 1, 'C32: and the hook raises the card', 'cards ' + cards);
  }
  {
    let ended = 0;
    const W = { stopPreview() {}, stopPasteButton() {} };
    const a = app({ _unlisten: () => { ended += 1; } }, win(W));
    a.closeReceive();
    ok(ended === 0, 'C32: closing a receive does not end the wallet’s listen', 'ended ' + ended);
  }
  {
    let ended = 0;
    const W = { _onCashuIdUnblinded: () => {}, _onCashuIdPaid: () => {}, _onArriving: () => {} };
    const a = app({ _unlisten: () => { ended += 1; }, unwatchKeyboard() {}, closeFeed() {}, stopReceive() {}, spStopWatch() {} }, win(W));
    let fired = 0;
    a._fcResumeT = setTimeout(() => { fired += 1; }, 30);
    a._arrivingT = setTimeout(() => { fired += 1; }, 30);
    a._tillTickT = setInterval(() => { fired += 1; }, 10);
    global.cancelAnimationFrame = () => {};
    a.componentWillUnmount();
    await wait(60);
    ok(ended === 1 && !W._onCashuIdUnblinded && !W._onCashuIdPaid && !W._onArriving && fired === 0,
      'C32: the page going ends the listen, its hooks and its timers', JSON.stringify({ ended, fired, hook: !!W._onCashuIdUnblinded }));
  }

  console.log('C36  an address that failed to open');
  {
    let opens = 0, fail = true;
    const W = { openInbox: () => { opens += 1; return fail ? Promise.reject(new Error('no route yet')) : Promise.resolve({ onion: 'o', nostr: 'n' }); } };
    let renders = 0;
    const a = app({ forgetRequests() {} }, win(W));
    const setState = a.setState;
    a.setState = function (p) { renders += 1; return setState.call(this, p); };
    a.state = { screen: 'confirm', flow: 'receive' };
    a._creqs = { 'm|21|receive|$0': { text: 'creqA-bare', inbox: null }, 'm|5|receive|$0': { making: true } };
    a.syncInbox();
    await wait(20);
    ok(opens === 1 && !!a._inboxRetryT, 'C36: a failed open has a retry waiting, with no render needed', JSON.stringify({ opens, retry: !!a._inboxRetryT }));
    fail = false;
    await wait(6300);
    ok(opens === 2 && a._inboxUrl && a._inboxUrl.onion === 'o', 'C36: asked again four to six seconds on, and it opened', JSON.stringify({ opens, url: a._inboxUrl }));
    ok(!a._creqs['m|21|receive|$0'] && !!a._creqs['m|5|receive|$0'] && renders > 0,
      'C36: the request made without it is made again naming it, and the screen draws it; one being made is left', JSON.stringify(Object.keys(a._creqs)));
    clearTimeout(a._inboxRetryT);
  }
  {
    // (review R2, the inbox-opened probe) the tap-only request and the till's twin never name an address: kept when it opens
    const a = app({}, win({}));
    a._creqs = { 'https://m.test|21|receive|$0': { text: 'creqA-bare', inbox: null }, 'https://m.test|21|receive|$5': { text: 'creqA-named', inbox: { onion: 'x' } },
      'tap|https://m.test|21': { text: 'creqT-taponly' }, 'twin|https://m.test|usd|0|$5|creqT-taponly': { text: 'creqU-twin' },
      'https://m.test|22|receive|$0': { making: true } };
    a.inboxOpened({ onion: 'o' });
    const kept = Object.keys(a._creqs);
    ok(kept.length === 4 && !a._creqs['https://m.test|21|receive|$0'] && a._creqs['tap|https://m.test|21'].text === 'creqT-taponly'
      && a._creqs['twin|https://m.test|usd|0|$5|creqT-taponly'].text === 'creqU-twin',
      'C36: the address opening drops only the requests made without it: a tap offer and its twin keep their ids', JSON.stringify(kept));
  }

  console.log('C27  a receive screen left while its address was still opening');
  {
    let opens = 0, closed = [], open;
    const W = { openInbox: () => { opens += 1; return new Promise((r) => { open = r; }); }, closeInbox: (h) => closed.push(h) };
    const a = app({ forgetRequests() {} }, win(W));
    a.state = { screen: 'confirm', flow: 'receive' };
    a._creqs = {};
    a.syncInbox();
    a.state = { screen: 'home', flow: '' };
    a.syncInbox();
    open({ onion: 'o', nostr: 'n' });
    await wait(1800);
    ok(opens === 1 && closed.length === 1 && closed[0] === 0 && !a._inboxUrl,
      'C27: the address that opened after Receive was left is closed, with no render', JSON.stringify({ opens, closed, url: a._inboxUrl }));
    clearTimeout(a._inboxWait);
  }

  console.log('C24  a melt whose answer was lost, or was "not now"');
  {
    const MINT = 'https://m.test';
    async function run(meltAnswer) {
      const phone = nativePhone({ words: PHONE_WORDS });
      let mint = null;
      const seen = [];
      const ctx = loadReal({
        bridge: (w, m) => {
          if (m.action === 'mintRequest') {
            const p = new URL(String(m.url || '')).pathname;
            seen.push({ p, c: m.circuit || '' });
            if (p === '/v1/melt/bolt11' && ctx.meltNow) {
              const said = meltAnswer;
              return setTimeout(() => (said.err ? w.FoxyWallet._scanResult(m.id, null, said.err) : w.FoxyWallet._scanResult(m.id, said.text)), 0);
            }
            return setTimeout(() => w.FoxyWallet._scanResult(m.id, mint.handle(m)), 0);
          }
          const got = phone.answer(w, m);
          if (!got) return setTimeout(() => w.FoxyWallet._scanResult(m.id, null, 'not in this test'), 0);
          return Promise.resolve(got).then((r) => setTimeout(() => w.FoxyWallet._scanResult(m.id, r[0], r[1]), 0));
        },
        before: (w) => { phone.attach(w); if (!mint) mint = fakeMint(w, { units: ['sat'] }); },
      });
      ctx.W._nodeProbeDelay = [86400000, 86400000];
      const W = ctx.W;
      await W.connect(MINT, { remember: true });
      await W.claim((await W.invoice(500, '')).hash);
      const theirs = await W.invoice(100, '');
      ctx.storage.setItem('foxy.cashu.quotes', JSON.stringify(JSON.parse(ctx.storage.getItem('foxy.cashu.quotes') || '[]').filter((r) => r.quote !== theirs.hash)));
      const before = await W.balanceSats();
      ctx.meltNow = true;
      let paid = null, err = null;
      try { paid = await W.pay(theirs.bolt11); } catch (e) { err = e; }
      const held = JSON.parse(ctx.storage.getItem('foxy.cashu.melting') || '[]');
      return { paid, err, held, before, after: await W.balanceSats(), seen };
    }
    for (const code of [408, 425, 429]) {
      const r = await run({ text: code + '\n' + JSON.stringify({ detail: 'not now' }) });
      const pending = !!((r.err && r.err.pending) || (r.paid && r.paid.pending));
      ok(pending && r.held.length === 1,
        'C24: a melt answered ' + code + ' with the quote UNPAID keeps the ecash held, not given back', JSON.stringify({ pending, held: r.held.length, err: r.err && r.err.message, before: r.before, after: r.after }));
    }
    {
      const r = await run({ err: 'The network connection was lost.' });
      const melt = r.seen.filter((x) => x.p === '/v1/melt/bolt11').pop();
      const at = r.seen.lastIndexOf(melt);
      const check = r.seen.slice(at + 1).filter((x) => /^\/v1\/melt\/quote\/bolt11\//.test(x.p))[0];
      ok(melt && check && check.c && check.c !== melt.c,
        'C24: after a lost melt the quote is asked about on a circuit of its own', JSON.stringify({ melt, check }));
    }
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
