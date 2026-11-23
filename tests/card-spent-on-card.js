'use strict';
/* card-spent-on-card.js — pieces the mint says are spent, still on a card.
 *
 *     node tests/card-spent-on-card.js
 *
 * A card lists what it has not signed for, and goes on counting it as money. The mint may have seen some of that spent all the same,
 * and then the card's balance is too high and RESET is refused (`has-money`) for money nobody can spend: a keeper's card showed 25c
 * of it, in red, and could not be reset. What is checked here:
 *
 *   1  how it got there: a top-up cut short leaves its row owed with some of its pieces on the card; the card pays with those; the
 *      next write clears the places that payment used and puts the same pieces on again, spent. Closed: a row a write began on is
 *      asked of the mint first, and only what it has not spent goes on (`cardOwedPrune`, `cardWriteOwed`);
 *   2  a copy of the card pays with some of its pieces: the mint's word says how much, WITHDRAW ALL takes the rest and has the card
 *      let go of the spent ones (`cardSpentOnCard`, `cardBurnPlan`), and the card can then be reset;
 *   3  everything on it spent: RESET takes nothing, lets the spent pieces go, and resets;
 *   4  this phone took the card's money back by its own key after the date (`cardTakeBack`) and the card turned up: RESET the same;
 *   5  the screen: what the card can spend once the mint has answered, the spent figure in red in its HISTORY, and RESET asking for the PIN that
 *      letting the spent pieces go needs; the card's own log says which of its payments were spent pieces let go; RESET's warning
 *      gives no figure while the mint is still being asked;
 *   6  a top-up at another mint than the phone's, cut short, the card paying with part of it: the next write, from the phone's own
 *      mint, asks the card's mint and puts on the rest;
 *   7  the card taken away while it lets the spent pieces go, after the money came off: all of the money is in the phone, and the
 *      words say the spent part is still on the card, not that money is;
 *   8  a signature had back from an earlier tap cut short, in a tap that finds only spent pieces: that money is swapped in;
 *   9  a mint that does not say it answers NUT-07: not asked, and the taking-off goes as it did before, by the card's own figure.
 * Every case ends with the books added up.
 *
 * The card is the model (tests/flashcard-card.js) of a Cashu Card 2.3, which signs once for a payment; the mint is the test mint.
 */
