'use strict';
/* flashcard-change-eight.js — a card makes all of its change up to its free openings, and pays with the pieces whose change is
 * the fewest (the owner, 2026-11-26, after two payments on an iPhone 14 Pro asked for the PIN for change of 11 and 7 pieces).
 *
 *     node tests/flashcard-change-eight.js
 *
 * Before: the card made the four largest pieces of its change (CARD_CHANGE_PIECES = 4) and the phone the rest, which goes on only
 * with the card's PIN in a third tap; and the paying pieces were the set that left the least change, whatever its pieces. Now
 * (08a-flashcard.js `cardChangeRoom`, `cardOpeningsFree`, `cardFewChange`):
 *   1  tonight's two payments, with the card's own pieces as the phone's log listed them: 7,299 is paid with 65,536 + 128 + 2 + 1
 *      (change 58,368, four pieces, where the 65,536 alone left 58,237, eleven: past the card's eight openings); 1,215 keeps its
 *      least-change set, 16,384 alone (15,169, seven pieces, which the card makes all of with its eight; review of b4/card-change-8); both
 *      end PAID with the change on in the same tap (one tap since 2026-11-27, the card held for its change; two before), no PIN sent,
 *      no question;
 *   2  change of 5, 6, 7 and 8 pieces from a card of one 4,096: the card makes all of it, PAID after the change tap, no question;
 *   3  change of 11 pieces (65 from the 4,096): the card's eight and a tail of three: one tap puts the card's eight on with no PIN, and
 *      the tail is dropped off for its next tap with the PIN (re-pinned on purpose, the keeper 2026-11-27: "do not ask for the PIN just
 *      for change pieces"; before, the PIN asked as the card was let go and one change tap with it);
 *   4  two openings still owed from an earlier payment: the card makes six of an eight-piece change (its free openings), the rest waits
 *      for the PIN; the room counts free places and openings (`_cardChangeRoom`): three places free is three, openings not read while
 *      some are owed is four;
 *   5  a dollar card: 2,048 cents paying 1,793 leaves 255 cents, eight pieces, all made by the card and put on with no PIN;
 *   6  the search is quick on a full card of 128 pieces;
 *   7  a card of 3.x names 16 outputs at the most in a payment that makes its change (D224): 1,023 from a 65,536 is ten outputs of this
 *      phone's and seven of the card's, so the card makes six and its 1 sat goes with this phone's (1,024, one output); a 2.3 card all
 *      seven. Never the shape the card refuses at SIGN (6AA0), which would begin the payment again with all of its change made here.
 * Every case fails on d0deb8bb (four pieces at the most, the least change).
 * (Re-pinned to eight on purpose, 2026-11-27: the keeper set six at 00:05 and changed it back to eight at about 12:35, because with the
 * fewest-pieces choice only about 0.3% of payments with change need more than eight. These cases are as they were before six.)
 */
