'use strict';
/* lowsa-change-units.js — change on a dollar payment is read in dollars (red team 2026-11-22, TAP-M10).
 *
 *     node tests/lowsa-change-units.js
 *
 * The helpers that tidy owed change read `changeSats` alone, and a dollar entry keeps its change as `changeAmount`
 * (cents): change owed on a dollar payment and collected later by scanning the receiver's code was never bound to its
 * payment, which went on saying the change was owed. Now they read the entry's change in its own unit. */
const { loadReal, noBooks } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

(async () => {
  const ctx = loadReal({});
  noBooks(ctx, 'entries written straight into the history');
  const W = ctx.W;
  const now = Math.floor(Date.now() / 1000);
  const log = [
    // the later receive: the receiver's code for the change, scanned, in dollars
    { dir: 'in', unit: 'usd', amount: 250, sats: 0, settled: true, state: 'success', hash: 'token-1', at: now - 100 },
    // a dollar payment of $ 1.00 with a $ 3.50 piece: $ 2.50 change owed
    { dir: 'out', unit: 'usd', amount: 100, sats: 0, grossAmount: 350, changeAmount: 250, changeState: 'owed', hash: 'pay-1', at: now - 200 },
    // and a sat one, as before
    { dir: 'in', sats: 400, settled: true, state: 'success', hash: 'token-2', at: now - 100 },
    { dir: 'out', sats: 100, grossSats: 500, changeSats: 400, changeState: 'owed', hash: 'pay-2', at: now - 200 },
  ];
  ctx.storage.setItem('foxy.cashu.log', JSON.stringify(log));
  W.repairOwedChange();
  const after = JSON.parse(ctx.storage.getItem('foxy.cashu.log') || '[]');
  const usd = after.filter((e) => e.hash === 'pay-1')[0] || {};
  const sat = after.filter((e) => e.hash === 'pay-2')[0] || {};
  ok(usd.changeState === 'collected' && usd.changeFrom === 'token-1' && usd.amount === 350 && !(usd.sats > 0),
    'TAP-M10: dollar change collected later by its code is bound to its payment, at its gross in cents', JSON.stringify(usd));
  ok(sat.changeState === 'collected' && sat.changeFrom === 'token-2' && sat.sats === 500,
    'TAP-M10: sat change is bound as before', JSON.stringify(sat));
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
