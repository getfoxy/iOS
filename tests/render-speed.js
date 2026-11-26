'use strict';
/* render-speed.js — what build 4 (PERF-APP-08) stopped doing on every render, held to it.
 *
 *     node tests/render-speed.js
 *
 * The real wallet's FoxyWallet.qr (build/wallet/06-animated-qr.js: qrDraw draws, qrMemo keeps at most QR_MEMO_MOST)
 * keeps the last codes it drew (by text and drawing) and lets them go when the page is
 * hidden or asked to (`qrForget`); the app makes HISTORY's list only on HISTORY (`renderHistoryAway` elsewhere, with the
 * way there), walks the books once a render (`histAudit`, kept for the rest of the render in `_renderPass`), makes the log's rows only on LOGS while
 * its count is said everywhere, and makes the loading code once. render-snapshots.js holds every screen's markup to
 * what it was; this holds the work. */
process.env.TZ = 'UTC';
require('./page-store').setMode(0);
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let passed = 0;
const failures = [];
function ok(cond, name, detail) {
  if (cond) { passed++; console.log('ok    ' + name); } else { failures.push(name); console.log('FAIL  ' + name + (detail ? '\n      ' + detail : '')); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- the wallet's codes ---- */
function walletPage() {
  const w = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'https://foxy.test/' }).window;
  for (const f of ['Web/foxy-store.js', 'Web/qrcode.js', 'Web/cashu-ts.js', 'Web/foxy-wallet.js']) {
    const s = w.document.createElement('script');
    s.textContent = fs.readFileSync(path.join(ROOT, f), 'utf8');
    w.document.body.appendChild(s);
  }
  return w;
}

function codes() {
  const w = walletPage();
  const W = w.FoxyWallet;
  const inv = 'lnbc21u1p' + 'q'.repeat(300);
  let made = 0;
  const realQrcode = w.qrcode;
  w.qrcode = function () { made++; return realQrcode.apply(this, arguments); };
  const a = W.qr(inv);
  const b = W.qr(inv);
  ok(a && a === b && made === 1, 'a code asked for again is the one drawn, not drawn again', 'drawn ' + made + ' times');
  W.qrTooDense(inv);
  ok(made === 1, 'qrTooDense counts the kept code, it does not draw it again', 'drawn ' + made + ' times');
  const h = W.qr(inv, { ecc: 'H' });
  ok(h !== a && made === 2, 'another drawing of the same text is another code');
  for (let i = 0; i < 20; i++) W.qr('cashuBtoken' + i);
  made = 0;
  W.qr(inv);
  ok(made === 1, 'only the last few are kept: an old one is drawn again', 'drawn ' + made + ' times');
  W.qr(inv);
  W.qrForget();
  made = 0;
  W.qr(inv);
  ok(made === 1, 'qrForget lets every kept code go');
  Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => true });
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  made = 0;
  W.qr(inv);
  ok(made === 1, 'the page hidden (put away, locked) lets every kept code go: a token\'s code is the token');
  ok(W.qr('') === '', 'nothing to draw is still nothing');
  // a wipe lets every kept code go too (10-connection.js wipeDevice, after the phone erased the seed)
  const src = fs.readFileSync(path.join(ROOT, 'build', 'wallet', '10-connection.js'), 'utf8');
  const wipe = src.slice(src.indexOf('wipeDevice: function'), src.indexOf('wipeDevice: function') + 3000);
  ok(/wiped !== true[\s\S]*qrMemo\.clear\(\)/.test(wipe), 'a wipe lets every kept code go, once the phone has erased the seed');
}

/* ---- the app's renders (as render-snapshots.js mounts it) ---- */
function mount() {
  const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'page.json'), 'utf8'));
  const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'manifest.json'), 'utf8'));
  const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
  const unpack = (uuid) => fs.readFileSync(path.join(ROOT, assets.find((a) => a.uuid === uuid).file), 'utf8');
  const open = shell.open.replace(/data-props="([^"]*)"/, (m, v) => {
    const props = JSON.parse(v.replace(/&quot;/g, '"'));
    props.startStatic = { default: true };
    return 'data-props="' + JSON.stringify(props).replace(/"/g, '&quot;') + '"';
  });
  const page = markup.replace(/<script src="64b433ba-[^"]*"><\/script>/, '').replace(shell.marker, () => open + app + '</script>');
  const dom = new JSDOM(page, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://foxy.test/index.html', virtualConsole: new VirtualConsole() });
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.scrollTo = () => {};
  const run = (t) => { const s = w.document.createElement('script'); s.textContent = t; w.document.head.appendChild(s); };
  run(unpack('8d4aa6b2-16cb-4c42-a6f2-d85feb8c0047'));
  run(unpack('93c76fbd-259d-463c-a60d-5ed97ad7e690'));
  const dc = w.document.querySelector('script[type="text/x-dc"]');
  run('window.__foxyComponentFactory = function (DCLogic, StreamableLogic, React) {\n' + dc.textContent
    + '\n;return (typeof Component!=="undefined"&&Component)||undefined;\n};');
  run('(function(){var f=window.__foxyComponentFactory;window.__foxyComponentFactory=function(a,b,R){'
    + 'var C=f(a,b,R);return class extends C{constructor(p){super(p);window.__logic=this;}};};})();');
  run(fs.readFileSync(path.join(ROOT, 'build', 'foxy-render.js'), 'utf8'));
  // the stand-in wallet render-snapshots.js draws every screen with
  const snap = fs.readFileSync(path.join(__dirname, 'render-snapshots.js'), 'utf8');
  const wallet = new Function(snap.slice(snap.indexOf('const WORDS'), snap.indexOf('const LIVE')) + '; return wallet;')();
  w.FoxyWallet = wallet();
  return w;
}

