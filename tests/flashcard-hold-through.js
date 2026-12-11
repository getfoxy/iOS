'use strict';
/* flashcard-hold-through.js — one tap for a card payment and its change (the keeper, 2026-11-27: "Let's do it right").
 *
 *     node tests/flashcard-hold-through.js                       (a 2.3 card, the model's default)
 *     FOXY_CARD_VERSION=3.1 node tests/flashcard-hold-through.js
 *
 * Where the card makes all of a payment's change itself (no tail), the till is online and the payment is not kept offline, the card is
 * not let go as it signs: the swap goes to the mint with the card held, the card's part of the change write that does not wait on the
 * mint is done meanwhile (GET_CHANGE, each opening's key shown), and once the mint answers only LOAD_CHANGE is left, in the same sheet
 * (08a-flashcard.js `cardHoldFits`, `cardHoldSwap`, `cardHoldPrep`, `cardHoldWrite`; 26f-flashcard.js `fcHoldStep`, `fcHoldAfter`).
 * The sheet and the screen say which part of the hold it is in, one at a time: "Paying ..." while the card pays (its limit's waits
 * among it), then "Keep holding. Adding ... change." and "Adding ... change: i of n".
 *   1  a fast mint, change in 3 and in 8 pieces: one sheet, all of the change on, nothing owed, no PIN, PAID, the two phases in order,
 *      ADDING CHANGE on the screen, never CARD LOST; after the mint's answer nothing but LOAD_CHANGE; no other ask of the mint held
 *   2  the mint just inside the cap: held; past it: let go at the cap (CHECKING), today's change tap puts it on
 *   3  the card lifted during the wait: not CARD LOST; the same sheet asks again, and the rest goes on; lifted and not brought back: all
 *      of the change still owed to the card, and put on at a later tap
 *   4  lifted after 1 of 3 pieces: the one stays on, the other two go on when the card is back in the same sheet
 *   5  the mint refuses: the same end as with no hold (the card let go first, the same refusal, the same money)
 *   6  a tail (change of 11 pieces, the card makes 8): with no PIN, held for the card's own change, the tail dropped off with no PIN asked;
 *      with the PIN, all of it on in the PIN tap (the keeper, 2026-11-27: "do not ask for the PIN just for change pieces")
 *   7  an exact payment: not held, one sheet
 *   8  a payment made with the PIN (no no-PIN allowance): the PIN tap is held, its change on in that tap, no third sheet
 *   9  a payment that waits for the per-second limit, then holds: "Paying ... Over per tap limit" first, then "Adding ... change"
 *  10  a dollar card (cents), a share of a split bill, a till in both: each held, its change on in one tap
 *  11  the app locked during the hold: the change goes on with no PIN sent after the lock; locked and the card lifted: no sheet asked
 *      again under the lock, the change still owed, put on once, at a later tap
 *  12  the change's drop-off held from the card's signature until its change is on (no drop-off while the same payment holds its card)
 *  13  the stand-in's timings: hold length and the mint's answer to the last LOAD_CHANGE, for 1, 3, 5 and 8 pieces
 *  15  the swap's first circuit silent with the card held: sent again at 1.2 s on another circuit, the change on in the same sheet
 *  16  a card 3.3 with the PIN: its change all made by the till, shaped up to 15 pieces, on in the PIN tap by LOAD_PROOF with proofs;
 *      with no PIN a card 3.3 makes its own change as before
 *  16h a card 3.3 with the PIN whose first spent piece is of a keyset the mint has since rotated out (not the till's active one): no
 *      change is loaded under the PIN to pay (the card would refuse it); the mint lists two sat keysets, so the PIN tap reads the card's
 *      table once before BEGIN, finds the new keyset taught, and the card makes its own change in that tap (the keeper's d7 A): two
 *      sheets, nothing owed; 16j the same with the new keyset never on the card: today's path, the change owed and put on at the next
 *      tap with the PIN still bound, nothing lost; 16k a mint with one sat keyset reads no table; 16i a dollar card with the PIN, its
 *      pieces of the mint's usd keyset, keeps the till-made change in the PIN tap (b32 review MEDIUM-1, the H3 fallback)
 */
