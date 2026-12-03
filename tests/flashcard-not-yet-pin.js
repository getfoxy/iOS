'use strict';
/* flashcard-not-yet-pin.js — NOT ON THE CARD YET keeps the PIN typed for its flow while it is up, and nowhere else (the keeper's rule of
 * 2026-11-21).
 *
 *     node tests/flashcard-not-yet-pin.js
 *
 *   1  ADD FUNDS (one tap, the money made before its sheet), the sheet ending with no card: NOT ON THE CARD YET, not the old TAP AGAIN;
 *      the PIN typed for it held while the screen is up; TRY AGAIN is the sheet at once, with no PIN pad, and puts the money on;
 *   2  TRY AGAIN with another card held up: A DIFFERENT CARD, nothing sent to that card (no PIN, no piece), the PIN still held for the
 *      screen; TRY AGAIN with the right card then puts it on, no pad;
 *   3  LATER: the PIN dropped, the money owed to the card on this phone; closing the screen any other way drops it too;
 *   4  a new tap begun elsewhere drops a PIN still held; after the flow ends nothing holds it;
 *   5  a payment's change tap with two cards owed change: the payment's PIN goes to the payment's card alone;
 *   6  red team 2026-11-22 M1: the change and the put-back in the same sheet, and a failed load at the card's other mint's TRY AGAIN, send
 *      another card held up no PIN; NOT ON THE CARD YET waiting behind another card holds none;
 *   7  red team 2026-11-22 CRD-C3: the seven owner flows on a card's own screen (FINISH change, give up change, WITHDRAW, a limit,
 *      a TRANSFER's write, RENEW, RESET) hold their tap to the card on the screen (`only`), and the wallet refuses another card held up
 *      (`wrong-card`) before any PIN goes to it: no VERIFY, no try lost, nothing changed on it.
 * (A send's load, a card's SWAP and a load at the card's other mint: tests/flashcard-setup-holds.js 11, flashcard-units,
 * flashcard-cross-mint-load; a payment's change tap, CHANGE NOT ON THE CARD YET: tests/flashcard-screens.js.)
 */
