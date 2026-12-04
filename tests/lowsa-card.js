'use strict';
/* lowsa-card.js: the card fixes of build 3's lows-a list (red team 2026-11-22), one section each.
 *
 *     node tests/lowsa-card.js                 (a card of 2.3)
 *     FOXY_CARD_VERSION=3.0 node tests/lowsa-card.js
 *     ONLY=c1 node tests/lowsa-card.js         (one section)
 */
const { funded, newCard, settle, OTHER_WORDS, MINT, MINT2 } = require('./flashcard-kit');
require('./flashcard-kit').deepFirstLoads(8);
require('./flashcard-kit').uncappedTaps();

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const ONLY = String(process.env.ONLY || '').split(',').filter(Boolean);
const want = (n) => !ONLY.length || ONLY.indexOf(n) >= 0;
const section = async (id, name, fn) => {
  if (!want(id)) return;
  try { await fn(); } catch (e) { ok(false, id + ' ' + name + ': threw', (e && e.stack) || String(e)); }
};
const PRICE = 100000;
const fs = require('fs');
const path = require('path');
/* One of the app's methods, out of the text of its file, by its first line (as flashcard-units.js lifts them). */
const liftFrom = (file, sig) => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', file), 'utf8');
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('no method ' + sig);
  let i = src.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
  return src.slice(at + 3, i + 1);
};
const methods = (file, sigs, globals) => {
  const names = Object.keys(globals || {});
  return new Function(...names, 'return {' + sigs.map((g) => liftFrom(file, g)).join(',\n') + '}')(...names.map((k) => globals[k]));
};
async function fundUsd(c, cents) { return c.W.claim((await c.W.invoice(cents, '', { unit: 'usd' })).hash); }
async function both(o) {
  const H = await funded({ units: ['sat', 'usd'] }, 50000);
  await fundUsd(H, 20000);
  const R = await funded({ units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, Object.assign({ pin: '1234', unit: 'sat', price: PRICE }, (o && o.setUp) || {}));
  card.tap(); await H.W.cardAdd(card, { amount: 3000, unit: 'sat', pin: '1234', price: PRICE });
  card.tap(); await H.W.cardAdd(card, { amount: 2000, unit: 'usd', pin: '1234', price: PRICE });
  return { H, R, card };
}
const pay = (R, card, o, then) => { card.tap(); card.sent.length = 0; if (then) then(card); return R.W.cardPay(card, Object.assign({ pin: '1234' }, o)).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message), error: e })); };

