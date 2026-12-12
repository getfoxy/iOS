'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* paid-once-page.js — outside audit #2 NEW-H4: a receive screen's PAID said once, whichever of the history pass and the
 * invoice's watch comes first (Build 34).
 *
 *     node tests/paid-once-page.js
 *
 * The wake collects a paid invoice while Foxy is away; at the return the history pass finds its row (RECEIVED, `announcePayment`)
 * while the receive screen's watch is still on it, and the watch then says PAID too. Cases, each on the real page:
 *   1  history first, then the watch: one haptic, `paid` never pushed onto the stack over itself, noteReceived once
 *   2  the watch first, then the history pass: one haptic, the history pass says nothing
 *   3  history, DISMISS, then the watch: home, nothing said again
 *   4  a row still unsettled marks its hash seen without saying it: the watch still says PAID (the guard is not `_seenTx`)
 *   5  a dollar invoice (`usdInvoiceUp`), history first: the same, once
 *   6  (review R1, R1b) noteReceived exactly once in every order; another receive raised first, the watched one in its bulk
 *      RECEIVED: the watch adds no haptic and rewrites nothing
 *
 * What it runs, by name: openReceiveNow's and usdInvoiceUp's onPaid, paidAlreadyUp, txIsNew, announcePayment, loadHistory, paidDismiss
 * (build/app/12-receive.js, 16-history-lists.js). The real page, rendered in jsdom as tests/confirm-screens.js renders it,
 * against a stand-in wallet. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const eq = (got, want, name) => ok(JSON.stringify(got) === JSON.stringify(want), name,
  'got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want));

// ---- the page, as render-snapshots.js builds it -------------------------------------------------
const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'page.json'), 'utf8'));
const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'manifest.json'), 'utf8'));
const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
const RENDERER = fs.readFileSync(path.join(ROOT, 'build', 'foxy-render.js'), 'utf8');
const unpack = (uuid) => fs.readFileSync(path.join(ROOT, assets.find((a) => a.uuid === uuid).file), 'utf8');
const REACT = unpack('8d4aa6b2-16cb-4c42-a6f2-d85feb8c0047');
const REACT_DOM = unpack('93c76fbd-259d-463c-a60d-5ed97ad7e690');
const open = shell.open.replace(/data-props="([^"]*)"/, (m, v) => {
  const props = JSON.parse(v.replace(/&quot;/g, '"'));
  props.startStatic = { default: true };
  return 'data-props="' + JSON.stringify(props).replace(/"/g, '&quot;') + '"';
});
const page = markup
  .replace(/<script src="64b433ba-[^"]*"><\/script>/, '')
  .replace(shell.marker, () => open + app + '</script>');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function mount() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', (...a) => errors.push(a.map(String).join(' ').slice(0, 300)));
  vc.on('jsdomError', (e) => errors.push('jsdom: ' + String(e && e.message).slice(0, 300)));
  const dom = new JSDOM(page, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://foxy.test/index.html', virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.IntersectionObserver = w.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.scrollTo = () => {};
  const run = (text) => { const s = w.document.createElement('script'); s.textContent = text; w.document.head.appendChild(s); };
  run('(function(){var n=Number.prototype.toLocaleString;Number.prototype.toLocaleString=function(l,o){return n.call(this,l===undefined?"en-US":l,o);};})();');
  run(REACT);
  run(REACT_DOM);
  const dc = w.document.querySelector('script[type="text/x-dc"]');
  run('window.__foxyComponentFactory = function (DCLogic, StreamableLogic, React) {\n' + dc.textContent
    + '\n;return (typeof Component!=="undefined"&&Component)||undefined;\n};');
  run('(function(){var f=window.__foxyComponentFactory;window.__foxyComponentFactory=function(a,b,R){'
    + 'var C=f(a,b,R);return class extends C{constructor(p){super(p);window.__logic=this;}};};})();');
  run(RENDERER);
  return { dom, w, errors };
}


const MINT = 'https://forge.example.com';
const AWAY = 'https://mint.minibits.cash/Bitcoin';
const PRICE = 80000;
const INV = 'lnbc61120n1pexampleinvoicexeh50';