const { funded, newCard, binaryLoad, OTHER_WORDS, CARD_V } = require('./flashcard-kit');
// (card 3.3 candidate 5: the paying till's change goes on by the fast load of several, two pieces a LOAD_CHANGE)
const PAIRS = /^3\.([3-9])/.test(String(process.env.FOXY_CARD_VERSION || ''));
const { appOn, until, pad, card, family, watchBehind, settle } = require('./flashcard-ui-kit');
const { booksWrong } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pinSent = (c, from) => c.sent.slice(from || 0).some((a) => /^b040/.test(a));
const insOf = (a) => String(a).slice(2, 4).toLowerCase();
const booksGood = (name, ...pages) => {
  const wrong = [];
  pages.forEach((p) => booksWrong(p).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books add up (off by 0)', wrong.join(' | '));
};

/* A holder H with money, and a till R at the same mint with the app's card screens on it (`appOn`). */
async function world(o) {
  const opts = o || {};
  const H = await funded(Object.assign({ feePpk: 0 }, opts.units ? { units: opts.units } : {}), 60000);
  if (opts.units) await H.W.claim((await H.W.invoice(20000, '', { unit: 'usd' })).hash);
  // (what is done with the holder's phone before the till's wallet is made: a card set up and loaded, then the mint's keys rotated)
  if (opts.beforeTill) await opts.beforeTill(H);
  const R = await funded(Object.assign({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, opts.units ? { units: opts.units } : {}), 0);
  const till = appOn(R, { screen: 'confirm' }, opts.split ? { split: true } : undefined);
  till.satUsd = () => 0;
  const released = [];
  till.releaseHeldConfirm = (why) => { released.push(why); till._holdConfirmUntil = 0; till._holdConfirmFor = ''; };
  // every hold of a change's drop-off the till asks for, and every let-go, in order (08j-card-delivery.js `cdHandOffHold`)
  const handOff = [];
  const hold0 = R.W.cardHandOffHold;
  R.W.cardHandOffHold = (h, ms) => { handOff.push({ h: String(h), ms: Number(ms) || 0, at: Date.now() }); return hold0 ? hold0.call(R.W, h, ms) : false; };
  return { H, R, till, released, handOff };
}
// a card of one `load` (4,096 by default), under the PIN 1234, with a no-PIN allowance over any payment here unless `noPin` is 0
async function aCard(w, load, noPin, version) {
  const c = version ? newCard(w.H, undefined, { version }) : newCard(w.H);
  await w.H.W.cardSetUp(c, { pin: '1234', recoverable: false });
  await binaryLoad(w.H, c, load || 4096, { pin: '1234' });
  c.tap();
  if (noPin !== 0) await w.H.W.cardSetLimit(c, { noPin: noPin || 200000 });
  return c;
}
/* The mint's answer to the swap after `ms` (`ctx.hang`), noted as it comes: when, and how many commands the card had had by then. */
/* (`then`: what the card does once the mint has answered, set then: the sheet's own look for the card at its start is a new time in the
 * field, `tap()`, which a leave set before it would not outlast) */
function mintAfter(w, c, ms, then) {
  const mark = { at: 0, sent: -1, n: 0 };
  w.R.hang = (m) => {
    mark.n += 1;
    setTimeout(() => { mark.at = Date.now(); mark.sent = c.sent.length; if (then) then(); }, ms);
    return { reach: true, answerAfter: ms };
  };
  return mark;
}
// what the sheet said, in order; and the lines of each phase
const says = (w) => w.R.sheet.filter((x) => /^say: /.test(x)).map((x) => x.slice(5));
const begins = (w) => w.R.sheet.filter((x) => /^begin:/.test(x)).length;
const owedTo = (w, c) => w.R.W.cardOwed().filter((r) => r.card === c.key);
function phases(w) {
  const lines = says(w);
  const firstAdd = lines.findIndex((l) => /^Keep holding\. Adding |^Adding /.test(l));
  const lastPay = lines.map((l) => /^Paying /.test(l)).lastIndexOf(true);
  return { lines, firstAdd, lastPay, inOrder: firstAdd >= 0 && lastPay < firstAdd, paying: lines.filter((l) => /^Paying /.test(l)), adding: lines.filter((l) => /^Keep holding\. Adding |^Adding /.test(l)) };
}
function pay(w, c, sats, o) {
  const opts = o || {};
  w.R.sheet.length = 0;
  w.R.ends.length = 0;
  w.R.heldMint.length = 0;
  w.released.length = 0;
  w.handOff.length = 0;
  w.till.toasts.length = 0;
  w.till.state.screen = 'confirm';
  w.till.asking = sats;
  w.R.nfc = c;
  c.tap();
  c.sent.length = 0;
  // (what the card does in this tap, set after its tap: `leaveBefore` and the like)
  if (opts.before) opts.before();
  const seen = watchBehind(w.till, w.R);
  if (opts.start) opts.start(); else w.till.payByCard();
  return seen;
}
const tapOver = (w) => !(w.till._fcTaps > 0) && !w.till._fcReceiveT;
async function done(w, cond, what) {
  await until(what || 'the payment over', () => tapOver(w) && (!cond || cond()));
  await wait(120);
  await settle();
}

(async () => {
  console.log('card software ' + CARD_V);

  /* ---- 1: a fast mint, 3 and 8 pieces ------------------------------------------------------------------------------------ */
  for (const [price, pieces] of [[4096 - 7, 3], [4096 - 255, 8]]) {
    const w = await world();
    const c = await aCard(w);
    const mark = mintAfter(w, c, 40);
    const seen = pay(w, c, price);
    await done(w, () => c.balance() === 4096 - price);
    const ph = phases(w);
    const after = mark.sent >= 0 ? c.sent.slice(mark.sent).map(insOf) : ['(no answer seen)'];
    const change = 4096 - price;
    ok(begins(w) === 1 && c.balance() === change && owedTo(w, c).length === 0 && !pinSent(c) && w.released.length >= 1,
       '1  change of ' + change + ' (' + pieces + ' pieces): one sheet, all of it on the card, nothing owed, no PIN, PAID',
       JSON.stringify({ sheets: begins(w), card: c.balance(), owed: owedTo(w, c).length, released: w.released }));
    ok(ph.inOrder && ph.paying.length >= 1 && ph.adding[0] === 'Keep holding. Adding ₿' + change.toLocaleString('en-US') + ' change.'
       && ph.adding.slice(-1)[0] === 'Adding ₿' + change.toLocaleString('en-US') + ' change: ' + pieces + ' of ' + pieces,
       '1  the sheet: "Paying ₿' + price.toLocaleString('en-US') + '" first, then "Keep holding. Adding ₿' + change + ' change." and "… ' + pieces + ' of ' + pieces + '", never the two at once', JSON.stringify(ph.lines));
    ok(/PAYING/.test(seen.titles()) && /ADDING CHANGE/.test(seen.titles()) && !/1g/.test(seen.schemes()) && seen.titles().indexOf('PAYING') < seen.titles().indexOf('ADDING CHANGE'),
       '1  the screen: PAYING, then ADDING CHANGE in contact, never CARD LOST', seen.titles() + ' / ' + seen.schemes());
    ok(seen.some((x) => x.title === 'ADDING CHANGE' && x.amount === '₿' + change.toLocaleString('en-US')), '1  ADDING CHANGE over the change’s figure', JSON.stringify(seen.map((x) => [x.title, x.amount])));
    // (KEYSET_KEYS P1 = 3 after the answer is the card's own part still going, begun while the mint was asked, and never sent twice)
    const all = c.sent.map(insOf);
    const shows = all.filter((x) => x === '38').length, loads = all.filter((x) => x === '27').length;
    const firstLoad = all.indexOf('27');
    ok(after.every((x) => x === '27' || x === '1a' || x === '38') && loads === pieces && shows === pieces && all.lastIndexOf('38') < firstLoad && all.slice(firstLoad).every((x) => x === '27' || x === '1a'),
       '1  after the mint’s answer: LOAD_CHANGE a piece (and GET_DLEQ, the proof of what went on), with every key shown once, before it; no read again',
       JSON.stringify({ after: after.join(' '), shows, loads }));
    ok(w.R.heldMint.every((p) => p === '/v1/swap') && w.R.heldMint.length === 1, '1  the one ask of the mint with the card held is this payment’s swap', w.R.heldMint.join(' '));
    ok(w.R.ends.length === 1 && w.R.ends[0].outcome === 'done' && w.R.ends[0].mark === 'check', '1  the sheet ends with the tick, once', JSON.stringify(w.R.ends));
    seen.stop();
    booksGood('1  ' + pieces + ' pieces', w.R, w.H);
  }

  /* ---- 2: the cap --------------------------------------------------------------------------------------------------------- */
  {
    const w = await world();
    // (the stand-in's swap takes ~350 ms of the page's own work besides the mint's answer)
    w.till.FC_HOLD_THROUGH_MS = 1500;
    const c = await aCard(w);
    mintAfter(w, c, 700);
    pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7);
    ok(begins(w) === 1 && w.R.ends[0].outcome === 'done' && owedTo(w, c).length === 0, '2  the mint answers inside the cap (~1,050 of 1,500 ms): held, one sheet',
       JSON.stringify({ sheets: begins(w), ends: w.R.ends.map((e) => e.outcome), card: c.balance() }));
  }
  {
    const w = await world();
    w.till.FC_HOLD_THROUGH_MS = 300;
    const c = await aCard(w);
    mintAfter(w, c, 1500);
    const seen = pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7 && begins(w) === 2);
    ok(w.R.ends[0].outcome === 'released' && begins(w) === 2 && c.balance() === 7 && owedTo(w, c).length === 0 && w.released.length >= 1,
       '2  past the cap (1,500 of 300 ms): the card let go at the cap, and today’s change tap puts the 7 on', JSON.stringify({ ends: w.R.ends.map((e) => e.outcome), sheets: begins(w), card: c.balance() }));
    ok(/remove|checking/.test(seen.path()) && seen.path().indexOf('verify') < seen.path().search(/remove|checking/), '2  the screen said ADDING CHANGE, then the card may go (REMOVE / CHECKING)', seen.path());
    seen.stop();
    booksGood('2  past the cap', w.R, w.H);
  }

  /* ---- 3: lifted during the wait ------------------------------------------------------------------------------------------ */
  {
    const w = await world();
    const c = await aCard(w);
    // (the card is gone as the first LOAD_CHANGE goes: lifted while the mint was asked; the same sheet finds it again)
    mintAfter(w, c, 60, () => c.leaveBefore('27', 1));
    const seen = pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7);
    ok(begins(w) === 1 && w.R.sheet.some((x) => /^again: /.test(x)) && c.balance() === 7 && owedTo(w, c).length === 0,
       '3  lifted during the wait: the same sheet asks for it again, and all 7 goes on', JSON.stringify({ sheets: w.R.sheet }));
    ok(!/1g/.test(seen.schemes()) && !/CARD LOST/.test(seen.titles()), '3  and never CARD LOST: the payment is made', seen.titles());
    ok(w.R.sheet.indexOf('again: Hold to add ₿7 change') >= 0, '3  the sheet asks for the rest as a change tap does: "Hold to add ₿7 change"', JSON.stringify(w.R.sheet.filter((x) => /^again:/.test(x))));
    seen.stop();
    booksGood('3  lifted during the wait', w.R, w.H);
  }
  {
    const w = await world();
    const c = await aCard(w);
    mintAfter(w, c, 60, () => c.leaveBefore('27', 1));
    // (and not brought back: the sheet's look for it finds nothing, and so does the change tap after it)
    const send0 = c.send.bind(c);
    let gone = false;
    c.send = (a) => { if (/^b027/i.test(a) && !gone) { gone = true; w.R.nfc = null; } return send0(a); };
    pay(w, c, 4096 - 7);
    await done(w, () => w.R.ends.length >= 1 && (!!card(w.till) || !!family(w.till) || begins(w) >= 2), 'the flow to settle');
    await wait(3000);
    await settle();
    const owed = owedTo(w, c).reduce((n, r) => n + (Number(r.sats) || 0), 0);
    ok(c.balance() === 0 && owed === 7 && w.released.length >= 0, '3b lifted and not brought back: all 7 still owed to the card, none lost', JSON.stringify({ card: c.balance(), owed }));
    c.send = send0;
    c.tap();
    const wrote = await w.R.W.cardWrite(c, { change: true }).then((r) => r, (e) => ({ refused: e && e.card }));
    ok(c.balance() === 7 && owedTo(w, c).length === 0, '3b and a later tap puts it on, once', JSON.stringify({ card: c.balance(), wrote: wrote.refused || wrote.sats }));
    w.R.nfc = c;
    booksGood('3b lifted, not back', w.R, w.H);
  }

  /* ---- 4: lifted after 1 of 3 -------------------------------------------------------------------------------------------- */
  {
    const w = await world();
    const c = await aCard(w);
    mintAfter(w, c, 40, () => c.leaveBefore('27', 2));
    const seen = pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7);
    const loads = c.sent.filter((a) => /^b027/i.test(a)).length;
    ok(begins(w) === 1 && w.R.sheet.some((x) => /^again: /.test(x)) && c.balance() === 7 && owedTo(w, c).length === 0 && loads === (PAIRS ? 2 : 3),
       '4  lifted after 1 of 3 pieces: that one stays on, the other two go on in the same sheet, none twice', JSON.stringify({ sheets: w.R.sheet, loads, card: c.balance() }));
    ok(!/1g/.test(seen.schemes()), '4  and no CARD LOST for money that went on', seen.schemes());
    const again4 = w.R.sheet.filter((x) => /^again:/.test(x));
    ok(again4.length >= 1 && /^again: Hold to add ₿[1-6] change$/.test(again4[0]), '4  and asks for what is still owed, not the whole change', JSON.stringify(again4));
    seen.stop();
    booksGood('4  lifted after 1 of 3', w.R, w.H);
  }

  /* ---- 5: the mint refuses ----------------------------------------------------------------------------------------------- */
  {
    const run = async (holdMs) => {
      const w = await world();
      w.till.FC_HOLD_THROUGH_MS = holdMs;
      const c = await aCard(w);
      w.R.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? '400\n' + JSON.stringify({ detail: 'Token already spent.', code: 11001 }) : null);
      pay(w, c, 4096 - 7);
      await done(w, () => w.R.ends.length >= 1, 'the refusal');
      await wait(300);
      await settle();
      w.R.fate = null;
      const up = card(w.till);
      return { ends: w.R.ends.map((e) => e.outcome).join(','), card: c.balance(), owed: owedTo(w, c).length, taken: w.R.W.cardTaken().length,
               up: up ? up.title : (family(w.till) ? family(w.till).title : ''), held: says(w).some((l) => /Adding/.test(l)) };
    };
    const today = await run(0);
    const held = await run(3000);
    ok(held.held && JSON.stringify(Object.assign({}, held, { held: false })) === JSON.stringify(Object.assign({}, today, { held: false })),
       '5  the mint refuses: let go first, and the same end as with no hold (sheet, card, rows, screen)', JSON.stringify({ today, held }));
  }

  /* ---- 6: a tail (the keeper, 2026-11-27: no PIN for change pieces) --------------------------------------------------------- */
  {
    const w = await world();
    const c = await aCard(w);
    mintAfter(w, c, 40);
    pay(w, c, 65);
    await done(w, () => c.balance() === 4024 && w.till.toasts.length > 0);
    const rows = owedTo(w, c);
    ok(begins(w) === 1 && !pad(w.till) && rows.length === 1 && !rows[0].own && (Number(rows[0].sats) || 0) === 7 && !pinSent(c)
       && says(w).indexOf('Keep holding. Adding ₿4,024 change.') >= 0
       && w.till.toasts.indexOf('₿7 more change goes on at the card’s next tap with its PIN, on any Foxy phone.') >= 0,
       '6  change of 11 pieces, the card makes 8, with no PIN: held, its own 4,024 on in one tap, no PIN pad; the 7 owed to the card, dropped off and said',
       JSON.stringify({ sheets: begins(w), card: c.balance(), rows, says: says(w), toasts: w.till.toasts }));
    booksGood('6  a tail with no PIN', w.R, w.H);
    const c2 = await aCard(w, 4096, 0);
    mintAfter(w, c2, 40);
    pay(w, c2, 65);
    await until('6  the pad', () => !!pad(w.till));
    pad(w.till).type('1234');
    await done(w, () => c2.balance() === 4031);
    ok(begins(w) === 2 && owedTo(w, c2).length === 0 && says(w).indexOf('Keep holding. Adding ₿4,031 change.') >= 0,
       '6  the same paid with the PIN: the PIN tap is held and puts all 4,031 on, the tail with that PIN', JSON.stringify({ sheets: begins(w), card: c2.balance(), says: says(w) }));
    booksGood('6  a tail with the PIN', w.R, w.H);
  }

  /* ---- 7: an exact payment -------------------------------------------------------------------------------------------------- */
  {
    const w = await world();
    const c = await aCard(w);
    pay(w, c, 4096);
    await done(w, () => c.balance() === 0);
    ok(begins(w) === 1 && !says(w).some((l) => /Adding|^Paying/.test(l)) && w.R.ends[0].outcome === 'released' && owedTo(w, c).length === 0,
       '7  an exact payment: not held, one sheet, nothing said of change', JSON.stringify({ ends: w.R.ends, says: says(w) }));
  }

  /* ---- 8: a payment made with the PIN -------------------------------------------------------------------------------------- */
  {
    const w = await world();
    const c = await aCard(w, 4096, 0);
    mintAfter(w, c, 40);
    pay(w, c, 4096 - 255);
    await until('8  the pad', () => !!pad(w.till));
    const at = c.sent.length;
    pad(w.till).type('1234');
    await done(w, () => c.balance() === 255);
    const second = w.R.sheet.slice(w.R.sheet.findIndex((x, i) => i > 0 && /^begin:/.test(x)));
    ok(begins(w) === 2 && second.some((x) => /^say: Keep holding\. Adding ₿255 change\./.test(x)) && owedTo(w, c).length === 0 && pinSent(c, at),
       '8  with the PIN: the PIN tap is held, its 8 pieces of change on in that tap, no third sheet', JSON.stringify({ sheets: begins(w), second, card: c.balance() }));
    ok(c.sent.slice(at).filter((a) => /^b040/.test(a)).length === 1, '8  the PIN sent once, in that tap; none with the change', String(c.sent.slice(at).filter((a) => /^b040/.test(a)).length));
    booksGood('8  with the PIN', w.R, w.H);
  }

  /* ---- 9: the per-second limit's wait, then the hold ---------------------------------------------------------------------- */
  {
    const w = await world();
    const c = await aCard(w);
    // a per tap limit under the price: the card waits (it asks "keep holding") before it signs (flashcard-wait-31.js)
    c.state.tapLimit = 1000;
    mintAfter(w, c, 40);
    pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7);
    const ph = phases(w);
    const over = ph.paying.filter((l) => /Over per tap limit/.test(l));
    ok(over.length >= 1 && ph.inOrder && ph.adding.length >= 2 && begins(w) === 1,
       '9  the limit’s wait says "Paying ₿4,089. Over per tap limit", then the hold says "Adding ₿7 change", in that order and never both', JSON.stringify(ph.lines));
    booksGood('9  wait then hold', w.R, w.H);
  }

  /* ---- 10: a dollar card, a share of a bill, a till in both ---------------------------------------------------------------- */
  {
    const w = await world({ units: ['sat', 'usd'] });
    const c = newCard(w.H, undefined, { format: 4 });
    await w.H.W.cardSetUp(c, { pin: '1234', unit: 'usd' });
    c.tap();
    await binaryLoad(w.H, c, 2048, { pin: '1234' });
    c.tap();
    await w.H.W.cardSetLimit(c, { noPin: 100000 });
    mintAfter(w, c, 40);
    pay(w, c, 0, { start: () => w.till.fcPayStart(0, false, null, null, { cents: 1793, bolt11: '', hash: '', sats: 0 }) });
    await done(w, () => c.balance() === 255);
    ok(begins(w) === 1 && says(w).indexOf('Keep holding. Adding $2.55 change.') >= 0 && owedTo(w, c).length === 0,
       '10 a dollar card paying $17.93 from $20.48: held, $2.55 of change in cents, eight pieces, one sheet', JSON.stringify({ says: says(w), card: c.balance() }));
    booksGood('10 dollars', w.R, w.H);
  }
  {
    const w = await world({ units: ['sat', 'usd'] });
    const c = await aCard(w);
    mintAfter(w, c, 40);
    pay(w, c, 4096 - 7, { start: () => w.till.fcPayStart(4096 - 7, false, null, null, { cents: 300, bolt11: '', hash: '', sats: 0, both: true, main: 'sat' }) });
    await done(w, () => c.balance() === 7);
    ok(begins(w) === 1 && says(w).some((l) => /^Keep holding\. Adding ₿7 change\./.test(l)) && owedTo(w, c).length === 0,
       '10 a till in both, a bitcoin card: held, its sats stay sats, one sheet', JSON.stringify({ says: says(w), card: c.balance() }));
    booksGood('10 a till in both', w.R, w.H);
  }
  {
    const w = await world({ split: true });
    const c = await aCard(w);
    const noted = [], moved = [];
    w.till.fcShareNote = (share, hash) => noted.push(hash);
    w.till.fcShareMoved = (share, hash) => moved.push(hash);
    mintAfter(w, c, 40);
    pay(w, c, 4096 - 7, { start: () => w.till.fcPayStart(4096 - 7, false, { idx: 0, hash: 'share-1' }) });
    await done(w, () => c.balance() === 7);
    ok(begins(w) === 1 && says(w).some((l) => /Adding ₿7 change/.test(l)) && moved.length === 1 && noted.length >= 1 && owedTo(w, c).length === 0,
       '10 a share of a split bill: held, the share noted and moved once, one sheet', JSON.stringify({ noted, moved, card: c.balance() }));
  }

  /* ---- 11: the lock during the hold ------------------------------------------------------------------------------------------ */
  {
    const w = await world();
    const c = await aCard(w);
    let lockedAt = -1;
    w.R.hang = () => {
      setTimeout(() => { lockedAt = c.sent.length; w.till._fcFlowGen = (w.till._fcFlowGen || 0) + 1; w.till.fcPinsForget(); w.till._pinLocked = true; }, 30);
      return { reach: true, answerAfter: 200 };
    };
    pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7);
    ok(lockedAt >= 0 && !pinSent(c, lockedAt) && owedTo(w, c).length === 0 && begins(w) === 1 && !w.till._fcTailPin,
       '11 locked while held: the change goes on in that tap, with no PIN sent after the lock and none kept', JSON.stringify({ lockedAt, card: c.balance(), owed: owedTo(w, c).length }));
    w.till._pinLocked = false;
    booksGood('11 locked', w.R, w.H);
  }
  {
    const w = await world();
    const c = await aCard(w);
    w.R.hang = () => {
      setTimeout(() => { w.till._fcFlowGen = (w.till._fcFlowGen || 0) + 1; w.till.fcPinsForget(); w.till._pinLocked = true; c.leaveBefore('27', 1); }, 30);
      return { reach: true, answerAfter: 200 };
    };
    pay(w, c, 4096 - 7);
    await until('11 the sheet over', () => w.R.ends.length >= 1 && !(w.till._fcTaps > 0));
    await wait(3000);
    await settle();
    const owed = owedTo(w, c).reduce((n, r) => n + (Number(r.sats) || 0), 0);
    ok(begins(w) === 1 && !w.R.sheet.some((x) => /^again: /.test(x)) && owed === 7 && c.balance() === 0,
       '11 locked, and the card lifted: no sheet asked for under the lock, all 7 still owed to the card', JSON.stringify({ sheets: w.R.sheet, owed, card: c.balance() }));
    w.till._pinLocked = false;
    c.tap();
    await w.R.W.cardWrite(c, { change: true }).then(null, () => null);
    ok(c.balance() === 7 && owedTo(w, c).length === 0, '11 and put on once, at the tap after the unlock', String(c.balance()));
    booksGood('11 locked and lifted', w.R, w.H);
  }

  /* ---- 12: the drop-off held while the card is held ------------------------------------------------------------------------ */
  {
    const w = await world();
    const c = await aCard(w);
    const mark = mintAfter(w, c, 80);
    pay(w, c, 4096 - 7);
    let hash = '';
    await until('12 held', () => { const o = w.till._fcTapO; if (o && o.held) hash = o.held.hash; return !!hash; });
    await done(w, () => c.balance() === 7);
    const holdAt = w.handOff.findIndex((x) => x.h === hash && x.ms > 0);
    const letAt = w.handOff.findIndex((x) => x.h === hash && x.ms === 0);
    const lastLoad = c.sent.map((a) => /^b027/i.test(a)).lastIndexOf(true);
    ok(holdAt >= 0 && w.handOff[holdAt].at <= mark.at && (letAt < 0 || letAt > holdAt) && lastLoad >= 0,
       '12 the change’s drop-off is held from the card’s signature, before the mint answers, and let go only after the change is on',
       JSON.stringify({ hash: hash.slice(0, 12), handOff: w.handOff.map((x) => [x.h.slice(0, 12), x.ms]), mintAt: mark.at }));
  }

  /* ---- 14: a tail with no PIN, the card lifted part way through its own change (re-review of b9fab9c3, N2, N3, N4) ----------------- */
  {
    const w = await world();
    w.till.FC_HOLD_THROUGH_MS = 1000;
    const c = await aCard(w);
    // the tail's own swap (the second ask of the mint) slow: 4 s; the card gone at its second LOAD_CHANGE and never back
    let swaps = 0;
    w.R.hang = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) && ++swaps === 2 ? { reach: true, answerAfter: 4000 } : null);
    const send0 = c.send.bind(c);
    let n27 = 0;
    c.send = (a) => { if (/^b027/i.test(a) && ++n27 === 2) { w.R.nfc = null; return Promise.reject(new Error('gone')); } return send0(a); };
    const endAt = [];
    const push0 = w.R.ends.push.bind(w.R.ends);
    w.R.ends.push = (x) => { endAt.push(Date.now()); return push0(x); };
    const at = Date.now();
    pay(w, c, 65);
    await done(w, () => w.R.ends.length >= 1 && !(w.till._fcTaps > 0), 'the held tap over');
    await wait(4500);
    await settle();
    c.send = send0;
    const held = w.R.heldMint.filter((p) => p === '/v1/swap').length;
    const againLine = w.R.sheet.filter((x) => /^again:/.test(x))[0] || '';
    const own = owedTo(w, c).filter((r) => r.own).reduce((n, r) => n + (Number(r.sats) || 0), 0);
    const tail = owedTo(w, c).filter((r) => !r.own).reduce((n, r) => n + (Number(r.sats) || 0), 0);
    ok(endAt.length >= 1 && endAt[0] - at < 3000 && held <= 2 && c.balance() === (PAIRS ? 3072 : 2048) && tail === 7,
       '14 lifted part way through its own change, the tail’s swap slow: the card let go within the cap, never held for the tail’s 4 s; the 7 still owed',
       JSON.stringify({ endMs: endAt[0] - at, heldSwaps: held, card: c.balance(), own, tail }));
    ok(againLine === 'again: Hold to add ₿' + (4024 - 2048).toLocaleString('en-US') + ' change' || againLine === '',
       '14 and the rest asked for (if at all) is only what goes on with no PIN, never the tail', againLine);
    ok(!pad(w.till) && !w.till.toasts.some((t) => /CHANGE NOT MADE|did not make/.test(t)) && !(card(w.till) && /NOT MADE/.test(card(w.till).title)),
       '14 no PIN pad, and the change on the card never said as not made', JSON.stringify({ up: card(w.till) && card(w.till).all, toasts: w.till.toasts }));
    booksGood('14 lifted with a tail', w.R, w.H);
    w.R.hang = null;
  }

  /* ---- 13: the stand-in's timings ------------------------------------------------------------------------------------------- */
  {
    // the field log's costs (iPhone 17 Pro, Cashu Card 3.2): LOAD_CHANGE ~0.5 s, KEYSET_KEYS/3 ~66 ms, a read ~60 ms; the mint at 1 s
    const cost = (a) => (/^b027/i.test(a) ? 500 : /^b038/i.test(a) ? 66 : /^b024/i.test(a) ? 300 : 40);
    const rows = [];
    for (const [price, pieces] of [[4096 - 1, 1], [4096 - 7, 3], [4096 - 31, 5], [4096 - 255, 8]]) {
      const w = await world();
      const c = await aCard(w);
      const send0 = c.send.bind(c);
      let lastLoadAt = 0;
      c.send = (a) => wait(cost(a)).then(() => send0(a)).then((r) => { if (/^b027/i.test(a)) lastLoadAt = Date.now(); return r; });
      const mark = mintAfter(w, c, 1000);
      let heldAt = 0;
      const step0 = w.till.fcHoldStep.bind(w.till);
      w.till.fcHoldStep = (s, i) => { if (s === 'mint' && i && i.hold && !heldAt) heldAt = Date.now(); return step0(s, i); };
      pay(w, c, price);
      await done(w, () => c.balance() === 4096 - price);
      rows.push({ pieces, hold: lastLoadAt - heldAt, afterMint: lastLoadAt - mark.at });
      ok(begins(w) === 1 && c.balance() === 4096 - price && lastLoadAt - mark.at < pieces * 600 + 400,
         '13 ' + pieces + ' piece(s): held ' + (lastLoadAt - heldAt) + ' ms from the signature to the last LOAD_CHANGE, ' + (lastLoadAt - mark.at) + ' ms of it after the mint answered',
         JSON.stringify({ sheets: begins(w), card: c.balance(), hold: lastLoadAt - heldAt, afterMint: lastLoadAt - mark.at }));
    }
    console.log('      timings (stand-in, mint 1 s): ' + rows.map((r) => r.pieces + ' piece(s) hold ' + r.hold + ' ms, mint to last LOAD_CHANGE ' + r.afterMint + ' ms').join('; '));
  }

  /* ---- 15: the swap's first circuit silent while the card is held (Build 29; the 17 Pro's log: no hold succeeded, the mint answering at
   * 4.4 s against the 3.0 s cap): the same swap is sent again on another circuit at 1.2 s, and the hold still succeeds in its cap ---- */
  {
    const w = await world();
    const c = await aCard(w);
    let n = 0;
    const circuits = [];
    w.R.hang = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? (circuits.push(m.circuit || ''), ++n === 1 ? { reach: false } : null) : null);
    const began = Date.now();
    pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7);
    const ms = Date.now() - began;
    await new Promise((r) => setTimeout(r, 500));
    ok(begins(w) === 1 && w.R.ends[0] && w.R.ends[0].outcome === 'done' && owedTo(w, c).length === 0 && n === 2 && circuits[0] !== circuits[1],
       '15 the first circuit silent with the card held: sent again at 1.2 s on another circuit, and the change on in the same sheet',
       JSON.stringify({ sheets: begins(w), ends: w.R.ends.map((e) => e.outcome), card: c.balance(), swaps: n, ms }));
    ok(w.R.W._askAgainOpen() === 0, '15 and no asking-again timer is left', String(w.R.W._askAgainOpen()));
    w.R.hang = null;
    booksGood('15 sent again in the hold', w.R, w.H);
  }

  /* ---- 16: a card 3.3 paying with the PIN (the keeper, 2026-12-03): the change all made by the till, shaped to fill the drawer (up to
   * 15 pieces, the whole tap under about 5 s at the fast load's cost), put on in the PIN tap by LOAD_PROOF with each piece's proof; the
   * card makes none of it (no change opening, no LOAD_CHANGE). A payment with no PIN, and a card 3.2, as in 1 and 8. */
  {
    const w = await world();
    const c = await aCard(w, 4096, 0, '3.3');
    mintAfter(w, c, 40);
    // (change of 4,095: a whole set of twelve pieces, more than the eight a card before 3.3 makes itself)
    pay(w, c, 1);
    await until('16 the pad', () => !!pad(w.till));
    const at = c.sent.length;
    pad(w.till).type('1234');
    await done(w, () => c.balance() === 4095);
    const tapCmds = c.sent.slice(at);
    const proved = tapCmds.filter((a) => /^b03001/.test(a)).length;
    const unproved = c.state.slots.map((x, i) => (x && x.status === 1 && !(c.state.dleq && c.state.dleq[i]) ? i : -1)).filter((i) => i >= 0);
    const amounts = c.state.slots.filter((x) => x && x.status === 1).map((x) => parseInt(x.data.substr(16, 8), 16)).sort((a, b) => a - b);
    ok(begins(w) === 2 && c.balance() === 4095 && owedTo(w, c).length === 0 && proved >= 12 && proved <= 15 && !tapCmds.some((a) => /^b027/.test(a))
       && !c.state.openings.some((x) => x.state === 'pending') && unproved.length === 0,
       '16 a card 3.3 with the PIN: the till makes all of its change (12 pieces and up to 15, shaped to the drawer), on in the PIN tap by LOAD_PROOF with proofs; no LOAD_CHANGE',
       JSON.stringify({ sheets: begins(w), card: c.balance(), owed: owedTo(w, c).length, proved, amounts, unproved: unproved.length }));
    console.log('      PIN payment with change (card 3.3): ' + begins(w) + ' sheet(s), ' + tapCmds.length + ' commands in the PIN tap');
    /* (review H3: under the PIN to pay alone the card takes back the payment's own outputs' count and sum, in the first spent piece's keyset;
     * this phone never names a keyset, SPEND_ALL_OUTPUTS P1 = 1, so no load is answered as if it went on) */
    const outs16 = tapCmds.filter((a) => /^b023/.test(a));
    ok(outs16.length > 0 && outs16.every((a) => a.slice(4, 6) === '00'), '16f SPEND_ALL_OUTPUTS always P1 = 0: no keyset named, the card held to the first spent piece\u2019s', JSON.stringify(outs16.map((a) => a.slice(0, 8))));
    // (the PIN given to pay alone, VERIFY_PIN P2 = 01, its till-made change on under it, and nothing read under it: no balance, piece
    // list, history or change opening)
    const verifies = tapCmds.filter((a) => /^b040/.test(a));
    const reads = tapCmds.filter((a) => /^b0(11|12|13|14|18)/.test(a) || (/^b017/.test(a) && a.slice(6, 8) !== '02'));
    ok(verifies.length === 1 && verifies[0].slice(6, 8) === '01' && reads.length === 0 && proved >= 12,
       '16a the PIN tap gives the PIN to pay alone (VERIFY_PIN P2 = 01), the change on under it, nothing read',
       JSON.stringify({ verifies: verifies.map((a) => a.slice(0, 8)), reads: reads.map((a) => a.slice(0, 8)), proved }));
    /* 16k (the keeper's d7 A, 2026-12-04): a mint with one sat keyset: no table of keysets read in any sheet of the payment (GET_CARD
     * P1 = 2), so a PIN payment there asks the card nothing more than before */
    ok(!c.sent.some((a) => /^b01602/.test(a)), '16k a mint with one sat keyset: no table read in the payment (0 GET_CARD P1 = 2 of ' + c.sent.length + ' commands, ' + tapCmds.length + ' in the PIN tap)',
       JSON.stringify({ tables: c.sent.filter((a) => /^b01602/.test(a)).length }));
    booksGood('16 a card 3.3 with the PIN', w.R, w.H);
  }
  {
    // (a slow mint, past the cap: the card let go, and the change goes on at a quick second tap, the PIN still bound: not typed again)
    const w = await world();
    w.till.FC_HOLD_THROUGH_MS = 300;
    const c = await aCard(w, 4096, 0, '3.3');
    mintAfter(w, c, 1500);
    pay(w, c, 1);
    await until('16c the pad', () => !!pad(w.till));
    pad(w.till).type('1234');
    await done(w, () => c.balance() === 4095 && begins(w) >= 3);
    const pads = w.till.toasts.filter((x) => /PIN/.test(String(x))).length;
    ok(c.balance() === 4095 && owedTo(w, c).length === 0 && begins(w) === 3 && c.sent.filter((a) => /^b03001/.test(a)).length >= 12 && !pad(w.till) && pads === 0,
       '16c a slow mint: the card let go at the cap, the change on at a second tap with the PIN still bound (no PIN asked again)',
       JSON.stringify({ card: c.balance(), owed: owedTo(w, c).length, sheets: begins(w), ends: w.R.ends.map((e) => e.outcome) }));
  }
  {
    /* 16d (candidate 10, D270/D272): the card answers 6A8F to the till-made change's loads under the PIN to pay (a keyset not the payment's,
     * past the bound): none of the change is lost or left stuck: it is owed to the card here whole, and a later PIN tap puts it on. */
    const w = await world();
    const c = await aCard(w, 4096, 0, '3.3');
    mintAfter(w, c, 40);
    const send0 = c.send.bind(c);
    let refuse = true;
    c.send = (a) => (refuse && /^b03001/.test(String(a).toLowerCase()) ? Promise.resolve('6a8f') : send0(a));
    pay(w, c, 1);
    await until('16d the pad', () => !!pad(w.till));
    pad(w.till).type('1234');
    await done(w, () => true);
    await wait(300); await settle();
    const rows = owedTo(w, c).filter((r) => !r.stuck);
    const owed = rows.reduce((n, r) => n + (Number(r.sats) || Number(r.amount) || 0), 0);
    ok(c.balance() + owed === 4095, '16d the card refuses the till-made change (6A8F): all of it owed to the card here, none lost or stuck',
       JSON.stringify({ card: c.balance(), owed, rows: owedTo(w, c).map((r) => ({ sats: r.sats, stuck: !!r.stuck, why: r.why })) }));
    refuse = false;
    c.send = send0;
    c.tap();
    const wrote = await w.R.W.cardWrite(c, { pin: '1234', only: c.key }).then((x) => x, (e) => ({ failed: (e && e.card) || String(e) }));
    await settle();
    ok(c.balance() === 4095 && owedTo(w, c).filter((r) => !r.stuck).length === 0, '16e and the next tap with the PIN puts it on: 4,095 on the card',
       JSON.stringify({ card: c.balance(), wrote: wrote.failed || wrote.amount, owed: owedTo(w, c).length }));
  }
  {
    // (and with no PIN, a card 3.3 makes its own change as before: held, LOAD_CHANGE, no LOAD_PROOF)
    const w = await world();
    const c = await aCard(w, 4096, undefined, '3.3');
    mintAfter(w, c, 40);
    pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7);
    ok(begins(w) === 1 && c.balance() === 7 && !c.sent.some((a) => /^b030/.test(a)) && c.sent.some((a) => /^b027/.test(a)),
       '16b a card 3.3 with no PIN: its own change as before (LOAD_CHANGE, no LOAD_PROOF), one sheet', JSON.stringify({ sheets: begins(w), card: c.balance() }));
  }

  {
    /* (review H5) the fast load of the card's own change refused for a moment (a transient answer, 6F00): the opening is never marked stuck
     * 'signature' for it; it goes on by the slow LOAD_CHANGE in the same tap, and nothing is left owed or stuck */
    const w = await world();
    const c = await aCard(w, 4096, undefined, '3.3');
    mintAfter(w, c, 40);
    const send0 = c.send.bind(c);
    let refusedFast = 0;
    c.send = (a) => (/^b027..../i.test(a) && a.slice(6, 8).toLowerCase() === '12' ? (refusedFast += 1, Promise.resolve('6f00')) : send0(a));
    pay(w, c, 4096 - 7);
    await done(w, () => c.balance() === 7);
    const slow = c.sent.filter((a) => /^b027/.test(a) && a.slice(6, 8) === '02').length;
    ok(refusedFast >= 1 && c.balance() === 7 && slow >= 1 && owedTo(w, c).filter((r) => r.stuck).length === 0 && owedTo(w, c).length === 0,
       '16g every fast change load refused 6F00: the slow LOAD_CHANGE puts it on in the same tap, nothing stuck', JSON.stringify({ refusedFast, card: c.balance(), slow, owed: owedTo(w, c).map((r) => r.stuck ? 'stuck' : 'owed') }));
  }

  {
    /* 16h (b32 review MEDIUM-1, the H3 fallback; the keeper's d7 A, 2026-12-04, backlog 574): the mint rotates its sat keyset after the
     * card was loaded with 64; the holder then puts 1 on in the new keyset (the card taught it). A card 3.3 paying 2 with the PIN at a till
     * spends the 64 of the old keyset first, which is not the till's active keyset. Under the PIN to pay alone the card would take back
     * only pieces of the first spent piece's keyset (D270), so this phone does not shape the change to load in the PIN tap (no LOAD_PROOF
     * sent there to be refused 6A8F): the card is asked for its own change instead (`note.own`). The mint lists two sat keysets, so the
     * PIN tap reads the card's table of keysets once, before BEGIN (`cardManyKeysets`, `cardPriceStart`): the new keyset is taught, and
     * the card makes its change in it in the PIN tap: two sheets, nothing owed, no PIN asked again. */
    let c = null, oldKs = '';
    const w = await world({ beforeTill: async (H) => {
      c = await aCard({ H }, 64, 0, '3.3');
      oldKs = H.mint.keysetId().slice(0, 16);
      H.mint.rotate();
      c.tap();
      await binaryLoad(H, c, 1, { pin: '1234' });
      c.tap();
    } });
    const fresh = w.H.mint.keysetId().slice(0, 16);
    const held0 = c.state.slots.filter((x) => x && x.status === 1).map((x) => x.data.slice(0, 16) + ':' + parseInt(x.data.substr(16, 8), 16));
    mintAfter(w, c, 40);
    // (when each command went to the card, for the time the table's read adds between it and BEGIN)
    const sentAt = [];
    const send0 = c.send.bind(c);
    c.send = (a) => { sentAt.push({ a: String(a).toLowerCase(), t: process.hrtime.bigint() }); return send0(a); };
    pay(w, c, 2);
    await until('16h the pad', () => !!pad(w.till));
    const at = c.sent.length, atT = sentAt.length;
    pad(w.till).type('1234');
    await until('16h the PIN tap', () => c.sent.slice(at).some((a) => /^b024/.test(a)));
    await done(w, () => c.balance() === 63);
    await wait(300); await settle();
    const tapEnd = c.sent.slice(at).findIndex((a, i, l) => i > 0 && /^00a404/.test(a) && l.slice(0, i).some((x) => /^b024/.test(x)));
    const pinTap = c.sent.slice(at, tapEnd < 0 ? undefined : at + tapEnd);
    const pads = w.till.toasts.filter((x) => /PIN/.test(String(x))).length;
    const spent = c.state.slots.filter((x) => x && x.status === 2).map((x) => x.data.slice(0, 16));
    const changeKs = [...new Set(c.state.slots.filter((x) => x && x.status === 1).map((x) => x.data.slice(0, 16)))].sort();
    const tables = pinTap.filter((a) => /^b01602/.test(a)).length;
    const beginAt = pinTap.findIndex((a) => /^b022/.test(a)), tableAt = pinTap.findIndex((a) => /^b01602/.test(a));
    const later = sentAt.slice(atT);
    const tI = later.findIndex((x) => /^b01602/.test(x.a));
    const addedMs = tI >= 0 && later[tI + 1] ? Number(later[tI + 1].t - later[tI].t) / 1e6 : -1;
    console.log('16h the table read before BEGIN: one command, ' + addedMs.toFixed(2) + ' ms in the stand-in from its sending to the next command\u2019s');
    ok(oldKs !== fresh && spent.length === 1 && spent[0] === oldKs && c.balance() === 63 && owedTo(w, c).length === 0 && begins(w) === 2 && !pad(w.till) && pads === 0
       && !pinTap.some((a) => /^b030/.test(a)) && pinTap.some((a) => /^b027/.test(a)) && changeKs.join() === [fresh].join(),
       '16h a card 3.3 with the PIN, its first piece of a rotated keyset, the new keyset taught: the card makes its own change in the PIN tap (LOAD_CHANGE, no LOAD_PROOF), two sheets, nothing owed, nothing lost',
       JSON.stringify({ oldKs, fresh, held0, spent, card: c.balance(), owed: owedTo(w, c).length, sheets: begins(w), pinTap: pinTap.map((a) => a.slice(0, 6)), changeKs }));
    ok(tables === 1 && tableAt >= 0 && tableAt < beginAt, '16h at a mint with two sat keysets: the table read once in the PIN tap (GET_CARD P1 = 2), before BEGIN',
       JSON.stringify({ tables, tableAt, beginAt, addedMs }));
    booksGood('16h a rotated keyset', w.R, w.H);
  }
  {
    /* 16j: the same rotation, the card never taught the new keyset: neither the card (no table entry to make its change in) nor this
     * phone (the card takes back only the old keyset's pieces under the PIN to pay) can put the change on in the PIN tap. Nothing is lost:
     * the till makes the change after the swap, owed to the card, and it goes on at the next tap with the PIN still bound (no PIN asked
     * again), in the new keyset. */
    let c = null, oldKs = '';
    const w = await world({ beforeTill: async (H) => {
      c = await aCard({ H }, 4096, 0, '3.3');
      oldKs = H.mint.keysetId().slice(0, 16);
      H.mint.rotate();
    } });
    const fresh = w.H.mint.keysetId().slice(0, 16);
    mintAfter(w, c, 40);
    pay(w, c, 1);
    await until('16j the pad', () => !!pad(w.till));
    const at16j = c.sent.length;
    pad(w.till).type('1234');
    await done(w, () => c.balance() === 4095 && begins(w) >= 3);
    const pads = w.till.toasts.filter((x) => /PIN/.test(String(x))).length;
    const changeKs = [...new Set(c.state.slots.filter((x) => x && x.status === 1).map((x) => x.data.slice(0, 16)))];
    // (the PIN tap's commands up to its BEGIN: the table read there, once, as in 16h; a later tap's own read does not count)
    const pinTap16j = c.sent.slice(at16j);
    const begin16j = pinTap16j.findIndex((a) => /^b022/.test(a));
    const tables16j = begin16j < 0 ? -1 : pinTap16j.slice(0, begin16j).filter((a) => /^b01602/.test(a)).length;
    ok(oldKs !== fresh && c.balance() === 4095 && owedTo(w, c).length === 0 && begins(w) === 3 && !pad(w.till) && pads === 0 && changeKs.join() === fresh && tables16j === 1,
       '16j the card never taught the new keyset (its table read, the keyset not in it): today\u2019s path, the change owed after the PIN tap, on at the next tap with the PIN still bound, nothing lost',
       JSON.stringify({ card: c.balance(), owed: owedTo(w, c).length, sheets: begins(w), changeKs, tables16j }));
    booksGood('16j a rotated keyset the card does not know', w.R, w.H);
  }
  {
    /* 16l (backlog 574): a mint with two active sat keysets, the card's pieces in the one that is not the till's in use, and the card never
     * taught the till's. The mint still signs in the card's keyset, so the till makes the change in it: on by LOAD_PROOF in the PIN tap
     * under the PIN to pay (D270: the first spent piece's keyset), two sheets, nothing owed. SPEND_ALL_OUTPUTS names no keyset (P1 = 0). */
    let c = null, cardKs = '';
    const w = await world({ beforeTill: async (H) => {
      c = await aCard({ H }, 4096, 0, '3.3');
      cardKs = H.mint.keysetId().slice(0, 16);
      H.mint.rotate({ keepActive: true });
    } });
    const fresh = w.H.mint.keysetId().slice(0, 16);
    mintAfter(w, c, 40);
    pay(w, c, 1);
    await until('16l the pad', () => !!pad(w.till));
    const at16l = c.sent.length;
    pad(w.till).type('1234');
    await done(w, () => c.balance() === 4095);
    await wait(300); await settle();
    const tap16l = c.sent.slice(at16l);
    const beginAt = tap16l.findIndex((a) => /^b022/.test(a));
    const loadsInTap = tap16l.filter((a) => /^b03001/.test(a)).length;
    const outsNamed = tap16l.filter((a) => /^b02301/.test(a)).length;
    const changeKs = [...new Set(c.state.slots.filter((x) => x && x.status === 1).map((x) => x.data.slice(0, 16)))];
    ok(cardKs !== fresh && beginAt >= 0 && c.balance() === 4095 && owedTo(w, c).length === 0 && begins(w) === 2 && loadsInTap >= 1 && outsNamed === 0
       && changeKs.join() === cardKs && !tap16l.some((a) => /^b026/.test(a)),
       '16l two active sat keysets, the card\u2019s not the till\u2019s in use and the till\u2019s not taught: the till makes the change in the card\u2019s keyset, on by LOAD_PROOF in the PIN tap, two sheets, nothing owed, no keyset named',
       JSON.stringify({ cardKs, fresh, card: c.balance(), owed: owedTo(w, c).length, sheets: begins(w), loadsInTap, outsNamed, changeKs }));
    booksGood('16l two active keysets', w.R, w.H);
  }
  {
    /* 16i (b32 review MEDIUM-1): a dollar card 3.3 with the PIN, its pieces in the mint's usd keyset: the till's wallet for the payment is
     * the usd one, its keyset the first piece's, so the change is the till's own (LOAD_PROOF with proofs), never the fallback */
    const w = await world({ units: ['sat', 'usd'] });
    const c = newCard(w.H, undefined, { format: 4, version: '3.3' });
    await w.H.W.cardSetUp(c, { pin: '1234', unit: 'usd' });
    c.tap();
    await binaryLoad(w.H, c, 2048, { pin: '1234' });
    c.tap();
    mintAfter(w, c, 40);
    pay(w, c, 0, { start: () => w.till.fcPayStart(0, false, null, null, { cents: 1793, bolt11: '', hash: '', sats: 0 }) });
    await until('16i the pad', () => !!pad(w.till));
    const at = c.sent.length;
    pad(w.till).type('1234');
    await done(w, () => c.balance() === 255);
    const tapCmds = c.sent.slice(at);
    const usdKs = String(w.H.mint.usdId || '').slice(0, 16);
    const spentFirst = c.state.lastList ? c.state.slots[c.state.lastList[0]].data.slice(0, 16) : '';
    const proved = tapCmds.filter((a) => /^b03001/.test(a)).length;
    ok(spentFirst === usdKs && c.balance() === 255 && owedTo(w, c).length === 0 && proved >= 1 && !tapCmds.some((a) => /^b026/.test(a)),
       '16i a dollar card 3.3 with the PIN paying $17.93 of $20.48: the till makes its $2.55 of change in the usd keyset, on by LOAD_PROOF in the PIN tap, no fallback',
       JSON.stringify({ usdKs, spentFirst, card: c.balance(), owed: owedTo(w, c).length, proved, own: tapCmds.filter((a) => /^b026/.test(a)).length }));
    booksGood('16i a dollar card with the PIN', w.R, w.H);
  }

  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' FAILED' : '\nall passed');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
