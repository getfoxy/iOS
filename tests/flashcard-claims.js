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
const V = (/^3\.[012]$/.test(process.env.FOXY_CARD_VERSION || '') ? process.env.FOXY_CARD_VERSION : '2.3');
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
async function world(mintOpts, load) {
  seq += 1;
  const words = ['scheme spot photo card baby mountain device kick cradle pact join borrow', OTHER_WORDS,
                 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above'];
  const H = await funded({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong', mintOpts: mintOpts || {} }, 9000);
  const R = await funded({ sharedMint: H.mint, words: words[0] }, 0);
  const R2 = await funded({ sharedMint: H.mint, words: words[2] }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, load || (1536 + 256 + 128), { pin: '1234' });   // 1024, 512, 256, 128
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
    if (V !== '2.3') ok(asked === 0 && card.balance() === before - 1024, '3.0: the card is asked for no change of its own there; the 24 over is made here, owed back to it', String(asked));
    else ok(asked > 0, '2.3: the card makes its change as it always did', String(asked));
  });

  /* ---- 3.0 only: the card's own refusals of its D207 and D224 ----------------------------------------------------------------- */
  if (V !== '2.3') {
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

  /* ---- review 2026-11-20: what ends no claim, and what a claim costs ---------------------------------------------------------- */
  const pay = (W, link, o) => W.cardPay(link, o).then((x) => ({ sats: x.sats, x }), (e) => ({ refused: e && e.card }));
  const againsOf = (card, from, p1) => card.sent.slice(from).filter((a) => new RegExp('^b025' + (p1 || '')).test(String(a).toLowerCase())).length;
  /* a relay that lets SIGN through, answers `word` where the card signed, and makes the next GET_PIECES P2=2 read every place unspent */
  const forger = (card, word) => {
    let armed = false;
    return relay(card, async (apdu, c) => {
      if (/^b024/.test(apdu)) { const real = await c.send(apdu); if (sw(real) === '9000' && real.length === 132) { armed = true; return word; } return real; }
      if (armed && /^b017..02/.test(apdu)) {
        const real = await c.send(apdu); armed = false;
        const d = real.slice(0, -4);
        let out = '';
        for (let i = 0; i < d.length; i += 164) out += '01' + d.slice(i + 2, i + 164);
        return out + '9000';
      }
      return undefined;
    });
  };

  await section('a card that kept no receipt of a payment gives its signature as its last (AGAIN P1 = 0)', async () => {
    const { R, card } = await world();
    const before = card.balance();
    card.loseSignature(1);
    await pay(R.W, card, { sats: 1024, pin: '1234' });
    ok(R.W.cardAskedOpen() === 1 && card.balance() === before - 1024, 'signed with its answer lost: the claim is kept', String(R.W.cardAskedOpen()));
    // the card answers 6A88 to the payment's digest, as one that could not store its receipt does
    const noReceipt = relay(card, async (apdu) => (/^b02501/.test(apdu) ? '6a88' : undefined));
    card.tap();
    const n0 = card.sent.length;
    const then = await pay(R.W, noReceipt, { sats: 1024, pin: '1234' });
    ok(then.sats === 1024 && (await bal(R)) === 1024 && card.balance() === before - 1024 && R.W.cardAskedOpen() === 0 && againsOf(card, n0, '00') === 1,
       'the next tap asks for the last signature, which verifies for that payment: paid once, the claim settled', JSON.stringify({ then, r: await bal(R), card: card.balance(), open: R.W.cardAskedOpen(), p0: againsOf(card, n0, '00') }));
  });

  await section('the last signature taken only for the payment it signs', async () => {
    const { R, R2, card } = await world();
    const before = card.balance();
    card.loseSignature(1);
    await pay(R.W, card, { sats: 1024, pin: '1234' });
    // the card pays another till since: its last signature is that till's
    card.tap();
    const other = await pay(R2.W, card, { sats: 256, pin: '1234' });
    const noReceipt = relay(card, async (apdu) => (/^b02501/.test(apdu) ? '6a88' : undefined));
    card.tap();
    const n0 = card.sent.length;
    const then = await pay(R.W, noReceipt, { sats: 128, pin: '1234' });
    const owed = R.W.cardOwed().filter((r) => r.card === card.key).reduce((n, r) => n + (r.sats || 0), 0);
    ok(other.sats === 256 && againsOf(card, n0, '00') === 1 && R.W.cardAskedOpen() === 1 && (await bal(R)) === (then.sats || 0) && owed === 0,
       'asked, the other till’s signature does not verify for this claim: nothing is taken for it, and the claim is kept', JSON.stringify({ other, then, open: R.W.cardAskedOpen(), r: await bal(R), owed, card: before - card.balance() }));
  });

  await section('a claim whose pieces the card burned is asked at every tap, however often it was denied', async () => {
    const { R, card } = await world();
    card.loseSignature(1);
    await pay(R.W, card, { sats: 1024, pin: '1234' });
    const deny = relay(card, async (apdu) => (/^b025/.test(apdu) ? '6a88' : undefined));
    for (let i = 0; i < 4; i++) { card.tap(); await pay(R.W, deny, { sats: 1, pin: '1234' }); }
    const row = JSON.parse(R.storage.getItem('foxy.flashcard.swaps') || '[]').filter((r) => r.asked)[0] || {};
    card.tap();
    const n0 = card.sent.length;
    await pay(R.W, card, { sats: 1, pin: '1234' });
    ok(row.noSig === 4 && againsOf(card, n0) >= 1 && R.W.cardAskedOpen() === 0,
       'after four "no such signature" answers it is still asked at the next tap, and its signature is had', JSON.stringify({ noSig: row.noSig, agains: againsOf(card, n0), open: R.W.cardAskedOpen() }));
  });

  await section('a PIN payment let go on a forged word is not paid again without the PIN', async () => {
    const { R, card } = await world(null, 4032);
    card.state.noPinLimit = 5000;
    const before = card.balance();
    const a = await pay(R.W, forger(card, '6a8f'), { sats: 1024, pin: '1234' });
    card.tap();
    const b = await pay(R.W, card, { sats: 1024 });
    ok(!!a.refused && R.W.cardAskedOpen() === 1 && b.refused === 'pin-needed' && (await bal(R)) === 0 && card.balance() === before - 1024,
       'its pieces read gone at the retry with no PIN: the PIN is asked for, and the card pays nothing more', JSON.stringify({ a: a.refused, b, r: await bal(R), taken: before - card.balance() }));
    card.tap();
    const c = await pay(R.W, card, { sats: 1024, pin: '1234' });
    ok(c.sats === 1024 && (await bal(R)) === 1024 && card.balance() === before - 1024 && R.W.cardAskedOpen() === 0,
       'with the PIN, the payment the card signed is the one paid', JSON.stringify({ c, r: await bal(R), taken: before - card.balance() }));
  });

  await section('claims a reader planted (never signed) are asked no more after the card’s answers, at one write a tap', async () => {
    const { R, card } = await world(null, 4032);
    const fake = relay(card, async (apdu, c) => (/^b024/.test(apdu) ? (c.send('b0010000'), '6a94') : undefined));
    for (const s0 of [64, 128, 256]) { card.tap(); await pay(R.W, fake, { sats: s0, pin: '1234' }); }
    const planted = R.W.cardAskedOpen();
    // each as if denied CARD_CLAIM_ASKS - 1 times already, and due to be asked at the next tap
    const rows = JSON.parse(R.storage.getItem('foxy.flashcard.swaps') || '[]').map((r) => (r && r.asked ? Object.assign(r, { noSig: 5, taps: 31 }) : r));
    R.storage.setItem('foxy.flashcard.swaps', JSON.stringify(rows));
    const proto = R.window.Storage.prototype, set = proto.setItem; let w = 0;
    proto.setItem = function (k, v) { if (k === 'foxy.flashcard.swaps') w += 1; return set.call(this, k, v); };
    // (taps of a sale the card cannot cover: its claims are asked, and nothing is signed or written for a payment)
    card.tap();
    let n0 = card.sent.length;
    await pay(R.W, card, { sats: 100000, pin: '1234' });
    const first = againsOf(card, n0), wFirst = w;
    w = 0;
    card.tap();
    n0 = card.sent.length;
    await pay(R.W, card, { sats: 100000, pin: '1234' });
    proto.setItem = set;
    ok(planted === 3 && first === 3 && againsOf(card, n0) === 0 && w <= 1 && R.W.cardAskedOpen() === 3,
       'asked a sixth time, then not at all; kept, and the tap after writes nothing for them', JSON.stringify({ planted, first, then: againsOf(card, n0), writes: [wFirst, w], open: R.W.cardAskedOpen() }));
  });

  await section('a claim is never let fall for its age', async () => {
    const { R, card } = await world();
    card.loseSignature(1);
    await pay(R.W, card, { sats: 1024, pin: '1234' });
    const aged = JSON.parse(R.storage.getItem('foxy.flashcard.swaps') || '[]').map((r) => (r && r.asked ? Object.assign(r, { at: Date.now() - 120 * 24 * 3600 * 1000 }) : r));
    R.storage.setItem('foxy.flashcard.swaps', JSON.stringify(aged));
    // another payment writes its own row, which is where rows nothing came back for are let fall
    const deny = relay(card, async (apdu) => (/^b025/.test(apdu) ? '6a88' : undefined));
    card.tap();
    const other = await pay(R.W, deny, { sats: 128, pin: '1234' });
    ok(other.sats === 128 && R.W.cardAskedOpen() === 1, 'four months old, the claim is kept when another payment’s row is written', JSON.stringify({ other, open: R.W.cardAskedOpen() }));
  });

  await section('every payment of the card held here is let go in one tap', async () => {
    const { R, card } = await world();
    const before = card.balance();
    card.loseSignature(1);
    await pay(R.W, card, { sats: 1024, pin: '1234' });
    // its next tap has that signature again (held for 1024), and pays 512 with its answer lost too
    card.tap(); card.loseSignature(1);
    await pay(R.W, card, { sats: 512, pin: '1234' });
    // and a tap for another sale again: the 512's signature had again too, and two payments are held, neither for this amount
    card.tap();
    const third = await pay(R.W, card, { sats: 128, pin: '1234' });
    const owed = R.W.cardOwed().filter((r) => r.card === card.key).reduce((n, r) => n + (r.sats || 0), 0);
    ok(third.sats === 128 && R.W.cardHeldPayment(card.key) === null && R.W.cardAskedOpen() === 0 && (await bal(R)) === 128
       && card.balance() + owed + 128 === before,
       'the 128 is paid, and both held payments go back to the card in that tap', JSON.stringify({ third: third.sats || third.refused, held: R.W.cardHeldPayment(card.key), owed, r: await bal(R), letGo: third.x && third.x.letGo }));
  });

  if (V !== '2.3') await section('a payment the phone will not ask of the card in its shape (D224) is begun again with the change made here', async () => {
    // the page with the bound on a payment's outputs lowered to one, so that any payment with the card's own change is of that shape
    const fs = require('fs'), os = require('os'), path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'Web', 'foxy-wallet.js'), 'utf8');
    const tight = src.replace('CARD_RECORD_IN_MOST = 32, CARD_RECORD_OUT_MOST = 16', 'CARD_RECORD_IN_MOST = 32, CARD_RECORD_OUT_MOST = 1');
    const file = path.join(os.tmpdir(), 'foxy-wallet-d224-' + process.pid + '.js');
    fs.writeFileSync(file, tight);
    const had = process.env.FOXY_WALLET_JS;
    process.env.FOXY_WALLET_JS = file;
    try {
      const { R, card } = await world();
      const before = card.balance();
      const paid = await pay(R.W, card, { sats: 1000, pin: '1234' });
      const owed = R.W.cardOwed().filter((r) => r.card === card.key).reduce((n, r) => n + (r.sats || 0), 0);
      ok(tight !== src && paid.sats === 1000 && (await bal(R)) === 1000 && card.balance() + owed === before - 1000 && card.sent.filter((a) => /^b026/i.test(a)).length === 0,
         'paid once, its change made here and owed to the card, and the card asked to make none', JSON.stringify({ paid: paid.sats || paid.refused, owed, card: card.balance() }));
    } finally {
      if (had === undefined) delete process.env.FOXY_WALLET_JS; else process.env.FOXY_WALLET_JS = had;
      try { fs.unlinkSync(file); } catch (e) {}
    }
  });

  if (V !== '2.3') await section('a 3.0 card refused the room for its paid list (D210): read and its owner’s withdrawal only', async () => {
    const { H, R, card } = await world();
    const before = card.balance();
    // the card as one refused its paid list at set-up answers: byte 55 7F, and every load refused
    card.state.paid = null;
    card.tap();
    const read = await H.W.cardLook(card, { mine: true }).then((c) => c, (e) => ({ refused: e && e.card }));
    ok(!read.refused && read.info && read.info.noPaidList === true && read.balance === before, 'it is read, its money shown', JSON.stringify({ refused: read.refused, balance: read.balance }));
    card.tap();
    const paid = await pay(R.W, card, { sats: 128, pin: '1234' });
    ok(paid.refused === 'no-paid-list' && card.balance() === before && (await bal(R)) === 0, 'it pays no till, and nothing is asked of it', JSON.stringify(paid));
    const loaded = await binaryLoad(H, card, 64, { pin: '1234' }).then(() => 'loaded', (e) => e && e.card);
    ok(loaded === 'no-paid-list' && card.balance() === before, 'nothing is loaded on it', String(loaded));
    card.tap();
    const off = await H.W.cardWithdraw(card, { sats: 128, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    ok(off.amount === 128 && card.balance() < before, 'its owner takes money off it', JSON.stringify({ off: off.amount || off.refused, card: card.balance() }));
  });

  /* ---- review 2026-11-20 item 3 and T3: what ends the card's own change owed ---------------------------------------------------- */
  const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const u32 = (n) => n.toString(16).padStart(8, '0');
  const owedOf = (W, card) => W.cardOwed().filter((r) => r.card === card.key).reduce((n, r) => n + (r.sats || 0), 0);
  const changeWorld = async () => {
    const { R, card } = await world();
    const before = card.balance();
    const paid = await pay(R.W, card, { sats: 1000, pin: '1234' });
    const blinds = [].concat(...JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => Array.isArray(r.blind)).map((r) => r.blind));
    return { R, card, before, paid, blinds };
  };
  const madeUp = (blinds, dleq) => {
    let i = 0;
    return async (apdu) => {
      if (/^b027/.test(apdu)) {
        const b = blinds[i++] || blinds[0];
        return '0105' + String(b.id).slice(0, 16) + u32(b.amount) + require('crypto').randomBytes(32).toString('hex') + G + u32(0) + '9000';
      }
      if (/^b01a/.test(apdu) && dleq) return dleq(apdu);
      return undefined;
    };
  };
  for (const [name, on] of [
    ['LOAD_CHANGE answered 9000 with a piece made up, and its proof asked of the card', (blinds) => madeUp(blinds)],
    ['LOAD_CHANGE answered 9000 with a piece made up, and a proof made up for it', (blinds) => madeUp(blinds, async () => '01' + require('crypto').randomBytes(96).toString('hex') + '01' + require('crypto').randomBytes(96).toString('hex') + '9000')],
    ['LOAD_CHANGE answered 6A88 with its opening still listed', () => async (apdu) => (/^b027/.test(apdu) ? '6a88' : undefined)],
    ['LOAD_CHANGE answered 6A94 with its opening still listed', () => async (apdu) => (/^b027/.test(apdu) ? '6a94' : undefined)],
  ]) {
    await section(name, async () => {
      const { R, card, before, paid, blinds } = await changeWorld();
      const owed0 = owedOf(R.W, card);
      card.tap();
      await R.W.cardWrite(relay(card, on(blinds)), { pin: '1234' }).then(() => null, () => null);
      const owed1 = owedOf(R.W, card);
      card.tap();
      await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
      const short = (before - card.balance()) - (await bal(R)) - owedOf(R.W, card);
      ok(paid.sats === 1000 && owed0 === 24 && owed1 === 24 && owedOf(R.W, card) === 0 && short === 0,
         'the change stays owed past the relayed tap, and the next honest tap puts it on: the holder is short of nothing', JSON.stringify({ owed0, owed1, owed2: owedOf(R.W, card), short }));
    });
  }

  await section('a piece said written whose place holds no proof: the mint says it never was, and it is written again', async () => {
    const { R, card, before, blinds } = await changeWorld();
    card.tap();
    await R.W.cardWrite(relay(card, madeUp(blinds, async (apdu) => '00' + (apdu.slice(6, 8) === 'ff' ? '' : '00') + '9000')), { pin: '1234' }).then(() => null, () => null);
    const marked = JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => Array.isArray(r.blind)).map((r) => r.blind.filter((b) => b.written && b.noProof).length).reduce((a, b) => a + b, 0);
    card.tap();
    const look = await R.W.cardLook(card);
    await R.W.cardOwedCheck(look);
    const left = JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => Array.isArray(r.blind)).map((r) => r.blind.filter((b) => b.written).length).reduce((a, b) => a + b, 0);
    card.tap();
    await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    const short = (before - card.balance()) - (await bal(R)) - owedOf(R.W, card);
    ok(marked === blinds.length && left === 0 && owedOf(R.W, card) === 0 && short === 0,
       'marked, asked of the mint (unspent: never on the card), the mark let go, and the change written at the next tap', JSON.stringify({ marked, left, owed: owedOf(R.W, card), short }));
  });

  await section('change another phone wrote is not let go on the card’s word: it is found on the card by its r, or stays owed (decision 12 = A)', async () => {
    const { R, card } = await changeWorld();
    // the till's row, copied to a second phone, which writes the change
    const H2 = await funded({ sharedMint: R.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above' }, 0);
    H2.storage.setItem('foxy.flashcard.owed', R.storage.getItem('foxy.flashcard.owed'));
    card.tap();
    await H2.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    const onIt = card.balance();
    // a reader that says no opening waits and answers every LOAD_CHANGE 6A88: the card's word alone, ending nothing
    card.tap();
    await R.W.cardWrite(relay(card, async (apdu) => (/^b019/.test(apdu) ? '009000' : /^b01a/.test(apdu) ? '009000' : undefined)), { pin: '1234' }).then(() => null, () => null);
    const afterWord = owedOf(R.W, card);
    // the real card, read whole by its owner's kind of read: the piece another phone wrote is proved on it by its r
    card.tap();
    const n0 = card.sent.length;
    await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    ok(H2.W.cardOwed().length === 0 && card.balance() === onIt && afterWord === 24 && R.W.cardStuck().length === 0,
       'the card’s word that no opening waits leaves the change owed', JSON.stringify({ afterWord, owedNow: owedOf(R.W, card), card: card.balance(), was: onIt }));
    ok(owedOf(R.W, card) === 0 && card.sent.slice(n0).some((a) => /^b01a/i.test(a)),
       'and the real card’s next tap shows the piece another phone wrote on it, by its r: no longer owed', JSON.stringify({ owed: owedOf(R.W, card) }));
  });

  /* ---- review of 93d3c6b3 (card30-t3): what ends owed change, and what its owner may do ------------------------------------- */
  await section('a reader answering LOAD_CHANGE with a spent piece’s nonce ends nothing, however often the mint says spent (P5)', async () => {
    const { R, card } = await world();
    card.tap();
    const look0 = await R.W.cardLook(card);
    const spentLater = (look0.pieces || []).filter((p) => p.nonce);
    const paid = await pay(R.W, card, { sats: 1000, pin: '1234' });
    const blinds = [].concat(...JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => Array.isArray(r.blind)).map((r) => r.blind));
    let k = 0;
    const lie = relay(card, async (apdu) => {
      if (/^b027/.test(apdu)) {
        const b = blinds[k]; const p0 = spentLater[k++] || spentLater[0];
        return '0001' + String(b.id).slice(0, 16) + u32(b.amount) + p0.nonce + '02' + require('crypto').randomBytes(32).toString('hex') + u32(Number(p0.date) || 0) + '9000';
      }
      if (/^b01a/.test(apdu)) return '00' + (apdu.slice(6, 8) === 'ff' ? '' : '00') + '9000';
      return undefined;
    });
    card.tap();
    await R.W.cardWrite(lie, { pin: '1234' }).then(() => null, () => null);
    for (let i = 0; i < 3; i++) { card.tap(); const look = await R.W.cardLook(card); await R.W.cardOwedCheck(look); }
    const after = owedOf(R.W, card);
    // (two honest taps: a piece said written whose place proves another is written again at the tap after the one that finds that out)
    for (let i = 0; i < 2; i++) { card.tap(); await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null); }
    ok(paid.sats === 1000 && after === 24 && owedOf(R.W, card) === 0 && card.balance() === 1920 - 1024 + 24,
       'the change stays owed past the mint’s SPENT for those nonces, and the real card’s next taps put it on', JSON.stringify({ after, owed: owedOf(R.W, card), card: card.balance() }));
  });

  await section('change another phone wrote and its holder spent: looked for three taps, then owed and shown, and its owner gives it up (P1)', async () => {
    const { R, card } = await changeWorld();
    const R2 = await funded({ sharedMint: R.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above' }, 0);
    const blinds = [].concat(...JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => Array.isArray(r.blind)).map((r) => r.blind));
    const H2 = await funded({ sharedMint: R.mint, words: 'abandon ability able about above absent absorb abstract absurd abuse access accident' }, 0);
    H2.storage.setItem('foxy.flashcard.owed', R.storage.getItem('foxy.flashcard.owed'));
    card.tap();
    await H2.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    card.tap();
    await pay(R2.W, card, { sats: card.balance(), pin: '1234' });
    const cmds = [];
    for (let i = 0; i < 4; i++) {
      card.tap(); const n0 = card.sent.length;
      await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
      cmds.push(card.sent.slice(n0).filter((a) => /^b019/i.test(a)).length);
    }
    const stillOwed = owedOf(R.W, card);
    const gaveUp = [];
    for (const b of blinds) {
      card.tap();
      gaveUp.push(await R.W.cardGiveUp(card, { number: 0, B_: b.B_, pin: '1234' }).then(() => 'given up', (e) => 'refused ' + (e && e.card)));
    }
    const e = (JSON.parse(R.storage.getItem('foxy.cashu.log') || '[]').filter((x) => x && Number(x.changeSats) > 0)[0]) || {};
    ok(stillOwed === 24 && cmds[3] === 0 && cmds[0] === 1 && gaveUp.every((x) => x === 'given up') && owedOf(R.W, card) === 0 && e.changeState === 'given up',
       'kept owed and shown while looked for, no GET_CHANGE after three taps, and given up by its owner with the PIN: the entry says given up',
       JSON.stringify({ stillOwed, cmds, gaveUp, owed: owedOf(R.W, card), state: e.changeState }));
  });

  await section('a row an earlier build of this branch let go as gone is owed again, and written (P6)', async () => {
    const { R, card } = await changeWorld();
    const rows = JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').map((r) => (Array.isArray(r.blind) ? Object.assign({}, r, { stuck: true, why: 'gone', stuckAt: Date.now() - 40 * 864e5, blind: r.blind.map((b) => Object.assign({}, b, { why: 'gone' })) }) : r));
    R.storage.setItem('foxy.flashcard.owed', JSON.stringify(rows));
    const was = card.balance();
    card.tap();
    await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    ok(card.balance() === was + 24 && owedOf(R.W, card) === 0 && R.W.cardStuck().length === 0, 'its change goes on at the next tap', JSON.stringify({ card: card.balance(), was }));
  });

  await section('change kept for its holder (a key the till cannot show) is not let go when the card stops listing it: owed, and proved on the card by its r', async () => {
    const { R, card } = await changeWorld();
    // the till's row as one kept for the card's holder (`key`), and the change written by another phone
    const H2 = await funded({ sharedMint: R.mint, words: 'abandon ability able about above absent absorb abstract absurd abuse access accident' }, 0);
    H2.storage.setItem('foxy.flashcard.owed', R.storage.getItem('foxy.flashcard.owed'));
    const rows = JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').map((r) => (Array.isArray(r.blind) ? Object.assign({}, r, { stuck: true, why: 'key', stuckAt: Date.now(), blind: r.blind.map((b) => Object.assign({}, b, { why: 'key' })) }) : r));
    R.storage.setItem('foxy.flashcard.owed', JSON.stringify(rows));
    card.tap();
    await H2.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    // a reader says no opening waits: the card's word
    card.tap();
    await R.W.cardLook(relay(card, async (apdu) => (/^b019/.test(apdu) ? '009000' : undefined)));
    const kept = JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => Array.isArray(r.blind)).reduce((n, r) => n + r.blind.length, 0);
    card.tap();
    await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    ok(kept === 2 && owedOf(R.W, card) === 0 && R.W.cardStuck().length === 0,
       'kept after the card’s word, and ended at the next write by the proof that its pieces are on the card', JSON.stringify({ kept, owed: owedOf(R.W, card), stuck: R.W.cardStuck().length }));
  });

  /* ---- round 2 of the review of 100c7aeb: a reader that hides the opening on three taps does not strand the change -------------------- */
  await section('an opening hidden by a reader on three taps is written once the card lists it again (P7)', async () => {
    const { R, card } = await changeWorld();
    const was = card.balance();
    const hide = async (apdu) => (/^b019/.test(apdu) ? '009000' : /^b027/.test(apdu) ? '6a88' : undefined);
    for (let i = 0; i < 3; i++) { card.tap(); await R.W.cardWrite(relay(card, hide), { pin: '1234' }).then(() => null, () => null); }
    const looks = JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').map((r) => Number(r.looks) || 0)[0];
    card.tap();
    const n0 = card.sent.length;
    await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    ok(looks === 3 && card.sent.slice(n0).some((a) => /^b027/i.test(a)) && card.balance() === was + 24 && owedOf(R.W, card) === 0,
       'looked for three times, and the honest tap after writes it: the card is whole', JSON.stringify({ looks, card: card.balance(), was, owed: owedOf(R.W, card) }));
  });

  await section('after the reader, the holder’s phone puts the change on from the mint, and the till owes nothing it can show is not owed (P9)', async () => {
    const { R, card } = await changeWorld();
    const was = card.balance();
    const hide = async (apdu) => (/^b019/.test(apdu) ? '009000' : /^b027/.test(apdu) ? '6a88' : undefined);
    for (let i = 0; i < 3; i++) { card.tap(); await R.W.cardWrite(relay(card, hide), { pin: '1234' }).then(() => null, () => null); }
    // the till taps the card again before its holder: its change goes on
    card.tap();
    await R.W.cardWrite(card, { pin: '1234', change: true }).then(() => null, () => null);
    ok(card.balance() === was + 24 && owedOf(R.W, card) === 0, 'the till’s next tap with the card puts the change on, even after three hidden taps', JSON.stringify({ card: card.balance(), was, owed: owedOf(R.W, card) }));
  });

  console.log(failed ? '\n' + failed + ' failed (card ' + V + ')' : '\nall passed (card ' + V + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