function wallet(o) {
  const opt = Object.assign({ sat: 50000, units: ['sat'], awayUnits: ['sat'], awaySat: 9000, inFee: 0, short: false }, o || {});
  const told = [];
  const W = {
    connected: true, mintUrl: MINT,
    mintHost: () => 'forge.example.com', mints: () => [MINT, AWAY],
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    classify: () => 'invoice',
    amountOf: (inv) => (/^lnbc/.test(String(inv)) ? 6112 : null),
    tagsFor: () => ({}), tag() {}, backedUp: () => true, pinIsSet: () => false,
    reason: (e) => String((e && e.message) || e),
    formatAmount: (a, u) => (u === 'usd' ? '$' + (a / 100).toFixed(2) : a + ' ' + u),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: opt.sat, mint: MINT }, { unit: 'sat', amount: opt.awaySat, mint: AWAY }],
    balanceAt: (url) => (String(url || '').indexOf('minibits') >= 0 ? opt.awaySat : opt.sat), balanceSats: () => Promise.resolve(opt.sat),
    rate: () => Promise.resolve(PRICE), agreedRate: () => Promise.resolve(PRICE),
    transactions: () => Promise.resolve([]), book: () => [], remember() {}, listen: () => () => {},
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: (url) => (String(url || MINT).indexOf('minibits') >= 0 ? opt.awayUnits.slice() : opt.units.slice()),
    twoUnits: () => false,
    walletChoice: () => ({ hold: '', recv: '', send: '' }),
    balanceOf: () => opt.sat, heldIn: () => 0, recoveringIn: () => 0,
    // `inFee`: the mint's fee on the pieces a melt spends, which `pay` refuses on and the quote's fee alone does not say
    payNeed: (amount, reserve) => ({ ok: true, need: amount + reserve + opt.inFee, have: opt.sat, fee: reserve + opt.inFee, unit: 'sat', why: '' }),
    sendShortfall: (want) => ({ need: want + 2, fee: 2, have: opt.short ? want : opt.sat, short: !!opt.short, unit: 'sat',
      why: opt.short ? 'Your balance isn\u2019t enough.' : '' }),
    tapQuote: (j) => { told.push(String(j)); return Promise.resolve(); },
    told: told,
    quoteFee: () => new Promise(() => {}),
    watch: () => () => {},
    lastToken: () => ({}), clearLastToken() {}, pendingMelts: () => [], splitPending: () => null,
  };
  return W;
}


