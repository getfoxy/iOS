'use strict';
/* neon-card-speed.js — the host's own card speed wins of the neon audit (build 3), on a 3.1 card.
 *
 *     node tests/neon-card-speed.js
 *
 *   P12  PERF-CARD-12: a payment's signature is checked once (one Schnorr check, not two); the swap's row is written once between the
 *        card's change and its SIGN, not once a piece and again; a set-up asks the card's PIN key once (GET_NONCE P1 = 1), the claim
 *        using the one the PIN was sealed to; the change proved in a tap comes off its row in one write
 *   P14  PERF-CARD-14: a 3.1 card's asking is 0.57 s for the seconds a wait holds it (the 40 s cap as it was; given up at the slow pace),
 *        its held asking 570 ms,
 *        and its pieces' floor 115 ms; a 3.0 card's are as they were
 *   P10  (tests/flashcard-whole-c.js) PERF-CARD-10: the two forms timed on a card, the faster kept
 *
 * What these run, in 08a-flashcard.js: cardSignGroup, cardOwnerCSeal, cardOwnerCSend, cardLoadChange, cardTakeOnce, cardWaitSeconds,
 * cardWaitUnitsMost, cardSignSeconds, CARD_SIGN_SECONDS_31, cardHoldAskingMs, CARD_HOLD_ASKING_MS_31, cardInfoIs31, cardIs31,
 * cardPieceMeasured, cardProvedMs, CARD_PIECE_LEAST_31; and through flashcard-whole-c.js cardWholeC, cardFormPick, cardProvedApdu,
 * sendProved, CARD_FORM_PROBE, CARD_FORM_EDGE_MS.
 */
const { funded, newCard, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const infoHex = (v) => v + '80' + '00' + '00' + '80' + 'ff' + '01' + '04' + '03' + '00' + '01' + '00000000' + '01' + '00000000'.repeat(3) + '00'
  + '00000000'.repeat(3) + '00' + '01' + '00000000' + '01' + '00' + '00' + '00000000' + 'ff' + '03' + '012c';

async function binaryLoad(ctx, card, sats, o) {
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  const u = seen.record.unit === 'usd' ? 'usd' : 'sat';
  const units = Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) });
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, { pin: o.pin });
}
// every write of a storage key whose name has `part` in it, from now until `stop()`
function writesOf(ctx, part) {
  const S = ctx.window.Storage.prototype;
  const real = S.setItem;
  const seen = [];
  S.setItem = function (k, v) { if (String(k).indexOf(part) >= 0) seen.push(String(k)); return real.call(this, k, v); };
  return { seen, stop: () => { S.setItem = real; } };
}

