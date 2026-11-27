'use strict';
/* flashcard-wait-31.js — a card of software 3.1 (the card program's D228 and D229): the per second limit made true, the padding gone.
 *
 *     node tests/flashcard-wait-31.js
 *
 * 3.1 waits two askings for every limit's worth past the first, with no larger first step (3.0: ten, then four); a second payment in the
 * same tap at least two (3.0: ten); the change's credit one asking for every two outputs (3.0: two for every three); a card with no
 * owner's history held for three askings (3.0: seven) and its reset by the PIN four more (3.0: seventeen). The phone reads which by the
 * card's version (`cardInfoOf`) and keeps 2.3's and 3.0's for the cards that say them. "$10 a second" is a limit of $10: the payment's
 * own signature, about 1.1 s, is the first second, so $20 holds about 2 s, $30 about 3 s and $50 about 5 s (`fcHoldSecs`). And the card
 * is never held waiting on the mint (CARD_FETCH_WAIT 0): an answer in hand is written in the tap, one that comes later at the next. */
const { funded, newCard, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');
const { makeCard } = require('./flashcard-card');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.stack) || String(e)); } };
const SEL = '00a404000bf04341534855434152440100';
/* GET_INFO P1 = 4 of a card of software `v` ('0300', '0301'), 59 bytes */
const infoHex = (v) => v + '80' + '00' + '00' + '80' + 'ff' + '01' + '04' + '03' + '00' + '01' + '00000000' + '01' + '00000000'.repeat(3) + '00'
  + '00000000'.repeat(3) + '00' + '01' + '00000000' + '01' + '00' + '00' + '00000000' + 'ff' + '03' + '012c';

