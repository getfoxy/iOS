'use strict';
/* card-end-marks.js — how a card's sheet ends: the tick only for a tap that finished what it was for.
 *
 *     node tests/card-end-marks.js
 *
 * The page names how each tap ended (`cardEnd`'s `outcome`); the phone turns it into the tick or the "!" by one table
 * (Foxy/Flashcard/CardGate.swift, `endMarks`, tested in FoxyTests/CardGateTests.swift). A tap that needs the PIN, a tap again, a longer
 * hold, or that failed, ends with the "!" and a line that says what to do next. This holds the page's outcomes to that table. */
const fs = require('fs');
const path = require('path');
const { funded, newCard, endMarks, endMark } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const err = (kind, extra) => Object.assign(new Error('The card said ' + kind + '.'), Object.assign({ card: kind }, extra || {}));

(async () => {
  /* ---- the table: two ticks, and everything else is the "!" ---- */
  const checks = Object.keys(endMarks).filter((k) => endMarks[k] === 'check').sort();
  ok(checks.join() === 'done,released', 'the phone’s table has the tick for a finished tap and a card let go once it has signed, and for nothing else', checks.join());
  ok(endMark('a-new-way-to-end') === 'bang' && endMark('', true) === 'bang' && endMark('', false) === 'check', 'an outcome nobody knows, or an error with none named, is the "!"');

  const H = await funded({}, 1000);
  const card = newCard(H);
  H.nfc = card;
  const endOf = async (fn) => {
    H.ends.length = 0;
    card.tap();
    await H.W.cardSession('Tap behind the phone.', fn).then(() => null, () => null);
    return H.ends[H.ends.length - 1] || null;
  };

  /* ---- what finished: the tick ---- */
  let e = await endOf(async () => ({ amount: 1 }));
  ok(e && e.outcome === 'done' && e.mark === 'check', 'a tap that did what it was for ends with the tick', JSON.stringify(e));
  e = await endOf(async (link) => { await link.release(' '); return {}; });
  ok(e && e.outcome === 'released' && e.mark === 'check', 'a card let go once it has signed ends with the tick', JSON.stringify(e));

  /* ---- what is not finished: the "!" with a line to follow ---- */
  e = await endOf(async () => ({ left: 2, amount: 1 }));
  ok(e && e.outcome === 'tap-again' && e.mark === 'bang' && /Tap the card again/.test(e.text), 'a tap that left some of its work still to do: the "!", and tap again', JSON.stringify(e));
  /* (the card-tail fix, 2026-11-26: a tap that put on all it could with no PIN, the rest waiting only for the card's PIN, finished; another
   * tap of it would put nothing on, and the screen asks for the PIN) */
  e = await endOf(async () => ({ left: 1, amount: 816, sats: 816, why: 'pin-needed' }));
  ok(e && e.outcome === 'done' && e.mark === 'check' && e.text === 'Done. See the screen.', 'a tap that put on all it could, the rest waiting only for the PIN: the tick, Done. See the screen.', JSON.stringify(e));
  e = await endOf(async () => ({ left: 1, amount: 0, why: 'pin-needed' }));
  ok(e && e.outcome === 'tap-again' && e.mark === 'bang', 'but one that put nothing on is not finished: the "!"', JSON.stringify(e));
  e = await endOf(async () => { throw err('pin-needed', { sheetText: 'Enter the card’s PIN' }); });
  ok(e && e.outcome === 'pin-needed' && e.mark === 'bang' && e.text === 'Enter the card’s PIN on the screen.', 'a payment that needs the PIN: the "!", and the PIN is asked on the screen', JSON.stringify(e));
  e = await endOf(async () => { throw err('pin-needed', { limitReached: true, sheetText: 'Enter the card’s PIN' }); });
  ok(e && e.outcome === 'limit-reached' && e.mark === 'bang' && /Limit reached/.test(e.text), 'a limit reached, the PIN wanted: the "!"', JSON.stringify(e));
  e = await endOf(async () => { throw err('wrong-pin'); });
  ok(e && e.outcome === 'wrong-pin' && e.mark === 'bang' && /Wrong PIN/.test(e.text), 'a wrong PIN: the "!", and try again', JSON.stringify(e));
  e = await endOf(async () => { throw err('tap-limit'); });
  ok(e && e.outcome === 'tap-limit' && e.mark === 'bang', 'a card that would have to be held longer than a tap lasts: the "!"', JSON.stringify(e));
  e = await endOf(async () => { throw err('keep-holding'); });
  ok(e && e.mark === 'bang', 'a card not held long enough: the "!"', JSON.stringify(e));
  e = await endOf(async () => { throw err('partial'); });
  ok(e && e.mark === 'bang', 'a tap cut short: the "!"', JSON.stringify(e));
  e = await endOf(async () => { throw err('gone'); });
  ok(e && e.mark === 'bang' && /taken away/.test(e.text), 'a card taken away: the "!"', JSON.stringify(e));
  e = await endOf(async () => { throw err('interrupted', { resumable: true }); });
  ok(e && e.mark === 'bang', 'a payment the mint did not answer for: the "!"', JSON.stringify(e));
  e = await endOf(async () => { throw err('refused', { putBackDone: 300, sheetText: 'Payment did not go through.' }); });
  ok(e && e.outcome === 'payment-failed' && e.mark === 'bang' && /did not go through/.test(e.text), 'a payment the mint refused, its pieces put back: the "!"', JSON.stringify(e));
  e = await endOf(async () => { throw err('other-mint'); });
  ok(e && e.mark === 'bang' && e.text === 'See the screen.', 'a card at another mint, which the screen explains: the "!", and look at the screen', JSON.stringify(e));
  e = await endOf(async () => { throw new Error('plain failure'); });
  ok(e && e.outcome === 'error' && e.mark === 'bang', 'a failure of no kind: the "!"', JSON.stringify(e));

  /* ---- every kind of failure the wallet names is the "!" ---- */
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '08a-flashcard.js'), 'utf8');
  const kinds = Array.from(new Set((src.match(/cardError\('([a-z-]+)'/g) || []).map((x) => /'([a-z-]+)'/.exec(x)[1])));
  const wrong = kinds.filter((k) => {
    const end = H.W.cardEndOf(err(k));
    return endMark(end.outcome, true) !== 'bang' || !end.text;
  });
  ok(kinds.length > 40 && wrong.length === 0, 'every kind of failure the wallet names (' + kinds.length + ') ends with the "!" and a line', wrong.join());
  console.log('\n' + (failed ? failed + ' card-end-marks check(s) failed' : 'all card-end-marks checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
