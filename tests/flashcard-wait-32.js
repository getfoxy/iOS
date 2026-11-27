'use strict';
/* flashcard-wait-32.js — a card of software 3.2 (the card program's D254, branch card-3.2-waits): each wait keeps its seconds on 3.2's
 * quicker signature, so its counts were raised.
 *
 *     node tests/flashcard-wait-32.js
 *
 * The applet's counts (CashuApplet.java at 4bb69f8): WAIT_MORE_SIGNS 3 and WAIT_SECOND_SIGNS 3, so N limits' worth wait 3 × (N − 1),
 * WAIT_SIGNS_MOST 3 × 254 = 762; CLAIM_ASKINGS 5, HISTORY_ASKINGS 4, RESET_ASKINGS 6 (a hold of N askings answers 6A98 N − 1 times);
 * PIN_STRETCH 22, PIN_OWED_MOST 22,527, and after w wrong tries ceil(11/8 × 2^w) askings owed (w < 14). The phone reads them by the card's
 * version (`cardInfoOf`), plans and caps its waits by them, and leaves a 3.1 card's exactly as they were. The card suites stay on the 3.1
 * model: this one gives the model 3.2's counts (`makeCard({ version: '3.2' })`). */
const { funded, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');
const { makeCard } = require('./flashcard-card');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.stack) || String(e)); } };
/* GET_INFO P1 = 4 of a card of software `v` ('0301', '0302'), 59 bytes (as flashcard-wait-31.js) */
const infoHex = (v) => v + '80' + '00' + '00' + '80' + 'ff' + '01' + '04' + '03' + '00' + '01' + '00000000' + '01' + '00000000'.repeat(3) + '00'
  + '00000000'.repeat(3) + '00' + '01' + '00000000' + '01' + '00' + '00' + '00000000' + 'ff' + '03' + '012c';

// the applet's own counts (CashuApplet.java, card-3.2-waits 4bb69f8), written out here so the phone's figures are checked against them
const A32 = { more: 3, second: 3, unitsMost: 255, claim: 5, history: 4, reset: 6, stretch: 22, owedMost: 22527 };
const appletWaits = (limit, leaves, outputs, second) => {
  let w;
  if (!(limit > 0)) w = 0;
  else {
    const units = leaves <= limit + Math.floor(limit / 32) ? 1 : Math.min(A32.unitsMost, Math.ceil(leaves / limit));
    w = A32.more * (units - 1);
  }
  w = Math.max(0, w - (outputs >> 1));
  if (second && w < A32.second) w = A32.second;
  return w;
};
// countTry: x + ((3x + 7) >> 3) for x = 2^w, w < 14; PIN_OWED_MOST after
const appletOwed = (w) => { const x = 1 << w; return w < 14 ? x + ((3 * x + 7) >> 3) : A32.owedMost; };
// the 6A98 answers a VERIFY_PIN meets while `owed` askings are served, PIN_STRETCH at a time: each stretch's own, and the one that writes it down where more is owed
const pinAnswers = (owed, stretch) => owed + Math.ceil(owed / stretch) - 1;

