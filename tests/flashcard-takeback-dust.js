'use strict';
/* flashcard-takeback-dust.js — RESTORE LOST CARD with one date's pieces worth less than the mint's fee.
 *
 *     node tests/flashcard-takeback-dust.js
 *
 * A one-signature card's pieces come back date by date. A date whose pieces are worth no more than the mint charges to take
 * them in (here one sat at a mint charging 100 ppk) was refused as `not-enough`, and that refusal ended the whole RESTORE:
 * the other dates were never taken back. Now such a date is counted as dust and the rest come back, as `cdTakeBack` does. */
const { funded, newCard } = require('./flashcard-kit');

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : '\n      ' + detail));
};

(async () => {
  const H = await funded({ feePpk: 100 }, 20000);
  const W = H.W;
  const card = newCard(H);
  card.tap();
  await W.cardSetUp(card, { pin: '1234', recoverable: true });
  const realNow = H.window.Date.now;
  const base = realNow();
  // the first date, thirty days back: three sats on, one paid away, one one-sat piece left
  H.window.Date.now = () => base - 30 * 86400 * 1000;
  card.tap();
  const l1 = await W.cardLook(card, { short: true });
  await W.cardKeysAsk(card, l1, '1234');
  await W.cardPrepare(l1, 2);
  card.tap();
  await W.cardWrite(card, { pin: '1234' });
  card.tap();
  await W.cardPay(card, { amount: 1, pin: '1234' });
  // the second, sixteen days back: 4,096 sats
  H.window.Date.now = () => base - 16 * 86400 * 1000;
  card.tap();
  const l2 = await W.cardLook(card, { short: true });
  await W.cardKeysAsk(card, l2, '1234');
  await W.cardPrepare(l2, 4096);
  card.tap();
  await W.cardWrite(card, { pin: '1234' });
  H.window.Date.now = realNow;

  const before = await W.balanceSats();
  let err = null, got = null;
  try { got = await W.cardTakeBack(card.key); } catch (e) { err = e; }
  const after = await W.balanceSats();
  check('RESTORE is not ended by a date worth less than the fee', !err, err && (err.card + ' ' + err.message));
  check('the other date comes back', after - before >= 4000, 'gained ' + (after - before));
  check('and the dust is said as dust', !!got && got.dust >= 1, JSON.stringify(got));

  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
