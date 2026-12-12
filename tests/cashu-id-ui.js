'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* cashu-id-ui.js — the Ecash ID, as a person sees it (build/app/26o-cashu-id.js).
 *
 *     node tests/cashu-id-ui.js
 *
 *   1  MY ECASH ID is in the menu; it shows the ID's code on the stage screen with SHARE, which hands the string to the
 *      share sheet, and from then on the phone listens for payments to it
 *   2  an ID pasted or scanned (`acceptTarget`) pays that person (the keeper, 2026-12-11): a new one asks NAME THIS CONTACT? with
 *      a field, NEXT keeps it under the name typed (or "Ecash ID" left empty) and opens SET AMOUNT for them; one already a contact
 *      goes straight to SET AMOUNT; CANCEL keeps and pays nothing; your own is said to be yours; a mistyped one is refused in
 *      words; from a card's SEND (which pays Lightning only) it is only added
 *      (the ID's last six characters on the card and the confirmation, `cidPrintLine`; 26o-cashu-id.js `cidPayAsk`, `cidAddGo` with its then, `cidOwnCard`, `cidBadCard`)
 *  2b at a mint with two balances (`cidNext`, `cidCovers`): the amount first, then CURRENCY where both can pay, then the confirmation in the one picked;
 *      where only one can, no question
 *   3  in CONTACTS an ID reads ECASH ID; tapped, from the menu's CONTACTS or SEND's, SET AMOUNT asks how much to send to them; NEXT, the confirmation names
 *      them, says once that the money comes back to this phone after thirty days, and PAY pays them by `cashuIdPay`
 *   4  a payment at a mint this phone does not use: PAID AT ANOTHER MINT, with BRING IT HOME (its fee, or grey with why),
 *      KEEP IT THERE, SEND IT BACK where the payer proved who it is, DECIDE LATER and the tick "Always do this for <mint>";
 *      unanswered, a row in HISTORY (At <mint> · tap to decide) that opens it again; SETTINGS > OTHER MINTS lists what was
 *      remembered and forgets it
 *   5  MY ECASH ID has SHARE and its X, and no ANY WALLET button
 *   6  paid to the ID key itself: PAID TO YOUR ID KEY, "<name or Someone> paid you without blinding the key. …", LEAVE IT
 *      first (quiet) and TAKE IT ANYWAY, each answered to `cashuIdUnblinded`
 *   7  home's round button at the top left has MY ECASH ID's profile drawing and opens MY ECASH ID, nothing armed to open
 *      the menu after: its X goes home; with no ID to read, NO ECASH ID as from the menu
 *   8  no messages: no chat or INBOX screen, no unread counts, no NEW MESSAGES in CONTACTS
 *   9  empty CONTACTS: its words, PASTE (reading the clipboard, straight to the name; nothing it can add is THAT WON'T WORK)
 *      and SCAN, each where the wallet can do it, adding an Ecash ID or a Lightning address and paying nothing; no search
 *      button until there is a contact; two IDs left unnamed are told apart by their last characters (`cidRowName`,
 *      `cidPrint`) (`cidClipboardAdd`, `cidScanAsk`, `ctAddAsk`, `contactsEmptyText`)
 *  10  no FOXY CARD and no CHAT in the menu; CARD where CONTACTS was (home has CONTACT); MY ECASH ID with the profile drawing; a screen opened from the menu goes back
 *      to the menu when it is left (MY ECASH ID's X too), a payment that ends on PAID does not, nor one that comes in
 *      over home, nor a swap still going; a row that only says something (SWAP offline) leaves nothing armed
 *  12  (outside audit 2) cidNext, cidCheckPrice, cidPriceWaits, cidSpec, cidSend (M3a); cidAddGo, cidSameName, cidSameNameCard,
 *      cidPrint, cidRowName, and the wallet's cidPrintOf with CID_PRINT_TAG, cidPrintCache, cidPrintCount (M1); cidCleanName (M2);
 *      cidPayAsk, saAccept, saContact, saCidCheck (lows)
 *  11  the whole menu in the keeper's order (21-render-values.js): MINTS, SECURITY, SETTINGS, OFFLINE LIMITS, every
 *      section open and each shutting in place, the gap above each heading the gap under MENU; BACKUP ACCOUNT at the very
 *      top only with money and the words not checked; TRANSFER MONEY keeps its rule; no PUSH NOTIFICATIONS and no
 *      PRIVATE LNURL
 *
 * The real page, rendered in jsdom by build/foxy-render.js, over a stand-in wallet whose reader of ID strings is the real
 * wallet's (build/wallet/08e-cashu-id.js). Run `python3 tools/pack-index.py` first: this reads build/foxy-app.js. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { loadReal, openMenuSection, openAllMenuSections } = require('./harness');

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
// a third phone's, for a new ID left unnamed
const KEYS_BOB = require('./harness').cashuIdKeys(seedOfWords('letter advice cage absurd amount doctor acoustic avoid letter advice cage above'));
const ID_BOB = REAL._cashuIdEncode(KEYS_BOB.id, KEYS_BOB.nostr, KEYS_BOB.sig);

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
    balanceAt: (m) => (String(m || '').replace(/\/+$/, '') === MINT ? 50000 : 0), balanceSats: () => Promise.resolve(50000), balanceOf: (u) => (u === 'usd' ? 0 : 50000),
    rate: () => Promise.resolve(PRICE), agreedRate: () => Promise.resolve(PRICE),
    transactions: () => Promise.resolve([]),
    book: () => book.slice(),
    // a Lightning address kept as a contact, as the wallet's `remember` keeps it (20-helpers.js)
    remember(handle, name) {
      calls.remembers = (calls.remembers || []).concat([[handle, name]]);
      const at = book.findIndex((c) => !c.cid && String(c.handle).toLowerCase() === String(handle).toLowerCase());
      const row = { handle, name: name || String(handle).split('@')[0], at: Date.now() };
      if (at >= 0) book[at] = row; else book.unshift(row);
      return book.slice();
    },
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
    // the fingerprint and the name rule are the real wallet's (08e-cashu-id.js `cidPrintOf`, `cidCleanName`)
    cashuIdPrint: (t) => REAL.cashuIdPrint(t),
    cashuIdCleanName: (n) => REAL.cashuIdCleanName(n),
    cashuIdDecode: (t) => REAL.cashuIdDecode(t),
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
  // MY ECASH ID's X at the top left (the keeper, 2026-11-27: the X closes it; there is no DONE)
  const xOf = (st) => (st ? st.querySelector('[data-cid-close]') : null);
  const pressX = (st) => { const x = xOf(st); if (!x) return false; x.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); return true; };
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

  // ---- 1 MY ECASH ID ----
  {
    const W = stubWallet();
    await fresh(W, { open0: true });
    const row = V().menuTiles.find((m) => m.label === 'ECASH ID');
    ok(!!row && !V().menuItems.some((m) => m.label === 'MY ECASH IDS'), 'ECASH ID is one of the menu’s six buttons, and no row', V().menuTiles.map((m) => m.label).join(', '));
    row.tap();
    await settle();
    const st = stage();
    ok(!!st && st.getAttribute('data-stage') === 'cashuId' && /MY ECASH ID/.test(st.textContent), 'it opens the stage screen MY ECASH ID');
    const img = st && st.querySelector('[data-stage-qr]');
    ok(!!img && String(img.getAttribute('src')).indexOf(encodeURIComponent(ID_MINE.slice(0, 24))) >= 0, 'with the ID string as its QR code');
    ok(/SHARE/.test(st.textContent) && !!xOf(st) && !/DONE/.test(st.textContent), 'SHARE and the X, no DONE');
    press(st, 'SHARE');
    ok(W.calls.shares.length === 1 && W.calls.shares[0] === ID_MINE, 'SHARE hands the ID string to the share sheet');
    ok(W.calls.shown === 1, 'and showing it is what starts the listening');
    pressX(st);
    await settle();
    ok(!stage(), 'the X closes it');
  }

  // ---- 2 a pasted or scanned ID pays that person (the keeper, 2026-12-11) ----
  {
    const W = stubWallet();
    await fresh(W, { screen: 'sendHow', stack: ['home'], flow: 'send' });
    ok(REAL.classify(ID_ALICE) === 'cashuid', 'a pasted ID is a cashuid to the wallet');
    A.acceptTarget(ID_ALICE);
    await settle();
    ok(/NAME THIS CONTACT\?/.test(card()) && /An Ecash ID from another Foxy\./.test(card()), 'a new one, pasted: NAME THIS CONTACT? first', card());
    const field = A._blockedEl && A._blockedEl.querySelector('input');
    ok(!!field && field.value === '' && /NEXT/.test(card()) && /CANCEL/.test(card()), 'with an empty field, NEXT and CANCEL');
    // the ID's fingerprint on the card (review LOW-1; outside audit 2, M1: 12 characters of SHA-256 of its ID key, not its tail)
    const printOf = (id) => REAL.cashuIdPrint(id);
    ok(/^[A-Za-z0-9_-]{4} [A-Za-z0-9_-]{4} [A-Za-z0-9_-]{4}$/.test(printOf(ID_ALICE)) && printOf(ID_ALICE).indexOf(ID_ALICE.slice(-6)) < 0
      && printOf(ID_ALICE) === printOf(REAL.cashuIdDecode(ID_ALICE).id), 'the fingerprint: 12 characters in three fours, from the ID key, not the string’s tail', printOf(ID_ALICE));
    const detail = () => (A._blockedEl && A._blockedEl.querySelector('[data-card-detail]') ? A._blockedEl.querySelector('[data-card-detail]').textContent : '');
    ok(detail() === 'Ecash ID ' + printOf(ID_ALICE), 'and the ID’s fingerprint under the words: Ecash ID ' + printOf(ID_ALICE), detail());
    // CANCEL: nothing kept, nothing paid, the person still on SEND
    press(A._blockedEl, 'CANCEL');
    await settle();
    ok(!card() && W.calls.adds.length === 0 && A.state.screen === 'sendHow', 'CANCEL keeps nothing and starts no payment', JSON.stringify([W.calls.adds, A.state.screen]));
    A.acceptTarget(ID_ALICE);
    await settle();
    A._blockedEl.querySelector('input').value = '  Alice ';
    press(A._blockedEl, 'NEXT');
    await settle();
    ok(W.calls.adds.length === 1 && W.calls.adds[0][0] === ID_ALICE && W.calls.adds[0][1] === 'Alice', 'NEXT keeps it under the name typed', JSON.stringify(W.calls.adds));
    ok(toasts.some((t) => /Alice is in your contacts/.test(t)) && (A.state.contacts || []).some((c) => c.cid && c.name === 'Alice'), 'says so, and the contacts are read again', toasts.join(' | '));
    ok(A.state.screen === 'amount' && A.state.flow === 'send' && A.state.recipientKind === 'cashuid' && A.state.recipientName === 'Alice'
      && A.state.recipient === ID_ALICE && A.state.stack.slice(-1)[0] === 'sendHow' && !card(),
      'then SET AMOUNT for Alice, SEND under it', JSON.stringify({ s: A.state.screen, k: A.state.recipientKind, n: A.state.recipientName, st: A.state.stack }));
    ok(V().amountSubtitle === 'How much to send to Alice?', 'asking how much to send to Alice', V().amountSubtitle);
    // the confirmation names the ID by its last characters under RECEIVER (and under TO in the older look)
    A.setState({ amount: '5' }); await settle();
    V().next(); await settle();
    const cspec = A.confirmSpec();
    const recv = (cspec.stack || []).find((x) => x.label === 'RECEIVER');
    ok(A.state.screen === 'cidConfirm' && !!recv && recv.value === 'ALICE' && recv.sub === printOf(ID_ALICE)
      && cspec.rows.some((r) => r.label === 'TO' && r.sub === printOf(ID_ALICE)),
      'the confirmation: RECEIVER ALICE, with ' + printOf(ID_ALICE) + ' under it', JSON.stringify(recv));
    ok(V().cfStack.some((x) => x.label === 'RECEIVER' && x.sub === printOf(ID_ALICE) && x.subShown), 'drawn under the name', JSON.stringify(V().cfStack.map((x) => [x.label, x.sub])));
    // a known one: straight to the amount, nothing asked and nothing added
    await fresh(W, { screen: 'sendScan', stack: ['home'], flow: 'send' });
    A.acceptTarget(ID_ALICE);
    await settle();
    ok(!card() && A.state.screen === 'amount' && A.state.recipientKind === 'cashuid' && A.state.recipientName === 'Alice' && W.calls.adds.length === 1,
      'a contact already, scanned: SET AMOUNT for Alice at once, no name asked', JSON.stringify([card(), A.state.screen, W.calls.adds.length]));
    // a new one left unnamed: kept as "Ecash ID", and paid as one
    await fresh(W, { screen: 'sendHow', stack: ['home'], flow: 'send' });
    A.acceptTarget(ID_BOB);
    await settle();
    press(A._blockedEl, 'NEXT');
    await settle();
    ok(W.calls.adds.length === 2 && W.calls.adds[1][0] === ID_BOB && W.calls.adds[1][1] === 'Ecash ID'
      && A.state.screen === 'amount' && A.state.recipientName === 'Ecash ID', 'the name left empty: kept as Ecash ID, then SET AMOUNT', JSON.stringify(W.calls.adds));
    await fresh(W);
    A.acceptTarget(ID_MINE);
    await settle();
    ok(/THIS IS YOUR ECASH ID/.test(card()) && A.state.screen === 'home', 'your own is said to be yours', card());
    shutCard();
    const bad = ID_ALICE.slice(0, 50) + (ID_ALICE[50] === 'A' ? 'B' : 'A') + ID_ALICE.slice(51);
    A.acceptTarget(bad);
    await settle();
    ok(/THAT WON.T WORK/.test(card()) && /That is not an Ecash ID\./.test(card()), 'a mistyped one: That is not an Ecash ID.', card());
    ok(W.calls.adds.length === 2 && A.state.screen === 'home', 'and nothing is added or started for either');
    shutCard();
    // version 1, with no signature of the ID's own: not an ID
    ok(ID_ALICE_V1.length === 102 && REAL.classify(ID_ALICE_V1) === 'cashuid', 'a version 1 string is still named an Ecash ID');
    A.acceptTarget(ID_ALICE_V1);
    await settle();
    ok(/THAT WON.T WORK/.test(card()) && /That is not an Ecash ID\./.test(card()) && !/NAME THIS CONTACT/.test(card()),
      'a version 1 string, pasted or scanned: That is not an Ecash ID., with no name to type', card());
    ok(W.calls.adds.length === 2, 'and nothing is added');
    shutCard();
    // from a card's SEND, which pays Lightning only: added, as before, and nothing paid
    const realOut = A.fcOutMode;
    A.fcOutMode = () => true;
    A.acceptTarget(ID_BOB);
    await settle();
    ok(/NAME THIS CONTACT\?/.test(card()) && /You have this Ecash ID as Ecash ID/.test(card()) && /SAVE/.test(card()) && detail() === 'Ecash ID ' + printOf(ID_BOB),
      'from a card’s SEND: NAME THIS CONTACT? to add it, with SAVE, and the ID’s last characters', card());
    A._blockedEl.querySelector('input').value = 'Bob';
    press(A._blockedEl, 'SAVE');
    await settle();
    A.fcOutMode = realOut;
    ok(W.calls.adds.length === 3 && W.calls.adds[2][1] === 'Bob' && A.state.screen === 'home' && W.calls.pays.length === 0, 'SAVE renames it, and nothing is paid', JSON.stringify([W.calls.adds, A.state.screen]));
  }

  // ---- 2b two balances: the amount, then CURRENCY where both can pay, then the confirmation ----
  {
    const W = stubWallet();
    W.twoUnits = () => true;
    W.mintUnits = () => ['sat', 'usd'];
    W.walletChoice = () => ({ hold: 'both' });
    W.balanceOf = (u) => (u === 'usd' ? 2000 : 50000);
    // the fee as the confirmation counts it: none here, short only past what is held
    W.sendShortfall = (n, o) => { const have = (o && o.unit) === 'usd' ? A.state.balUsdCents : 50000; return n > have ? { short: true, need: n, fee: 0, have, why: 'short' } : { short: false, fee: 0 }; };
    await W.cashuIdAdd(ID_ALICE, 'Alice');
    await fresh(W, { screen: 'sendHow', stack: ['home'], flow: 'send', balUsdCents: 2000 });
    A.acceptTarget(ID_ALICE);
    await settle();
    ok(A.state.screen === 'amount' && A.state.recipientKind === 'cashuid', 'SET AMOUNT first, with no CURRENCY before it', A.state.screen);
    A.setState({ amount: '5', unit: 'USD' });
    await settle();
    V().next();
    await settle(); await settle();
    ok(A.state.screen === 'currency' && V().curQuestion === 'What do you want to send?' && V().curCards.length === 2, 'NEXT, both can pay $5: CURRENCY asks which', JSON.stringify([A.state.screen, V().curQuestion]));
    const usdTile = V().curCards.find((c) => c.name === 'DOLLARS');
    ok(!!usdTile && !usdTile.tag && V().curCards.every((c) => !c.tag), 'both offered, neither greyed', JSON.stringify(V().curCards.map((c) => [c.name, c.tag])));
    usdTile.tap();
    await settle(); await settle();
    ok(A.state.screen === 'cidConfirm' && A.state.cidUnit === 'usd' && A.state.cidAmount === 500, 'DOLLARS: the confirmation for $5.00 in dollars', JSON.stringify([A.state.screen, A.state.cidUnit, A.state.cidAmount]));
    const spec = A.confirmSpec();
    ok(spec.rows.some((r) => r.label === 'PAYING FROM' && /DOLLARS/.test(r.value)), 'PAYING FROM says DOLLARS', JSON.stringify(spec.rows.map((r) => r.label + ' ' + r.value)));
    spec.go();
    await settle();
    ok(W.calls.pays.length === 1 && W.calls.pays[0].amount === 500 && W.calls.pays[0].opts.unit === 'usd', 'PAY pays Alice 500 cents from the dollars', JSON.stringify(W.calls.pays));
    // back on CURRENCY goes to the amount, and BITCOIN there pays the figure's sats
    await fresh(W, { screen: 'sendHow', stack: ['home'], flow: 'send', balUsdCents: 2000 });
    A.acceptTarget(ID_ALICE);
    await settle();
    A.setState({ amount: '5', unit: 'USD' }); await settle();
    V().next(); await settle(); await settle();
    V().curBack(); await settle();
    ok(A.state.screen === 'amount' && A.state.amount === '5', 'back on CURRENCY: SET AMOUNT with the amount kept', JSON.stringify([A.state.screen, A.state.amount]));
    V().next(); await settle(); await settle();
    V().curCards.find((c) => c.name === 'BITCOIN').tap();
    await settle(); await settle();
    ok(A.state.screen === 'cidConfirm' && A.state.cidUnit === 'sat' && A.state.cidAmount === 6250, 'BITCOIN: $5 as 6,250 sats', JSON.stringify([A.state.screen, A.state.cidUnit, A.state.cidAmount]));
    // only the bitcoin can pay $30 ($20 in dollars): no question
    await fresh(W, { screen: 'sendHow', stack: ['home'], flow: 'send', balUsdCents: 2000 });
    A.acceptTarget(ID_ALICE);
    await settle();
    A.setState({ amount: '30', unit: 'USD' }); await settle();
    V().next(); await settle(); await settle();
    ok(A.state.screen === 'cidConfirm' && A.state.cidUnit === 'sat' && A.state.cidAmount === 37500, 'only bitcoin covers $30: straight to the confirmation in sats, nothing asked', JSON.stringify([A.state.screen, A.state.cidUnit, A.state.cidAmount]));
    // and only the dollars when there are no sats to speak of
    await fresh(W, { screen: 'sendHow', stack: ['home'], flow: 'send', balUsdCents: 2000, balSats: 0 });
    A.acceptTarget(ID_ALICE);
    await settle();
    A.setState({ amount: '5', unit: 'USD' }); await settle();
    V().next(); await settle(); await settle();
    ok(A.state.screen === 'cidConfirm' && A.state.cidUnit === 'usd' && A.state.cidAmount === 500, 'no bitcoin: straight to the confirmation in dollars', JSON.stringify([A.state.screen, A.state.cidUnit]));
  }

  // ---- 4 money at a mint this phone does not use: PAID AT ANOTHER MINT, its three answers and the tick; a row in HISTORY
  //      that opens it again; SETTINGS > OTHER MINTS for what was remembered ----
  {
    const W = stubWallet();
    const OTHER = 'https://home.example';
    const offer = (o) => Object.assign({ key: 'cid:k1', name: 'Carol', mint: OTHER, host: 'home.example', unit: 'sat', amount: 300, at: Date.now(),
      drop: Date.now() + 86400000, back: true, lands: 290, toUnit: 'sat', fee: 10, why: '', small: false, others: 0, total: 300, choice: '' }, o || {});
    let waiting = [offer()];
    let choices = [];
    const decided = [], cleared = [];
    W.cashuIdWaiting = () => waiting.slice();
    W.cashuIdDecide = (key, choice, always) => { decided.push({ key, choice, always }); waiting = waiting.filter((x) => x.key !== key); return Promise.resolve({ state: choice === 'home' ? 'taken' : choice === 'keep' ? 'there' : 'back', why: '' }); };
    W.cashuIdChoices = () => choices.slice();
    W.cashuIdChoiceClear = (host) => { cleared.push(host); choices = choices.filter((c) => host && c.host !== host); return choices.slice(); };
    await fresh(W, { screen: 'history', stack: ['home'] });
    A.cidWake();
    const at = A.mintNameOf(OTHER);
    ok(typeof W._onCashuIdOffer === 'function', 'the app listens for payments waiting at other mints');
    // a payment checked on the phone while the mint swaps it: said at once as arriving, never as received
    ok(typeof W._onCashuIdArriving === 'function', 'the app listens for a payment to the ID that is arriving');
    toasts = [];
    W._onCashuIdArriving({ unit: 'usd', amount: 125, name: 'Bob', mint: 'https://m.test' });
    ok(toasts.length === 1 && /^\$ 1\.25 from Bob is arriving$/.test(toasts[0]) && !/received|paid/i.test(toasts[0]), 'said: $ 1.25 from Bob is arriving', toasts.join(' | '));
    W._onCashuIdArriving({ unit: 'sat', amount: 0, name: '' });
    ok(toasts.length === 1, 'and nothing for no amount');
    W._onCashuIdOffer(offer());
    await settle();
    const root = () => A._blockedEl;
    ok(/PAID AT ANOTHER MINT/.test(card()) && card().indexOf('Carol sent you 300 sats at ' + at + ', a mint you don\u2019t use.') >= 0,
      'the card: Carol sent you 300 sats at ' + at + ', a mint you don’t use.', card());
    ok(/BRING IT HOME/.test(card()) && /fee about 10 sats/.test(card()) && /KEEP IT THERE/.test(card()) && /SEND IT BACK/.test(card()) && /DECIDE LATER/.test(card()),
      'BRING IT HOME with its fee under it, KEEP IT THERE, SEND IT BACK and DECIDE LATER', card());
    const tick = root() && root().querySelector('[data-tick]');
    ok(!!tick && tick.textContent === 'Always do this for ' + at && tick.getAttribute('aria-checked') === 'false', 'and the tick: Always do this for ' + at, tick && tick.textContent);
    tick.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    ok(tick.getAttribute('aria-checked') === 'true', 'the tick, ticked');
    press(root(), 'BRING IT HOME');
    await settle();
    ok(decided.length === 1 && decided[0].key === 'cid:k1' && decided[0].choice === 'home' && decided[0].always === true, 'BRING IT HOME with the tick: remembered for that mint', JSON.stringify(decided));
    ok(toasts.some((t) => /It came home from/.test(t)), 'and said', toasts.join(' | '));
    shutCard();
    /* as it arrives, nothing asked of any mint yet (red team EID-P2): BRING IT HOME is not grey, says the fee is asked first, asks it
     * (the wallet answers 'waiting' with the quoted card), and the same card comes back with the fee; a second press takes it */
    {
      const decide0 = W.cashuIdDecide;
      W.cashuIdDecide = (key, choice, always, how) => {
        decided.push({ key, choice, always, unquoted: !!(how && how.unquoted) });
        return Promise.resolve(decided.length === 2
          ? { state: 'waiting', why: '', view: offer({ key: 'cid:k0' }) }
          : { state: 'taken', why: '' });
      };
      waiting = [offer({ key: 'cid:k0', lands: 0, fee: 0, toUnit: '', unquoted: true })];
      W._onCashuIdOffer(waiting[0]);
      await settle();
      const homeBtn = root() && Array.prototype.slice.call(root().querySelectorAll('div')).filter((d) => d.textContent === 'BRING IT HOME').pop();
      ok(!!homeBtn && homeBtn.getAttribute('aria-disabled') !== 'true' && card().indexOf('Foxy asks ' + at + ' for the fee first.') >= 0 && !/fee about/.test(card()),
        'not quoted yet: BRING IT HOME says the fee is asked first', card());
      press(root(), 'BRING IT HOME');
      await settle();
      ok(decided.length === 2 && decided[1].key === 'cid:k0' && decided[1].choice === 'home' && /fee about 10 sats/.test(card()) && /PAID AT ANOTHER MINT/.test(card()),
        'pressed: the fee is asked, and the same card shows it', card());
      press(root(), 'BRING IT HOME');
      await settle();
      ok(decided.length === 3 && toasts.some((t) => /It came home from/.test(t)), 'pressed again: it comes home', JSON.stringify(decided.slice(1)));
      /* the wallet is told which card was pressed: one that said the fee is asked first, so another payment's quote at that
       * mint cannot take it with no fee shown; then the one that showed it */
      ok(decided[1].unquoted === true && decided[2].unquoted === false, 'the wallet is told whether the card pressed showed the fee', JSON.stringify(decided.slice(1)));
      decided.splice(1);
      W.cashuIdDecide = decide0;
      shutCard();
    }
    // KEEP IT THERE, no tick; no SEND IT BACK for a payer who did not prove who it is
    waiting = [offer({ key: 'cid:k2', back: false, name: '' })];
    W._onCashuIdOffer(waiting[0]);
    await settle();
    ok(/An Ecash ID sent you 300 sats/.test(card()) && !/SEND IT BACK/.test(card()), 'an unproved payer: An Ecash ID, and no SEND IT BACK', card());
    press(root(), 'KEEP IT THERE');
    await settle();
    ok(decided.length === 2 && decided[1].choice === 'keep' && decided[1].always === false, 'KEEP IT THERE, not remembered', JSON.stringify(decided[1]));
    ok(toasts.some((t) => /Kept at .+\. It is one of your mints now\./.test(t)), 'and said', toasts.slice(-1).join(''));
    shutCard();
    // SEND IT BACK
    waiting = [offer({ key: 'cid:k3' })];
    W._onCashuIdOffer(waiting[0]);
    await settle();
    press(root(), 'SEND IT BACK');
    await settle();
    ok(decided.length === 3 && decided[2].choice === 'back', 'SEND IT BACK', JSON.stringify(decided[2]));
    ok(toasts.some((t) => t === 'Sent back to Carol.'), 'and said: Sent back to Carol.', toasts.slice(-1).join(''));
    shutCard();
    // too small to bring home: the card all the same, BRING IT HOME grey with the reason, and it does nothing
    waiting = [offer({ key: 'cid:k4', amount: 5, total: 5, lands: 0, fee: 0, small: true, why: 'Too small to bring home: the fee would take all of it.' })];
    W._onCashuIdOffer(waiting[0]);
    await settle();
    const home = root() && Array.prototype.slice.call(root().querySelectorAll('div')).filter((d) => d.textContent === 'BRING IT HOME').pop();
    ok(!!home && home.getAttribute('aria-disabled') === 'true' && /Too small to bring home: the fee would take all of it\./.test(card()),
      'too small: BRING IT HOME is grey, with the reason', card());
    press(root(), 'BRING IT HOME');
    await settle();
    ok(decided.length === 3 && !!root(), 'pressed, it does nothing');
    press(root(), 'KEEP IT THERE');
    await settle();
    ok(decided.length === 4 && decided[3].key === 'cid:k4' && decided[3].choice === 'keep', 'KEEP IT THERE still does', JSON.stringify(decided[3]));
    shutCard();
    // dollars, landing as sats: the fee in dollars and what it lands as
    waiting = [offer({ key: 'cid:k5', unit: 'usd', amount: 300, total: 300, toUnit: 'sat', lands: 3875, fee: 6 })];
    W._onCashuIdOffer(waiting[0]);
    await settle();
    ok(/Carol sent you \$3\.00 at/.test(card()) && /fee about \$0\.06 \u00b7 lands as 3,875 sats/.test(card()), 'dollars: $3.00, fee about $0.06 · lands as 3,875 sats', card());
    shutCard();
    // DECIDE LATER: nothing asked of the wallet; the row in HISTORY opens the card again
    waiting = [offer({ key: 'cid:k6', amount: 5, total: 5 })];
    W._onCashuIdOffer(waiting[0]);
    await settle();
    press(root(), 'DECIDE LATER');
    await settle();
    ok(!card() && decided.length === 4, 'DECIDE LATER: it waits, nothing decided');
    A.loadHistory();
    await settle();
    const items = [].concat(...(A.state.history || []).map((g) => g.items));
    const row = items.find((t) => t.cidWait);
    ok(!!row && row.name === 'From Carol' && row.sats === 5 && row.pending === true && row.dir === 'in', 'HISTORY lists what waits: From Carol, 5 sats, pending', JSON.stringify(row));
    const shown = (V().historyGroups || V().history || []);
    const flat = [].concat(...shown.map((g) => g.items || []));
    const tile = flat.find((t) => /Carol/.test(String(t.name)));
    // (its date on the second line and its time on the third, how it stands after the time: the HISTORY rows of 2026-11-27)
    ok(!!tile && tile.line2 === 'TODAY' && / \u00b7 At /.test(tile.line3) && tile.line3.endsWith(' \u00b7 At ' + at + ' \u00b7 tap to decide'), 'its line: At ' + at + ' · tap to decide, after its time', JSON.stringify(tile && { l2: tile.line2, l3: tile.line3 }));
    if (tile) tile.open();
    await settle();
    ok(/PAID AT ANOTHER MINT/.test(card()) && /Carol sent you 5 sats/.test(card()), 'tapped, the card again', card());
    shutCard();
    waiting = [];
    if (tile) tile.open();
    await settle();
    ok(!card() && toasts.some((t) => t === 'That payment is no longer waiting.'), 'one no longer waiting says so');
    // SETTINGS > OTHER MINTS, only while something is remembered
    A.setState({ screen: 'home', open0: true, menuSettingsOpen: true });
    await settle(); await openAllMenuSections(A);
    ok(!V().menuItems.some((m) => m.label === 'OTHER MINTS'), 'with nothing remembered, SETTINGS has no OTHER MINTS');
    choices = [{ host: 'forge.example.com', choice: 'home' }, { host: 'home.example', choice: 'back' }];
    A.setState({ menuTick: 1 });
    await settle();
    const omRow = V().menuItems.find((m) => m.label === 'OTHER MINTS');
    ok(!!omRow, 'with an answer remembered, SETTINGS has OTHER MINTS', V().menuItems.map((m) => m.label).join(', '));
    omRow.tap();
    await settle();
    ok(/OTHER MINTS/.test(card()) && /forge\.example\.com \u00b7 BRING IT HOME/.test(card()) && /home\.example \u00b7 SEND IT BACK/.test(card()) && /FORGET ALL/.test(card()),
      'it lists each remembered answer, and FORGET ALL', card());
    press(root(), 'home.example \u00b7 SEND IT BACK');
    await settle();
    ok(cleared.length === 1 && cleared[0] === 'home.example' && toasts.some((t) => t === 'home.example asks again next time'), 'tapped, one is forgotten', JSON.stringify(cleared));
    shutCard();
  }

  // ---- 3 paying a contact ----
  {
    const W = stubWallet();
    await W.cashuIdAdd(ID_ALICE, 'Alice');
    await fresh(W, { screen: 'contacts', stack: ['home'] });
    // as the history pass writes them (16-history-lists.js, `merged`): the contact keeps its keys
    A.loadHistory();
    await settle();
    ok((A.state.contacts || []).some((c) => c.name === 'Alice' && c.cid && c.cid.id), 'the contacts the history pass writes keep the ID’s keys');
    const rows = V().contactAll;
    const alice = rows.find((r) => r.name === 'Alice');
    ok(!!alice && alice.handle === 'ECASH ID', 'in CONTACTS the ID reads ECASH ID', JSON.stringify(rows.map((r) => r.handle)));
    alice.tap();
    await settle();
    // from the menu's CONTACTS a contact goes to the amount: paying them is all a contact opens (16-history-lists.js)
    ok(A.state.screen === 'amount' && A.state.flow === 'send' && A.state.recipientKind === 'cashuid' && A.state.unit === 'USD'
      && A.state.stack.slice(-1)[0] === 'contacts', 'tapped: SET AMOUNT for Alice, in dollars, with CONTACTS under it',
      JSON.stringify({ s: A.state.screen, k: A.state.recipientKind, u: A.state.unit, st: A.state.stack }));
    // from SEND's CONTACTS the same row goes to the same amount
    A.setState({ screen: 'contacts', stack: ['home', 'sendHow'] });
    await settle();
    V().contactAll.find((r) => r.name === 'Alice').tap();
    await settle();
    ok(A.state.screen === 'amount' && A.state.flow === 'send' && A.state.recipientKind === 'cashuid' && A.state.recipientName === 'Alice'
      && A.state.stack.slice(-2).join(',') === 'sendHow,contacts', 'from SEND, CONTACTS: tapped, straight to the amount for Alice', A.state.screen + ' ' + A.state.stack.join(','));
    ok(V().amountSubtitle === 'How much to send to Alice?', 'asking how much to send to Alice', V().amountSubtitle);
    A.setState({ amount: '5' });
    await settle();
    V().next();
    await settle();
    ok(A.state.screen === 'cidConfirm' && A.state.cidAmount === 6250 && A.state.cidUnit === 'sat', 'NEXT: the confirmation, $5 as 6,250 sats', JSON.stringify({ s: A.state.screen, a: A.state.cidAmount }));
    const spec = A.confirmSpec();
    ok(spec.subtitle === 'If Alice has not collected it in 30 days it comes back to you, here or wherever your words are restored.',
      'R: it says once what happens if Alice does not collect it, and that the words bring it back too', spec.subtitle);
    ok(spec.rows.some((r) => r.label === 'TO' && r.value === 'ALICE') && spec.rows.some((r) => r.label === 'NETWORK' && r.value === 'ECASH ID'), 'TO ALICE, NETWORK ECASH ID');
    ok(!spec.rows.some((r) => /WHEN THEY OPEN FOXY/.test(String(r.value))) && spec.rows.some((r) => r.label === 'GOES BY'),
      'M2: and promises no time it arrives', JSON.stringify(spec.rows.map((r) => r.label + ' ' + r.value)));
    // (PAY and what leaves: the keeper, 2026-11-06)
    ok(/^PAY /.test(spec.cta), 'and PAY', spec.cta);
    spec.go();
    await settle();
    ok(W.calls.pays.length === 1 && W.calls.pays[0].who === ID_ALICE && W.calls.pays[0].amount === 6250 && W.calls.pays[0].opts.unit === 'sat'
      && W.calls.pays[0].opts.name === 'Alice', 'SEND pays Alice 6,250 sats by cashuIdPay', JSON.stringify(W.calls.pays));
    ok(!A.state.cidBusy, 'and the screen is no longer busy');
    // short with the fee: NOT ENOUGH on the confirmation, in the wallet's words, and PAY does nothing
    W.sendShortfall = (n, o) => ({ need: n + 1, fee: 1, have: 1000, short: true, unit: (o && o.unit) || 'sat', why: 'You have ₿ 1,000. This needs ₿ 6,251.' });
    A.setState({ screen: 'cidConfirm', cidAmount: 6250, cidUnit: 'sat', cidBusy: false, cidErr: '' });
    await settle();
    const shortSpec = A.confirmSpec();
    ok(shortSpec.cta === 'NOT ENOUGH' && shortSpec.warn === 'You have ₿ 1,000. This needs ₿ 6,251.', 'short: NOT ENOUGH, saying what is held and what it needs', JSON.stringify([shortSpec.cta, shortSpec.warn]));
    shortSpec.go();
    A.cidSend();
    await settle();
    ok(W.calls.pays.length === 1, 'and nothing is paid, by the button or otherwise', JSON.stringify(W.calls.pays.length));
    delete W.sendShortfall;
  }

  // ---- 5 no ANY WALLET: MY ECASH ID shows its code with SHARE and its X alone ----
  {
    const W = stubWallet();
    W.cashuIdAnyRequest = () => Promise.resolve({ text: 'creqAstub', id: 'id1', pub: '02' + '1'.repeat(64), unit: 'sat', mints: [MINT] });
    await fresh(W);
    A.cidShowCode(ID_MINE);
    await settle();
    ok(/SHARE/.test(stage().textContent) && !!xOf(stage()), 'MY ECASH ID has SHARE and its X', stage().textContent.slice(-60));
    ok(!/ANY WALLET/.test(stage().textContent), 'and no ANY WALLET, even where the wallet could make that request', stage().textContent.slice(-80));
    ok(typeof A.cidAnyShow === 'undefined' && typeof A.cidAnyShowCode === 'undefined', 'the screen it opened is gone');
    A.hideStage();
  }

  // ---- 6 paid to the ID key itself ----
  {
    const W = stubWallet();
    const answers = [];
    W.cashuIdUnblinded = (key, take) => { answers.push({ key, take }); return Promise.resolve({ state: take ? 'taken' : 'left', why: '' }); };
    W.balanceSats = () => Promise.resolve(50015);
    await fresh(W);
    A.cidWake();
    ok(typeof W._onCashuIdUnblinded === 'function', 'the app listens for payments made to the ID key itself');
    W._onCashuIdUnblinded({ key: 'cid:b1', name: '', mint: MINT, host: 'forge.example.com', unit: 'sat', amount: 15, at: Date.now(), refund: false });
    await settle();
    ok(/PAID TO YOUR ID KEY/.test(card()), 'the card: PAID TO YOUR ID KEY', card());
    ok(card().indexOf('Someone paid you without blinding the key. Taking it would let the mint link your payments together.') >= 0,
      'Someone paid you without blinding the key. Taking it would let the mint link your payments together.', card());
    const labels = Array.prototype.slice.call(A._blockedEl.querySelectorAll('div')).filter((d) => d.children.length === 0).map((d) => d.textContent);
    ok(labels.indexOf('LEAVE IT') >= 0 && labels.indexOf('TAKE IT ANYWAY') > labels.indexOf('LEAVE IT'), 'LEAVE IT first, then TAKE IT ANYWAY', JSON.stringify(labels));
    toasts = [];
    press(A._blockedEl, 'LEAVE IT');
    await settle();
    ok(answers.length === 1 && answers[0].key === 'cid:b1' && answers[0].take === false && !card(), 'LEAVE IT answers no, and the card closes');
    ok(toasts.length === 0, 'quietly', toasts.join(' | '));
    W._onCashuIdUnblinded({ key: 'cid:b2', name: 'Bob', mint: MINT, host: 'forge.example.com', unit: 'sat', amount: 12, at: Date.now(), refund: true });
    await settle();
    ok(card().indexOf('Bob paid you without blinding the key.') >= 0, 'a payer that proved who it is is named', card());
    press(A._blockedEl, 'TAKE IT ANYWAY');
    await settle();
    ok(answers.length === 2 && answers[1].key === 'cid:b2' && answers[1].take === true, 'TAKE IT ANYWAY answers yes', JSON.stringify(answers));
    ok(toasts.some((t) => /Taken\. The mint can link this payment to your Ecash ID\./.test(t)), 'and says what it costs', toasts.join(' | '));
  }

  // ---- 7 home's round button at the top left: MY ECASH ID's profile drawing, opening MY ECASH ID ----
  {
    const PROFILE = 'M12 12.2a4.1 4.1 0 1 0 0-8.2 4.1 4.1 0 0 0 0 8.2ZM4.5 20.5c0-3.9 3.4-6.4 7.5-6.4s7.5 2.5 7.5 6.4';
    const W = stubWallet();
    await fresh(W);
    const home = () => w.document.querySelector('[data-template="home"]');
    const btn = () => home() && home().querySelector('[data-cashu-id-button]');
    ok(!!btn() && btn().getAttribute('aria-label') === 'My Ecash ID' && btn().getAttribute('role') === 'button',
      'home: a round button at the top left, said as My Ecash ID', btn() ? btn().outerHTML.slice(0, 200) : 'none');
    ok(!!btn() && btn().style.left === '22px' && btn().style.top === '56px' && btn().style.width === '64px' && btn().style.height === '64px'
      && btn().style.borderRadius === '50%', 'where the chat button was, the menu button’s size and shape', btn() ? btn().getAttribute('style') : '');
    const menuBtn = home() && home().querySelector('[aria-label="Menu"]');
    ok(!!btn() && !!menuBtn && btn().style.background === menuBtn.style.background && btn().style.boxShadow === menuBtn.style.boxShadow
      && btn().style.border === menuBtn.style.border, 'and its style', btn() ? btn().style.background : '');
    const path = btn() && btn().querySelector('svg path');
    ok(!!path && path.getAttribute('d') === PROFILE, 'drawn with MY ECASH ID’s profile, a head and shoulders', path ? path.getAttribute('d') : '');
    ok(!home().querySelector('[data-chat-button]') && !home().querySelector('[data-chat-badge]'), 'no chat button and no unread count on home');
    if (btn()) btn().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const st = stage();
    ok(!!st && st.getAttribute('data-stage') === 'cashuId' && /MY ECASH ID/.test(st.textContent) && /SHARE/.test(st.textContent) && !!xOf(st),
      'tapped: MY ECASH ID, its code with SHARE and its X', st ? st.textContent.slice(0, 120) : 'no stage');
    ok(W.calls.shown === 1, 'showing it starts the listening, as from the menu');
    ok(!A.state.menuReturn && !A.state.open0, 'opened from home: nothing armed to open the menu', JSON.stringify(A.state.menuReturn));
    if (st) pressX(st);
    await settle(); await settle();
    ok(!stage() && A.state.screen === 'home' && !A.state.open0, 'its X: back to home, the menu shut', JSON.stringify([!!stage(), A.state.screen, A.state.open0]));
    A.hideStage();
    // no Ecash ID read yet: the same first-time path as the menu's row (`cidShow`)
    const W2 = stubWallet();
    W2.cashuIdMine = () => Promise.reject(new Error('Your words are not on this phone.'));
    await fresh(W2);
    if (btn()) btn().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle(); await settle();
    ok(!stage() && /NO ECASH ID/.test(card()) && /Your words are not on this phone\./.test(card()), 'with no ID to read: NO ECASH ID and why, as the menu row says', card());
    shutCard();
    A.hideStage();
  }

  // ---- 8 no messages anywhere: no chat screens, no counts, no NEW MESSAGES ----
  {
    const W = stubWallet();
    await W.cashuIdAdd(ID_ALICE, 'Alice');
    await fresh(W, { screen: 'contacts', stack: ['home'] });
    ok(!/NEW MESSAGES/.test(text()) && !V().contactAll.some((r) => r.unread), 'CONTACTS: no NEW MESSAGES and no unread counts', text().slice(0, 200));
    ok(typeof A.cidOpen === 'undefined' && typeof A.goInbox === 'undefined' && typeof A.renderCidChat === 'undefined' && typeof A.renderInbox === 'undefined',
      'the chat and INBOX screens are gone from the app');
    const v = V();
    ok(!('isInbox' in v) && !('isCidChat' in v) && !('goChat' in v) && !('chatBadge' in v), 'and their values', Object.keys(v).filter((k) => /chat|inbox/i.test(k)).join());
    ok(!/data-chat|isInbox|isCidChat|cmDraft/.test(markup), 'and their markup');
  }

  // ---- 9 empty CONTACTS: PASTE and SCAN add an Ecash ID or a Lightning address, and pay nothing (the keeper, 2026-12-11) ----
  {
    const W = stubWallet();
    W.scan = () => Promise.resolve('');
    await fresh(W, { screen: 'contacts', stack: ['home'] });
    ok(V().contactsEmpty === true
      && text().indexOf('Scan or paste an Ecash ID or a Lightning address to add a contact.') >= 0, 'empty CONTACTS: Scan or paste an Ecash ID or a Lightning address to add a contact.', text().slice(0, 300));
    ok(text().indexOf('Anyone you pay is saved here automatically.') < 0 && text().indexOf('Ask another Foxy user') < 0, 'and the old words are gone');
    const btn = (label) => screen() && [...screen().querySelectorAll('[role="button"]')].find((d) => d.textContent === label);
    ok(!!btn('PASTE') && !/ADD AN ECASH ID|PASTE AN ECASH ID/.test(text()), 'with PASTE', text().slice(0, 300));
    ok(!!btn('SCAN'), 'and SCAN');
    const searchBtn = () => !!(screen() && screen().querySelector('.fxShine1 circle'));
    ok(!searchBtn(), 'with nobody in CONTACTS the search button is hidden');
    // PASTE reads the clipboard through the bridge, the path home's PASTE takes, and goes straight to the name
    W.clipboard = () => { W.calls.clip = (W.calls.clip || 0) + 1; return Promise.resolve('  ' + ID_ALICE + '\n'); };
    press(screen(), 'PASTE');
    await settle();
    ok(W.calls.clip === 1 && /NAME THIS CONTACT\?/.test(card()), 'PASTE reads the clipboard once and asks NAME THIS CONTACT?', card());
    await typeIn('Alice', 'SAVE');
    ok(W.calls.adds.length === 1 && W.calls.adds[0][0] === ID_ALICE && W.calls.adds[0][1] === 'Alice', 'SAVE keeps the pasted ID under the name', JSON.stringify(W.calls.adds));
    ok(A.state.screen === 'contacts' && V().contactsEmpty === false && /Alice/.test(text()) && W.calls.pays.length === 0, 'the saved contact is on the CONTACTS list, the empty state gone, nothing paid', text().slice(0, 200));
    ok(searchBtn(), 'and with a contact the search button is back');
    // a Lightning address: named from what is before the @, kept, and nothing paid
    const WL = stubWallet();
    WL.clipboard = () => Promise.resolve(' lightning:carol@getalby.com ');
    await fresh(WL, { screen: 'contacts', stack: ['home'] });
    press(screen(), 'PASTE');
    await settle();
    ok(/NAME THIS CONTACT\?/.test(card()) && /A Lightning address\. Give it a name to find it in your contacts\./.test(card())
      && A._blockedEl.querySelector('input').value === 'carol', 'a Lightning address: NAME THIS CONTACT?, starting from carol', card());
    await typeIn('Carol', 'SAVE');
    ok(JSON.stringify(WL.calls.remembers) === JSON.stringify([['carol@getalby.com', 'Carol']]) && WL.calls.adds.length === 0, 'SAVE keeps it in the book as Carol', JSON.stringify(WL.calls.remembers));
    ok(A.state.screen === 'contacts' && /Carol/.test(text()) && /carol@getalby\.com/.test(text()) && WL.calls.pays.length === 0 && toasts.some((t) => t === 'Carol is in your contacts'),
      'on the list as Carol, said, and nothing paid', text().slice(0, 200));
    // an LNURL, scanned: the same
    const WU = stubWallet();
    const LNURL = 'LNURL1DP68GURN8GHJ7UM9WFMXJCM99E3K7MF0V9CXJ0M385EKVCENXC6R2C35XVUKXEFCV5MKVV34X5EKZD3EV56NYD3HXQURZEPEXEJXXEPNXSCRVWFNV9NXZCN9XQ6XYEFHVGCXXCMYXYMNSERXFQ5FNS';
    WU.scan = () => Promise.resolve(LNURL);
    await fresh(WU, { screen: 'contacts', stack: ['home'] });
    ok(REAL.classify(LNURL) === 'lnurl', 'an LNURL is lnurl to the wallet', REAL.classify(LNURL));
    press(screen(), 'SCAN');
    await settle();
    ok(/NAME THIS CONTACT\?/.test(card()) && A._blockedEl.querySelector('input').value === '', 'SCAN of an LNURL: NAME THIS CONTACT?', card());
    await typeIn('Dave', 'SAVE');
    ok(JSON.stringify(WU.calls.remembers) === JSON.stringify([[LNURL, 'Dave']]) && WU.calls.pays.length === 0 && A.state.screen === 'contacts', 'kept as Dave, nothing paid', JSON.stringify(WU.calls.remembers));
    // a clipboard with nothing to add: the THAT WON'T WORK card, in the words it always had, nothing kept
    const W2 = stubWallet();
    W2.clipboard = () => Promise.resolve('lnbc1notanid');
    await fresh(W2, { screen: 'contacts', stack: ['home'] });
    press(screen(), 'PASTE');
    await settle();
    ok(/THAT WON’T WORK/.test(card()) && /That is not an Ecash ID\./.test(card()) && W2.calls.adds.length === 0 && !W2.calls.remembers, 'a clipboard with nothing to add: THAT WON’T WORK, That is not an Ecash ID.', card());
    shutCard();
    const W2b = stubWallet();
    W2b.clipboard = () => Promise.resolve('');
    await fresh(W2b, { screen: 'contacts', stack: ['home'] });
    press(screen(), 'PASTE');
    await settle();
    ok(/THAT WON’T WORK/.test(card()) && /Nothing on the clipboard\./.test(card()), 'and an empty clipboard: Nothing on the clipboard.', card());
    shutCard();
    // a page with no clipboard bridge falls back to the card with a field
    const W2c = stubWallet();
    await fresh(W2c, { screen: 'contacts', stack: ['home'] });
    press(screen(), 'PASTE');
    await settle();
    ok(/PASTE AN ECASH ID/.test(card()), 'with no clipboard to read: the paste card with a field', card());
    await addFlow(W2c, ID_ALICE, 'Alice');
    // SCAN: the camera's text goes the same way
    const W3 = stubWallet();
    W3.scan = (what) => { W3.scanned = what; return Promise.resolve(ID_ALICE); };
    await fresh(W3, { screen: 'contacts', stack: ['home'] });
    press(screen(), 'SCAN');
    await settle();
    ok(W3.scanned === 'Scan an Ecash ID' && /NAME THIS CONTACT\?/.test(card()), 'SCAN reads the camera, then NAME THIS CONTACT?', card());
    shutCard();
    // a wallet that cannot read an ID offers neither button
    const W4 = stubWallet();
    delete W4.cashuIdCheck;
    await fresh(W4, { screen: 'contacts', stack: ['home'] });
    ok(!btn('PASTE') && !btn('SCAN'), 'where the wallet cannot read an ID: neither button');
    const W5 = stubWallet();
    await fresh(W5, { screen: 'contacts', stack: ['home'] });
    ok(!!btn('PASTE') && !btn('SCAN'), 'where it cannot scan: PASTE alone');
    // two IDs left unnamed (review LOW-2): each "Ecash ID" with its own last characters, in the list and in the search; a named one as named
    const W6 = stubWallet();
    await W6.cashuIdAdd(ID_ALICE, 'Ecash ID');
    await W6.cashuIdAdd(ID_BOB, 'Ecash ID');
    W6.remember('carol@getalby.com', 'Carol');
    await fresh(W6, { screen: 'contacts', stack: ['home'] });
    const names = V().contactAll.concat(V().contactFavs).map((r) => r.name).sort();
    const pa = 'Ecash ID ' + REAL.cashuIdPrint(ID_ALICE), pb = 'Ecash ID ' + REAL.cashuIdPrint(ID_BOB);
    ok(pa !== pb && names.indexOf(pa) >= 0 && names.indexOf(pb) >= 0 && names.indexOf('Carol') >= 0 && text().indexOf(pa) >= 0,
      'two unnamed IDs: ' + pa + ' and ' + pb + ', told apart; Carol as named', JSON.stringify(names));
    A.setState({ ctSearch: true, ctQuery: 'ecash' }); await settle();
    const found = V().ctResults.map((r) => r.name).sort();
    ok(found.length === 2 && found[0] !== found[1] && found.every((n) => /^Ecash ID [A-Za-z0-9_-]{4} /.test(n)), 'and in the search', JSON.stringify(found));
    A.setState({ ctSearch: false, ctQuery: '' }); await settle();
  }

  // ---- 10 no FOXY CARD and no CHAT in the menu; MY ECASH ID's profile; screens from the menu go back to it ----
  {
    const W = stubWallet();
    await fresh(W, { open0: true });
    await openAllMenuSections(A);
    const PROFILE = 'M12 12.2a4.1 4.1 0 1 0 0-8.2 4.1 4.1 0 0 0 0 8.2ZM4.5 20.5c0-3.9 3.4-6.4 7.5-6.4s7.5 2.5 7.5 6.4';
    const items = V().menuItems;
    const tiles = V().menuTiles;
    /* The six buttons at the top (the keeper, 2026-12-04), two by three: HISTORY | ASK FOXY, CARD | ECASH ID (CARD where CONTACTS
     * was, the keeper 2026-12-11), POINT OF SALE | SPLIT BILL; no WALLET section (its HIDE BALANCE is SECURITY's). */
    ok(tiles.map((t) => t.label).join() === 'HISTORY,ASK FOXY,CARD,ECASH ID,POINT OF SALE,SPLIT BILL'
       && JSON.stringify(tiles.map((t) => t.side)) === JSON.stringify(['L', 'R', 'L', 'R', 'L', 'R'])
       && items[0].label === 'MINTS' && items[0].tilesBefore === true && items[0].headTop === '0px' && items.filter((m) => m.tilesBefore).length === 1
       && !items.some((m) => m.label === 'WALLET') && !items.concat(tiles).some((m) => m.label === 'FOXY CARD'),
      'MENU: the six buttons, then MINTS, no WALLET, and no FOXY CARD (CARD is the button)',
      tiles.map((m) => m.label).join() + ' / ' + items.map((m) => m.label).join());
    ok(tiles[3].path === PROFILE, 'ECASH ID has the profile drawing, a head and shoulders', tiles[3].path);
    {
      const drawer = w.document.querySelector('[data-menu-drawer]');
      const drawnTiles = [...drawer.querySelectorAll('[data-menu-tile]')];
      const grid = drawer.querySelector('[data-menu-tiles]');
      const firstRow = [...drawer.children].find((d) => d.style.height === '60px');
      ok(drawnTiles.length === 6 && drawnTiles.map((d) => d.textContent.trim()).join() === tiles.map((t) => t.label).join()
         && drawnTiles.map((d) => d.getAttribute('data-menu-tile')).join('') === 'LRLRLR' && !!grid && grid.parentElement === drawer
         && !!firstRow && [...drawer.children].indexOf(grid) === [...drawer.children].indexOf(firstRow) - 1
         && /MINTS/.test(firstRow.textContent),
        'drawn: the six buttons in the drawer, left and right, just above MINTS', drawnTiles.map((d) => d.textContent.trim()).join());
    }
    const rows = () => [...w.document.querySelectorAll('div')].filter((d) => d.style.height === '60px' && d.style.borderRadius === '18px');
    const row = (label) => rows().find((d) => d.textContent.trim() === label)
      || [...w.document.querySelectorAll('[data-menu-tile]')].find((d) => d.textContent.trim() === label);
    const click = async (label) => { row(label).dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await settle(); };
    const labels = V().menuItems.map((m) => m.label);
    ok(labels.indexOf('CHAT') < 0 && ['HISTORY', 'CONTACTS', 'MY ECASH IDS', 'ASK FOXY', 'POINT OF SALE', 'SPLIT A BILL', 'TOOLS'].every((l) => labels.indexOf(l) < 0),
      'no CHAT; HISTORY, CONTACTS, ECASH ID, ASK FOXY, POINT OF SALE and SPLIT BILL are buttons, not rows, and there is no TOOLS', labels.join());
    // CONTACTS is home's CONTACT button now: the full list, and back off it is home with the menu shut
    A.setState({ open0: false, menuReturn: null }); await settle();
    V().homeButtons.find((b) => b.label === 'CONTACT').tap();
    await settle();
    ok(A.state.screen === 'contacts' && !A.state.open0, 'home’s CONTACT: CONTACTS, the full list', A.state.screen);
    A.back();
    await settle(); await settle();
    ok(A.state.screen === 'home' && !A.state.open0, 'back off it: home, the menu shut (it was not opened from the menu)', JSON.stringify([A.state.screen, A.state.open0]));
    // the menu's CARD: the card's screen (`goFlashcard`), and back off it the menu again
    A.setState({ open0: true }); await settle();
    const realGo = A.goFlashcard;
    A.goFlashcard = () => { A.setState((p) => ({ screen: 'flashcard', stack: p.stack.concat([p.screen]) })); };
    await click('CARD');
    A.goFlashcard = realGo;
    ok(A.state.screen === 'flashcard' && !A.state.open0, 'the menu’s CARD opens the card’s screen, the drawer shut', A.state.screen);
    A.back();
    await settle(); await settle();
    ok(A.state.screen === 'home' && A.state.open0 === true, 'back off it: the menu again', JSON.stringify([A.state.screen, A.state.open0]));
    A.setState({ open0: true }); await settle();
    await click('HISTORY');
    ok(A.state.screen === 'history' && !A.state.open0, 'HISTORY opens with the menu shut', A.state.screen);
    // a CLOSE that goes straight home, not a step back
    A.setState({ screen: 'home', stack: [] });
    await settle(); await settle();
    ok(A.state.open0 === true, 'left by a way that goes straight home: the menu again', String(A.state.open0));
    // once: the next way home from home's own buttons does not open it
    A.setState({ open0: false }); await settle();
    A.go('history'); await settle();
    A.back(); await settle(); await settle();
    ok(A.state.screen === 'home' && !A.state.open0, 'a screen opened from home, not the menu: home, the menu shut', String(A.state.open0));
    // a payment that ends on PAID ends at home with the menu shut
    A.setState({ open0: true }); await settle();
    await click('HISTORY');
    A.setState({ screen: 'paid', stack: [] }); await settle();
    A.setState({ screen: 'home', stack: [] }); await settle(); await settle();
    ok(A.state.screen === 'home' && !A.state.open0 && !A.state.menuReturn, 'a flow from the menu that ends on PAID: home, with the menu shut', JSON.stringify([A.state.open0, A.state.menuReturn]));
    // HIDE BALANCE is no screen: the drawer shuts, and the next trip home does not open it
    A.setState({ open0: true }); await settle();
    await click('HIDE BALANCE');
    ok(!A.state.open0 && !A.state.menuReturn && A.state.hidden === true, 'HIDE BALANCE shuts the drawer and leaves nothing to return to', JSON.stringify([A.state.open0, A.state.menuReturn]));
    A.setState({ hidden: false }); await settle();

    // ASK FOXY, a button: the help chat over home, the drawer shut, nothing to come back to (26x-help-chat.js `hcOpen`)
    A.setState({ open0: true, screen: 'home', stack: [] }); await settle();
    await click('ASK FOXY');
    ok(!!(A.state.hc && A.state.hc.open) && !A.state.open0 && !A.state.menuReturn && A.state.screen === 'home',
      'ASK FOXY opens the help chat over home and shuts the drawer', JSON.stringify([A.state.hc && A.state.hc.open, A.state.open0, A.state.screen]));
    A.hcClose(); await settle();
    // SPLIT BILL, a button: the split's amount screen, and back from it the menu again (20-split-values.js `goSplit`)
    A.setState({ open0: true, screen: 'home', stack: [] }); await settle();
    await click('SPLIT BILL');
    ok(A.state.screen === 'spAmount' && !A.state.open0, 'SPLIT BILL opens the split’s amount screen with the drawer shut', A.state.screen);
    A.back(); await settle(); await settle();
    ok(A.state.screen === 'home' && A.state.open0 === true, 'back off it: the menu again', JSON.stringify([A.state.screen, A.state.open0]));
    A.setState({ open0: false }); await settle();

    // MY ECASH ID is a stage over home: its X is the way back to the menu
    A.setState({ open0: true }); await settle();
    await click('ECASH ID'); await settle();
    ok(!!stage() && !A.state.open0 && A.state.screen === 'home', 'MY ECASH ID: its screen over home, the drawer shut');
    pressX(stage()); await settle(); await settle();
    ok(!stage() && A.state.open0 === true && !A.state.menuReturn, 'MY ECASH ID’s X: the menu again', JSON.stringify([!!stage(), A.state.open0, A.state.menuReturn]));

    // a row that only says something (SWAP offline: a toast) leaves nothing armed: RECEIVE and back does not open the drawer
    {
      const two = A.twoUnitsOn, off = A.offlineNow;
      A.twoUnitsOn = () => true; A.offlineNow = () => true;
      A.setState({ open0: true, menuTick: 1 }); await settle();
      toasts = [];
      await click('SWAP'); await settle();
      A.twoUnitsOn = two; A.offlineNow = off;
      ok(toasts.indexOf('Swapping needs the mint.') >= 0 && !A.state.open0 && !A.state.menuReturn, 'SWAP offline: the toast, the drawer shut, nothing armed', JSON.stringify([toasts, A.state.menuReturn]));
      V().goReceive(); await settle();
      A.back(); await settle(); await settle();
      ok(A.state.screen === 'home' && !A.state.open0, 'and RECEIVE then back, at once: home with the drawer shut', JSON.stringify([A.state.screen, A.state.open0]));
    }

    // a payment that comes in over home while a menu row's stage is up: dismissed, home with the drawer shut
    A.setState({ open0: true, screen: 'home', stack: [] }); await settle();
    await click('ECASH ID'); await settle();
    A._returnTo = { screen: 'home', stack: [] };
    A.setState({ screen: 'paid', stack: [] }); await settle();
    ok(!A.state.menuReturn, 'PAID raised over home: an end, nothing armed', JSON.stringify(A.state.menuReturn));
    A._returnTo = null;
    A.setState({ screen: 'home', stack: [] }); await settle(); await settle();
    A.hideStage(); await settle(); await settle();
    ok(A.state.screen === 'home' && !A.state.open0, 'and dismissed: home with the drawer shut', String(A.state.open0));

    // a swap from the menu that ends at home while the mint finishes it: home and its card, the drawer shut
    {
      A.setState({ open0: true }); await settle();
      A.menuReturnArm(); await settle();
      A.setState({ screen: 'swap', stack: ['home'] }); await settle();
      A.setState({ screen: 'swapConfirm', stack: ['home', 'swap'] }); await settle();
      const card0 = A.swapPendingCard;
      let carded = 0;
      A.swapPendingCard = () => { carded += 1; };
      A.swapStillGoing({ state: 'pending' }); await settle(); await settle();
      A.swapPendingCard = card0;
      ok(carded === 1 && A.state.screen === 'home' && !A.state.open0 && !A.state.menuReturn, 'a swap still going: home with its card, the drawer shut', JSON.stringify([carded, A.state.open0, A.state.menuReturn]));
    }

    // a link opened while a screen from the menu is up ends where the link goes, with the drawer shut
    A.setState({ open0: true }); await settle();
    await click('HISTORY');
    w.location.hash = '#foxy=home';
    A.applyDeepLink(); await settle(); await settle();
    ok(A.state.screen === 'home' && !A.state.open0 && !A.state.menuReturn, 'a link to home from HISTORY: home, the drawer shut', JSON.stringify([A.state.screen, A.state.open0, A.state.menuReturn]));
    // POINT OF SALE under Face ID, answered yes, then back off the ACCEPT TIPS? screen: the menu again, nothing left armed
    {
      const W2 = w.FoxyWallet;
      const keep = { screenLocked: W2.screenLocked, faceLock: W2.faceLock, biometric: W2.biometric, pinIsSet: W2.pinIsSet };
      Object.assign(W2, { screenLocked: () => true, faceLock: () => true, biometric: () => Promise.resolve('yes'), pinIsSet: () => false });
      A.setState({ open0: true, screen: 'home', stack: [], till: null }); await settle();
      await click('POINT OF SALE'); await settle(); await settle();
      const asked = A.state.screen === 'tillTips' && !A._blockedEl;
      A.back();
      await settle(); await settle();
      Object.assign(W2, keep);
      ok(asked && !A._blockedEl && !A.state.till && !A.state.menuReturn && A.state.open0 === true,
        'POINT OF SALE: Face ID yes, back off ACCEPT TIPS?: no till, the menu again, nothing armed',
        JSON.stringify([asked, !!A._blockedEl, !!A.state.till, A.state.menuReturn, A.state.open0]));
      A.setState({ open0: false }); await settle();
      A.go('history'); await settle(); A.back(); await settle(); await settle();
      ok(A.state.screen === 'home' && !A.state.open0, 'and a trip from home and back after it: the drawer shut', String(A.state.open0));
    }
    // a card closed by its own button is the way back: RESTORE LOST CARD with no card
    {
      const W2 = w.FoxyWallet;
      const fcW = A.fcW;
      A.fcW = () => Object.assign({}, W2, { cardsList: () => [] });
      A.setState({ open0: true }); await settle();
      await click('RESTORE LOST CARD'); await settle();
      A.fcW = fcW;
      const btn = A._blockedEl && [...A._blockedEl.querySelectorAll('div')].filter((d) => d.children.length === 0 && /^[A-Z ]{2,}$/.test(d.textContent.trim()) && d.style.cursor === 'pointer').pop();
      ok(!!btn && !A.state.open0, 'RESTORE LOST CARD with no card: its card over home, the drawer shut', btn ? btn.textContent : card());
      if (btn) btn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      await settle(); await settle();
      ok(!A._blockedEl && A.state.open0 === true && !A.state.menuReturn, 'its card closed: the menu again', JSON.stringify([!!A._blockedEl, A.state.open0, A.state.menuReturn]));
      A.setState({ open0: false }); await settle();
    }
  }

  // ---- 11 the whole menu: the keeper's order, every section open, BACKUP ACCOUNT's rule ----
  {
    // (the six buttons above MINTS are `menuTiles`, not rows: HISTORY, ASK FOXY, CONTACTS, ECASH ID, POINT OF SALE, SPLIT BILL)
    const ORDER = [
      // SEND ALL, last of MINTS (Build 34, the keeper's design of 2026-12-09)
      'MINTS', 'SWITCH/ADD MINTS', 'TRANSFER MONEY', 'SEND ALL',
      // HIDE BALANCE, after the two locks (the keeper, 2026-12-04: WALLET went, its one row with it)
      'SECURITY', 'FACE ID LOCK', 'SET PIN', 'HIDE BALANCE', 'BACKUP', 'RESTORE', 'RESTORE LOST CARD',
      // HELP, after SECURITY (Build 33, the help design of 2026-12-07): FIND LOST MONEY
      'HELP', 'FIND LOST MONEY',
      'SETTINGS', 'BLUETOOTH TAP', 'LANGUAGE', 'TECHNICAL LOGS',
      // the texts the opening screen asks the person to agree to (26v-legal.js)
      'TERMS', 'PRIVACY POLICY',
      // DELETE ALL DATA, moved here from BACKUP (the keeper, 2026-11-27)
      'DELETE ALL DATA',
      'OFFLINE LIMITS', 'PER PERSON', 'TOTAL'];
    const full = (o) => {
      const W = stubWallet();
      W.mints = () => [MINT, 'https://other.example.com'];
      W.balanceAt = () => 1000;
      W.tillCaps = () => ({ payerSats: 62500, payerCents: 5000, holdSats: 375000, holdCents: 30000 });
      W.backedUp = () => !!o.verified;
      return W;
    };
    const labels = () => V().menuItems.map((m) => m.label);
    // money, words checked: no BACKUP ACCOUNT
    await fresh(full({ verified: true }), { open0: true, balSats: 50000 });
    await openAllMenuSections(A);
    ok(JSON.stringify(labels()) === JSON.stringify(ORDER), 'the keeper’s order, every section open', labels().join(', '));
    const items = V().menuItems;
    const heads = ['MINTS', 'SECURITY', 'HELP', 'SETTINGS', 'OFFLINE LIMITS'];
    ok(items.filter((m) => m.hasChev).map((m) => m.label).join() === heads.join()
       && items.filter((m) => m.hasChev).every((m) => m.chevRot === 'rotate(90deg)'), 'six sections, SECURITY then HELP before SETTINGS, OFFLINE LIMITS its own after SETTINGS, each opening and closing, each open');
    /* SECURITY (the keeper, 2026-11-22): FACE ID LOCK, SET PIN, BACKUP, RESTORE, RESTORE LOST CARD, exactly, in that order, and
     * SETTINGS holds none of them. */
    {
      const L = labels();
      const sec = L.slice(L.indexOf('SECURITY') + 1, L.indexOf('HELP'));
      const set = L.slice(L.indexOf('SETTINGS') + 1, L.indexOf('OFFLINE LIMITS'));
      const moved = ['FACE ID LOCK', 'SET PIN', 'HIDE BALANCE', 'BACKUP', 'RESTORE', 'RESTORE LOST CARD'];
      ok(JSON.stringify(sec) === JSON.stringify(moved) && moved.every((l) => set.indexOf(l) < 0) && L.filter((l) => moved.indexOf(l) >= 0).length === 6
         && items.find((m) => m.label === 'SECURITY').section === 'security',
        'SECURITY holds FACE ID LOCK, SET PIN, BACKUP, RESTORE, RESTORE LOST CARD in that order, and SETTINGS none of them', JSON.stringify([sec, set]));
    }
    ok(items.filter((m) => !m.hasChev).every((m) => m.indent === '10px')
       && items.filter((m) => heads.indexOf(m.label) >= 0).every((m) => m.indent === '0px'),
      'every row a step in, PER PERSON and TOTAL too', items.map((m) => m.label + ' ' + m.indent).join(', '));
    ok(['AUTO TAP TO PAY', 'YOUR CHANGE', 'FOXY CARD'].every((l) => labels().indexOf(l) < 0), 'no AUTO TAP TO PAY, no YOUR CHANGE, no FOXY CARD', labels().join(', '));
    /* The gap above a heading is the gap the eye sees under MENU: the word about 8px up in its 44px row, the header's 6px
     * and the list's 10px, so 14px more than the list's 10px over every heading after the first, and nothing over a row. */
    ok(items.every((m) => m.headTop === (m.hasChev && m.label !== 'MINTS' ? '14px' : '0px')), 'a heading after the first has 14px over it, nothing else does',
      items.map((m) => m.label + ' ' + m.headTop).join(', '));
    {
      const drawer = w.document.querySelector('[data-menu-drawer]');
      const header = drawer && drawer.children[0];
      const gap = drawer ? parseFloat(drawer.style.gap) : NaN;
      const under = header ? parseFloat(header.style.marginBottom) : NaN;
      const drawnRows = [...drawer.querySelectorAll('div')].filter((d) => d.style.height === '60px' && d.style.borderRadius === '18px');
      const top = (label) => { const d = drawnRows.find((r) => r.textContent.trim().replace(/\$.*$|₿.*$/, '').trim() === label); return d ? parseFloat(d.style.marginTop || '0') : NaN; };
      const word = header ? header.children[0] : null;
      const rowH = header ? parseFloat((header.children[1] || {}).style.height) : NaN;
      const wordPx = word ? parseFloat(word.style.fontSize) : NaN;
      // the word's own box at Sora's line height (about 1.26), centred in the row: what is under it, then the 6px and the 10px
      const seen = Math.round((rowH - wordPx * 1.26) / 2) + under + gap;
      ok(gap === 10 && under === 6 && rowH === 44 && wordPx === 22 && heads.slice(1).every((h) => gap + top(h) === seen) && top('MINTS') === 0 && top('HIDE BALANCE') === 0 && top('PER PERSON') === 0,
        'drawn: over SECURITY, SETTINGS and OFFLINE LIMITS the 24px the eye sees under MENU; MINTS, under the buttons, and rows keep the 10px',
        JSON.stringify([gap, under, rowH, wordPx, seen, heads.map(top), top('HIDE BALANCE')]));
    }
    const per = items.find((m) => m.label === 'PER PERSON');
    ok(/50\.00/.test(per.value) && /300\.00/.test(items.find((m) => m.label === 'TOTAL').value), 'PER PERSON and TOTAL with their figures', per.value);
    const drawn = [...w.document.querySelectorAll('div')].filter((d) => d.style.height === '60px' && d.style.borderRadius === '18px')
      .map((d) => d.textContent.trim().replace(/\$.*$|₿.*$/, '').trim());
    ok(drawn.length === ORDER.length && drawn[0] === 'MINTS' && drawn[drawn.length - 1] === 'TOTAL', 'all drawn in the drawer', drawn.join(', '));
    // each section shuts and opens in place; the drawer stays
    for (const h of heads) {
      const n0 = labels().length;
      V().menuItems.find((m) => m.label === h).tap();
      await settle();
      const shut = labels();
      ok(A.state.open0 === true && shut.indexOf(h) >= 0 && shut.length < n0 && V().menuItems.find((m) => m.label === h).chevRot === 'rotate(0deg)',
        h + ' tapped: shut, the drawer stays', shut.join(', '));
      V().menuItems.find((m) => m.label === h).tap();
      await settle();
      ok(JSON.stringify(labels()) === JSON.stringify(ORDER), h + ' tapped again: open');
    }
    // OFFLINE LIMITS only while the wallet has caps to show
    {
      const noCaps = full({ verified: true });
      noCaps.tillCaps = () => null;
      await fresh(noCaps, { open0: true, balSats: 50000 });
      ok(labels().indexOf('OFFLINE LIMITS') < 0 && labels()[labels().length - 1] === 'DELETE ALL DATA', 'no caps: no OFFLINE LIMITS section, SETTINGS last', labels().join(', '));
      await fresh(full({ verified: true }), { open0: true, balSats: 50000 });
    }
    // the rows the keeper renamed, doing what they did
    const went = [];
    A.goSwitchMint = () => went.push('switch');
    A.goTransfer = () => went.push('transfer');
    A.goFieldLog = (x) => went.push('logs ' + x);
    A.setState({ open0: true }); await settle();
    V().menuItems.find((m) => m.label === 'SWITCH/ADD MINTS').tap();
    A.setState({ open0: true }); await settle();
    V().menuItems.find((m) => m.label === 'TRANSFER MONEY').tap();
    A.setState({ open0: true }); await settle();
    V().menuItems.find((m) => m.label === 'TECHNICAL LOGS').tap();
    ok(went.join() === 'switch,transfer,logs false' && !A.state.open0, 'SWITCH/ADD MINTS, TRANSFER MONEY and TECHNICAL LOGS do what SWITCH, TRANSFER and LOGS did', went.join());
    delete A.goSwitchMint; delete A.goTransfer; delete A.goFieldLog;

    // BACKUP ACCOUNT: at the very top, only with money in the wallet and the words not checked
    await fresh(full({ verified: false }), { open0: true, balSats: 50000 });
    let top = V().menuItems[0];
    ok(top.label === 'BACKUP ACCOUNT' && top.indent === '0px' && top.ring !== 'none' && /alertGlow/.test(top.glow)
       && V().menuItems[1].label === 'MINTS' && V().menuItems[1].headTop === '0px'
       && !top.tilesBefore && V().menuItems[1].tilesBefore === true && V().menuItems.filter((m) => m.tilesBefore).length === 1
       && JSON.stringify(labels().slice(1)) === JSON.stringify(ORDER), 'money, words not checked: BACKUP ACCOUNT at the very top, with the red ring, then the six buttons, then the rest, MINTS with no extra gap over it',
      labels().slice(0, 3).join(', '));
    {
      // drawn: BACKUP ACCOUNT, as it was, above the six buttons
      const drawer = w.document.querySelector('[data-menu-drawer]');
      const kids = [...drawer.children];
      const grid = drawer.querySelector('[data-menu-tiles]');
      const backupRow = kids.find((d) => d.style.height === '60px' && /BACKUP ACCOUNT/.test(d.textContent));
      ok(!!grid && !!backupRow && kids.indexOf(backupRow) === kids.indexOf(grid) - 1 && kids.indexOf(backupRow) === 1,
        'drawn: BACKUP ACCOUNT first under MENU, then the six buttons', kids.map((d) => d.textContent.trim().slice(0, 14)).join(' | '));
    }
    const shown = [];
    A.showSeedOnPhone = (x) => shown.push(x);
    top.tap();
    ok(shown.length === 1 && shown[0] === false && !A.state.open0, 'it opens the words, as BACKUP does');
    delete A.showSeedOnPhone;
    await fresh(full({ verified: false }), { open0: true, balSats: 0, balUsdCents: 125 });
    ok(V().menuItems[0].label === 'BACKUP ACCOUNT', 'dollars count as money');
    await fresh(full({ verified: false }), { open0: true, balSats: 0, balUsdCents: 0 });
    ok(V().menuItems[0].label === 'MINTS' && labels().indexOf('BACKUP') > labels().indexOf('SECURITY'), 'no money: no BACKUP ACCOUNT; BACKUP stays in SECURITY', labels().slice(0, 2).join());
    await fresh(full({ verified: true }), { open0: true, balSats: 50000 });
    ok(V().menuItems[0].label === 'MINTS' && labels().indexOf('BACKUP ACCOUNT') < 0, 'words checked: none');
    // no PUSH NOTIFICATIONS and no PRIVATE LNURL, even from a wallet that still says a wake server is set and the switch is on
    const old = full({ verified: true });
    old.wakeView = () => ({ state: 'on', forget: false, server: true });
    old.lnurlView = () => ({ code: 'lnurl1dp68gurn8ghj7', collecting: 0 });
    await fresh(old, { open0: true });
    ok(labels().indexOf('PUSH NOTIFICATIONS') < 0 && labels().indexOf('PRIVATE LNURL') < 0 && labels().indexOf('SET PIN') === labels().indexOf('SECURITY') + 2,
      'no PUSH NOTIFICATIONS and no PRIVATE LNURL rows: Foxy talks to no server run for it', labels().join(', '));
    // and TRANSFER MONEY its own: money at one mint, none
    const one = full({ verified: true });
    one.balanceAt = (m) => (m === MINT ? 1000 : 0);
    await fresh(one, { open0: true });
    ok(labels().indexOf('TRANSFER MONEY') < 0, 'money at one mint: no TRANSFER MONEY', labels().join(', '));
    A.setState({ open0: false });
    await settle();
  }

  /* legacyName in the screens: old stored names and memos are shown in today's words, nothing stored changes */
  {
    const WL = stubWallet();
    WL.legacyName = REAL.legacyName;
    await fresh(WL, { screen: 'home' });
    A.setState({ contacts: [{ name: 'Cashu ID', handle: 'foxyid1x', cid: { id: '02' + '1'.repeat(64), nostr: '1'.repeat(64) } }, { name: 'Dana', handle: 'dana@x.test' }] });
    const rows = A.contactRows();
    // (with its ID's last characters, as every contact still called Ecash ID is: `cidRowName`)
    ok(rows.map((r) => r.name).sort().join('|') === 'Dana|Ecash ID ' + REAL.cashuIdPrint('02' + '1'.repeat(64)), 'contacts: a contact saved as Cashu ID is listed as Ecash ID, with its last characters', rows.map((r) => r.name).join('|'));
    ok(A.txWho({ memo: 'From a Cashu ID', dir: 'in' }) === 'From an Ecash ID', 'history: a stored memo From a Cashu ID is shown as From an Ecash ID', A.txWho({ memo: 'From a Cashu ID', dir: 'in' }));
    ok(A.state.contacts[0].name === 'Cashu ID', 'and the stored contact is as it was');
    WL.cashuIdWaiting = () => [{ key: 'k1', mint: MINT, unit: 'sat', amount: 5, at: Date.now(), name: 'a Foxy ID' }];
    const wrows = A.cidWaitingRows();
    ok(wrows.length === 1 && wrows[0].party === 'From an Ecash ID', 'waiting at another mint: a payer stored as a Foxy ID is shown as an Ecash ID', JSON.stringify(wrows.map((r) => r.party)));
  }

  /* 12 (outside audit 2) the Ecash ID's money and names:
   *   M3a  dollars typed and paid in sats: the sats from `agreedRate` (as a Lightning payment typed in dollars), PAY grey until it
   *        lands, TRY AGAIN when it cannot be agreed, never paid at the price shown
   *   M1   a new ID given a name another Ecash ID has: SAME NAME, both fingerprints, KEEP BOTH or CANCEL; the two told apart in CONTACTS
   *   M2   names cleaned of invisible and direction characters (and NFKC): "Ecash ID" + U+200B is the default name, with its fingerprint
   *   low  cidPayAsk: nothing opens after a lock or a screen change during the check; a known ID with another signed delivery key is
   *        kept before paying; SEND ALL reads an ID whole before HOW SHOULD IT GO? */
  {
    // M3a
    const W = stubWallet();
    let agreed = 0, release = null;
    W.agreedRate = () => { agreed += 1; return new Promise((ok2) => { release = () => ok2(PRICE * 1.07); }); };
    await W.cashuIdAdd(ID_ALICE, 'Alice');
    await fresh(W, { screen: 'contacts', stack: ['home'] });
    V().contactAll.find((r) => r.name === 'Alice').tap(); await settle();
    A.setState({ amount: '20', livePrice: PRICE, satUsd: PRICE / 1e8 }); await settle();
    V().next(); await settle();
    let spec = A.confirmSpec();
    ok(A.state.screen === 'cidConfirm' && agreed === 1 && A.state.cidPrice === 'checking' && spec.ctaBusy === true && /CHECKING THE PRICE/.test(spec.cta),
      'M3a $20 to an Ecash ID in sats: the agreed price is asked, PAY grey until it lands', JSON.stringify({ s: A.state.screen, agreed, p: A.state.cidPrice, cta: spec.cta, busy: spec.ctaBusy }));
    spec.go(); A.cidSend(); await settle();
    ok(W.calls.pays.length === 0, 'M3a nothing paid while the price is checked');
    release(); await settle();
    const want = Math.round(20 / (PRICE * 1.07) * 1e8);
    spec = A.confirmSpec();
    ok(A.state.cidPrice === 'agreed' && A.state.cidAmount === want && /^PAY /.test(spec.cta) && !spec.ctaBusy,
      'M3a then the sats are $20 at the agreed price (' + want + '), not at the price shown (' + Math.round(20 / PRICE * 1e8) + ')', JSON.stringify({ a: A.state.cidAmount, cta: spec.cta }));
    {
      const sp2 = A.confirmSpec();
      ok(sp2.amount === '$ 20.00' && /23,364/.test(sp2.amountSub || '') && sp2.cta === 'PAY $ 20.00',
        'F2 the agreed price in: the headline and PAY are the $20.00 typed, the sats under it', JSON.stringify({ a: sp2.amount, sub: sp2.amountSub, cta: sp2.cta }));
    }
    spec.go(); await settle();
    ok(W.calls.pays.length === 1 && W.calls.pays[0].amount === want && W.calls.pays[0].opts.unit === 'sat', 'M3a and PAY pays those sats', JSON.stringify(W.calls.pays.map((p) => [p.amount, p.opts.unit])));
    // (review re-check) PAYING, FEE and PAY agree: all in the unit typed, at the agreed price, the fee included
    {
      const Wq = stubWallet();
      Wq.agreedRate = () => Promise.resolve(PRICE * 1.07);
      Wq.sendShortfall = () => ({ short: false, fee: 20 });
      await Wq.cashuIdAdd(ID_ALICE, 'Alice');
      await fresh(Wq, { screen: 'contacts', stack: ['home'] });
      V().contactAll.find((r) => r.name === 'Alice').tap(); await settle();
      A.setState({ amount: '20' }); await settle();
      V().next(); await settle();
      const sq = A.confirmSpec();
      const val = (l) => ((sq.stack || []).find((x) => x.label === l) || {}).value;
      ok(val('RECEIVER GETS') === '$ 20.00' && val('FEE') === '$ 0.02' && val('PAYING') === '$ 20.02' && sq.cta === 'PAY $ 20.02',
        'the agreed price in: RECEIVER GETS $ 20.00, FEE $ 0.02, PAYING $ 20.02 and PAY $ 20.02 all agree',
        JSON.stringify({ gets: val('RECEIVER GETS'), fee: val('FEE'), paying: val('PAYING'), cta: sq.cta }));
    }
    // the price cannot be agreed: TRY AGAIN, nothing paid
    const Wf = stubWallet();
    Wf.agreedRate = () => Promise.reject(Object.assign(new Error('Flash’s price is over 2% from the market. Try again in a minute.'), { priceOff: true }));
    await Wf.cashuIdAdd(ID_ALICE, 'Alice');
    await fresh(Wf, { screen: 'contacts', stack: ['home'] });
    V().contactAll.find((r) => r.name === 'Alice').tap(); await settle();
    A.setState({ amount: '20' }); await settle();
    V().next(); await settle();
    spec = A.confirmSpec();
    ok(A.state.cidPrice === 'failed' && spec.cta === 'TRY AGAIN' && /did not agree/.test(spec.warn || ''), 'M3a no agreed price: TRY AGAIN, and why', JSON.stringify({ cta: spec.cta, warn: spec.warn }));
    A.cidSend(); await settle();
    ok(Wf.calls.pays.length === 0, 'M3a and nothing paid');
    // (review F1) sats typed, paid from the DOLLAR balance: the cents from the agreed price too, PAY grey until then
    {
      const Wd = stubWallet();
      let agreedD = 0, releaseD = null;
      Wd.agreedRate = () => { agreedD += 1; return new Promise((ok2) => { releaseD = () => ok2(PRICE * 1.07); }); };
      Wd.twoUnits = () => true; Wd.mintUnits = () => ['sat', 'usd']; Wd.walletChoice = () => ({ hold: 'both' });
      Wd.balanceOf = (u) => (u === 'usd' ? 20000 : 50000);
      Wd.sendShortfall = () => ({ short: false, fee: 0 });
      await Wd.cashuIdAdd(ID_ALICE, 'Alice');
      await fresh(Wd, { screen: 'contacts', stack: ['home'], balUsdCents: 20000 });
      V().contactAll.find((r) => r.name === 'Alice').tap(); await settle();
      A.setState({ amount: '25000', unit: 'SATS', wallet: 'usd', walletTapped: true }); await settle();
      V().next(); await settle();
      let sd = A.confirmSpec();
      ok(A.state.screen === 'cidConfirm' && A.state.cidUnit === 'usd' && agreedD === 1 && sd.ctaBusy === true && /CHECKING THE PRICE/.test(sd.cta) && sd.amount === '₿ 25,000',
        'F1 25,000 sats typed, dollars paying: the agreed price is asked, PAY grey, the sats typed said', JSON.stringify({ u: A.state.cidUnit, agreedD, cta: sd.cta, a: sd.amount }));
      A.cidSend(); await settle();
      ok(Wd.calls.pays.length === 0, 'F1 nothing paid while it is checked');
      releaseD(); await settle();
      const cents = Math.round(25000 / 1e8 * PRICE * 1.07 * 100);
      sd = A.confirmSpec();
      ok(A.state.cidAmount === cents && sd.amount === '₿ 25,000' && /21\.40/.test(sd.amountSub || '') && sd.cta === 'PAY ₿ 25,000',
        'F1 then the cents are 25,000 sats at the agreed price ($21.40, not $20.00), the sats typed the headline', JSON.stringify({ c: A.state.cidAmount, a: sd.amount, sub: sd.amountSub, cta: sd.cta }));
      sd.go(); await settle();
      ok(Wd.calls.pays.length === 1 && Wd.calls.pays[0].amount === cents && Wd.calls.pays[0].opts.unit === 'usd', 'F1 and PAY pays those cents', JSON.stringify(Wd.calls.pays.map((p) => [p.amount, p.opts.unit])));
    }
    // typed in sats: no price needed, nothing asked
    const Ws = stubWallet();
    let agreedS = 0;
    Ws.agreedRate = () => { agreedS += 1; return Promise.resolve(PRICE); };
    await Ws.cashuIdAdd(ID_ALICE, 'Alice');
    await fresh(Ws, { screen: 'contacts', stack: ['home'] });
    V().contactAll.find((r) => r.name === 'Alice').tap(); await settle();
    A.setState({ amount: '1500', unit: 'SATS' }); await settle();
    V().next(); await settle();
    ok(agreedS === 0 && A.state.cidAmount === 1500 && !A.cidPriceWaits(), 'M3a typed in sats: those sats, no price asked', JSON.stringify({ agreedS, a: A.state.cidAmount }));
  }
  {
    // M1: SAME NAME
    const W = stubWallet();
    await W.cashuIdAdd(ID_ALICE, 'Alice');
    await fresh(W, { screen: 'sendHow', stack: ['home'], flow: 'send' });
    A.acceptTarget(ID_BOB); await settle();
    A._blockedEl.querySelector('input').value = 'alice ';
    press(A._blockedEl, 'NEXT'); await settle();
    const detail = () => (A._blockedEl && A._blockedEl.querySelector('[data-card-detail]') ? A._blockedEl.querySelector('[data-card-detail]').textContent : '');
    const pBob = REAL.cashuIdPrint(ID_BOB), pAlice = REAL.cashuIdPrint(ID_ALICE);
    ok(/SAME NAME/.test(card()) && /already have a contact called alice/.test(card()) && W.calls.adds.length === 1,
      'M1 a new ID named as Alice is: SAME NAME, nothing kept yet', card());
    ok(detail().indexOf(pBob) >= 0 && detail().indexOf(pAlice) >= 0 && detail().indexOf(pBob) < detail().indexOf(pAlice),
      'M1 with both fingerprints, the new one first', JSON.stringify(detail()));
    press(A._blockedEl, 'CANCEL'); await settle();
    ok(!card() && W.calls.adds.length === 1 && A.state.screen === 'sendHow', 'M1 CANCEL keeps nothing and pays nothing');
    A.acceptTarget(ID_BOB); await settle();
    A._blockedEl.querySelector('input').value = 'Alice';
    press(A._blockedEl, 'NEXT'); await settle();
    press(A._blockedEl, 'KEEP BOTH'); await settle();
    ok(W.calls.adds.length === 2 && W.calls.adds[1][0] === ID_BOB && A.state.screen === 'amount' && A.state.recipient === ID_BOB,
      'M1 KEEP BOTH keeps it and goes on to SET AMOUNT for the new one', JSON.stringify([W.calls.adds.length, A.state.screen]));
    await fresh(W, { screen: 'contacts', stack: ['home'] });
    const names = V().contactAll.concat(V().contactFavs).map((r) => r.name).sort();
    ok(names.indexOf('Alice · ' + pAlice) >= 0 && names.indexOf('Alice · ' + pBob) >= 0, 'M1 in CONTACTS the two Alices are told apart by their fingerprints', JSON.stringify(names));
    // renaming the same ID to its own name: no SAME NAME
    const Wone = stubWallet();
    await Wone.cashuIdAdd(ID_ALICE, 'Alice');
    await fresh(Wone, { screen: 'contacts', stack: ['home'] });
    A.cidAddGo(ID_ALICE, 'Alice'); await settle();
    ok(!/SAME NAME/.test(card()), 'M1 the same ID under its own name: nothing asked');
    shutCard();
  }
  {
    // M2: names
    const c = (n) => REAL.cashuIdCleanName(n);
    ok(c('Ecash ID​') === 'Ecash ID' && c('Alice ‮gnp.exe') === 'Alice gnp.exe' && c('⁦Bob⁩﻿') === 'Bob' && c('Ａlice') === 'Alice' && c('Al­ice') === 'Alice',
      'M2 zero-width, direction marks and overrides, the byte-order mark and soft hyphen gone; full-width letters folded (NFKC)',
      JSON.stringify([c('Ecash ID​'), c('Alice ‮gnp.exe'), c('⁦Bob⁩﻿'), c('Ａlice')]));
    const W = stubWallet();
    await fresh(W, { screen: 'home' });
    const row = A.cidRowName({ handle: ID_ALICE, name: 'Ecash ID​', cid: { id: REAL.cashuIdDecode(ID_ALICE).id } });
    ok(row === 'Ecash ID ' + REAL.cashuIdPrint(ID_ALICE), 'M2 a contact called "Ecash ID" + U+200B still shows its fingerprint', JSON.stringify(row));
    const fr = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'foxy-render.js'), 'utf8');
    ok(/'cfRows:r\.sub', 'cfStack:x\.sub'/.test(fr), 'M2 the confirmation rows’ line under them is kept left to right (cfRows:r.sub, cfStack:x.sub)');
  }
  {
    // low: cidPayAsk after the check
    const W = stubWallet();
    let hold = null;
    const realCheck = W.cashuIdCheck.bind(W);
    W.cashuIdCheck = (t) => new Promise((ok2, no2) => { hold = () => realCheck(t).then(ok2, no2); });
    await fresh(W, { screen: 'sendHow', stack: ['home'], flow: 'send' });
    A.cidPayAsk(ID_BOB);
    A._pinLocked = true;
    hold(); await settle();
    ok(!card() && A.state.screen === 'sendHow', 'low the phone locked while the ID was read: nothing opens', card());
    A._pinLocked = false;
    A.cidPayAsk(ID_BOB);
    A.setState({ screen: 'home' });
    hold(); await settle();
    ok(!card() && A.state.screen === 'home', 'low the screen changed while it was read: nothing opens', card());
    // a known ID whose delivery key is now another (signed): kept before paying
    const W2 = stubWallet();
    await W2.cashuIdAdd(ID_ALICE, 'Alice');
    const row = W2.book()[0];
    row.cid = Object.assign({}, row.cid, { nostr: 'ab'.repeat(32) });
    row.handle = 'ecashid1old';
    await fresh(W2, { screen: 'sendHow', stack: ['home'], flow: 'send' });
    A.cidPayAsk(ID_ALICE); await settle();
    ok(W2.calls.adds.length === 2 && W2.calls.adds[1][0] === ID_ALICE && W2.calls.adds[1][1] === 'Alice' && A.state.screen === 'amount' && A.state.recipient === ID_ALICE,
      'low a contact’s new signed delivery key is kept, and the payment goes to it', JSON.stringify([W2.calls.adds.length, A.state.screen, String(A.state.recipient).slice(0, 14)]));
    // (outside audit #3, iOS LOW) and the phone locked while that new key was kept: nothing opens, not even the refusal
    const W4 = stubWallet();
    await W4.cashuIdAdd(ID_ALICE, 'Alice');
    const row4 = W4.book()[0];
    row4.cid = Object.assign({}, row4.cid, { nostr: 'ab'.repeat(32) });
    row4.handle = 'ecashid1old';
    let hold4 = null;
    const realAdd4 = W4.cashuIdAdd.bind(W4);
    W4.cashuIdAdd = (t, n) => new Promise((ok4, no4) => { hold4 = (fail) => (fail ? Promise.reject(new Error('the relay said no')) : realAdd4(t, n)).then(ok4, no4); });
    await fresh(W4, { screen: 'sendHow', stack: ['home'], flow: 'send' });
    A.cidPayAsk(ID_ALICE); await settle();
    A._pinLocked = true;
    hold4(false); await settle();
    ok(A.state.screen === 'sendHow' && !card(), 'low the phone locked while a contact’s new key was kept: no payment opens', JSON.stringify([A.state.screen, card()]));
    A._pinLocked = false;
    A.cidPayAsk(ID_ALICE); await settle();
    A.setState({ screen: 'home' });
    hold4(true); await settle();
    ok(A.state.screen === 'home' && !card(), 'low the screen changed while it was kept and it failed: no card opens', JSON.stringify([A.state.screen, card()]));
    // SEND ALL: a corrupt ID refused before HOW SHOULD IT GO?
    const W3 = stubWallet();
    await fresh(W3, { screen: 'sendHow', stack: ['home'], flow: 'send' });
    const bad = ID_ALICE.slice(0, -3) + (ID_ALICE.slice(-3) === 'AAA' ? 'BAA' : 'AAA');
    ok(REAL.classify(bad) === 'cashuid' && !REAL.cashuIdDecode(bad), '(a shape-valid ID with a bad checksum)');
    A.saAccept(bad, 'cashuid'); await settle();
    ok(/THAT WON’T WORK/.test(card()) && !/HOW SHOULD IT GO/.test(card()), 'low SEND ALL: a corrupt ID is refused before HOW SHOULD IT GO?, so no move is paid for it', card());
    shutCard();
    A.saAccept(ID_ALICE, 'cashuid'); await settle();
    ok(/HOW SHOULD IT GO/.test(card()), 'low and a whole one is asked about as before', card());
    shutCard();
    A.saContact({ handle: bad, name: 'Mallory', cid: { id: 'x' } }); await settle();
    ok(/THAT WON’T WORK/.test(card()), 'low a contact’s corrupt ID too', card());
    shutCard();
  }

  if (errors.length) console.log('      page errors: ' + errors.slice(0, 3).join(' | '));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