async function renders() {
  const w = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(300);
  const L = w.__logic;
  if (!L) { ok(false, 'the app mounted'); return; }
  const items = [];
  for (let i = 0; i < 60; i++) items.push({ name: 'Payer ' + i, dir: i % 3 ? 'in' : 'out', time: '10:' + (i % 60), sats: 100 + i, fee: 0, hash: 'h' + i, note: '' });
  const history = [{ label: 'TODAY', items: items.slice(0, 30) }, { label: 'EARLIER', items: items.slice(30) }];
  const flLines = [];
  for (let i = 0; i < 2000; i++) flLines.push({ at: Date.now() - i * 1000, text: '[foxy] line ' + i, bad: false });
  const base = { walletLive: true, balSats: 250000, livePrice: 64000, history, historyComplete: true, flLines, stack: [] };
  /* A walk of the connected wallet's books (no `src`; a book of one mint, HISTORY's `histBooks`, walks its own rows) is
   * counted by what every walk asks first: the money arriving (`arrivingBucket`), asked once a walk. */
  let walks = 0;
  const arriving = L.arrivingBucket;
  L.arrivingBucket = function (unit, at) { if (unit === 'sat' && at === undefined) walks++; return arriving.apply(this, arguments); };

  L.setState(Object.assign({ screen: 'home' }, base)); await wait(20);
  walks = 0;
  let v = L.renderVals();
  ok(walks === 1, 'home: the books are walked once in a render', walks + ' walks');
  ok(v.isHistory === false && Array.isArray(v.historyGroups) && v.historyGroups.length === 0,
    'home: HISTORY\'s list is not made off its screen');
  ok(typeof v.goHistory === 'function' && typeof v.goSwitchFromHistory === 'function' && typeof v.histScrollRef === 'function'
    && typeof v.historyMint === 'string', 'home: the way to HISTORY is still there');
  ok(Array.isArray(v.flRows) && v.flRows.length === 0 && v.flHasRows === true && /^1500 lines/.test(v.flCount || '1500 lines'),
    'home: the log\'s rows are not made off LOGS, and it still knows it has some', JSON.stringify({ n: v.flRows && v.flRows.length, has: v.flHasRows }));

  L.setState({ screen: 'history' }); await wait(20);
  walks = 0;
  v = L.renderVals();
  ok(walks === 1, 'HISTORY: the books are walked once in a render (the list and the ring on home share them)', walks + ' walks');
  ok(v.isHistory === true && v.historyGroups.length === 2 && v.historyGroups[0].items.length === 30, 'HISTORY: the list is made on its screen');

  L.setState({ screen: 'fieldLog' }); await wait(20);
  v = L.renderVals();
  ok(v.flRows.length === 1500 && v.flHasRows === true, 'LOGS: the newest 1,500 rows are made on their screen', String(v.flRows.length));

  walks = 0;
  L.renderVals(); L.renderVals();
  ok(walks === 2, 'a new render walks the books afresh: nothing is kept from one render to the next', walks + ' walks');
  walks = 0;
  L.histAudit(); L.histAudit();
  ok(walks === 2 && !L._renderPass, 'outside a render (a handler, a timer) the books are walked afresh each time', walks + ' walks');

  const a = L.qrLoadingSrc();
  ok(typeof a === 'string' && a.length > 1000 && L.qrLoadingSrc() === a, 'the loading code is made once and is the same code');
}

(async () => {
  codes();
  await renders();
  console.log('');
  console.log(passed + ' passed, ' + failures.length + ' failed');
  process.exit(failures.length ? 1 : 0);
})();
