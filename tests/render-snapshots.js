'use strict';
// the page object with no store under it: the menu's storage line says what native gave the page, which these views do not depend on
require('./page-store').setMode(0);
/* render-snapshots.js — what every screen, card and dialog draws, recorded.
 *
 *     node tests/render-snapshots.js              compare with tests/snapshots/render/
 *     node tests/render-snapshots.js --update     write them again
 *     node tests/render-snapshots.js --vals DIR   also write each view's renderVals(), in full, to DIR
 *     node tests/render-snapshots.js --hidden     every view again under HIDE BALANCE: no balance figure in its text
 *
 * render-parity.js asks whether two renderers draw the same thing. This asks
 * whether the page still draws what it drew when these files were written: the
 * real template and app class, rendered in jsdom by build/foxy-render.js,
 * through a fixed list of views —
 *
 *   - with no wallet: the first render, every screen the app names and every
 *     popup flag in its state (the views render-parity.js covers);
 *   - against a stand-in wallet: each screen in representative states — a
 *     balance, a chart, history, an invoice, a fee, a restore scan, a split bill;
 *   - the cards and dialogs the app builds in plain DOM on document.body
 *     (blockedCard and its callers, the PIN pad, the seed and verify screens,
 *     the note and mint sheets, the melt loader, the price bar).
 *
 * Each view's markup is compared byte for byte with its file in
 * tests/snapshots/render/ (the file is the markup with a line break between
 * tags, for reading; index.json holds the SHA-256 of the markup as rendered).
 * index.json also holds a hash of everything renderVals() returned — values,
 * and handlers by their source text — so a handler that changes is caught
 * even where the markup cannot show it.
 *
 * Written before renderValsBase was split into a render function
 * per screen, to show the split draws every view identically. A change meant
 * to alter a view runs --update and commits the difference. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const DIR = path.join(__dirname, 'snapshots', 'render');
const UPDATE = process.argv.includes('--update');
const VALS_DIR = process.argv.includes('--vals') ? process.argv[process.argv.indexOf('--vals') + 1] : null;
const VERBOSE = process.argv.includes('--verbose');
/* --hidden (outside review of Build 32, L11): every view drawn with HIDE BALANCE on, and all the text it shows (the screen and
 * what it put on document.body) searched for the stand-in's balances: 250,000 sats, their $ 160.00, the dollar balance's
 * $ 42.05, and a card's 2,048 sats ($ 1.31) and $ 20.00. Not single fields: a figure anywhere is a failure, unless the view
 * is one where that figure is not a balance (HIDDEN_NOT_BALANCE, each with its reason). Nothing is compared or written. */
const HIDDEN = process.argv.includes('--hidden');

// the page's pieces, from their committed sources, as render-parity.js builds them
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
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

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
  // the same text on every machine: a number or a sort with no locale named is read as en-US
  run('(function(){var n=Number.prototype.toLocaleString;Number.prototype.toLocaleString=function(l,o){return n.call(this,l===undefined?"en-US":l,o);};'
    + 'var c=String.prototype.localeCompare;String.prototype.localeCompare=function(t,l,o){return c.call(this,t,l===undefined?"en-US":l,o);};})();');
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

/* everything renderVals() returned, as text: keys sorted, handlers by their
 * source, React elements by type and props, DOM nodes by name */
function serial(v, seen, depth) {
  seen = seen || new Set();
  depth = depth || 0;
  if (v === null) return 'null';
  const t = typeof v;
  if (t === 'undefined') return 'undefined';
  if (t === 'function') return 'fn ' + v.toString();
  if (t === 'string') return JSON.stringify(v);
  if (t !== 'object') return String(v);
  if (v.nodeType) return '[node ' + v.nodeName + ']';
  if (seen.has(v) || depth > 16) return '[seen]';
  seen.add(v);
  let out;
  if (v.$$typeof) {
    const type = typeof v.type === 'string' ? v.type : 'component';
    out = '<' + type + ' key=' + JSON.stringify(v.key) + ' ' + serial(v.props, seen, depth + 1) + '>';
  } else if (Array.isArray(v)) {
    out = '[' + v.map((x) => serial(x, seen, depth + 1)).join(',\n') + ']';
  } else {
    out = '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ': ' + serial(v[k], seen, depth + 1)).join(',\n') + '}';
  }
  seen.delete(v);
  return out;
}

/* ---- the stand-in wallet ------------------------------------------------ */
const WORDS = ['abandon', 'ability', 'able', 'about', 'above', 'absent', 'absorb', 'abstract', 'absurd', 'abuse', 'access', 'accident'];
const MINT = 'https://mint.minibits.cash/Bitcoin';
const OTHER = 'https://strange.example.com';
const INVOICE_THIS_MINT = 'lnbc21u1pexample';

function wallet(over) {
  return Object.assign({
    connected: true,
    mintUrl: MINT,
    mintHost: () => 'mint.minibits.cash/Bitcoin',
    mints: () => [MINT, OTHER],
    qr: (text, o) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)) + (o && o.ecc ? ';ecc=' + o.ecc : ''),
    amountOf: (inv) => (/^lnbc/.test(String(inv)) ? 2100 : null),
    // a request names sats or dollars, never both: offline, asking to be paid
    // is in dollars and the paying phone works out the sats (price-terms.js)
    paymentRequest: (sats, opt) => (Math.round(Number(opt && opt.usd) || 0) > 0)
      ? 'creqAstub$' + Math.round(Number(opt.usd))
      : 'creqAstub' + (sats || 0),
    classify: (t) => (/^lnbc/.test(t) ? 'invoice' : /@/.test(t) ? 'lnurl' : 'unknown'),
    auditTrail: (hash) => (hash === 'hash-audit'
      ? [{ inputs: [{ amount: 64, id: '00ab', secret: 'secret-one' }, { amount: 32, id: '00ab', secret: 'secret-two' }],
        outputs: [{ amount: 90, id: '00ab', secret: 'secret-three' }] }]
      // a payment locked to the phone that asked, with the signature its pieces were spent with
      : hash === 'hash-receipt'
      ? [{ kind: 'token', mint: 'https://m.example', at: 1700000000, sats: 21, lockedTo: '02' + 'ab'.repeat(32),
        ys: ['02' + 'cd'.repeat(32)],
        inputs: [{ amount: 21, id: '00ab', secret: '["P2PK",{"nonce":"n","data":"02' + 'ab'.repeat(32) + '","tags":[]}]', C: '02' + 'ef'.repeat(32) }],
        outputs: [], spent: { at: 1700000100, witness: ['{"signatures":["' + '9'.repeat(128) + '"]}'] } }]
      // older than the last hundred: a receipt, with the pieces themselves let go
      : hash === 'hash-slim'
      ? [{ kind: 'token', mint: 'https://m.example', at: 1690000000, sats: 500, slim: true, ins: 4, outs: 7,
        ys: ['02' + 'cd'.repeat(32)] }]
      : []),
    lastToken: () => ({ token: 'cashuBstubtoken', sats: 1234, hash: 'tok-hash' }),
    clearLastToken() {},
    tagsFor: () => ({ note: 'lunch money' }),
    tag() {},
    backedUp: () => false,
    pinIsSet: () => false,
    pinClear() {},
    // the seed and its words are the phone's: its screens, which never answer here
    showSeedNative: () => new Promise(() => {}),
    enterSeedNative: () => new Promise(() => {}),
    forgetSeedCandidate: () => Promise.resolve(true),
    reason: (e) => String((e && e.message) || e),
    formatAmount: (a, u) => (u === 'usd' ? '$' + (a / 100).toFixed(2) : a + ' ' + u),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 5000, mint: MINT }, { unit: 'usd', amount: 123, mint: 'https://stablenut.example.com' }],
    mintDown: (url) => (String(url).indexOf('strange') >= 0 ? { firstFailAt: Date.UTC(2020, 8, 12, 10, 42) } : null),
    quarantinedSats: () => 2100,
    quarantinedUnknown: () => 100,
    tokensNotClaimed: () => Promise.resolve([{ sats: 100 }, { sats: 21 }]),
    // what clearing kept, said after the clear (`clearHistoryNow`): two sent tokens and one load on a card
    _sentTokens: () => [{ hash: 'a', token: 'cashuAone' }, { hash: 'b', token: 'cashuAtwo' }, { hash: 'c', token: 'cashuAload', card: true }],
    tokenInfo: (t) => ({ sats: t === 'cashuAone' ? 100 : 21, unit: 'sat', amount: null, proofs: [{}] }),
    clearHistory() {},
    clearContacts() {},
    splitClear() {},
    share: () => true,
    // asked for by the send confirmation as it opens; never answers here
    quoteFee: () => new Promise(() => {}),
    agreedRate: () => new Promise(() => {}),
  }, over || {});
}

const LIVE = { walletLive: true, balSats: 250000, balUsd: 0, livePrice: 64000 };
const TX_IN = { name: 'Alice', dir: 'in', time: '10:42', sats: 2100, fee: 0, hash: 'hash-audit', note: 'pizza', token: 'cashuBclaimed', party: 'alice@example.com' };
/* A payment accepted while both phones were offline and not yet swapped in. */
const TX_AT_RISK = { name: 'Paid in person', dir: 'in', time: '14:20', sats: 4900, fee: 0,
  rail: 'CASHU', hash: 'req-atrisk', pending: true, atRisk: true, note: '' };
/* Paid by a card while this phone was offline, and not settled with the mint yet: received, amber, with the day to be online by.
 * Its date is fixed and far off, so the words do not turn on today's date. */
const TX_CARD_KEPT = { name: 'From a card', dir: 'in', time: '14:31', sats: 592, fee: 0, rail: 'CASHU', hash: 'req-card-kept',
  memo: 'card, offline', cardWaits: true, cardKept: 'waiting', cardDate: 4102444800, note: '' };
const TX_OUT = { name: 'bob@example.com', dir: 'out', time: 'Yesterday', sats: 5000, fee: 12, pending: true, rail: 'LIGHTNING', hash: 'hash-out' };
const TX_USD = { name: 'Stablenut', dir: 'in', time: 'Sep 3', unit: 'usd', amount: 250, feeAmount: 1 };
const TX_CASH = { name: 'Carol', dir: 'out', time: 'Sep 2', usd: 4.5, sats: 7000 };
const TX_SPLIT = { name: 'Dinner', dir: 'in', time: 'Sep 1', sats: 9000, split: true, pending: true };
const TX_FAILED = { name: 'dave@example.com', dir: 'out', time: 'Aug 30', sats: 300, fee: 0, failed: true, hash: 'hash-failed' };
const TX_SENT = { name: 'ecash', dir: 'out', time: 'Aug 29', sats: 21, fee: 0, hash: 'hash-sent' };
const CONTACTS = [
  { name: 'Bob', handle: 'bob@walletofsatoshi.com', tint: '#5A5A5A' },
  { name: 'alice', handle: 'alice@example.com' },
  { name: 'Zed', handle: 'zed@example.com', tint: '#DC7F1C' },
];
const SERIES = { '1D': { pts: [[0, 60], [50, 40], [100, 20]], d: 'M0 60L50 40L100 20', y: 20, t: '+2.1% today' } };

// a representative state of a screen, against the stand-in wallet
const at = (screen, state, extra) => Object.assign({ wallet: true, state: Object.assign({ screen, stack: [] }, LIVE, state || {}) }, extra || {});

/* REPORT A PROBLEM and MY SUPPORT REPORTS (26x-report-problem.js, 26x-report-replies.js; the keeper's layout, 2026-12-10): step 1
 * with NEXT at the bottom, the review with SEE WHAT IS SENT over SEND, WHAT'S SENT, the case code, MY SUPPORT REPORTS with each
 * status and empty, one case with what was sent and Foxy's reply, and the reply waiting on the menu button and HELP's row. */
function reportViews() {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  const BODY = '{"app":{"build":"33"},"case":"FX-7K3Q9M","from":"payment","text":"the shop says it never came","v":1}';
  const CASES = [
    { c: 'FX-9W3HQ1', t: 1764374400, r: 'We found the bug: the history showed the fee twice.', rd: '2025-11-30', n: false, w: 'fee looks doubled' },
    { c: 'FX-2B7M4D', t: 1765152000, r: 'Thanks for the report. Your payment finished the next morning. Nothing is lost.', rd: '2025-12-09', n: true,
      w: 'the shop says it never came', pay: { t: 1765150000, dir: 'out', amt: 21000, u: 'sat' } },
    { c: 'FX-7K3Q9M', t: 1765324800 },
  ];
  const RPW = { problemBuild: () => Promise.resolve({ body: BODY, code: 'FX-7K3Q9M', notes: [], bytes: BODY.length }), problemCases: () => CASES.map((c) => Object.assign({}, c)),
    problemPrepare() {}, problemReplySeen: () => true };
  const RP = (o) => Object.assign({ view: 'write', draft: '', from: 'payment', path: [], answers: {}, pasted: null, historyRowId: 'hash-out-ln', body: '', code: '',
    bytes: 0, notes: [], busy: false }, o);
  const ROWS = [{ label: 'TODAY', items: [Object.assign({}, TX_OUT, { hash: 'hash-out-ln', at: 1765150000, unit: 'sat' })] }];
  const TX = ROWS[0].items[0];
  add('reportProblem, step 1: what happened, NEXT at the bottom', at('reportProblem', { stack: ['home', 'txDetail'], history: ROWS, tx: TX, rp: RP({ draft: 'the shop says it never came' }) }, { wallet: RPW }));
  add('reportProblem, step 2: the review, SEE WHAT IS SENT over SEND', at('reportProblem', { stack: ['home', 'txDetail'], history: ROWS, tx: TX,
    rp: RP({ view: 'review', draft: 'the shop says it never came', body: BODY, code: 'FX-7K3Q9M', bytes: BODY.length, notes: ['journal.cut', 'removed'] }) }, { wallet: RPW }));
  add('reportProblem, step 2 with no note', at('reportProblem', { stack: ['home'], rp: RP({ view: 'review', from: 'findlost', historyRowId: '', body: BODY, code: 'FX-7K3Q9M', bytes: BODY.length }) }, { wallet: RPW }));
  add('reportProblem, WHAT\u2019S SENT', at('reportProblem', { stack: ['home'], rp: RP({ view: 'preview', body: BODY, code: 'FX-7K3Q9M', bytes: BODY.length, notes: ['journal.cut'] }) }, { wallet: RPW }));
  add('reportProblem, the case code', at('reportProblem', { stack: ['home'], rp: RP({ view: 'sent', code: 'FX-7K3Q9M' }) }, { wallet: RPW }));
  add('MY SUPPORT REPORTS, sent, new reply, replied', at('reportProblem', { stack: ['home'], rp: RP({ view: 'list', from: 'menu', historyRowId: '' }) }, { wallet: RPW }));
  add('MY SUPPORT REPORTS, none yet', at('reportProblem', { stack: ['home'], rp: RP({ view: 'list', from: 'menu', historyRowId: '' }) }, { wallet: Object.assign({}, RPW, { problemCases: () => [] }) }));
  add('MY SUPPORT REPORTS, a case: what was sent, then the reply', at('reportProblem', { stack: ['home'], rp: RP({ view: 'case', caseCode: 'FX-2B7M4D', caseFromList: true }) }, { wallet: RPW }));
  add('MY SUPPORT REPORTS, a case with no reply yet', at('reportProblem', { stack: ['home'], rp: RP({ view: 'case', caseCode: 'FX-7K3Q9M', caseFromList: true }) }, { wallet: RPW }));
  add('home, a reply waiting: the banner and the menu button\u2019s dot', at('home', {}, { wallet: RPW }));
  add('home, the menu with HELP open and a reply waiting', at('home', { open0: true, menuShut: { help: false } }, { wallet: RPW }));
  add('home, the menu with HELP shut and a reply waiting', at('home', { open0: true }, { wallet: RPW }));
  // ASK FOXY's first questions, with the keeper's red chip last (26x-help-chat.js, 2026-12-10)
  add('ASK FOXY, the first questions, Report a problem and the red Money missing chip', at('home', { hc: { open: true, lines: [] } }));
  // (Build 34) help inside ASK FOXY (26x-help-flows.js): a closed case folded, an open one with the team's message and its
  // request, and a FIND LOST MONEY flow under way with its chips
  const TH = [
    { c: 'FX-000AAA', t: 1796600000, k: 'contacts', st: 'closed', cd: 1796700000, a: 1796700000, l: [{ t: 1796600000, w: 'you', x: 'My contacts are gone' }] },
    { c: 'FX-7K3Q9P', t: 1796800000, k: 'slow', st: 'open', a: 1796900000, l: [
      { t: 1796800000, w: 'you', x: 'Foxy takes a minute to connect' },
      { t: 1796800001, w: 'sys', x: 'REPORT FX-7K3Q9P SENT \u00b7 2026-12-10' },
      { t: 1796900000, w: 'team', x: 'Hi, this is Sam from the Foxy team. Could you send us your connection times?', d: '2026-12-11', sg: true, u: true, n: 1,
        q: { id: 'rq01', kind: 'slow', f: ['basics', 'network', 'connection'], s: 'asked' } }] },
  ];
  const HW = Object.assign({}, RPW, { helpThreads: () => JSON.parse(JSON.stringify(TH)), helpUnseen: () => [{ c: 'FX-7K3Q9P', i: 2, t: 1796900000 }],
    helpSeen: () => false, helpAnswerBuild: () => new Promise(() => {}), helpAnswerSend: () => new Promise(() => {}) });
  add('ASK FOXY, help threads: a closed case folded, the team\u2019s request', at('home', { hc: { open: true, lines: [] } }, { wallet: HW }));
  const noop = () => {};
  add('ASK FOXY, FIND LOST MONEY under way', at('home', { hc: { open: true, lines: [
    { who: 'you', text: 'MONEY', t: 1796950000, id: 1 },
    { who: 'foxy', text: 'Let\u2019s find it. I\u2019m checking your mints now\u2026', t: 1796950001, id: 2 },
    { who: 'foxy', title: 'PAID, NOT COLLECTED', text: '5,000 sats was paid to your invoice at Minibits. The mint is holding it for you.', keep: true, t: 1796950002, id: 3,
      chips: [{ label: 'COLLECT IT', go: true, tap: noop }] },
    { who: 'foxy', text: 'Is your missing money one of these?', t: 1796950003, id: 4,
      chips: [{ label: 'YES, THAT\u2019S IT', tap: noop }, { label: 'NO, SOMETHING ELSE', tap: noop }] },
  ] } }, { wallet: HW }));
  return v;
}

/* Contacts that are Ecash IDs, and the empty CONTACTS, last so that the views before keep their numbers. */
function cashuIdViews() {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  const CID_A = '02' + 'a1'.repeat(32);
  const ID_CONTACTS = CONTACTS.concat([{ name: 'Carol', handle: 'foxyid1' + 'C'.repeat(179), cid: { id: CID_A, nostr: 'c3'.repeat(32), sig: '' } }]);
  add('contacts, an Ecash ID among them', at('contacts', { contacts: ID_CONTACTS }));
  add('contacts, empty', at('contacts', { contacts: [], stack: ['home'] }, { wallet: { cashuIdCheck: () => Promise.resolve({}), scan: () => Promise.resolve('') } }));
  // the menu with BACKUP ACCOUNT at the very top: money in the wallet, the words not checked
  add('home, the menu with BACKUP ACCOUNT', at('home', { open0: true }, { wallet: { backedUp: () => false } }));
  /* A card's HISTORY opened from the card, with what its screen does not say at the top (26f-flashcard.js, `fcHistNotes`): the mint's
   * word in red, money waiting for another card in amber, how fresh the mint's word is and its limit in grey; one payment under them. */
  {
    const KEY = '02' + 'a1'.repeat(30) + 'c3d4';
    const fc = { key: KEY, balance: 1700, count: 12, room: 52, pin: 'set', locked: false, hasRecord: true, setUp: true, pinSet: true, limit: 0,
      day: null, owner: true, ownedHere: true, mint: MINT, recoverable: true, mine: true, first: 4102444800, last: 4102444800,
      check: { spent: 300 }, checkedAt: 4102358400000, tap: { known: true, limited: true, paced: true, limit: 3000, left: 3000, turns: 0 } };
    add('history, a card\u2019s own, with the mint\u2019s word and money waiting at its top', at('history', {
      stack: ['home', 'flashcard'], histCard: KEY, histFilter: 'all', fc, historyComplete: true,
      history: [{ label: 'TODAY', items: [Object.assign({}, TX_OUT, { card: KEY, memo: 'to card', name: 'card' })] }],
    }, { wallet: { cardSession: () => Promise.resolve(), cardsList: () => [], cardOwed: () => [{ id: 'o1', card: '03' + 'b2'.repeat(30) + '9f0e', sats: 255, kind: 'load', out: true }] } }));
  }
  return v;
}

/* HISTORY across every mint (16-history-lists.js): the mint's name on each card while money is held at two mints, the FILTER
 * and SEARCH buttons, a filter on, the filter's panel, a search that found two (a QUICK CODE's two
 * payments) and one that found none, and the empty box. Last, so that the views before keep their numbers. */
function histFindViews() {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  const two = { wallet: { balanceOf: (u, m) => (u === 'usd' ? 0 : String(m || '').replace(/\/+$/, '') === OTHER ? 2100 : 250000), twoUnits: () => false,
    mints: () => [MINT, OTHER] } };
  const rows = [{ label: 'TODAY', items: [Object.assign({}, TX_IN, { mint: OTHER }), Object.assign({}, TX_OUT, { mint: MINT })] }];
  add('history, every mint: names on the cards, a filter on', at('history', { history: rows, histOffNet: ['chain'], stack: ['home'] }, two));
  add('history, the filter panel', at('history', { history: rows, histFilterOpen: true, histFrom: '2026-10-01', histTo: '2026-10-31', stack: ['home'] }, two));
  add('history, a search that found two', at('history', { history: rows, histSearch: true, histFindText: 'brave amber otter',
    histFind: { kind: 'words', hashes: ['hash-audit', 'hash-out'], taken: null }, stack: ['home'] }, two));
  add('history, a search that found none', at('history', { history: rows, histSearch: true, histFindText: '00ff',
    histFind: { kind: 'hex', hashes: [], taken: null }, stack: ['home'] }, two));
  add('history, the search box, empty', at('history', { history: rows, histSearch: true, histFindText: '', stack: ['home'] }, two));
  return v;
}

/* A no-PIN card payment whose change the card cannot make all of (the keeper, 2026-11-27: one change tap): the card's PIN, asked for the
 * change tap as the card is let go, over CHECKING (26f-flashcard.js `fcTailPinStart`), then the change tap's screen with the PIN in hand.
 * Last, so that the views before keep their numbers. */
function pinBeforeChangeViews() {
  const v = [];
  const add = (label, call, over) => v.push([label, Object.assign({ wallet: true, state: Object.assign({ screen: 'confirm', stack: ['home'] }, LIVE), call }, over || {})]);
  const behind = (o, fn) => (a) => { a.FC_TAP_REMOVE_MS = 3600 * 1000; a._fcTapO = Object.assign({ amount: '\u20bf65', flow: 'pay' }, o || {}); a.fcStage('hold'); if (fn) fn(a); };
  /* (the PIN pad for the change tap, asked as the card was let go, is gone: no PIN is asked for change pieces, the keeper 2026-11-27) */
  add('stage: 1a tap for change, with the PIN typed before it', behind({ look: 'receive', flow: '', amount: '\u20bf65' }));
  return v;
}

/* One tap for a payment and its change (the keeper, 2026-11-27): the card held while the mint answers, its change written in the same
 * sheet (26f-flashcard.js `fcHoldStep`, `fcHoldSpec`): ADDING CHANGE in contact over the change's figure; and the card lifted while held,
 * which asks for it again (TAP FOR CHANGE), never CARD LOST. Last, so that the views before keep their numbers. */
function holdThroughViews() {
  const v = [];
  const add = (label, call, over) => v.push([label, Object.assign({ wallet: true, state: Object.assign({ screen: 'confirm', stack: ['home'] }, LIVE), call }, over || {})]);
  const held = (fn) => (a) => {
    a.FC_TAP_REMOVE_MS = 3600 * 1000;
    a._fcTapO = { amount: '\u20bf4,089', flow: 'pay', holdThrough: true, payChange: true };
    a.fcStage('hold');
    a.fcTapEvent({ stage: 'connected', text: '' });
    a.fcHoldStep('mint', { hold: true, hash: 'tx-held', change: true, tail: 0, back: 7, unit: 'sat' });
    // (as the tap's own step does it: the animation told the card signed with its change coming, 26h-tap-anim.js)
    a.fcAnimHook('fcAnimReleased', true);
    a.fcStage('mint');
    if (fn) fn(a);
  };
  add('stage: 1c adding change, the card held for it in the pay tap', held());
  add('stage: 1a tap for change, the card lifted while held', held((a) => { a.fcTapEvent({ stage: 'lost', text: '' }); }));
  return v;
}

/* A card's HISTORY on the phone that owns it, with the card's receipts of payments made at other phones put in by time ("Paid at
 * another phone": 26v-card-receipts.js), one in sats and one in dollars, and this phone's own payment once; and a receipt's
 * detail: the amount, the time and its one line. Last, so that the views before keep their numbers. */
function cardRcptViews() {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  const KEY = '02' + 'a1'.repeat(30) + 'c3d4';
  const fc = { key: KEY, balance: 1700, count: 12, room: 52, pin: 'set', locked: false, hasRecord: true, setUp: true, pinSet: true, limit: 0,
    day: null, owner: true, ownedHere: true, mint: MINT, recoverable: true, mine: true, first: 4102444800, last: 4102444800,
    checkedAt: 4102358400000, tap: { known: true, limited: true, paced: true, limit: 3000, left: 3000, turns: 0 },
    v123: true, units: ['usd', 'sat'], bal: { usd: 250, sat: 1700 }, receipts: { count: 3 } };
  // 15 and 16 January 2025, UTC: fixed, so the times drawn never move
  const at25 = (d, h, m) => Date.UTC(2025, 0, d, h, m) / 1000;
  const receipts = [
    { n: 1, time: at25(15, 9, 0), told: at25(15, 9, 1), sats: 4461, hash: 'a1'.repeat(32), out: '02' + '11'.repeat(32), unit: 'sat' },
    { n: 2, time: at25(16, 12, 0), told: at25(16, 12, 30), sats: 275, hash: 'b2'.repeat(32), out: '02' + '22'.repeat(32), unit: 'usd' },
    { n: 3, time: at25(16, 18, 0), told: at25(16, 18, 5), sats: 3001, hash: 'c3'.repeat(32), out: '02' + '33'.repeat(32), unit: 'sat' },
  ];
  const rows = [{ label: 'EARLIER', items: [
    Object.assign({}, TX_IN, { card: KEY, memo: 'card', name: 'card payment', sats: 3001, net: 'cashu', hash: 'hr-1', token: '', party: '', time: '01/16/25 18:05',
      atMs: at25(16, 18, 5) * 1000 }),
    Object.assign({}, TX_OUT, { card: KEY, memo: 'to card', name: 'card', pending: false, net: 'cashu', hash: 'hr-2', time: '01/15/25 08:00', atMs: at25(15, 8, 0) * 1000 }),
  ] }];
  const w = { wallet: { cardSession: () => Promise.resolve(), cardsList: () => [], cardOwed: () => [],
    cardReceipts: (k) => (k === KEY ? receipts.slice() : []), cardSignedHere: () => ({ since: 1, digests: ['c3'.repeat(8)] }) } };
  add('history, a card\u2019s own, with payments made at another phone', at('history',
    { stack: ['home', 'flashcard'], histCard: KEY, fc, historyComplete: true, history: rows }, w));
  const tx = { cardReceipt: true, card: KEY, fromCard: '', dir: 'in', memo: '', kind: '', note: '', name: '', party: '', hash: '', unit: '', amount: 4461, sats: 4461,
    rUnit: 'sat', rAmount: 4461, n: 1, net: 'cashu', atMs: at25(15, 9, 1) * 1000, time: '01/15/25 09:01', stamp: '01/15/25 09:01' };
  add('txDetail, a card\u2019s receipt of a payment at another phone', at('txDetail', { tx, stack: ['home', 'flashcard', 'history'], fc, histCard: KEY }, w));
  return v;
}

/* A card's own HISTORY as HISTORY has it (the keeper, 2026-11-22, BACKLOG 458 and 459b): a card of both currencies, both in one list
 * with each tile its currency and no tabs; its books at the top; its FILTER on (dollars alone), the books still there; the filter's
 * panel with no MINTS; a search. Last, so that the views before keep their numbers. */
function cardHistViews() {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  const KEY = '02' + 'a1'.repeat(30) + 'c3d4';
  const fc = { key: KEY, balance: 1700, count: 12, room: 52, pin: 'set', locked: false, hasRecord: true, setUp: true, pinSet: true, limit: 0,
    day: null, owner: true, ownedHere: true, mint: MINT, recoverable: true, mine: true, first: 4102444800, last: 4102444800,
    checkedAt: 4102358400000, tap: { known: true, limited: true, paced: true, limit: 3000, left: 3000, turns: 0 },
    v123: true, units: ['usd', 'sat'], bal: { usd: 250, sat: 1700 } };
  const rows = [{ label: 'TODAY', items: [
    Object.assign({}, TX_IN, { card: KEY, memo: 'card', name: 'card payment', note: 'Bakery', net: 'cashu', hash: 'hc-1', token: '', party: '' }),
    { name: 'card', dir: 'in', time: '9:10', unit: 'usd', amount: 250, sats: 0, memo: 'from card', card: KEY, net: 'cashu', hash: 'hc-2' },
    Object.assign({}, TX_OUT, { card: KEY, memo: 'to card', name: 'card', pending: false, net: 'cashu', hash: 'hc-3' }),
    Object.assign({}, TX_OUT, { name: 'shop', fromCard: KEY, pending: false, hash: 'hc-4' }),
  ] }];
  const base = { stack: ['home', 'flashcard'], histCard: KEY, fc, historyComplete: true, history: rows };
  const w = { wallet: { cardSession: () => Promise.resolve(), cardsList: () => [], cardOwed: () => [] } };
  add('history, a card\u2019s own of both currencies, no tabs', at('history', base, w));
  add('history, a card\u2019s own, a filter on: dollars alone, its books kept', at('history', Object.assign({}, base, { histCardOffCur: ['sat'] }), w));
  add('history, a card\u2019s own, its filter panel', at('history', Object.assign({}, base, { histFilterOpen: true }), w));
  add('history, a card\u2019s own, a search', at('history', Object.assign({}, base, { histSearch: true, histFindText: 'bakery',
    histFind: { kind: 'id', hashes: [], taken: null } }), w));
  return v;
}

/* Removing a mint from the list (26s-mint-remove.js): SWITCH MINT in edit mode, a bin on each tile and the tick at the top
 * right; the removal's TO WHICH MINT?; TRANSFER's confirmation for all of it with the removal's words; and HISTORY's mint list
 * with a removed mint, greyed, REMOVED. Last, so that the views before keep their numbers. */
function mintRemoveViews() {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  add('switchMint, edit mode: a bin on each mint', at('switchMint', { mrEdit: true, stack: ['home'] }));
  add('switchMint, a removal: TO WHICH MINT?', at('switchMint', { mrMint: OTHER, trStep: 'to', trFrom: OTHER, trUnit: 'sat', stack: ['home'] }));
  add('trConfirm, a removal moving all of it', at('trConfirm', { mrMint: OTHER, trFrom: OTHER, trTo: MINT, trUnit: 'sat', trSats: 2090, trFee: 10,
    trPlan: { feeSats: 10, reserve: 10, padSats: 0, moving: 2090, net: 2090 }, stack: ['home', 'switchMint'] }));
  add('switchMint, WHICH MINT\u2019S HISTORY?, a removed mint', at('switchMint', { histPick: true, stack: ['home', 'history'] },
    { wallet: { mintsHidden: () => ['https://removed.example'], mintHidden: (u) => /removed\.example/.test(String(u)) } }));
  return v;
}

/* HISTORY at a mint picked by the chevron beside its title, the wallet still at MINT (16-history-lists.js, `histShown`): its name for
 * the title, its rows, and its books at the end when they add up and at the top when they do not; and the list it is picked from.
 * Last, so that the views before keep their numbers. */
function histMintViews() {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  const other = (sats) => ({ wallet: { balanceOf: (u, m) => (u === 'usd' ? 0 : m ? sats : 250000), twoUnits: () => false } });
  const shown = { histMint: OTHER, histOther: { mint: OTHER, history: [{ label: 'TODAY', items: [Object.assign({}, TX_IN, { mint: OTHER })] }] },
    historyComplete: true, histFilter: 'all', stack: ['home'] };
  add('history, another mint shown, its books adding up at the end', at('history', shown, other(2100)));
  add('history, another mint shown, its books off, at the top', at('history', shown, other(2500)));
  add('switchMint, WHICH MINT\u2019S HISTORY?, another mint shown', at('switchMint', { histPick: true, histMint: OTHER, stack: ['home', 'history'] }));
  return v;
}

/* SEND ALL (26zc-send-all.js): the pick list with NOT INCLUDED, the SEND screen as its destination, its confirmations (an
 * address paid from two mints and dollars; an invoice larger than everything; on chain to an address paid before), and its
 * report (sent with what stayed; tokens; a run cut short by a kill). Last, so that the views before keep their numbers. */
function sendAllViews() {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  const src = { piles: [{ m: MINT, u: 'sat', amt: 52000 }, { m: MINT, u: 'usd', amt: 1250 }, { m: OTHER, u: 'sat', amt: 2100 }],
    out: [{ m: OTHER, u: 'sat', amt: 300, why: 'locked' }] };
  const W = { wallet: { sendAllSources: () => src, sendAllState: () => null, sendAllRunning: () => false } };
  const ticks = [MINT + '|sat', MINT + '|usd'];
  add('send all, the pick list, two of three ticked', at('switchMint', { tillList: 'sendall', saOn: true, saTick: ticks, stack: ['home'] }, W));
  add('send all, the SEND screen as its destination', at('sendHow', { saOn: true, saTick: ticks, flow: 'send', stack: ['home', 'switchMint'] }, W));
  const ln = { id: 'sa-1', dest: { kind: 'ln', to: 'bob@walletofsatoshi.com' }, piles: [], left: [{ m: OTHER, u: 'sat', amt: 300, why: 'locked' }],
    legs: [{ op: 'ln', m: MINT, u: 'sat', get: 51400, amt: 51920, fee: 520 }, { op: 'ln', m: MINT, u: 'usd', get: 12100, pay: 1210, amt: 1235, fee: 25 }],
    sum: { sat: { out: 51920, fee: 520 }, usd: { out: 1235, fee: 25 } }, get: { sat: 63500 } };
  const stack = ['home', 'switchMint', 'sendHow'];
  add('send all, the confirmation: an address, bitcoin and dollars', at('saConfirm', { saOn: true, saPlan: ln, stack }, W));
  add('send all, an invoice larger than everything', at('saConfirm', { saOn: true, saPlan: { dest: { kind: 'invoice', to: 'lnbc1stub' }, refuse: 'too-big',
    askMost: 51300, legs: [], left: [], sum: {}, get: {} }, stack }, W));
  add('send all, on chain to an address paid before', at('saConfirm', { saOn: true, saPlan: { dest: { kind: 'onchain', to: 'bc1qexampleexampleexampleexample0' },
    target: MINT, paidBefore: true, left: [], legs: [{ op: 'move', m: OTHER, u: 'sat', to: MINT, get: 2000, amt: 2090, fee: 90 },
      { op: 'onchain', m: MINT, u: 'sat', get: 54000, amt: 54000, fee: 0, est: true, last: true }],
    sum: { sat: { out: 54090, fee: 90 } }, get: { sat: 54000 } }, stack }, W));
  const legs = [{ n: 1, op: 'ln', m: MINT, u: 'sat', get: 51400, amt: 51920, fee: 2, st: 'paid' }, { n: 2, op: 'ln', m: MINT, u: 'usd', get: 12100, amt: 1235, fee: 3, st: 'paid' }];
  add('send all, sent, with what stayed', at('saDone', { saOn: true, saRun: { state: 'done', legs, left: [{ m: MINT, u: 'sat', amt: 2, why: 'fees' }],
    sent: { sat: 51402, usd: 1213 }, fees: { sat: 2, usd: 3 }, got: { sat: 63500 } } }, W));
  add('send all, tokens made', at('saDone', { saOn: true, saRun: { state: 'done', legs: [{ n: 1, op: 'token', m: MINT, u: 'sat', get: 52000, amt: 52000, fee: 0, st: 'paid', h: 'tok-1' },
    { n: 2, op: 'token', m: MINT, u: 'usd', get: 1250, amt: 1250, fee: 0, st: 'paid', h: 'tok-2' }], left: [], tokens: ['tok-1', 'tok-2'],
    sent: { sat: 52000, usd: 1250 }, fees: {}, got: { sat: 52000, usd: 1250 } } }, W));
  add('send all, cut short by a kill', at('saDone', { saOn: true, saRun: { state: 'stopped', stopped: 'killed',
    legs: [legs[0], { n: 2, op: 'ln', m: MINT, u: 'usd', get: 12100, amt: 1235, fee: 25, st: 'unknown' }], left: [], sent: { sat: 51402 }, fees: { sat: 2 }, got: { sat: 51400 } } }, W));
  // the keeper's final shape of 10 Dec: MAKE ECASH's keep or gather on the list's rows, PASTE AN INVOICE, the ecash shown at the end
  const step = (label, st, extra) => add(label, at('switchMint', Object.assign({ tillList: 'sendall', saOn: true, saTick: ticks, saStep: st, saSteps: [], stack: ['home', 'switchMint', 'sendHow'] }, extra || {}), W));
  step('send all, ecash, keep or gather', 'ecash', { saGatherFee: { sat: 90, usd: 25 } });
  step('send all, ecash, gather at which mint', 'gatherAt', { saSteps: ['ecash'] });
  add('send all, an invoice not for exactly everything', at('saExact', { saOn: true, stack,
    saPlan: { dest: { kind: 'invoice', to: 'lnbc1stub' }, refuse: 'too-big', asked: 90000, askMost: 63200, legs: [{ op: 'move', m: OTHER, u: 'sat', to: MINT, get: 2000, amt: 2090, fee: 90 }], left: [], sum: {}, get: {} } }, W));
  add('send all, ecash made, the first of two codes', at('tokenOut', { saOn: true, saTokIx: 0, tokenOut: 'cashuBstubtoken', tokenOutSats: 52000, tokenOutHash: 'tok-1',
    saRun: { state: 'done', legs: [], left: [], tokens: ['tok-1', 'tok-2'], got: { sat: 52000 } }, stack: ['saDone'] }, W));
  return v;
}

/* (Build 34, the keeper's phone test 2026-12-11) FIND LOST MONEY's findings in ASK FOXY as they come: a card naming its payment as
 * HISTORY does, with SEE THE PAYMENT; one locked to the person it was sent to, with no button; the wheel under the last while the
 * checks run. Last, so that the views before keep their numbers. */
function findLostKeeperViews() {
  const v = [];
  const noop = () => {};
  v.push(['ASK FOXY, FIND LOST MONEY findings as they come, a locked one, and the wheel', at('home', { hc: { open: true, wait: { id: 1, kind: 'scan' }, lines: [
    { who: 'foxy', text: 'Let\u2019s find it. I\u2019m checking your mints now\u2026', t: 1796950001, id: 2 },
    { who: 'foxy', title: 'NOT PICKED UP YET', text: 'Nobody has taken this ecash yet. You can take it back.', keep: true, t: 1796950002, id: 3,
      sub: 'ROBIN LAKE TIDE \u00b7 \u22122,100 sats \u00b7 TODAY 10:41', open: noop, chips: [{ label: 'TAKE IT BACK', go: true, tap: noop }] },
    { who: 'foxy', title: 'NOT PICKED UP YET', text: 'This ecash is locked to the person you sent it to, so only they can take it. It is waiting for them, and it can\u2019t be taken back.',
      keep: true, t: 1796950003, id: 4, sub: 'Coffee for Ana \u00b7 \u2212500 sats \u00b7 TODAY 10:12', open: noop, chips: [] },
  ] } })]);
  return v;
}