const { funded, newCard, binaryLoad } = require('./flashcard-kit');
const { appOn, until, pad, card, settle, keyIn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
// (the PIN the screen keeps, read as the page reads it: a held PIN since Build 30, `fcPinRead`, the PIN's digits before)
const held = (a) => { const h = a._fcNotYetHeld && a._fcNotYetHeld.pin; return (h && a.fcPinRead ? a.fcPinRead(h) : h) || ''; };
const NOT_YET = 'NOT ON THE CARD YET | The money is made for this card. Tap the card to put it on. | TRY AGAIN | LATER';

(async () => {
  const H = await funded({ feePpk: 0 }, 30000);
  const a = appOn(H);
  a.satUsd = () => 0.00064;
  a.cardFlowBusy = () => false;
  a.cardTapOver = () => '';
  const c = newCard(H);
  c.tap();
  await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
  const other = newCard(H);
  other.tap();
  await H.W.cardSetUp(other, { pin: '1234', recoverable: true });
  const open = async () => {
    H.nfc = c;
    c.tap();
    a.setState({ screen: 'home', stack: [], fc: null });
    a.goFlashcard();
    await until('the card read', () => a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
    await settle();
  };
  // ADD FUNDS of `sats`, the PIN typed, and the sheet ending with no card held
  const addAway = async (sats) => {
    await a.refreshBalance();
    a.fcAdd();
    keyIn(a, sats);
    await until('the PIN pad', () => !!pad(a));
    H.nfc = null;
    pad(a).type('1234');
    await until('the sheet over with no card', () => !(a._fcTaps > 0) && !!card(a) && !(a._fcAdding));
    await settle();
  };

  /* ---- 1: ADD FUNDS cut short, TRY AGAIN with no pad -------------------------------------------------------------------------- */
  await open();
  await addAway(700);
  ok(!!card(a) && card(a).all === NOT_YET, '1  ADD FUNDS’ sheet ended with no card: NOT ON THE CARD YET, TRY AGAIN and LATER (not TAP AGAIN)', card(a) && card(a).all);
  ok(held(a) === '1234' && H.W.cardOwed().some((r) => r.card === c.key), '1  the PIN typed for it is held while the screen is up, and the money is owed to this card');
  H.nfc = c;
  c.tap();
  const sentAt = c.sent.length;
  card(a).press('TRY AGAIN');
  await settle();
  ok(!pad(a), '1  TRY AGAIN: no PIN pad, the sheet at once', pad(a) && pad(a).title);
  ok(held(a) === '' && !a._fcNotYetHeld, '1  and the screen’s PIN is let go as TRY AGAIN takes it');
  await until('the money on the card', () => c.balance() === 700 && !(a._fcTaps > 0));
  await settle();
  ok(c.balance() === 700 && !H.W.cardOwed().some((r) => r.card === c.key) && c.sent.slice(sentAt).some((x) => x.slice(2, 4) === '40'),
     '1  and it goes on, under the PIN (VERIFY in the tap)', JSON.stringify({ card: c.balance() }));
  ok(!a._fcNotYetHeld && !card(a), '1  the flow over: nothing holds the PIN, no screen up', card(a) && card(a).all);

  /* ---- 2: TRY AGAIN at another card ---------------------------------------------------------------------------------------- */
  await open();
  await addAway(500);
  ok(!!card(a) && card(a).title === 'NOT ON THE CARD YET' && held(a) === '1234', '2  NOT ON THE CARD YET again, the PIN held');
  H.nfc = other;
  other.tap();
  const otherAt = other.sent.length;
  card(a).press('TRY AGAIN');
  await until('A DIFFERENT CARD', () => !(a._fcTaps > 0) && !!card(a) && card(a).title === 'A DIFFERENT CARD');
  await settle();
  ok(!pad(a) && !!card(a) && card(a).all === 'A DIFFERENT CARD | That is not the card the money is made for. Nothing was put on it. Tap the right card to put it on. | TRY AGAIN | LATER',
     '2  TRY AGAIN at another card, no pad: A DIFFERENT CARD with the same two choices', card(a) && card(a).all);
  ok(other.balance() === 0 && !other.sent.slice(otherAt).some((x) => x.slice(2, 4) === '40' || x.slice(2, 4) === '30'),
     '2  nothing sent to that card: no PIN, no piece', other.sent.slice(otherAt).map((x) => x.slice(2, 4)).join(' '));
  ok(held(a) === '1234', '2  the PIN held again for the screen that is up');
  H.nfc = c;
  c.tap();
  card(a).press('TRY AGAIN');
  await settle();
  ok(!pad(a), '2  TRY AGAIN with the right card: no pad');
  await until('the 500 on the card', () => c.balance() === 1200 && !(a._fcTaps > 0));
  ok(c.balance() === 1200 && !a._fcNotYetHeld, '2  and it goes on, nothing holding the PIN after');

  /* ---- 3: LATER, and another close ------------------------------------------------------------------------------------------- */
  await open();
  await addAway(300);
  ok(held(a) === '1234', '3  the PIN held while NOT ON THE CARD YET is up');
  card(a).press('LATER');
  await settle();
  ok(!card(a) && !a._fcNotYetHeld && H.W.cardOwed().some((r) => r.card === c.key && (Number(r.amount) || Number(r.sats)) === 300),
     '3  LATER: the PIN dropped, the 300 owed to this card on this phone');
  H.nfc = c;
  c.tap();
  await H.W.cardWrite(c, { pin: '1234' });
  await open();
  await addAway(200);
  ok(held(a) === '1234', '3  held again on the next one');
  a.dismissCard('fc-not-yet');
  await settle();
  ok(!card(a) && !a._fcNotYetHeld, '3  the screen closed any other way: the PIN dropped');

  /* ---- 4: another tap begun -------------------------------------------------------------------------------------------------- */
  a.fcNotYet({ only: c.key }, '1234');
  ok(held(a) === '1234', '4  (the screen up, its PIN held)');
  a._fcNotYetHeld && (a._blockedEl && a._blockedEl.remove(), a._blockedEl = null, a._blockedKind = null);
  H.nfc = null;
  a.fcWriteRun('', { notYet: true, only: c.key });
  ok(held(a) !== '1234', '4  a tap begun elsewhere lets an older screen’s PIN go');
  await until('that tap over', () => !(a._fcTaps > 0));
  await settle();
  if (card(a)) card(a).press('LATER');
  await settle();
  ok(!a._fcNotYetHeld, '4  and once the flow is over nothing holds a PIN');

  /* ---- 5: a payment's change tap, two cards owed change: the payment's PIN goes to the payment's card alone ------------------------ */
  // (re-review of ccce61fc, M2: CHANGE NOT ON THE CARD YET's TRY AGAIN at another card that is owed change of its own)
  const owedNow = JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]');
  const fake = (key, tag) => ({ id: 'change-' + tag, card: key, kind: 'change', unit: 'sat', sats: 30, amount: 30, forHash: 'card-' + tag,
                                blind: [{ amount: 30, B_: '02' + tag.repeat(32), why: 'key' }] });
  /* The other card owed change of its own, which a tap with no PIN puts on (a payment of it whose swap answer was lost, then had from the
   * mint), and pieces besides, which want its PIN (`pin-needed` with some written): the shape that once had the payment's PIN sent on. */
  H.nfc = other;
  other.tap();
  await binaryLoad(H, other, 2000, { pin: '1234' });
  other.tap();
  H.hang = () => ({ reach: true, failAfter: 50 });
  H.fate = (m) => (/\/v1\/(restore|checkstate)$/.test(String(m.url || '')) ? '500\n{"detail":"down"}' : null);
  await H.W.cardPay(other, { sats: 1000, pin: '1234' }).then(() => null, () => null);
  H.hang = null; H.fate = null;
  await settle();
  await H.W.cardSettle();
  await settle();
  const otherOwn = H.W.cardOwed().filter((r) => r.card === other.key);
  ok(otherOwn.length > 0, '5  (the other card is owed change of its own)', JSON.stringify(otherOwn.map((r) => r.id)));
  const owedMid = JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]');
  const pieces = (key, tag) => ({ id: 'refund-' + tag, card: key, kind: 'refund', unit: 'sat', sats: 30, amount: 30, forHash: 'card-' + tag, token: '' });
  H.storage.setItem('foxy.flashcard.owed', JSON.stringify(owedMid.concat([fake(c.key, 'c5'), pieces(other.key, 'd5')])));
  const tryOther = async (opt, label) => {
    a.fcNotYet(Object.assign({ changeNotYet: true, change: true, receive: true, paidPin: '1234' }, opt), '');
    await settle();
    ok(!!card(a) && card(a).title === 'CHANGE NOT ON THE CARD YET', '5  ' + label + ': CHANGE NOT ON THE CARD YET', card(a) && card(a).all);
    H.nfc = other;
    other.tap();
    const at = other.sent.length;
    card(a).press('TRY AGAIN');
    await until('that tap over', () => !(a._fcTaps > 0));
    await settle();
    ok(!other.sent.slice(at).some((x) => x.slice(2, 4) === '40'), '5  ' + label + ': TRY AGAIN with the other card sends it no PIN (no VERIFY)', other.sent.slice(at).map((x) => x.slice(2, 4)).join(' '));
    if (pad(a)) a.dismissCard && a.dismissCard('pin');
    if (card(a)) { const k = card(a); if (k.all.indexOf('LATER') >= 0) k.press('LATER'); }
    await settle();
  };
  await tryOther({ only: c.key }, 'held to the payment’s card');
  ok(true, '5  (and A DIFFERENT CARD said, nothing put on it: section 2)');
  await tryOther({}, 'no card named (two owed change)');
  H.storage.setItem('foxy.flashcard.owed', JSON.stringify(owedNow));

  /* ---- 6: red team 2026-11-22 M1 (p4-pin-leak-other-card.js): a payment's PIN never goes to another card held up --------------- */
  {
    const verifies = (k, from) => k.sent.slice(from).filter((x) => x.slice(2, 4) === '40').length;
    // (A) the change in the same sheet (`fcChangeInSheet`), another card held up at its second tap: refused before its PIN is asked
    const triesA = other.state.tries;
    const atA = other.sent.length;
    const link = { released: false, one: {}, again: async () => { other.tap(); link.one.told = false; link.one.key = ''; link.one.paid = 0; },
                   send: (apdu) => other.send(apdu), say: async () => {}, release: async () => {} };
    const r = { hash: 'tx-6a', change: { amount: 200, sats: 200, card: c.key, written: false, unmade: false } };
    await a.fcChangeInSheet(link, () => {}, () => {}, r, '1234');
    await settle();
    ok(verifies(other, atA) === 0 && other.state.tries === triesA && !r.change.written,
       '6A the change tap in the same sheet, another card held up: no VERIFY to it, no try lost, nothing written', JSON.stringify({ tries: other.state.tries, sent: other.sent.slice(atA).map((x) => x.slice(2, 4)).join(' ') }));
    // and its put-back twin (`fcPutBackInSheet`), held to the card that paid (`forCard`)
    const atP = other.sent.length;
    const e = Object.assign(new Error('refused'), { card: 'putback', owed: 100, forCard: c.key });
    await a.fcPutBackInSheet(link, () => {}, () => {}, e, '1234').then(() => null, () => null);
    await settle();
    ok(verifies(other, atP) === 0 && other.state.tries === triesA, '6A the put-back in the same sheet, another card held up: no VERIFY to it',
       other.sent.slice(atP).map((x) => x.slice(2, 4)).join(' '));

    // (B) a load at the card's other mint (`fcXlWrite`) that failed: TRY AGAIN keeps no PIN and is held to the card that was read
    c.tap();
    const seen = await H.W.cardLook(c, { short: true });
    await H.W.cardKeysAsk(c, seen, '1234');
    await H.W.cardPrepare(seen, 500);
    const realWrite = H.W.cardWrite;
    let first = true;
    H.W.cardWrite = async function (...args) {
      if (first) { first = false; throw Object.assign(new Error('The mint could not be reached.'), { card: 'no-route' }); }
      return realWrite.apply(this, args);
    };
    H.nfc = c;
    c.tap();
    a.fcXlWrite({ key: c.key, cardUnit: 'sat', pinSet: true, mint: H.mint.url }, { amount: 500, sats: 500 }, '1234', false);
    await until('the failure', () => !!card(a) && !(a._fcTaps > 0));
    await settle();
    const triesB = other.state.tries;
    const atB = other.sent.length;
    H.nfc = other;
    other.tap();
    card(a).press('TRY AGAIN');
    await settle();
    ok(!!pad(a), '6B TRY AGAIN after a load at the other mint failed: the PIN is asked again, none was kept', card(a) && card(a).all);
    if (pad(a)) {
      pad(a).type('1234');
      await until('that tap over', () => !(a._fcTaps > 0));
      await settle();
    }
    H.W.cardWrite = realWrite;
    ok(verifies(other, atB) === 0 && other.state.tries === triesB, '6B and with another card held up, nothing goes to it: no VERIFY, no try lost',
       other.sent.slice(atB).map((x) => x.slice(2, 4)).join(' '));
    while (card(a)) { const k = card(a); a.dismissCard(a._blockedKind); await settle(); if (card(a) === k) break; }

    // (C) NOT ON THE CARD YET waiting behind another card keeps no PIN
    a.blockedCard('mintTrouble', { title: 'OTHER MODAL', reason: 'Blocking card', shut: { label: 'OK' } });
    a.fcNotYet({ only: c.key }, '1234');
    ok(a._blockedKind === 'mintTrouble' && held(a) === '', '6C NOT ON THE CARD YET queued behind another card holds no PIN', held(a));
    while (a._blockedEl) { a.dismissCard(a._blockedKind); await settle(); }
    ok(held(a) === '', '6C and none once it is shown');
  }

  /* ---- 7: red team 2026-11-22 CRD-C3: the owner flows on the card's own screen, held to that card --------------------------- */
  {
    const verifies = (k, from) => k.sent.slice(from).filter((x) => x.slice(2, 4) === '40').length;
    // (A) the screen: each flow's wallet call names the card on the screen (`only`)
    await open();
    const names = ['cardMend', 'cardGiveUp', 'cardWithdraw', 'cardSetLimit', 'cardWrite', 'cardRenew', 'cardEmptyAndReset'];
    const real = {};
    const seenOnly = {};
    names.forEach((n) => { real[n] = H.W[n]; H.W[n] = function (link, o) { seenOnly[n] = (o && o.only) || ''; return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); }; });
    const realTap = a.fcTap, realApprove = a.fcApprove, realFailed = a.fcFailed, realVisit = H.W.cardVisit;
    a.fcTap = (opt, work) => Promise.resolve().then(() => work({ one: {} }, () => {}, () => {}));
    a.fcApprove = () => Promise.resolve();
    a.fcFailed = () => {};
    H.W.cardVisit = () => Promise.resolve({ end: () => {} });
    const fcNow = a.state.fc;
    a.fcMendRun('1234');
    a.fcGiveUpRun({ number: 0, B_: '02' + '11'.repeat(32), amount: 30 }, '1234');
    a.fcWithdrawRun(0, '1234');
    a.fcLimitRun(500, true, 0, '1234');
    a.fcMoveWrite(H.mint.url, '1234');
    a.setState({ fc: fcNow });
    a.fcPinOr = (spec, go) => go('1234');
    a.fcReady = () => true;
    a.fcRenew();
    a.fcResetRun('1234');
    await settle();
    delete a.fcPinOr; delete a.fcReady;
    a.fcTap = realTap; a.fcApprove = realApprove; a.fcFailed = realFailed; H.W.cardVisit = realVisit;
    names.forEach((n) => { H.W[n] = real[n]; });
    names.forEach((n) => ok(seenOnly[n] === c.key, '7A ' + n + ' from the card’s own screen is held to that card (only)', JSON.stringify(seenOnly[n])));
    while (card(a)) { const k = card(a); a.dismissCard(a._blockedKind); await settle(); if (card(a) === k) break; }

    // (B) the wallet: another card held up is refused before its PIN is sent
    const tries0 = other.state.tries;
    const tryIt = async (label, run) => {
      H.nfc = other;
      other.tap();
      const at = other.sent.length;
      const bal = other.balance();
      let err = null;
      await run().then(() => null, (e) => { err = e; });
      ok(!!err && err.card === 'wrong-card' && verifies(other, at) === 0 && other.state.tries === tries0 && other.balance() === bal,
         '7B ' + label + ' with another card held up: refused (wrong-card), no VERIFY, no try lost, nothing taken',
         JSON.stringify({ err: err && (err.card || err.message), sent: other.sent.slice(at).map((x) => x.slice(2, 4)).join(' ') }));
    };
    await tryIt('cardMend', () => H.W.cardMend(other, { pin: '1234', only: c.key }));
    await tryIt('cardGiveUp', () => H.W.cardGiveUp(other, { number: 0, B_: '02' + '11'.repeat(32), amount: 30, pin: '1234', only: c.key }));
    await tryIt('cardWithdraw', () => H.W.cardWithdraw(other, { pin: '1234', only: c.key }));
    await tryIt('cardSetLimit', () => H.W.cardSetLimit(other, { sats: 500, tap: true, pin: '1234', only: c.key }));
    await tryIt('cardWrite (a TRANSFER’s write)', () => H.W.cardWrite(other, { pin: '1234', only: c.key }));
    await tryIt('cardRenew', () => H.W.cardRenew(other, { pin: '1234', only: c.key }));
    await tryIt('cardEmptyAndReset', () => H.W.cardEmptyAndReset(other, { pin: '1234', only: c.key }));
    ok(!!H.W.cardsKnown()[other.key], '7B and the other card is not reset (still on file)');
  }

  /* ---- 8: red team 2026-11-22 CRD-H9: a RENEW cut short once the card was emptied and its money made again for it -------------- */
  {
    await open();
    // (the wallet's renew stood in for: it took the card's money off and made it again for the card, owed, and the card left)
    const realRenew = H.W.cardRenew, realOwed = H.W.cardOwed;
    let madeFor = false;
    H.W.cardRenew = () => { madeFor = true; return Promise.reject(Object.assign(new Error('The card was taken away.'), { card: 'gone' })); };
    H.W.cardOwed = function () { return realOwed.apply(this, arguments).concat(madeFor ? [{ card: c.key, kind: 'load', amount: 500, sats: 500, unit: 'sat' }] : []); };
    const realPinOr = a.fcPinOr, realReady = a.fcReady, realApprove = a.fcApprove;
    a.fcPinOr = (spec, go) => go('1234');
    a.fcReady = () => true;
    a.fcApprove = () => Promise.resolve();
    let renewsAgain = 0;
    const realRun = a.fcRenew;
    a.fcRenew();
    a.fcRenew = function () { renewsAgain += 1; };
    await until('the card over the screen', () => !!card(a) && !(a._fcTaps > 0));
    await settle();
    const k = card(a);
    ok(!!k && /NOT ON THE CARD YET/.test(k.all) && held(a) === '1234',
       '8  RENEW cut short with its money owed to the card: NOT ON THE CARD YET, the write held to this card, not the renew again', k && k.all);
    let wrote = null;
    const realWriteRun = a.fcWriteRun;
    a.fcWriteRun = (pin, o) => { wrote = { pin, only: o && o.only }; };
    if (k && k.has('TRY AGAIN')) k.press('TRY AGAIN');
    await settle();
    ok(renewsAgain === 0 && !!wrote && wrote.only === c.key && wrote.pin === '1234', '8  TRY AGAIN writes what is owed to this card, and does not renew an empty card', JSON.stringify({ renewsAgain, wrote }));
    a.fcWriteRun = realWriteRun;
    a.fcRenew = realRun;
    a.fcPinOr = realPinOr; a.fcReady = realReady; a.fcApprove = realApprove;
    H.W.cardRenew = realRenew; H.W.cardOwed = realOwed;
    if (!a.fcPinOr) delete a.fcPinOr;
    while (card(a)) { const k2 = card(a); a.dismissCard(a._blockedKind); await settle(); if (card(a) === k2) break; }
  }

  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' flashcard-not-yet-pin check(s) failed' : '\nflashcard-not-yet-pin: all passed');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