(async () => {
  const P = await funded({}, 0);
  const W = P.W;

  await section('the schedule by version', async () => {
    const i30 = W.cardParse.info(infoHex('0300')), i31 = W.cardParse.info(infoHex('0301'));
    ok(i30.waitOver === 10 && i30.waitMore === 4 && i30.waitSecond === 10 && i30.waitHalf === false && !i30.holds,
       'a 3.0 card keeps its wait: ten, four, ten for a second payment, two off for every three outputs', JSON.stringify(i30));
    ok(i31.version === '3.1' && i31.waitOver === 2 && i31.waitMore === 2 && i31.waitSecond === 2 && i31.waitHalf === true,
       'a 3.1 card: two for every limit’s worth past the first, two for a second payment, one off for every two outputs', JSON.stringify([i31.waitOver, i31.waitMore, i31.waitSecond, i31.waitHalf]));
    const i32 = W.cardParse.info(infoHex('0302'));
    const i39 = W.cardParse.info(infoHex('0309'));
    ok(i32.waitMore === 2 && i32.waitSecond === 2 && i32.firstPinGiven === true && i31.firstPinGiven === true && i39.firstPinGiven === true && !i30.firstPinGiven,
       'a later minor (3.2, 3.9): 3.1’s payment waits, and no VERIFY_PIN after its first PIN, as 3.1 (D232; 3.0 still sends one; 3.2’s holds: flashcard-wait-32.js)', JSON.stringify([i32.waitMore, i32.firstPinGiven, i39.firstPinGiven, i30.firstPinGiven]));
    ok(i31.holds && i31.holds.claim === 4 && i31.holds.history === 3 && i31.holds.reset === 7, 'and its held taps: the claim 4, the history 3, the reset 7 with the history’s', JSON.stringify(i31.holds));
    const s31 = (limit, leaves, made, second) => W.cardWaitSigns(limit, leaves, made, second, true, i31.waitOver, i31.waitMore, i31.waitFloor, { second: i31.waitSecond, half: i31.waitHalf });
    const s30 = (limit, leaves, made, second) => W.cardWaitSigns(limit, leaves, made, second, true, i30.waitOver, i30.waitMore, i30.waitFloor, { second: i30.waitSecond, half: i30.waitHalf });
    // N limits' worth: 2 x (N - 1), within the limit and a thirty-second over it nothing
    const steps = [[1000, 0], [1031, 0], [1032, 2], [2000, 2], [2001, 4], [3000, 4], [5000, 8], [10000, 18]];
    ok(steps.every(([n, w]) => s31(1000, n, 0, false) === w), '3.1: N limits’ worth wait 2 × (N − 1), with no larger first step',
       steps.map(([n]) => n + ':' + s31(1000, n, 0, false)).join(' '));
    ok(s30(1000, 2000, 0, false) === 10 && s30(1000, 3000, 0, false) === 14, '3.0 as before: ten for the first limit’s worth over, four for each after',
       [s30(1000, 2000, 0, false), s30(1000, 3000, 0, false)].join());
    ok(s31(1000, 500, 0, true) === 2 && s31(0, 500, 0, true) === 2 && s31(0, 500, 0, false) === 0 && s31(1000, 3000, 0, true) === 4 && s31(1000, 10000, 0, true) === 18,
       '3.1: a second payment in the tap waits two at the least, limit or no limit, and its own count where that is more',
       [s31(1000, 500, 0, true), s31(0, 500, 0, true), s31(1000, 3000, 0, true), s31(1000, 10000, 0, true)].join());
    ok(s30(1000, 500, 0, true) === 10 && s30(0, 500, 0, true) === 10, '3.0: a second payment waits ten');
    ok(s31(100, 300, 1, false) === 4 && s31(100, 300, 2, false) === 3 && s31(100, 300, 5, false) === 2 && s31(100, 200, 9, false) === 0,
       '3.1: the change takes one off for every two outputs, never below nothing', [s31(100, 300, 1, false), s31(100, 300, 2, false), s31(100, 300, 5, false), s31(100, 200, 9, false)].join());
    ok(s30(100, 150, 3, false) === 8, '3.0: two off for every three outputs, as before');
    /* red team 2026-11-22 M2 (p2-wait31-second-floor-order.js): a second payment's two at the least are waited after the change's credit
     * (D231 as amended, CashuApplet.java: the least is set after the credit is taken off), so its outputs never take it under two */
    const second = [[1000, 500, 2, 2], [1000, 500, 4, 2], [0, 500, 6, 2], [1000, 2000, 4, 2], [1000, 3000, 6, 2], [1000, 5000, 4, 6]];
    ok(second.every(([l, n, m, w]) => s31(l, n, m, true) === w), '3.1: a second payment with change waits two at the least after the change’s credit',
       second.map(([l, n, m]) => l + '/' + n + '/' + m + ':' + s31(l, n, m, true)).join(' '));
    ok(s31(1000, 2000, 4, false) === 0, '3.1: a first payment’s change still takes its wait to nothing', String(s31(1000, 2000, 4, false)));
  });

  await section('the rate and the holds', async () => {
    const { appOn } = require('./flashcard-ui-kit');
    const a = appOn(P, { screen: 'flashcard', stack: ['home'] });
    a.price = 50000;
    ok(a.FC_SPEED_SECS === 1 && a.fcSpeedLimit(10, 'usd') === 1000, '"$10 a second" is a limit of $10.00 (1,000 cents): the signature is the first second',
       String(a.fcSpeedLimit(10, 'usd')));
    a._fcCard = { info: W.cardParse.info(infoHex('0301')) };
    const holds = [1, 2, 3, 5].map((n) => a.fcHoldSecs(n));
    ok(holds.join() === '1,2,3,5', 'on a 3.1 card $10, $20, $30 and $50 at $10 a second hold about 1, 2, 3 and 5 seconds', holds.join());
    ok(a.fcWaitLine(1000, 'usd', 'usd') === 'It will take 4 seconds to pay $40.00.', 'the set-up’s line says it', a.fcWaitLine(1000, 'usd', 'usd'));
    a._fcCard = { info: W.cardParse.info(infoHex('0300')) };
    ok(a.fcHoldSecs(2) > 4, 'a 3.0 card keeps its longer hold on the screens', String(a.fcHoldSecs(2)));
    ok(W.cardTapBudget(W.cardParse.info(infoHex('0301'))).holdAskings.history === 3 && W.cardTapBudget().holdAskings.history === 7,
       'the tap’s bar counts a 3.1 card’s history as three askings, and a card it has not read as before');
    a._fcCard = null;
  });

  await section('the model card of 3.1, at the byte', async () => {
    const c = makeCard({ window: P.window, version: '3.1' });
    ok((await c.send(SEL)) === '03019000', 'the model answers 03 01');
    c.state.pin = '31323334'; c.state.pinState = 1; c.state.tapLimit = 100;
    const count = async (sats) => {
      c.state.slots[0] = { status: 1, data: '00'.repeat(4) + '00'.repeat(4) + ('00000000' + sats.toString(16)).slice(-8) + '00'.repeat(69) };
      await c.send('b0400000' + '04' + '31323334');
      await c.send('b0220200' + '01' + '00');
      let n = 0;
      for (let k = 0; k < 600; k++) { const r = await c.send('b024000040'); if (r.slice(0, 4) === '0001' && r.length === 8) n += 1; else break; }
      return n;
    };
    const n150 = await count(150);
    ok(n150 === 2, 'one limit’s worth over the limit is 2 answers of “not yet” (3.0: ten)', String(n150));
  });

  await section('a payment against a 3.1 card waits as the phone said', async () => {
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const card = makeCard({ window: H.window, key: undefined, version: '3.1' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await binaryLoad(H, card, 3000, { pin: '1234' });
    card.tap();
    await H.W.cardSetLimit(card, { sats: 200, tap: true });
    card.tap();
    card.state.waited = 0;
    const open = card.state.openings.map((x) => x.state === 'empty' ? '' : x.nonce);
    const paid = await R.W.cardPay(card, { sats: 500, pin: '1234' }).then((r) => r, (e) => ({ no: e }));
    const outs = card.state.openings.filter((x, k) => x.state !== 'empty' && x.nonce !== open[k]).length;
    ok(!paid.no && paid.sats === 500 && card.state.waited === Math.max(0, 4 - Math.floor(outs / 2)),
       '500 against a limit of 200 on a 3.1 card: three limits’ worth, four askings, less one for every two outputs of its change',
       (paid.no ? String(paid.no.message) + ' ' : '') + card.state.waited + ' waited, ' + outs + ' outputs');
    await settle();
  });

  await section('a 3.1 card’s set-up: no VERIFY_PIN after its first PIN, and its claim at the first asking', async () => {
    const H = await funded({}, 0);
    const card = makeCard({ window: H.window, version: '3.1' });
    card.sent.length = 0;
    const done = await H.W.cardSetUp(card, { pin: '1234', recoverable: true }).then(() => true, (e) => e);
    const cmds = card.sent.map((a) => a.slice(0, 4));
    const setPinAt = cmds.indexOf('b041');
    ok(done === true && setPinAt >= 0 && cmds.slice(setPinAt).indexOf('b040') < 0, 'set up, with no VERIFY_PIN after the SET_PIN that gave its first PIN (D232)', cmds.join(' '));
    ok(cmds.filter((c) => c === 'b043').length <= 2 && card.state.owner, 'and claimed at the first asking of SET_OWNER (a blank card, D231)', cmds.filter((c) => c === 'b043').length + ' SET_OWNER');
    // a 3.0 card still verifies
    const c30 = makeCard({ window: H.window, version: '3.0' });
    c30.sent.length = 0;
    await H.W.cardSetUp(c30, { pin: '1234', recoverable: true });
    const c3 = c30.sent.map((a) => a.slice(0, 4));
    ok(c3.slice(c3.indexOf('b041')).indexOf('b040') > 0, 'a 3.0 card is sent VERIFY_PIN after its first PIN, as before');
  });

  /* D236: a card that had a PIN, reset by it in an earlier tap and cut off before a new PIN, is PIN-less when the next tap begins; it is
   * still held for every asking of the claim (the persistent hadPin), where a card new from its maker claims at the first. */
  await section('a 3.1 card reset by its PIN in an earlier tap keeps the full claim (D236)', async () => {
    const H = await funded({}, 0);
    const G = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const card = makeCard({ window: H.window, version: '3.1' });
    await H.W.cardSetUpFor(card, { pin: '4321', tapLimit: 500, noPin: 60 });
    ok(card.state.hadPin === true && !card.state.owner, '(set up for a holder under a PIN, with no owner)');
    card.tap();
    card.leaveBefore('41', 1);
    await G.W.cardClaim(card, { pin: '4321' }).then(() => null, () => null);
    ok(card.sent.some((a) => /^b05100ad/.test(a)) && card.state.pinState === 0 && !card.state.owner && card.state.hadPin === true,
       'CONNECT TO PHONE cut off after the reset and before its new PIN: no PIN, no owner, and the card remembers it had one',
       JSON.stringify([card.state.pinState, !!card.state.owner, card.state.hadPin]));
    card.tap();
    const from = card.sent.length;
    const done = await G.W.cardSetUp(card, { pin: '1111', recoverable: true }).then(() => true, (e) => e);
    const claims = card.sent.slice(from).filter((a) => /^b0430000/.test(a)).length;
    ok(done === true && !!card.state.owner && claims === 4,
       'set up again in a later tap, PIN-less when it began: its claim is held for all four askings, not one', (done === true ? '' : String(done && done.message) + ' ') + claims + ' SET_OWNER');
    // and a card new from its maker still claims at its first asking
    const fresh = makeCard({ window: H.window, version: '3.1' });
    const f0 = fresh.sent.length;
    await H.W.cardSetUp(fresh, { pin: '1234', recoverable: true });
    const freshClaims = fresh.sent.slice(f0).filter((a) => /^b0430000/.test(a)).length;
    ok(!!fresh.state.owner && freshClaims === 1, 'a card new from its maker, its own SET_PIN in the same tap, still claims at the first asking', freshClaims + ' SET_OWNER');
  });

  console.log('\n' + (failed ? failed + ' flashcard-wait-31 check(s) failed' : 'all flashcard-wait-31 checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
