'use strict';
/* flashcard-change-tail.js — a card pays with no PIN, and part of its change needs the card's PIN (the card-tail fix, 2026-11-26).
 *
 *     node tests/flashcard-change-tail.js
 *
 * A card makes its own change up to the openings it has free (eight at the most since 2026-11-26; four before); the rest (the tail) is
 * made on the till's phone, and a 2.3 card takes it only
 * with its PIN given in the tap (08a-flashcard.js `cardWriteOwed`, unchanged). The keeper's decision B1: ask once, on the spot.
 *   1  a no-PIN payment whose change has a tail: two taps to PAID (the payment, then the change tap), the change tap's sheet ends with
 *      the tick, no TAP AGAIN look and no sheet that writes nothing; PAID goes up as the card's own change is back; REST OF THE CHANGE
 *      NEEDS THE PIN over it, not counted as a card flow that holds other payments' confirmations; nothing dropped off while it is up
 *      (F1, F2, F3);
 *   2  ENTER PIN: the card's PIN pad, then one tap that puts the tail on, with no asking of the mint between the PIN and the sheet;
 *   3  that tap's sheet cancelled: CHANGE NOT ON THE CARD YET, as a change tap's always is, still nothing dropped off; its LATER drops it off;
 *   4  LATER: the tail is dropped off at once, and not before; the line that says where it turns up;
 *   5  the hold ends by itself (FC_HOLD_MS): the card taken down, the tail dropped off;
 *   6  a payment made with the PIN: the tail goes on in the change tap with that PIN, as before, and nothing is asked;
 *   7  a card that really leaves part way through its change: the same sheet asks for it again, as before;
 *   8  the PIN pad backed out of: as LATER;
 *   9  a dollar card: the figures in cents (the card's words drawn for a dollar tail, with no dollar till flow around them);
 *  10  a holder's own withdrawal with change and no PIN: as before, TAP TO RECEIVE asks the PIN first, then one tap;
 *  11  at a till in point-of-sale mode: the same question, shown at once, and LATER.
 * The review of 2026-11-26 (REVIEW-card-tail.md):
 *  12  the same card pays again after an earlier payment's LATER, and this payment's change is all back: no question, and the older
 *      money keeps its own row (probe F, finding 1);
 *  13  a card of both balances: the question counts this payment's rows alone, in its own unit, never cents added to sats (finding 1);
 *  14  the hold runs out with the PIN pad up: nothing over the pad, the drop-off goes quietly, and the PIN tap puts the tail on (probe D, 2);
 *  15  the same sheet (`fcChangeInSheet`) with a live link and a no-PIN tail: the card is asked for once (never again for a PIN-only tail,
 *      M1b), the tail kept for the question, its drop-off held; with the payment's PIN, the tail in that tap; an older payment's PIN-only
 *      rows leave this one's change written (finding 3, and 1);
 *  16  a holder's withdrawal whose same sheet left a PIN tail: the one question, not TAP TO RECEIVE (`fcWithdrawRun`'s `ch.pinTail`, 3);
 *  17  a card paying out of this phone (SEND, `fcOutPay`) with no PIN and a tail: the one question once the payment is made, its
 *      drop-off held (finding 4);
 *  18  the tail tap lets go its own payment alone: another payment's PAID and drop-off hold begun meanwhile are kept (note 5);
 *  19  on a phone with drop-offs off, LATER's line says only "here" (note 6).
 *  20  a change tap the card answers pin-needed with no payment known (the hold run out): the question, with all owed to that card
 *      in that unit (delta review D1);
 *  21  the same with the payment named: its own rows alone, an older tail untouched; and TAP TO RECEIVE and the change tap carry it.
 */
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');
const { nativePhone } = require('./harness');
const { appOn, until, pad, card, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const TITLE = 'REST OF THE CHANGE NEEDS THE PIN';
/* The prices paid from a card of 4,096 and 64 (2026-11-26: the card makes up to eight pieces of its change, and the pieces are chosen for
 * the change in the fewest): 65 leaves 4,031 from the 4,096 (eleven pieces) or 4,095 from both (twelve), and 129 leaves 3,967 or 4,031
 * (eleven each), so either has a tail of three pieces past the card's eight. The 100 and 300 of before leave 3,996 and 3,796, eight
 * pieces and seven, which the card now makes all of: no tail. */
const A = 65, B = 129;
const relay = [];
// a till whose Nostr posts go to `relay`, and every post is noted in its trace
const withRelays = (words, holder) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') {
      if (holder.ctx) holder.ctx.trace.push('relay send');
      relay.push({ body: m.body });
      return Promise.resolve(['3', null]);
    }
    return answer(w, m);
  };
  return phone;
};
// (read and pressed with nothing up as nothing: on the commit before this fix the card never comes, and every check after says so)
const NONE = { all: '', reason: '', title: '', sub: '', cta: '', press() {}, type() {}, back() {} };
let till = null;
const up = () => card(till) || NONE;
const press = (label) => up().press(label);
const padUp = () => pad(till) || NONE;
/* `TAIL_ONLY=6,7 node tests/flashcard-change-tail.js`: those cases alone (1 runs with 2), to show that a case which must be unchanged
 * passes on the commit before the fix as well, with nothing left over from the cases before it */
