'use strict';
/* flashcard-claims.js: a payment the card may have signed is never forgotten.
 *
 *     node tests/flashcard-claims.js            (a card of 2.3)
 *     FOXY_CARD_VERSION=3.0 node tests/flashcard-claims.js
 *
 * The rules the card libraries were held to (S1 to S3 of their shared spec): once SIGN has gone out, the phone lets a payment go
 * only where the card answered one of its nine nothing-burned words (6A97, 6985, 6A99, 6AA0, 6A94, 6A9E, 6A8F, 6F00, 6A96) AND a read
 * of the payment's own places in the same tap shows every piece still unspent; and even then it keeps the claim (its digest and
 * outputs) and asks for that signature by its digest (SPEND_ALL_AGAIN P1 = 1) at the card's later taps. "Lost" is never final: an
 * AGAIN answered 6A88 keeps the claim. A signature that does not hold is asked for again by digest at once.
 *
 * The card here is the model behind a relay (a reader between the phone and the card that passes some commands on and answers
 * others as it likes): what a relay can do, an NFC field that drops an answer can do too, once in a while.
 */
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const V = process.env.FOXY_CARD_VERSION === '3.0' ? '3.0' : '2.3';
const bal = (c) => c.W.balanceSats();
const sw = (h) => String(h).slice(-4);
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.stack) || String(e)); } };

/* A reader between the phone and the card: `on(apdu, card)` answers in the card's place where it returns a string, and passes the
 * command on where it returns undefined. */
function relay(card, on) {
  const r = Object.create(card);
  r.send = async (apdu) => {
    const said = await on(String(apdu).toLowerCase(), card);
    return said === undefined ? card.send(apdu) : said;
  };
  return r;
}

