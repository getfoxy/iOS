'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* till-ui.js — the till (point of sale), as a person sees it.
 *
 *     node tests/till-ui.js
 *
 * A phone in the till can only RECEIVE and look at the HISTORY of the session (build/app/26m-till.js). The keeper opens and
 * closes it behind the lock it already has; a cashier joins by scanning the keeper's CASHIER CODE, takes payments locked to
 * the keeper's key and sent to the keeper, and leaves with no PIN. The wallet's half is tests/till-wallet.js; this is the
 * screens over a stand-in wallet:
 *
 *   1  the gate: no lock says SET A LOCK FIRST with CREATE PIN and USE FACE ID (the SET PIN and FACE ID LOCK set-ups, then
 *      on into POS mode, not the menu) and CANCEL; a face that says yes goes through; a PIN, wrong and then right
 *   1b the lock is the keeper's: no SECURE FOXY over a till, the lock set at the opening answers it, a new PIN asks the one
 *      set, a till that has lost its lock asks the phone's own passcode or face, and a set-up given up after a mismatch
 *      stays given up
 *   2  POINT OF SALE is a row under TOOLS, and only there (CASHIER CODE is the till's own screen's)
 *   3  the keeper's till: SET AMOUNT in receive, its X and HISTORY, no menu, no scan, no paste, no balance, no home
 *   4  every road home ends at the till's SET AMOUNT: closeReceive, dismissPending, PAID's DISMISS, a card's CLOSE, Back with
 *      nothing behind it, a flow's own `screen: 'home'`, a mint answering again (walletReady)
 *   5  HISTORY in the till: from `since`, money in only, a cashier's till rows only and whether each reached the keeper;
 *      no filters, no books, no tabs, and a row opens nothing
 *   6  the cashier: a code scanned asks WORK THE TILL? with the mint and the words; START joins; one run out or of this phone
 *      is said no to
 *   7  receiving as a cashier: requests and invoices locked to the keeper's key and named for the till, in the keeper's
 *      unit, no on chain, no CARD, no WALLET sheet, a token to the till's own way in; nothing paid from the till
 *   8  the cashier's clock: a code run out leaves with "The cashier code has expired"
 *   9  closing: the keeper's asks the lock, the cashier's asks only whether
 *   10 a cashier's till comes back after a relaunch, a keeper's does not; and the inbox and outbox are asked on wake
 *   11 CASHIER CODE: the code on the stage screen with its expiry, and its error
 *   12 the tap and the edge swipes treat the till's SET AMOUNT as home; links are not followed in the till
 *   13 a card in the till: a card tapped to the phone opens nothing on any till screen, either role (review u1); no road to
 *      the card's screens (goFlashcard, fcShow, RESTORE LOST CARD); a cashier's receive takes no card; a screen the till
 *      has none of is turned into its SET AMOUNT
 *   14 a code run out that the wallet noticed first (and went home on): out of the till, home, the toast, and the mint's
 *      own balance and history asked again
 *   15 a code run out in the middle of a payment: the till stays until the receive screen, or PAID, is left
 *   16 CASHIER CODE shown twice is the same live code the wallet answers, with its own expiry
 *   17 opening the till: the mint list where the phone uses more than one; the till takes what the keeper holds at the default,
 *      and where that is both, DEFAULT CURRENCY once (back off it opens nothing), and then no question at any receive: no
 *      CURRENCY, no WALLET chip, the keypad in dollars with its swap; the tap offered { v: 2, inv, req, req2 }, the invoice and
 *      `req` in the main and `req2` the other currency for the same price; a till in one currency offered as ever, no `req2`;
 *      the code carries the main; a visit that fails, back off the list
 *   18 the till at several mints: tick one or more, NEXT (grey with none), DEFAULT MINT among the ticked, back keeps the ticks;
 *      the wallet told of the set and the default; every request names the set, the default first, a cashier's from its code;
 *      a till in both at a set with a mint of sats alone asks DEFAULT CURRENCY after DEFAULT MINT; SET AMOUNT and HISTORY say
 *      where; a cashier on a code for both receives in its main (sats for a code from before codes said one), its pair locked
 *      to the keeper; 18d the payer of a pair pays the request it holds (`tapPickOfTwo`); 18e a card at a till in both is asked
 *      in either currency, and one at another mint of the till is taken there
 *   21 the till's receive screen: no NOTE, COPY, SCAN or CARD; PAY WITH FOXY CARD in SHARE's place, doing what CARD did and
 *      greyed where CARD was not offered; the ordinary receive unchanged
 *   22-27 the red team's point of sale findings (2026-11-22): a cashier's PAID for the till's money alone, its own held to the
 *      end of the shift (C4); no SAVE UNCLAIMED TOKENS in the till (C3); a tip passed on raises no WITHDRAWAL SENT (H7); PRICE
 *      CONFIRM stays (H12); a card at another of the till's mints goes home after its change tap (H2a); no logs on a shake (H5)
 *   19 the road to the mint opened ahead (the wallet's `warm`): as the till opens, at each PAID back to SET AMOUNT, at SEND's
 *      keypad reaching an amount (once), at a receive's amount screen and at a card's screen
 *
 * The real page, rendered in jsdom by build/foxy-render.js, as tests/default-currency-settings.js renders it. Run
 * `python3 tools/pack-index.py` first: this reads build/foxy-app.js. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { loadReal, openMenuSection, openAllMenuSections } = require('./harness');

let failed = 0;
let passed = 0;
// The watchdog is for a scenario that never finishes, not for the whole run: the suite has grown past two minutes on a
// loaded machine (it fired after 29a-29f with every check passing), so it waits 120 s from the last check, not from the start.
let watchdog = null;
const armWatchdog = () => {
  if (watchdog) clearTimeout(watchdog);
  watchdog = setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 120000);
  watchdog.unref();
};
armWatchdog();
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
  armWatchdog();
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

// ---- the stand-in wallet ------------------------------------------------------------------------
const MINT = 'https://forge.example.com';
const KEEPER_MINT = 'https://keeper.example.org';
const OWN_MINT = 'https://own.example.net';
const PRICE = 80000;
const LOCK = '02' + 'ab'.repeat(32);
const NPROFILE = 'nprofile1' + 'qqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const passOf = (o) => Object.assign({ v: 2, id: '0123456789abcdef', mint: KEEPER_MINT, unit: 'sat', lock: LOCK, to: NPROFILE,
  exp: Math.floor(Date.now() / 1000) + 72 * 3600 }, o || {});
const codeOf = (pass) => 'https://getfoxy.io/till#' + b64url(JSON.stringify(pass));
/* The code is read by the real wallet's own reader (build/wallet/08d-till.js: `classify`, `tillDecode`, `tillProblem`), so
 * what these screens are handed is what the phone would hand them. */
const REAL_CTX = loadReal();
const REAL = REAL_CTX.W;
// a NUT-18 request naming `mints`, read back by the real wallet's reader, for the payer's side of a till at several mints
const requestAt = (mints, sats) => new REAL_CTX.window.CashuTS.PaymentRequest([], 'abcd1234', sats || 30, 'sat', mints, undefined, true).toEncodedRequest();

function stubWallet(o) {
  const opt = Object.assign({ pin: '', face: false, faceSays: 'yes' }, o || {});
  const calls = { requests: [], invoices: [], joins: [], leaves: 0, listens: 0, delivers: 0, taken: [], scans: 0, primes: 0,
    biometric: [], pays: 0, passMakes: 0, passUnits: [], passOpts: [], keeperOpens: [], keeperCloses: 0, received: [], warms: 0,
    tipsSet: [], tipTaken: [], passEnds: [], cidAdds: [] };
  const pinHeld = new WeakMap(), pinGen = { n: 0 };
  const W = {
    connected: true,
    mintUrl: MINT,
    mintHost() { return String(W.mintUrl).replace(/^https?:\/\//, ''); },
    mints: () => [MINT],
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    classify: (t) => (REAL.classify(t) === 'till' ? 'till' : /^cashu[AB]/.test(t) ? 'token'
      : /^lnbc/.test(t) ? 'invoice' : /^creq/.test(t) ? 'request' : 'unknown'),
    amountOf: (inv) => (/^lnbc/.test(String(inv)) ? 6112 : null),
    tagsFor: () => ({}),
    tag() {},
    backedUp: () => true,
    // the lock: a PIN, a face, both or neither (22-screen-lock.js)
    pinIsSet: () => !!opt.pin,
    faceLock: () => !!opt.face,
    screenLocked: () => !!opt.pin || !!opt.face,
    // as the wallet's own (22-screen-lock.js): '' until somebody has answered, 'device' or 'none' after
    secureChoice: () => (opt.face ? 'device' : (opt.choice || '')),
    biometric(reason, passcode) { calls.biometric.push([reason, passcode]); return Promise.resolve(opt.faceSays); },
    pinAttempt: (pin) => ({ ok: !!opt.pin && pin === opt.pin, waitMs: 0 }),
    pinCheck: (pin) => !!opt.pin && pin === opt.pin,
    // the set-up flows SET PIN and FACE ID LOCK (10-pin.js `pinSetup`, `chooseProtection`)
    pinSet(pin) { calls.pinSets = (calls.pinSets || []).concat([String(pin)]); opt.pin = String(pin); },
    /* a card PIN held as the wallet holds it (08a-flashcard.js `cardPinHold`, Build 30): the page keeps the handle, its digits read only
     * through cardPinRead, '' once cardPinsForget came after it (a lock, a put-away). (Build 31's merge: qr/phone's card-PIN sections
     * were written before Build 30 held PINs, and with no holder here the pad's PIN reached the flow as ''.) */
    cardPinHold: (pin) => { const t = String(pin === undefined || pin === null ? '' : pin); if (!t) return ''; const h = Object.freeze({ gen: pinGen.n }); pinHeld.set(h, t); return h; },
    cardPinRead: (h) => ((h && typeof h === 'object' && pinHeld.has(h)) ? (h.gen === pinGen.n ? pinHeld.get(h) : '') : (typeof h === 'string' ? h : '')),
    cardPinIsHeld: (h) => !!h && typeof h === 'object' && pinHeld.has(h),
    cardPinsForget: () => { pinGen.n += 1; return pinGen.n; },
    cardPinGen: () => pinGen.n,
    setSeedProtection(mode) { calls.protects = (calls.protects || []).concat([mode]); opt.choice = mode; if (mode === 'device') opt.face = true; return Promise.resolve(); },
    reason: (e) => String((e && e.message) || e),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 50000, mint: MINT }],
    // per mint, as the wallet's own reads it
    balanceAt: (m) => (String(m || '').replace(/\/+$/, '') === MINT ? 50000 : 0),
    balanceSats: () => Promise.resolve(50000),
    balanceOf: (u) => (u === 'usd' ? 0 : 50000),
    rate: () => Promise.resolve(PRICE),
    agreedRate: () => Promise.resolve(PRICE),
    rows: [],
    transactions: () => Promise.resolve(W.rows.slice()),
    book: () => [],
    remember() {},
    // the wallet's word of a payment, kept so a scenario can speak it (15-paid-wake-keyboard.js)
    listen(cb) { W._listenCb = cb; return () => {}; },
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: () => ['sat'],
    twoUnits: () => false,
    walletChoice: () => ({ hold: '' }),
    heldIn: () => 0,
    recoveringIn: () => 0,
    primeLocks() { calls.primes += 1; return Promise.resolve(1); },
    openInbox: () => Promise.reject(new Error('no inbox here')),
    closeInbox() {},
    paymentRequest(amount, popts) { calls.requests.push({ amount, opts: Object.assign({}, popts) }); return 'creqA' + calls.requests.length; },
    invoice(amount, memo, iopts) {
      calls.invoices.push({ amount, memo, opts: iopts === undefined ? undefined : Object.assign({}, iopts) });
      const unit = (iopts && iopts.unit) || 'sat';
      return Promise.resolve({ bolt11: 'lnbc' + unit + calls.invoices.length, hash: 'hash-' + calls.invoices.length, unit, amount,
        sats: unit === 'sat' ? amount : 0, mint: W.mintUrl, expiresIn: 600, expiresAt: null });
    },
    watch: () => () => {},
    // the road to the mint opened ahead of a screen's question (03-seed-counters-logs.js `warmRoad`): counted
    warm() { calls.warms += 1; return Promise.resolve(true); },
    defaultRail: () => opt.rail || 'LIGHTNING',
    lastToken: () => ({}),
    clearLastToken() {},
    pendingMelts: () => [],
    splitPending: () => null,
    stopPreview() {},
    scan() { calls.scans += 1; return Promise.resolve(opt.scanned || ''); },
    // tap to pay: the payer's listen counts as a payment it would make
    tapReceive: () => Promise.resolve(),
    tapReceiveStop() {},
    tapPay() { calls.pays += 1; return new Promise(() => {}); },
    tapPayStop() {},
    // ---- the till's contract (build/wallet/08d-till.js, the brief's names) ----
    tillDecode: (t) => REAL.tillDecode(t),
    tillProblem: (t) => REAL.tillProblem(t),
    passes: [],
    tillPasses() { return W.passes.slice(); },
    // as the wallet answers: the newest code still live, and a new one only when none is
    tillPassMake(mo) {
      calls.passMakes += 1;
      const unit = (mo && mo.unit) || '';
      calls.passUnits.push(unit);
      calls.passOpts.push(mo === undefined ? undefined : JSON.parse(JSON.stringify(mo)));
      if (opt.passFails) return Promise.reject(new Error('The phone could not make a key for the code.'));
      // (in the unit asked, where one is: sats, dollars or both, as the till takes, and its code says which)
      const live = W.passes.filter((x) => Number(x.exp) * 1000 > Date.now() && (!unit || x.unit === unit));
      // (and at the mints the keeper's till takes, the default first, where one is open: `tillKeeperOpen`)
      const set = W.keeper ? [W.keeper.def].concat(W.keeper.mints.filter((u) => u !== W.keeper.def)) : [W.mintUrl];
      // (another code beside those live, for the list's ADD A CASHIER: `fresh`, with tips and a label of its own)
      if (mo && mo.fresh) {
        const n = W.passes.length;
        const pf = passOf({ id: ('a' + String(n)).padEnd(16, '0').slice(0, 16), unit: unit || 'sat', mint: set[0], mints: set });
        if (mo.tips && mo.tips.on) pf.tips = true;
        W.passes.push(Object.assign({}, pf, { label: mo.label || '', tipsRow: mo.tips || null, made: Date.now() }));
        return Promise.resolve({ text: codeOf(pf), id: pf.id, exp: pf.exp, mints: pf.mints, tips: !!pf.tips, label: mo.label || '' });
      }
      const p = live.length ? live[live.length - 1] : passOf({ id: unit === 'usd' ? 'fedcba9876543211' : unit === 'both' ? 'fedcba9876543212' : 'fedcba9876543210', unit: unit || 'sat', mint: set[0], mints: set });
      if (!live.length) W.passes.push(p);
      return Promise.resolve({ text: codeOf(p), id: p.id, exp: p.exp, mints: p.mints || [p.mint] });
    },
    // ---- tips and the list of codes (08f-till-tips.js), as the wallet answers ----
    tips: null,
    tillTipsSet(t) { calls.tipsSet.push(JSON.parse(JSON.stringify(t))); W.tips = t; return t; },
    tillTipsProblem: (t) => REAL.tillTipsProblem(t),
    tillTipTaken(o) { calls.tipTaken.push(Object.assign({}, o)); return Promise.resolve({ jobs: W.tips && W.tips.to !== 'self' ? 1 : 0, kept: 0, waiting: 0 }); },
    tillPassList() {
      const now = Date.now();
      const view = (x) => ({ id: x.id, label: x.label || '', unit: x.unit, main: x.main || x.unit, mints: x.mints || [x.mint],
        tips: x.tipsRow ? { on: !!x.tipsRow.on, to: x.tipsRow.to, names: (x.tipsRow.ids || []).map((r) => r.name) } : { on: false, to: 'self', names: [] },
        made: x.made || now - 1000, exp: x.exp, endedAt: x.endedAt || 0, how: x.endedAt ? 'ended' : 'expired', until: x.endedAt || x.exp * 1000,
        text: !x.endedAt && x.exp * 1000 > now ? codeOf(x) : '' });
      const all = W.passes.map(view);
      return { live: all.filter((v) => v.text), past: all.filter((v) => !v.text) };
    },
    tillPassEnd(id) { calls.passEnds.push(id); const x = W.passes.find((y) => y.id === id && !y.endedAt); if (x) x.endedAt = Date.now(); return !!x; },
    // ---- Ecash ID contacts, for who the tips go to (08e-cashu-id.js) ----
    cids: [],
    cashuIdContacts() { return W.cids.slice(); },
    cashuIdCheck(text) {
      const hit = (W.idTexts || {})[String(text).trim()];
      if (!hit) return Promise.reject(new Error('That is not an Ecash ID.'));
      const known = W.cids.find((c) => c.cid.id === hit.id);
      return Promise.resolve({ id: hit.id, nostr: hit.nostr, text, own: !!hit.own, name: known ? known.name : '' });
    },
    cashuIdAdd(text, name) {
      const hit = (W.idTexts || {})[String(text).trim()];
      calls.cidAdds.push([text, name]);
      const c = { handle: text, name, at: Date.now(), cid: { id: hit.id, nostr: hit.nostr } };
      W.cids.unshift(c);
      return Promise.resolve(c);
    },
    tillListen() { calls.listens += 1; return Promise.resolve(0); },
    // the keeper's till at a set of its mints, `def` the default: the visit there, and the way home
    keeper: null,
    tillKeeperOpen(mints, def) {
      const set = Array.isArray(mints) ? mints.slice() : [mints];
      const at = def || set[0];
      calls.keeperOpens.push({ mints: set, def: at });
      if (opt.openFails) return Promise.reject(new Error('That mint did not answer.'));
      const moved = W.mintUrl !== at;
      W.mintUrl = at;
      W.keeper = { mints: set, def: at };
      return Promise.resolve({ mint: at, mints: set, moved });
    },
    tillKeeperClose() { calls.keeperCloses += 1; W.keeper = null; const moved = W.mintUrl !== MINT; W.mintUrl = MINT; return Promise.resolve({ mint: MINT, moved }); },
    tillDeliver() { calls.delivers += 1; return Promise.resolve(0); },
    cashier: null,
    tillCashier() { return W.cashier; },
    tillJoin(pass) {
      calls.joins.push(pass);
      if (opt.joinFails) return Promise.reject(new Error('That mint did not answer.'));
      // as the wallet refuses a code while another has not ended, marked, leaving the till it has as it was
      if (W.cashier && W.cashier.pass && W.cashier.pass.id !== pass.id) {
        return Promise.reject(Object.assign(new Error('This phone is working another till. Leave that till first.'), { tillOther: true }));
      }
      W.cashier = { pass, since: Date.now() };
      W.mintUrl = pass.mint;
      // as the wallet answers: { pass, since }
      return Promise.resolve({ pass: pass, since: W.cashier.since });
    },
    // as the wallet answers, and never a rejection
    tillLeave() { calls.leaves += 1; W.cashier = null; W.mintUrl = OWN_MINT; return Promise.resolve({ left: true, mint: KEEPER_MINT, home: OWN_MINT }); },
    tillTakeToken(t) { calls.taken.push(t); return Promise.resolve({ hash: 'till-tok-1', sats: 210, unit: 'sat' }); },
  };
  W.calls = calls;
  W.opt = opt;
  return W;
}

// ---- driving it ---------------------------------------------------------------------------------
const tick = () => wait(15);
async function settle() { for (let i = 0; i < 6; i++) await tick(); }
const textOf = (w) => (w.document.getElementById('dc-root') || w.document.body).textContent.replace(/\s+/g, ' ');

