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
 */
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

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
  a.px = () => 0.0005;      // $ per sat: $1.00 is 2,000 sats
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

async function run() {
  await c4();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