let seq = 0;
async function world(mintOpts) {
  seq += 1;
  const words = ['scheme spot photo card baby mountain device kick cradle pact join borrow', OTHER_WORDS,
                 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above'];
  const H = await funded({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong', mintOpts: mintOpts || {} }, 9000);
  const R = await funded({ sharedMint: H.mint, words: words[0] }, 0);
  const R2 = await funded({ sharedMint: H.mint, words: words[2] }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 1536 + 256 + 128, { pin: '1234' });   // 1024, 512, 256, 128
  card.sent.length = 0;
  card.tap();
  return { H, R, R2, card };
}

(async () => {
  console.log('a card of software ' + V);

  /* ---- S1: a SIGN the transport sent twice -------------------------------------------------------------------------------- */
  await section('a doubled SIGN', async () => {
    const { R, card } = await world();
    const before = card.balance();
    const twice = relay(card, async (apdu, c) => {
      if (!/^b024/.test(apdu)) return undefined;
      const first = await c.send(apdu);
      if (sw(first) === '9000' && first.length === 132) return c.send(apdu);   // signed; sent again, which answers 6985
      return first;
    });
    const got = await R.W.cardPay(twice, { sats: 1024, pin: '1234' }).then(() => null, (e) => e);
    ok(!!got && card.balance() === before - 1024, 'the card signed and burned the 1024, and the phone was answered 6985', JSON.stringify({ card: got && got.card, sw: got && got.sw }));
    ok(R.W.cardAskedOpen() === 1, 'the payment is not forgotten: its claim is kept', String(R.W.cardAskedOpen()));
    card.tap();
    const then = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    ok(then.sats === 1024 && (await bal(R)) === 1024 && card.balance() === before - 1024,
       'and the next tap has the signature again by its digest: the receiver is paid once, and the card paid once', JSON.stringify({ then, r: await bal(R), card: card.balance() }));
  });

  /* ---- S1: a relay that has the card sign and answers each of the nine nothing-burned words ---------------------------------- */
  for (const word of ['6a97', '6985', '6a99', '6aa0', '6a94', '6a9e', '6a8f', '6f00', '6a96']) {
    await section('signed, answered ' + word, async () => {
      const { R, card } = await world();
      const before = card.balance();
      const liar = relay(card, async (apdu, c) => {
        if (!/^b024/.test(apdu)) return undefined;
        const real = await c.send(apdu);
        return sw(real) === '9000' && real.length === 132 ? word : real;
      });
      const got = await R.W.cardPay(liar, { sats: 1024, pin: '1234' }).then(() => null, (e) => e);
      const burned = card.balance() === before - 1024;
      ok(!!got && burned && R.W.cardAskedOpen() === 1,
         word + ' after the card signed: the pieces read spent, so the payment is kept, not let go', JSON.stringify({ card: got && got.card, open: R.W.cardAskedOpen(), burned }));
      card.tap();
      const then = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
      ok(then.sats === 1024 && (await bal(R)) === 1024 && card.balance() === before - 1024,
         'and the next tap finishes it with the card’s own signature: paid once', JSON.stringify({ then, r: await bal(R), card: card.balance() }));
    });
  }

  /* ---- S1: an honest nothing-burned word: let go, the claim kept, the sale paid at the next tap, once --------------------------- */
  await section('an honest refusal', async () => {
    const { R, card } = await world();
    const before = card.balance();
    // no PIN given, and the card has no allowance: 6A94 at SIGN, nothing burned
    const got = await R.W.cardPay(card, { sats: 1024 }).then(() => null, (e) => e);
    ok(!!got && got.card === 'pin-needed' && card.balance() === before, 'the card answers 6A94 and burns nothing: the PIN is asked', got && got.card);
    card.tap();
    const then = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    ok(then.sats === 1024 && (await bal(R)) === 1024 && card.balance() === before - 1024 && R.W.cardAskedOpen() === 0,
       'with the PIN the sale is paid once, and nothing is left open', JSON.stringify({ then, r: await bal(R), open: R.W.cardAskedOpen() }));
  });

  /* ---- S1: a signature that does not hold is asked for again by its digest, at once ------------------------------------------- */
  await section('a damaged signature', async () => {
    const { R, card } = await world();
    const before = card.balance();
    const bent = relay(card, async (apdu, c) => {
      if (!/^b024/.test(apdu)) return undefined;
      const real = await c.send(apdu);
      if (sw(real) !== '9000' || real.length !== 132) return real;
      return (real.slice(0, 2) === '00' ? '01' : '00') + real.slice(2);
    });
    const got = await R.W.cardPay(bent, { sats: 1024, pin: '1234' }).then((x) => x, (e) => e);
    const paid = got && got.sats === 1024 && (await bal(R)) === 1024;
    ok(paid || R.W.cardAskedOpen() === 1, 'the card signed and the answer came back bent: paid by asking again at once, or kept', JSON.stringify({ card: got && got.card, open: R.W.cardAskedOpen() }));
    if (!paid) {
      card.tap();
      const then = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
      ok(then.sats === 1024 && (await bal(R)) === 1024 && card.balance() === before - 1024, 'and paid once at the next tap', JSON.stringify(then));
    }
  });

  /* ---- S2: AGAIN answered 6A88 by a relay is not "lost" for ever --------------------------------------------------------------- */
  await section('AGAIN 6A88 from a relay', async () => {
    const { R, card } = await world();
    const before = card.balance();
    card.loseSignature(1);
    const cut = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then(() => null, (e) => e);
    ok(!!cut && cut.card === 'interrupted' && R.W.cardAskedOpen() === 1 && card.balance() === before - 1024, 'the card signed and was taken away before its answer', cut && cut.card);
    card.tap();
    const denier = relay(card, async (apdu) => (/^b025/.test(apdu) ? '6a88' : undefined));
    await R.W.cardPay(denier, { sats: 1024, pin: '1234' }).then((x) => x, (e) => e);
    ok(R.W.cardAskedOpen() === 1 || (await bal(R)) === 1024, 'a relay that answers AGAIN with 6A88 closes nothing: the claim is still open', String(R.W.cardAskedOpen()));
    card.tap();
    await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => e);
    ok((await bal(R)) === 1024 && card.balance() === before - 1024, 'and the next honest tap has the signature: paid once', JSON.stringify({ r: await bal(R), card: card.balance() }));
  });

  /* ---- S1/S2: the card paid somewhere else between the lost answer and the next tap here ---------------------------------------- */
  await section('paid elsewhere between', async () => {
    const { R, R2, card } = await world();
    const before = card.balance();
    card.loseSignature(1);
    await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then(() => null, (e) => e);
    ok(R.W.cardAskedOpen() === 1 && card.balance() === before - 1024, 'the card signed for 1,024 here and its answer was lost');
    card.tap();
    const there = await R2.W.cardPay(card, { sats: 128, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    ok(there.sats === 128, 'it paid 128 at another till', JSON.stringify(there));
    card.tap();
    await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => e);
    ok((await bal(R)) === 1024 && card.balance() === before - 1024 - 128,
       'back here, the signature for this till’s own payment is had by its digest, not the card’s last one: paid once', JSON.stringify({ r: await bal(R), card: card.balance(), open: R.W.cardAskedOpen() }));
  });

  /* ---- D206: the card's own change only at a mint that lists NUT-12 and NUT-09 (a 3.0 rule; a 2.3 card is asked as before) ---- */
  await section('a mint that does not list NUT-09', async () => {
    const { R, card } = await world({ noNut9: true });
    const before = card.balance();
    const paid = await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    const asked = card.sent.filter((a) => /^b026/.test(a)).length;
    ok(paid.sats === 1000 && (await bal(R)) === 1000, 'the payment is made', JSON.stringify(paid));
    if (V === '3.0') ok(asked === 0 && card.balance() === before - 1024, '3.0: the card is asked for no change of its own there; the 24 over is made here, owed back to it', String(asked));
    else ok(asked > 0, '2.3: the card makes its change as it always did', String(asked));
  });

  /* ---- 3.0 only: the card's own refusals of its D207 and D224 ----------------------------------------------------------------- */
  if (V === '3.0') {
    await section('6F00, a signature that failed the card’s own check (D207)', async () => {
      const { R, card } = await world();
      const before = card.balance();
      card.failSignature();
      const got = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then(() => null, (e) => e);
      ok(!!got && got.card === 'refused' && card.balance() === before && (await bal(R)) === 0,
         'the card signs nothing and burns nothing; the phone reads its pieces unspent and gives the payment up', JSON.stringify({ card: got && got.card, msg: got && got.message }));
      ok(R.W.cardAskedOpen() === 1, 'its claim kept all the same, to be asked for by digest at the next tap', String(R.W.cardAskedOpen()));
      card.tap();
      const then = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
      ok(then.sats === 1024 && (await bal(R)) === 1024 && card.balance() === before - 1024 && R.W.cardAskedOpen() === 0,
         'the next tap pays it once, and the claim is settled by the card’s signature for the same pieces', JSON.stringify({ then, open: R.W.cardAskedOpen() }));
    });

    await section('6AA0 at SIGN for a payment with the card’s own change (D224)', async () => {
      const { R, card } = await world();
      const before = card.balance();
      // the card never sees this SIGN: a reader that answers 6AA0 for it, as the card does for a shape that leaves no record
      let once = true;
      const shape = relay(card, async (apdu) => {
        if (/^b024/.test(apdu) && once && card.state.all && card.state.all.changes > 0) { once = false; card.state.all = null; return '6aa0'; }
        return undefined;
      });
      const paid = await R.W.cardPay(shape, { sats: 1000, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card, msg: e && e.message }));
      const changeOps = card.sent.filter((a) => /^b026/.test(a)).length;
      ok(paid.sats === 1000 && (await bal(R)) === 1000 && !once, 'given up 6AA0 with its pieces unspent, the payment is begun again with the change made here, in the same tap', JSON.stringify(paid));
      ok(card.balance() + R.W.cardOwed().filter((r) => r.card === card.key).reduce((n, r) => n + r.sats, 0) === before - 1000,
         'and the card pays it once, its change owed back to it', String(card.balance()) + ' ' + changeOps);
      ok(R.W.cardAskedOpen() === 0, 'the claim of the payment given up is settled by the one signed', String(R.W.cardAskedOpen()));
    });
  }

  console.log(failed ? '\n' + failed + ' failed (card ' + V + ')' : '\nall passed (card ' + V + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