(async () => {
  const { w, errors } = mount();
  // a PIN the page handed the wallet, as its digits: the held PIN read through the wallet on the page (`cardPinRead`), a plain one as it is
  const pinOf = (p) => ((w.FoxyWallet && w.FoxyWallet.cardPinRead) ? w.FoxyWallet.cardPinRead(p) : p);
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}
  const initial = Object.assign({}, A.state);
  let toasts = [];
  A.toast = (m) => { toasts.push(String(m)); };
  const V = () => A.renderVals();
  const card = () => (A._blockedEl && A._blockedEl.parentNode ? A._blockedEl.textContent : '');
  const shutCard = () => {
    if (A._blockedEl) A._blockedEl.remove();
    A._blockedEl = null; A._blockedKind = null; A._cardQueue = [];
  };
  // a button on the card or the stage, by its words
  const press = (root, label) => {
    const el = root && Array.prototype.slice.call(root.querySelectorAll('div')).filter((d) => d.textContent === label).pop();
    if (!el) return false;
    el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    return true;
  };
  const typePin = async (pin) => {
    const pad = A._pinEl;
    for (const d of String(pin)) {
      const k = Array.prototype.slice.call(pad.querySelectorAll('div')).filter((x) => x.textContent === d && x.children.length === 1)[0];
      if (k) k.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    }
    press(pad, 'CONTINUE');
    await settle();
  };
  // a set-up pad, whose button says NEXT
  const typePinAs = async (pin, cta) => {
    const pad = A._pinEl;
    for (const d of String(pin)) {
      const k = Array.prototype.slice.call(pad.querySelectorAll('div')).filter((x) => x.textContent === d && x.children.length === 1)[0];
      if (k) k.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    }
    press(pad, cta);
    await settle();
  };
  const pinUp = () => !!(A._pinEl && A._pinEl.parentNode);
  // ACCEPT TIPS?, as the till opens, a screen of its own: answered NO, or left for the scenario to answer (26p-till-tips.js)
  const tipsEl = () => w.document.querySelector('[data-till-tips]');
  const tipsText = () => (tipsEl() ? tipsEl().textContent : '');
  const tipsAsked = () => A.state.screen === 'tillTips' && /ACCEPT TIPS\?/.test(tipsText()) && !card();
  const noTips = async () => { if (tipsAsked()) { press(tipsEl(), 'NO'); await settle(); } };
  const stage = () => w.document.getElementById('foxy-stage');
  const fresh = async (W, state) => {
    w.FoxyWallet = W;
    const patch = {};
    for (const k of Object.keys(A.state)) if (!(k in initial)) patch[k] = undefined;
    shutCard();
    if (A._pinEl) A.pinDismiss();
    A.hideStage();
    // (the page's own timers, which are the page window's and not this process's)
    w.clearInterval(A._tillTickT); A._tillTickT = null;
    w.clearTimeout(A._tillRunOutT); A._tillRunOutT = null; A._tillRunOut = false; A._tillLeaving = null; A._paidDueAt = 0;
    // (and a confirmation an earlier scenario queued, which would land as PAID over this one's screen)
    A._paidQueue = []; w.clearTimeout(A._queueT);
    // (a road home's own later step, from the scenario before: dismissPending's PAID a second on)
    w.clearTimeout(A._sendA); w.clearTimeout(A._sendB);
    A._creqs = {};
    A.stopReceive();
    toasts = [];
    A.setState(Object.assign(patch, initial, { walletLive: true, balSats: 50000, balUsdCents: null, livePrice: PRICE,
      satUsd: PRICE / 1e8, screen: 'home', stack: [], open0: false, menuSettingsOpen: false, till: null, history: [] }, state || {}));
    await settle();
  };
  const tillAmount = () => A.state.screen === 'amount' && A.state.flow === 'receive' && (A.state.stack || []).length === 0;
  const keeperTill = async (W) => { await fresh(W); A.tillStart(); await settle(); };
  const cashierTill = async (W, pass) => {
    await fresh(W);
    const p = pass || passOf();
    W.cashier = { pass: p, since: Date.now() - 1000 };
    W.mintUrl = p.mint;
    A.setState(Object.assign({ till: { role: 'cashier', since: Date.now() - 1000, pass: p } }, A.homeState({ role: 'cashier', pass: p })));
    await settle();
    return p;
  };

  // ---- 1. the gate --------------------------------------------------------------------------------
  {
    const W = stubWallet({});
    await fresh(W);
    let through = 0;
    A.tillGate(() => { through += 1; }, 'To open the till.');
    await settle();
    ok(/SET A LOCK FIRST/.test(card()), 'no lock: SET A LOCK FIRST', card().slice(0, 60));
    const btns = () => Array.prototype.slice.call(A._blockedEl.querySelectorAll('div')).filter((d) => !d.children.length).map((d) => d.textContent);
    const b = btns();
    ok(b.indexOf('CREATE PIN') >= 0 && b.indexOf('USE FACE ID') >= 0 && b.indexOf('CANCEL') >= 0 && b.indexOf('CANCEL') > b.indexOf('USE FACE ID')
      && b.indexOf('USE FACE ID') > b.indexOf('CREATE PIN'), 'with CREATE PIN, USE FACE ID and CANCEL', JSON.stringify(b));
    eq(through, 0, 'and nothing opens');
    press(A._blockedEl, 'CANCEL');
    await settle();
    ok(!card() && !pinUp() && through === 0, 'CANCEL: nothing opens and nothing is set');
  }
  {
    // CREATE PIN: SET PIN's own set-up, and once the PIN is set, on to what the lock stood in front of
    const W = stubWallet({});
    await fresh(W);
    let through = 0;
    A.tillGate(() => { through += 1; }, 'To open the till.');
    await settle();
    press(A._blockedEl, 'CREATE PIN');
    await settle();
    ok(pinUp() && /CHOOSE A PIN/.test(A._pinEl.textContent), 'CREATE PIN: SET PIN’s CHOOSE A PIN', pinUp() ? A._pinEl.textContent.slice(0, 40) : card());
    await typePinAs('1357', 'NEXT');
    ok(pinUp() && /ENTER IT AGAIN/.test(A._pinEl.textContent), 'then ENTER IT AGAIN');
    await typePinAs('1357', 'NEXT');
    ok(/IF YOU FORGET THIS PIN/.test(card()) && through === 0, 'then IF YOU FORGET THIS PIN, nothing opened yet', card().slice(0, 60));
    press(A._blockedEl, 'SET THE PIN');
    await settle();
    ok((W.calls.pinSets || []).join() === '1357' && through === 1, 'SET THE PIN: the PIN kept, and straight on, no second ask', JSON.stringify([W.calls.pinSets, through]));
  }
  {
    // CREATE PIN given up: nothing opens
    const W = stubWallet({});
    await fresh(W);
    let through = 0;
    A.tillGate(() => { through += 1; }, 'To open the till.');
    await settle();
    press(A._blockedEl, 'CREATE PIN');
    await settle();
    press(A._pinEl, 'CANCEL');
    await settle();
    ok(!pinUp() && through === 0 && !(W.calls.pinSets || []).length, 'CREATE PIN given up: no PIN and nothing opens');
  }
  {
    // USE FACE ID: FACE ID LOCK's own set-up, then on
    const W = stubWallet({});
    await fresh(W);
    let through = 0;
    A.tillGate(() => { through += 1; }, 'To open the till.');
    await settle();
    press(A._blockedEl, 'USE FACE ID');
    await settle();
    ok((W.calls.protects || []).join() === 'device' && through === 1 && !pinUp(), 'USE FACE ID: FACE ID LOCK turned on, and straight on', JSON.stringify([W.calls.protects, through]));
  }
  {
    // from the menu: POINT OF SALE with no lock, CREATE PIN, and the person lands in POS mode, not the menu
    const W = stubWallet({});
    await fresh(W, { open0: true });
    await openMenuSection(A, 'TOOLS');
    V().menuItems.find((m) => m.label === 'POINT OF SALE').tap();
    await settle();
    ok(/SET A LOCK FIRST/.test(card()), 'MENU > POINT OF SALE with no lock: SET A LOCK FIRST');
    press(A._blockedEl, 'CREATE PIN'); await settle();
    await typePinAs('2468', 'NEXT');
    await typePinAs('2468', 'NEXT');
    press(A._blockedEl, 'SET THE PIN'); await settle();
    ok(tipsAsked() && !A.state.open0, 'the PIN set: on to the till’s opening, not the menu', JSON.stringify([A.state.screen, A.state.open0, card().slice(0, 30)]));
    await noTips();
    ok(A.state.till && A.state.till.role === 'keeper' && tillAmount() && !A.state.open0, 'and in POS mode', JSON.stringify([A.state.screen, !!A.state.till, A.state.open0]));
    await settle(); await wait(50);
    ok(!A.state.open0, 'with no menu over it');
  }
  {
    const W = stubWallet({});
    await fresh(W, { open0: true });
    await openMenuSection(A, 'TOOLS');
    V().menuItems.find((m) => m.label === 'POINT OF SALE').tap();
    await settle();
    press(A._blockedEl, 'USE FACE ID'); await settle();
    ok(tipsAsked() && !A.state.open0, 'USE FACE ID from the menu: on to the till’s opening', JSON.stringify([A.state.screen, A.state.open0]));
    await noTips();
    ok(A.state.till && tillAmount() && !A.state.open0, 'and in POS mode');
  }
  {
    const W = stubWallet({ face: true, faceSays: 'yes' });
    await fresh(W);
    let through = 0;
    A.tillGate(() => { through += 1; }, 'To open the till.');
    await settle();
    eq(through, 1, 'Face ID says yes: through');
    ok(W.calls.biometric.length === 1 && W.calls.biometric[0][1] === true, 'with no PIN the phone’s passcode may stand in', JSON.stringify(W.calls.biometric));
    ok(!pinUp() && !card(), 'and nothing else is asked');
  }
  {
    const W = stubWallet({ face: true, faceSays: 'cancel', pin: '4321' });
    await fresh(W);
    let through = 0;
    A.tillGate(() => { through += 1; }, 'To open the till.');
    await settle();
    ok(pinUp() && /ENTER YOUR PIN/.test(A._pinEl.textContent) && /To open the till\./.test(A._pinEl.textContent),
      'a face that does not scan, with a PIN: the PIN pad, saying why');
    await typePin('1111');
    ok(pinUp() && through === 0 && /Wrong PIN/.test(A._pinEl.textContent), 'a wrong PIN: still asked, Wrong PIN');
    await typePin('4321');
    ok(!pinUp() && through === 1, 'the right PIN: through, the pad down');
  }
  {
    const W = stubWallet({ pin: '2468' });
    await fresh(W);
    let through = 0;
    A.tillGate(() => { through += 1; }, 'To open the till.');
    await settle();
    ok(pinUp() && W.calls.biometric.length === 0, 'a PIN with FACE ID LOCK off: the pad, no face asked');
    await typePin('2468');
    eq(through, 1, 'and the PIN opens it');
  }

  // ---- 1b. the lock is the keeper's: nobody holding the till sets one there -------------------------------------------
  /* A new merchant phone is usually empty. Opened through SET A LOCK FIRST, the first sale's PAID used to bring up SECURE FOXY
   * over the till, and its SET A FOXY PIN replaced the keeper's PIN with no check: the cashier then closed the till with their
   * own PIN and was in the full wallet. Now SECURE FOXY never comes up over a till, the lock set at the opening is the answer
   * to it, a new PIN asks the one already set, and a till that has lost its lock asks the phone's own passcode or face. */
  for (const variant of ['pin', 'face']) {
    const W = stubWallet({});
    W.bridged = () => true;
    try { w.localStorage.removeItem('foxy.secure.asked'); } catch (e) {}
    await fresh(W, { balSats: 0 });
    A.tillGate(() => A.tillOpen(), 'To open the till.');
    await settle();
    if (variant === 'pin') {
      press(A._blockedEl, 'CREATE PIN'); await settle();
      await typePinAs('1111', 'NEXT'); await typePinAs('1111', 'NEXT');
      press(A._blockedEl, 'SET THE PIN'); await settle();
    } else {
      press(A._blockedEl, 'USE FACE ID'); await settle();
    }
    await noTips(); await settle();
    ok(A.state.till && A.state.till.role === 'keeper', variant + ': an empty wallet’s till opened through SET A LOCK FIRST');
    let asked = null;
    try { asked = w.localStorage.getItem('foxy.secure.asked'); } catch (e) {}
    ok(!!asked, variant + ': the lock set there answers SECURE FOXY');
    // the first sale, PAID, DISMISS: whatever SECURE FOXY's own record says, it is not shown over the till
    try { w.localStorage.removeItem('foxy.secure.asked'); } catch (e) {}
    const was = A.balNow;
    A.balNow = () => ({ sats: 2100 });
    A.setState({ balSats: 2100, screen: 'paid', stack: [], recv: { live: 'in' }, recvResolved: true }); await settle();
    V().dismissPaid(); await wait(1300); await settle();
    ok(!/SECURE FOXY/.test(card()) && !!A.state.till, variant + ': PAID dismissed in the till: no SECURE FOXY over it', card().slice(0, 40));
    A.offerSecureFoxy(); await settle();
    ok(!/SECURE FOXY/.test(card()), variant + ': nor when it is asked for directly while the till is up');
    eq(W.calls.pinSets || [], variant === 'pin' ? ['1111'] : [], variant + ': the keeper’s PIN set once, and only by the keeper');
    // the close, with a face that does not scan: the keeper's PIN where there is one, and nothing at all with Face ID only
    W.opt.faceSays = 'no';
    A.tillGate(() => A.tillEnd(), 'To close the till.'); await settle(); await settle();
    if (variant === 'pin') {
      ok(pinUp() && /ENTER YOUR PIN/.test(A._pinEl.textContent), 'pin: closing asks the keeper’s PIN');
      await typePin('9999');
      ok(!!A.state.till && W.calls.keeperCloses === 0, 'pin: a cashier’s PIN does not close it');
      A.pinDismiss();
    } else {
      ok(!pinUp() && !card() && !!A.state.till && W.calls.keeperCloses === 0, 'face: a face refused, no pad and no card: the till stays');
    }
    A.balNow = was;
    shutCard();
    if (A.state.till) { A.tillEnd(); await settle(); }
    try { w.localStorage.removeItem('foxy.secure.asked'); } catch (e) {}
    A.setState({ balSats: 2100 }); A.balNow = () => ({ sats: 2100 });
    A.offerSecureFoxy(); await settle();
    /* The owner's rule (56cb2add): a protection already chosen is the answer to SECURE FOXY. The PIN or Face ID set at SET A LOCK
     * FIRST is that answer, so once the till is closed SECURE FOXY does not come either, and it is written down as asked. */
    let askedAfter = null;
    try { askedAfter = w.localStorage.getItem('foxy.secure.asked'); } catch (e) {}
    ok(!/SECURE FOXY/.test(card()) && !!askedAfter, variant + ': once the till is closed SECURE FOXY does not come: the lock set at the opening answered it',
      card().slice(0, 30));
    if (variant === 'pin') {
      /* SECURE FOXY's SET A FOXY PIN with a PIN already set (a card drawn before the PIN was set, then pressed): the PIN already set
       * is asked first, and a wrong one changes nothing. The card is drawn with the PIN hidden from it, as for somebody never asked. */
      const pinNow = W.opt.pin;
      W.opt.pin = '';
      try { w.localStorage.removeItem('foxy.secure.asked'); } catch (e) {}
      A.offerSecureFoxy(); await settle();
      W.opt.pin = pinNow;
      ok(/SECURE FOXY/.test(card()), 'pin: SECURE FOXY drawn while no PIN was set', card().slice(0, 30));
      press(A._blockedEl, 'SET A FOXY PIN'); await settle(); await settle();
      ok(pinUp() && /ENTER YOUR PIN/.test(A._pinEl.textContent) && /To change your PIN\./.test(A._pinEl.textContent),
        'SET A FOXY PIN with a PIN set: ENTER YOUR PIN first', pinUp() ? A._pinEl.textContent.slice(0, 50) : card().slice(0, 50));
      await typePin('9999');
      ok(pinUp() && !/CHOOSE A PIN/.test(A._pinEl.textContent), 'a wrong PIN: no CHOOSE A PIN');
      await typePin('1111');
      ok(pinUp() && /CHOOSE A PIN/.test(A._pinEl.textContent), 'the right PIN: then CHOOSE A PIN');
      press(A._pinEl, 'CANCEL'); await settle();
    }
    A.balNow = was;
    shutCard();
    if (A._pinEl) A.pinDismiss();
  }
  for (const pill of ['USE FACE ID', 'CREATE PIN']) {
    /* POINT OF SALE tapped within a second of PAID's DISMISS: SECURE FOXY, due then, waits behind SET A LOCK FIRST, and the queue
     * used to draw it over the till once the lock was set. It is dropped as the queue is drawn. */
    const W = stubWallet({});
    W.bridged = () => true;
    try { w.localStorage.removeItem('foxy.secure.asked'); } catch (e) {}
    await fresh(W, { balSats: 2100 });
    const was = A.balNow;
    A.balNow = () => ({ sats: 2100 });
    A.tillGate(() => A.tillOpen(), 'To open the till.'); await settle();
    A.offerSecureFoxy(); await settle();
    ok((A._cardQueue || []).some((c) => c.kind === 'secureFoxy') && /SET A LOCK FIRST/.test(card()),
      'queued: SECURE FOXY waits behind SET A LOCK FIRST (' + pill + ')', JSON.stringify((A._cardQueue || []).map((c) => c.kind)));
    press(A._blockedEl, pill); await settle();
    /* (held back while the lock is set: drawn as SET A LOCK FIRST closed, on a slow Mac it came up in place of IF YOU FORGET THIS PIN,
     * and SET THE PIN was never pressed; the flake of Build 30's runs) */
    ok(!(A._cardQueue || []).some((c) => c.kind === 'secureFoxy') && A._blockedKind !== 'secureFoxy',
      'queued: SECURE FOXY is held back while the lock is set, so it cannot come up in its place (' + pill + ')', JSON.stringify((A._cardQueue || []).map((c) => c.kind)));
    if (pill === 'CREATE PIN') {
      await typePinAs('1111', 'NEXT'); await typePinAs('1111', 'NEXT');
      press(A._blockedEl, 'SET THE PIN'); await settle();
    }
    await wait(300); await settle(); await noTips(); await wait(300); await settle();
    ok(!!A.state.till && !/SECURE FOXY/.test(card()) && !(A._cardQueue || []).some((c) => c.kind === 'secureFoxy'),
      'queued: the till opens with no SECURE FOXY over it, and none left waiting (' + pill + ')',
      JSON.stringify({ till: !!A.state.till, card: card().slice(0, 30), kind: A._blockedKind || '', queue: (A._cardQueue || []).map((c) => c.kind), pad: pinUp() ? A._pinEl.textContent.slice(0, 30) : '', screen: A.state.screen }));
    A.balNow = was;
    shutCard();
    if (A._pinEl) A.pinDismiss();
    if (A.state.till) { A.tillEnd(); await settle(); }
  }
  {
    // the PIN given up (CANCEL on CHOOSE A PIN): the SECURE FOXY held back is put back, not lost
    const W = stubWallet({});
    W.bridged = () => true;
    try { w.localStorage.removeItem('foxy.secure.asked'); } catch (e) {}
    await fresh(W, { balSats: 2100 });
    const was = A.balNow;
    A.balNow = () => ({ sats: 2100 });
    A.tillGate(() => A.tillOpen(), 'To open the till.'); await settle();
    A.offerSecureFoxy(); await settle();
    press(A._blockedEl, 'CREATE PIN'); await settle();
    if (pinUp()) press(A._pinEl, 'CANCEL');
    await wait(300); await settle();
    ok(!A.state.till && (A._blockedKind === 'secureFoxy' || (A._cardQueue || []).some((c) => c.kind === 'secureFoxy')),
      'queued: the PIN given up, SECURE FOXY is put back', JSON.stringify({ kind: A._blockedKind || '', queue: (A._cardQueue || []).map((c) => c.kind) }));
    A.balNow = was;
    shutCard(); shutCard();
    if (A._pinEl) A.pinDismiss();
  }
  {
    // a till that has lost its lock: closing it and the cashier codes ask the phone's own passcode or face, never SET A LOCK FIRST
    const W = stubWallet({ pin: '1111' });
    await keeperTill(W); await noTips();
    W.opt.pin = '';
    W.opt.faceSays = 'no';
    A.tillGate(() => A.tillEnd(), 'To close the till.'); await settle(); await settle();
    ok(!/SET A LOCK FIRST/.test(card()) && !pinUp() && !!A.state.till, 'no lock, closing: no CREATE PIN or USE FACE ID offered', card().slice(0, 40));
    const last = W.calls.biometric[W.calls.biometric.length - 1] || [];
    ok(/close the till/i.test(String(last[0])) && last[1] === true, 'the phone’s own check is asked, its passcode allowed', JSON.stringify(last));
    V().amtCodeTap(); await settle(); await settle();
    ok(!/SET A LOCK FIRST/.test(card()) && A.state.tillList !== 'codes', 'nor for the cashier codes, refused by the phone: no codes', card().slice(0, 40));
    W.opt.faceSays = 'unavailable';
    A.tillGate(() => A.tillEnd(), 'To close the till.'); await settle(); await settle();
    ok(!!A.state.till, 'a phone that cannot check: the till stays');
    W.opt.faceSays = 'yes';
    A.tillGate(() => A.tillEnd(), 'To close the till.'); await settle(); await settle();
    ok(!A.state.till && W.calls.keeperCloses === 1, 'the keeper says yes: closed');
  }
  {
    // CREATE PIN given up inside the 700 ms after "Those did not match": nothing comes back and nothing opens
    const W = stubWallet({});
    await fresh(W);
    let through = 0;
    A.tillGate(() => { through += 1; }, 'To open the till.');
    await settle();
    press(A._blockedEl, 'CREATE PIN'); await settle();
    await typePinAs('1234', 'NEXT');
    await typePinAs('4321', 'NEXT');
    press(A._pinEl, 'CANCEL'); await settle();
    await wait(800); await settle();
    ok(!pinUp() && through === 0, 'a set-up given up just after a mismatch: the pad does not come back', pinUp() ? A._pinEl.textContent.slice(0, 30) : '');
  }

  // ---- 2. the rows ----------------------------------------------------------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await fresh(W, { open0: true });
    const labels = () => V().menuItems.map((m) => m.label);
    await openAllMenuSections(A);
    let l = labels();
    ok(l.indexOf('TOOLS') > l.indexOf('MINTS') && l.indexOf('TOOLS') < l.indexOf('SECURITY') && l.indexOf('SECURITY') < l.indexOf('SETTINGS') && l.indexOf('POINT OF SALE') === l.indexOf('TOOLS') + 1
       && l.indexOf('SPLIT A BILL') === l.indexOf('TOOLS') + 2 && l.indexOf('CASHIER CODE') < 0 && l.indexOf('RESTORE LOST CARD') > l.indexOf('SECURITY') && l.indexOf('RESTORE LOST CARD') < l.indexOf('SETTINGS'),
      'TOOLS, tapped open, between MINTS and SECURITY: POINT OF SALE, SPLIT A BILL; no CASHIER CODE row (that is the till’s own screen’s); RESTORE LOST CARD is SECURITY’s', l.join(', '));
    V().menuItems.find((m) => m.label === 'TOOLS').tap(); await settle();
    l = labels();
    ok(l.indexOf('POINT OF SALE') < 0 && l.indexOf('SPLIT A BILL') < 0 && A.state.open0 === true, 'TOOLS tapped shut: its rows go, and the drawer stays', l.join(', '));
    V().menuItems.find((m) => m.label === 'TOOLS').tap(); await settle();
    l = labels();
    ok(l.indexOf('POINT OF SALE') === l.indexOf('TOOLS') + 1 && A.state.open0 === true, 'and open again', l.join(', '));
    ok(V().menuItems.find((m) => m.label === 'POINT OF SALE').indent === '10px', 'indented as every section’s rows are');
    ok(l.indexOf('RESTORE LOST CARD') === l.indexOf('RESTORE') + 1 && V().menuItems.find((m) => m.label === 'RESTORE LOST CARD').indent === '10px',
      'RESTORE LOST CARD sits under SETTINGS after RESTORE, indented');
    // SETTINGS opened again after it was tapped shut scrolls the drawer to its end, where its rows unfold (19-update-keypad-balance.js `syncMenuScroll`)
    {
      const drawer = w.document.querySelector('[data-menu-drawer]');
      const scrolled = [];
      if (drawer) drawer.scrollTo = (o) => scrolled.push(o && o.top);
      A.setState({ menuShut: { settings: true } }); await settle();
      ok(scrolled.length === 0, 'tapping SETTINGS shut does not scroll', String(scrolled.length));
      A.setState({ menuShut: { settings: false } }); await settle(); await settle();
      ok(!!drawer && scrolled.length >= 1, 'opening SETTINGS again scrolls the drawer to its end', JSON.stringify([!!drawer, scrolled]));
      A.setState({ menuShut: { tools: true } }); await settle();
      const n = scrolled.length;
      A.setState({ menuShut: { tools: false } }); await settle();
      ok(scrolled.length === n, 'opening TOOLS does not', String(scrolled.length - n));
    }
    ok(/POINT OF SALE/.test(textOf(w)) && !/CASHIER CODE/.test(textOf(w)), 'and drawn in the drawer, with no CASHIER CODE row anywhere in it');
    V().menuItems.find((m) => m.label === 'POINT OF SALE').tap();
    await settle();
    ok(pinUp() && !A.state.open0, 'POINT OF SALE: the drawer shuts and the lock is asked');
    await typePin('2468');
    ok(tipsAsked() && !A.state.till, 'past the lock (and the mint questions, none here): ACCEPT TIPS? before the till');
    await noTips();
    ok(A.state.till && A.state.till.role === 'keeper' && tillAmount(), 'NO: the keeper’s till, on SET AMOUNT');
    ok(A.state.till.tips && A.state.till.tips.on === false && W.calls.tipsSet.length === 1 && W.calls.tipsSet[0].on === false, 'with tips off, kept with the till');
  }

  // ---- 3. the keeper's till -----------------------------------------------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await keeperTill(W);
    const v = V();
    ok(v.isAmount && !v.isHome, 'the till: SET AMOUNT, not home');
    eq([A.state.flow, v.amountTitle, v.amountSubtitle], ['receive', 'POS MODE', 'How much to receive?'], 'in receive, titled POS MODE');
    ok(v.amtCodeShown === true && typeof v.amtCodeTap === 'function', 'with CASHIER CODE as a third button up top, the keeper’s');
    v.amtCodeTap(); await settle();
    ok(pinUp(), 'which asks the lock first');
    await typePin('2468');
    ok(A.state.screen === 'switchMint' && A.state.tillList === 'codes' && !stage(), 'and then shows CASHIER CODES, the list');
    A.back(); await settle();
    ok(tillAmount(), 'back off it is the till again');
    eq(v.amtBackPath, 'M6 6l12 12M18 6L6 18', 'the top left is an X');
    ok(v.amtHistShown && !v.hideSkip, 'HISTORY at the top right');
    const t = textOf(w);
    ok(/POS MODE/.test(t) && !/SET AMOUNT/.test(t) && !/MENU/.test(t) && !/PASTE/.test(t) && !/SCAN/.test(t), 'drawn as POS MODE: no MENU, no SCAN, no PASTE', t.slice(0, 120));
    ok(!/50,000/.test(t), 'and no balance');
    ok(!!w.document.querySelector('[aria-label="History"]'), 'the HISTORY button is drawn');
    w.document.querySelector('[aria-label="History"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    eq([A.state.screen, A.state.stack], ['history', ['amount']], 'HISTORY opens this session’s list');
    A.back(); await settle();
    ok(tillAmount(), 'and back is the till again');
    // outside the till the same screen is as it was
    await fresh(W, { screen: 'amount', stack: ['home'], flow: 'receive', amount: '', unit: 'USD' });
    const v2 = V();
    ok(v2.amtBackPath === 'M19.5 12H5m0 0 6-6m-6 6 6 6' && !v2.amtHistShown && v2.hideSkip, 'outside the till: the back arrow, no HISTORY');
  }

  // ---- 4. every road home ends at the till ----------------------------------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    const roads = [
      ['closeReceive', async () => { A.setState({ screen: 'confirm', stack: ['amount'], amount: '5.00' }); await settle(); A.closeReceive(); }],
      ['dismissPending', async () => { A.setState({ screen: 'confirm', stack: ['amount'] }); await settle(); A.dismissPending(); await wait(450); }],
      ['PAID’s DISMISS', async () => { A.setState({ screen: 'paid', stack: [], recv: { live: 'in' }, recvResolved: true }); await settle(); V().dismissPaid(); await wait(560); }],
      ['a card’s CLOSE (blockedClose)', async () => { A.setState({ screen: 'confirm', stack: ['amount'] }); await settle(); V().blockedClose(); }],
      ['Back with nothing behind', async () => { A.setState({ screen: 'confirm', stack: [] }); await settle(); A.back(); }],
      ['a flow’s own screen: home', async () => { A.setState({ screen: 'home', stack: [] }); }],
      ['a mint answering again (walletReady)', async () => { try { A.walletReady({ name: 'forge.example.com' }); } catch (e) {} }],
    ];
    for (const [name, go] of roads) {
      await keeperTill(W);
      await go();
      await settle();
      ok(!!A.state.till && tillAmount(), name + ': the till’s SET AMOUNT', JSON.stringify([A.state.screen, A.state.flow, A.state.stack]));
    }
    // dismissPending's confirmation lands a second later: on the till, not home, and DISMISS brings it back
    await keeperTill(W);
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    A.dismissPending();
    await wait(1500); await settle();
    eq(A.state.screen, 'paid', 'dismissPending: PAID a beat after the till');
    // home is never drawn: the render maps it before the state is put right
    await keeperTill(W);
    A.state.screen = 'home';
    const v = A.renderVals();
    ok(!v.isHome && v.isAmount, 'a render with screen home in the till draws SET AMOUNT');
    A.state.screen = 'amount';
  }

  // ---- 5. HISTORY in the till -------------------------------------------------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await keeperTill(W);
    const since = A.state.till.since;
    const at = (ms) => new Date(ms).toISOString();
    W.rows = [
      { hash: 'old-in', dir: 'in', sats: 900, at: at(since - 60000), settled: true, mint: MINT },
      { hash: 'new-in', dir: 'in', sats: 1200, at: at(since + 5000), settled: true, mint: MINT },
      { hash: 'new-out', dir: 'out', sats: 300, at: at(since + 6000), settled: true, mint: MINT },
      { hash: 'new-till', dir: 'in', sats: 700, at: at(since + 7000), settled: true, mint: MINT, till: true, who: 'cashier' },
    ];
    A.loadHistory(); await settle(); await settle();
    A.setState({ screen: 'history', stack: ['amount'] }); await settle();
    const v = V();
    const rows = v.historyGroups.reduce((a, g) => a.concat(g.items), []);
    // 1,200 and 700 sats at $ 80,000: $ 0.96 and $ 0.56
    eq(rows.map((r) => r.amtText.replace(/[^0-9.]/g, '')).sort(), ['0.56', '0.96'],'the keeper’s session: money in since it opened, nothing before, nothing out');
    eq([v.histTitle, !!v.histFabs, v.histAuditShown, !!v.histTabsShown, v.histClearVis], ['THIS SESSION', false, false, false, 'hidden'],
      'THIS SESSION: no filters, no books, no tabs, no clearing');
    ok(rows.every((r) => r.balText === ''), 'no running balance on a row');
    const before = JSON.stringify([A.state.screen, A.state.stack]);
    rows.forEach((r) => r.open());
    await settle();
    eq(JSON.stringify([A.state.screen, A.state.stack]), before, 'a row opens nothing');
    const t = textOf(w);
    ok(/THIS SESSION/.test(t) && !/RECEIVED/.test(t) && !/\bSENT\b/.test(t), 'drawn: THIS SESSION, no ALL / RECEIVED / SENT', t.slice(0, 160));
    ok(!/ADDS UP|DOES NOT ADD UP/.test(t), 'and no books');
  }
  {
    const W = stubWallet({});
    await cashierTill(W);
    const since = A.state.till.since;
    const at = (ms) => new Date(ms).toISOString();
    W.rows = [
      { hash: 'own-in', dir: 'in', sats: 5000, at: at(since + 2000), settled: true, mint: KEEPER_MINT },
      { hash: 't1', dir: 'in', sats: 410, at: at(since + 3000), settled: true, mint: KEEPER_MINT, till: true, who: 'cashier', tillSent: true, forKeeper: true },
      { hash: 't2', dir: 'in', sats: 520, at: at(since + 4000), settled: true, mint: KEEPER_MINT, till: true, who: 'cashier', tillSent: false, forKeeper: true },
    ];
    A.loadHistory(); await settle(); await settle();
    A.setState({ screen: 'history', stack: ['amount'] }); await settle();
    const rows = V().historyGroups.reduce((a, g) => a.concat(g.items), []);
    eq(rows.map((r) => r.line2).sort(), ['SENDING…', 'SENT TO KEEPER'].sort(), 'the cashier’s session: the till’s rows only, each sent or sending');
    ok(!/5,000/.test(textOf(w)), 'and none of this phone’s own money');
    // the books: the keeper's money was never this phone's, so 5,000 sats held are accounted for by the one row of its own
    A.setState({ balSats: 5000, historyComplete: true }); await settle();
    const au = A.histAudit();
    ok(au.whole && au.off === 0, 'this phone’s books leave the keeper’s rows out, and add up', JSON.stringify({ whole: au.whole, off: au.off }));
  }

  {
    /* M-a (review 2, round 2): the payer's row of a payment a till took for its keeper as no sale says so, and its detail
     * says NOT PAID: it read as an ordinary payment that went through */
    const W = stubWallet({});
    await fresh(W);
    W.rows = [{ hash: 'kept-1', dir: 'out', sats: 1000, at: new Date(Date.now() - 1000).toISOString(), settled: true, mint: MINT, tillKept: true },
      { hash: 'paid-1', dir: 'out', sats: 300, at: new Date(Date.now() - 2000).toISOString(), settled: true, mint: MINT }];
    A.loadHistory(); await settle(); await settle();
    A.setState({ screen: 'history', stack: ['home'] }); await settle();
    const rows = V().historyGroups.reduce((a, g) => a.concat(g.items), []);
    const kept = rows.find((r) => /₿ 1,000/.test(String(r.amtSub || ''))) || {};
    const plain = rows.find((r) => /₿ 300/.test(String(r.amtSub || ''))) || {};
    ok(kept.metaRail === 'Not paid · the shop has it' && plain.metaRail !== 'Not paid · the shop has it',
      'M-a: the payer’s row of a payment a till kept for its shop says “Not paid · the shop has it”', JSON.stringify({ kept: kept.metaRail, plain: plain.metaRail }));
    W.rows = [];
  }

  // ---- 6. the cashier joins ---------------------------------------------------------------------------
  {
    const W = stubWallet({});
    await fresh(W, { screen: 'sendScan', stack: ['home'], flow: 'send' });
    const pass = passOf();
    ok(A.acceptTarget(codeOf(pass)) === true, 'a cashier code scanned is taken');
    await settle();
    const c = card();
    ok(/WORK THE TILL\?/.test(c), 'WORK THE TILL?', c.slice(0, 40));
    ok(c.indexOf('keeper.example.org') >= 0, 'with the keeper’s mint');
    ok(/Money you take is locked to the keeper and sent to them\. This phone never holds it\./.test(c), 'what happens to the money');
    ok(/Your own money is hidden until you leave\./.test(c), 'and to this phone’s own');
    ok(/Expires [A-Z][a-z]{2}, \d{1,2}:\d{2} [AP]M/.test(c), 'and when it runs out', c);
    ok(/START/.test(c) && /BACK/.test(c), 'START, or BACK');
    eq(W.calls.joins.length, 0, 'nothing joined yet');
    press(A._blockedEl, 'START');
    await settle(); await settle();
    eq(W.calls.joins.length, 1, 'START joins through the wallet');
    ok(A.state.till && A.state.till.role === 'cashier' && A.state.till.pass.id === pass.id && tillAmount(), 'and this phone is the keeper’s till, on SET AMOUNT');
    ok(!stage(), 'the connecting screen is down');
    ok(A.state.till.since === W.cashier.since, 'the session from the wallet’s own moment of joining');
  }
  {
    const W = stubWallet({});
    await fresh(W, { screen: 'sendScan', stack: ['home'], flow: 'send' });
    A.acceptTarget(codeOf(passOf({ exp: Math.floor(Date.now() / 1000) - 5 })));
    await settle();
    ok(/THAT CODE WON’T WORK/.test(card()) && !A.state.till, 'a code run out: said no to, no till');
    ok(/That cashier code has expired\. Ask for a new one\./.test(card()), 'in the wallet’s words for it', card());
    shutCard();
    W.passes = [passOf()];
    A.acceptTarget(codeOf(passOf()));
    await settle();
    ok(/THIS PHONE’S OWN CODE/.test(card()) && !A.state.till, 'this phone’s own code: said no to');
    shutCard();
  }
  {
    const W = stubWallet({ joinFails: true });
    await fresh(W, { screen: 'sendScan', stack: ['home'], flow: 'send' });
    A.acceptTarget(codeOf(passOf()));
    await settle();
    press(A._blockedEl, 'START');
    await settle(); await settle();
    ok(!A.state.till && W.calls.leaves === 1 && toasts.some((m) => /did not answer/.test(m)), 'a join that fails: no till, the wallet’s row let go, said why');
  }
  {
    // a code scanned while the wallet still works another that has not ended (outside the till: a relaunch that could not get back)
    const W = stubWallet({});
    await fresh(W, { screen: 'sendScan', stack: ['home'], flow: 'send' });
    const held = passOf();
    W.cashier = { pass: held, since: Date.now() - 5000 };
    W.mintUrl = OWN_MINT;
    toasts = [];
    ok(A.acceptTarget(codeOf(passOf({ id: '2222222222222222' }))) === false, 'a second code while one has not ended is not taken');
    await settle();
    const c = card();
    ok(/ANOTHER TILL IS OPEN/.test(c) && !/WORK THE TILL\?/.test(c), 'it says another till is open, and asks nothing about the new one', c.slice(0, 60));
    ok(c.indexOf('keeper.example.org') >= 0 && /Leave that till before working this one\./.test(c), 'naming the till still worked, and what to do', c);
    ok(/BACK TO THAT TILL/.test(c) && /BACK/.test(c) && W.calls.joins.length === 0 && W.calls.leaves === 0, 'BACK TO THAT TILL or BACK; nothing joined, nothing left');
    press(A._blockedEl, 'BACK TO THAT TILL');
    await settle(); await settle();
    ok(A.state.till && A.state.till.role === 'cashier' && A.state.till.pass.id === held.id && W.calls.leaves === 0 && tillAmount(),
      'BACK TO THAT TILL: into the till it still works, on SET AMOUNT', JSON.stringify(A.state.till && A.state.till.pass.id));
  }
  {
    // the same code scanned again while the wallet still works it: asked as ever, and START goes back into it
    const W = stubWallet({});
    await fresh(W, { screen: 'sendScan', stack: ['home'], flow: 'send' });
    const held = passOf();
    W.cashier = { pass: held, since: Date.now() - 5000 };
    W.mintUrl = OWN_MINT;
    ok(A.acceptTarget(codeOf(held)) === true, 'the code worked, scanned again, is taken');
    await settle();
    ok(/WORK THE TILL\?/.test(card()) && !/ANOTHER TILL IS OPEN/.test(card()), 'and asked as ever, not said no to', card().slice(0, 40));
    press(A._blockedEl, 'START');
    await settle(); await settle();
    ok(A.state.till && A.state.till.pass.id === held.id && W.calls.leaves === 0, 'START: back in that till');
  }
  {
    // the wallet refusing a join for another till: the till it works is not let go
    const W = stubWallet({});
    await fresh(W, { screen: 'home' });
    const held = passOf();
    W.cashier = { pass: held, since: Date.now() - 5000 };
    W.mintUrl = OWN_MINT;
    toasts = [];
    A.tillJoinGo(passOf({ id: '3333333333333333' }), true);
    await settle(); await settle();
    ok(!A.state.till && W.calls.leaves === 0 && W.cashier && W.cashier.pass.id === held.id && toasts.some((m) => /another till/.test(m)),
      'a join the wallet refuses for another till: no till, the till worked kept, said why', JSON.stringify({ leaves: W.calls.leaves, toasts }));
  }

  {
    // a code that ran out while START was being pressed: the wallet's own words, read by the real wallet's `reason`
    const W = stubWallet({});
    await fresh(W, { screen: 'home' });
    W.reason = REAL.reason;
    W.tillJoin = () => Promise.reject(new Error('That cashier code has expired. Ask for a new one.'));
    toasts = [];
    A.tillJoinGo(passOf({ id: '4444444444444444' }), true);
    await settle(); await settle();
    ok(!A.state.till && toasts.indexOf('That cashier code has expired. Ask for a new one.') >= 0,
      'a code that ran out at START: said in its own words, not as a quote that expired', JSON.stringify(toasts));
  }
  {
    // and the real `reason` keeps the mint's own words for what it said, rewriting only a quote that expired
    const said = [REAL.reason(new Error('Quote expired')), REAL.reason(new Error('quote is expired')), REAL.reason(new Error('Invoice expired')),
      REAL.reason(new Error('That card code has expired.'))];
    ok(said[0] === 'That quote expired. Create a new one.' && said[1] === 'That quote expired. Create a new one.'
      && said[2] === 'Invoice expired' && said[3] === 'That card code has expired.',
      'reason: a quote that expired is said so; anything else that expired keeps its own words', JSON.stringify(said));
  }

  // ---- 7. receiving as a cashier ----------------------------------------------------------------------
  {
    const W = stubWallet({});
    await cashierTill(W);
    eq(A.walletNow('receive'), 'sat', 'the keeper’s unit, sats');
    A.railRequest(1000);
    await settle();
    const r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && r.opts.lockPub === LOCK && r.opts.purpose === 'till', 'a request: locked to the keeper’s key, named for the till', JSON.stringify(r && r.opts));
    eq(W.calls.primes, 0, 'and no key is taken from this phone’s pool');
    A.tapOnlyRequest(1000);
    const t = W.calls.requests[W.calls.requests.length - 1];
    ok(t && t.opts.lockPub === LOCK && t.opts.purpose === 'till', 'a tap’s request: the same', JSON.stringify(t && t.opts));
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    A.openReceiveNow(); await settle();
    const inv = W.calls.invoices[W.calls.invoices.length - 1];
    ok(inv && inv.opts && inv.opts.lockPub === LOCK, 'an invoice: its ecash locked to the keeper’s key', JSON.stringify(inv && inv.opts));
    const v = V();
    // (the keeper, 2026-12-04: a cashier's till takes a card, online, its ecash locked to the keeper: section 33)
    eq(v.recvCardShown, true, 'CARD at a cashier’s till, online');
    let sheet = 0;
    const was = A.chooseFrom;
    A.chooseFrom = (title, rows) => { sheet += 1; A._sheetRows = typeof rows === 'function' ? rows() : rows; };
    A.pickRecvWallet();
    eq(sheet, 0, 'WALLET opens no sheet of this phone’s balances');
    A.ocCan = () => true;
    A.chooseRail('LIGHTNING', () => {});
    ok(sheet === 1 && A._sheetRows.every((x) => x.label !== 'ON-CHAIN'), 'NETWORK offers no on chain', JSON.stringify((A._sheetRows || []).map((x) => x.label)));
    A.chooseFrom = was;
    delete A.ocCan;
    // the payer’s listen: never in the till
    A._tapPaying = null; A._tapGot = false; A._tapQuietUntil = 0;
    A.setState({ screen: 'amount', stack: [] }); await settle();
    const p0 = W.calls.pays;
    A.syncTap(); await settle();
    eq(W.calls.pays - p0, 0, 'the till never listens to pay a merchant');
  }
  {
    const W = stubWallet({});
    const p = await cashierTill(W, passOf({ unit: 'usd' }));
    eq(A.walletNow('receive'), 'usd', 'a dollar keeper: the cashier asks in dollars');
    ok(A.recvPicked('usd') && !A.recvPicked('sat'), 'picked for it, not asked');
    A.setState({ amount: '5.00', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    A.openReceiveNow(); await settle();
    const inv = W.calls.invoices[W.calls.invoices.length - 1];
    ok(inv && inv.opts && inv.opts.unit === 'usd' && inv.opts.lockPub === p.lock && inv.amount === 500, 'a dollar invoice: 500 cents, locked to the keeper', JSON.stringify(inv));
  }
  {
    const W = stubWallet({ scanned: 'cashuBo2F0gaJhaUgA' });
    await cashierTill(W);
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    A.scanTokenToReceive(); await settle(); await settle();
    eq(W.calls.taken, ['cashuBo2F0gaJhaUgA'], 'SCAN on the receive screen: a token goes to the till’s own way in');
    ok(tillAmount() || A.state.screen === 'paid', 'and the receive screen closes onto the till');
    ok(A.acceptTarget('cashuBsecond') === true && W.calls.taken.length === 2, 'a token pasted: the same way in');
    /* a payment in the other unit that pays the sale: announced as taken, and the cashier told what it was worth in the
     * sale's unit */
    W.tillTakeToken = (t) => { W.calls.taken.push(t); return Promise.resolve({ hash: 'till-tok-2', sats: 5200, amount: 5200, unit: 'sat', short: false, notFor: '', value: 520, forUnit: 'usd', rate: 100000, asked: 500 }); };
    toasts = [];
    ok(A.acceptTarget('cashuBacross') === true, '(set-up) a token in sats for a dollar sale pasted');
    await settle(); await settle();
    ok(toasts.some((m) => m === '₿ 5,200 is worth $ 5.20. This sale is paid.'), 'sats that pay a dollar sale: the cashier is told what they were worth in dollars', JSON.stringify(toasts));
    // one in its own unit says nothing of worth
    W.tillTakeToken = (t) => { W.calls.taken.push(t); return Promise.resolve({ hash: 'till-tok-2b', sats: 0, amount: 500, unit: 'usd', short: false, notFor: '', value: 500, forUnit: 'usd', rate: 0, asked: 500 }); };
    toasts = [];
    ok(A.acceptTarget('cashuBsame') === true, '(set-up) a dollar token for a dollar sale pasted');
    await settle(); await settle();
    ok(!toasts.some((m) => /is worth/.test(m)), 'a payment in the sale’s own unit: no word of worth', JSON.stringify(toasts));
    /* a payment that does not pay its sale (short, in the other unit worth less, at a mint it did not name, no fresh price):
     * taken for the keeper, and said as NOT PAID, never announced as a payment, the whole price asked again */
    W.tillTakeToken = (t) => { W.calls.taken.push(t); return Promise.resolve({ hash: 'till-tok-3', sats: 500, amount: 500, unit: 'sat', short: true, value: 50, forUnit: 'usd', rate: 100000, asked: 500,
      notFor: 'That payment is ₿ 500, worth $ 0.50 at this till’s bitcoin price, and this sale is $ 5.00.' }); };
    toasts = [];
    shutCard();
    const wasSay = A.announcePayment;
    const announced = [];
    A.announcePayment = (ev) => { announced.push(ev.hash); };
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    ok(A.acceptTarget('cashuBotherunit') === true, '(set-up) a token in the other unit pasted');
    await settle(); await settle();
    A.announcePayment = wasSay;
    ok(/NOT PAID/.test(card()) && /worth \$ 0\.50 at this till’s bitcoin price, and this sale is \$ 5\.00\./.test(card()) && /It doesn’t pay this sale\./.test(card())
       && /Ask for the whole price in one payment\./.test(card()),
      'a payment worth less than its sale: NOT PAID, with what it was worth, and the cashier asks for the whole price', card());
    ok(announced.length === 0 && A.state.screen !== 'paid' && !toasts.some((m) => /so far|is worth/.test(m)), 'and nothing says it was paid, nor counts it toward the sale', JSON.stringify([announced, A.state.screen, toasts]));
    // a short one in its own unit: the same card, and no running total
    W.tillTakeToken = (t) => { W.calls.taken.push(t); return Promise.resolve({ hash: 'till-tok-4', sats: 300, amount: 300, unit: 'sat', short: true, value: 300, forUnit: 'sat', rate: 0, asked: 500,
      notFor: 'That payment is ₿ 300, and this sale is ₿ 500.' }); };
    toasts = [];
    shutCard();
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    ok(A.acceptTarget('cashuBshort') === true, '(set-up) a short token pasted');
    await settle(); await settle();
    ok(/NOT PAID/.test(card()) && /That payment is ₿ 300, and this sale is ₿ 500\./.test(card()) && !toasts.some((m) => /so far/.test(m)),
      'a short token: NOT PAID, with what it is against the price, and no total so far', JSON.stringify([card(), toasts]));
    shutCard();
    /* M1 (the keeper, 2026-11-19): a payment more than 2% under a sale the till asked for with no route, in sats at its
     * last price, is the cashier's to say: SHORT PAYMENT, TAKE AS PAID or NOT PAID. Nothing is taken until they answer. */
    const asked1 = { ask: true, till: true, unit: 'sat', amount: 1000, value: 1000, forUnit: 'sat', asked: 5000, priced: { usd: 500, rate: 100000 },
      words: 'Paid $ 1.00 of $ 5.00 (₿ 1,000 of ₿ 5,000).\nPriced offline at $ 100,000 a bitcoin.' };
    const shortCalls = [];
    W.tillTakeToken = (t, o) => {
      shortCalls.push(o ? o.short : '');
      if (!o) return Promise.resolve(asked1);
      return Promise.resolve({ hash: 'till-tok-5' + shortCalls.length, sats: 1000, amount: 1000, unit: 'sat', short: o.short !== 'paid', value: 1000, forUnit: 'sat', asked: 5000,
        notFor: o.short === 'paid' ? '' : 'That payment is ₿ 1,000, and this sale is ₿ 5,000.' });
    };
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    A.acceptTarget('cashuBshortask'); await settle(); await settle();
    ok(/SHORT PAYMENT/.test(card()) && /Paid \$ 1\.00 of \$ 5\.00 \(₿ 1,000 of ₿ 5,000\)\./.test(card()) && /Priced offline at \$ 100,000 a bitcoin\./.test(card()) && /Closing counts as NOT PAID\./.test(card())
       && /TAKE AS PAID/.test(card()) && /NOT PAID/.test(card()) && shortCalls.length === 1,
      'M1: a token more than 2% under a sale asked with no route: SHORT PAYMENT, with the price, TAKE AS PAID or NOT PAID', card());
    press(A._blockedEl, 'TAKE AS PAID'); await settle(); await settle();
    ok(shortCalls[1] === 'paid', 'M1: TAKE AS PAID takes it again as paid', JSON.stringify(shortCalls));
    shutCard();
    A.acceptTarget('cashuBshortask2'); await settle(); await settle();
    press(A._blockedEl, 'NOT PAID'); await settle(); await settle();
    ok(shortCalls[3] === 'not' && /NOT PAID/.test(card()) && /doesn’t pay this sale/.test(card()), 'M1: NOT PAID takes it again as not paid, and says so', JSON.stringify([shortCalls, card()]));
    shutCard();
    // by post: the wallet's question (stage 'ask') is the same card, and its answer goes back to the wallet
    let decided = null;
    A.requestPaidHere({ stage: 'ask', till: true, purpose: 'till', words: asked1.words, decide: (y) => { decided = y; } }); await settle();
    ok(/SHORT PAYMENT/.test(card()) && /\$ 100,000 a bitcoin/.test(card()), 'M1: a short post asks the cashier with the same card', card());
    press(A._blockedEl, 'TAKE AS PAID'); await settle(); await settle();
    ok(decided === true, 'M1: and TAKE AS PAID answers yes', String(decided));
    decided = null;
    A.requestPaidHere({ stage: 'ask', till: true, purpose: 'till', words: asked1.words, decide: (y) => { decided = y; } }); await settle();
    if (A._blockedEl) A._blockedEl.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await settle(); await settle();
    ok(decided === false, 'M1: a tap outside the card answers NOT PAID', String(decided));
    shutCard();
    toasts = [];
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    A.requestPaidHere({ stage: 'failed', till: true, purpose: 'till', tillNotSale: true, refused: 'x' }); await settle();
    ok(toasts.some((m) => m === 'Not paid. The sale still asks its whole price.') && !toasts.some((m) => /could not be redeemed/.test(m)),
      'M1: a post NOT PAID: the cashier is told the sale still asks its whole price, not that it could not be redeemed', JSON.stringify(toasts));
    shutCard();
    ok(A.acceptTarget('lnbc1invoice') === false && toasts.some((m) => /The till only receives/.test(m)), 'an invoice: the till only receives');
    ok(A.acceptTarget('creqAsomething') === false, 'a payment request: the same');
    ok(A.acceptTarget(codeOf(passOf({ id: '1111111111111111' }))) === false && toasts.some((m) => /Leave the till first/.test(m)), 'another cashier code: leave the till first');
    // PAID on a cashier's phone says where the money went
    A.setState({ screen: 'paid', recv: { live: 'in' }, recvResolved: true, paidPlace: null, payOut: false }); await settle(); await settle();
    ok(A.state.paidPlace && A.state.paidPlace.to === 'THE KEEPER' && /SENT TO/.test(textOf(w)) && /THE KEEPER/.test(textOf(w)), 'PAID: SENT TO THE KEEPER, not into a balance here', textOf(w).slice(0, 160));
  }
  {
    /* review of 9a4478a1, M1: the SHORT PAYMENT card follows the wallet's answer. Taken down when the wallet's clock
     * answers first, with a word; one card per payment asked about, in turn; ahead of any card already up. */
    const words = 'Paid $ 1.00 of $ 5.00 (₿ 1,000 of ₿ 5,000).\nPriced offline at $ 100,000 a bitcoin.';
    const walletAsk = (ms) => {
      const out = { result: undefined, late: [] };
      let said = false;
      out.decide = (yes) => { if (said) { out.late.push(yes); return; } said = true; w.clearTimeout(out.t); out.result = (yes === true); };
      out.t = w.setTimeout(() => out.decide(false), ms);
      return out;
    };
    const W = stubWallet({});
    await cashierTill(W);
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    // (the sale's own requests, as its screen made them: B4-H11 at a cashier's till takes only those as the sale's, VERIFY-E H12)
    A._tillSale = { key: A.tillSaleKey(), ids: ['r1', 'rA', 'rB', 'rQ', 'rX', 'rY'] };
    // U1: the wallet's clock answers NOT PAID; its 'failed' for that id takes the card down, and says so
    const a1 = walletAsk(60);
    A.requestPaidHere({ stage: 'ask', till: true, purpose: 'till', id: 'r1', words, decide: a1.decide }); await settle();
    const up1 = /SHORT PAYMENT/.test(card()) && /Paid \$ 1\.00 of \$ 5\.00/.test(card()) && /Closing counts as NOT PAID\./.test(card());
    await wait(120);
    toasts = [];
    A.requestPaidHere({ stage: 'failed', till: true, purpose: 'till', id: 'r1', tillNotSale: true, refused: 'x' }); await settle();
    ok(up1 && a1.result === false && !card() && toasts.length === 1 && /counts as NOT PAID/.test(toasts[0]),
      'M1 (U1): the wallet’s clock answering NOT PAID takes the card down, with one word that it was not taken as paid', JSON.stringify({ up1, card: card(), toasts }));
    shutCard();
    // U2: two asks at once: the first shown, the second waits its turn, each answered for itself
    const a = walletAsk(3000), b = walletAsk(3000);
    A.requestPaidHere({ stage: 'ask', till: true, purpose: 'till', id: 'rA', words: 'A: ' + words, decide: a.decide }); await settle();
    A.requestPaidHere({ stage: 'ask', till: true, purpose: 'till', id: 'rB', words: 'B: ' + words, decide: b.decide }); await settle();
    const firstShown = /A: /.test(card());
    press(A._blockedEl, 'TAKE AS PAID'); await settle(); await wait(300); await settle();
    const secondShown = /B: /.test(card());
    press(A._blockedEl, 'NOT PAID'); await settle(); await settle();
    ok(firstShown && secondShown && a.result === true && b.result === false && !card(),
      'M1 (U2): two short payments at once: one card each, in turn, each answered for itself', JSON.stringify({ firstShown, secondShown, A: a.result, B: b.result }));
    shutCard();
    // U3: another card up when the question comes: SHORT PAYMENT goes first, and the other card comes back after
    // (a kind the till shows: since FOXY-HIGH-15 any other is kept for after the till, 11-cards.js `tillLaterCard`)
    A.blockedCard('tillOther', { title: 'SOMETHING ELSE', reason: 'another card' }); await settle();
    const q = walletAsk(3000);
    A.requestPaidHere({ stage: 'ask', till: true, purpose: 'till', id: 'rQ', words, decide: q.decide }); await settle();
    const jumped = /SHORT PAYMENT/.test(card()) && !/SOMETHING ELSE/.test(card());
    press(A._blockedEl, 'TAKE AS PAID'); await settle(); await wait(300); await settle();
    ok(jumped && q.result === true && /SOMETHING ELSE/.test(card()),
      'M1 (U3): SHORT PAYMENT goes ahead of a card already up, which comes back once it is answered', JSON.stringify({ jumped, q: q.result, after: card().slice(0, 30) }));
    shutCard();
    // and a question still queued behind another when the wallet's answer comes is let go, not shown later
    const q1 = walletAsk(3000), q2 = walletAsk(50);
    A.requestPaidHere({ stage: 'ask', till: true, purpose: 'till', id: 'rX', words: 'X: ' + words, decide: q1.decide }); await settle();
    A.requestPaidHere({ stage: 'ask', till: true, purpose: 'till', id: 'rY', words: 'Y: ' + words, decide: q2.decide }); await settle();
    await wait(100);
    A.requestPaidHere({ stage: 'failed', till: true, purpose: 'till', id: 'rY', tillNotSale: true, refused: 'x' }); await settle();
    press(A._blockedEl, 'NOT PAID'); await settle(); await settle();
    ok(q2.result === false && q2.late.length === 0 && !/Y: /.test(card()) && q1.result === false,
      'M1: a question still waiting when the wallet answers it is never shown afterwards', JSON.stringify({ q2: q2.result, late: q2.late, card: card().slice(0, 20) }));
    shutCard();
  }
  {
    /* review of 9a4478a1, H1: a till row that is no sale (NOT PAID) is never raised as PAYMENT RECEIVED on the cashier's
     * phone, by post or by scan; and the sale's paying row after it, under its own hash, is */
    const W = stubWallet({});
    await cashierTill(W);
    W.rows = [];
    A._seenSeeded = true; A._seededFor = A.mintHost(); delete A._seenTx;
    A.loadHistory(); await settle(); await settle();
    const said = [];
    const wasAnnounce = A.announcePayment;
    A.announcePayment = (ev) => { said.push(String(ev.hash)); };
    const row = (o) => Object.assign({ dir: 'in', sats: 1000, at: Math.floor((Date.now() + 1000) / 1000), settled: true,
      mint: KEEPER_MINT, till: true, who: 'cashier', tillSent: false, forKeeper: true }, o);
    W.rows = [row({ hash: 'till-fpNo', tillNotSale: true })];
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    // (the sale's own request, as its screen made it: B4-H11 at a cashier's till, VERIFY-E H12)
    A._tillSale = { key: A.tillSaleKey(), ids: ['rq1', 'rq9'] };
    A.requestPaidHere({ stage: 'failed', till: true, purpose: 'till', id: 'rq1', tillNotSale: true, refused: 'x' }); await settle(); await settle();
    const afterNo = said.slice();
    W.rows = [row({ hash: 'till-rq1', sats: 5000, at: Math.floor((Date.now() + 3000) / 1000) }), row({ hash: 'till-fpNo', tillNotSale: true })];
    A.requestPaidHere({ stage: 'paid', till: true, purpose: 'till', id: 'rq1', unit: 'sat', amount: 5000, sats: 5000, result: { till: true, hash: 'till-rq1' } });
    await settle(); await settle();
    A.announcePayment = wasAnnounce;
    ok(afterNo.length === 0 && said.indexOf('till-rq1') >= 0 && said.indexOf('till-fpNo') < 0,
      'H1: a NOT PAID row is never raised; the paying row after it is', JSON.stringify(said));
    // with the page's own confirmation: no PAID screen for a NOT PAID post
    W.rows = [];
    delete A._seenTx; A._paidQueue = [];
    A.loadHistory(); await settle(); await settle();
    W.rows = [row({ hash: 'till-fp9', tillNotSale: true })];
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    A.requestPaidHere({ stage: 'failed', till: true, purpose: 'till', id: 'rq9', tillNotSale: true, refused: 'x' });
    await settle(); await settle(); await wait(300); await settle();
    ok(A.state.screen !== 'paid' && !/SENT TO THE KEEPER/.test(textOf(w)), 'H1: no PAID screen for a NOT PAID post', A.state.screen);
    // by scan: NOT PAID's card, and nothing that says PAID behind it
    W.rows = [];
    delete A._seenTx; A._paidQueue = [];
    A.loadHistory(); await settle(); await settle();
    W.tillTakeToken = (t, o) => {
      if (!o) return Promise.resolve({ ask: true, till: true, id: 'till-fp1', unit: 'sat', amount: 1000, value: 1000, forUnit: 'sat', asked: 5000, priced: { usd: 500, rate: 100000 }, words });
      W.rows = [row({ hash: 'till-fp1', tillNotSale: true })];
      return Promise.resolve({ hash: 'till-fp1', sats: 1000, amount: 1000, unit: 'sat', till: true, short: true, value: 1000, forUnit: 'sat', asked: 5000,
        notFor: 'That payment is ₿ 1,000, and this sale is ₿ 5,000.' });
    };
    const words = 'Paid $ 1.00 of $ 5.00 (₿ 1,000 of ₿ 5,000).\nPriced offline at $ 100,000 a bitcoin.';
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    A.tillTokenIn('cashuBshort'); await settle(); await settle();
    press(A._blockedEl, 'NOT PAID'); await settle(); await settle(); await wait(300); await settle();
    ok(/NOT PAID/.test(card()) && A.state.screen !== 'paid' && !/SENT TO THE KEEPER/.test(textOf(w)),
      'H1: by scan, NOT PAID: its card, and no PAID screen behind it', JSON.stringify({ screen: A.state.screen, card: card().slice(0, 30) }));
    shutCard();
    W.rows = [];
  }
  {
    /* F4a: outside the till, a token locked to a sale this phone asked for as a cashier is taken for that till's keeper
     * (the wallet's `tillLateToken`), never as this phone's own, and nothing says PAID here */
    const W = stubWallet({});
    await fresh(W);
    W.tillLateToken = (t) => t === 'cashuBlate';
    W.tillTakeToken = (t) => { W.calls.taken.push(t); return Promise.resolve({ hash: 'till-late', sats: 13, amount: 13, unit: 'sat', till: true, late: true, short: false, notFor: '' }); };
    const wasSay = A.announcePayment;
    const announced = [];
    A.announcePayment = (ev) => { announced.push(ev.hash); };
    ok(A.acceptTarget('cashuBlate') === true, '(set-up) a late token pasted outside the till');
    await settle(); await settle();
    A.announcePayment = wasSay;
    ok(W.calls.taken.indexOf('cashuBlate') >= 0 && announced.length === 0 && toasts.some((m) => /went to that till’s keeper/.test(m)),
      'F4a: a token for a sale of a till worked before goes to the till’s own way in, and to its keeper', JSON.stringify([W.calls.taken, toasts]));
    toasts = [];
    W.calls.taken = [];
    let pasted = '';
    const wasPaste = A.takeTokenFromPaste;
    A.takeTokenFromPaste = (t) => { pasted = t; };
    A.acceptTarget('cashuBmine'); await settle();
    A.takeTokenFromPaste = wasPaste;
    ok(pasted === 'cashuBmine' && W.calls.taken.length === 0, 'and any other token is taken as before', pasted);
  }
  {
    /* M1, the payer: a till's sale priced with no route, at a price more than 2% from this phone's, asks whether to go
     * ahead with both prices; within 2% nothing is asked */
    const W = stubWallet({});
    await fresh(W);
    W.lastPrice = () => ({ rate: 100000, at: Date.now(), ageMs: 0 });
    const req = { unit: 'sat', sats: 5556, amount: 5556, usd: 500, theirRate: 90000, mints: [MINT], transports: [], viaTap: false };
    A.setState({ screen: 'reqOffer', stack: ['home'], req: req }); await settle();
    ok(A.reqPriceAsk(req) === true && /PRICES DIFFER/.test(card()) && /\$ 5\.00 at \$ 90,000 a bitcoin, so they ask ₿ 5,556\./.test(card())
       && /Your price is \$ 100,000 a bitcoin, which makes it ₿ 5,000\./.test(card()) && /GO AHEAD/.test(card()) && /CANCEL/.test(card()),
      'M1: a till’s price 10% from this phone’s: PRICES DIFFER, both prices and both figures, GO AHEAD or CANCEL', card());
    press(A._blockedEl, 'GO AHEAD'); await settle();
    ok(!card() && A.state.screen === 'reqOffer' && A.state.req === req, 'M1: GO AHEAD leaves the offer to pay');
    A.reqPriceAsk(req); await settle();
    press(A._blockedEl, 'CANCEL'); await settle();
    ok(!card() && A.state.screen === 'home' && !A.state.req, 'M1: CANCEL leaves it', A.state.screen);
    const near = Object.assign({}, req, { theirRate: 98500, sats: 5077 });
    ok(A.reqPriceAsk(near) === false && !card(), 'M1: within 2%, nothing is asked');
    W.lastPrice = () => ({ rate: null, at: 0, ageMs: 0 });
    ok(A.reqPriceAsk(req) === false && !card(), 'M1: with no price on this phone, nothing to weigh, nothing is asked');
    ok(A.reqPriceAsk({ unit: 'sat', sats: 5000, amount: 5000, usd: 0, theirRate: 0, mints: [], transports: [] }) === false, 'M1: an ordinary request asks nothing');
    /* L2 (review of 9a4478a1): a request whose sats are not its dollars at its price is read as an ordinary one: no
     * dollars, no price, no card; and this phone's own price a day old weighs nothing */
    const PR = REAL_CTX.window.CashuTS.PaymentRequest;
    const forged = REAL.decodeRequest(new PR([], 'feed0001', 50000, 'sat', [MINT], '$5.00 · foxy1 usd=500 rate=90000', true).toEncodedRequest());
    const forged2 = REAL.decodeRequest(new PR([], 'feed0002', 50000, 'sat', [MINT], '$5.00 · foxy1 usd=500 rate=100000', true).toEncodedRequest());
    const honest = REAL.decodeRequest(new PR([], 'feed0003', 5556, 'sat', [MINT], '$5.00 · foxy1 usd=500 rate=90000', true).toEncodedRequest());
    W.lastPrice = () => ({ rate: 100000, at: Date.now(), ageMs: 0 });
    ok(forged.usd === 0 && forged.theirRate === 0 && forged2.usd === 0 && honest.usd === 500 && honest.theirRate === 90000
       && A.reqPriceAsk(forged) === false && A.reqPriceAsk(forged2) === false && !card(),
      'L2: 50,000 sats said to be $5.00 at $90,000 (or at this phone’s own price) are no dollars and no price: no card, an ordinary request', JSON.stringify([forged.usd, forged2.usd, honest.usd]));
    W.priceTooOld = (at) => Date.now() - Number(at) > 86400000;
    W.lastPrice = () => ({ rate: 100000, at: Date.now() - 2 * 86400000, ageMs: 2 * 86400000 });
    ok(A.reqPriceAsk(honest) === false && !card(), 'L2: this phone’s own price two days old weighs nothing: no card');
    W.lastPrice = () => ({ rate: 100000, at: Date.now(), ageMs: 0 });
    ok(A.reqPriceAsk(honest) === true && /GO AHEAD pays ₿ 5,556, which is \$ 5\.56 at your price\./.test(card()), 'and a fresh one weighs it, saying what GO AHEAD pays', card());
    shutCard();
  }
  {
    /* bridge F1: a stage's title and body are text, with <br> and <strong> the only tags kept: a cashier code's mint
     * address or a mint's own name with markup in it is shown as written */
    const W = stubWallet({});
    await fresh(W);
    A.stageScreen('rtStage', { title: 'Two<br>lines', body: 'https://evil.example/m<style>#x{}</style><div id="pwnS">x</div><img id="FOXY_DEBUG"> and <strong>bold</strong>', button: 'DONE' });
    await settle();
    const st = stage();
    ok(!!st && !w.document.getElementById('pwnS') && !st.querySelector('style') && !st.querySelector('img#FOXY_DEBUG') && !w.FOXY_DEBUG
       && /<div id="pwnS">x<\/div>/.test(st.textContent) && !!st.querySelector('strong') && st.querySelector('h1').innerHTML === 'Two<br>lines',
      'bridge F1: markup in a stage’s body is shown as text; <br> and <strong> still work', st ? st.innerHTML.slice(0, 120) : 'no stage');
    A.hideStage();
    const evil = 'https://evil.example/m<div id="pwnJ">x</div>';
    W.tillJoin = () => new Promise(() => {});
    A.tillJoinGo(passOf({ mint: evil }), true); await settle();
    ok(!!stage() && !w.document.getElementById('pwnJ') && stage().textContent.indexOf('<div id="pwnJ">') >= 0,
      'bridge F1: CONNECTING shows a cashier code’s mint address as text', stage() ? stage().textContent.slice(0, 80) : 'no stage');
    A.hideStage();
  }
  {
    const W = stubWallet({ pin: '2468' });
    await keeperTill(W);
    let pasted = '';
    A.takeTokenFromPaste = (t) => { pasted = t; };
    ok(A.acceptTarget('cashuBkeeper') === true && pasted === 'cashuBkeeper' && W.calls.taken.length === 0, 'the keeper’s till: a token into the keeper’s own wallet, as ever');
    delete A.takeTokenFromPaste;
    A.railRequest(800); await settle();
    const r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && !r.opts.lockPub && r.opts.purpose === 'receive', 'and its requests are this phone’s own', JSON.stringify(r && r.opts));
  }

  // ---- 8. the cashier's clock -------------------------------------------------------------------------
  {
    const W = stubWallet({});
    await cashierTill(W);
    ok(!!A._tillTickT, 'a cashier: the minute clock runs');
    await A.tillTick(); await settle();
    ok(!!A.state.till, 'a code still in date: nothing happens');
    W.cashier = null;
    await A.tillTick(); await settle(); await settle();
    ok(!A.state.till && A.state.screen === 'home', 'the code run out: out of the till, home');
    ok(toasts.indexOf('The cashier code has expired') >= 0, 'with "The cashier code has expired"', JSON.stringify(toasts));
    ok(W.calls.leaves === 1 && W.mintUrl === OWN_MINT, 'and back at this phone’s own mint');
    ok(!A._tillTickT, 'and the clock stops');
    await keeperTill(W);
    ok(!A._tillTickT, 'a keeper has no clock');
  }

  // ---- 9. closing --------------------------------------------------------------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await keeperTill(W);
    V().amtBack();
    await settle();
    ok(pinUp() && /To close the till\./.test(A._pinEl.textContent) && !!A.state.till, 'the keeper’s X: the lock is asked');
    await typePin('0000');
    ok(!!A.state.till, 'a wrong PIN: still in the till');
    await typePin('2468');
    ok(!A.state.till && A.state.screen === 'home', 'the right PIN: closed, home');
  }
  {
    const W = stubWallet({ face: true, faceSays: 'yes' });
    await keeperTill(W);
    V().amtBack();
    await settle(); await settle();
    ok(!A.state.till && W.calls.biometric.some((b) => /close the till/i.test(b[0])), 'Face ID: closed with a face');
  }
  {
    const W = stubWallet({ pin: '2468' });
    await cashierTill(W);
    V().amtBack();
    await settle();
    ok(!pinUp() && /LEAVE THE TILL\?/.test(card()), 'the cashier’s X: no PIN, LEAVE THE TILL?');
    ok(/Money already taken is still sent to the keeper\./.test(card()), 'saying the money still goes');
    press(A._blockedEl, 'BACK');
    await settle();
    ok(!!A.state.till && W.calls.leaves === 0, 'BACK: still in the till');
    V().amtBack(); await settle();
    press(A._blockedEl, 'LEAVE');
    await settle(); await settle();
    ok(!A.state.till && W.calls.leaves === 1 && A.state.screen === 'home', 'LEAVE: out, through the wallet, home');
  }

  // ---- 10. relaunch and wake --------------------------------------------------------------------------
  {
    const W = stubWallet({});
    await fresh(W);
    const p = passOf();
    const joined = Date.now() - 3600 * 1000;
    W.cashier = { pass: p, since: joined };
    W.mintUrl = OWN_MINT;
    const back = await A.tillResume();
    await settle();
    ok(back === true && A.state.till && A.state.till.role === 'cashier' && tillAmount(), 'a cashier’s till comes back after a relaunch');
    ok(W.calls.joins.length === 1 && W.mintUrl === KEEPER_MINT, 'onto the keeper’s mint first');
    ok(A.state.till.since === joined, 'its session from when it was joined');
  }
  {
    const W = stubWallet({});
    await fresh(W);
    const p = passOf();
    W.cashier = { pass: p, since: Date.now() };
    W.mintUrl = KEEPER_MINT;
    await A.tillResume(); await settle();
    ok(A.state.till && W.calls.joins.length === 0, 'already on the keeper’s mint: no join again');
  }
  {
    const W = stubWallet({ pin: '2468' });
    await fresh(W);
    const back = await A.tillResume();
    ok(back === false && !A.state.till, 'nothing on file (a keeper’s till is never kept): home');
    const l0 = W.calls.listens, d0 = W.calls.delivers;
    A.inboxWake();
    ok(W.calls.listens === l0 + 1 && W.calls.delivers === d0 + 1, 'on wake: the till’s inbox and outbox are asked');
  }

  // ---- 11. CASHIER CODE --------------------------------------------------------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await fresh(W);
    A.tillPassShow();
    await settle(); await settle();
    const s = stage();
    ok(s && s.getAttribute('data-stage') === 'tillPass' && /CASHIER CODE/.test(s.textContent), 'CASHIER CODE on the stage screen');
    ok(s && !!s.querySelector('[data-stage-qr]') && /^data:image/.test(s.querySelector('[data-stage-qr]').getAttribute('src') || ''), 'with the code drawn');
    ok(s && /Scan with Foxy\. Money they take is locked to this phone and sent here\./.test(s.textContent), 'and what it does');
    ok(s && /Expires [A-Z][a-z]{2}, /.test(s.textContent) && /DONE/.test(s.textContent), 'when it runs out, and DONE');
    ok(W.calls.passMakes === 1, 'made by the wallet');
    press(s, 'DONE'); await settle();
    ok(!stage(), 'DONE: down');
  }
  {
    const W = stubWallet({ pin: '2468', passFails: true });
    await fresh(W);
    A.tillPassShow();
    await settle(); await settle();
    ok(!stage() && /NO CASHIER CODE/.test(card()) && /Nothing was made\./.test(card()), 'a code that cannot be made: said, in the error card');
  }

  // ---- 12. the tap, the swipes, links -------------------------------------------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await keeperTill(W);
    A._tapAway = true; A._tapKeep = true; A._tapGot = true;
    A.syncTap(); await settle();
    ok(A._tapKeep === false && A._tapGot === false, 'a tap taken: let go on the till’s SET AMOUNT as on home');
    ok(A.fcSwipe('left') === false && A.state.screen === 'amount', 'the swipe to the card does nothing in the till');
    w.history.replaceState(null, '', '/index.html#foxy=send');
    ok(A.applyDeepLink() === true && tillAmount(), 'a link to SEND is not followed in the till');
    ok(!/foxy=/.test(w.location.hash), 'and is let go');
    const p0 = W.calls.pays;
    A.tillEnd(); A._tapPaying = null; A._tapGot = false; A._tapQuietUntil = 0;
    await settle();
    A.syncTap(); await settle();
    ok(W.calls.pays > p0, 'on home, outside the till, the phone still listens to pay', String(W.calls.pays - p0));
  }

  // ---- 13. a card in the till ----------------------------------------------------------------------------
  for (const role of ['keeper', 'cashier']) {
    for (const where of ['amount', 'history']) {
      const W = stubWallet({ pin: '2468' });
      if (role === 'keeper') await keeperTill(W); else await cashierTill(W);
      if (where === 'history') { A.go('history'); await settle(); }
      ok(A.state.screen === where && !!A.state.till, role + ', ' + where + ': the till’s screen is up', A.state.screen);
      A._cardTapAt = 0;
      A.cardTapped(); await settle(); await wait(300); await settle();
      ok(A.state.screen === where && !!A.state.till && !V().isFlashcard,
        role + ', ' + where + ': a card tapped to the phone opens nothing', JSON.stringify([A.state.screen, A.state.stack]));
      ok(!A._cardTapAt && !A._cardTapT, role + ', ' + where + ': and the tap is let go, not kept for later');
    }
  }
  {
    const W = stubWallet({ pin: '2468' });
    await keeperTill(W);
    eq(A.cardTapRule({ screen: 'history', till: true, over: '', locked: false, starting: false }), 'ignore', 'the rule: a free screen in the till is ignored');
    eq(A.cardTapRule({ screen: 'history', till: true, over: '', locked: true, starting: false }), 'ignore', 'and is not kept behind the lock either');
    eq(A.cardTapRule({ screen: 'history', over: '', locked: false, starting: false }), 'ignore', 'the till in state is enough, with facts that leave it out');
    eq(A.cardTapFacts().till, true, 'the facts say the till');
    // the card's own ways in, each refused in the till
    W.cardSession = () => Promise.reject(new Error('not in this test'));
    W.cardsList = () => [{ key: 'k1', name: 'A CARD' }];
    let reads = 0;
    const wasRead = A.fcRead;
    A.fcRead = () => { reads += 1; };
    A.goFlashcard(); await settle();
    ok(tillAmount() && reads === 0, 'goFlashcard: nothing, no card is asked for', JSON.stringify([A.state.screen, reads]));
    A.fcRead = wasRead;
    A.fcShow({ key: 'k1', info: { empty: 1, spent: 0 }, pieces: [], balance: 0 }, true); await settle();
    ok(tillAmount() && !A._fcCard, 'fcShow on the way to the card: nothing');
    const ask = A.fcAskAtMint;
    let asked = 0;
    A.fcAskAtMint = () => { asked += 1; };
    A.fcRestoreLost(); await settle();
    ok(tillAmount() && asked === 0, 'RESTORE LOST CARD: nothing');
    A.fcAskAtMint = ask;
    delete W.cardSession;
    // a screen the till has none of, however it was reached, is its SET AMOUNT before the next frame
    for (const sc of ['flashcard', 'fcRestore', 'fcWelcome', 'sendHow', 'sendScan', 'switchMint', 'swap', 'contacts']) {
      A.setState({ screen: sc, stack: ['amount'] }); await settle();
      ok(!!A.state.till && tillAmount(), sc + ' in the till: back to its SET AMOUNT', JSON.stringify([A.state.screen, A.state.flow]));
    }
    A.setState({ open0: true }); await settle();
    ok(!A.state.open0 && tillAmount(), 'the menu, however opened, is shut in the till');
    A.setState({ screen: 'amount', flow: 'cardAdd', stack: ['amount'] }); await settle();
    ok(tillAmount(), 'a card’s amount on SET AMOUNT: back to the till’s receive', JSON.stringify([A.state.screen, A.state.flow]));
    // a keeper's receive paid by a card at another mint shows its charge first, and that stays
    A.setState({ screen: 'fcXmConfirm', stack: ['amount', 'confirm'] }); await settle();
    eq(A.state.screen, 'fcXmConfirm', 'a keeper: the charge for a card at another mint stays');
    A.setState(A.homeState()); await settle();
    /* A card paying in its other currency (dollars for this till's sats) shows the total the holder agrees to first
     * (26f-flashcard.js `fcOtherAgree`): it stays, and its back is the till's receive screen, the till still open. */
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    A.setState((p) => ({ screen: 'fcOuConfirm', stack: p.stack.concat(['confirm']), fcOu: null })); await settle();
    eq(A.state.screen, 'fcOuConfirm', 'a keeper: a card’s total in its other currency stays on screen');
    A.back(); await settle();
    ok(A.state.screen === 'confirm' && !!A.state.till, 'and back from it is the till’s receive screen, not home', JSON.stringify([A.state.screen, !!A.state.till]));
    A.setState(A.homeState()); await settle();
    // the keeper's receive screen has CARD; the cashier's has not, and the button does nothing there
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    eq(V().recvCardShown, true, 'a keeper’s receive: CARD, the card paying the request');
    await cashierTill(W);
    let begun = 0;
    const wasBegin = A.fcPayBegin;
    A.fcPayBegin = () => { begun += 1; };
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat' }); await settle();
    eq(V().recvCardShown, true, 'a cashier’s receive: CARD, online (the keeper, 2026-12-04)');
    const wasSess = W.cardSession;
    W.cardSession = W.cardSession || (() => null);
    A.payByCard(); await settle();
    W.cardSession = wasSess;
    ok(begun === 1, 'a cashier’s receive: the card button’s way in begins the payment', String(begun));
    A.fcPayBegin = wasBegin;
    A.setState({ screen: 'fcXmConfirm', stack: ['amount', 'confirm'], fcXm: null }); await settle();
    // (the keeper, 2026-12-04: a card from another of the code's mints crosses to pay the till's invoice, its fee shown first)
    eq(A.state.screen, 'fcXmConfirm', 'a cashier: a card’s crossing charge screen is the till’s too (the keeper, 2026-12-04)');
    A.setState(A.homeState()); await settle();
    A.setState({ screen: 'fcOuConfirm', stack: ['amount', 'confirm'], fcOu: null }); await settle();
    eq(A.state.screen, 'fcOuConfirm', 'a cashier: a card’s total in its other currency is not thrown out by the till');
    A.setState(A.homeState()); await settle();
    A.closeReceive(); await settle();
  }

  // ---- 14. a code run out that the wallet noticed first ----------------------------------------------------
  {
    const W = stubWallet({});
    await cashierTill(W);
    let ready = 0, balances = 0, histories = 0;
    const wr = A.walletReady, rb = A.refreshBalance, lh = A.loadHistory;
    A.walletReady = function (x) { ready += 1; return wr.call(this, x); };
    A.refreshBalance = function () { balances += 1; return rb.call(this); };
    A.loadHistory = function () { histories += 1; return lh.call(this); };
    // the wallet's own clock: the row gone and the phone home before the app's minute comes round (`tillCashier`)
    W.cashier = null; W.mintUrl = OWN_MINT;
    // and its leave, asked again, has nothing left to do (it is idempotent)
    W.tillLeave = function () { W.calls.leaves += 1; return Promise.resolve({ left: true, mint: W.mintUrl, home: true }); };
    const left = await A.tillTick(); await settle(); await settle();
    ok(left === true && !A.state.till && A.state.screen === 'home', 'the wallet went home first: out of the till, home');
    ok(toasts.indexOf('The cashier code has expired') >= 0, 'with "The cashier code has expired"', JSON.stringify(toasts));
    ok(ready === 1, 'and the mint it is on now is taken up as a switch takes it up (walletReady)', String(ready));
    ok(balances >= 1 && histories >= 1, 'its balance and history asked again', balances + ', ' + histories);
    ok(V().isHome && !A._tillTickT, 'home drawn, and the clock stopped');
    A.walletReady = wr; A.refreshBalance = rb; A.loadHistory = lh;
  }
  {
    // the minute and a second tick at once: one leave
    const W = stubWallet({});
    await cashierTill(W);
    W.cashier = null;
    await Promise.all([A.tillTick(), A.tillTick()]); await settle();
    ok(!A.state.till && W.calls.leaves === 1, 'two ticks at once: one leave', String(W.calls.leaves));
  }
  {
    // the trip home fails: out of the till all the same, and the reason it left is what is said
    const W = stubWallet({});
    await cashierTill(W);
    W.cashier = null;
    W.tillLeave = () => Promise.reject(new Error('Could not reach own.example.net'));
    await A.tillTick(); await settle();
    ok(!A.state.till && A.state.screen === 'home' && toasts.indexOf('The cashier code has expired') >= 0, 'the way home failing: out, home, said why');
  }

  // ---- 15. a code run out in the middle of a payment --------------------------------------------------------
  {
    const W = stubWallet({});
    const p = await cashierTill(W, passOf({ exp: Math.floor(Date.now() / 1000) - 5 }));
    let asked = 0;
    const tc = W.tillCashier;
    W.tillCashier = function () { asked += 1; return tc.call(W); };
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    const left = await A.tillTick(); await settle();
    ok(left === false && !!A.state.till && A.state.screen === 'confirm', 'the receive screen up: the till stays');
    ok(asked === 0 && W.calls.leaves === 0, 'and the wallet is not asked, which would itself take the phone home', asked + ', ' + W.calls.leaves);
    // paid while it waits: PAID is shown, in the till, saying where the money went
    A.setState({ screen: 'paid', stack: [], recv: { live: 'in' }, recvResolved: true }); await settle();
    ok(!!A.state.till && A.state.screen === 'paid' && A.state.paidPlace && A.state.paidPlace.to === 'THE KEEPER', 'PAID: still the till’s, to the keeper');
    await A.tillTick(); await settle();
    ok(!!A.state.till && A.state.screen === 'paid', 'a minute on, still PAID');
    V().dismissPaid(); await wait(560); await settle(); await settle();
    ok(!A.state.till && A.state.screen === 'home' && W.calls.leaves === 1, 'PAID dismissed: out of the till, home', JSON.stringify([A.state.screen, !!A.state.till, W.calls.leaves]));
    ok(toasts.indexOf('The cashier code has expired') >= 0, 'with the word');
    ok(!A._tillRunOutT && !A._tillRunOut, 'and nothing left waiting');
    void p;
  }
  {
    // the receive screen closed with nothing paid: out at once
    const W = stubWallet({});
    await cashierTill(W, passOf({ exp: Math.floor(Date.now() / 1000) - 5 }));
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    await A.tillTick(); await settle();
    ok(!!A.state.till, 'the receive screen up: still in');
    A.closeReceive(); await settle(); await settle();
    ok(!A.state.till && A.state.screen === 'home' && W.calls.leaves === 1, 'the receive screen closed: out, home');
  }
  {
    // a pending receive dismissed: its PAID lands a second later, in the till, and only then is the till left
    const W = stubWallet({});
    await cashierTill(W, passOf({ exp: Math.floor(Date.now() / 1000) - 5 }));
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    await A.tillTick(); await settle();
    A.dismissPending();
    await wait(700); await settle();
    ok(!!A.state.till && W.calls.leaves === 0, 'between DISMISS and its PAID: still in', JSON.stringify([A.state.screen, W.calls.leaves]));
    await wait(1100); await settle();
    ok(!!A.state.till && A.state.screen === 'paid', 'its PAID, in the till', A.state.screen);
    V().dismissPaid(); await wait(560); await settle(); await settle();
    ok(!A.state.till && A.state.screen === 'home' && W.calls.leaves === 1, 'and out once it is dismissed');
  }
  {
    // a stage screen up over the till's SET AMOUNT (a token being taken, a code being shown): the leave waits for it to go down
    const W = stubWallet({});
    await cashierTill(W, passOf({ exp: Math.floor(Date.now() / 1000) - 5 }));
    A.stageScreen('tillWork', { art: '', title: 'RECEIVING', body: '', dots: true, button: 'CANCEL' });
    await settle();
    await A.tillTick(); await settle();
    ok(!!A.state.till && W.calls.leaves === 0, 'a stage screen up: still in');
    ok(!!stage(), 'the stage is up');
    A.hideStage('tillWork');
    await wait(1200); await settle(); await settle();
    ok(!A.state.till && W.calls.leaves === 1, 'the stage down: out, by the wait’s own look a moment on');
  }
  {
    // a code still in date on the receive screen: nothing at all
    const W = stubWallet({});
    await cashierTill(W);
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    await A.tillTick(); await settle();
    ok(!!A.state.till && !A._tillRunOut && !A._tillRunOutT, 'in date, on the receive screen: nothing waits');
    A.closeReceive(); await settle();
  }

  // ---- 16. CASHIER CODE, answered again ------------------------------------------------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await fresh(W);
    // a code made earlier, with 10 hours left: the wallet answers it, not a new one
    const older = passOf({ id: '00112233aabbccdd', exp: Math.floor(Date.now() / 1000) + 10 * 3600 });
    W.passes.push(older);
    A.tillPassShow(); await settle(); await settle();
    let s = stage();
    const qr1 = s && s.querySelector('[data-stage-qr]') && s.querySelector('[data-stage-qr]').getAttribute('src');
    ok(s && s.textContent.indexOf('Expires ' + A.tillExpiresText(older.exp)) >= 0, 'the live code’s own expiry, not 72 hours from now', s && s.textContent.slice(0, 160));
    ok(s && /CASHIER CODE/.test(s.textContent), 'titled CASHIER CODE');
    press(s, 'DONE'); await settle();
    A.tillPassShow(); await settle(); await settle();
    s = stage();
    const qr2 = s && s.querySelector('[data-stage-qr]') && s.querySelector('[data-stage-qr]').getAttribute('src');
    ok(qr1 && qr1 === qr2 && W.passes.length === 1, 'shown again: the same code', JSON.stringify([qr1 === qr2, W.passes.length]));
    press(s, 'DONE'); await settle();
  }

  // ---- 17. opening the till: which mint, which currency, one of each for the session ------------------------------
  {
    // one mint, one balance: straight in, in sats, no question
    let W = stubWallet({ pin: '2468' });
    await fresh(W);
    A.tillOpen(); await settle(); await noTips();
    ok(tillAmount() && A.state.till && A.state.till.role === 'keeper' && A.state.till.unit === 'sat' && A.tillUnit() === 'sat' && A.state.screen !== 'currency',
       'one mint with one balance: POINT OF SALE opens the till at once, in sats', JSON.stringify([A.state.screen, A.state.till]));
    ok(A.walletNow('receive') === 'sat', 'every receive in the till is in that currency, no balance asked', JSON.stringify([A.walletNow('receive'), A.state.wallet]));
    // nothing from before the till opened is raised as a new payment, however it comes: the history's sweep, or the wallet's own word
    {
      const since = A.state.till.since;
      const said = [];
      const wasAnnounce = A.announcePayment;
      A.announcePayment = (ev) => { said.push(ev.hash); };
      W.rows = [
        { hash: 'old-row', dir: 'in', sats: 100, at: Math.floor((since - 3600 * 1000) / 1000), settled: true, mint: MINT },
        { hash: 'new-row', dir: 'in', sats: 50, at: Math.floor((Date.now() + 2000) / 1000), settled: true, mint: MINT },
      ];
      // (seeded already, as a phone that came to this mint during the session is)
      A._seenSeeded = true; A._seededFor = A.mintHost(); delete A._seenTx;
      A.loadHistory(); await settle(); await settle();
      ok(said.join() === 'new-row' && A._seenTx['old-row'] === true, 'the history sweep raises only what came after the till opened; the rest is marked seen', said.join());
      W._listenCb && W._listenCb({ hash: 'old-ev', dir: 'in', sats: 7, at: Math.floor((since - 60000) / 1000) });
      await settle();
      ok(said.join() === 'new-row', 'and the wallet’s word about an old payment is not raised either', said.join());
      A.announcePayment = wasAnnounce;
      W.rows = [];
    }
    // no payment on chain in the till, the keeper's as the cashier's: NETWORK offers none, and a phone whose default is on chain opens on Lightning
    {
      let sheet = 0;
      const was = A.chooseFrom;
      A.chooseFrom = (title, rows) => { sheet += 1; A._sheetRows = typeof rows === 'function' ? rows() : rows; };
      A.ocCan = () => true;
      A.chooseRail('LIGHTNING', () => {});
      ok(sheet === 1 && A._sheetRows.every((x) => x.label !== 'ON-CHAIN') && A._sheetRows.some((x) => x.label === 'LIGHTNING'), 'the keeper’s till: NETWORK offers no on chain', JSON.stringify((A._sheetRows || []).map((x) => x.label)));
      A.chooseFrom = was;
      delete A.ocCan;
    }
    A.tillEnd(); await settle();
    ok(W.calls.keeperCloses === 1 && !A.state.till, 'closing asks the wallet home (nothing to do at its own mint)', String(W.calls.keeperCloses));

    /* One mint issuing both, the keeper holding both: one question as the till opens, DEFAULT CURRENCY (`tillAskMain`), after the
     * wallet is told of the till; then no question at any receive. The till takes both; its main is what the QR invoice is in, and
     * a tap is offered a request in each (`tillTwinRequest`). */
    let sheet = null;
    const wasChoose = A.chooseFrom;
    const sheetOn = () => { sheet = null; A.chooseFrom = (title, rows) => { sheet = { title, rows: typeof rows === 'function' ? rows() : rows }; }; };
    const sheetOff = () => { A.chooseFrom = wasChoose; };
    W = stubWallet({ pin: '2468' });
    W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd']; W.balanceOf = (u) => (u === 'usd' ? 1234 : 50000);
    W.walletChoice = () => ({ hold: 'both' });
    await fresh(W, { balUsdCents: 1234 });
    A.tillOpen(); await settle(); await noTips();
    ok(!A.state.till && A.state.screen === 'currency' && A.state.currencyFlow === 'card' && A.state.curCard && A.state.curCard.question === 'WHICH DO YOU PREFER TO RECEIVE?'
       && W.calls.keeperOpens.length === 1,
       'holding both at a mint of both: DEFAULT CURRENCY is asked once the wallet is told of the till, and no till yet', JSON.stringify([A.state.screen, A.state.till, A.state.curCard, W.calls.keeperOpens.length]));
    let cv = V();
    ok(cv.curQuestion === 'WHICH DO YOU PREFER TO RECEIVE?' && Array.isArray(cv.curCards) && cv.curCards.length === 2 && cv.curCards.every((c) => !c.tagShown)
       && cv.curCards[0].balance === '$ 12.34' && /^\$ /.test(cv.curCards[1].balance),
       'with this phone’s balances at the default on it, and nothing greyed', JSON.stringify((cv.curCards || []).map((c) => [c.name, c.balance, c.tag])));
    ok(/QR invoice is made in it/.test(JSON.stringify(A.state.curCard.foot)), 'and the foot says what it decides', A.state.curCard.foot);
    // back off it: no till, the wallet's record of it let go
    A.back(); await settle(); await settle();
    // (back off DEFAULT CURRENCY: 26m-till.js `tillOpenBack`, the card flow's question cleared)
    ok(!A.state.till && A.state.screen !== 'currency' && W.calls.keeperCloses === 1 && !A._tillMainAsk,
       'back off DEFAULT CURRENCY: the opening stops, no till, and the wallet told', JSON.stringify([A.state.screen, A.state.till, W.calls.keeperCloses]));
    // again, and dollars picked as the main, then bitcoin
    A.tillOpen(); await settle(); await noTips();
    A.currencyPick('usd'); await settle(); await settle(); await noTips();
    ok(tillAmount() && A.state.till && A.state.till.unit === 'both' && A.state.till.main === 'usd' && A.tillMain() === 'usd' && A.tillUnit() === '' && A.tillBoth() === true,
       'dollars picked: the till takes both, dollars first', JSON.stringify([A.state.screen, A.state.till]));
    ok(A.state.unit === 'USD' && A.walletNow('receive') === 'usd', 'its keypad opens in dollars', JSON.stringify([A.state.unit, A.state.wallet]));
    A.tillEnd(); await settle();
    A.tillOpen(); await settle(); await noTips();
    A.currencyPick('sat'); await settle(); await settle(); await noTips();
    ok(tillAmount() && A.state.till && A.state.till.unit === 'both' && A.state.till.main === 'sat' && A.tillMain() === 'sat',
       'bitcoin picked: the till takes both, bitcoin first', JSON.stringify([A.state.screen, A.state.till]));
    await settle();
    ok(tillAmount() && A.state.screen !== 'currency' && A.walletNow('receive') === 'sat', 'and no receive asks which', JSON.stringify([A.state.screen, A.state.wallet]));
    ok(A.state.unit === 'USD' && V().swapVis === 'visible', 'its keypad opens in dollars too, the swap to sats there', JSON.stringify([A.state.unit, V().swapVis]));
    A.setState({ amount: '5' }); await settle();
    A.toggleUnit(); await settle();
    ok(A.state.unit === 'SATS' && A.state.amount === '6250', 'the swap: $5 is 6,250 sats here', JSON.stringify([A.state.unit, A.state.amount]));
    A.toggleUnit(); await settle();
    ok(A.state.unit === 'USD' && A.state.amount === '5.00', 'and back', JSON.stringify([A.state.unit, A.state.amount]));
    // the receive screen: no WALLET chip, and WALLET asks nothing
    A.setState({ amount: '5.00', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    ok(V().recvChipsTwo === false && V().recvChipsOne === true, 'its receive screen has no WALLET chip', JSON.stringify([V().recvChipsTwo, V().recvChipsOne]));
    sheetOn();
    A.pickRecvWallet();
    ok(sheet === null, 'and WALLET asks nothing', JSON.stringify(sheet));
    sheetOff();
    // the QR's invoice and request in the main, bitcoin; the tap offered both
    A.openReceiveNow(); await settle();
    let inv1 = W.calls.invoices[W.calls.invoices.length - 1];
    ok(inv1 && (!inv1.opts || !inv1.opts.unit || inv1.opts.unit === 'sat') && inv1.amount === 6250, 'its invoice is in the main, bitcoin: 6,250 sats for $5', JSON.stringify(inv1));
    A.setState({ invoice: 'lnbcsat-main', recvRail: 'LIGHTNING' }); await settle();
    // (the request a text is, from the stand-in's own numbering: 'creqA' and its place among the calls)
    const reqOf = (t) => W.calls.requests[Number(String(t || '').slice(5)) - 1];
    let offerAsk = A.tapOffering();
    const made = offerAsk ? [reqOf(offerAsk.req), reqOf(offerAsk.req2)].filter(Boolean) : [];
    ok(offerAsk && offerAsk.inv === 'lnbcsat-main' && offerAsk.req && offerAsk.req2 && offerAsk.req !== offerAsk.req2,
       'the tap is offered the invoice, the main’s request and one in the other currency', JSON.stringify(offerAsk));
    const rMain = made.filter((x) => !x.opts.twin)[0], rTwin = made.filter((x) => !!x.opts.twin)[0];
    ok(rMain && rMain.amount === 6250 && !rMain.opts.unit && rMain.opts.kept === true
       && rTwin && rTwin.amount === 500 && rTwin.opts.unit === 'usd' && rTwin.opts.twin === offerAsk.req && rTwin.opts.kept === true && JSON.stringify(rTwin.opts.mints) === JSON.stringify([MINT]),
       'the main’s request: 6,250 sats; the other: exactly 500 cents, paired with it, at the till’s mints', JSON.stringify(made));
    // as it goes on the air
    A.setState({ tapArmed: true }); await settle();
    A.syncTap(); await settle();
    let onAir = null;
    try { onAir = JSON.parse(String(A._tapOffer || '')); } catch (e) { onAir = null; }
    ok(onAir && onAir.v === 2 && onAir.inv === 'lnbcsat-main' && onAir.req === offerAsk.req && onAir.req2 === offerAsk.req2,
       'the offer on the air: { v: 2, inv, req, req2 }', String(A._tapOffer));
    A.setState({ tapArmed: false }); await settle();
    // sats typed: the sat request for the sats, the dollar one for their dollar worth
    A.closeReceive(); await settle();
    A.setState({ amount: '12500', unit: 'SATS', screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-two', recvRail: 'LIGHTNING' }); await settle();
    offerAsk = A.tapOffering();
    const made2 = offerAsk ? [reqOf(offerAsk.req), reqOf(offerAsk.req2)].filter(Boolean) : [];
    ok(offerAsk && offerAsk.req2 && made2.some((x) => !x.opts.twin && x.amount === 12500 && !x.opts.unit)
       && made2.some((x) => x.opts.twin && x.amount === 1000 && x.opts.unit === 'usd'),
       'a price typed in sats: 12,500 sats, and its dollar worth, 1,000 cents', JSON.stringify(made2));
    A.closeReceive(); await settle();
    // the code for it carries both, and the main
    A.setState(A.homeState()); await settle();
    A.tillPassShow(); await settle(); await settle();
    let s = stage();
    const poMain = W.calls.passOpts[W.calls.passOpts.length - 1];
    ok(W.calls.passUnits.slice(-1)[0] === 'both' && poMain && poMain.main === 'sat' && s && /CASHIER CODE/.test(s.textContent),
       'the cashier code is asked for in both, with its main', JSON.stringify(W.calls.passOpts));
    press(s, 'DONE'); await settle();
    A.tillEnd(); await settle();

    // a till in dollars first: the main's request in dollars, the other in sats at this phone's price
    W = stubWallet({ pin: '2468' });
    W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd']; W.balanceOf = (u) => (u === 'usd' ? 1234 : 50000);
    W.walletChoice = () => ({ hold: 'both' });
    await fresh(W, { balUsdCents: 1234 });
    A.tillOpen(); await settle(); await noTips();
    A.currencyPick('usd'); await settle(); await settle(); await noTips();
    A.setState({ amount: '5.00', unit: 'USD', screen: 'confirm', stack: ['amount'], invoice: 'lnbcusd-main', recvRail: 'LIGHTNING', recvAmount: 500 }); await settle();
    offerAsk = A.tapOffering();
    const made3 = offerAsk ? [W.calls.requests[Number(String(offerAsk.req).slice(5)) - 1], W.calls.requests[Number(String(offerAsk.req2).slice(5)) - 1]].filter(Boolean) : [];
    ok(offerAsk && offerAsk.req2 && made3.some((x) => !x.opts.twin && x.amount === 500 && x.opts.unit === 'usd')
       && made3.some((x) => x.opts.twin === offerAsk.req && x.amount === 6250 && !x.opts.unit),
       'dollars first: 500 cents in dollars, and 6,250 sats beside it', JSON.stringify(made3));
    A.closeReceive(); await settle();
    A.tillEnd(); await settle();
    // a till in one currency is offered as it always was: one request, no `req2`
    W = stubWallet({ pin: '2468' });
    W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd'];
    W.walletChoice = () => ({ hold: 'bitcoin' });
    await fresh(W);
    A.tillOpen(); await settle(); await settle(); await noTips();
    A.setState({ amount: '5.00', unit: 'USD', screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-one', recvRail: 'LIGHTNING', tapArmed: true }); await settle();
    const one = A.tapOffering();
    A.syncTap(); await settle();
    let oneAir = null;
    try { oneAir = JSON.parse(String(A._tapOffer || '')); } catch (e) { oneAir = null; }
    ok(A.state.till && A.state.till.unit === 'sat' && one && one.req && !('req2' in one) && oneAir && oneAir.req === one.req && !('req2' in oneAir)
       && Object.keys(oneAir).join() === 'v,inv,req,up,ask' + (oneAir.rate ? ',rate,at' : ''),
       'a till in sats: its offer has no req2, its keys as ever', String(A._tapOffer));
    A.setState({ tapArmed: false }); await settle();
    A.closeReceive(); await settle();
    A.tillEnd(); await settle();
    // holding dollars at a mint of both: a till in dollars, nothing asked, ever
    W = stubWallet({ pin: '2468' });
    W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd'];
    W.walletChoice = () => ({ hold: 'dollars' });
    await fresh(W, { balUsdCents: 1234 });
    A.tillOpen(); await settle(); await settle(); await noTips();
    ok(tillAmount() && A.state.till && A.state.till.unit === 'usd' && A.tillUnit() === 'usd' && A.walletNow('receive') === 'usd' && A.state.screen !== 'currency',
       'holding dollars: the till opens in dollars, and every receive is in dollars with no question', JSON.stringify([A.state.screen, A.state.till, A.state.wallet]));
    sheetOn();
    A.pickRecvWallet();
    ok(sheet === null, 'and WALLET asks nothing', JSON.stringify(sheet));
    sheetOff();
    A.tillPassShow(); await settle(); await settle();
    ok(W.calls.passUnits.slice(-1)[0] === 'usd', 'its cashier code is in dollars', JSON.stringify(W.calls.passUnits));
    press(stage(), 'DONE'); await settle();
    A.tillEnd(); await settle();

    // holding bitcoin, nothing chosen, or a mint of sats alone: sats
    for (const [hold, units, why] of [['bitcoin', ['sat', 'usd'], 'holding bitcoin at a mint of both'], ['', ['sat', 'usd'], 'nothing chosen at a mint of both'],
      ['both', ['sat'], 'holding both at a mint of sats alone'], ['dollars', ['sat'], 'holding dollars at a mint of sats alone']]) {
      W = stubWallet({ pin: '2468' });
      W.twoUnits = () => units.length > 1; W.mintUnits = () => units.slice();
      W.walletChoice = () => ({ hold });
      await fresh(W);
      A.tillOpen(); await settle(); await settle(); await noTips();
      ok(tillAmount() && A.state.till && A.state.till.unit === 'sat' && A.walletNow('receive') === 'sat' && A.state.screen !== 'currency',
         why + ': a till in sats, nothing asked', JSON.stringify([A.state.screen, A.state.till]));
      A.tillEnd(); await settle();
    }
    // two mints: TILL AT WHICH MINTS? first, on the mint list; the other mint alone ticked is visited for the till, and left when it closes
    W = stubWallet({ pin: '2468' });
    W.mints = () => [MINT, OWN_MINT];
    await fresh(W);
    A.tillOpen(); await settle(); await noTips();
    let rm = A.renderMints({ s: A.state, sc: 'switchMint' });
    ok(A.state.screen === 'switchMint' && A.state.tillPick === 'set' && rm.mintTitle === 'TILL AT WHICH MINTS?' && rm.mintRows.length === 2 && rm.mintRows[0].here === true && rm.mintPickers === false,
       'two mints: the mint list asks TILL AT WHICH MINTS?, this phone’s own first and ticked, no add-a-mint pickers', JSON.stringify([A.state.screen, rm.mintTitle, rm.mintRows.map((r) => [r.host, r.here])]));
    rm.mintRows[0].tap(); await settle();
    A.renderMints({ s: A.state, sc: 'switchMint' }).mintRows[1].tap(); await settle();
    A.renderMints({ s: A.state, sc: 'switchMint' }).tillNext(); await settle(); await settle(); await noTips();
    ok(W.calls.keeperOpens.length === 1 && JSON.stringify(W.calls.keeperOpens[0]) === JSON.stringify({ mints: [OWN_MINT], def: OWN_MINT }) && W.mintUrl === OWN_MINT
       && tillAmount() && A.state.till && A.state.till.unit === 'sat' && A.state.tillPick === false,
       'the other mint alone ticked, NEXT: no default asked, the wallet visits it, and the till opens there (one balance, sats)', JSON.stringify([W.calls.keeperOpens, W.mintUrl, A.state.screen]));
    ok(String(A.state.till.mint || '').indexOf('own.example.net') >= 0, 'the till remembers its mint', A.state.till.mint);
    A.tillEnd(); await settle();
    ok(W.calls.keeperCloses === 1 && W.mintUrl === MINT && !A.state.till, 'closed: the wallet is asked home, and is', JSON.stringify([W.calls.keeperCloses, W.mintUrl]));

    // the visit fails: NO TILL, nothing opened, the phone where it was
    W = stubWallet({ pin: '2468', openFails: true });
    W.mints = () => [MINT, OWN_MINT];
    await fresh(W);
    A.tillOpen(); await settle(); await noTips();
    A.renderMints({ s: A.state, sc: 'switchMint' }).mintRows[1].tap(); await settle();
    A.renderMints({ s: A.state, sc: 'switchMint' }).tillNext(); await settle();
    A.renderMints({ s: A.state, sc: 'switchMint' }).mintRows[1].tap(); await settle(); await settle(); await noTips();
    ok(!A.state.till && /NO TILL/.test(card()) && W.mintUrl === MINT, 'a mint that cannot be reached opens no till, and says so', card());
    shutCard(); await settle();

    // back off the mint list: the list is left, nothing opened
    W = stubWallet({ pin: '2468' });
    W.mints = () => [MINT, OWN_MINT];
    await fresh(W);
    A.tillOpen(); await settle(); await noTips();
    A.back(); await settle();
    ok(!A.state.till && A.state.screen !== 'switchMint' && A.state.tillPick === false && W.calls.keeperOpens.length === 0, 'back off the mint list opens nothing', JSON.stringify([A.state.screen, A.state.tillPick]));
  }

  // ---- 18. the till at several mints: which mints, then the default ------------------------------------------------
  {
    const mr = () => A.renderMints({ s: A.state, sc: 'switchMint' });
    let W = stubWallet({ pin: '2468' });
    W.mints = () => [MINT, OWN_MINT];
    await fresh(W);
    A.tillOpen(); await settle(); await noTips();
    let rm = mr();
    ok(A.state.tillPick === 'set' && rm.mintRows.map((r) => r.here).join() === 'true,false' && rm.tillNextShown === true && rm.tillNextBg === 'var(--acc)',
       'the set list: the mint this phone is on ticked at first, NEXT in fur', JSON.stringify([A.state.tillPick, rm.mintRows.map((r) => r.here), rm.tillNextBg]));
    eq(rm.mintNowLine, 'Pick every mint this till takes. Payments from other mints cross into the default, the payer paying the fee.', 'its line says what the set is');
    rm.mintRows[0].tap(); await settle();
    rm = mr();
    ok(rm.mintRows.every((r) => !r.here) && rm.tillNextBg !== 'var(--acc)' && rm.tillNextFur === 'none,none,none', 'nothing ticked: NEXT grey', JSON.stringify([rm.mintRows.map((r) => r.here), rm.tillNextBg]));
    rm.tillNext(); await settle();
    ok(A.state.screen === 'switchMint' && A.state.tillPick === 'set' && W.calls.keeperOpens.length === 0, 'and NEXT with nothing ticked does nothing', JSON.stringify([A.state.screen, A.state.tillPick]));
    rm.mintRows[0].tap(); await settle();
    mr().mintRows[1].tap(); await settle();
    rm = mr();
    ok(rm.mintRows.every((r) => r.here) && rm.mintRows.every((r) => r.bg === 'rgba(var(--acc-rgb),.12)'), 'both ticked: each in the look of the mint you are on', JSON.stringify(rm.mintRows.map((r) => [r.here, r.bg])));
    rm.tillNext(); await settle();
    rm = mr();
    ok(A.state.screen === 'switchMint' && A.state.tillPick === 'default' && rm.mintTitle === 'DEFAULT MINT' && rm.mintRows.length === 2 && rm.tillNextShown === false && rm.mintPickers === false,
       'NEXT: DEFAULT MINT, the two ticked listed, no NEXT and no pickers', JSON.stringify([A.state.tillPick, rm.mintTitle, rm.mintRows.map((r) => r.host)]));
    eq(rm.mintNowLine, 'Payments from mints you did not pick are moved here. Invoices are made here.', 'its line says what the default is');
    // back off DEFAULT MINT: the set list again, with its ticks
    A.back(); await settle();
    rm = mr();
    ok(A.state.screen === 'switchMint' && A.state.tillPick === 'set' && rm.mintRows.every((r) => r.here) && W.calls.keeperOpens.length === 0,
       'back off DEFAULT MINT: the set list, both still ticked, nothing opened', JSON.stringify([A.state.screen, A.state.tillPick, rm.mintRows.map((r) => r.here)]));
    rm.tillNext(); await settle();
    const own = mr().mintRows.filter((r) => r.host === 'own.example.net')[0];
    own.tap(); await settle(); await settle(); await noTips();
    ok(W.calls.keeperOpens.length === 1 && JSON.stringify(W.calls.keeperOpens[0]) === JSON.stringify({ mints: [MINT, OWN_MINT], def: OWN_MINT }),
       'the default picked: the wallet is told the set and the default', JSON.stringify(W.calls.keeperOpens));
    ok(tillAmount() && A.state.till && A.state.till.role === 'keeper' && A.state.till.mint === OWN_MINT && JSON.stringify(A.state.till.mints) === JSON.stringify([OWN_MINT, MINT])
       && A.state.tillPick === false && W.mintUrl === OWN_MINT,
       'and the till opens at the default, the set kept with it, the default first', JSON.stringify([A.state.screen, A.state.till]));
    // every request names the set, the default first
    A.railRequest(1000); await settle();
    let r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && JSON.stringify(r.opts.mints) === JSON.stringify([OWN_MINT, MINT]) && r.opts.purpose === 'receive' && !r.opts.lockPub,
       'a till’s request names its mints, the default first', JSON.stringify(r && r.opts));
    A.tapOnlyRequest(1000);
    r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && JSON.stringify(r.opts.mints) === JSON.stringify([OWN_MINT, MINT]), 'a tap’s request: the same', JSON.stringify(r && r.opts));
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    A.openReceiveNow(); await settle();
    const inv = W.calls.invoices[W.calls.invoices.length - 1];
    ok(inv && W.mintUrl === OWN_MINT && !(inv.opts && inv.opts.mints), 'the invoice is made where the phone is, the default', JSON.stringify(inv));
    A.closeReceive(); await settle();
    A.setState(A.homeState()); await settle();
    // SET AMOUNT says where it is
    let v = V();
    ok(tillAmount() && v.amountNoteShown === true && v.amountNote === 'At ' + A.mintNameOf(OWN_MINT) + ' and 1 more mint',
       'the till’s SET AMOUNT says where it is: the default, and how many more', JSON.stringify([v.amountNoteShown, v.amountNote]));
    // HISTORY: a row at a mint that is not the default names it
    const since = A.state.till.since;
    const at = (ms) => new Date(ms).toISOString();
    W.rows = [
      { hash: 'at-def', dir: 'in', sats: 1200, at: at(since + 5000), settled: true, mint: OWN_MINT },
      { hash: 'at-other', dir: 'in', sats: 700, at: at(since + 6000), settled: true, mint: MINT },
    ];
    A.loadHistory(); await settle(); await settle();
    A.setState({ screen: 'history', stack: ['amount'] }); await settle();
    v = V();
    const rows = v.historyGroups.reduce((a, g) => a.concat(g.items), []);
    const other = rows.filter((x) => x.line2.indexOf(' · ') >= 0);
    ok(rows.length === 2 && other.length === 1 && other[0].line2.slice(-(' · ' + A.mintNameOf(MINT)).length) === ' · ' + A.mintNameOf(MINT),
       'HISTORY: the row taken at the other mint names it, the default’s does not', JSON.stringify(rows.map((x) => x.line2)));
    A.setState({ screen: 'amount', stack: [] }); await settle();
    // the cashier code is asked for in this till, which the wallet makes at its set
    A.tillPassShow(); await settle(); await settle();
    ok(W.passes.length === 1 && JSON.stringify(W.passes[0].mints) === JSON.stringify([OWN_MINT, MINT]) && W.passes[0].mint === OWN_MINT,
       'its cashier code is at the till’s mints, the default first', JSON.stringify(W.passes));
    press(stage(), 'DONE'); await settle();
    A.tillEnd(); await settle();
    ok(W.calls.keeperCloses === 1 && W.mintUrl === MINT && !A.state.till, 'closed: the wallet is asked home, and is', JSON.stringify([W.calls.keeperCloses, W.mintUrl]));

    // the default the mint this phone is on: no visit, but the wallet still told of the set
    W = stubWallet({ pin: '2468' });
    W.mints = () => [MINT, OWN_MINT];
    await fresh(W);
    A.tillOpen(); await settle(); await noTips();
    mr().mintRows[1].tap(); await settle();
    mr().tillNext(); await settle();
    mr().mintRows.filter((x) => x.host === 'forge.example.com')[0].tap(); await settle(); await settle(); await noTips();
    ok(W.calls.keeperOpens.length === 1 && JSON.stringify(W.calls.keeperOpens[0]) === JSON.stringify({ mints: [MINT, OWN_MINT], def: MINT }) && W.mintUrl === MINT
       && tillAmount() && JSON.stringify(A.state.till.mints) === JSON.stringify([MINT, OWN_MINT]),
       'the default where the phone is: the wallet told of the set, the phone where it was', JSON.stringify([W.calls.keeperOpens, A.state.till]));
    A.tillEnd(); await settle();

    /* A default that issues both, the keeper holding both, with a mint of the set that issues sats alone: DEFAULT CURRENCY asked
     * after DEFAULT MINT, and then nothing at any receive; a dollar request names the till's mints, and the wallet leaves off those
     * that issue no dollars (tests/till-wallet.js, `paymentRequest`). */
    W = stubWallet({ pin: '2468' });
    W.mints = () => [MINT, OWN_MINT];
    W.twoUnits = () => true;
    W.mintUnits = (u) => (String(u || W.mintUrl) === OWN_MINT ? ['sat'] : ['sat', 'usd']);
    W.walletChoice = () => ({ hold: 'both' });
    await fresh(W, { balUsdCents: 1234 });
    A.tillOpen(); await settle(); await noTips();
    mr().mintRows[1].tap(); await settle();
    mr().tillNext(); await settle();
    ok(A.state.tillPick === 'default' && !(A.state.curCard && A.state.curCard.question), '(set-up) DEFAULT MINT first, nothing of the currency yet', JSON.stringify([A.state.tillPick, A.state.curCard]));
    mr().mintRows.filter((x) => x.host === 'forge.example.com')[0].tap(); await settle(); await settle(); await noTips();
    ok(!A.state.till && A.state.screen === 'currency' && A.state.curCard && A.state.curCard.question === 'WHICH DO YOU PREFER TO RECEIVE?' && W.calls.keeperOpens.length === 1,
       'a set whose default issues both, holding both: DEFAULT CURRENCY after DEFAULT MINT', JSON.stringify([A.state.screen, A.state.till, A.state.curCard && A.state.curCard.question]));
    A.currencyPick('usd'); await settle(); await settle(); await noTips();
    ok(A.state.till && A.state.till.unit === 'both' && A.state.till.main === 'usd' && A.state.till.mints.length === 2 && tillAmount(),
       'dollars first: the till opens at both mints taking both', JSON.stringify([A.state.screen, A.state.till]));
    await settle();
    ok(tillAmount() && A.walletNow('receive') === 'usd', 'and its receive asks nothing', A.state.screen);
    A.setState({ amount: '2.50', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    A.cashuRequest(); await settle();
    r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && r.amount === 250 && r.opts.unit === 'usd' && JSON.stringify(r.opts.mints) === JSON.stringify([MINT, OWN_MINT]),
       'the request in dollars, handed the till’s mints for the wallet to keep those that issue dollars', JSON.stringify(r));
    A.closeReceive(); await settle();
    A.setState(A.homeState()); await settle();
    // SET AMOUNT still says where it is
    ok(tillAmount() && V().amountNote === 'At ' + A.mintNameOf(MINT) + ' and 1 more mint', 'its SET AMOUNT line as ever', V().amountNote);
    A.tillPassShow(); await settle(); await settle();
    const poB = W.calls.passOpts[W.calls.passOpts.length - 1];
    ok(poB && poB.unit === 'both' && poB.main === 'usd' && JSON.stringify(poB.mints) === JSON.stringify([MINT, OWN_MINT]), 'its cashier code is asked for in both, dollars first, at the set', JSON.stringify(poB));
    press(stage(), 'DONE'); await settle();
    A.tillEnd(); await settle();

    // a cashier on a code for both from before codes said a main: in sats, nothing asked, the dollar half locked to the keeper too
    W = stubWallet({});
    W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd'];
    W.walletChoice = () => ({ hold: 'dollars' });
    const pb = await cashierTill(W, passOf({ mint: KEEPER_MINT, unit: 'both' }));
    await settle();
    ok(A.tillUnit() === '' && A.tillBoth() === true && A.tillMain() === 'sat' && tillAmount() && A.walletNow('receive') === 'sat' && A.state.unit === 'USD',
       'a cashier on a code for both with no main: sats first, nothing asked, the keypad in dollars', JSON.stringify([A.state.screen, A.tillMain(), A.state.unit]));
    A.setState({ amount: '3.00', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    A.openReceiveNow(); await settle();
    let ci = W.calls.invoices[W.calls.invoices.length - 1];
    ok(ci && ci.opts && (ci.opts.unit || 'sat') === 'sat' && ci.opts.lockPub === pb.lock && ci.amount === 3750, 'its invoice in sats, locked to the keeper', JSON.stringify(ci));
    A.setState({ invoice: 'lnbcsat-cashier', recvRail: 'LIGHTNING' }); await settle();
    const cOffer = A.tapOffering();
    const cMade = cOffer ? [W.calls.requests[Number(String(cOffer.req).slice(5)) - 1], W.calls.requests[Number(String(cOffer.req2).slice(5)) - 1]].filter(Boolean) : [];
    ok(cOffer && cOffer.req && cOffer.req2 && cMade.length === 2 && cMade.every((x) => x.opts.lockPub === pb.lock && x.opts.purpose === 'till')
       && cMade.some((x) => !x.opts.twin && x.amount === 3750 && !x.opts.unit) && cMade.some((x) => x.opts.twin === cOffer.req && x.amount === 300 && x.opts.unit === 'usd'),
       'its tap offer: 3,750 sats and exactly 300 cents, both locked to the keeper and named for the till', JSON.stringify(cMade));
    ok(A.acceptTarget('cashuBdollars') === true && W.calls.taken.indexOf('cashuBdollars') >= 0, 'and a token is handed to the till’s own way in, which takes either unit', JSON.stringify(W.calls.taken));
    A.closeReceive(); await settle();
    // and on a code that says dollars first
    W = stubWallet({});
    W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd'];
    const pu = await cashierTill(W, passOf({ mint: KEEPER_MINT, unit: 'both', main: 'usd' }));
    await settle();
    ok(A.tillMain() === 'usd' && tillAmount() && A.walletNow('receive') === 'usd', 'a cashier on a code for both, dollars first: dollars, nothing asked', JSON.stringify([A.state.screen, A.tillMain()]));
    A.setState({ amount: '3.00', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    A.openReceiveNow(); await settle();
    ci = W.calls.invoices[W.calls.invoices.length - 1];
    ok(ci && ci.opts && ci.opts.unit === 'usd' && ci.opts.lockPub === pu.lock && ci.amount === 300, 'its invoice in dollars, locked to the keeper', JSON.stringify(ci));
    A.closeReceive(); await settle();

    // a cashier's requests name the mints its code carries, the default first
    W = stubWallet({});
    await cashierTill(W, passOf({ mint: KEEPER_MINT, mints: [KEEPER_MINT, OWN_MINT] }));
    A.railRequest(1000); await settle();
    r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && r.opts.lockPub === LOCK && r.opts.purpose === 'till' && JSON.stringify(r.opts.mints) === JSON.stringify([KEEPER_MINT, OWN_MINT]),
       'a cashier’s request: locked to the keeper, named for the till, at the code’s mints', JSON.stringify(r && r.opts));
    A.tapOnlyRequest(1000);
    r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && r.opts.lockPub === LOCK && JSON.stringify(r.opts.mints) === JSON.stringify([KEEPER_MINT, OWN_MINT]), 'a cashier’s tap request: the same', JSON.stringify(r && r.opts));
    // and a code from before codes carried a set: its one mint
    W = stubWallet({});
    await cashierTill(W);
    A.railRequest(1000); await settle();
    r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && JSON.stringify(r.opts.mints) === JSON.stringify([KEEPER_MINT]), 'a code with no set: its one mint', JSON.stringify(r && r.opts));
    eq(V().amountNoteShown, false, 'and a till at one mint says nothing of where on SET AMOUNT');

    // one mint on the phone: as ever, no list, and the request names that one mint
    W = stubWallet({ pin: '2468' });
    await fresh(W);
    A.tillOpen(); await settle(); await noTips();
    /* The wallet is told of a till at one mint too (review, stale-keeper): its record is what a cashier code reads its
     * mints from, and one left by an app killed in an earlier till handed this till's cashiers that till's mints. */
    ok(tillAmount() && W.calls.keeperOpens.length === 1 && JSON.stringify(W.calls.keeperOpens[0]) === JSON.stringify({ mints: [MINT], def: MINT })
       && W.mintUrl === MINT && JSON.stringify(A.state.till.mints) === JSON.stringify([MINT]) && A.state.till.mint === MINT,
       'one mint: no list, no visit, the wallet told of the till at that mint', JSON.stringify([W.calls.keeperOpens, A.state.till]));
    A.railRequest(1000); await settle();
    r = W.calls.requests[W.calls.requests.length - 1];
    ok(r && JSON.stringify(r.opts.mints) === JSON.stringify([MINT]), 'and its request names it', JSON.stringify(r && r.opts));
    A.tillPassShow(); await settle(); await settle();
    const po = W.calls.passOpts[W.calls.passOpts.length - 1];
    ok(po && JSON.stringify(po.mints) === JSON.stringify([MINT]) && po.unit === 'sat',
       'its cashier code is asked for at the screen’s own till, that one mint, never what the wallet last had on record', JSON.stringify(W.calls.passOpts));
    press(stage(), 'DONE'); await settle();
    A.tillEnd(); await settle();
    // a one-mint till that cannot open (the wallet's no): NO TILL, in the wallet's words
    W = stubWallet({ pin: '2468', openFails: true });
    await fresh(W);
    A.tillOpen(); await settle(); await settle(); await noTips();
    ok(!A.state.till && /NO TILL/.test(card()) && /did not answer/.test(card()), 'one mint the wallet will not open: NO TILL, and why', card());
    shutCard();

    /* ---- 18b. a keeper's till takes a token at another of its mints there (review) ---------------------------------- */
    W = stubWallet({ pin: '2468' });
    W.mints = () => [MINT, OWN_MINT];
    W.canonicalMint = (u) => String(u || '').replace(/\/+$/, '');
    W.tokenInfo = (t) => ({ mint: /own/.test(t) ? OWN_MINT : /far/.test(t) ? 'https://far.example.org' : MINT, unit: 'sat', amount: 210, proofs: [] });
    W.sweepQuote = () => new Promise(() => {});   // (another mint's token is asked about by a quote to move it home)
    W.receiveToken = (t, o) => { W.calls.received.push({ t, o: o === undefined ? undefined : Object.assign({}, o) }); return Promise.resolve({ sats: 210, unit: 'sat', amount: 210, host: 'x', mint: W.mintUrl, hash: 'h-' + W.calls.received.length }); };
    await fresh(W);
    A.tillStart({ unit: 'sat', mint: MINT, mints: [MINT, OWN_MINT] }); await settle();
    ok(A.tillAccept('cashuBown', 'token') === true, '(set-up) a token scanned at the keeper’s till is taken');
    await settle(); await settle();
    const got = W.calls.received[0] || {};
    ok(W.calls.received.length === 1 && got.o && got.o.away === true && W.mintUrl === MINT && A.state.screen !== 'switchMint' && !/MOVE|SWITCH/.test(card()),
       'at another mint of the till: taken there by the wallet (away), with no switch-mint offer, the phone where it was', JSON.stringify([W.calls.received, card()]));
    shutCard();
    A.tillAccept('cashuBhere', 'token'); await settle(); await settle();
    const got2 = W.calls.received[1] || {};
    ok(W.calls.received.length === 2 && !(got2.o && got2.o.away), 'at the mint the phone is on: taken as any token is', JSON.stringify(W.calls.received));
    shutCard();
    A.tillAccept('cashuBfar', 'token'); await settle(); await settle();
    ok(W.calls.received.length === 2, 'at a mint the till does not take: not taken away, but asked about as any other mint’s token is', JSON.stringify([W.calls.received.length, card()]));
    shutCard();
    A.tillEnd(); await settle();

    /* ---- 18c. the payer of a till at several mints (review, payer-cross) ------------------------------------------- */
    const two = requestAt([KEEPER_MINT, OWN_MINT], 30);
    const twoRead = REAL.decodeRequest(two);
    ok(twoRead && JSON.stringify(twoRead.mints) === JSON.stringify([KEEPER_MINT, OWN_MINT]), '(set-up) a request naming two mints, the default first', JSON.stringify(twoRead && twoRead.mints));
    W = stubWallet({});
    W.decodeRequest = (t) => REAL.decodeRequest(t);
    W.asksInDollars = () => false;
    W.canonicalMint = (u) => String(u || '').replace(/\/+$/, '');
    W.mintUrl = 'https://y.example.com';
    await fresh(W);
    const offer = A.tapOfferOf(JSON.stringify({ v: 2, req: two, up: true }));
    ok(offer && offer.crossable === true && offer.sameMint === false && JSON.stringify(offer.mints) === JSON.stringify([KEEPER_MINT, OWN_MINT]),
       'a payer at neither mint, facing two: crossable, into the default as into a till of one', JSON.stringify(offer && { c: offer.crossable, s: offer.sameMint }));
    W.mintUrl = OWN_MINT;
    const offer2 = A.tapOfferOf(JSON.stringify({ v: 2, req: two, up: true }));
    ok(offer2 && offer2.sameMint === true, 'a payer at the second mint named: the same mint, paid as it stands', JSON.stringify(offer2 && offer2.sameMint));
    // scanned: the phone's own mint where it is named, else one named where it holds enough, else the default
    ok(A.requestHere(twoRead) === true && A.reqPayMint(twoRead) === OWN_MINT, 'scanned at the second mint: here, and paid here', A.reqPayMint(twoRead));
    W.mintUrl = 'https://y.example.com';
    W.balanceAt = (u) => (String(u) === OWN_MINT ? 1000 : 0);
    ok(A.requestHere(twoRead) === false && A.reqPayMint(twoRead) === OWN_MINT, 'at neither, holding enough at the second: paid at the second, with no crossing', A.reqPayMint(twoRead));
    W.balanceAt = () => 0;
    ok(A.reqPayMint(twoRead) === KEEPER_MINT, 'holding enough at neither: the default, which a crossing goes to', A.reqPayMint(twoRead));
    W.mintUrl = OWN_MINT;
    const quotes = [];
    W.balanceAt = (u) => (String(u) === OWN_MINT ? 1000 : 0);
    W.pendingMoves = () => [];
    W.transferQuote = (from, n, o) => { quotes.push({ from, n, to: o && o.to }); return new Promise(() => {}); };
    const tokens = [];
    W.sendToken = (n, o) => { tokens.push({ n, o }); return new Promise(() => {}); };
    A.setState({ req: twoRead, screen: 'reqOffer', reqBusy: false, reqCollecting: false }); await settle();
    A.makeTokenForRequest({ req: twoRead }); await settle();
    ok(quotes.length === 0 && !/DIFFERENT MINT/.test(card()), 'PAY at the second mint, holding 1,000 there: no crossing quoted, nothing asked about the mint', JSON.stringify([quotes, card()]));
    shutCard();
    A.setState({ req: null, screen: 'home', stack: [] }); await settle();

    /* ---- 18d. the payer of a till in both: a request in each currency for one price (`tapPickOfTwo`) ---------------------- */
    const reqIn = (unit, mints, amount, id) => new REAL_CTX.window.CashuTS.PaymentRequest([], id, amount, unit, mints, undefined, true).toEncodedRequest();
    const satReq = reqIn('sat', [KEEPER_MINT, OWN_MINT], 6250, 'aaaa1111');
    const usdReq = reqIn('usd', [KEEPER_MINT], 500, 'bbbb2222');
    const pair = (o) => JSON.stringify(Object.assign({ v: 2, req: satReq, req2: usdReq, up: true, ask: 1 }, o || {}));
    const payer = async (mint, cents, sats, hold) => {
      W = stubWallet({});
      W.decodeRequest = (t) => REAL.decodeRequest(t);
      W.asksInDollars = (x) => REAL.asksInDollars(x);
      W.canonicalMint = (u) => String(u || '').replace(/\/+$/, '');
      W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd'];
      W.walletChoice = () => ({ hold: hold || '' });
      W.mintUrl = mint;
      /* What is held is held at the payer's mint alone: a balance at a mint the till names pays its request in ecash
       * there (`reqHeldAt`), so a stand-in that held 50,000 at every mint was a payer at all of them. */
      const at = (m) => !m || String(m).replace(/\/+$/, '') === mint;
      W.balanceAt = (m) => (at(m) ? sats : 0);
      W.balanceOf = (u, m) => (at(m) ? (u === 'usd' ? cents : sats) : 0);
      await fresh(W, { balUsdCents: cents, balSats: sats });
    };
    await payer(KEEPER_MINT, 1000, 0);
    let po2 = A.tapOfferOf(pair({ inv: 'lnbcsat-pair' }));
    ok(po2 && po2.req === usdReq && po2.sameMint === true && po2.read && po2.read.unit === 'usd' && po2.crossable === false,
       'a payer holding dollars at the default of a till in bitcoin first: pays the dollar request, in dollars, nothing crossed', JSON.stringify(po2 && { u: po2.read && po2.read.unit, s: po2.sameMint }));
    await payer(KEEPER_MINT, 0, 50000);
    po2 = A.tapOfferOf(pair({ inv: 'lnbcsat-pair' }));
    ok(po2 && po2.req === satReq && po2.sameMint === true && po2.read.unit === 'sat', 'one holding sats there: the sat request', JSON.stringify(po2 && po2.read && po2.read.unit));
    po2 = A.tapOfferOf(JSON.stringify({ v: 2, req: usdReq, req2: satReq, up: true }));
    ok(po2 && po2.req === satReq && po2.sameMint === true, 'whichever of the two is the main, a payer with sats alone pays in sats', JSON.stringify(po2 && po2.read && po2.read.unit));
    await payer(KEEPER_MINT, 1000, 50000, 'dollars');
    po2 = A.tapOfferOf(pair({ inv: 'lnbcsat-pair' }));
    ok(po2 && po2.req === usdReq, 'holding enough of both, chosen to hold dollars: dollars', JSON.stringify(po2 && po2.read && po2.read.unit));
    await payer(KEEPER_MINT, 1000, 50000, 'both');
    po2 = A.tapOfferOf(pair({ inv: 'lnbcsat-pair' }));
    ok(po2 && po2.req === satReq, 'holding enough of both, chosen both: the till’s main', JSON.stringify(po2 && po2.read && po2.read.unit));
    await payer(KEEPER_MINT, 300, 1000);
    po2 = A.tapOfferOf(pair({ inv: 'lnbcsat-pair' }));
    ok(po2 && po2.req === satReq && po2.sameMint === true, 'too little of either: the main, which says what it says of a request not covered', JSON.stringify(po2 && po2.read && po2.read.unit));
    // at the other mint of the set, which issues no dollars and is listed on the sat request alone
    await payer(OWN_MINT, 1000, 50000);
    po2 = A.tapOfferOf(pair({ inv: 'lnbcsat-pair' }));
    ok(po2 && po2.req === satReq && po2.sameMint === true, 'a payer at a mint of the set listed for sats alone: the sat request, paid there', JSON.stringify(po2 && po2.read && po2.read.unit));
    // at a mint the till does not take
    await payer('https://far.example.org', 1000, 50000);
    po2 = A.tapOfferOf(pair({ inv: 'lnbcsat-pair' }));
    ok(po2 && po2.req === satReq && po2.sameMint === false && po2.inv === 'lnbcsat-pair', 'a payer at a mint the till does not take: the main, and its invoice, which lands in the main', JSON.stringify(po2 && { s: po2.sameMint, i: po2.inv }));
    po2 = A.tapOfferOf(JSON.stringify({ v: 2, inv: 'lnbcusd-pair', req: usdReq, req2: satReq, up: true }));
    ok(po2 && po2.req === usdReq && po2.inv === 'lnbcusd-pair' && po2.sameMint === false && !po2.notSats,
       'dollars first, from a mint it does not take: the dollar invoice, which lands in dollars', JSON.stringify(po2 && { r: po2.read && po2.read.unit, n: po2.notSats }));
    po2 = A.tapOfferOf(JSON.stringify({ v: 2, req: usdReq, req2: satReq, up: true }));
    ok(po2 && po2.req === satReq && po2.crossable === true && JSON.stringify(po2.mints) === JSON.stringify([KEEPER_MINT, OWN_MINT]),
       'no invoice on the offer: the sat request, crossed into the default', JSON.stringify(po2 && { c: po2.crossable, m: po2.mints }));
    po2 = A.tapOfferOf(JSON.stringify({ v: 2, req: usdReq, up: true }));
    ok(po2 && /dollars at a mint you do not use/.test(String(po2.notSats)), 'an offer with no req2 is unchanged: a dollar request at another mint, no invoice, refused', JSON.stringify(po2 && po2.notSats));

    /* ---- 18e. a card at a till in both (the keeper, 2026-11-02) ------------------------------------------------------ */
    W = stubWallet({ pin: '2468' });
    W.mints = () => [MINT, OWN_MINT];
    W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd'];
    W.walletChoice = () => ({ hold: 'both' });
    W.cardOnline = () => true;
    await fresh(W, { balUsdCents: 1234 });
    A.tillStart({ unit: 'both', main: 'sat', mint: MINT, mints: [MINT, OWN_MINT] }); await settle();
    A.setState({ amount: '5.00', unit: 'USD', screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-card', recvRail: 'LIGHTNING' }); await settle();
    const runs = [];
    const wasRun = A.fcPayRun, wasW = A.fcW, wasGo = A.fcXmGo, wasOpen = A.fcXmOpen;
    A.fcW = () => W;
    A.fcPayRun = (sats, pin, offline, resuming, share, send, usd, terms) => { runs.push({ sats, usd, terms, asks: A.fcAsks(sats, usd, terms, send) }); };
    A.payByCard(); await settle();
    const run0 = runs[0] || {};
    ok(runs.length === 1 && run0.usd && run0.usd.both === true && JSON.stringify(run0.asks) === JSON.stringify([{ unit: 'usd', amount: 500 }, { unit: 'sat', amount: 6112 }]),
       'a card at a till in bitcoin first is asked 500 cents or the invoice’s 6,112 sats: a dollar card at the default pays dollars, kept as dollars', JSON.stringify(runs));
    // and with no invoice made yet: the card is taken all the same, for the keypad's figure (the keeper, 2026-11-02)
    A.setState({ invoice: '' }); await settle();
    A.payByCard(); await settle();
    ok(runs.length === 2 && runs[1].usd && runs[1].usd.both === true && runs[1].asks.length === 2 && runs[1].asks[1].amount === 6250,
       'before any invoice, CARD at a till in both is taken at once: 500 cents or 6,250 sats at this phone’s price', JSON.stringify(runs[1]));
    runs.pop();
    A.setState({ invoice: 'lnbcsat-card' }); await settle();
    A.fcPayRun = wasRun;
    // a card at the other mint of the set: taken there, no crossing
    const visits = [], opened = [];
    A.fcXmGo = (x, then) => { visits.push(Object.assign({ then }, x)); };
    A.fcXmOpen = (x) => { opened.push(x); };
    A.fcXmBegin({ card: 'other-mint', mint: OWN_MINT, cardUnit: 'usd', key: 'k1', balance: 2000 }, 6250, false, run0.usd);
    ok(visits.length === 1 && visits[0].mint === OWN_MINT && visits[0].tillAway === true && opened.length === 0 && A._fcTillAway && A._fcTillAway.mint === OWN_MINT,
       'a card at another mint of the till: the phone visits that mint to take it there, and no invoice is paid from it', JSON.stringify([visits, opened]));
    // there, the card is asked as at the default, in either currency, and pays this phone's pile at that mint
    A.fcPayRun = (sats, pin, offline, resuming, share, send, usd, terms) => { runs.push({ sats, usd, terms, asks: A.fcAsks(sats, usd, terms, send) }); };
    if (visits[0] && visits[0].then) visits[0].then();
    const run1 = runs[1] || {};
    ok(runs.length === 2 && run1.usd && run1.usd.both === true && !run1.terms && run1.asks.length === 2 && run1.asks[0].unit === 'usd' && run1.asks[0].amount === 500,
       'and at that mint the card is asked as at the default: no crossing, no quote, its dollars kept there', JSON.stringify(run1));
    A.fcPayRun = wasRun;
    // a card at a mint the till does not take: its mint pays the till's invoice, in the main
    A._fcTillAway = null;
    A.fcXmBegin({ card: 'other-mint', mint: 'https://far.example.org', cardUnit: 'usd', key: 'k2', balance: 2000 }, 6250, false, run0.usd);
    ok(visits.length === 1 && opened.length === 1 && opened[0].mint === 'https://far.example.org' && opened[0].bolt11 === 'lnbcsat-card' && opened[0].ask.unit === 'sat' && opened[0].ask.amount === 6112,
       'a card at a mint the till does not take: it pays the invoice in the main, bitcoin', JSON.stringify(opened));
    A.fcXmGo = wasGo; A.fcXmOpen = wasOpen; A.fcW = wasW;
    A.setState({ fcXm: null, screen: 'confirm', stack: ['amount'] }); await settle();
    A.closeReceive(); await settle();
    A.tillEnd(); await settle();
  }

  // ---- 19. the road to the mint, opened as a screen that will ask it something opens ----------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await fresh(W);
    let n = W.calls.warms;
    await keeperTill(W);
    ok(tillAmount() && W.calls.warms === n + 1, 'opening the till: the road to the mint is opened for the first invoice', String(W.calls.warms - n));
    n = W.calls.warms;
    A.setState({ screen: 'paid', stack: [], recv: { live: 'in' }, recvResolved: true }); await settle(); V().dismissPaid(); await wait(560); await settle();
    ok(tillAmount() && W.calls.warms === n + 1, 'PAID back to SET AMOUNT: opened again for the next customer’s invoice (the wallet holds it to once a minute)',
       String(W.calls.warms - n));
    A.tillEnd(); await settle();
    await fresh(W);
    n = W.calls.warms;
    A.setState({ screen: 'amount', flow: 'send', stack: ['home'], amount: '', unit: 'USD' }); await settle();
    ok(W.calls.warms === n, 'SEND’s keypad with nothing typed: nothing opened yet', String(W.calls.warms - n));
    A.press('5'); await settle();
    ok(W.calls.warms === n + 1, 'the keypad reaching an amount: the road is opened for the fee quote after NEXT', String(W.calls.warms - n));
    A.press('0'); await settle();
    ok(W.calls.warms === n + 1, 'and typing on asks nothing more', String(W.calls.warms - n));
    await fresh(W);
    n = W.calls.warms;
    A.setState({ screen: 'amount', flow: 'receive', stack: ['home'], amount: '', unit: 'USD' }); await settle();
    ok(W.calls.warms === n + 1, 'a receive’s amount screen, outside the till, as before', String(W.calls.warms - n));
    await fresh(W);
    n = W.calls.warms;
    A.setState({ screen: 'flashcard', stack: ['home'] }); await settle();
    ok(W.calls.warms === n + 1, 'a card’s screen: opened for the load or the claim after it', String(W.calls.warms - n));
    await fresh(W);
  }

  // ---- 20. tips: ACCEPT TIPS?, who they go to, the tip buttons, CASHIER CODES as a list ------------------------------------
  {
    const ID = (n) => '02' + String(n).repeat(64).slice(0, 64);
    const NO = (n) => String(n).repeat(64).slice(0, 64);
    const contacts = () => [
      { handle: 'foxyid1ana', name: 'Ana', at: 1, cid: { id: ID(1), nostr: NO(1) } },
      { handle: 'foxyid1ben', name: 'Ben', at: 2, cid: { id: ID(2), nostr: NO(2) } },
    ];
    const typeInCard = async (text, label) => {
      const f = A._blockedEl && A._blockedEl.querySelector('input');
      if (f) f.value = text;
      press(A._blockedEl, label); await settle();
    };
    // a card's button, or where no card has it, the ACCEPT TIPS? screen's
    const pressCard = async (label) => { if (!press(A._blockedEl, label)) press(tipsEl(), label); await settle(); };
    const mr = () => A.renderMints({ s: A.state, sc: 'switchMint' });
    const openTill = async (W) => { await fresh(W); A.tillOpen(); await settle(); };

    // 20a: YES, MYSELF
    let W = stubWallet({ pin: '2468' });
    await openTill(W);
    ok(tipsAsked() && /YES/.test(tipsText()) && /NO/.test(tipsText()) && /\$1, \$2, \$5 and OTHER/.test(tipsText()), '20a ACCEPT TIPS?: YES or NO, and what payers will see', tipsText());
    {
      // a screen of the set-up family, not a card: its title beside the back button, then the divider, then the line
      const el = tipsEl();
      const head = el && el.children[0];
      const round = head && head.querySelector('svg');
      const title = head && Array.prototype.slice.call(head.querySelectorAll('div')).find((d) => d.textContent === 'ACCEPT TIPS?');
      const rule = el && el.children[1];
      ok(!card() && !!round && !!title && !!rule && /height: ?1px/.test(rule.getAttribute('style'))
        && /\$1, \$2, \$5 and OTHER/.test(el.children[2].textContent), 'ACCEPT TIPS? is a full screen: title beside the back button, divider, the line under it',
        JSON.stringify([!!card(), !!round, !!title, rule && rule.getAttribute('style'), el && el.children[2] && el.children[2].textContent]));
    }
    await pressCard('YES');
    ok(/TIPS GO TO/.test(card()) && /MYSELF/.test(card()) && /ONE PERSON/.test(card()) && /GROUP/.test(card()), 'YES: TIPS GO TO, MYSELF, ONE PERSON, GROUP', card());
    await pressCard('BACK');
    ok(tipsAsked(), 'BACK off TIPS GO TO: ACCEPT TIPS? again');
    await pressCard('YES');
    A._blockedEl.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await settle(); await settle();
    ok(tipsAsked() && !A.state.till, 'TIPS GO TO closed with no answer: ACCEPT TIPS? still there to answer');
    await pressCard('YES'); await pressCard('MYSELF');
    ok(A.state.till && tillAmount() && JSON.stringify(A.state.till.tips) === JSON.stringify({ on: true, to: 'self', ids: [] }) && W.calls.tipsSet.length === 1,
      'MYSELF: the till opens, its tips to the keeper, kept with the till', JSON.stringify(A.state.till && A.state.till.tips));

    // walked away from: no till, the wallet's record let go
    W = stubWallet({ pin: '2468' });
    await openTill(W);
    A.back(); await settle(); await settle();
    ok(!A.state.till && W.calls.keeperCloses === 1 && W.calls.tipsSet.length === 0 && A.state.screen === 'home',
      'back off ACCEPT TIPS?: no till, the wallet told to let go, home', JSON.stringify([A.state.screen, W.calls.keeperCloses]));

    // ONE PERSON: a contact
    W = stubWallet({ pin: '2468' });
    W.cids = contacts();
    await openTill(W);
    await pressCard('YES'); await pressCard('ONE PERSON');
    let rm = mr();
    ok(A.state.screen === 'switchMint' && A.state.tillList === 'person' && rm.mintTitle === 'TIPS GO TO' && rm.mintRows.map((r) => r.name).join() === 'Ana,Ben'
      && rm.tillAddLabel === 'PASTE AN ECASH ID' && rm.tillNextLabel === 'SCAN AN ECASH ID' && rm.mintPickers === false,
      'ONE PERSON: the SWITCH MINT list of Ecash ID contacts, PASTE and SCAN under it', JSON.stringify([rm.mintTitle, rm.mintRows.map((r) => r.name), rm.tillAddLabel, rm.tillNextLabel]));
    A.back(); await settle();
    ok(/TIPS GO TO/.test(card()) && A.state.screen !== 'switchMint', 'back off it: TIPS GO TO again');
    await pressCard('ONE PERSON');
    mr().mintRows[1].tap(); await settle();
    ok(A.state.till && A.state.till.tips.to === 'one' && A.state.till.tips.ids.length === 1 && A.state.till.tips.ids[0].id === ID(2) && A.state.till.tips.ids[0].name === 'Ben'
      && A.state.till.tips.ids[0].pct === 100 && A.state.screen === 'amount' && !A.state.tillList,
      'a contact tapped: tips to Ben, 100%, and the till opens', JSON.stringify(A.state.till && A.state.till.tips));

    // ONE PERSON: pasted, not a contact: NAME THIS CONTACT? first, kept as one
    W = stubWallet({ pin: '2468' });
    W.idTexts = { foxyid1dee: { id: ID(4), nostr: NO(4) }, foxyid1me: { id: ID(5), nostr: NO(5), own: true } };
    await openTill(W);
    await pressCard('YES'); await pressCard('ONE PERSON');
    ok(mr().mintNowLine === 'No Ecash ID contacts yet. Paste or scan one.', 'with no contacts, the line says to paste or scan one');
    mr().tillAdd(); await settle();
    ok(/PASTE AN ECASH ID/.test(card()) && !!A._blockedEl.querySelector('input'), 'PASTE AN ECASH ID: a card with a field');
    await typeInCard('foxyid1me', 'NEXT'); await settle();
    ok(/THIS IS YOUR ECASH ID/.test(card()) && /MYSELF/.test(card()), 'this phone’s own: pick MYSELF instead', card());
    shutCard(); await settle();
    mr().tillAdd(); await settle();
    await typeInCard('nonsense', 'NEXT'); await settle();
    ok(/THAT WON’T WORK/.test(card()) && /not an Ecash ID/.test(card()), 'one that is not an ID is refused in the contacts’ words', card());
    shutCard(); await settle();
    mr().tillAdd(); await settle();
    await typeInCard('foxyid1dee', 'NEXT'); await settle();
    ok(/NAME THIS CONTACT\?/.test(card()), 'an ID that is not a contact: NAME THIS CONTACT? first', card());
    await typeInCard('', 'SAVE'); await settle();
    ok(/NAME THIS CONTACT\?/.test(card()) && !A.state.till, 'no name: asked again, nothing kept');
    await typeInCard('Dee', 'SAVE'); await settle(); await settle();
    ok(W.calls.cidAdds.length === 1 && W.calls.cidAdds[0][1] === 'Dee' && A.state.till && A.state.till.tips.ids[0].name === 'Dee' && A.state.till.tips.ids[0].id === ID(4),
      'named Dee: kept as a contact, and the tips go to Dee', JSON.stringify(A.state.till && A.state.till.tips));

    // GROUP: rows, shares that add up to 100, ADD, REMOVE, SAVE
    W = stubWallet({ pin: '2468' });
    W.cids = contacts().concat([{ handle: 'foxyid1cy', name: 'Cy', at: 3, cid: { id: ID(3), nostr: NO(3) } }]);
    await openTill(W);
    await pressCard('YES'); await pressCard('GROUP');
    rm = mr();
    ok(A.state.tillList === 'group' && rm.mintTitle === 'GROUP' && rm.mintRows.length === 0 && rm.tillAddLabel === 'ADD' && rm.tillNextLabel === 'SAVE' && rm.tillNextBg !== 'var(--acc)',
      'GROUP: an empty list, ADD, and SAVE grey', JSON.stringify([rm.mintTitle, rm.tillAddLabel, rm.tillNextLabel, rm.tillNextBg]));
    rm.tillNext(); await settle();
    ok(A.state.tillList === 'group' && !A.state.till && toasts.slice(-1)[0] === 'Add someone first.', 'SAVE with nobody: nothing, and why', toasts.slice(-1)[0]);
    rm.tillAdd(); await settle();
    ok(A.state.tillList === 'person' && mr().mintTitle === 'ADD TO THE GROUP', 'ADD: the contacts, to add one');
    mr().mintRows[0].tap(); await settle();
    rm = mr();
    ok(A.state.tillList === 'group' && rm.mintRows.length === 1 && rm.mintRows[0].text === '100%' && rm.tillNextBg === 'var(--acc)', 'Ana added: the whole 100%, and SAVE in fur', JSON.stringify(rm.mintRows.map((r) => r.text)));
    rm.tillAdd(); await settle();
    ok(mr().mintRows.map((r) => r.name).join() === 'Ben,Cy', 'one already in the group is not offered again');
    mr().mintRows[0].tap(); await settle();
    rm = mr();
    ok(rm.mintRows.map((r) => r.text).join() === '100%,0%' && rm.tillNextBg !== 'var(--acc)' && /add up to 100% of 100%/.test(rm.mintNowLine),
      'Ben added with what is left, 0%: SAVE grey', JSON.stringify([rm.mintRows.map((r) => r.text), rm.mintNowLine]));
    rm.mintRows[0].tap(); await settle();
    ok(/ANA/.test(card()) && !!A._blockedEl.querySelector('input') && /REMOVE/.test(card()), 'a row tapped: its share in a field, SET, REMOVE', card());
    await typeInCard('60', 'SET');
    mr().mintRows[1].tap(); await settle();
    await typeInCard('150', 'SET');
    ok(toasts.slice(-1)[0] === 'A share is a whole percent from 1 to 100.' && mr().mintRows[1].text === '0%', 'a share over 100 is refused');
    mr().mintRows[1].tap(); await settle();
    await typeInCard('40', 'SET');
    rm = mr();
    ok(rm.mintRows.map((r) => r.text).join() === '60%,40%' && rm.tillNextBg === 'var(--acc)' && /add up to 100% of 100%/.test(rm.mintNowLine), '60 and 40: SAVE in fur');
    rm.tillAdd(); await settle(); mr().mintRows[0].tap(); await settle();
    ok(mr().mintRows.length === 3 && mr().mintRows[2].text === '0%' && mr().tillNextBg !== 'var(--acc)', 'Cy added at 0%: SAVE grey again');
    mr().mintRows[2].tap(); await settle(); await pressCard('REMOVE');
    rm = mr();
    ok(rm.mintRows.length === 2 && rm.tillNextBg === 'var(--acc)', 'REMOVE: Cy off, SAVE in fur');
    A.back(); await settle();
    ok(/TIPS GO TO/.test(card()), 'back off the group: TIPS GO TO again');
    await pressCard('GROUP');
    ok(mr().mintRows.length === 0, '(GROUP again starts from the till’s answer, here none)');
    mr().tillAdd(); await settle(); mr().mintRows[0].tap(); await settle();
    mr().tillAdd(); await settle(); mr().mintRows[0].tap(); await settle();
    mr().mintRows[0].tap(); await settle(); await typeInCard('70', 'SET');
    mr().mintRows[1].tap(); await settle(); await typeInCard('30', 'SET');
    mr().tillNext(); await settle();
    ok(A.state.till && A.state.till.tips.to === 'group' && A.state.till.tips.ids.map((r) => r.name + r.pct).join() === 'Ana70,Ben30' && W.calls.tipsSet.slice(-1)[0].to === 'group',
      'SAVE: tips split 70/30, kept with the till, and the till opens', JSON.stringify(A.state.till && A.state.till.tips));
    // eight at most: ADD gone at eight
    A.setState({ screen: 'switchMint', stack: ['amount'], tillList: 'group', tillGroup: Array.from({ length: 8 }, (_, i) => ({ id: ID(i + 1), nostr: NO(i + 1), name: 'P' + i, pct: i ? 12 : 16 })) });
    await settle();
    ok(mr().tillAddShown === false && mr().tillNextBg === 'var(--acc)', 'a group of eight: no ADD');
    A.back(); await settle();

    // 20b: the tip buttons on the keeper's receive screen
    W = stubWallet({ pin: '2468' });
    await fresh(W);
    A.tillStart({ unit: 'sat', tips: { on: true, to: 'one', ids: [{ id: ID(1), nostr: NO(1), name: 'Ana', pct: 100 }] } }); await settle();
    A.setState({ amount: '10', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    let v = V();
    ok(v.tipRowShown === false && v.tipAddShown === true && v.tipChips.length === 0 && /ADD A TIP/.test(textOf(w)) && !/\$1\$2\$5OTHER/.test(textOf(w).replace(/\s/g, '')),
      '20b the till’s receive: the tips folded into one ADD A TIP, the buttons not drawn', JSON.stringify([v.tipRowShown, v.tipAddShown, v.tipChips.length]));
    v.tipAdd(); await settle();
    v = V();
    ok(v.tipAddShown === false && !/ADD A TIP/.test(textOf(w)), 'ADD A TIP tapped: it gives way to the row');
    ok(v.tipRowShown === true && v.tipChips.map((c) => c.label).join() === '$1,$2,$5,OTHER' && v.tipLine === 'TIP', '20b the till’s receive: $1, $2, $5, OTHER under the amount, no NO',
      JSON.stringify(v.tipChips.map((c) => c.label)));
    ok(/\$1\$2\$5OTHER/.test(textOf(w).replace(/\s/g, '')), 'and drawn');
    const inv0 = W.calls.invoices.length;
    v.tipChips[1].tap(); await settle();
    v = V();
    ok(A.state.amount === '12' && A.state.tillTip && A.state.tillTip.cents === 200 && A.state.tillTip.base === '10' && v.tipChips[1].bg === 'var(--acc)'
      && v.tipLine === 'Includes a $2.00 tip', '$2: the amount is $12, the tip on it, its button lit', JSON.stringify([A.state.amount, A.state.tillTip, v.tipLine]));
    ok(W.calls.invoices.length === inv0 + 1 && W.calls.invoices[inv0].amount === 15000, 'and the invoice is made again for the total, 15,000 sats', JSON.stringify(W.calls.invoices.slice(inv0)));
    ok(v.confirmAmount === '$ 12.00', 'the amount on screen is the total', v.confirmAmount);
    v.tipChips[1].tap(); await settle();
    ok(A.state.amount === '10' && !A.state.tillTip && W.calls.invoices.length === inv0 + 2 && W.calls.invoices[inv0 + 1].amount === 12500, 'the same tip again takes it off: $10, the invoice again');
    V().tipChips[0].tap(); await settle(); V().tipChips[2].tap(); await settle();
    ok(A.state.amount === '15' && A.state.tillTip.cents === 500 && A.state.tillTip.base === '10', '$1 then $5: $15, the tip $5 on the $10', JSON.stringify(A.state.tillTip));
    V().tipChips[3].tap(); await settle();
    ok(A.state.screen === 'amount' && A.state.flow === 'tillTip' && V().amountTitle === 'TIP' && V().amountSubtitle === 'How much is the tip?' && A.state.amount === '',
      'OTHER: SET AMOUNT for the tip', JSON.stringify([A.state.screen, A.state.flow, V().amountTitle]));
    A.back(); await settle(); await wait(30); await settle();
    ok(A.state.screen === 'confirm' && A.state.amount === '15' && A.state.tillTip && A.state.tillTip.pick === 500, 'back off it: the receive, with the $5 tip it had', JSON.stringify([A.state.screen, A.state.amount]));
    V().tipChips[3].tap(); await settle();
    A.press('3'); A.press('5'); A.press('0'); await settle();
    V().next(); await settle(); await wait(30); await settle();
    v = V();
    ok(A.state.screen === 'confirm' && A.state.amount === '13.50' && A.state.tillTip.cents === 350 && A.state.tillTip.pick === 'other' && v.tipChips[3].label === '$3.50',
      'a tip of $3.50 typed: $13.50, OTHER says $3.50', JSON.stringify([A.state.amount, A.state.tillTip, v.tipChips[3].label]));
    ok(['till', 'one', 'self', 'confirm'].indexOf(A.state.screen) >= 0 && !!A.state.till, 'still in the till');
    // back to SET AMOUNT: the amount typed, no tip
    A.back(); await settle(); await settle();
    ok(tillAmount() && A.state.amount === '10' && !A.state.tillTip, 'back to SET AMOUNT: $10 again, no tip', JSON.stringify([A.state.screen, A.state.amount]));
    // PAID with a tip: the tip part to the wallet
    A.setState({ amount: '10', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    ok(V().tipAddShown === true && V().tipRowShown === false, 'the next invoice: ADD A TIP folded again');
    V().tipAdd(); await settle();
    V().tipChips[1].tap(); await settle();
    ok(V().tipRowShown === true && V().tipAddShown === false, 'a tip chosen: the row stays open, its line said', V().tipLine);
    W.tips = A.state.till.tips;
    // (the PAID of the invoice on screen: a tip goes with its own sale alone, red team 2026-11-22 DEP-T1)
    const sale1 = String(A.state.invoiceHash || '');
    ok(!!sale1, 'the tip’s receive shows an invoice', sale1);
    A.setState({ screen: 'paid', stack: ['amount', 'confirm'], paidUnit: 'sat', paidAmount: 15000, paidHash: sale1 }); await settle(); await settle();
    ok(W.calls.tipTaken.length === 1 && W.calls.tipTaken[0].amount === 2500 && W.calls.tipTaken[0].unit === 'sat' && W.calls.tipTaken[0].hash === sale1,
      'PAID 15,000 sats for $10 + $2: 2,500 sats of it passed on as the tip, by the sale’s row', JSON.stringify(W.calls.tipTaken));
    /* The keeper's receipt: a sale's row says the sale and the tip as two figures beside each other (its amount is the two
     * together), so a cashier's sale that was nearly all tip is plain at a glance. */
    const rowSaid = A.tillTipRowText({ sats: 10014, tillTip: 9999, tillTipUnit: 'sat' });
    ok(/^sale ₿ 15 · tip ₿ 9,999$/.test(rowSaid), 'a sale’s row itemizes it: sale ₿ 15 · tip ₿ 9,999', rowSaid);
    ok(/^sale \$ 10\.00 · tip \$ 2\.00$/.test(A.tillTipRowText({ unit: 'usd', amount: 1200, tillTip: 200, tillTipUnit: 'usd' })),
      'and in dollars: sale $ 10.00 · tip $ 2.00', A.tillTipRowText({ unit: 'usd', amount: 1200, tillTip: 200, tillTipUnit: 'usd' }));
    ok(A.tillTipRowText({ sats: 500 }) === '', 'a row with no tip says nothing of one');
    // and a row's word of its sale: one paid in the other unit says what it counted as; one that is no sale says so
    ok(A.tillSaleRowText({ sats: 5000, tillFor: 'usd', tillValue: 500, tillRate: 100000 }) === 'counted as $ 5.00', 'a sale paid in sats: counted as $ 5.00',
      A.tillSaleRowText({ sats: 5000, tillFor: 'usd', tillValue: 500, tillRate: 100000 }));
    ok(A.tillSaleRowText({ sats: 500, tillNotSale: true }) === 'not a sale, give it back', 'a payment that is no sale: the keeper reads not a sale, give it back',
      A.tillSaleRowText({ sats: 500, tillNotSale: true }));
    ok(A.tillSaleRowText({ sats: 500 }) === '', 'an ordinary sale says nothing more');
    ok(/^Tip .* · goes to Ana$/.test(toasts.slice(-1)[0] || ''), 'and said', toasts.slice(-1)[0]);
    A.setState({ screen: 'paid', stack: ['amount'], paidUnit: 'sat', paidAmount: 9000, paidHash: 'sale-2' }); await settle();
    ok(W.calls.tipTaken.length === 1, 'a later PAID with no tip on screen passes nothing on');
    // a request paid: the receive closes before PAID, and the tip still goes
    A.setState(Object.assign({}, A.homeState())); await settle();
    A.setState({ amount: '10', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    ok(V().tipAddShown === true, 'after PAID, the next sale’s receive starts folded');
    V().tipAdd(); await settle();
    V().tipChips[0].tap(); await settle();
    A.closeReceive('req-abc'); await settle(); await settle();
    ok(tillAmount() && A.state.amount === '', '(a request paid closes the receive: the till’s SET AMOUNT)');
    // another payment's PAID before the sale's (an Ecash ID payment): no tip out of it, and the sale's tip still waits
    A.setState({ screen: 'paid', stack: ['amount'], paidUnit: 'usd', paidAmount: 10000, paidHash: 'cid-in-1' }); await settle();
    ok(W.calls.tipTaken.length === 1, 'an unrelated PAID while a request’s tip waits passes nothing on');
    A.setState(Object.assign({}, A.homeState())); await settle();
    A.setState({ screen: 'paid', stack: ['amount'], paidUnit: 'usd', paidAmount: 1100, paidHash: 'req-abc' }); await settle();
    ok(W.calls.tipTaken.length === 2 && W.calls.tipTaken[1].amount === 100 && W.calls.tipTaken[1].unit === 'usd', 'and its PAID, $11 in dollars, passes on the $1', JSON.stringify(W.calls.tipTaken[1]));
    // X on a receive with a tip: the tip goes with the screen, and a later PAID (an Ecash ID payment of $100) takes none
    A.setState({ amount: '5', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    V().tipAdd(); await settle();
    V().tipChips[2].tap(); await settle();
    ok(A.state.tillTip && A.state.tillTip.cents === 500, 'a $5 sale with a $5 tip on screen');
    V().closeToHome(); await settle(); await settle();
    A.setState({ screen: 'paid', stack: ['amount'], paidUnit: 'usd', paidAmount: 10000, paidHash: 'cid-in-2' }); await settle();
    ok(W.calls.tipTaken.length === 2, 'X, then an unrelated $100 receive: no tip is taken from it', JSON.stringify(W.calls.tipTaken.slice(2)));
    // tips off: no buttons
    A.tillEnd(); await settle();
    await fresh(W);
    A.tillStart({ unit: 'sat' }); await settle();
    A.setState({ amount: '10', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    ok(V().tipRowShown === false && V().tipAddShown === false && !/OTHER/.test(textOf(w)) && !/ADD A TIP/.test(textOf(w)), 'a till with tips off: no tip buttons, no ADD A TIP');
    A.tillEnd(); await settle();
    // in sats typed: the tip in sats at the price
    await fresh(W);
    A.tillStart({ unit: 'sat', tips: { on: true, to: 'self', ids: [] } }); await settle();
    A.setState({ amount: '10000', unit: 'SATS', screen: 'confirm', stack: ['amount'] }); await settle();
    V().tipAdd(); await settle();
    V().tipChips[0].tap(); await settle();
    ok(A.state.amount === '11250' && A.state.tillTip.num === 1250 && A.state.tillTip.den === 11250, 'sats typed: $1 is 1,250 sats more, the tip 1,250 of 11,250', JSON.stringify(A.state.tillTip));
    A.tillEnd(); await settle();

    // 20c: a cashier on a code with tips, and without
    W = stubWallet({});
    await cashierTill(W, passOf({ tips: true }));
    A.setState({ amount: '10', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    ok(V().tipAddShown === true && V().tipRowShown === false, '20c a cashier on a code with tips: ADD A TIP');
    V().tipAdd(); await settle();
    ok(V().tipRowShown === true, 'and tapped, the buttons');
    V().tipChips[2].tap(); await settle();
    A._creqs = {};
    A.railRequest(18750); await settle();
    let rq = W.calls.requests.filter((r) => r.amount === 18750).slice(-1)[0];
    ok(rq && rq.opts.lockPub === LOCK && rq.opts.tillTip === 6250, 'its request for $15 (18,750 sats) names the keeper’s lock and the $5 tip, 6,250 sats', JSON.stringify(rq && rq.opts));
    const ia = W.calls.invoices.slice(-1)[0];
    ok(ia && ia.opts && ia.opts.lockPub === LOCK && ia.opts.tillTip === 6250, 'and so does its invoice', JSON.stringify(ia && ia.opts));
    A.tapOnlyRequest(18750);
    rq = W.calls.requests.slice(-1)[0];
    ok(rq && rq.opts.tillTip === 6250, 'and a tap’s request');
    const keyTip = Object.keys(A._creqs).filter((k) => /\|tip/.test(k));
    ok(keyTip.length >= 1, 'a request with a tip is kept apart from one without', Object.keys(A._creqs).join(' '));
    A.setState({ screen: 'paid', stack: ['amount'], paidUnit: 'sat', paidAmount: 18750, paidHash: 'till-x' }); await settle();
    ok(W.calls.tipTaken.length === 0, 'a cashier’s PAID passes nothing on itself: its delivery says the tip, and the keeper passes it on');
    A.tillEnd(); await settle();
    W = stubWallet({});
    await cashierTill(W, passOf());
    A.setState({ amount: '10', unit: 'USD', screen: 'confirm', stack: ['amount'] }); await settle();
    ok(V().tipRowShown === false && V().tipAddShown === false, 'a cashier on a code without tips: none');
    A.railRequest(12500); await settle();
    rq = W.calls.requests.slice(-1)[0];
    ok(rq && !('tillTip' in rq.opts), 'and no tip on its requests');
    A.tillEnd(); await settle();

    // 20d: CASHIER CODES as a list: ADD, several at once, a row again with END, PAST
    W = stubWallet({ pin: '2468' });
    await fresh(W);
    A.tillStart({ unit: 'sat', tips: { on: true, to: 'one', ids: [{ id: ID(1), nostr: NO(1), name: 'Ana', pct: 100 }] } }); await settle();
    V().amtCodeTap(); await settle(); await typePin('2468');
    rm = mr();
    ok(A.state.tillList === 'codes' && rm.mintTitle === 'CASHIER CODES' && rm.mintRows.length === 0 && rm.tillNextLabel === 'ADD A CASHIER' && /No code is live/.test(rm.mintNowLine)
      && rm.tillPastShown === false, '20d CASHIER CODES: none live yet, ADD A CASHIER', JSON.stringify([rm.mintTitle, rm.mintNowLine]));
    rm.tillNext(); await settle();
    ok(/NAME THIS CODE\?/.test(card()), 'ADD A CASHIER: a name for its row first');
    await typeInCard('Front', 'NEXT');
    ok(tipsAsked() && /Now: Tips to Ana/.test(tipsText()), 'then ACCEPT TIPS?, the till’s answer said', JSON.stringify([A.state.screen, tipsText(), card()]));
    A.back(); await settle();
    ok(A.state.screen === 'switchMint' && A.state.tillList === 'codes' && mr().mintTitle === 'CASHIER CODES' && W.calls.passOpts.length === 0 && !!A.state.till,
      'back off it: CASHIER CODES again, no code made, the till as it was', JSON.stringify([A.state.screen, A.state.tillList]));
    mr().tillNext(); await settle();
    await typeInCard('Front', 'NEXT');
    await pressCard('NO'); await settle(); await settle();
    let po = W.calls.passOpts.slice(-1)[0];
    ok(po && po.fresh === true && po.label === 'Front' && po.tips && po.tips.on === false && stage() && stage().getAttribute('data-stage') === 'tillPass' && /No tips/.test(stage().textContent),
      'NO: a fresh code, labelled, without tips, its QR shown', JSON.stringify(po));
    press(stage(), 'DONE'); await settle();
    mr().tillNext(); await settle();
    await typeInCard('Patio', 'NEXT'); await pressCard('YES'); await pressCard('MYSELF'); await settle(); await settle();
    po = W.calls.passOpts.slice(-1)[0];
    ok(po && po.label === 'Patio' && po.tips.on && po.tips.to === 'self' && /Tips to you/.test(stage().textContent), 'another, Patio, with tips to the keeper', JSON.stringify(po));
    press(stage(), 'DONE'); await settle();
    rm = mr();
    ok(rm.mintRows.length === 2 && rm.mintRows.map((r) => r.name).join() === 'Front,Patio' && rm.mintRows.every((r) => r.text === 'LIVE')
      && /No tips/.test(rm.mintRows[0].host) && /Tips to you/.test(rm.mintRows[1].host) && /Ends /.test(rm.mintRows[0].host) && /bitcoin/.test(rm.mintRows[0].host),
      'two live at once, each with its mint, currency, tips and end', JSON.stringify(rm.mintRows.map((r) => [r.name, r.host])));
    rm.mintRows[0].tap(); await settle();
    ok(stage() && /END THIS CODE/.test(stage().textContent) && /Front/.test(stage().textContent), 'a row tapped: its QR again, with END THIS CODE');
    press(stage(), 'END THIS CODE'); await settle();
    ok(/END THIS CODE\?/.test(card()) && /not told/.test(card()), 'END asks first, and says its cashier is not told', card());
    await pressCard('END'); await settle();
    rm = mr();
    ok(W.calls.passEnds.length === 1 && rm.mintRows.length === 1 && rm.mintRows[0].name === 'Patio' && rm.tillPastShown === true && rm.tillPastRows.length === 1
      && rm.tillPastRows[0].name === 'Front' && rm.tillPastRows[0].text === 'ENDED' && / – /.test(rm.tillPastRows[0].host),
      'ended: Front under PAST, ENDED, with when it ran; Patio still live', JSON.stringify([rm.mintRows.map((r) => r.name), rm.tillPastRows.map((r) => [r.name, r.text, r.host])]));
    ok(/PAST/.test(textOf(w)) && /ENDED/.test(textOf(w)), 'PAST drawn under the live ones');
    ok(!/\$ ?\d/.test(rm.mintRows.concat(rm.tillPastRows).map((r) => r.host + r.text).join(' ')), 'no figure of what any code took, anywhere on the list');
    W.passes.forEach((x) => { if (x.label === 'Patio') x.exp = Math.floor(Date.now() / 1000) - 10; });
    A.setState({ menuTick: 1 }); await settle();
    rm = mr();
    ok(rm.mintRows.length === 0 && rm.tillPastRows.map((r) => r.name + ':' + r.text).sort().join() === 'Front:ENDED,Patio:EXPIRED', 'run out: EXPIRED under PAST too');
    A.back(); await settle();
    ok(tillAmount(), 'back off the list: the till');
    A.tillEnd(); await settle();
  }

  // ---- 21. the till's receive screen: no NOTE, COPY, SCAN or CARD; PAY WITH FOXY CARD in SHARE's place ----------------------
  {
    const W = stubWallet({});
    await fresh(W);
    const rounds = () => ['NOTE', 'COPY', 'SCAN', 'CARD'].filter((l) => Array.prototype.slice.call(w.document.querySelectorAll('div'))
      .some((d) => d.textContent === l && d.children.length === 0));
    // outside the till: as ever
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['home'], invoice: 'lnbc-plain', recvRail: 'LIGHTNING' }); await settle();
    let v = V();
    eq(rounds(), ['NOTE', 'COPY', 'SCAN', 'CARD'], '21 the ordinary receive: NOTE, COPY, SCAN and CARD drawn');
    ok(v.recvRoundShown === true && v.recvBigLabel === 'SHARE' && /SHARE/.test(textOf(w)) && !/PAY WITH FOXY CARD/.test(textOf(w)), 'and SHARE, no PAY WITH FOXY CARD');
    let paid = 0;
    const wasPay = A.payByCard;
    A.payByCard = () => { paid += 1; };
    let shared = 0;
    const wasShare = W.share;
    W.share = () => { shared += 1; return true; };
    V().recvBigTap(); await settle();
    ok(shared === 1 && paid === 0, 'SHARE there shares the code', JSON.stringify([shared, paid]));
    A.setState(A.homeState()); await settle();
    // the keeper's till
    A.tillStart({ unit: 'sat' }); await settle();
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], invoice: 'lnbc-till', recvRail: 'LIGHTNING' }); await settle();
    v = V();
    eq(rounds(), [], 'the till’s receive: none of NOTE, COPY, SCAN, CARD drawn');
    ok(v.recvRoundShown === false && v.recvBigLabel === 'PAY WITH FOXY CARD' && /PAY WITH FOXY CARD/.test(textOf(w)) && !/SHARE/.test(textOf(w)),
      'the big button reads PAY WITH FOXY CARD, no SHARE', v.recvBigLabel);
    ok(v.recvBigDim === '1' && v.recvCardShown === true, 'not greyed where CARD would be there');
    v.recvBigTap(); await settle();
    ok(paid === 1 && shared === 1, 'PAY WITH FOXY CARD does what CARD did: the card paying this invoice, nothing shared', JSON.stringify([paid, shared]));
    v.shareQr(); await settle();
    ok(shared === 1, 'and SHARE’s own way in shares nothing in the till');
    ok(/LIGHTNING/.test(textOf(w)) && !/NETWORK/.test(textOf(w)) && !!w.document.querySelector('img[data-req-qr]'), 'the network chip (LIGHTNING, no NETWORK label over it) and the QR stay');
    {
      // a mint of two balances, the till in bitcoin alone: the WALLET chip would do nothing there, so it is not drawn, and the
      // NETWORK chip takes the row alone, as at a mint of one balance
      const wasTwo = W.twoUnits, wasUnits = W.mintUnits;
      W.twoUnits = () => true; W.mintUnits = () => ['sat', 'usd'];
      A.setState({ screen: 'amount', stack: [] }); await settle();
      A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], invoice: 'lnbc-till-two', recvRail: 'LIGHTNING' }); await settle();
      v = V();
      const chip = (l) => !!w.document.querySelector('[aria-label="' + l + '"]');
      ok(v.recvChipsOne === true && v.recvChipsTwo === false && !chip('Wallet') && chip('Network') && /LIGHTNING/.test(textOf(w)) && !/BITCOIN/.test(textOf(w)),
        'the till in bitcoin at a mint of two balances: no WALLET chip, the NETWORK chip alone', JSON.stringify([v.recvChipsOne, v.recvChipsTwo, chip('Wallet'), chip('Network')]));
      W.twoUnits = wasTwo; W.mintUnits = wasUnits;
    }
    // a cashier's (the keeper, 2026-12-04): CARD is there online, so the button is lit and pays by card
    await cashierTill(W);
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat', invoice: 'lnbc-cashier', recvRail: 'LIGHTNING' }); await settle();
    v = V();
    ok(v.recvCardShown === true && v.recvBigDim === '1' && v.recvBigLabel === 'PAY WITH FOXY CARD', 'a cashier’s: PAY WITH FOXY CARD lit, as CARD is there', JSON.stringify([v.recvBigDim, v.recvCardShown]));
    v.recvBigTap(); await settle();
    ok(paid === 2 && shared === 1, 'and tapped, it pays by card', JSON.stringify([paid, shared]));
    eq(rounds(), [], 'nor any round button');
    A.payByCard = wasPay; W.share = wasShare;
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle();
  }

  // ---- 22. a cashier's till says PAID for the till's money alone (red team 2026-11-22, POS-C4) -----------------------------
  {
    const W = stubWallet({});
    W.tillRowOf = (h) => { const r = W.rows.find((x) => x.hash === h); return r ? { till: !!r.till, forKeeper: !!r.forKeeper } : null; };
    await cashierTill(W);
    W.rows = [];
    A._seenSeeded = true; A._seededFor = A.mintHost(); delete A._seenTx; A._paidQueue = []; A._tillHeldPaid = [];
    A.loadHistory(); await settle(); await settle();
    A.setState({ screen: 'amount', flow: 'receive', amount: '500', stack: [] }); await settle();
    const now = Date.now();
    W.rows = [{ hash: 'own-1', dir: 'in', sats: 700, at: new Date(now + 1000).toISOString(), settled: true, mint: KEEPER_MINT, memo: 'from a friend' }];
    A.loadHistory(); await settle(); await settle(); await wait(200); await settle();
    ok(A.state.screen === 'amount' && A.state.amount === '500',
      'a cashier: this phone’s own payment arriving in the shift raises no PAYMENT RECEIVED over the till', JSON.stringify([A.state.screen, A.state.amount, A.state.paidPlace]));
    const said = A.announcePayment({ dir: 'in', sats: 300, hash: 'own-2', force: true }); await settle();
    ok(said === 'held' && A.state.screen === 'amount', 'nor one said straight to the screen (a sweep, an Ecash ID payment)', JSON.stringify([said, A.state.screen]));
    W.rows = W.rows.concat([{ hash: 'sale-1', dir: 'in', sats: 210, at: new Date(now + 2000).toISOString(), settled: true, mint: KEEPER_MINT,
      memo: 'till', till: true, forKeeper: true, tillSent: false }]);
    A.loadHistory(); await settle(); await settle(); await wait(200); await settle();
    ok(A.state.screen === 'paid' && !!A.state.paidPlace && A.state.paidPlace.to === 'THE KEEPER',
      'the till’s own sale is PAID, SENT TO: THE KEEPER, as ever', JSON.stringify([A.state.screen, A.state.paidPlace]));
    A.setState(Object.assign(A.homeState(), { paidPlace: null })); await settle();
    A.setState({ screen: 'paid', stack: ['amount'], paidHash: 'own-1', paidPlace: null, payOut: false }); await settle();
    ok(!A.state.paidPlace, 'and a PAID for a row of this phone’s own is never stamped SENT TO: THE KEEPER', JSON.stringify(A.state.paidPlace));
    A.setState(Object.assign(A.homeState(), { paidPlace: null })); await settle();
    A.tillEnd(); await settle(); await wait(300); await settle();
    const q = (A._paidQueue || []).map((x) => x.hash);
    ok(!A.state.till && (A.state.screen === 'paid' || q.indexOf('own-1') >= 0) && !(A.state.paidPlace && A.state.paidPlace.to === 'THE KEEPER'),
      'out of the till, the payments held in the shift are said', JSON.stringify([A.state.screen, q, A.state.paidPlace]));
    A._paidQueue = []; A.setState({ screen: 'home', stack: [] }); await settle();
  }

  // ---- 23. no SAVE UNCLAIMED TOKENS over a till (red team 2026-11-22, POS-C3) ------------------------------------------------------
  {
    const W = stubWallet({ pin: '1234' });
    let exported = 0;
    W.exportText = () => { exported += 1; return Promise.resolve('saved'); };
    W.unclaimedTokensText = () => 'cashuBunclaimed';
    const full = { sentCount: 2, sent: 2048, cardLoadCount: 1, cardLoads: 1024, clearable: 0, money: 0, cards: 0, other: 0, words: 'Free some room.' };
    await keeperTill(W); await noTips();
    shutCard();
    A.storageFullCard(full); await settle();
    ok(/PHONE STORAGE FULL/.test(card()) && !/SAVE UNCLAIMED TOKENS/.test(card()), 'in the till, PHONE STORAGE FULL offers no SAVE UNCLAIMED TOKENS', card().slice(0, 160));
    press(A._blockedEl, 'SAVE UNCLAIMED TOKENS'); await settle();
    ok(exported === 0, 'and nothing is handed to the share sheet', String(exported));
    shutCard(); A.tillEnd(); await settle(); shutCard();
    A.storageFullCard(full); await settle();
    ok(/SAVE UNCLAIMED TOKENS/.test(card()), 'control: out of the till it is offered as before', card().slice(0, 160));
    shutCard();
  }

  // ---- 24. a tip passed on raises no WITHDRAWAL SENT over the till (red team 2026-11-22, POS-H7) ---------------------------------
  {
    const W = stubWallet({ pin: '2468' });
    await keeperTill(W); await noTips();
    W.rows = [];
    A._seenSeeded = true; A._seededFor = A.mintHost(); delete A._seenTx; A._paidQueue = [];
    A.loadHistory(); await settle(); await settle();
    A.setState({ screen: 'confirm', flow: 'receive', amount: '600', stack: ['amount'] }); await settle();
    const now = Date.now();
    W.rows = [{ hash: 'tip-out-1', dir: 'out', sats: 80, at: new Date(now + 1000).toISOString(), settled: true, mint: MINT, memo: 'Tip to Bo', cid: 'out', tillTipTo: 'Bo' }];
    A.loadHistory(); await settle(); await settle(); await wait(200); await settle();
    ok(A.state.screen === 'confirm' && A.state.amount === '600' && !/WITHDRAWAL SENT/.test(textOf(w)),
      'a tip passed on to the tip group raises nothing over the next customer’s code', JSON.stringify([A.state.screen, A.state.amount, A.state.payOut]));
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle();
  }

  // ---- 25. the price a payer's tap asks the till to agree to stays up (red team 2026-11-22, POS-H12) ------------------------------
  {
    const W = stubWallet({ pin: '1234' });
    await keeperTill(W); await noTips();
    A.setState({ screen: 'confirm', stack: ['amount'], flow: 'receive' }); await settle();
    let answered = 'pending';
    A.priceTermsCard({ differsPct: 3, sats: 1234, usd: 100, theirRate: 81000, side: 'recv' }).then((y) => { answered = y; });
    await settle(); await settle();
    ok(A.state.screen === 'priceConfirm', 'a keeper’s till keeps PRICE CONFIRM (an offline payment in dollars to a till in sats)', 'screen ' + A.state.screen);
    A.priceAnswer(true); await settle();
    ok(answered === true, 'and its answer goes back to the tap', String(answered));
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle();
  }

  // ---- 26. a card at another of the till's mints: home only after its change tap (red team 2026-11-22, POS-H2a) ------------------
  {
    const B = 'https://second.example.com';
    const W = stubWallet({ pin: '1234' });
    W.cardOnline = () => true; W.cardOwed = () => [{ id: 'r1', card: 'k1', mint: B, amount: 100, sats: 100, unit: 'sat', kind: 'change', blind: [{}] }]; W.pendingMelts = () => [];
    await keeperTill(W); await noTips();
    A.setState({ till: Object.assign({}, A.state.till, { mint: MINT, mints: [MINT, B] }), screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-x', recvRail: 'LIGHTNING' }); await settle();
    W.mintUrl = B;
    const order = [];
    const wasFcW = A.fcW; A.fcW = () => W;
    const wasTap = A.fcTap;
    A._fcTillAway = { mint: A.fcMintKey(B), tillAway: true };
    A._fcXmVisit = { mint: B, end: () => { order.push('home'); W.mintUrl = MINT; return Promise.resolve(); } };
    A.fcTap = () => Promise.resolve({ amount: 400, sats: 400, unit: 'sat', hash: 'h1', change: { amount: 100, sats: 100, unit: 'sat', card: 'k1' } });
    const wasWR = A.fcWriteRun;
    A.fcWriteRun = function () { order.push('change tap at ' + W.mintUrl); };
    try { A.fcPayRun(500, '', false, false, null, null, undefined, undefined); } catch (e) { order.push('threw ' + (e && e.message)); }
    await wait(3200); await settle();
    const iHome = order.indexOf('home'), iTap = order.findIndex((x) => /^change tap/.test(x));
    ok(iTap >= 0 && order[iTap] === 'change tap at ' + B && (iHome < 0 || iHome > iTap),
      'the change tap is asked at the mint the card paid at, and the till goes home only after it', JSON.stringify(order));
    A.fcWriteRun = wasWR; A.fcW = wasFcW; A.fcTap = wasTap; A.hideStage();
    w.clearTimeout(A._fcTillAwayT); A._fcTillAwayT = null; A._fcXmVisit = null;
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle();
  }

  // ---- 26b. a card at another of the till's mints: its change goes on from home, and a dollar card there does not go round (POS-H2 2b, 2c) --
  {
    const B = 'https://second.example.com';
    const W = stubWallet({ pin: '1234' });
    W.cardOnline = () => true; W.pendingMelts = () => [];
    W.cardOwed = () => [{ id: 'r1', card: 'k1', mint: B, amount: 100, sats: 100, unit: 'sat', kind: 'change', blind: [{}] }];
    await keeperTill(W); await noTips();
    A.setState({ till: Object.assign({}, A.state.till, { mint: MINT, mints: [MINT, B] }), screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-x', recvRail: 'LIGHTNING' }); await settle();
    W.mintUrl = MINT;
    const wasFcW = A.fcW; A.fcW = () => W;
    const wasGo = A.fcXmGo, wasWR = A.fcWriteRun, wasTap = A.fcTap, wasBegin = A.fcXmBegin;
    A._fcXmAt = {};
    // 2b: taken at B, and home again before its change tap
    A.fcXmGo = () => {};
    A.fcTillAway({ card: 'other-mint', mint: B, cardUnit: 'sat', key: 'k1' }, 500, undefined);
    A._fcTillAway = null;
    const wrote = [];
    A.fcWriteRun = (pin, o) => { wrote.push(o || {}); };
    shutCard();
    A.fcWriteAsk({ paid: 500, receive: true });
    await settle();
    ok(wrote.length === 1 && !/A DIFFERENT MINT/.test(card()), 'POS-H2 2b: change owed at the till’s other mint goes on at the change tap from home, not A DIFFERENT MINT and SWITCH MINT',
       JSON.stringify({ wrote: wrote.length, card: card() }));
    // 2c: a dollar card at B, the till in bitcoin, agreed to in dollars at home: refused as at a different mint, not sent round to B again
    const begun = [];
    A.fcXmBegin = (e) => { begun.push(e); };
    A.fcTap = () => Promise.reject(Object.assign(new Error('This card’s money is at another mint.'), { card: 'other-mint', mint: B, cardUnit: 'usd', key: 'k2' }));
    shutCard();
    try { A.fcPayRun(500, '', false, false, null, null, undefined, { payUnit: 'usd', pay: 50, sats: 500, rate: 100000 }); } catch (e) { begun.push('threw ' + (e && e.message)); }
    await settle();
    ok(begun.length === 0 && /A DIFFERENT MINT/.test(card()), 'POS-H2 2c: a payment agreed in dollars refused at a till mint is not sent round again, and says so', JSON.stringify({ begun, card: card() }));
    A.fcXmGo = wasGo; A.fcWriteRun = wasWR; A.fcTap = wasTap; A.fcXmBegin = wasBegin; A.fcW = wasFcW; A._fcXmAt = {};
    shutCard();
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle();
  }

  // ---- 27. a shake copies no logs in the till (red team 2026-11-22, POS-H5) ----------------------------------------------------------
  {
    const W = stubWallet({ pin: '1234' });
    W.fieldLog = () => 'the log';
    await keeperTill(W); await noTips();
    shutCard();
    A.shakenForLogs(); await settle();
    ok(!/COPY YOUR LOGS/.test(card()), 'in the till, a shake asks nothing and copies nothing', card().slice(0, 80));
    shutCard(); A.tillEnd(); await settle(); shutCard();
    A.shakenForLogs(); await settle();
    ok(/COPY YOUR LOGS/.test(card()), 'control: out of the till a shake still offers the logs', card().slice(0, 80));
    shutCard();
  }

  // ---- 28. the till's PAYMENT RECEIVED after a card's payment: BALANCE and GET CHANGE (the keeper, 2026-12-03) -------------------------
  {
    const W = stubWallet({ pin: '1234' });
    await keeperTill(W); await noTips();
    shutCard();
    const KEY = '02' + 'cd'.repeat(32);
    const text = () => textOf(w);
    A._fcPaidCard = { hash: 'card-pay-1', key: KEY };
    A.setState({ screen: 'paid', stack: ['amount'], paidUnit: 'sat', paidAmount: 700, paidHash: 'card-pay-1', payOut: false, paidSays: '', paidPlace: null }); await settle();
    ok(/CHECK BALANCE/.test(text()) && /GET CHANGE/.test(text()) && !!w.document.querySelector('[data-paid-balance]') && !!w.document.querySelector('[data-paid-change]'),
      '28a the till’s PAYMENT RECEIVED after a card paid: CHECK BALANCE and GET CHANGE beside DISMISS');
    A.setState({ paidHash: 'another-pay' }); await settle();
    ok(!w.document.querySelector('[data-paid-balance]'), '28b not on another payment’s PAYMENT RECEIVED');
    // BALANCE: the PIN, then a held tap bound to the card that paid, the guest's read, its balance and history on the till's notice
    const asked = [], tapped = [], guests = [], renews = [], writes = [];
    const was = { pin: A.fcAskPin, tap: A.fcTap, w: A.fcW, wr: A.fcWriteRun };
    A.fcAskPin = (o, then) => { asked.push(o); then('1234'); };
    A.fcTap = (o, fn) => { tapped.push(o.flow); return Promise.resolve(fn({ say() {} }, () => {}, () => {})); };
    A.fcW = () => Object.assign({}, W, {
      cardGuestLook: (link, o) => { guests.push(o); return Promise.resolve({ key: KEY, units: { sat: { sum: 4200 } }, receipts: { list: [{ time: 1796000000, sats: 700, unit: 'sat' }] } }); },
      // (the keeper, 2026-12-03: GET CHANGE fills up to 45 pieces; its first tap is `cardChangeFill`, its load taps `cardChangeLoad`)
      cardChangeFill: (link, o) => { renews.push(o); return Promise.resolve({ owed: [{ amount: 3500 }], amount: 3500, unit: 'sat', hashes: [], pieces: 30, rows: ['r1', 'r2'], tap2: ['r1'], tap3: ['r2'] }); },
      cardChangeLoad: (link, o) => { writes.push({ pin: o.pin, o }); return Promise.resolve({ amount: 0, sats: 0, card: null, left: 0 }); },
      cardOwed: () => [],
    });
    A.fcWriteRun = (pin, o) => { writes.push({ pin, o }); };
    A.setState({ paidHash: 'card-pay-1' }); await settle();
    w.document.querySelector('[data-paid-balance]').click(); await settle(); await settle(); await settle();
    ok(asked.length === 1 && tapped[0] === 'read' && guests.length === 1 && guests[0].only === KEY && guests[0].pin === '1234',
      '28c BALANCE: the PIN, then a tap bound to the card that paid (any other card refused)', JSON.stringify({ asked: asked.length, tapped, guests }));
    ok(/BALANCE/.test(card()) && /4,200|4200/.test(card()), '28d and its balance and history shown on the till’s own notice, no card screen', card().slice(0, 120));
    ok(A.state.screen !== 'flashcard', '28e no road to the card’s screens in the till');
    shutCard();
    A._fcPaidCard = { hash: 'card-pay-2', key: KEY };
    A.setState({ screen: 'paid', stack: ['amount'], paidHash: 'card-pay-2', payOut: false }); await settle();
    w.document.querySelector('[data-paid-change]').click(); await settle(); await settle(); await settle();
    ok(renews.length === 1 && renews[0].only === KEY && renews[0].pin === '1234' && tapped.indexOf('renew') >= 0,
      '28f GET CHANGE: the PIN, then the first tap (its big pieces off) bound to the card that paid', JSON.stringify(renews));
    ok(writes.length === 2 && writes.every((x) => x.o.only === KEY && x.pin === '1234') && writes[0].o.rows.join() === 'r1' && writes[1].o.rows.join() === 'r2',
      '28g and the load taps put the small change on, the second tap\u2019s rows then the third\u2019s, on that card alone', JSON.stringify(writes.map((x) => ({ only: x.o.only, rows: x.o.rows }))));
    // the lock lets the PIN go: a flow bound with fcFlowStart is not live past the lock
    const flow = A.fcFlowStart('1234', KEY);
    if (A.lockNow) A.lockNow(); else if (A.pinLock) A.pinLock();
    await settle();
    ok(flow.card === KEY && (!flow.pin || !A.fcFlowLive(flow)), '28h the PIN is bound to the tapped card and let go with the lock', JSON.stringify({ card: flow.card, pin: !!flow.pin, live: A.fcFlowLive(flow) }));
    A.fcAskPin = was.pin; A.fcTap = was.tap; A.fcW = was.w; A.fcWriteRun = was.wr;
    shutCard();
  }

  // ---- 29. PICKUP MONEY: the till looks in a card's printed-code mailbox only when its holder asks (the keeper, 2026-12-03) ----------
  {
    const W = stubWallet({ pin: '1234' });
    await keeperTill(W); await noTips();
    shutCard();
    // (section 28 ended with the lock up: open again, as the keeper would)
    A._pinLocked = false;
    const KEY = '02' + 'ef'.repeat(32);
    let qr = true;
    const asked = [], looks = [], taps = [], toastsSeen = [];
    let lookSays = { any: true, may: true, notes: 2, verified: { usd: 0, sat: 0 }, pending: { usd: 0, sat: 0 }, late: { usd: 0, sat: 0 }, units: [] };
    // ("Tap to search" reads the keys and counts under the PIN, the look follows with no card held; "Tap to sign" claims; "Tap to load")
    let tapList = [{ search: true }, { claimed: { amount: 600, unit: 'sat' } }, { loaded: 3, left: 0, added: { sat: 600, usd: 0 } }];
    let owed = 600;
    const warms = [], letGo = [];
    const solid = () => w.document.querySelector('#foxy-stage [data-tp-solid]') || w.document.querySelector('[data-tp-solid]');
    const was = { pin: A.fcAskPin, tap: A.fcTap, w: A.fcW, toast: A.toast };
    A.fcAskPin = (o, then) => { asked.push(o); then('1234'); };
    A.fcTap = (o, fn) => Promise.resolve(fn({ say() {} }, () => {}, () => {}));
    A.toast = (t) => { toastsSeen.push(String(t)); };
    A.fcW = () => Object.assign({}, W, {
      cardLastRead: () => ({ key: KEY, info: {} }),
      cardQrHas: () => qr,
      cardQrLook: (k, o) => { looks.push({ k, o }); return Promise.resolve(lookSays); },
      cardQrTap: (link, o) => { taps.push(Object.assign({ kind: 'tap' }, o)); return Promise.resolve({}); },
      cardQrSearch: (link, o) => { taps.push(Object.assign({ kind: 'search' }, o)); return Promise.resolve(tapList.shift() || {}); },
      cardQrAdd: (link, o) => { taps.push(Object.assign({ kind: 'sign' }, o)); return Promise.resolve(tapList.shift() || {}); },
      cardQrLoadFast: (link, o) => { taps.push(Object.assign({ kind: 'load' }, o)); return Promise.resolve(tapList.shift() || {}); },
      cardQrLoad: (link, o) => { taps.push(Object.assign({ kind: 'load-no-pin' }, o)); return Promise.resolve({}); },
      cardQrWarm: (k) => { warms.push(k); return Promise.resolve(true); },
      cardQrLetGo: (k) => { letGo.push(k); return true; },
      cardQrSettle: () => Promise.resolve(0),
      cardQrWaiting: () => lookSays,
      cardQrOwed: () => owed,
    });
    A._fcPaidCard = { hash: 'card-pay-9', key: KEY };
    A.setState({ screen: 'paid', stack: ['amount'], paidUnit: 'sat', paidAmount: 700, paidHash: 'card-pay-9', payOut: false, paidSays: '', paidPlace: null }); await settle();
    ok(!!w.document.querySelector('[data-paid-pickup]') && /PICKUP MONEY/.test(textOf(w)), '29a PAYMENT RECEIVED: PICKUP MONEY beside BALANCE and GET CHANGE');
    qr = false; A.setState({ paidAmount: 701 }); await settle();
    ok(!w.document.querySelector('[data-paid-pickup]'), '29b not for a card with no printed code');
    qr = true; A.setState({ paidAmount: 700 }); await settle();
    w.document.querySelector('[data-paid-pickup]').click(); await settle(); await settle(); await settle();
    ok(asked.length === 1 && looks.length === 1 && looks[0].k === KEY && looks[0].o.kind === 'till' && taps.length === 1 && taps[0].kind === 'search',
      '29c PIN first, "Tap to search", then the look (asked, never on its own)', JSON.stringify({ looks, taps }));
    ok(!!(A.stageUp && A.stageUp('cardDrop')) && /MONEY FOUND/.test(w.document.body.textContent) && /2 payments may be waiting\./.test(w.document.body.textContent) && /ADD NOW/.test(solid().textContent),
      '29d MONEY FOUND: "2 payments may be waiting." (no amount), ADD NOW; the circuit to the mint warmed', w.document.body.textContent.slice(0, 200));
    ok(warms.length === 1 && warms[0] === KEY, '29d2 the mint’s circuit warmed as the money was found');
    solid().click(); await settle(); await settle(); await settle();
    ok(taps.length === 2 && taps[1].kind === 'sign' && /FINISH/.test(solid().textContent) && /Tap the card again\./.test(w.document.body.textContent),
      '29e ADD NOW: "Tap to sign", and once the swap is answered MONEY FOUND with FINISH', JSON.stringify(taps.map((t) => t.kind)));
    solid().click(); await settle(); await settle(); await settle();
    ok(taps.length === 3 && taps[2].kind === 'load' && taps.slice(0, 3).every((t) => t.only === KEY && t.pin === '1234'),
      '29e2 FINISH: "Tap to load" with the same PIN, bound to the card that was tapped: three taps', JSON.stringify(taps.map((t) => [t.kind, t.pin, t.only === KEY])));
    ok(letGo.length >= 1, '29e3 the warm circuit let go as the pickup ends');
    if (A.hideStage) A.hideStage('cardDrop');
    shutCard();
    // nothing found
    lookSays = { any: false, may: false, notes: 0, verified: { usd: 0, sat: 0 }, pending: { usd: 0, sat: 0 }, late: { usd: 0, sat: 0 }, units: [] };
    tapList = [{ search: true }];
    A.fcTillPickup(KEY); await settle(); await settle();
    ok(toastsSeen.indexOf('Nothing is waiting for this card.') >= 0 && taps.length === 4, '29f nothing found: said, and no tap after the look', String(taps.length));
    // the failure screen of a card payment at the till: CHECK BALANCE, GET CHANGE and PICKUP MONEY, then DISMISS (the keeper, 2026-12-03)
    A.fcFailed({ card: 'not-enough', message: 'Not enough on the card.', balance: 100 }, { paying: true }); await settle();
    const order = ['CHECK BALANCE', 'GET CHANGE', 'PICKUP MONEY', 'DISMISS'].map((l) => card().indexOf(l));
    ok(order.every((i) => i >= 0) && order.every((i, k) => !k || i > order[k - 1]), '29g a card payment that failed: CHECK BALANCE, GET CHANGE, PICKUP MONEY, then DISMISS', card().slice(0, 200));
    // each with its PIN and a tap bound to the card that was tapped
    const pill = (label) => Array.from(w.document.querySelectorAll('div')).find((d) => d.textContent === label && d.children.length === 0 && /border-radius:\s*30px/.test(d.getAttribute('style') || ''));
    const guests = [], renews = [];
    const wasW = A.fcW;
    A.fcW = () => Object.assign({}, wasW(), {
      cardGuestLook: (link, o) => { guests.push(o); return Promise.reject(Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true })); },
      cardChangeFill: (link, o) => { renews.push(o); return Promise.reject(Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true })); },
    });
    const askedAt = asked.length;
    pill('CHECK BALANCE').click(); await settle(); await settle();
    ok(asked.length === askedAt + 1 && guests.length === 1 && guests[0].pin === '1234' && guests[0].only === KEY, '29g2 CHECK BALANCE: the PIN, then a tap bound to the card that was tapped', JSON.stringify(guests));
    shutCard();
    A.fcFailed({ card: 'not-enough', message: 'Not enough on the card.', balance: 100 }, { paying: true }); await settle();
    pill('GET CHANGE').click(); await settle(); await settle();
    ok(asked.length === askedAt + 2 && renews.length === 1 && renews[0].pin === '1234' && renews[0].only === KEY, '29g3 GET CHANGE: the PIN, then a tap bound to the card that was tapped', JSON.stringify(renews));
    shutCard();
    A.fcW = wasW;
    qr = false;
    A.fcFailed({ card: 'not-enough', message: 'Not enough on the card.', balance: 100 }, { paying: true }); await settle();
    ok(!/PICKUP MONEY/.test(card()) && /CHECK BALANCE/.test(card()) && /GET CHANGE/.test(card()), '29h no PICKUP MONEY for a card with no printed code; CHECK BALANCE and GET CHANGE still');
    shutCard();
    /* ---- 29i-29m: change the card is owed (card 3.3): PICKUP MONEY lit from the payment's own read, and its tap puts it on under the
     * PIN (the keeper, 2026-12-03) ---- */
    let waits = true;
    const wasW2 = A.fcW;
    let searchSays = { search: true, noCode: true, change: { amount: 24, unit: 'sat' } };
    A.fcW = () => Object.assign({}, wasW2(), {
      cardChangeWaits: () => waits,
      cardQrSearch: (link, o) => { taps.push(Object.assign({ kind: 'search' }, o)); return Promise.resolve(searchSays); },
    });
    const lit = (el) => !!el && /receivePulse/.test(el.getAttribute('style') || '') || (!!el && el.getAttribute('data-glow') === '1');
    A._fcPaidCard = { hash: 'card-pay-10', key: KEY };
    A.setState({ screen: 'paid', stack: ['amount'], paidUnit: 'sat', paidAmount: 702, paidHash: 'card-pay-10', payOut: false, paidSays: '', paidPlace: null }); await settle();
    const pk = w.document.querySelector('[data-paid-pickup]');
    ok(!!pk && lit(pk), '29i a card owed change (its read said so): PICKUP MONEY on PAYMENT RECEIVED, lit, even with no printed code', pk ? pk.getAttribute('style') : 'none');
    A.fcFailed({ card: 'not-enough', message: 'Not enough on the card.', balance: 100 }, { paying: true }); await settle();
    ok(lit(pill('PICKUP MONEY')), '29j and lit on the failure screen');
    shutCard();
    const tapsAt = taps.length, looksAt = looks.length;
    toastsSeen.length = 0;
    A.fcTillPickup(KEY); await settle(); await settle();
    ok(taps.length === tapsAt + 1 && taps[tapsAt].kind === 'search' && taps[tapsAt].pin === '1234' && taps[tapsAt].only === KEY && looks.length === looksAt
      && toastsSeen.some((t) => /is on the card\./.test(t)), '29k PICKUP MONEY: the PIN, "Tap to search" puts the change on, said; no mailbox for a card with no printed code', JSON.stringify({ toastsSeen, taps: taps.length - tapsAt }));
    waits = false;
    A.setState({ paidAmount: 703 }); await settle();
    ok(!w.document.querySelector('[data-paid-pickup]'), '29l nothing owed and no printed code: no PICKUP MONEY');
    qr = true;
    A.setState({ paidAmount: 704 }); await settle();
    ok(!lit(w.document.querySelector('[data-paid-pickup]')), '29m a printed code and nothing owed: PICKUP MONEY, not lit');
    /* ---- 29n-29q: GET CHANGE lit where the payment left the card's drawer short, as the wallet judged it from that payment alone
     * (`cardDrawerShort`; the keeper, 2026-12-03) ---- */
    let short = true;
    const wasW3 = A.fcW;
    A.fcW = () => Object.assign({}, wasW3(), { cardDrawerShort: (k) => short && k === KEY });
    A.setState({ paidAmount: 705 }); await settle();
    ok(lit(w.document.querySelector('[data-paid-change]')), '29n PAYMENT RECEIVED after a payment that left the drawer short: GET CHANGE lit', (w.document.querySelector('[data-paid-change]') || { getAttribute: () => 'none' }).getAttribute('style'));
    short = false;
    A.setState({ paidAmount: 706 }); await settle();
    ok(!lit(w.document.querySelector('[data-paid-change]')), '29o and not lit where it did not');
    if (A.paidDismiss) A.paidDismiss(false);
    short = true;
    A.fcFailed({ card: 'inexact', message: 'No piece fits.', balance: 100 }, { paying: true }); await settle();
    ok(lit(pill('GET CHANGE')), '29p the failure screen of a payment refused for no piece that fits: GET CHANGE lit');
    shutCard();
    short = false;
    A.fcFailed({ card: 'not-enough', message: 'Not enough on the card.', balance: 100 }, { paying: true }); await settle();
    ok(!lit(pill('GET CHANGE')), '29q not lit after a payment that did not leave it short');
    shutCard();
    A.fcW = wasW2;
    if (A.paidDismiss) A.paidDismiss(false);
    shutCard();
    A.fcAskPin = was.pin; A.fcTap = was.tap; A.fcW = was.w; A.toast = was.toast;
  }

  /* ---- 30. a card 3.3 paid by its price whose BEGIN wants the PIN (review 2 of qr/phone M2): never a PIN pad while the card is held, which
   * the phone's NFC sheet may cover; the tap ends with nothing signed, the PIN is asked with the card let go, and one more tap pays ------ */
  {
    const W = stubWallet({ pin: '1234' });
    await keeperTill(W); await noTips();
    A.setState({ screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-x', recvRail: 'LIGHTNING' }); await settle();
    shutCard();
    const wasFcW = A.fcW, wasTap = A.fcTap;
    const seen = { taps: 0, asked: [], pins: [], upInTap: false };
    const Wp = Object.assign({}, W, {
      cardOnline: () => true, cardOwed: () => [], pendingMelts: () => [],
      cardPay: (link, o) => {
        seen.asked.push(typeof o.askPin);
        if (!o.pin) return Promise.reject(Object.assign(new Error('Card needs PIN entered.'), { card: 'pin-needed', sheetText: 'Card needs PIN entered.' }));
        seen.pins.push(pinOf(o.pin));
        return Promise.resolve({ amount: 500, sats: 500, unit: 'sat', hash: 'pin-after-' + seen.taps });
      },
    });
    A.fcW = () => Wp;
    A.fcTap = (o, fn) => { seen.taps += 1; return fn({ one: {} }, () => {}, () => {}).then((r) => { seen.upInTap = seen.upInTap || pinUp(); return r; }, (e) => { seen.upInTap = seen.upInTap || pinUp(); throw e; }); };
    A.fcPayRun(500, '', false, false, null, null, undefined, undefined);
    await settle();
    ok(seen.asked[0] === 'undefined' && !seen.upInTap && seen.taps === 1, '30a no PIN pad offered while the card is held: the wallet is given no way to ask one in the tap',
      JSON.stringify(seen));
    ok(pinUp() && /TAP AGAIN/.test(A._pinEl.textContent), '30b the card let go with nothing signed: the PIN asked on the screen, TAP AGAIN', JSON.stringify({ up: pinUp(), text: pinUp() ? A._pinEl.textContent.slice(0, 120) : '' }));
    await typePinAs('1234', 'TAP AGAIN');
    await settle();
    ok(seen.pins.join() === '1234' && seen.taps === 2, '30c one more tap carries the PIN, and the payment goes through', JSON.stringify(seen));
    shutCard(); if (A.paidDismiss) A.paidDismiss(false); await settle();
    A.fcW = wasFcW; A.fcTap = wasTap; A.hideStage();
    shutCard();
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle();
  }

  /* ---- 31. a brand-new card at the till's request: its holder sets it up there (the keeper, 2026-12-03) --------------------------------
   * Tap 1 is the payment's own read (the card new, nothing taken, its printed code's mailbox looked in while the PIN is typed); CREATE A PIN
   * and RE-ENTER PIN; tap 2 the set-up for its holder and the sign in the same hold (`cardSetUpForSign`, the waking film behind the sheet);
   * the swap with no card held; tap 3 "Tap to load" (FINISH) with that PIN, bound to that card. And SEND's set-up for a holder signs the same
   * way (`fcSendSetUpRun`). */
  const s31 = { pays: 0, setUps: [], films: [], loads: [], taps: 0, sendLoads: [] };
  let s31owed = 0, s31payOk = false, s31waiting = true;
  const S31KEY = '02' + 'ab'.repeat(32);
  const s31wallet = (W) => Object.assign({}, W, {
    cardOnline: () => true, cardOwed: () => [], pendingMelts: () => [],
    cardPay: (link, o) => {
      s31.pays += 1;
      if (!s31payOk) return Promise.reject(Object.assign(new Error('There is no money on this card.'), { card: 'empty', fresh: true, key: S31KEY }));
      return Promise.resolve({ amount: o.sats || 500, sats: o.sats || 500, unit: 'sat', hash: 'paid-after-setup-' + s31.pays, key: S31KEY });
    },
    cardQrWaiting: () => ({ any: s31waiting, notes: 1, may: true, verified: { usd: 0, sat: 0 }, pending: { usd: 0, sat: 0 }, late: { usd: 0, sat: 0 }, units: [] }),
    cardSetUpFor: (link, o) => { s31.setUps.push(Object.assign({ how: 'plain' }, o, { pin: pinOf(o.pin) })); return Promise.resolve({ key: S31KEY, info: {}, record: {} }); },
    cardSetUpForSign: (link, o) => {
      s31.setUps.push(Object.assign({ how: 'sign' }, o, { pin: pinOf(o.pin) }));
      setTimeout(() => { s31owed = 600; }, 30);
      return Promise.resolve({ key: S31KEY, info: {}, record: {}, qrSign: { signed: true, claimed: { amount: 600, unit: 'sat' } } });
    },
    cardQrOwed: () => s31owed,
    cardQrBusy: () => false,
    cardQrLoadFast: (link, o) => { s31.loads.push(Object.assign({}, o, { pin: pinOf(o.pin) })); s31owed = 0; return Promise.resolve({ loaded: 3, left: 0, added: { sat: 600, usd: 0 } }); },
    cardQrLetGo: () => true,
    cardQrLeftovers: () => Promise.resolve(0),
  });
  const s31solid = () => w.document.querySelector('#foxy-stage [data-tp-solid]') || w.document.querySelector('[data-tp-solid]');
  const s31until = async (what, fn) => { for (let i = 0; i < 100 && !fn(); i++) await wait(20); return fn(); };
  {
    const W = stubWallet({ pin: '1234' });
    await keeperTill(W); await noTips();
    A._pinLocked = false;
    shutCard();
    const was = { tap: A.fcTap, w: A.fcW, poll: A.FC_QR_POLL_MS };
    A.FC_QR_POLL_MS = 10;
    A.fcTap = (o, fn) => { s31.taps += 1; s31.films.push(!!(o && o.film)); return Promise.resolve().then(() => fn({ one: {} }, () => {}, () => {})); };
    const Ws = s31wallet(W);
    A.fcW = () => Ws;
    A.setState({ screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-x', invoiceHash: 'h-req-5', recvRail: 'LIGHTNING' }); await settle();
    A.fcPayRun(500, '', false, false, null, null, undefined, undefined); await settle();
    ok(s31.pays === 1 && pinUp() && /CREATE A PIN/.test(A._pinEl.textContent) && !card(), '31a a new card at the till’s request: nothing taken, CREATE A PIN for its holder', pinUp() ? A._pinEl.textContent.slice(0, 60) : card().slice(0, 80));
    await typePinAs('1234', 'NEXT');
    ok(pinUp() && /RE-ENTER PIN/.test(A._pinEl.textContent), '31b RE-ENTER PIN', pinUp() ? A._pinEl.textContent.slice(0, 60) : 'none');
    await typePinAs('1234', 'NEXT'); await settle();
    // (the keeper, 2026-12-03) the holder's no-PIN limit: the phone set-up's own NO PIN MAXIMUM on SET AMOUNT, before tap 2
    ok(s31.setUps.length === 0 && A.state.screen === 'amount' && A.state.flow === 'cardSuNoPin' && s31.taps === 1,
      '31b2 then the no-PIN limit, the phone set-up’s own SET AMOUNT (NO PIN MAXIMUM), with no tap yet', A.state.screen + ' ' + A.state.flow);
    A.setState({ amount: '2000', unit: 'SATS', amountDefault: false }); await settle();
    A.fcSuAmountNext(); await settle(); await settle();
    const su = s31.setUps[0] || {};
    ok(s31.setUps.length === 1 && su.how === 'sign' && su.only === S31KEY && su.pin === '1234' && su.unit === 'sat' && su.noPin === 2000 && s31.films[1] === true,
      '31c tap 2: set up for its holder with that limit (2,000) and signed in the same hold, bound to the card tapped, the film behind the sheet', JSON.stringify({ su, films: s31.films }));
    ok(A.state.screen === 'confirm' && A.state.invoice === 'lnbcsat-x', '31c2 the request back under the sheet once the limit is chosen', A.state.screen);
    await s31until('FINISH', () => !!s31solid() && /FINISH/.test(s31solid().textContent));
    ok(!!s31solid() && /FINISH/.test(s31solid().textContent) && /MONEY FOUND/.test(w.document.body.textContent), '31d once the swap is answered: MONEY FOUND with FINISH ("Tap to load")');
    s31solid().click(); await settle(); await settle();
    ok(s31.loads.length === 1 && s31.loads[0].pin === '1234' && s31.loads[0].only === S31KEY && s31.taps === 3,
      '31e FINISH: "Tap to load" with the PIN just given, bound to that card: three taps in all', JSON.stringify({ loads: s31.loads, taps: s31.taps }));
    // (the keeper, 2026-12-03) DISMISS on ON THE CARD: back on the same $5 request, the same code, ready for the card to pay it
    ok(A.state.screen === 'paid' && A.state.paidSays === 'ON THE CARD', '31g the load ends on ON THE CARD', A.state.screen + ' ' + A.state.paidSays);
    A.paidDismiss(false); await wait(600); await settle();
    ok(A.state.screen === 'confirm' && A.state.invoice === 'lnbcsat-x' && A.state.invoiceHash === 'h-req-5' && A.state.till && (A.state.stack || []).join() === 'amount',
      '31h DISMISS: back on the same request (the same amount and code), not SET AMOUNT', JSON.stringify({ screen: A.state.screen, invoice: A.state.invoice, stack: A.state.stack }));
    s31payOk = true;
    const paysAt = s31.pays;
    A.fcPayRun(500, '', false, false, null, null, undefined, undefined); await settle(); await settle();
    ok(s31.pays === paysAt + 1 && !card() && !pinUp() && A.state.paidSays !== 'ON THE CARD', '31i and the card pays it: taken, nothing refused, no set-up asked again', JSON.stringify({ pays: s31.pays - paysAt, card: card().slice(0, 60) }));
    ok(tillAmount() && !A._fcTillReq, '31j the request paid, the till goes on to its SET AMOUNT as ever, nothing kept', A.state.screen + ' ' + A.state.flow);
    // a request paid meanwhile, or run out: DISMISS after the set-up goes to SET AMOUNT
    const onCard = async (patch, then) => {
      A.setState(Object.assign({ screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-y', invoiceHash: 'h-req-6', recvRail: 'LIGHTNING', recvExpiresAt: null }, patch)); await settle();
      A.fcTillReqKeep(S31KEY);
      if (then) then();
      A.setState({ screen: 'paid', stack: ['home'], payOut: true, paidSays: 'ON THE CARD', paidTo: 'FOXY CARD', paidUnit: 'sat', paidAmount: 600 }); await settle();
      A.paidDismiss(false); await wait(600); await settle();
    };
    await onCard({}, () => A.fcTillReqSeen({ hash: 'h-req-6' }));
    ok(tillAmount(), '31k the request paid while the card was set up: DISMISS goes to SET AMOUNT', A.state.screen);
    await onCard({ recvExpiresAt: Date.now() - 1000 });
    ok(tillAmount(), '31l the request run out: DISMISS goes to SET AMOUNT', A.state.screen);
    // SKIP on the no-PIN limit: none, every payment asks the PIN
    s31.setUps.length = 0;
    A.setState({ screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-z', invoiceHash: 'h-req-7', recvRail: 'LIGHTNING' }); await settle();
    s31payOk = false;
    A.fcPayRun(500, '', false, false, null, null, undefined, undefined); await settle();
    await typePinAs('1234', 'NEXT'); await typePinAs('1234', 'NEXT'); await settle();
    A.fcSuSkip(); await settle(); await settle();
    ok(s31.setUps.length === 1 && s31.setUps[0].noPin === 0 && !(s31.setUps[0].tapLimit > 0), '31l2 SKIP: no no-PIN limit, every payment asks the PIN', JSON.stringify(s31.setUps));
    await s31until('FINISH', () => !!s31solid() && /FINISH/.test(s31solid().textContent));
    if (A.hideStage) A.hideStage('cardDrop');
    A._fcTillReq = null;
    // SEND's set-up for a holder (`fcSendSetUpRun`): signed the same way where the card's search found money
    const sendWas = A.fcSendLoad;
    A.fcSendLoad = (cardR, sats, unit, alt, pin, o) => { s31.sendLoads.push({ key: cardR && cardR.key, pin, o }); };
    s31.setUps.length = 0; s31.films.length = 0;
    A.fcSendSetUpRun(500, 'sat', null, { pin: '2468', unit: 'sat', tapLimit: 0, noPin: 0 }, S31KEY); await settle();
    ok(s31.setUps.length === 1 && s31.setUps[0].how === 'sign' && s31.setUps[0].only === S31KEY && s31.films[0] === true && s31.sendLoads.length === 1
      && s31.sendLoads[0].o && s31.sendLoads[0].o.qr && s31.sendLoads[0].o.qr.amount === 600,
      '31f SEND’s set-up for a holder: signed in the same hold, with the film, its pieces on at FINISH after the send’s own', JSON.stringify({ setUps: s31.setUps, sendLoads: s31.sendLoads }));
    // PICKUP MONEY in one tap where the mint is quick (the keeper, 2026-12-03): "Tap to add" asks `oneTap`; loaded in it, ON THE CARD at once
    const adds = [];
    let addSays = { claimed: { amount: 600, unit: 'sat' }, loadedNow: { amount: 600, unit: 'sat' }, left: 0, oneTap: 'loaded' };
    const Wq = Object.assign({}, Ws, {
      cardLastRead: () => ({ key: S31KEY, info: {} }), cardQrHas: () => true,
      cardQrSearch: () => Promise.resolve({ search: true }),
      cardQrLook: () => Promise.resolve({ any: true, may: true, notes: 1, verified: { usd: 0, sat: 0 }, pending: { usd: 0, sat: 0 }, late: { usd: 0, sat: 0 }, units: [] }),
      cardQrWarm: () => Promise.resolve(true),
      cardQrAdd: (link, o) => { adds.push(o); return Promise.resolve(addSays); },
    });
    A.fcW = () => Wq;
    const pinWas = A.fcAskPin;
    A.fcAskPin = (o, then) => then('1234');
    s31.loads.length = 0;
    A.setState({ screen: 'amount', stack: [], paidSays: '' }); await settle();
    A.fcTillPickup(S31KEY); await settle(); await settle();
    s31solid().click(); await settle(); await settle();
    ok(adds.length === 1 && adds[0].oneTap === true && adds[0].only === S31KEY && s31.loads.length === 0 && A.state.screen === 'paid' && A.state.paidSays === 'ON THE CARD',
      '31m PICKUP MONEY, a quick mint: "Tap to add" in one tap (`oneTap`), loaded in it, ON THE CARD with no "Tap to load"', JSON.stringify({ adds, loads: s31.loads.length, screen: A.state.screen }));
    A.paidDismiss(false); await wait(600); await settle();
    // part loaded in the hold (the rest past it), or a slow mint: FINISH ("Tap to load") for what is left
    addSays = { claimed: { amount: 600, unit: 'sat' }, loadedNow: { amount: 400, unit: 'sat' }, left: 200, oneTap: 'loaded' };
    A.fcTillPickup(S31KEY); await settle(); await settle();
    s31solid().click(); await settle(); await settle();
    ok(!!s31solid() && /FINISH/.test(s31solid().textContent) && /MONEY FOUND/.test(w.document.body.textContent), '31n part loaded in the hold: FINISH ("Tap to load") for the rest');
    A.fcAskPin = pinWas;
    A.fcSendLoad = sendWas;
    if (A.hideStage) A.hideStage('cardDrop');
    shutCard();
    A.fcTap = was.tap; A.fcW = was.w; A.FC_QR_POLL_MS = was.poll;
  }

  /* ---- 32. a cashier's till sets a new card up too (the keeper, 2026-12-03): the same flow as the keeper's till, end to end. Nothing of it
   * goes through the cashier's takings: the till's pieces go onto the customer's card ("Tap to load"), and any left go to its mailbox. */
  {
    const W = stubWallet({ pin: '1234' });
    await cashierTill(W);
    A._pinLocked = false;
    shutCard();
    s31.pays = 0; s31.setUps = []; s31.films = []; s31.loads = []; s31.taps = 0; s31owed = 0; s31payOk = false; s31waiting = true;
    const was = { tap: A.fcTap, w: A.fcW, poll: A.FC_QR_POLL_MS };
    A.FC_QR_POLL_MS = 10;
    A.fcTap = (o, fn) => { s31.taps += 1; s31.films.push(!!(o && o.film)); return Promise.resolve().then(() => fn({ one: {} }, () => {}, () => {})); };
    const left = [];
    const Ws = Object.assign(s31wallet(W), { cardQrLeftovers: (key, ids, o) => { left.push({ key, now: !!(o && o.now) }); return Promise.resolve(0); } });
    const receives = () => (W.calls && W.calls.receives) || 0;
    const rec0 = receives();
    A.fcW = () => Ws;
    ok(A.tillRole && A.tillRole() === 'cashier', '32  a cashier works the till', A.tillRole && A.tillRole());
    A.setState({ screen: 'confirm', stack: ['amount'], invoice: 'lnbcsat-c', invoiceHash: 'h-req-c', recvRail: 'LIGHTNING' }); await settle();
    A.fcPayRun(500, '', false, false, null, null, undefined, undefined); await settle();
    ok(s31.pays === 1 && pinUp() && /CREATE A PIN/.test(A._pinEl.textContent), '32a a new card at a cashier\u2019s request: CREATE A PIN for its holder, as at the keeper\u2019s till', pinUp() ? A._pinEl.textContent.slice(0, 60) : card().slice(0, 80));
    await typePinAs('1234', 'NEXT');
    await typePinAs('1234', 'NEXT'); await settle();
    ok(A.state.screen === 'amount' && A.state.flow === 'cardSuNoPin', '32b RE-ENTER PIN, then its no-PIN limit', A.state.screen + ' ' + A.state.flow);
    A.setState({ amount: '2000', unit: 'SATS', amountDefault: false }); await settle();
    A.fcSuAmountNext(); await settle(); await settle();
    const su = s31.setUps[0] || {};
    ok(s31.setUps.length === 1 && su.how === 'sign' && su.only === S31KEY && su.pin === '1234' && su.noPin === 2000, '32c tap 2: set up for its holder and signed in the same hold, bound to the card', JSON.stringify(su));
    await s31until('FINISH', () => !!s31solid() && /FINISH/.test(s31solid().textContent));
    s31solid().click(); await settle(); await settle();
    ok(s31.loads.length === 1 && s31.loads[0].only === S31KEY && s31.taps === 3, '32d FINISH: "Tap to load" onto the customer\u2019s card, three taps in all', JSON.stringify({ loads: s31.loads.length, taps: s31.taps }));
    ok(A.state.screen === 'paid' && A.state.paidSays === 'ON THE CARD' && receives() === rec0, '32e ON THE CARD, and nothing received into the cashier\u2019s takings', JSON.stringify({ screen: A.state.screen, says: A.state.paidSays }));
    A.paidDismiss(false); await wait(600); await settle();
    ok(A.state.screen === 'confirm' && A.state.invoice === 'lnbcsat-c' && A.state.invoiceHash === 'h-req-c' && A.tillRole() === 'cashier', '32f DISMISS: back on the cashier\u2019s same request', JSON.stringify({ screen: A.state.screen, invoice: A.state.invoice }));
    A.fcTap = was.tap; A.fcW = was.w; A.FC_QR_POLL_MS = was.poll;
    shutCard();
    A.setState(A.homeState()); await settle();
  }

  /* ---- 33. FINISH's PIN never outlives a lock (review 2 of qr/phone LOW 1): checked when FINISH is pressed, asked again after a lock; and
   * the wait for a swap that never answers ends with the PIN let go and the till's pieces posted to the card's mailbox ---- */
  {
    const W = stubWallet({ pin: '1234' });
    await keeperTill(W); await noTips();
    shutCard();
    const was = { tap: A.fcTap, w: A.fcW, wait: A.FC_QR_SWAP_WAIT_MS, poll: A.FC_QR_POLL_MS };
    const seen = { loads: [], taps: 0, left: [], letGo: 0 };
    const Wf = Object.assign({}, W, {
      cardQrOwed: () => 0, cardQrLetGo: () => { seen.letGo += 1; return true; },
      cardQrLeftovers: (k, ids, o) => { seen.left.push(!!(o && o.now)); return Promise.resolve(0); },
      cardQrLoadFast: (link, o) => { seen.loads.push(pinOf(o.pin)); return Promise.resolve({ loaded: 1, left: 0, added: { sat: 8, usd: 0 } }); },
      cardQrLoad: () => Promise.resolve({ loaded: 0, left: 0 }),
    });
    A.fcW = () => Wf;
    A.fcTap = (o, fn) => { seen.taps += 1; return Promise.resolve().then(() => fn({ one: {} }, () => {}, () => {})); };
    const flow = A.fcFlowStart('1234', S31KEY);
    A.fcQrFinish(S31KEY, { amount: 8, unit: 'sat' }, flow); await settle();
    // a lock and an unlock after FINISH was drawn
    A._lockGen = (A._lockGen || 0) + 1;
    const solid = w.document.querySelector('[data-tp-solid]');
    if (solid) solid.click();
    await settle();
    ok(!!solid && seen.taps === 0 && seen.loads.length === 0 && pinUp() && flow.pin === '', '33a FINISH after a lock: the old PIN let go, asked again before any tap', JSON.stringify({ taps: seen.taps, up: pinUp(), pin: flow.pin }));
    await typePinAs('1234', 'NEXT'); await settle();
    const solid2 = w.document.querySelector('[data-tp-solid]');
    if (solid2) solid2.click();
    await settle(); await settle();
    ok(seen.loads.join() === '1234' && seen.taps === 1, '33b the PIN typed again: "Tap to load" with it', JSON.stringify(seen));
    if (A.hideStage) A.hideStage('cardDrop');
    shutCard();
    // the wait for a swap that never answers
    A.FC_QR_SWAP_WAIT_MS = 30; A.FC_QR_POLL_MS = 5;
    const flow2 = A.fcFlowStart('1234', S31KEY);
    seen.left = []; seen.letGo = 0;
    A.fcQrFinishWhenSwapped(S31KEY, { amount: 8, unit: 'sat' }, flow2);
    await wait(120); await settle();
    ok(flow2.pin === '' && seen.letGo === 1 && seen.left.join() === 'true', '33c the wait over with nothing to load: the PIN let go, the road let go, the till\u2019s pieces to the mailbox', JSON.stringify({ pin: flow2.pin, seen }));
    A.fcTap = was.tap; A.fcW = was.w; A.FC_QR_SWAP_WAIT_MS = was.wait; A.FC_QR_POLL_MS = was.poll;
    shutCard();
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle();
  }

  /* ---- 35. MONEY FOUND on the card's own phone (outside review of Build 31, H11 and C4.3): ADD NOW and FINISH always with the PIN; money
   * owed to the card already (a till's leftovers from its mailbox) goes on by FINISH's tap at once, with no claim and no false error ---- */
  {
    const W = stubWallet({ pin: '1234' });
    const was = { tap: A.fcTap, w: A.fcW, pin: A.fcAskPin, toast: A.toast, poll: A.FC_QR_POLL_MS };
    const taps = [], toastsSeen = [];
    let asked = 0;
    let waiting = { any: true, may: false, notes: 1, verified: { usd: 0, sat: 300 }, pending: { usd: 0, sat: 0 }, late: { usd: 0, sat: 0 }, owed: { usd: 0, sat: 300 }, units: ['sat'] };
    let owed = 300, tapAnswer = {};
    A.fcAskPin = (o, then) => { asked += 1; then('1234'); };
    A.fcTap = (o, fn) => Promise.resolve().then(() => fn({ one: {} }, () => {}, () => {}));
    A.toast = (t) => { toastsSeen.push(String(t)); };
    A.FC_QR_POLL_MS = 5;
    A.fcW = () => Object.assign({}, W, {
      cardQrWaiting: () => waiting,
      cardQrOwed: () => owed,
      cardQrTap: (link, o) => { taps.push({ kind: 'tap', pin: o.pin }); return Promise.resolve(tapAnswer); },
      cardQrLoadFast: (link, o) => { taps.push({ kind: 'load', pin: o.pin }); owed = 0; return Promise.resolve({ loaded: 1, left: 0, added: { sat: 300, usd: 0 } }); },
      cardQrLoad: (link, o) => { taps.push({ kind: 'load-no-pin' }); return Promise.resolve({ loaded: 0, left: 0 }); },
      cardQrLetGo: () => true,
      cardQrLeftovers: () => Promise.resolve(0),
    });
    const solid = () => w.document.querySelector('[data-tp-solid]');
    const K35 = '02' + 'ab'.repeat(32);
    // all that waits is owed already: ADD NOW, then FINISH's tap with the PIN; no claim tap, no "can't go on this card"
    A.fcQrRun(K35, {}); await settle(); await settle();
    ok(/FINISH/.test((solid() || {}).textContent || '') && taps.length === 0, '35a owed only: ADD NOW goes to FINISH, with no claim tap', JSON.stringify(taps));
    if (solid()) solid().click();
    await settle(); await settle();
    ok(taps.map((t) => t.kind).join() === 'load' && taps[0].pin === '1234' && asked === 1 && !toastsSeen.length, '35b FINISH: one "Tap to load" with the PIN given at ADD NOW, asked once', JSON.stringify({ taps, asked, toastsSeen }));
    if (A.hideStage) A.hideStage('cardDrop');
    shutCard();
    // a deposit too: the claim tap, and owed money found by it goes to FINISH with the PIN, never the false error
    taps.length = 0; asked = 0; owed = 0;
    waiting = Object.assign({}, waiting, { may: true, owed: { usd: 0, sat: 0 } });
    tapAnswer = { claimed: null, opened: 0 };
    const wasOwed = owed;
    A.fcW = ((f) => () => Object.assign(f(), { cardQrTap: (link, o) => { taps.push({ kind: 'tap', pin: o.pin }); owed = 300; return Promise.resolve(tapAnswer); } }))(A.fcW);
    A.fcQrRun(K35, {}); await settle(); await settle();
    if (solid()) solid().click();
    await settle(); await settle();
    ok(taps.map((t) => t.kind).join() === 'tap,load' && taps.every((t) => t.pin === '1234') && !toastsSeen.length,
      '35c no claim but money owed: FINISH with the same PIN, no “That money can’t go on this card.”', JSON.stringify({ taps, toastsSeen, wasOwed }));
    if (A.hideStage) A.hideStage('cardDrop');
    shutCard();
    // a claim: FINISH, once its swap is answered, with the same PIN (a card of 3.3 takes no load with no PIN, 6982)
    taps.length = 0; owed = 0;
    tapAnswer = { claimed: { amount: 96, unit: 'sat' } };
    A.fcW = ((f) => () => Object.assign(f(), { cardQrTap: (link, o) => { taps.push({ kind: 'tap', pin: o.pin }); setTimeout(() => { owed = 96; }, 10); return Promise.resolve(tapAnswer); } }))(A.fcW);
    A.fcQrRun(K35, {}); await settle(); await wait(60); await settle();
    if (solid()) solid().click();
    await settle(); await settle();
    ok(taps.map((t) => t.kind).join() === 'tap,load' && taps.every((t) => t.pin === '1234'), '35d a claim, then FINISH with the PIN: never a load with no PIN', JSON.stringify(taps));
    if (A.hideStage) A.hideStage('cardDrop');
    shutCard();
    // FINISH drawn with no PIN in hand asks for it before the tap
    taps.length = 0; asked = 0; owed = 8;
    A.fcQrFinish(K35, { amount: 8, unit: 'sat' }); await settle();
    if (solid()) solid().click();
    await settle(); await settle();
    if (solid()) solid().click();
    await settle(); await settle();
    ok(asked === 1 && taps.map((t) => t.kind).join() === 'load' && taps[0].pin === '1234', '35e FINISH with no PIN in hand: the PIN asked, then the load with it', JSON.stringify({ asked, taps }));
    if (A.hideStage) A.hideStage('cardDrop');
    shutCard();
    /* 35f (review of b32/ext-qrnotes H1): a wrong PIN at FINISH; TRY AGAIN asks the PIN again and never sends the wrong one twice (an owned
     * card blocks for good at the third) */
    {
      const pins = ['9999', '1234'];
      taps.length = 0; asked = 0; owed = 300;
      waiting = Object.assign({}, waiting, { may: false, owed: { usd: 0, sat: 300 } });
      A.fcAskPin = (o, then) => { asked += 1; then(pins.shift() || '1234'); };
      A.fcW = () => Object.assign({}, W, {
        cardQrWaiting: () => waiting, cardQrOwed: () => owed,
        cardQrTap: (link, o) => { taps.push({ kind: 'tap', pin: pinOf(o.pin) }); return Promise.resolve({}); },
        cardQrLoadFast: (link, o) => {
          const p = pinOf(o.pin);
          taps.push({ kind: 'load', pin: p });
          if (p !== '1234') { const e = new Error('Wrong PIN. 2 tries left.'); e.card = 'wrong-pin'; e.tries = 2; return Promise.reject(e); }
          owed = 0; return Promise.resolve({ loaded: 1, left: 0, added: { sat: 300, usd: 0 } });
        },
        cardQrLoad: () => { taps.push({ kind: 'load-no-pin' }); return Promise.resolve({ loaded: 0, left: 0 }); },
        cardQrLetGo: () => true, cardQrLeftovers: () => Promise.resolve(0),
      });
      A.fcQrRun(K35, {}); await settle(); await settle();
      for (let round = 0; round < 3 && taps.filter((t) => t.pin === '1234').length === 0; round++) {
        if (solid()) solid().click();
        await settle(); await settle();
        press(stage(), 'TRY AGAIN') || press(w.document.body, 'TRY AGAIN');
        await settle(); await settle();
      }
      const loads = taps.filter((t) => t.kind === 'load').map((t) => t.pin);
      ok(loads.join() === '9999,1234' && asked === 2, '35f a wrong PIN at FINISH: TRY AGAIN asks the PIN again, the wrong one sent once only', JSON.stringify({ loads, asked }));
      if (A.hideStage) A.hideStage('cardDrop');
      shutCard();
    }
    A.fcTap = was.tap; A.fcW = was.w; A.fcAskPin = was.pin; A.toast = was.toast; A.FC_QR_POLL_MS = was.poll;
  }

  // ---- 34. B4-H11 (Build 30): a payment to an earlier request of the keeper's leaves the sale's code up, and its PAID waits ----------
  {
    const W = stubWallet({});
    await keeperTill(W); await noTips();
    shutCard();
    const wasDecode = W.decodeRequest;
    W.decodeRequest = (t) => ({ id: String(t).replace(/^creq-/, '') });
    A.setState({ screen: 'confirm', stack: ['amount'] }); await settle();
    A._creqs = { 'm|500|receive|$0': { text: 'creq-sale1', sale: A.tillSaleKey() } };
    const said = [];
    const wasAnnounce = A.announcePayment;
    A.requestPaidHere({ stage: 'arrived', id: 'old9', purpose: 'receive', unit: 'sat', sats: 100 }); await settle();
    A.requestPaidHere({ stage: 'paid', id: 'old9', purpose: 'receive', unit: 'sat', amount: 100, sats: 100 }); await settle(); await settle();
    ok(A.state.screen === 'confirm' && !!(A._creqs && A._creqs['m|500|receive|$0']),
      'B4-H11: a payment to an earlier request leaves the sale’s code up, and its request as it was', A.state.screen);
    A.announcePayment = (ev) => { said.push(String(ev.hash)); return wasAnnounce.call(A, ev); };
    A.announcePayment({ dir: 'in', sats: 100, hash: 'req-old9' }); await settle();
    ok(A.state.screen === 'confirm' && said.length === 1, 'B4-H11: and its PAYMENT RECEIVED is not raised over the sale’s code', A.state.screen);
    // the sale's own request paid: the code goes, as ever
    A.requestPaidHere({ stage: 'paid', id: 'sale1', purpose: 'receive', unit: 'sat', amount: 500, sats: 500 }); await settle(); await settle();
    ok(A.state.screen !== 'confirm', 'B4-H11: the sale’s own request paid takes the code down as before', A.state.screen);
    A.announcePayment = wasAnnounce;
    W.decodeRequest = wasDecode;
    A._tillHeldQr = []; A._paidQueue = [];
    shutCard();
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle(); shutCard();
  }

  // ---- 35. B4-H11 after a trip to the background: the sale's request made before it is still the sale's own (review of b30, L3) -------
  {
    const W = stubWallet({});
    await keeperTill(W); await noTips();
    shutCard();
    const wasDecode = W.decodeRequest;
    W.decodeRequest = (t) => ({ id: String(t).replace(/^creq-/, '') });
    A.setState({ screen: 'confirm', stack: ['amount'], amount: '5', unit: 'USD' }); await settle();
    A._creqs = { 'm|500|receive|$0': { text: 'creq-sale3', sale: A.tillSaleKey() } };
    // the app goes to the background and comes back: `_creqs` emptied (inboxWake), and the code's request made again
    A.inboxWake(); await settle();
    const emptied = !(A._creqs && A._creqs['m|500|receive|$0'] && A._creqs['m|500|receive|$0'].text === 'creq-sale3');
    A._creqs = { 'm|500|receive|$0': { text: 'creq-sale4', sale: A.tillSaleKey() } };
    A.setState({ stack: ['amount'] }); await settle();
    ok(emptied && A.state.screen === 'confirm' && A.tillForeignRequest({ id: 'sale3', stage: 'paid' }) === false,
      'B4-H11 after the background: a request the sale made before the trip is still the sale’s own', JSON.stringify({ emptied, screen: A.state.screen }));
    // and paid, it takes the code down as the sale's own does
    A.requestPaidHere({ stage: 'paid', id: 'sale3', purpose: 'receive', unit: 'sat', amount: 500, sats: 500 }); await settle(); await settle();
    ok(A.state.screen !== 'confirm', 'B4-H11 after the background: the payer who scanned before it closes the sale', A.state.screen);
    // the next sale: the last sale's requests are not its own
    shutCard();
    A.setState({ screen: 'confirm', stack: ['amount'], amount: '7', unit: 'USD' }); await settle();
    A._creqs = { 'm|700|receive|$0': { text: 'creq-sale5', sale: A.tillSaleKey() } };
    A.setState({ stack: ['amount'] }); await settle();
    ok(A.tillForeignRequest({ id: 'sale3', stage: 'paid' }) === true && A.tillForeignRequest({ id: 'sale4', stage: 'paid' }) === true
      && A.tillForeignRequest({ id: 'sale5', stage: 'paid' }) === false, 'B4-H11: and the next sale counts only its own requests', '');
    W.decodeRequest = wasDecode;
    A._tillHeldQr = []; A._paidQueue = [];
    shutCard();
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle(); shutCard();
  }


  /* ---- 36. B4-H11 on both tills (VERIFY-E H12, the keeper 2026-12-04): only the current sale's requests count; a request of an earlier
   * sale, the same amount or not, never pays the next; at a cashier's till the till's money that is not the sale's is held while its code
   * is up; a card's payment of the sale is the sale's own. Each fails on d19e85a2. ------------------------------------------------------ */
  for (const role of ['keeper', 'cashier']) {
    const W = stubWallet({});
    if (role === 'keeper') { await keeperTill(W); await noTips(); } else await cashierTill(W);
    shutCard();
    const wasDecode = W.decodeRequest;
    W.decodeRequest = (t) => ({ id: String(t).replace(/^creq-/, '') });
    const pre = role === 'keeper' ? 'req-' : 'till-';
    // sale 1: $1, its request on screen; then paid another way and over (its code down)
    A.setState({ screen: 'confirm', stack: ['amount'], amount: '1', unit: 'USD' }); await settle();
    A._creqs = Object.assign({}, A._creqs || {}, { 'm|1250|till|$0': { text: 'creq-one1', sale: A.tillSaleKey() } });
    ok(A.tillForeignRequest({ id: 'one1', stage: 'paid' }) === false, 'H12 (' + role + '): the sale’s own request is its own');
    A.setState({ screen: 'paid', stack: [] }); await settle();
    ok(!(A._creqs && A._creqs['m|1250|till|$0']), 'H12 (' + role + '): the sale over, its requests are let go', JSON.stringify(Object.keys(A._creqs || {})));
    // sale 2, the same amount: the old request is not this sale's, and is never handed out for it
    A.setState({ screen: 'confirm', stack: ['amount'], amount: '1', unit: 'USD' }); await settle();
    ok(A.tillReqStale({ text: 'creq-one1', sale: '0|1|USD' }) === true, 'H12 (' + role + '): a request kept for an earlier sale of the same amount is not handed out again');
    A._creqs = Object.assign({}, A._creqs || {}, { 'stale|x': { text: 'creq-one1', sale: '0|1|USD' }, 'm|1250|till|$0': { text: 'creq-two2', sale: A.tillSaleKey() } });
    ok(A.tillForeignRequest({ id: 'one1', stage: 'paid' }) === true && A.tillForeignRequest({ id: 'two2', stage: 'paid' }) === false,
      'H12 (' + role + '): a stale request of the last sale never pays this one', JSON.stringify(A.tillSaleReqIds()));
    ok(A.tillHoldsPaid({ dir: 'in', hash: pre + 'one1', sats: 1250, till: role === 'cashier', forKeeper: role === 'cashier' }) === true
      && A.tillHoldsPaid({ dir: 'in', hash: pre + 'two2', sats: 1250, till: role === 'cashier', forKeeper: role === 'cashier' }) === false,
      'H12 (' + role + '): its PAYMENT RECEIVED waits while the code is up; the sale’s own is said');
    // a card's payment of this sale: its own, held or not
    A.tillSaleCard('card-abc' + role);
    ok(A.tillHoldsPaid({ dir: 'in', hash: 'card-abc' + role, sats: 1250, till: role === 'cashier', forKeeper: role === 'cashier' }) === false,
      'H12 (' + role + '): a card’s payment of the sale is the sale’s own');
    ok(A.tillHoldsPaid({ dir: 'in', hash: 'card-other' + role, sats: 1250, till: role === 'cashier', forKeeper: role === 'cashier' }) === true,
      'H12 (' + role + '): and another card’s row is not');
    /* N3 (re-review of b32/cashier-card): that sale over and the next one up, the card's payment of the last sale (its answer lost and
     * found late) is not the new sale's own: its PAYMENT RECEIVED waits while the new code is up. Fails on 7efe8a76: it was said over it. */
    A.setState({ screen: 'paid', stack: [] }); await settle();
    A.setState({ screen: 'confirm', stack: ['amount'], amount: '1', unit: 'USD' }); await settle();
    ok(A.tillHoldsPaid({ dir: 'in', hash: 'card-abc' + role, sats: 1250, till: role === 'cashier', forKeeper: role === 'cashier' }) === true,
      'N3 (' + role + '): a card’s payment of the last sale, found while the next sale’s code is up, is not that sale’s own');
    A.tillSaleCard('card-def' + role);
    ok(A.tillHoldsPaid({ dir: 'in', hash: 'card-def' + role, sats: 1250, till: role === 'cashier', forKeeper: role === 'cashier' }) === false,
      'N3 (' + role + '): and a card’s payment of this sale is still its own');
    W.decodeRequest = wasDecode;
    A._tillHeldQr = []; A._paidQueue = [];
    shutCard();
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle(); shutCard();
  }

  /* ---- 34. a card pays a cashier's till (the keeper, 2026-12-04): CARD there online, the payment naming the request on screen (the wallet
   * locks the card's ecash to its sale's key and sends it to the keeper, tests/flashcard-cashier.js); no CARD with no route; never a payment
   * from the card's own mint or in its other currency by a melt; and no GET CHANGE, which would take the card's money through this phone's
   * own balance. CHECK BALANCE stays. ------------------------------------------------------------------------------------------------- */
  {
    const W = stubWallet({ pin: '1234' });
    await cashierTill(W, passOf({ mints: [KEEPER_MINT, 'https://second.example.org'] }));
    shutCard();
    const KEY34 = '02' + 'cd'.repeat(32);
    const seen = { asked: [], xm: 0, ou: 0 };
    let says = null, noSale34 = false;
    const was = { w: A.fcW, tap: A.fcTap, decode: W.decodeRequest, privacy: W.privacy, xm: A.fcXmBegin, ou: A.fcOtherUnit };
    W.decodeRequest = (t) => (/^creqA\d+$/.test(String(t)) ? { id: 'req-' + t, amount: 6112, unit: 'sat' } : null);
    const Wc = Object.assign({}, W, {
      cardOnline: () => true, cardOwed: () => [], pendingMelts: () => [], cardLastRead: () => ({ key: KEY34 }), cardDrawerShort: () => false,
      cardPay: (link, o) => {
        seen.asked.push(Object.assign({}, o));
        if (says) return Promise.reject(says);
        return Promise.resolve(Object.assign({ amount: 6112, sats: 6112, unit: 'sat', hash: 'card-cashier-34', key: KEY34 }, noSale34 ? { notSale: true } : {}));
      },
    });
    A.fcW = () => Wc;
    A.fcTap = (o, fn) => Promise.resolve().then(() => fn({ one: {} }, () => {}, () => {}));
    A.fcXmBegin = () => { seen.xm += 1; };
    A.fcOtherUnit = () => { seen.ou += 1; };
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat', invoice: 'lnbc-cashier-34', recvRail: 'LIGHTNING' }); await settle();
    ok(V().recvCardShown === true, '34a a cashier’s receive, online: CARD');
    const reqId = A.fcTillReq();
    ok(/^req-creqA\d+$/.test(reqId), '34b the request on screen is the one a card pays', reqId);
    A.payByCard(); await settle(); await settle(); await settle();
    const a0 = seen.asked[0] || {};
    ok(seen.asked.length === 1 && a0.tillReq === reqId && !a0.holdFor && !a0.offline, '34c CARD: the wallet’s card payment names that request, never a hold or a payment kept with no route',
      JSON.stringify({ n: seen.asked.length, tillReq: a0.tillReq, holdFor: a0.holdFor, offline: a0.offline }));
    // (PAYMENT RECEIVED for that card, as the wallet's entry raises it: `fcTillCardOn`)
    A._fcPaidCard = { key: KEY34, hash: 'card-cashier-34' };
    A.setState({ screen: 'paid', paidHash: 'card-cashier-34', payOut: false }); await settle();
    ok(V().paidCardOn === true && V().paidCardChangeOn === false && /display:\s*none/.test((w.document.querySelector('[data-paid-change]') || { getAttribute: () => 'display:none' }).getAttribute('style') || '') && !!w.document.querySelector('[data-paid-balance]'),
      '34d PAYMENT RECEIVED: CHECK BALANCE for the card, and no GET CHANGE at a cashier’s till', JSON.stringify({ on: V().paidCardOn, change: V().paidCardChangeOn }));
    if (A.paidDismiss) A.paidDismiss(false);
    shutCard(); await settle();
    // a card at another mint, or one in its other currency: said as the read found it, and nothing more is asked of it
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat', invoice: 'lnbc-cashier-34', recvRail: 'LIGHTNING' }); await settle();
    says = Object.assign(new Error('That card’s money is at another mint.'), { card: 'other-mint', mint: 'https://x.test', key: KEY34 });
    A.payByCard(); await settle(); await settle();
    ok(seen.xm === 0 && /A DIFFERENT MINT/.test(card()), '34e a card at a mint the code does not list: A DIFFERENT MINT, never paid from its mint at a cashier’s till', card().slice(0, 80));
    ok(/CHECK BALANCE/.test(card()) && !/GET CHANGE/.test(card()), '34f the failure screen: CHECK BALANCE, and no GET CHANGE', card().slice(0, 200));
    shutCard();
    // (34k, review of b32/cashier-card M1) a card payment the keeper has as no sale: the code stays up, NOT PAID said, no PAYMENT RECEIVED
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat', invoice: 'lnbc-cashier-34', recvRail: 'LIGHTNING' }); await settle();
    await wait(50); await settle();
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat', invoice: 'lnbc-cashier-34', recvRail: 'LIGHTNING' }); await settle();
    noSale34 = true; toasts = []; says = null;
    A.payByCard(); await settle(); await settle(); await settle(); await wait(100); await settle();
    noSale34 = false;
    ok(A.state.screen === 'confirm' && toasts.some((m) => m === 'Not paid. The sale still asks its whole price.'),
      '34k a card payment filed as no sale: the sale’s code stays up and NOT PAID is said', JSON.stringify({ screen: A.state.screen, toasts }));
    shutCard();
    // (34j, the keeper 2026-12-04) a card from another of the code's mints: it crosses, paying the till's invoice, its fee shown first
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat', invoice: 'lnbc-cashier-34', recvRail: 'LIGHTNING' }); await settle();
    says = Object.assign(new Error('That card’s money is at another mint.'), { card: 'other-mint', mint: 'https://second.example.org', key: KEY34 });
    const xm0 = seen.xm;
    A.payByCard(); await settle(); await settle();
    ok(seen.xm === xm0 + 1, '34j a card from another of the code’s mints crosses to pay the till’s invoice, its fee shown first', String(seen.xm - xm0));
    shutCard();
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat', invoice: 'lnbc-cashier-34', recvRail: 'LIGHTNING' }); await settle();
    says = Object.assign(new Error('This card holds dollars.'), { card: 'other-unit', cardUnit: 'usd', key: KEY34 });
    A.payByCard(); await settle(); await settle();
    ok(seen.ou === 0 && /THIS CARD HOLDS DOLLARS/.test(card()), '34g a dollar card at a cashier’s till in bitcoin: said, never paid by a melt', card().slice(0, 80));
    shutCard();
    says = null;
    // no route: no CARD, and the button's way in begins nothing
    W.privacy = () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: true, network: 'none', orbot: 'none', vpn: false });
    A.setState({ amount: '1000', unit: 'SATS', screen: 'confirm', stack: ['amount'], recvUnit: 'sat', invoice: 'lnbc-cashier-34', recvRail: 'LIGHTNING' }); await settle();
    const n0 = seen.asked.length;
    ok(V().recvCardShown === false, '34h with no route: no CARD at a cashier’s till');
    A.payByCard(); await settle();
    ok(seen.asked.length === n0, '34i and the card button’s way in asks nothing of a card', String(seen.asked.length - n0));
    W.privacy = was.privacy;
    A.fcW = was.w; A.fcTap = was.tap; W.decodeRequest = was.decode; A.fcXmBegin = was.xm; A.fcOtherUnit = was.ou;
    shutCard();
    A.setState(A.homeState()); await settle();
    A.tillEnd(); await settle(); shutCard();
  }

  const errs = errors.filter((e) => !/never resolved|Not implemented/.test(e));
  ok(!errs.length, 'no errors on the page', errs.slice(0, 3).join(' | '));
  console.log('');
  console.log(failed ? failed + ' of ' + (passed + failed) + ' till screen checks failed' : 'all ' + passed + ' till screen checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });
