'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* cashu-ids-ui.js: several Ecash IDs, as a person sees them (build/app/26o-cashu-id.js, docs/ECASH-ID.md "Several IDs").
 *
 *     node tests/cashu-ids-ui.js
 *
 *   1  a visit (the menu's MY ECASH ID, home's round button) asks the wallet for its ID once (`cidScreen` draws it; the
 *      pencil is `cidKeepAsk`; the row above an ID's own payments, "Share it, rename it", is `cidHistNotes`): the keeper's layout of
 *      2026-11-27, X at the top left, MY ECASH ID, HISTORY at the top right, the keeper's words, the code, its name
 *      ("Ecash ID 3") with the pencil, and SHARE; no DONE, VIEW ALL IDS, NAME THIS ID, ?, CHECK NOW or A NEW ONE; SHARE, a
 *      redraw and a return from the background ask for none; the X closes it
 *   2  the pencil: NAME THIS ID?, a field, SAVE and CANCEL; SAVE names that index, and the screen then says its name with
 *      the pencil still beside it; an empty name is refused in words; SHARE works with no name given
 *   3  no CHECK NOW: the phone listens at every open and return, and while Foxy is in front
 *   4  MY IDS: every ID made, newest first, four to a card with MORE, each its name or "Ecash ID 7" with when it was made
 *      ("Your first ID" for ID 0 from before, "Date not known" for one a restore learned of) and what it received
 *   5  a counter storage would not take: the last ID again, said; none at all: NO ECASH ID
 *   6  while the ID is read: the same screen, the loading code in the QR's place, its X a CANCEL that drops the answer
 *   7  an ID tapped in MY IDS: HISTORY with only its receives, from every mint, its name at the top, the count and the
 *      total MY IDS said and nothing else (not another ID's, not one waiting, not a payment out, not the walk home of
 *      one brought home); after a rename and after a second payment they still agree; ALL PAYMENTS and back are the
 *      whole list again; the row above the payments shows its code again with the pencil and moves no counter
 *   8  HISTORY (the top right) asks the phone's lock first (the PIN, or Face ID), and shows no name before; with no lock, MY IDS
 *
 * The real page in jsdom over a stand-in wallet, as tests/cashu-id-ui.js. Run `python3 tools/pack-index.py` first. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { loadReal, openMenuSection } = require('./harness');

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

// ---- the stand-in wallet ------------------------------------------------------------------------
const MINT = 'https://forge.example.com';
const PRICE = 80000;
const REAL = loadReal().W;
// two signed IDs (version 2), each from the words of a phone of harness.js's; and Alice's as version 1, unsigned
const seedOfWords = (words) => require('crypto').pbkdf2Sync(Buffer.from(words, 'utf8'), Buffer.from('mnemonic', 'utf8'), 2048, 64, 'sha512');
const KEYS_ALICE = require('./harness').cashuIdKeys(seedOfWords('legal winner thank year wave sausage worth useful legal winner thank yellow'));
const KEYS_MINE = require('./harness').cashuIdKeys(seedOfWords(require('./harness').PHONE_WORDS));
const ID_ALICE = REAL._cashuIdEncode(KEYS_ALICE.id, KEYS_ALICE.nostr, KEYS_ALICE.sig);
const ID_MINE = REAL._cashuIdEncode(KEYS_MINE.id, KEYS_MINE.nostr, KEYS_MINE.sig);
const ID_ALICE_V1 = REAL._cashuIdEncode(KEYS_ALICE.id, KEYS_ALICE.nostr);

function stubWallet() {
  const calls = { shares: [], shown: 0, adds: [], pays: [], listens: 0 };
  const book = [];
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
    balanceAt: () => 50000, balanceSats: () => Promise.resolve(50000), balanceOf: (u) => (u === 'usd' ? 0 : 50000),
    rate: () => Promise.resolve(PRICE), agreedRate: () => Promise.resolve(PRICE),
    transactions: () => Promise.resolve([]),
    book: () => book.slice(), remember() {},
    listen() { return () => {}; },
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: () => ['sat'], twoUnits: () => false, walletChoice: () => ({ hold: '' }), heldIn: () => 0, recoveringIn: () => 0,
    primeLocks: () => Promise.resolve(1), openInbox: () => Promise.reject(new Error('no inbox here')), closeInbox() {},
    watch: () => () => {}, warm: () => Promise.resolve(true), defaultRail: () => 'LIGHTNING',
    lastToken: () => ({}), clearLastToken() {}, pendingMelts: () => [], splitPending: () => null,
    stopPreview() {}, notify() {},
    share(text) { calls.shares.push(String(text)); return true; },
    // ---- the Ecash ID's contract (build/wallet/21c-cashu-id.js) ----
    cashuIdMine: () => Promise.resolve({ text: ID_MINE, id: REAL.cashuIdDecode(ID_MINE).id, nostr: REAL.cashuIdDecode(ID_MINE).nostr }),
    cashuIdShown() { calls.shown += 1; return Promise.resolve(1); },
    cashuIdListen() { calls.listens += 1; return Promise.resolve(1); },
    cashuIdDeliver: () => Promise.resolve(0),
    cashuIdLockSeconds: () => 30 * 86400,
    cashuIdCheck(text) {
      const r = REAL.cashuIdDecode(text);
      if (!r) return Promise.reject(new Error(REAL.cashuIdProblem(text)));
      const known = book.find((c) => c.cid && c.cid.id === r.id);
      return Promise.resolve({ id: r.id, nostr: r.nostr, text, own: text === ID_MINE, name: known ? known.name : '' });
    },
    cashuIdAdd(text, name) {
      calls.adds.push([text, name]);
      const r = REAL.cashuIdDecode(text);
      const at = book.findIndex((c) => c.cid && c.cid.id === r.id);
      const row = { handle: text, name, at: Date.now(), cid: r };
      if (at >= 0) book[at] = row; else book.unshift(row);
      return Promise.resolve(row);
    },
    cashuIdPay(who, amount, opts) { calls.pays.push({ who, amount, opts }); return Promise.resolve({ hash: 'cid-h1', token: 'cashuB', sent: true, name: opts && opts.name }); },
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
  const card = () => (A._blockedEl && A._blockedEl.parentNode ? A._blockedEl.textContent : '');
  const shutCard = () => { if (A._blockedEl) A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; A._cardQueue = []; };
  const press = (root, label) => {
    const el = root && Array.prototype.slice.call(root.querySelectorAll('div')).filter((d) => d.textContent === label).pop();
    if (!el) return false;
    el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    return true;
  };
  const stage = () => w.document.getElementById('foxy-stage');
  const screen = () => w.document.querySelector('[data-template="list"]');
  const text = () => (screen() ? screen().textContent : '');
  // the paste card: type an ID, NEXT, NAME THIS CONTACT?; CANCEL there keeps nothing, then again and SAVE keeps it
  const typeIn = async (value, label) => {
    const f = A._blockedEl && A._blockedEl.querySelector('input');
    if (f) f.value = value;
    press(A._blockedEl, label);
    await settle();
  };
  const addFlow = async (W, id, name) => {
    const before = W.book().length;
    await typeIn(id, 'NEXT');
    ok(/NAME THIS CONTACT\?/.test(card()), 'NEXT reads the ID: NAME THIS CONTACT?', card());
    await typeIn(name, 'CANCEL');
    ok(W.book().length === before && !card(), 'CANCEL keeps nothing', W.book().length);
    A.cidPasteAsk();
    await settle();
    await typeIn(id, 'NEXT');
    await typeIn(name, 'SAVE');
    ok(W.book().length === before + 1 && W.book().some((c) => c.name === name), 'SAVE puts the contact in the book', JSON.stringify(W.book().map((c) => c.name)));
  };
  const fresh = async (W, state) => {
    w.FoxyWallet = W;
    shutCard();
    A.hideStage();
    toasts = [];
    A.setState(Object.assign({}, initial, { walletLive: true, balSats: 50000, balUsdCents: null, livePrice: PRICE,
      satUsd: PRICE / 1e8, screen: 'home', stack: [], open0: false, menuSettingsOpen: false, till: null, history: [], contacts: W.book(), menuReturn: null }, state || {}));
    await settle();
  };

  const idText = (k) => { const K = require('./harness').cashuIdKeys(seedOfWords(require('./harness').PHONE_WORDS), k); return REAL._cashuIdEncode(K.id, K.nostr, K.sig); };
  const several = (o) => {
    const W = stubWallet();
    const c = { next: 0, at: [], names: [], checks: 0 };
    let next = (o && o.next) || 3;
    const names = {};
    let list = (o && o.list) || [];
    W.cashuIdNext = () => {
      c.next += 1;
      if (o && o.refuse) return Promise.reject(new Error('This phone could not note a new Ecash ID: its storage would not take it.'));
      const k = o && o.stale ? next - 1 : next++;
      return Promise.resolve({ text: idText(k), index: k, fresh: !(o && o.stale), name: '' });
    };
    W.cashuIdAt = (k) => { c.at.push(k); const x = list.find((r) => r.index === k) || {}; return Promise.resolve({ text: idText(k), index: k, name: names[k] || (x.named ? x.name : '') }); };
    W.cashuIdName = (k, name) => { const n = String(name || '').trim(); if (!n) throw new Error('Give it a name first.'); names[k] = n; c.names.push([k, n]); list = list.map((x) => (x.index === k ? Object.assign({}, x, { name: n, named: true }) : x)); return n; };
    W.cashuIdList = () => list.slice();
    W.cashuIdCheckNow = () => { c.checks += 1; return Promise.resolve(o && o.deaf ? { ids: 5, got: 0 } : { ids: 5, got: 1 }); };
    // HISTORY's rows, and what each ID received by the wallet's own rule (`cashuIdRowIndex`, the real one)
    const log = (o && o.log) || [];
    W.transactions = () => Promise.resolve(log.slice());
    W.formatAmount = (a, u) => REAL.formatAmount(a, u);
    W.cashuIdRowIndex = (e) => REAL.cashuIdRowIndex(e);
    W.cashuIdReceived = () => { const out = {}; log.forEach((e) => { const k = REAL.cashuIdRowIndex(e); if (k >= 0) (out[k] = out[k] || []).push(e); }); return out; };
    W.c = c;
    return W;
  };
  const pairText = (st) => (st ? st.textContent : '');
  // the screen's round buttons, by what they are: the X, HISTORY and the pencil
  const tap = (el) => { if (!el) return false; el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); return true; };
  const xBtn = (st) => (st ? st.querySelector('[data-cid-close]') : null);
  const histBtn = (st) => (st ? st.querySelector('[data-cid-history]') : null);
  const penBtn = (st) => (st ? st.querySelector('[data-cid-rename]') : null);
  const nameOn = (st) => { const n = st && st.querySelector('[data-cid-name]'); return n ? n.textContent : ''; };
  // a stage's buttons in reading order, by their words
  const buttons = (st) => (st ? Array.prototype.slice.call(st.querySelectorAll('div')).filter((d) => d.children.length === 0 && /cursor:\s*pointer/.test(d.style.cssText)).map((d) => d.textContent) : []);
  const buttonEl = (st, label) => (st ? Array.prototype.slice.call(st.querySelectorAll('div')).filter((d) => d.children.length === 0 && d.textContent === label).pop() : null);
  const cardTitle = () => (A._blockedEl ? (Array.prototype.slice.call(A._blockedEl.querySelectorAll('div')).find((d) => /font-size:\s*22px/.test(d.style.cssText)) || {}).textContent || '' : '');
  // MY IDS: a pill's words and the line under it
  const pillEls = () => (A._blockedEl ? Array.prototype.slice.call(A._blockedEl.querySelectorAll('div')).filter((d) => /height:\s*60px/.test(d.style.cssText) && /border:\s*2px solid/.test(d.style.cssText)) : []);
  const pillLabels = () => pillEls().map((d) => d.textContent);
  const pillNotes = () => pillEls().map((d) => (d.nextSibling && /margin-top:\s*-4px/.test(d.nextSibling.style.cssText) ? d.nextSibling.textContent : ''));
  // MY IDS is a full screen now (SWITCH MINT's tiles in `cidList` mode): its tiles' words, and when it was made and what it received
  const idsUp = () => A.state.screen === 'switchMint' && !!A.state.cidList;
  const idRows = () => (idsUp() ? V().mintRows : []);
  const idLabels = () => idRows().map((r) => r.name);
  const idNotes = () => idRows().map((r) => r.host + ' \u00b7 ' + r.balMain);

  // ---- 1 a visit ----
  {
    const W = several();
    await fresh(W, { open0: true });
    await openMenuSection(A, 'WALLET');
    V().menuItems.find((m) => m.label === 'MY ECASH IDS').tap();
    await settle();
    const st = stage();
    ok(W.c.next === 1 && !!st && nameOn(st) === 'Ecash ID 3', '1: the menu\'s MY ECASH IDS is a visit: the wallet\'s ID, its name under the code', pairText(st).slice(0, 120));
    ok(/MY ECASH ID/.test(pairText(st)) && /Share this with someone, and they can pay you at any time\./.test(pairText(st)),
      '1: the title and the keeper\'s words', pairText(st).slice(0, 120));
    const head = xBtn(st) && xBtn(st).parentNode;
    ok(!!xBtn(st) && !!histBtn(st) && head === histBtn(st).parentNode && head.firstChild === xBtn(st) && head.lastChild === histBtn(st)
      && xBtn(st).getAttribute('aria-label') === 'Close' && histBtn(st).getAttribute('aria-label') === 'History',
      '1: the X at the top left, HISTORY at the top right');
    ok(!!penBtn(st) && penBtn(st).parentNode === st.querySelector('[data-cid-name]').parentNode, '1: the pencil beside the name');
    ok(buttons(st).join(',') === 'SHARE', '1: one worded button, SHARE', buttons(st).join(','));
    ok(['DONE', 'VIEW ALL IDS', 'NAME THIS ID', 'RENAME', '?', 'CHECK NOW', 'A NEW ONE', 'NOT NAMED', 'NAMED'].every((l) => pairText(st).indexOf(l) < 0 || l === 'NAMED' && !/\bNAMED\b/.test(pairText(st))),
      '1: no DONE, VIEW ALL IDS, NAME THIS ID, ?, CHECK NOW, A NEW ONE', pairText(st));
    const img = st.querySelector('[data-stage-qr]');
    ok(!!img && String(img.getAttribute('src')).indexOf(encodeURIComponent(idText(3).slice(0, 24))) >= 0, '1: the code is ID 3\'s string');
    press(st, 'SHARE');
    await settle();
    ok(W.calls.shares[0] === idText(3) && W.c.next === 1 && !!stage() && W.c.names.length === 0, '1: SHARE hands it to the share sheet with no name given, and is no visit');
    A.setState({ menuTick: (A.state.menuTick || 0) + 1 });
    await settle();
    A.renderVals();
    ok(W.c.next === 1 && !!stage(), '1: a redraw is no visit');
    A.cidWake();
    await settle();
    ok(W.c.next === 1 && !!stage(), '1: nor a return from the background');
    tap(xBtn(stage()));
    await settle();
    ok(!stage(), '1: the X closes it');
    await fresh(W);
    V().cidHomeGo();
    await settle();
    ok(W.c.next === 2 && nameOn(stage()) === 'Ecash ID 4', '1: home\'s round button is a visit too');
  }

  // ---- 2 the pencil ----
  {
    const W = several();
    await fresh(W);
    V().cidHomeGo();
    await settle();
    tap(penBtn(stage()));
    await settle();
    ok(/NAME THIS ID\?/.test(card()) && !!(A._blockedEl && A._blockedEl.querySelector('input')) && /SAVE/.test(card()) && /CANCEL/.test(card()),
      '2: the pencil asks NAME THIS ID?, with a field, SAVE and CANCEL', card().slice(0, 120));
    ok(card().indexOf('Name this one for who has it, or what it is for (a tip jar, a friend). Name it as you named them in your contacts, and what you send them comes from this ID.') >= 0
      && card().indexOf('Each visit shows a new ID') < 0,
      '2: and says how a payment to a contact comes from an ID, and no longer that each visit shows a new one', card());
    await typeIn('   ', 'SAVE');
    ok(W.c.names.length === 0 && toasts.some((t) => /name first/i.test(t)), '2: an empty name is refused in words', toasts.join(' | '));
    tap(penBtn(stage()));
    await settle();
    await typeIn('Tip jar', 'SAVE');
    ok(JSON.stringify(W.c.names) === '[[3,"Tip jar"]]' && toasts.some((t) => t === 'Named Tip jar'), '2: SAVE names ID 3', JSON.stringify(W.c.names));
    const st = stage();
    ok(!!st && nameOn(st) === 'Tip jar' && !!penBtn(st) && !!histBtn(st) && W.c.next === 1,
      '2: the screen then says its name, the pencil beside it; no new visit', pairText(st).slice(0, 160));
    tap(penBtn(st));
    await settle();
    ok(card().indexOf('A new name replaces Tip jar. Name it as you named them in your contacts, and what you send them comes from this ID.') >= 0,
      '2: the pencil on a named one says the name it replaces', card());
    shutCard();
    press(stage(), 'SHARE');
    await settle();
    ok(W.calls.shares.slice(-1)[0] === idText(3) && W.c.next === 1, '2: SHARE after the name shares the same ID');
  }

  // ---- 3 no CHECK NOW ----
  {
    const W = several();
    await fresh(W);
    V().cidHomeGo();
    await settle();
    ok(!/CHECK NOW/.test(pairText(stage())) && typeof A.cidCheckNow === 'undefined' && W.c.checks === 0, '3: no CHECK NOW on the screen, and nothing asks every ID by hand');
    ok(typeof A.cidNameHelp === 'undefined' && !/\?/.test(buttons(stage()).join('')), '3: nor the round ? and its card (`cidNameHelp`)');
    tap(xBtn(stage()));
    await settle();
  }

  // ---- 4 MY IDS ----
  {
    const made = (d, h, m) => Date.UTC(2026, 10, d, h, m);
    const LIST = [{ index: 9, name: 'Ecash ID 9', named: false, created: made(9, 8, 5), paid: 0, shown: 1, from: '' },
      { index: 8, name: 'Stall', named: true, created: made(8, 14, 30), paid: 0, shown: 1, from: '' },
      { index: 7, name: 'Ecash ID 7', named: false, created: made(7, 9, 0), paid: 1, shown: 1, from: 'Bob' },
      { index: 6, name: 'Market', named: true, created: made(6, 10, 0), paid: 0, shown: 1, from: '' },
      { index: 4, name: 'Tip jar', named: true, created: 0, paid: 1, shown: 0, from: '' },
      { index: 0, name: 'Ecash ID 0', named: false, created: 0, paid: 0, shown: 1, from: '' }];
    const LOG = [
      { dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 7, sats: 2000, rate: 60000, memo: 'From Bob', hash: 'a7', at: 1762500000, mint: MINT },
      { dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 7, unit: 'usd', amount: 150, sats: 0, memo: 'From Bob', hash: 'b7', at: 1762400000, mint: 'https://other.example.com' },
      { dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 4, sats: 500, rate: 80000, memo: 'From an Ecash ID', hash: 'a4', at: 1762300000, mint: MINT },
    ];
    const W = several({ list: LIST, log: LOG });
    await fresh(W, { open0: true });
    await openMenuSection(A, 'WALLET');
    V().menuItems.find((m) => m.label === 'MY ECASH IDS').tap();
    await settle();
    ok(!!stage() && !!A.state.menuReturn, '4: MY ECASH IDS from the menu: the code up, the menu armed to come back');
    tap(histBtn(stage()));
    await settle();
    await new Promise((r) => setTimeout(r, 30));
    await settle();
    ok(idsUp() && !stage() && !A._blockedEl && /MY IDS/.test(text()) && /Every Ecash ID shown on this phone, newest first/.test(text()),
      '4: HISTORY: MY IDS is a full screen, not a card, and the code is put away', A.state.screen);
    ok(A.state.open0 === false && A.state.screen === 'switchMint', '4: and the menu does not open over it (the menuReturnSoon trap)', String(A.state.open0));
    ok(idLabels().join('|') === 'Ecash ID 9|Stall|Ecash ID 7|Market|Tip jar|Ecash ID 0' && !/MORE/.test(text()),
      '4: every ID, newest first, in one list: no four to a card, no MORE', idLabels().join('|'));
    ok(idNotes()[0] === '9 Nov 2026, 08:05 \u00b7 Nothing received yet' && idNotes()[2] === '7 Nov 2026, 09:00 \u00b7 2 payments \u00b7 $ 2.70'
      && idNotes()[4] === 'Date not known \u00b7 1 payment \u00b7 $ 0.40' && idNotes()[5] === 'Your first ID \u00b7 Nothing received yet',
      '4: each with when it was made and what it received, written as HISTORY writes it (2,000 sats at $60,000 and $1.50)', idNotes().join(' / '));
    const sc = Array.prototype.slice.call(screen().querySelectorAll('div')).find((d) => /overflow-y:\s*auto/.test(d.style.cssText));
    ok(!!sc && /flex:\s*1/.test(sc.style.cssText) && /min-height:\s*0/.test(sc.style.cssText), '4: the list scrolls inside the screen');
    ok(!screen().querySelector('[aria-label="Add a mint"]') && !screen().querySelector('[aria-label="Edit the mint list"]'), '4: with no ADD A MINT and no pencil of the mint list');
    // an ID tapped: its HISTORY; back is the list again, with no lock asked a second time
    const realAsk0 = A.lockAsk; let asked0 = 0; A.lockAsk = () => { asked0++; };
    idRows()[2].tap();
    await settle();
    await new Promise((r) => setTimeout(r, 30));
    ok(A.state.screen === 'history' && A.state.histCid === 7 && A.state.open0 === false, '4: an ID tapped: its HISTORY');
    A.back();
    await settle();
    await new Promise((r) => setTimeout(r, 30));
    ok(idsUp() && A.state.histCid == null && A.state.open0 === false && asked0 === 0 && idLabels().length === 6,
      '4: back off its HISTORY is MY IDS again, with no lock asked and no menu opened', A.state.screen + ' ' + asked0);
    A.lockAsk = realAsk0;
    A.back();
    await settle();
    ok(A.state.screen === 'home', '4: back from MY IDS is home', A.state.screen);
    // another way into the mint list does not inherit the mode
    A.goSwitchMint();
    await settle();
    ok(A.state.screen === 'switchMint' && !A.state.cidList && V().mintTitle === 'SWITCH MINT', '4: SWITCH MINT opened later is not MY IDS', V().mintTitle);
  }

  // ---- 5 storage would not take the counter ----
  {
    const W = several({ stale: true, next: 6 });
    await fresh(W);
    V().cidHomeGo();
    await settle();
    ok(nameOn(stage()) === 'Ecash ID 5' && toasts.some((t) => /could not note a new Ecash ID/.test(t)), '5: the last ID again, and said', toasts.join(' | '));
    const N = several({ refuse: true });
    await fresh(N);
    V().cidHomeGo();
    await settle();
    ok(!stage() && /NO ECASH ID/.test(card()) && /could not note/.test(card()), '5: none at all: NO ECASH ID, and why', card().slice(0, 120));
  }

  // ---- 6 while the ID is read ----
  {
    const W = several();
    let answer = null;
    W.cashuIdNext = () => { W.c.next += 1; return new Promise((r) => { answer = r; }); };
    await fresh(W);
    V().cidHomeGo();
    await settle();
    const st = stage();
    ok(!!st && st.getAttribute('data-stage') === 'cashuId' && /MY ECASH ID/.test(pairText(st)) && !!xBtn(st) && !nameOn(st)
      && String(st.querySelector('[data-stage-qr]').getAttribute('src')) === A.qrLoadingSrc() && !/Reading it from your seed/.test(pairText(st)),
      '6: while it is read: the same screen, the loading code in the QR\'s place, no name yet', pairText(st).slice(0, 100));
    tap(xBtn(st));
    await settle();
    answer({ text: idText(3), index: 3, fresh: true, name: '' });
    await settle();
    ok(!stage() && W.calls.shares.length === 0, '6: its X is CANCEL: the answer that comes after draws nothing');
  }

  // ---- 7 one ID's HISTORY ----
  {
    const LIST = [{ index: 7, name: 'Ecash ID 7', named: false, created: Date.UTC(2026, 10, 7, 9, 0), paid: 1, shown: 1, from: '' },
      { index: 4, name: 'Tip jar', named: true, created: Date.UTC(2026, 10, 4, 9, 0), paid: 1, shown: 1, from: '' },
      { index: 0, name: 'Ecash ID 0', named: false, created: 0, paid: 1, shown: 1, from: '' }];
    const now = Math.floor(Date.now() / 1000);
    const LOG = [
      { dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 7, sats: 2000, rate: 60000, memo: 'From Bob', hash: 'a7', at: now - 60, mint: MINT },
      { dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 7, unit: 'usd', amount: 150, sats: 0, memo: 'From Bob, brought home', hash: 'b7', at: now - 7200, mint: 'https://other.example.com' },
      // the walk home of b7, which landed here: not a second payment to ID 7
      { dir: 'in', settled: true, state: 'success', cid: 'in', cidHome: true, sats: 2400, rate: 60000, memo: 'From Bob, came home from other.example.com as 2,400 sats, fee $0.06', hash: 'q7', at: now - 7000, mint: MINT },
      { dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 4, sats: 500, rate: 80000, memo: 'From an Ecash ID', hash: 'a4', at: now - 300, mint: MINT },
      // filed before there were several: ID 0's
      { dir: 'in', settled: true, state: 'success', cid: 'in', sats: 100, rate: 80000, memo: 'From Carol', hash: 'a0', at: now - 900, mint: MINT },
      { dir: 'out', settled: true, state: 'success', cid: 'out', sats: 300, feeSats: 1, rate: 80000, memo: 'To Bob', hash: 'o1', at: now - 100, mint: MINT },
      { dir: 'in', settled: true, state: 'success', sats: 900, rate: 80000, memo: '', hash: 'ln1', at: now - 50, mint: MINT },
    ];
    const W = several({ list: LIST, log: LOG });
    W.cashuIdWaiting = () => [{ key: 'w1', name: 'Bob', mint: 'https://third.example.com', host: 'third.example.com', unit: 'sat', amount: 800, at: Date.now() - 1000 }];
    await fresh(W);
    // (announced already: PAYMENT RECEIVED is not what this looks at, and no card is up now to hold it back)
    ['a7', 'b7', 'q7', 'a4', 'a0', 'o1', 'ln1'].forEach((h) => A.txIsNew(h));
    A.cidListOpen();
    await settle();
    const said = idNotes()[0].replace(/^.*? \u00b7 /, '');
    idRows().find((r) => r.name === 'Ecash ID 7').tap();
    await settle();
    let v = V();
    const items = () => (V().historyGroups || []).reduce((a, g) => a.concat(g.items), []);
    // the rows read for the screen, with their hashes: the ID's own while it shows one, else the whole list
    const raw = () => (Number.isInteger(A.state.histCid) ? A.state.histCidRows || [] : A.state.history || []).reduce((a, g) => a.concat(g.items), []);
    const rawHashes = () => raw().map((t) => t.hash).sort().join(',');
    ok(A.state.screen === 'history' && v.histTitle === 'ECASH ID 7' && v.histTitlePlain && !v.histMintPick && !v.histFabs && v.histClearVis === 'hidden',
      '7: a tap opens HISTORY with the ID\'s name at the top, as its title, with no filters', v.histTitle);
    const hashes = rawHashes();
    ok(hashes === 'a7,b7', '7: only the receives that came to ID 7, from every mint: not ID 4\'s, ID 0\'s, a payment out, a Lightning receive, one waiting, nor the walk home', hashes);
    const sum = items().reduce((n, t) => n + Number(String(t.amtText).replace(/[^0-9.]/g, '')), 0).toFixed(2);
    ok(/2 payments · \$ 2\.70$/.test(said) && sum === '2.70' && v.histAuditTitle === '2 PAYMENTS RECEIVED' && /^\$ 2\.70 in all/.test(v.histAuditBody),
      '7: the count and the total MY IDS said are the rows shown here, added up', said + ' / ' + sum + ' / ' + v.histAuditBody);
    ok(items().every((t) => t.balText === ''), '7: and no running balance, which is the wallet\'s');
    ok(v.histNotes.length === 1 && v.histNotes[0].name === 'Show this Ecash ID' && v.histNotes[0].line2 === 'Share it, rename it', '7: a row above the payments shows its code again, to share or rename (no check now)');
    v.histNotes[0].open();
    await settle();
    ok(JSON.stringify(W.c.at) === '[7]' && W.c.next === 0 && nameOn(stage()) === 'Ecash ID 7' && !!penBtn(stage()) && buttons(stage()).indexOf('SHARE') >= 0,
      '7: its code again, Ecash ID 7 with the pencil and SHARE; no counter moves', pairText(stage()).slice(0, 100));
    tap(penBtn(stage()));
    await settle();
    await typeIn('Bob', 'SAVE');
    tap(xBtn(stage()));
    await settle();
    v = V();
    ok(v.histTitle === 'BOB' && rawHashes() === 'a7,b7' && items().length === 2 && v.histAuditTitle === '2 PAYMENTS RECEIVED', '7: renamed, its HISTORY says the new name, the same two payments', v.histTitle);
    // another payment to it, and one to ID 4, in the same open
    LOG.unshift({ dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 4, sats: 1000, rate: 80000, memo: 'From an Ecash ID', hash: 'c4', at: now - 5, mint: MINT });
    LOG.unshift({ dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 7, sats: 1000, rate: 60000, memo: 'From Bob', hash: 'c7', at: now - 4, mint: MINT });
    // (announced already: PAYMENT RECEIVED is not what this looks at)
    A.txIsNew('c4'); A.txIsNew('c7');
    A.loadHistory();
    await settle();
    v = V();
    ok(rawHashes() === 'a7,b7,c7' && items().length === 3 && v.histAuditTitle === '3 PAYMENTS RECEIVED' && /^\$ 3\.30 in all/.test(v.histAuditBody),
      '7: two IDs paid in one open: each counted on its own', v.histAuditBody);
    A.cidListOpen();
    await settle();
    ok(/3 payments · \$ 3\.30$/.test(idNotes()[0]) && /2 payments · \$ 1\.20$/.test(idNotes()[1]), '7: and MY IDS says the same', idNotes().join(' / '));
    A.back();
    await settle();
    v.histAuditGo();
    await settle();
    v = V();
    ok(A.state.screen === 'history' && v.histTitle !== 'BOB' && v.histFabs && raw().some((t) => t.hash === 'o1') && raw().some((t) => t.hash === 'ln1'),
      '7: ALL PAYMENTS is the whole list again', v.histTitle);
    A.cidIdHistory(4);
    await settle();
    ok(V().histTitle === 'TIP JAR' && rawHashes() === 'a4,c4' && items().length === 2, '7: and from MY IDS again, another ID', V().histTitle);
    A.back();
    await settle();
    ok(A.state.screen !== 'history' && A.state.histCid == null, '7: back off an ID\'s HISTORY lets its filter go', String(A.state.histCid));
    A.go('history');
    await settle();
    ok(A.state.histCid == null && V().histFabs, '7: and HISTORY opened again is the whole list');
    // a filter left behind by any other way out is no filter at the next way in
    A.setState({ screen: 'home', stack: [], histCid: 4 });
    await settle();
    A.go('history');
    await settle();
    ok(A.state.histCid == null && V().histFabs && V().histTitle !== 'TIP JAR', '7: HISTORY from anywhere is the whole list', V().histTitle);
    const z = several({ list: LIST, log: LOG });
    await fresh(z);
    A.cidIdHistory(0);
    await settle();
    ok(rawHashes() === 'a0' && items().length === 1, '7: a receive filed before there were several is ID 0\'s', rawHashes());
  }

  // ---- 8 HISTORY behind the lock the phone has ----
  {
    const LIST = [{ index: 3, name: 'Tip jar', named: true, created: Date.UTC(2026, 10, 9, 8, 5), paid: 0, shown: 1, from: '' },
      { index: 0, name: 'Ecash ID 0', named: false, created: 0, paid: 0, shown: 1, from: '' }];
    const realAsk = A.lockAsk;
    const asked = [];
    let passOn = null;
    A.lockAsk = (go, why) => { asked.push(String(why)); passOn = go; };
    // a PIN set: the pad first, and nothing of MY IDS under it
    const W = several({ list: LIST, log: [] });
    W.pinIsSet = () => true; W.screenLocked = () => true;
    await fresh(W);
    V().cidHomeGo();
    await settle();
    tap(histBtn(stage()));
    await settle();
    ok(asked.join('|') === 'To see your Ecash IDs.' && !idsUp() && !/Tip jar/.test(card()) && !!stage(),
      '8: with a PIN set, HISTORY asks it first and shows no name before', asked.join('|') + ' / ' + A.state.screen);
    passOn();
    await settle();
    ok(idsUp() && idLabels().join('|') === 'Tip jar|Ecash ID 0', '8: passed, MY IDS', idLabels().join('|'));
    A.setState({ screen: 'home', stack: [], cidList: false });
    // FACE ID LOCK with no PIN: asked the same way
    asked.length = 0;
    const F = several({ list: LIST, log: [] });
    F.faceLock = () => true; F.screenLocked = () => true; F.biometric = () => Promise.resolve('yes');
    await fresh(F);
    V().cidHomeGo();
    await settle();
    tap(histBtn(stage()));
    await settle();
    ok(asked.join('|') === 'To see your Ecash IDs.' && !idsUp(), '8: with FACE ID LOCK, asked first too', asked.join('|'));
    // no lock at all: MY IDS at once, nothing asked
    asked.length = 0;
    const N = several({ list: LIST, log: [] });
    await fresh(N);
    V().cidHomeGo();
    await settle();
    tap(histBtn(stage()));
    await settle();
    ok(asked.length === 0 && idsUp(), '8: with no lock, MY IDS at once', asked.join('|') + ' / ' + A.state.screen);
    A.setState({ screen: 'home', stack: [], cidList: false });
    A.lockAsk = realAsk;
  }

  if (errors.length) console.log('      page errors: ' + errors.slice(0, 3).join(' | '));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
