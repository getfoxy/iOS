'use strict';
/* flashcard-planted-reset.js — a card holding a piece whose mint proof fails can be emptied and reset, once its owner says yes.
 *
 *     node tests/flashcard-planted-reset.js
 *
 * Red team 2026-11-26, F3 (MEDIUM). A holder of the PIN loaded a piece no mint signed, with a proof that does not hold (made up, or
 * zeros). Its owner's EMPTY AND RESET took the real money off and left that piece put aside on the card; RESET then said "Take the money
 * off the card first." and WITHDRAW "The card holds 0 sats.", forever. Now, on the owner's own phone with the PIN, such a piece is
 * offered the same yes-and-let-go as a piece with no proof (`unchecked-drop`, with `failed`): nothing is taken before the yes, and with
 * it the card is emptied and reset. "Failed" is held to: the mint's keys for the piece's keyset are known here and its proof does not
 * hold. A piece whose keys could not be had (here: of a keyset this mint does not list) is not offered it, and stays as it was. A plain
 * WITHDRAW ALL is offered nothing: it takes the real money off and leaves such a piece where it is (`forReset`). */
const { funded, newCard, settle, wordFirst } = require('./flashcard-kit');
const { plant, quiet } = require('./card-planted-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const run = (p) => p.then((x) => ({ ok: x }), (e) => ({ e }));
const why = (r) => (r.ok ? 'ok' : (r.e && r.e.card) + ': ' + (r.e && r.e.message));
async function world(plants) {
  const H = await funded({}, 20000); quiet(H);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  for (const p of plants) await plant(H, card, Object.assign({ kind: 'b', amount: 8 }, p));
  card.tap();
  await wordFirst(H.W, card).catch(() => null);
  return { H, card };
}
const isReset = (card) => !!(card.state.record && card.state.record.set === false) || card.balance() === 0;

async function failedProof(proof, kind) {
  const label = 'a planted (' + kind + ') piece whose proof ' + (proof === 'zeros' ? 'is zeros' : 'is made up');
  const { H, card } = await world([{ proof, kind }]);
  const b0 = await H.W.balanceSats();
  card.tap();
  const r1 = await run(H.W.cardEmptyAndReset(card, { pin: '1234' }));
  ok(!r1.ok && r1.e.card === 'unchecked-drop' && r1.e.failed === true && r1.e.onlyFailed === true && r1.e.amount === 8,
     label + ': the owner is asked first, with the amount', why(r1) + ' ' + JSON.stringify(r1.e && { f: r1.e.failed, o: r1.e.onlyFailed, a: r1.e.amount }));
  ok(!r1.ok && /the mint didn’t make/.test(String(r1.e.message)) && card.balance() === 2008 && (await H.W.balanceSats()) === b0,
     label + ': said as money the mint didn’t make, and nothing is taken before the yes', String(r1.e && r1.e.message) + ' card ' + card.balance());
  /* (a proof that fails here is not the mint's word: another app's faulty proof, or a secret rebuilt from the wrong date's keys, is real
   * money. So the line keeps what becomes of it if it is real, as the mixed line does: review of b5/card-planted, fix 4) */
  ok(!r1.ok && /If it’s real, RESTORE LOST CARD in the menu brings it back after its date\.$/.test(String(r1.e.message)),
     label + ': and the line says what becomes of it if it is real (this recoverable card: RESTORE LOST CARD)', String(r1.e && r1.e.message));
  card.tap();
  const r2 = await run(H.W.cardEmptyAndReset(card, { pin: '1234', dropUnchecked: { key: r1.e.key, set: r1.e.set } }));
  await settle();
  ok(r2.ok && card.balance() === 0 && isReset(card), label + ': with the yes the card is emptied and reset', why(r2) + ' card ' + card.balance());
  ok((await H.W.balanceSats()) - b0 >= 1990, label + ': and the real 2,000 sats are in this phone (less the mint’s fee)', String((await H.W.balanceSats()) - b0));
}
// the yes is for that very set: another set, or a yes for a different card, takes nothing
async function yesHeldToSet() {
  const { H, card } = await world([{ proof: 'random' }]);
  card.tap();
  const r1 = await run(H.W.cardEmptyAndReset(card, { pin: '1234', dropUnchecked: { key: 'ab'.repeat(32), set: '00'.repeat(32) } }));
  ok(!r1.ok && r1.e.card === 'unchecked-drop' && card.balance() === 2008, 'a yes for another set lets nothing go', why(r1) + ' card ' + card.balance());
}
// both kinds at once: one yes for both, in one line naming each
async function mixed() {
  const { H, card } = await world([{ proof: 'random' }, { proof: 'none', amount: 16 }]);
  card.tap();
  const r1 = await run(H.W.cardEmptyAndReset(card, { pin: '1234' }));
  ok(!r1.ok && r1.e.card === 'unchecked-drop' && r1.e.failed === true && !r1.e.onlyFailed && r1.e.amount === 24 && /failed its check/.test(String(r1.e.message)),
     'a failed piece and an unproven one: one question for both', why(r1));
  card.tap();
  const r2 = await run(H.W.cardEmptyAndReset(card, { pin: '1234', dropUnchecked: { key: r1.e.key, set: r1.e.set } }));
  ok(r2.ok && card.balance() === 0 && isReset(card), 'and with the yes the card is emptied and reset', why(r2) + ' card ' + card.balance());
}
// a piece of a keyset whose keys this phone cannot have: not failed, never offered the let-go, and nothing is taken
async function keysUnknown() {
  const { H, card } = await world([{ proof: 'random', keyset: '00ab12cd34ef5678' }]);
  const b0 = await H.W.balanceSats();
  card.tap();
  const r1 = await run(H.W.cardEmptyAndReset(card, { pin: '1234' }));
  ok(!r1.ok && r1.e.card !== 'unchecked-drop' && !r1.e.failed, 'a piece whose keys cannot be had is not offered the let-go', why(r1));
  // (it stays where it was before this change: left on the card, the real money taken off, and RESET refused while it is there)
  ok(card.balance() === 8 && r1.e.card === 'has-money' && (await H.W.balanceSats()) - b0 >= 1990, 'it stays on the card, as before; the real money comes off',
     'card ' + card.balance() + ' ' + why(r1));
}

// WITHDRAW ALL asks nothing new: the real money comes off, the failed piece stays on the card, put aside (the offer is EMPTY AND RESET's)
async function withdrawAll() {
  const { H, card } = await world([{ proof: 'random' }]);
  const b0 = await H.W.balanceSats();
  card.tap();
  const r = await run(H.W.cardWithdraw(card, { pin: '1234' }));
  await settle();
  ok(r.ok && card.balance() === 8 && (await H.W.balanceSats()) - b0 >= 1990,
     'WITHDRAW ALL asks nothing about a piece whose proof fails: the real money comes off, and that piece stays on the card', why(r) + ' card ' + card.balance());
}

(async () => {
  const only = process.env.FOXY_ONLY;
  if (!only || only === 'withdraw') await withdrawAll();
  if (!only || only === 'random') await failedProof('random', 'b');
  if (!only || only === 'zeros') await failedProof('zeros', 'b');
  if (!only || only === 'noPoint') await failedProof('random', 'c');
  if (!only || only === 'set') await yesHeldToSet();
  if (!only || only === 'mixed') await mixed();
  if (!only || only === 'keys') await keysUnknown();
  console.log('\n' + (failed ? failed + ' flashcard-planted-reset check(s) failed' : 'all flashcard-planted-reset checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
