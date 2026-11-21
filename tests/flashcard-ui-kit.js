'use strict';
/* flashcard-ui-kit.js — the FOXY CARD screens, made drivable.
 *
 * The screens are build/app/26f-flashcard.js (and the screen behind the card
 * sheet, 26h-tap-screen.js) over the PIN pad, the cards and the stage screens
 * (10-pin.js, 11-cards.js, 26e-loaders.js). Those parts
 * are made into a class here and run against the real wallet, a test mint and
 * the model of the card (flashcard-kit.js), with the rest of the app class
 * stood in for. Keys are pressed on the pad and buttons on the cards; a card
 * is "tapped" by putting it where the phone's NFC stand-in finds it.
 *
 * `appOn(ctx, start, { split: true })` adds the split bill's own parts (17-split-bill-and-copy.js, 20-split-values.js), for
 * the suites that press CARD on a payer's share: the bill's invoices, its ledger, and the screens that tick a share are then
 * the app's own, and what the screen draws for a share is `splitVals`'.
 *
 * `appOn(ctx, start, { send: true })` adds the app's own SEND MONEY flow, lifted out of its files by each method's first line:
 * the send screen's values (`renderSend`), what a scan or a paste is taken as (`acceptTarget`), the confirmation
 * (`confirmSpec`, the fee asked of the mint, `quoteSendFee`), the payment itself (`startSend`, `startSendNow`), the keypad's
 * ceiling (`renderContext`) and the camera (`syncPreview`), for the suites that pay from a card (tests/flashcard-send.js).
 *
 * The send flow carries the phone's own on-chain screens with it (26b-onchain.js, whole): a bitcoin address read in card
 * mode is paid on chain from the card where the mint does that (tests/flashcard-onchain.js). `{ send: true, money: true }`
 * also has the app's own `money` (03-send.js: dollars first, the sats under them) in place of the suites' sats-only one.
 *
 * `appOn(ctx, start, { send: true, receive: true })` adds a receive into the dollar balance as well (12-receive.js: its
 * invoice, the watch that lands it and the code's minute; 24-render-receive-and-send.js: the receive screen's values), for
 * the suite that pays a dollar invoice with a card (tests/flashcard-usd-receive.js). */
const fs = require('fs');
const path = require('path');

