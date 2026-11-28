'use strict';
/* flashcard-pin-before-change.js — no PIN is asked for change pieces (the keeper, 2026-11-27: "do not ask for the PIN just for change
 * pieces"). Re-pinned on purpose: until 2026-11-27 this suite held the PIN pad that came up as the card was let go for a tail
 * (`fcTailPinStart`) and the question REST OF THE CHANGE NEEDS THE PIN; both are gone.
 *
 *     node tests/flashcard-pin-before-change.js
 *
 * A tail is change the card cannot make itself (more pieces than its openings), made by the till after the swap and put on only with the
 * card's PIN (LOAD_PROOF). Now:
 *   1  65 from a card of one 4,096 with no PIN: change 4,031, the card's own 4,024 and a tail of 7. One tap, the card held for its own
 *      change (26f-flashcard.js `fcHoldStep`); no PIN pad, no question; PAID; the 7 owed to the card, one row of plain pieces, and said
 *      plainly where it goes on ("₿7 more change goes on at the card’s next tap with its PIN, on any Foxy phone."); its drop-off held
 *      while the card is held and let go once the tap is over (08j-card-delivery.js `cdHandOffHold`);
 *   2  and the card's next tap with its PIN on this phone puts the 7 on, once;
 *   3  change in eight pieces (255 from 4,096): no pad, no PIN, all of it on in one tap;
 *   4  an exact payment (a 4,096 paying 4,096): no pad, one tap;
 *   5  65 paid with the PIN (no no-PIN allowance): the PIN tap is held and puts all 4,031 on, the card's own and the tail, with that PIN;
 *   6  all of the change a tail (a mint that does not say it gives signatures back, NUT-09: the card makes none): with no PIN, one tap,
 *      no pad, no change tap; all 255 owed, said, and dropped off;
 *   7  the same paid with the PIN: all 255 on in the PIN tap;
 *   8  the mint past the cap with a tail and no PIN: the card let go at the cap, today's change tap puts the card's own 4,024 on with no
 *      PIN and no pad, and the 7 is dropped off the same way;
 *   9  another card held up at that change tap: refused before anything is written, nothing sent to it but the read;
 *  10  the hold (FC_HOLD_MS) running out: nothing is asked; the 7 stays owed to the card that paid.
 */