(async () => {
  /* ---- CRD-C1: a payment held in one unit is not taken up by a payment in the other ---------------------------------------- */
  await section('c1', 'held payment and unit', async () => {
    const { R, card } = await both();
    const t1 = await pay(R, card, { sats: 500 }, (c) => c.loseSignature(1));
    ok(!!t1.refused, 'tap 1 (500 sats) is cut short with the answer lost', JSON.stringify(t1.refused));
    const t2 = await pay(R, card, { asks: [{ unit: 'usd', amount: 500 }], from: 'usd' });
    ok(t2.unit === 'usd' && t2.amount === 500, 'tap 2 ($5.00) pays in dollars: the sats payment held is not made into a dollar token', JSON.stringify(t2.refused || [t2.unit, t2.amount]));
    const t3 = await pay(R, card, { sats: 500 });
    ok(t3.unit === 'sat' && t3.amount === 500, 'tap 3 (500 sats) pays', JSON.stringify(t3.refused || [t3.unit, t3.amount]));
    await settle();
    const s = await R.W.balanceSats();
    ok(s === 500, 'the till holds 500 sats, once', String(s));
  });

  /* ---- CRD-M6: a dollar receive under a cent asks no card for $0.00 ------------------------------------------------------- */
  await section('m6', 'no dollar ask for 0 cents', async () => {
    const m = methods('26f-flashcard.js', ['fcAsks(sats, usd, terms, send) {']);
    const zero = m.fcAsks(40, { cents: 0 });
    ok(zero.length === 1 && zero[0].unit === 'sat' && zero[0].amount === 40, 'a receive of 0 cents asks the sats alone', JSON.stringify(zero));
    const some = m.fcAsks(4000, { cents: 400 });
    ok(some.length === 2 && some[0].unit === 'usd' && some[0].amount === 400 && some[1].amount === 4000, 'a receive of $4.00 asks both, dollars first', JSON.stringify(some));
    const none = m.fcAsks(0, { cents: 0 });
    ok(none.length === 1 && none[0].unit === 'sat', 'nothing to ask: one sats ask, as a receive with no dollars has', JSON.stringify(none));
  });

  /* ---- CRD-H7: WITHDRAW TO another mint never sends more than came off the card ------------------------------------------------ */
  await section('h7', 'withdraw-to crossing capped at what came off', async () => {
    const run = async (grossOf) => {
      const asked = [], moved = [], toasts = [];
      const W = { mintUrl: 'https://a.test', reason: (e) => String(e && e.message),
        transferQuote: (from, n) => { asked.push(n); return Promise.resolve({ gross: grossOf(n), net: n }); },
        moveRun: (plan) => { moved.push(plan); return Promise.resolve({ sats: plan.net }); }, connect: () => Promise.resolve() };
      const m = methods('26n-card-withdraw-to.js', ['fcWdLand(n, unit) {', 'fcWdCross(got, unit) {'], { window: { FoxyWallet: W } });
      Object.assign(m, { _fcWdTo: 'https://b.test', _fcWd: { card: 'https://a.test', unit: 'sat' }, _fcWdFee: 10,
        mintNameOf: (u) => u, showMelt: () => {}, hideMelt: () => {}, unitFigure: (n) => String(n), refreshBalance: () => {}, loadHistory: () => {},
        toast: (t) => toasts.push(t) });
      m.fcWdCross(1000, 'sat');
      await settle();
      return { asked, moved, toasts };
    };
    // the fee came out at 40 where the list said 10: 990 asked costs 1,030
    const a = await run((n) => n + 40);
    ok(a.moved.length === 1 && a.moved[0].gross <= 1000, 'a higher fee: asked again smaller, and what leaves is within the 1,000 that came off', JSON.stringify(a));
    // a fee that grows each time it is asked: refused, nothing moved, and said
    let k = 0;
    const b = await run((n) => n + 40 + 100 * (k++));
    ok(b.moved.length === 0 && b.asked.length === 3 && /not moved/.test(b.toasts.join(' ')), 'still over after two smaller asks: nothing moves, and the money is said to be in this phone', JSON.stringify(b));
  });

  /* ---- CRD-L4: a dollar card's cents paying a bitcoin code: the code held while they melt, VERIFYING gone when they did not -------- */
  await section('l4', 'bitcoin code held while a card’s cents melt', async () => {
    let melts = [], payAnswer = null;
    const W = { pendingMelts: () => melts, pay: () => payAnswer, cardOutKeep: () => Promise.resolve(null), reason: (e) => String(e && e.message) };
    const m = methods('26f-flashcard.js', ['fcUsdHolds(hash) {', 'fcUsdInFlight(usd) {', 'fcBtcPay(btc) {', 'fcBtcKept(btc, e, plain) {', 'fcBtcWaiting() {', 'fcBtcLand(btc) {'],
      { window: { FoxyWallet: W } });
    const hidden = [], cards = [];
    Object.assign(m, { fcW: () => W, refreshBalance: () => {}, loadHistory: () => {}, txIsNew: () => {}, toast: () => {}, hideStage: (n) => hidden.push(n),
      blockedCard: (k, sp) => cards.push(sp.title), fcFig: (n) => '$' + (n / 100).toFixed(2), cardFlowBusy: () => false, stageUp: () => false, _fcUsd: null });
    const btc = { hash: 'h1', bolt11: 'lnbc1', pay: 300, held: '' };
    let answer;
    payAnswer = new Promise((r) => { answer = r; });
    m.fcBtcPay(btc);
    ok(m.fcUsdHolds('h1') === true, 'the bitcoin code is held while the card’s cents melt into it');
    melts = [{ bolt11: 'lnbc1' }];
    answer({ pending: true });
    await settle();
    ok(m.fcUsdHolds('h1') === true, 'and while that melt is with the mint unanswered');
    melts = [];
    ok(m.fcUsdHolds('h1') === false, 'answered: held no longer');
    const btc2 = { hash: 'h2', bolt11: 'lnbc2', pay: 300, held: '' };
    payAnswer = Promise.reject(new Error('no route'));
    m.fcBtcPay(btc2);
    await settle();
    ok(cards.indexOf('PAID IN DOLLARS') >= 0 && hidden.indexOf('paidCheck') >= 0 && m.fcUsdHolds('h2') === false,
       'not paid: PAID IN DOLLARS, the VERIFYING over the code taken down, and the code free for a new one', JSON.stringify({ cards, hidden }));
  });

  /* ---- P2-H9: pieces filed at the mint they are at, and taken back there after the card's record moved on -------------------- */
  await section('h9', 'per-piece mint on file', async () => {
    const H = await funded({ second: true }, 6000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 512, pin: '1234' });
    card.tap();
    await H.W.cardLook(card, { mine: true });
    const all = JSON.parse(H.storage.getItem('foxy.flashcard.cards'));
    const row = all[card.key];
    const pcs = Object.keys(row.pieces || {}).map((n) => row.pieces[n]);
    ok(pcs.length > 0 && pcs.every((x) => String(x.mint).replace(/\/+$/, '') === MINT), 'each piece is filed with the mint it is at', JSON.stringify(pcs.map((x) => x.mint)));
    // the card's record moved to the other mint (`cardRepointFor`) with these still unspent at the first: the card lost after that
    row.mint = MINT2;
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(all));
    const real = H.window.Date.now.bind(H.window.Date);
    H.window.Date.now = () => real() + 366 * 86400000;
    const hb = await H.W.balanceSats();
    const back = await H.W.cardTakeBack(card.key).then((r) => r, (e) => ({ refused: (e && e.card) || String(e) }));
    H.window.Date.now = real;
    ok(back.sats > 0 && (await H.W.balanceSats()) === hb + back.sats, 'taken back at the mint they are at, though the card’s row names the other', JSON.stringify(back));
  });

  /* ---- P2-H9: a piece at another mint already gone from the card is not counted as left there --------------------------------- */
  await section('h9g', 'gone piece at another mint not counted as left', async () => {
    const H = await funded({ second: true }, 6000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 512, pin: '1234' });
    card.tap();
    await H.W.cardLook(card, { mine: true });
    // (a piece filed at the other mint that a later read found gone from the card: nothing of it is left to take back there)
    const all = JSON.parse(H.storage.getItem('foxy.flashcard.cards'));
    all[card.key].pieces.ee01 = { keyset: '00aa', amount: 64, C: '02' + '11'.repeat(32), date: 1, mint: MINT2, gone: 1 };
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(all));
    const real = H.window.Date.now.bind(H.window.Date);
    H.window.Date.now = () => real() + 366 * 86400000;
    const back = await H.W.cardTakeBack(card.key).then((r) => r, (e) => ({ refused: (e && e.card) || String(e) }));
    H.window.Date.now = real;
    const row = JSON.parse(H.storage.getItem('foxy.flashcard.cards'))[card.key];
    ok(back.sats === 512 && row.takenBack > 0, 'all of it taken back here: the card is marked taken back, the gone piece at the other mint not counted as left', JSON.stringify([back.sats || back.refused, row.takenBack]));
  });

  /* ---- CRD-L1: pieces gone from the card and taken back by this phone are dropped from its file; nothing else is ----------------- */
  await section('l1', 'filed pieces pruned only when gone and taken back', async () => {
    const H = await funded({}, 6000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 64, pin: '1234' });
    const all = JSON.parse(H.storage.getItem('foxy.flashcard.cards'));
    const row = all[card.key];
    const f = (o) => Object.assign({ keyset: '00aa', amount: 1, C: '02' + '11'.repeat(32), date: 1 }, o);
    row.pieces = Object.assign({}, row.pieces, { aa01: f({ gone: 1, spent: 1 }), aa02: f({ gone: 1, saidSpent: 1 }), aa03: f({ spent: 1 }), aa04: f({ gone: 1, givenUp: 1 }), aa05: f({ gone: 1 }) });
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(all));
    card.tap();
    await H.W.cardLook(card, { mine: true });
    const after = JSON.parse(H.storage.getItem('foxy.flashcard.cards'))[card.key].pieces;
    // (aa03 is not on the card at this read, so the read marks it gone: gone and taken back, it goes as aa01 does)
    ok(!after.aa01 && !!after.aa02 && !after.aa03 && !!after.aa04 && !!after.aa05 && Object.keys(after).length > 5,
       'gone and taken back: dropped; said spent by the mint, given up, or only gone: kept, with the card’s own pieces', JSON.stringify(['aa01', 'aa02', 'aa03', 'aa04', 'aa05'].map((n) => !!after[n])));
  });

  /* ---- P2-M14: SEND FOR PICKUP and a drop-off's NEXT pressed twice send once ---------------------------------------------------- */
  await section('m14', 'drop-off sends busy-guarded', async () => {
    let sends = 0, done;
    const W = { dropIdRefresh: () => Promise.resolve(), dropIdSend: () => { sends += 1; return new Promise((r) => { done = r; }); },
      cardDropSend: () => { sends += 1; return new Promise((r) => { done = r; }); } };
    const a = methods('26w-card-dropoff.js', ['dropToNext() {'], { window: { FoxyWallet: W } });
    Object.assign(a, { _dropTo: { tag: 't', name: 'Gran' }, fcTyped: () => 500, toast: () => {}, fcLeaveAmount: () => {}, fcBoth: (n) => String(n), back: () => {}, blockedCard: () => {} });
    a.dropToNext(); a.dropToNext();
    await settle();
    ok(sends === 1, 'NEXT pressed twice for a drop-off sends once', String(sends));
    done({ amount: 500, unit: 'sat' }); await settle();
    sends = 0;
    const b = methods('26v-card-delivery.js', ['fcDropSend(key, sats, unit) {'], { window: { FoxyWallet: W } });
    Object.assign(b, { fcW: () => W, toast: () => {}, fcLeaveAmount: () => {}, fcBoth: (n) => String(n), setState: () => {}, blockedCard: () => {} });
    b.fcDropSend('k', 500, 'sat'); b.fcDropSend('k', 500, 'sat');
    await settle();
    ok(sends === 1, 'SEND FOR PICKUP pressed twice sends once', String(sends));
    done({ amount: 500, unit: 'sat' }); await settle();
    b.fcDropSend('k', 500, 'sat');
    await settle();
    ok(sends === 2, 'and once it is over, the next press sends', String(sends));
    done({ amount: 500, unit: 'sat' }); await settle();
    // a send that throws at once: said as refused, and SEND FOR PICKUP sends on the next press
    const blocked = [];
    const c = methods('26v-card-delivery.js', ['fcDropSend(key, sats, unit) {'], { window: { FoxyWallet: W } });
    Object.assign(c, { fcW: () => W, toast: () => {}, fcLeaveAmount: () => {}, fcBoth: (n) => String(n), setState: () => {},
      blockedCard: (id, o) => blocked.push(o && o.title), FC_DROP_BUSY_MS: 2500 });
    const sendReal = W.cardDropSend;
    W.cardDropSend = () => { sends += 1; throw new Error('No room to save it.'); };
    let threw = null;
    try { c.fcDropSend('k', 500, 'sat'); } catch (e) { threw = e; }
    await settle();
    ok(!threw && blocked[0] === 'NOT SENT', 'a send that throws at once: NOT SENT, nothing thrown at the button', JSON.stringify([threw && threw.message, blocked]));
    W.cardDropSend = sendReal;
    sends = 0;
    c.fcDropSend('k', 500, 'sat');
    await settle();
    ok(sends === 1, 'and the next press sends', String(sends));
    // a send that never answers: the next press waits while it might, and sends once FC_DROP_BUSY_MS has passed with no answer
    c.fcDropSend('k', 500, 'sat');
    await settle();
    ok(sends === 1, 'pressed again while it is on its way: nothing more sent', String(sends));
    await new Promise((r) => setTimeout(r, 2600));
    c.fcDropSend('k', 500, 'sat');
    await settle();
    ok(sends === 2, 'no answer within its time: SEND FOR PICKUP is not stuck, the next press sends', String(sends));
    done({ amount: 500, unit: 'sat' }); await settle();
    // (L4) and the screen says so when the wallet refuses a second send to the card while the first is still on its way
    const said = [];
    const d = methods('26v-card-delivery.js', ['fcDropSend(key, sats, unit) {'], { window: { FoxyWallet: W } });
    const shown = [];
    Object.assign(d, { fcW: () => W, toast: (t) => said.push(t), fcLeaveAmount: () => {}, fcBoth: (n) => String(n), setState: () => {},
      blockedCard: (id, o) => shown.push(o && o.title) });
    W.cardDropSend = () => Promise.reject(Object.assign(new Error('Money for this card is still being sent. Nothing more was sent.'), { card: 'sending' }));
    d.fcDropSend('k', 500, 'sat');
    await settle();
    d._fcDropBusy = {};
    d.fcDropSend('k', 500, 'sat');
    ok(shown.length === 0 && said.length === 2 && said.every((t) => /still being sent/.test(t)),
       'L4: still sending, by the wallet’s mark or the button’s: the screen says so, and nothing is said NOT SENT', JSON.stringify([said, shown]));
    W.cardDropSend = sendReal;

    /* (L4) the wallet's own mark: a second send to the same card while the first is on its way is refused, whatever the screen let
     * through after its two minutes; once the first settles, the next sends */
    const H = await funded({ feePpk: 0 }, 20000);
    if (H.W._cardDelivery) H.W._cardDelivery(true);
    if (H.W.cardHandOff) H.W.cardHandOff(false);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const as = (p) => p.then((x) => ({ x }), (e) => ({ e: (e && e.card) || String(e) }));
    const rows0 = H.W.cardDropRows().length;
    const first = as(H.W.cardDropSend(card.key, 300));
    const second = await as(H.W.cardDropSend(card.key, 300));
    const one = await first;
    ok(one.x && one.x.amount === 300 && second.e === 'sending' && H.W.cardDropRows().length === rows0 + 1,
       'L4: a second send to the card while the first is on its way is refused, and one drop-off is made', JSON.stringify([one.e || one.x.amount, second.e || 'sent', H.W.cardDropRows().length - rows0]));
    const third = await as(H.W.cardDropSend(card.key, 200));
    ok(third.x && third.x.amount === 200 && H.W.cardDropRows().length === rows0 + 2, 'L4: once it has settled, the next send goes', JSON.stringify(third.e || third.x.amount));
  });

  /* ---- CRD-H11: a card's payment out of this phone that is pending keeps its hold ---------------------------------------------- */
  await section('h11', 'pending card send keeps its hold', async () => {
    const done = [];
    const W = { cardOutDone: (id) => done.push(id) };
    const m = methods('26f-flashcard.js', ['fcOutSettled(o, paid) {', 'fcOutFailedSettle(o, e) {']);
    Object.assign(m, { fcW: () => W, fcOwedAfterPaying: () => false, _fcPaidOff: { x: 1 } });
    const send = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '03-send.js'), 'utf8');
    ok(/fcOutFailedSettle\(card, e\)/.test(send) && !/if \(card\) this\.fcOutSettled\(card, false\);/.test(send), 'a failed send from the card settles through the pending check');
    const p = { held: 'cardout-1' };
    m.fcOutFailedSettle(p, { pending: true });
    ok(done.length === 0 && p.done === true && m._fcPaidOff === null, 'pending: the hold stays in use, and the screen is over with it', JSON.stringify(done));
    const q = { held: 'cardout-2' };
    m.fcOutFailedSettle(q, { message: 'refused' });
    ok(done.length === 1 && done[0] === 'cardout-2', 'refused: the hold is let go as before', JSON.stringify(done));
  });

  /* ---- CRD-M8: a payment on chain from a card is held to the card's sats ----------------------------------------------------------- */
  await section('m8', 'on-chain from a card compares sats with sats', async () => {
    const m = methods('26f-flashcard.js', ['fcSatsHeld(fc) {']);
    ok(m.fcSatsHeld({ unit: 'usd', balance: 50000 }) === 0, 'a dollar card’s 50,000 cents are no sats');
    ok(m.fcSatsHeld({ unit: 'usd', balance: 500, bal: { usd: 500, sat: 1200 } }) === 1200, 'a card of both: its bitcoin balance');
    ok(m.fcSatsHeld({ unit: 'sat', balance: 900 }) === 900, 'a bitcoin card: its balance');
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26b-onchain.js'), 'utf8');
    ok(!/fc\.balance\)/.test(src) && (src.match(/fcSatsHeld\(/g) || []).length === 2, 'the on-chain screens read the card’s sats, never its record’s balance');
  });

  /* ---- CRD-M2 (pinned, not changed): RENEW cuts the card's money again under its limit (two taps since M3), and a card of both goes back on in
   * each currency. Its re-read is not its owner's, and needs not be: the limit comes from this phone's own file of the card, and the table
   * is read for a card of both all the same; an owner's read would add its limits write, REFRESH and log to the renew's tap. */
  await section('m2', 'renew cut under the tap limit', async () => {
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true, tapLimit: 300 });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    card.tap();
    // (RENEW is two taps since M3: the money off and made again with no card held, then written in the second)
    const r = await H.W.cardRenew(card, { pin: '1234' }).then((x) => x, (e) => ({ refused: (e && e.card) || String(e) }));
    card.tap();
    if (!r.refused) await H.W.cardWrite(card, { pin: '1234' });
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true });
    const most = Math.max(0, ...seen.pieces.map((x) => Number(x.amount) || 0));
    ok(!r.refused && seen.balance === 2000 && most <= 300, 'renewed: every piece within the 300 sat limit on one tap', JSON.stringify({ refused: r.refused, bal: seen.balance, most }));
    // a card of both currencies: read as its owner, its table is read, and each currency goes back on in its own
    const B = await both();
    B.card.tap();
    const rb = await B.H.W.cardRenew(B.card, { pin: '1234', price: PRICE }).then((x) => x, (e) => ({ refused: (e && e.card) || String(e) }));
    B.card.tap();
    if (!rb.refused) await B.H.W.cardWrite(B.card, { pin: '1234', price: PRICE });
    B.card.tap();
    const sb = await B.H.W.cardLook(B.card, { mine: true, price: PRICE });
    ok(!rb.refused && sb.units && sb.units.sat.balance === 3000 && sb.units.usd.balance === 2000, 'a card of both renewed: 3,000 sats and $20.00 back on, each in its own',
       JSON.stringify({ refused: rb.refused, sat: sb.units && sb.units.sat.balance, usd: sb.units && sb.units.usd.balance }));
  });

  /* ---- CRD-M3: back off a card's TRANSFER confirmation is its CANCEL ------------------------------------------------------------- */
  await section('m3', 'back on the transfer confirmation cancels it', async () => {
    const m = methods('01-ui-basics.js', ['back() {'], { window: {} });
    let cancelled = 0;
    const state = { screen: 'fcMoveConfirm', stack: ['home', 'flashcard'], fcMove: { to: 'https://n.test', busy: false } };
    Object.assign(m, { state, setState: (x) => Object.assign(state, typeof x === 'function' ? x(state) : x), fcMoveCancel: () => { cancelled += 1; } });
    m.back();
    ok(cancelled === 1, 'back on the confirmation is CANCEL: the move let go and the phone home to its mint', String(cancelled));
    state.fcMove.busy = true;
    m.back();
    ok(cancelled === 1 && state.screen === 'flashcard', 'not while it runs: back is back as before', JSON.stringify([cancelled, state.screen]));
  });

  /* ---- CRD-M4: TRY AGAIN after a TRANSFER that moved nothing opens it again ------------------------------------------------------ */
  await section('m4', 'transfer TRY AGAIN opens the move again', async () => {
    const m = methods('26f-flashcard.js', ['fcMoveCut(m, e, pin, flow) {', 'fcMoveOpen(url, again) {', 'fcSwitchPick(url) {']);
    const state = { screen: 'flashcard', stack: ['home'], fc: { key: 'k', mint: 'https://m.test', unit: 'sat', balance: 2000 }, fcMove: null };
    let again = null, quoted = 0;
    Object.assign(m, { state, setState: (x) => Object.assign(state, typeof x === 'function' ? x(state) : x), fcW: () => ({ mintUrl: 'https://m.test' }),
      fcMoveEnd: () => { state.fcMove = null; }, fcFailed: (e, o) => { again = o && o.again; }, mintNameOf: (u) => u, fcAnyMoney: () => true,
      fcMoveQuote: () => { quoted += 1; } });
    m.fcMoveCut({ to: 'https://n.test', from: 'https://m.test' }, { card: 'gone', message: 'The card was taken away.' }, '1234');
    if (again) again();
    ok(state.screen === 'fcMoveConfirm' && state.fcMove && state.fcMove.to === 'https://n.test' && quoted === 1 && state.stack.slice(-1)[0] === 'flashcard',
       'TRY AGAIN opens the TRANSFER confirmation for the same mint, over the card’s screen, and asks its fee', JSON.stringify({ screen: state.screen, to: state.fcMove && state.fcMove.to, quoted, stack: state.stack }));
  });

  /* ---- CRD-M5: RESTORE says a lost card is ready only once its take-back would go ------------------------------------------------ */
  await section('m5', 'cardsList due with the day’s margin', async () => {
    const H = await funded({}, 6000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 128, pin: '1234' });
    const row = H.W.cardsList().filter((r) => r.key === card.key)[0];
    const real = H.window.Date.now.bind(H.window.Date);
    H.window.Date.now = () => (row.first + 3600) * 1000;
    const early = H.W.cardsList().filter((r) => r.key === card.key)[0];
    const tried = await H.W.cardTakeBack(card.key).then(() => 'taken', (e) => (e && e.card) || String(e));
    H.window.Date.now = () => (row.first + 2 * 86400) * 1000;
    const later = H.W.cardsList().filter((r) => r.key === card.key)[0];
    H.window.Date.now = real;
    ok(early.due === false && tried === 'too-soon', 'an hour past its date: not ready, as the take-back itself refuses', JSON.stringify({ due: early.due, tried }));
    ok(later.due === true, 'two days past it: ready', JSON.stringify({ due: later.due }));
  });

  /* ---- CRD-M9: a card's tap does not take the person off a list of mints opened for something else -------------------------------- */
  await section('m9', 'card tap facts: every list is a pick', async () => {
    const m = methods('26f-flashcard.js', ['cardTapFacts() {'], { window: {} });
    m._pinLocked = false; m.cardTapOver = () => '';
    const pickOf = (flags) => { m.state = Object.assign({ screen: 'switchMint' }, flags); return m.cardTapFacts().pick; };
    ok(pickOf({ wdPick: true }) && pickOf({ histPick: true }) && pickOf({ tillPick: 'set' }) && pickOf({ fcPick: true }) && !pickOf({}),
       'WITHDRAW TO, HISTORY’s mints and the till’s set count as a list being picked from; the plain mint list does not');
  });

  /* ---- CRD-L2, CRD-L3, CRD-L5: small screen fixes ------------------------------------------------------------------------------ */
  await section('l2', 'not on the card yet in the unit of the pieces made', async () => {
    const m = methods('26f-flashcard.js', ['fcSendLoad(card, sats, unit, alt, pin, o) {']);
    let asked = null;
    Object.assign(m, { fcW: () => ({}), fcSendBetween: () => {}, fcSendPrepare: () => Promise.resolve({ unit: 'sat', amount: 5000, sats: 5000, hash: 'h', pieces: 3 }),
      hideMelt: () => {}, txIsNew: () => {}, stageMoney: () => '', refreshBalance: () => {}, loadHistory: () => {}, setState: () => {},
      fcTap: () => Promise.reject(Object.assign(new Error('cancelled'), { card: 'cancelled' })), fcNotYet: (opt) => { asked = opt; },
      // (no lock since the PIN was typed: Build 30's lock check in fcSendLoad, `fcPinStale`)
      // (and the PIN holder's number and check since Build 30, `fcPinGen`, `fcPinOld`: the same, no lock)
      fcPinStale: () => false, _lockGen: 0, fcPinGen: () => 0, fcPinOld: () => false });
    m.fcSendLoad({ key: 'k' }, 500, 'usd', { have: 9000 }, '1234');
    await settle();
    ok(!!asked && asked.unit !== 'usd', 'a bitcoin card’s load typed in dollars, left: NOT ON THE CARD YET in sats, the pieces’ unit', JSON.stringify(asked));
  });
  await section('l3', 'switch to this mint for ADD FUNDS opens SET AMOUNT fresh', async () => {
    const m = methods('26f-flashcard.js', ['fcOtherMint(doing) {']);
    let go = null, opened = null;
    Object.assign(m, { state: { fc: { mint: 'https://m.test', ownedHere: true, owner: true } }, mintNameOf: (u) => u, mintName: () => 'n.test',
      blockedCard: (k, sp) => { go = sp.go; }, fcAmount: (f) => { opened = [f, m._fcFlowUnit, m._fcAddFirst]; }, _fcFlowUnit: 'usd', _fcAddFirst: true });
    m.fcOtherMint('Adding funds');
    if (go) go();
    ok(!!opened && opened[0] === 'cardAdd' && opened[1] === null && opened[2] === false, 'SWITCH TO: SET AMOUNT with no currency left from an earlier flow', JSON.stringify(opened));
  });
  await section('l5', 'a card tile pressed twice opens once', async () => {
    const m = methods('26u-my-cards.js', ['myCardOpen(key, noNotice) {']);
    let reads = 0;
    const state = { screen: 'myCards', stack: ['home'] };
    const key = '02' + 'ab'.repeat(32);
    Object.assign(m, { state, fcW: () => ({ cardsMine: () => [{ key, seen: { at: 1 } }] }), myCardFc: () => ({ key, handed: 0 }),
      setState: (x, cb) => { const v = typeof x === 'function' ? x(state) : x; if (v) Object.assign(state, v); if (cb) cb(); }, fcRead: () => { reads += 1; } });
    m.myCardOpen(key); m.myCardOpen(key);
    ok(reads === 1 && state.stack.join() === 'home,myCards' && state.screen === 'flashcard', 'one card screen and one sheet', JSON.stringify({ reads, stack: state.stack }));
  });

  /* ---- CRD-H5: the card PINs kept for a screen's next step are let go as the app locks ---------------------------------------------- */
  await section('h5', 'card PINs scrubbed at the lock', async () => {
    const pin = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '10-pin.js'), 'utf8');
    const lockAt = pin.indexOf('\n  pinLock() {');
    ok(lockAt >= 0 && pin.slice(lockAt, pin.indexOf('if (this._pinLocked) return;', lockAt)).indexOf('this.fcPinsForget()') >= 0, 'the lock lets the card PINs go, even when it is up already');
    // (a page with no wallet: the PIN number `fcPinsForget` raises is the wallet's, `cardPinsForget`)
    const m = methods('26f-flashcard.js', ['fcPinsForget() {', 'fcNotYetDrop(only) {'], { window: {} });
    const state = { fcXl: { key: 'k', pin: '1234', busy: false } };
    Object.assign(m, { state, setState: (x) => Object.assign(state, typeof x === 'function' ? x(state) : x), _fcNotYetHeld: { pin: '1234' } });
    const held = m._fcNotYetHeld;
    m.fcPinsForget();
    ok(state.fcXl.pin === '' && held.pin === '' && !m._fcNotYetHeld, 'NOT ON THE CARD YET’s PIN and a load at the other mint’s PIN are gone', JSON.stringify({ xl: state.fcXl.pin, held: held.pin }));
  });

  await settle();
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