const read = (files) => files.map((f) => fs.readFileSync(path.join(__dirname, '..', 'build', 'app', f), 'utf8')).join('\n');
const PARTS = read(['10-pin.js', '11-cards.js', '26e-loaders.js', '26f-flashcard.js', '26g-tap-limit-explainer.js', '26h-tap-screen.js', '26h-tap-anim.js', '26j-card-wheel.js', '26u-my-cards.js']);
const SPLIT_PARTS = read(['17-split-bill-and-copy.js', '20-split-values.js']);
/* One of the app's methods, out of the text of its file, by its first line: from there to the brace that closes it. */
const liftFrom = (src, sig) => {
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('flashcard-ui-kit: no method ' + sig);
  let i = src.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(at + 3, i + 1);
};
const SEND_SIGS = {
  '01-ui-basics.js': ['confirmSpec() {', 'cfRow(label, value, opt) {', 'sendToText() {', 'sendAmountText() {',
                      // a mint with two balances: the confirmation's own for it, and what decides which balance pays
                      'twoUnitsOn() {', 'cardSendNow() {', 'walletChoiceNow() {', 'walletNow(flow) {', 'homePills() {', 'holdLeftover() {',
                      'unitWord(unit) {', 'walletLabel(unit) {', 'unitFigure(amount, unit) {', 'unitBalance(unit) {', 'syncWalletAsk() {',
                      'openWalletPick() {', 'autoWallet(fits) {', 'quoteFits(unit) {', 'confirmTwoSpec() {',
                      // the dollar keypad's cents, exactly: a dollar card's own amounts are typed on it (26f-flashcard.js, `fcTyped`)
                      'centsTyped() {'],
  // whether the keypad types a dollar balance's own amount, which a dollar card's flows do
  '23-render-home-and-amount.js': ['usdKeypad() {'],
  '03-send.js': ['shortId(v) {', 'typedSats() {', 'sendSatsNow() {', 'sendAsk() {', 'sendToAsk() {', 'quoteSendFee() {', 'feeQuotesIn(both) {',
                 'feeQuoteIn(unit, q) {', 'feeWaits(unit) {', 'feeQuotesLeft() {', 'feeQuotesAgain() {', 'syncSend() {',
                 'notOnlineCard() {', 'toConfirm() {', 'toAmount() {', 'startSend() {', 'showPayPending() {', 'checkSendPrice() {', 'startSendNow(to, o) {'],
  '12-receive.js': ['acceptTarget(text) {', 'offlineInvoiceCard() {'],
  '15-paid-wake-keyboard.js': ['syncPreview() {', 'pasteUncovered(el, box) {'],
  '21-render-values.js': ['renderContext() {'],
  '24-render-receive-and-send.js': ['renderSend(c) {'],
  // the new confirmations' figures and PAYING FROM (the keeper's 1l, 2026-11-06)
  '25-render-confirm-and-blocked.js': ['cfPayLook(spec, o) {'],
};
const SEND_PARTS = Object.keys(SEND_SIGS).map((f) => SEND_SIGS[f].map((sig) => liftFrom(read([f]), sig)).join('\n')).join('\n')
  // the phone's own on-chain screens, which a card in card mode pays a bitcoin address through
  + '\n' + read(['26b-onchain.js']);
const MONEY_PARTS = liftFrom(read(['03-send.js']), 'money(sats, fiatCents) {');
// the two-way pill's halves, history's DOLLARS | BITCOIN
const SEG_PART = liftFrom(read(['26-render-history-and-contacts.js']), 'segLook(on, look) {');
const RECEIVE_SIGS = {
  '12-receive.js': ['wantedAmount() {', 'stopReceive() {', 'openUsdReceive(cents) {', 'usdInvoiceUp(inv, mine) {', 'recvClockTick(mine) {', 'recvRequote(mine) {'],
  '24-render-receive-and-send.js': ['renderReceive(c) {'],
};
const RECEIVE_PARTS = Object.keys(RECEIVE_SIGS).map((f) => RECEIVE_SIGS[f].map((sig) => liftFrom(read([f]), sig)).join('\n')).join('\n');

/* The parts as a class over this page's window, and an app of it with
 * the rest of the app class stood in for: state, navigation, and the few
 * helpers the parts call. */