const tick = () => wait(15);
async function settle() { for (let i = 0; i < 10; i++) await tick(); }
(async () => {
  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('no mount ' + errors.join(' | ')); process.exit(1); }
  const initial = Object.assign({}, A.state);
  A.toast = () => {};
  const HASH = 'q' + 'a'.repeat(40);
  for (const order of ['history-first', 'watch-first', 'history-dismiss-watch', 'unsettled-then-watch', 'usd-history-first', 'bulk-other-first']) {
    const W = wallet();
    let rows = [];
    let watchCb = null;
    W.transactions = () => Promise.resolve(rows.slice());
    W.invoice = () => Promise.resolve({ bolt11: 'lnbc9u1pfake', hash: HASH, expiresIn: 600 });
    W.watch = (h, cb) => { watchCb = cb; return () => {}; };
    W.allTags = () => ({}); W.historyStamp = () => 1; W.whenHome = () => Promise.resolve(); W.awayClaiming = () => false;
    W.notify = () => {}; W.myAddress = () => 'x'; W.defaultRail = () => 'LIGHTNING';
    w.FoxyWallet = W;
    const patch = {};
    for (const k of Object.keys(A.state)) if (!(k in initial)) patch[k] = undefined;
    A._seenTx = {}; A._seenSeeded = false; A._seededFor = undefined; A._paidQueue = []; A._hushUntil = 0; A._quiet = false; A._paidOpenAt = 0;
    A.setState(Object.assign(patch, initial, { walletLive: true, balSats: 50000, livePrice: PRICE, satUsd: PRICE / 1e8,
      screen: 'amount', stack: ['home'], amount: '900', unit: 'SATS' }));
    await settle();
    A.loadHistory(); await settle();             // the first load seeds quietly
    let notes = 0, haptics = 0;
    const nr = A.noteReceived.bind(A); A.noteReceived = () => { notes++; return nr(); };
    A.haptic = () => { haptics++; };
    A.setState((p) => ({ screen: 'confirm', stack: p.stack.concat(['amount']), network: 'LIGHTNING', flow: 'receive' })); await settle();
    if (order === 'usd-history-first') {
      // a dollar invoice on screen (`usdInvoiceUp`), watched the same way
      A._invoiceRun = (A._invoiceRun || 0) + 1;
      A.usdInvoiceUp({ hash: HASH, expiresIn: 60, amount: 500 }, A._invoiceRun);
      A.setState({ invoiceHash: HASH });
    } else A.openReceiveNow();
    await settle();
    const s0 = { screen: A.state.screen, stack: A.state.stack.slice(), watching: !!watchCb, invoiceHash: A.state.invoiceHash };
    // the wake's row, now settled in the store: what the sweep's onSwept -> loadHistory reads
    rows = [{ hash: HASH, dir: 'in', sats: 900, amount: 900, unit: 'sat', settled: true, state: 'success', at: Date.now(), date: new Date().toISOString(), mint: MINT }];
    // (review R1b) another receive raised first, the watched one joining its bulk RECEIVED
    if (order === 'bulk-other-first') rows = rows.concat([{ hash: 'q' + 'b'.repeat(40), dir: 'in', sats: 333, amount: 333, unit: 'sat', settled: true, state: 'success', at: Date.now() - 5000, date: new Date(Date.now() - 5000).toISOString(), mint: MINT }]);
    const steps = [];
    const histPass = async () => { A.loadHistory(); await settle(); await wait(300); await settle(); steps.push({ by: 'history', screen: A.state.screen, stack: A.state.stack.slice(), notes, haptics }); };
    const watchSays = async () => { watchCb({ amount: 900, unit: 'sat', sats: 900 }); await settle(); steps.push({ by: 'watch', screen: A.state.screen, stack: A.state.stack.slice(), notes, haptics,
      paidAmount: A.state.paidAmount, bulk: (A.state.paidBulk || []).length }); };
    if (order === 'unsettled-then-watch') {
      const settledRows = rows; rows = [Object.assign({}, settledRows[0], { settled: false, state: 'pending' })];
      await histPass(); rows = settledRows; await watchSays();
    } else if (order === 'history-first' || order === 'usd-history-first' || order === 'bulk-other-first') { await histPass(); await watchSays(); }
    else if (order === 'watch-first') { await watchSays(); await histPass(); }
    else { await histPass(); A.paidDismiss(); await wait(700); await settle(); steps.push({ by: 'dismiss', screen: A.state.screen, stack: A.state.stack.slice() }); await wait(2100); await watchSays(); }
    const returnTo = A._returnTo ? A._returnTo.screen : null;
    A.paidDismiss(); await wait(700); await settle();
    const afterDismiss = { screen: A.state.screen, stack: A.state.stack.slice() };
    await wait(2500); await settle();
    const later = { screen: A.state.screen, stack: A.state.stack.slice(), queue: (A._paidQueue || []).length };
    const last = steps[steps.length - 1];
    ok(s0.screen === 'confirm' && s0.watching && s0.invoiceHash === HASH, order + ': the receive code is up and watched', JSON.stringify(s0));
    if (order !== 'history-dismiss-watch') {
      // (a bulk RECEIVED buzzes once for each of its receives: the watch adds none)
      const wantHaptics = order === 'bulk-other-first' ? steps[0].haptics : 1;
      ok(last.screen === 'paid' && last.haptics === wantHaptics, order + ': PAID once, no haptic of the watch\'s own after the first', JSON.stringify(steps));
      ok(last.stack.filter((x) => x === 'paid').length === 0, order + ': paid never pushed onto the stack over itself', JSON.stringify(last.stack));
      // (review R1) exactly once, whichever says PAID first: the backup prompt and everReceived follow it
      ok(last.notes === 1, order + ': noteReceived exactly once', JSON.stringify(steps));
      if (order === 'bulk-other-first') ok(last.bulk >= 2 && String(last.paidAmount) !== '900',
        order + ': the bulk RECEIVED is left as it was', JSON.stringify(last));
    } else {
      ok(steps[1].screen === 'home' && last.screen === 'home' && last.haptics === steps[0].haptics, order + ': after DISMISS the watch says nothing', JSON.stringify(steps));
    }
    ok(afterDismiss.screen === 'home' && later.screen === 'home', order + ': DISMISS goes home and stays', JSON.stringify({ afterDismiss, later }));
    A.noteReceived = nr;
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  the suite threw: ' + (e && e.stack)); process.exit(1); });
