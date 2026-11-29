'use strict';
/* card-pin-lost-scope.js — what a card sheet says after the lock holds no PIN (backlog 496; review of b32/web, R4).
 *
 *     node tests/card-pin-lost-scope.js
 *
 * `fcResumeNow`, `fcReceiveNow` and `fcWriteAgain` leave a "lost" answer (`_fcResumeLost`, `_fcReceiveLost`) that
 * `fcPinsForget` keeps through FOXY IS LOCKED, to say NOT PAID YET (or let the change wait) once the app is unlocked.
 * Made as an arrow in the method's own scope, it shared that scope with the timer that reads the PIN, so the PIN stayed
 * reachable for the whole lock. Each "lost" answer here is read through the inspector: no scope it can reach holds the
 * PIN typed for the payment.
 *
 *   1  fcResumeNow(…, '7391', …): _fcResumeLost reaches no '7391'
 *   2  fcReceiveNow(…, { paidPin: '7391' }): _fcReceiveLost reaches no '7391'
 *   3  fcWriteAgain({ pin: '7391', … }): _fcResumeLost reaches no '7391'
 *   4  and each still does its job after the unlock (NOT PAID YET with no PIN; the change released)
 */
const fs = require('fs');
const path = require('path');
const inspector = require('inspector');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
let failed = 0;
const ok = (good, name, detail) => { console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail !== undefined && !good ? ' — ' + detail : '')); if (!good) failed += 1; };
const PIN = '7391';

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
const SIGS = ['fcResumeNow(sats, pin, offline, share, send, usd, terms) {', 'fcReceiveNow(sats, paid, o) {', 'fcWriteAgain(o, w) {', 'fcPinsForget() {'];
// and any helper the app has for the lost answers (lifted whole, by name: a method whose name begins fcLost)
const helpers = [];
SRC.replace(/\n {2}(fcLost[A-Za-z]*\([^)]*\) \{)/g, (m, sig) => { helpers.push(sig); return m; });
const missing = SIGS.filter((s) => !method(s));
ok(missing.length === 0, 'every method this suite lifts is in the app', missing.join(', '));

function app(extra) {
  const target = Object.assign({ state: {}, FC_SHEET_SETTLE_MS: 1300, FC_STEPS: { hold: 'Hold.' } }, extra || {});
  SIGS.concat(helpers).forEach((s) => {
    const name = s.slice(0, s.indexOf('('));
    target[name] = new Function('window', 'document', 'return ({' + method(s) + '}).' + name + ';')({}, {});
  });
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'symbol' || /^_/.test(k) || k === 'then') return undefined;
      return () => undefined;
    },
  });
}

// every primitive string any scope of `fn` reaches, a few objects deep
const session = new inspector.Session();
session.connect();
const post = (m, p) => { let out, err; session.post(m, p, (e, r) => { err = e; out = r; }); if (err) throw err; return out; };
function reaches(fn, want) {
  globalThis.__probe = fn;
  const { result } = post('Runtime.evaluate', { expression: 'globalThis.__probe' });
  const seen = new Set();
  let found = false;
  const walk = (objectId, depth) => {
    if (!objectId || seen.has(objectId) || depth > 5 || found) return;
    seen.add(objectId);
    const r = post('Runtime.getProperties', { objectId, ownProperties: true, generatePreview: false });
    const all = (r.result || []).concat(r.internalProperties || []);
    for (const p of all) {
      const v = p.value;
      if (!v) continue;
      if (v.type === 'string' && v.value === want) { found = true; return; }
      if (v.objectId && (v.type === 'object' || v.type === 'function') && v.subtype !== 'proxy') walk(v.objectId, depth + 1);
    }
  };
  const top = post('Runtime.getProperties', { objectId: result.objectId, ownProperties: false });
  const scopes = (top.internalProperties || []).filter((p) => p.name === '[[Scopes]]')[0];
  if (scopes) walk(scopes.value.objectId, 0);
  delete globalThis.__probe;
  return found;
}

(async () => {
  // the probe itself: a closure that holds the PIN is found
  const holder = ((pin) => () => pin)(PIN);
  ok(reaches(holder, PIN) === true, '0  the probe finds a PIN a closure holds');

  const held = [];
  let unlock;
  const a1 = app({ fcPayRun() {}, fcHeldCard: (...x) => held.push(x), fcPayLook: () => ({ amount: '$1' }), fcSheetWaitMs: () => 2500,
                   pinUnlocked: () => new Promise((r) => { unlock = r; }) });
  a1.fcResumeNow(100, PIN, false, null, null, null, null);
  ok(typeof a1._fcResumeLost === 'function' && !reaches(a1._fcResumeLost, PIN), '1  fcResumeNow: its lost answer reaches no PIN');

  const released = [];
  const a2 = app({ fcReleaseConfirm: (w) => released.push(w), fcReceiveLook: () => ({}), fcSheetWaitMs: () => 2500, pinUnlocked: () => Promise.resolve() });
  a2.fcReceiveNow(30, 100, { paidPin: PIN, only: 'card1' });
  ok(typeof a2._fcReceiveLost === 'function' && !reaches(a2._fcReceiveLost, PIN), '2  fcReceiveNow: its lost answer reaches no PIN');

  const a3 = app({ fcReleaseConfirm: (w) => released.push(w), fcWriteAsk() {}, fcReceiveLook: () => ({}), pinUnlocked: () => Promise.resolve() });
  a3.fcWriteAgain({ receive: true, pin: PIN, paid: 1, sats: 1 });
  ok(typeof a3._fcResumeLost === 'function' && !reaches(a3._fcResumeLost, PIN), '3  fcWriteAgain: its lost answer reaches no PIN');

  a1.fcPinsForget(); a2.fcPinsForget(); a3.fcPinsForget();
  await new Promise((r) => setTimeout(r, 20));
  if (unlock) unlock();
  await new Promise((r) => setTimeout(r, 20));
  ok(held.length === 1 && held[0][0] === 100 && held[0][1] === '', '4  after the unlock: NOT PAID YET with no PIN', JSON.stringify(held.map((h) => h.slice(0, 2))));
  ok(released.length === 2, '4  and both changes released, owed to the card', JSON.stringify(released));
  session.disconnect();
  console.log(failed ? '\n' + failed + ' check(s) failed' : '\nall lost-answer PIN checks pass');
  process.exit(failed ? 1 : 0);
})();
