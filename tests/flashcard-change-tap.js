'use strict';
/* flashcard-change-tap.js — the tap after a payment writes the change with no
 * PIN.
 *
 *     node tests/flashcard-change-tap.js
 *
 * A till lets the card go as soon as it has signed, and the change is written at
 * a second tap. The card made its change for itself (SPEND_ALL_CHANGE) and keeps
 * the opening owed (GET_INFO byte 29) until LOAD_CHANGE brings the piece back,
 * which any reader sends with no PIN. This pins:
 *
 *   a payment with change leaves the change owed, and the card holding the opening;
 *   the next tap writes the card's own change with no PIN sent, and the opening is let go; the few sats the phone made beside it
 *     (the tail, loaded as a plain piece, which a 2.3 card takes only under the PIN) stay owed to the next tap that has the PIN;
 *   a tap after that with no PIN is refused before anything is sent, with the
 *     card as it was;
 *   a tap that only reads the card (its holder's phone) leaves the opening owed,
 *     so the till still writes the change with no PIN;
 *   change owed opens nothing: a load or a payment in that tap still needs the PIN;
 *   an exact payment owes no change;
 *   a till given the PIN writes the change too.
 */
const { funded, newCard, why, OTHER_WORDS } = require('./flashcard-kit');

/* Money onto a card cut in the powers of two the amount is made of, as the kit's `binaryLoad`, with the made-up drawer given in the
 * card's own unit too (`units`), where the page now reads what a card holds; written under the PIN. */
async function binaryLoad(ctx, card, sats, o) {
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  const u = seen.record.unit === 'usd' ? 'usd' : 'sat';
  const units = Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) });
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, { pin: o.pin });
}

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const bal = (c) => c.W.balanceSats();
const pinSent = (card) => card.sent.some((a) => /^b040/.test(a));
// the card's own change owed: an opening it keeps until LOAD_CHANGE brings the piece back
// a write that was refused, as what it was refused with, so that the checks after it still run
const tried = (p) => p.catch((e) => ({ refused: (e && e.card) || (e && e.message) || String(e) }));
const owes = (card) => card.state.openings.some((x) => x.state === 'pending');

