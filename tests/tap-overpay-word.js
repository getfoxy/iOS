'use strict';
/* tap-overpay-word.js — an over-payment made on the other phone's own word.
 *
 *     node tests/tap-overpay-word.js
 *
 * A payer with no exact pieces pays over, and the extra comes back as change from a receiver that has a route. Whether it
 * has one was the receiver's own word (`theirRoute`, from its tap offer), and that word alone agreed the over-payment with
 * nothing asked, whatever its size. Now an extra of more than 128 (the largest small piece the change pool keeps) on that
 * word alone is put to the person on the over-pay card, the extra named; a small one is still paid with nothing asked. */
const fs = require('fs');
const path = require('path');
const app = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');

let failed = 0;
const ok = (name, good, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail !== undefined && !good ? ' — ' + detail : ''));
  if (!good) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function method(sig) {
  const at = app.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  let i = app.indexOf('{', at + sig.length - 1), depth = 0;
  for (; i < app.length; i++) {
    if (app[i] === '{') depth++;
    else if (app[i] === '}') { depth--; if (depth === 0) break; }
  }
  return app.slice(at + 3, i + 1);
}
const lift = (sigs) => new Function('return {' + sigs.map(method).join(',\n') + '}')();
const MINE = 'https://forge.flashapp.me';

function phone(over) {
  const log = { cards: [], paid: [], asked: [] };
  const W = {
    mintUrl: MINE, connected: true, canonicalMint: (u) => String(u || '').replace(/\/+$/, ''),
    connect: () => Promise.resolve({}), mints: () => [{ id: MINE }], balanceAt: () => 100000, transactions: () => Promise.resolve([]),
    sendShortfall: () => ({ short: false, fee: 0 }), tapQuote: () => Promise.resolve(), tag: () => {},
    payRequest: (req, _s, o) => {
      if (!(o && o.overpayOk)) {
        const e = /** @type {any} */ (new Error('No exact change.'));
        e.foxyNeedsOverpay = { asked: req.sats, pay: req.sats + over, over: over };
        return Promise.reject(e);
      }
      log.paid.push({ sats: req.sats, overpayOk: true });
      return Promise.resolve({ hash: 'h', confirmed: true });
    },
    reason: (e) => String((e && e.message) || e),
  };
  global.window = { FoxyWallet: W };
  const a = Object.assign(lift(['reqMints(req) {', 'reqCanon(u) {', 'reqPayMint(req) {', 'reqHeldAt(req, amount) {', 'makeTokenForRequest(go) {',
    'crossComeHome() {', 'comeHomeOwed() {', 'requestHere(req) {', 'tellPayerShort(req) {', 'reqRunLive() {', 'homeWaitsFor() {', 'syncHome() {',
    'refuseForRun(viaTap) {', 'pfHere() {', 'pfMint(u) {', 'changeComesBack(req) {', 'overpayOnTheirWord(req, need) {']), {
    state: { screen: 'reqOffer', stack: ['home'], reqBusy: false, req: null },
    setState(u) { Object.assign(this.state, typeof u === 'function' ? u(this.state) : u); },
    offlineNow: () => true, refuseSwitchWhileBusy: () => false, twoUnitsOn: () => false,
    showMelt() {}, hideMelt() {}, back() {}, refreshBalance() {}, loadHistory() {}, needScanStage() {}, tidyChangeLater() {}, watchToken() {},
    requestDelivered() { this.setState({ reqBusy: false, req: null, sendPhase: 'settled' }); },
    toast() {}, blockedCard(kind, c) { log.cards.push(Object.assign({ kind }, c)); },
    overpayCard(info) { log.asked.push(info); return Promise.resolve(false); },
    group: (n) => String(n), moneyIn: (n) => String(n), mintNameOf: () => 'Forge',
    saidToReceiver: (s) => { log.err = s; return s; }, shortForReceiver: () => 'short', needsMintCard(w) { log.cards.push({ kind: 'needsMint', w }); },
  });
  return { a, log };
}
const req = (o) => Object.assign({ id: 'r1', mints: [MINE], sats: 10, unit: 'sat', transports: [], delivery: null, viaTap: true, theirRoute: true }, o || {});

(async () => {
  {
    const p = phone(65526);
    p.a.setState({ req: req() });
    p.a.makeTokenForRequest();
    await wait(20);
    ok('an extra of 65,526 sats on their word alone is asked about, not paid', p.log.paid.length === 0 && p.log.asked.length === 1,
      JSON.stringify(p.log));
    const said = p.log.asked[0] || {};
    ok('the card names the extra and whose word it is', said.over === 65526 && /They say they are online/.test(String(said.says || '')) && /65526 sats/.test(String(said.says || '')),
      JSON.stringify(said));
  }
  {
    const p = phone(6);
    p.a.setState({ req: req() });
    p.a.makeTokenForRequest();
    await wait(20);
    ok('a small extra (6 sats) is still paid with nothing asked', p.log.paid.length === 1 && p.log.asked.length === 0, JSON.stringify(p.log));
  }
  {
    const p = phone(128);
    p.a.setState({ req: req() });
    p.a.makeTokenForRequest();
    await wait(20);
    ok('128 is small', p.log.paid.length === 1 && p.log.asked.length === 0, JSON.stringify(p.log));
  }
  {
    // a receiver that says it is offline: asked, as before
    const p = phone(500);
    p.a.setState({ req: req({ theirRoute: false }) });
    p.a.makeTokenForRequest();
    await wait(20);
    ok('a receiver with no route: asked, as before', p.log.paid.length === 0 && p.log.asked.length === 1 && !p.log.asked[0].says, JSON.stringify(p.log));
  }
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
