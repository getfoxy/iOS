'use strict';
/* flashcard-change-tail.js — a card pays with no PIN, and part of its change needs the card's PIN (the card-tail fix, 2026-11-26).
 *
 *     node tests/flashcard-change-tail.js
 *
 * A card makes four pieces of its own change at the most; the rest (the tail) is made on the till's phone, and a 2.3 card takes it only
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
  await pay(c1, 100);
  await until('the question over PAID', () => !!card(till) && card(till).title === TITLE, 20000);
  await settle();
  const tail1 = owedSum(c1);
  ok(tail1 > 0 && c1.balance() === 4160 - 100 - tail1, '1  paid 100 with no PIN; the card’s own change is back on it, and a tail is still owed to it',
     JSON.stringify({ card: c1.balance(), tail: tail1 }));
  ok(begins() === 2 && agains() === 0, '1  two taps: the payment, then the change tap (no third sheet)', JSON.stringify(R.sheet));
  ok(R.ends.length === 2 && R.ends.every((e) => e.mark === 'check') && R.ends[1].outcome === 'done' && R.ends[1].text === 'Done. See the screen.',
     '1  the change tap’s sheet ends with the tick, Done. See the screen. (not the "!" and Tap the card again.)', JSON.stringify(R.ends));
  ok(lostLook === 0 && again === 0, '1  never the card-moved-away look, and no TAP AGAIN asked', JSON.stringify({ lostLook, again }));
  ok(released.length === 1, '1  PAID went up once the card’s own change was back (it does not wait for the tail)', JSON.stringify(released));
  const back1 = 4160 - 100 - tail1 - 64;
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
  ok(begins() === 1 && c1.balance() === 4160 - 100 && c1.sent.some((x) => /^b040/.test(x)), '2  one tap, under the PIN, and the whole change is on the card', JSON.stringify({ sheet: R.sheet, card: c1.balance() }));
  ok(till.toasts.indexOf('₿' + tail1 + ' of change is back on the card.') >= 0 && !card(till), '2  said in passing: the change is back on the card', JSON.stringify(till.toasts));
  ok(handOffs() === 0, '2  and nothing was ever dropped off for it');

  }
  /* ---- 3: the PIN tap's sheet cancelled: CHANGE NOT ON THE CARD YET ---------------------------------------------------------- */
  if (want(3)) {
  const c3 = await aCard(5000);
  await pay(c3, 300);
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
  await pay(c4, 300);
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
  await pay(c5, 100);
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
  await pay(c6, 100);
  await until('the PIN pad', () => !!pad(till), 20000);
  R.sheet.length = 0;
  padUp().type('1234');
  await until('the change on', () => c6.balance() === 4160 - 100 && !(till._fcTaps > 0), 20000);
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
  await pay(c7, 100);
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
  await pay(c8, 100);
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
    const owed0 = till.fcOwed;
    till.fcOwed = () => [{ key: 'usd-card', unit: 'usd', amount: 37 }];
    if (till.fcChangeTail) till.fcChangeTail(1200, 'usd', 'usd-card');
    await settle();
    ok(!!card(till) && up().reason === '$ 12.00 of the change is already back on the card. The other $ 0.37 goes on with the card’s PIN.',
       '9  a dollar card: what is back and what is still to go on, in dollars and cents', card(till) && up().reason);
    press('ENTER PIN');
    await until('the PIN pad', () => !!pad(till));
    ok(padUp().sub === 'To put $0.37 on the card.' && padUp().cta === 'PUT $0.37 ON CARD', '9  and its PIN pad says the cents', padUp().sub + ' | ' + padUp().cta);
    padUp().back();
    await settle();
    ok(till.toasts.indexOf('$ 0.37 is kept for that card. It goes on with the PIN, here or on the holder’s own phone.') >= 0, '9  LATER’s line in cents', JSON.stringify(till.toasts.slice(-1)));
    till.fcOwed = owed0;
  }

  }
  /* ---- 11: at a till in point-of-sale mode: the same question over the till's PAID, shown at once (not kept for the till's end) ----- */
  if (want(11)) {
    const c11 = await aCard(5000);
    const posts11 = handOffs();
    till.setState({ till: { role: 'cashier' } });
    await settle();
    await pay(c11, 300);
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
    a.fcWithdrawRun(100, '');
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
