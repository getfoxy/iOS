'use strict';
/* flashcard-giveup-unlisted.js: change this phone owes a card that the card no longer lists is its owner's to give up, by hand, on the card's
 * own screen, with the PIN (the owner's decision 12 = A: a card's word ends nothing, and its owner may give the change up).
 *
 *     node tests/flashcard-giveup-unlisted.js            (a card of 2.3)
 *     FOXY_CARD_VERSION=3.0 node tests/flashcard-giveup-unlisted.js
 *
 * The phone that owns the card is paid by it (so it owes the card its change); another phone writes that change on, and the holder spends
 * everything on the card at a till. The card lists no opening now, and this phone cannot find the pieces on it. Its card screen offers
 * GIVE UP THIS CHANGE for each output, the existing screen and button, one sentence more, and the card's PIN on the PIN pad; the tap gives
 * it up here (nothing is sent to the card), and the payment's entry says so. */
const { funded, newCard, binaryLoad, OTHER_WORDS, settle } = require('./flashcard-kit');
const { appOn, until, pad, card: cardUi, vals } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const V = (/^3\.[012]$/.test(process.env.FOXY_CARD_VERSION || '') ? process.env.FOXY_CARD_VERSION : '2.3');

(async () => {
  console.log('a card of software ' + V);
  const H = await funded({}, 30000);
  const R2 = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const c = newCard(H);
  c.tap(); await H.W.cardSetUp(c, { pin: '1234' });
  await binaryLoad(H, c, 1920, { pin: '1234' });
  // the owner's phone is paid by its card, and owes it its change
  c.tap();
  const paid = await H.W.cardPay(c, { sats: 1000, pin: '1234' });
  const owed = () => H.W.cardOwed().filter((r) => r.card === c.key).reduce((n, r) => n + (r.sats || 0), 0);
  ok(paid.sats === 1000 && owed() === 24, 'the owner’s phone is paid by its card, and owes it 24 of change', JSON.stringify({ paid: paid.sats, owed: owed() }));
  // another phone writes the change on, and the holder spends everything on the card
  const H2 = await funded({ sharedMint: H.mint, words: 'abandon ability able about above absent absorb abstract absurd abuse access accident' }, 0);
  H2.storage.setItem('foxy.flashcard.owed', H.storage.getItem('foxy.flashcard.owed'));
  c.tap();
  await H2.W.cardWrite(c, { pin: '1234' }).then(() => null, () => null);
  c.tap();
  await R2.W.cardPay(c, { sats: c.balance(), pin: '1234' }).then(() => null, () => null);
  ok(c.balance() === 0 && owed() === 24, 'another phone put the change on and the holder spent it all: the card is empty, and this phone still owes 24', JSON.stringify({ card: c.balance(), owed: owed() }));

  const owner = appOn(H);
  owner.price = 60000;
  H.nfc = c;
  owner.goFlashcard();
  await until('the card to be read', () => owner.state.fc && owner.state.fc.key === c.key);
  await settle();
  let v = vals(owner);
  const rows = v.fcChangeRows.map((r) => r.name);
  ok(rows.length === 2 && rows.every((n) => /^GIVE UP THIS CHANGE \(/.test(n)), 'its screen offers GIVE UP THIS CHANGE for each output the card no longer lists', rows.join(' | '));
  const first = (owner.state.fc.unlisted || [])[0];
  const price = owner.fcPrice(first.amount, 'sat');
  v.fcChangeRows[0].tap();
  ok(cardUi(owner) && cardUi(owner).title === 'GIVE UP THIS CHANGE?' && /^The card no longer lists this change\. The .* of this change will be gone for good: nothing can put it on the card\.$/.test(cardUi(owner).reason)
     && cardUi(owner).has('GIVE UP ' + price),
     'tapped: the same screen, with one sentence more, and GIVE UP with its amount', cardUi(owner) && cardUi(owner).reason);
  cardUi(owner).press('GIVE UP ' + price);
  ok(pad(owner) && pad(owner).title === 'CARD PIN' && pad(owner).cta === 'GIVE UP ' + price, 'and the card’s PIN on the PIN pad, even on the owner’s phone: nothing is sent to the card to prove its owner', pad(owner) && pad(owner).cta);
  c.tap();
  pad(owner).type('1234');
  await until('the change to be given up', () => owner.toasts.indexOf('The change is given up.') >= 0);
  await settle();
  v = vals(owner);
  ok(owed() === 24 - first.amount && v.fcChangeRows.length === 1, 'that output is given up, and the other is still offered', JSON.stringify({ owed: owed(), rows: v.fcChangeRows.map((r) => r.name) }));
  const e = (JSON.parse(H.storage.getItem('foxy.cashu.log') || '[]').filter((x) => x && x.hash === paid.hash)[0]) || {};
  ok(e.changeState === 'given up', 'the payment’s entry says its change was given up', String(e.changeState));
  // a wrong PIN gives up nothing
  v.fcChangeRows[0].tap();
  const p2 = owner.fcPrice((owner.state.fc.unlisted || [])[0].amount, 'sat');
  cardUi(owner).press('GIVE UP ' + p2);
  c.tap();
  pad(owner).type('9999');
  await until('the wrong PIN to be said', () => !!cardUi(owner) && /PIN/i.test(String(cardUi(owner).title || '') + String(cardUi(owner).reason || '')));
  ok(owed() === 24 - first.amount, 'a wrong PIN gives up nothing', String(owed()));

  console.log(failed ? '\n' + failed + ' failed (card ' + V + ')' : '\nall passed (card ' + V + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
