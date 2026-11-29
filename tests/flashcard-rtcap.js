'use strict';
/* flashcard-rtcap.js — the red team of b5/build29-log (M2): a phone that went away three times with no payment (a till that
 * sleeps between customers) still has a circuit kept ready at the next card tap, whatever the count of spares let go unused
 * (`warmSpareSoon`'s `trip`, `spareCapped`).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/flashcard-rtcap.js
 */
const { funded, newCard, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const H = await funded({}, 20000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 4096, { pin: '1234' });
  R.W._spareAfterMs = 0;
  // three trips away with no payment (a till phone that sleeps between customers): each return opens a spare, none used
  for (let i = 0; i < 3; i++) { R.W._resumed(30); await wait(400); await settle(); }
  R.W._resumed(30); await wait(600); await settle();
  const ready = R.W._spare();
  if (R.W._circuitAnswers) R.W._circuitAnswers('');
  const before = new Set(R.circuits.map((x) => x.circuit));
  let swaps = [];
  R.hang = (m) => { swaps.push(m.circuit || ''); return null; };
  card.tap();
  const r = await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then((x) => x, (e) => ({ refused: String(e && e.message || e) }));
  await settle();
  const got = { spareReadyAtTap: !!ready, swaps: swaps.length, paid: r.sats || r.refused };
  const good = got.spareReadyAtTap && got.paid === 1000;
  console.log((good ? 'ok    ' : 'FAIL  ') + 'after three trips away with no payment, a spare is ready at the card’s tap and the payment lands — ' + JSON.stringify(got));
  process.exit(good ? 0 : 1);
})();
