'use strict';
/* flashcard-wait-33.js — a card of software 3.3 (the card program's D260) has its own held counts and PIN cap, and a later version
 * takes the largest known; 3.2 and 3.1 are unchanged.
 *
 *     node tests/flashcard-wait-33.js
 *
 * The applet's counts (CashuApplet.java, card-3.3 at 17fccfa): CLAIM_ASKINGS 6, HISTORY_ASKINGS 5, RESET_ASKINGS 6 (the reset by the
 * PIN 5 + 6 = 11 with the history's), PIN_STRETCH 25 (3.1's 16: the PIN's cap in a tap 80 x 25 / 16 = 125). A payment's waits are as on 3.2:
 * WAIT_MORE 2, WAIT_SECOND 2, WAIT_SIGNS_MOST 508. */
const { funded } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const infoHex = (v) => v + '80' + '00' + '00' + '80' + 'ff' + '01' + '04' + '03' + '00' + '01' + '00000000' + '01' + '00000000'.repeat(3) + '00'
  + '00000000'.repeat(3) + '00' + '01' + '00000000' + '01' + '00' + '00' + '00000000' + 'ff' + '03' + '012c';

(async () => {
  const P = await funded({}, 0);
  const W = P.W;
  const info = (v) => W.cardParse.info(infoHex(v));
  const i31 = info('0301'), i32 = info('0302'), i33 = info('0303');
  const j = JSON.stringify;

  ok(j(i33.holds) === j({ claim: 6, history: 5, reset: 11 }), '3.3: the claim 6, the history 5, the reset 5 + 6 = 11', j(i33.holds));
  ok(i33.pinWaitMost === 125, '3.3: the PIN’s keep-holding cap in a tap is 80 x 25 / 16 = 125', String(i33.pinWaitMost));
  const b = W.cardTapBudget(i33);
  ok(b.holdAskings.claim === 6 && b.holdAskings.history === 5 && b.holdAskings.reset === 11, '3.3: the tap’s KEEP HOLDING count follows its held askings', j(b.holdAskings));
  ok(i33.waitMore === 2 && i33.waitSecond === 2 && i33.waitHalf === true, '3.3: a payment waits as on 3.2 (2 and 2)', j([i33.waitMore, i33.waitSecond, i33.waitHalf]));
  ok(i33.firstPinGiven === true, '3.3: the first PIN stands as given');

  for (const v of ['0304', '0309', '0400']) {
    const i = info(v);
    ok(j(i.holds) === j(i33.holds) && i.pinWaitMost === 125 && i.firstPinGiven === true && i.waitMore === 2, v + ': a version above 3.3 takes the largest known, 3.3’s', j([i.version, i.holds, i.pinWaitMost]));
  }
  ok(j(i32.holds) === j({ claim: 5, history: 4, reset: 10 }) && i32.pinWaitMost === 110, '3.2 is as before: 5, 4, 10 and 110', j([i32.holds, i32.pinWaitMost]));
  ok(j(i31.holds) === j({ claim: 4, history: 3, reset: 7 }) && !('pinWaitMost' in i31), '3.1 is as before: 4, 3, 7 and no PIN cap', j(i31.holds));

  /* The tap bar of a held tap (26h-tap-screen.js `fcTapHoldMs`): paced over the card's count of askings at its version's time an asking. A 3.3
   * asking is about 320 to 380 ms on the desk reader (CHIP-RUN card33: PIN 319.3, history 318.1, reset 328.6, claim 381.1); a phone is slower,
   * so 450 ms. 3.1 and 3.2 keep 570. */
  ok(W.cardTapBudget(i33).holdAskMs === 450 && ['0304', '0400'].every((v) => W.cardTapBudget(info(v)).holdAskMs === 450),
     '3.3 and later: the bar is paced at 450 ms an asking', j([W.cardTapBudget(i33).holdAskMs, W.cardTapBudget(info('0400')).holdAskMs]));
  ok(W.cardTapBudget(i32).holdAskMs === 570 && W.cardTapBudget(i31).holdAskMs === 570 && W.cardTapBudget().holdAskMs === 650,
     '3.2 and 3.1 unchanged at 570 ms an asking, no card 650', j([W.cardTapBudget(i32).holdAskMs, W.cardTapBudget(i31).holdAskMs]));
  const { appOn } = require('./flashcard-ui-kit');
  const a = appOn(P, { screen: 'flashcard', stack: ['home'] });
  const paced = (i, flow) => {
    a._fcCard = { info: i }; a._fcTapO = { flow };
    a.fcTapBarStep('writing');
    const t = a.fcTapState();
    const r = { ms: t.paceTotal, end: a.fcTapPaced(t, 5), bar: t.bar };
    t.gone = true; clearInterval(t.paceT); a._fcTapO = null; a._fcCard = null;
    return r;
  };
  const r33 = paced(i33, 'read'), x33 = paced(i33, 'reset'), r32 = paced(i32, 'read'), x32 = paced(i32, 'reset');
  ok(r33.ms === 5 * 450 && x33.ms === 11 * 450, '3.3: a history’s bar is 5 x 450 ms long, a reset’s 11 x 450', j([r33.ms, x33.ms]));
  ok(r32.ms === 4 * 570 && x32.ms === 10 * 570, '3.2: a history’s bar is 4 x 570 ms long, a reset’s 10 x 570, as before', j([r32.ms, x32.ms]));
  ok([r33, x33, r32, x32].every((r) => r.end <= a.FC_TAP_BAR_MAX + 1e-9 && r.end < 1 && r.bar < 1),
     'a bar past its time waits short of the end (95%), never whole before the card is done', j([r33.end, x33.end]));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  threw: ' + ((e && e.stack) || e)); process.exit(1); });