(async () => {
  const H = await funded({}, 12000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);

  /* ---- 1: a payment with change, and the change written with no PIN ------------------ */
  // (eight again on purpose: the keeper set six on 2026-11-27 00:05 and changed it back to eight at about 12:35, CARD_CHANGE_PIECES)
  /* (2026-11-26: the card makes up to eight pieces of its change, so the price is 1 and the change 1,023, ten pieces: the card's eight,
   * 1,020, and a tail of 3 the phone makes. The 200 of before left 824, five pieces, which the card now makes all of.) */
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234' });
  await binaryLoad(H, card, 1024, { pin: '1234' });   // one piece: a payment of 1 needs change
  card.tap();
  const paid = await R.W.cardPay(card, { sats: 1, pin: '1234' });
  ok(paid.sats === 1 && paid.change && paid.change.sats === 1023 && paid.change.written === false && (await bal(R)) === 1,
     'a card of one piece pays 1: the receiver is paid, and 1023 of change waits for the card', JSON.stringify(paid.change));
  // (two rows: what the card makes itself, and what this phone made beside it)
  ok(R.W.cardOwed().every((r) => r.kind === 'change') && R.W.cardOwed().reduce((a, r) => a + r.sats, 0) === 1023, 'owed to it, as change',
     JSON.stringify(R.W.cardOwed().map((r) => [r.kind, r.sats])));
  ok(owes(card), 'the card keeps the opening of its change, owed');

  card.tap();
  card.sent.length = 0;
  /* A 2.3 card loads its own change (1020 of the 1023: the openings it made itself, LOAD_CHANGE) with no PIN, and takes the 3 sats the
   * phone made beside it (a plain piece, LOAD_PROOF) only under the PIN: the card refuses it (6982) and the tail stays owed
   * (bc82360d, app-b-REPORT "the change tail needs the PIN on 2.3"). The tap says so (`pin-needed`) and nothing is lost. */
  const wrote = await tried(R.W.cardWrite(card, { change: true }));
  ok(wrote.sats === 1020 && wrote.left === 1 && wrote.why === 'pin-needed' && card.balance() === 1020
     && R.W.cardOwed().length === 1 && R.W.cardOwed()[0].sats === 3,
     'the next tap writes the card\u2019s own change with no PIN, and the phone\u2019s 3 sat tail stays owed', JSON.stringify({ sats: wrote.sats, left: wrote.left, why: wrote.why, card: card.balance(), owed: R.W.cardOwed().map((r) => r.sats) }));
  ok(!pinSent(card), 'and no PIN was sent to the card', card.sent.map((a) => a.slice(0, 6)).join(' '));
  ok(!owes(card), 'the opening is let go');
  // LOAD_CHANGE is INS 27; CLEAR_SPENT (31) wants the PIN and is not sent without it; the tail's LOAD_PROOF (30) is tried once and refused
  ok(card.sent.some((a) => /^b027/.test(a)) && !card.sent.some((a) => /^b031/.test(a)) && card.sent.filter((a) => /^b030/.test(a)).length <= 1,
     'it went on by LOAD_CHANGE, with no clearing that wants the PIN, and the tail\u2019s load tried once at most', card.sent.map((a) => a.slice(0, 6)).join(' '));

  /* ---- 2: a tap after that, with no PIN, is refused before anything is sent --------- */
  card.tap();
  card.sent.length = 0;
  const again = await why(R.W.cardWrite(card, { change: true }));
  ok(again === 'pin-needed', 'a tap with no PIN after the change tap is refused: pin-needed', again);
  ok(!card.sent.some((a) => /^b030|^b031/.test(a)), 'and nothing was sent to the card but a read', card.sent.map((a) => a.slice(0, 6)).join(' '));
  ok(card.balance() === 1020 && !owes(card), 'the card is as it was');
  // the tail is not lost: the tap with the PIN puts it on
  card.tap();
  const tail = await tried(R.W.cardWrite(card, { pin: '1234' }));
  ok(card.balance() === 1023 && R.W.cardOwed().filter((r) => r.card === card.key).length === 0, 'and the next tap with the PIN puts the 3 sat tail on', JSON.stringify({ card: card.balance(), tail: tail.refused || tail.sats }));

  /* ---- 3: a read between the payment and the change tap leaves the change owed ------- */
  const c2 = newCard(H);
  await H.W.cardSetUp(c2, { pin: '1234' });
  await binaryLoad(H, c2, 1024, { pin: '1234' });
  c2.tap();
  const paid2 = await R.W.cardPay(c2, { sats: 300, pin: '1234' });
  ok(paid2.sats === 300 && paid2.change && paid2.change.sats === 724 && !paid2.change.written, 'another card pays 300 from one piece, 724 of change owed');
  c2.tap();
  await H.W.cardLook(c2);   // the holder looks at it on their own phone, between the payment and the change tap
  ok(owes(c2), 'a tap that only reads the card leaves the change owed');
  c2.tap();
  const wrote2 = await tried(R.W.cardWrite(c2, { change: true }));
  const tail2 = R.W.cardOwed().filter((r) => r.card === c2.key);
  ok(wrote2.sats > 0 && wrote2.left === (tail2.length ? 1 : 0) && c2.balance() === wrote2.sats && c2.balance() + tail2.reduce((a, r) => a + r.sats, 0) === 724,
     'so the card\u2019s own change still goes on with no PIN, after the glance, and what the phone made beside it is the only thing still owed',
     JSON.stringify({ sats: wrote2.sats, left: wrote2.left, card: c2.balance(), owed: tail2.map((r) => r.sats) }));
  ok(!owes(c2), 'and the card owes no opening after it');
  c2.tap();
  const noMore = await why(R.W.cardWrite(c2, { change: true }));
  ok(noMore === 'pin-needed', 'a tap after the change is on loads nothing with no PIN', noMore);

  /* ---- 4: an exact payment owes no change ------------------------------------------- */
  {
    const c3 = newCard(H);
    await H.W.cardSetUp(c3, { pin: '1234' });
    await binaryLoad(H, c3, 512 + 2 + 1, { pin: '1234' });
    c3.tap();
    await R.W.cardPay(c3, { sats: 512, pin: '1234' });   // exact: 512, which leaves a 2 and a 1
    ok(!owes(c3) && c3.balance() === 3, 'an exact payment leaves no change owed', String(c3.balance()));
    c3.tap();
    await c3.send('00a40400' + '0b' + 'f043415348554341524401' + '00');
    const info = await c3.send('b001040039');
    ok(info.slice(58, 60) === '00', 'GET_INFO says no change is owed (byte 29)', info);
  }

  /* ---- 5: change owed opens nothing ---------------------------------------------------- */
  {
    const c4 = newCard(H);
    await H.W.cardSetUp(c4, { pin: '1234' });
    await binaryLoad(H, c4, 512 + 2 + 1, { pin: '1234' });
    c4.tap();
    const p4 = await R.W.cardPay(c4, { sats: 300, pin: '1234' });   // no exact set for 300: the 512 pays, with change
    ok(p4.change && p4.change.sats === 212 && c4.balance() === 3 && owes(c4), 'a card pays 300 from its 512, and 212 of change is owed', JSON.stringify(p4.change));
    c4.tap();
    await c4.send('00a40400' + '0b' + 'f043415348554341524401' + '00');
    const info = await c4.send('b001040039');
    ok(info.slice(58, 60) === '01', 'GET_INFO says change is owed (byte 29)', info);
    const piece = '00'.repeat(8) + '00000001' + 'ab'.repeat(32) + '02' + '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798' + '00000000';
    const load = await c4.send('b0300000' + '51' + piece);
    ok(load === '6982', 'but a load in that tap still needs the PIN', load);
    const two = c4.state.slots.findIndex((x) => x.status === 1);
    const begin = await c4.send('b022020001' + ('0' + two.toString(16)).slice(-2) + '04');
    const sign = begin.slice(-4) === '9000' ? await c4.send('b024000040') : begin;
    ok(sign === '6a94', 'and so does a payment: with no PIN and no allowance it is refused', begin + ' ' + sign);
    const limit = await c4.send('b03300000c' + '00000000' + '00000064' + '00000000');
    ok(limit === '6982' || limit === '6a91', 'and so does anything else the PIN opens', limit);
    const info2 = await c4.send('b001040039');
    ok(info2.slice(58, 60) === '01', 'the refusals left the change owed', info2);
    ok(c4.balance() === 3, 'nothing was spent');
  }

  /* ---- 6: a till given the PIN writes the change too ---------------------------------- */
  {
    const c5 = newCard(H);
    await H.W.cardSetUp(c5, { pin: '1234' });
    await binaryLoad(H, c5, 1024, { pin: '1234' });
    c5.tap();
    const p = await R.W.cardPay(c5, { sats: 100, pin: '1234' });
    ok(p.change && p.change.sats === 924 && owes(c5), 'a card pays 100 with change owed');
    c5.tap();
    const w = await tried(R.W.cardWrite(c5, { pin: '1234' }));
    ok(w.sats === 924 && c5.balance() === 924 && !owes(c5), 'and the PIN writes the change', JSON.stringify({ w, card: c5.balance() }));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('THREW', e); process.exit(1); });
