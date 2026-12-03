'use strict';
/* flashcard-teach.js — the card's own change on a Cashu Card 2.3: the keys it is made under, taught and shown.
 *
 *     node tests/flashcard-teach.js
 *
 * A card makes change for itself only in a keyset whose keys it was taught (KEYSET_KEYS P1 = 0 to 2, under the PIN given in the
 * tap), and is told the keyset with every piece of it (SPEND_ALL_CHANGE, 45 bytes: amount, the mint's key, the keyset). A piece of
 * that change goes on (LOAD_CHANGE) only after the key its opening is bound to is shown to be one of the keyset's keys (KEYSET_KEYS
 * P1 = 3). The holder's phone teaches the card its own currency's keysets at its set-up, and any it holds untaught after every write
 * with the PIN. A till asks for no change of the
 * card at a mint that does not prove its signatures (NUT-12), nor in a keyset the card was not taught. Change the card was not taught
 * the keyset of waits, kept as `keys`, for a tap with the PIN. The card is the model (tests/flashcard-card.js).
 */
const { funded, newCard, binaryLoad, why, OTHER_WORDS, settle } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sentLike = (card, prefix) => card.sent.filter((a) => a.slice(0, prefix.length) === prefix);
const owedOf = (who, card) => JSON.parse(who.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card === card.key);
const ENTRY_KEYS = 0x02;
const untaught = (card) => card.state.book.table.forEach((x) => { x.state &= ~ENTRY_KEYS; });
const taughtOf = (card) => card.state.book ? card.state.book.table.filter((x) => (x.state & 0x40) && (x.state & ENTRY_KEYS)).map((x) => x.keyset) : [];
const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';

