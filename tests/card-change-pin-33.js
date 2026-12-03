'use strict';
/* card-change-pin-33.js — change a card 3.3 is owed is never put on by a tap with no PIN; PICKUP MONEY puts it on under the PIN, by the
 * fast load (the keeper, 2026-12-03).
 *
 *     node tests/card-change-pin-33.js
 *
 * A card 3.3 pays a till with no route and makes its own change (two openings owed); the till posts; a stranger's phone reads the card,
 * and the mint's answers are kept for it. Then:
 *   1. a tap with no PIN (a read, or "Tap again") puts none of it on: the openings stay owed, and the read says the card waits for change
 *      only its PIN puts on (`cardChangeWaits`, what lights PICKUP MONEY at the till; nothing more is read for it);
 *   2. "Tap to search" with the PIN puts it on by the fast load: GET_CHANGE P2 = 01 (each opening's nonce and r, under the PIN),
 *      LOAD_CHANGE P2 = 12 with C ‖ e ‖ s, and no KEYSET_KEYS; the openings close and the card holds the 24;
 * A card before 3.3 keeps putting owed change on at any tap (tests/flashcard-offline-change.js); a payment's own change in its own tap
 * (the hold-through) is not owed change and is not touched (tests/flashcard-hold-through.js). */
const { funded, newCard, settle, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : '  (' + detail + ')'));
  if (!good) failed += 1;
};
const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const count = (card, ins, p2) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins && (p2 === undefined || a.slice(6, 8) === p2)).length;
const pending = (card) => card.state.openings.filter((x) => x.state === 'pending');
const pickupRows = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.pickup') || '[]');
const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });

async function binaryLoad(ctx, card, sats) {
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  const u = seen.record.unit === 'usd' ? 'usd' : 'sat';
  const units = Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) });
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, { pin: '1234' });
}

(async () => {
  const H = await funded({}, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const B = await funded({ sharedMint: H.mint, words: THIRD }, 0);
  const card = newCard(H, undefined, { version: '3.3' });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 1024);
  // the card pays 1,000 with no route: its own change, 16 + 8, owed
  offline(R);
  card.tap();
  const paid = await R.W.cardPay(card, { sats: 1000, pin: '1234', offline: true }).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message) }));
  ok(paid.kept === true && pending(card).length === 2, 'a card 3.3 pays offline and owes itself two pieces of change', JSON.stringify({ kept: paid.kept, refused: paid.refused, owed: pending(card).length }));
  online(R);
  await R.W.claimUnclaimed();
  await settle();
  // a stranger's phone reads it; the mint's answers are kept for the card once the tap is over
  online(B);
  card.tap();
  await B.W.cardLook(card);
  await settle();
  ok(pickupRows(B).length === 1, 'the mint’s answers for the card’s change are kept on the stranger’s phone', String(pickupRows(B).length));

  // 1. no PIN: nothing put on
  card.tap(); card.sent.length = 0;
  const seen = await B.W.cardLook(card);
  ok(card.balance() === 0 && pending(card).length === 2 && count(card, '27') === 0, '1  a read with no PIN puts none of the owed change on', JSON.stringify({ bal: card.balance(), owed: pending(card).length }));
  ok(B.W.cardChangeWaits(seen) === true, '1b the read says the card waits for change only its PIN puts on (PICKUP MONEY lit)');
  card.tap(); card.sent.length = 0;
  const tapAgain = await B.W.cardChangePickup(card);
  ok(tapAgain.amount === 0 && card.balance() === 0 && pending(card).length === 2, '1c nor does "Tap again" with no PIN', JSON.stringify({ put: tapAgain.amount }));

  // 2. PICKUP MONEY's "Tap to search", with the PIN: the fast load
  card.tap(); card.sent.length = 0;
  const t0 = Date.now();
  const r = await B.W.cardQrSearch(card, { pin: '1234', only: card.key });
  const held = Date.now() - t0;
  ok(r.change && r.change.amount === 24 && card.balance() === 24 && pending(card).length === 0, '2  "Tap to search" with the PIN puts the 24 on', JSON.stringify({ change: r.change, bal: card.balance() }));
  ok(count(card, '19', '01') >= 1 && count(card, '27', '12') === 2 && count(card, '38') === 0,
    '2b by the fast load: GET_CHANGE P2 = 01, LOAD_CHANGE P2 = 12 twice, no KEYSET_KEYS', JSON.stringify({ fastGet: count(card, '19', '01'), fastLoad: count(card, '27', '12'), keys: count(card, '38') }));
  ok(pickupRows(B).length === 0, '2c and the kept answers are let go');
  console.log('      held in the stand-in: ' + held + ' ms for the search tap with two pieces of change');

  console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
