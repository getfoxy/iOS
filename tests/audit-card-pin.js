'use strict';
/* audit-card-pin.js — a card PIN typed before a wait is not carried over the PIN lock (external audit 2026-11-23).
 *
 *     node tests/audit-card-pin.js
 *
 *   fcWriteRun   the PIN tap waits for the mint's word on drop-offs (`cardHandOffFresh`, up to FC_FRESH_WAIT_MS); the lock coming up
 *                in that wait, or a newer card flow, ends it: no card sheet over FOXY IS LOCKED with the PIN in it
 *   fcPickupRun  the same for PUT IT ON, and its card is bound as the PIN is asked (`fcFlowStart`)
 *   fcPickupRun  its TRY AGAIN keeps "unchecked": the retry's pad does not promise an amount nobody has checked
 *   putAway      Foxy put away lets go of the card PINs kept for a screen's next step (`fcPinsForget`)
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
  return at < 0 ? null : block(at + 3);
}
const sigs = ['fcWriteRun(pin, o) {', 'fcPickupRun(key, amount, unit, also, unchecked) {', 'fcFlowStart(pin, key) {', 'fcFlowLive(flow) {',
  'fcOnly() {', 'putAway(on) {', 'fcPinGen() {'];
const missing = sigs.filter((x) => !method(x));
ok(missing.length === 0, 'every method this suite lifts is in the app', missing.join(', '));
const methods = new Function('return {' + sigs.map(method).filter(Boolean).join(',\n') + '}')();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function app(asking) {
  const a = {
    state: { fc: { key: 'card1' } }, FC_FRESH_WAIT_MS: 60, writes: [], taps: [], forgot: 0, released: 0,
    fcW() { return window.FoxyWallet; }, fcNotYetDrop() {}, fcSuForget() {}, fcPinsForget() { a.forgot += 1; },
    fcWriteRunNow(pin, o) { a.writes.push(pin); }, fcReleaseConfirm() { a.released += 1; },
    fcAskPin(o, go) { go('1234'); }, fcPriceAll() { return '$1'; }, fcFailed() {}, toast() {}, haptic() {},
    fcTap(o, fn) { a.taps.push(o); return Promise.resolve(fn('link')); },
  };
  Object.assign(a, methods);
  global.window = { FoxyWallet: {
    cardHandOffCards: () => ['card1'], cardHandOff: () => true,
    cardHandOffFresh: () => asking,
    cardPickup: (link, o) => { a.pickups = (a.pickups || []).concat([o]); return Promise.resolve({ amount: 1, unit: 'sat' }); },
  } };
  return a;
}
// the lock coming up in the wait, as 10-pin.js `pinLock` does
const lock = (a) => { a._pinLocked = true; a._lockGen = (a._lockGen || 0) + 1; a._fcFlowGen = (a._fcFlowGen || 0) + 1; a.fcPinsForget(); };

(async () => {
  {
    const a = app(new Promise((r) => setTimeout(r, 20)));
    a.fcWriteRun('1234', {});
    await wait(100);
    ok(a.writes.length === 1 && a.writes[0] === '1234', 'fcWriteRun: with nothing in between, the write goes on after the wait', JSON.stringify(a.writes));
  }
  {
    const a = app(new Promise((r) => setTimeout(r, 20)));
    a.fcWriteRun('1234', {});
    lock(a);
    await wait(100);
    ok(a.writes.length === 0, 'fcWriteRun: the lock coming up in the wait ends it, and no sheet takes the PIN', JSON.stringify(a.writes));
  }
  {
    const a = app(new Promise(() => {}));   // never answered: the cap ends the wait
    a.fcWriteRun('1234', {});
    lock(a);
    a._pinLocked = false;                     // and unlocked again before the cap: still that lock's
    await wait(100);
    ok(a.writes.length === 0, 'fcWriteRun: locked and unlocked again in the wait still ends it', JSON.stringify(a.writes));
  }
  {
    const a = app(new Promise((r) => setTimeout(r, 20)));
    a.fcPickupRun('card1', 1, 'sat');
    await wait(100);
    ok(a.taps.length === 1 && a.pickups && a.pickups[0].card === 'card1' && a.pickups[0].pin === '1234',
      'fcPickupRun: with nothing in between, the pickup tap goes on to that card', JSON.stringify(a.pickups));
  }
  {
    const a = app(new Promise((r) => setTimeout(r, 20)));
    a.fcPickupRun('card1', 1, 'sat');
    lock(a);
    await wait(100);
    ok(a.taps.length === 0 && !a.pickups, 'fcPickupRun: the lock coming up in the wait ends it, and no sheet takes the PIN', JSON.stringify(a.taps));
  }
  {
    const a = app(Promise.resolve());
    const asked = [];
    a.fcAskPin = (o, go) => { asked.push(o.subtitle); if (asked.length === 1) go('1234'); };
    a.fcTap = () => Promise.reject(Object.assign(new Error('gone'), { card: 'gone' }));
    a.fcFailed = (e, o) => { a.again = o && o.again; };
    a.fcPickupRun('card1', 1, 'sat', [], true);
    await wait(50);
    if (a.again) a.again();
    ok(asked.length === 2 && asked[1] === asked[0] && /check it/.test(asked[1]), 'fcPickupRun: TRY AGAIN on money not checked yet asks as it did, promising no amount', JSON.stringify(asked));
  }
  {
    const a = app(Promise.resolve());
    global.window.FoxyWallet._stopAskingAgain = () => {};
    a.putAway(true);
    ok(a.forgot === 1, 'putAway: Foxy put away lets go of the card PINs kept for a next step', String(a.forgot));
  }
  console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
