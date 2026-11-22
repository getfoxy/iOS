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
 *   4  a new tap begun elsewhere drops a PIN still held; after the flow ends nothing holds it.
 * (A send's load, a card's SWAP and a load at the card's other mint: tests/flashcard-setup-holds.js 11, flashcard-units,
 * flashcard-cross-mint-load; a payment's change tap, CHANGE NOT ON THE CARD YET: tests/flashcard-screens.js.)
 */
const { funded, newCard } = require('./flashcard-kit');
const { appOn, until, pad, card, settle, keyIn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const held = (a) => (a._fcNotYetHeld && a._fcNotYetHeld.pin) || '';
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
  ok(!(a._fcNotYetHeld && a._fcNotYetHeld.pin === '1234'), '4  a tap begun elsewhere lets an older screen’s PIN go');
  await until('that tap over', () => !(a._fcTaps > 0));
  await settle();
  if (card(a)) card(a).press('LATER');
  await settle();
  ok(!a._fcNotYetHeld, '4  and once the flow is over nothing holds a PIN');

  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' flashcard-not-yet-pin check(s) failed' : '\nflashcard-not-yet-pin: all passed');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