const { page, funded, newCard, why, settle, history, wordFirst, MINT, MINT2, OTHER_WORDS } = require('./flashcard-kit');
const { booksWrong } = require('./harness');
const { appOn, until, pad, card: cardOf, vals } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const bal = (c) => c.W.balanceSats();
// what every real-wallet suite ends a case with: each page's entries account for what it holds (tests/harness.js, "the books")
function booksGood(name, ...pages) {
  const wrong = [];
  pages.forEach((c) => booksWrong(c).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books add up', wrong.join(' | '));
}
const owed = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.owed') || '[]');
// past a piece's date (fourteen days), as the take-back suite moves the page's clock, which the test mint reads too
const MONTH = 31 * 24 * 3600 * 1000;
function later(c, ms) {
  const real = c.window.Date.now.bind(c.window.Date);
  c.window.Date.now = () => real() + ms;
  return () => { c.window.Date.now = real; };
}

/* A holder (H) and a till (R) at one mint, and a card the holder set up with the PIN 1234 and `sats` on it. */
async function world(sats) {
  const H = await funded({}, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  if (sats) { await H.W.cardAdd(card, { sats, pin: '1234' }); card.tap(); }
  return { H, R, card };
}
// the owner's read, and the mint's word on it
async function asked(H, card) {
  card.tap();
  const seen = await H.W.cardLook(card, { mine: true });
  return { seen, check: await H.W.cardCheck(seen) };
}

(async () => {
  /* ---- 1: a write cut short, a payment, and the next write ------------------------------------------------------------------- */
  {
    const { H, R, card } = await world(0);
    card.tap();
    await H.W.cardPrepare(await H.W.cardLook(card), 2000);
    card.tap();
    // three loads answered, and the card leaves as the fourth is sent: some of the top-up is on it, and its row is still owed
    card.leaveBefore('30', 3);
    const cut = await why(H.W.cardWrite(card, { pin: '1234' }));
    const onAfterCut = card.balance();
    ok(cut === 'gone' && onAfterCut > 0 && onAfterCut < 2000 && owed(H).length === 1 && owed(H)[0].tried > 0,
       'a top-up cut short: part of it is on the card, its row is still owed, and the row says a write began on it', cut + ' ' + onAfterCut + ' ' + owed(H).length);
    card.tap();
    const paid = await R.W.cardPay(card, { sats: onAfterCut, pin: '1234' });
    ok(paid && card.balance() === 0, 'the card pays a till with what went on, and holds nothing', String(card.balance()));
    await settle();
    card.tap();
    /* The card paid since the mint was last asked of the row (its places say so, `cardPrintOf`, re-review of ccce61fc L3): this write
     * leaves the row owed, and the mint is asked of it once the card is let go; the next write puts on what the mint has not spent. */
    await H.W.cardWrite(card, { pin: '1234' }).then(null, () => null);
    ok(card.balance() === 0 && owed(H).length === 1, 'the write after the payment leaves the row in doubt owed: the mint is asked first, with the card let go', String(card.balance()));
    await settle();
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' });
    const { check } = await asked(H, card);
    ok(check.spent === 0 && card.balance() === 2000 - onAfterCut,
       'the next write puts on only what the mint has not spent: the card holds the rest of the top-up and nothing spent (before, the same pieces went on again, spent)',
       JSON.stringify({ spent: check.spent, holds: card.balance(), want: 2000 - onAfterCut }));
    await settle();   // (what the write finished is let go once the mint, asked with the card gone, has said so, at the card's next tap)
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' }).catch(() => null);
    await settle();
    ok(owed(H).length === 0 && card.balance() === 2000 - onAfterCut, 'and nothing is left owed to the card', String(owed(H).length) + ' ' + JSON.stringify(owed(H).map((r) => ({ id: r.id, sats: r.sats, tried: !!r.tried, adopted: !!r.adopted, kind: r.kind }))));
    const lines = history(H).filter((e) => e.memo === 'to card');
    ok(lines.length === 1, 'the top-up is one line in the history', String(lines.length));
    booksGood('a write cut short and finished', H, R);

    // a row a write began on is not written by a tap that has not asked the mint about it
    {
      const W2 = await world(0);
      W2.card.tap();
      await W2.H.W.cardPrepare(await W2.H.W.cardLook(W2.card), 1000);
      W2.card.tap();
      W2.card.leaveBefore('30', 2);
      await why(W2.H.W.cardWrite(W2.card, { pin: '1234' }));
      const had = W2.card.balance();
      W2.H.deaf = true;
      W2.card.tap();
      const quiet = await W2.H.W.cardWrite(W2.card, { pin: '1234' }).then((r) => r, (e) => e);
      ok(W2.card.balance() === had && owed(W2.H).length === 1 && quiet && (quiet.left === 1 || quiet.card),
         'with the mint not answering, the rest of a row a write began on waits, owed, and nothing more goes on', JSON.stringify({ holds: W2.card.balance(), had, left: quiet && quiet.left, why: quiet && (quiet.why || quiet.card) }));
      W2.H.deaf = false;
      // (a read: what is in doubt is asked of the mint with the card gone, and the next tap writes it)
      W2.card.tap();
      await W2.H.W.cardLook(W2.card);
      await settle();
      W2.card.tap();
      await W2.H.W.cardWrite(W2.card, { pin: '1234' });
      await settle();
      ok(W2.card.balance() === 1000 && owed(W2.H).length === 0, 'and once it answers, the rest goes on', String(W2.card.balance()));
    }
    await settle();
  }

  /* ---- 2: a copy of the card paid with some of it ---------------------------------------------------------------------------- */
  {
    const { H, R, card } = await world(2000);
    const twin = card.copy();
    twin.tap();
    const paid = await R.W.cardPay(twin, { sats: 300, pin: '1234' });
    await settle();
    const gone = 2000 - twin.balance();
    ok(paid && gone >= 300 && card.balance() === 2000, 'a copy of the card pays 300 with pieces the card itself still lists', 'the copy let go of ' + gone);
    const { check } = await asked(H, card);
    ok(check.spent === gone && check.left === 2000 - gone && check.spentIn.sat === gone, 'the mint says how much of what the card lists is spent, and what is left', JSON.stringify(check));
    card.tap();
    card.sent.length = 0;
    const before = await bal(H);
    const out = await H.W.cardWithdraw(card, { pin: '1234' });
    const after = await bal(H);
    const signs = card.sent.filter((a) => a.slice(0, 4) === 'b024').length;
    ok(out.amount === 2000 - gone && after - before === 2000 - gone && card.balance() === 0,
       'WITHDRAW ALL takes what the mint has not spent, and the card holds nothing after it', JSON.stringify({ amount: out.amount, got: after - before, holds: card.balance() }));
    ok(out.spentOff === gone && signs >= 2, 'and the card let go of the spent pieces, signing for them apart (that signature is thrown away)', JSON.stringify({ spentOff: out.spentOff, signs }));
    ok(!card.sent.some((a) => a.slice(0, 4) === 'b034') || card.state.record.limit === 0, 'with no limit lifted where the card has none');
    ok(history(H).filter((e) => e.memo === 'from card').length === 1, 'one line in the history, for what came off');
    card.tap();
    const reset = await H.W.cardReset(card);
    ok(reset.reset === true && card.state.owner === null, 'and the card can be reset', JSON.stringify(reset));
    booksGood('a copy paid with part of it', H, R);
    await settle();
  }

  // a typed amount: chosen among what the mint has not spent, and the spent pieces are left where they are
  {
    const { H, R, card } = await world(2000);
    const twin = card.copy();
    twin.tap();
    await R.W.cardPay(twin, { sats: 300, pin: '1234' });
    await settle();
    const gone = 2000 - twin.balance();
    await asked(H, card);
    card.tap();
    const out = await H.W.cardWithdraw(card, { pin: '1234', sats: 500 });
    await settle();
    const after = await asked(H, card);
    ok(out.amount === 500 && !owed(H).some((r) => r.kind === 'putback') && after.check.spent === gone && !out.spentOff,
       'WITHDRAW of a typed 500: paid from pieces the mint has not spent (no swap refused, nothing to put back), and the spent ones stay on the card for WITHDRAW ALL or RESET',
       JSON.stringify({ amount: out.amount, spent: after.check.spent, putback: owed(H).filter((r) => r.kind === 'putback').length }));
  }

  /* ---- 3: everything on it spent ------------------------------------------------------------------------------------------- */
  {
    const { H, card } = await world(2000);
    const twin = card.copy();
    twin.tap();
    await H.W.cardWithdraw(twin, { pin: '1234' });
    ok(twin.balance() === 0 && card.balance() === 2000, 'a copy has all of it taken off; the card still lists 2,000');
    card.tap();
    const refused = await why(H.W.cardReset(card));
    ok(refused === 'has-money', 'a plain RESET is refused, as it was: the card counts what it lists', refused);
    card.tap();
    const before = await bal(H);
    await wordFirst(H.W, card);
    card.tap();
    const done = await H.W.cardEmptyAndReset(card, { pin: '1234' });
    ok(done.reset === true && done.withdrew === 0 && (await bal(H)) === before && card.state.owner === null,
       'RESET (taking the money off first) takes nothing, lets the spent pieces go, and resets the card in the same tap', JSON.stringify(done));
    ok(history(H).filter((e) => e.memo === 'from card').length === 1, 'and writes no line for money that did not move');
    // no PIN given: nothing is let go
    const W3 = await world(1000);
    const t3 = W3.card.copy();
    t3.tap();
    await W3.H.W.cardWithdraw(t3, { pin: '1234' });
    W3.card.tap();
    await wordFirst(W3.H.W, W3.card);
    W3.card.tap();
    const noPin = await why(W3.H.W.cardEmptyAndReset(W3.card));
    ok(noPin === 'pin-needed' && W3.card.balance() === 1000 && W3.card.state.owner !== null, 'with no PIN given, the card lets nothing go and is not reset', noPin);
    booksGood('everything spent', H, W3.H);
    await settle();
  }

  /* ---- 4: this phone took the card back by its own key, and the card turned up --------------------------------------------- */
  {
    const { H, card } = await world(2000);
    const undo = later(H, MONTH);
    const back = await H.W.cardTakeBack(card.key);
    undo();
    ok(back.sats === 2000 && card.balance() === 2000, 'a month on the phone takes the card’s 2,000 back by its own key; the card, found again, still lists it', String(back.sats));
    const { check } = await asked(H, card);
    ok(check.spent === 2000 && check.left === 0, 'the mint says all of it is spent', JSON.stringify(check));
    card.tap();
    await wordFirst(H.W, card);
    card.tap();
    const done = await H.W.cardEmptyAndReset(card, { pin: '1234' });
    ok(done.reset === true && done.withdrew === 0 && card.state.owner === null, 'and RESET clears it and resets the card', JSON.stringify(done));
    booksGood('taken back, then found', H);
    await settle();
  }

  /* ---- 5: the card's screen ------------------------------------------------------------------------------------------------ */
  {
    const { H, R, card } = await world(2000);
    const holder = appOn(H);
    await holder.refreshBalance();
    const twin = card.copy();
    twin.tap();
    await R.W.cardPay(twin, { sats: 300, pin: '1234' });
    await settle();
    const gone = 2000 - twin.balance();
    H.nfc = card;
    holder.goFlashcard();
    await until('the card to be read and the mint to answer', () => !!holder.state.fc && holder.state.fc.key === card.key && holder.state.fc.check && holder.state.fc.check.spent > 0);
    await settle();
    const v = vals(holder);
    ok(holder.state.fc.balance === 2000 - gone && v.fcBalance === '₿ ' + holder.group(2000 - gone),
       'the balance is what the card can spend once the mint has answered, not what it lists', v.fcBalance);
    const top = holder.fcHistNotes(holder.state.fc)[0];
    ok(top.name === 'The mint says ' + holder.fcSats(gone, 'sat') + ' is already spent' && top.tileBg === 'var(--bad)' && holder.fcVerifiedWords(holder.state.fc)[0] === 'Not Verified' && v.fcMenuRingInk === '#FF5C5C',
       'and the spent figure is said in red at the top of the card’s HISTORY, with the menu turning red', top.name);
    ok(vals(holder).fcMenuItems.some((k) => k.label === 'RESET'), 'RESET is offered');

    // all of it spent: the balance says nothing is there, and RESET asks for the PIN, which letting the spent pieces go needs
    const twin2 = card.copy();
    twin2.tap();
    await H.W.cardWithdraw(twin2, { pin: '1234' });
    holder.setState({ screen: 'home', stack: [], fc: null });
    H.nfc = card;
    holder.goFlashcard();
    await until('the card to be read again', () => !!holder.state.fc && holder.state.fc.check && holder.state.fc.check.spent === 2000);
    await settle();
    ok(holder.state.fc.balance === 0 && vals(holder).fcBalance === '₿ 0' && holder.state.fc.spentOn === true, 'everything spent: the balance reads nothing', vals(holder).fcBalance);
    holder.fcWithdraw();
    ok(holder.toasts.slice(-1)[0] === 'The mint says everything on this card is spent. RESET clears it.', 'WITHDRAW says there is nothing to take, and what clears it', holder.toasts.slice(-1)[0]);
    holder.fcReset();
    ok(cardOf(holder) && cardOf(holder).title === 'RESET CARD' && /already spent is cleared off it too/.test(cardOf(holder).reason), 'RESET’s warning says the spent pieces are cleared off', cardOf(holder) && cardOf(holder).reason);
    cardOf(holder).press('CONTINUE');
    ok(pad(holder) && pad(holder).title === 'CARD PIN' && /what the mint says is spent/.test(pad(holder).sub), 'and the PIN is asked for, though the balance is nothing', pad(holder) && pad(holder).sub);
    pad(holder).type('1234');
    await until('the card to be reset', () => !card.state.owner);
    await settle();
    ok(holder.state.screen === 'home' && holder.toasts.slice(-1)[0] === 'The card is reset.', 'one tap, and the card is reset', holder.toasts.slice(-1)[0]);
  }

  /* ---- 5, more: the card's own log, and RESET's warning while the mint is asked ---------------------------------------------- */
  {
    const { H, R, card } = await world(2000);
    const twin = card.copy();
    twin.tap();
    await R.W.cardPay(twin, { sats: 300, pin: '1234' });
    await settle();
    await asked(H, card);
    card.tap();
    await H.W.cardWithdraw(card, { pin: '1234' });
    const holder = appOn(H);
    await holder.refreshBalance();
    H.nfc = card;
    holder.goFlashcard();
    await until('the card to be read', () => !!holder.state.fc && holder.state.fc.key === card.key && holder.state.fc.check !== 'asking');
    await settle();
    const kept = (holder.state.fc.receipts && holder.state.fc.receipts.list) || [];
    const letGo = H.W.cardSpentLetGo(card.key);
    ok(letGo.length === 1 && kept.some((r) => r.hash === letGo[0]), 'the card wrote its letting go of the spent pieces as a payment, and this phone knows which receipt it is', JSON.stringify({ letGo: letGo.length, receipts: kept.length }));
    holder.fcLogCard();
    ok(cardOf(holder) && /One of them went into no swap: it is spent pieces let go, which the mint had already spent\./.test(cardOf(holder).reason),
       'the card’s own log says that payment was spent pieces let go, and that no money moved', cardOf(holder) && cardOf(holder).reason.slice(-260));
    cardOf(holder).press('CLOSE');
    // RESET while the mint is still being asked: no figure, which may count pieces it has spent
    const { H: H2, card: c2 } = await world(1000);
    const h2 = appOn(H2);
    await h2.refreshBalance();
    H2.nfc = c2;
    h2.goFlashcard();
    await until('the card to be read', () => !!h2.state.fc && h2.state.fc.key === c2.key);
    await settle();
    h2.setState({ fc: Object.assign({}, h2.state.fc, { check: 'asking' }) });
    h2.fcReset();
    ok(cardOf(h2) && /What the mint says is unspent on it comes off to this phone first\./.test(cardOf(h2).reason) && !/₿/.test(cardOf(h2).reason),
       'RESET’s warning while the mint is still being asked says what comes off in words, with no figure', cardOf(h2) && cardOf(h2).reason);
    cardOf(h2).press('CANCEL');
    booksGood('the card’s own log', H, R);
  }

  /* ---- 6: a top-up at another mint, cut short, and the card paid with part of it ----------------------------------------------- */
  {
    // the holder's phone set the card up at A, and is on B from then on; a till at A
    const H = page({ second: true });
    await H.W.connect(MINT, null, null, { remember: true });
    await H.W.claim((await H.W.invoice(5000, '')).hash);
    await H.W.primeLocks();
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardPrepare(await H.W.cardLook(card), 1000);
    card.tap();
    card.leaveBefore('30', 2);
    const cut = await why(H.W.cardWrite(card, { pin: '1234' }));
    const went = card.balance();
    await H.W.connect(MINT2, null, null, { remember: true });
    await H.W.primeLocks();
    const T = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    card.tap();
    await T.W.cardPay(card, { sats: went, pin: '1234' });
    await settle();
    ok(cut === 'gone' && went > 0 && went < 1000 && card.balance() === 0 && owed(H).length === 1 && owed(H)[0].tried > 0,
       'a top-up at A cut short, the phone now on B, and the card has paid a till at A with what went on', JSON.stringify({ cut, went, owed: owed(H).length }));
    // (the card has paid since the mint was last asked: the write waits for its word, asked of A with the card gone, and the next tap writes)
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' }).catch(() => null);
    await settle();
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' });
    await settle();
    ok(card.balance() === 1000 - went && owed(H).length === 0,
       'the next write, from B, asks A (the top-up’s own mint) and puts on only what A has not spent: asked of B, the spent pieces went on again',
       JSON.stringify({ holds: card.balance(), want: 1000 - went, owed: owed(H).length }));
    booksGood('a top-up at another mint cut short', H, T);
  }

  /* ---- 7: taken away while letting the spent pieces go, after the money came off --------------------------------------------- */
  {
    const { H, R, card } = await world(2000);
    const twin = card.copy();
    twin.tap();
    await R.W.cardPay(twin, { sats: 300, pin: '1234' });
    await settle();
    const gone = 2000 - twin.balance();
    await asked(H, card);
    card.tap();
    // the money's signature is the first SIGN; the card leaves as the second, the letting go, is sent
    card.leaveAtSignature(2);
    const before = await bal(H);
    const e = await H.W.cardWithdraw(card, { pin: '1234' }).then(() => null, (x) => x);
    ok(e && e.card === 'partial' && e.amount === 2000 - gone && e.left === 0 && e.spentLeft === gone && (await bal(H)) - before === 2000 - gone
       && /is still on the card: WITHDRAW ALL or RESET clears it\./.test(e.message) && !/tap it again for the rest/.test(e.message),
       'all the money is in the phone; the words say the spent part is still on the card, and nothing of the money is left', e && JSON.stringify({ card: e.card, amount: e.amount, left: e.left, spentLeft: e.spentLeft, message: e.message }));
    card.tap();
    await wordFirst(H.W, card);
    card.tap();
    const done = await H.W.cardEmptyAndReset(card, { pin: '1234' });
    ok(done.reset === true && done.withdrew === 0, 'and the next RESET lets it go and resets the card', JSON.stringify(done));
    booksGood('taken away while letting go', H, R);
  }

  /* ---- 8: a signature had back from a tap cut short, in a tap that finds only spent pieces ------------------------------------- */
  {
    const { H, R, card } = await world(2000);
    const twin = card.copy();
    twin.tap();
    await R.W.cardPay(twin, { sats: 300, pin: '1234' });
    await settle();
    const gone = 2000 - twin.balance();
    await asked(H, card);
    card.tap();
    // the card signs for the money and its answer is lost: the money's pieces are gone from it, and only the spent ones are left
    card.loseSignature(1);
    const before = await bal(H);
    const lost = await why(H.W.cardWithdraw(card, { pin: '1234' }));
    card.tap();
    const r = await H.W.cardWithdraw(card, { pin: '1234' });
    await settle();
    ok(lost === 'interrupted' && r.amount === 2000 - gone && (await bal(H)) - before === 2000 - gone && r.spentOff === gone && card.balance() === 0,
       'the next tap finds only spent pieces, lets them go, and swaps in the money whose signature it had back', JSON.stringify({ lost, amount: r.amount, spentOff: r.spentOff, got: (await bal(H)) - before }));
    booksGood('a signature had back with only spent pieces left', H, R);
  }

  /* ---- 9: a mint that does not say it answers NUT-07 ---------------------------------------------------------------------- */
  {
    const H = await funded({ mintOpts: { nut07: false } }, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 1000, pin: '1234' });
    card.tap();
    H.trace.length = 0;
    const r = await H.W.cardWithdraw(card, { pin: '1234' });
    ok(r.amount === 1000 && card.balance() === 0 && !H.trace.some((x) => /checkstate/.test(x)) && !r.spentOff,
       'not asked which pieces are spent: the card’s own figure is taken off, as before', JSON.stringify({ amount: r.amount, asked: H.trace.filter((x) => /checkstate/.test(x)).length }));
    booksGood('a mint without NUT-07', H, R);
  }

  /* ---- 10: used places freed only once the mint says their pieces are spent ---------------------------------------------------
   * CLEAR_SPENT frees every used place, and with it the card's copy of each piece. A till that paid with the card and never reached
   * the mint leaves real money in used places. A write frees them only once, for every one, the mint has said SPENT, or the phone
   * writing holds the piece whole, or has it on its file of the card with the key that takes it back after its date; it asks the
   * mint nothing while the card is held, and asks after. Here the top-ups are a friend's phone's, with the card's PIN: it has no file
   * of the card, and the till's pieces are known to it only from the card. */
  const usedOf = (card) => card.state.slots.filter((x) => x.status === 2).length;
  const clears = (card) => card.sent.filter((a) => a.slice(0, 4) === 'b031').length;
  const FRIEND = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  {
    const { H, R, card } = await world(2000);
    const F = await funded({ sharedMint: H.mint, words: FRIEND }, 9000);
    R.deaf = true;
    card.tap();
    const lost = await R.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    await settle();
    const used = usedOf(card);
    ok(used > 0 && card.balance() < 2000, 'a till paid with the card and could not reach the mint: the card signed, its places are used',
       JSON.stringify({ used, holds: card.balance(), lost: lost && (lost.card || lost.message) }));
    // a friend tops it up with the PIN, on the phone's sheet: the mint has said nothing of those pieces, so none of the used places is freed
    card.sent.length = 0;
    F.trace.length = 0;
    let asks = -1;
    F.nfc = card;
    card.tap();
    await F.W.cardSession('Hold the card to the top of the phone', (link) => F.W.cardAdd(link, { sats: 500, pin: '1234' }).then((r) => {
      asks = F.trace.filter((x) => /checkstate/.test(x)).length;
      return r;
    }));
    await settle();
    ok(clears(card) === 0 && usedOf(card) === used, 'a top-up frees none of the used places: the mint has not said their pieces are spent',
       JSON.stringify({ clears: clears(card), used: usedOf(card) }));
    ok(asks === 0 && F.trace.filter((x) => /checkstate/.test(x)).length >= 1, 'the mint is asked about them once the card is let go, never while it is held',
       JSON.stringify({ during: asks, after: F.trace.filter((x) => /checkstate/.test(x)).length }));
    // again: the mint holds them unspent, and they stay
    card.tap();
    card.sent.length = 0;
    await F.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    ok(clears(card) === 0 && usedOf(card) === used, 'nor does the next top-up, while the mint holds them unspent', JSON.stringify({ clears: clears(card), used: usedOf(card) }));
    // the till reaches the mint: its swap goes through, and the pieces are spent
    R.deaf = false;
    await R.W.cardSettle();
    await settle();
    card.tap();
    card.sent.length = 0;
    await F.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    ok(clears(card) === 0, 'the first write after it asks again after the tap, and frees nothing yet', String(clears(card)));
    card.tap();
    card.sent.length = 0;
    await F.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    ok(clears(card) === 1 && usedOf(card) === 0, 'and the next one frees them all, the mint having said every one is spent', JSON.stringify({ clears: clears(card), used: usedOf(card) }));
    const said = JSON.parse(F.storage.getItem('foxy.flashcard.spentsaid') || '{}');
    ok(!said[card.key], 'and what the mint said of them is let go with the places', JSON.stringify(Object.keys(said)));
    booksGood('used places freed only on the mint’s word', H, R, F);
  }

  /* The phone that set the card up has the till's pieces on its file of the card, with the key that takes them back after their date: its
   * write frees the places (the card's copy is not the only road back), the pieces stay on its file marked gone from the card, and a
   * month on its take-back brings them back. A cash card (no key to take a piece back) keeps them in their places. */
  {
    const { H, R, card } = await world(2000);
    R.deaf = true;
    card.tap();
    await R.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    await settle();
    const usedNonces = card.state.slots.filter((x) => x.status === 2).map((x) => x.data.slice(24, 88));
    const usedSats = card.state.slots.filter((x) => x.status === 2).reduce((n, x) => n + parseInt(x.data.slice(16, 24), 16), 0);
    card.tap();
    card.sent.length = 0;
    await H.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    const row = (JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}'))[card.key] || {};
    const onFile = usedNonces.filter((n) => row.pieces && row.pieces[n] && row.pieces[n].gone && !row.pieces[n].spent);
    ok(usedNonces.length > 0 && clears(card) === 1 && usedOf(card) === 0 && onFile.length === usedNonces.length,
       'the phone that set the card up, which can take the till’s pieces back by its key, frees the places, and keeps the pieces on its file marked gone from the card',
       JSON.stringify({ used: usedNonces.length, clears: clears(card), onFile: onFile.length }));
    const undo = later(H, MONTH);
    const back = await H.W.cardTakeBack(card.key);
    undo();
    ok(usedSats > 0 && back.sats === card.balance() + usedSats, 'a month on, the take-back brings back what is on the card and what was in its used places',
       JSON.stringify({ back: back.sats, onCard: card.balance(), usedSats }));
  }
  {
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: false });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    R.deaf = true;
    card.tap();
    await R.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    await settle();
    const used = usedOf(card);
    for (const n of [1, 2]) {
      card.tap();
      card.sent.length = 0;
      await H.W.cardAdd(card, { sats: 100, pin: '1234' });
      await settle();
      ok(used > 0 && clears(card) === 0 && usedOf(card) === used, 'a cash card: write ' + n + ' keeps the till’s unspent pieces in their places, which nobody can take back by a key',
         JSON.stringify({ used, clears: clears(card), now: usedOf(card) }));
    }
  }

  /* The holder's own withdrawal: this phone's swap of the card's pieces is the mint's word that they are spent, so the next write frees
   * the places at once. A renew is two taps (M3: the card is never held while the mint is asked): its write frees the places its own
   * taking-off used, reading each used place once in its own time in the field. */
  {
    const { H, R, card } = await world(2000);
    card.tap();
    await H.W.cardWithdraw(card, { pin: '1234', sats: 700 });
    await settle();
    const used = usedOf(card);
    card.tap();
    card.sent.length = 0;
    await H.W.cardAdd(card, { sats: 300, pin: '1234' });
    await settle();
    ok(used > 0 && clears(card) === 1 && usedOf(card) === 0, 'after the holder\u2019s own withdrawal the next top-up frees the used places at once',
       JSON.stringify({ used, clears: clears(card), left: usedOf(card) }));
    await wordFirst(H.W, card);
    card.sent.length = 0;
    H.nfc = card;
    card.tap();
    H.heldMint.length = 0;
    const first = await H.W.cardSession('Hold the card to the top of the phone', (link) => H.W.cardRenew(link, { pin: '1234' }));
    const signs = card.sent.filter((a) => /^b02[045]/.test(a)).length;
    const usedBefore = usedOf(card);
    card.tap();
    card.sent.length = 0;
    const renewed = await H.W.cardWrite(card, { pin: '1234' });
    await settle();
    const reread = card.sent.filter((a) => a.slice(0, 4) === 'b013' || (a.slice(0, 4) === 'b017' && a.slice(6, 8) === '02'));
    ok(!!first && !!renewed && clears(card) === 1 && card.balance() > 0 && H.heldMint.length === 0, 'a renew\u2019s second tap frees the places its own withdrawal used, and the mint is never asked with the card held',
       JSON.stringify({ clears: clears(card), holds: card.balance(), held: H.heldMint }));
    ok(signs > 0 && usedBefore > 0 && reread.length <= usedBefore, 'and reads each used place at most once in its own time in the field',
       JSON.stringify({ signs, used: usedBefore, reread: reread.length }));
    booksGood('the holder\u2019s own withdrawal', H, R);
  }

  /* Pieces a friend's phone put on the card, under the record's key, that a till then paid with and the mint never saw: the phone
   * that set the card up never read them, so they are not on its file. Its write frees nothing; once the card is let go the mint is
   * asked, holds them unspent, and they are put on its file, gone from the card, for its take-back. */
  {
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const F = await funded({ sharedMint: H.mint, words: FRIEND }, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await F.W.cardAdd(card, { sats: 2000, pin: '1234' });
    R.deaf = true;
    card.tap();
    await R.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    await settle();
    const usedNonces = card.state.slots.filter((x) => x.status === 2).map((x) => x.data.slice(24, 88));
    const before = (JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}'))[card.key] || {};
    const knownBefore = usedNonces.filter((n) => before.pieces && before.pieces[n]).length;
    card.tap();
    card.sent.length = 0;
    await H.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    const row = (JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}'))[card.key] || {};
    const onFile = usedNonces.filter((n) => row.pieces && row.pieces[n] && row.pieces[n].gone && !row.pieces[n].spent && row.pieces[n].C);
    ok(usedNonces.length > 0 && knownBefore === 0 && clears(card) === 0 && onFile.length === usedNonces.length,
       'pieces a friend put on the card and a till never swapped: not freed, and once the mint says they are unspent, on the file of the phone that set the card up',
       JSON.stringify({ used: usedNonces.length, knownBefore, clears: clears(card), onFile: onFile.length }));
  }

  /* A cash card (no key to take a piece back by): its holder's own withdrawal, whose swap is the mint's own word that the pieces are
   * spent, lets the next top-up free their places at once. */
  {
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: false });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    card.tap();
    await H.W.cardWithdraw(card, { pin: '1234', sats: 700 });
    await settle();
    const used = usedOf(card);
    card.tap();
    card.sent.length = 0;
    await H.W.cardAdd(card, { sats: 300, pin: '1234' });
    await settle();
    ok(used > 0 && clears(card) === 1 && usedOf(card) === 0, 'a cash card: after its holder\u2019s own withdrawal the next top-up frees the used places at once',
       JSON.stringify({ used, clears: clears(card), left: usedOf(card) }));
  }

  /* A card whose answers do not add up: it says it has more used places than its state of each place shows. Nothing is freed, though
   * every place it shows holds a piece the mint has said is spent: CLEAR_SPENT would free the one it hides as well. */
  {
    const { H, R, card } = await world(2000);
    const F = await funded({ sharedMint: H.mint, words: FRIEND }, 9000);
    card.tap();
    await F.W.cardPay(card, { sats: 200, pin: '1234' });
    await settle();
    const known = card.state.slots.map((x, i) => (x.status === 2 ? i : -1)).filter((i) => i >= 0);
    R.deaf = true;
    card.tap();
    await R.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    await settle();
    const hidden = card.state.slots.map((x, i) => (x.status === 2 && known.indexOf(i) < 0 ? i : -1)).filter((i) => i >= 0);
    const real = card.send.bind(card);
    card.send = (a) => real(a).then((r) => {
      if (a.slice(0, 4) !== 'b014' || r.slice(-4) !== '9000') return r;
      const b = r.slice(0, -4).match(/../g);
      hidden.forEach((i) => { b[i] = '00'; });
      return b.join('') + '9000';
    });
    card.tap();
    card.sent.length = 0;
    await F.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    card.send = real;
    ok(known.length > 0 && hidden.length > 0 && clears(card) === 0 && usedOf(card) === known.length + hidden.length,
       'a card that hides a used place from its state of each place: the count does not add up, and nothing is freed',
       JSON.stringify({ known: known.length, hidden: hidden.length, clears: clears(card), used: usedOf(card) }));
  }

  /* A card that answers for a used place with a piece that is not used (here, a piece of its own this phone has on file): the answer
   * does not fit what the card said of that place, and nothing is freed. */
  {
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const F = await funded({ sharedMint: H.mint, words: FRIEND }, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await F.W.cardAdd(card, { sats: 1000, pin: '1234' });
    card.tap();
    await H.W.cardAdd(card, { sats: 1000, pin: '1234' });
    card.tap();
    await H.W.cardLook(card, { mine: true, real: true });
    R.deaf = true;
    card.tap();
    await R.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    await settle();
    const row = (JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}'))[card.key] || {};
    const mine = card.state.slots.filter((x) => x.status === 1 && row.pieces && row.pieces[x.data.slice(24, 88)])[0];
    const used = usedOf(card);
    const real = card.send.bind(card);
    card.send = (a) => real(a).then((r) => {
      if (r.slice(-4) !== '9000' || !mine) return r;
      if (a.slice(0, 4) === 'b013') return '01' + mine.data + '9000';
      if (a.slice(0, 4) === 'b017' && a.slice(6, 8) === '02') return ('01' + mine.data).repeat((r.length - 4) / 164) + '9000';
      return r;
    });
    card.tap();
    card.sent.length = 0;
    await H.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    card.send = real;
    ok(!!mine && used > 0 && clears(card) === 0 && usedOf(card) === used, 'a card that answers for a used place with a piece that is not used: nothing is freed',
       JSON.stringify({ lie: !!mine, used, clears: clears(card), now: usedOf(card) }));
  }

  /* A move to another mint waits for the card's used places: their pieces were made under the record it has, and are asked about at
   * its own mint. Pieces a friend's phone put on the card, which a till paid with and never swapped: TRANSFER takes the money off,
   * and the record stays until the mint has said what became of them. */
  {
    const H = await funded({ second: true }, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const F = await funded({ sharedMint: H.mint, words: FRIEND }, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await F.W.cardAdd(card, { sats: 2000, pin: '1234' });
    R.deaf = true;
    card.tap();
    await R.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    await settle();
    card.tap();
    const read = await H.W.cardLook(card, { mine: true });
    const q = await H.W.cardTransferQuote(read, MINT2);
    card.tap();
    const r = await H.W.cardTransfer(card, { pin: '1234', to: MINT2, most: q.fee }).then((x) => x, (e) => e);
    if (r && r.visit && r.visit.end) await r.visit.end();
    await settle();
    ok(card.state.record.mint === MINT && usedOf(card) > 0, 'a move to another mint waits while the card\u2019s used places hold pieces its own mint has not said are spent',
       JSON.stringify({ mint: card.state.record.mint, used: usedOf(card), r: r && (r.card || r.left) }));
  }

  /* A card that leaves the field and comes back in the same sheet: what was read of its places before is not taken as what is in them
   * now (it could have been cleared, loaded and paid with elsewhere). Here a place read whole, holding a piece this phone has on its
   * file, comes back used and holding another piece nobody has asked about: it is read again, and nothing is freed. */
  {
    const { H, card } = await world(2000);
    H.nfc = card;
    card.tap();
    let cleared = -1;
    await H.W.cardSession('Hold the card to the top of the phone', (link) => H.W.cardLook(link).then(() => link.again('Hold the card again.')).then(() => {
      const i = card.state.slots.findIndex((x) => x.status === 1);
      const d = card.state.slots[i].data;
      card.state.slots[i].status = 2;
      card.state.slots[i].data = d.slice(0, 24) + require('crypto').randomBytes(32).toString('hex') + d.slice(88);
      card.sent.length = 0;
      return H.W.cardWrite(link, { pin: '1234' });
    }).then(() => { cleared = clears(card); }));
    await settle();
    ok(cleared === 0 && usedOf(card) === 1, 'a card back in the field in the same sheet has its used places read again: one now holds a piece nobody has asked about, and none is freed',
       JSON.stringify({ cleared, used: usedOf(card) }));
  }

  /* A card of 128 places, read the short way: its listing names no used place, so the card says which are used (GET_SLOT_STATUS). */
  {
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const F = await funded({ sharedMint: H.mint, words: FRIEND }, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    card.tap();
    await R.W.cardPay(card, { sats: 300, pin: '1234' });
    await settle();
    const used = usedOf(card);
    card.tap();
    card.sent.length = 0;
    await F.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    const status = card.sent.filter((a) => a.slice(0, 4) === 'b014').length;
    ok(used > 0 && status === 1 && clears(card) === 0, 'a card of 128 places: the card says which places are used, and a friend\u2019s first write after a till\u2019s payment frees none',
       JSON.stringify({ used, status, clears: clears(card) }));
    card.tap();
    card.sent.length = 0;
    await F.W.cardAdd(card, { sats: 100, pin: '1234' });
    await settle();
    ok(clears(card) === 1 && usedOf(card) === 0, 'and the next frees them, the mint having said they are spent', JSON.stringify({ clears: clears(card), used: usedOf(card) }));
    booksGood('a card of 128 places', H, R, F);
  }

  console.log(failed ? failed + ' failed' : 'all card-spent-on-card checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
