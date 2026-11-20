'use strict';
/* secure-foxy-dollars.js — SECURE FOXY is offered once there is any money in the wallet, dollars as well as bitcoin.
 *
 *     node tests/secure-foxy-dollars.js
 *
 * The question (build/app/10-pin.js, `secureCardDue`, `offerSecureFoxy`) asked only whether the BITCOIN balance was above
 * nought, so a person whose first money was dollars was never asked to protect it. The home's own balance figure is used
 * (`balNow`, build/app/19-update-keypad-balance.js): sats, and at a mint with dollars, cents. Its words name what arrived.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '19-update-keypad-balance.js'), 'utf8');
const from = src.indexOf('\n  balNow() {') + 1;
const balNowSrc = src.slice(from, src.indexOf('\n  }\n', from) + 5);
const balNow = new Function('return {' + balNowSrc + '}.balNow;')();

function fresh(state) {
  const win = new JSDOM('<body><div id="dc-root"></div></body>', { url: 'https://foxy.test/' }).window;
  const store = new Map();
  win.FoxyStore = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  win.FoxyWallet = { bridged: () => true };
  fresh.lastWin = win;
  const app = appOn({ window: win, W: win.FoxyWallet }, Object.assign({ balSats: 0, balUsd: 0, balUsdCents: null, animFrom: null }, state));
  app.balNow = balNow;
  let shown = null;
  app.blockedCard = (id, spec) => { shown = { id, spec }; };
  return { app, store, shown: () => shown };
}

{
  const { app, shown } = fresh({ balSats: 0, balUsdCents: null });
  app.offerSecureFoxy();
  ok(!shown(), 'an empty wallet is not asked');
}
{
  const { app, shown } = fresh({ balSats: 2100, balUsd: 2, balUsdCents: null });
  app.offerSecureFoxy();
  const s = shown();
  ok(!!s && s.spec.title === 'SECURE FOXY' && s.spec.reason === 'You have bitcoin in Foxy now. What should stand in front of it?',
     'bitcoin first: SECURE FOXY, its words as before', s && s.spec.reason);
}
{
  const { app, store, shown } = fresh({ balSats: 0, balUsd: 0, balUsdCents: 500 });
  app.offerSecureFoxy();
  const s = shown();
  ok(!!s && s.id === 'secureFoxy' && s.spec.title === 'SECURE FOXY', 'dollars only, the first payment: SECURE FOXY is offered', s ? s.id : 'not shown');
  ok(!!s && s.spec.reason === 'You have dollars in Foxy now. What should stand in front of them?', 'and its words say dollars', s && s.spec.reason);
  ok(!!store.get('foxy.secure.asked'), 'and it is marked shown, once');
}
{
  const { app, shown } = fresh({ balSats: 1000, balUsd: 1, balUsdCents: 500 });
  app.offerSecureFoxy();
  const s = shown();
  ok(!!s && s.spec.reason === 'You have money in Foxy now. What should stand in front of it?', 'both: its words say money', s && s.spec.reason);
}
{
  const { app, store, shown } = fresh({ balSats: 0, balUsdCents: 500 });
  store.set('foxy.secure.asked', '1');
  app.offerSecureFoxy();
  ok(!shown(), 'asked once already: not again');
}
{
  const { app, shown } = fresh({ balSats: 0, balUsdCents: 500, till: { role: 'keeper' } });
  app.offerSecureFoxy();
  ok(!shown(), 'never over a till');
}
/* A protection chosen already (review finding 6): Face ID or NO PROTECTION from the menu or a till's SET A LOCK FIRST, or a Foxy PIN set,
 * is an answer; SECURE FOXY is never put over it, and is written down as asked. */
for (const [why, wallet] of [['Face ID chosen', { secureChoice: () => 'device' }], ['NO PROTECTION chosen', { secureChoice: () => 'none' }],
                             ['a Foxy PIN set', { secureChoice: () => '', pinIsSet: () => true }]]) {
  const { app, store, shown } = fresh({ balSats: 2100, balUsdCents: 500 });
  Object.assign(fresh.lastWin.FoxyWallet, wallet);
  app.offerSecureFoxy();
  ok(!shown() && !!store.get('foxy.secure.asked'), why + ': SECURE FOXY is not put, and it is marked asked', shown() ? shown().spec.title : 'not shown');
}
{
  // nobody asked yet (secureChoice '' and no PIN): still offered
  const { app, shown } = fresh({ balSats: 2100, balUsdCents: null });
  Object.assign(fresh.lastWin.FoxyWallet, { secureChoice: () => '', pinIsSet: () => false });
  app.offerSecureFoxy();
  ok(!!shown() && shown().spec.title === 'SECURE FOXY', 'no protection chosen yet: offered as before', shown() ? shown().id : 'not shown');
}

console.log('\n' + (failed ? failed + ' secure-foxy-dollars check(s) failed' : 'all secure-foxy-dollars checks pass'));
process.exit(failed ? 1 : 0);