const { funded, newCard, binaryLoad, OTHER_WORDS, CARD_V } = require('./flashcard-kit');
const { appOn, until, card, pad, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const TITLE = 'REST OF THE CHANGE NEEDS THE PIN';
const sum = (l) => l.reduce((a, b) => a + b, 0);
const bitsOf = (n) => { let b = 0; for (let x = n; x > 0; x = Math.floor(x / 2)) b += x % 2; return b; };
const pinSent = (c) => c.sent.some((a) => /^b040/.test(a));
// "65536×1 2048×1 …", as the phone's log lists what a card holds
const listed = (s) => s.split(' ').flatMap((t) => { const [a, n] = t.split('×').map(Number); return Array(n).fill(a); });
let serial = 0;
const asPool = (list) => list.map((n) => ({ amount: n, secret: 's' + (serial++) + '-' + n, id: 'k' }));
const stubMint = { getFeesForProofs: () => 0 };
const shaped = { info: { shaped: true, ownChange: true, wide: true, many: true, empty: 100, spent: 0, slots: 128 }, record: { unit: 'sat' } };
// (the phone's log, iPhone 14 Pro, 2026-11-26 21:29 and 21:32: what the card held when it paid; no secret is in it)
const HELD_7299 = listed('65536×1 2048×1 1024×1 512×1 256×1 128×3 64×1 32×2 16×2 8×1 4×2 2×3 1×1');
const HELD_1215 = listed('32768×1 16384×1 256×1 128×1 64×1 32×2 16×1 4×1 2×1');

(async () => {
  // (a mint whose largest piece is 65,536, as forge.flashapp.me's is: tonight's card held one)
  const H = await funded({ feePpk: 0, mintOpts: { keyBits: 17 } }, 300000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const W = H.W;

  /* ---- 1: tonight's two payments ------------------------------------------------------------------------------------------- */
  {
    const p1 = W.cardPickAll(stubMint, asPool(HELD_7299), 7299, null, shaped, null, false, true);
    const s1 = p1 ? sum(p1.map((p) => p.amount)) : 0;
    ok(p1 && p1.map((p) => p.amount).sort((a, b) => b - a).join('+') === '65536+128+2+1' && s1 - 7299 === 58368 && bitsOf(s1 - 7299) === 4,
       '1  7,299 from tonight’s card: 65,536 + 128 + 2 + 1, change 58,368 in four pieces (the 65,536 alone: 58,237, eleven)', p1 && p1.map((p) => p.amount).join('+'));
    const p3 = W.cardPickAll(stubMint, asPool(HELD_1215), 1215, null, shaped, null, false, true);
    const s3 = p3 ? sum(p3.map((p) => p.amount)) : 0;
    ok(p3 && p3.map((p) => p.amount).join('+') === '16384' && s3 - 1215 === 15169 && bitsOf(s3 - 1215) === 7,
       '1  1,215 from tonight’s card keeps the least change, the 16,384 alone: 15,169 in seven pieces, all of which the card makes with its eight openings', p3 && p3.map((p) => p.amount).join('+'));
  }

  const till = appOn(R, { screen: 'confirm' });
  till.satUsd = () => 0;
  const released = [];
  till.releaseHeldConfirm = (why) => { released.push(why); till._holdConfirmUntil = 0; till._holdConfirmFor = ''; };
  const begins = () => R.sheet.filter((x) => /^begin:/.test(x)).length;
  const owedTo = (c) => R.W.cardOwed().filter((r) => r.card === c.key);
  // a card loaded in these amounts, each cut in its powers of two (`binaryLoad`), with a no-PIN allowance over what it holds
  const aCard = async (loads) => {
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234', recoverable: false });
    for (const n of loads) await binaryLoad(H, c, n, { pin: '1234' });
    c.tap();
    await H.W.cardSetLimit(c, { noPin: 200000 });
    return c;
  };
  const pay = (c, sats) => {
    R.sheet.length = 0;
    R.ends.length = 0;
    released.length = 0;
    till.toasts.length = 0;
    till.state.screen = 'confirm';
    till.asking = sats;
    R.nfc = c;
    c.tap();
    c.sent.length = 0;
    till.payByCard();
  };
  // a no-PIN payment at the till that should end PAID after the change tap, with no question and nothing owed
  const paidClean = async (label, c, price, held) => {
    pay(c, price);
    await until(label + ': PAID', () => released.length >= 1 && !(till._fcTaps > 0), 30000).catch(() => {});
    await new Promise((res) => setTimeout(res, 200));
    await settle();
    const q = !!card(till) && card(till).title === TITLE;
    /* (one tap since 2026-11-27: the card made all of the change, so it is held while the mint answers and its change goes on in the
     * same sheet, 26f-flashcard.js `fcHoldAfter`; two taps before, the change tap after the card was let go) */
    ok(released.length === 1 && !q && owedTo(c).length === 0 && c.balance() === held - price && begins() === 1 && !pinSent(c),
       label + ': PAID with its change on in the one tap, no question, no PIN, the whole change on the card',
       JSON.stringify({ released, question: q, owed: owedTo(c).map((r) => r.amount || r.sats), card: c.balance(), want: held - price, taps: begins(), pin: pinSent(c) }));
    while (card(till)) { const k = card(till); till.dismissCard(till._blockedKind); await settle(); if (card(till) === k) break; }
  };

  {
    // 65536 + 2048 + 1024 + 512 + 256 + 128 + 64 + 32 + 16 + 8 + 4 + 2 + 1, then 128 + 32 + 16 + 4 + 2, then 128 + 2: the 20 pieces of the log
    const c = await aCard([69631, 182, 130]);
    const held = c.balance();
    const pieces = (await H.W.cardLook((c.tap(), c), { mine: true })).pieces.map((x) => x.amount).sort((a, b) => b - a);
    ok(pieces.join() === HELD_7299.slice().sort((a, b) => b - a).join(), '1  the card holds what tonight’s held', pieces.join(' '));
    await paidClean('1  7,299', c, 7299, held);
  }
  {
    const c = await aCard([49654, 32]);
    await paidClean('1  1,215', c, 1215, c.balance());
  }

  /* ---- 2: change of 5, 6, 7 and 8 pieces, all made by the card --------------------------------------------------------------- */
  for (const n of [5, 6, 7, 8]) {
    const c = await aCard([4096]);
    const price = 4096 - (Math.pow(2, n) - 1);
    await paidClean('2  change of ' + n + ' pieces (' + (4096 - price) + ' from 4,096)', c, price, 4096);
  }

  /* ---- 3: change of 11 pieces: the card's eight held on in the pay tap, the tail dropped off with no PIN ---------------------------- */
  {
    const c = await aCard([4096]);
    till.toasts.length = 0;
    pay(c, 65);
    /* (re-pinned on purpose, the keeper 2026-11-27: "do not ask for the PIN just for change pieces". Before, the PIN pad came up as the card
     * was let go and one change tap put all 4,031 on with it) */
    let padAt = -1;
    await until('3  PAID', () => { if (pad(till) && padAt < 0) padAt = begins(); return released.length >= 1 && !(till._fcTaps > 0) && c.balance() === 4024 && till.toasts.length > 0; }, 30000);
    await settle();
    const tail = owedTo(c).reduce((a, r) => a + (Number(r.amount) || Number(r.sats) || 0), 0);
    // 4,031 = 2048 + 1024 + 512 + 256 + 128 + 32 + 16 + 8 (the card's eight, 4,024) + 4 + 2 + 1 (the phone's, 7, which wants the PIN)
    ok(padAt < 0 && c.balance() === 4024 && tail === 7 && begins() === 1 && !pinSent(c) && !(card(till) && card(till).title === TITLE)
       && till.toasts.indexOf('₿7 more change goes on at the card’s next tap with its PIN, on any Foxy phone.') >= 0,
       '3  change of 11 pieces: one tap puts the card’s eight (4,024) on with no PIN; the other 7 is dropped off for its next tap with the PIN, and said',
       JSON.stringify({ padAt, up: card(till) && card(till).title, card: c.balance(), tail, released, taps: begins(), toasts: till.toasts }));
    till.setState({ till: null });
    while (card(till)) { const k = card(till); till.dismissCard(till._blockedKind); await settle(); if (card(till) === k) break; }
    await settle();
  }

  /* ---- 4: free openings and free places ------------------------------------------------------------------------------------- */
  {
    const c = await aCard([12288]);   // 8192 and 4096
    c.tap();
    const first = await R.W.cardPay(c, { sats: 4093, pin: '1234' });   // the 4,096, change 3 (2 + 1): two openings owed
    const owed1 = c.state.openings.filter((x) => x.state === 'pending').length;
    c.tap();
    const second = await R.W.cardPay(c, { sats: 7937, pin: '1234' });  // the 8,192, change 255: eight pieces
    const pend = c.state.openings.filter((x) => x.state === 'pending').map((x) => x.amount);
    ok(first.change && owed1 === 2 && second.change && pend.length === 8 && sum(pend) === 3 + 252,
       '4  two openings owed from the payment before: the card makes six of the next eight-piece change (128 … 4), all its openings full',
       JSON.stringify({ owed1, pend }));
    c.tap();
    const wrote = await R.W.cardWrite(c, { change: true }).then((w) => w, (e) => ({ refused: e && e.card }));
    ok(wrote.why === 'pin-needed' && c.balance() === 3 + 252 && owedTo(c).reduce((a, r) => a + (Number(r.sats) || 0), 0) === 3,
       '4  the change tap puts the eight on with no PIN; the 2 + 1 the phone made wait for it', JSON.stringify({ why: wrote.why || wrote.refused, card: c.balance(), owed: owedTo(c).map((r) => r.sats) }));
    // (none on d0deb8bb: -1 there, a FAIL and not a throw, so the cases after it still run)
    const room = (info, extra) => !W._cardChangeRoom ? -1 : W._cardChangeRoom(Object.assign({ info: Object.assign({ shaped: true, ownChange: true, wide: true, many: true, spent: 0, slots: 128 }, info), record: { unit: 'sat' } }, extra || {}));
    ok(room({ empty: 100 }) === 8 && room({ empty: 7 }) === 3 && room({ empty: 100, changeOwed: true }, { openingsN: 3 }) === 5
       && room({ empty: 100, changeOwed: true }) === 4 && room({ empty: 100, changeOwed: false }, { openingsN: 0 }) === 8,
       '4  the room: eight with places and openings free; three with seven places free (four kept); five with three openings owed; four where they are owed and were not read',
       JSON.stringify([room({ empty: 100 }), room({ empty: 7 }), room({ empty: 100, changeOwed: true }, { openingsN: 3 }), room({ empty: 100, changeOwed: true })]));
  }

  /* ---- 5: a dollar card -------------------------------------------------------------------------------------------------------- */
  {
    const HU = await funded({ units: ['sat', 'usd'], feePpk: 0 }, 1000);
    await HU.W.claim((await HU.W.invoice(5000, '', { unit: 'usd' })).hash);
    const RU = await funded({ units: ['sat', 'usd'], feePpk: 0, sharedMint: HU.mint, words: OTHER_WORDS }, 0);
    const c = newCard(HU, undefined, { format: 4 });
    await HU.W.cardSetUp(c, { pin: '1234', unit: 'usd' });
    c.tap();
    await binaryLoad(HU, c, 2048, { pin: '1234' });
    c.tap();
    const paid = await RU.W.cardPay(c, { asks: [{ unit: 'usd', amount: 1793 }], pin: '1234' }).then((r) => r, (e) => ({ refused: e && e.card }));
    const pend = c.state.openings.filter((x) => x.state === 'pending').map((x) => x.amount);
    c.tap();
    c.sent.length = 0;
    const wrote = await RU.W.cardWrite(c, { change: true }).then((w) => w, (e) => ({ refused: e && e.card }));
    ok(paid.change && pend.length === 8 && sum(pend) === 255 && !(wrote.left > 0) && c.balance() === 255 && !pinSent(c)
       && RU.W.cardOwed().filter((r) => r.card === c.key).length === 0,
       '5  a dollar card: 255 cents of change, eight pieces, all made by the card and put on with no PIN',
       JSON.stringify({ refused: paid.refused, pend, wrote: wrote.refused || { left: wrote.left, why: wrote.why }, card: c.balance() }));
  }

  /* ---- 6: quick on a full card --------------------------------------------------------------------------------------------------- */
  {
    const big = [];
    for (let s = 0; s < 8; s++) for (let d = 1; d <= 1024; d *= 2) big.push(d);
    for (let j = 0; j < 40; j++) big.push(1 << (j % 17));
    let worst = 0, r = 7;
    for (let i = 0; i < 60; i++) {
      r = (r * 1103515245 + 12345) % 2147483648;
      const t = Date.now();
      W.cardPickAll(stubMint, asPool(big), 1 + (r % 60000), null, shaped, null, false, true);
      worst = Math.max(worst, Date.now() - t);
    }
    ok(worst < 300, '6  a card of 128 pieces: the slowest of sixty picks ' + worst + ' ms');
  }

  /* ---- 7: 3.x, sixteen outputs at the most --------------------------------------------------------------------------------- */
  {
    const c = await aCard([65536]);
    c.tap();
    c.sent.length = 0;
    const paid = await R.W.cardPay(c, { sats: 1023, pin: '1234' }).then((r) => r, (e) => ({ refused: e && (e.card || e.message) }));
    const asked = c.sent.filter((a) => a.slice(0, 4) === 'b026').length;
    const begun = c.sent.filter((a) => a.slice(0, 4) === 'b022' && a.slice(4, 6) !== '03').length;
    const rows = owedTo(c);
    // (the card's own change, one row, and the phone's 1 sat, another, by amount: a 3.x card's own change row is not kept by its blinded messages)
    const amts = rows.map((r) => r.sats).sort((a, b) => b - a).join('+');
    const three = /^3\./.test(CARD_V);
    ok(paid.sats === 1023 && asked === (three ? 6 : 7) && begun === 1 && amts === (three ? '64512+1' : '64513'),
       '7  1,023 from 65,536 (' + CARD_V + '): the card makes ' + (three ? 'six pieces of the change, and its 1 sat goes with this phone’s outputs (16 at the most)' : 'all seven pieces of the change') + ', begun once',
       JSON.stringify({ refused: paid.refused, asked, begun, amts }));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nflashcard-change-eight: all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('THREW', e); process.exit(1); });