const want = (n) => !process.env.TAIL_ONLY || process.env.TAIL_ONLY.split(',').indexOf(String(n)) >= 0;
const handOffs = () => relay.filter((e) => { try { return JSON.parse(e.body).type === 'foxy-card-handoff'; } catch (x) { return false; } }).length;

(async () => {
  const H = await funded({ feePpk: 0 }, 60000);
  const holder = {};
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS, holder) }, 0);
  holder.ctx = R;
  till = appOn(R, { screen: 'confirm' });
  /* (Re-pinned on purpose, the keeper 2026-11-27: "right now it's confusing because I tap to get change twice". A no-PIN payment with a
   * tail now has the PIN asked as the card is let go, and its one change tap puts the tail on with it: tests/flashcard-pin-before-change.js
   * holds that. The question this suite holds is now reached only where no PIN was asked at the card's release: a withdrawal (16), SEND
   * (17), a change tap with no payment known or for an older payment's rows (20, 21), a change the mint did not make at once and made
   * later (its change tap comes from CHANGE NOT MADE YET or TAP TO RECEIVE, with no PIN), and a sheet kept open past the card's signing
   * (15). So, to keep every behaviour
   * of the question held, this till asks no PIN at the card's release: `fcTailPinStart` is stubbed out for the cases below.) */
  till.fcTailPinStart = () => {};
  till.satUsd = () => 0;
  const released = [];
  till.releaseHeldConfirm = (why) => { released.push(why); till._holdConfirmUntil = 0; till._holdConfirmFor = ''; };
  // whether the lost look (TAP AGAIN after the card left part way) is ever drawn, and every TAP AGAIN asked
  let lostLook = 0, again = 0;
  const writeAgain = till.fcWriteAgain.bind(till);
  till.fcWriteAgain = (o) => { again += 1; return writeAgain(o); };
  const watch = setInterval(() => { if (till._fcTapO && till._fcTapO.lost) lostLook += 1; }, 5);
  const begins = () => R.sheet.filter((x) => /^begin:/.test(x)).length;
  const agains = () => R.sheet.filter((x) => /^again:/.test(x)).length;
  // a card of 4,096 and 64, under the PIN, with a no-PIN allowance of `noPin`
  const aCard = async (noPin, o) => {
    const c = newCard(H);
    await H.W.cardSetUp(c, Object.assign({ pin: '1234', recoverable: false }, o || {}));
    await binaryLoad(H, c, (o && o.load) || 4160, { pin: '1234' });
    c.tap();
    await H.W.cardSetLimit(c, { noPin });
    return c;
  };
  const pay = async (c, sats) => {
    R.sheet.length = 0;
    R.ends.length = 0;
    released.length = 0;
    lostLook = 0; again = 0;
    till.toasts.length = 0;
    till.state.screen = 'confirm';
    till.asking = sats;
    R.nfc = c;
    c.tap();
    till.payByCard();
  };
  const owedTo = (c) => R.W.cardOwed().filter((r) => r.card === c.key);
  const owedSum = (c) => owedTo(c).reduce((n, r) => n + (Number(r.amount) || Number(r.sats) || 0), 0);

  /* ---- 1: a no-PIN payment with a tail, the card held through ---------------------------------------------------------------- */
  if (want(1)) {
  const c1 = await aCard(5000);
  await pay(c1, A);
  await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
  await settle();
  const tail1 = owedSum(c1);
  ok(tail1 > 0 && c1.balance() === 4160 - A - tail1, '1  paid ' + A + ' with no PIN; the card’s own change is back on it, and a tail is still owed to it',
     JSON.stringify({ card: c1.balance(), tail: tail1 }));
  ok(begins() === 2 && agains() === 0, '1  two taps: the payment, then the change tap (no third sheet)', JSON.stringify(R.sheet));
  ok(R.ends.length === 2 && R.ends.every((e) => e.mark === 'check') && R.ends[1].outcome === 'done' && R.ends[1].text === 'Done. See the screen.',
     '1  the change tap’s sheet ends with the tick, Done. See the screen. (not the "!" and Tap the card again.)', JSON.stringify(R.ends));
  ok(lostLook === 0 && again === 0, '1  never the card-moved-away look, and no TAP AGAIN asked', JSON.stringify({ lostLook, again }));
  ok(released.length === 1, '1  PAID went up once the card’s own change was back (it does not wait for the tail)', JSON.stringify(released));
  const back1 = 4160 - A - tail1 - 64;
  ok(up().all === TITLE + ' | ₿' + back1.toLocaleString('en-US') + ' of the change is already back on the card. The other ₿' + tail1 + ' goes on with the card’s PIN. | The change is kept for that card and no other. | ENTER PIN | LATER',
     '1  REST OF THE CHANGE NEEDS THE PIN: what is back, what is still to go on, ENTER PIN and LATER', up().all);
  ok(handOffs() === 0 && owedTo(c1).every((r) => !r.elsewhere), '1  nothing dropped off while the question is up', JSON.stringify({ posts: handOffs(), rows: owedTo(c1).map((r) => r.elsewhere) }));
  ok(!till.cardFlowBusy() && !till.cardFlowHolds({ hash: 'another-payment' }), '1  the question does not hold other payments’ confirmations (not a card flow that is busy)');
  // and the hold outlasts the tap: a while after, still nothing dropped off
  await new Promise((res) => setTimeout(res, 120));
  await settle();
  ok(handOffs() === 0, '1  still nothing dropped off a moment later, with the question up');

  /* ---- 2: ENTER PIN, the pad, one tap, no mint asked between --------------------------------------------------------------- */
  R.sheet.length = 0;
  press('ENTER PIN');
  await until('the PIN pad', () => !!pad(till));
  ok(padUp().title === 'CARD PIN', '2  ENTER PIN is the card’s PIN pad', padUp().title);
  ok(till.cardFlowBusy(), '2  while the pad is up, the card flow is busy, as every card PIN pad is');
  const t2 = R.trace.length;
  c1.tap();
  padUp().type('1234');
  await until('the tail on the card', () => owedTo(c1).length === 0 && !(till._fcTaps > 0), 20000);
  await settle();
  const tr2 = R.trace.slice(t2);
  const b2 = tr2.indexOf('begin');
  ok(b2 >= 0 && !tr2.slice(0, b2).some((x) => /^mint /.test(x)), '2  the sheet came up with no asking of the mint first', JSON.stringify(tr2.slice(0, b2 + 1)));
  ok(begins() === 1 && c1.balance() === 4160 - A && c1.sent.some((x) => /^b040/.test(x)), '2  one tap, under the PIN, and the whole change is on the card', JSON.stringify({ sheet: R.sheet, card: c1.balance() }));
  ok(till.toasts.indexOf('₿' + tail1 + ' of change is back on the card.') >= 0 && !card(till), '2  said in passing: the change is back on the card', JSON.stringify(till.toasts));
  ok(handOffs() === 0, '2  and nothing was ever dropped off for it');

  }
  /* ---- 3: the PIN tap's sheet cancelled: CHANGE NOT ON THE CARD YET ---------------------------------------------------------- */
  if (want(3)) {
  const c3 = await aCard(5000);
  await pay(c3, B);
  await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
  press('ENTER PIN');
  await until('the PIN pad', () => !!pad(till));
  R.nfc = null;
  padUp().type('1234');
  await until('the sheet over', () => !(till._fcTaps > 0) && !!card(till) && card(till).title === 'CHANGE NOT ON THE CARD YET', 20000);
  await settle();
  ok(up().all === 'CHANGE NOT ON THE CARD YET | The change is ready for this card. Tap the card to put it on. | TRY AGAIN | LATER',
     '3  the PIN tap’s sheet cancelled: CHANGE NOT ON THE CARD YET, TRY AGAIN or LATER, as a change tap’s', up().all);
  ok(handOffs() === 0 && owedTo(c3).length > 0 && owedTo(c3).every((r) => !r.elsewhere), '3  and still nothing dropped off while it is up');
  const posts3 = handOffs();
  press('LATER');
  await until('the drop-off', () => handOffs() > posts3, 5000);
  ok(handOffs() > posts3 && owedTo(c3).every((r) => r.elsewhere), '3  its LATER drops the tail off at once');

  }
  /* ---- 4: LATER drops it off at once, and says where it turns up ----------------------------------------------------------- */
  if (want(4)) {
  const c4 = await aCard(5000);
  const posts4 = handOffs();
  await pay(c4, B);
  await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
  await settle();
  const tail4 = owedSum(c4);
  ok(handOffs() === posts4, '4  (nothing dropped off before LATER)');
  press('LATER');
  await until('the drop-off', () => handOffs() > posts4, 5000);
  await settle();
  ok(handOffs() > posts4 && owedTo(c4).every((r) => r.elsewhere), '4  LATER: the tail is dropped off for the card at once', String(handOffs() - posts4));
  ok(till.toasts.indexOf('₿' + tail4 + ' is kept for that card. It goes on with the PIN, here or on the holder’s own phone.') >= 0 && !card(till),
     '4  and one line says where it turns up', JSON.stringify(till.toasts));

  }
  /* ---- 5: the hold ends by itself ----------------------------------------------------------------------------------------- */
  if (want(5)) {
  const c5 = await aCard(5000);
  const was = till.FC_HOLD_MS;
  till.FC_HOLD_MS = 4000;
  const posts5 = handOffs();
  await pay(c5, A);
  await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
  ok(handOffs() === posts5, '5  (nothing dropped off while it is up)');
  await until('the hold to run out', () => !card(till) && handOffs() > posts5, 5000);
  await settle();
  ok(!card(till) && handOffs() > posts5 && owedTo(c5).every((r) => r.elsewhere), '5  the hold runs out by itself: the question taken down, the tail dropped off',
     JSON.stringify({ up: !!card(till), posts: handOffs() - posts5 }));
  till.FC_HOLD_MS = was;

  }
  /* ---- 6: a payment made with the PIN: unchanged ---------------------------------------------------------------------------- */
  if (want(6)) {
  const c6 = await aCard(0);
  await pay(c6, A);
  await until('the PIN pad', () => !!pad(till), 20000);
  R.sheet.length = 0;
  padUp().type('1234');
  await until('the change on', () => c6.balance() === 4160 - A && !(till._fcTaps > 0), 20000);
  await settle();
  ok(!card(till) && owedTo(c6).length === 0 && begins() === 2 && released.length >= 1 && lostLook === 0 && again === 0,
     '6  paid with the PIN: the tail goes on in the change tap with that PIN, and nothing is asked', JSON.stringify({ up: card(till) && up().all, sheet: R.sheet, owed: owedSum(c6) }));

  }
  /* ---- 7: a card that really leaves part way through its change ----------------------------------------------------------- */
  if (want(7)) {
  const c7 = await aCard(5000);
  // it leaves at the second LOAD_CHANGE (the card's own change, which goes on with no PIN), and is held up again at once
  const send7 = c7.send;
  let n27 = 0, left7 = false;
  c7.send = (x) => {
    if (/^b027/.test(x) && ++n27 === 2 && !left7) { left7 = true; return Promise.reject(new Error('the tag was lost')); }
    return send7(x);
  };
  await pay(c7, A);
  await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
  await settle();
  c7.send = send7;
  ok(left7 && agains() === 1 && released.length === 1,
     '7  the card left part way: the same sheet asked for it again, as before, and then the question', JSON.stringify(R.sheet));
  press('LATER');
  await settle();

  }
  /* ---- 8: the PIN pad backed out of is LATER ------------------------------------------------------------------------------- */
  if (want(8)) {
  const c8 = await aCard(5000);
  const posts8 = handOffs();
  await pay(c8, A);
  await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
  press('ENTER PIN');
  await until('the PIN pad', () => !!pad(till));
  padUp().back();
  await until('the drop-off', () => handOffs() > posts8, 5000);
  ok(!pad(till) && !card(till) && handOffs() > posts8 && till.toasts.some((t) => /is kept for that card/.test(t)), '8  the PIN pad backed out of: as LATER');

  }
  /* ---- 9: a dollar card: cents --------------------------------------------------------------------------------------------- */
  if (want(9)) {
  {
    const W9 = till.fcW(), owed0 = W9.cardOwed;
    W9.cardOwed = () => owed0.call(W9).concat([{ card: 'usd-card', forHash: 'tx-9', kind: 'change', unit: 'usd', amount: 37, sats: 0 }]);
    if (till.fcChangeTail) till.fcChangeTail(1200, 'usd', 'usd-card', 'tx-9');
    await settle();
    ok(!!card(till) && up().reason === '$ 12.00 of the change is already back on the card. The other $ 0.37 goes on with the card’s PIN.',
       '9  a dollar card: what is back and what is still to go on, in dollars and cents', card(till) && up().reason);
    press('ENTER PIN');
    await until('the PIN pad', () => !!pad(till));
    ok(padUp().sub === 'To put $0.37 on the card.' && padUp().cta === 'PUT $0.37 ON CARD', '9  and its PIN pad says the cents', padUp().sub + ' | ' + padUp().cta);
    padUp().back();
    await settle();
    ok(till.toasts.indexOf('$ 0.37 is kept for that card. It goes on with the PIN, here or on the holder’s own phone.') >= 0, '9  LATER’s line in cents', JSON.stringify(till.toasts.slice(-1)));
    W9.cardOwed = owed0;
  }

  }
  /* ---- 11: at a till in point-of-sale mode: the same question over the till's PAID, shown at once (not kept for the till's end) ----- */
  if (want(11)) {
    const c11 = await aCard(5000);
    const posts11 = handOffs();
    till.setState({ till: { role: 'cashier' } });
    await settle();
    await pay(c11, B);
    await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
    await settle();
    ok(!!card(till) && released.length === 1 && lostLook === 0 && again === 0 && handOffs() === posts11,
       '11 at a till: PAID up, the question shown at once, no TAP AGAIN, nothing dropped off yet', JSON.stringify({ up: up().all, released, again }));
    ok(!till.cardFlowBusy(), '11 and the till’s next sale is not held behind it');
    press('LATER');
    await until('the drop-off', () => handOffs() > posts11, 5000);
    ok(handOffs() > posts11 && !card(till) && till.toasts.some((t) => /is kept for that card/.test(t)), '11 its LATER: dropped off at once, with the line');
    till.setState({ till: null });
    await settle();
  }
  /* ---- 12: the same card pays again after an earlier payment's LATER; this payment's change all back (probe F) ----------------- */
  if (want(12)) {
    const c12 = await aCard(5000);
    await pay(c12, A);
    await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
    await settle();
    const first12 = owedSum(c12);
    press('LATER');
    await settle();
    await pay(c12, 50);
    await until('the second payment over', () => released.length >= 1 && !(till._fcTaps > 0), 20000);
    await new Promise((res) => setTimeout(res, 300));
    await settle();
    ok(!(card(till) && card(till).title === TITLE) && released.length === 1,
       '12 a second payment whose change is all back: no question (the older tail is not this payment’s)', JSON.stringify({ up: card(till) && up().all, released }));
    ok(first12 > 0 && owedSum(c12) === first12 && owedTo(c12).every((r) => r.elsewhere),
       '12 and the older payment’s money keeps its own row, dropped off as its LATER said', JSON.stringify({ first12, now: owedSum(c12) }));
    while (card(till)) { const k = card(till); till.dismissCard(till._blockedKind); await settle(); if (card(till) === k) break; }
  }
  /* ---- 13: a card of both balances: this payment's rows alone, in its unit ----------------------------------------------------- */
  if (want(13)) {
    const W13 = till.fcW(), owed0 = W13.cardOwed;
    const rows13 = [
      { card: 'two-card', forHash: 'tx-13', kind: 'change', unit: 'sat', amount: 156, sats: 156 },
      { card: 'two-card', forHash: 'tx-old', kind: 'change', unit: 'sat', amount: 90, sats: 90 },
      { card: 'two-card', forHash: 'tx-old2', kind: 'change', unit: 'usd', amount: 40, sats: 0 },
      { card: 'two-card', forHash: 'tx-13u', kind: 'change', unit: 'usd', amount: 37, sats: 0 },
    ];
    W13.cardOwed = () => owed0.call(W13).concat(rows13);
    till.fcChangeTail(14, 'sat', 'two-card', 'tx-13');
    await settle();
    ok(!!card(till) && up().reason === '₿14 of the change is already back on the card. The other ₿156 goes on with the card’s PIN.',
       '13 both balances, a sats payment: only its own ₿156 named (not the older ₿90, nor any cents)', card(till) && up().reason);
    press('LATER');
    await settle();
    till.fcChangeTail(1200, 'usd', 'two-card', 'tx-13u');
    await settle();
    ok(!!card(till) && up().reason === '$ 12.00 of the change is already back on the card. The other $ 0.37 goes on with the card’s PIN.',
       '13 and a dollar payment of the same card: only its own cents (never sats added to them)', card(till) && up().reason);
    press('LATER');
    await settle();
    W13.cardOwed = owed0;
  }
  /* ---- 14: the hold runs out with the PIN pad up (probe D) ---------------------------------------------------------------- */
  if (want(14)) {
    const c14 = await aCard(5000);
    const was = till.FC_HOLD_MS;
    till.FC_HOLD_MS = 3000;
    const posts14 = handOffs();
    await pay(c14, A);
    await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
    press('ENTER PIN');
    await until('the PIN pad', () => !!pad(till));
    till.toasts.length = 0;
    await new Promise((res) => setTimeout(res, 3500));
    await settle();
    ok(!!pad(till) && till.toasts.length === 0 && !card(till),
       '14 the hold runs out with the PIN pad up: the pad stays, nothing over it, no toast', JSON.stringify({ pad: !!pad(till), toasts: till.toasts, up: card(till) && up().all }));
    ok(handOffs() > posts14, '14 and the drop-off goes, quietly');
    R.nfc = c14;
    c14.tap();
    padUp().type('1234');
    await until('the tail on the card', () => owedTo(c14).length === 0 && !(till._fcTaps > 0), 20000);
    await settle();
    ok(owedTo(c14).length === 0 && c14.balance() === 4160 - A && !card(till), '14 the PIN tap then puts the tail on, once', JSON.stringify({ bal: c14.balance(), up: card(till) && up().all }));
    till.FC_HOLD_MS = was;
  }
  /* ---- 15–17: the same-sheet paths, with a wallet that answers as a card would --------------------------------------------- */
  // a wallet whose card takes `back` with no PIN and keeps the rows (`rows`) for its PIN
  const fakeW = (rows, back) => {
    const w = { writes: [], holds: [], rows: rows.slice(),
      cardOwed: () => w.rows.slice(),
      cardHandOff: () => true,
      cardHandOffHold: (h, ms) => { w.holds.push([h, ms]); return true; },
      cardOutDone: () => {},
      cardWrite: async (link, o) => {
        w.writes.push(Object.assign({}, o, { progress: undefined }));
        if (o.pin) { const n = w.rows.reduce((a, r) => a + r.amount, 0); w.rows = []; return { unit: 'sat', amount: n, sats: n, left: 0 }; }
        return w.rows.length ? { unit: 'sat', amount: back, sats: back, left: w.rows.length, why: 'pin-needed' } : { unit: 'sat', amount: back, sats: back, left: 0 };
      } };
    return w;
  };
  const liveLink = () => { const l = { released: false, agains: 0, again: async () => { l.agains += 1; } }; return l; };
  const withW = async (w, fn) => {
    const was = till.fcW;
    till.fcW = () => w;
    till._fcTailHash = '';
    try { await fn(); } finally { till.fcW = was; }
  };
  // methods of the till stood in for while `fn` runs, put back after
  const stubbed = async (stubs, fn) => {
    const had = {};
    Object.keys(stubs).forEach((k) => { had[k] = Object.prototype.hasOwnProperty.call(till, k) ? { v: till[k] } : null; till[k] = stubs[k]; });
    try { await fn(); } finally { Object.keys(stubs).forEach((k) => { if (had[k]) till[k] = had[k].v; else delete till[k]; }); }
  };
  if (want(15)) {
    // (a) no PIN, a tail of this payment's: asked for once, the tail kept for the question, its drop-off held from here
    const w15 = fakeW([{ card: 'k15', forHash: 'tx-15', kind: 'change', unit: 'sat', amount: 156, sats: 156 }], 40);
    const l15 = liveLink();
    const r15 = { hash: 'tx-15', change: { amount: 196, sats: 196, card: 'k15', written: false, unmade: false } };
    await withW(w15, () => till.fcChangeInSheet(l15, () => {}, () => {}, r15, ''));
    ok(l15.agains === 1 && w15.writes.length === 1 && w15.writes[0].change === true && w15.writes[0].only === 'k15' && !w15.writes[0].pin,
       '15 the same sheet, no PIN, a PIN-only tail: the card asked for once, written once with no PIN (never asked again, M1b)', JSON.stringify({ agains: l15.agains, writes: w15.writes }));
    ok(!r15.change.written && JSON.stringify(r15.change.pinTail) === JSON.stringify({ back: 40, unit: 'sat' }) && l15.doneText === 'Done. See the screen.',
       '15 the tail kept for the question (`pinTail`), and the sheet ends calmly', JSON.stringify({ ch: r15.change, done: l15.doneText }));
    ok(w15.holds.length === 1 && w15.holds[0][0] === 'tx-15' && w15.holds[0][1] === till.FC_HOLD_MS && till._fcTailHash === 'tx-15',
       '15 and its drop-off held from there (`fcTailHold`)', JSON.stringify(w15.holds));
    // (b) the payment's PIN: the tail goes on in the same tap, held to the card that paid
    const w15b = fakeW([{ card: 'k15', forHash: 'tx-15b', kind: 'change', unit: 'sat', amount: 156, sats: 156 }], 40);
    const l15b = liveLink();
    const r15b = { hash: 'tx-15b', change: { amount: 196, sats: 196, card: 'k15', written: false, unmade: false } };
    await withW(w15b, () => till.fcChangeInSheet(l15b, () => {}, () => {}, r15b, '1234'));
    ok(l15b.agains === 1 && w15b.writes.length === 2 && w15b.writes[1].pin === '1234' && w15b.writes[1].only === 'k15' && r15b.change.written && !r15b.change.pinTail,
       '15 with the payment’s PIN: the tail goes on in the same tap, held to that card, nothing left to ask', JSON.stringify({ agains: l15b.agains, writes: w15b.writes, ch: r15b.change }));
    // (c) what is left for the PIN is an older payment's alone: this payment's change is all on
    const w15c = fakeW([{ card: 'k15', forHash: 'tx-older', kind: 'change', unit: 'sat', amount: 156, sats: 156 }], 14);
    const l15c = liveLink();
    const r15c = { hash: 'tx-15c', change: { amount: 14, sats: 14, card: 'k15', written: false, unmade: false } };
    await withW(w15c, () => till.fcChangeInSheet(l15c, () => {}, () => {}, r15c, ''));
    ok(r15c.change.written && !r15c.change.pinTail && w15c.holds.length === 0,
       '15 an older payment’s PIN-only rows: this payment’s change is written, no tail of its own, nothing held', JSON.stringify({ ch: r15c.change, holds: w15c.holds }));
    till._fcTailHash = '';
  }
  if (want(16)) {
    const w16 = fakeW([{ card: 'k16', forHash: 'tx-16', kind: 'change', unit: 'sat', amount: 156, sats: 156 }], 40);
    w16.cardWithdraw = async () => ({ unit: 'sat', amount: 100, sats: 100, hash: 'tx-16', change: { amount: 196, sats: 196, card: 'k16', written: false, unmade: false } });
    const l16 = liveLink();
    let waiting16 = 0;
    await stubbed({ fcTap: (spec, fn) => Promise.resolve().then(() => fn(l16, () => {}, () => {})), fcApprove: () => Promise.resolve(),
                    fcGone: () => {}, fcWithdrawnScreen: () => {}, fcMoved: () => {}, fcWdCross: () => {}, fcChangeWaiting: () => { waiting16 += 1; } },
      () => withW(w16, async () => {
        till.fcWithdrawRun(100, '', 0, undefined, 'sat', { card: 'k16' });
        await until('the question', () => !!card(till) && card(till).title === TITLE, 5000);
        await settle();
        ok(!!card(till) && up().reason === '₿40 of the change is already back on the card. The other ₿156 goes on with the card’s PIN.' && waiting16 === 0 && l16.agains === 1,
           '16 a holder’s withdrawal whose same sheet left a PIN tail: the one question, not TAP TO RECEIVE', JSON.stringify({ up: card(till) && up().all, waiting16, agains: l16.agains }));
        press('LATER');
        await settle();
      }));
    till._fcTailHash = '';
  }
  if (want(17)) {
    const w17 = fakeW([{ card: 'k17', forHash: 'tx-17', kind: 'change', unit: 'sat', amount: 156, sats: 156 }], 40);
    let sent17 = null, waiting17 = 0;
    const screen17 = till.state.screen;
    till.toasts.length = 0;
    await stubbed({ startSendNow: (to, o) => { sent17 = o; }, refreshBalance: () => {}, loadHistory: () => {}, fcChangeWaiting: () => { waiting17 += 1; } },
      () => withW(w17, async () => {
        const r17 = { hash: 'tx-17', held: 'held-17', unit: 'sat', amount: 300, change: { amount: 196, sats: 196, card: 'k17', written: false, unmade: false, pinTail: { back: 40, unit: 'sat' } } };
        till.fcOutPay(r17, { to: 'lnbc1test', key: 'k17', unit: 'sat', quote: {} }, 300);
        ok(!!sent17 && !card(till), '17 (a card paying out of this phone: the payment goes, nothing asked before it is made)');
        if (sent17) till.fcOutSettled(sent17, true);
        await settle();
        ok(!!card(till) && up().title === TITLE && up().reason === '₿40 of the change is already back on the card. The other ₿156 goes on with the card’s PIN.' && waiting17 === 0,
           '17 paid, with no PIN and a tail: the one question, not TAP TO RECEIVE for the whole change', JSON.stringify({ up: card(till) && up().all, waiting17 }));
        ok(w17.holds.some((h) => h[0] === 'tx-17' && h[1] > 0) && !w17.holds.some((h) => h[0] === 'tx-17' && h[1] === 0),
           '17 and its drop-off held while the question is up', JSON.stringify(w17.holds));
        press('LATER');
        await settle();
        ok(w17.holds.some((h) => h[0] === 'tx-17' && h[1] === 0) && till.toasts.some((t) => /^₿156 is kept for that card/.test(t)), '17 its LATER lets it go, with the line',
           JSON.stringify({ holds: w17.holds, toasts: till.toasts }));
      }));
    till.setState({ screen: screen17 });
    till._fcTailHash = '';
    await settle();
  }
  /* ---- 18: the tail tap lets go its own payment alone ----------------------------------------------------------------------- */
  if (want(18)) {
    const c18 = await aCard(5000);
    await pay(c18, A);
    await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
    press('ENTER PIN');
    await until('the PIN pad', () => !!pad(till));
    // another card payment begins meanwhile: its PAID held, its drop-off held (the real `releaseHeldConfirm` from here)
    const stub18 = till.releaseHeldConfirm;
    delete till.releaseHeldConfirm;
    const announced = [];
    await stubbed({ announcePayment: (ev) => { announced.push(ev); } }, async () => {
      till.fcHoldConfirm('tx-other-18');
      till._heldConfirm = { hash: 'tx-other-18', amount: 1 };
      R.nfc = c18;
      c18.tap();
      padUp().type('1234');
      await until('the tail on the card', () => owedTo(c18).length === 0 && !(till._fcTaps > 0), 20000);
      await settle();
      ok(owedTo(c18).length === 0 && announced.length === 0 && !!till._heldConfirm && till._heldConfirm.hash === 'tx-other-18' && till._holdConfirmFor === 'tx-other-18',
         '18 the tail tap ends: the other payment’s PAID is still held for it, not raised', JSON.stringify({ announced: announced.length, held: till._heldConfirm, for: till._holdConfirmFor }));
      ok(R.W.cardHandOffHold('tx-other-18', 0) === true, '18 and its drop-off hold is still on');
      till._heldConfirm = null;
      till.fcDropConfirm();
    });
    till.releaseHeldConfirm = stub18;
  }
  /* ---- 19: drop-offs off: LATER's line says only "here" ------------------------------------------------------------------- */
  if (want(19)) {
    const W19 = till.fcW(), owed0 = W19.cardOwed;
    W19.cardOwed = () => owed0.call(W19).concat([{ card: 'k19', forHash: 'tx-19', kind: 'change', unit: 'sat', amount: 156, sats: 156 }]);
    W19.cardHandOff(false);
    till.toasts.length = 0;
    till.fcChangeTail(40, 'sat', 'k19', 'tx-19');
    await settle();
    press('LATER');
    await settle();
    ok(till.toasts.indexOf('₿156 is kept for that card. It goes on with the PIN, here.') >= 0, '19 drop-offs off: LATER’s line says only "here"', JSON.stringify(till.toasts));
    W19.cardHandOff(true);
    W19.cardOwed = owed0;
  }
  /* ---- 20–21: a change tap that says pin-needed, with no payment known and with one (delta review D1) ----------------------- */
  if (want(20) || want(21)) {
    const c20 = await aCard(5000);
    await pay(c20, A);
    await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
    await settle();
    const tail20 = owedSum(c20);
    press('LATER');
    await settle();
    // (the hold run out or let go: no payment known to this phone any more)
    till._fcTailHash = '';
    till.toasts.length = 0;
    till.fcPinTail({ card: { key: c20.key } }, { receive: true }, 7, 'sat');
    await settle();
    ok(tail20 > 0 && !!card(till) && up().reason === '₿7 of the change is already back on the card. The other ₿' + tail20 + ' goes on with the card’s PIN.' && !till.toasts.some((t) => /of change is back on the card/.test(t)),
       '20 no payment known, the card says its PIN is wanted: the question, with all that is owed to it', JSON.stringify({ tail20, up: card(till) && up().all, toasts: till.toasts }));
    press('LATER');
    await settle();
    // the same with the payment named: its own rows alone, the older tail untouched
    const W21 = till.fcW(), owed0 = W21.cardOwed;
    W21.cardOwed = () => owed0.call(W21).concat([{ card: c20.key, forHash: 'tx-21', kind: 'change', unit: 'sat', amount: 30, sats: 30 }]);
    till.fcPinTail({ card: { key: c20.key } }, { receive: true, forHash: 'tx-21' }, 7, 'sat');
    await settle();
    ok(!!card(till) && up().reason === '₿7 of the change is already back on the card. The other ₿30 goes on with the card’s PIN.',
       '21 with the payment named: its own ₿30 alone', card(till) && up().reason);
    press('LATER');
    await settle();
    W21.cardOwed = owed0;
    ok(owedSum(c20) === tail20 && owedTo(c20).every((r) => r.elsewhere), '21 and the older tail is untouched, still owed to the card');
    // the payment carried into the change tap: TAP CARD on TAP TO RECEIVE, and the tap after a payment
    const asked = [];
    await stubbed({ fcWriteAsk: (o) => { asked.push(o); }, fcWriteRun: (pin, o) => { asked.push(o); }, fcOwedAfterPaying: () => true }, async () => {
      till.fcChangeWaiting(196, 0, 'sat', '', '', 'tx-21w');
      await settle();
      press('TAP CARD');
      await settle();
      till.fcReceiveNow(196, 300, { unit: 'sat', forHash: 'tx-21r' });
      await until('the change tap asked', () => asked.length >= 2, 5000);
    });
    ok(asked.length === 2 && asked[0].forHash === 'tx-21w' && asked[1].forHash === 'tx-21r',
       '21 TAP TO RECEIVE’s TAP CARD and the change tap carry the payment', JSON.stringify(asked.map((o) => o.forHash)));
    till.hideStage && till.hideStage('card');
    await settle();
  }
  /* ---- 10: a holder's own withdrawal with change, no PIN: the same one question, never TAP TO RECEIVE ------------------------- */
  if (want(10)) {
    const a = appOn(H);
    a.satUsd = () => 0;
    const c10 = await aCard(5000);
    H.nfc = c10;
    c10.tap();
    a.setState({ screen: 'home', stack: [], fc: null });
    a.goFlashcard();
    await until('the card read', () => a.state.fc && a.state.fc.key === c10.key && !(a._fcTaps > 0));
    await settle();
    const s0 = H.sheet.length, e0 = H.ends.length;
    const owed10 = () => H.W.cardOwed().filter((r) => r.card === c10.key);
    c10.tap();
    a.fcWithdrawRun(A, '');
    await until('the change tap asked for', () => !!card(a), 20000);
    await settle();
    const sheet10 = H.sheet.slice(s0);
    const tail10 = owed10().reduce((n, r) => n + (Number(r.amount) || Number(r.sats) || 0), 0);
    const k = card(a) || NONE;
    /* (the withdrawal's sheet lets the card go before its change is made, so its change is TAP TO RECEIVE, and that asks the PIN
     * first where any of it needs one: unchanged by this fix, and never the lost look nor a tap that cannot write) */
    ok(tail10 > 0 && sheet10.filter((x) => /^begin:/.test(x)).length === 1 && !sheet10.some((x) => /^again:/.test(x)) && /^TAP TO RECEIVE \| .*Its PIN is asked first\./.test(k.all),
       '10 a no-PIN withdrawal with change: one sheet, then TAP TO RECEIVE, which asks its PIN first (unchanged)', JSON.stringify({ tail10, sheet10, up: k.all }));
    const s1 = H.sheet.length;
    k.press('TAP CARD');
    await until('the PIN pad', () => !!pad(a));
    c10.tap();
    (pad(a) || NONE).type('1234');
    await until('the change on the card', () => owed10().length === 0 && !(a._fcTaps > 0), 20000);
    await settle();
    ok(owed10().length === 0 && H.sheet.slice(s1).filter((x) => /^begin:/.test(x)).length === 1 && !card(a),
       '10 its PIN, then one tap, and all of the change is on the card', JSON.stringify({ owed: owed10().length, sheet: H.sheet.slice(s1), up: (card(a) || NONE).all }));
  }
  clearInterval(watch);
  console.log(failed ? '\n' + failed + ' FAILED' : '\nflashcard-change-tail: all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('THREW', e); process.exit(1); });
