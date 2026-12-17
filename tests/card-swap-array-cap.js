'use strict';
/* card-swap-array-cap.js — a card's swap never sets out more outputs than its mint takes in one request (review of
 * b31/crit-fixes, round 1 low: build/wallet/08a-flashcard.js `cardSwapPlan`, the card's change path, had no
 * `mintArrayCap` check).
 *
 *     node tests/card-swap-array-cap.js
 *
 * At a mint whose largest key is tiny, this phone's own share of a card swap is cut into as many pieces as it is worth:
 * blinding them froze the page and reserved as many counters, before the mint refused the array. Now the plan is
 * refused before any output is made or counter reserved, and the card is not asked to sign.
 *
 *   1  with change, over the cap: refused, no outputs made
 *   2  with no change, over the cap: refused, no outputs made
 *   3  the same payment at a mint whose top key fits: set out as before
 */
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'Web', 'foxy-wallet.js'), 'utf8');
function fn(sig) {
  const at = src.indexOf('\n  function ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  let i = src.indexOf('{', at), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(at + 1, i + 1);
}
let failed = 0;
const ok = (good, name, detail) => { console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail)); if (!good) failed += 1; };

const make = new Function('env', `
  var window = env.window, CARD_OUTPUTS_MOST = 12, CARD_OUTPUTS_FEW = 6, CARD_OFFLINE_NO_ROOM = 'no room';
  var swapFeeFor = function () { return 0; };
  var sumProofs = function (l) { return l.reduce(function (n, p) { return n + p.amount; }, 0); };
  var cardError = function (c, m) { var e = new Error(m); e.code = c; return e; };
  var cardNotSent = function (m) { var e = new Error(m); e.notSent = true; return e; };
  var watchReserved = function () { return function () {}; };
  var recordUnit = function () { return 'sat'; };
  var encodeToken = function () { return 'cashuB'; };
  var mintOf = function () { return 'https://m.test'; };
  var proofs = function () { return []; };
  var shapeOutputs = function () { return []; };
  var cardMaxPiece = function (w) { return w.top; };
  var cardOutsOf = function (l) { return l; };
  var piecesFingerprint = function () { return 'fp'; };
  var cardSealPlan = function () {};
  var splitHeld = function () {};
  ${fn('mintArrayCap(w)')}
  ${fn('cardBinary(n, top)')}
  // (the wait for a reseed's counters in front of it, backlog: none running here)
  var FoxyWallet = {};
  var cardReseedRunning = null, cardPlansOpen = [], CARD_RESEED_WAIT_MOST = 1500;
  var cardSameEvents = function (a, b) { return a === b; };
  ${fn('cardSwapPlanNow(w, pieces, opts)')}
  ${fn('cardSwapPlan(w, pieces, opts)')}
  return cardSwapPlan;`);
const cardSwapPlan = make({ window: {} });

function wallet(top, cap) {
  const w = { top, maxArrayLength: cap, prepared: [] };
  w.prepareSwapToReceive = (token, cb, out) => {
    w.prepared.push(out);
    const den = out.denominations || [];
    return Promise.resolve({ keepOutputs: den.map((a) => ({ amount: a })), inputs: [], keysetId: 'ks' });
  };
  return w;
}
const pieces = [{ id: 'ks', amount: 300, secret: 's', C: 'c' }];

(async () => {
  const w1 = wallet(1, 100);
  const e1 = await cardSwapPlan(w1, pieces, { want: 290, split: (n) => [n] }).then(() => null, (e) => e);
  ok(!!e1 && e1.notSent === true, '1  with change, 290 outputs at a mint that takes 100: refused, card not asked', e1 && e1.message);
  ok(w1.prepared.length === 0, '1  no outputs made, no counter reserved', JSON.stringify(w1.prepared.map((o) => (o.denominations || []).length)));

  const w2 = wallet(1, 100);
  const e2 = await cardSwapPlan(w2, pieces, {}).then(() => null, (e) => e);
  ok(!!e2 && e2.notSent === true, '2  with no change, 300 outputs at a mint that takes 100: refused', e2 && e2.message);
  ok(w2.prepared.length === 0, '2  no outputs made, no counter reserved', JSON.stringify(w2.prepared.map((o) => (o.denominations || []).length)));

  const w3 = wallet(256, 100);
  await cardSwapPlan(w3, pieces, { want: 290, split: (n) => [n] }).then(() => null, () => null);
  ok(w3.prepared.length === 1 && w3.prepared[0].denominations.length <= 100, '3  at a mint whose top key is 256: set out as before', JSON.stringify(w3.prepared.map((o) => o.denominations)));
  console.log(failed ? '\n' + failed + ' check(s) failed' : '\nall card swap array-cap checks pass');
  process.exit(failed ? 1 : 0);
})();
