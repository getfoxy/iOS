'use strict';
/* card-history-receipts.js — a card's HISTORY shows the payments it made at other phones.
 *
 *     node tests/card-history-receipts.js
 *
 * A card's HISTORY was this phone's rows for the card alone: eight payments tapped at a shop's phone were missing from it,
 * although all eight receipts were kept on this phone (Local/reports/build4/PHONE-LOGS-2026-11-26-evening.md, b). Now a card this
 * phone owns has its receipts in its list too, those that are not this phone's own payments, as "Paid on this card"
 * (build/app/26v-card-receipts.js). Which receipts are this phone's: the hash of the message the card signed, which this phone
 * writes down for every message it asks a card to sign (the wallet's `cardSignedHere`).
 *
 *   1. the real wallet, a test mint and the model of the card (tests/flashcard-kit.js): the card pays another phone, online and
 *      offline, and this phone, online and offline; read here as its owner, the list has each payment once
 *   2. the same with the notes from before this build (a receipt older than them is matched by its time)
 *   3. the list's rules on their own (the methods lifted out of build/foxy-app.js): a dollar receipt on a card of both, a receipt
 *      older than every row, a card this phone does not own, a guest's view, a receipt read twice, a hostile card's receipts,
 *      the filter, and what 200 receipts cost to draw
 *   4. a receipt's detail: the amount, the time and its one line, and nothing that moves money
 *   5. display only: nothing in the books, the history or a backup
 */
const fs = require('fs');
const path = require('path');
const { funded, newCard, history, settle, OTHER_WORDS } = require('./flashcard-kit');

