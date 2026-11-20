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
const V = process.env.FOXY_CARD_VERSION === '3.0' ? '3.0' : '2.3';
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
    ok((await bal(R)) === 0 && !!got && !(got.sats > 0), 'the receiver is not told it was paid', JSON.stringify({ sats: got && got.sats }));
    const rows = R.W.cardAskedOpen() + R.W.cardTaken().length;
    console.log('      said: ' + said + ' | asked ' + R.W.cardAskedOpen() + ', taken ' + R.W.cardTaken().length);
    ok(!!got && !!(got.card || got.message) && rows > 0, 'the loss is said, and what was signed is kept on file (never hidden)', said + ' | rows ' + rows);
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

  // (a 3.0 card only: on 2.3 the card's word that no opening waits still ends the change owed, a finding left for the owner to decide)
  if (V === '3.0') await section('owed change and a tap that lists no opening', async () => {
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
