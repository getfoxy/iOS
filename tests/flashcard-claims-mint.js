'use strict';
/* flashcard-claims-mint.js: nothing the card side says is evidence that money may be let go; only this phone's own record and the mint.
 *
 *     node tests/flashcard-claims-mint.js            (a card of 2.3)
 *     FOXY_CARD_VERSION=3.0 node tests/flashcard-claims-mint.js
 *
 *   1. The mint answers the card's swap 429 after the card signed: the payment is kept and made at a later try, never dropped.
 *   2. The mint retires its keyset while the card signs: the signature binds outputs the mint no longer signs, so that money is lost for
 *      good by the protocol; it must be said, never hidden.
 *   3. A device that replays the card's earlier reads and answers SPEND_ALL_AGAIN "no such signature" at tap after tap: the claim stays,
 *      and the real card's next tap finishes the payment.
 *   4. The card's own change owed to it is not let go because a tap says no opening is waiting for it.
 */
const { funded, newCard, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const V = (/^3\.[012]$/.test(process.env.FOXY_CARD_VERSION || '') ? process.env.FOXY_CARD_VERSION : '2.3');
const bal = (c) => c.W.balanceSats();
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.stack) || String(e)); } };
function relay(card, on) {
  const r = Object.create(card);
  r.send = async (apdu) => { const said = await on(String(apdu).toLowerCase(), card); return said === undefined ? card.send(apdu) : said; };
  return r;
}
async function world() {
  const H = await funded({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' }, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 1536 + 256 + 128, { pin: '1234' });
  card.tap();
  return { H, R, card };
}

(async () => {
  console.log('a card of software ' + V);

  await section('a swap answered 429 after the card signed', async () => {
    const { H, R, card } = await world();
    const before = card.balance();
    H.mint.refuseSwaps(1, 429, 'Too many requests');
    const got = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card, msg: e && e.message }));
    ok(card.balance() === before - 1024, 'the card signed and burned the 1024', JSON.stringify(got));
    await settle();
    for (let i = 0; i < 3 && (await bal(R)) < 1024; i++) {
      try { await R.W.connect(R.mint.url || undefined); } catch (e) { /* the wallet's own retries */ }
      await settle();
      card.tap();
      await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then(() => null, () => null);
    }
    ok((await bal(R)) === 1024 && card.balance() === before - 1024, 'a later try makes the same signed swap: the receiver is paid once, nothing lost',
       JSON.stringify({ r: await bal(R), card: card.balance(), first: got }));
  });

  await section('the mint’s keyset retired while the card signs', async () => {
    const { H, R, card } = await world();
    const before = card.balance();
    let rotated = false;
    const turn = relay(card, async (apdu) => { if (/^b024/.test(apdu) && !rotated) { rotated = true; H.mint.rotate(); } return undefined; });
    const got = await R.W.cardPay(turn, { sats: 1024, pin: '1234' }).then((x) => x, (e) => e);
    const said = got && (got.message || '') + ' ' + (got.card || '');
    const burned = card.balance() === before - 1024;
    ok(rotated && burned, 'the card signed with outputs on the keyset the mint has just retired', JSON.stringify({ burned, card: got && got.card }));
    /* (review 2026-11-20, T2: the card's SIG_ALL signature is over the outputs' amounts and blinded messages, not their keyset, NUT-11: the same
     * signed swap is posted again on the keyset active now, and is the payment) */
    ok(got && got.sats === 1024 && (await bal(R)) === 1024 && R.W.cardAskedOpen() + R.W.cardTaken().length === 0,
       'the same signed swap is posted on the keyset active now: the receiver is paid once, nothing kept open', JSON.stringify({ sats: got && got.sats, said, r: await bal(R) }));
  });

  await section('a payment’s pieces spent by its own swap, the record of that swap gone (T1)', async () => {
    const { R, card } = await world();
    const before = card.balance();
    // the swap reaches the mint and is made, its answer lost; the record of it is gone (a store that lost it)
    R.hang = () => ({ reach: true });
    const first = await Promise.race([R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card })), new Promise((r) => setTimeout(() => r({ refused: 'still out' }), 300))]);
    R.hang = null;
    R.storage.setItem('foxy.cashu.swaps', '[]');
    const s1 = await R.W.cardSettle();
    ok(card.balance() === before - 1024 && (await bal(R)) === 1024 && R.W.cardTaken().length === 0 && s1.some((x) => x.state === 'paid'),
       'its outputs are found signed by their blinded messages, and it is filed as a lost answer: paid once', JSON.stringify({ first: first.refused || first.sats, s1, r: await bal(R), taken: R.W.cardTaken().length }));
  });

  await section('a payment’s pieces spent by another swap, its own outputs never signed (T1)', async () => {
    const { H, R, card } = await world();
    const R2 = await funded({ sharedMint: H.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above' }, 0);
    const before = card.balance();
    // a copy of the card as it is now, with the pieces it is about to sign for still on it
    const twin = card.copy();
    // this till's swap never reaches the mint, so nothing of it is made; the card has signed for this till's outputs
    R.hang = () => ({ reach: false, failAfter: 30 });
    const first = await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    R.hang = null;
    // two minutes on: the record of a request the mint never got is let go by the recovery, as it is after that long
    const realNow = R.window.Date.now.bind(R.window.Date);
    R.window.Date.now = () => realNow() + 3 * 60 * 1000;
    await R.W.recoverSwaps();
    // the copy pays another till with the same pieces: the mint spends them in that swap, with that till's outputs
    twin.tap();
    const other = await R2.W.cardPay(twin, { sats: 1024, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    const s1 = await R.W.cardSettle();
    const s2 = await R.W.cardSettle();
    ok(card.balance() === before - 1024 && first.refused && other.sats === 1024 && R.W.cardTaken().length === 1
       && s1.some((x) => x.state === 'spent-unrestored') && s2.some((x) => x.state === 'spent-unrestored') && (await bal(R)) === 0,
       'not closed on the mint’s word: kept, said as spent and not found, and asked again only now and then', JSON.stringify({ first, other: other.sats || other.refused, s1, s2, taken: R.W.cardTaken().length }));
  });

  await section('the mint’s keyset retired while the card signs, and the answer to the swap posted again lost', async () => {
    const { H, R, card } = await world();
    const before = card.balance();
    let rotated = false, swaps = 0;
    const turn = relay(card, async (apdu) => { if (/^b024/.test(apdu) && !rotated) { rotated = true; H.mint.rotate(); } return undefined; });
    // the first post is refused (the keyset retired); the second, on the keyset active now, is made by the mint and its answer lost
    R.hang = () => { swaps += 1; return swaps === 2 ? { reach: true, failAfter: 50 } : null; };
    const got = await R.W.cardPay(turn, { sats: 1024, pin: '1234' }).then((x) => x, (e) => e);
    R.hang = null;
    await R.W.recoverSwaps();
    await settle();
    const s1 = await R.W.cardSettle();
    await settle();
    ok(swaps >= 2 && card.balance() === before - 1024 && (await bal(R)) === 1024 && R.W.cardTaken().length === 0,
       'the swap’s record finds the outputs by their blinded messages, signed in the keyset active now: paid once, nothing kept open',
       JSON.stringify({ swaps, first: got && (got.sats || got.card), s1, r: await bal(R), taken: R.W.cardTaken().length }));
  });

  await section('the mint’s keyset retired while the card signs, and no keyset of the unit active', async () => {
    const { H, R, card } = await world();
    const before = card.balance();
    let rotated = false;
    const turn = relay(card, async (apdu) => { if (/^b024/.test(apdu) && !rotated) { rotated = true; H.mint.rotate(); } return undefined; });
    // the mint lists no active sat keyset (its keysets read again after the refusal say so)
    R.fate = (m) => {
      if (new URL(m.url).pathname !== '/v1/keysets') return null;
      return '200\n' + JSON.stringify({ keysets: H.mint.retiredIds().map((id) => ({ id, unit: 'sat', active: false, input_fee_ppk: 0 })) });
    };
    const got = await R.W.cardPay(turn, { sats: 1024, pin: '1234' }).then((x) => x, (e) => e);
    ok(card.balance() === before - 1024 && got && got.card === 'no-keyset' && R.W.cardTaken().length === 1 && (await bal(R)) === 0,
       'said as no keyset to sign it on, and what the card signed is kept on file', JSON.stringify({ card: got && got.card, msg: got && got.message, taken: R.W.cardTaken().length }));
    const s1 = await R.W.cardSettle();
    ok(s1.some((x) => x.state === 'no-keyset') && R.W.cardTaken().length === 1, 'the next settling says the same, and keeps it', JSON.stringify(s1));
    R.fate = null;
    const s2 = await R.W.cardSettle();
    ok(s2.some((x) => x.state === 'paid') && (await bal(R)) === 1024 && R.W.cardTaken().length === 0, 'once the mint has a keyset active again, the settling posts it there: paid once', JSON.stringify(s2));
  });

  await section('a device replaying the card’s reads and denying the signature', async () => {
    const { R, card } = await world();
    const before = card.balance();
    // the card's own answers to a read before the payment, kept by a device
    const tape = {};
    const rec = relay(card, async (apdu, c) => { const a = await c.send(apdu); if (!/^b0(22|23|24|25|26|40|44|30)/.test(apdu)) tape[apdu] = a; return a; });
    await R.W.cardLook(rec);
    card.tap();
    card.loseSignature(1);
    await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then(() => null, (e) => e);
    ok(R.W.cardAskedOpen() === 1 && card.balance() === before - 1024, 'the card signed, its answer lost');
    for (let i = 0; i < 4; i++) {
      card.tap();
      const fake = relay(card, async (apdu) => (/^b025/.test(apdu) ? '6a88' : (tape[apdu] !== undefined && !/^b0(40|44)/.test(apdu) ? tape[apdu] : undefined)));
      await R.W.cardPay(fake, { sats: 1024, pin: '1234' }).then(() => null, () => null);
    }
    ok(R.W.cardAskedOpen() >= 1 || (await bal(R)) === 1024, 'after four taps of the device the payment’s claim is still kept', String(R.W.cardAskedOpen()));
    card.tap();
    await R.W.cardPay(card, { sats: 1024, pin: '1234' }).then(() => null, () => null);
    ok((await bal(R)) >= 1024 && card.balance() >= before - 1024 - 1024 && (await bal(R)) === before - card.balance(),
       'and the real card’s next tap has the signature: the receiver holds every sat the card gave', JSON.stringify({ r: await bal(R), taken: before - card.balance() }));
  });

  // (every card: a card's word that no opening waits ends nothing, on 2.3 as on 3.0, the owner's decision 12 = A)
  await section('owed change and a tap that lists no opening', async () => {
    const { R, card } = await world();
    const paid = await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    const owed = () => R.W.cardOwed().filter((r) => r.card === card.key).reduce((n, r) => n + (r.sats || 0), 0);
    const was = owed();
    ok(paid.sats === 1000 && was > 0, 'a payment with the card’s change: the change is owed to the card', JSON.stringify({ paid: paid.sats, owed: was }));
    card.tap();
    const none = relay(card, async (apdu) => (/^b019/.test(apdu) ? '009000' : undefined));
    await R.W.cardWrite(none, { pin: '1234' }).then(() => null, () => null);
    ok(owed() === was, 'a tap that says no opening waits does not let the owed change go', JSON.stringify({ owed: owed(), was }));
    card.tap();
    await R.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
    ok(card.balance() === 1920 - 1024 + was, 'and the real card’s next tap takes it', JSON.stringify({ card: card.balance(), owed: owed() }));
  });

  console.log(failed ? '\n' + failed + ' failed (card ' + V + ')' : '\nall passed (card ' + V + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