(async () => {
  const P = await funded({}, 0);
  const W = P.W;
  const i31 = W.cardParse.info(infoHex('0301')), i32 = W.cardParse.info(infoHex('0302')), i33 = W.cardParse.info(infoHex('0303'));

  await section('a 3.1 card keeps exactly what it had', async () => {
    const want = { waitOver: 2, waitMore: 2, waitSecond: 2, waitHalf: true, waitFloor: 0, holds: { claim: 4, history: 3, reset: 7 } };
    const got = { waitOver: i31.waitOver, waitMore: i31.waitMore, waitSecond: i31.waitSecond, waitHalf: i31.waitHalf, waitFloor: i31.waitFloor, holds: i31.holds };
    ok(JSON.stringify(got) === JSON.stringify(want) && !('waitPolls' in i31) && !('pinWaitMost' in i31),
       '3.1: two a step, two for a second payment, the claim 4, the history 3, the reset 7, and no cap of its own', JSON.stringify(got));
    const b31 = W.cardTapBudget(i31);
    ok(b31.holdAskMs === 570 && b31.holdAskings.history === 3 && b31.holdAskings.reset === 7 && b31.holdAskings.claim === 4, '3.1: its bar paced as before, 570 ms an asking',
       JSON.stringify([b31.holdAskMs, b31.holdAskings]));
    const s31 = (l, n, m, sec) => W.cardWaitSigns(l, n, m, sec, true, i31.waitOver, i31.waitMore, i31.waitFloor, { second: i31.waitSecond, half: i31.waitHalf });
    ok([s31(1000, 2000, 0, false), s31(1000, 3000, 0, false), s31(1000, 6000, 0, false), s31(1000, 256000, 0, false)].join() === '2,4,10,508',
       '3.1: 1, 2, 5 and 255 limits’ worth over wait 2, 4, 10 and 508, as before');
    ok(W._cardWaitSeconds(62, { info: i31 }) === 40 && W._cardWaitSeconds(64, { info: i31 }) === 41, '3.1: its seconds at 0.63 an asking, as before');
  });

  await section('a 3.2 card: the applet’s counts', async () => {
    ok(i32.version === '3.2' && i32.waitOver === 3 && i32.waitMore === 3 && i32.waitSecond === 3 && i32.waitHalf === true && i32.waitFloor === 0,
       '3.2: three askings for every limit’s worth past the first (WAIT_MORE_SIGNS), three for a second payment (WAIT_SECOND_SIGNS), the credit one for every two outputs',
       JSON.stringify([i32.waitOver, i32.waitMore, i32.waitSecond, i32.waitHalf]));
    ok(JSON.stringify(i32.holds) === JSON.stringify({ claim: A32.claim, history: A32.history, reset: A32.history + A32.reset }),
       '3.2: its held taps, the claim 5, the history 4, the reset 4 + 6 = 10 with the history’s', JSON.stringify(i32.holds));
    ok(i33.waitMore === 3 && i33.holds.reset === 10 && i33.waitPolls === 67, 'a later minor (3.3): 3.2’s, the safest known', JSON.stringify([i33.waitMore, i33.holds]));
    const s32 = (l, n, m, sec) => W.cardWaitSigns(l, n, m, sec, true, i32.waitOver, i32.waitMore, i32.waitFloor, { second: i32.waitSecond, half: i32.waitHalf });
    // 1, 2, 5 and 255 limits' worth over the limit: N = 2, 3, 6 and 256 (counted as 255)
    const over = [[2000, 3], [3000, 6], [6000, 15], [256000, 762]];
    ok(over.every(([n, w]) => s32(1000, n, 0, false) === w && appletWaits(1000, n, 0, false) === w),
       '3.2: 1, 2, 5 and 255 limits’ worth over wait 3, 6, 15 and 762 (WAIT_SIGNS_MOST), as the applet counts', over.map(([n]) => n + ':' + s32(1000, n, 0, false)).join(' '));
    const cases = [];
    for (const l of [0, 100, 1000]) for (const n of [50, 100, 103, 104, 199, 200, 201, 1500, 2200, 2300, 30000]) for (const m of [0, 1, 2, 3, 5, 9]) for (const sec of [false, true]) cases.push([l, n, m, sec]);
    const bad = cases.filter(([l, n, m, sec]) => s32(l, n, m, sec) !== appletWaits(l, n, m, sec));
    ok(bad.length === 0, '3.2: the phone’s count is the applet’s for ' + cases.length + ' payments (limit, sum, change outputs, second payment)', JSON.stringify(bad.slice(0, 5)));
    ok(W._cardWaitSeconds(3, { info: i32 }) === 2 && W._cardWaitSeconds(63, { info: i32 }) === 40 && W._cardWaitSeconds(66, { info: i32 }) === 42,
       '3.2: its seconds at 0.63 an asking (CARD_SIGN_SECONDS_31 + 0.06): a limit’s worth about 2 s, 21 of them 40 s');
    const b32 = W.cardTapBudget(i32);
    ok(b32.holdAskMs === 570 && b32.holdAskings.claim === 5 && b32.holdAskings.history === 4 && b32.holdAskings.reset === 10,
       '3.2: the tap’s bar counts its held askings, 570 ms each', JSON.stringify([b32.holdAskMs, b32.holdAskings]));
  });

  await section('the caps on a 3.2 card', async () => {
    // the planning lets through 22 limits' worth (3 × 21 = 63 askings, 40 s); the cap is that with the planned wait's 4 of room
    ok(i32.waitPolls === 67 && appletWaits(100, 2200, 0, false) + 4 === 67, 'the payment’s “not yet” cap: 63, the longest the planning lets through, and 4 of room', String(i32.waitPolls));
    // PIN: 3.1's 80 a tap, kept in seconds (22 for 16), 110; and every wait after a wrong try fits it as 3.1's fitted 80
    ok(i32.pinWaitMost === 110, 'the PIN’s keep-holding cap in a tap: 80 × 22 / 16 = 110', String(i32.pinWaitMost));
    const owed = []; for (let w = 0; w <= 15; w++) owed.push(appletOwed(w));
    ok(owed.slice(0, 8).join() === '2,3,6,11,22,44,88,176' && owed[13] === 11264 && owed[14] === 22527 && owed[15] === 22527,
       'the applet’s waits after w wrong tries: ceil(11/8 × 2^w), 22,527 at the most', owed.join());
    // (each wait 3.1 served in one tap of 80, 3.2 serves in one of 110: after seven wrong tries in a row 3.1 owes 64, 67 answers; 3.2 88, 91)
    const one31 = [], one32 = [];
    for (let w = 0; w < 14; w++) { if (pinAnswers(1 << w, 16) < 80) one31.push(w); if (pinAnswers(appletOwed(w), A32.stretch) < 110) one32.push(w); }
    ok(one31.join() === one32.join() && one32.join() === '0,1,2,3,4,5,6', 'the same waits are served in one tap as on 3.1: after up to seven wrong tries in a row', one31.join() + ' / ' + one32.join());
  });

  await section('the model card of 3.2, at the byte', async () => {
    const SEL = '00a404000bf04341534855434152440100';
    const c = makeCard({ window: P.window, version: '3.2' });
    ok((await c.send(SEL)) === '03029000', 'the model answers 03 02');
    c.state.pin = '31323334'; c.state.pinState = 1; c.state.tapLimit = 100;
    const count = async (sats) => {
      c.state.slots[0] = { status: 1, data: '00'.repeat(4) + '00'.repeat(4) + ('00000000' + sats.toString(16)).slice(-8) + '00'.repeat(69) };
      await c.send('b0400000' + '04' + '31323334');
      await c.send('b0220200' + '01' + '00');
      let n = 0;
      for (let k = 0; k < 900; k++) { const r = await c.send('b024000040'); if (r.slice(0, 4) === '0001' && r.length === 8) n += 1; else break; }
      return n;
    };
    const n150 = await count(150);
    ok(n150 === 3, 'one limit’s worth over the limit is 3 answers of “not yet” (3.1: two)', String(n150));
  });

  /* A phone that pays from the card is not told its limit (said to the holder alone): the card's waits are asked through until the cap,
   * the most the planning would let through, with room (`info.waitPolls`, 67 on 3.2; CARD_WAIT_POLLS, 54, on 3.1). */
  await section('a 3.2 card’s wait up to the planning’s most is not cut off, and one past the cap is given up', async () => {
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const card = makeCard({ window: H.window, key: undefined, version: '3.2' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await binaryLoad(H, card, 6000, { pin: '1234' });
    card.tap();
    await H.W.cardSetLimit(card, { sats: 100, tap: true });
    card.tap();
    card.state.waited = 0;
    // 2,200 against 100: 22 limits' worth, 3 × 21 = 63 askings (the planning's most, 40 s at 0.63): waited to its end, past 3.1's 54
    const open = card.state.openings.map((x) => x.state === 'empty' ? '' : x.nonce);
    const had = card.balance();
    const paid = await R.W.cardPay(card, { sats: 2200, pin: '1234' }).then((r) => r, (e) => ({ no: e }));
    const outs = card.state.openings.filter((x, k) => x.state !== 'empty' && x.nonce !== open[k]).length;
    const left = had - card.balance();
    // (what leaves the card is the pieces less the change it makes for itself, and the price's fee on top: about 23 limits' worth here)
    ok(!paid.no && paid.sats === 2200 && card.state.waited > 54 && card.state.waited <= 67 && card.state.waited % 1 === 0,
       '2,200 against 100 on a 3.2 card: paid after all of its askings (3 a limit’s worth, less its change’s credit), past 3.1’s cap of 54',
       (paid.no ? String(paid.no.card) + ' ' + String(paid.no.message) + ' ' : '') + card.state.waited + ' waited, ' + left + ' left the card, ' + outs + ' outputs');
    if (paid.change && paid.change.sats) { card.tap(); await R.W.cardWrite(card, { pin: '1234' }).catch(() => null); }
    await settle();
    // 2,500: 25 limits' worth, 72 askings, past the cap: given up at the 68th "not yet", nothing signed
    card.tap();
    card.sent.length = 0;
    const before = card.balance();
    const long = await R.W.cardPay(card, { sats: 2500, pin: '1234' }).then(() => null, (x) => x);
    const signs = card.sent.filter((a) => /^b024/.test(a)).length;
    ok(!!long && long.card === 'tap-limit' && long.paced === true && signs === 68 && card.balance() === before,
       '2,500 against 100: given up after 67 answers of “not yet” and the one past them, with nothing signed', long ? long.card + ', ' + signs + ' SIGN' : 'paid');
    await settle();
  });

  await section('a 3.2 card’s held taps and its PIN wait, through the phone', async () => {
    const H = await funded({}, 0);
    const G = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    // (D236, as flashcard-wait-31.js: a card reset in an earlier tap is held for all of its claim)
    const card = makeCard({ window: H.window, version: '3.2' });
    await H.W.cardSetUpFor(card, { pin: '4321', tapLimit: 500, noPin: 60 });
    card.tap();
    // the history and the PIN's wait: seven wrong tries in a row owe 88 askings, 91 answers of 6A98, served in the one tap of VIEW AS GUEST
    card.state.marks.wrong = 7; card.state.marks.owed = appletOwed(6);
    const from0 = card.sent.length;
    const held = [];
    const seen = await G.W.cardGuestLook(card, { pin: '4321', onHold: (n) => held.push(n) }).then((c) => c, (e) => ({ no: e }));
    const sent0 = card.sent.slice(from0);
    const verifies = sent0.filter((a) => /^b040/.test(a)).length, logs = sent0.filter((a) => /^b01802/.test(a)).length;
    ok(!seen.no && verifies === 92 && card.state.marks.owed === 0, 'after seven wrong tries its 88 askings owed are waited in one tap: 92 VERIFY_PIN, 91 held and the try',
       (seen.no ? String(seen.no.card) + ' ' : '') + verifies + ' VERIFY_PIN, ' + card.state.marks.owed + ' still owed');
    ok(!seen.no && logs === A32.history && logs === W.cardTapBudget(i32).holdAskings.history, 'its history held for 4 askings, as the bar counts them', logs + ' GET_LOG');
    card.tap();
    card.leaveBefore('41', 1);
    await G.W.cardClaim(card, { pin: '4321' }).then(() => null, () => null);
    card.tap();
    const from = card.sent.length;
    const done = await G.W.cardSetUp(card, { pin: '1111', recoverable: true }).then(() => true, (e) => e);
    const claims = card.sent.slice(from).filter((a) => /^b0430000/.test(a)).length;
    ok(done === true && !!card.state.owner && claims === A32.claim && claims === W.cardTapBudget(i32).holdAskings.claim,
       'its claim, PIN-less when the tap began (D236), held for all five askings, as the bar counts them', (done === true ? '' : String(done && done.message) + ' ') + claims + ' SET_OWNER');
    // the reset by the PIN of a set-up cut short: the history's 4 and the reset's 6, 10 in all
    const K = makeCard({ window: H.window, version: '3.2' });
    await H.W.cardSetUpFor(K, { pin: '2468', tapLimit: 500, noPin: 60 });
    K.tap();
    const f2 = K.sent.length;
    const again = await G.W.cardSetUp(K, { pin: '2468', recoverable: true }).then(() => true, (e) => e);
    const s2 = K.sent.slice(f2);
    const resetAsk = s2.filter((a) => /^b051/.test(a)).length, histAsk = s2.filter((a) => /^b01802/.test(a)).length;
    ok(again === true && resetAsk === A32.reset && histAsk + resetAsk === W.cardTapBudget(i32).holdAskings.reset,
       'its reset by the PIN: the history 4 and the reset 6, the 10 the bar counts', (again === true ? '' : String(again && again.message) + ' ') + histAsk + ' + ' + resetAsk);
    await settle();
  });

  console.log('\n' + (failed ? failed + ' flashcard-wait-32 check(s) failed' : 'all flashcard-wait-32 checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
