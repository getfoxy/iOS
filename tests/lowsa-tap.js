'use strict';
/* lowsa-tap.js — tap to pay, held to the 2026-11-22 red team's low findings (build 3). Internal: not in public docs.
 *
 *     node tests/lowsa-tap.js
 *
 *   TAP-H1  a phone under the PIN lock does not listen from home
 *   TAP-H3  a late invoice (M11) for the amount offered is the tap's invoice (its four digits show, ALREADY PAID knows it);
 *           one for another figure is not taken
 *   TAP-M3  a tap that ends takes its four digits and invoice with it; a crossing no live tap began shows no code
 *   TAP-H5  a payer's gaveUp is shown only as one of Foxy's own lines, anything else as a fixed line
 *   SPL-M7  the X on a share's code lets the phone go; the payer's "paid" word on a share's screen is heard
 */
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ': ' + detail : ''));
  if (!good) failed += 1;
};
function block(start) {
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}
function method(sig) {
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) return null;
  return block(at + 3);
}
const sigs = ['syncTap() {', 'tapStartPay() {', 'tapAwaitInvoice(offer, sats) {', 'tapLateInvoice(inv) {', 'tapInvoiceFits(offer, inv, sats) {', 'tapGaveNothing(why) {',
  'tapGaveUpLine(text) {', 'shortForReceiver() {', 'tapDropPayer() {', 'tapPaidNotice(info) {', 'tapWatchClosely(ms) {',
  'tapPaidChecking() {', 'crossSpec() {', 'crossAnswer(yes) {'];
const have = sigs.map(method).filter(Boolean);
const methods = new Function('CONFIRM_SCREENS', 'return {' + have.join(',\n') + '}')([]);
const missing = sigs.filter((x) => !method(x));

function app(state) {
  const a = {
    state: Object.assign({ screen: 'home', flow: '', tapArmed: false, tapShownCode: '', tapRecvStage: '', tapCardOff: true }, state || {}),
    toasts: [], radio: [], cards: [], listens: 0, kicked: [], waits: [],
    setState(o) { Object.assign(a.state, typeof o === 'function' ? o(a.state) : o); },
    tapOffering() { return null; }, tapAutoArms() { return true; },
    offlineNow() { return false; }, changeStillDue() { return false; }, priceAgo() { return ''; }, walletNow() { return 'sat'; },
    toast(t) { a.toasts.push(t); }, haptic() {}, hideConnecting() {}, hideConnectRecv() {}, hideTapNearby() {},
    hideStage() {}, stageUp() { return false; }, tapTalking() {}, tapBuzz() {}, syncConnectRecv() {},
    dismissCard() {}, foxEnd() {}, back() {}, waitingScreen(kind, o) { a.waits.push(kind); },
    blockedCard(kind, over) { a.cards.push(Object.assign({ kind }, over)); },
    tapPayOffer(offer, sats) { a.paid = { offer, sats }; },
    px() { return 0; }, group(n) { return String(n); }, cfRow() { return {}; }, peerRateRow() { return []; },
  };
  Object.assign(a, methods);
  global.window = { FoxyWallet: {
    mintUrl: 'https://m.test',
    tapReceive() { a.radio.push('on'); return Promise.resolve(''); },
    tapReceiveStop() { a.radio.push('off'); return Promise.resolve(''); },
    tapPayStop() { return Promise.resolve(''); },
    tapPay() { a.listens += 1; return new Promise(() => {}); },
    tapQuote(t) { a.quoted = (a.quoted || []).concat([t]); return Promise.resolve(''); },
    onTapTerms(fn) { a.terms = fn; },
    amountOf(inv) { return /lnbc21/.test(inv) ? 21 : 99; },
    watchKick(h, ms) { a.kicked.push(h); return true; },
    splitRecord() { return { rows: [{ hash: 'q-share-0', bolt11: 'lnbcshare0abcdefghijkl' }] }; },
  } };
  return a;
}

ok(missing.length === 0, 'every method this suite lifts is in the app', missing.join(', '));

// TAP-H1
{
  const a = app();
  a._pinLocked = true;
  a.syncTap();
  ok(a.listens === 0, 'TAP-H1: under the PIN lock, home does not listen', String(a.listens));
  a._pinLocked = false;
  a.syncTap();
  ok(a.listens === 1, 'TAP-H1: and once unlocked it does', String(a.listens));
}