(async () => {
  const H = await funded({}, 12000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);

  console.log('P12  checked once, written once');
  {
    const card = newCard(H, undefined, { version: '3.1' });
    card.sent.length = 0;
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    const nonces = card.sent.filter((a) => /^b04401/.test(a)).length;
    // (one for the sealed SET_PIN and one for the sealed VERIFY, each a nonce good once; none more for the claim's c)
    ok(nonces === 2, 'P12: a set-up asks the card’s PIN key for its two sealed commands and not again for the claim (GET_NONCE P1 = 1)', 'asked ' + nonces);
    await binaryLoad(H, card, 1024, { pin: '1234' });
    card.tap();
    const CT = R.window.CashuTS;
    let checks = 0;
    R.window.CashuTS = new Proxy(CT, { get(t, k) {
      const v = t[k];
      if (k !== 'isP2PKSpendAuthorised') return v;
      return function () { checks += 1; return v.apply(t, arguments); };
    } });
    // the swap's row: written as the payment begins, once after the card's change, and as it ends; not once a piece of change besides
    let changeAt = -1, signAt = -1;
    const swaps = writesOf(R, 'swaps');
    const sendReal = card.send.bind(card);
    card.send = async (apdu) => {
      if (/^b026/.test(apdu) && changeAt < 0) changeAt = swaps.seen.length;
      if (/^b024/.test(apdu) && signAt < 0) signAt = swaps.seen.length;
      return sendReal(apdu);
    };
    let paid = null, err = null;
    try { paid = await R.W.cardPay(card, { sats: 200, pin: '1234' }); } catch (e) { err = e; }
    swaps.stop();
    card.send = sendReal;
    R.window.CashuTS = CT;
    ok(paid && paid.sats === 200 && paid.change && paid.change.sats > 0, 'P12: a 3.1 card of one piece pays 200, with change', (err && err.message) || JSON.stringify(paid && paid.change));
    ok(checks === 1, 'P12: its signature is checked once', 'checked ' + checks);
    ok(changeAt >= 0 && signAt > changeAt && signAt - changeAt === 1, 'P12: the swap’s row is written once between the card’s change and its SIGN',
       JSON.stringify({ changeAt, signAt, writes: swaps.seen.length }));
    // the change tap: every piece the card's proofs proved comes off its row in one write, after the last LOAD_CHANGE
    card.tap();
    const owed = writesOf(R, 'flashcard.owed');
    let lastLoad = -1, loads = 0;
    const send2 = card.send.bind(card);
    card.send = async (apdu) => { if (/^b027/.test(apdu)) { lastLoad = owed.seen.length; loads += 1; } return send2(apdu); };
    let wrote = null;
    try { wrote = await R.W.cardWrite(card, { change: true }); } catch (e) { wrote = { refused: (e && e.card) || String(e) }; }
    card.send = send2;
    owed.stop();
    // (after the last LOAD_CHANGE: its own mark, then the one write that takes the proved pieces off; then the tap's own end)
    const after = owed.seen.length - lastLoad;
    ok(loads >= 2 && wrote && wrote.sats > 0, 'P12: the change tap puts several pieces of change on', JSON.stringify({ loads, sats: wrote && wrote.sats, refused: wrote && wrote.refused }));
    ok(loads >= 2 && after <= loads, 'P12: and the pieces proved come off the row in one write, not one each', JSON.stringify({ loads, writesAfterLastLoad: after }));
  }

  console.log('P14  a 3.1 card’s pace');
  {
    const W = H.W;
    const i30 = W.cardParse.info(infoHex('0300')), i31 = W.cardParse.info(infoHex('0301'));
    ok(W.cardTapBudget(i31).holdAskMs === 570 && W.cardTapBudget(i30).holdAskMs === 650 && W.cardTapBudget().holdAskMs === 650,
       'P14: a held asking is 570 ms on a 3.1 card (the J3R452’s 569), 650 on a 3.0 card and with no card', JSON.stringify([W.cardTapBudget(i31).holdAskMs, W.cardTapBudget(i30).holdAskMs]));
    const c31 = { key: '02' + 'a'.repeat(64), info: i31 }, c30 = { key: '02' + 'b'.repeat(64), info: i30 };
    ok(W._cardWaitSeconds(60, c31) === 38 && W._cardWaitSeconds(63, c31) === 40 && W._cardWaitSeconds(64, c31) > 40 && W._cardWaitSeconds(60, c30) === 48 && W._cardWaitSeconds(60) === 48,
       'P14: sixty askings hold a 3.1 card about 38 s (under the 40 s cap; 63 the most it plans), a 3.0 card 48', JSON.stringify([W._cardWaitSeconds(60, c31), W._cardWaitSeconds(60, c30)]));
    /* (review R3) the most a 3.1 wait is planned at under the 40 s cap, at a J3R452's 0.569 s an asking through a phone (about 0.63 s), is
     * well inside the signing's give-up time, which is reckoned at every card's slow pace and not a 3.1 card's own */
    let most = 0;
    while (W._cardWaitSeconds(most + 1, c31) <= 40) most += 1;
    const giveUp = Math.max(40, W._cardWaitSeconds(most)) + 5;
    const loop = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'wallet', '08a-flashcard.js'), 'utf8')
      .match(/var waitSecs = Math\.max\(CARD_WAIT_MOST, cardWaitSeconds\(([^;]*)\)\) \+ 5;/);
    ok(most === 63 && giveUp >= Math.ceil(most * 0.63 * 1.2) && loop && !/,\s*card\s*$/.test(loop[1]),
       'P14: the most askings a 3.1 card is planned for (63) are given up on only after 51 + 5 s, at the slow pace, past the J3R452’s 40 s with room',
       JSON.stringify({ most, giveUp, loop: loop && loop[1] }));
    const times = JSON.parse(H.storage.getItem('foxy.flashcard.piecetimes') || '{}');
    times[c31.key] = [95, 98, 100, 99, 97];
    times[c30.key] = [95, 98, 100, 99, 97];
    H.storage.setItem('foxy.flashcard.piecetimes', JSON.stringify(times));
    // (the kit's stand-in costs off: `_tapCosts` sets every card's piece for the suites that are not about time)
    const costs = W._tapCosts;
    W._tapCosts = null;
    const ms = [W.cardPieceMs(c31), W.cardPieceMs(c30)];
    W._tapCosts = costs;
    ok(ms[0] === 115 && ms[1] === 170, 'P14: a fast 3.1 card is budgeted at 115 ms a piece at least, a 3.0 card at 170', JSON.stringify(ms));
  }

  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
