'use strict';
/* till-tip-bound.js — a tip on the keeper's till receive screen goes with that sale alone (build/app/26p-till-tips.js
 * `tillTipSync`, `tillTipBind`, `tillTipPaid`; build/app/04-receive-dismissals.js `closeReceive`).
 *
 *     node tests/till-tip-bound.js
 *
 *   1  X on a $5 sale with a $5 tip, then an unrelated $100 receive: no tip is taken from it
 *   2  an unrelated payment's PAID raised over the tip's screen: no tip is taken from it
 *   3  the honest path, Lightning: the sale's invoice paid, the tip part passed on, at the mint the screen was made at
 *   4  the honest path, a Cashu request: the screen closed by that payment (`req-<id>`), then its PAID: passed on
 *   5  an unrelated PAID first, then the sale's: only the sale's passes a tip on
 *   6  back to SET AMOUNT from the tip's screen: the tip is gone
 *   7  a dollar sale paid in sats that are swapped into dollars: its tip is passed on in dollars (POS-H10)
 *
 * Red team 2026-11-22, DEP-T1: the tip stayed armed fifteen minutes after X and was applied to any later PAID. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

const src = (f) => fs.readFileSync(path.join(ROOT, 'build/app', f), 'utf8');
const calls = [];
const win = { FoxyWallet: { mintUrl: 'https://m.test', stopPreview() {}, stopPasteButton() {},
  tillTipTaken: (o) => { calls.push(o); return Promise.resolve({ jobs: 1 }); } } };
global.window = win;
const A = new Function('window', 'return class A {' + src('04-receive-dismissals.js') + src('26p-till-tips.js') + '}')(win);

const till = { role: 'keeper', tips: { on: true, to: 'one' } };
function app() {
  const a = new A();
  a.state = { till, screen: 'amount', flow: 'receive', stack: [] };
  // as syncTill does after every render in the till (26m-till.js)
  a.setState = function (x) { const p = this.state; this.state = Object.assign({}, p, typeof x === 'function' ? x(p) : x); this.tillTipSync(p); };
  a.tillRole = () => 'keeper';
  a.toast = () => {}; a.unitFigure = (n) => String(n); a.tillTipsWords = () => 'Tips to Bo';
  a.stopReceive = () => {};
  a.homeState = () => ({ screen: 'amount', stack: [], flow: 'receive', amount: '', unit: 'USD', tillTip: null, tillTipOpen: false });
  return a;
}
// a $5 sale with a $5 tip on the receive screen (cents: 500 of 1000 is tip), its invoice `inv`
const confirm = (a, inv) => a.setState({ screen: 'confirm', amount: '10', invoiceHash: inv || '',
  tillTip: { num: 500, den: 1000, pick: 500, cents: 500, base: '5' } });
const paid = (a, hash, cents) => a.setState((p) => ({ screen: 'paid', stack: p.stack.concat([p.screen]), paidUnit: 'usd', paidAmount: cents, paidHash: hash }));
const home = (a) => a.setState(a.homeState());

// 1
{
  calls.length = 0;
  const a = app();
  confirm(a, 'inv-sale');
  a.closeReceive();                       // X
  paid(a, 'cid-in-100', 10000);           // an Ecash ID receive, minutes later
  ok(calls.length === 0, '1 X on a tip, then an unrelated $100 receive: no tip is taken', JSON.stringify(calls));
}
// 2
{
  calls.length = 0;
  const a = app();
  confirm(a, 'inv-sale');
  paid(a, 'cid-in-100', 10000);
  ok(calls.length === 0, '2 an unrelated PAID over the tip’s screen: no tip is taken', JSON.stringify(calls));
}
// 3
{
  calls.length = 0;
  const a = app();
  confirm(a, 'inv-sale');
  win.FoxyWallet.mintUrl = 'https://other.test';   // the phone moved on before PAID
  paid(a, 'inv-sale', 1000);
  win.FoxyWallet.mintUrl = 'https://m.test';
  const c = calls[0] || {};
  ok(calls.length === 1 && c.amount === 500 && c.unit === 'usd' && c.hash === 'inv-sale', '3 the sale’s invoice paid: its $5 tip is passed on', JSON.stringify(calls));
  ok(c.mint === 'https://m.test', '3 at the mint the sale was asked at', String(c.mint));
}
// 4
{
  calls.length = 0;
  const a = app();
  confirm(a, 'inv-sale');
  a.closeReceive('req-abc');              // its Cashu request paid (12-receive.js `requestPaidHere`)
  paid(a, 'req-abc', 1000);
  ok(calls.length === 1 && (calls[0] || {}).hash === 'req-abc' && (calls[0] || {}).amount === 500, '4 its Cashu request paid: the tip is passed on', JSON.stringify(calls));
}
// 5
{
  calls.length = 0;
  const a = app();
  confirm(a, 'inv-sale');
  a.closeReceive('req-abc');
  paid(a, 'cid-in-100', 10000);
  home(a);
  ok(calls.length === 0, '5 an unrelated PAID first takes no tip', JSON.stringify(calls));
  paid(a, 'req-abc', 1000);
  ok(calls.length === 1 && (calls[0] || {}).hash === 'req-abc', '5 and the sale’s PAID after it passes the tip on', JSON.stringify(calls));
}
// 6
{
  calls.length = 0;
  const a = app();
  confirm(a, 'inv-sale');
  a.setState({ screen: 'amount', flow: 'receive' });   // back, with the tip still in state
  paid(a, 'inv-sale', 1000);
  ok(calls.length === 0 && a._tillTipDue === null, '6 back to SET AMOUNT: the tip is gone', JSON.stringify(calls));
}
// 7 (POS-H10) a dollar sale paid in sats that are swapped into dollars: the tip is in dollars, its part of the dollars asked
{
  calls.length = 0;
  const a = app();
  confirm(a, 'inv-sale');
  a.setState((p) => ({ screen: 'paid', stack: p.stack.concat([p.screen]), paidUnit: 'sat', paidAmount: 9876, paidHash: 'inv-sale',
    paidConvert: true, paidAsked: 1000 }));
  const c = calls[0] || {};
  ok(calls.length === 1 && c.unit === 'usd' && c.amount === 500, '7 paid in sats swapped into dollars: the $5 tip is passed on in dollars (POS-H10)', JSON.stringify(calls));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