// TAP-H3
{
  const a = app({ screen: 'sendConfirm' });
  a._tapOfferNow = { inv: '', req: 'creqA1' };
  a.tapAwaitInvoice({ req: 'creqA1', read: { unit: 'sat', sats: 21 } }, 21);
  a.terms(JSON.stringify({ inv: 'lnbc99xyz' }));
  ok(!a.paid && a.state.tapInvoice !== 'lnbc99xyz', 'TAP-H3: a late invoice for another figure is not taken');
  a.terms(JSON.stringify({ inv: 'lnbc21xyz' }));
  ok(a.paid && a.paid.offer.inv === 'lnbc21xyz' && a.state.tapInvoice === 'lnbc21xyz' && a._tapOfferNow.inv === 'lnbc21xyz',
    'TAP-H3: one for the amount offered is the tap’s invoice, on screen and on the offer', JSON.stringify({ s: a.state.tapInvoice, o: a._tapOfferNow }));
}

// TAP-H3, the real path: tapStartPay → tapPayOffer → the late invoice, across mints and on the unit switch
const realSigs = ['tapStartPay() {', 'tapOfferOf(text) {', 'tapUnitRule(read) {', 'tapPayOffer(offer, sats) {',
  'tapAwaitInvoice(offer, sats) {', 'tapLateInvoice(inv) {', 'tapUnitHeld(offer, sats) {', 'tapAwaitUnitInvoice(offer, from) {',
  'tapConvertPay(inv, from, offer) {'];
const realMissing = realSigs.filter((x) => !method(x));
ok(realMissing.length === 0, 'TAP-H3: every method the real path lifts is in the app', realMissing.join(', '));
const realMethods = new Function('return {' + realSigs.concat(['tapInvoiceFits(offer, inv, sats) {'])
  .map(method).filter(Boolean).join(',\n') + '}')();
function realApp(read, held) {
  const a = {
    state: { screen: 'home', stack: [], tapStage: '' }, accepted: [], refused: [],
    setState(o) { Object.assign(a.state, typeof o === 'function' ? o(a.state) : o); },
    hideTapNearby() {}, hideConnecting() {}, haptic() {}, toast() {}, back() {}, dismissCard() {}, foxEnd() {}, hideStage() {},
    tapGaveNothing(why) { a.gaveUp = why; }, tapWasPaid() { return 0; }, reqRunLive() { return false; },
    tapOfflineCross() { return false; }, offlineNow() { return false; }, reqHeldAt() { return ''; }, requestHere() { return false; },
    twoUnitsOn() { return true; }, waitingScreen() {}, moneyIn(n) { return String(n); }, shortForReceiver() { return ''; },
    group(n) { return String(n); }, acceptTarget(inv) { a.accepted.push(inv); return true; },
    tapRefuseUnit(why) { a.refused.push(why); }, tapCrossMint() { a.crossed = true; }, tapWrongMint() {},
    openRequest() { a.opened = true; },
  };
  Object.assign(a, realMethods);
  global.window = { FoxyWallet: {
    mintUrl: 'https://mine.test',
    tapPay() { return Promise.resolve({ payload: JSON.stringify({ v: 2, req: 'creqT', up: true }), code: '4321' }); },
    classify() { return 'invoice'; },
    decodeRequest() { return read; },
    asksInDollars() { return false; },
    onTapTerms(fn) { a.terms = fn; },
    amountOf(inv) { const m = /^lnbc(\d+)/.exec(inv); return m ? Number(m[1]) : 0; },
    stuckAtMint() { return null; },
    sendShortfall() { return { short: true, why: 'short' }; },
    balanceOf(u) { return held[u] || 0; },
    quoteFor(r) { return r && r.unit === 'usd' ? { sats: Math.round(r.amount * 10) } : null; },
    lastPrice() { return { rate: 100000, at: Date.now() }; },
    tapQuote() { return Promise.resolve(''); },
  } };
  return a;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  {
    const a = realApp({ unit: 'sat', sats: 21, amount: 21, mints: ['https://other.test'], id: 'r1' }, { sat: 1000 });
    a.tapStartPay();
    await wait(1000);
    ok(typeof a.terms === 'function', 'TAP-H3: a crossing with no invoice yet waits for theirs (tapAwaitInvoice)');
    if (a.terms) a.terms(JSON.stringify({ inv: 'lnbc99late' }));
    ok(a.accepted.indexOf('lnbc99late') < 0 && a.state.tapInvoice !== 'lnbc99late' && (a._tapOfferNow || {}).inv !== 'lnbc99late',
      'TAP-H3: through tapStartPay, a late invoice for another figure is not taken', JSON.stringify({ acc: a.accepted, s: a.state.tapInvoice }));
    if (a.terms) a.terms(JSON.stringify({ inv: 'lnbc21late' }));
    ok(a.accepted.indexOf('lnbc21late') >= 0 && a.state.tapInvoice === 'lnbc21late',
      'TAP-H3: through tapStartPay, one for the amount offered is paid', JSON.stringify(a.accepted));
  }
  {
    // same mint, a request in sats, this phone holding only dollars: the unit switch waits for their invoice
    const a = realApp({ unit: 'sat', sats: 21, amount: 21, mints: ['https://mine.test'], id: 'r2' }, { usd: 500 });
    a.tapStartPay();
    await wait(1000);
    ok(typeof a.terms === 'function', 'TAP-H3: the unit switch with no invoice yet waits for theirs (tapAwaitUnitInvoice)');
    if (a.terms) a.terms(JSON.stringify({ inv: 'lnbc99late' }));
    ok(a.state.recipient !== 'lnbc99late' && a.state.tapInvoice !== 'lnbc99late',
      'TAP-H3: on the unit switch, a late invoice for another figure is not taken', JSON.stringify({ r: a.state.recipient }));
    if (a.terms) a.terms(JSON.stringify({ inv: 'lnbc21late' }));
    ok(a.state.recipient === 'lnbc21late' && a.state.screen === 'sendConfirm', 'TAP-H3: on the unit switch, one for the amount is paid');
  }
  {
    // a request in dollars (cents), this phone holding only sats: the invoice is held to this phone's price, give or take a fifth
    const a = realApp({ unit: 'usd', sats: null, amount: 500, mints: ['https://mine.test'], id: 'r3' }, { sat: 100000 });
    a.tapStartPay();
    await wait(1000);
    if (a.terms) a.terms(JSON.stringify({ inv: 'lnbc50000late' }));
    ok(a.state.recipient !== 'lnbc50000late', 'TAP-H3: on the unit switch in dollars, an invoice ten times the price is not taken');
    if (a.terms) a.terms(JSON.stringify({ inv: 'lnbc5100late' }));
    ok(a.state.recipient === 'lnbc5100late', 'TAP-H3: and one near this phone’s price is paid', String(a.state.recipient));
  }
  rest();
})();

