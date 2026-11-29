'use strict';
/* flashcard-swap-again.js: a card payment's swap sent again on another circuit when the first has said nothing (Build 29).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/flashcard-swap-again.js
 *
 * On a phone (2026-11-28) a card payment's POST /v1/swap went on a Tor circuit still being opened, which was never answered on, and the
 * payment sat at CHECKING for 6 to 26 s. Now the very same swap (the same inputs and outputs, the card's signature over them) is sent
 * again on another circuit after CARD_SWAP_AGAIN_MS (3 s) and the first answer that is the swap made is taken (08a-flashcard.js
 * `cardSwapHedged`). With the stand-in mint's per-request control (`hang`), each with the books off by 0, the payment written once,
 * nothing marked failed, and no asking-again timer left:
 *   1  the first circuit silent: the second answers, a little after 3 s;
 *   2  the first reaches the mint and answers late (4.5 s): the second is refused (its outputs signed already), the first's answer taken;
 *   3  both answer close together (the first at 3.2 s): one payment;
 *   4  the first's transport fails late, after the second answered: let go, nothing changes;
 *   5  a first that answers in time: no second asking at all;
 *   6  the mint refuses the swap (the second refused, the first's transport failed): nothing is taken, nothing written as paid;
 *   7  the job's own circuit not answered on yet and the till's invoice circuit answered: the swap goes first on the answered one.
 */
const { funded, newCard, binaryLoad, settle, history, OTHER_WORDS } = require('./flashcard-kit');
const { booksWrong } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const booksGood = (name, ...pages) => {
  const wrong = [];
  pages.forEach((c) => booksWrong(c).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books are off by 0', wrong.join(' | '));
};

async function world() {
  const H = await funded({}, 20000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 4096, { pin: '1234' });
  return { H, R, card };
}
/* R takes `sats` from the card with `plan(n)` deciding the n-th swap request's fate (null: as any other). Resolves what the payment
 * answered, how long it took, and how many swaps were sent. */
async function payWith(R, card, sats, plan) {
  let n = 0;
  const swaps = [];
  R.hang = (m) => { n += 1; swaps.push(m.circuit || ''); return plan(n, m); };
  card.tap();
  const began = Date.now();
  const r = await R.W.cardPay(card, { sats, pin: '1234' }).then((x) => x, (e) => ({ refused: (e && (e.card || e.message)) || String(e) }));
  const ms = Date.now() - began;
  return { r, ms, swaps };
}
const paidEntries = (R, sats) => history(R).filter((e) => e && e.dir === 'in' && !e.failed && e.state !== 'failed' && Number(e.sats) === sats);
const failedEntries = (R) => history(R).filter((e) => e && (e.failed || e.state === 'failed'));

(async () => {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { const s = a.join(' '); if (/swap/.test(s)) lines.push(s); orig(...a); };
  const cases = [
    ['1 the first circuit silent', (n) => (n === 1 ? { reach: false } : null), (x) => x.ms >= 2900 && x.ms < 6000 && x.swaps.length === 2],
    ['2 the first answers late (4.5 s), the second refused as signed already', (n) => (n === 1 ? { reach: true, answerAfter: 4500 } : null), (x) => x.ms >= 4400 && x.swaps.length === 2],
    ['3 both answer close together', (n) => (n === 1 ? { reach: true, answerAfter: 3200 } : null), (x) => x.swaps.length === 2],
    ['4 the first fails late, after the second answered', (n) => (n === 1 ? { reach: false, failAfter: 4500 } : null), (x) => x.ms < 4400 && x.swaps.length === 2],
    ['5 a first that answers in time', (n) => (n === 1 ? { reach: true, answerAfter: 800 } : null), (x) => x.swaps.length === 1],
  ];
  for (const [name, plan, shape] of cases) {
    const { H, R, card } = await world();
    const had = card.balance();
    const x = await payWith(R, card, 1000, plan);
    // (the loser's late answer, and any timer, have had their time)
    await wait(2500); await settle();
    R.hang = null;
    const once = paidEntries(R, 1000);
    ok(!x.r.refused && x.r.sats === 1000 && shape(x), name + ': paid, as the timing says', JSON.stringify({ r: x.r.refused || x.r.sats, ms: x.ms, swaps: x.swaps.length }));
    ok(once.length === 1 && !failedEntries(R).length && (await R.W.balanceSats()) === 1000, name + ': the payment written once, nothing failed, the till holds 1,000',
       JSON.stringify({ entries: once.length, failed: failedEntries(R).length, bal: await R.W.balanceSats() }));
    ok(card.balance() < had && R.W._askAgainOpen() === 0, name + ': the card paid, and no asking-again timer is left', JSON.stringify({ card: card.balance(), open: R.W._askAgainOpen() }));
    if (x.swaps.length === 2) ok(x.swaps[0] !== x.swaps[1], name + ': the second went on another circuit', JSON.stringify(x.swaps));
    booksGood(name, R, H);
  }

  /* ---- 7: the job's own circuit not answered on yet, the till's invoice circuit answered: the first asking goes on the answered one ---- */
  {
    const { H, R, card } = await world();
    await R.W.invoice(1000, '');
    await settle();
    const asked = R.circuits.filter((x) => /\/v1\/mint\/quote\/bolt11/.test(x.path) && x.circuit).slice(-1)[0];
    const road = asked ? asked.circuit : '';
    // (only that one noted as answered on: the job's own, a spare opened beside it, has not been yet)
    R.W._circuitAnswers(road);
    const x = await payWith(R, card, 1000, () => null);
    await settle();
    ok(!!road && !x.r.refused && x.swaps[0] === road && x.swaps.length === 1 && paidEntries(R, 1000).length === 1,
       '7 the job\u2019s own circuit not answered on yet: the swap goes first on the invoice\u2019s, which was, and is paid once', JSON.stringify({ road, swaps: x.swaps, r: x.r.refused || x.r.sats }));
    booksGood('7 on the answered circuit', R, H);
  }

  /* ---- 6: the mint refuses ----------------------------------------------------------------------------------------------------- */
  {
    const { H, R, card } = await world();
    R.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? '400\n{"code":11001,"detail":"Token already spent"}' : null);
    const x = await payWith(R, card, 1000, (n) => (n === 1 ? { reach: false, failAfter: 4500 } : null));
    await wait(1500); await settle();
    R.fate = null; R.hang = null;
    ok(!!x.r.refused && x.swaps.length >= 2, '6 the mint refuses: the payment is refused, after both askings', JSON.stringify({ r: x.r.refused || x.r.sats, swaps: x.swaps.length }));
    ok(!paidEntries(R, 1000).length && (await R.W.balanceSats()) === 0 && R.W._askAgainOpen() === 0, '6 nothing written as paid, nothing held here, no timer left',
       JSON.stringify({ entries: paidEntries(R, 1000).length, bal: await R.W.balanceSats() }));
    booksGood('6 the mint refuses', R, H);
  }

  console.log = orig;
  orig(failed ? failed + ' failed' : 'all pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
