'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* qr-pay-ui.js — paying a Foxy Card's printed code, as a person sees it (build/app/26z1-qr-pay.js, 12-receive.js `acceptTarget`).
 *
 *     node tests/qr-pay-ui.js
 *
 * The scan of a card's code opens SET AMOUNT for it ("How much to send to this Foxy Card?"); NEXT, the confirmation with the fee, the
 * card and SEND TO THIS FOXY CARD, which pays it by `qrPay` in the keypad's balance; a junk or altered code is refused where it was
 * scanned; offline, nothing opens; from a card's own SEND it is said no to; at another mint, the crossing's confirmation comes first and
 * dollars are refused. Mounted as render-snapshots.js mounts the app, on a stand-in wallet (the real one's `classify` and `qrPayRead`). */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { loadReal } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 120000).unref();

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
const PRICE = 80000;
const REAL = loadReal().W;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32 = (hex) => { const b = Buffer.from(hex, 'hex'); let bits = 0, val = 0, out = ''; for (const x of b) { val = (val << 8) | x; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; };
// x of 2·G and 3·G: two keys with points
const X2 = 'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
const X3 = 'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9';
const CODE = MINT + '/c#' + b32('33' + X2 + X3);
const ELSEWHERE = 'https://other.example.com/c#' + b32('33' + X2 + X3);

function stubWallet() {
  const calls = { pays: [], quotes: [], crossings: [] };
  const W = {
    connected: true, mintUrl: MINT,
    mintHost() { return String(W.mintUrl).replace(/^https?:\/\//, ''); },
    mints: () => [MINT],
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    classify: (t) => REAL.classify(t),
    tagsFor: () => ({}), tag() {}, backedUp: () => true,
    pinIsSet: () => false, faceLock: () => false, screenLocked: () => false, secureChoice: () => 'none',
    reason: (e) => String((e && e.message) || e),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 50000, mint: MINT }],
    balanceAt: (m) => (String(m || '').replace(/\/+$/, '') === MINT ? 50000 : 0), balanceSats: () => Promise.resolve(50000), balanceOf: (u) => (u === 'usd' ? 0 : 50000),
    rate: () => Promise.resolve(PRICE), agreedRate: () => Promise.resolve(PRICE),
    transactions: () => Promise.resolve([]),
    book: () => [], remember() {},
    listen() { return () => {}; },
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: () => ['sat'], twoUnits: () => false, walletChoice: () => ({ hold: '' }), heldIn: () => 0, recoveringIn: () => 0,
    watch: () => () => {}, warm: () => Promise.resolve(true), defaultRail: () => 'LIGHTNING',
    lastToken: () => ({}), clearLastToken() {}, pendingMelts: () => [], splitPending: () => null,
    stopPreview() {}, notify() {},
    // ---- paying a card's printed code (build/wallet/21j-qr-claim.js) ----
    qrPayRead: (t) => REAL.qrPayRead(t),
    qrPayQuote(t, amount, unit) {
      calls.quotes.push([t, amount, unit]);
      const r = REAL.qrPayRead(t);
      const here = r && r.mint === String(W.mintUrl);
      return { total: amount + (here ? 1 : 0), pieces: [], reserve: here ? 1 : 0, fee: here ? 2 : 0, short: false, why: '', here, mint: r.mint, unit, amount };
    },
    qrPay(t, amount, opts) { calls.pays.push({ t, amount, opts }); return Promise.resolve({ id: 'q1', hash: 'token-q1', amount, unit: opts.unit, posted: 4 }); },
    transferQuote(from, sats, o) { calls.crossings.push([from, sats, o && o.to]); return new Promise(() => {}); },
  };
  W.calls = calls;
  return W;
}
async function settle() { for (let i = 0; i < 8; i++) await wait(15); }

(async () => {
  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}
  const initial = Object.assign({}, A.state);
  let toasts = [];
  A.toast = (m) => { toasts.push(String(m)); };
  const V = () => A.renderVals();
  const fresh = async (W, state) => {
    w.FoxyWallet = W;
    toasts = [];
    A.setState(Object.assign({}, initial, { walletLive: true, balSats: 50000, balUsdCents: null, livePrice: PRICE,
      satUsd: PRICE / 1e8, screen: 'home', stack: [], open0: false, menuSettingsOpen: false, till: null, history: [], menuReturn: null }, state || {}));
    await settle();
  };

  {
    const W = stubWallet();
    await fresh(W);
    const warms = [];
    const warm0 = W.warm;
    W.warm = (m, o) => { warms.push(o || null); return Promise.resolve(true); };
    ok(A.acceptTarget(CODE) === true && A.state.screen === 'amount' && A.state.flow === 'send' && A.state.recipientKind === 'qrcard',
      '1  the scan of a card’s code opens SET AMOUNT for it', JSON.stringify([A.state.screen, A.state.recipientKind]));
    ok(warms.some((o) => o && o.hold === true), '1b and the road to the mint warmed with a spare held (the deposit’s swap is raced from it)', JSON.stringify(warms));
    W.warm = warm0;
    await settle();
    ok(V().amountSubtitle === 'How much to send to this Foxy Card?', '2  asking how much to send to this Foxy Card', V().amountSubtitle);
    A.setState({ amount: '300', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    ok(A.state.screen === 'qrpConfirm' && A.state.qrpAmount === 300 && A.state.qrpUnit === 'sat', '3  NEXT: the confirmation, 300 sats', JSON.stringify([A.state.screen, A.state.qrpAmount, A.state.qrpUnit]));
    const spec = A.confirmSpec();
    ok(spec.cta === 'SEND TO THIS FOXY CARD' && spec.rows.some((r) => r.label === 'TO' && r.value === 'FOXY CARD'), '4  SEND TO THIS FOXY CARD, to the Foxy Card', JSON.stringify([spec.cta, spec.rows.map((r) => r.label + ' ' + r.value)]));
    ok(/two weeks/.test(String(spec.subtitle)), '5  and once, what happens if it is not picked up', spec.subtitle);
    spec.go();
    await settle();
    ok(W.calls.pays.length === 1 && W.calls.pays[0].amount === 300 && W.calls.pays[0].opts.unit === 'sat' && W.calls.pays[0].t === CODE, '6  SEND pays the card 300 sats by qrPay', JSON.stringify(W.calls.pays));
    ok(!A.state.qrpBusy && !errors.length, '7  and the screen is no longer busy, nothing thrown', errors.join(' | '));
  }
  {
    const W = stubWallet();
    await fresh(W);
    const bad = [CODE.slice(0, -1), CODE.replace('#', '#R'), CODE.replace('https://', 'http://'), MINT + '/c#' + b32('34' + X2 + X3)];
    const went = bad.filter((t) => { toasts = []; return A.acceptTarget(t) || A.state.screen !== 'home'; });
    ok(!went.length && W.calls.pays.length === 0, '8  an altered code: nothing opens, nothing is paid', went.join(' '));
  }
  {
    const W = stubWallet();
    W.privacy = () => ({ tor: 'connecting', progress: 0, everUp: false, unprotected: false, offline: true, network: 'none', orbot: 'none', vpn: false });
    await fresh(W);
    let said = '';
    const no = A.offlineNo; A.offlineNo = (what) => { said = what; };
    const was = A.offlineNow; A.offlineNow = () => true;
    A.acceptTarget(CODE);
    A.offlineNo = no; A.offlineNow = was;
    ok(said === 'Paying a Foxy Card' && A.state.screen === 'home', '9  offline: said so, nothing opens', said);
  }
  {
    const W = stubWallet();
    await fresh(W);
    const was = A.fcOutMode; A.fcOutMode = () => true;
    const r = A.acceptTarget(CODE);
    A.fcOutMode = was;
    ok(r === false && A.state.screen === 'home' && toasts.some((t) => /Foxy Card’s code/.test(t)), '10 from a card’s own SEND: said no to', toasts.join(' | '));
  }
  {
    const W = stubWallet();
    await fresh(W);
    A.acceptTarget(ELSEWHERE);
    A.setState({ amount: '500', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    let crossCard = null;
    const was = A.crossMintCard; A.crossMintCard = (plan, theirs, mine) => { crossCard = [theirs, mine]; return Promise.resolve(false); };
    A.confirmSpec().go();
    await settle();
    A.crossMintCard = was;
    ok(W.calls.crossings.length === 1 && W.calls.crossings[0][2] === 'https://other.example.com' && crossCard && crossCard[0] === 'https://other.example.com' && W.calls.pays.length === 0,
      '11 another mint: the crossing is quoted and its confirmation comes first; declined, nothing is paid', JSON.stringify([W.calls.crossings, crossCard]));
    A.setState({ screen: 'qrpConfirm', qrpUnit: 'usd', qrpAmount: 500 });
    await settle();
    ok(A.confirmSpec().cta === 'NOT ENOUGH' && /Send it sats/.test(A.confirmSpec().warn), '12 dollars do not cross: said on the confirmation', A.confirmSpec().warn);
  }
  /* ---- the card's mint (review of qr/app-pay, finding 9): named by its host, a mint never used said so, asked before any money
   * crosses, and a crossing made once for a payment ---- */
  {
    const W = stubWallet();
    W.mintUsedBefore = (m) => String(m).replace(/\/+$/, '') === MINT;
    await fresh(W);
    A.acceptTarget(ELSEWHERE);
    A.setState({ amount: '500', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    const spec = A.confirmSpec();
    ok(/OTHER\.EXAMPLE\.COM/.test(String(spec.from && spec.from.word)) && spec.warn === 'You have never used this mint.',
      '13 the card’s mint by its host, and a mint this phone never used said so', JSON.stringify([spec.from && spec.from.word, spec.warn]));
    A.acceptTarget(CODE);
    A.setState({ amount: '300', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    ok(!A.confirmSpec().warn, '14 and nothing said of a mint it has used', A.confirmSpec().warn);
  }
  {
    const W = stubWallet();
    let asked = 0;
    W.qrPayMintCheck = () => { asked += 1; return Promise.reject(new Error('This card can’t hold that.')); };
    await fresh(W);
    A.acceptTarget(ELSEWHERE);
    A.setState({ amount: '500', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    let card = false;
    const was = A.crossMintCard; A.crossMintCard = () => { card = true; return Promise.resolve(true); };
    A.confirmSpec().go();
    await settle();
    A.crossMintCard = was;
    ok(asked === 1 && !card && W.calls.crossings.length === 0 && W.calls.pays.length === 0 && /can’t hold/.test(A.state.qrpErr),
      '15 a mint that cannot hold a card’s money (no locks, no keyset of the unit): refused before anything crosses', JSON.stringify([asked, card, W.calls.crossings.length, A.state.qrpErr]));
  }
  {
    const W = stubWallet();
    W.qrPayMintCheck = () => Promise.resolve({ used: false });
    const connects = [];
    W.connect = (to) => { connects.push(to); W.mintUrl = String(to).replace(/\/+$/, ''); return Promise.resolve(); };
    let payTries = 0;
    W.qrPay = (t, amount, opts) => { payTries += 1; W.calls.pays.push({ t, amount, opts }); return payTries === 1 ? Promise.reject(new Error('The mint did not answer.')) : Promise.resolve({ id: 'q1', hash: 'token-q1', amount, unit: opts.unit, posted: 4 }); };
    W.transferQuote = (from, sats, o) => { W.calls.crossings.push([from, sats, o && o.to]); return Promise.resolve({ net: sats, feeSats: 1 }); };
    await fresh(W);
    A.acceptTarget(ELSEWHERE);
    A.setState({ amount: '500', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    const cm = A.crossMintCard, mv = A.crossMove, home = A.crossComeHome;
    A.crossMintCard = () => Promise.resolve(true);
    let moves = 0;
    A.crossMove = (plan, theirs, mine) => { moves += 1; W.mintUrl = theirs; A._crossCameFrom = mine; return Promise.resolve(); };
    A.crossComeHome = () => { W.mintUrl = MINT; A._crossCameFrom = null; };
    A.confirmSpec().go();
    await settle();
    const err = A.state.qrpErr;
    const again = A.confirmSpec();
    again.go();
    await settle();
    A.crossMintCard = cm; A.crossMove = mv; A.crossComeHome = home;
    ok(err && again.cta === 'TRY AGAIN' && moves === 1 && W.calls.crossings.length === 1 && payTries === 2 && connects.includes('https://other.example.com') && !A.state.qrpErr,
      '16 crossed, then the payment failed: TRY AGAIN pays from what crossed, and never crosses a second time', JSON.stringify([err, again.cta, moves, W.calls.crossings.length, payTries, connects, A.state.qrpErr]));
  }
  {
    // 16b (outside review of Build 31, H6 and H6b): SEND tapped twice while the card's mint is checked asks it once and crosses once,
    // and the crossing is for what the check says must land there (`need`, by that mint's fee), not this phone's figure
    const W = stubWallet();
    let asked = 0, answer = null;
    W.qrPayMintCheck = (t, u, amount) => { asked += 1; return new Promise((res) => { answer = () => res({ used: true, need: amount + 777 }); }); };
    W.connect = (to) => { W.mintUrl = String(to).replace(/\/+$/, ''); return Promise.resolve(); };
    W.qrPay = (t, amount, opts) => { W.calls.pays.push({ t, amount, opts }); return Promise.resolve({ id: 'q1', hash: 'token-q1', amount, unit: opts.unit, posted: 4 }); };
    W.transferQuote = (from, sats, o) => { W.calls.crossings.push([from, sats, o && o.to]); return Promise.resolve({ net: sats, feeSats: 1 }); };
    await fresh(W);
    A.acceptTarget(ELSEWHERE);
    A.setState({ amount: '500', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    const cm = A.crossMintCard, mv = A.crossMove, home = A.crossComeHome;
    let sheets = 0;
    A.crossMintCard = () => { sheets += 1; return Promise.resolve(true); };
    A.crossMove = (plan, theirs, mine) => { W.mintUrl = theirs; A._crossCameFrom = mine; return Promise.resolve(); };
    A.crossComeHome = () => { W.mintUrl = MINT; A._crossCameFrom = null; };
    const spec = A.confirmSpec();
    spec.go(); spec.go(); A.qrpSend();
    await settle();
    spec.go();
    if (answer) answer();
    await settle();
    A.crossMintCard = cm; A.crossMove = mv; A.crossComeHome = home;
    ok(asked === 1 && sheets === 1 && W.calls.crossings.length === 1 && W.calls.pays.length === 1, '16b SEND tapped three times during the mint check: asked once, one fee sheet, one crossing, one payment',
      JSON.stringify([asked, sheets, W.calls.crossings.length, W.calls.pays.length]));
    ok(W.calls.crossings.length === 1 && W.calls.crossings[0][1] === 500 + 777, '16b and it crosses what the card’s mint check says must land there', JSON.stringify(W.calls.crossings));
  }
  {
    // 17: crossed, the payment failed, CANCEL, and the same code scanned again: paid from what crossed, never crossed a second time
    const W = stubWallet();
    W.qrPayMintCheck = () => Promise.resolve({ used: false });
    const connects = [];
    W.connect = (to) => { connects.push(to); W.mintUrl = String(to).replace(/\/+$/, ''); return Promise.resolve(); };
    let payTries = 0;
    W.qrPay = (t, amount, opts) => { payTries += 1; W.calls.pays.push({ t, amount, opts }); return payTries === 1 ? Promise.reject(new Error('The mint did not answer.')) : Promise.resolve({ id: 'q1', hash: 'token-q1', amount, unit: opts.unit, posted: 4 }); };
    W.transferQuote = (from, sats, o) => { W.calls.crossings.push([from, sats, o && o.to]); return Promise.resolve({ net: sats, feeSats: 1 }); };
    await fresh(W);
    const cm = A.crossMintCard, mv = A.crossMove, home = A.crossComeHome;
    A.crossMintCard = () => Promise.resolve(true);
    let moves = 0;
    A.crossMove = (plan, theirs, mine) => { moves += 1; W.mintUrl = theirs; A._crossCameFrom = mine; return Promise.resolve(); };
    A.crossComeHome = () => { W.mintUrl = MINT; A._crossCameFrom = null; };
    const payOnce = async () => {
      A.acceptTarget(ELSEWHERE);
      A.setState({ amount: '500', unit: 'SATS' });
      await settle();
      V().next();
      await settle();
      A.confirmSpec().go();
      await settle();
    };
    await payOnce();
    const err = A.state.qrpErr;
    { const sp = A.confirmSpec(); (sp.close || (sp.secondary && sp.secondary.go))(); }
    await settle();
    await payOnce();
    A.crossMintCard = cm; A.crossMove = mv; A.crossComeHome = home;
    ok(err && moves === 1 && W.calls.crossings.length === 1 && payTries === 2 && !A.state.qrpErr,
      '17 crossed, failed, CANCEL, the same code scanned again: paid from what crossed, never crossed a second time', JSON.stringify([err, moves, W.calls.crossings.length, payTries, A.state.qrpErr]));
  }
  /* 18 (outside review of Build 32, M3): the X, the X as drawn, or back pressed while the card's mint is checked lets the send go:
   * the check answering later pays nothing, opens no crossing's sheet, and the screen the person went to stays. A fresh send after
   * works. */
  for (const how of ['X', 'drawn X', 'back']) {
    const W = stubWallet();
    let answer = null;
    W.qrPayMintCheck = () => new Promise((res) => { answer = res; });
    await fresh(W);
    A.acceptTarget(CODE);
    A.setState({ amount: '300', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    A.confirmSpec().go();
    await settle();
    const busy = A.state.qrpBusy;
    if (how === 'X') A.confirmSpec().close(); else if (how === 'back') A.back(); else V().cfClose();
    await settle();
    const went = A.state.screen;
    answer({ used: true });
    await settle();
    ok(busy && W.calls.pays.length === 0 && A.state.screen === went && went === (how === 'back' ? 'amount' : 'home') && !A._qrpSending && !A.state.qrpErr,
      '18 ' + how + ' while the card’s mint is checked: no payment when it answers, and ' + went + ' stays',
      JSON.stringify([busy, W.calls.pays.length, went, A.state.screen, A._qrpSending, A.state.qrpErr]));
    // and the next send is not held by the one let go
    W.qrPayMintCheck = () => Promise.resolve({ used: true });
    A.acceptTarget(CODE);
    A.setState({ amount: '300', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    A.confirmSpec().go();
    await settle();
    ok(W.calls.pays.length === 1, '18 ' + how + ': a fresh send after it pays once', JSON.stringify(W.calls.pays.length));
  }
  {
    // 18b: at another mint, X during the check: no crossing's sheet over home, nothing crossed or paid
    const W = stubWallet();
    let answer = null;
    W.qrPayMintCheck = () => new Promise((res) => { answer = res; });
    W.transferQuote = (from, sats, o) => { W.calls.crossings.push([from, sats, o && o.to]); return Promise.resolve({ net: sats, feeSats: 1 }); };
    await fresh(W);
    const cm = A.crossMintCard, mv = A.crossMove;
    let sheets = 0, moves = 0;
    A.crossMintCard = () => { sheets += 1; return Promise.resolve(true); };
    A.crossMove = () => { moves += 1; return Promise.resolve(); };
    A.acceptTarget(ELSEWHERE);
    A.setState({ amount: '500', unit: 'SATS' });
    await settle();
    V().next();
    await settle();
    A.confirmSpec().go();
    await settle();
    A.confirmSpec().close();
    await settle();
    answer({ used: true, need: 510 });
    await settle();
    A.crossMintCard = cm; A.crossMove = mv;
    ok(sheets === 0 && moves === 0 && W.calls.crossings.length === 0 && W.calls.pays.length === 0 && A.state.screen === 'home',
      '18b X during the check at another mint: no crossing’s sheet over home, nothing crossed or paid', JSON.stringify([sheets, moves, W.calls.crossings.length, W.calls.pays.length, A.state.screen]));
  }
  /* ---- review of b32/ext2-qrpay (R1-R5): every other way off the confirmation, and the flags ---- */
  const startSend = async (code, amt) => { A.acceptTarget(code); A.setState({ amount: String(amt), unit: 'SATS' }); await settle(); V().next(); await settle(); };
  {
    // R1: left by a deep link, the same code scanned again for 700 and NEXT; the first check answers: nothing paid; SEND pays 700
    const W = stubWallet();
    let answer = null, n = 0;
    W.qrPayMintCheck = () => { n += 1; return n === 1 ? new Promise((res) => { answer = res; }) : Promise.resolve({ used: true }); };
    await fresh(W);
    await startSend(CODE, 300);
    A.confirmSpec().go(); await settle();
    w.location.hash = '#foxy=home'; A.applyDeepLink(); await settle();
    const left = A.state.screen;
    await startSend(CODE, 700);
    answer({ used: true }); await settle();
    const paysAfterOld = W.calls.pays.map((p) => p.amount);
    A.confirmSpec().go(); await settle();
    ok(left !== 'qrpConfirm' && paysAfterOld.length === 0 && JSON.stringify(W.calls.pays.map((p) => p.amount)) === '[700]',
      'R1  left by a deep link, a new confirmation for 700: the first check pays nothing, and SEND pays 700', JSON.stringify([left, paysAfterOld, W.calls.pays.map((p) => p.amount)]));
  }
  {
    // R1b: a new code scanned with no exit at all (as after DISMISS on an incoming RECEIVED): the first send let go the same
    const W = stubWallet();
    let answer = null, n = 0;
    W.qrPayMintCheck = () => { n += 1; return n === 1 ? new Promise((res) => { answer = res; }) : Promise.resolve({ used: true }); };
    await fresh(W);
    await startSend(CODE, 300);
    A.confirmSpec().go(); await settle();
    A.setState({ screen: 'home', stack: [] }); await settle();
    await startSend(CODE, 700);
    answer({ used: true }); await settle();
    A.confirmSpec().go(); await settle();
    ok(JSON.stringify(W.calls.pays.map((p) => p.amount)) === '[700]', 'R1b a new code scanned while the first check waits: only the new amount is paid', JSON.stringify(W.calls.pays.map((p) => p.amount)));
  }
  {
    // R2: an incoming payment's RECEIVED over the confirmation during the check: the send the person asked for still goes
    const W = stubWallet();
    let answer = null;
    W.qrPayMintCheck = () => new Promise((res) => { answer = res; });
    await fresh(W);
    await startSend(CODE, 300);
    A.confirmSpec().go(); await settle();
    A.announcePayment({ dir: 'in', sats: 21, amount: 21, unit: 'sat', hash: 'in-r2', force: true });
    await settle();
    const over = A.state.screen;
    answer({ used: true }); await settle();
    ok(over !== 'qrpConfirm' && W.calls.pays.length === 1 && W.calls.pays[0].amount === 300 && !A._qrpSending,
      'R2  an incoming payment over the confirmation: the card is still paid', JSON.stringify([over, W.calls.pays.length, A._qrpSending]));
  }
  {
    // R2b: the confirmation changed under the send with no exit (another amount): nothing paid, and said
    const W = stubWallet();
    let answer = null;
    W.qrPayMintCheck = () => new Promise((res) => { answer = res; });
    await fresh(W);
    await startSend(CODE, 300);
    A.confirmSpec().go(); await settle();
    A.setState({ qrpAmount: 900 }); await settle();
    answer({ used: true }); await settle();
    ok(W.calls.pays.length === 0 && toasts.includes('Nothing was sent, and nothing was moved.') && !A._qrpSending && !A.state.qrpBusy,
      'R2b the confirmation changed under the send: nothing paid, "Nothing was sent, and nothing was moved." said, the next send free', JSON.stringify([W.calls.pays.length, toasts, A._qrpSending, A.state.qrpBusy]));
  }
  {
    // R4: the wallet throws in the same turn: said as a refusal, the flags clear, a later X and a fresh send work
    const W = stubWallet();
    const pay0 = W.qrPay;
    let first = true;
    W.qrPay = function (t, a, o) { if (first) { first = false; throw new Error('boom'); } return pay0.call(W, t, a, o); };
    W.qrPayMintCheck = () => Promise.resolve({ used: true });
    await fresh(W);
    await startSend(CODE, 300);
    A.confirmSpec().go(); await settle();
    const err = A.state.qrpErr, stuck = [A._qrpPaying, A._qrpSending];
    let answer = null;
    W.qrPayMintCheck = () => new Promise((res) => { answer = res; });
    A.setState({ qrpErr: '' }); await settle();
    A.confirmSpec().go(); await settle();
    A.confirmSpec().close(); await settle();
    answer({ used: true }); await settle();
    W.qrPayMintCheck = () => Promise.resolve({ used: true });
    await startSend(CODE, 400);
    A.confirmSpec().go(); await settle();
    ok(err === 'boom' && !stuck[0] && !stuck[1] && JSON.stringify(W.calls.pays.map((p) => p.amount)) === '[400]',
      'R4  a throw from the wallet: said, the flags clear, and a later send pays', JSON.stringify([err, stuck, W.calls.pays.map((p) => p.amount)]));
  }
  {
    // R5: X after the crossing's yes, a new code's confirmation while it crosses shows SENDING…; once crossed, the first is paid and the new SEND works
    const W = stubWallet();
    W.qrPayMintCheck = () => Promise.resolve({ used: true, need: 510 });
    W.transferQuote = (from, sats) => { W.calls.crossings.push([from, sats]); return Promise.resolve({ net: sats }); };
    W.connect = () => Promise.resolve(true);
    await fresh(W);
    const cm = A.crossMintCard, mv = A.crossMove, home = A.crossComeHome;
    let moved = null;
    A.crossMintCard = () => Promise.resolve(true);
    A.crossMove = () => new Promise((r) => { moved = r; });
    A.crossComeHome = () => {};
    await startSend(ELSEWHERE, 500);
    A.confirmSpec().go(); await settle();
    A.confirmSpec().close(); await settle();
    await startSend(CODE, 200);
    const during = A.confirmSpec().cta;
    if (moved) moved();
    await settle(); await settle();
    const after = A.state.qrpBusy;
    W.mintUrl = MINT;
    A.setState({ screen: 'qrpConfirm', recipient: CODE, qrpAmount: 200, qrpUnit: 'sat' }); await settle();
    A.confirmSpec().go(); await settle();
    A.crossMintCard = cm; A.crossMove = mv; A.crossComeHome = home;
    ok(during === 'SENDING…' && !after && JSON.stringify(W.calls.pays.map((p) => p.amount)) === '[500,200]',
      'R5  a new confirmation while a crossing said yes to goes on shows SENDING…, then pays once it is over', JSON.stringify([during, after, W.calls.pays.map((p) => p.amount)]));
  }
  {
    // N1 (re-review): a crossing said yes to, X, a new code's confirmation; the old send then fails: its reason is said apart, the new
    // confirmation keeps no error and no TRY AGAIN of the old one's
    const W = stubWallet();
    W.qrPayMintCheck = () => Promise.resolve({ used: true, need: 510 });
    W.transferQuote = (from, sats) => { W.calls.crossings.push([from, sats]); return Promise.resolve({ net: sats }); };
    W.connect = () => Promise.resolve(true);
    await fresh(W);
    const cm = A.crossMintCard, mv = A.crossMove, cf = A.crossFailed;
    let fail = null;
    A.crossMintCard = () => Promise.resolve(true);
    A.crossMove = () => new Promise((r, j) => { fail = j; });
    A.crossFailed = undefined;
    await startSend(ELSEWHERE, 500);
    A.confirmSpec().go(); await settle();
    V().cfClose(); await settle();
    await startSend(CODE, 200);
    toasts = [];
    fail(new Error('crossing broke')); await settle(); await settle();
    const cta = A.confirmSpec().cta;
    A.crossMintCard = cm; A.crossMove = mv; A.crossFailed = cf;
    ok(A.state.screen === 'qrpConfirm' && A.state.recipient === CODE && !A.state.qrpErr && cta === 'SEND TO THIS FOXY CARD' && toasts.includes('crossing broke') && !A._qrpSending && W.calls.pays.length === 0,
      'N1  the let-go send fails after a new code’s confirmation is up: said as a toast, the new confirmation clean and ready', JSON.stringify([A.state.screen, A.state.qrpErr, cta, toasts, A._qrpSending]));
  }
  for (const how of ['X', 'back']) {
    // R3: X or back while the crossing's fee is worked out: no crossing's sheet when the quote lands, and nothing paid
    const W = stubWallet();
    W.qrPayMintCheck = () => Promise.resolve({ used: true, need: 510 });
    let quoted = null;
    W.transferQuote = (from, sats) => { W.calls.crossings.push([from, sats]); return new Promise((r) => { quoted = r; }); };
    await fresh(W);
    await startSend(ELSEWHERE, 500);
    A.confirmSpec().go(); await settle();
    if (how === 'X') V().cfClose(); else A.back();
    await settle();
    const left = A.state.screen;
    quoted({ net: 510, feeSats: 3, moving: 510 }); await settle(); await wait(200); await settle();
    ok(A.state.screen === left && left !== 'crossConfirm' && W.calls.pays.length === 0 && !A._qrpSending,
      'R3  ' + how + ' while the crossing fee is worked out: no crossing sheet when it lands, nothing paid', JSON.stringify([left, A.state.screen, W.calls.pays.length, A._qrpSending]));
    if (A.hideStage) A.hideStage('calcFee');
  }

  /* M5 (outside review of Build 32): what is owed to a card in two units is said in each, never added into one figure of sats. Real
   * wallets holding the card's owed rows; the app's FINISH screen (MONEY FOUND) and the load's landing. */
  {
    const key = ('02' + X2).toLowerCase();
    const usdRow = { id: 'r-usd', card: key, qr: 'q-usd', fromMailbox: true, unit: 'usd', amount: 1000, sats: 0 };
    const satRow = { id: 'r-sat', card: key, qr: 'q-sat', fromMailbox: true, unit: 'sat', sats: 500 };
    const fcW0 = A.fcW, screen0 = A.fcFamilyScreen, land0 = A.fcDpLand, tap0 = A.fcTap;
    await fresh(stubWallet());
    for (const [label, set, want] of [['$10.00 alone', [usdRow], '$10.00'], ['$10.00 and 500 sat', [usdRow, satRow], '$10.00 and '], ['500 sat alone', [satRow], '']]) {
      const R = loadReal({ storage: { 'foxy.flashcard.owed': JSON.stringify(set) } }).W;
      const shots = [];
      A.fcFamilyScreen = (name, o) => { shots.push(o); };
      A.fcW = () => ({ cardQrOwed: (k) => R.cardQrOwed(k), cardQrOwedBy: (k) => R.cardQrOwedBy(k), cardQrWaiting: (k) => R.cardQrWaiting(k), cardQrLetGo() {} });
      const by = R.cardQrOwedBy(key);
      const only = A.fcQrOwedOnly(key);
      if (only) A.fcQrFinish(key, only, null);
      const said = shots.length ? String(shots[0].amount) : '';
      const sats = A.fcPriceAll(500, 'sat', []);
      const good = set.length === 2 ? said === '$10.00 and ' + A.fcBoth(500, 'sat') : set[0].unit === 'usd' ? said === want : said === sats;
      ok(good && by.usd === (set.includes(usdRow) ? 1000 : 0) && by.sat === (set.includes(satRow) ? 500 : 0),
        'M5  ' + label + ' owed: cardQrOwedBy keeps each unit and MONEY FOUND says "' + said + '"', JSON.stringify([by, only, said]));
    }
    // the load leaves some owed in both units: FINISH again says each; the landing says what went in each
    {
      const shots = [], lands = [];
      A.fcFamilyScreen = (name, o) => { shots.push(o); };
      A.fcDpLand = (k, r, went) => { lands.push(went); };
      let answer = { left: 1500, leftBy: { usd: 1000, sat: 500 }, loaded: 1, added: { usd: 0, sat: 0 } };
      A.fcTap = (o, fn) => Promise.resolve(answer);
      A.fcW = () => ({ cardQrLoadFast() {}, cardQrLetGo() {} });
      const flow = A.fcFlowStart('1234', key);
      A.fcQrPinLive = () => true;
      A.fcQrFinish(key, { amount: 200, unit: 'sat' }, flow);
      shots[0].solid.go();
      await settle();
      const again = shots[1] ? String(shots[1].amount) : '';
      answer = { left: 0, loaded: 2, added: { usd: 1000, sat: 500 } };
      shots[1].solid.go();
      await settle();
      delete A.fcQrPinLive;
      ok(again === '$10.00 and ' + A.fcBoth(500, 'sat'), 'M5b what a load left owed in two units: FINISH again says "' + again + '"', again);
      ok(lands.length === 1 && lands[0].unit === 'usd' && lands[0].amount === 1000 && lands[0].also.length === 1 && lands[0].also[0].unit === 'sat' && lands[0].also[0].amount === 500,
        'M5c and the landing says $10.00 with 500 sat, each in its unit', JSON.stringify(lands));
    }
    A.fcW = fcW0; A.fcFamilyScreen = screen0; A.fcDpLand = land0; A.fcTap = tap0;
  }
  /* L5 (outside review of Build 32): FINISH's wait does not draw MONEY FOUND while the app is locked or another card tap runs; it goes on
   * polling and draws once they are over. Not held: drawn at the first poll that finds it owed, as before. */
  {
    const fcW0 = A.fcW, screen0 = A.fcFamilyScreen, poll0 = A.FC_QR_POLL_MS;
    let owed = 0;
    const shots = [];
    A.fcFamilyScreen = (name, o) => { shots.push({ title: o.title, locked: !!A._pinLocked, taps: A._fcTaps || 0 }); };
    A.fcW = () => ({ cardQrOwed: () => owed, cardQrLetGo() {}, cardQrLeftovers: () => Promise.resolve(0) });
    A.FC_QR_POLL_MS = 20;
    A.fcQrFinishWhenSwapped('02ab', { amount: 500, unit: 'sat' }, { pin: '1234', lock: 0 });
    A._pinLocked = true; A._fcTaps = 1;
    await wait(40); owed = 500; await wait(120);
    const whileHeld = shots.length;
    A._pinLocked = false;
    await wait(80);
    const stillTap = shots.length;
    A._fcTaps = 0;
    await wait(80);
    ok(whileHeld === 0 && stillTap === 0 && shots.length === 1 && !shots[0].locked && shots[0].taps === 0 && shots[0].title === 'MONEY FOUND',
      'L5  MONEY FOUND waits while the app is locked and while another tap runs, then is drawn once', JSON.stringify([whileHeld, stillTap, shots]));
    shots.length = 0;
    owed = 500;
    A.fcQrFinishWhenSwapped('02ac', { amount: 500, unit: 'sat' }, { pin: '1234', lock: 0 });
    ok(shots.length === 1, 'L5b nothing held: drawn at once, at the first poll', JSON.stringify(shots));
    A.fcQrTimer('02ab', null); A.fcQrTimer('02ac', null);
    A.fcW = fcW0; A.fcFamilyScreen = screen0; A.FC_QR_POLL_MS = poll0;
  }
  console.log(failed ? failed + ' check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