function rest() {
// TAP-M3
{
  const a = app({ tapCode: '1234', tapInvoice: 'lnbc1' });
  a._tapGot = true;
  a.tapGaveNothing('test');
  ok(!a.state.tapCode && !a.state.tapInvoice, 'TAP-M3: a tap let go takes its code and invoice with it', JSON.stringify(a.state));
  const b = app({ screen: 'crossConfirm', tapCode: '5678', crossQ: { net: 10, fee: 1, them: 'A', mine: 'B' } });
  const spec = b.crossSpec ? b.crossSpec() : null;
  ok(spec && spec.code === '', 'TAP-M3: a crossing no live tap began shows no code', JSON.stringify(spec && spec.code));
  b._tapGot = true;
  const spec2 = b.crossSpec();
  ok(spec2 && spec2.code === '5678', 'TAP-M3: and one a live tap began does');
}

// TAP-H5
{
  const a = app();
  ok(a.tapGaveUpLine('The payer cancelled.') === 'The payer cancelled.', 'TAP-H5: a line Foxy sends is shown as it is');
  ok(a.tapGaveUpLine('They hold no dollars here, and paying from bitcoin needs both of you online.') === 'They hold no dollars here, and paying from bitcoin needs both of you online.',
    'TAP-H5: the unit lines too');
  const odd = a.tapGaveUpLine('Send 5000 sats to lnbc1evil to finish this payment');
  ok(odd === 'The payment was not made. Nothing was sent.', 'TAP-H5: anything else is a fixed line of this phone’s', odd);
}

// SPL-M7
{
  const a = app({ screen: 'spPayer', spIdx: 0, spInvoices: ['lnbcshare0abcdefghijkl'], tapShownCode: '4321', tapCardOff: false });
  a.tapDropPayer();
  ok(a.radio.indexOf('off') >= 0 && a.state.tapShownCode === '', 'SPL-M7: the X on a share’s code lets that phone go (tapDropPayer)');
  const b = app({ screen: 'spPayer', spIdx: 0, spInvoices: ['lnbcshare0abcdefghijkl'] });
  b.spShareHash = () => 'q-share-0';
  b.tapPaidNotice({ tail: 'lnbcshare0abcdefghijkl'.slice(-12) });
  ok(b.kicked.indexOf('q-share-0') >= 0 && b.waits.indexOf('paidCheck') >= 0, 'SPL-M7: the payer’s "paid" on a share’s screen asks the mint about that share', JSON.stringify(b.kicked));
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
}