(async () => {
  const H = await funded({ feePpk: 0 }, 40000);
  const T = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const KS = H.mint.keysetId().slice(0, 16);

  /* ---- 1: the set-up teaches the card its mint's keyset, after the claim; the first load teaches nothing ------------------------- */
  const card = newCard(H);
  card.sent.length = 0;
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  {
    const teach = sentLike(card, 'b038');
    const p1 = teach.map((a) => a.slice(4, 6));
    ok(p1.join() === '00,01,01,01,02' && teach[0].slice(10, 26) === KS, '1  the set-up teaches: KEYSET_KEYS begun for the mint’s keyset, its sixteen keys six a command, and finished', p1.join());
    const claim = card.sent.map((a) => a.slice(0, 6)).lastIndexOf('b04300');
    ok(claim >= 0 && card.sent.indexOf(teach[0]) > claim, '1  taught after the claim, in the same tap');
    ok(taughtOf(card).indexOf(KS) >= 0, '1  and the card marks the keyset taught (its table, bit 1)', taughtOf(card).join());
    card.tap();
    card.sent.length = 0;
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    ok(sentLike(card, 'b038').length === 0 && card.balance() === 2000, '1  the first load teaches nothing: the card says it was taught', String(sentLike(card, 'b038').length));
    card.tap();
    card.sent.length = 0;
    await H.W.cardAdd(card, { sats: 300, pin: '1234' });
    ok(sentLike(card, 'b038').length === 0, '1  nor does a second load', String(sentLike(card, 'b038').length));
  }

  /* ---- 2: a till pays with the card's own change, 45 bytes, shown before it goes on ------------------------------------------- */
  // (a card of one piece of 1,024, which no price under it is made of exactly: every payment from it has change)
  const one = async (pin) => { const c = newCard(H); await H.W.cardSetUp(c, { pin, recoverable: true }); await binaryLoad(H, c, 1024, { pin }); return c; };
  {
    const card = await one('2222');
    card.tap();
    card.sent.length = 0;
    const paid = await T.W.cardPay(card, { sats: 500, pin: '2222' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const change = sentLike(card, 'b026');
    ok(paid.sats === 500 && change.length > 0 && change.every((a) => a.slice(8, 10) === '2d' && a.slice(84, 100) === KS && a.slice(-2) === '21'),
       '2  every SPEND_ALL_CHANGE is 45 bytes: the amount, the mint’s key, the keyset in use', JSON.stringify({ paid: paid.error || paid.sats, sent: change.map((a) => a.slice(8, 10)) }));
    const owes = card.state.openings.filter((x) => x.state === 'pending').length;
    card.tap();
    card.sent.length = 0;
    const before = card.balance();
    await T.W.cardWrite(card, { change: true }).catch(() => null);
    await T.W.cardWrite((card.tap(), card), { pin: '2222' }).catch(() => null);
    const shows = sentLike(card, 'b03803'), loads = sentLike(card, 'b027');
    const order = card.sent.filter((a) => /^b0(3803|27)/.test(a)).map((a) => a.slice(2, 4) === '38' ? 'show' : 'load');
    ok(owes > 0 && loads.length === owes && shows.length === owes && order.join() === Array(owes).fill('show,load').join(),
       '2  at the change tap, each opening’s key is shown (KEYSET_KEYS P1 = 3), then its piece goes on (LOAD_CHANGE)', order.join(' '));
    ok(shows.every((a) => a.length === 2 * (5 + 3 + 4 * 32)) && loads.every((a) => a.slice(6, 8) === '02'),
       '2  a show is the opening, its leaf, a depth of 4 and the path (sixteen keys); LOAD_CHANGE says keys per load (P2 02)', String(shows[0] && shows[0].length / 2));
    ok(card.balance() === 1024 - 500 && card.state.openings.every((x) => x.state !== 'pending') && owedOf(T, card).length === 0, '2  and the change is on the card (the rest, made here, under the PIN), nothing owed', String(card.balance() - before));
  }

  /* ---- 3: a keyset the card was not taught: no change asked of it, and the payment still made --------------------------------- */
  {
    const card = await one('3333');
    untaught(card);
    card.tap();
    card.sent.length = 0;
    const had = card.balance();
    const paid = await T.W.cardPay(card, { sats: 300, pin: '3333' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    ok(paid.sats === 300 && sentLike(card, 'b026').length === 0 && sentLike(card, 'b01602').length === 1,
       '3  a till reads the card’s table, sees the keyset untaught, and asks for no change of the card', JSON.stringify(paid.error || paid.sats));
    card.tap();
    await T.W.cardWrite(card, { pin: '3333' }).catch(() => null);
    ok(owedOf(T, card).length === 0 && card.balance() === had - 300,
       '3  the change the till made after the swap goes on under the PIN, and that tap teaches the keyset again', String(card.balance()));
    ok(taughtOf(card).indexOf(KS) >= 0, '3  the till’s write with the PIN taught the keyset', taughtOf(card).join());
  }

  /* ---- 4: the card says 6A9F at SPEND_ALL_CHANGE (its table not read): begun again with no change of its own ------------------- */
  {
    const card = await one('4444');
    card.tap();
    const had = card.balance();
    // the till does not see the table (a read cut out), and the keyset is untaught on the card
    const send = card.send.bind(card);
    card.send = async (apdu) => (/^b01602/.test(apdu) ? '6d00' : send(apdu));
    untaught(card);
    card.sent.length = 0;
    const paid = await T.W.cardPay(card, { sats: 200, pin: '4444' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    card.send = send;
    const begins = sentLike(card, 'b02202').length;
    ok(paid.sats === 200 && begins === 2 && sentLike(card, 'b024').length > 0 && card.balance() < had,
       '4  6A9F at the card’s change: the payment is begun again with the change made here, and made', JSON.stringify({ paid: paid.error || paid.sats, begins }));
    card.tap();
    await T.W.cardWrite(card, { pin: '4444' }).catch(() => null);
    ok(owedOf(T, card).length === 0 && card.balance() === had - 200 && taughtOf(card).indexOf(KS) >= 0, '4  its change goes on under the PIN, and that tap teaches the keyset again', String(card.balance()));
  }

  /* ---- 5: a mint that does not prove its signatures: no card is loaded there, so it asks no card for change either ------------------ */
  {
    const N = await funded({ feePpk: 0, dleq: false, mint: 'https://n.test' }, 6000);
    const c5 = newCard(N);
    await N.W.cardSetUp(c5, { pin: '5555', recoverable: true });
    c5.tap();
    const r = await N.W.cardPrepare(await N.W.cardLook(c5, { mine: true, short: true }), 1024).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    // (since 2026-11-19 a mint that gives no proof (NUT-12) loads no card, the keeper's choice "refuse proofless")
    ok(r.error === 'mint-no-proofs' && c5.state.slots.every((x) => x.status === 0),
       '5  at a mint that gives no proof (NUT-12), no card is loaded, so no card is asked for change there', JSON.stringify(r.error));
  }

  /* ---- 6: change kept for a keyset the card was not taught, at a tap with no PIN: `keys`, and on at a tap with the PIN ---------- */
  {
    const c6 = newCard(H);
    await H.W.cardSetUp(c6, { pin: '6666', recoverable: true });
    await binaryLoad(H, c6, 1024, { pin: '6666' });
    c6.tap();
    const paid = await T.W.cardPay(c6, { sats: 300, pin: '6666' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const owesBefore = c6.state.openings.filter((x) => x.state === 'pending').length;
    // between the payment and its change tap the card forgets it was taught (a teaching of other keys, say)
    untaught(c6);
    c6.tap();
    c6.sent.length = 0;
    const r = await T.W.cardWrite(c6, { change: true }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const stuck = owedOf(T, c6).filter((x) => x.stuck);
    ok(paid.sats === 300 && owesBefore > 0 && (r.why === 'keys' || r.error === 'pin-needed') && sentLike(c6, 'b027').length === 0 && stuck.length === 1 && stuck[0].why === 'keys'
       && c6.state.openings.filter((x) => x.state === 'pending').length === owesBefore,
       '6  a show the card answers 6A9F: nothing is loaded, the change is kept as `keys`, and the write says so', JSON.stringify({ why: r.why || r.error, stuck: stuck.map((x) => x.why) }));
    ok(!T.W.cardOwed().some((x) => x.card === c6.key && x.id === stuck[0].id) && T.W.cardStuck().some((x) => x.card === c6.key && x.why === 'keys'),
       '6  it is not promised as owed, and is listed as kept');
    c6.tap();
    c6.sent.length = 0;
    const before = c6.balance();
    await T.W.cardWrite(c6, { pin: '6666' }).catch(() => null);
    const order = c6.sent.filter((a) => /^b0(38|27)/.test(a)).map((a) => a.slice(2, 6));
    const firstLoad = order.findIndex((x) => x.slice(0, 2) === '27');
    ok(c6.balance() > before && c6.state.openings.every((x) => x.state !== 'pending') && owedOf(T, c6).length === 0 && order.indexOf('3800') >= 0 && order.indexOf('3800') < firstLoad,
       '6  at a tap with the PIN it goes on again: the card taught, the key shown, the piece loaded', order.join(' '));
  }

  /* ---- 7: a till that binds a key that is not the mint's: the holder binds the mint's own (P1 = 3 with another key) ------------- */
  {
    const c7 = newCard(H);
    await H.W.cardSetUp(c7, { pin: '7777', recoverable: true });
    await binaryLoad(H, c7, 1024, { pin: '7777' });
    // the till names a key that is not the mint's for every piece of change (a point of the curve, the generator)
    const other = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
    const send = c7.send.bind(c7);
    let poisoned = 0;
    c7.send = async (apdu) => {
      if (!/^b026/.test(apdu)) return send(apdu);
      poisoned += 1;
      return send(apdu.slice(0, 18) + other + apdu.slice(84));
    };
    c7.tap();
    const T3 = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD }, 0);
    const paid = await T3.W.cardPay(c7, { sats: 300, pin: '7777' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    c7.send = send;
    const owes = c7.state.openings.filter((x) => x.state === 'pending').length;
    ok(paid.sats === 300 && poisoned > 0 && owes === poisoned, '7  a till bound every opening of the card’s change to a key that is not the mint’s', JSON.stringify({ paid: paid.error || paid.sats, poisoned }));
    c7.tap();
    // (the keeper's rule, 2026-11-21: the mint is asked with the card gone; the holder's next tap finds the till's key)
    const look0 = await H.W.cardLook(c7, { mine: true, change: true });
    if (look0.owes && look0.owes.later) await look0.owes.later;
    await settle();
    c7.tap();
    const look = await H.W.cardLook(c7, { mine: true, change: true });
    const mendPart = ((look.owes && look.owes.parts) || []).filter((p) => p.state === 'mend')[0];
    ok(!!mendPart, '7  the holder’s read sees it: NEEDS THE CARD’S PIN', JSON.stringify(look.owes && look.owes.parts));
    c7.tap();
    c7.sent.length = 0;
    const before = c7.balance();
    const r = await H.W.cardMend(c7, { pin: '7777' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const shows = sentLike(c7, 'b03803');
    ok(r.amount > 0 && c7.balance() === before + r.amount && c7.state.openings.every((x) => x.state !== 'pending'),
       '7  mended under the PIN and the grant: the change is on the card', JSON.stringify({ amount: r.amount || r.error, bal: c7.balance() - before }));
    ok(shows.length === owes && shows.every((a) => (a.length / 2 - 5) === 3 + 4 * 32 + 33) && !c7.sent.some((a) => /^b02[2-6]/.test(a)),
       '7  each opening shown with the mint’s own key after its path (P1 = 3 with another key), and nothing paid in that tap', shows.map((a) => a.length / 2 - 5).join());
  }

  /* ---- 9: pulled: in the teaching, and between a show and its LOAD_CHANGE --------------------------------------------------- */
  {
   {
    const c9 = newCard(H);
    await H.W.cardSetUp(c9, { pin: '9999', recoverable: true });
    // (a card the set-up did not teach: an older file, or a keyset that changed since)
    untaught(c9);
    c9.tap();
    const seen = await H.W.cardLook(c9, { mine: true });
    await H.W.cardPrepare(seen, 1024);
    // the card leaves at the second keys command of its teaching
    const send = c9.send.bind(c9);
    let n = 0;
    c9.send = async (apdu) => { if (/^b03801/.test(apdu) && ++n === 2) { c9.send = send; throw new Error('gone'); } return send(apdu); };
    c9.tap();
    const r = await H.W.cardWrite(c9, { pin: '9999' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    c9.send = send;
    ok(c9.balance() === 1024 && H.W.cardOwed().filter((x) => x.card === c9.key).length === 0 && taughtOf(c9).length === 0,
       '9  taken away in its teaching: the money is on it, and the keyset is not taught', JSON.stringify({ r: r.error || r.amount, bal: c9.balance(), taught: taughtOf(c9) }));
    c9.tap();
    await H.W.cardWrite(c9, { pin: '9999' }).catch(() => null);
    ok(taughtOf(c9).indexOf(KS) >= 0, '9  the next write with the PIN teaches it again');
   }
    // a payment with change, and the change tap cut between a show and its LOAD_CHANGE
    const c9 = await one('9090');
    c9.tap();
    await T.W.cardPay(c9, { sats: 300, pin: '9090' });
    const owes = c9.state.openings.filter((x) => x.state === 'pending').length;
    c9.tap();
    c9.leaveBefore('27', 1);
    await T.W.cardWrite(c9, { change: true }).catch(() => null);
    const mid = c9.state.openings.filter((x) => x.state === 'pending').length;
    c9.tap();
    const before = c9.balance();
    await T.W.cardWrite(c9, { change: true }).catch(() => null);
    ok(owes > 0 && mid === owes && c9.state.openings.every((x) => x.state !== 'pending') && c9.balance() > before && owedOf(T, c9).filter((x) => x.blind).length === 0,
       '9  taken away after a show: the opening is still owed, and the next tap shows it again and puts it on, once', JSON.stringify({ owes, mid }));
  }

  /* ---- 10: what the card answers at the end of a teaching is held to the keyset's name ---------------------------------------- */
  {
    const c10 = newCard(H);
    await H.W.cardSetUp(c10, { pin: '1010', recoverable: true });
    const send = c10.send.bind(c10);
    c10.send = async (apdu) => { const got = await send(apdu); return /^b03802/.test(apdu) && got.slice(-4) === '9000' ? 'ff'.repeat(8) + '9000' : got; };
    c10.tap();
    const added = await H.W.cardAdd(c10, { sats: 1024, pin: '1010' });
    c10.send = send;
    ok(added.sats === 1024 && added.taught === 0, '10  a card that answers another ID at the end of a teaching: the money is on it, and the phone does not count the keyset taught', JSON.stringify({ taught: added.taught }));
    c10.tap();
    const again = await H.W.cardWrite(c10, { pin: '1010' });
    ok(again.taught === 0, '10  and the card’s table says it was: nothing is taught again on the phone’s doubt alone', String(again.taught));
  }

  /* ---- 11: refusals in the change's own commands ---------------------------------------------------------------------------- */
  {
    const c11 = newCard(H);
    await H.W.cardSetUp(c11, { pin: '1111', recoverable: true });
    await binaryLoad(H, c11, 1024, { pin: '1111' });
    /* SPEND_ALL_CHANGE answered 6A8F (the card's day of loads has no room for the change): the payment is begun again with no change made
     * by the card, and made; nothing was signed before */
    const send = c11.send.bind(c11);
    c11.send = async (apdu) => (/^b026/.test(apdu) ? '6a8f' : send(apdu));
    c11.tap();
    c11.sent.length = 0;
    const r = await T.W.cardPay(c11, { sats: 300, pin: '1111' }).then((x) => x.sats, (e) => (e && e.card) || e.message);
    c11.send = send;
    const order = c11.sent.map((a) => a.slice(2, 4));
    ok(r === 300 && order.slice(order.lastIndexOf('22')).indexOf('26') < 0 && c11.state.openings.every((x) => x.state !== 'pending'),
       '11  6A8F at the card’s change: begun again with no change made by the card, and paid', JSON.stringify({ r, order: order.join(' ') }));
    // LOAD_CHANGE answered 6A8F (a card that says so; this one never refuses its change for the count): the change stays owed, and goes on later
    const c11b = newCard(H);
    await H.W.cardSetUp(c11b, { pin: '1112', recoverable: true });
    await binaryLoad(H, c11b, 1024, { pin: '1112' });
    const sendB = c11b.send.bind(c11b);
    c11b.tap();
    await T.W.cardPay(c11b, { sats: 300, pin: '1112' });
    c11b.send = async (apdu) => (/^b027/.test(apdu) ? '6a8f' : sendB(apdu));
    c11b.tap();
    const w = await why(T.W.cardWrite(c11b, { change: true }));
    c11b.send = sendB;
    const owedNow = owedOf(T, c11b).filter((x) => !x.stuck && x.blind).length;
    c11b.tap();
    const before = c11b.balance();
    await T.W.cardWrite(c11b, { change: true }).catch(() => null);
    ok(w === 'loads-today' && owedNow === 1 && c11b.balance() > before && owedOf(T, c11b).filter((x) => x.blind).length === 0, '11  6A8F at LOAD_CHANGE: still owed, and on at the next tap', w);
  }

  /* ---- 12: a mint that signs a card's change with no proof is never asked for card change again, after a relaunch too ---------- */
  {
    const c12 = await one('1212');
    const T12 = await funded({ feePpk: 0, sharedMint: H.mint, words: 'jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge' }, 0);
    H.mint.dleqIs(false);
    c12.tap();
    const p1 = await T12.W.cardPay(c12, { sats: 300, pin: '1212' }).then((x) => x.sats, (e) => (e && e.card) || e.message);
    H.mint.dleqIs(true);
    const asked1 = sentLike(c12, 'b026').length;
    // a page launched again with what that till kept of the mint (its note), and the mint proving its signatures again
    // (another phone's words: a page launched on the same phone makes no ecash in this harness)
    const kept = T12.storage.getItem('foxy.flashcard.noproof');
    const T12b = await funded({ feePpk: 0, sharedMint: H.mint, words: 'scheme spot photo card baby mountain device kick cradle pact join borrow', storage: kept ? { 'foxy.flashcard.noproof': kept } : {} }, 0);
    const c12b = await one('1213');
    c12b.tap();
    c12b.sent.length = 0;
    const p2 = await T12b.W.cardPay(c12b, { sats: 300, pin: '1213' }).then((x) => x.sats, (e) => (e && e.card) || e.message);
    ok(p1 === 300 && asked1 > 0 && p2 === 300 && sentLike(c12b, 'b026').length === 0,
       '12  a mint that signed a card’s change with no proof: the same till, launched again, asks no card for change there', JSON.stringify({ p1, asked1, p2, asked2: sentLike(c12b, 'b026').length }));
  }

  /* ---- 13: the till's page dies between a show and its LOAD_CHANGE: the page launched again puts the change on ----------------- */
  {
    const c13 = await one('1313');
    const W13 = 'hamster diagram private dutch cause delay private meat slide toddler razor book happy fancy gospel tennis maple dilemma loan word shrug inflict delay length';
    const T13 = await funded({ feePpk: 0, sharedMint: H.mint, words: W13 }, 0);
    c13.tap();
    await T13.W.cardPay(c13, { sats: 300, pin: '1313' });
    const owes = c13.state.openings.filter((x) => x.state === 'pending').length;
    c13.tap();
    c13.leaveBefore('27', 1);
    await T13.W.cardWrite(c13, { change: true }).catch(() => null);
    // the page is gone: a new one on its store (another phone object: the harness's own limit), the card held to it
    const snap = {}; for (let i = 0; i < T13.storage.length; i++) snap[T13.storage.key(i)] = T13.storage.getItem(T13.storage.key(i));
    const T13b = await funded({ feePpk: 0, sharedMint: H.mint, words: W13, storage: snap }, 0);
    c13.tap();
    const before = c13.balance();
    await T13b.W.cardWrite(c13, { change: true }).catch(() => null);
    ok(owes > 0 && c13.state.openings.every((x) => x.state !== 'pending') && c13.balance() > before && owedOf(T13b, c13).filter((x) => x.blind).length === 0,
       '13  the till’s page dies after a show: launched again, it shows the keys again and puts the change on, once', JSON.stringify({ owes, put: c13.balance() - before }));
  }

  /* ---- 8: the change at a keyset the mint moved to: pieces of the older keyset, change named in the newer ---------------------- */
  {
    const c8 = newCard(H);
    await H.W.cardSetUp(c8, { pin: '8888', recoverable: true });
    await binaryLoad(H, c8, 1024, { pin: '8888' });
    const old = H.mint.keysetId().slice(0, 16);
    H.mint.rotate();
    const fresh = H.mint.keysetId().slice(0, 16);
    const H8 = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD }, 0);
    // (the retired keyset's keys asked before the tap, as the till's sheet asks them as it opens: no card is held for them, backlog 501)
    await H8.W.cardKeysAhead();
    // the holder's phone loads 2 after the rotation, in the newer keyset: the card holds it now, and is taught it
    c8.tap();
    await H.W.cardAdd(c8, { sats: 2, pin: '8888' }).catch((e) => ({ error: e && e.card }));
    ok(taughtOf(c8).indexOf(fresh) >= 0, '8  after a load in the newer keyset the card holds it, taught', JSON.stringify({ taught: taughtOf(c8), old, fresh }));
    // its piece of the newer keyset paid away exactly, so that what pays next is the older keyset's alone
    c8.tap();
    await H8.W.cardPay(c8, { sats: 2, pin: '8888' }).catch(() => null);
    const freshLeft = c8.state.slots.filter((x) => x.status === 1 && x.data.slice(0, 16) === fresh).length;
    c8.tap();
    c8.sent.length = 0;
    const paid = await H8.W.cardPay(c8, { sats: 700, pin: '8888' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const change = sentLike(c8, 'b026');
    ok(freshLeft === 0 && paid.sats === 700 && change.length > 0 && change.every((a) => a.slice(84, 100) === fresh),
       '8  paid from a piece of the older keyset, the card’s change named in the newer one', JSON.stringify({ paid: paid.error || paid.sats, named: change.map((a) => a.slice(84, 100)) }));
    c8.tap();
    const before = c8.balance();
    await H8.W.cardWrite(c8, { change: true }).catch(() => null);
    ok(c8.balance() > before && c8.state.openings.every((x) => x.state !== 'pending'), '8  and it goes on at the change tap', String(c8.balance() - before));
  }

  console.log(failed ? failed + ' flashcard-teach check(s) failed' : 'all flashcard-teach checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
