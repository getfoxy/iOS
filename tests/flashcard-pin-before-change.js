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
 * The review of b5/pin-first-long-change (37c27aea):
 *   7  all of the change the tail (3.x: a mint with no NUT-09, so the card makes none itself; 2.3: its no-PIN write answers as such a card's): the one
 *      change tap puts it all on with the PIN, with no second pad and no third tap (fix 1; 37c27aea asked the PIN again, three taps);
 *   8  the PIN typed and the app locked or put away before it is used: let go with its pad, and the change tap after the unlock carries
 *      no PIN: the card's own change goes on, and the rest is the one question (fix 2, CRD-H5; on 37c27aea the PIN was still used);
 *      (8b: the payment already answered and waiting on the pad when the lock comes: the pad let go, no sheet by itself, all owed.)
 *   9  another card held up at the change tap after the PIN: refused before anything is written, and no PIN sent to it;
 *  10  the hold (FC_HOLD_MS) running out with the pad up: PAID goes up, and the PIN typed after it still puts all of the change on;
 *  11  a dollar card's pad: its figures in dollars.
 */
const { funded, newCard, binaryLoad, OTHER_WORDS, CARD_V } = require('./flashcard-kit');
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

  /* ---- 7: all of the change the tail ------------------------------------------------------------------------------------ */
  /* (2026-11-27, after 3778f5bc: this case set up a NUT-09-less mint, where a card of 3.x makes none of its own change (`cardChangeKeyset`,
   * D206), and failed with the suites' default card, 2.3, which still makes its change there: the test's setup, not the app. With a 2.3
   * card a till meets all-tail change where the card refuses its change openings at SIGN (6A84, the payment begun again with all of it
   * made here) or has no places free, neither of which the model can be brought to cheaply; and openings owed from another phone's
   * payment are picked up and written first, so the no-PIN write is not empty. So on 2.3 the change tap's no-PIN write is made to answer
   * as such a card's does, pin-needed with nothing written, and the app's handling of it is what is held.) */
  {
    const three = /^3\./.test(CARD_V);
    const H7 = three ? await funded({ feePpk: 0, mintOpts: { nut09: false } }, 60000) : H;
    const R7 = three ? await funded({ feePpk: 0, sharedMint: H7.mint, words: OTHER_WORDS }, 0) : R;
    const t7 = three ? appOn(R7, { screen: 'confirm' }) : till;
    t7.satUsd = () => 0;
    if (three) t7.releaseHeldConfirm = () => { t7._holdConfirmUntil = 0; t7._holdConfirmFor = ''; };
    const c = newCard(H7);
    await H7.W.cardSetUp(c, { pin: '1234', recoverable: false });
    await binaryLoad(H7, c, 4096, { pin: '1234' });
    c.tap();
    await H7.W.cardSetLimit(c, { noPin: 200000 });
    // (2.3: the change tap's first write, with no PIN, answers as a card that made none of its change: pin-needed, nothing written)
    const W7 = t7.fcW();
    const write0 = W7.cardWrite;
    let emptied = 0;
    if (!three) W7.cardWrite = function (link, o) { if (o && o.change && !o.pin && !emptied) { emptied += 1; return Promise.reject(Object.assign(new Error('Card needs PIN entered.'), { card: 'pin-needed', sw: '6982' })); } return write0.apply(this, arguments); };
    // every PIN pad asked for, counted as it is asked
    let pads = 0;
    const ask7 = t7.fcAskPin.bind(t7);
    t7.fcAskPin = (o, f) => { pads += 1; return ask7(o, f); };
    const price = three ? 4096 - 255 : 65, back = 4096 - price;
    R7.sheet.length = 0;
    t7.state.screen = 'confirm';
    t7.asking = price;
    R7.nfc = c;
    c.tap();
    c.sent.length = 0;
    t7.payByCard();
    await until('7  the pad', () => !!pad(t7));
    const sub7 = pad(t7) ? pad(t7).sub : '';
    if (pad(t7)) pad(t7).type('1234');
    const owed7 = () => R7.W.cardOwed().filter((r) => r.card === c.key);
    await until('7  all on', () => owed7().length === 0 && !(t7._fcTaps > 0) && c.balance() === back, 30000);
    await new Promise((res) => setTimeout(res, 300));
    await settle();
    W7.cardWrite = write0;
    delete t7.fcAskPin;
    const taps7 = R7.sheet.filter((x) => /^begin:/.test(x)).length;
    ok(sub7 === 'To put ₿' + back.toLocaleString('en-US') + ' of change on the card.' && pads === 1 && taps7 === 2 && c.balance() === back && owed7().length === 0
       && pinSent(c) && !pad(t7) && (three || emptied === 1),
       '7  ' + (three ? 'a mint where a ' + CARD_V + ' card makes none of its change: all 255 is the tail' : 'a ' + CARD_V + ' card whose no-PIN change write puts nothing on')
       + ': the one change tap puts it all on with the PIN, one pad, two taps',
       JSON.stringify({ sub7, pads, taps: taps7, card: c.balance(), owed: owed7().length, pad: !!pad(t7), emptied, up: card(t7) && card(t7).all }));
    if (!three) await clear();
  }

  /* ---- 8: the PIN typed, then the app locked before it is used ---------------------------------------------------------------- */
  {
    const c = await aCard();
    pay(c, 65);
    await until('8  the pad', look);
    padUp().type('1234');
    // the lock, as 10-pin.js `pinLock` does it before anything else (and Foxy put away, 07-history-tokens-mints.js): the flows' PINs let go
    till._fcFlowGen = (till._fcFlowGen || 0) + 1;
    till.fcPinsForget();
    // (the payment answers after the lock: its change tap comes, as any payment's that ends after the lock does, and carries no PIN)
    till._pinLocked = false;
    await until('8  the change tap over', () => begins() >= 2 && !(till._fcTaps > 0) && c.balance() === 4024, 30000);
    await settle();
    ok(!till._fcTailPin && !pad(till) && !pinSent(c) && c.balance() === 4024 && owedSum(c) === 7 && question(),
       '8  locked after the PIN was typed: the PIN and its pad let go, and the change tap after it carries no PIN (the card’s own 4,024 on, the 7 the one question)',
       JSON.stringify({ held: !!till._fcTailPin, pad: !!pad(till), pin: pinSent(c), card: c.balance(), owed: owedSum(c), question: question() }));
    till.setState({ till: null });
    await clear();
  }

  /* ---- 8b: the payment answered and waiting on the pad, then the lock ------------------------------------------------------ */
  {
    const c = await aCard();
    pay(c, 65);
    await until('8b the pad', look);
    await until('8b the payment answered', () => owedSum(c) === 4031, 30000);
    await new Promise((res) => setTimeout(res, 200));
    await settle();
    till._fcFlowGen = (till._fcFlowGen || 0) + 1;
    till.fcPinsForget();
    await new Promise((res) => setTimeout(res, 2000));
    await settle();
    ok(!till._fcTailPin && !pad(till) && begins() === 1 && owedSum(c) === 4031 && !pinSent(c) && released.length >= 1,
       '8b the lock with the pad up and the payment waiting on it: the pad let go, no sheet by itself, all of the change still owed to the card, PAID up',
       JSON.stringify({ held: !!till._fcTailPin, pad: !!pad(till), taps: begins(), owed: owedSum(c), released }));
    await clear();
  }

  /* ---- 9: another card at the change tap after the PIN -------------------------------------------------------------------- */
  {
    const c = await aCard();
    const other = await aCard();
    pay(c, 65);
    await until('9  the pad', look);
    // the change tap's sheet finds another card
    R.nfc = other;
    other.tap();
    other.sent.length = 0;
    padUp().type('1234');
    await until('9  refused', () => !!card(till) && !(till._fcTaps > 0), 30000);
    await settle();
    ok(/A DIFFERENT CARD/.test(card(till).all) && !pinSent(other) && other.balance() === 4096 && owedSum(c) === 4031,
       '9  another card at the change tap after the PIN: refused before anything is written, no PIN sent to it, all of the change still owed to the card that paid',
       JSON.stringify({ up: card(till) && card(till).all, pin: pinSent(other), other: other.balance(), owed: owedSum(c) }));
    // and the right card held up on TRY AGAIN: all of it on with the PIN held for it
    R.nfc = c;
    c.tap();
    card(till).press('TRY AGAIN');
    await until('9  all on', () => owedTo(c).length === 0 && !(till._fcTaps > 0), 30000);
    await settle();
    ok(c.balance() === 4031 && pinSent(c), '9  TRY AGAIN with the right card: all of the change on', JSON.stringify({ card: c.balance(), owed: owedSum(c) }));
    await clear();
  }

  /* ---- 10: the hold running out with the pad up -------------------------------------------------------------------------- */
  {
    const was = till.FC_HOLD_MS;
    till.FC_HOLD_MS = 400;
    const c = await aCard();
    pay(c, 65);
    await until('10 the pad', look);
    await until('10 PAID up with the pad still up', () => released.length >= 1 && owedSum(c) === 4031, 30000);
    await new Promise((res) => setTimeout(res, 600));
    await settle();
    const before = { released: released.length, pad: !!pad(till) };
    padUp().type('1234');
    await until('10 all on', () => owedTo(c).length === 0 && !(till._fcTaps > 0), 30000);
    await settle();
    ok(before.released >= 1 && before.pad && c.balance() === 4031 && begins() === 2,
       '10 the hold runs out with the pad up: PAID goes up, the pad stays, and the PIN typed after puts all of the change on in one tap',
       JSON.stringify({ before, card: c.balance(), taps: begins(), owed: owedSum(c) }));
    till.FC_HOLD_MS = was;
    await clear();
  }

  /* ---- 11: a dollar card's pad --------------------------------------------------------------------------------------------- */
  {
    till.fcTailPinStart({ hash: 'tx-usd', tail: 3, back: 255, unit: 'usd' });
    await settle();
    ok(padUp().sub === 'To put $2.55 of change on the card.' && padUp().cta === 'PUT $2.55 ON CARD', '11 a dollar card: the pad says dollars',
       padUp().sub + ' / ' + padUp().cta);
    till.fcTailPinDrop(till._fcTailPin);
    await settle();
    ok(!pad(till), '11 and let go, the pad is down');
  }

  clearInterval(watch);
  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' FAILED' : '\nall passed');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