function representative(logic) {
  const v = [];
  const add = (label, view) => v.push([label, view]);
  // home
  add('home, a balance and a chart', at('home', { series: SERIES, range: '1D' }));
  add('home, balance hidden', at('home', { hidden: true, series: SERIES, range: '1D' }));
  add('home, the menu open', at('home', { open0: true }));
  add('home, price collapsed', at('home', { priceCollapsed: true }));
  add('home, price removed', at('home', { priceRemoved: true }));
  add('home, balance loading, no price', at('home', { balSats: null, livePrice: null }));
  add('home, a credit counting up', at('home', { animFrom: { usd: 0, sats: 200000 }, animT: 0.5, animLane: 'btc' }));
  add('home, backup prompt due', at('home', { everReceived: true, dismissedBackup: false }));
  add('home, the PIN set', at('home', { open0: true }, { wallet: { pinIsSet: () => true } }));
  // SECURITY tapped open (the keeper, 2026-11-22): FACE ID LOCK, SET PIN, BACKUP, RESTORE, RESTORE LOST CARD
  add('home, the menu with SECURITY open', at('home', { open0: true, menuShut: { security: false } }));

  /* Working offline, which no other view can show.
   *
   * The stand-in wallet has no `privacy`, so `torBannerVals` reads null and every
   * other snapshot has no banner at all. These four give it one — which is the
   * only way the offline screens get pinned as pictures rather than as rules.
   * The home banner, the receive screen with one network it cannot
   * change, and the send screen with two of four rows dimmed. */
  const OFFLINE = { privacy: () => ({ tor: 'connecting', progress: 0, everUp: true,
                                      unprotected: false, offline: true,
                                      orbot: 'none', vpn: false, orbotKey: false }) };
  const ONLINE = { privacy: () => ({ tor: 'up', progress: 100, everUp: true,
                                     unprotected: false, offline: false,
                                     orbot: 'none', vpn: false, orbotKey: false }) };
  /* SEE CHANGE, which is the one screen that answers "can this phone pay an exact
   * amount" — the only question that matters offline. Listed with none held as
   * well, because a small tier of zeroes is the state worth seeing. */
  const PIECES = (rows) => ({ pieces: () => rows });
  add('change, a full pool', at('change', {}, { wallet: PIECES([
    { amount: 1, count: 12, want: 12 }, { amount: 2, count: 12, want: 12 },
    { amount: 4, count: 12, want: 12 }, { amount: 8, count: 12, want: 12 },
    { amount: 16, count: 12, want: 12 }, { amount: 32, count: 12, want: 12 },
    { amount: 64, count: 12, want: 12 }, { amount: 128, count: 12, want: 12 },
    { amount: 256, count: 7, want: 8 }, { amount: 4096, count: 1, want: 0 },
  ]) }));
  add('change, short of small pieces', at('change', {}, { wallet: PIECES([
    { amount: 1, count: 0, want: 12 }, { amount: 2, count: 3, want: 12 },
    { amount: 4, count: 12, want: 12 }, { amount: 8, count: 1, want: 12 },
    { amount: 16, count: 0, want: 12 }, { amount: 32, count: 12, want: 12 },
    { amount: 64, count: 12, want: 12 }, { amount: 128, count: 12, want: 12 },
    { amount: 2048, count: 2, want: 8 },
  ]) }));
  add('change, nothing held', at('change', {}, { wallet: PIECES([]) }));
  /* FOXY CARD: the invitation to tap, and a card as each kind reads. Dates are
   * fixed and far off, so no view turns on today's date; the state that does
   * (RENEW, in a card's last month) is tests/flashcard-screens.js's. */
  const CARDS = (over) => Object.assign({ cardSession: () => Promise.resolve(), cardOwed: () => [], cardsList: () => [] }, over || {});
  const KEY_A = '02' + 'a1'.repeat(30) + 'c3d4';
  const KEY_B = '03' + 'b2'.repeat(30) + '9f0e';
  const KEY_C = '02' + 'c3'.repeat(30) + '77ab';
  const FC = (over) => Object.assign({ key: KEY_A, balance: 2048, count: 12, room: 52, pin: 'set', locked: false,
    hasRecord: true, setUp: true, pinSet: true, limit: 0, day: null, owner: true, ownedHere: true, mint: MINT, recoverable: true, mine: true, first: 4102444800, last: 4102444800, check: 'ok',
    // when the mint's word was had, far off and fixed, so the line under the title is the same every day
    checkedAt: 4102358400000 }, over || {});
  // a card with a daily limit of 5,000 sats, 1,200 of it left, and its day turning at a fixed hour far off
  const DAY = { limited: true, limit: 5000, spent: 3800, left: 1200, turns: 4102444800, now: 4102358400, noTime: false };
  // the card's three amounts, on the keypad every amount is typed on
  add('amount, adding to a card', at('amount', { flow: 'cardAdd', amount: '5', unit: 'USD', fc: FC() }, { wallet: CARDS() }));
  /* The card read a moment ago has no room for what is typed: the figure goes red, NEXT goes off, and the line under it names the card's
   * limit and not the phone's. The wallet's answer is the cut a load makes and the check it refuses on (`cardLoadFits`). */
  add('amount, adding to a card that has no room for it', at('amount', { flow: 'cardAdd', amount: '5', unit: 'USD', fc: FC({ room: 3 }) }, {
    wallet: CARDS({ cardLoadFits: () => ({ ok: false, why: 'The card has no room for that. Take some money off it first.', sats: 8192, rounded: 0, room: 3 }) }),
    before: (a) => { a._fcCard = { key: KEY_A, info: {}, pieces: [] }; },
  }));
  add('amount, withdrawing from a card, with all of it under NEXT', at('amount', { flow: 'cardWd', amount: '', unit: 'USD', fc: FC() }, { wallet: CARDS() }));
  add('amount, a card\u2019s limit on one tap, in sats, with NO LIMIT under NEXT', at('amount', { flow: 'cardLimit', amount: '5000', unit: 'SATS', fc: FC() }, { wallet: CARDS() }));
  add('fcLimitConfirm, a limit on one tap, to be confirmed, with no tap said', at('fcLimitConfirm', { fc: FC(), fcLimit: { sats: 5000 } }, { wallet: CARDS() }));
  add('fcLimitConfirm, no limit, to be confirmed', at('fcLimitConfirm', { fc: FC(), fcLimit: { sats: 0 } }, { wallet: CARDS() }));
  add('fcLimitConfirm, a per tap limit, to be confirmed', at('fcLimitConfirm', { fc: FC(), fcLimit: { sats: 2000 } }, { wallet: CARDS(), before: (a) => { a._fcLimitTap = true; } }));
  add('amount, a card\u2019s limit for paying without its PIN, with NO LIMIT under NEXT', at('amount', { flow: 'cardLimit', amount: '10', unit: 'USD', fc: FC({ noPinKnown: true }) }, { wallet: CARDS(), before: (a) => { a._fcLimitNoPin = true; } }));
  // a card's set-up asks its two amounts on the same keypad (26j-card-wheel.js), the max per tap with its seconds under the figure
  add('amount, the set-up\u2019s NO PIN AMOUNT, nothing typed yet, SKIP under NEXT', at('amount', { flow: 'cardSuNoPinTx', amount: '', unit: 'USD' }, { before: (a) => { a._fcSu = { unit: '' }; } }));
  add('amount, the set-up\u2019s 24HR LIMIT, nothing typed yet, SKIP under NEXT', at('amount', { flow: 'cardSuNoPin', amount: '', unit: 'USD' }, { before: (a) => { a._fcSu = { unit: '' }; } }));
  add('amount, the set-up\u2019s max per tap, its seconds under the figure, SKIP under NEXT', at('amount', { flow: 'cardSuTap', amount: '10.00', unit: 'USD' }, { before: (a) => { a._fcSu = { unit: '' }; } }));
  add('amount, the set-up\u2019s max per tap on a dollar card', at('amount', { flow: 'cardSuTap', amount: '10.00', unit: 'USD' }, { before: (a) => { a._fcSu = { unit: 'usd' }; } }));
  /* The owner's designs (26j-card-wheel.js): WELCOME TO YOUR FOXY CARD over a new card's screen and as SEND's own screen, MAX PER
   * SECOND as the set-up and LIMITS ask it, CARD LIMITS with its rows, and a limit confirmed as the rate it makes */
  const NEWCARD = { setUp: false, pinSet: false, hasRecord: false, pin: 'none', owner: false, ownedHere: false, balance: 0, count: 0, mint: '', check: 'none', design: '' };
  add('flashcard, a new card: WELCOME TO YOUR FOXY CARD', at('flashcard', { fc: FC(NEWCARD) }, { wallet: CARDS() }));
  add('flashcard, a set-up cut short: the welcome, saying so', at('flashcard', { fc: FC(Object.assign({}, NEWCARD, { pin: 'set', pinSet: true })) }, { wallet: CARDS() }));
  add('fcWelcome, a new card met by SEND > FOXY CARD', at('fcWelcome', { fcWelcome: { sats: 1500, unit: 'sat', alt: null, info: null }, flow: 'cardSend', amount: '1500', unit: 'SATS' }, { wallet: CARDS() }));
  add('fcName, NAME CARD in the set-up, empty, SKIP under NEXT', at('fcName', { fcNaming: { mode: 'su', key: '' }, fcNameDraft: '' }));
  add('fcName, NAME CARD with a name typed', at('fcName', { fcNaming: { mode: 'su', key: '' }, fcNameDraft: 'Lunch card' }));
  add('fcName, RENAME CARD with the name filled in', at('fcName', { fcNaming: { mode: 'rename', key: '' }, fcNameDraft: 'Lunch card' }));
  add('fcSpeed, MAX PER SECOND, the set-up at $5, SKIP under NEXT', at('fcSpeed', { fcSpeed: { mode: 'su', unit: 'usd', r: 5 } }));
  add('fcSpeed, MAX PER SECOND, LIMITS at $25, NO LIMIT under NEXT', at('fcSpeed', { fcSpeed: { mode: 'limit', unit: 'sat', r: 25 }, fc: FC({ tap: { known: true, paced: true, limited: false } }) }, { wallet: CARDS() }));
  /* RESTORE CARD (home's RESTORE LOST CARD): a ready card on the fur, two locked ones (days, hours), and an empty one with nothing to
   * restore. Its dates are from now, with an hour's margin, so the words are the same on every run. */
  const NOW_S = Math.floor(Date.now() / 1000);
  const LOST = (end, o) => Object.assign({ key: '02' + 'cd'.repeat(30) + end, mint: '', at: 0, seen: 0, unit: 'sat', amount: 0, sats: 0, date: 0, first: 0, due: false, takenBack: 0 }, o);
  add('fcRestore, RESTORE CARD: ready, locked and empty cards', at('fcRestore', {}, { wallet: CARDS({ cardName: (k) => (/b4ad$/.test(k) ? 'Brady' : ''), cardsList: () => [
    LOST('c2c9', { date: NOW_S + 2 * 86400 - 3600, first: NOW_S + 2 * 86400 - 3600 }),
    LOST('b4ad', { unit: 'usd', amount: 75, date: NOW_S - 3600, first: NOW_S - 3600, due: true }),
    LOST('f909', { amount: 1200, sats: 1200, date: NOW_S + 3 * 3600 - 600, first: NOW_S + 3 * 3600 - 600 }),
    LOST('35d8', { date: NOW_S - 86400, first: NOW_S - 86400, due: true }),
  ] }) }));
  const PACED = { unit: 'usd', pinFirst: true, noPinKnown: true, tap: { known: true, paced: true, limited: true, limit: 500 }, noPin: { known: true, set: true, limit: 10000, left: 10000 } };
  add('fcLimits, CARD LIMITS: $5 per sec, $100 per tap', at('fcLimits', { fc: FC(PACED) }, { wallet: CARDS() }));
  add('fcLimits, CARD LIMITS: none set, a card with no PIN', at('fcLimits', { fc: FC({ pinSet: false, tap: { known: true, paced: true, limited: false } }) }, { wallet: CARDS() }));
  add('fcLimits, CARD LIMITS: a card that refuses past its limit', at('fcLimits', { fc: FC({ tap: { known: true, paced: false, limited: true, limit: 2000 } }) }, { wallet: CARDS() }));
  add('fcLimitConfirm, a per second limit, to be confirmed', at('fcLimitConfirm', { fc: FC(PACED), fcLimit: { sats: 500 } }, { wallet: CARDS(), before: (a) => { a._fcLimitTap = true; a._fcLimitNoPin = false; } }));
  add('fcLimitConfirm, a per second limit removed', at('fcLimitConfirm', { fc: FC(PACED), fcLimit: { sats: 0 } }, { wallet: CARDS(), before: (a) => { a._fcLimitTap = true; a._fcLimitNoPin = false; } }));
  // paying from a card: the owner's confirmation, the price under the amount and NETWORK FROM ARRIVES FEE two by two
  add('sendConfirm, from a card, an invoice with its fee', at('sendConfirm', { flow: 'send', amount: '', unit: 'SATS', recipient: 'lnbc2100n1stub', recipientKind: 'invoice', quotedFee: 12, quotedAmt: 2100,
    sendFrom: 'card', fc: FC({ balance: 60000 }), stack: ['flashcard'] }, { wallet: CARDS({ amountOf: (inv) => (/^lnbc/.test(String(inv)) ? 2100 : null),
      cardOutTotal: (amount, reserve) => amount + reserve }),
    // (card mode needs the card's screen under the flow: no slide in or out of it, as the on-chain one from a card; the quote is this invoice's)
    before: (a) => { a._fcCard = { key: KEY_A, info: {}, pieces: [] }; a._nav = { screen: 'sendConfirm', len: 1 }; a._quotedFor = 'lnbc2100n1stub'; },
    after: (a) => { a._nav = { screen: 'sendConfirm', len: 0 }; } }));
  add('fcLimitConfirm, a limit for paying without the PIN, to be confirmed', at('fcLimitConfirm', { fc: FC({ noPinKnown: true }), fcLimit: { sats: 5000 } }, { wallet: CARDS(), before: (a) => { a._fcLimitNoPin = true; } }));
  add('fcLimitConfirm, a limit for paying without the PIN, kept in dollars', at('fcLimitConfirm', { fc: FC({ noPinKnown: true }), fcLimit: { sats: 5000, usd: 5 } }, { wallet: CARDS(), before: (a) => { a._fcLimitNoPin = true; } }));
  add('fcLimitConfirm, no limit for paying without the PIN, to be confirmed', at('fcLimitConfirm', { fc: FC({ noPinKnown: true }), fcLimit: { sats: 0 } }, { wallet: CARDS(), before: (a) => { a._fcLimitNoPin = true; } }));
  // a card moved to another mint: the list asking which, and the confirmation as it is asked, answered and refused
  add('switchMint, asking which mint a card moves to', at('switchMint', { fcPick: true, fc: FC() }, { wallet: CARDS() }));
  // and the card's TRANSFER TO with another mint picked, NEXT lit, one mint's fee in and one still asked (26n-card-withdraw-to.js, `fcMoveAsk`)
  add('switchMint, a card\u2019s TRANSFER TO, another mint picked', at('switchMint', { fcPick: true, fc: FC(), mintSel: OTHER,
    wdQuotes: { [OTHER]: { state: 'ok', fee: 67, rank: 67 }, 'https://mint.macadamia.cash': { state: 'asking' } } }, { wallet: CARDS() }));
  /* a card's WITHDRAW TO (26n-card-withdraw-to.js): its own mint first and ticked, then a crossing priced, one still asked and one
   * that did not answer, NEXT at the foot */
  const WD_QUOTES = { [OTHER]: { state: 'ok', fee: 67, rank: 67 }, 'https://forge.flashapp.me': { state: 'asking' },
    'https://mint.macadamia.cash': { state: 'no', why: 'macadamia is not answering' } };
  // (every mint on the list counted as one this phone uses)
  const WD_MINTS = (a) => { a.tillMints = () => a.allMints(); };
  add('switchMint, a card\u2019s WITHDRAW TO, a fee, CALCULATING\u2026 and NOT AVAILABLE', at('switchMint', { wdPick: true, wdQuotes: WD_QUOTES, fc: FC() },
    { wallet: CARDS(), before: (a) => { WD_MINTS(a); a._fcWd = { run: 1, go: null, unit: 'sat', amount: 2048, card: MINT }; },
      after: (a) => { a._fcWd = null; delete a.tillMints; } }));
  // the other lists of mints, as tiles: the till's two questions and a transfer's two steps
  add('switchMint, TILL AT WHICH MINTS?, the mint this phone is on ticked', at('switchMint', { tillPick: 'set', tillSet: [MINT] }));
  add('switchMint, DEFAULT MINT', at('switchMint', { tillPick: 'default', tillSet: [MINT, OTHER] }));
  add('switchMint, a transfer: FROM WHICH MINT?', at('switchMint', { trStep: 'from' }));
  add('switchMint, a transfer: TO WHICH MINT?', at('switchMint', { trStep: 'to', trFrom: MINT }));
  // (TRANSFER: the quote is the wallet's `cardTransferQuote`, its three fees and what lands)
  const MOVE = (over) => Object.assign({ from: MINT, to: OTHER, unit: 'sat', have: 2048, sats: 2048, quote: null, fee: null, lands: 0, err: '', busy: false }, over || {});
  const QUOTE = (over) => Object.assign({ from: MINT, to: OTHER, unit: 'sat', toUnit: 'sat', converts: false, have: 2048, lands: 2026, cost: 2048,
    fees: { from: 4, lightning: 16, to: 2 }, worth: 2026, fee: 22 }, over || {});
  add('fcMoveConfirm, asking what it costs', at('fcMoveConfirm', { fc: FC(), fcMove: MOVE() }, { wallet: CARDS() }));
  add('fcMoveConfirm, with its cost', at('fcMoveConfirm', { fc: FC(), fcMove: MOVE({ quote: QUOTE(), fee: 22, lands: 2026 }) }, { wallet: CARDS() }));
  add('fcMoveConfirm, too little to move', at('fcMoveConfirm', { fc: FC({ balance: 9 }), fcMove: MOVE({ sats: 9, have: 9, err: 'That is too little to move by Lightning: the fee would take it all.' }) }, { wallet: CARDS() }));
  // a card at another mint paying this phone's invoice from there: the confirmation as its fee is asked, answered, and refused
  const XM = (over) => Object.assign({ xm: true, mint: OTHER, home: MINT, payUnit: 'sat', key: KEY_A, pinSet: false, noPinLeft: 0, balance: 2048,
                                        usdAsk: false, ask: { unit: 'sat', amount: 700 }, bolt11: 'lnbc7u1x', hash: 'h', ends: 0,
                                        quote: null, pay: 0, fee: 0, err: '' }, over || {});
  add('fcXmConfirm, asking the card\u2019s mint what it costs', at('fcXmConfirm', { fcXm: XM() }, { wallet: CARDS() }));
  add('fcXmConfirm, with what the card pays', at('fcXmConfirm', { fcXm: XM({ quote: { quote: { quote: 'q' } }, pay: 710, fee: 10 }) }, { wallet: CARDS() }));
  add('fcXmConfirm, a dollar card, with what it pays', at('fcXmConfirm', { fcXm: XM({ payUnit: 'usd', quote: { quote: { quote: 'q' } }, pay: 541, fee: 2 }) }, { wallet: CARDS() }));
  add('fcXmConfirm, a card that does not hold enough', at('fcXmConfirm', { fcXm: XM({ quote: { quote: { quote: 'q' } }, pay: 710, fee: 10, short: true, balance: 500,
    err: 'The card holds \u20bf500, and this needs \u20bf710 with its fee.' }) }, { wallet: CARDS() }));
  add('fcXmConfirm, the card\u2019s mint would not say', at('fcXmConfirm', { fcXm: XM({ err: 'The card\u2019s mint could not say what this costs: it did not answer.' }) }, { wallet: CARDS() }));
  /* A dollar card asked for sats: the confirmation it comes up on (26f-flashcard.js, `fcOuSpec`), at the mint's rate held for a countdown,
   * as it is asked again, run out and refused, and at this phone's own price with no route. */
  const OU_READ = { card: 'other-unit', unit: 'usd', asked: 'sat', message: 'This card holds dollars here, not bitcoin.', mint: MINT, pinSet: false, noPinLeft: 0 };
  const OU_QUOTE = { amount: 1015, feeReserve: 4, rate: { usdPerBtc: 81924 }, get at() { return Date.now(); },
                     quote: { quote: 'q', get expiry() { return (Date.now() + 75000 + 161500) / 1000; } } };
  const OU = (over) => Object.assign({ e: OU_READ, sats: 12391, offline: false, share: null, asking: false, err: '', lapsed: false, requotes: 0,
    terms: { payUnit: 'usd', pay: 1019, sats: 12391, online: true, bolt11: 'lnbc1', hash: 'h', quote: OU_QUOTE, key: '', read: OU_READ } }, over || {});
  add('fcOuConfirm, a dollar card asked for sats, at the mint\u2019s rate, held', at('fcOuConfirm', { fcOu: OU() }, { wallet: CARDS() }));
  add('fcOuConfirm, a card of both whose bitcoin is short', at('fcOuConfirm', { fcOu: OU({ e: Object.assign({}, OU_READ, { satsToo: 200 }) }) }, { wallet: CARDS() }));
  add('fcOuConfirm, the mint\u2019s rate asked again', at('fcOuConfirm', { fcOu: OU({ asking: true }) }, { wallet: CARDS() }));
  add('fcOuConfirm, the mint\u2019s rate ran out', at('fcOuConfirm', { fcOu: OU({ lapsed: true }) }, { wallet: CARDS() }));
  add('fcOuConfirm, the mint would not say', at('fcOuConfirm', { fcOu: OU({ err: 'The mint could not say what this invoice costs in dollars just now. Nothing was taken.' }) },
    { wallet: CARDS() }));
  add('fcOuConfirm, a dollar card asked for sats, at this phone\u2019s price', at('fcOuConfirm', { fcOu: OU({ offline: true,
    terms: { payUnit: 'usd', pay: 592, sats: 7000, rate: 84571, ageMs: 2 * 3600 * 1000, seenAt: 1, own: true, convert: true } }) }, { wallet: CARDS() }));
  // money from this phone onto a card at another mint: the confirmation as both mints are asked, answered, short, and silent
  const XL = (over) => Object.assign({ from: 'send', mint: OTHER, home: MINT, key: KEY_A, cardUnit: 'sat', payUnit: 'sat', amount: 1000, pinSet: true, pin: '',
                                        plan: null, err: '', short: false, busy: false }, over || {});
  const XLPLAN = (over) => Object.assign({ amount: 1000, land: 1000, issue: 1000, total: 1010, worth: 1000, fee: 10, short: false, why: '', at: Date.now(),
                                            melt: { quote: { quote: 'm' } }, mintQuote: { quote: 'q' } }, over || {});
  add('fcXlConfirm, asking both mints what it costs', at('fcXlConfirm', { fcXl: XL() }, { wallet: CARDS() }));
  add('fcXlConfirm, with what it costs', at('fcXlConfirm', { fcXl: XL({ plan: XLPLAN() }) }, { wallet: CARDS() }));
  add('fcXlConfirm, a dollar card, from bitcoin', at('fcXlConfirm', { fcXl: XL({ cardUnit: 'usd', amount: 500, plan: XLPLAN({ amount: 500, land: 500, issue: 500, total: 6513, worth: 6503, fee: 10 }) }) }, { wallet: CARDS() }));
  add('fcXlConfirm, this phone short of the fee', at('fcXlConfirm', { fcXl: XL({ short: true, err: 'Your balance isn\u2019t enough to cover the payment and its fee: this needs 1010 sats and you hold 1005.',
    plan: XLPLAN({ short: true }) }) }, { wallet: CARDS() }));
  add('fcXlConfirm, a mint would not say', at('fcXlConfirm', { fcXl: XL({ err: 'Foxy could not find out what this costs: n.test did not answer.' }) }, { wallet: CARDS() }));
  add('amount, money for a card from the send screen', at('amount', { flow: 'cardSend', amount: '5', unit: 'USD' }, { wallet: CARDS() }));
  add('flashcard, nothing tapped', at('flashcard', {}, { wallet: CARDS() }));
  // every card can be taken back (FC_RECOVERABLE): the list of cards this phone loaded is drawn, with the money waiting
  add('flashcard, cards loaded and money waiting for one', at('flashcard', {}, { wallet: CARDS({
    cardOwed: () => [{ id: 'o1', card: KEY_A, sats: 1000, kind: 'load' }, { id: 'o2', card: KEY_A, sats: 24, kind: 'change' }],
    cardsList: () => [
      { key: KEY_A, mint: MINT, sats: 2048, date: 4102444800, due: false, takenBack: 0 },
      { key: KEY_B, mint: MINT, sats: 1024, date: 1700000000, due: true, takenBack: 0 },
      { key: KEY_C, mint: MINT, sats: 512, date: 1700000000, due: true, takenBack: 1700000500000 },
    ] }) }));
  add('flashcard, a card of this phone\u2019s, with no limit', at('flashcard', { fc: FC() }, { wallet: CARDS() }));
  add('flashcard, a card with a daily limit, which it says nothing about', at('flashcard', { fc: FC({ limit: 5000, day: DAY }) }, { wallet: CARDS() }));
  // the limit on one tap: alone, and beside the daily limit
  const TAP = { known: true, limited: true, limit: 2000, spent: 0, left: 2000, turns: 0, noTime: false };
  add('flashcard, a card with a limit on one tap', at('flashcard', { fc: FC({ tap: TAP }) }, { wallet: CARDS() }));
  add('flashcard, a card with a limit on one tap and a daily limit: the one on one tap alone', at('flashcard', { fc: FC({ limit: 5000, day: DAY, tap: TAP }) }, { wallet: CARDS() }));
  /* The limit line is on the card's own face, at its bottom left (the card's badge above it where it has one), in either design; and the balance
   * on the card's screen counts to what the card holds after money goes on or off it. */
  add('flashcard, a locked card with a daily limit: its badge on the face, and nothing of the limit', at('flashcard', { fc: FC({ locked: true, limit: 5000, day: DAY }) }, { wallet: CARDS() }));
  add('flashcard, a card of the Foxy design with a limit on one tap on its face, and a daily one not said', at('flashcard', { fc: FC({ design: 'FX1', limit: 5000, day: DAY, tap: TAP }) }, { wallet: CARDS() }));
  add('flashcard, the balance counting up after money went on', at('flashcard', { fc: FC({ balance: 2000 }), fcRoll: { key: KEY_A, from: 0 }, fcRollT: 0.5 }, { wallet: CARDS() }));
  // the card's own log: its last tap in a line under the balance, and a tap the card has marked
  const LOG = { taps: 41, sats: 213400, refused: 0, tampers: 0, since: { taps: 2, sats: 15360, refused: 0, tampers: 0, at: 0 },
                last: [{ time: 4102358400, sats: 12288, pieces: 2, refused: 0, tamper: false }, { time: 4102354800, sats: 3072, pieces: 2, refused: 0, tamper: false }] };
  const LOG_MARKED = { taps: 42, sats: 213400, refused: 5, tampers: 1, since: { taps: 1, sats: 0, refused: 5, tampers: 1, at: 0 },
                       last: [{ time: 4102358460, sats: 0, pieces: 0, refused: 5, tamper: true }].concat(LOG.last) };
  add('flashcard, a card with its own log', at('flashcard', { fc: FC({ tap: TAP, log: LOG }) }, { wallet: CARDS() }));
  add('flashcard, a card whose log has a tap marked as a tamper', at('flashcard', { fc: FC({ tap: TAP, log: LOG_MARKED }) }, { wallet: CARDS() }));
  /* A card of software 1.15: its clock is Bitcoin block headers. One line under the limits says the block it reads its time from (the
   * eight digits after its zeros, and the time in it), or that it has been shown none; with a daily limit and no block yet its day has
   * no start, and the line under what is left says when it will. */
  const CLOCK = { hash: '00000000000000000001fa7ca83e1eb90d5a1865d8db9684f3f03ca64ccaec8a', short: '1fa7ca83', time: 4102358400 };
  const NO_CLOCK = { hash: '', short: '', time: 0 };
  const DAY_ON_TRUST = { limited: true, limit: 5000, spent: 800, left: 4200, turns: 0, now: 0, noTime: false, onTrust: true };
  add('flashcard, a card of software 1.15, the block its clock reads', at('flashcard', { fc: FC({ headers: true, clock: CLOCK }) }, { wallet: CARDS() }));
  add('flashcard, a card of software 1.15 with a limit on one tap and a daily one not said, the block its clock reads under them', at('flashcard', { fc: FC({ headers: true, clock: CLOCK, limit: 5000, day: DAY, tap: TAP }) }, { wallet: CARDS() }));
  add('flashcard, a card of software 1.15 that has been shown no block', at('flashcard', { fc: FC({ headers: true, clock: NO_CLOCK }) }, { wallet: CARDS() }));
  add('flashcard, a card of software 1.15 with a daily limit and no block yet: nothing said of its day', at('flashcard', { fc: FC({ headers: true, clock: NO_CLOCK, limit: 5000, day: DAY_ON_TRUST }) }, { wallet: CARDS() }));
  /* Software 1.17: RESET in the row under the card for the owner, the row drawn as the receive screen's (HISTORY is the round button at the top left), and under the title
   * the time the mint's word was had and the block the card's clock is at (its height where this phone has it, else its hash, else none). */
  const R17 = { resetKnown: true, headers: true, clock: CLOCK };
  add('flashcard, a card of software 1.17, with RESET CARD, its row and its block by height', at('flashcard', { fc: FC(R17) }, { wallet: CARDS({ headerHeightOf: () => 970809 }) }));
  add('flashcard, a card of software 1.17, its block by its hash', at('flashcard', { fc: FC(R17) }, { wallet: CARDS() }));
  add('flashcard, a card of software 1.17 shown no block', at('flashcard', { fc: FC({ resetKnown: true, headers: true, clock: NO_CLOCK }) }, { wallet: CARDS() }));
  add('flashcard, a card of software 1.17 on another phone: no RESET CARD', at('flashcard', { fc: FC({ resetKnown: true, headers: true, clock: CLOCK, ownedHere: false }) }, { wallet: CARDS() }));
  add('flashcard, a locked card of software 1.17: RESET CARD is there', at('flashcard', { fc: FC({ resetKnown: true, headers: true, clock: CLOCK, ownedHere: false, locked: true }) }, { wallet: CARDS() }));
  add('flashcard, a card with no PIN, its limit line says so', at('flashcard', { fc: FC({ resetKnown: true, headers: true, clock: CLOCK, pin: 'none', pinSet: false, noPinKnown: true,
    limit: 5000, day: DAY, noPin: { known: true, set: false, limit: 0, spent: 0, left: 0, turns: 0, now: 0 } }) }, { wallet: CARDS() }));
  add('flashcard, a card of the beaker design EL1 with no PIN, its lines on the face', at('flashcard', { fc: FC({ design: 'EL1',  resetKnown: true, headers: true, clock: CLOCK, pin: 'none', pinSet: false, noPinKnown: true,
    limit: 5000, day: DAY, noPin: { known: true, set: false, limit: 0, spent: 0, left: 0, turns: 0, now: 0 } }) }, { wallet: CARDS() }));
  add('flashcard, a card of 1.17 that names its design FL1, not yet set up', at('flashcard', { fc: FC({ resetKnown: true, design: 'FL1', balance: 0, count: 0, room: 64, pin: 'none', hasRecord: false, setUp: false, pinSet: false, mint: '', recoverable: false, mine: false, first: 0, last: 0, check: 'none' }) }, { wallet: CARDS() }));
  // the change this card made for itself (software 1.12) that no till has handed back, as its owner's read left it: a line for each state it is in
  const OWES = (parts) => ({ sats: parts.reduce((n, p) => n + p.sats, 0), parts });
  add('flashcard, change a till never handed over, fetched and put on', at('flashcard', { fc: FC({ owes: OWES([{ state: 'put', sats: 280, count: 3 }]) }) }, { wallet: CARDS() }));
  add('flashcard, change the till has not made yet', at('flashcard', { fc: FC({ owes: OWES([{ state: 'unmade', sats: 280, count: 3 }]) }) }, { wallet: CARDS() }));
  add('flashcard, change owed in two states, under the limits', at('flashcard', { fc: FC({ limit: 5000, day: DAY, tap: TAP, owes: OWES([{ state: 'put', sats: 280, count: 3 }, { state: 'unmade', sats: 112, count: 2 }]) }) }, { wallet: CARDS() }));
  // a card whose software reported two units, which no card's does yet: SWAP joins RESET, CHANGE PIN and LIMITS
  add('flashcard, a card holding two balances, with SWAP', at('flashcard', { fc: FC(Object.assign({ units: ['sat', 'usd'] }, R17)) }, { wallet: CARDS() }));
  // a card at another mint than this phone's: headed by the card's own mint
  add('flashcard, a card at another mint than this phone\u2019s', at('flashcard', { fc: FC({ mint: 'https://forge.example/Bitcoin' }) }, { wallet: CARDS() }));
  add('flashcard, a new card', at('flashcard', { fc: FC({ balance: 0, count: 0, room: 64, pin: 'none', hasRecord: false, setUp: false, pinSet: false, mint: '', recoverable: false, mine: false, first: 0, last: 0, check: 'none' }) }, { wallet: CARDS() }));
  /* Software 1.16: a card with no PIN has ADD PIN where a card with one has CHANGE PIN; a card with a PIN may have a limit for paying without
   * it, on the card's face as the one limit there is, and under it with what is left of it today, beside the other limits. */
  const NOPIN = { known: true, set: true, limit: 1000, spent: 300, left: 700, turns: 4102444800, now: 4102358400 };
  add('flashcard, a card with no PIN, with ADD PIN', at('flashcard', { fc: FC({ pin: 'none', pinSet: false, noPinKnown: true, noPin: { known: true, set: false, limit: 0, spent: 0, left: 0, turns: 0, now: 0 } }) }, { wallet: CARDS() }));
  add('flashcard, a card with a PIN and a limit for paying without it', at('flashcard', { fc: FC({ noPinKnown: true, noPin: NOPIN }) }, { wallet: CARDS() }));
  add('flashcard, a card with a PIN and a limit for paying without it, beside the limit on one tap (and a daily limit, not said)',
    at('flashcard', { fc: FC({ noPinKnown: true, noPin: NOPIN, limit: 5000, day: DAY, tap: TAP }) }, { wallet: CARDS() }));
  add('flashcard, a card with a PIN and no limit for paying without it', at('flashcard', { fc: FC({ noPinKnown: true, noPin: Object.assign({}, NOPIN, { set: false, limit: 0, spent: 0, left: 0, turns: 0 }) }) }, { wallet: CARDS() }));
  add('flashcard, a blocked card, on its owner\u2019s phone, with UNBLOCK', at('flashcard', { fc: FC({ pin: 'blocked' }) }, { wallet: CARDS() }));
  add('flashcard, a blocked card, on another phone', at('flashcard', { fc: FC({ pin: 'blocked', ownedHere: false, owner: true }) }, { wallet: CARDS() }));
  /* Software 1.21 and 1.22: the owner's card (no RESTORE in its menu: that is home's); and the card of a holder with no phone, read on any
   * Foxy, with its balance and VIEW AS
   * GUEST and TIE OWNERSHIP TO THIS PHONE, and the same card after a guest's view (its log, and its limit on one tap read under the PIN). */
  add('flashcard, a card of software 1.21 of this phone\u2019s', at('flashcard', { fc: FC({ pinFirst: true, resetKnown: true, noPinKnown: true, noPin: NOPIN }) }, { wallet: CARDS() }));
  const GUEST = { owner: false, ownedHere: false, mine: false, recoverable: false, guests: true, pinFirst: true, noPinKnown: true, noPin: NOPIN, first: 0, last: 0 };
  add('flashcard, a holder\u2019s card with no owner, with VIEW AS GUEST and TIE OWNERSHIP TO THIS PHONE', at('flashcard', { fc: FC(GUEST) }, { wallet: CARDS() }));
  add('flashcard, a holder\u2019s card after a guest\u2019s view', at('flashcard', { fc: FC(Object.assign({}, GUEST, { guestRead: true, tap: { known: true, limited: true, limit: 2000, spent: 0, left: null, turns: 0, noTime: false, paced: true } })) }, { wallet: CARDS() }));
  add('flashcard, a new card: welcome, SET UP CARD and CANCEL', at('flashcard', { fc: FC({ setUp: false, hasRecord: false, pin: 'none', pinSet: false, owner: false, ownedHere: false, balance: 0, count: 0, pinFirst: true, guests: true }) }, { wallet: CARDS() }));
  add('flashcard, a cash card the mint says is spent', at('flashcard', { fc: FC({ recoverable: false, mine: false, first: 0, last: 0, check: { spent: 1024 } }) }, { wallet: CARDS() }));
  add('flashcard, somebody else\u2019s card, past its date, no connection', at('flashcard', { fc: FC({ mine: false, first: 1700000000, last: 1700000000, check: 'off', locked: true }) }, { wallet: CARDS() }));
  add('home, working offline', at('home', { series: SERIES, range: '1D' }, { wallet: OFFLINE }));
  add('home, a secure connection', at('home', { series: SERIES, range: '1D' }, { wallet: ONLINE }));
  /* A phone that opens with no route, and draws the line it kept the last time it had one: a day of rows through the real chart
   * code, marked as kept, with the rider's panel, the offline banner and a price that says how old it is. The stand-in wallet is
   * given the price three hours old, which is what puts that age under the figure. */
  const KEPT_ROWS = Array.from({ length: 288 }, (_, i) => ({ t: 1700000000 + i * 300, c: Math.round(80000 + 900 * Math.sin(i / 20) + i * 5) }));
  const KEPT_LINE = Object.assign(logic.buildChart(KEPT_ROWS, 'last 24 hours'), { kept: true, at: 1700086400000 });
  add('home, working offline, a kept line and a stale price', at('home', { series: { '1D': KEPT_LINE }, range: '1D' },
    { wallet: Object.assign({}, OFFLINE, { _rate: 64000, _rateAt: Date.now() - 3 * 3600 * 1000 }) }));
  add('sendhow, working offline', at('sendHow', { flow: 'send' }, { wallet: OFFLINE }));
  add('sendhow, with a connection', at('sendHow', { flow: 'send' }, { wallet: ONLINE }));
  /* The mint list with no route: only the mints whose keysets this phone already
   * has can be connected to, so the rest are greyed and say why. The one screen
   * that could not be used offline at all before this. */
  add('switchMint, working offline, one mint on file', at('switchMint', {},
    { wallet: Object.assign({}, OFFLINE, { mintCached: (u) => String(u).indexOf('minibits') >= 0 }) }));
  /* The receive screen with no route: CASHU is the only rail there is, the
   * network pill cannot be tapped, and the price says how old it is. */
  add('confirm, working offline, cashu only', at('confirm',
    { flow: 'receive', amount: '2100', unit: 'SATS', asset: 'BITCOIN', network: 'LIGHTNING',
      recvRail: 'CASHU', invoice: 'lnbc2100n1stub' }, { wallet: OFFLINE }));
  /* And holding past half of what it takes before it settles, then at all of it (26j-till-caps.js): the notice under the
   * code, in amber, the second one firm. */
  add('confirm, working offline, holding half the cap', at('confirm',
    { flow: 'receive', amount: '2100', unit: 'SATS', asset: 'BITCOIN', network: 'LIGHTNING',
      recvRail: 'CASHU', invoice: 'lnbc2100n1stub' },
    { wallet: Object.assign({}, OFFLINE, { tillNotice: () => ({ level: 'prompt', heldSats: 211000, heldCents: 16240 }) }) }));
  add('confirm, working offline, holding all the cap', at('confirm',
    { flow: 'receive', amount: '2100', unit: 'SATS', asset: 'BITCOIN', network: 'LIGHTNING',
      recvRail: 'CASHU', invoice: 'lnbc2100n1stub' },
    { wallet: Object.assign({}, OFFLINE, { tillNotice: () => ({ level: 'full', heldSats: 390000, heldCents: 30010 }) }) }));
  add('sendtype, working offline', at('sendType', { flow: 'send' }, { wallet: OFFLINE }));
  /* The two decisions that used to be cards. Both are a person weighing
   * figures, which is what the confirmation shell is for, and the crossing one
   * IS the confirmation — its button is the last thing there is to press. */
  add('priceconfirm, their bitcoin price', at('priceConfirm',
    { priceQ: { sats: 2876, usd: 242, theirRate: 84123, differsPct: 0.6,
                myRateAgeMs: 2 * 3600 * 1000 } },
    { wallet: Object.assign({}, OFFLINE, { _rate: 83621, _rateAt: Date.now() - 2 * 3600 * 1000 }) }));
  add('crossconfirm, they use another mint', at('crossConfirm',
    { crossQ: { net: 60, fee: 10, them: 'Minibits', mine: 'Macadamia' } }));
  /* Asking to be paid with no route is in dollars and only in dollars: this
   * phone's price may be hours old, so it names the amount and leaves the
   * conversion to the phone that has a current one. No sat line under the
   * figure, no swap control beside it, and the age said plainly. */
  add('amount, receive in dollars, working offline', at('amount',
    { flow: 'receive', amount: '25', unit: 'USD' },
    { wallet: Object.assign({}, OFFLINE, { _rate: 84746, _rateAt: Date.now() - 2 * 3600 * 1000 }) }));
  /* The same screen reached in sats: the keypad is put into dollars and the
   * figure is converted, not relabelled — 25,000 sats is $16.00, and calling
   * it $25,000 would be eighty thousand times the money. */
  add('amount, receive in sats, working offline', at('amount',
    { flow: 'receive', amount: '25000', unit: 'SATS' }, { wallet: OFFLINE }));
  add('home, the Tor warning', at('home', {}, {
    before: (a, w) => { w.FoxyGate = { warning: () => ({ text: 'Reconnecting to Tor', colour: '#8C1D1D' }), rearm() {} }; },
    after: (a, w) => { delete w.FoxyGate; },
  }));
  add('home, light theme, orange accent', at('home', { theme: 'light', accent: 'orange' }));
  add('home, with the keyboard up', at('home', { kbInset: 300 }));
  add('home, a toast', at('home', { toastMsg: 'Invoice Copied' }));
  add('home, an amber toast', at('home', { toastMsg: 'Could not copy', toastAmber: true }));
  // amount
  add('amount, receive, dollars', at('amount', { flow: 'receive', amount: '25', unit: 'USD' }));
  add('amount, receive, empty', at('amount', { flow: 'receive', amount: '', unit: 'USD' }));
  add('amount, send, sats', at('amount', { flow: 'send', amount: '1500', unit: 'SATS', recipient: 'bob@example.com', recipientKind: 'email' }));
  add('amount, send, more than the balance', at('amount', { flow: 'send', amount: '999999', unit: 'USD', payFrom: 'BITCOIN' }));
  add('amount, send, an invoice', at('amount', { flow: 'send', amount: '', unit: 'USD', recipient: 'lnbc2100n1stub', recipientKind: 'invoice' }));
  add('amount, make an ecash token', at('amount', { flow: 'send', tokenMode: true, amount: '100', unit: 'SATS', recipient: '', makeBusy: true }));
  for (const flow of ['deposit', 'cardAdd', 'cardWd', 'withdraw']) add('amount, ' + flow, at('amount', { flow, amount: '3', unit: 'USD' }));
  add('amount, no price', at('amount', { flow: 'receive', amount: '25', unit: 'USD', livePrice: null }));
  add('amount, satUsd set', at('amount', { flow: 'receive', amount: '2500', unit: 'SATS', satUsd: 0.0007 }));
  // receive
  add('confirm, an invoice and a note', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '2100', unit: 'SATS', asset: 'BITCOIN', network: 'LIGHTNING', note: 'pizza' }));
  add('confirm, a payer tapped, the code up', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '2100', unit: 'SATS', asset: 'BITCOIN', network: 'LIGHTNING', tapShownCode: '4821' }));
  // TAP pressed and nobody there yet: the orange card over the code
  add('confirm, on the air, tap here', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '2100', unit: 'SATS', asset: 'BITCOIN', network: 'LIGHTNING', tapArmed: true }));
  add('confirm, on the air, a payer connecting', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '2100', unit: 'SATS', asset: 'BITCOIN', network: 'LIGHTNING', tapArmed: true, tapRecvStage: 'connecting' }));
  add('confirm, paid by Cashu', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '2100', unit: 'SATS', asset: 'BITCOIN', network: 'LIGHTNING', recvRail: 'CASHU' }));
  add('confirm, any amount, no invoice yet', at('confirm', { flow: 'receive', amount: '', unit: 'USD' }));
  add('confirm, dollars', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '1.34', unit: 'USD', asset: 'DOLLARS' }));
  /* Tips at the till (26p-till-tips.js): the till's receive with its tip buttons, none picked and $2 picked; who the tips go to (the
   * SWITCH MINT list of Ecash ID contacts), a group's shares short of 100% and at it; and CASHIER CODES, two live and two under PAST.
   * Fixed times, so the expiry words do not move. */
  const TIP_TILL = { role: 'keeper', since: 0, unit: 'sat', main: 'sat', mint: MINT, mints: [MINT],
    tips: { on: true, to: 'one', ids: [{ id: '02' + '1'.repeat(64), nostr: '1'.repeat(64), name: 'Ana', pct: 100 }] } };
  add('confirm, the till with tips', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '10', unit: 'USD', till: TIP_TILL }));
  add('confirm, the till with a $2 tip on it', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '12', unit: 'USD', till: TIP_TILL,
    tillTip: { cents: 200, num: 200, den: 1200, base: '10', pick: 200 } }));
  add('confirm, the till with a tip typed', at('confirm', { flow: 'receive', invoice: 'lnbc2100n1stub', amount: '13.50', unit: 'USD', till: TIP_TILL,
    tillTip: { cents: 350, num: 350, den: 1350, base: '10', pick: 'other' } }));
  add('SET AMOUNT, the till’s tip', at('amount', { flow: 'tillTip', unit: 'USD', amount: '3.50', till: TIP_TILL, stack: ['amount', 'confirm'] }));
  const CID_CONTACTS = () => [
    { handle: 'foxyid1a', name: 'Ana', at: 1, cid: { id: '02' + '1'.repeat(64), nostr: '1'.repeat(64) } },
    { handle: 'foxyid1b', name: 'Ben', at: 2, cid: { id: '02' + '2'.repeat(64), nostr: '2'.repeat(64) } },
  ];
  add('switchMint, who the tips go to', at('switchMint', { tillList: 'person', tillPersonFor: 'one' }, { wallet: { cashuIdContacts: CID_CONTACTS } }));
  add('switchMint, who the tips go to, no contacts yet', at('switchMint', { tillList: 'person', tillPersonFor: 'one' }, { wallet: { cashuIdContacts: () => [] } }));
  const GROUP = (b) => [{ id: '02' + '1'.repeat(64), nostr: '1'.repeat(64), name: 'Ana', pct: 60 }, { id: '02' + '2'.repeat(64), nostr: '2'.repeat(64), name: 'Ben', pct: b }];
  add('switchMint, a group of tips short of 100%', at('switchMint', { tillList: 'group', tillGroup: GROUP(0) }));
  add('switchMint, a group of tips at 100%', at('switchMint', { tillList: 'group', tillGroup: GROUP(40) }));
  const CODES = { live: [
      { id: 'a1', label: 'Front', unit: 'sat', main: 'sat', mints: [MINT], tips: { on: false, to: 'self', names: [] }, made: 1792900000000, exp: 1793159200, endedAt: 0, how: 'expired', until: 1793159200000, text: 'https://getfoxy.io/till#AAAA' },
      { id: 'a2', label: 'Patio', unit: 'both', main: 'usd', mints: [MINT, 'https://home.example.com'], tips: { on: true, to: 'group', names: ['Ana', 'Ben'] }, made: 1792900100000, exp: 1793159300, endedAt: 0, how: 'expired', until: 1793159300000, text: 'https://getfoxy.io/till#BBBB' }],
    past: [
      { id: 'a3', label: 'Bar', unit: 'usd', main: 'usd', mints: [MINT], tips: { on: true, to: 'one', names: ['Ana'] }, made: 1792700000000, exp: 1792959200, endedAt: 1792800000000, how: 'ended', until: 1792800000000, text: '' },
      { id: 'a4', label: '', unit: 'sat', main: 'sat', mints: [MINT], tips: { on: true, to: 'self', names: [] }, made: 1792400000000, exp: 1792659200, endedAt: 0, how: 'expired', until: 1792659200000, text: '' }] };
  add('switchMint, CASHIER CODES, two live and two past', at('switchMint', { tillList: 'codes', till: TIP_TILL }, { wallet: { tillPassList: () => CODES } }));
  add('switchMint, CASHIER CODES, none', at('switchMint', { tillList: 'codes', till: TIP_TILL }, { wallet: { tillPassList: () => ({ live: [], past: [] }) } }));
  add('confirm, no wallet', { state: { screen: 'confirm', stack: [], invoice: 'lnbc2100n1stub', amount: '21', unit: 'SATS' } });
  add('paid, received, live', at('paid', { amount: '2100', unit: 'SATS', asset: 'BITCOIN', recv: { live: 'in' }, recvResolved: true }));
  add('paid, received, cash', at('paid', { amount: '2100', unit: 'SATS', asset: 'DOLLARS', recv: { live: 'gone' } }));
  /* The bulk RECEIVED: three payments in one opening of Foxy, each row with its own time, mint, and name or note
   * (15-paid-wake-keyboard.js `paidBulk`). The times are today's and yesterday's at fixed hours, built from the clock the
   * view is drawn by, so the rows say "2:14 PM", "1:10 PM" and "Yesterday 9:03 AM" in any year. */
  const BULK_T = new Date(); BULK_T.setHours(14, 14, 0, 0);
  const BULK_E = new Date(BULK_T.getTime()); BULK_E.setHours(13, 10, 0, 0);
  const BULK_Y = new Date(BULK_T.getTime() - 86400000); BULK_Y.setHours(9, 3, 0, 0);
  add('paid, three received at once', at('paid', { amount: '2100', unit: 'SATS', asset: 'BITCOIN', recv: { live: 'in' }, recvResolved: true,
    paidUnit: 'sat', paidAmount: 2100, paidHash: 'b1', paidBulk: [
      { hash: 'b3', unit: 'usd', amount: 592, atMs: BULK_T.getTime(), mint: 'NOW AT Minibits', who: 'for lunch' },
      { hash: 'b2', unit: 'sat', amount: 1000, atMs: BULK_E.getTime(), mint: 'Forge', who: '' },
      { hash: 'b1', unit: 'sat', amount: 2100, atMs: BULK_Y.getTime(), mint: 'Forge', who: 'From Alice' }] }));
  add('paid, sent with a fee', at('paid', { amount: '2100', unit: 'SATS', payOut: true, recipient: 'lnbc2100n1stub', recipientKind: 'invoice', flow: 'send', recv: { live: 'out' } }, {
    before: (a) => { a._lastFee = 12; },
  }));
  add('paid, sent to an address', at('paid', { amount: '500', unit: 'SATS', payOut: true, paidTo: 'alice@example.com', recv: { live: 'in' } }));
  // send
  add('sendHow, camera on', at('sendHow', { flow: 'send', camOk: true }));
  add('sendType, an address being typed', at('sendType', { flow: 'send', emailDraft: 'someone@' }));
  add('sendType, a valid address, keyboard up', at('sendType', { flow: 'send', emailDraft: 'someone@example.com', kbInset: 320 }));
  add('sendScan, camera on', at('sendScan', { flow: 'send', camOk: true }));
  add('sendDone, sending', at('sendDone', { flow: 'send', sendPhase: 'in', amount: '2100', unit: 'SATS', recipient: 'alice@example.com', recipientKind: 'email' }));
  add('sendDone, on-chain', at('sendDone', { flow: 'send', sendPhase: 'onchain', etaLeft: 421, amount: '2100', unit: 'SATS', recipient: 'bc1qexampleaddressxyz', recipientKind: 'address' }));
  add('sendDone, done with a fee', at('sendDone', { flow: 'send', sendPhase: 'done', amount: '2100', unit: 'SATS', recipient: 'lnbc2100n1stub', recipientKind: 'invoice' }, {
    before: (a) => { a._lastFee = 7; },
  }));
  add('sendDone, settled, leaving', at('sendDone', { flow: 'send', sendPhase: 'settled', sendExit: true, amount: '50', unit: 'USD' }));
  add('sendDone, receive pending', at('sendDone', { recvPending: true, sendPhase: 'in', amount: '100', unit: 'SATS' }));
  add('tokenOut, a token with a fee', at('tokenOut', { tokenOut: 'cashuBtoken', tokenOutSats: 2100, tokenOutFee: 2, tokenCopied: true }));
  add('tokenOut, from the last token', at('tokenOut', {}));
  add('tokenOut, paying someone at this mint', at('tokenOut', { tokenOut: 'cashuBtoken', tokenOutSats: 2100, tokenForPayee: true }));
  add('reqOffer, a payment request', at('reqOffer', { req: { sats: 500, mints: ['https://mint.example.com'], transports: ['nostr', 'post'] } }));
  add('reqOffer, in person (no transport)', at('reqOffer', { req: { sats: 100, mints: ['https://mint.minibits.cash/Bitcoin'], transports: [] } }));
  add('reqOffer, busy, no details', at('reqOffer', { req: { sats: 0, mints: [], transports: [] }, reqBusy: true }));
  // confirmation shells
  add('sendConfirm, lightning address, a quoted fee, a note', at('sendConfirm', { flow: 'send', amount: '20', unit: 'USD', recipient: 'alice@example.com', recipientKind: 'email', payFrom: 'BITCOIN', quotedFee: 12, note: 'rent' }));
  add('sendConfirm, an invoice, quoting', at('sendConfirm', { flow: 'send', amount: '', unit: 'SATS', recipient: 'lnbc2100n1stub', recipientKind: 'invoice', quotingFee: true }));
  /* The confirmation held (CHECKING, with the FEE row saying the same) for a
   * connection that is on its way: working offline while Tor is at work, which
   * is where Foxy opens and where it comes back from the background. The wallet
   * stand-in says so the way the real one does, in `routeComing` and in the
   * privacy record the home banner is drawn from. */
  const COMING = Object.assign({}, OFFLINE, { routeComing: () => true, lookupLnurl: () => new Promise(() => {}),
    privacy: () => ({ tor: 'connecting', progress: 40, everUp: true, unprotected: false, offline: true, network: 'wifi',
                      orbot: 'none', vpn: false, orbotKey: false }) });
  add('sendConfirm, an invoice, the connection on its way', at('sendConfirm',
    { flow: 'send', amount: '2100', unit: 'SATS', recipient: 'lnbc2100n1stub', recipientKind: 'invoice', payFrom: 'BITCOIN' }, { wallet: COMING }));
  add('sendConfirm, a lightning address, the connection on its way', at('sendConfirm',
    { flow: 'send', amount: '2100', unit: 'SATS', recipient: 'alice@example.com', recipientKind: 'email', payFrom: 'BITCOIN' }, { wallet: COMING }));
  add('reqOffer, a payment request, the connection on its way', at('reqOffer',
    { req: { sats: 500, mints: ['https://mint.example.com'], transports: ['nostr', 'post'], delivery: { kind: 'nostr', target: 'npub1stub' } } }, { wallet: COMING }));
  add('sendConfirm, a lightning address, quoted, SEND with its fee', at('sendConfirm',
    { flow: 'send', amount: '2100', unit: 'SATS', recipient: 'alice@example.com', recipientKind: 'email', payFrom: 'BITCOIN',
      balSats: 250000, quotedFee: 12, quotedAmt: 2100 },
    { wallet: { lookupLnurl: () => new Promise(() => {}), payNeed: () => ({ ok: true, need: 2112, have: 250000, fee: 12, why: '' }) },
      before: (a) => { a._quotedFor = 'alice@example.com|2100'; } }));
  // a payout on chain, its quote in and the balance covering it: SEND, with the speed it was quoted at
  const OC_PLAN = (more) => ({ id: 'oc-melt-1', address: 'bc1qexampleaddressxyz0123456789abcdef', sats: 50000, expiry: null,
    options: [{ index: 0, fee: 500, blocks: 1 }].concat(more || []) });
  const OC = { ocSats: 50000, ocTo: 'bc1qexampleaddressxyz0123456789abcdef', ocFee: 0, ocErr: '', balSats: 250000 };
  add('ocConfirm, a quote that fits', at('ocConfirm', Object.assign({ ocPlan: OC_PLAN() }, OC),
    { wallet: { onchainNeed: () => ({ ok: true, need: 50500, have: 250000, fee: 500, why: '' }) } }));
  add('depConfirm, by card', at('depConfirm', { flow: 'deposit', amount: '10', unit: 'USD', depositVia: 'DEBIT / CREDIT CARD' }));
  /* The quote in, the balance not covering the payment and its fee: the
   * button reads NOT ENOUGH and does nothing, with the wallet's sentence under
   * the rows. The invoice fits the balance; its fee reserve and the mint's own
   * fee do not. After the others, and before a screen of another kind: the
   * button is the orange of a refusal, and a confirmation after it in the same
   * run would be drawn on the button this one leaves behind (a style set again
   * as a shorthand clears the shine set beside it), not as it is drawn fresh. */
  add('sendConfirm, a quote the balance cannot cover', at('sendConfirm',
    { flow: 'send', amount: '2100', unit: 'SATS', recipient: 'lnbc2100n1stub', recipientKind: 'invoice', payFrom: 'BITCOIN',
      balSats: 2105, quotedFee: 12, quotedAmt: 2100 },
    { wallet: { payNeed: () => ({ ok: false, need: 2113, have: 2105, fee: 13,
        why: 'Your balance isn\'t enough to cover the payment and its fee: this needs 2113 sats and you hold 2105.' }) },
      before: (a) => { a._quotedFor = 'lnbc2100n1stub'; } }));
  /* The same on chain, and for a payment request: the quote or the request judged by the wallet's own sum, the button held at NOT
   * ENOUGH with its sentence, and (on chain, where the mint offers a slower speed that costs less) CHANGE THE SPEED to choose it. */
  add('ocConfirm, a quote the balance cannot cover', at('ocConfirm', Object.assign({ ocPlan: OC_PLAN() }, OC, { balSats: 50504 }),
    { wallet: { onchainNeed: () => ({ ok: false, need: 50505, have: 50504, fee: 505,
        why: 'Your balance isn\'t enough to cover the payment and its fee: this needs 50505 sats and you hold 50504.' }) } }));
  add('ocConfirm, a quote the balance cannot cover, with a slower speed to choose', at('ocConfirm',
    Object.assign({ ocPlan: OC_PLAN([{ index: 2, fee: 100, blocks: 6 }]) }, OC, { balSats: 50200 }),
    { wallet: { onchainNeed: () => ({ ok: false, need: 50500, have: 50200, fee: 500,
        why: 'Your balance isn\'t enough to cover the payment and its fee: this needs 50500 sats and you hold 50200.' }) } }));
  add('reqOffer, a payment request the balance cannot cover with the mint\'s fee', at('reqOffer',
    { req: { id: 'req-short', sats: 500, mints: ['https://mint.minibits.cash/Bitcoin'], transports: [], viaTap: true }, tapCode: '4821', balSats: 505 },
    { wallet: { sendShortfall: () => ({ need: 511, fee: 11, have: 505, short: true,
        why: 'Your balance isn\'t enough to cover the payment and its fee: this needs 511 sats and you hold 505.' }) } }));
  for (const kind of ['sendFail', 'mintRefused', 'netLost', 'lnNoRoute', 'badAddress']) {
    add('blocked screen ' + kind, at(kind, { flow: 'send', amount: '20', unit: 'USD' }));
  }
  // history and detail
  add('history, every kind of entry', at('history', { history: [{ label: 'TODAY', items: [TX_IN, TX_OUT] }, { label: 'EARLIER', items: [TX_USD, TX_CASH, TX_SPLIT] }] }));
  add('history, done, pending and failed', at('history', { history: [{ label: 'EARLIER', items: [TX_IN, TX_SENT, TX_OUT, TX_FAILED] }] }));
  add('history, a sent token not yet redeemed', at('history', { history: [{ label: 'TODAY', items: [Object.assign({}, TX_SENT, { pending: true })] }] }));
  /* Taken on trust while both phones were offline: the one pending row in Foxy
   * that somebody else can still take away, so it does not look like the rest. */
  add('history, a payment at risk beside an ordinary pending one', at('history', {
    history: [{ label: 'TODAY', items: [TX_AT_RISK, Object.assign({}, TX_OUT, { pending: true })] }] },
    { wallet: Object.assign({}, OFFLINE, { trustedWaiting: () => [{ id: 'r1', sats: 4900, at: 1 }] }) }));
  add('txDetail, a payment at risk', at('txDetail', { tx: TX_AT_RISK }));
  // a payment to the ID at a mint this phone does not use, too small to bring home yet: a row in HISTORY, nothing asked
  add('history, an Ecash ID payment waiting at another mint', at('history', { history: [{ label: 'TODAY', items: [
    { name: 'From Carol', party: 'From Carol', dir: 'in', time: '10:40', sats: 5, fee: 0, rail: 'Ecash ID', hash: 'cid-waiting-cid:k1',
      pending: true, cidWait: true, cidKey: 'cid:k1', cidLine: 'At home.example.com \u00b7 tap to decide', note: '', token: '', mint: 'https://home.example.com' }, TX_IN] }] }));
  // one Ecash ID's own HISTORY (26o-cashu-id.js `cidHistoryVals`): its name at the top, how many came and what they come to,
  // ALL PAYMENTS, and the row that shows its code again
  add('history, one Ecash ID\'s payments', at('history', { stack: ['home'], histCid: 7, histCidRows: [{ label: 'TODAY', items: [
    Object.assign({}, TX_IN, { name: 'From Bob', party: 'From Bob', note: '', hash: 'cid-a7', rate: 60000 }),
    { name: 'From Bob, brought home', party: 'From Bob, brought home', dir: 'in', time: '09:12', sats: 0, unit: 'usd', amount: 150, fee: 0, hash: 'cid-b7', note: '', token: '', mint: 'https://home.example.com' }] }] },
  { wallet: { cashuIdList: () => [{ index: 7, name: 'Ecash ID 7', named: false, created: Date.UTC(2026, 10, 7, 9, 0), paid: 1, shown: 0, from: '' }],
    cashuIdReceived: () => ({ 7: [{ dir: 'in', settled: true, cid: 'in', cidIx: 7, sats: 2100, rate: 60000 }, { dir: 'in', settled: true, cid: 'in', cidIx: 7, unit: 'usd', amount: 150, sats: 0 }] }) } }));
  // a card's payment taken offline: in the list, its detail, and the amber ring on home while it waits
  add('history, a card payment taken offline, waiting for the mint', at('history', {
    history: [{ label: 'TODAY', items: [TX_CARD_KEPT, TX_IN] }] }, { wallet: { cardKeptWaiting: () => [{ id: 'card-kept', sats: 592, date: 4102444800, state: 'kept', at: 1 }] } }));
  add('txDetail, a card payment taken offline, waiting for the mint', at('txDetail', { tx: TX_CARD_KEPT }));
  add('txDetail, a card payment taken offline that did not settle', at('txDetail', { tx: Object.assign({}, TX_CARD_KEPT,
    { cardWaits: false, cardKept: 'retired', failed: true, memo: 'card, offline \u2014 not settled' }) }));
  add('home, a card payment waiting for the mint: the ring amber', at('home', { series: SERIES, range: '1D' },
    { wallet: Object.assign({}, OFFLINE, { cardKeptWaiting: () => [{ id: 'card-kept', sats: 592, date: 4102444800, state: 'kept', at: 1 }] }) }));
  /* An over-payment and its change are one transaction: the list shows the net,
   * and this is where the arithmetic is kept. */
  add('txDetail, paid with change back', at('txDetail', { tx: {
    name: 'Paid in person', dir: 'out', time: '14:39', sats: 2, fee: 0, rail: 'CASHU',
    hash: 'request-chg', grossSats: 4, changeSats: 2, changeState: 'came back' } }));
  add('txDetail, received with change given', at('txDetail', { tx: {
    name: 'Paid in person', dir: 'in', time: '14:39', sats: 2, fee: 0, rail: 'CASHU',
    hash: 'req-chg', grossSats: 4, changeSats: 2, changeState: '' } }));
  add('txDetail, the change never came', at('txDetail', { tx: {
    name: 'Paid in person', dir: 'out', time: '14:39', sats: 4, fee: 0, rail: 'CASHU',
    hash: 'request-chg2', grossSats: 4, changeSats: 2, changeState: 'never came' } }));
  add('home, a payment at risk is still out there', at('home', { series: SERIES, range: '1D' },
    { wallet: Object.assign({}, OFFLINE, { trustedWaiting: () => [{ id: 'r1', sats: 4900, at: 1 }] }) }));
  add('history, outgoing only', at('history', { histFilter: 'out', history: [{ label: 'TODAY', items: [TX_IN, TX_OUT] }] }));
  add('history, incoming, none match', at('history', { histFilter: 'in', history: [{ label: 'TODAY', items: [TX_OUT] }] }));
  add('history, a fresh wallet', at('history', { fresh: true }));
  add('txDetail, received, a note, a token, an audit record', at('txDetail', { tx: TX_IN, txAuditCopied: true, txTokenCopied: true }));
  add('txDetail, sent, pending, a fee', at('txDetail', { tx: TX_OUT, txReclaiming: true }));
  /* What can be shown to somebody else about a payment: the preimage of a
   * Lightning send, the payment hash of a Lightning receive, and for ecash
   * locked to the phone that asked, the signature it was spent with. */
  add('txDetail, a Lightning send with its proof of payment', at('txDetail', { tx: Object.assign({}, TX_OUT, { pending: false, preimage: '0f'.repeat(32) }) }));
  add('txDetail, a Lightning receive with its payment hash', at('txDetail', { tx: { name: 'Lightning', dir: 'in', time: '09:12', sats: 1500, fee: 0, rail: 'LIGHTNING', hash: 'hash-in-ln', payHash: 'a1'.repeat(32) } }));
  add('txDetail, a locked payment with its receipt', at('txDetail', { tx: { name: 'Paid in person', dir: 'out', time: '14:39', sats: 21, fee: 0, rail: 'CASHU', hash: 'hash-receipt' } }));
  add('txDetail, a payment older than the last hundred, as a receipt', at('txDetail', { tx: { name: 'ecash', dir: 'out', time: 'Aug 2', sats: 500, fee: 0, rail: 'CASHU', hash: 'hash-slim' } }));
  add('txDetail, another unit', at('txDetail', { tx: TX_USD }));
  add('txDetail, cash', at('txDetail', { tx: TX_CASH }));
  add('txDetail, an ecash receive', at('txDetail', { tx: { dir: 'in', sats: 21, hash: 'token-1789157866360', memo: 'ecash' } }));
  // contacts
  add('contacts, a list', at('contacts', { contacts: CONTACTS }));
  add('contacts, searching, a match', at('contacts', { contacts: CONTACTS, ctSearch: true, ctQuery: 'ali' }));
  add('contacts, searching, a handle nobody saved', at('contacts', { contacts: CONTACTS, ctSearch: true, ctQuery: 'nobody@example.com' }));
  add('contacts, searching, no match', at('contacts', { contacts: CONTACTS, ctSearch: true, ctQuery: 'qqq' }));
  add('contacts, a fresh wallet, not live', at('contacts', { walletLive: false, fresh: true, contacts: [] }));
  // mints and restore
  add('switchMint, one connecting, one not answering', at('switchMint', { mintBusy: OTHER }));
  add('switchMint, no wallet', { state: { screen: 'switchMint', stack: [] } });
  add('newMint, a quote with a fee range', at('newMint', { nmInfo: { sats: 5000, amount: 5000, unit: 'sat', mint: 'https://new.example.com' }, nmPlan: { feeMin: 2, feeMax: 10, net: 4990 } }));
  add('newMint, one fee, redeeming', at('newMint', { nmInfo: { sats: 5000, amount: 5000, unit: 'sat', mint: 'https://new.example.com' }, nmPlan: { feeMin: 4, feeMax: 4, net: 4996 }, nmBusy: true, nmStage: 'Swapping…' }));
  add('newMint, an error', at('newMint', { nmInfo: { sats: 5000, amount: 5000, unit: 'sat', mint: 'https://new.example.com' }, nmErr: 'The mint did not answer.' }));
  add('newMint, waiting for the fee', at('newMint', { nmInfo: { sats: 5000, amount: 5000, unit: 'sat', mint: 'https://new.example.com' } }));
  add('newMint, too small to move', at('newMint', { nmInfo: { sats: 4, amount: 4, unit: 'sat', mint: 'https://mint.westernbtc.com' }, nmErr: 'The fee to move it is more than the token is worth.', nmTooSmall: true }));
  add('newMint, dollar ecash', at('newMint', { nmInfo: { sats: 0, amount: 250, unit: 'usd', mint: 'https://stablenut.example.com' } }));
  add('newMint, nothing yet', at('newMint', {}));
  add('importSeed, a finished scan, every kind of row', at('importSeed', {
    rsRows: [
      { host: 'mint.minibits.cash', state: 'done', sats: 5000 },
      { host: 'stablenut.example.com', state: 'done', sats: 0, units: { usd: { amount: 123 } } },
      { host: 'empty.example.com', state: 'done', sats: 0 },
      { host: 'down.example.com', state: 'failed' },
      { host: 'slow.example.com', state: 'looking' },
      { host: 'partial.example.com', state: 'done', partial: true, sats: 100 },
      { host: 'partial2.example.com', state: 'done', partial: true, sats: 0 },
    ],
    rsKept: 'Kept your words.',
  }));
  add('importSeed, looking', at('importSeed', { rsBusy: true, rsRows: [{ host: 'mint.minibits.cash', state: 'looking' }] }));
  add('importSeed, an error', at('importSeed', { rsErr: 'The phone did not answer.' }));
  add('rsConfirm, a pick', at('rsConfirm', { rsPick: { host: 'mint.minibits.cash', sats: 5000 }, rsPickErr: 'Could not reach it.' }));
  add('rsConfirm, units, working', at('rsConfirm', { rsPick: { host: 'stablenut.example.com', sats: 0, units: { usd: { amount: 123 } } }, rsBusy2: true }));
  // held only by cashier's payments at mints gone for good: the write-off offer (98a-replace-write-off.js)
  add('rsConfirm, write off one mint', at('rsConfirm', { rsPick: { host: 'mint.minibits.cash', sats: 5000 },
    rsWriteOff: { keys: ['k1'], mints: [{ mint: 'https://gone.example.com', host: 'gone.example.com', unit: 'sat', amount: 21000, count: 1, since: 1 }] } }));
  add('rsConfirm, write off two mints', at('rsConfirm', { rsPick: { host: 'mint.minibits.cash', sats: 5000 },
    rsWriteOff: { keys: ['k1', 'k2'], mints: [{ mint: 'https://gone.example.com', host: 'gone.example.com', unit: 'sat', amount: 21000, count: 1, since: 1 },
      { mint: 'https://lost.example.com', host: 'lost.example.com', unit: 'usd', amount: 1250, count: 1, since: 1 }] } }));
  // a payment the mint's keys could not check: named by count, in no amount
  add('rsConfirm, write off with one not checked', at('rsConfirm', { rsPick: { host: 'mint.minibits.cash', sats: 5000 },
    rsWriteOff: { keys: ['k1', 'k2', 'k3'], mints: [{ mint: 'https://gone.example.com', host: 'gone.example.com', unit: 'sat', amount: 21000, count: 1, unchecked: 2, since: 1 }] } }));
  // no offer, and why: the written-off store full; and payments that wait for the words their code was made with (review 2, N4 and P1)
  add('rsConfirm, written-off store full, two wait for other words', at('rsConfirm', { rsPick: { host: 'mint.minibits.cash', sats: 5000 },
    rsPickErr: 'A payment or swap is still settling. Wait for it to finish before replacing the seed.', rsWriteOffFull: true, rsOtherWords: 2 }));
  add('rsConfirm, one waits for other words', at('rsConfirm', { rsPick: { host: 'mint.minibits.cash', sats: 5000 }, rsOtherWords: 1 }));
  // backup: the words and their quiz are the phone's screens
  add('bkStart', at('bkStart', {}));
  // split a bill
  add('spAmount, an amount', at('spAmount', { spAmt: '4500', spWays: 4 }));
  add('spAmount, too small', at('spAmount', { spAmt: '150', spWays: 4 }));
  add('spWays, three', at('spWays', { spAmt: '4500', spWays: 3 }));
  add('spWays, two', at('spWays', { spAmt: '4500', spWays: 2 }));
  add('spShares, even', at('spShares', { spAmt: '4500', spWays: 3 }));
  add('spShares, uneven, one assigned', at('spShares', { spAmt: '4500', spWays: 3, spShares: [1000, 2000, 1000], spAssigns: [{ type: 'contact', name: 'Bob', handle: 'bob@walletofsatoshi.com', ini: 'B' }] }));
  add('spShares, editing a share', at('spShares', { spAmt: '4500', spWays: 3, spEditIdx: 1, spEditBuf: '1200' }));
  add('spShares, editing yours', at('spShares', { spAmt: '4500', spWays: 3, spEditIdx: 0, spEditBuf: '0' }));
  add('spPayer, a QR, an invoice, copied', at('spPayer', { spAmt: '4500', spWays: 3, spIdx: 0, spInvoices: ['lnbc1500n1stub'], spCopied: 0 }));
  add('spPayer, a QR, paid by Cashu', at('spPayer', { spAmt: '4500', spWays: 3, spIdx: 0, spInvoices: ['lnbc1500n1stub'], spRail: 'CASHU' }));
  add('spPayer, the last, a contact, from waiting', at('spPayer', { spAmt: '4500', spWays: 3, spIdx: 1, spFromWaiting: true, spShared: 1, spAssigns: [{ type: 'qr' }, { type: 'contact', name: 'Zed', handle: 'zed@example.com', ini: 'Z' }] }));
  /* The four digits over a share's QR, which is what a payer holding a tap
   * compares against. Neither screen's code card was drawn by any snapshot, so
   * the split's missing one was invisible here. */
  add('spPayer, a payer tapped, the code up', at('spPayer', { spAmt: '4500', spWays: 3, spIdx: 0, spInvoices: ['lnbc1500n1stub'], tapShownCode: '4821' }));
  add('spPayer, on the air, tap here', at('spPayer', { spAmt: '4500', spWays: 3, spIdx: 0, spInvoices: ['lnbc1500n1stub'], tapArmed: true }));
  /* CARD is the fourth button of a share's row (SHARE, COPY, SCAN, CARD, as the receive invoice screen's; the Bluetooth tap is in the QR); a share that is paid has none, and the row is as it was. */
  add('spPayer, a paid share has no CARD', at('spPayer', { spAmt: '4500', spWays: 3, spIdx: 0, spInvoices: ['lnbc1500n1stub'], spPaid: [true, false] }));
  add('spAssign, contacts, one taken', at('spAssign', { spAmt: '4500', spWays: 3, spIdx: 0, contacts: CONTACTS, spAssigns: [{ type: 'qr' }, { type: 'contact', name: 'Zed', handle: 'zed@example.com', ini: 'Z' }] }));
  add('spWaiting, one of two paid', at('spWaiting', { spAmt: '4500', spWays: 3, spPaid: [true, false], spAssigns: [{ type: 'contact', name: 'Bob', handle: 'bob@walletofsatoshi.com', ini: 'B' }] }));
  add('spWaiting, one left of one', at('spWaiting', { spAmt: '4500', spWays: 2, spPaid: [false] }));
  add('spAllPaid', at('spAllPaid', { spAmt: '4500', spWays: 3, spPaid: [true, true] }));
  // popups and sheets with something in them
  add('note sheet, a note', at('confirm', { noteOpen: true, note: 'for the pizza', invoice: 'lnbc2100n1stub' }));
  add('backup ask', at('home', { bkAskOpen: true }));
  add('settings groups open', at('home', { gPaid: true, gPrefs: true, gAdv: true, gComm: true }));
  /* Two balances at one mint: dollars and bitcoin (build/app/01-ui-basics.js, the owner's design). The stand-in
   * wallet answers the two-balance calls; every view above it has none of them, and draws as it always did. */
  const TWO = (over) => Object.assign({
    mintUnits: () => ['sat', 'usd'], twoUnits: () => true,
    walletChoice: () => ({ hold: 'both', recv: '', send: '' }), setWalletChoice() {},
    balanceOf: (u) => (u === 'usd' ? 4205 : 250000), heldIn: () => 0, recoveringIn: () => 0,
    payNeed: (a, r, o) => ({ ok: !(o && o.unit === 'usd'), need: a + r, have: o && o.unit === 'usd' ? 200 : 250000, fee: r,
      unit: (o && o.unit) || 'sat', why: o && o.unit === 'usd' ? 'This payment needs $ 1.66 with its fee, and you hold $ 2.00.' : '' }),
    quoteFeeBoth: () => new Promise(() => {}),
  }, over || {});
  const TWO_LIVE = { balUsdCents: 4205 };
  const FEEQ = { sat: { unit: 'sat', amount: 2100, feeReserve: 12, rate: null, bolt11: INVOICE_THIS_MINT },
    usd: { unit: 'usd', amount: 162, feeReserve: 2, rate: { usdPerBtc: 76900 }, bolt11: INVOICE_THIS_MINT } };
  const asked = (l) => { l._quotedFor = INVOICE_THIS_MINT; };
  add('two balances: home, both pills', at('home', Object.assign({ series: SERIES, range: '1D' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: home, holding dollars', at('home', Object.assign({ balSats: 0 }, TWO_LIVE),
    { wallet: TWO({ walletChoice: () => ({ hold: 'dollars', recv: 'usd', send: 'usd' }), balanceOf: (u) => (u === 'usd' ? 4205 : 0) }) }));
  add('two balances: home, the menu with SWAP', at('home', Object.assign({ balSats: 0, open0: true }, TWO_LIVE),
    { wallet: TWO({ walletChoice: () => ({ hold: 'dollars', recv: 'usd', send: 'usd' }), balanceOf: (u) => (u === 'usd' ? 4205 : 0) }) }));
  // holding both, SETTINGS (open as every section is): no RECEIVE IN or SEND IN (every receive and send asks which balance)
  add('two balances: settings', at('home', Object.assign({ open0: true }, TWO_LIVE),
    { wallet: TWO({ walletChoice: () => ({ hold: 'both', recv: '', send: '' }) }) }));
  // SETTINGS open with the two till caps (26j-till-caps.js): what one payer may hand this phone offline, and what it holds in all
  // SETTINGS with an Ecash ID in use: BLUETOOTH TAP and the rest, no reminder row (26o-remind.js); FACE ID LOCK and SET PIN are SECURITY's
  add('settings, an Ecash ID in use, no reminder row', at('home', { open0: true },
    { wallet: { remindView: () => ({ eligible: true, on: true }) } }));
  // (Build 34) SETTINGS with SOMETHING NEW, off and on, its line under it (26x-something-new.js)
  add('settings, SOMETHING NEW off', at('home', { open0: true, menuShut: { settings: false } }, { wallet: { newView: () => ({ on: false, phone: true }) } }));
  add('settings, SOMETHING NEW on', at('home', { open0: true, menuShut: { settings: false } }, { wallet: { newView: () => ({ on: true, phone: true }) } }));
  add('settings, what it takes offline', at('home', { open0: true },
    { wallet: { tillCaps: () => ({ payerSats: 66000, holdSats: 396000, promptSats: 198000, payerSet: false, holdSet: true }) } }));
  add('SET AMOUNT, what one payer may hand you offline', at('amount', { flow: 'tillCap', tillCapWhich: 'payer', unit: 'USD', amount: '40' }));
  add('two balances: what to hold, Dollars picked', at('holdChoice', Object.assign({ holdPick: 'dollars' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: what to hold, Bitcoin picked', at('holdChoice', Object.assign({ holdPick: 'bitcoin' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: what to hold, Both picked', at('holdChoice', Object.assign({ holdPick: 'both' }, TWO_LIVE), { wallet: TWO() }));
  // the first run's last step (10-pin.js `firstRunCurrencies`): nothing chosen yet, nothing under it
  add('first run: CURRENCIES before home, nothing picked', at('holdChoice', Object.assign({ holdPick: '', holdFirst: true }, TWO_LIVE),
    { wallet: TWO({ walletChoice: () => ({ hold: '', recv: '', send: '' }) }) }));
  // the till's ACCEPT TIPS? as a set-up screen (26p-till-tips.js `renderTillTips`)
  add('tillTips, ACCEPT TIPS? as the till opens', at('tillTips', { stack: ['home'] }));
  add('tillTips, ACCEPT TIPS? for a new cashier code, the till’s answer said', at('tillTips', { stack: ['switchMint'],
    tillTipsDef: { on: true, to: 'group', ids: [{ name: 'Ana' }, { name: 'Ben' }] } }));
  add('two balances: CURRENCY before the first receive', at('currency', Object.assign({ currencyFlow: 'receive', currencyNext: 'amount' }, TWO_LIVE), { wallet: TWO() }));
  // RECEIVE from home: the question is its first screen, no balances shown
  add('two balances: CURRENCY, a receive from home', at('currency', Object.assign({ flow: 'receive', stack: ['home'], currencyFlow: 'receive', currencyNext: 'amount' },
    TWO_LIVE), { wallet: TWO() }));
  add('two balances: SET AMOUNT, a dollars receive', at('amount', Object.assign({ flow: 'receive', wallet: 'usd', unit: 'USD', amount: '5.00' }, TWO_LIVE), { wallet: TWO() }));
  // the same reached from CURRENCY, as a receive is: back to the question, and an X home
  add('two balances: SET AMOUNT, a dollars receive after CURRENCY', at('amount', Object.assign({ flow: 'receive', wallet: 'usd', unit: 'USD', amount: '5.00',
    stack: ['home', 'currency'], currencyFlow: 'receive', currencyNext: 'amount' }, TWO_LIVE), { wallet: TWO() }));
  // the same, with sats typed: asked as the cents they are worth, said under them
  add('two balances: SET AMOUNT, a dollars receive typed in sats', at('amount', Object.assign({ flow: 'receive', wallet: 'usd', unit: 'SATS', amount: '1000' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: RECEIVE INVOICE in dollars', at('confirm', Object.assign({ flow: 'receive', wallet: 'usd', unit: 'USD', amount: '5.00',
    recvUnit: 'usd', recvAmount: 500, recvRail: 'LIGHTNING', invoice: 'lnbcusdexample', asset: 'BITCOIN' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: RECEIVE INVOICE in bitcoin', at('confirm', Object.assign({ flow: 'receive', wallet: 'sat', unit: 'USD', amount: '5.00',
    recvUnit: 'sat', recvRail: 'LIGHTNING', invoice: INVOICE_THIS_MINT, asset: 'BITCOIN' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: CONFIRM PAYMENT from bitcoin', at('sendConfirm', Object.assign({ flow: 'send', wallet: 'sat', walletTapped: true,
    recipientKind: 'invoice', recipient: INVOICE_THIS_MINT, feeQ: FEEQ }, TWO_LIVE), { wallet: TWO(), before: asked }));
  add('two balances: CONFIRM PAYMENT from dollars, short', at('sendConfirm', Object.assign({ flow: 'send', wallet: 'usd', walletTapped: true,
    recipientKind: 'invoice', recipient: INVOICE_THIS_MINT, feeQ: FEEQ }, TWO_LIVE), { wallet: TWO(), before: asked }));
  /* Dollars paying a bitcoin invoice that came over a tap with the receiver's price on it, 3 % under the mint's: the
   * line under the dollars, amber (26k-price-line.js). */
  add('two balances: CONFIRM PAYMENT from dollars, their price 3 % off', at('sendConfirm', Object.assign({ flow: 'send', wallet: 'usd',
    walletTapped: true, recipientKind: 'invoice', recipient: INVOICE_THIS_MINT, feeQ: FEEQ,
    askRate: 74600, get askRateAt() { return Date.now(); }, askRateFor: INVOICE_THIS_MINT }, TWO_LIVE),
    { wallet: TWO({ payNeed: (a, r) => ({ ok: true, need: a + r, have: 4205, fee: r, unit: 'usd', why: '' }) }), before: asked }));
  add('two balances: WALLET, dollars short', at('walletPick', Object.assign({ flow: 'send', wallet: 'sat', walletAuto: true,
    recipientKind: 'invoice', recipient: INVOICE_THIS_MINT, feeQ: FEEQ }, TWO_LIVE), { wallet: TWO(), before: asked }));
  /* PAY FROM (build/app/26l-pay-from.js): enough at more than one mint, a row for each balance that could pay, cheapest
   * first and chosen; one still being asked and one short; a payout on chain, whose fee comes after the choice; and the
   * confirmation of a payment from another mint, with its PAY FROM button. */
  const PF = (key, more) => Object.assign({ key: key, mint: key.split('|')[0], unit: key.split('|')[1], have: 0, cost: null, fee: null,
    ok: null, why: '', tag: '', note: '', rank: 0, pref: false }, more);
  const PF_LIST = [
    PF(OTHER + '|sat', { have: 9000, cost: 2101, fee: 1, ok: true, rank: 1 }),
    PF(MINT + '|sat', { have: 250000, cost: 2112, fee: 12, ok: true, rank: 12, pref: true }),
    PF(MINT + '|usd', { have: 4205, cost: 164, fee: 2, ok: true, rank: 2600, pref: true }),
  ];
  add('PAY FROM, a Lightning invoice: three balances, the cheapest chosen', at('payFrom', Object.assign({ flow: 'send',
    recipientKind: 'invoice', recipient: INVOICE_THIS_MINT, payFromFlow: 'send', payFromList: PF_LIST, payFromPick: OTHER + '|sat',
    payFromAsk: 'Pay $ 1.62 from' }, TWO_LIVE), { wallet: TWO() }));
  add('PAY FROM, one still asked, one short', at('payFrom', { flow: 'send', recipientKind: 'invoice', recipient: INVOICE_THIS_MINT,
    payFromFlow: 'send', payFromPick: MINT + '|sat', payFromAsk: 'Pay $ 1.62 from', payFromList: [
      PF(MINT + '|sat', { have: 250000, cost: 2112, fee: 12, ok: true, rank: 12, pref: true }),
      PF(OTHER + '|sat', { have: 2105 }),
      PF('https://mint.coinos.io|sat', { have: 2100, ok: false, why: 'You hold 2,100 sats at coinos. This needs 2,108.', tag: 'NOT ENOUGH' }),
    ] }));
  add('PAY FROM, a payout on chain', at('payFrom', { flow: 'onchain', payFromFlow: 'oc', payFromPick: MINT + '|sat',
    payFromAsk: 'Pay $ 38.40 from', payFromList: [
      PF(MINT + '|sat', { have: 250000, ok: true, note: 'Fee on the next screen', rank: 0, pref: true }),
      PF(OTHER + '|sat', { have: 90000, ok: true, note: 'Fee on the next screen', rank: 1 }),
    ] }));
  add('CONFIRM PAYMENT from another mint, with PAY FROM', at('sendConfirm', Object.assign({ flow: 'send', wallet: 'sat', walletTapped: true,
    recipientKind: 'invoice', recipient: INVOICE_THIS_MINT, payFromFlow: 'send', payFromList: PF_LIST, payFromPick: OTHER + '|sat',
    payMint: OTHER, payUnit: 'sat' }, TWO_LIVE), { wallet: TWO(), before: (l) => { l._pf = { flow: 'send', run: 1, home: MINT,
      full: { [OTHER + '|sat']: { mint: OTHER, unit: 'sat', amount: 2100, feeReserve: 1, need: 2101, ok: true, why: '' } } }; } }));
  /* Short in the unit a request asks, with the other balance at this mint (2026-11-04, 26l-pay-from.js `pfSwapSource`): the
   * dollars here, by the SWAP screen's swap, as a row beside another mint's sats, and the offer paid from them. */
  const PF_SWAP = PF(MINT + '|usd', { have: 8916, cost: 151, fee: 2, ok: true, rank: 25, pref: true, swap: true, toUnit: 'sat', want: 1829, amt: 5000 });
  const PF_SWAP_FULL = (l) => { l._pf = { flow: 'req', run: 1, home: MINT, full: { [MINT + '|usd']: { total: 151, amount: 149, fee: 2, get: 1868,
    rate: { usdPerBtc: 80000 }, state: 'quoted', expiresAt: 4102444800000 } } }; };
  const REQ_SWAP = { id: 'req-swap', sats: 5000, unit: 'sat', mints: [MINT], transports: ['nostr'], delivery: { kind: 'nostr', target: 'nprofile1x' } };
  add('PAY FROM, a request short in sats: the dollars at this mint, by a swap', at('payFrom', Object.assign({ payFromFlow: 'req',
    payFromPick: OTHER + '|sat', payFromAsk: 'Pay $ 4.00 from', req: REQ_SWAP, payFromList: [
      PF(OTHER + '|sat', { have: 9000, cost: 5003, fee: 3, ok: true, rank: 3 }), PF_SWAP,
    ] }, TWO_LIVE), { wallet: TWO(), before: PF_SWAP_FULL }));
  add('reqOffer, paid from the dollars at this mint by a swap', at('reqOffer', Object.assign({ req: REQ_SWAP, payFromFlow: 'req',
    payFromList: [PF_SWAP], payFromPick: MINT + '|usd', payMint: MINT, payUnit: 'usd', balSats: 3190 }, TWO_LIVE), { wallet: TWO(), before: PF_SWAP_FULL }));
  add('two balances: paid, ADDED TO DOLLARS', at('paid', Object.assign({ paidUnit: 'usd', paidAmount: 500, recvResolved: true,
    recv: { live: 'in' } }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: sent FROM DOLLARS', at('sendDone', Object.assign({ sendPhase: 'settled', recipientKind: 'invoice',
    recipient: INVOICE_THIS_MINT }, TWO_LIVE), { wallet: TWO(), before: (l) => { l._lastPay = { unit: 'usd', amount: 162, fee: 1, asked: 2100 }; } }));
  const SWAP_OUT = { name: 'Swap', dir: 'out', time: '09:10', unit: 'usd', amount: 1000, feeAmount: 0, sats: 0, kind: 'swap', swap: 'sw1', hash: 'sw1-out', mintRate: { usdPerBtc: 81786 } };
  const SWAP_IN = { name: 'Swap', dir: 'in', time: '09:10', unit: '', sats: 12230, fee: 0, kind: 'swap', swap: 'sw1', hash: 'sw1-in' };
  const TWO_HIST = [{ label: 'TODAY', items: [SWAP_OUT, SWAP_IN, Object.assign({}, TX_USD, { amount: 5205, feeAmount: 0 }), TX_IN] }];
  add('two balances: history, DOLLARS', at('history', Object.assign({ history: TWO_HIST, historyComplete: true, histUnit: 'usd' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: history, BITCOIN', at('history', Object.assign({ history: TWO_HIST, historyComplete: true, histUnit: 'sat' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: a swap in detail', at('txDetail', Object.assign({ tx: Object.assign({ mint: 'https://forge.example.com' }, SWAP_OUT) }, TWO_LIVE), { wallet: TWO() }));
  /* SWAP (build/app/26i-swap.js): which way, how much, the four blocks with the time the rate is held for, and
   * SWAPPED. The quote's expiry is read at render time, so the countdown always says 00:52. What is typed arrives
   * and the fee goes on top: $ 10.00 of bitcoin, SPENDING $ 10.02. */
  const SWAP_Q = (over) => Object.assign({ id: 'uswap-1', mint: 'https://forge.example.com', from: 'usd', to: 'sat',
    total: 1002, amount: 1000, fee: 2, get: 12227, mode: 'worth', asked: 1000, inputFee: 0, spend: 1002,
    rate: { usdPerBtc: 81786, by: 'forge.example.com' }, market: 80000,
    spread: 0.0223, spreadWarn: true, state: 'quoted', get expiresAt() { return Date.now() + 67500; } }, over || {});
  add('two balances: SWAP, from dollars', at('swap', Object.assign({ swapFrom: 'usd', swapTo: 'sat' }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: SET AMOUNT, a swap from bitcoin', at('amount', Object.assign({ flow: 'swap', swapFrom: 'sat', swapTo: 'usd',
    unit: 'SATS', amount: '12230' }, TWO_LIVE), { wallet: TWO({ mintRate: () => ({ usdPerBtc: 81786, at: Date.now() }) }) }));
  add('two balances: SWAP confirm, the market price far off', at('swapConfirm', Object.assign({ swapFrom: 'usd', swapTo: 'sat',
    swapAmount: 1000, swapMode: 'worth', swapQuote: SWAP_Q() }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: SWAP confirm, a new rate', at('swapConfirm', Object.assign({ swapFrom: 'usd', swapTo: 'sat',
    swapAmount: 1000, swapMode: 'worth', swapNewRate: true, swapQuote: SWAP_Q({ spreadWarn: false, spread: 0.01 }) }, TWO_LIVE), { wallet: TWO() }));
  // dollars to arrive before the rate: RECEIVING $ 10.00, the rest waiting on the mint
  add('two balances: SWAP confirm, asking the rate', at('swapConfirm', Object.assign({ swapFrom: 'sat', swapTo: 'usd',
    swapAmount: 1000, swapMode: 'get', swapQuoting: true }, TWO_LIVE), { wallet: TWO({ mintRate: () => ({ usdPerBtc: 81786 }) }) }));
  add('two balances: SWAPPED', at('swapDone', Object.assign({ swapResult: { id: 'uswap-1', state: 'done', from: { unit: 'usd', amount: 1000 },
    to: { unit: 'sat', amount: 1221 }, fee: 1, rate: { usdPerBtc: 81786, by: 'forge.example.com' } } }, TWO_LIVE), { wallet: TWO() }));
  /* The shield on the money card, in each of the states the Tor banner had (23-render-home-and-amount.js, `shieldVals`), at a
   * mint with one balance and at one with two; the first frame of the pulse a turn to IP EXPOSED starts; and the connection
   * card its tap opens, which now carries the state's words. */
  const ROUTE = (over) => ({ privacy: () => Object.assign({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false,
    network: 'wifi', orbot: 'none', vpn: false, orbotKey: false }, over || {}) });
  const SHIELDS = [
    ['secure', ROUTE()],
    ['securing, Tor connecting at launch', ROUTE({ tor: 'connecting', progress: 40, everUp: false })],
    ['offline, no network', ROUTE({ tor: 'connecting', progress: 0, offline: true, network: 'none' })],
    ['cannot connect', ROUTE({ tor: 'failed', progress: 0, offline: true, network: 'wifi' })],
    // where the banner was blank and nothing is under way: no ring
    ['offline, Tor up over no network, not chosen', ROUTE({ network: 'none' })],
    ['cannot connect, Tor failed, not chosen', ROUTE({ tor: 'failed', progress: 0, everUp: false })],
    ['via a VPN', ROUTE({ tor: 'connecting', progress: 0, unprotected: true, vpn: true })],
    ['IP exposed', ROUTE({ tor: 'connecting', progress: 0, unprotected: true })],
    // Android only: its system says the Wi-Fi wants a sign-in, and the pill says SIGN IN TO WI-FI until Tor is up
    ['Wi-Fi needs sign-in', ROUTE({ tor: 'connecting', progress: 0, everUp: false, offline: true, captive: true })],
  ];
  for (const [name, route] of SHIELDS) {
    add('home shield: ' + name + ', one balance', at('home', { series: SERIES, range: '1D' }, { wallet: route }));
    add('home shield: ' + name + ', two balances', at('home', Object.assign({ series: SERIES, range: '1D' }, TWO_LIVE),
      { wallet: TWO(route) }));
  }
  /* Home while an opening connects, and MONEY FOUND (26zd-home-connecting.js, Build 34): the price area's two new looks, at a
   * mint with one balance and at one with two. Armed a second before the view, past the no-flash 300 ms. */
  const ARMED = { before: (a) => { a._hc = { armedAt: Date.now() - 1000 }; } };
  const COMING_HOME = Object.assign(ROUTE({ tor: 'connecting', progress: 40 }), { routeComing: () => true, routeOpen: () => false });
  const FOUND = (f) => Object.assign(ROUTE(), { routeComing: () => false, routeOpen: () => true,
    moneyFound: () => Object.assign({ sat: 0, usd: 0, unknown: 0 }, f) });
  add('home connecting: SECURING YOUR CONNECTION, one balance', at('home', { series: SERIES, range: '1D' },
    Object.assign({ wallet: COMING_HOME }, ARMED)));
  add('home connecting: SECURING YOUR CONNECTION, two balances', at('home', Object.assign({ series: SERIES, range: '1D' }, TWO_LIVE),
    Object.assign({ wallet: TWO(COMING_HOME) }, ARMED)));
  add('home connecting: MONEY FOUND, 2,500 sats, one balance', at('home', { series: SERIES, range: '1D' },
    Object.assign({ wallet: FOUND({ sat: 2500 }) }, ARMED)));
  add('home connecting: MONEY FOUND, dollars, two balances', at('home', Object.assign({ series: SERIES, range: '1D' }, TWO_LIVE),
    Object.assign({ wallet: TWO(FOUND({ usd: 160 })) }, ARMED)));
  add('home connecting: MONEY FOUND, the amount not known', at('home', { series: SERIES, range: '1D' },
    Object.assign({ wallet: FOUND({ unknown: 1 }) }, ARMED)));
  // a mint name too long for the heading runs to an ellipsis short of the shield, at one balance and two
  const LONG = { mintHost: () => 'cashu-mint-of-the-northern-valley.example/Bitcoin' };
  add('home shield: a long mint name, one balance', at('home', { series: SERIES, range: '1D' }, { wallet: Object.assign(ROUTE(), LONG) }));
  add('home shield: a long mint name, two balances', at('home', Object.assign({ series: SERIES, range: '1D' }, TWO_LIVE),
    { wallet: TWO(Object.assign(ROUTE(), LONG)) }));
  add('home shield: IP exposed, the first frame of its pulse', at('home', { series: SERIES, range: '1D', shieldPulse: true },
    { wallet: ROUTE({ tor: 'connecting', progress: 0, unprotected: true }) }));
  add('home shield: a pulse left over draws nothing once the route is secure', at('home', { series: SERIES, range: '1D', shieldPulse: true },
    { wallet: ROUTE() }));
  add('two balances: home, a swap still going through', at('home', Object.assign({}, TWO_LIVE),
    { wallet: TWO({ unitSwapsPending: () => [{ id: 'uswap-1', at: 1, from: { unit: 'usd', amount: 1000 }, to: { unit: 'sat', amount: 1221 } }] }) }));
  /* The other way round: $ 1.00 to arrive in dollars at $ 82,601, ₿ 1,211 and a 5% fee on top, and its amount typed
   * in dollars, about the sats it is worth under it. */
  add('two balances: SWAP confirm, bitcoin into dollars', at('swapConfirm', Object.assign({ swapFrom: 'sat', swapTo: 'usd',
    swapAmount: 100, swapMode: 'get', swapQuote: SWAP_Q({ from: 'sat', to: 'usd', total: 1275, amount: 1211, fee: 64, get: 100, mode: 'get',
      asked: 100, spend: 1275, rate: { usdPerBtc: 82601, by: 'forge.example.com' }, market: 82601, spread: 0, spreadWarn: false }) }, TWO_LIVE), { wallet: TWO() }));
  add('two balances: SET AMOUNT, a swap from bitcoin in dollars', at('amount', Object.assign({ flow: 'swap', swapFrom: 'sat', swapTo: 'usd',
    unit: 'USD', amount: '1.00' }, TWO_LIVE), { wallet: TWO({ mintRate: () => ({ usdPerBtc: 82601, at: Date.now() }) }) }));
  /* The rate line under the question (26i-swap.js, `swapRateLine`): while the rate asked at the SWAP tap is out, and the
   * market price, said to be the market's, from a mint that has given none. */
  add('two balances: SET AMOUNT, a swap, checking the rate', at('amount', Object.assign({ flow: 'swap', swapFrom: 'usd', swapTo: 'sat',
    unit: 'USD', amount: '', swapProbing: true }, TWO_LIVE), { wallet: TWO({ mintRate: () => null }) }));
  add('two balances: SET AMOUNT, a swap at the market price', at('amount', Object.assign({ flow: 'swap', swapFrom: 'usd', swapTo: 'sat',
    unit: 'USD', amount: '' }, TWO_LIVE), { wallet: TWO({ mintRate: () => null }) }));
  // the figure and the mint's fee on top are more than the balance by the wallet's guess (`swapGuess`): NOT ENOUGH, with no figure until the mint says one
  add('two balances: SET AMOUNT, a swap not enough with the fee', at('amount', Object.assign({ flow: 'swap', swapFrom: 'usd', swapTo: 'sat',
    unit: 'USD', amount: '45.00' }, TWO_LIVE), { wallet: TWO({ mintRate: () => ({ usdPerBtc: 81786, at: Date.now() }),
    swapGuess: () => ({ need: 4602, fits: 4203 }) }) }));
  /* The same address paid from a card (SEND on the card's screen): FROM / FOXY CARD in place of PAYING FROM, the fee's sats
   * under it, and NEXT, which reads the card for the amount and the reserve (26f-flashcard.js, `fcOcNext`). */
  add('ocConfirm, from a card: FROM FOXY CARD and NEXT', at('ocConfirm',
    Object.assign({ ocPlan: OC_PLAN() }, OC, { sendFrom: 'card', fc: FC({ balance: 60000 }), stack: ['flashcard'] }),
    { wallet: CARDS({ cardOutTotal: (amount, reserve) => amount + reserve }),
      // card mode needs the card's screen under the flow, a stack the other views do not have: no slide in or out of it (`syncSlide`)
      before: (a) => { a._fcCard = { key: KEY_A, info: {}, pieces: [] }; a._nav = { screen: 'ocConfirm', len: 1 }; },
      after: (a) => { a._nav = { screen: 'ocConfirm', len: 0 }; } }));
  /* Sats paid to a wallet that holds dollars (build/app/26i-swap.js `convertOnReturn`): the PRICE screen for sats offered for a
   * dollar request, with both prices' ages; the payer's confirmation of the request agreed, at its price two hours old; PAYMENT
   * RECEIVED with the dollars asked; and history and a payment's detail, swapped and still to be swapped. */
  const HOLDS_USD = TWO({ walletChoice: () => ({ hold: 'dollars', recv: 'usd', send: 'usd' }) });
  // a receiver whose own price is that old has been offline, and is still
  add('priceconfirm, sats for dollars, both prices aged', at('priceConfirm', Object.assign({ priceQ: { id: 'r1', sats: 6502, usd: 500,
    theirRate: 76900, differsPct: null, myTooOld: true, myRateAgeMs: 30 * 3600 * 1000, theirAgeMs: 2 * 3600 * 1000, forUnit: 'usd' } }, TWO_LIVE),
    { wallet: Object.assign({}, HOLDS_USD, OFFLINE) }));
  // and one online, paid by a payer that is not, at the payer's price from 20 hours ago, 2% over its own
  add('priceconfirm, sats for dollars, to a receiver online', at('priceConfirm', Object.assign({ priceQ: { id: 'r1', sats: 6375, usd: 500,
    theirRate: 78438, differsPct: 2, myTooOld: false, myRateAgeMs: 60000, theirAgeMs: 20 * 3600 * 1000, forUnit: 'usd' } }, TWO_LIVE),
    { wallet: Object.assign({}, HOLDS_USD, ONLINE) }));
  add('reqOffer, sats for dollars agreed, this phone’s price two hours old', at('reqOffer', { req: { id: 'agreed-1', sats: 6502, unit: 'sat',
    mints: ['https://mint.minibits.cash/Bitcoin'], transports: [], viaTap: true }, tapCode: '4242', tapQuoteFor: 'agreed-1', tapQuoteUsd: 500,
    tapQuoteRate: 76900, tapQuoteAgeMs: 2 * 3600 * 1000 }));
  add('two balances: paid, sats for the dollars asked', at('paid', Object.assign({ amount: '6502', unit: 'SATS', asset: 'BITCOIN', paidUnit: 'sat',
    paidAmount: 6502, paidAsked: 500, paidAskAgeMs: 2 * 3600 * 1000, paidConvert: true, recvResolved: true, recv: { live: 'in' } }, TWO_LIVE),
    { wallet: HOLDS_USD }));
  // agreed in dollars on the old path, and staying bitcoin: PAYMENT RECEIVED as it always was
  add('two balances: paid, sats agreed in dollars that stay bitcoin', at('paid', Object.assign({ amount: '6502', unit: 'SATS', asset: 'BITCOIN',
    paidUnit: 'sat', paidAmount: 6502, paidAsked: 500, paidAskAgeMs: 2 * 3600 * 1000, paidConvert: false, recvResolved: true, recv: { live: 'in' } },
    TWO_LIVE), { wallet: TWO() }));
  const ASKED = { name: 'Paid in person', dir: 'in', sats: 6502, fee: 0, rail: 'CASHU', rate: 76900, usdAsked: 500, askRate: 76900,
    askAgeMs: 2 * 3600 * 1000, askSeenAt: 1 };
  const CONV_DONE = Object.assign({ time: '09:20', hash: 'req-c1', convert: 'done', convertSwap: 'sw2', convertUsd: 493 }, ASKED);
  const CONV_OWED = Object.assign({ time: '09:30', hash: 'req-c2', pending: true, convert: 'owed' }, ASKED);
  const CONV_HIST = [{ label: 'TODAY', items: [CONV_OWED, CONV_DONE].concat(TWO_HIST[0].items) }];
  add('two balances: history, BITCOIN, sats swapped into dollars and still to be', at('history', Object.assign({ history: CONV_HIST,
    historyComplete: false, histUnit: 'sat' }, TWO_LIVE), { wallet: HOLDS_USD }));
  add('two balances: a payment swapped into dollars, in detail', at('txDetail', Object.assign({ tx: Object.assign({ stamp: 'Today, 09:20' }, CONV_DONE) }, TWO_LIVE),
    { wallet: HOLDS_USD }));
  add('two balances: a payment still to be swapped into dollars, in detail', at('txDetail', Object.assign({ tx: Object.assign({ stamp: 'Today, 09:30' }, CONV_OWED) }, TWO_LIVE),
    { wallet: HOLDS_USD }));
  // in the pile and waiting only for a quiet moment, and one spent before it could be swapped
  const CONV_CLAIMED = Object.assign({ time: '09:40', hash: 'req-c3', convert: 'claimed' }, ASKED);
  const CONV_SPENT = Object.assign({ time: '09:50', hash: 'req-c4', convert: 'kept', convertWhy: 'spent' }, ASKED);
  add('two balances: history, BITCOIN, sats in the pile to be swapped and sats spent first', at('history', Object.assign({
    history: [{ label: 'TODAY', items: [CONV_SPENT, CONV_CLAIMED].concat(TWO_HIST[0].items) }], historyComplete: false, histUnit: 'sat' }, TWO_LIVE),
    { wallet: HOLDS_USD }));
  add('two balances: a payment in the pile to be swapped into dollars, in detail', at('txDetail', Object.assign({ tx: Object.assign({ stamp: 'Today, 09:40' }, CONV_CLAIMED) }, TWO_LIVE),
    { wallet: HOLDS_USD }));
  /* A card that holds dollars (26f-flashcard.js): its screen, its keypad and its limit in dollars, the CURRENCY screen asking
   * what a new card will hold, PAYMENT RECEIVED for one, and dollars it paid for sats this phone asked (a bitcoin-only phone's
   * to be swapped into bitcoin, a phone of both's kept), in history and in detail. */
  const USD_DAY = { limited: true, limit: 5000, spent: 1200, left: 3800, turns: 4102444800, now: 4102358400, noTime: false };
  add('flashcard, a dollar card', at('flashcard', Object.assign({ fc: FC({ unit: 'usd', balance: 2000, limit: 5000, day: USD_DAY, tap: TAP }) }, TWO_LIVE), { wallet: CARDS() }));
  add('flashcard, a dollar card with no PIN', at('flashcard', Object.assign({ fc: FC({ unit: 'usd', balance: 2000, pin: 'none', pinSet: false, noPinKnown: true,
    noPin: { known: true, set: false, limit: 0, spent: 0, left: 0, turns: 0, now: 0 } }) }, TWO_LIVE), { wallet: CARDS() }));
  // (this phone's $42.05 is what can be put on it: the dollar keypad, capped by it)
  add('amount, adding to a dollar card', at('amount', Object.assign({ flow: 'cardAdd', amount: '5.00', unit: 'USD', fc: FC({ unit: 'usd', balance: 2000 }) }, TWO_LIVE),
    { wallet: Object.assign(TWO(), CARDS()) }));
  add('fcLimitConfirm, a dollar card\u2019s limit on one tap', at('fcLimitConfirm', { fc: FC({ unit: 'usd', balance: 2000 }), fcLimit: { sats: 2000, usd: 0 } },
    { wallet: CARDS(), before: (a) => { a._fcLimitNoPin = false; a._fcLimitTap = false; } }));
  // (CURRENCY, setting up a card, and its BOTH for a card of 1.23: no longer drawn, the set-up asks no currency, the keeper's decision of 2026-12-03)
  /* A card of software 1.23 (26f-flashcard.js): dollars and bitcoin on one card, its two pills and its one ceiling in dollars under them;
   * one of bitcoin alone, its ceiling in dollars all the same; which currency pays, is added or is taken off, on the CURRENCY screen; the
   * rate guard; the card's SWAP from its own balances; and a refusal of 1.23 in its own words. */
  const TAP_CENTS = { known: true, paced: true, limited: true, limit: 1000, spent: 0, left: null, turns: 0, noTime: false };
  const NOPIN_CENTS = { known: true, set: true, limit: 200, spent: 15, left: 185, turns: 0, now: 0 };
  const FC123 = (over) => FC(Object.assign({ v123: true, cents: true, pinFirst: true, noPinKnown: true, units: ['sat', 'usd'], bal: { usd: 1500, sat: 3000 },
    balance: 3000, tap: TAP_CENTS, noPin: NOPIN_CENTS, rate: 1000 }, over || {}));
  add('flashcard, a card of software 1.23 holding dollars and bitcoin: two pills, its ceiling in dollars under them', at('flashcard', Object.assign({ fc: FC123() }, TWO_LIVE),
    { wallet: Object.assign(TWO(), CARDS()) }));
  add('flashcard, a card of software 1.23 holding bitcoin alone: one pill, its ceiling in dollars', at('flashcard', Object.assign({ fc: FC123({ units: ['sat'], bal: { usd: 0, sat: 3000 } }) }, TWO_LIVE),
    { wallet: Object.assign(TWO(), CARDS()) }));
  add('CURRENCY, which currency of a card pays', at('currency', Object.assign({ currencyFlow: 'card', currencyNext: 'flashcard', fc: FC123(),
    curCard: { question: 'PAY FROM WHICH?', foot: 'This card holds dollars and bitcoin. The one you pick pays this time; you are asked every time.',
      bal: { usd: 1500, sat: 3000 }, short: { usd: '', sat: '' } } }, TWO_LIVE), { wallet: TWO() }));
  add('CURRENCY, which currency of a card pays, one too short', at('currency', Object.assign({ currencyFlow: 'card', currencyNext: 'flashcard', fc: FC123(),
    curCard: { question: 'PAY FROM WHICH?', foot: 'This card holds dollars and bitcoin. The one you pick pays this time; you are asked every time.',
      bal: { usd: 50, sat: 3000 }, short: { usd: 'NOT ENOUGH ON THE CARD', sat: '' } } }, TWO_LIVE), { wallet: TWO() }));
  add('CURRENCY, adding to a card of software 1.23', at('currency', Object.assign({ currencyFlow: 'card', currencyNext: 'flashcard', fc: FC123(),
    curCard: { question: 'ADD WHICH TO THE CARD?', foot: 'From what this phone holds. The card keeps dollars and bitcoin side by side.', bal: null, short: { usd: '', sat: '' } } }, TWO_LIVE),
    { wallet: TWO() }));
  add('two balances: SWAP, a card\u2019s two balances', at('swap', Object.assign({ swapFrom: 'usd', swapTo: 'sat', fc: FC123() }, TWO_LIVE),
    { wallet: TWO(), before: (a) => { a._swapCard = { key: KEY_A, bal: { usd: 1500, sat: 3000 } }; } }));
  add('amount, withdrawing dollars from a card of software 1.23', at('amount', Object.assign({ flow: 'cardWd', amount: '', unit: 'USD', fc: FC123() }, TWO_LIVE),
    { wallet: Object.assign(TWO(), CARDS()), before: (a) => { a._fcFlowUnit = 'usd'; } }));
  add('PAYMENT RECEIVED, a dollar card paid', at('paid', Object.assign({ paidUnit: 'usd', paidAmount: 475, recvResolved: true, recv: { live: 'in' } }, TWO_LIVE), { wallet: TWO() }));
  add('PAYMENT RECEIVED, sats asked of a dollar card, to be swapped into bitcoin', at('paid', Object.assign({ paidUnit: 'usd', paidAmount: 592, paidAskedSats: 7000,
    paidAskOwn: true, paidAskAgeMs: 2 * 3600 * 1000, paidConvert: true, recvResolved: true, recv: { live: 'in' } }, TWO_LIVE),
    { wallet: TWO({ walletChoice: () => ({ hold: 'bitcoin', recv: 'sat', send: 'sat' }) }) }));
  add('PAYMENT RECEIVED, sats asked of a dollar card, kept as dollars', at('paid', Object.assign({ paidUnit: 'usd', paidAmount: 592, paidAskedSats: 7000,
    paidAskOwn: true, paidAskAgeMs: 2 * 3600 * 1000, paidConvert: false, recvResolved: true, recv: { live: 'in' } }, TWO_LIVE), { wallet: TWO() }));
  const HOLDS_BTC = TWO({ walletChoice: () => ({ hold: 'bitcoin', recv: 'sat', send: 'sat' }) });
  const SATS_ASKED = { name: 'From a card', dir: 'in', unit: 'usd', amount: 592, feeAmount: 0, sats: 0, fee: 0, rail: 'CASHU', satsAsked: 7000,
    askRate: 84571, askAgeMs: 2 * 3600 * 1000, askSeenAt: 1, askOwn: true, memo: 'card, offline' };
  const ASK_ROW = (hash, time, over) => Object.assign({ hash, time }, SATS_ASKED, over || {});
  add('two balances: history, DOLLARS, dollars a card paid for sats, in each state', at('history', Object.assign({ history: [{ label: 'TODAY', items: [
    ASK_ROW('req-d1', '09:10', { convert: 'owed' }), ASK_ROW('req-d2', '09:20', { convert: 'swapping' }), ASK_ROW('req-d3', '09:30', { convert: 'done', convertSats: 6961 }),
    ASK_ROW('req-d4', '09:40', { convert: 'failed' }), ASK_ROW('req-d5', '09:50', { convert: 'kept', convertWhy: 'small' }), ASK_ROW('req-d6', '10:00', { convert: 'kept', convertWhy: 'hold' }),
    ASK_ROW('req-d7', '10:10', { convert: 'owed', cardWaits: true }),
  ] }], historyComplete: false, histUnit: 'usd' }, TWO_LIVE), { wallet: HOLDS_BTC }));
  add('two balances: dollars a card paid for sats, swapped into bitcoin, in detail', at('txDetail', Object.assign({ tx: ASK_ROW('req-d3', '09:30',
    { convert: 'done', convertSats: 6961, stamp: 'Today, 09:30' }) }, TWO_LIVE), { wallet: HOLDS_BTC }));
  /* A row an earlier build wrote for a shop's collection (its `shop` detail, `cid` 'shop'), kept on a phone that collected for a
   * shop: shown as the RECEIVED row it is, its memo and amount, and nothing of the shop's orders or collaborators. */
  add('txDetail, a row kept from a shop collection: plain RECEIVED, no orders', at('txDetail', { tx: { dir: 'in', sats: 7400, feeSats: 0, hash: 'shop-k1-0', memo: '3 sales from Fox Prints',
    stamp: 'Today, 10:42', mint: 'https://forge.example.com', shop: { name: 'Fox Prints', host: 'shop.example.com', at: Date.UTC(2026, 10, 8, 10, 42), n: 3, total: 7400, unit: 'sat',
      ids: [['aaaaaaaaaaaaaaaa', 'Ana'], ['bbbbbbbbbbbbbbbb', 'Ecash ID 1a2b3c4d']], list: 'A-1001,2100,0.1;A-1002,2100,0;A-1003,3200;' }, cid: 'shop' } }));
  /* SEND > BANK ACCOUNT (26q-bank.js): the exchanges on the mint list, the username screen in each state its lookup leaves it,
   * River's paste screen, SET AMOUNT straight to the address kept with CHANGE EXCHANGE, and the sent screen for each. */
  const BANK_W = (over) => ({ wallet: Object.assign({
    bankExchanges: () => [{ key: 'strike', name: 'Strike', domain: 'strike.me', by: 'address' }, { key: 'river', name: 'River', domain: 'river.com', by: 'invoice' },
      { key: 'cashapp', name: 'Cash App', domain: 'cash.app', by: 'invoice' }],
    bankUser: (ex, raw) => String(raw || '').trim().replace(/^@+/, '').split('@')[0].toLowerCase(),
    bankSaved: () => null,
  }, over || {}) });
  const STRIKE = { bank: { ex: 'strike', to: 'alice@strike.me' }, recipient: 'alice@strike.me', recipientKind: 'email' };
  add('BANK ACCOUNT: the exchanges', at('switchMint', { bankPick: true }, BANK_W()));
  add('BANK ACCOUNT: the exchanges, Strike kept', at('switchMint', { bankPick: true }, BANK_W({ bankSaved: () => ({ ex: 'strike', user: 'alice', addr: 'alice@strike.me' }) })));
  add('BANK ACCOUNT: a Strike username to type', at('bankAsk', { bankEx: 'strike', bankDraft: '', bankLook: null }, BANK_W()));
  add('BANK ACCOUNT: a Strike username being checked', at('bankAsk', { bankEx: 'strike', bankDraft: 'alice', bankLook: { state: 'checking', user: 'alice' } }, BANK_W()));
  add('BANK ACCOUNT: a Strike username found', at('bankAsk', { bankEx: 'strike', bankDraft: 'alice',
    bankLook: { state: 'found', user: 'alice', addr: 'alice@strike.me' } }, BANK_W()));
  add('BANK ACCOUNT: a Strike username not found', at('bankAsk', { bankEx: 'strike', bankDraft: 'bob',
    bankLook: { state: 'missing', user: 'bob', addr: 'bob@strike.me' } }, BANK_W()));
  add('BANK ACCOUNT: Strike could not be reached', at('bankAsk', { bankEx: 'strike', bankDraft: 'bob', bankLook: { state: 'failed', user: 'bob' } }, BANK_W()));
  add('BANK ACCOUNT: Cash App, an invoice to paste, Cash App kept', at('bankAsk', { bankEx: 'cashapp', bankShort: true, bankLook: null }, BANK_W()));
  add('BANK ACCOUNT: Cash App, what was pasted is no invoice', at('bankAsk', { bankEx: 'cashapp', bankLook: { state: 'bad' } }, BANK_W()));
  add('BANK ACCOUNT: River, an invoice to paste, River kept', at('bankAsk', { bankEx: 'river', bankShort: true, bankLook: null }, BANK_W()));
  add('BANK ACCOUNT: River, what was pasted is no invoice', at('bankAsk', { bankEx: 'river', bankLook: { state: 'bad' } }, BANK_W()));
  add('BANK ACCOUNT: SET AMOUNT for the Strike address kept, CHANGE EXCHANGE', at('amount', Object.assign({ flow: 'send', unit: 'USD', amount: '12.50',
    bankShort: true }, STRIKE), BANK_W()));
  add('BANK ACCOUNT: sent to Strike', at('sendDone', Object.assign({ sendPhase: 'settled', amount: '12.50', unit: 'USD' }, STRIKE), BANK_W()));
  add('BANK ACCOUNT: sent to Cash App', at('sendDone', { sendPhase: 'settled', amount: '12.50', unit: 'USD', recipient: 'lnbc21u1pcashinvoice', recipientKind: 'invoice',
    bank: { ex: 'cashapp', to: 'lnbc21u1pcashinvoice' } }, BANK_W()));
  add('BANK ACCOUNT: sent to River', at('sendDone', { sendPhase: 'settled', amount: '2100', unit: 'SATS', recipient: 'lnbc21u1priverinvoice', recipientKind: 'invoice',
    bank: { ex: 'river', to: 'lnbc21u1priverinvoice' } }, BANK_W()));
  return v;
}

/* ---- cards and dialogs, built in plain DOM ------------------------------ */
function cards() {
  const v = [];
  const add = (label, call, over) => v.push([label, Object.assign({ wallet: true, state: Object.assign({ screen: 'home', stack: [] }, LIVE), call }, over || {})]);
  for (const kind of ['sendFail', 'mintRefused', 'netLost', 'lnNoRoute', 'badAddress']) add('card: ' + kind, (a) => a.blockedCard(kind));
  /* A bitcoin price too old to work dollars out from, on each side of a tap (26d-tap.js): the payer's own, two days old, and a
   * payer's the receiver is offered. Each by the method that raises it. */
  const TWO_DAYS = 2 * 24 * 3600 * 1000;
  add('card: the payer’s bitcoin price too old', (a) => a.tapQuoteTheirDollars({ read: { id: 'r1', unit: 'usd', amount: 500, sats: null },
    theirRoute: false, mints: [MINT], sameMint: true }), { wallet: { lastPrice: () => ({ rate: 76900, at: Date.now() - TWO_DAYS, ageMs: TWO_DAYS }),
    priceTooOld: () => true, tapQuote: () => Promise.resolve('ok') } });
  // stamped ahead of the phone's clock: the clock is what is wrong, and the card says that
  add('card: the payer’s bitcoin price ahead of its clock', (a) => a.tapQuoteTheirDollars({ read: { id: 'r1', unit: 'usd', amount: 500, sats: null },
    theirRoute: false, mints: [MINT], sameMint: true }), { wallet: { lastPrice: () => ({ rate: 76900, at: Date.now() + 600000, ageMs: 0 }),
    priceTooOld: () => true, tapQuote: () => Promise.resolve('ok') } });
  add('card: the receiver refuses a price too old', (a) => a.tapPriceOffered('{"id":"r1"}'), { wallet: {
    readQuote: () => ({ id: 'r1', usd: 500, sats: 6502, theirRate: 76900, myRate: 0, myRateAgeMs: 0, differsPct: null,
      theirAgeMs: TWO_DAYS, theirSeenAt: 1, tooOld: true, myTooOld: false, forUnit: 'usd' }),
    tapTerms: () => Promise.resolve('ok') } });
  add('card: blocked, a retry and a second button', (a) => a.blockedCard('netLost', { retry: 'RETRY', go() {}, also: { label: 'LATER', tap() {} } }));
  // the tone that asks rather than reports: the Tor banner's card, and SECURE FOXY
  add('card: the Tor banner explains itself', (a) => a.blockedCard('torConnection', {
    tone: 'ask', title: 'TOR CONNECTION',
    reason: 'Tor is a privacy network that hides your IP address while you use Foxy.',
  }));
  // the same card from the shield's tap, which carries the words the shield no longer says: here, that the IP address is exposed
  add('card: the shield\u2019s tap, IP exposed, says so in words', (a) => a.renderVals().torBanner(), { wallet: { privacy: () => ({
    tor: 'connecting', progress: 0, everUp: false, unprotected: true, offline: false, network: 'wifi', orbot: 'none', vpn: false, orbotKey: false }) } });
  // the same, from the pill that says SIGN IN TO WI-FI (Android's captive-portal flag)
  add('card: the pill\u2019s tap, the Wi-Fi needs a sign-in', (a) => a.routePillVals(a.renderVals()).deltaTap(), { wallet: { privacy: () => ({
    tor: 'connecting', progress: 0, everUp: false, unprotected: false, offline: true, network: 'wifi', orbot: 'none', vpn: false, orbotKey: false,
    captive: true }) } });
  add('card: secure Foxy, three ways', (a) => a.blockedCard('secureFoxy', {
    tone: 'ask', title: 'SECURE FOXY',
    reason: 'You have bitcoin in Foxy now. What should stand in front of it?',
    chip: 'Face ID also guards your twelve words. With no protection, nothing does.',
    retry: 'USE FACE ID', go() {},
    shut: { label: 'SET A FOXY PIN', tap() {} },
    also: { label: 'NO PROTECTION', tap() {} },
  }));
  // (the card that offered USE CASHU for an invoice of this mint's own is gone since 2026-11-01: such an invoice goes straight to the confirmation)
  add('card: invalid signatures at a claim', (a) => a.badSignatureCard('mint.example.com', 'claim'));
  add('card: invalid signatures at a payment', (a) => a.badSignatureCard('', 'pay'));
  add('card: invalid signatures, elsewhere', (a) => a.badSignatureCard(null, 'swap'));
  add('card: paid, not collected, bad signatures', (a) => a.showStuckInvoice({ quote: 'q1', mint: MINT, amount: 2100, unclaimed: { badSignatures: true } }));
  add('card: paid, not collected, refused', (a) => a.showStuckInvoice({ quote: 'q2', mint: MINT, amount: 2100, unclaimed: { refused: 3, reason: 'outputs already signed' } }));
  add('card: paid, not collected yet', (a) => a.showStuckInvoice({ quote: 'q3', mint: MINT, amount: 2100, unclaimed: { refused: 1, reason: 'busy' } }));
  // with no route nothing is being tried, so the card does not say retrying (11-cards.js `stuckRetryCard`)
  add('card: paid, not collected yet, no connection', (a) => a.showStuckInvoice({ quote: 'q4', mint: MINT, amount: 2100, unclaimed: { unsent: true, reason: 'Foxy is not connected to Tor.' } }),
    { wallet: { routeOpen: () => false } });
  /* Both phones offline: the only card in Foxy that decides whether money is
   * taken. Pinned as a picture because its words are the whole protection. */
  add('card: both offline, high risk', (a) => { a.offlineRiskCard({ sats: 4900 }); });
  add('card: both offline, a small amount', (a) => { a.offlineRiskCard({ sats: 64 }); });
  add('card: a trusted payment was taken back', (a) => a.trustLostCard({ sats: 4900 }));
  /* No exact change: asked, never assumed — and the wording turns on whether
   * the difference can come back at all. */
  add('card: no exact change, both offline', (a) => {
    a.overpayCard({ asked: 4, pay: 32, over: 28, changeComesBack: false }); });
  add('card: no exact change, change comes back', (a) => {
    a.overpayCard({ asked: 100, pay: 128, over: 28, changeComesBack: true }); });
  add('card: they did not take it', (a) => a.blockedCard('netLost', {
    tone: 'warn', title: 'THEY DID NOT TAKE IT',
    reason: 'You are both offline, so this phone cannot give change. Send exactly 4 sats, or one of you get online.',
    chip: 'Your 32 sats are still yours.',
    retry: 'SHOW THEM A TOKEN', go() {}, shut: { label: 'CLOSE', tap() {} } }));
  add('card: claim failed, already spent', (a) => a.claimFailed(new Error('Token already spent')));
  add('card: claim failed, ecash this phone already took', (a) => a.claimFailed(Object.assign(new Error('Token already spent'),
    { foxyMine: true, foxyTakenAt: 0, foxyTakenSats: 1156 })));
  add('card: claim failed, locked', (a) => a.claimFailed(new Error('P2PK: locked to another key')));
  add('card: claim failed, the network, again', (a) => a.claimFailed(new Error('timed out'), () => {}));
  add('card: claim failed, invalid signatures', (a) => a.claimFailed(new Error('DLEQ verification failed')));
  add('card: a test mint', (a) => a.custodyNotice(), { wallet: { mintHost: () => 'testnut.cashu.space' } });
  add('card: mint not answering', (a, w) => {
    w.localStorage.setItem('foxy.cashu.proofs.' + OTHER, JSON.stringify([{ amount: 64 }, { amount: 8 }]));
    a.mintDownNotice(OTHER);
    w.localStorage.removeItem('foxy.cashu.proofs.' + OTHER);
  });
  add('card: a lot at one mint', (a, w) => {
    w.localStorage.setItem('foxy.cashu.proofs.' + MINT, JSON.stringify([{ amount: 131072 }]));
    w.localStorage.removeItem(a.SPREAD_KEY);
    a._readyAt = 0;
    a.spreadNudge();
    w.localStorage.removeItem('foxy.cashu.proofs.' + MINT);
    w.localStorage.removeItem(a.SPREAD_KEY);
  });
  // (no passcode card: never shown since 2026-11-22, the keeper's word)
  add('card: ecash set aside', (a) => a.offerQuarantine());
  add('card: ecash set aside, no mint known', (a) => a.offerQuarantine(), { wallet: { quarantinedUnknown: () => 5000 } });
  // (clearing history asks twice, with cards, 14-reconcile-seed-restore.js `askClear`: the unclaimed-ecash card comes after both YESes, `clearHistoryNow`)
  add('card: unclaimed ecash before clearing history', async (a) => { a.clearHistoryNow(); await wait(20); });
  const yes = (a) => { const b = Array.from(a._blockedEl.querySelectorAll('div')).find((d) => d.textContent === 'YES, DELETE' && !d.children.length); if (b) b.click(); };
  add('card: clear history, are you sure', (a) => a.askClear('history'));
  add('card: clear history, are you triple sure', (a) => { a.askClear('history'); yes(a); });
  // the Ecash ID (26o-cashu-id.js): MY ECASH ID's code with SHARE, and the card a pasted one asks with
  const CID_TEXT = 'foxyid1' + 'A'.repeat(94);
  // tips at the till (26p-till-tips.js): the questions, a group row's share, a code's name, a code again with END, and END's ask
  // (ACCEPT TIPS? itself is a screen now: with the screens, 'tillTips')
  add('card: TIPS GO TO', (a) => { a.tillTipsAsk(null, () => {}, () => {}); a.tillTipsAskTo(); });
  // POINT OF SALE with no lock: SET A LOCK FIRST, with CREATE PIN and USE FACE ID (26m-till.js `tillGate`)
  add('card: SET A LOCK FIRST, with CREATE PIN and USE FACE ID', (a) => a.tillGate(() => {}, 'To open the till.'),
    { wallet: { screenLocked: () => false, pinIsSet: () => false, pinSet() {}, setSeedProtection: () => Promise.resolve() } });
  add('card: PASTE AN ECASH ID', (a) => a.tillIdPaste());
  add('card: a share of the group', (a) => { a.setState({ tillGroup: [{ id: 'g1', nostr: '1'.repeat(64), name: 'Ana', pct: 60 }] }); a.tillGroupRow('g1'); });
  add('card: NAME THIS CODE?', (a) => a.tillCodeAdd());
  add('stage: a cashier code again, with END', (a) => a.tillCodeOpen({ id: 'a1', text: 'https://getfoxy.io/till#AAAA', exp: 1793159200, tips: { on: true, to: 'one', names: ['Ana'] } }, 'Front'));
  add('card: END THIS CODE?', (a) => a.tillCodeEndAsk({ id: 'a1' }, 'Front'));
  add('stage: MY ECASH ID', (a) => a.cidShowCode(CID_TEXT));
  // several IDs (the keeper's layout of 2026-11-27): X, the title and HISTORY; the keeper's words; the code; its name with the pencil; SHARE
  const CID_LIST = [{ index: 7, name: 'Ecash ID 7', named: false, created: Date.UTC(2026, 10, 7, 9, 0), paid: Date.UTC(2026, 10, 8), shown: 0, from: '' },
    { index: 4, name: 'Tip jar', named: true, created: Date.UTC(2026, 10, 4, 18, 30), paid: Date.UTC(2026, 10, 3), shown: 0, from: 'Bob' },
    { index: 0, name: 'Ecash ID 0', named: false, created: 0, paid: 0, shown: 1, from: '' }];
  const CID_GOT = { 7: [{ dir: 'in', settled: true, cid: 'in', cidIx: 7, sats: 2100, rate: 60000 }, { dir: 'in', settled: true, cid: 'in', cidIx: 7, unit: 'usd', amount: 150, sats: 0 }],
    4: [{ dir: 'in', settled: true, cid: 'in', cidIx: 4, sats: 500, rate: 80000 }] };
  const CID_W = { cashuIdList: () => CID_LIST, cashuIdReceived: () => CID_GOT };
  add('stage: MY ECASH ID, a fresh one', (a) => a.cidShowCode(CID_TEXT, { index: 12, name: '', fresh: true }), { wallet: CID_W });
  add('stage: MY ECASH ID, the first one', (a) => a.cidShowCode(CID_TEXT, { index: 0, name: '', fresh: true }), { wallet: { cashuIdList: () => [] } });
  add('stage: MY ECASH ID, a named one', (a) => a.cidShowCode(CID_TEXT, { index: 4, name: 'Tip jar', fresh: false }), { wallet: CID_W });
  add('stage: MY ECASH ID, one shown again with no name', (a) => a.cidShowCode(CID_TEXT, { index: 7, name: '', fresh: false }), { wallet: CID_W });
  add('card: NAME THIS ID?', (a) => a.cidKeepAsk(CID_TEXT, { index: 12, name: '' }), { wallet: { cashuIdName: () => 'x' } });
  // a long name (39 characters; at most 40), cut with an ellipsis
  add('stage: MY ECASH ID, a long name', (a) => a.cidShowCode(CID_TEXT, { index: 9, name: 'The Saturday market stall by the bridge', fresh: false }), { wallet: CID_W });
  // MY IDS is a full screen now (SWITCH MINT's tiles in `cidList` mode), no card
  v.push(['screen: MY IDS', { wallet: CID_W, state: Object.assign({ screen: 'switchMint', stack: ['home'], cidList: true }, LIVE) }]);
  // (outside audit 2, M1) the fingerprint is the wallet's (`cashuIdPrint`): a fixed one here, as it is drawn
  const CID_PRINTS = { wallet: { cashuIdPrint: (t) => (String(t).indexOf('02') === 0 ? 'Zq7v Lm0p 9aB2' : 'k3Xq 9aB2 Lm0p') } };
  add('card: NAME THIS CONTACT?', (a) => a.cidNameAsk(CID_TEXT, ''), CID_PRINTS);
  add('card: NAME THIS CONTACT?, a contact already', (a) => a.cidNameAsk(CID_TEXT, 'Alice'), CID_PRINTS);
  add('card: SAME NAME', (a) => a.cidSameNameCard(CID_TEXT, 'Alice', { name: 'Alice', handle: 'x', cid: { id: '02' + 'a'.repeat(64) } }), CID_PRINTS);
  add('card: your own Ecash ID', (a) => a.cidAddAsk(CID_TEXT), { wallet: { cashuIdCheck: () => Promise.resolve({ own: true, name: '' }) } });
  // a version 1 string, with no signature of the ID's own: not an Ecash ID
  add('card: a version 1 Ecash ID', (a) => a.cidAddAsk(CID_TEXT), { wallet: { cashuIdCheck: () => Promise.reject(new Error('That is not an Ecash ID.')) } });
  // a payment to the Ecash ID at a mint this phone does not use: its three answers and the tick, too small, in dollars; and SETTINGS > OTHER MINTS
  const CID_OFFER = { key: 'cid:k1', name: 'Carol', mint: 'https://home.example.com', host: 'home.example.com', unit: 'sat', amount: 300, at: 0, drop: 0,
    back: true, lands: 290, toUnit: 'sat', fee: 10, why: '', small: false, others: 0, total: 300, choice: '' };
  add('card: paid at another mint', (a) => a.cidOfferCard(CID_OFFER));
  // as it arrives: nothing asked of any mint yet, so no fee; BRING IT HOME asks it first (red team EID-P2)
  add('card: paid at another mint, not quoted yet', (a) => a.cidOfferCard(Object.assign({}, CID_OFFER,
    { lands: 0, fee: 0, toUnit: '', unquoted: true })));
  add('card: paid at another mint, too small to bring home, from an unnamed payer', (a) => a.cidOfferCard(Object.assign({}, CID_OFFER,
    { name: '', back: false, amount: 5, total: 5, lands: 0, fee: 0, small: true, why: 'Too small to bring home: the fee would take all of it.' })));
  add('card: paid at another mint, dollars that land as sats, with another waiting', (a) => a.cidOfferCard(Object.assign({}, CID_OFFER,
    { unit: 'usd', amount: 300, others: 1, total: 450, toUnit: 'sat', lands: 5800, fee: 6 })));
  add('card: other mints', (a) => a.cidChoicesCard(), { wallet: { cashuIdChoices: () => [{ host: 'forge.flashapp.me', choice: 'home' }, { host: 'home.example.com', choice: 'keep' }],
    cashuIdChoiceClear: () => [] } });
  // a payment to the ID key itself, unblinded
  // the reminder after 15 days away (26o-remind.js): the card asked once
  add('card: remind you?', (a) => a.remindAskCard());
  const CID_BARE = { key: 'cid:b1', name: '', mint: 'https://home.example.com', host: 'home.example.com', unit: 'sat', amount: 15, at: 0, refund: false };
  add('card: paid to your ID key', (a) => a.cidBareCard(CID_BARE));
  add('card: paid to your ID key, by a named payer', (a) => a.cidBareCard(Object.assign({}, CID_BARE, { name: 'Bob' })));
  add('price error bar', (a) => a.showPriceError());
  add('sheet: type a mint', (a) => a.typeMint());
  add('sheet: a note', (a) => a.noteSheet('dinner', () => {}));
  add('sheet: a token note', (a) => a.editTokenNote());
  add('loader: melt', (a) => a.showMelt('Claiming at a new mint…'));
  /* BACKUP opens the phone's screen and keeps a sheet around it (verify is
   * the phone's quiz, and draws nothing here), and RESTORE has one button that
   * asks the phone for the words. */
  add('overlay: the seed phrase', (a) => a.showSeed());
  add('overlay: PIN entry', (a) => a.pinOverlay({ title: 'ENTER YOUR PIN', subtitle: 'To turn the lock off.', cta: 'TURN OFF', onCancel() {}, onSubmit() {} }));
  add('overlay: PIN set-up', (a) => a.pinSetup(() => {}));
  // the same pad asking for a card's PIN, and for an amount with a second answer (26f-flashcard.js)
  add('overlay: a card\u2019s PIN, to pay, after a wrong one', (a) => a.fcAskPin({ title: 'CARD PIN', subtitle: 'To pay $0.43 (\u20bf500). The card\u2019s owner types its PIN here.', warn: 'Wrong PIN. 2 tries left.', cta: 'PAY $0.43' }, () => {}));
  /* The card tap screens (26h-tap-screen.js, the keeper's 1a to 1g), one view for each state of the screen behind the sheet, each
   * flow's words, and the screens of the family that come before and after the sheet (GETTING READY, CHECKING, TAP AGAIN). */
  const behind = (o, fn) => (a) => { a.FC_TAP_REMOVE_MS = 1500; a._fcTapO = Object.assign({ amount: '$25.75', flow: 'pay' }, o || {}); a.fcStage('hold'); if (fn) fn(a); };
  const link = (a, stage) => a.fcTapEvent({ stage, text: '' });
  add('stage: 1a tap to pay', behind());
  add('stage: 1c paying', behind({}, (a) => link(a, 'connected')));
  add('stage: 1c paying, signed with the card still there', behind({}, (a) => { link(a, 'connected'); a.fcStage('mint'); }));
  // (REMOVE gives way to CHECKING a second and a half after the card signed: held here, so the view does not move with the clock)
  add('stage: 1d checking, the card just let go', behind({}, (a) => { a.FC_TAP_REMOVE_MS = 3600 * 1000; link(a, 'connected'); a.fcStage('checking'); }));
  // the mint not heard from once the card is gone: CHECKING, and after the wait the CHECKING screen makes (58 seconds), STILL CHECKING
  add('stage: 1d checking', behind({}, (a) => { link(a, 'connected'); a.fcStage('checking'); a._fcTapO.t.goneAt = Date.now() - 5000; a.fcTapDraw(); }));
  add('stage: 1d still checking', behind({}, (a) => { link(a, 'connected'); a.fcStage('checking'); a._fcTapO.t.goneAt = Date.now() - 100000; a.fcTapDraw(); }));
  add('stage: 1a tap for change', behind({ look: 'receive', flow: '' }));
  add('stage: 1g card lost, before it signed', behind({}, (a) => { link(a, 'connected'); link(a, 'lost'); }));
  add('stage: 1g card lost, its change still to go on', behind({}, (a) => { link(a, 'connected'); a.fcStage('mint'); link(a, 'lost'); }));
  add('stage: 1a enter pin', behind({}, (a) => { link(a, 'connected'); a.fcTapPin(); }));
  add('stage: 1a tap to pay, no amount', behind({ amount: '' }));
  // the amount the card is asked for, large over the sheet, and never wrapped or cut: the keeper's $2, and the longest in each currency
  add('stage: 1a tap to pay, $2', behind({ amount: '$2.00' }));
  add('stage: 1a tap to pay, a long amount in sats', behind({ amount: '\u20bf1,234,567' }));
  add('stage: 1a tap to pay, a long amount in dollars', behind({ amount: '$9,999.99' }));
  // the other flows' words, 1a and 1c
  add('stage: 1a tap to load', behind({ flow: 'load', amount: '$1.00' }));
  add('stage: 1c receiving', behind({ flow: 'load', amount: '$1.00' }, (a) => link(a, 'connected')));
  add('stage: 1d charging', behind({ flow: 'load', amount: '$1.00' }, (a) => { a.FC_TAP_REMOVE_MS = 3600 * 1000; link(a, 'connected'); a.fcStage('checking'); }));
  // a read shows the card turning, asked for and while it is read; CARD LOST and the check do not
  add('stage: 1a tap to read, the card turning', behind({ flow: 'read', amount: '' }));
  add('stage: 1c reading, the card turning', behind({ flow: 'read', amount: '' }, (a) => link(a, 'connected')));
  add('stage: 1g card lost on a read, no card shown', behind({ flow: 'read', amount: '' }, (a) => { link(a, 'connected'); link(a, 'lost'); }));
  // the screen a tapped card opens to the site, its picture the card on its turntable
  add('stage: FOXY CARD, visit the website, the card turning', (a) => a.stageScreen('cardLearn', { art: 'cardspin', title: 'FOXY CARD',
    body: 'A Foxy Card holds your ecash. Tap it to another phone to pay, with no phone of your own.', above: 'VISIT WEBSITE', aboveGo() {}, button: 'DONE' }));
  add('stage: 1a tap to withdraw', behind({ flow: 'withdraw' }));
  add('stage: 1a tap to set up', behind({ flow: 'setup', amount: '' }));
  add('stage: checking a card payment', (a) => { a.fcChecking('card-x', { paying: true, taken: true, tapAmount: '$15.25' }); clearTimeout(a._fcCheckT); },
    { wallet: { cardSession: () => Promise.resolve(), cardSettle: () => new Promise(() => {}) } });
  /* The keeper's card tap animations (26h-tap-anim.js), each stage held where the view puts it: the card felt, then the stage set and drawn
   * (`anim`), and DONE as it is drawn over what comes next once the tap is over (`done`). */
  const anim = (o, seg, fn) => behind(o, (a) => {
    link(a, 'connected');
    if (fn) fn(a);
    const A = a._fcAnim;
    if (A && seg !== undefined) { A.seg = seg; clearTimeout(A.t); A.t = null; a.fcTapDraw(); }
    if (A) { clearTimeout(A.t); A.t = null; }
  });
  const done = (o, fn) => behind(o, (a) => { link(a, 'connected'); if (fn) fn(a); const A = a._fcAnim; a.hideStage('card'); a.fcAnimDone(A); a.fcAnimGhost(A); a.fcAnimEnd(); });
  const SU = { flow: 'setup', amount: '' }, LD = { flow: 'load', amount: '$20.00' }, PY = { flow: 'pay', paying: true, amount: '$4.00' };
  add('anim: set-up, preparing card', anim(SU, 0));
  add('anim: set-up, writing pin', anim(SU, 1));
  add('anim: set-up, writing limits', anim(SU, 2));
  add('anim: set-up, claiming ownership', anim(SU, 3));
  add('anim: set-up, done', done(SU));
  add('anim: add cash, preparing card', anim(LD, 0));
  add('anim: add cash, adding cash', anim(LD, 1));
  add('anim: add cash, verifying', anim(LD, 2));
  add('anim: add cash, done', done(LD));
  add('anim: pay, paying, one bar', anim(PY, 0, (a) => a.fcAnimProgress({ step: 'payplan', change: false, waitMs: 0 })));
  add('anim: pay, done as the card is let go', anim(PY, undefined, (a) => { a.FC_TAP_REMOVE_MS = 3600 * 1000; a.fcAnimProgress({ step: 'payplan', change: false, waitMs: 0 }); a.fcAnimReleased(false); a.fcStage('checking'); }));
  add('anim: pay with change, paying, three bars', anim(PY, 0, (a) => a.fcAnimProgress({ step: 'payplan', change: true, waitMs: 0 })));
  add('anim: pay with change, making change', anim(PY, undefined, (a) => { a.FC_TAP_REMOVE_MS = 3600 * 1000; a.fcAnimProgress({ step: 'payplan', change: true, waitMs: 0 }); a.fcAnimReleased(true); a.fcStage('checking'); }));
  add('anim: pay with change, tap behind phone for the change', behind(PY, (a) => {
    link(a, 'connected'); a.fcAnimProgress({ step: 'payplan', change: true, waitMs: 0 }); a.fcAnimReleased(true); a.FC_TAP_REMOVE_MS = 3600 * 1000; a.fcStage('checking');
    const A = a._fcAnim; a.fcAnimTapEnd(a._fcTapO, true); a.fcAnimPaid(true, false); a.hideStage('card');
    a._fcTapO = { look: 'receive', amount: '$4.00' }; a.fcStage('receive'); clearTimeout(A.t); A.t = null;
  }));
  add('anim: pay with change, adding change', behind(PY, (a) => {
    link(a, 'connected'); a.fcAnimProgress({ step: 'payplan', change: true, waitMs: 0 }); a.fcAnimReleased(true); a.FC_TAP_REMOVE_MS = 3600 * 1000; a.fcStage('checking');
    const A = a._fcAnim; a.fcAnimTapEnd(a._fcTapO, true); a.fcAnimPaid(true, false); a.hideStage('card');
    a._fcTapO = { flow: 'change', look: 'receive', amount: '$4.00' }; a.fcStage('hold'); link(a, 'connected'); clearTimeout(A.t); A.t = null;
  }));
  add('anim: a change tap of its own, adding change', anim({ flow: 'change', look: 'receive', amount: '$0.40' }, 0));
  add('anim: a till payment by a card read as OCEAN', anim(PY, 0, (a) => a.fcTapSeen('008')));
  add('anim: a card of its own screen drawn as RETRO before it is read', (a) => {
    // (the card on its own screen, as the animation reads it as the tap begins; the state as it was once the tap is up)
    const s0 = a.state;
    a.state = Object.assign({}, s0, { screen: 'flashcard', fc: { design: '009' } });
    a.FC_TAP_REMOVE_MS = 1500; a._fcTapO = Object.assign({}, LD); a.fcStage('hold');
    a.state = s0;
    link(a, 'connected'); const A = a._fcAnim; if (A) { clearTimeout(A.t); A.t = null; }
  });
  add('stage: 1b getting ready', (a) => a.fcFamilyScreen('cardReady', { screen: '1b', title: 'GETTING READY', amount: '$1.00', dots: 'slow', plain: { label: 'CLOSE', go() {} } }));
  add('stage: 1e tap again, a load', (a) => { a.fcOwedSum = () => ({ unit: 'sat', amount: 3550 }); a.fcOwedAfterPaying = () => false; a.fcStillWaiting({}); },
    { wallet: { cardSession: () => Promise.resolve() } });
  // money made for a card between its taps, the last sheet cancelled (26f-flashcard.js `fcNotYet`): TRY AGAIN and LATER; and TRY AGAIN at another card
  add('card: not on the card yet, the last sheet cancelled', (a) => a.fcNotYet({ only: 'k1' }), { wallet: { cardSession: () => Promise.resolve(), cardOwed: () => [{ card: 'k1', kind: 'load', sats: 600 }] } });
  add('card: not on the card yet, another card at try again', (a) => a.fcNotYet({ only: 'k1', other: true }), { wallet: { cardSession: () => Promise.resolve(), cardOwed: () => [{ card: 'k1', kind: 'load', sats: 600 }] } });
  // a payment's change tap, its sheet cancelled (`fcNotYet`, `changeNotYet`), and its TRY AGAIN at another card
  add('card: change not on the card yet', (a) => a.fcNotYet({ changeNotYet: true }), { wallet: { cardSession: () => Promise.resolve(), cardOwed: () => [{ card: 'k1', kind: 'change', sats: 600 }] } });
  // a no-PIN payment's change tap put the card's own change on, and the rest needs its PIN: asked once, over PAID (`fcChangeTail`, the card-tail fix)
  // (REST OF THE CHANGE NEEDS THE PIN is gone, the keeper 2026-11-27: no PIN for change pieces; the tail's line is a toast, `fcChangeTail`)
  add('card: change not on the card yet, another card at try again', (a) => a.fcNotYet({ changeNotYet: true, other: true }), { wallet: { cardSession: () => Promise.resolve(), cardOwed: () => [{ card: 'k1', kind: 'change', sats: 600 }] } });
  add('stage: 1f tap again, a payment', (a) => a.fcFailed(Object.assign(new Error('Card taken away too soon.'), { card: 'gone', tapAmount: '$15.25' }), { paying: true, taken: true, again() {} }),
    { wallet: { cardSession: () => Promise.resolve() } });
  // a limit's first step (no daily limit is asked for), what making this phone a card's owner says, and what a till says when a card cannot cover a payment
  add('card: set per tap limit, the warning', (a) => a.fcLimitAsk(() => {}));
  add('card: set no PIN limit, the warning', (a) => a.fcLimitAsk(() => {}, 'nopin'));
  /* A card's set-up from software 1.21 (26j-card-wheel.js): the PIN pad for a card set up for somebody else (its two amounts are SET AMOUNT
   * and MAX PER SECOND, above, with no question first); then the card of a holder with no phone (1.22): TIE OWNERSHIP's warning. */
  add('overlay: CREATE A PIN, for a card set up for its holder', (a) => a.fcSetUpSteps({ other: true, unit: 'sat', run() {} }));
  add('card: connect to phone, straight to the card PIN', (a) => { a.state.fc = { balance: 0, count: 0 }; a.fcGuestTie(); });
  add('card: restore lost card, a phone that loaded none', (a) => a.fcRestoreLost(), { wallet: { cardSession: () => Promise.resolve(), cardsList: () => [] } });
  // a card of software before 1.16 is asked for a PIN when it is set up (a card of 1.16 and on is not: it is set up with none), and the pad that adds a PIN says what a card with none is
  // (at a mint whose currencies this phone knows: a set-up does not begin where it knows none, 26j-card-wheel.js `fcSuMintUnits`)
  add('overlay: a new card\u2019s PIN, for a card of software before 1.16', (a) => { a.state.fc = { noPinKnown: false, pinSet: false, setUp: false }; a.fcSetUp(); },
    { wallet: { mintUnits: () => ['sat'] } });
  // a till whose first tap, with no PIN, found the card wants one
  add('overlay: a card\u2019s PIN, for the second tap', (a) => a.fcPayAsk(500));
  // the limit on one tap has a warning and a confirmation of its own (LIMITS' rows are the fcLimits views)
  add('card: set per tap limit on a card of 1.12, the warning', (a) => { a._fcCard = { info: { format: 4, shaped: false } }; a.fcLimitAsk(() => {}, true); });
  // the card that makes its own change is shown the rule played out; recorded as it stands once it has played
  // RESET CARD (software 1.17): the warning, with and without money on the card, and the PIN of a locked one
  add('card: reset, the warning', (a) => { a.state.fc = { resetKnown: true, owner: true, ownedHere: true, balance: 0 }; a.fcReset(); });
  add('card: reset, the warning with money on the card', (a) => { a._fcCard = {}; a.state.fc = { resetKnown: true, owner: true, ownedHere: true, balance: 2048, mint: MINT }; a.fcReset(); },
    { wallet: { cardSession: () => Promise.resolve(), mintHost: () => 'mint.minibits.cash/Bitcoin' } });
  add('overlay: a locked card\u2019s PIN, to reset it', (a) => { a.state.fc = { resetKnown: true, owner: true, ownedHere: false, locked: true, pinSet: true, setUp: true, balance: 0 }; a.fcResetGo(); });
  add('card: reset, the money came off and the reset did not', (a) => a.blockedCard('fc-reset-part', { tone: 'warn', title: 'EMPTY, BUT NOT RESET',
    reason: '$1.31 (\u20bf2,048) came off the card into this phone. The card is not reset yet: tap it again to finish.', chip: 'Hold it still until the phone says to remove it.',
    retry: 'TAP CARD', go: () => {}, shut: { label: 'LATER' } }));
  // FOXY CARD on the send screen: the PIN of a card that has one, for the second tap
  add('overlay: a card\u2019s PIN, to put money on it from the send screen', (a) => a.fcSendAsk(500));
  // the card's own log, opened from its line on the card's screen
  add('card: this card\u2019s own log', (a) => { a.state.fc = { log: { taps: 41, sats: 213400, refused: 0, tampers: 0, since: { taps: 2, sats: 15360, refused: 0, tampers: 0 },
    last: [{ time: 4102358400, sats: 12288, pieces: 2, refused: 0, tamper: false }, { time: 4102354800, sats: 3072, pieces: 2, refused: 0, tamper: false }] } }; a.fcLogCard(); });
  add('card: this card\u2019s own log, a tap made without the PIN', (a) => { a.state.fc = { log: { taps: 41, sats: 213400, refused: 0, tampers: 0, since: { taps: 2, sats: 15360, refused: 0, tampers: 0 },
    last: [{ time: 4102358400, sats: 12288, pieces: 2, refused: 0, tamper: false, noPin: true }, { time: 4102354800, sats: 3072, pieces: 2, refused: 0, tamper: false, noPin: false }] } }; a.fcLogCard(); });
  add('card: tamper on this card', (a) => { a.state.fc = { log: { taps: 42, sats: 213400, refused: 5, tampers: 1, since: { taps: 1, sats: 0, refused: 5, tampers: 1 },
    last: [{ time: 4102358460, sats: 0, pieces: 0, refused: 5, tamper: true }, { time: 4102358400, sats: 12288, pieces: 2, refused: 0, tamper: false }] } }; a.fcLogCard(); });
  // the log of a card of software 1.15: each tap at the time the phone that tapped it told the card, with the block the card had beside it
  add('card: this card\u2019s own log, software 1.15', (a) => { a.state.fc = { headers: true, clockAhead: 0, log: { taps: 41, sats: 213400, refused: 0, tampers: 0, since: { taps: 2, sats: 15360, refused: 0, tampers: 0 },
    last: [{ time: 4102358400, told: 4102358437, sats: 12288, pieces: 2, refused: 0, tamper: false, clock: false }, { time: 4102358400, told: 0, sats: 3072, pieces: 2, refused: 0, tamper: false, clock: false },
           { time: 0, told: 4102354800, sats: 0, pieces: 0, refused: 0, tamper: false, clock: false, loads: 3, loaded: 640 }] } }; a.fcLogCard(); });
  add('card: tamper on this card, software 1.15: a run of refusals, and nothing about a clock', (a) => { a.state.fc = { headers: true, clockAhead: 0, log: { taps: 42, sats: 213400, refused: 5, tampers: 1, since: { taps: 1, sats: 0, refused: 5, tampers: 1 },
    last: [{ time: 4102358400, told: 4102358460, sats: 0, pieces: 0, refused: 5, tamper: true, clock: false }] } }; a.fcLogCard(); });
  add('card: a till, over the card\u2019s per tap limit', (a) => a.fcFailed({ card: 'tap-limit', left: 2000, need: 4096, limit: 2000, turns: 0, message: 'x' }, { taken: true }));
  add('card: a till, over what is left of this tap', (a) => a.fcFailed({ card: 'tap-limit', left: 300, need: 512, limit: 2000, turns: 4102444800, message: 'x' }, { taken: true }));
  add('card: a per tap limit on a card whose software has none', (a) => a.fcFailed({ card: 'old-card', message: 'This card\u2019s software has no limit on one tap.' }, {}));
  add('card: a till, over the card\u2019s daily limit, with what is left today', (a) => a.fcFailed({ card: 'limit', left: 1200, need: 2000, limit: 5000, turns: 4102444800, message: 'x' }, { taken: true }));
  add('card: a till, over what a card can spend in a day', (a) => a.fcFailed({ card: 'limit', left: 5000, need: 9000, limit: 5000, turns: 4102444800, message: 'x' }, { taken: true }));
  add('card: another phone\u2019s card', (a) => a.fcFailed({ card: 'not-owner', message: 'x' }, {}));
  add('card: not a Foxy card, another signer\u2019s', (a) => a.fcFailed({ card: 'wrong-signer', message: 'That card keeps its time by another signer than this Foxy.' }, { taken: true }));
  add('card: a card\u2019s wrong PIN', (a) => a.fcFailed({ card: 'wrong-pin', tries: 2, message: 'Wrong PIN. 2 tries left.' }, { taken: true, again() {} }));
  add('card: a blocked card', (a) => a.fcFailed({ card: 'blocked', message: 'x' }, { taken: true }));
  add('card: not enough on the card', (a) => a.fcFailed({ card: 'not-enough', balance: 900, message: 'The card holds 900 sats.' }, { taken: true }));
  add('card: a card payment not made, no mint', (a) => a.fcFailed({ card: 'no-route', message: 'x' }, { taken: true, again() {} }));
  // a card at another mint than this phone\u2019s: what ADD FUNDS says, by what is on it and whose phone it is (26f-flashcard.js, fcOtherMint)
  const THERE = (over) => Object.assign({ key: '02' + 'a1'.repeat(30) + 'c3d4', balance: 0, count: 0, room: 64, pin: 'set', locked: false,
    hasRecord: true, limit: 0, day: null, owner: true, ownedHere: true, mint: 'https://forge.example/Bitcoin', recoverable: false, mine: false,
    first: 0, last: 0, check: 'none' }, over || {});
  // (a card with money on it, or one on another phone, is loaded at its own mint instead: the fcXlConfirm snapshots)
  add('card: a different mint, adding funds, an empty card, on its owner\u2019s phone', (a) => { a.state.fc = THERE(); a.fcOtherMint('Adding funds'); });
  // money from this phone onto a card at another mint: what is refused before anything is asked (26f-flashcard.js, fcXlOffline, fcXlSend)
  add('card: a card at another mint, loaded with no connection', (a) => a.fcXlOffline());
  add('card: a dollar card at another mint, the amount typed in sats', (a) => a.blockedCard('fc-xl-unit', { tone: 'warn', title: 'A DOLLAR CARD', reason: 'This card holds dollars. Type the amount in dollars.' }));
  /* DEPOSIT above the phone's balance (26f-flashcard.js `fcDepArrived`): the invoice's money in goes straight on to the card's PIN
   * pad (`fcDepLoad`), its pieces made while it is typed. */
  add('card: a deposit came in, its PIN asked', (a) => a.fcAddAskPin(5000, null, () => {}));
  add('card: a card at another mint, the melt refused', (a) => a.blockedCard('fc-xl-not', { tone: 'warn', title: 'NOT ON THE CARD', reason: 'The payment could not be routed. Nothing was taken.' }));
  /* A till with no route: a card that cannot pay it (too old to prove its money, unable to, or holding money the mint never
   * signed), and the price a card cannot make exactly. */
  add('card: too old to pay offline', (a) => a.fcFailed({ card: 'offline-old', message: 'This card is too old to pay a phone that is offline. Take this payment when this phone is online.' }, { taken: true }));
  add('card: cannot prove its money offline', (a) => a.fcFailed({ card: 'offline-unproven', message: 'This card cannot prove its money to a phone that is offline. Take this payment when this phone is online.' }, { taken: true }));
  add('card: holds money the mint did not sign', (a) => a.fcFailed({ card: 'fake', message: 'This card holds money the mint did not sign. Nothing was taken.' }, { taken: true }));
  add('card: under a week left, offline', (a) => a.fcFailed({ card: 'renew', message: 'This card\u2019s money runs out in less than 7 days, so this phone cannot take it while offline. Its owner renews it by tapping it on their phone.' }, { taken: true }));
  // a card's payment taken offline that did not settle: spent twice, gone back to its owner, or refused by a mint that changed
  add('card: a card payment went back', (a) => a.cardKeptLostCard({ id: 'card-1', sats: 592, cause: 'unwound', date: 4102444800 }));
  add('card: a card payment not settled', (a) => a.cardKeptLostCard({ id: 'card-1', sats: 592, cause: 'spent', date: 4102444800 }));
  add('card: a card payment not settled, the mint changed', (a) => a.cardKeptLostCard({ id: 'card-1', sats: 592, cause: 'retired', date: 4102444800 }));
  // or the mint would not take the card's signature at all, and a share of a bill it paid is open again
  add('card: a card payment not settled, its signature refused', (a) => a.cardKeptLostCard({ id: 'card-1', sats: 592, cause: 'retired', why: 'signature', date: 4102444800, shares: [0] }));
  // a dollar receive by card with no route, and this phone's price too old to work out the sats from
  /* A dollar receive with no route taps the card for dollars whatever the price (a dollar card pays them), and a bitcoin card,
   * read, is told why it was not asked for its sats: here, a price two days old (26f-flashcard.js, `fcFailed`). */
  add('card: the bitcoin price too old for a dollar receive by card', (a) => a.fcFailed(
    { card: 'wrong-unit', message: 'This card holds bitcoin here, not dollars.', cardUnit: 'sat', askUnit: 'usd' },
    { paying: true, taken: true, offline: true, dollarAsk: true, codeUp: false,
      usd: { cents: 100, bolt11: '', satsWhy: 'old', price: { rate: 64000, at: 1, ageMs: 2 * 86400000 } } }), { wallet: {
    privacy: () => ({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, offline: true, orbot: 'none', vpn: false, orbotKey: false }),
    cardSession: () => Promise.resolve(), cardOnline: () => false, cardOffline: () => true, convertOne: () => Promise.resolve(null),
    lastPrice: () => ({ rate: 64000, at: 1, ageMs: 2 * 86400000 }), priceTooOld: () => true } });
  // its owner's read, online, with under twenty days left: the renewal offered, and its PIN pad
  const RENEW_FC = { key: '02' + 'a1'.repeat(30) + 'c3d4', balance: 2048, count: 12, room: 52, pin: 'set', locked: false, hasRecord: true, setUp: true,
    pinSet: true, limit: 0, owner: true, ownedHere: true, mint: MINT, recoverable: true, mine: true, first: 4102444800, last: 4102444800, check: 'ok',
    // when the mint's word was had, far off and fixed, as the card screens' own views have it
    checkedAt: 4102358400000 };
  const RENEW_W = { cardSession: () => Promise.resolve(), cardOwed: () => [], cardsList: () => [], cardOnline: () => true };
  const RENEW_AT = { wallet: RENEW_W, state: Object.assign({ screen: 'flashcard', stack: [], fc: RENEW_FC }, LIVE) };
  add('card: renew this card, offered at its owner\u2019s read', (a, w) => {
    a._fcRefreshAsked = {};
    // nine days before its date, by the page's clock and the app's
    const now = w.Date.now;
    w.Date.now = () => (4102444800 - 9 * 86400) * 1000;
    try { a.fcRefreshMaybe({ key: RENEW_FC.key }); } finally { w.Date.now = now; }
  }, RENEW_AT);
  add('overlay: the renewal\u2019s PIN pad, fourteen days', (a) => { a._fcCard = { key: RENEW_FC.key, info: {}, pieces: [] }; a.fcRenew(); }, RENEW_AT);
  add('card: no change while offline', (a) => a.fcFailed({ card: 'inexact', message: 'This phone is offline, so it cannot give change, and this card does not hold pieces that make exactly 1000 sats. Pay an amount it can make, or pay when this phone is online.' }, { taken: true }));
  add('card: change waiting for a card', (a) => a.fcChangeWaiting(212));
  // a card payment is two taps: SEND, then RECEIVE its change, then COMPLETE
  add('card: tap to receive the change of a payment', (a) => a.fcChangeWaiting(212, 1180));
  add('card: a payment cut short, not paid', (a) => a.fcFailed({ card: 'interrupted', owed: 512, made: true, message: 'x' }, { paying: true, taken: true }));
  add('card: change the mint did not make yet', (a) => a.fcChangeLater(824, 200));
  add('card: a payment the card left part way through, not paid yet', (a) => { a.fcHeldClock = () => {}; a.fcHeldCard(1536, '1234', false); });
  add('card: a payment taken up again that the card could not finish', (a) => a.fcShortHeld({ balance: 1, still: 5, torn: 4, letGo: { sats: 72, made: true } }, 77));
  add('card: how a lost card is treated', (a) => a.fcSetUpKind('1234'), { wallet: { cardSession: () => Promise.resolve(), mintHost: () => 'mint.minibits.cash/Bitcoin' } });
  add('card: a payment the mint refused, the card to be tapped again', (a) => a.fcFailed({ card: 'putback', owed: 600, limited: true, message: 'x' }, { paying: true, taken: true }));
  add('card: a payment the mint refused, a card with no limit', (a) => a.fcFailed({ card: 'putback', owed: 88, limited: false, message: 'x' }, { paying: true, taken: true }));
  add('card: a withdrawal the mint refused', (a) => a.fcFailed({ card: 'putback', owed: 1024, limited: true, message: 'x' }, { taken: true }));
  /* A card that holds dollars: the refusals it can meet, said before its PIN, and those of a dollar card asked for sats
   * (26f-flashcard.js, `fcOtherUnit`; the figure it agrees to is the fcOuConfirm screen's, with the confirmations above). */
  add('card error, this card holds dollars', (a) => a.fcFailed({ card: 'wrong-unit', cardUnit: 'usd', message: 'This card holds dollars, so it is paid with the dollars wallet.' },
    { paying: true, taken: true }));
  add('card error, this card holds bitcoin (offline)', (a) => a.fcFailed({ card: 'wrong-unit', cardUnit: 'sat', askUnit: 'usd', message: 'This card holds bitcoin here, not dollars.' },
    { paying: true, taken: true, offline: true, dollarAsk: true, usd: { cents: 100, bolt11: '', satsWhy: 'build' } }));
  add('card error, this card holds bitcoin, before the dollar code', (a) => a.fcFailed({ card: 'wrong-unit', cardUnit: 'sat', askUnit: 'usd', message: 'This card holds bitcoin here, not dollars.' },
    { paying: true, taken: true, dollarAsk: true, codeUp: false, usd: { cents: 100, bolt11: '' } }));
  // (software 1.23: the rate guard, and two of its refusals in their own words, 26f-flashcard.js)
  add('card error, a card of software 1.23 asked for both currencies at once', (a) => a.fcFailed({ card: 'two-units', message: 'The card was asked to pay from both currencies at once. Nothing was taken.' },
    { paying: true, taken: true }));
  add('card error, a new currency on a card, not its owner\u2019s phone', (a) => a.fcFailed({ card: 'owner-unit', message: 'Only the card\u2019s owner can add a new currency to it.' }, {}));
  add('card error, no dollars at this mint', (a) => a.fcFailed({ card: 'no-dollars-here', cardUnit: 'usd', message: 'mint.minibits.cash does not issue dollars now, so this card cannot be used here.' },
    { paying: true, taken: true }));
  const USD_TERMS = { payUnit: 'usd', pay: 592, sats: 7000, rate: 84571, ageMs: 2 * 3600 * 1000, seenAt: 1, own: true, convert: true };
  add('overlay: a dollar card\u2019s PIN, for sats asked, at this phone\u2019s price', (a) => a.fcPayAsk(7000, true, false, null, null, null, USD_TERMS, 'usd'));
  add('overlay: a dollar card\u2019s PIN, for sats asked, at the mint\u2019s rate', (a) => a.fcPayAsk(7000, false, false, null, null, null,
    { payUnit: 'usd', pay: 593, sats: 7000, online: true }, 'usd'));
  add('overlay: a dollar card\u2019s PIN, for a dollar receive', (a) => a.fcPayAsk(0, false, false, null, null, { cents: 475, bolt11: '' }, null, 'usd'));
  const ASKED_OF = { card: 'other-unit', unit: 'usd', asked: 'sat', message: 'This card holds dollars here, not bitcoin.', mint: MINT, pinSet: false, noPinLeft: 0 };
  const PRICED = (over) => Object.assign({ cardSession: () => Promise.resolve(), twoUnits: () => true, mintUnits: () => ['sat', 'usd'],
    lastPrice: () => ({ rate: 84571, at: 1, ageMs: 2 * 3600 * 1000 }), priceTooOld: () => false, unitKeysOffline: () => true,
    centsFor: (n) => ({ sats: n, cents: 592, rate: 84571, at: 1, ageMs: 2 * 3600 * 1000 }), walletChoice: () => ({ hold: 'bitcoin', recv: 'sat', send: 'sat' }) }, over || {});
  add('card: no bitcoin price, for a dollar card', (a) => { a.state.wallet = 'sat'; a.fcOtherUnit(ASKED_OF, 7000, true, null); },
    { wallet: PRICED({ lastPrice: () => ({ rate: 0, at: 0, ageMs: 0 }) }) });
  add('card: the bitcoin price too old, for a dollar card', (a) => { a.state.wallet = 'sat'; a.fcOtherUnit(ASKED_OF, 7000, true, null); },
    { wallet: PRICED({ lastPrice: () => ({ rate: 84571, at: 1, ageMs: 25 * 3600 * 1000 }), priceTooOld: () => true }) });
  add('card: card not taken, no dollar keys seen', (a) => { a.state.wallet = 'sat'; a.fcOtherUnit(ASKED_OF, 7000, true, null); },
    { wallet: PRICED({ unitKeysOffline: () => false }) });
  add('stage: a dollar card asked for sats, the second tap', behind({ amount: '$ 5.92', amountSub: '\u20bf 7,000 at this phone\u2019s price, seen 2 hours ago' }));
  add('card: paid in dollars, the invoice not paid', (a) => a.fcBtcKept({ pay: 593, bolt11: 'lnbc1' }, null, 'The mint could not find a route.'));
  add('card: a dollar card\u2019s payment not settled', (a) => a.cardKeptLostCard({ id: 'card-2', unit: 'usd', amount: 592, sats: 0, cause: 'spent', date: 4102444800 }));
  add('card: TRANSFER of a card that is not this phone\u2019s', (a) => { a._fcCard = {}; a.state.fc = { unit: 'usd', balance: 2000, mint: MINT, key: '02' + 'a1'.repeat(30) + 'c3d4' }; a.fcSwitchMint(); },
    { wallet: { cardSession: () => Promise.resolve(), cardOwed: () => [] } });
  add('card: a dollar card cannot pay a bitcoin address', (a) => { a.state.fc = { unit: 'usd', balance: 2000, mint: MINT }; a.fcOutAddress('bc1qexample'); },
    { wallet: { cardSession: () => Promise.resolve(), connected: true } });
  v.push(['importSeed, the words on the phone', at('importSeed', {})]);
  v.push(['importSeed, on the phone, a finished scan', at('importSeed', {
    rsCandidate: 'candidate-1',
    rsRows: [
      { host: 'mint.minibits.cash', state: 'done', sats: 5000 },
      { host: 'down.example.com', state: 'failed' },
      { host: 'partial.example.com', state: 'done', partial: true, sats: 100 },
    ],
  })]);
  // money a card is owed from a payment it made from this phone, said at launch until a tap puts it on (26f-flashcard.js)
  add('card: your card has money waiting', (a) => a.fcMoneyWaiting(),
    { wallet: { cardSession: () => Promise.resolve(), cardOwed: () => [{ id: 'o1', card: '02' + 'a1'.repeat(31), sats: 32, kind: 'change', out: true, payment: 'onchain-q1' }] } });
  /* The Foxy Card screen of 2026-10-30: the card standing up, DEPOSIT and WITHDRAW, TRANSFER in its MENU above RESET and its flow
   * (the confirmation where the money becomes bitcoin, CARD MOVED), a dollar card, and the two lines a card connected with money on
   * it (software 1.24) and a TRANSFER cut short leave on the card's screen. */
  {
    // (a view here is a screen as `representative` has it: `put` takes its spec, and the card's fixtures are its own)
    const put = (label, spec) => v.push([label, spec]);
    const CARDS = (over) => Object.assign({ cardSession: () => Promise.resolve(), cardOwed: () => [], cardsList: () => [] }, over || {});
    const KEY_A = '02' + 'a1'.repeat(30) + 'c3d4';
    const FC = (over) => Object.assign({ key: KEY_A, balance: 2048, count: 12, room: 52, pin: 'set', locked: false,
      hasRecord: true, setUp: true, pinSet: true, limit: 0, day: null, owner: true, ownedHere: true, mint: MINT, recoverable: true, mine: true,
      first: 4102444800, last: 4102444800, check: 'ok', checkedAt: 4102358400000 }, over || {});
    const MOVE = (over) => Object.assign({ from: MINT, to: OTHER, unit: 'sat', have: 2048, sats: 2048, quote: null, fee: null, lands: 0, err: '', busy: false }, over || {});
    const QUOTE = (over) => Object.assign({ from: MINT, to: OTHER, unit: 'sat', toUnit: 'sat', converts: false, have: 2048, lands: 2026, cost: 2048,
      fees: { from: 4, lightning: 16, to: 2 }, worth: 2026, fee: 22 }, over || {});
    const UFC = (over) => FC(Object.assign({ unit: 'usd', balance: 2000, design: 'FX1', resetKnown: true, tap: { known: true, limited: true, limit: 2000, left: 2000, turns: 0 } }, over || {}));
    put('flashcard, a dollar card of the Foxy design, standing up, its limit under it', at('flashcard', { fc: UFC() }, { wallet: CARDS({ cardKnownHere: () => true }) }));
    put('flashcard, its MENU with TRANSFER above RESET', at('flashcard', { fc: UFC(), open0: true }, { wallet: CARDS({ cardKnownHere: () => true }) }));
    put('flashcard, a locked card, Locked under it', at('flashcard', { fc: UFC({ locked: true }) }, { wallet: CARDS() }));
    put('fcMoveConfirm, a dollar card to a mint with no dollars: the money becomes bitcoin', at('fcMoveConfirm', { fc: UFC(), fcMove: MOVE({ unit: 'usd', have: 2000, sats: 2000,
      quote: QUOTE({ unit: 'usd', toUnit: 'sat', converts: true, have: 2000, lands: 31156, cost: 1999, worth: 1994, fees: { from: 2, lightning: 3, to: 16 }, fee: 6 }) }) }, { wallet: CARDS() }));
    put('fcMoveConfirm, a dollar card to a mint with dollars', at('fcMoveConfirm', { fc: UFC(), fcMove: MOVE({ unit: 'usd', have: 2000, sats: 2000,
      quote: QUOTE({ unit: 'usd', toUnit: 'usd', have: 2000, lands: 1994, cost: 2000, worth: 1994, fees: { from: 2, lightning: 3, to: 1 }, fee: 6 }) }) }, { wallet: CARDS() }));
    put('paid, CARD MOVED, NOW AT the new mint', at('paid', { paidSays: 'CARD MOVED', paidUnit: 'usd', paidAmount: 1994, payOut: false, amount: '0', unit: 'SATS', asset: 'BITCOIN',
      paidPlace: { label: 'NOW AT', to: 'Flash Forge', dismiss: 'DONE' }, recv: { live: 'in' }, recvResolved: true }));
    put('flashcard, a TRANSFER not finished', at('flashcard', { fc: UFC({ balance: 0, count: 0 }) }, { wallet: CARDS({
      cardTransfers: () => ({ [KEY_A]: { from: MINT, to: OTHER, unit: 'usd', toUnit: 'usd', amount: 2000, stage: 'off', at: 0 } }) }) }));
    put('flashcard, a card of the beaker design, standing up', at('flashcard', { fc: UFC({ design: 'EL1' }) }, { wallet: CARDS() }));
  }
  // SEND > BANK ACCOUNT's question before a username (26q-bank.js)
  add('card: ALREADY HAVE AN ACCOUNT WITH STRIKE?', (a) => a.bankHaveAsk('strike'));
  /* FIND LOST MONEY and PROVE THIS PAYMENT (26zb-find-lost.js): each question, the paste card, an answer of each kind of
   * button, the found list, nothing found, the balance path with and without a cause no record explains, and the proof. */
  const FL = (a, scan) => { a._fl = { path: 'menu', answers: {}, scan: scan || null, scanRun: null, at: 'q1', began: 0 }; };
  add('card: FIND LOST MONEY, the first question while the checks run', (a) => a.flOpen());
  add('card: FIND LOST MONEY, the first question with something found', (a) => { FL(a, { items: [{ code: 'ln-in-paid', amount: 25000, unit: 'sat', mint: MINT, fix: { op: 'collect', ref: 'q1' } }] }); a.flQ1(); });
  add('card: FIND LOST MONEY, sent or received', (a) => { FL(a, { items: [] }); a.flQ2(); });
  add('card: FIND LOST MONEY, how was it sent', (a) => { FL(a, { items: [] }); a.flQ3('receive'); });
  add('card: FIND LOST MONEY, what they sent', (a) => { FL(a, { items: [] }); a.flAskPaste('ln', 'receive'); });
  add('card: FIND LOST MONEY, paid not collected', (a) => { FL(a); a.flAnswer({ code: 'ln-in-paid', amount: 25000, unit: 'sat', mint: MINT, fix: { op: 'collect', ref: 'q1' } }, {}); });
  add('card: FIND LOST MONEY, ecash not taken yet', (a) => { FL(a); a.flAnswer({ code: 'ecash-in-new', amount: 2100, unit: 'sat', mint: MINT, fix: { op: 'receive' } }, {}); });
  add('card: FIND LOST MONEY, ecash taken by someone else', (a) => { FL(a); a.flAnswer({ code: 'ecash-in-gone', amount: 2100, unit: 'sat', mint: MINT }, {}); });
  add('card: FIND LOST MONEY, the mint not answering', (a) => { FL(a); a.flAnswer({ code: 'mint-silent', mint: MINT, fix: { op: 'again' } }, {}); });
  add('card: FIND LOST MONEY, no record left: report', (a) => { FL(a); a.flAnswer({ code: 'no-record', report: true, mint: MINT }, {}); });
  add('card: FIND LOST MONEY, the receipt matches', (a) => { FL(a); a.flAnswer({ code: 'in-done', proof: true, at: Date.now() - 3600000 }, {}); });
  add('card: FIND LOST MONEY, found three things', (a) => { FL(a, { items: [
    { code: 'ln-in-paid', amount: 25000, unit: 'sat', mint: MINT, fix: { op: 'collect', ref: 'q1' } },
    { code: 'ecash-out-waiting', amount: 500, unit: 'sat', mint: MINT, hash: 'h1', fix: { op: 'takeBack', ref: 'h1' } },
    { code: 'open-step', mint: MINT, fix: { op: 'recover' } }] }); a.flFound(); });
  add('card: FIND LOST MONEY, nothing found', (a) => { FL(a); a.flNothing({ journal: true, since: Date.now() - 3 * 86400000 }, 'ln'); });
  add('card: FIND LOST MONEY, the balance explained', (a) => { FL(a); a.flBalanceSay({ code: 'explained', start: { t: Date.now() - 86400000, n: 30000 }, now: 24000,
    lines: [{ code: 'bal-paid', amount: 5000 }, { code: 'bal-fees', amount: 12 }, { code: 'bal-held', amount: 988 }] }, MINT, 'sat'); });
  add('card: FIND LOST MONEY, the balance not explained: report', (a) => { FL(a); a.flBalanceSay({ code: 'unexplained', report: true, start: { t: Date.now() - 86400000, n: 30000 }, now: 20000,
    lines: [{ code: 'bal-paid', amount: 5000 }, { code: 'bal-unexplained', amount: 5000 }] }, MINT, 'sat'); });
  add('card: PROVE THIS PAYMENT, all pieces spent', (a) => a.flProveSay(Object.assign({}, TX_OUT, { net: 'cashu', pending: false, fp: 'abcdefghij0123', mint: MINT, atMs: 1767225600000 }),
    { at: 1767225600000, kind: 'pieces', states: { n: 3, spent: 3, unspent: 0, pending: 0 } }), { wallet: { auditTrail: () => [{ ys: ['02' + 'ab'.repeat(32)] }],
      findLostRules: { shareProof: (b, c) => Object.assign({}, b, { checked: c }) } } });
  add('card: PROVE THIS PAYMENT, the mint not answering', (a) => a.flProveSay(Object.assign({}, TX_OUT, { net: 'cashu', pending: false, fp: 'abcdefghij0123', mint: MINT, atMs: 1767225600000 }),
    { at: 1767225600000, kind: 'pieces', silent: true }), { wallet: { auditTrail: () => [] } });
  return v;
}

// what a view leaves behind on the instance, cleared before the next
/* The stand-in's balances, as the page writes them (L11). */
const BALANCE_FIGURES = ['250,000', '160.00', '42.05', '2,048', '1.31', '20.00'];
/* Views where one of those figures is an amount the person typed or is paying, not what is held; the reason says which. */
const NOT_BALANCE = (figures, why) => ({ figures, why });
const MOVED = NOT_BALANCE(['2,048', '1.31', '20.00'], 'the amount a move or a reset the person started takes off the card, said so they can confirm it');
const PAYING = NOT_BALANCE(['20.00'], 'the amount of the payment or the limit the person typed, not what is held');
const HIDDEN_NOT_BALANCE = {
  'fcMoveConfirm, asking what it costs': MOVED,
  'fcMoveConfirm, with its cost': MOVED,
  'fcMoveConfirm, a dollar card to a mint with no dollars: the money becomes bitcoin': MOVED,
  'fcMoveConfirm, a dollar card to a mint with dollars': MOVED,
  'card: reset, the warning with money on the card': MOVED,
  'card: reset, the money came off and the reset did not': MOVED,
  'overlay: the renewal\u2019s PIN pad, fourteen days': MOVED,
  'sendConfirm, lightning address, a quoted fee, a note': PAYING,
  'blocked screen sendFail': PAYING,
  'blocked screen netLost': PAYING,
  'blocked screen lnNoRoute': PAYING,
  'fcLimitConfirm, a dollar card\u2019s limit on one tap': PAYING,
  'anim: add cash, preparing card': PAYING,
  'anim: add cash, adding cash': PAYING,
  'anim: add cash, verifying': PAYING,
  'anim: a card of its own screen drawn as RETRO before it is read': PAYING,
};
function hiddenFigures(label, text) {
  const allowed = HIDDEN_NOT_BALANCE[label] ? HIDDEN_NOT_BALANCE[label].figures : [];
  return BALANCE_FIGURES.filter((f) => allowed.indexOf(f) < 0 && new RegExp('(^|[^0-9.,])' + f.replace(/[.,]/g, '\\$&') + '($|[^0-9])').test(text));
}

const INSTANCE = ['_lastFee', '_returnTo', '_blockedEl', '_blockedKind', '_cardQueue', '_pinEl', '_priceBar', '_priceOff', '_fcCard',
  // (and whether a card's renewal was offered this session, 26f-flashcard.js `fcRefreshMaybe`)
  '_fcRefreshAsked', '_meltEl', '_fcTapO', '_stuckShown', '_stuckOpen', '_mintDownShown', '_quarantineShown', '_armed', '_armedAt',
  // what the send confirmation has asked, and whether it waited (03-send.js `quoteSendFee`, `syncSend`)
  '_quotedFor', '_found', '_feeQuote', '_feeClearedFor', '_askRun', '_sendWaited',
  // PAY FROM's question, and a visit for a payout on chain (26l-pay-from.js)
  '_pf', '_pfRun', '_pfFor', '_ocVisit',
  // which balance paid, and the quotes of both, at a mint with two (03-send.js)
  '_lastPay', '_paying', '_feeQuotes',
  // the card tap animation a view began (26h-tap-anim.js)
  '_fcAnim',
  // the replies from Foxy waiting, as read for the last view (26x-report-replies.js)
  '_rpUnseen', '_rpUnseenAt', '_rpUnseenN', '_rpUnseenNAt',
  // home's opening, as the last view armed it (26zd-home-connecting.js)
  '_hc', '_hcCids', '_hcCidLanded', '_hcPaid'];

(async () => {
  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(600);
  if (!w.__logic) {
    console.log('FAIL  the app did not mount\n      ' + errors.join(' | '));
    process.exit(1);
  }
  const logic = w.__logic;
  const initial = Object.assign({}, logic.state);
  const baseline = new Set([...w.document.body.children]);
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}

  const screens = [...new Set([...app.matchAll(/sc === '([A-Za-z0-9]+)'/g)].map((m) => m[1]))].sort();
  const popups = Object.keys(initial).filter((k) => /Open$/.test(k) && typeof initial[k] === 'boolean').sort();
  const views = [['home (first render)', {}]]
    .concat(screens.map((s) => ['screen ' + s, { state: { screen: s, stack: [] } }]))
    .concat(popups.map((p) => ['popup ' + p, { state: { screen: 'home', stack: [], [p]: true } }]))
    .concat(representative(logic), cards(), cashuIdViews(), histMintViews(), mintRemoveViews(), histFindViews(), cardHistViews(), cardRcptViews(), pinBeforeChangeViews(), holdThroughViews(), reportViews(), sendAllViews(), findLostKeeperViews());

  const recorded = fs.existsSync(path.join(DIR, 'index.json'))
    ? JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')) : {};
  const index = UPDATE ? {} : recorded;
  /* A view keeps the file it was first recorded under, so removing or adding a
   * view renames no other view's file; a new view takes the next number. It
   * used to be the view's place in the list, and removing the
   * page's word screens would have renamed every file after them. */
  let nextNumber = Math.max(-1, ...Object.values(recorded).map((e) => parseInt(e.file, 10)).filter((n) => n >= 0)) + 1;
  const wrote = {};
  const labels = new Set();
  let failed = 0;
  const fail = (msg) => { failed++; console.log('FAIL  ' + msg); };
  if (VALS_DIR) fs.mkdirSync(VALS_DIR, { recursive: true });
  if (UPDATE) fs.mkdirSync(DIR, { recursive: true });

  for (let i = 0; i < views.length; i++) {
    const [label, view] = views[i];
    if (labels.has(label)) { fail('two views are called ' + label); continue; }
    labels.add(label);
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const had0 = recorded[label];
    const file = had0 && /^\d{3}-/.test(had0.file) && had0.file.slice(4) === slug + '.html'
      ? had0.file : String(nextNumber++).padStart(3, '0') + '-' + slug + '.html';
    for (const k of INSTANCE) delete logic[k];
    if (view.wallet) w.FoxyWallet = wallet(view.wallet === true ? null : view.wallet);
    else delete w.FoxyWallet;
    if (view.before) view.before(logic, w);
    if (view.state) {
      // back to a clean slate: what the last view added is cleared, not merged
      const patch = {};
      for (const k of Object.keys(logic.state)) if (!(k in initial)) patch[k] = undefined;
      try { logic.setState(Object.assign(patch, initial, view.state, HIDDEN ? { hidden: true } : {})); } catch (e) { errors.push(label + ': ' + e); }
    } else if (HIDDEN) {
      try { logic.setState({ hidden: true }); } catch (e) { errors.push(label + ': ' + e); }
    }
    const errorsBefore = errors.length;
    if (view.call) {
      try { await view.call(logic, w); } catch (e) { errors.push(label + ': ' + (e && e.stack || e)); }
    }
    await wait(60);
    const root = w.document.getElementById('dc-root');
    const overlays = [...w.document.body.children].filter((el) => !baseline.has(el) && el.localName !== 'script');
    const html = (root ? root.outerHTML : '(no #dc-root)')
      + overlays.map((el) => '\n<!-- on document.body -->\n' + el.outerHTML).join('');
    let vals;
    try { vals = serial(logic.renderVals()); } catch (e) { vals = 'renderVals threw: ' + e; }
    if (VERBOSE && errors.length > errorsBefore) console.log('  errors in ' + label + ':\n    ' + errors.slice(errorsBefore).join('\n    '));
    if (view.call && !overlays.length) fail(label + ': the call drew nothing on document.body');
    const shown = HIDDEN ? ((root ? root.textContent : '') + ' ' + overlays.map((el) => el.textContent).join(' ')).replace(/\s+/g, ' ') : '';
    for (const el of overlays) el.remove();
    if (view.after) view.after(logic, w);
    if (HIDDEN) {
      const found = hiddenFigures(label, shown);
      if (found.length) fail(label + ': HIDE BALANCE is on, and it shows ' + found.join(', ') + ': …' + shown.slice(Math.max(0, shown.indexOf(found[0]) - 80), shown.indexOf(found[0]) + 60) + '…');
      continue;
    }

    const body = '<!-- ' + label + ' -->\n' + html.replace(/></g, '>\n<') + '\n';
    const entry = { file, markup: sha(html), vals: sha(vals) };
    if (VALS_DIR) fs.writeFileSync(path.join(VALS_DIR, file.replace(/\.html$/, '.vals.txt')), vals + '\n');
    if (UPDATE) {
      fs.writeFileSync(path.join(DIR, file), body);
      wrote[label] = entry;
      continue;
    }
    const had = index[label];
    if (!had) { fail(label + ': no snapshot (run with --update)'); continue; }
    const text = fs.existsSync(path.join(DIR, had.file)) ? fs.readFileSync(path.join(DIR, had.file), 'utf8') : null;
    if (had.file !== file) fail(label + ': recorded as ' + had.file + ', now ' + file + ' (the view list changed)');
    else if (had.markup !== entry.markup || text !== body) {
      const a = text || '', b = body;
      let at = 0;
      while (at < a.length && at < b.length && a[at] === b[at]) at++;
      fail(label + ': markup differs from ' + file + ' at ' + at + ':\n        was …' + a.slice(Math.max(0, at - 100), at + 100)
        + '…\n        now …' + b.slice(Math.max(0, at - 100), at + 100) + '…');
    } else if (had.vals !== entry.vals) {
      fail(label + ': the markup is the same, but renderVals() returned something different (compare with --vals DIR before and after)');
    }
  }

  if (HIDDEN) {
    console.log('');
    console.log(failed ? failed + ' of ' + views.length + ' views show a balance under HIDE BALANCE'
      : 'all ' + views.length + ' views show no balance under HIDE BALANCE');
    process.exit(failed ? 1 : 0);
  }
  if (UPDATE) {
    for (const f of fs.readdirSync(DIR)) if (f.endsWith('.html') && !Object.values(wrote).some((e) => e.file === f)) fs.unlinkSync(path.join(DIR, f));
    fs.writeFileSync(path.join(DIR, 'index.json'), JSON.stringify(wrote, null, 1) + '\n');
    console.log('wrote ' + Object.keys(wrote).length + ' snapshots to tests/snapshots/render');
    process.exit(0);
  }
  for (const label of Object.keys(index)) if (!labels.has(label)) fail(label + ': in index.json, but no longer a view');
  console.log('');
  console.log(failed ? failed + ' render snapshot check(s) failed of ' + views.length
    : 'all ' + views.length + ' views render byte for byte as recorded');
  process.exit(failed ? 1 : 0);
})();