const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const section = async (fn) => {
  try { await fn(); } catch (e) { ok(false, 'the section ran to its end', String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')); }
};
function method(sig) {
  const at = app.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  let i = app.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < app.length; i++) {
    if (app[i] === '{') depth++;
    else if (app[i] === '}') { depth--; if (depth === 0) break; }
  }
  return app.slice(at + 3, i + 1);
}
const lift = (sigs) => new Function('return {' + sigs.map(method).join(',\n') + '}')();
const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
function later(c, ms) {
  const real = c.window.Date.now.bind(c.window.Date);
  c.window.Date.now = () => real() + ms;
  return () => { c.window.Date.now = real; };
}

/* The card's HISTORY, as the app draws it: renderHistory and what it reads, lifted out, with the rest stood in for. `W` is the
 * wallet the page has (window.FoxyWallet). */
const SIGS = ['renderHistory(c) {', 'histFindVals(allMode, looking, histGroups, F, rowsAll, st, known, labelOf) {', 'histBookWords(A, tab, atMint, any, st) {',
  'histRowsAll(st) {', 'histMintKey(t) {', 'histCanon(u) {', 'histMintsKnown(rowsAll) {', 'histMintLabels(mints) {', 'histNetOf(t, meta) {',
  'histManyMints() {', 'histOfCard(st) {', 'histCardHas(t, card) {', 'histFilterKeys(card) {', 'histFilterNow(st) {', 'histFilterCount(st) {',
  'histDayOf(v) {', 'histDayKey(ms) {', 'histInRange(t, from, to) {', 'histBooks(rowsAll, st) {', 'txLabel(d, now) {', 'txStamp(d, now) {',
  'txDay(d, now) {', 'txClock(d) {', 'txWhen(t) {', 'histWhen(t, now) {', 'histDayName(d, now) {', 'rowTitle(t) {', 'unitFigure(amount, unit) {', 'renderTxDetail(c) {',
  'fcReceiptsHere(fc, key) {', 'fcReceiptRows(fc, key, rows) {', 'fcReceiptMerge(groups, st) {', 'fcReceiptLook(t, two) {', 'fcReceiptOpen(t) {',
  'fcReceiptDetail(tx) {', 'fcReceiptFoot(st) {'];
function appWith(W) {
  global.CTA_INK = () => '#fff';
  global.window = { FoxyWallet: W, __foxyClock24: true };
  const a = lift(SIGS);
  a.FC_RCPT_NEAR_MS = 180000;
  let audits = 0;
  Object.assign(a, {
    histAudit: () => { audits += 1; return { balOf: new Map(), balNow: 0, run: 0, dueChange: 0, dueCount: 0, off: 0, flagged: new Map(), toShowCount: 0, toShowSats: 0 }; },
    histAuditIn: function () { return this.histAudit(); }, histAuditUsd: function () { return this.histAudit(); },
    stageMoney: (n) => '₿ ' + n, money: (n) => ({ main: '₿ ' + n, sub: '' }), txFiat: () => null, usd: (n) => n.toFixed(2),
    txTotalOut: (t) => (t.sats || 0) + (t.fee || 0), txTotalUnit: (t) => (t.amount || 0), px: () => 0, group: (n) => String(n),
    unitMoney: (n) => String(n), unitLabel: (u) => u, fcTwoUnits: (fc) => !!(fc && fc.both), twoUnitsOn: () => false,
    mintNameOf: () => 'mint', mintName: () => 'mint', swapRateOf: () => 0, legacyName: (x) => x, moneyIn: (n) => String(n),
    openTx: () => {}, openPendingSplit: () => {}, goSwitchMint: () => {}, go: () => {}, histRef: () => {}, offlineNow: () => false,
  });
  a.histRowTwo = function (t) { return { amtText: (t.dir === 'in' ? '+ ' : '- ') + (t.unit === 'usd' ? this.unitFigure(t.amount, 'usd') : this.unitFigure(t.sats, 'sat')), amtSub: '', balText: 'BAL' }; };
  a.setState = (x) => { Object.assign(a.state, typeof x === 'function' ? x(a.state) : x); };
  a.audits = () => audits;
  return a;
}
// the card's list drawn: its rows, newest first, and the values
function cardList(a, s) {
  a.state = s;
  const v = a.renderHistory({ s, sc: 'history' });
  return { v, rows: [].concat(...v.historyGroups.map((g) => g.items)), groups: v.historyGroups };
}
const said = (rows) => rows.map((r) => r.name + ' ' + r.amtText).join(', ');
// a wallet log entry as `loadHistory` makes it into a row of `history` (the fields the card's list reads)
function rowsOf(log, key) {
  const now = new Date();
  const items = log.filter((e) => e.card === key || e.fromCard === key).map((e) => {
    const v = e.at; const d = new Date(typeof v === 'number' ? v * (v > 1e11 ? 1 : 1000) : v);
    return { hash: e.hash, card: e.card || '', fromCard: e.fromCard || '', dir: e.dir, sats: e.sats, unit: e.unit && e.unit !== 'sat' ? e.unit : '', amount: e.amount,
             memo: e.memo || '', kind: e.kind || '', time: '', stamp: '', atMs: d.getTime(), changeState: e.changeState || '', changeSats: 0, fee: 0, name: 'x' };
  }).sort((x, y) => y.atMs - x.atMs);
  const today = (t) => new Date(t.atMs).toDateString() === now.toDateString();
  return [{ label: 'TODAY', items: items.filter(today) }, { label: 'EARLIER', items: items.filter((t) => !today(t)) }].filter((g) => g.items.length);
}
const cardState = (key, history, fc) => ({ screen: 'history', stack: ['home', 'flashcard'], histCard: key, histCardKind: 'all', histFilter: 'all', history,
  historyComplete: true, histCardOffCur: [], histCardOffNet: [], fc: Object.assign({ key, ownedHere: true, unit: 'sat', receipts: { count: 0 } }, fc || {}) });

(async () => {
  /* ---- 1: the card pays at another phone and at this one ------------------------------------------------------------------ */
  console.log('1. the card’s payments, at another phone and at this one, each once');
  let E = null;
  await section(async () => {
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234' });
    card.tap();
    await H.W.cardAdd(card, { sats: 3000, pin: '1234' });
    E = { H, R, card };
    // another phone, online and offline
    card.tap();
    const p1 = await R.W.cardPay(card, { sats: 700, pin: '1234' });
    if (R.W.cardOwed().length) { card.tap(); await R.W.cardWrite(card, { pin: '1234' }).catch(() => null); }
    offline(R);
    card.tap();
    const p2 = await R.W.cardPay(card, { sats: 120, pin: '1234', offline: true });
    online(R);
    // this phone, as the card's till, online and offline
    card.tap();
    const p3 = await H.W.cardPay(card, { sats: 300, pin: '1234' });
    if (H.W.cardOwed().length) { card.tap(); await H.W.cardWrite(card, { pin: '1234' }).catch(() => null); }
    offline(H);
    card.tap();
    const p4 = await H.W.cardPay(card, { sats: 200, pin: '1234', offline: true });
    online(H);
    await settle();
    ok(p1.sats === 700 && p2.sats === 120 && p3.sats === 300 && p4.sats === 200, 'four payments: 700 and 120 (offline) at another phone, 300 and 200 (offline) at this one',
       [p1, p2, p3, p4].map((p) => p.sats).join(', '));
    // read here as its owner
    card.tap();
    const own = await H.W.cardLook(card, { mine: true });
    const kept = H.W.cardReceipts(card.key);
    ok(kept.length === 4 && own.receipts && own.receipts.count === 4, 'this phone, as the owner, read the card’s four receipts', kept.length + ' kept');
    const here = H.W.cardSignedHere(card.key);
    const mine = new Set(here.digests);
    const byAmt = (n) => kept.filter((x) => x.sats >= n && x.sats < n + 60)[0] || {};
    ok(mine.has(String(byAmt(300).hash).slice(0, 16)) && mine.has(String(byAmt(200).hash).slice(0, 16)),
       'the hashes of what this phone asked the card to sign are written down here, online and offline (the receipt’s hash, its first 16 hex digits)',
       JSON.stringify(kept.map((x) => [x.sats, String(x.hash).slice(0, 8), mine.has(String(x.hash).slice(0, 16))])));
    ok(!mine.has(String(byAmt(700).hash).slice(0, 16)) && !mine.has(String(byAmt(120).hash).slice(0, 16)), 'and not those of the other phone’s payments');
    ok(Array.isArray(R.W.cardSignedHere(card.key).digests) && R.W.cardSignedHere(card.key).digests.length >= 2 && R.W.cardReceipts(card.key).length === 0,
       'the other phone wrote down its own (it has no receipts: a till is given none)');
    ok(Number(H.storage.getItem('foxy.flashcard.signedsince')) > 0 && Number(H.storage.getItem('foxy.flashcard.signedsince')) <= Number(kept[0].told) * 1000,
       'the notes began as the page first opened, before any of these payments', H.storage.getItem('foxy.flashcard.signedsince'));
    const raw = JSON.parse(H.storage.getItem('foxy.flashcard.signedhere') || '{}');
    ok(Array.isArray(raw[card.key]) && raw[card.key].every((d) => /^[0-9a-f]{16}$/.test(d)), 'kept by card, each as 16 hex digits', JSON.stringify(raw[card.key]));

    // the card's HISTORY on this phone
    const log0 = JSON.stringify(history(H));
    const bal0 = await H.W.balanceSats();
    const a = appWith(H.W);
    const hist = rowsOf(history(H), card.key);
    const histText = JSON.stringify(hist);
    const s = cardState(card.key, hist, { receipts: own.receipts });
    const L = cardList(a, s);
    const names = said(L.rows);
    const other = L.rows.filter((r) => r.cardReceipt);
    ok(other.length === 2 && other.every((r) => r.name === 'Paid on this card') && other.some((r) => /^−₿ 7\d\d$/.test(r.amtText)) && other.some((r) => /^−₿ 1\d\d$/.test(r.amtText)),
       'the two payments made at the other phone are in the card’s list, "Paid on this card", in sats, minus', names);
    ok(L.rows.filter((r) => !r.cardReceipt && r.name === 'Paid').length === 2 && L.rows.filter((r) => /^−₿ 3\d\d$/.test(r.amtText)).length === 1 && L.rows.filter((r) => /^−₿ 2\d\d$/.test(r.amtText)).length === 1,
       'the two made at this phone are there once each: their own rows, and their receipts not again', names);
    ok(L.rows.some((r) => r.name === 'Added' && r.amtText === '+₿ 3000'), 'the load is there as it was', names);
    ok(other.every((r, i) => i === 0 || other[i - 1].atMs >= r.atMs) && other[0].atMs > 0, 'in one list, newest first', JSON.stringify(other.map((r) => r.atMs)));
    // (the keeper, 2026-11-27: every row's date, then its time, under its name; its mint's name where the balance was)
    ok(other.every((r) => !r.balText && r.line2 === 'TODAY' && r.line3 && r.line3 === r.metaTime), 'with its date and its time under it, and no balance', JSON.stringify(other.map((r) => [r.line2, r.line3, r.balText])));
    ok(L.v.histCardFootShown === true && L.v.histCardFoot === 'Tap the card here to bring in its latest payments.', 'the foot line says where they come from', L.v.histCardFoot);
    // read twice
    card.tap();
    await H.W.cardLook(card, { mine: true });
    const L2 = cardList(a, cardState(card.key, rowsOf(history(H), card.key), { receipts: H.W.cardReceipts(card.key) && { count: 4, again: true } }));
    ok(H.W.cardReceipts(card.key).length === 4 && L2.rows.filter((r) => r.cardReceipt).length === 2, 'the card read again: the same receipts, and each payment still once', said(L2.rows));
    // display only
    ok(JSON.stringify(history(H)) === log0 && (await H.W.balanceSats()) === bal0 && JSON.stringify(hist) === histText,
       'drawing it wrote nothing: the wallet’s history, its balance and the list’s rows are as they were');
  });

  /* ---- 2: receipts from before this phone kept the notes ------------------------------------------------------------------ */
  console.log('\n2. receipts from before the notes: matched by their time');
  await section(async () => {
    const { H, R, card } = E;
    const key = card.key;
    // a phone that ran an earlier build: no notes, begun an hour after every payment so far
    H.storage.removeItem('foxy.flashcard.signedhere');
    H.storage.setItem('foxy.flashcard.signedsince', JSON.stringify(Date.now() + 3600000));
    H.storage.removeItem('foxy.flashcard.kept');
    const a = appWith(H.W);
    const L = cardList(a, cardState(key, rowsOf(history(H), key), { receipts: { count: 4, legacy: 1 } }));
    const n300 = L.rows.filter((r) => /^−₿ 3\d\d$/.test(r.amtText)).length, n200 = L.rows.filter((r) => /^−₿ 2\d\d$/.test(r.amtText)).length;
    ok(n300 === 1 && n200 === 1, 'this phone’s own two payments are still there once each: their receipts are matched to their rows by the time', said(L.rows));
    ok(L.rows.filter((r) => r.cardReceipt).length === 0,
       'and (the price of that rule) the other phone’s, made within three minutes of a payment here, are left to the card’s own log: never shown twice', said(L.rows));
    // the other phone pays two hours later: its receipt has the time that phone told the card, far from any row here
    const undoR = later(R, 2 * 3600000);
    card.tap();
    await R.W.cardPay(card, { sats: 90, pin: '1234' }).catch(() => null);
    if (R.W.cardOwed().length) { card.tap(); await R.W.cardWrite(card, { pin: '1234' }).catch(() => null); }
    undoR();
    const undoH = later(H, 2 * 3600000 + 60000);
    card.tap();
    await H.W.cardLook(card, { mine: true });
    undoH();
    H.storage.setItem('foxy.flashcard.signedsince', JSON.stringify(Date.now() + 5 * 3600000));
    const L2 = cardList(appWith(H.W), cardState(key, rowsOf(history(H), key), { receipts: { count: 5 } }));
    ok(L2.rows.filter((r) => r.cardReceipt).length === 1 && L2.rows[0].cardReceipt && /^−₿ 9\d$/.test(L2.rows[0].amtText),
       'one far from every row here is shown, at the top: it is the newest', said(L2.rows));
  });

  /* ---- 2b: the store full as this phone's card payment is noted ---------------------------------------------------------- */
  /* The note of what this phone asked the card to sign is a plain write, and a full store refuses it: the payment then read at the
   * owner's next tap as "Paid on this card", made at another phone, beside its own row (review of b4/card-history, follow-up,
   * MEDIUM). Its history entry keeps the hash too, written with the reserve behind it. */
  console.log('\n2b. the note refused by a full store: this phone’s payment still once');
  await section(async () => {
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234' });
    card.tap();
    await H.W.cardAdd(card, { sats: 3000, pin: '1234' });
    const Pr = H.window.Storage.prototype, set0 = Pr.setItem;
    let refused = 0;
    Pr.setItem = function (k, v) {
      if (/signedhere/.test(k)) { refused += 1; const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
      return set0.call(this, k, v);
    };
    let p;
    try {
      // online, then offline
      card.tap();
      p = await H.W.cardPay(card, { sats: 300, pin: '1234' });
      if (H.W.cardOwed().length) { card.tap(); await H.W.cardWrite(card, { pin: '1234' }).catch(() => null); }
      offline(H);
      card.tap();
      await H.W.cardPay(card, { sats: 200, pin: '1234', offline: true });
      online(H);
      await settle();
    } finally { Pr.setItem = set0; }
    card.tap();
    const own = await H.W.cardLook(card, { mine: true });
    const kept = H.W.cardReceipts(card.key);
    ok(p && p.sats === 300 && refused > 0 && !(JSON.parse(H.storage.getItem('foxy.flashcard.signedhere') || '{}')[card.key] || []).length && kept.length === 2,
       'two payments at this phone, their notes refused by the store, and the card’s two receipts read', JSON.stringify({ refused, kept: kept.length }));
    const L = cardList(appWith(H.W), cardState(card.key, rowsOf(history(H), card.key), { receipts: own.receipts }));
    ok(L.rows.filter((r) => r.cardReceipt).length === 0 && L.rows.filter((r) => /^−₿ 3\d\d$/.test(r.amtText)).length === 1
       && L.rows.filter((r) => /^−₿ 2\d\d$/.test(r.amtText)).length === 1,
       'each is in the card’s list once, as this phone’s own: none "Paid on this card" (its history entry keeps what the card signed)', said(L.rows));
    /* and an entry naming no card is no card's: before, its hash counted for every card (review of b30/card-money, L3) */
    const OTHER = '02' + 'cd'.repeat(32);
    const own2 = H.W.cardSignedHere(card.key).digests;
    const log = JSON.parse(H.storage.getItem('foxy.cashu.log') || '[]');
    log.push({ dir: 'in', sats: 5, settled: true, state: 'success', memo: 'ecash', hash: 'no-card-test', cardSigned: '0123456789abcdef' });
    H.storage.setItem('foxy.cashu.log', JSON.stringify(log));
    ok(own2.length >= 2 && H.W.cardSignedHere(OTHER).digests.length === 0 && H.W.cardSignedHere(card.key).digests.indexOf('0123456789abcdef') < 0,
       'what a card signed counts for that card alone, and an entry that names no card counts for none',
       JSON.stringify({ own: own2.length, other: H.W.cardSignedHere(OTHER).digests, mine: H.W.cardSignedHere(card.key).digests.length }));
  });

  /* ---- 3: the list's rules ------------------------------------------------------------------------------------------------ */
  console.log('\n3. the list’s rules');
  const KEY = '02' + 'ab'.repeat(32);
  const H = (c) => c.repeat(64).slice(0, 64);
  const NOW = Date.now();
  const sec = (ms) => Math.floor(ms / 1000);
  const fakeW = (list, digests, since) => ({ cardReceipts: (k) => (k === KEY ? list.slice() : []), cardSignedHere: () => ({ since: since || 1, digests: digests || [] }) });
  await section(async () => {
    const rcpts = [
      { n: 1, time: sec(NOW - 40 * 86400000), told: 0, sats: 4461, hash: H('1'), out: '02' + '0'.repeat(64) },                  // older than every row, block time only
      { n: 2, time: sec(NOW - 3600000), told: sec(NOW - 3500000), sats: 275, hash: H('2'), out: '', unit: 'usd' },               // a dollar receipt
      { n: 3, time: sec(NOW - 600000), told: sec(NOW - 590000), sats: 3001, hash: H('3'), out: '', unit: 'sat' },                 // this phone's (noted)
      { n: 3, time: sec(NOW - 600000), told: sec(NOW - 590000), sats: 3001, hash: H('3'), out: '', unit: 'sat' },                 // the same, twice
      { n: 4, time: sec(NOW - 500000), told: sec(NOW - 490000), sats: 999, hash: H('4'), out: '' },                               // spent pieces let go (noted)
      { n: 5, time: sec(NOW - 400000), told: sec(NOW - 390000), sats: 0, hash: H('5'), out: '' },                                 // moved nothing
      { n: 6, time: sec(NOW - 300000), told: sec(NOW - 290000), sats: 'x', hash: H('6'), out: '' },                               // hostile: no number
      { n: 7, time: sec(NOW - 300000), told: sec(NOW - 290000), sats: 2 ** 40, hash: H('7'), out: '' },                           // hostile: not four bytes
      { n: 8, time: sec(NOW - 300000), told: sec(NOW - 290000), sats: 50, hash: '<img src=x onerror=alert(1)>', out: '' },        // hostile: no hash
      { n: 9, time: sec(NOW - 200000), told: sec(NOW - 190000), sats: 1785, hash: H('9'), out: '', note: '<b>pwned</b>', name: 'PWNED', unit: 'sat' },
    ];
    const rows = [{ label: 'TODAY', items: [
      { hash: 'p3', card: KEY, fromCard: '', dir: 'in', sats: 3001, unit: '', memo: 'card', kind: '', time: 't', atMs: NOW - 588000, name: 'x' },
      { hash: 'ld', card: KEY, fromCard: '', dir: 'out', sats: 81055, unit: '', memo: 'to card', kind: '', time: 't', atMs: NOW - 7200000, name: 'x' },
    ] }];
    const a = appWith(fakeW(rcpts, [H('3').slice(0, 16), H('4')]));
    const both = { both: true, v123: true, bal: { usd: 500, sat: 9000 } };
    const L = cardList(a, cardState(KEY, rows, both));
    const shown = L.rows.filter((r) => r.cardReceipt);
    ok(shown.length === 3, 'shown: the old one, the dollar one and the last; not this phone’s own, not the same one twice, not one let go, not one of nothing, not a malformed one',
       said(L.rows));
    const usd = shown.filter((r) => r.rUnit === 'usd')[0];
    ok(!!usd && usd.amtText === '- $ 2.75' && usd.initial === '$', 'a dollar receipt on a card of both: in dollars, with the dollar tile', usd && usd.amtText);
    const old = L.rows[L.rows.length - 1];
    ok(old.cardReceipt && /4461/.test(old.amtText) && L.groups[L.groups.length - 1].label === 'EARLIER' && L.groups[L.groups.length - 1].items.slice(-1)[0] === old,
       'a receipt older than every row of this phone’s: at the foot, under EARLIER, by the card’s own clock', said(L.rows));
    ok(!JSON.stringify(shown.map((r) => [r.name, r.amtText, r.line2, r.line3, r.amtSub])).match(/pwned|PWNED|<|onerror/i),
       'nothing a card wrote is shown but numbers this phone formats: no name, note or text of its own', JSON.stringify(shown.map((r) => r.name)));
    ok(L.rows.filter((r) => /3001/.test(r.amtText)).length === 1 && L.rows.filter((r) => /3001/.test(r.amtText))[0].name === 'Paid', 'this phone’s own payment, once, as its own row', said(L.rows));
    // the filter: SENT has them, RECEIVED not; CURRENCY picks
    const sent = cardList(a, Object.assign(cardState(KEY, rows, both), { histCardKind: 'out' }));
    const got = cardList(a, Object.assign(cardState(KEY, rows, both), { histCardKind: 'in' }));
    ok(sent.rows.filter((r) => r.cardReceipt).length === 3 && got.rows.filter((r) => r.cardReceipt).length === 0, 'they are SENT in the card’s filter, never RECEIVED', said(got.rows));
    const sats = cardList(a, Object.assign(cardState(KEY, rows, both), { histCardOffCur: ['usd'] }));
    ok(sats.rows.filter((r) => r.cardReceipt).length === 2 && !sats.rows.some((r) => r.rUnit === 'usd'), 'and CURRENCY bitcoin leaves the dollar one out', said(sats.rows));
    // not owned here, a guest's view
    const notMine = cardList(a, cardState(KEY, rows, Object.assign({}, both, { ownedHere: false })));
    const guest = cardList(a, cardState(KEY, rows, Object.assign({}, both, { guestRead: true })));
    ok(notMine.rows.every((r) => !r.cardReceipt) && guest.rows.every((r) => !r.cardReceipt) && !notMine.v.histCardFootShown && !guest.v.histCardFootShown,
       'a card this phone does not own, or one read as a guest: no receipts, and no foot line', said(notMine.rows));
    // another card's list
    const otherKey = '03' + 'cd'.repeat(32);
    const otherList = cardList(a, cardState(otherKey, [{ label: 'TODAY', items: [{ hash: 'q', card: otherKey, dir: 'in', sats: 5, unit: '', memo: 'card', time: 't', atMs: NOW, name: 'x' }] }]));
    ok(otherList.rows.every((r) => !r.cardReceipt), 'another card’s list has none of this card’s receipts');
    // a list with only receipts is not empty
    const only = cardList(a, cardState(KEY, [], both));
    ok(only.v.historyEmpty === false && only.rows.length === 3, 'a card with no rows here, but receipts: the list is not empty', String(only.v.historyEmpty));
    // HISTORY (home's) never has them
    const homeS = { screen: 'history', stack: ['home'], histCard: '', histFilter: 'all', history: rows, historyComplete: true, fc: cardState(KEY, rows).fc };
    a.state = homeS;
    const home = a.renderHistory({ s: homeS, sc: 'history' });
    ok(![].concat(...home.historyGroups.map((g) => g.items)).some((r) => r.cardReceipt) && !home.histCardFootShown, 'HISTORY, every mint’s: no receipt rows and no foot line');
    ok(!rows[0].items.some((t) => t.cardReceipt) && rows[0].items.length === 2, 'the history the list was drawn from is as it was');
  });

  await section(async () => {
    // 200 receipts, 500 rows: what a drawing costs
    const many = [];
    for (let i = 1; i <= 200; i++) many.push({ n: i, time: sec(NOW - (200 - i) * 600000), told: sec(NOW - (200 - i) * 600000 + 5000), sats: 100 + i, hash: (i.toString(16).padStart(4, '0') + 'e').repeat(13).slice(0, 64), out: '' });
    const items = [];
    for (let i = 0; i < 500; i++) items.push({ hash: 'r' + i, card: i % 2 ? KEY : '', fromCard: '', dir: 'in', sats: 10, unit: '', memo: 'card', kind: '', time: 't', atMs: NOW - i * 250000, name: 'x' });
    const rows = [{ label: 'EARLIER', items }];
    let reads = 0;
    const W = fakeW(many, many.slice(0, 50).map((x) => x.hash.slice(0, 16)), 1);
    const W2 = { cardReceipts: (k) => { reads += 1; return W.cardReceipts(k); }, cardSignedHere: W.cardSignedHere };
    const a = appWith(W2);
    const s = cardState(KEY, rows, { receipts: { count: 200 } });
    const t0 = process.hrtime.bigint();
    const L = cardList(a, s);
    const first = Number(process.hrtime.bigint() - t0) / 1e6;
    const t1 = process.hrtime.bigint();
    for (let k = 0; k < 20; k++) cardList(a, s);
    const again = Number(process.hrtime.bigint() - t1) / 1e6 / 20;
    // and the same list with no receipts, for what they add
    const a0 = appWith({ cardReceipts: () => [], cardSignedHere: () => ({ since: 1, digests: [] }) });
    const t2 = process.hrtime.bigint();
    for (let k = 0; k < 20; k++) cardList(a0, cardState(KEY, rows, { receipts: { count: 0, k } }));
    const plain = Number(process.hrtime.bigint() - t2) / 1e6 / 20;
    ok(L.rows.filter((r) => r.cardReceipt).length === 150 && L.rows.length === 400, '200 kept receipts, 50 of them this phone’s: 150 rows from them, with the 250 of this card’s own', L.rows.length + ' rows');
    ok(reads === 1, 'the receipts are read from the store once, and kept while the card’s read and the history are the same', reads + ' reads in 21 drawings');
    ok(first < 250 && again < 120, 'quick: ' + first.toFixed(1) + ' ms the first drawing, ' + again.toFixed(1) + ' ms each after (the list alone, no receipts: ' + plain.toFixed(1) + ' ms)');
    console.log('      (cost: the first drawing reads and checks the 200 once; after that a drawing makes the 150 extra rows as it makes any row)');
  });

  /* ---- 4: a receipt's detail -------------------------------------------------------------------------------------------- */
  console.log('\n4. a receipt’s detail');
  await section(async () => {
    const rc = [{ n: 1, time: sec(NOW - 3600000), told: sec(NOW - 3590000), sats: 2839, hash: H('a'), out: '' }];
    const a = appWith(fakeW(rc, []));
    const L = cardList(a, cardState(KEY, []));
    const row = L.rows[0];
    row.open();
    ok(a.state.screen === 'txDetail' && a.state.tx && a.state.tx.cardReceipt && a.state.stack.slice(-1)[0] === 'history', 'a receipt’s row opens the transaction screen, back to the card’s list');
    const d = a.renderTxDetail({ s: a.state, sc: 'txDetail', tx: a.state.tx });
    ok(d.txFull === false && d.txSent === '−₿ 2839' && d.txSentLabel === 'SENT' && d.txTime === a.state.tx.stamp && /\d/.test(d.txTime),
       'it says the amount and the time', d.txSent + ' at ' + d.txTime);
    ok(d.txCardShow === true && d.txCardLine === 'Shown from the card’s own record.', 'and one line: where it is from', d.txCardLine);
    ok(!d.txHasToken && !d.txCanReclaim && !d.txAtRisk && !d.txCardTapShow && !d.txHasAudit && !d.txHasReceipt && !d.txHasQuick && !d.txHasPaymentId,
       'and nothing that moves money, copies or writes: no token, no RECLAIM, no CLAIM NOW, no TAP CARD, no record');
    const before = JSON.stringify(a.state);
    [d.txReclaim, d.txClaimNow, d.txCardTap, d.txCopyToken, d.txShowQr, d.txNoteEdit].forEach((f) => f());
    ok(JSON.stringify(a.state) === before, 'its handlers do nothing');
    const full = a.renderTxDetail({ s: a.state, sc: 'txDetail', tx: { dir: 'in', sats: 5, hash: 'h', time: 't', stamp: 's' } });
    ok(full.txFull === true, 'any other payment’s screen is as it was (txFull)');
    // the screen's markup: the parts a receipt does not have, behind txFull; the foot line in the foot-line style
    const tx = markup.slice(markup.indexOf('{{ isTxDetail }}'), markup.indexOf('{{ isTxDetail }}') + 40000);
    ok(/<sc-if value="\{\{ txFull \}\}"><div style="flex:1;min-width:0">[^]*?>FEE</.test(tx) && /<sc-if value="\{\{ txFull \}\}"><div [^>]*>[^]*?TOTAL[^]*?\{\{ txStatus \}\}<\/div><\/div><\/div><\/sc-if>/.test(tx)
       && /<sc-if value="\{\{ txFull \}\}"><div style="flex:1;min-width:0">[^]*?NETWORK/.test(tx) && /<sc-if value="\{\{ txFull \}\}"><div[^>]*><div[^>]*>\{\{ txPartyLabel \}\}/.test(tx)
       && /<sc-if value="\{\{ txFull \}\}"><div[^>]*><div[^>]*>PAID FROM/.test(tx) && /<sc-if value="\{\{ txFull \}\}"><div style="margin-top:30px"><sc-if value="\{\{ txHasNote \}\}">/.test(tx),
       'the transaction screen hides its fee, total, status, network, party, mint and note behind txFull');
    ok(/<sc-if value="\{\{ histCardFootShown \}\}"><div style="flex:none;padding:18px 6px 30px;font-size:15px;font-weight:500;color:rgba\(var\(--ink-rgb\),\.5\);text-align:center;line-height:1\.4">\{\{ histCardFoot \}\}<\/div><\/sc-if>/.test(markup)
       && markup.indexOf('{{ histCardFootShown }}') > markup.indexOf('{{ histAuditEnd }}'), 'the foot line is at the foot of the list, in the style of the app’s foot lines (the currency screen’s)');
  });

  /* ---- 5: display only --------------------------------------------------------------------------------------------------- */
  console.log('\n5. display only');
  {
    const part = fs.readFileSync(path.join(ROOT, 'build', 'app', '26v-card-receipts.js'), 'utf8');
    ok(!/FoxyWallet\.(?!cardReceipts|cardSignedHere)\w+\(|W\.(?!cardReceipts|cardSignedHere)\w+\(/.test(part.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/.*$/gm, '')),
       'the part calls the wallet for two things only, both reads: the receipts and the hashes signed here');
    ok(!/setItem|save\(|localStorage|FoxyStore/.test(part), 'and writes nothing');
    const w = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-wallet.js'), 'utf8');
    ok(!/foxy\.flashcard\.signedhere/.test((w.match(/BACKUP[^]{0,4000}/) || [''])[0]), 'the notes are in no backup list');
    const storage = fs.readFileSync(path.join(ROOT, 'docs', 'STORAGE.md'), 'utf8');
    ok(/\| `foxy\.flashcard\.signedhere` \|/.test(storage) && /\| `foxy\.flashcard\.signedsince` \|/.test(storage), 'both keys are in STORAGE.md');
    ok(/CARD_LOADED, CARD_NO_ROOM, CARD_SIGNED_HERE\]\.forEach\(drop\)/.test(w), 'a card reset drops its notes with its receipts');
  }

  console.log('\n' + (failed ? failed + ' FAILED' : 'all passed'));
  process.exit(failed ? 1 : 0);
})();