function appOn(ctx, start, o) {
  const body = PARTS + '\n' + SEG_PART + ((o && o.split) ? '\n' + SPLIT_PARTS : '') + ((o && o.send) ? '\n' + SEND_PARTS : '')
    + ((o && o.receive) ? '\n' + RECEIVE_PARTS : '') + ((o && o.money) ? '\n' + MONEY_PARTS : '');
  // (the split values keep a React ref in a field of the class: nothing here draws with it)
  const Parts = new Function('window', 'document', 'localStorage', 'FoxyStore', 'React', 'navigator', 'CTA_INK', 'return class {\n' + body + '\n};')(
    ctx.window, ctx.window.document, ctx.window.localStorage, ctx.window.FoxyStore, { createRef: () => ({ current: null }) }, ctx.window.navigator, () => '#fff');
  const a = new Parts();
  a._fcDoc = ctx.window.document;
  a.state = Object.assign({ screen: 'home', stack: [], fc: null, invoice: '', invoiceIsAddress: false }, start || {});
  a.setState = (x) => { Object.assign(a.state, typeof x === 'function' ? x(a.state) : x); };
  a.forceUpdate = () => {};
  a.toasts = [];
  // the sheet at once in the suites: the half-second the screen is shown before it on a phone is checked on its own
  a.FC_TAP_LEAD = 0;
  // REMOVE keeps its place behind the sheet, whatever a busy machine does to a payment's timing, unless a test is about the clock that gives way to CHECKING (26h-tap-screen.js)
  a.FC_TAP_REMOVE_MS = 3600 * 1000;
  a.seen = {};
  a.toast = (m) => a.toasts.push(m);
  a.group = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  a.haptic = () => {};
  a.px = () => a.price || 0;
  a.usd = (v) => v.toFixed(2);
  a.BLOCKED_INFO = () => null;
  a.offlineNow = () => !!a.offline;
  a.offlineNo = (what) => a.toasts.push(what + ' needs a connection.');
  // as the app's own (01-ui-basics.js): the one way into the mint list, clearing what it was asking before
  a.goSwitchMint = (extra) => a.setState((p) => Object.assign({
    screen: 'switchMint', stack: p.stack.concat([p.screen]), trStep: '', trFrom: '', trTo: '', fcPick: false, mintSel: '',
  }, extra || {}));
  // a mint by its address, so two can be told apart
  a.mintNameOf = (url) => String(url || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  a.mintName = () => a.mintNameOf(ctx.W.mintUrl);
  a.refuseSwitchWhileBusy = () => false;
  a.hushMove = (plan) => { ['mintQuote', 'meltQuote'].forEach((k) => { if (plan && plan[k] && plan[k].quote) a.seen[plan[k].quote] = true; }); };
  // as the app's own: every entry written since `_sweepBefore` was taken is marked seen (07-history-tokens-mints.js)
  a.hushSweepEntries = () => {
    const before = a._sweepBefore;
    a._sweepBefore = null;
    return ctx.W.transactions(50).then((list) => { list.forEach((x) => { if (!(before && before.has(x.hash))) a.seen[x.hash] = true; }); });
  };
  a.melts = [];
  a.showMelt = (label) => { a.melts.push(label); a.melting = true; };
  a.hideMelt = () => { a.melting = false; };
  a.money = (sats) => ({ main: '\u20bf ' + a.group(sats), sub: '' });
  // as the app's own (09-melt-paste-switch.js)
  a.agoWords = (ms) => {
    const n = Number(ms) || 0;
    if (n < 90 * 1000) return 'a moment ago';
    const mins = Math.floor(n / 60000);
    if (mins < 60) return mins + ' minute' + (mins === 1 ? '' : 's') + ' ago';
    const hours = Math.floor(mins / 60);
    if (hours < 24) return hours + ' hour' + (hours === 1 ? '' : 's') + ' ago';
    const days = Math.floor(hours / 24);
    return days + ' day' + (days === 1 ? '' : 's') + ' ago';
  };
  a.cfRow = (label, value, o) => ({ label, value, sub: (o && o.sub) || '', basis: (o && o.half) ? '50%' : '100%' });
  a.balNow = () => ({ sats: a.have || 0 });
  a.refreshBalance = () => ctx.W.balanceSats().then((n) => { a.have = n; });
  a.loadHistory = () => {};
  // the queue of confirmations is the app's own (15-paid-wake-keyboard.js), and a card flow's end lets it move on: a suite that is about it lifts the real one (`withConfirmations`, flashcard-screens.js)
  a.nextPaidScreen = () => {};
  a.queueLater = () => {};
  a.closeReceive = () => { a.state.screen = 'home'; };
  a.noteReceived = () => {};
  a.txIsNew = (h) => { const fresh = !a.seen[h]; a.seen[h] = true; return fresh; };
  // the SET AMOUNT screen's own sum (12-receive.js), for the card's amounts; the till's is the invoice's
  a.wantedSats = () => {
    if (a.state.screen !== 'amount' || !/^card/.test(String(a.state.flow))) return a.asking || 0;
    const val = parseFloat(a.state.amount) || 0;
    if (a.state.unit === 'SATS') return Math.round(val);
    return a.px() ? Math.round(val / a.px() * 1e8) : 0;
  };
  // as the app's own (01-ui-basics.js): a card's set-up asking an amount goes a step back in it; back off the card's screen leaves the card behind
  a.back = () => {
    if (a.fcSuAmountBack && a.fcSuAmountBack()) return;
    if (a.fcLimitTxBack && a.fcLimitTxBack()) return;
    if (a.fcNameBack && a.fcNameBack()) return;
    const st = a.state.stack;
    if (a.state.screen === 'flashcard' && (st.length ? st[st.length - 1] : 'home') !== 'flashcard' && st.slice(0, -1).indexOf('flashcard') < 0) a._fcCard = null;
    a.state.screen = st.length ? st[st.length - 1] : 'home'; a.state.stack = st.slice(0, -1);
  };
  if (o && o.send) {
    // the app's own row, and not the short one above: the confirmation's rows are read as the app makes them
    delete a.cfRow;
    // the keypad's amount, for a payment typed on it (the app's own reads the same figure, 12-receive.js)
    const cardWanted = a.wantedSats;
    a.wantedSats = () => {
      if (a.state.flow === 'send') {
        const val = parseFloat(a.state.amount) || 0;
        if (a.state.unit === 'SATS') return Math.round(val);
        return a.px() ? Math.round(val / a.px() * 1e8) : 0;
      }
      return cardWanted();
    };
    a.connecting = () => !!a.comingRoute;
    a.heldBlocks = () => '';
    a.satUsd = () => (a.px() || 0) / 1e8;
    // (the app's own refreshes the screen; here the figures are asked for when a test wants them)
    a.balNow = () => ({ sats: a.have || 0 });
    // the progress overlay over the sending screen, and the burst at its end, are the page's: none here
    a.settleAnimate = () => {};
    a.editSendNote = () => {};
    // the on-chain screens' own helpers that are the app's elsewhere: what was announced, the speed sheet, the keypad's sats
    a.announced = [];
    a.announcePayment = (ev) => a.announced.push(ev);
    a.chooseFrom = (title, rows) => { a.chose = { title, rows }; };
    a.meltSays = (label) => a.melts.push(label);
    a.amountInSats = () => {
      const val = parseFloat(a.state.amount) || 0;
      if (a.state.unit === 'SATS') return Math.round(val);
      return a.px() ? Math.round(val / a.px() * 1e8) : 0;
    };
  }
  // the app's own money, dollars first with the sats under them, in place of the stand-in
  if (o && o.money) delete a.money;
  return a;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
/* Wait for something to be true of the screen, a few thousand turns at most. */
async function until(what, cond) {
  for (let i = 0; i < 6000; i++) { if (cond()) return true; await tick(); }
  console.log('FAIL  waited for: ' + what);
  process.exitCode = 1;
  until.failed += 1;
  return false;
}
const leaves = (root) => Array.from(root.querySelectorAll('div')).filter((d) => d.childElementCount === 0);
const click = (el) => el.dispatchEvent(new (el.ownerDocument.defaultView.Event)('click', { bubbles: true }));

/* The pad that is up: its title, its subtitle, its red line, and its keys. */
function pad(a) {
  const root = a._pinEl;
  if (!root || !root.parentNode) return null;
  const part = (k) => root.querySelector('[data-pin-' + k + ']');
  const find = (text) => leaves(root).filter((d) => d.textContent === text)[0];
  return {
    title: part('title').textContent, sub: part('sub').textContent, note: part('note').textContent, figure: part('dots').textContent,
    // the header's order, top to bottom: the title, the divider (a card's pad), the subtitle, the dots
    order: Array.from(root.querySelectorAll('[data-pin-title],[data-pin-rule],[data-pin-sub],[data-pin-dots]')).map((d) => ['title', 'rule', 'sub', 'dots'].filter((k) => d.hasAttribute('data-pin-' + k))[0]).join(),
    // whether the title sits in one row with the round back button, as on SET AMOUNT
    titleInRow: (() => { const t = part('title'); const b = root.querySelector('[data-pin-back]'); return !!(t && b && t.parentNode !== root && t.parentNode.style.minHeight === '52px' && b.style.top === '56px' && root.style.paddingTop === '56px'); })(),
    // what its button says, and whether it can be pressed yet
    cta: root.querySelector('[data-pin-cta]').textContent,
    ready: root.querySelector('[data-pin-cta]').getAttribute('data-pin-ready') === '1',
    hasCancel: !!find('CANCEL'),
    type(digits) {
      String(digits).split('').forEach((d) => click(find(d).parentNode));
      click(root.querySelector('[data-pin-cta]'));
    },
    back() { click(root.querySelector('[data-pin-back]')); },
    press(label) { click(find(label)); },
    has(label) { return !!find(label); },
  };
}
/* The card that is up: its title, its words, and its buttons by their label. TAP AGAIN (1e, 1f) is a screen of the card tap
 * family and not a card (26f-flashcard.js, `fcStillWaiting`, `fcMissedPay`), and is read the same way: its title, its paragraph,
 * and its pills. */
function card(a) {
  const root = a._blockedEl;
  if (!root || !root.parentNode) {
    const up = family(a);
    return up && up.kind === 'cardAgain' ? up : null;
  }
  // past the glow and the mark in the circle (! or \u00d7; the asking card's is a drawing)
  const texts = leaves(root).map((d) => d.textContent).filter((t) => t && t !== '!' && t !== '\u00d7');
  return {
    title: texts[0], reason: texts[1], all: texts.join(' | '),
    press(label) { click(leaves(root).filter((d) => d.textContent === label)[0]); },
    has(label) { return texts.indexOf(label) >= 0; },
  };
}
/* HOW TAP LIMIT WORKS (build/app/26g-tap-limit-explainer.js): its title and every line on it, whether it has played out
 * (`done`), `finish()` to end the playing, and its buttons, which do nothing until it has. */
function explainer(a) {
  const x = a._fcExplainer;
  if (!x || !x.root || !x.root.parentNode) return null;
  const texts = leaves(x.root).map((d) => d.textContent).filter((t) => t);
  return {
    title: texts[0], all: texts.join(' | '), done: x.done(),
    finish() { x.finish(); },
    press(label) { click(leaves(x.root).filter((d) => d.textContent === label)[0]); },
    has(label) { return texts.indexOf(label) >= 0; },
  };
}
/* A screen of the card tap family (build/app/26h-tap-screen.js, the keeper's 1a to 1g), as a person sees it: which stage it is
 * (`kind`), which screen of the family (`scheme`, 1a to 1g), its title, amount, paragraph and chip, whether its dots and the arrow
 * over the top are up, and its pills by their label. Null when none is up. */
const family = (a) => {
  // (an app of `appOn`, which keeps its page's document, or the page itself)
  const doc = (a && a._fcDoc) || (a && a.window && a.window.document);
  const up = doc ? doc.getElementById('foxy-stage') : null;
  if (!up || up.getAttribute('data-tp') !== '1') return null;
  const q = (sel) => up.querySelector(sel);
  const vis = (el) => !!el && el.style.display !== 'none';
  const pills = Array.from(up.querySelectorAll('[data-tp-foot] > div')).filter((b) => vis(b) && b.style.visibility !== 'hidden');
  const chip = q('[data-tp-chip]');
  const words = q('[data-tp-words]');
  const title = q('h1').textContent;
  const reason = vis(words) ? words.textContent : '';
  const buttons = pills.map((b) => b.textContent);
  return {
    kind: up.getAttribute('data-stage'), scheme: up.getAttribute('data-scheme'), title, reason,
    amount: vis(q('[data-tap-amount]')) ? q('[data-tap-amount]').textContent : '',
    chip: vis(chip) ? chip.textContent : '', chipIcon: vis(chip) ? (chip.querySelector('svg').getAttribute('data-icon') || '') : '',
    dots: vis(q('[data-tp-dots]')), hint: vis(q('[data-tp-hint]')), buttons,
    all: [title, reason].concat(buttons).join(' | '),
    press(label) { const b = pills.filter((x) => x.textContent === label)[0]; if (b) click(b); },
    has(label) { return buttons.indexOf(label) >= 0; },
  };
};
/* The screen behind the card sheet (build/app/26h-tap-screen.js), as a person sees it: which of its states (`look`), which screen
 * of the family (`scheme`), what it says, whether the arrow over the top is up (`loop`), and whether CANCEL shows. Null when it is
 * not up. */
const behind = (ctx) => {
  const up = ctx.window.document.getElementById('foxy-stage');
  if (!up || up.getAttribute('data-stage') !== 'card' || !up.getAttribute('data-look')) return null;
  const f = family(ctx);
  const q = (sel) => up.querySelector(sel);
  const btn = q('[data-stage-button]');
  return Object.assign({}, f, {
    look: up.getAttribute('data-look'), scheme: up.getAttribute('data-scheme'),
    title: q('h1').textContent, amount: q('[data-tap-amount]').textContent,
    loop: up.getAttribute('data-loop') === '1', cancel: !!btn && btn.style.visibility === 'visible' && btn.textContent === 'CANCEL',
  });
};
/* Every state the screen goes through on `app` (a state is recorded when it differs from the one before), until `.stop()`. */
const watchBehind = (app, ctx) => {
  const seen = /** @type {any[]} */ ([]);
  const draw = app.fcTapDraw.bind(app);
  app.fcTapDraw = () => {
    draw();
    const b = behind(ctx);
    // `at`: how many lines the sheet had shown when this state came up
    // (a new look, or the same look on another screen of the family: `again` is CARD LOST, 1g, or the card asked for again, 1a)
    const last = seen[seen.length - 1];
    if (b && (!last || last.look !== b.look || last.scheme !== b.scheme)) seen.push(Object.assign({ at: ctx.sheet.length }, b));
  };
  seen.stop = () => { app.fcTapDraw = draw; };
  seen.path = () => seen.map((x) => x.look).join(' > ');
  seen.titles = () => seen.map((x) => x.title).join(' > ');
  seen.schemes = () => seen.map((x) => x.scheme).join(' > ');
  return seen;
};
const stage = (ctx) => { const el = ctx.window.document.getElementById('foxy-stage'); return el ? el.getAttribute('data-stage') : ''; };
const vals = (a) => a.renderFlashcard({ s: a.state, sc: a.state.screen });
const settle = async () => { for (let i = 0; i < 300; i++) await tick(); };
/* An amount typed on the SET AMOUNT screen, in sats, and NEXT pressed. */
const keyIn = (a, sats) => { a.state.amount = String(sats); a.state.unit = 'SATS'; a.fcAmountNext(); };

/* The card screens of the designs (26j-card-wheel.js, `renderCardScreens`), as a person sees them; each null when it is not up.
 *   welcome   WELCOME TO YOUR FOXY CARD: its line, and SET UP CARD and CANCEL by their labels;
 *   limits    CARD LIMITS: its rows ("LABEL | sub | value | unit"), and a row pressed by its label, or CLOSE;
 *   speed     MAX PER SECOND: the figure, the chips and the one chosen, a chip picked by its dollars, NEXT, the figure, back, and the
 *             plain button under NEXT (`alt`: SKIP in the set-up, NO LIMIT on LIMITS) pressed by `skip()`. */
const screens = (a) => a.renderCardScreens({ s: a.state, sc: a.state.screen });
function welcome(a) {
  const v = screens(a);
  if (!v.isFcPanel || !v.fpWelcome) return null;
  const go = { 'SET UP CARD': v.fpSetUp, CANCEL: v.fpCancel };
  // (RESTORE LOST CARD is home's MENU's: a welcome that still offered it would show here)
  if ('fpRestore' in v) go['RESTORE LOST CARD'] = v.fpRestore;
  return { line: v.fpLine, design: v.fpDesign, buttons: Object.keys(go).join(), press(label) { go[label](); } };
}
function limits(a) {
  const v = screens(a);
  if (!v.isFcPanel || !v.fpLimits) return null;
  return {
    rows: v.fpRows.map((r) => [r.label, r.sub, r.value, r.unit].join(' | ')),
    labels: v.fpRows.map((r) => r.label).join(),
    press(label) { if (label === 'CLOSE') { v.fpBack(); return; } v.fpRows.filter((r) => r.label === label)[0].tap(); },
  };
}
function speed(a) {
  const v = screens(a);
  if (!v.isFcSpeed) return null;
  return {
    figure: v.fsFigure, chips: v.fsChips.map((k) => k.label).join(), chosen: v.fsChips.filter((k) => k.bg === 'var(--acc)').map((k) => k.label).join(),
    mode: a.state.fcSpeed && a.state.fcSpeed.mode,
    pick(r) { v.fsChips.filter((k) => k.label === '$' + r)[0].tap(); return speed(a); },
    alt: v.fsAltLabel,
    next() { v.fsNext(); }, other() { v.fsOther(); }, back() { v.fsBack(); }, skip() { v.fsAlt(); },
  };
}

/* RESTORE CARD (26j-card-wheel.js `renderCardScreens`, 26f-flashcard.js `fcLostRows`), as a person sees it, or null: its rows
 * ("NAME | sub | top bottom"), which of them can be pressed (`ready`: drawn on the fur, with a press; the others have none), a row
 * pressed by its name (only a ready one: pressing another is a test's mistake, and says so), and the round back button. */
function restore(a) {
  const v = screens(a);
  if (!v.isFcRestore) return null;
  const rows = v.frRows;
  return {
    rows: rows.map((r) => [r.name, r.sub, r.top + ' ' + r.bottom].join(' | ')),
    ready: rows.filter((r) => r.ready).map((r) => r.name),
    inert: rows.filter((r) => !r.ready).every((r) => r.plain && r.tap === null),
    row(name) { return rows.filter((r) => r.name === name)[0] || null; },
    press(name) {
      const r = rows.filter((x) => x.name === name)[0];
      if (!r || !r.ready || typeof r.tap !== 'function') throw new Error('RESTORE CARD: no row to press named ' + name);
      r.tap();
    },
    back() { v.frBack(); },
  };
}

/* NAME CARD (26j-card-wheel.js, `renderCardName`), as a person sees it, or null: its title, what is in the field, whether NEXT is grey
 * and SKIP is under it; a name typed (`type`, as the field's change), NEXT, SKIP and the round back button (`back`, the app's own). */
function named(a) {
  const v = a.renderCardName({ s: a.state, sc: a.state.screen });
  if (!v.isFcName) return null;
  return {
    title: v.fnTitle, draft: v.fnDraft, grey: v.fnBg !== 'var(--acc)', skipShown: v.fnSkipShown, mode: a.state.fcNaming && a.state.fcNaming.mode,
    type(t) { v.onFnType({ target: { value: t } }); return named(a); },
    next() { a.renderCardName({ s: a.state, sc: a.state.screen }).fnNext(); },
    skip() { a.renderCardName({ s: a.state, sc: a.state.screen }).fnSkip(); },
    back() { a.back(); },
  };
}

until.failed = 0;

module.exports = { appOn, tick, until, pad, card, family, explainer, stage, behind, watchBehind, vals, settle, keyIn, welcome, limits, speed, named, restore };
