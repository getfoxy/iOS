'use strict';
/* flashcard-pin-before-change.js — a no-PIN payment whose change has a tail asks for the PIN as the card is let go, and its one change tap
 * puts the card's own change and the tail on with it (the keeper, 2026-11-27: "right now it's confusing because I tap to get change twice").
 *
 *     node tests/flashcard-pin-before-change.js
 *
 * Before (acba4461): pay tap; change tap (the card's own pieces, no PIN); REST OF THE CHANGE NEEDS THE PIN; the PIN; a second change tap.
 * Now (26f-flashcard.js `fcTailPinStart`, 08a-flashcard.js `tail` on the CHECKING step): pay tap; the PIN pad, up while the mint works;
 * one change tap with that PIN; PAID.
 *   1  65 from a card of one 4,096: change 4,031 is eleven pieces, the card makes eight (4,024) and the 7 is the tail: the pad comes up
 *      after the pay tap and before any change sheet, says "To put ₿4,031 of change on the card."; the PIN typed at once; one change
 *      tap, under the PIN; the whole change on the card, nothing owed, no question, PAID;
 *   2  the same with the PIN typed only after the mint has answered: the change tap waits for it, then the same one tap;
 *   3  the pad backed out of: the change tap puts the card's own 4,024 on with no PIN, the 7 is kept for the card, with the words LATER
 *      says, and no question; two taps;
 *   4  change in eight pieces (255 from 4,096): no pad, no PIN, two taps, all of it on;
 *   5  an exact payment (a 4,096 paying 4,096): no pad, one tap;
 *   6  a wrong PIN: the card's own change goes on in the change tap, the tail stays owed to the card and nothing is lost, and the card's
 *      PIN is asked for again (its pad) for the rest; the right PIN then puts it on in one more tap.
 * Cases 1, 2, 3 and 6 fail on acba4461 (no pad there until after the change tap).
 */
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');
const { appOn, until, pad, card, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const QUESTION = 'REST OF THE CHANGE NEEDS THE PIN';
const pinSent = (c) => c.sent.some((a) => /^b040/.test(a));
const NONE = { title: '', sub: '', cta: '', type() {}, back() {} };

(async () => {
  const H = await funded({ feePpk: 0 }, 60000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const till = appOn(R, { screen: 'confirm' });
  till.satUsd = () => 0;
  const released = [];
  till.releaseHeldConfirm = (why) => { released.push(why); till._holdConfirmUntil = 0; till._holdConfirmFor = ''; };
  const begins = () => R.sheet.filter((x) => /^begin:/.test(x)).length;
  const owedTo = (c) => R.W.cardOwed().filter((r) => r.card === c.key);
  const owedSum = (c) => owedTo(c).reduce((n, r) => n + (Number(r.amount) || Number(r.sats) || 0), 0);
  const padUp = () => pad(till) || NONE;
  const question = () => !!card(till) && card(till).title === QUESTION;
  // a card of one 4,096 under the PIN, with a no-PIN allowance over it
  const aCard = async (load) => {
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234', recoverable: false });
    await binaryLoad(H, c, load || 4096, { pin: '1234' });
    c.tap();
    await H.W.cardSetLimit(c, { noPin: 200000 });
    return c;
  };
  // the tap the pad was first seen at (the number of sheets begun by then), watched through the payment
  let padAt = -1, padSub = '', padCta = '';
  const look = () => { if (padAt < 0 && pad(till)) { padAt = begins(); padSub = padUp().sub; padCta = padUp().cta; } return padAt >= 0; };
  const watch = setInterval(look, 1);
  const pay = (c, sats) => {
    R.sheet.length = 0;
    R.ends.length = 0;
    released.length = 0;
    till.toasts.length = 0;
    padAt = -1; padSub = ''; padCta = '';
    till.state.screen = 'confirm';
    till.asking = sats;
    R.nfc = c;
    c.tap();
    c.sent.length = 0;
    till.payByCard();
  };
  const clear = async () => {
    while (card(till)) { const k = card(till); till.dismissCard(till._blockedKind); await settle(); if (card(till) === k) break; }
    await settle();
  };

  /* ---- 1: the PIN after the pay tap, one change tap ------------------------------------------------------------------------ */
  {
    const c = await aCard();
    pay(c, 65);
    await until('1  the pad', look);
    ok(padAt === 1 && padUp().title === 'CARD PIN', '1  the PIN pad is up after the pay tap and before any change sheet', JSON.stringify({ padAt, title: padUp().title }));
    ok(padSub === 'To put ₿4,031 of change on the card.' && padCta === 'PUT ₿4,031 ON CARD', '1  its words: To put ₿4,031 of change on the card. / PUT ₿4,031 ON CARD', padSub + ' / ' + padCta);
    padUp().type('1234');
    await until('1  PAID', () => released.length >= 1 && !(till._fcTaps > 0) && c.balance() === 4031, 30000);
    await new Promise((res) => setTimeout(res, 150));
    await settle();
    ok(begins() === 2 && c.balance() === 4031 && owedTo(c).length === 0 && pinSent(c) && !question() && released.length >= 1,
       '1  one change tap, under the PIN: all 4,031 on the card, nothing owed, no question, PAID (two taps in all)',
       JSON.stringify({ taps: begins(), card: c.balance(), owed: owedSum(c), pin: pinSent(c), question: question(), released }));
    await clear();
  }

  /* ---- 2: the PIN typed after the mint has answered ------------------------------------------------------------------------- */
  {
    const c = await aCard();
    pay(c, 65);
    await until('2  the pad', () => !!pad(till));
    // the payment's own work done (the tail made and owed to the card) with the pad still up
    await until('2  the tail made', () => owedSum(c) > 0, 30000);
    await new Promise((res) => setTimeout(res, 200));
    await settle();
    ok(begins() === 1 && !!pad(till), '2  the mint has answered and the change tap waits for the PIN', JSON.stringify({ taps: begins(), owed: owedSum(c) }));
    padUp().type('1234');
    await until('2  PAID', () => released.length >= 1 && !(till._fcTaps > 0) && c.balance() === 4031, 30000);
    await settle();
    ok(begins() === 2 && owedTo(c).length === 0 && !question(), '2  then the same one change tap puts it all on', JSON.stringify({ taps: begins(), card: c.balance(), owed: owedSum(c) }));
    await clear();
  }

  /* ---- 3: the pad backed out of ------------------------------------------------------------------------------------------- */
  {
    const c = await aCard();
    pay(c, 65);
    await until('3  the pad', () => !!pad(till));
    padUp().back();
    await until('3  the change tap over', () => released.length >= 1 && !(till._fcTaps > 0) && c.balance() === 4024, 30000);
    await new Promise((res) => setTimeout(res, 150));
    await settle();
    const kept = till.toasts.filter((t) => /is kept for that card\. It goes on with the PIN/.test(t));
    ok(begins() === 2 && c.balance() === 4024 && owedSum(c) === 7 && !pinSent(c) && !question() && kept.length === 1,
       '3  backed out of: the change tap puts the card’s own 4,024 on with no PIN, the 7 is kept for the card (said as LATER says it), and no question',
       JSON.stringify({ taps: begins(), card: c.balance(), owed: owedSum(c), pin: pinSent(c), question: question(), toasts: till.toasts }));
    await clear();
  }

  /* ---- 4: change in eight pieces: nothing asked ---------------------------------------------------------------------------- */
  {
    const c = await aCard();
    pay(c, 4096 - 255);
    await until('4  PAID', () => released.length >= 1 && !(till._fcTaps > 0), 30000);
    await new Promise((res) => setTimeout(res, 150));
    await settle();
    ok(padAt < 0 && begins() === 2 && c.balance() === 255 && owedTo(c).length === 0 && !pinSent(c) && !question(),
       '4  change of 255, eight pieces, all made by the card: no pad, no PIN, two taps', JSON.stringify({ padAt, taps: begins(), card: c.balance(), pin: pinSent(c) }));
    await clear();
  }

  /* ---- 5: an exact payment: nothing asked ---------------------------------------------------------------------------------- */
  {
    const c = await aCard();
    pay(c, 4096);
    await until('5  paid', () => c.balance() === 0 && !(till._fcTaps > 0), 30000);
    await new Promise((res) => setTimeout(res, 150));
    await settle();
    ok(padAt < 0 && begins() === 1 && !pinSent(c), '5  an exact payment: no pad, one tap', JSON.stringify({ padAt, taps: begins() }));
    await clear();
  }

  /* ---- 6: a wrong PIN ----------------------------------------------------------------------------------------------------- */
  {
    const c = await aCard();
    pay(c, 65);
    await until('6  the pad', () => !!pad(till));
    padUp().type('9999');
    await until('6  the change tap over', () => begins() >= 2 && !(till._fcTaps > 0) && c.balance() >= 4024, 30000);
    await until('6  the PIN asked again', () => !!pad(till) || !!card(till), 30000);
    await settle();
    const after = { card: c.balance(), owed: owedSum(c), pad: padUp().title, up: card(till) && card(till).all };
    ok(c.balance() === 4024 && owedSum(c) === 7, '6  a wrong PIN: the card’s own change is on, the 7 still owed to it', JSON.stringify(after));
    // the pad, or a card whose button brings it: the right PIN then puts the rest on in one tap
    if (!pad(till) && card(till)) { const k = card(till); const b = ['TRY AGAIN', 'ENTER PIN'].filter((l) => k.has(l))[0]; if (b) k.press(b); await settle(); }
    await until('6  the pad again', () => !!pad(till));
    const n = begins();
    c.tap();
    padUp().type('1234');
    await until('6  the rest on', () => owedTo(c).length === 0 && !(till._fcTaps > 0), 30000);
    await settle();
    ok(c.balance() === 4031 && begins() === n + 1, '6  the right PIN then puts the 7 on in one tap', JSON.stringify({ card: c.balance(), taps: begins() - n, first: after }));
    await clear();
  }

  clearInterval(watch);
  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' FAILED' : '\nall passed');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
