'use strict';
/* flashcard-change-tail.js — a card pays with no PIN, and part of its change is a tail the card cannot make itself (more pieces than its
 * openings), made on the till's phone after the swap, which a card takes only with its PIN (08a-flashcard.js `cardWriteOwed`).
 *
 *     node tests/flashcard-change-tail.js
 *
 * Re-pinned on purpose (the keeper, 2026-11-27: "do not ask for the PIN just for change pieces"). Until then this suite held the one
 * question REST OF THE CHANGE NEEDS THE PIN (ENTER PIN / LATER) and its PIN tap; both are gone. Now the card's own change goes on with no
 * PIN (in the pay tap, the card held for it, or at the change tap), PAID goes up, and the tail is left owed to the card and dropped off
 * for its next tap with the PIN, said in one line (26f-flashcard.js `fcChangeTail`):
 *   1  a no-PIN payment whose change has a tail: one tap (the card held for its own change), the tick, no TAP AGAIN look; PAID once; the
 *      line "₿x more change goes on at the card’s next tap with its PIN, on any Foxy phone."; dropped off only after the sheet has ended;
 *   2  (was ENTER PIN, its pad and tap: gone) the card's next tap with its PIN puts the tail on, once;
 *   4  the tail is dropped off at once once the tap is over, and the line says where it goes on;
 *   5  the hold ending by itself asks nothing more;
 *   6  a payment made with the PIN: the tail goes on in the PIN tap with that PIN, and nothing is asked;
 *   7  a card that really leaves part way through its own change: the same sheet asks for it again, then the line;
 *   9  a dollar card: the line in dollars and cents;
 *  10  a holder's own withdrawal with change and no PIN: TAP TO RECEIVE says no PIN is needed, its tap asks none, the tail is dropped off;
 *  11  at a till in point-of-sale mode: the line at once, nothing up over the till's next sale;
 *  12  the same card pays again: this payment's change all back, no line for it; the older tail keeps its own row;
 *  13  a card of both balances: the line counts this payment's rows alone, in its own unit;
 *  15  the same sheet (`fcChangeInSheet`) with a live link and a no-PIN tail: the card asked for once, the tail kept (`pinTail`), its
 *      drop-off held; with the payment's PIN, the tail in that tap; an older payment's PIN-only rows leave this one's change written;
 *  16  a holder's withdrawal whose same sheet left a tail: the line, not TAP TO RECEIVE;
 *  17  a card paying out of this phone (SEND) with no PIN and a tail: the line once the payment is made, the drop-off held until then;
 *  18  the line lets go its own payment alone: another payment's PAID and drop-off hold begun meanwhile are kept;
 *  19  on a phone with drop-offs off, the line says "here";
 *  20  a change tap the card answers pin-needed with no payment known: the line, with all owed to that card in that unit;
 *  21  the same with the payment named: its own rows alone; TAP TO RECEIVE and the change tap carry the payment.
 * (3, 8 and 14 were the PIN tap's own cases: gone with it.)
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
// the one line for a tail left owed with no PIN (26f-flashcard.js `fcChangeTail`)
const LINE = (fig) => fig + ' more change goes on at the card\u2019s next tap with its PIN, on any Foxy phone.';
const HERE = (fig) => fig + ' more change goes on at the card\u2019s next tap here, with its PIN.';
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

  const over = (c, what) => until(what || 'the payment over', () => !(till._fcTaps > 0) && !till._fcReceiveT && released.length >= 1 && till.toasts.length > 0, 20000);
  const question = () => !!card(till) && card(till).title === TITLE;

  /* ---- 1, 2: a no-PIN payment with a tail ------------------------------------------------------------------------------------ */
  if (want(1)) {
  const c1 = await aCard(5000);
  await pay(c1, A);
  await over(c1);
  await new Promise((res) => setTimeout(res, 150));
  await settle();
  const tail1 = owedSum(c1);
  ok(tail1 > 0 && c1.balance() === 4160 - A - tail1, '1  paid ' + A + ' with no PIN; the card’s own change is back on it, and a tail is still owed to it',
     JSON.stringify({ card: c1.balance(), tail: tail1 }));
  ok(begins() === 1 && agains() === 0 && !pad(till) && !question(), '1  one tap (the card held for its own change), no PIN pad, no question', JSON.stringify(R.sheet));
  ok(R.ends.length === 1 && R.ends[0].mark === 'check', '1  the sheet ends with the tick', JSON.stringify(R.ends));
  ok(lostLook === 0 && again === 0, '1  never the card-moved-away look, and no TAP AGAIN asked', JSON.stringify({ lostLook, again }));
  ok(released.length === 1, '1  PAID went up once the card’s own change was back', JSON.stringify(released));
  ok(till.toasts.indexOf(LINE('₿' + tail1)) >= 0, '1  one line says where the tail goes on: ' + LINE('₿' + tail1), JSON.stringify(till.toasts));
  await until('the drop-off', () => handOffs() > 0, 5000);
  const tr1 = R.trace;
  ok(handOffs() > 0 && owedTo(c1).every((r) => r.elsewhere) && tr1.indexOf('relay send') > tr1.lastIndexOf('end'),
     '1  the tail dropped off for the card, only after its sheet had ended', JSON.stringify({ posts: handOffs(), rows: owedTo(c1).map((r) => r.elsewhere) }));
  ok(!till.cardFlowBusy(), '1  and nothing is left up that holds other payments’ confirmations');
  // 2: the card's next tap with its PIN here puts the tail on, once
  // (dropped off: written only with the mint's fresh word that it is unspent, asked with no card held as the PIN tap's sheet opens)
  await R.W.cardHandOffFresh(c1.key).then(null, () => null);
  c1.tap();
  await R.W.cardWrite(c1, { pin: '1234' }).then(null, () => null);
  ok(owedTo(c1).length === 0 && c1.balance() === 4160 - A, '2  the card’s next tap with its PIN puts the tail on, once', JSON.stringify({ card: c1.balance(), owed: owedSum(c1) }));
  }
  /* ---- 4, 5: dropped off at once, the hold running out asks nothing ---------------------------------------------------------- */
  if (want(4)) {
  const c4 = await aCard(5000);
  const posts4 = handOffs();
  await pay(c4, B);
  await over(c4);
  await until('the drop-off', () => handOffs() > posts4, 5000);
  await settle();
  const tail4 = owedSum(c4);
  ok(handOffs() > posts4 && owedTo(c4).every((r) => r.elsewhere) && till.toasts.indexOf(LINE('₿' + tail4)) >= 0 && !card(till),
     '4  the tail dropped off once the tap is over, and one line says where it goes on', JSON.stringify({ posts: handOffs() - posts4, toasts: till.toasts }));
  }
  if (want(5)) {
  const c5 = await aCard(5000);
  const was = till.FC_HOLD_MS;
  till.FC_HOLD_MS = 1500;
  await pay(c5, A);
  await over(c5);
  await new Promise((res) => setTimeout(res, 1800));
  await settle();
  ok(!card(till) && !pad(till) && owedSum(c5) > 0, '5  the hold runs out: nothing is asked, the tail still owed to the card', JSON.stringify({ up: card(till) && up().all }));
  till.FC_HOLD_MS = was;
  }
  /* ---- 6: a payment made with the PIN ---------------------------------------------------------------------------------------- */
  if (want(6)) {
  const c6 = await aCard(0);
  await pay(c6, A);
  await until('the PIN pad', () => !!pad(till), 20000);
  R.sheet.length = 0;
  padUp().type('1234');
  await until('the change on', () => c6.balance() === 4160 - A && !(till._fcTaps > 0), 20000);
  await settle();
  ok(!card(till) && owedTo(c6).length === 0 && begins() === 1 && released.length >= 1 && lostLook === 0 && again === 0,
     '6  paid with the PIN: the tail goes on in the PIN tap with that PIN, and nothing is asked', JSON.stringify({ up: card(till) && up().all, sheet: R.sheet, owed: owedSum(c6) }));
  }
  /* ---- 7: a card that really leaves part way through its own change ------------------------------------------------------- */
  if (want(7)) {
  const c7 = await aCard(5000);
  const send7 = c7.send;
  let n27 = 0, left7 = false;
  c7.send = (x) => {
    if (/^b027/.test(x) && ++n27 === 2 && !left7) { left7 = true; return Promise.reject(new Error('the tag was lost')); }
    return send7(x);
  };
  await pay(c7, A);
  await over(c7);
  await settle();
  c7.send = send7;
  const tail7 = owedSum(c7);
  ok(left7 && agains() === 1 && released.length === 1 && c7.balance() === 4160 - A - tail7 && till.toasts.indexOf(LINE('₿' + tail7)) >= 0 && !question(),
     '7  the card left part way: the same sheet asked for it again, the rest of its own change went on, then the line', JSON.stringify({ sheet: R.sheet, toasts: till.toasts }));
  }
  /* ---- 9: a dollar card: cents ----------------------------------------------------------------------------------------------- */
  if (want(9)) {
    const W9 = till.fcW(), owed0 = W9.cardOwed;
    W9.cardOwed = () => owed0.call(W9).concat([{ card: 'usd-card', forHash: 'tx-9', kind: 'change', unit: 'usd', amount: 37, sats: 0 }]);
    till.toasts.length = 0;
    till.fcChangeTail(1200, 'usd', 'usd-card', 'tx-9');
    await settle();
    ok(!card(till) && !pad(till) && till.toasts.indexOf(LINE('$ 0.37')) >= 0, '9  a dollar card: the line in dollars and cents, nothing asked', JSON.stringify(till.toasts));
    W9.cardOwed = owed0;
  }
  /* ---- 11: at a till in point-of-sale mode ----------------------------------------------------------------------------------- */
  if (want(11)) {
    const c11 = await aCard(5000);
    await pay(c11, B);
    await over(c11);
    await settle();
    ok(!card(till) && released.length === 1 && lostLook === 0 && again === 0 && !till.cardFlowBusy() && till.toasts.length === 1,
       '11 at a till: PAID up, the line at once, nothing up over the next sale', JSON.stringify({ released, toasts: till.toasts }));
  }
  /* ---- 12: the same card pays again: this payment's change all back ----------------------------------------------------------- */
  if (want(12)) {
    const c12 = await aCard(5000);
    await pay(c12, A);
    await over(c12);
    await settle();
    const first12 = owedSum(c12);
    await pay(c12, 50);
    await until('the second payment over', () => released.length >= 1 && !(till._fcTaps > 0), 20000);
    await new Promise((res) => setTimeout(res, 300));
    await settle();
    ok(!question() && released.length === 1 && till.toasts.length === 0,
       '12 a second payment whose change is all back: no line for it (the older tail is not this payment’s)', JSON.stringify({ toasts: till.toasts, released }));
    ok(first12 > 0 && owedSum(c12) === first12, '12 and the older payment’s tail keeps its own row', JSON.stringify({ first12, now: owedSum(c12) }));
  }
  /* ---- 13: a card of both balances: this payment's rows alone, in its unit ------------------------------------------------------ */
  if (want(13)) {
    const W13 = till.fcW(), owed0 = W13.cardOwed;
    const rows13 = [
      { card: 'two-card', forHash: 'tx-13', kind: 'change', unit: 'sat', amount: 156, sats: 156 },
      { card: 'two-card', forHash: 'tx-old', kind: 'change', unit: 'sat', amount: 90, sats: 90 },
      { card: 'two-card', forHash: 'tx-old2', kind: 'change', unit: 'usd', amount: 40, sats: 0 },
      { card: 'two-card', forHash: 'tx-13u', kind: 'change', unit: 'usd', amount: 37, sats: 0 },
    ];
    W13.cardOwed = () => owed0.call(W13).concat(rows13);
    till.toasts.length = 0;
    till.fcChangeTail(14, 'sat', 'two-card', 'tx-13');
    till.fcChangeTail(1200, 'usd', 'two-card', 'tx-13u');
    await settle();
    ok(JSON.stringify(till.toasts) === JSON.stringify([LINE('₿156'), LINE('$ 0.37')]),
       '13 both balances: each payment’s own tail alone, in its own unit (never the older ₿90, never sats added to cents)', JSON.stringify(till.toasts));
    W13.cardOwed = owed0;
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
        till.toasts.length = 0;
        await until('the line', () => till.toasts.length > 0, 5000);
        await settle();
        ok(!question() && till.toasts.indexOf(LINE('₿156')) >= 0 && waiting16 === 0 && l16.agains === 1,
           '16 a holder’s withdrawal whose same sheet left a tail: the line, not TAP TO RECEIVE', JSON.stringify({ up: card(till) && up().all, toasts: till.toasts, waiting16, agains: l16.agains }));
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
        ok(!question() && till.toasts.indexOf(LINE('₿156')) >= 0 && waiting17 === 0,
           '17 paid, with no PIN and a tail: the line, not TAP TO RECEIVE for the whole change', JSON.stringify({ up: card(till) && up().all, toasts: till.toasts, waiting17 }));
        ok(w17.holds.some((h) => h[0] === 'tx-17' && h[1] > 0) && w17.holds.some((h) => h[0] === 'tx-17' && h[1] === 0),
           '17 its drop-off held until the payment was made, and let go with the line', JSON.stringify(w17.holds));
      }));
    till.setState({ screen: screen17 });
    till._fcTailHash = '';
    await settle();
  }
  /* ---- 18: the line lets go its own payment alone --------------------------------------------------------------------------- */
  if (want(18)) {
    const stub18 = till.releaseHeldConfirm;
    delete till.releaseHeldConfirm;
    const announced = [];
    const W18 = till.fcW(), owed0 = W18.cardOwed;
    W18.cardOwed = () => owed0.call(W18).concat([{ card: 'k18', forHash: 'tx-18', kind: 'change', unit: 'sat', amount: 30, sats: 30 }]);
    await stubbed({ announcePayment: (ev) => { announced.push(ev); } }, async () => {
      // another card payment begun meanwhile: its PAID held, its drop-off held
      till.fcHoldConfirm('tx-other-18');
      till._heldConfirm = { hash: 'tx-other-18', amount: 1 };
      till.fcChangeTail(40, 'sat', 'k18', 'tx-18');
      await settle();
      ok(announced.length === 0 && !!till._heldConfirm && till._heldConfirm.hash === 'tx-other-18' && till._holdConfirmFor === 'tx-other-18',
         '18 the line for one payment: the other payment’s PAID is still held for it, not raised', JSON.stringify({ announced: announced.length, held: till._heldConfirm, for: till._holdConfirmFor }));
      ok(R.W.cardHandOffHold('tx-other-18', 0) === true, '18 and its drop-off hold is still on');
      till._heldConfirm = null;
      till.fcDropConfirm();
    });
    W18.cardOwed = owed0;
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
    ok(till.toasts.indexOf(HERE('₿156')) >= 0, '19 drop-offs off: the line says "here"', JSON.stringify(till.toasts));
    W19.cardHandOff(true);
    W19.cardOwed = owed0;
  }
  /* ---- 20–21: a change tap that says pin-needed, with no payment known and with one (delta review D1) ----------------------- */
  if (want(20) || want(21)) {
    const c20 = await aCard(5000);
    await pay(c20, A);
    await over(c20);
    await settle();
    const tail20 = owedSum(c20);
    // (the hold run out or let go: no payment known to this phone any more)
    till._fcTailHash = '';
    till.toasts.length = 0;
    till.fcPinTail({ card: { key: c20.key } }, { receive: true }, 7, 'sat');
    await settle();
    ok(tail20 > 0 && !question() && till.toasts.indexOf(LINE('₿' + tail20)) >= 0,
       '20 no payment known, the card says its PIN is wanted: the line, with all that is owed to it', JSON.stringify({ tail20, toasts: till.toasts }));
    const W21 = till.fcW(), owed0 = W21.cardOwed;
    W21.cardOwed = () => owed0.call(W21).concat([{ card: c20.key, forHash: 'tx-21', kind: 'change', unit: 'sat', amount: 30, sats: 30 }]);
    till.toasts.length = 0;
    till.fcPinTail({ card: { key: c20.key } }, { receive: true, forHash: 'tx-21' }, 7, 'sat');
    await settle();
    ok(till.toasts.indexOf(LINE('₿30')) >= 0, '21 with the payment named: its own ₿30 alone', JSON.stringify(till.toasts));
    W21.cardOwed = owed0;
    ok(owedSum(c20) === tail20, '21 and the older tail is untouched, still owed to the card');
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
    /* (the withdrawal's sheet lets the card go before its change is made, so its change is TAP TO RECEIVE; no PIN is asked for change
     * pieces since 2026-11-27: its own change goes on with none, and the tail is dropped off) */
    ok(tail10 > 0 && sheet10.filter((x) => /^begin:/.test(x)).length === 1 && !sheet10.some((x) => /^again:/.test(x)) && /^TAP TO RECEIVE \| .*No PIN is needed\./.test(k.all),
       '10 a no-PIN withdrawal with change: one sheet, then TAP TO RECEIVE, which needs no PIN', JSON.stringify({ tail10, sheet10, up: k.all }));
    const s1 = H.sheet.length;
    a.toasts.length = 0;
    k.press('TAP CARD');
    await until('the change tap over', () => !(a._fcTaps > 0) && a.toasts.length > 0, 20000);
    await settle();
    const left10 = owed10().reduce((n, r) => n + (Number(r.amount) || Number(r.sats) || 0), 0);
    ok(!pad(a) && H.sheet.slice(s1).filter((x) => /^begin:/.test(x)).length === 1 && left10 > 0 && owed10().every((r) => !r.own)
       && a.toasts.indexOf(LINE('₿' + left10)) >= 0,
       '10 its tap asks no PIN: the card’s own change on, the tail left for the card’s next tap with its PIN, and said', JSON.stringify({ left10, toasts: a.toasts, sheet: H.sheet.slice(s1) }));
  }
  clearInterval(watch);
  console.log(failed ? '\n' + failed + ' FAILED' : '\nflashcard-change-tail: all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('THREW', e); process.exit(1); });
