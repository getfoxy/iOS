'use strict';
/* lowsa-split-screens.js — Split a Bill's screens, held to the 2026-11-22 red team's low findings (build 3).
 *
 *     node tests/lowsa-split-screens.js
 *
 *   SPL-H11  a bill's invoices carry no description and are asked a moment apart; their watches are jittered
 *   SPL-H2   `invoice` is given no third argument
 *   SPL-M2   the share's NETWORK picker offers no ON-CHAIN
 *   SPL-M3   clearing history keeps the entry an unpaid share is ticked by
 *   SPL-M5   SPLIT A BILL at a mint that issues no sats is refused at once
 *   SPL-M6   the bill's history row has its mint, day and network, and sits on its own mint's list only
 *   SPL-M8   a share paid while its watcher runs ticks the screen at once; an invoice long expired is not watched
 */
const fs = require('fs');
const path = require('path');
const { loadReal, noBooks } = require('./harness');

const ROOT = path.join(__dirname, '..');
const MINT = 'https://m.test';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 50); i++) await new Promise((r) => setTimeout(r, 0)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

global.window = global.window || {};
global.document = global.document || { hidden: false, querySelector: () => null };
global.React = { createRef: () => ({}), Component: class {} };
const SRC = fs.readFileSync(process.env.FOXY_APP_JS || path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
const App = new Function('DCLogic', 'React', SRC + '\n;return Component;')(class { constructor(p) { this.props = p; } }, global.React);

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
  a.toast = (m) => { a.toasts.push(String(m)); };
  a.haptic = () => {}; a.refreshBalance = () => {};
  a.showMelt = () => {}; a.hideMelt = () => {}; a.hideStage = () => {};
  a.boltField = () => ''; a.qrLoadingSrc = () => '';
  a.px = () => 100000;
  return a;
}

(async () => {
  // SPL-H11, SPL-H2
  {
    const calls = [];
    const watched = [];
    const W = {
      rec: null, invoice: function (sats, memo) { calls.push({ sats, memo, n: arguments.length, at: Date.now() }); return Promise.resolve({ hash: 'h' + calls.length, bolt11: 'lnbc' + calls.length, sats, mint: MINT }); },
      watch: (h, fn, o) => { watched.push(o || {}); return () => {}; },
      splitSave: (o) => { W.rec = o; return o; }, splitRecord: () => W.rec, splitPending: () => W.rec, reason: (e) => String(e),
    };
    const a = app(W, { screen: 'spPayer', spIdx: 0, spBill: 'b1', spWays: 3, spAmt: '300', spShares: null, spInvoices: [], spPaid: [] });
    a.loadHistory = () => {};
    a.spInvoiceGapMs = 40;
    a.spMakeInvoices();
    const now = calls.length;
    await wait(120); await settle();
    clearTimeout(a._spResumeT);
    ok(now === 1 && calls.length === 2 && calls[1].at - calls[0].at >= 35, 'SPL-H11: a bill’s invoices are asked a moment apart', JSON.stringify(calls.map((c) => c.at - calls[0].at)));
    ok(calls.every((c) => c.memo === '') && calls.every((c) => c.n === 2), 'SPL-H11/H2: with no description, and no third argument', JSON.stringify(calls));
    ok(W.rec && W.rec.rows[0].label === 'Split 2 of 3', 'SPL-H11: the label stays on the bill’s own record');
    ok(watched.length === 2 && watched.every((o) => o.jitter === true), 'SPL-H11: their watches are jittered', JSON.stringify(watched));
  }

  // SPL-M8
  {
    const watched = {};
    let rec = { id: 'b2', ways: 3, rows: [
      { hash: 'q1', bolt11: 'lnbc1', sats: 100, paid: false, exp: Date.now() + 600000 },
      { hash: 'q2', bolt11: 'lnbc2', sats: 100, paid: false, exp: Date.now() - 2 * 3600000 },
    ] };
    const W = {
      splitRecord: () => rec, splitPending: () => rec, splitMarkPaid: (h) => rec.rows.forEach((r) => { if (r.hash === h) r.paid = true; }),
      watch: (h, fn) => { watched[h] = fn; return () => {}; },
    };
    const a = app(W, { screen: 'spWaiting', spBill: 'b2', spWays: 3, spAmt: '300', spInvoices: ['lnbc1', 'lnbc2'], spPaid: [false, false] });
    a.loadHistory = () => {};
    a.resumeSplitNow(true);
    clearTimeout(a._spResumeT);
    ok(!!watched.q1 && !watched.q2, 'SPL-M8: an invoice that ran out over an hour ago is not watched', Object.keys(watched).join(','));
    watched.q1();
    ok(a.state.spPaid[0] === true, 'SPL-M8: a share its watcher sees paid is ticked on screen at once', JSON.stringify(a.state.spPaid));
  }

  // SPL-M2
  {
    let rows = null;
    const W = { splitRecord: () => null, amountOf: () => 0, qr: () => 'qr', defaultRail: () => 'LIGHTNING' };
    const a = app(W, { screen: 'spPayer', spIdx: 0, spWays: 2, spAmt: '200', spInvoices: ['lnbc1'], spPaid: [] });
    a.ocCan = () => true; a.ocReceiveBlocked = () => false;
    a.chooseFrom = (title, make) => { rows = make(); };
    a.qrLoadingSrc = () => '';
    const v = a.splitVals(a.state, 'spPayer');
    v.spPickNetwork();
    ok(rows && !rows.some((r) => r.label === 'ON-CHAIN'), 'SPL-M2: the share’s NETWORK offers no ON-CHAIN', JSON.stringify(rows && rows.map((r) => r.label)));
  }

  // SPL-M5
  {
    const W = { splitPending: () => null, mintUnits: () => ['usd'], mintHost: () => 'usd.test' };
    const a = app(W, { screen: 'home' });
    a.mintHost = () => 'usd.test';
    const v = a.splitVals(a.state, 'home');
    v.goSplit();
    ok(a.state.screen === 'home' && /does not issue bitcoin/.test(a.toasts.join('|')), 'SPL-M5: SPLIT A BILL at a mint with no sats is refused at once', a.toasts.join('|'));
    const B = { splitPending: () => null, mintUnits: () => ['sat'] };
    const b = app(B, { screen: 'home' });
    b.splitVals(b.state, 'home').goSplit();
    ok(b.state.screen === 'spAmount', 'SPL-M5: and at a sat mint it begins', b.state.screen);
  }

  // SPL-M6
  {
    const yest = Date.now() - 86400000;
    const sp = { id: 'b3', ways: 2, at: yest, mint: 'https://other.test', rows: [{ hash: 'q', sats: 100, paid: false }] };
    const W = {
      connected: true, mintUrl: MINT, canonicalMint: (u) => String(u || '').replace(/\/+$/, ''),
      transactions: () => Promise.resolve([]), splitPending: () => sp, splitRecord: () => sp, splitReconcile: () => Promise.resolve(0),
      book: () => [], tagsFor: () => ({}), mints: () => [MINT], balances: () => [],
    };
    const a = app(W, { screen: 'home' });
    a.spSyncPaid = () => {};
    try { a.loadHistory(); } catch (e) { console.log('loadHistory threw: ' + e.message); }
    await settle(100);
    const all = [].concat(...(a.state.historyAll || a.state.histAll || []).map((g) => g.items || []));
    const mine = [].concat(...(a.state.history || []).map((g) => g.items || []));
    const row = all.filter((t) => t.hash === 'split-pending')[0] || null;
    const groups = (a.state.historyAll || a.state.histAll || []).map((g) => g.label + ':' + (g.items || []).map((t) => t.hash).join('+'));
    ok(row && row.mint === sp.mint && row.atMs === yest && row.net === 'ln', 'SPL-M6: the bill’s row has its mint, its day and its network', JSON.stringify(row));
    ok(!mine.some((t) => t.hash === 'split-pending'), 'SPL-M6: and is not on another mint’s own list', JSON.stringify(mine.map((t) => t.hash)));
    ok(groups.some((g) => /^YESTERDAY:.*split-pending/.test(g)), 'SPL-M6: filed under the day it was made', JSON.stringify(groups));
  }

  // SPL-M3 (the wallet)
  {
    const ctx = loadReal({});
    noBooks(ctx, 'entries written straight into the history');
    const W = ctx.W;
    ctx.storage.setItem('foxy.cashu.log', JSON.stringify([
      { dir: 'in', sats: 100, settled: true, state: 'success', hash: 'q-share', mint: MINT, at: 1 },
      { dir: 'in', sats: 50, settled: true, state: 'success', hash: 'card-x', mint: MINT, at: 2 },
      { dir: 'in', sats: 70, settled: true, state: 'success', hash: 'other', mint: MINT, at: 3 },
    ]));
    ctx.storage.setItem('foxy.split.pending', JSON.stringify({ id: 'b4', ways: 3, mint: MINT, rows: [
      { hash: 'q-share', sats: 100, paid: false }, { hash: 'q-two', sats: 50, paid: false, card: 'card-x' }] }));
    const after = W._historyAfterClear();
    const hashes = after.log.map((e) => e.hash);
    ok(hashes.indexOf('q-share') >= 0 && hashes.indexOf('card-x') >= 0 && hashes.indexOf('other') < 0,
      'SPL-M3: clearing history keeps the entries an unpaid share is ticked by, and only those', JSON.stringify(hashes));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
