'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* cashu-ids-ui.js: several Ecash IDs, as a person sees them (build/app/26o-cashu-id.js, docs/ECASH-ID.md "Several IDs").
 *
 *     node tests/cashu-ids-ui.js
 *
 *   1  a visit (the menu's MY ECASH ID, home's round button) asks the wallet for the next fresh ID once: the screen names
 *      it (A NEW ONE · ECASH ID 3) with NAME THIS ID and a round ? beside it, SHARE and CHECK NOW beside each other, DONE,
 *      and VIEW ALL IDS; SHARE, a redraw and a return from the background ask for none
 *   2  NAME THIS ID: NAME THIS ID?, a field, SAVE and CANCEL; SAVE names that index, and the screen then says its name
 *      (NAMED · TIP JAR) with RENAME; an empty name is refused in words; SHARE works with no name given
 *   3  CHECK NOW asks every ID and says how many, or that no relay answered
 *   4  MY IDS: every ID made, newest first, four to a card with MORE, each its name or "Ecash ID 7" with when it was made
 *      ("Your first ID" for ID 0 from before, "Date not known" for one a restore learned of) and what it received
 *   5  a counter storage would not take: the last ID again, said; none at all: NO ECASH ID
 *   6  the ? opens the usual card with the keeper's words
 *   7  an ID tapped in MY IDS: HISTORY with only its receives, from every mint, its name at the top, the count and the
 *      total MY IDS said and nothing else (not another ID's, not one waiting, not a payment out, not the walk home of
 *      one brought home); after a rename and after a second payment they still agree; ALL PAYMENTS and back are the
 *      whole list again; the row above the payments shows its code again with RENAME and moves no counter
 *   8  VIEW ALL IDS asks the phone's lock first (the PIN, or Face ID), and shows no name before; with no lock, MY IDS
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
    stopPreview() {}, stopPasteButton() {}, notify() {},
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
  // a stage's buttons in reading order, by their words
  const buttons = (st) => (st ? Array.prototype.slice.call(st.querySelectorAll('div')).filter((d) => d.children.length === 0 && /cursor:\s*pointer/.test(d.style.cssText)).map((d) => d.textContent) : []);
  const buttonEl = (st, label) => (st ? Array.prototype.slice.call(st.querySelectorAll('div')).filter((d) => d.children.length === 0 && d.textContent === label).pop() : null);
  const cardTitle = () => (A._blockedEl ? (Array.prototype.slice.call(A._blockedEl.querySelectorAll('div')).find((d) => /font-size:\s*22px/.test(d.style.cssText)) || {}).textContent || '' : '');
  // MY IDS: a pill's words and the line under it
  const pillEls = () => (A._blockedEl ? Array.prototype.slice.call(A._blockedEl.querySelectorAll('div')).filter((d) => /height:\s*60px/.test(d.style.cssText) && /border:\s*2px solid/.test(d.style.cssText)) : []);
  const pillLabels = () => pillEls().map((d) => d.textContent);
  const pillNotes = () => pillEls().map((d) => (d.nextSibling && /margin-top:\s*-4px/.test(d.nextSibling.style.cssText) ? d.nextSibling.textContent : ''));

  // ---- 1 a visit ----
  {
    const W = several();
    await fresh(W, { open0: true });
    await openMenuSection(A, 'WALLET');
    V().menuItems.find((m) => m.label === 'MY ECASH IDS').tap();
    await settle();
    const st = stage();
    ok(W.c.next === 1 && !!st && /A NEW ONE/.test(pairText(st)) && /ECASH ID 3/.test(pairText(st)), '1: the menu\'s MY ECASH IDS is a visit: the next fresh ID, named on the screen', pairText(st).slice(0, 120));
    ok(['NAME THIS ID', '?', 'SHARE', 'CHECK NOW', 'DONE', 'VIEW ALL IDS'].every((l) => buttons(st).indexOf(l) >= 0) && buttons(st).indexOf('RENAME') < 0 && buttons(st).indexOf('KEEP') < 0,
      '1: NAME THIS ID and its ?, SHARE and CHECK NOW, DONE and VIEW ALL IDS', buttons(st).join(','));
    const order = buttons(st);
    ok(order.indexOf('NAME THIS ID') < order.indexOf('SHARE') && order.indexOf('?') === order.indexOf('NAME THIS ID') + 1
      && order.indexOf('SHARE') < order.indexOf('CHECK NOW') && order.indexOf('CHECK NOW') < order.indexOf('DONE') && order.indexOf('DONE') < order.indexOf('VIEW ALL IDS'),
      '1: in that order, the ? beside NAME THIS ID', order.join(','));
    const q = buttonEl(st, '?');
    ok(!!q && q.parentNode === buttonEl(st, 'NAME THIS ID').parentNode && /border-radius:\s*30px/.test(q.style.cssText) && /width:\s*60px/.test(q.style.cssText) && q.getAttribute('role') === 'button',
      '1: the ? is round, the height of the buttons, on NAME THIS ID\'s row', q ? q.style.cssText.slice(0, 80) : 'none');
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
    press(stage(), 'DONE');
    await settle();
    await fresh(W);
    V().cidHomeGo();
    await settle();
    ok(W.c.next === 2 && /ECASH ID 4/.test(pairText(stage())), '1: home\'s round button is a visit too: the next one, ID 4');
  }

  // ---- 2 NAME THIS ID ----
  {
    const W = several();
    await fresh(W);
    V().cidHomeGo();
    await settle();
    press(stage(), 'NAME THIS ID');
    await settle();
    ok(/NAME THIS ID\?/.test(card()) && !!(A._blockedEl && A._blockedEl.querySelector('input')) && /SAVE/.test(card()) && /CANCEL/.test(card()),
      '2: NAME THIS ID asks NAME THIS ID?, with a field, SAVE and CANCEL', card().slice(0, 120));
    ok(card().indexOf('Name it as you named them in your contacts, and what you send them comes from this ID.') >= 0,
      '2: and says how a payment to a contact comes from an ID: the ID named as the contact is', card());
    await typeIn('   ', 'SAVE');
    ok(W.c.names.length === 0 && toasts.some((t) => /name first/i.test(t)), '2: an empty name is refused in words', toasts.join(' | '));
    press(stage(), 'NAME THIS ID');
    await settle();
    await typeIn('Tip jar', 'SAVE');
    ok(JSON.stringify(W.c.names) === '[[3,"Tip jar"]]' && toasts.some((t) => t === 'Named Tip jar'), '2: SAVE names ID 3', JSON.stringify(W.c.names));
    const st = stage();
    ok(!!st && /NAMED/.test(pairText(st)) && /TIP JAR/.test(pairText(st)) && buttons(st).indexOf('RENAME') >= 0 && buttons(st).indexOf('NAME THIS ID') < 0
      && buttons(st).indexOf('?') >= 0 && buttons(st).indexOf('VIEW ALL IDS') >= 0 && W.c.next === 1,
      '2: the screen then says its name, RENAME with the ? beside it, VIEW ALL IDS; no new visit', pairText(st).slice(0, 160));
    press(st, 'RENAME');
    await settle();
    ok(card().indexOf('A new name replaces Tip jar. Name it as you named them in your contacts, and what you send them comes from this ID.') >= 0,
      '2: RENAME says it too', card());
    shutCard();
    press(stage(), 'SHARE');
    await settle();
    ok(W.calls.shares.slice(-1)[0] === idText(3) && W.c.next === 1, '2: SHARE after the name shares the same ID');
  }

  // ---- 3 CHECK NOW ----
  {
    const W = several();
    await fresh(W);
    V().cidHomeGo();
    await settle();
    toasts = [];
    press(stage(), 'CHECK NOW');
    await settle();
    ok(W.c.checks === 1 && toasts.indexOf('Checked 5 Ecash IDs.') >= 0, '3: CHECK NOW asks every ID and says how many', toasts.join(' | '));
    const D = several({ deaf: true });
    await fresh(D);
    V().cidHomeGo();
    await settle();
    toasts = [];
    press(stage(), 'CHECK NOW');
    await settle();
    ok(toasts.some((t) => /No relay answered/.test(t)), '3: no relay: said', toasts.join(' | '));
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
    await fresh(W);
    V().cidHomeGo();
    await settle();
    press(stage(), 'VIEW ALL IDS');
    await settle();
    ok(!stage() && /^MY IDS/.test(cardTitle()) && pillLabels().join('|') === 'Ecash ID 9|Stall|Ecash ID 7|Market' && /MORE/.test(card()),
      '4: MY IDS: newest first, four to a card, MORE', pillLabels().join('|'));
    ok(pillNotes()[0] === '9 Nov 2026, 08:05 · Nothing received yet' && pillNotes()[2] === '7 Nov 2026, 09:00 · 2 payments · $ 2.70',
      '4: each with when it was made and what it received, written as HISTORY writes it (2,000 sats at $60,000 and $1.50)', pillNotes().join(' / '));
    press(A._blockedEl, 'MORE');
    await settle();
    ok(pillLabels().join('|') === 'Tip jar|Ecash ID 0' && pillNotes()[0] === 'Date not known · 1 payment · $ 0.40' && pillNotes()[1] === 'Your first ID · Nothing received yet' && !/MORE/.test(card()),
      '4: MORE shows the rest: one a restore learned of, and the first ID from before', pillNotes().join(' / '));
  }

  // ---- 5 storage would not take the counter ----
  {
    const W = several({ stale: true, next: 6 });
    await fresh(W);
    V().cidHomeGo();
    await settle();
    ok(/ECASH ID 5/.test(pairText(stage())) && toasts.some((t) => /could not note a new Ecash ID/.test(t)), '5: the last ID again, and said', toasts.join(' | '));
    const N = several({ refuse: true });
    await fresh(N);
    V().cidHomeGo();
    await settle();
    ok(!stage() && /NO ECASH ID/.test(card()) && /could not note/.test(card()), '5: none at all: NO ECASH ID, and why', card().slice(0, 120));
  }

  // ---- 6 the ? ----
  {
    const W = several();
    await fresh(W);
    V().cidHomeGo();
    await settle();
    press(stage(), '?');
    await settle();
    const words = 'By naming this ID, you can keep track of all the payments that come from the person or group you are sharing it with.'
      + '\n\nIf you don’t give it a name, we will just add a number to it.\n\nYou can edit the name of your Ecash IDs at any time.';
    const reason = A._blockedEl ? Array.prototype.slice.call(A._blockedEl.querySelectorAll('div')).map((d) => d.textContent).find((t) => /^By naming/.test(t)) : '';
    ok(cardTitle() === 'NAME THIS ID' && reason === words && /CLOSE/.test(card()) && !!stage() && W.c.names.length === 0 && W.c.next === 1,
      '6: the ? opens the usual card with the keeper\'s words, over the code, naming nothing', JSON.stringify(reason).slice(0, 80));
    press(A._blockedEl, 'CLOSE');
    await settle();
    ok(!card() && !!stage(), '6: CLOSE leaves the code up');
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
    A.cidListCard(0);
    await settle();
    const said = pillNotes()[0];
    press(A._blockedEl, 'Ecash ID 7');
    await settle();
    let v = V();
    const items = () => (V().historyGroups || []).reduce((a, g) => a.concat(g.items), []);
    // the rows read for the screen, with their hashes: the ID's own while it shows one, else the whole list
    const raw = () => (Number.isInteger(A.state.histCid) ? A.state.histCidRows || [] : A.state.history || []).reduce((a, g) => a.concat(g.items), []);
    const rawHashes = () => raw().map((t) => t.hash).sort().join(',');
    ok(A.state.screen === 'history' && v.histTitle === 'ECASH ID 7' && v.histTitlePlain && !v.histMintPick && !v.histFilterShown && v.histClearVis === 'hidden',
      '7: a tap opens HISTORY with the ID\'s name at the top, as its title, with no filters', v.histTitle);
    const hashes = rawHashes();
    ok(hashes === 'a7,b7', '7: only the receives that came to ID 7, from every mint: not ID 4\'s, ID 0\'s, a payment out, a Lightning receive, one waiting, nor the walk home', hashes);
    const sum = items().reduce((n, t) => n + Number(String(t.amtText).replace(/[^0-9.]/g, '')), 0).toFixed(2);
    ok(/2 payments · \$ 2\.70$/.test(said) && sum === '2.70' && v.histAuditTitle === '2 PAYMENTS RECEIVED' && /^\$ 2\.70 in all/.test(v.histAuditBody),
      '7: the count and the total MY IDS said are the rows shown here, added up', said + ' / ' + sum + ' / ' + v.histAuditBody);
    ok(items().every((t) => t.balText === ''), '7: and no running balance, which is the wallet\'s');
    ok(v.histNotes.length === 1 && v.histNotes[0].name === 'Show this Ecash ID', '7: a row above the payments shows its code again');
    v.histNotes[0].open();
    await settle();
    ok(JSON.stringify(W.c.at) === '[7]' && W.c.next === 0 && /NOT NAMED/.test(pairText(stage())) && buttons(stage()).indexOf('NAME THIS ID') >= 0 && buttons(stage()).indexOf('SHARE') >= 0 && buttons(stage()).indexOf('CHECK NOW') >= 0,
      '7: its code again, NOT NAMED · ECASH ID 7, to name, share and check; no counter moves', pairText(stage()).slice(0, 100));
    press(stage(), 'NAME THIS ID');
    await settle();
    await typeIn('Bob', 'SAVE');
    press(stage(), 'DONE');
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
    A.cidListCard(0);
    await settle();
    ok(/3 payments · \$ 3\.30$/.test(pillNotes()[0]) && /2 payments · \$ 1\.20$/.test(pillNotes()[1]), '7: and MY IDS says the same', pillNotes().join(' / '));
    shutCard();
    v.histAuditGo();
    await settle();
    v = V();
    ok(A.state.screen === 'history' && v.histTitle !== 'BOB' && v.histFilterShown && raw().some((t) => t.hash === 'o1') && raw().some((t) => t.hash === 'ln1'),
      '7: ALL PAYMENTS is the whole list again', v.histTitle);
    A.cidIdHistory(4);
    await settle();
    ok(V().histTitle === 'TIP JAR' && rawHashes() === 'a4,c4' && items().length === 2, '7: and from MY IDS again, another ID', V().histTitle);
    A.back();
    await settle();
    ok(A.state.screen !== 'history' && A.state.histCid == null, '7: back off an ID\'s HISTORY lets its filter go', String(A.state.histCid));
    A.go('history');
    await settle();
    ok(A.state.histCid == null && V().histFilterShown, '7: and HISTORY opened again is the whole list');
    // a filter left behind by any other way out is no filter at the next way in
    A.setState({ screen: 'home', stack: [], histCid: 4 });
    await settle();
    A.go('history');
    await settle();
    ok(A.state.histCid == null && V().histFilterShown && V().histTitle !== 'TIP JAR', '7: HISTORY from anywhere is the whole list', V().histTitle);
    const z = several({ list: LIST, log: LOG });
    await fresh(z);
    A.cidIdHistory(0);
    await settle();
    ok(rawHashes() === 'a0' && items().length === 1, '7: a receive filed before there were several is ID 0\'s', rawHashes());
  }

  // ---- 8 VIEW ALL IDS behind the lock the phone has ----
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
    press(stage(), 'VIEW ALL IDS');
    await settle();
    ok(asked.join('|') === 'To see your Ecash IDs.' && !/MY IDS/.test(cardTitle()) && !/Tip jar/.test(card()),
      '8: with a PIN set, VIEW ALL IDS asks it first and shows no name before', asked.join('|') + ' / ' + cardTitle());
    passOn();
    await settle();
    ok(/^MY IDS/.test(cardTitle()) && pillLabels().join('|') === 'Tip jar|Ecash ID 0', '8: passed, MY IDS', pillLabels().join('|'));
    shutCard();
    // FACE ID LOCK with no PIN: asked the same way
    asked.length = 0;
    const F = several({ list: LIST, log: [] });
    F.faceLock = () => true; F.screenLocked = () => true; F.biometric = () => Promise.resolve('yes');
    await fresh(F);
    V().cidHomeGo();
    await settle();
    press(stage(), 'VIEW ALL IDS');
    await settle();
    ok(asked.join('|') === 'To see your Ecash IDs.' && !/MY IDS/.test(cardTitle()), '8: with FACE ID LOCK, asked first too', asked.join('|'));
    // no lock at all: MY IDS at once, nothing asked
    asked.length = 0;
    const N = several({ list: LIST, log: [] });
    await fresh(N);
    V().cidHomeGo();
    await settle();
    press(stage(), 'VIEW ALL IDS');
    await settle();
    ok(asked.length === 0 && /^MY IDS/.test(cardTitle()), '8: with no lock, MY IDS at once', asked.join('|') + ' / ' + cardTitle());
    shutCard();
    A.lockAsk = realAsk;
  }

  if (errors.length) console.log('      page errors: ' + errors.slice(0, 3).join(' | '));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
