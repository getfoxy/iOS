'use strict';
/* audit-tap-lock.js — a phone under the PIN lock stops listening for a tap at once, and an offer that reaches it anyway is
 * refused (external audit 2026-11-23, TAP-H2). Internal: not in public docs.
 *
 *     node tests/audit-tap-lock.js
 *
 *   pinLock      the lock coming up asks `syncTap` again, with `_pinLocked` already set, so a listen from home stops now
 *                and not at the next unrelated render
 *   tapStartPay  an offer heard under the lock (or the lock coming up in the beat before the confirmation) opens nothing:
 *                no confirmation, no price talk, no payment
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
const sigs = ['pinLock() {', 'tapStartPay() {', 'tapOfferOf(text) {', 'tapUnitRule(read) {'];
const missing = sigs.filter((x) => !method(x));
ok(missing.length === 0, 'every method this suite lifts is in the app', missing.join(', '));
const methods = new Function('return {' + sigs.map(method).filter(Boolean).join(',\n') + '}')();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// pinLock asks syncTap again once the lock is set
{
  const a = {
    state: { screen: 'home' }, seen: [],
    syncTap() { a.seen.push(!!a._pinLocked); },
    pinDismiss() {}, pinOverlay() {}, lockInert() {}, syncPreview() {},
  };
  Object.assign(a, { pinLock: methods.pinLock });
  global.document = { querySelectorAll() { return []; } };
  global.window = { FoxyWallet: { screenLocked: () => true, pinIsSet: () => true, faceLock: () => false } };
  a.pinLock();
  ok(a._pinLocked === true && a.seen.length > 0 && a.seen.every(Boolean),
    'pinLock: syncTap runs after the lock is set, so a listen from home stops at once', JSON.stringify(a.seen));
}

// an offer under the lock opens nothing
function payer(lockAt) {
  const a = {
    state: { screen: 'home', stack: [], tapStage: '' }, stopped: 0,
    setState(o) { Object.assign(a.state, typeof o === 'function' ? o(a.state) : o); },
    hideTapNearby() {}, hideConnecting() {}, haptic() { if (lockAt === 'beat') a._pinLocked = true; }, toast() {}, back() {},
    dismissCard() {}, tapGaveNothing(why) { a.gaveUp = why; }, tapWasPaid() { return 0; }, reqRunLive() { return false; },
    tapOfflineCross() { return false; }, tapQuoteTheirDollars() { a.priced = true; },
    tapPayOffer(offer, sats) { a.paid = { offer, sats }; }, blockedCard() {},
  };
  Object.assign(a, methods);
  if (lockAt === 'before') a._pinLocked = true;
  global.window = { FoxyWallet: {
    mintUrl: 'https://mine.test',
    tapPay() { return Promise.resolve({ payload: JSON.stringify({ v: 2, inv: 'lnbc21n1', req: 'creqT' }), code: '4321' }); },
    tapPayStop() { a.stopped += 1; return Promise.resolve(''); },
    classify() { return 'invoice'; },
    decodeRequest() { return { unit: 'sat', sats: 21, amount: 21, mints: ['https://mine.test'], id: 'r1' }; },
    asksInDollars() { return false; },
    amountOf() { return 21; },
  } };
  return a;
}

(async () => {
  {
    const a = payer('');
    a.tapStartPay();
    await wait(1100);
    ok(!!a.paid && !a.gaveUp, 'unlocked: the offer opens its confirmation as before', JSON.stringify({ paid: !!a.paid, gaveUp: a.gaveUp }));
  }
  {
    const a = payer('before');
    a.tapStartPay();
    await wait(1100);
    ok(!a.paid && !a.priced && !!a.gaveUp && a.stopped > 0,
      'locked when the offer lands: nothing opens, the tap is let go and the link with it', JSON.stringify({ paid: !!a.paid, gaveUp: a.gaveUp, stopped: a.stopped }));
  }
  {
    const a = payer('beat');
    a.tapStartPay();
    await wait(1100);
    ok(!a.paid && !a.priced && !!a.gaveUp, 'locked in the beat before the confirmation: nothing opens', JSON.stringify({ paid: !!a.paid, gaveUp: a.gaveUp }));
  }
  console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