const { funded, newCard, binaryLoad, OTHER_WORDS, CARD_V } = require('./flashcard-kit');
const { appOn, until, pad, card, settle } = require('./flashcard-ui-kit');
const { booksWrong } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const QUESTION = 'REST OF THE CHANGE NEEDS THE PIN';
const pinSent = (c, from) => c.sent.slice(from || 0).some((a) => /^b040/.test(a));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const books = (name, ...pages) => {
  const wrong = [];
  pages.forEach((p) => booksWrong(p).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books add up (off by 0)', wrong.join(' | '));
};

async function world(mintOpts) {
  const H = await funded(Object.assign({ feePpk: 0 }, mintOpts ? { mintOpts } : {}), 60000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const till = appOn(R, { screen: 'confirm' });
  till.satUsd = () => 0;
  const released = [];
  till.releaseHeldConfirm = (why) => { released.push(why); till._holdConfirmUntil = 0; till._holdConfirmFor = ''; };
  const handOff = [];
  const hold0 = R.W.cardHandOffHold;
  R.W.cardHandOffHold = (h, ms) => { handOff.push({ h: String(h), ms: Number(ms) || 0, ended: R.ends.length }); return hold0 ? hold0.call(R.W, h, ms) : false; };
  // every PIN pad asked for
  let pads = 0;
  const ask0 = till.fcAskPin.bind(till);
  till.fcAskPin = (o, f) => { pads += 1; return ask0(o, f); };
  return { H, R, till, released, handOff, pads: () => pads };
}
// a card of one `load` under the PIN, with a no-PIN allowance over it unless `noPin` is 0
async function aCard(w, load, noPin) {
  const c = newCard(w.H);
  await w.H.W.cardSetUp(c, { pin: '1234', recoverable: false });
  await binaryLoad(w.H, c, load || 4096, { pin: '1234' });
  c.tap();
  if (noPin !== 0) await w.H.W.cardSetLimit(c, { noPin: 200000 });
  return c;
}
const begins = (w) => w.R.sheet.filter((x) => /^begin:/.test(x)).length;
const owedTo = (w, c) => w.R.W.cardOwed().filter((r) => r.card === c.key);
const owedSum = (w, c) => owedTo(w, c).reduce((n, r) => n + (Number(r.amount) || Number(r.sats) || 0), 0);
const question = (w) => !!card(w.till) && card(w.till).title === QUESTION;
const tapOver = (w) => !(w.till._fcTaps > 0) && !w.till._fcReceiveT;
function pay(w, c, sats) {
  w.R.sheet.length = 0; w.R.ends.length = 0; w.released.length = 0; w.handOff.length = 0; w.till.toasts.length = 0;
  w.till.state.screen = 'confirm';
  w.till.asking = sats;
  w.R.nfc = c;
  c.tap();
  c.sent.length = 0;
  w.till.payByCard();
}
async function over(w, cond, what) {
  await until(what || 'the payment over', () => tapOver(w) && (!cond || cond()));
  await wait(150);
  await settle();
}
const TAIL7 = '₿7 more change goes on at the card’s next tap with its PIN, on any Foxy phone.';

(async () => {
  /* ---- 1, 2: a tail with no PIN: one tap, no pad, the tail dropped off, then on at the next PIN tap -------------------------- */
  {
    const w = await world();
    const c = await aCard(w);
    pay(w, c, 65);
    await over(w, () => c.balance() === 4024 && w.till.toasts.length > 0);
    const rows = owedTo(w, c);
    ok(begins(w) === 1 && w.pads() === 0 && !question(w) && c.balance() === 4024 && !pinSent(c) && w.released.length >= 1,
       '1  65 with no PIN: one tap, the card’s own 4,024 on, no PIN pad, no question, PAID',
       JSON.stringify({ taps: begins(w), pads: w.pads(), card: c.balance(), released: w.released }));
    ok(rows.length === 1 && !rows[0].own && owedSum(w, c) === 7 && w.till.toasts.indexOf(TAIL7) >= 0,
       '1  the 7 owed to the card (plain pieces), and said: "' + TAIL7 + '"', JSON.stringify({ rows, toasts: w.till.toasts }));
    const hash = rows[0] && rows[0].forHash;
    const held = w.handOff.filter((x) => x.h === hash && x.ms > 0);
    const let1 = w.handOff.filter((x) => x.h === hash && x.ms === 0);
    ok(held.length >= 1 && held[0].ended === 0 && let1.length >= 1 && let1[0].ended >= 1,
       '1  its drop-off held while the card was held, let go once the tap had ended', JSON.stringify(w.handOff));
    books('1  a tail with no PIN', w.R, w.H);
    // (dropped off by now: written only with the mint's fresh word, asked with no card held as the PIN tap's sheet opens, `cdHandOffFresh`)
    await w.R.W.cardHandOffFresh(c.key).then(null, () => null);
    c.tap();
    const wrote = await w.R.W.cardWrite(c, { pin: '1234' }).then((r) => r, (e) => ({ refused: e && e.card }));
    ok(c.balance() === 4031 && owedTo(w, c).length === 0, '2  the card’s next tap with its PIN on this phone puts the 7 on, once',
       JSON.stringify({ card: c.balance(), wrote: wrote.refused || wrote.amount }));
    books('2  the tail put on', w.R, w.H);
  }

  /* ---- 3, 4: eight pieces of change; an exact payment ----------------------------------------------------------------------- */
  {
    const w = await world();
    const c = await aCard(w);
    pay(w, c, 4096 - 255);
    await over(w, () => c.balance() === 255);
    ok(w.pads() === 0 && begins(w) === 1 && owedTo(w, c).length === 0 && !pinSent(c) && !question(w),
       '3  change of 255, eight pieces, all made by the card: no pad, no PIN, one tap', JSON.stringify({ taps: begins(w), card: c.balance() }));
    const c2 = await aCard(w);
    pay(w, c2, 4096);
    await over(w, () => c2.balance() === 0);
    ok(w.pads() === 0 && begins(w) === 1 && !pinSent(c2), '4  an exact payment: no pad, one tap', JSON.stringify({ taps: begins(w) }));
  }

  /* ---- 5: a tail paid with the PIN: all of it in the PIN tap ----------------------------------------------------------------- */
  {
    const w = await world();
    const c = await aCard(w, 4096, 0);
    pay(w, c, 65);
    await until('5  the pad', () => !!pad(w.till));
    const at = c.sent.length;
    pad(w.till).type('1234');
    await over(w, () => c.balance() === 4031);
    ok(begins(w) === 2 && w.pads() === 1 && owedTo(w, c).length === 0 && c.sent.slice(at).filter((a) => /^b040/.test(a)).length === 1,
       '5  paid with the PIN: the PIN tap is held and puts all 4,031 on, the tail with that PIN; one pad (the payment’s), no third tap',
       JSON.stringify({ taps: begins(w), pads: w.pads(), card: c.balance(), owed: owedSum(w, c) }));
    books('5  a tail with the PIN', w.R, w.H);
  }

  /* ---- 6, 7: all of the change a tail (a 3.x card: a 2.3 card makes its own change whatever the mint says of NUT-09) ------------ */
  if (CARD_V !== '2.3') {
    const w = await world({ nut09: false });
    const c = await aCard(w);
    pay(w, c, 4096 - 255);
    await over(w, () => owedSum(w, c) === 255 && w.till.toasts.length > 0);
    ok(begins(w) === 1 && w.pads() === 0 && !question(w) && c.balance() === 0 && owedSum(w, c) === 255
       && w.till.toasts.indexOf('₿255 more change goes on at the card’s next tap with its PIN, on any Foxy phone.') >= 0,
       '6  a mint where the card makes none of its change, with no PIN: one tap, no pad, no change tap; all 255 owed and said',
       JSON.stringify({ taps: begins(w), pads: w.pads(), card: c.balance(), owed: owedSum(w, c), toasts: w.till.toasts }));
    books('6  all a tail, no PIN', w.R, w.H);
    const c2 = await aCard(w, 4096, 0);
    pay(w, c2, 4096 - 255);
    await until('7  the pad', () => !!pad(w.till));
    pad(w.till).type('1234');
    await over(w, () => c2.balance() === 255);
    ok(begins(w) === 2 && owedTo(w, c2).length === 0 && pinSent(c2), '7  the same paid with the PIN: all 255 on in the PIN tap',
       JSON.stringify({ taps: begins(w), card: c2.balance(), owed: owedSum(w, c2) }));
    books('7  all a tail, with the PIN', w.R, w.H);
  }

  /* ---- 8, 9: past the cap, with a tail and no PIN ----------------------------------------------------------------------------- */
  {
    const w = await world();
    w.till.FC_HOLD_THROUGH_MS = 300;
    const c = await aCard(w);
    w.R.hang = () => ({ reach: true, answerAfter: 1500 });
    pay(w, c, 65);
    await over(w, () => c.balance() === 4024 && begins(w) === 2 && w.till.toasts.length > 0);
    ok(w.R.ends[0].outcome === 'released' && w.pads() === 0 && !question(w) && !pinSent(c) && owedSum(w, c) === 7 && w.till.toasts.indexOf(TAIL7) >= 0,
       '8  past the cap: let go, the change tap puts 4,024 on with no PIN and no pad, the 7 dropped off and said',
       JSON.stringify({ ends: w.R.ends.map((e) => e.outcome), pads: w.pads(), card: c.balance(), owed: owedSum(w, c), toasts: w.till.toasts }));
    books('8  past the cap', w.R, w.H);
    w.R.hang = null;
  }
  {
    const w = await world();
    w.till.FC_HOLD_THROUGH_MS = 300;
    const c = await aCard(w);
    const other = await aCard(w);
    w.R.hang = () => ({ reach: true, answerAfter: 1500 });
    pay(w, c, 65);
    // the change tap's sheet finds another card
    await until('9  let go', () => w.R.ends.length >= 1);
    w.R.nfc = other;
    other.tap();
    other.sent.length = 0;
    await until('9  refused', () => !!card(w.till) && tapOver(w), 30000);
    await settle();
    ok(/A DIFFERENT CARD/.test(card(w.till).all) && !pinSent(other) && other.balance() === 4096 && owedSum(w, c) === 4031,
       '9  another card at that change tap: refused before anything is written, no PIN sent to it, all 4,031 still owed to the card that paid',
       JSON.stringify({ up: card(w.till) && card(w.till).all, other: other.balance(), owed: owedSum(w, c) }));
    w.R.hang = null;
  }

  /* ---- 10: the hold running out asks nothing ---------------------------------------------------------------------------------- */
  {
    const w = await world();
    w.till.FC_HOLD_MS = 400;
    const c = await aCard(w);
    pay(w, c, 65);
    await over(w, () => c.balance() === 4024);
    await wait(700);
    await settle();
    ok(w.pads() === 0 && !question(w) && owedSum(w, c) === 7 && w.released.length >= 1, '10 the hold runs out: nothing is asked, the 7 owed to the card that paid',
       JSON.stringify({ pads: w.pads(), owed: owedSum(w, c), released: w.released }));
  }

  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' FAILED' : '\nall passed');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
