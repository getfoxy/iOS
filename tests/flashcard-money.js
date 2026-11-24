'use strict';
/* flashcard-money.js — money onto a card, off it, and change back to it.
 *
 *     node tests/flashcard-money.js
 *
 * A holder's phone, a receiver's phone and a card between them, at one mint
 * (the harness's, which signs and refuses as a mint does). The card is the
 * model. As every suite that drives the real wallet does, this one ends by
 * asking whether each phone's entries account for what it holds
 * (tests/harness.js, the books).
 */
const { funded, newCard, binaryLoad, why, history, settle, tipIs, mineHeader, renewTaps, CHEAP, MINT, OTHER_WORDS, CLAIMS, waitAskings } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const bal = (c) => c.W.balanceSats();
const amounts = (card) => card.state.slots.filter((x) => x.status === 1).map((x) => parseInt(x.data.substr(16, 8), 16)).sort((a, b) => b - a);
const row = (c, hash) => history(c).filter((e) => e.hash === hash)[0] || {};

async function world(feePpk, cardOpts) {
  const H = await funded({ feePpk }, 6000);
  const R = await funded({ feePpk, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H, undefined, cardOpts);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  return { H, R, card };
}

let L0 = null;
(async () => {
  /* ---- 1: onto the card -------------------------------------------------- */
  const { H, R, card } = await world(0);
  L0 = H.W;
  const before = await bal(H);
  const added = await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  ok(added.sats === 2000 && added.left === 0 && added.card.balance === 2000 && card.balance() === 2000,
     '2,000 sats are put on a card', JSON.stringify({ sats: added.sats, card: card.balance() }));
  ok((await bal(H)) === before - 2000, 'and are out of the phone', (await bal(H)) + ' of ' + before);
  ok(amounts(card).join('+') === '512+256+256+128+128+128+64+64+64+64+32+32+32+32+32+16+16+16+16+16+16+8+8+8+8+8+4+4+4+4+4+4+2+2+2+2+2+1+1+1+1+1+1',
     'cut as a first load: the small sizes stocked (five or six of each up to 64) and the rest in powers of two, 43 pieces', amounts(card).join('+'));
  const loadRow = history(H).filter((e) => e.dir === 'out')[0] || {};
  ok(loadRow.sats === 2000 && loadRow.memo === 'to card' && loadRow.card === card.key, 'with one entry, to the card', JSON.stringify({ sats: loadRow.sats, memo: loadRow.memo }));
  ok(H.W.cardOwed().length === 0, 'and nothing left owed to it');
  {
    const month = Math.floor(Date.now() / 1000) + 14 * 24 * 3600;
    const dates = added.card.pieces.map((x) => x.date);
    ok(dates.every((d) => Math.abs(d - month) < 600), 'each piece can be taken back by this phone fourteen days from now', String(dates[0]));
    const known = (H.W.cardsKnown()[card.key] || {}).pieces || {};
    // (the write's answer is the card read the short way, with no nonces: what it put there is what the card holds)
    const onCard = card.state.slots.filter((x) => x.status === 1).map((x) => ({ nonce: x.data.substr(24, 64), amount: parseInt(x.data.substr(16, 8), 16) }));
    ok(Object.keys(known).length === 43 && onCard.length === 43 && onCard.every((x) => known[x.nonce] && known[x.nonce].amount === x.amount),
       'and the phone has written down what it put there', String(Object.keys(known).length));
  }

  /* ---- 4: paying a receiver, with change ---------------------------------- */
  {
    /* A card cut in the powers of two of 2,000 and no more, so that 1,000 has no exact set and needs change. The set that
     * overpays least is the 1024 alone, and its 24 of change is two powers of two, 16 and 8: few enough for the card to make
     * itself in the payment's own swap (four at the most), so that is the set taken (`cardPickAll`). */
    const H4 = await funded({ sharedMint: H.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above' }, 4500);
    // (words of its own: two phones of one seed at one mint make the same outputs)
    const R4 = await funded({ sharedMint: H.mint, words: 'scheme spot photo card baby mountain device kick cradle pact join borrow' }, 0);
    const c4 = newCard(H4);
    await H4.W.cardSetUp(c4, { pin: '1234', recoverable: true });
    await binaryLoad(H4, c4, 2000, { pin: '1234' });
    ok(amounts(c4).join('+') === '1024+512+256+128+64+16', 'a card with no exact set for 1,000: 1024, 512, 256, 128, 64 and 16', amounts(c4).join('+'));
    c4.tap();
    const steps = [];
    const paid = await R4.W.cardPay(c4, { sats: 1000, pin: '1234', on: (s) => steps.push(s) });
    ok(paid.sats === 1000 && (await bal(R4)) === 1000, 'a card pays a receiver 1,000 sats', String(await bal(R4)));
    ok(steps.join(' ') === 'reading signing checking done', 'the screen is told each step: the card is let go once it has signed, and the mint is asked after; the card made its change itself, so none is made here', steps.join(' '));
    ok(paid.change && paid.change.sats === 24 && paid.change.written === false && c4.balance() === 1000 - 24 && c4.sent.filter((a) => /^b026/.test(a)).length === 2,
       'it pays with the 1024, and the 24 sats over are change the card makes itself, 16 and 8, and wait for the card’s next tap: it has been let go', JSON.stringify(paid.change) + ', card ' + c4.balance());
    ok(R4.W.cardOwed().length === 1 && R4.W.cardOwed()[0].kind === 'change' && R4.W.cardOwed()[0].sats === 24 && R4.W.cardTaken().length === 0,
       'the receiver holds nothing of the card’s but that change, owed to it');
    const payRow = row(R4, paid.hash);
    ok(payRow.dir === 'in' && payRow.sats === 1000 && payRow.memo === 'card' && payRow.changeSats === 24 && payRow.changeState === 'not handed',
       'the receiver has one entry: 1,000 from a card, its change not yet handed over', JSON.stringify({ sats: payRow.sats, memo: payRow.memo, c: payRow.changeSats, state: payRow.changeState }));
    c4.tap();
    const given = await R4.W.cardWrite(c4, { pin: '1234' }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(given.left === 0 && c4.balance() === 1000 && R4.W.cardOwed().length === 0 && row(R4, paid.hash).changeState === 'given back',
       'the next tap writes it, and the entry says given back', JSON.stringify({ card: c4.balance(), refused: given.refused }));
    // the card's own change is the powers of two it is made of: the card was left 512, 256, 128, 64 and 16, and the 24 comes as 16 and 8
    ok(amounts(c4).join('+') === '512+256+128+64+16+16+8', 'and it comes as the card made it, 16 and 8', amounts(c4).join('+'));
    ok(R4.W.cardTaken().length === 0 && R4.W.cardOwed().length === 0, 'and the receiver holds nothing of the card’s');

    // the card held to the phone for all of it (a renewal, a move): the change is written back in the same tap
    const c4b = newCard(H4);
    await H4.W.cardSetUp(c4b, { pin: '1234', recoverable: true });
    await binaryLoad(H4, c4b, 2000, { pin: '1234' });
    c4b.tap();
    const rb = await bal(R4);
    const held = await R4.W.cardPay(c4b, { sats: 1000, pin: '1234', hold: true, on: (s) => steps.push(s) });
    ok(held.change && held.change.sats === 24 && held.change.written === true && c4b.balance() === 1000 && (await bal(R4)) === rb + 1000,
       'with the card held (`hold`) the change is written back in the same tap, as it always was', JSON.stringify(held.change));
  }

  /* ---- 2: the mint first, the card after; a wrong PIN between -------------- */
  card.tap();
  const onCardBefore = card.balance(), piecesBefore = amounts(card).length, hBefore23 = await bal(H);
  const seen = await H.W.cardLook(card);
  const prep = await H.W.cardPrepare(seen, 300);
  ok(prep.sats === 300 && H.W.cardOwed().length === 1 && H.W.cardOwed()[0].kind === 'load' && card.balance() === onCardBefore,
     'pieces made for a card wait for it, and are not on it yet', JSON.stringify(H.W.cardOwed().map((r) => r.sats)));
  ok((await bal(H)) === before - 2300, 'they have left the phone’s balance already');
  card.tap();
  ok((await why(H.W.cardWrite(card, { pin: '9999' }))) === 'wrong-pin' && H.W.cardOwed().length === 1 && card.balance() === onCardBefore,
     'a wrong PIN writes nothing, and they go on waiting');
  card.tap();
  const wrote = await H.W.cardWrite(card, { pin: '1234' });
  ok(wrote.sats === 300 && wrote.left === 0 && card.balance() === onCardBefore + 300 && H.W.cardOwed().length === 0, 'the right PIN puts them on the card', String(card.balance()));

  /* ---- 2b: the room, asked before anything is made ------------------------- */
  {
    /* ADD FUNDS asks the keypad's amount of the wallet before the tap
     * (`cardLoadFits`), and the answer is the load's own: the cut it makes and
     * the check it refuses on (`cardLoadCut`), in the words it refuses in. A card
     * with fewer than five free places has no room for any load, a piece and the
     * four places a write keeps back. */
    card.tap();
    const look = await H.W.cardLook(card);
    const crowded = (free) => Object.assign({}, look, { info: Object.assign({}, look.info, { empty: free, spent: 0 }) });
    const FULL = 'The card has no room for that. Take some money off it first.';
    const roomy = H.W.cardLoadFits(look, 300);
    ok(!!roomy && roomy.ok === true && roomy.why === '' && roomy.sats >= 300 && roomy.rounded === roomy.sats - 300 && roomy.room === look.info.empty + look.info.spent,
       'a card with its places free says a load fits, and what the load comes to', JSON.stringify(roomy));
    for (const free of [0, 2, 4]) {
      const none = H.W.cardLoadFits(crowded(free), 300);
      const refused = await H.W.cardPrepare(crowded(free), 300).then(() => null, (e) => e);
      ok(!!none && none.ok === false && none.why === FULL && none.room === free && !!refused && refused.card === 'full' && refused.message === FULL && H.W.cardOwed().length === 0,
         free + ' free places: the keypad’s answer is the load’s own refusal, in its own words, and nothing was made', JSON.stringify(none) + ' | ' + (refused && refused.message));
    }
    const five = H.W.cardLoadFits(crowded(5), 300);
    ok(!!five && five.ok === true && five.sats === 512 && five.rounded === 212,
       'five free places hold one piece: the load is rounded up to it, and the answer says by how much', JSON.stringify(five));
    ok(H.W.cardLoadFits(null, 300) === null && H.W.cardLoadFits(look, 0) === null && H.W.cardLoadFits(Object.assign({}, look, { info: Object.assign({}, look.info, { setUp: false }) }), 300) === null,
       'no card, no amount, or a card not set up is no answer');
    ok(H.W.cardOwed().length === 0 && card.balance() === onCardBefore + 300, 'asking made nothing and wrote nothing', String(card.balance()));
  }

  /* ---- 3: the card taken away mid-write ----------------------------------- */
  card.tap();
  card.leaveBefore('30', 2);       // the second piece is not written
  const cut = await H.W.cardAdd(card, { sats: 48, pin: '1234' }).then((r) => r, (e) => ({ why: e.card || e.message }));
  ok(cut.why === 'gone' && H.W.cardOwed().length === 1 && card.balance() > onCardBefore + 300 && card.balance() < onCardBefore + 348,
     'a card taken away between two pieces holds the first, and the phone still owes it the rest', JSON.stringify({ why: cut.why, card: card.balance() }));
  const heldFirst = card.balance();
  // (the rest, in doubt, is asked of the mint with the card gone, never while it is held: the next tap writes it, the keeper's rule)
  await settle();
  card.tap();
  card.sent.length = 0;
  const fin = await H.W.cardWrite(card, { pin: '1234' });
  const finLoads = card.sent.filter((a) => /^b030/.test(a)).length;
  ok(fin.left === 0 && card.balance() === onCardBefore + 348 && H.W.cardOwed().length === 0, 'the next tap writes what was left', String(card.balance()));
  // (a top-up cuts the small sizes first, so how many pieces 48 is cut into is the cut's: the first piece stays, and only the rest is written)
  ok(card.balance() === onCardBefore + 348 && finLoads >= 1 && amounts(card).length - piecesBefore >= finLoads + 1 && heldFirst < card.balance(), 'and the piece already there is not written twice: the pieces on the card are the first one and those written after it', amounts(card).join('+') + ' ' + finLoads);
  ok((await bal(H)) === hBefore23 - 348, 'the phone is out exactly what it put on the card');

  /* ---- 5: exact pieces need no change -------------------------------------- */
  card.tap();
  const exact = await R.W.cardPay(card, { sats: 512, pin: '1234' });
  ok(exact.change === null && (await bal(R)) === 512 && card.balance() === 2348 - 512, 'a payment the card has the pieces for needs no change', String(card.balance()));

  /* ---- 6: refused with nothing signed -------------------------------------- */
  const spentBefore = card.state.slots.filter((x) => x.status === 2).length;
  card.tap();
  const wrongPin = await R.W.cardPay(card, { sats: 100, pin: '0000' }).then(() => null, (e) => e);
  ok(wrongPin && wrongPin.card === 'wrong-pin' && wrongPin.tries === 2, 'a wrong PIN pays nothing and says how many tries are left', wrongPin && wrongPin.message);
  card.tap();
  const tooMuch = await R.W.cardPay(card, { sats: 50000, pin: '1234' }).then(() => null, (e) => e);
  ok(tooMuch && tooMuch.card === 'not-enough' && tooMuch.balance === card.balance(), 'more than the card holds is refused, saying what it holds', tooMuch && tooMuch.message);
  card.tap();
  await H.W.cardSetLimit(card, { sats: 100 });
  card.tap();
  card.sent.length = 0;
  const over = await R.W.cardPay(card, { sats: 300, pin: '1234' }).then(() => null, (e) => e);
  // (the card has been shown no block header: its day has no start yet, and turns at none)
  ok(over && over.card === 'limit' && over.left === 100 && over.need >= 300 && over.turns === 0, 'a payment the card’s daily limit cannot cover is refused, saying how much is left today', over && over.message);
  ok(!card.sent.some((a) => /^b0(40|2[2-6]|44)/.test(a)), 'and the card was not sent its PIN, a nonce or a payment: it was told the time and read, and that is all', card.sent.map((a) => a.slice(0, 6)).join(' '));
  ok(card.state.record.limit === 100, 'its limit is as it was');
  card.tap();
  await H.W.cardSetLimit(card, { sats: 0 });
  ok(card.state.slots.filter((x) => x.status === 2).length === spentBefore && (await bal(R)) === 512 && card.state.tries === 2,
     'none of those burned a piece or moved a sat, and the wrong PIN cost the one try it was');
  {
    const away = await funded({ words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above', mint: 'https://other.test' }, 0);
    card.tap();
    const other = await away.W.cardPay(card, { sats: 10, pin: '1234' }).then(() => null, (e) => e);
    ok(other && other.card === 'other-mint' && /m\.test/.test(other.message) && /other\.test/.test(other.message),
       'a receiver at another mint refuses the card and names both mints', other && other.message);
  }

  /* ---- 7: the card is let go before its change is made -------------------- */
  {
    // a card with one piece, so any payment from it needs change
    const c7 = newCard(H);
    await H.W.cardSetUp(c7, { pin: '1234', recoverable: true });
    await binaryLoad(H, c7, 1024, { pin: '1234' });
    c7.tap();
    const rBefore = await bal(R);
    const noChange = await R.W.cardPay(c7, { sats: 200, pin: '1234' });
    ok(noChange.sats === 200 && (await bal(R)) === rBefore + 200 && noChange.change && noChange.change.sats === 824 && noChange.change.written === false,
       'a card let go after it signed has still paid', JSON.stringify(noChange.change));
    // (the card makes 816 of it itself, 512, 256, 32 and 16; the 8 left is made here after the swap)
    const owed = R.W.cardOwed();
    const owedSum = (rows) => rows.filter((r) => r.card === c7.key && r.kind === 'change').reduce((n, r) => n + r.sats, 0);
    ok(owed.length >= 1 && owed.every((r) => r.kind === 'change' && r.card === c7.key) && owedSum(owed) === 824
       && row(R, noChange.hash).changeState === 'not handed',
       'and its change is owed to it, said on the payment’s entry', JSON.stringify(owed.map((r) => [r.kind, r.sats])));
    ok(c7.balance() === 0, 'the card holds nothing until then', String(c7.balance()));
    c7.tap();
    const wrong = await why(R.W.cardWrite(c7, { pin: '0000' }));
    ok(wrong === 'wrong-pin' && owedSum(R.W.cardOwed()) === 824, 'tapped again with a wrong PIN, the change goes on waiting', wrong);
    c7.tap();
    const back = await R.W.cardWrite(c7, { pin: '1234' }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(back.left === 0 && c7.balance() === 824 && R.W.cardOwed().length === 0 && row(R, noChange.hash).changeState === 'given back',
       'tapped again with the PIN, the change is on the card and the entry says given back', JSON.stringify({ card: c7.balance(), refused: back.refused }));
    ok((await bal(R)) === rBefore + 200, 'the receiver kept exactly what it was paid');
  }

  /* ---- 8: the card leaves while it is signing ------------------------------ */
  {
    // two pieces, 1024 and 512, and a payment that needs both: one signature for the two
    const c8 = newCard(H);
    await H.W.cardSetUp(c8, { pin: '1234', recoverable: true });
    await binaryLoad(H, c8, 1536, { pin: '1234' });
    c8.tap();
    const rBefore = await bal(R);
    c8.loseSignature(1);       // the card signs, and is taken away before its answer comes
    const half = await R.W.cardPay(c8, { sats: 1535, pin: '1234' }).then(() => null, (e) => e);
    ok(half && half.card === 'interrupted' && half.resumable === true && (await bal(R)) === rBefore && R.W.cardAskedOpen() === 1 && R.W.cardOwed().filter((r) => r.card === c8.key).length === 0,
       'a card taken away as it signs has paid nothing yet: its signature is to be asked for again, and nothing waits to be written to the card', half && half.message);
    ok(c8.balance() === 0, 'the card has signed for both its pieces', String(c8.balance()));
    // the next tap, for the same payment, asks the card for the signature it gave (SPEND_ALL_AGAIN) and signs nothing new
    c8.tap();
    c8.sent.length = 0;
    const then = await R.W.cardPay(c8, { sats: 1535, pin: '1234' });
    const signedNow = c8.sent.filter((x) => /^b024/.test(x)).length, askedAgain = c8.sent.filter((x) => /^b025/.test(x)).length;
    ok(then.sats === 1535 && signedNow === 0 && askedAgain === 1 && R.W.cardAskedOpen() === 0 && !R.W.cardHeldPayment(c8.key) && R.W.cardTaken().length === 0
       && (await bal(R)) === rBefore + 1535,
       'the next tap for the same payment asks the card again for its signature, signs nothing new, and the payment is made', JSON.stringify({ signedNow, askedAgain, got: (await bal(R)) - rBefore }));
    ok(c8.balance() + R.W.cardOwed().filter((r) => r.card === c8.key).reduce((n, r) => n + r.sats, 0) === 1, 'and the card has paid it once: the sat over is its change, nothing lost', String(c8.balance()));
  }

  /* ---- 8b: a payment left part way through, and what becomes of it ----------- */
  {
    // a phone of its own to load the cards, at the same mint as the till
    const L = await funded({ sharedMint: R.mint, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' }, 12000);
    const fresh = async (sats) => { const c = newCard(L); await L.W.cardSetUp(c, { pin: '1234' }); await binaryLoad(L, c, sats, { pin: '1234' }); return c; };
    // the card signs, and is taken away before its answer comes
    const cut = async (c, sats) => { c.tap(); c.loseSignature(1); return R.W.cardPay(c, { sats, pin: '1234' }).then(() => null, (e) => e); };
    const owedOf = (c) => R.W.cardOwed().filter((r) => r.card === c.key);

    /* Another amount from the same card: the signature it gave is had again at the tap, and the payment it was for is in hand; the
     * new amount is a payment of its own, and the one in hand goes back to the card as it ends. */
    const a = await fresh(1536 + 256);              // 1024, 512 and 256: 1,535 is the 1024 and the 512
    await cut(a, 1535);
    a.tap();
    a.sent.length = 0;
    const other = await R.W.cardPay(a, { sats: 200, pin: '1234' });
    const owedA = owedOf(a);
    // (back to the card: the 1,535 it signed for, the sat over that it made into its own change then, and the 56 of this payment's change)
    ok(other.sats === 200 && a.sent.some((x) => /^b025/.test(x)) && other.letGo && other.letGo.made && !R.W.cardHeldPayment(a.key) && R.W.cardAskedOpen() === 0
       && owedA.some((r) => r.kind === 'refund' && r.sats === 1535) && owedA.some((r) => r.kind === 'change') && owedA.reduce((n, r) => n + r.sats, 0) === 1536 + 256 - 200,
       'another amount from the same card is a payment of its own, and the one left part way through goes back as it ends', JSON.stringify({ letGo: other.letGo, owed: owedA.map((r) => [r.kind, r.sats]) }));
    a.tap();
    // (what goes back are pieces, which go on under the PIN, with the card's own change)
    const putA = await R.W.cardWrite(a, { pin: '1234' }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(a.balance() === 1536 + 256 - 200 && owedOf(a).length === 0,
       'and the one tap after it puts back both its change and what the first had signed', JSON.stringify({ card: a.balance(), refused: putA.refused }));

    /* Nobody comes back for it: a payment in hand that no tap finishes is given back at the first settling after three minutes. */
    const b = await fresh(1536 + 256);
    await cut(b, 1535);
    b.tap();
    // its next tap asks for more than the card has left: the signature is had again, and the payment it was for stays in hand
    const tooMuch = await R.W.cardPay(b, { sats: 1000, pin: '1234' }).then(() => null, (e) => e);
    ok(tooMuch && tooMuch.card === 'not-enough' && R.W.cardAskedOpen() === 0 && R.W.cardHeldPayment(b.key) && R.W.cardHeldPayment(b.key).held === 1536,
       'a tap that asks for more than the card has left: its signature is had again, and the payment it was for is held', JSON.stringify({ refused: tooMuch && tooMuch.card, held: R.W.cardHeldPayment(b.key) }));
    const settledEarly = await R.W.cardSettle();
    ok(!!R.W.cardHeldPayment(b.key) && settledEarly.some((x) => x.state === 'held'), 'a fresh one is left alone by the settling', JSON.stringify(settledEarly));
    const real = R.window.Date.now.bind(R.window.Date);
    R.window.Date.now = () => real() + 4 * 60 * 1000;
    const settled = await R.W.cardSettle();
    R.window.Date.now = real;
    ok(!R.W.cardHeldPayment(b.key) && settled.some((x) => x.state === 'released' && x.made) && owedOf(b).some((r) => r.kind === 'refund' && r.sats === 1535)
       && owedOf(b).reduce((n, r) => n + r.sats, 0) === 1536,
       'one nobody came back for is given back at the first settling after three minutes: owed to the card', JSON.stringify(settled));
    b.tap();
    const putB = await R.W.cardWrite(b, { pin: '1234' }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(b.balance() === 1536 + 256 && owedOf(b).length === 0, 'and its next tap puts it back', JSON.stringify({ card: b.balance(), refused: putB.refused }));
    await settle();
  }

  /* ---- 9: a copy of the card pays nobody twice ----------------------------- */
  card.tap();
  const twin = card.copy();
  const rBefore = await bal(R);
  const first = await R.W.cardPay(card, { sats: 64, pin: '1234' });
  const again = await R.W.cardPay(twin, { sats: 64, pin: '1234' }).then(() => null, (e) => e);
  ok(first.sats === 64 && again && again.card === 'spent' && R.W.cardTaken().length === 0,
     'a copy of the card, tapped after the card, is told by the mint its money is spent', again && again.message);
  ok((await bal(R)) === rBefore + 64, 'and the receiver is paid once');

  /* ---- 10: the mint’s answer is lost ---------------------------------- */
  card.tap();
  const lostBefore = await bal(R);
  R.fate = (m) => (/\/v1\/swap$/.test(String(m.url || '')) ? (R.mint.handle(m), R.fate = null, null) : null);
  // the mint acts and its answer never arrives: the bridge says the request failed
  const realHandle = R.mint.handle.bind(R.mint);
  let dropped = false;
  R.fate = (m) => {
    if (dropped || !/\/v1\/swap$/.test(String(m.url || ''))) return null;
    dropped = true;
    realHandle(m);
    return '0\n';
  };
  const lost = await R.W.cardPay(card, { sats: 32, pin: '1234' }).then((r) => r, (e) => e);
  R.fate = null;
  await settle();
  await R.W.cardSettle();
  await settle();
  ok(dropped && (await bal(R)) === lostBefore + 32 && R.W.cardTaken().length === 0,
     'a swap whose answer never came is found again, and the receiver is paid once', JSON.stringify({ first: lost && (lost.card || lost.sats), bal: await bal(R) }));

  /* ---- 11: the holder takes it all off ------------------------------------- */
  card.tap();
  const hBefore = await bal(H), onCard = card.balance();
  const out = await H.W.cardWithdraw(card, { pin: '1234' });
  ok(out.sats === onCard && (await bal(H)) === hBefore + onCard && card.balance() === 0, 'the holder takes everything off the card', out.sats + ' of ' + onCard);
  ok(row(H, out.hash).memo === 'from card' && row(H, out.hash).sats === onCard, 'with one entry, from the card');
  card.tap();
  ok((await why(R.W.cardPay(card, { sats: 1, pin: '1234' }))) === 'not-enough', 'and an empty card pays nothing');

  /* ---- 12: a mint that charges --------------------------------------------- */
  {
    const F = await world(1000);
    const f0 = await bal(F.H);
    const a = await F.H.W.cardAdd(F.card, { sats: 2000, pin: '1234' });
    ok(a.left === 0 && F.card.balance() >= 2000, 'at a mint that charges a sat a piece, 2,000 go on the card with the sat each will cost to take off', String(F.card.balance()));
    ok(f0 - (await bal(F.H)) >= F.card.balance(), 'the phone paid for them', (f0 - (await bal(F.H))) + ' for ' + F.card.balance());
    F.card.tap();
    const held = F.card.balance();
    const p = await F.R.W.cardPay(F.card, { sats: 1000, pin: '1234' });
    // RECEIVE: its change goes back on at the next tap, with no PIN
    if (p.change && p.change.sats > 0 && !p.change.written) {
      F.card.tap();
      await F.R.W.cardWrite(F.card, { change: true }).catch(() => null);
    }
    ok(p.sats === 1000 && (await bal(F.R)) >= 1000 - 2 && (await bal(F.R)) <= 1000 + 4, 'a receiver is paid 1,000 from it, within a sat or two: more when the sats over are too few to make change of, less by what making it cost', String(await bal(F.R)));
    ok(row(F.R, p.hash).sats === (await bal(F.R)) && F.R.W.cardOwed().length === 0 && F.R.W.cardTaken().length === 0,
       'its entry says exactly what it holds, and nothing of the card\u2019s is left with it', JSON.stringify({ sats: row(F.R, p.hash).sats, holds: await bal(F.R) }));
    ok(F.card.balance() > 0 && F.card.balance() <= held - 1000 + 4 && F.card.balance() >= held - 1000 - 10, 'and the card holds the rest', F.card.balance() + ' of ' + held);
  }

  /* ---- 13: the daily limit ------------------------------------------------------- */
  {
    // a card of its own, with pieces of 1024, 512, 256, 128, 64 and 16, and a limit that is set at each step
    const L = await world(0, { floorBits: CHEAP });
    /* The card's clock is the newest block header it has been shown. Both phones keep one clock (theirs and their pages'), and a
     * tip header at its time, which they show the card as they read it: a day is moved on by moving both. */
    const clock = { ms: Date.now() };
    L.H.phone.clockMs = () => clock.ms;
    L.R.phone.clockMs = () => clock.ms;
    const phones = [L.H, L.R];
    const reals = new Map();
    const at = async (ms) => {
      clock.ms = ms;
      const header = mineHeader(Math.floor(ms / 1000));
      for (const p of phones) {
        if (!reals.has(p)) reals.set(p, p.window.Date.now.bind(p.window.Date));
        const ahead = ms - Date.now();
        p.window.Date.now = () => reals.get(p)() + ahead;
        tipIs(p, header);
        await p.W.headerRefresh({ force: true });
      }
    };
    await at(clock.ms);
    const limit = (c) => c.state.record.limit;
    const spent = (c) => c.state.spent;
    const ins = (c) => c.sent.filter((a) => a.slice(0, 2) === 'b0').map((a) => a.slice(2, 4));

    // the owner's phone adds funds under the PIN, as every load is
    const T0 = newCard(L.H);
    await L.H.W.cardSetUp(T0, { pin: '1234', recoverable: true });
    T0.tap();
    T0.sent.length = 0;
    const put = await L.H.W.cardAdd(T0, { sats: 100, pin: '1234' });
    ok(put.sats === 100 && T0.balance() === 100 && ins(T0).includes('40'), 'the owner’s phone adds 100 sats under the PIN', ins(T0).join(' '));
    // (GET_NONCE with P1 = 1 gives the key the PIN is sealed to, signed by the card)
    ok(ins(T0).indexOf('44') < ins(T0).indexOf('40') && ins(T0).indexOf('30') > ins(T0).indexOf('40'),
       'it asks for the key to seal the PIN to, gives the PIN, and loads, in that order', ins(T0).join(' '));
    T0.tap();
    const noPin = await why(L.H.W.cardAdd(T0, { sats: 50, owner: true }));
    ok(noPin === 'bad-pin' && T0.balance() === 100, 'with its proof and no PIN, it loads nothing: a load wants the PIN, and nothing is made for one without it', noPin);
    // and the card for the limit is cut the old way, so its pieces are large (1024, 512, 256, 128, 64 and 16): a day is charged what they are worth
    const loaded = await binaryLoad(L.H, L.card, 2000, { pin: '1234' });
    ok(loaded.sats === 2000 && L.card.balance() === 2000, 'a card of its own with 2,000 sats on it, in large pieces');
    L.card.tap();
    await L.H.W.cardSetLimit(L.card, { sats: 600 });
    ok(limit(L.card) === 600 && spent(L.card) === 0, 'the limit is set to 600 a day');

    // pieces as near the price as there are, and the day is charged what they are worth
    L.card.tap();
    const paid = await L.R.W.cardPay(L.card, { sats: 300, pin: '1234' });
    /* (the 20 over is change the card makes itself, 16 and 4. Cashu Card 2.3 counts a payment's pieces whole in its day, its own change
     * with them, until that change is back on the card: a reader that never brings it back cannot strand more than a day's worth) */
    ok(paid.sats === 300 && L.card.sent.filter((a) => /^b026/.test(a)).length === 2 && spent(L.card) === 320 && limit(L.card) === 600,
       'a payment of 300 is made with pieces worth 320 (256 and 64), the nearest cover there is, and the day is charged the 320 of its pieces', JSON.stringify({ spent: spent(L.card) }));
    ok(paid.change && paid.change.sats === 20 && paid.change.written === false && L.card.balance() === 2000 - 320 && spent(L.card) === 320,
       'the card has been let go, and its change waits for its next tap', JSON.stringify({ spent: spent(L.card), card: L.card.balance() }));
    L.card.tap();
    await L.R.W.cardWrite(L.card, { pin: '1234' }).catch(() => null);
    ok(L.card.balance() === 2000 - 300 && spent(L.card) === 300,
       'the change that goes back on the card gives the day back what it counted: 300 left the card', JSON.stringify({ spent: spent(L.card), card: L.card.balance() }));
    L.card.tap();
    L.card.sent.length = 0;
    const next = await L.R.W.cardPay(L.card, { sats: 400, pin: '1234' }).then(() => null, (e) => e);
    const start = L.card.state.windowStart;
    /* (a till is told the card's day only under its PIN: 2.3 says a day's count to the PIN or the grant alone, so the card's own refusal,
     * 6A8F at its first SIGN, is what stops it, with nothing signed or burned) */
    ok(next && next.card === 'limit' && start > 0, 'a second payment of 400 is more than the 300 left today, and is refused', next && next.message);
    ok(L.card.balance() === 2000 - 300 && spent(L.card) === 300, 'with nothing signed or burned', JSON.stringify({ spent: spent(L.card), card: L.card.balance() }));
    L.card.tap();
    const small = await L.R.W.cardPay(L.card, { sats: 150, pin: '1234' }).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    /* the card holds 1024, 512, 128, 16 and its change, 16 and 4: no set makes 150, and the one that overpays least is 128, 16 and 16,
     * whose 10 over the card makes itself: the day is charged the 160 of its pieces until that change is back */
    ok(small.sats === 150 && spent(L.card) === 460, 'one of 150 goes, with the set that overpays least: three pieces worth 160, one of them from the change that came back', JSON.stringify({ spent: spent(L.card), refused: small.refused }));

    // the card reads its own day for the screens (to its owner's grant: 2.3 says a day to its holder alone)
    L.card.tap();
    const day = (await L.H.W.cardLook(L.card, { mine: true })).day;
    ok(day.limited && day.limit === 600 && day.spent === 460 && day.left === 140 && day.turns === start + 86400, 'the card’s day reads as 140 left, turning a day after it began', JSON.stringify(day));

    // a till that sends the PIN again and again is held to the day by the card, and a day later it is a new day
    await at(clock.ms + 86399 * 1000);
    L.card.tap();
    const still = await L.R.W.cardPay(L.card, { sats: 300, pin: '1234' }).then(() => null, (e) => e);
    ok(still && still.card === 'limit', 'a second short of a day on, it is the same day', still && still.message);
    await at(clock.ms + 1000);
    L.card.tap();
    const turned = await L.R.W.cardPay(L.card, { sats: 300, pin: '1234' }).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(turned.sats === 300 && L.card.state.windowStart === Math.floor(clock.ms / 1000) && spent(L.card) >= 300 && spent(L.card) <= 600,
       'at 86,400 seconds it is a new day: the same payment goes, a new day begins, and only this payment is in it', JSON.stringify({ start: L.card.state.windowStart, spent: spent(L.card), refused: turned.refused }));

    // a phone that does not hold the words is a till like any other: it cannot take what is past the day
    L.card.tap();
    const O = await funded({ sharedMint: L.H.mint, words: OTHER_WORDS }, 500);
    O.phone.clockMs = () => clock.ms;
    phones.push(O);
    await at(clock.ms);
    const tries = L.card.state.tries;
    L.card.sent.length = 0;
    const cantTake = await O.W.cardWithdraw(L.card, { pin: '1234' }).then(() => null, (e) => e);
    ok(cantTake && cantTake.card === 'limit' && L.card.state.tries === tries && !ins(L.card).includes('40') && !ins(L.card).includes('24'),
       'a phone that does not hold the words cannot empty a card past its day: it is refused before the PIN is sent or anything is signed', cantTake && cantTake.message);
    ok(limit(L.card) === 600 && L.card.balance() > 0, 'and the card’s limit is as it was');

    // the owner's phone takes everything off, lifting the limit with its proof and putting it back, in one tap
    const onIt = L.card.balance(), hNow = await bal(L.H);
    L.card.tap();
    L.card.sent.length = 0;
    const all = await L.H.W.cardWithdraw(L.card, { pin: '1234' });
    ok(all.sats === onIt && L.card.balance() === 0 && (await bal(L.H)) === hNow + onIt,
       'the owner’s phone empties the card whatever the day has used', JSON.stringify({ got: all.sats, onIt }));
    const seq = ins(L.card);
    const lifted = seq.indexOf('34');
    ok(lifted > seq.indexOf('40') && lifted < seq.indexOf('22') && seq.lastIndexOf('34') > seq.lastIndexOf('24') && seq.filter((i) => i === '34').length === 2,
       'by lifting the limit after the PIN and before the payment begins, and putting it back after its signature', seq.join(' '));
    ok(limit(L.card) === 600, 'the limit is what it was', String(limit(L.card)));
    ok(!JSON.parse(L.H.storage.getItem('foxy.flashcard.lifted') || '{}')[L.card.key], 'and nothing is left written down as lifted');

    // the same, with the spending failing part way, with the card still there
    L.card.tap();
    await L.H.W.cardAdd(L.card, { sats: 300, pin: '1234' });
    L.card.tap();
    let nth = 0;
    // the signature comes back as one that is not the card's: the card is still there, and the limit is up
    const flaky = { send: (a) => L.card.send(a).then((r) => (a.slice(0, 4) === 'b024' && ++nth === 1 ? '00'.repeat(64) + '9000' : r)) };
    const broke = await L.H.W.cardWithdraw(flaky, { pin: '1234' }).then(() => null, (e) => e);
    // (a card held to the claim rules, CLAIMS: the signature that does not hold is asked for again by its digest at once, and the withdrawal is made)
    ok((CLAIMS ? broke === null : !!broke) && nth >= 1 && limit(L.card) === 600, (CLAIMS ? 'a withdrawal whose signature came back bent is had by its digest at once' : 'a withdrawal that fails after the limit was lifted') + ' and puts the limit back: the card is not left with none', JSON.stringify({ err: broke && broke.card, limit: limit(L.card) }));

    // and with the card taken away before it can be: the next tap of this phone puts it back
    L.card.tap();
    await L.H.W.cardAdd(L.card, { sats: 200, pin: '1234' });
    L.card.tap();
    L.card.leaveBefore('22', 1);
    const gone = await L.H.W.cardWithdraw(L.card, { pin: '1234' }).then(() => null, (e) => e);
    ok(gone && gone.card === 'gone' && limit(L.card) === 0, 'a card taken away while the limit was lifted is left with none', JSON.stringify({ err: gone && gone.card, limit: limit(L.card) }));
    ok(JSON.parse(L.H.storage.getItem('foxy.flashcard.lifted') || '{}')[L.card.key].limit === 600, 'and the phone had written down what it was');
    L.card.tap();
    const back = await L.H.W.cardLook(L.card, { mine: true });
    ok(limit(L.card) === 600 && back.restored === 600 && back.info.limit === 600 && !JSON.parse(L.H.storage.getItem('foxy.flashcard.lifted') || '{}')[L.card.key],
       'the next time this phone reads the card it puts the limit back, and forgets the note', JSON.stringify({ limit: limit(L.card) }));
    L.card.tap();
    const other = await O.W.cardLook(L.card, { mine: true });
    ok(other.restored === undefined, 'and a phone with other words puts nothing back');

    // adding funds, under the PIN: no change to the day
    const dayBefore = { start: L.card.state.windowStart, spent: spent(L.card) };
    L.card.tap();
    await L.H.W.cardAdd(L.card, { sats: 100, pin: '1234' });
    ok(limit(L.card) === 600 && spent(L.card) === dayBefore.spent && L.card.state.windowStart === dayBefore.start, 'money put on a card does not touch its day');
    L.card.tap();
    const noGrant = await O.W.cardAdd(L.card, { sats: 20, owner: true }).then(() => null, (e) => e);
    ok(noGrant && noGrant.card === 'bad-pin' && O.W.cardOwed().length === 0, 'another phone cannot add funds with no PIN: refused before anything is made for the card', noGrant && noGrant.message);
    L.card.tap();
    const withPin = await O.W.cardWrite(L.card, { pin: '1234' });
    ok(withPin.left === 0 && O.W.cardOwed().length === 0, 'but with the card’s PIN it can write it: a PIN loads, as it always did');

    // renewed, the card has the limit it had
    L.card.tap();
    await L.H.W.cardSetLimit(L.card, { sats: 77 });
    L.card.tap();
    // (two taps, M3: all of it off, then on again)
    const renewed = await renewTaps(L.H.W, L.card, { pin: '1234' });
    ok(limit(L.card) === 77 && L.card.balance() >= 120, 'a card renewed has the limit it had, though its money was signed off and back on', JSON.stringify({ left: limit(L.card), card: L.card.balance() }));
    await settle();
  }
  /* ---- 13b: the limit on one payment ----------------------------------------------------
   * A second limit, on what one payment takes off the card. It refuses nothing: a payment over it waits, the card answering
   * "not yet" to its signature ten times for the first limit's worth over and four for each after (`cardWaitSigns`). */
  {
    const P = await world(0);
    const ins = (c) => c.sent.filter((a) => a.slice(0, 2) === 'b0').map((a) => a.slice(2, 4));
    const signs = (c) => ins(c).filter((i) => i === '24').length;
    await binaryLoad(P.H, P.card, 2000, { pin: '1234' });            // 1024 512 256 128 64 16
    P.card.tap();
    const set = await P.H.W.cardSetLimit(P.card, { sats: 300, tap: true });
    ok(P.card.state.tapLimit === 300 && P.card.state.record.limit === 0 && set.tap && set.tap.known && set.tap.limited && set.tap.limit === 300 && !set.day.limited,
       'the owner’s phone sets a limit of 300 on one payment, with its proof and no PIN, and the card has no daily limit still', JSON.stringify(set.tap));

    // within it: signed at the first asking (2.3 after D205: no floor to wait out)
    P.card.tap();
    P.card.sent.length = 0;
    const paid = await P.R.W.cardPay(P.card, { sats: 64, pin: '1234' });
    ok(paid.sats === 64 && signs(P.card) === 1, '64 is within it: signed at the first asking', ins(P.card).join(' '));

    // over it: 400 is the 256, the 128 and the 16, exactly, and a limit's worth over: ten askings answered "not yet", then the signature
    P.card.tap();
    P.card.sent.length = 0;
    const over = await P.R.W.cardPay(P.card, { sats: 400, pin: '1234' }).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(over.sats === 400 && signs(P.card) === 1 + waitAskings(400, 300, 0) && P.card.balance() === 2000 - 64 - 400,
       '400 is over it: not refused, the card waits ten askings (3.1: two) and then signs', JSON.stringify({ refused: over.refused, signs: signs(P.card) }));

    // the daily limit beside it, set alone: the payment's is left as it is
    P.card.tap();
    await P.H.W.cardSetLimit(P.card, { sats: 600 });
    ok(P.card.state.record.limit === 600 && P.card.state.tapLimit === 300, 'the daily limit is set beside it, and the limit on one payment is as it was');
    P.card.tap();
    P.card.sent.length = 0;
    const dayFirst = await P.R.W.cardPay(P.card, { sats: 700, pin: '1234' }).then(() => null, (e) => e);
    ok(dayFirst && dayFirst.card === 'limit' && !ins(P.card).includes('40') && !ins(P.card).includes('24'), '700 is over the day: refused as over the day, before the PIN', dayFirst && dayFirst.card);

    // the owner's phone takes everything off: both limits are lifted for it with its proof, and both put back
    const onIt = P.card.balance(), hNow = await bal(P.H);
    P.card.tap();
    P.card.sent.length = 0;
    const all = await P.H.W.cardWithdraw(P.card, { pin: '1234' });
    const seq = ins(P.card);
    ok(all.sats === onIt && P.card.balance() === 0 && (await bal(P.H)) === hNow + onIt && seq.filter((i) => i === '34').length === 2 && signs(P.card) === 1
       && P.card.state.record.limit === 600 && P.card.state.tapLimit === 300 && !JSON.parse(P.H.storage.getItem('foxy.flashcard.lifted') || '{}')[P.card.key],
       'the owner’s phone empties the card whatever the limits, signed at the first asking: both lifted in one command and both put back in one, and nothing left written down as lifted',
       JSON.stringify({ got: all.sats, day: P.card.state.record.limit, tap: P.card.state.tapLimit, seq: seq.join(' ') }));

    // a tap that ends between the two leaves a note, and this phone's next reading of the card puts both back
    P.card.tap();
    await P.H.W.cardAdd(P.card, { sats: 300, pin: '1234' });
    P.card.tap();
    let limits = 0;
    const cut = { tap: () => P.card.tap(), send: (a) => (a.slice(0, 4) === 'b034' && ++limits === 2 ? Promise.reject(Object.assign(new Error('the card left'), { gone: true })) : P.card.send(a)) };
    await P.H.W.cardWithdraw(cut, { pin: '1234' }).then(() => null, () => null);
    const note = JSON.parse(P.H.storage.getItem('foxy.flashcard.lifted') || '{}')[P.card.key];
    ok(P.card.state.record.limit === 0 && P.card.state.tapLimit === 0 && note && note.limit === 600 && note.tap === 300,
       'a withdrawal whose card left before the limits were put back leaves both written down', JSON.stringify(note));
    P.card.tap();
    const back = await P.H.W.cardLook(P.card, { mine: true });
    ok(P.card.state.record.limit === 600 && P.card.state.tapLimit === 300 && back.tap.limit === 300 && back.day.limit === 600
       && !JSON.parse(P.H.storage.getItem('foxy.flashcard.lifted') || '{}')[P.card.key],
       'and the next reading of the card by its owner’s phone puts both back', JSON.stringify({ day: P.card.state.record.limit, tap: P.card.state.tapLimit }));

    // removed
    P.card.tap();
    const off = await P.H.W.cardSetLimit(P.card, { sats: 0, tap: true });
    ok(P.card.state.tapLimit === 0 && P.card.state.record.limit === 600 && !off.tap.limited, 'a limit of nothing on one payment removes it, and leaves the day’s');
    await settle();
  }
  /* ---- 13c: the card's own log ----------------------------------------------------------
   * Kept by the card: a tap that signs or puts pieces on writes it, with the time the phone told it. The owner's phone reads
   * it with its proof and no PIN, and says what is new since it last looked. */
  {
    const G = await world(0);
    await binaryLoad(G.H, G.card, 2000, { pin: '1234' });            // 1024 512 256 128 64 16
    const model = () => G.card.state.log;
    G.card.tap();
    const first = await G.H.W.cardLook(G.card, { mine: true });
    const l0 = (first.log && first.log.last[0]) || {};
    ok(first.log && first.log.taps === 1 && first.log.sats === 0 && first.log.last.length === 1 && l0.sats === 0 && l0.pieces === 0 && l0.loads === 6 && l0.loaded === 2000,
       'a card that has paid nothing has signed for nothing: the one tap in its log is its load, 2,000 in six pieces', JSON.stringify(first.log));

    G.card.tap();
    // (the 512: a piece the card holds, so no change, and no tap for it)
    const p1 = await G.R.W.cardPay(G.card, { sats: 512, pin: '1234' });
    G.card.tap();
    const asTill = await G.R.W.cardLook(G.card);
    ok(p1.sats === 512 && !p1.change && !asTill.log, 'a till, which is not the card’s owner, is not shown the log');
    G.card.tap();
    const second = await G.H.W.cardLook(G.card, { mine: true });
    const signed = model().sats;
    ok(signed === 512 && second.log.taps === 2 && second.log.sats === signed && second.log.last.length === 2
       && second.log.last[0].sats === signed && second.log.last[0].pieces === 1 && second.log.last[0].refused === 0 && second.log.last[0].tamper === false
       && Math.abs(second.log.last[0].told - Math.floor(G.R.window.Date.now() / 1000)) <= 2,
       'a payment is one tap in it: the time the phone told the card, what the card signed for and how many pieces', JSON.stringify(second.log.last[0]));
    ok(second.log.since && second.log.since.taps === 1 && second.log.since.sats === signed && second.log.since.refused === 0,
       'and the owner’s phone says what is new since it last looked: one tap', JSON.stringify(second.log.since));
    G.card.tap();
    const third = await G.H.W.cardLook(G.card, { mine: true });
    ok(third.log.taps === 2 && third.log.since.taps === 0 && third.log.since.sats === 0, 'looked at again, nothing is new, and the taps are still there');
    ok(H.W.cardParse.log('0000000200000f1f0000000c000000026b49d26e00000064010200006b49d20000000ebb0c0a0100').last.length === 2
       && (() => { try { H.W.cardParse.log('00'); return false; } catch (e) { return true; } })(), 'and a log that is not one is not read as one');
    await settle();
  }
  /* ---- 14: a terminal with the PIN cannot write a piece twice ------------------------ */
  {
    // What a card signs for is a piece's secret, which its nonce makes; its amount is only what the day is charged. A
    // terminal that holds the PIN could write a copy of a large piece with an amount of 1, spend the copy for 1 and be
    // signed for the large piece. The card refuses a nonce that is already in a slot, and the model is held to that.
    const T = await world(0);
    const clock = { ms: Date.now() };
    T.H.phone.clockMs = () => clock.ms;
    T.R.phone.clockMs = () => clock.ms;
    await binaryLoad(T.H, T.card, 2000, { pin: '1234' });
    T.card.tap();
    await T.H.W.cardSetLimit(T.card, { sats: 600 });
    const nonces = () => T.card.state.slots.filter((x) => x.status !== 0).map((x) => x.data.substr(24, 64));
    const distinct = () => new Set(nonces()).size === nonces().length;
    const big = T.card.state.slots.findIndex((x) => x.status === 1 && parseInt(x.data.substr(16, 8), 16) === 1024);
    const real = T.card.state.slots[big].data;
    ok(big >= 0 && T.card.state.spent === 0, 'a card with a piece of 1024 on it, and a limit of 600 a day: honestly, that piece cannot be spent');

    // the terminal: the PIN, then the piece it read, written back with an amount of 1
    T.card.tap();
    const pin = 'b0400000' + '04' + '31323334';
    const select = '00a404000bf04341534855434152440100';
    ok((await T.card.send(select)).slice(-4) === '9000' && (await T.card.send(pin)) === '9000', 'a terminal that has the PIN is let in');
    const copy = real.slice(0, 16) + '00000001' + real.slice(24);
    const slots = T.card.state.slots.map((x) => x.status).join('');
    // (2.3: LOAD_PROOF with P2 bit 1, the pieces locked to the keys of their date)
    ok((await T.card.send('b0300002' + '51' + copy + '01')) === '6a94', 'its copy of that piece, stating an amount of 1, is refused');
    ok((await T.card.send('b0300002' + '51' + real + '01')) === '6a94', 'and so is the piece itself, a second time');
    ok(T.card.state.slots.map((x) => x.status).join('') === slots && distinct() && T.card.state.spent === 0,
       'nothing was written, and nothing was counted against the day');

    // the phone pays from the card as it is: the pieces it picks are the card's own, charged what they are worth
    T.card.tap();
    const paid = await T.R.W.cardPay(T.card, { sats: 300, pin: '1234' });
    ok(paid.sats === 300 && T.card.state.spent >= 300 && T.card.state.spent <= 600 && distinct(),
       'a payment picks pieces the card holds once, and the day is charged what they are worth: more than the price, never a piece of 1', String(T.card.state.spent));
    ok(T.card.state.slots[big].status === 1 && T.card.state.slots[big].data === real && distinct(), 'the piece of 1024 is still there, once, unspent and unchanged');

    // the phone's own write, finding the card read stale: a piece that landed in the last tap is on it, and the card says so
    T.card.tap();
    const seen = await T.H.W.cardLook(T.card);
    const was = T.card.balance();
    await T.H.W.cardPrepare(seen, 40);
    ok(T.H.W.cardOwed().length === 1, 'pieces made for the card wait for it');
    T.card.tap();
    T.card.leaveBefore('30', 2);
    const cut = await why(T.H.W.cardWrite(T.card, { pin: '1234' }));
    ok(cut === 'gone' && T.H.W.cardOwed().length === 1, 'a card taken away after the first of them holds it, and the rest is owed', cut);
    await settle();   // (the rest, in doubt, asked of the mint with the card gone: the next tap writes it)
    T.card.tap();
    /* a read that sees nothing on the card: every place empty, in the short listing and in the pages that list them. A write under the
     * PIN reads the card the short way, which names no nonces: the card's 6A94 for the piece it holds says it is on it already */
    const stale = { send: (a) => T.card.send(a).then((r) => (a.slice(0, 4) === 'b017' ? '809000' : a.slice(0, 4) === 'b014' ? '00'.repeat(128) + '9000' : r)) };
    const twice = await why(T.H.W.cardWrite(stale, { pin: '1234' }));
    /* (2.3: the card's 6A94 is "on the card already" or "paid with before" (its paid list); a listing that shows the piece tells them
     * apart, and this one shows nothing, so the row is not closed on the 6A94: it waits for a read that shows it, or the mint's word) */
    ok(twice === 'went through' && distinct() && T.card.balance() === was + 40,
       'a write that does not see that piece is told it is on the card already, writes nothing twice, and writes the rest', JSON.stringify({ twice, bal: T.card.balance(), was }));
    T.card.tap();
    const fin = await T.H.W.cardWrite(T.card, { pin: '1234' });
    ok(fin.left === 0 && T.H.W.cardOwed().length === 0 && distinct() && T.card.balance() === was + 40, 'and the next tap finds nothing left to write');
    await settle();
  }
  {
    // the pieces to take, as near to the price as can be found, and never worth more than the limit
    const stub = { getFeesForProofs: (l) => l.length };      // a sat a piece
    const pool = [100, 70, 60, 50].map((n) => ({ amount: n, secret: 's' + n }));
    const sum = (l) => l.reduce((n, x) => n + x.amount, 0);
    const pick = (want, cap) => { const r = L0.cardPick(stub, pool, want, cap); return r ? sum(r) : null; };
    ok(pick(120, 130) === 130, 'with a limit that the ordinary choice goes over, the cheapest set under it is found: 70 and 60 for 120', String(pick(120, 130)));
    ok(pick(120, 129) === null, 'and none where nothing fits', String(pick(120, 129)));
    ok(pick(120, 1000) >= 122, 'with room, the ordinary choice stands', String(pick(120, 1000)));
    ok(pick(120, null) >= 122, 'and with no bound, as before', String(pick(120, null)));
  }

  console.log('\n' + (failed ? failed + ' flashcard-money check(s) failed' : 'all flashcard-money checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
