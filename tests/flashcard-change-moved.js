'use strict';
/* flashcard-change-moved.js — a Cashu Card 2.3's own change, wherever the mint signed it, and what the phones say of it.
 *
 *     node tests/flashcard-change-moved.js
 *
 * The card names a keyset for each piece of change it makes (SPEND_ALL_CHANGE), and the till posts the swap under the keyset it
 * names to the mint, which signs in that one. The two need not be the same keyset: a till may name one taught keyset to the card and
 * post in another of the same unit. The change is the card's all the same. A phone finds an opening by its blinded message alone,
 * never calls one the mint signed "not made" or "gone on", and the holder moves it to the keyset the mint signed in (KEYSET_KEYS
 * P1 = 3 with the mint's key and that keyset, under the PIN and the holder's say). Then: what a phone that is not the card's holder
 * says of a top-up the card's new keys can't take; a till's change kept for the holder's phone, and the words for it; the day of
 * loads with no room for a payment's change (SPEND_ALL_CHANGE and SIGN, 6A8F: begun again with no card change, and LOAD_CHANGE never
 * refused for the count); where the note that a mint signs change with no proof comes from, and how long it lasts; the time a PIN
 * write keeps for teaching, a keyset at a time; and a reader's refund key at a PIN tap, never a load's. The card is the model
 * (tests/flashcard-card.js).
 */
const { funded, newCard, binaryLoad, why, OTHER_WORDS, MINT, MINT2, settle } = require('./flashcard-kit');
/* The keeper's rule (2026-11-21): the mint is never asked while a card is held. The owner's read sees the openings, the mint is asked with
 * the card gone, and the next tap has its answer in hand (`seen`: those two taps where the mint signed something, else the first tap's read
 * with what the mint then said); a guest's tap likewise, the answer kept in memory for its next (`guestSeen`). */
async function seen(W, c, opts) {
  const first = await W.cardLook(c, Object.assign({ mine: true, change: true }, opts || {}));
  if (!(first && first.owes && first.owes.later)) return first;
  const after = await first.owes.later;
  await settle();
  if (after && after.parts && after.parts.some((p) => p.state === 'fetched')) { c.tap(); return W.cardLook(c, Object.assign({ mine: true, change: true }, opts || {})); }
  first.owes = Object.assign({}, after, { wrote: first.owes.wrote });
  return first;
}
async function guestSeen(W, c, opts) {
  const first = await W.cardGuestLook(c, opts).catch(() => null);
  await settle();
  for (let i = 0; i < 20 && W.cardChangeAhead; i++) { await W.cardChangeAhead(c.key); await settle(); }
  return first;
}
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sentLike = (card, prefix) => card.sent.filter((a) => a.slice(0, prefix.length) === prefix);
const owing = (card) => card.state.openings.filter((x) => x.state === 'pending');
const owingSum = (card) => owing(card).reduce((n, x) => n + x.amount, 0);
const ENTRY_KEYS = 0x02;
const untaught = (card) => card.state.book.table.forEach((x) => { x.state &= ~ENTRY_KEYS; });
/* Every page of this suite its own words: two pages of the same words make the same outputs, which one mint signs once. */
const WORDS = [
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
  'jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge',
  'scheme spot photo card baby mountain device kick cradle pact join borrow',
  OTHER_WORDS,
  'cat swing flag economy stadium alone churn speed unique patch report train',
  'vessel ladder alter error federal sibling chat ability sun glass valve picture',
  'ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic',
  'gravity machine north sort system female filter attitude volume fold club stay feature office ecology stable narrow fog',
  'scissors invite lock maple supreme raw rapid void congress muscle digital elegant little brisk hair mango congress clump',
  'hamster diagram private dutch cause delay private meat slide toddler razor book happy fancy gospel tennis maple dilemma loan word shrug inflict delay length',
  'void come effort suffer camp survey warrior heavy shoot primary clutch crush open amazing screen patrol group space point ten exist slush involve unfold',
  'panda eyebrow bullet gorilla call smoke muffin taste mesh discover soft ostrich alcohol speed nation flash devote level hobby quick inner drive ghost inside',
  'all hour make first leader extend hole alien behind guard gospel lava path output census museum junior mass reopen famous sing advance salt reform',
  'beyond stage sleep clip because twist token leaf atom beauty genius food business side grid unable middle armed observe pair crouch tonight away coconut',
  'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong',
  'legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal will',
];
let used = 0;
const nextWords = () => WORDS[used++];
const DAY = 86400 * 1000;
/* One scenario: one that throws is a failure of its own, and the next still runs. */
const scenario = async (n, run) => { try { await run(); } catch (e) { ok(false, n + '  threw', (e && e.stack) || String(e)); } };
const later = (ctx, ms) => { const real = ctx.window.Date.now.bind(ctx.window.Date); ctx.window.Date.now = () => real() + ms; return () => { ctx.window.Date.now = real; }; };

/* A till that rewrites every SPEND_ALL_CHANGE to name `keyset` (with that keyset's key for the amount) and posts the swap as it
 * meant to, in the mint's keyset in use. Answers a function that puts the card back as it was. */
function renaming(card, keyset, pubs) {
  const send = card.send.bind(card);
  card.renamed = 0;
  card.send = async (apdu) => {
    if (!/^b026/.test(apdu)) return send(apdu);
    const amount = parseInt(apdu.slice(10, 18), 16);
    card.renamed += 1;
    return send(apdu.slice(0, 18) + pubs[String(amount)] + keyset + apdu.slice(100));
  };
  return () => { card.send = send; };
}

/* The words a till's screen puts up after a write (26f-flashcard.js `fcWrote`): the card it shows, as { kind, title, reason }. */
function tillWords(ctx, r) {
  const a = appOn(ctx);
  const shown = [];
  a.blockedCard = (kind, spec) => shown.push({ kind, title: spec.title, reason: spec.reason });
  a.fcReleaseConfirm = () => {};
  a.fcConfirmIfSettled = () => {};
  a.fcWrote(r, {});
  return shown[0] || { kind: '', title: '', reason: '' };
}

(async () => {
  const H = await funded({ feePpk: 0 }, 60000);

  /* ---- 1: a till names the older keyset to the card and posts the change in the newer one --------------------------------- */
  await scenario('1', async () => {
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '8888', recoverable: true });
    await binaryLoad(H, c, 1024, { pin: '8888' });
    const old = H.mint.keysetId().slice(0, 16);
    const oldPubs = Object.assign({}, H.mint.pubs);
    H.mint.rotate();
    const fresh = H.mint.keysetId().slice(0, 16);
    const T = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 0);
    // (the retired keyset's keys asked before the tap, as the till's sheet asks them as it opens: no card is held for them, backlog 501)
    await T.W.cardKeysAhead();
    // the holder loads 2 in the newer keyset (the card holds it, taught), and that piece is paid away exactly
    c.tap(); await H.W.cardAdd(c, { sats: 2, pin: '8888' }).catch(() => null);
    c.tap(); await T.W.cardPay(c, { sats: 2, pin: '8888' }).catch(() => null);
    const back = renaming(c, old, oldPubs);
    c.tap();
    const paid = await T.W.cardPay(c, { sats: 700, pin: '8888' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    back();
    const owes = owingSum(c);
    ok(paid.sats === 700 && c.renamed > 0 && owes > 0 && owing(c).every((x) => x.keyset === old),
       '1  paid 700; the card named the older keyset for its change, and owes it', JSON.stringify({ paid: paid.error || paid.sats, owes, renamed: c.renamed }));
    // the till's change tap, with no PIN: the change stays the card's, kept for the holder, and never said to have gone on
    c.tap();
    c.sent.length = 0;
    const w1 = await T.W.cardWrite(c, { change: true }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const stuck = T.W.cardStuck().filter((x) => x.card === c.key);
    ok(sentLike(c, 'b03803').length === 0 && sentLike(c, 'b027').length === 0, '1  and the till asks the card nothing for it: moving an opening is the holder’s', String(sentLike(c, 'b03803').length));
    ok(!(w1.change > 0) && w1.why === 'key' && stuck.length === 1 && stuck[0].why === 'key' && stuck[0].amount === owes && owingSum(c) === owes,
       '1  at the till’s change tap: nothing said to have gone on, the row kept for the holder’s phone (key)', JSON.stringify({ change: w1.change, why: w1.why || w1.error, stuck: stuck.map((x) => x.why + ':' + x.amount) }));
    const words = tillWords(T, w1);
    ok(words.kind === 'fc-keys' && /FINISH THIS CHANGE/.test(words.reason) && !/add money/.test(words.reason),
       '1  and the till says where it goes on: at the holder’s phone, with FINISH THIS CHANGE', JSON.stringify(words));
    // the holder's read: the mint signed it, in another keyset, so it is never NOT YET MADE BY THE TILL
    c.tap();
    const look = await seen(H.W, c);
    const states = ((look.owes && look.owes.parts) || []).map((p) => p.state);
    ok(states.indexOf('unmade') < 0 && states.join() === 'mend' && look.owes.amount === owes,
       '1  the holder’s read: the change NEEDS THE CARD’S PIN, never NOT YET MADE BY THE TILL', JSON.stringify(states));
    // FINISH THIS CHANGE: each opening moved to the keyset the mint signed in, under the mint's key, and put on
    c.tap();
    c.sent.length = 0;
    const m = await H.W.cardMend(c, { pin: '8888' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const moves = sentLike(c, 'b03803').filter((a) => {
      const data = a.slice(10);
      const depth = parseInt(data.slice(4, 6), 16);
      return data.length === 2 * (3 + 32 * depth + 33 + 8) && data.slice(-16) === fresh;
    });
    ok(m.amount === owes && owing(c).length === 0 && c.balance() === 1024 - 700 && moves.length === stuck[0].blind.length,
       '1  FINISH THIS CHANGE moves each opening to the keyset the mint signed in (KEYSET_KEYS P1 = 3, the mint’s key and that keyset), and puts it on',
       JSON.stringify({ amount: m.amount || m.error, left: owingSum(c), bal: c.balance(), moves: moves.length }));
    // the till's next read of the card: what it kept is let go, the card holding it now
    c.tap();
    await T.W.cardLook(c);
    ok(T.W.cardStuck().filter((x) => x.card === c.key).length === 0, '1  and the till’s next read of the card lets its kept row go', JSON.stringify(T.W.cardStuck().filter((x) => x.card === c.key).map((x) => x.why)));
  });

  /* ---- 2: the same on a card with no owner: VIEW AS GUEST moves it and puts it on --------------------------------------------- */
  await scenario('2', async () => {
    const L = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 20000);
    const c = newCard(H);
    c.tap();
    await L.W.cardSetUpFor(c, { pin: '5555' });
    await binaryLoad(L, c, 1024, { pin: '5555' });
    const now = H.mint.keysetId().slice(0, 16), nowPubs = Object.assign({}, H.mint.pubs);
    H.mint.rotate();
    const fresh = H.mint.keysetId().slice(0, 16);
    const G = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 0);
    // (the retired keyset's keys asked before the tap, as the till's sheet asks them as it opens: no card is held for them, backlog 501)
    await G.W.cardKeysAhead();
    c.tap(); await L.W.cardAdd(c, { sats: 2, pin: '5555' }).catch(() => null);
    c.tap(); await G.W.cardPay(c, { sats: 2, pin: '5555' }).catch(() => null);
    const back = renaming(c, now, nowPubs);
    c.tap();
    const paid = await G.W.cardPay(c, { sats: 600, pin: '5555' }).then((x) => x.sats, (e) => (e && e.card) || e.message);
    back();
    const owes = owingSum(c);
    c.tap();
    const w1 = await G.W.cardWrite(c, { change: true }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const words = tillWords(G, w1);
    ok(paid === 600 && owes > 0 && w1.why === 'key' && words.kind === 'fc-keys' && /VIEW AS GUEST/.test(words.reason),
       '2  a card with no owner: the till keeps it, and says it goes on with VIEW AS GUEST and the PIN', JSON.stringify({ paid, owes, why: w1.why || w1.error, words }));
    c.tap();
    await guestSeen(H.W, c, { pin: '5555' });
    c.tap();
    const g = await H.W.cardGuestLook(c, { pin: '5555' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    ok(owing(c).length === 0 && c.balance() === 1024 - 600 && g.owes && g.owes.wrote === owes && c.state.openings.every((x) => x.state !== 'pending'),
       '2  VIEW AS GUEST, in its held tap, moves each opening to the mint’s keyset and puts it on', JSON.stringify({ left: owingSum(c), bal: c.balance(), wrote: g.owes && g.owes.wrote, err: g.error, fresh }));
  });

  /* ---- 3: a phone that is not the holder, whose top-up the card's new keys can't take ------------------------------------------ */
  await scenario('3', async () => {
    const L = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 3000);
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '4321', recoverable: true });
    c.tap();
    const read = await L.W.cardLook(c);
    await L.W.cardKeysAsk(c, read, '4321');
    await L.W.cardPrepare(read, 300);
    // the card's c is drawn again before the write (its owner reset it, say)
    c.state.c = '5a'.repeat(32);
    c.tap();
    const r = await L.W.cardWrite(c, { pin: '4321' }).then((x) => x, (x) => ({ why: (x && x.card) || '', words: (x && x.message) || '' }));
    const text = String(r.words || '');
    ok(r.why === 'keys-changed' && L.W.cardOwed().filter((x) => x.card === c.key).length === 1, '3  the write on the phone that is not the holder: keys-changed, nothing put on', r.why);
    ok(!/kept on this phone/.test(text) && /this phone can\u2019t use it/.test(text),
       '3  and its words say this phone can’t use that money, never that it’s kept here', text);
    const words = tillWords(L, r);
    ok(words.reason === text && !/TAP THE CARD AGAIN/.test(words.title), '3  and the screen says those words, not TAP THE CARD AGAIN', JSON.stringify(words));
  });

  /* ---- 4: a till's change kept for the holder's phone (`keys`): one add of money there puts it on, and the till lets its row go - */
  await scenario('4', async () => {
    const T = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 0);
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '6666', recoverable: true });
    await binaryLoad(H, c, 1024, { pin: '6666' });
    // (a price whose change the card makes whole, 768 = 512 + 256: nothing of it is made here, so the change tap needs no PIN)
    c.tap();
    await T.W.cardPay(c, { sats: 256, pin: '6666' });
    const owes = owingSum(c);
    untaught(c);
    c.tap();
    const r = await T.W.cardWrite(c, { change: true }).then((x) => x, (e) => ({ error: (e && e.card) || e.message, wrote: e && e.wrote }));
    const stuck = T.W.cardStuck().filter((x) => x.card === c.key);
    ok(owes === 768 && r.why === 'keys' && stuck.length === 1 && stuck[0].why === 'keys', '4  the till’s change tap with no PIN: kept as keys', JSON.stringify({ owes, r: r.why || r.error, stuck: stuck.map((x) => x.why) }));
    const words = tillWords(T, r);
    ok(words.kind === 'fc-keys' && /add money/.test(words.reason), '4  the till’s words: it goes on at your phone, the next time you add money there', JSON.stringify(words));
    // a read at the till while the card still owes it: the till keeps what it kept
    c.tap();
    await T.W.cardLook(c);
    ok(T.W.cardStuck().filter((x) => x.card === c.key && x.why === 'keys').length === 1, '4  a read at the till while the card still lists it keeps the till’s row', String(T.W.cardStuck().filter((x) => x.card === c.key).length));
    c.tap();
    await seen(H.W, c);
    c.tap();
    const before = c.balance();
    await H.W.cardAdd(c, { sats: 100, pin: '6666' }).catch(() => null);
    ok(owingSum(c) === 0 && c.balance() === before + 100 + owes, '4  the holder’s next add of money puts the change on, in that tap', JSON.stringify({ before, after: c.balance(), left: owingSum(c) }));
    c.tap();
    await T.W.cardLook(c);
    ok(T.W.cardStuck().filter((x) => x.card === c.key).length === 0, '4  and any read of the card at the till lets the till’s kept row go', JSON.stringify(T.W.cardStuck().filter((x) => x.card === c.key).map((x) => x.why)));
  });

  /* ---- 5: the same for a card with no owner: the words send the holder to VIEW AS GUEST ---------------------------------------- */
  await scenario('5', async () => {
    const L = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 20000);
    const T = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 0);
    const c = newCard(H);
    c.tap();
    await L.W.cardSetUpFor(c, { pin: '7777' });
    await binaryLoad(L, c, 1024, { pin: '7777' });
    c.tap();
    await T.W.cardPay(c, { sats: 256, pin: '7777' });
    const owes = owingSum(c);
    untaught(c);
    c.tap();
    const r = await T.W.cardWrite(c, { change: true }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const words = r.why === 'keys' ? tillWords(T, r) : { kind: r.why || r.error };
    ok(owes > 0 && words.kind === 'fc-keys' && /VIEW AS GUEST/.test(words.reason) && !/add money/.test(words.reason),
       '5  a card with no owner: the till’s words send its holder to VIEW AS GUEST with the PIN', JSON.stringify(words));
    c.tap();
    await guestSeen(H.W, c, { pin: '7777' });
    c.tap();
    await H.W.cardGuestLook(c, { pin: '7777' }).catch(() => null);
    ok(owingSum(c) === 0, '5  and VIEW AS GUEST puts it on', String(owingSum(c)));
  });

  /* ---- 6: the day of loads with no room for a payment's change ------------------------------------------------------------- */
  await scenario('6', async () => {
    const T = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 0);
    const one = async (pin) => { const c = newCard(H); await H.W.cardSetUp(c, { pin, recoverable: true }); await binaryLoad(H, c, 1024, { pin }); return c; };
    // SPEND_ALL_CHANGE 6A8F, the card's own: the payment is begun again with no change made by the card, and made
    const c = await one('6161');
    c.state.marks.loads = 299;
    c.state.marks.loadDay = c.state.now;
    c.tap();
    c.sent.length = 0;
    const p = await T.W.cardPay(c, { sats: 300, pin: '6161' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const order = c.sent.map((a) => a.slice(2, 4));
    const last = order.lastIndexOf('22');
    ok(p.sats === 300 && sentLike(c, 'b026').length === 2 && order.slice(last).indexOf('26') < 0 && order.slice(last).indexOf('24') > 0 && owing(c).length === 0,
       '6  6A8F at SPEND_ALL_CHANGE (no room in the day of loads): begun again with no card change, and paid', JSON.stringify({ paid: p.sats || p.error, order: order.join(' '), owing: owing(c).length }));
    // SIGN's second 6A8F (the day of loads, asked again before it signs): the same
    const c2 = await one('6262');
    const send = c2.send.bind(c2);
    let once = false;
    c2.send = async (apdu) => {
      if (/^b024/.test(apdu) && !once && c2.sent.some((a) => /^b026/.test(a))) { once = true; c2.sent.push(apdu); return '6a8f'; }
      return send(apdu);
    };
    c2.tap();
    c2.sent.length = 0;
    const p2 = await T.W.cardPay(c2, { sats: 300, pin: '6262' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    c2.send = send;
    const order2 = c2.sent.map((a) => a.slice(2, 4));
    const last2 = order2.lastIndexOf('22');
    ok(once && p2.sats === 300 && order2.slice(0, last2).indexOf('26') > 0 && order2.slice(last2).indexOf('26') < 0 && owing(c2).length === 0,
       '6  6A8F at SIGN with the card’s change in the payment: begun again with no card change, and paid', JSON.stringify({ paid: p2.sats || p2.error, order: order2.join(' ') }));
    // 6A8F at SIGN with no change of the card's in the payment: the day's limit, said as it is
    const c3 = await one('6363');
    const send3 = c3.send.bind(c3);
    c3.send = async (apdu) => (/^b024/.test(apdu) ? '6a8f' : send3(apdu));
    c3.tap();
    const e3 = await why(T.W.cardPay(c3, { sats: 1024, pin: '6363' }));
    c3.send = send3;
    ok(e3 === 'limit', '6  6A8F at SIGN in a payment with no card change: the day’s limit', e3);
    // LOAD_CHANGE is never refused for the count: a full day of loads takes the card's change all the same
    const c4 = await one('6464');
    c4.tap();
    await T.W.cardPay(c4, { sats: 300, pin: '6464' });
    const owes4 = owingSum(c4);
    c4.state.marks.loads = 300;
    c4.state.marks.loadDay = c4.state.now;
    c4.tap();
    await T.W.cardWrite(c4, { change: true }).catch(() => null);
    ok(owes4 > 0 && owingSum(c4) === 0, '6  a full day of loads: the card’s change goes on all the same (LOAD_CHANGE counts nothing)', JSON.stringify({ owes4, left: owingSum(c4) }));
  });

  /* ---- 7: the note that a mint signs change with no proof ---------------------------------------------------------------------- */
  await scenario('7', async () => {
    // (a mint of its own, never rotated)
    const H = await funded({ feePpk: 0, words: nextWords() }, 40000);
    // the holder's own fetch of its change, answered with no proof: no note is kept from it
    const T = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 0);
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '7171', recoverable: true });
    await binaryLoad(H, c, 1024, { pin: '7171' });
    // a mint that signs the payment's swap with no proof; the till never comes back, and the holder's phone asks the mint for it
    H.mint.dleqIs(false);
    c.tap();
    await T.W.cardPay(c, { sats: 300, pin: '7171' }).catch(() => null);
    const opened = owingSum(c);
    c.tap();
    const look = await seen(H.W, c).catch(() => null);
    H.mint.dleqIs(true);
    const fetched = ((look && look.owes && look.owes.openings) || []).filter((x) => x.state === 'stuck').length;
    ok(opened > 0 && fetched > 0 && !H.storage.getItem('foxy.flashcard.noproof'), '7  the holder’s fetch answered with no proof keeps no note: only a till’s own swap answer does',
       JSON.stringify({ opened, fetched, note: H.storage.getItem('foxy.flashcard.noproof') }));
    // a till's own swap answered with no proof: a note, and it lasts seven days
    const T2 = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 0);
    const c2 = newCard(H);
    await H.W.cardSetUp(c2, { pin: '7272', recoverable: true });
    await binaryLoad(H, c2, 1024, { pin: '7272' });
    H.mint.dleqIs(false);
    c2.tap();
    await T2.W.cardPay(c2, { sats: 300, pin: '7272' }).catch(() => null);
    H.mint.dleqIs(true);
    const noted = !!T2.storage.getItem('foxy.flashcard.noproof');
    const c3 = newCard(H);
    await H.W.cardSetUp(c3, { pin: '7373', recoverable: true });
    await binaryLoad(H, c3, 1024, { pin: '7373' });
    const page2 = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords(), storage: { 'foxy.flashcard.noproof': T2.storage.getItem('foxy.flashcard.noproof') } }, 0);
    c3.tap();
    c3.sent.length = 0;
    await page2.W.cardPay(c3, { sats: 300, pin: '7373' }).catch(() => null);
    const within = sentLike(c3, 'b026').length;
    const c4 = newCard(H);
    await H.W.cardSetUp(c4, { pin: '7474', recoverable: true });
    await binaryLoad(H, c4, 1024, { pin: '7474' });
    const undo = later(page2, 8 * DAY);
    c4.tap();
    c4.sent.length = 0;
    await page2.W.cardPay(c4, { sats: 300, pin: '7474' }).catch(() => null);
    undo();
    const after = sentLike(c4, 'b026').length;
    ok(noted && within === 0 && after > 0, '7  a till’s own swap with no proof: no card change asked there for seven days, and then asked again', JSON.stringify({ noted, within, after }));
  });

  /* ---- 8: a pile of another mint without proofs does not turn card change off at this one ---------------------------------- */
  await scenario('8', async () => {
    const P = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords(), second: true, mintOpts2: { dleq: false } }, 0);
    await P.W.connect(MINT2, null, null, { remember: true });
    await P.W.claim((await P.W.invoice(500, '')).hash);
    await P.W.connect(MINT, null, null, { remember: true });
    const was = P.W._cardChangeProves();
    P.W._pileWrite(MINT2);
    ok(was === true && P.W._cardChangeProves() === true, '8  another mint’s pile written with pieces that carry no proof: card change at this mint stays on', JSON.stringify({ was, now: P.W._cardChangeProves() }));
  });

  /* ---- 9: the time a PIN write keeps for teaching, a keyset at a time ----------------------------------------------------------- */
  await scenario('9', async () => {
    const B = H.W.cardTapBudget();
    // a card that holds sats and dollars at a mint of both, its two keysets then marked untaught
    const D = await funded({ feePpk: 0, units: ['sat', 'usd'], words: nextWords() }, 30000);
    await D.W.claim((await D.W.invoice(5000, '', { unit: 'usd' })).hash);
    const c = newCard(D);
    await D.W.cardSetUp(c, { pin: '9191', unit: 'sat', price: 100000 });
    c.tap(); await D.W.cardAdd(c, { amount: 2000, unit: 'sat', pin: '9191', price: 100000 });
    c.tap(); await D.W.cardAdd(c, { amount: 500, unit: 'usd', pin: '9191', price: 100000 });
    untaught(c);
    c.tap();
    const seen = await D.W.cardLook(c, { mine: true, price: 100000 });
    const n = D.W.cardTeachCount(seen);
    const load = D.W.cardTapCap(seen, 'load'), change = D.W.cardTapCap(seen, 'change');
    ok(seen.info.twoUnits && n === 2 && load === Math.floor((B.tapMs - B.loadOwnMs - 2 * B.teachMs) / B.provedPieceMs) && change === Math.floor((B.changeTapMs - B.payOwnMs - 2 * B.teachMs) / B.pieceMs),
       '9  a card of both units with neither keyset taught: a load and a change tap each keep time for two teachings', JSON.stringify({ two: seen.info.twoUnits, n, load, change }));
    const both = D.W.cardInUnit(seen, 'usd');
    ok(D.W.cardTeachCount(both) === 2, '9  and the same seen as its dollars: both units are taught in the one tap', String(D.W.cardTeachCount(both)));
    const c1 = newCard(H);
    await H.W.cardSetUp(c1, { pin: '9292', recoverable: true });
    c1.tap();
    // (its own currency's keyset is taught at the set-up: its first load keeps no time for a teaching, and its first load teaches nothing)
    const s0 = await H.W.cardLook(c1, { mine: true, short: true });
    ok(H.W.cardTeachCount(s0) === 0 && H.W.cardTapCap(s0, 'load') === B.load,
       '9  a card just set up was taught at its set-up: its first load keeps no time for a teaching', JSON.stringify({ n: H.W.cardTeachCount(s0), load: H.W.cardTapCap(s0, 'load') }));
    c1.tap();
    await H.W.cardAdd(c1, { sats: 1000, pin: '9292' });
    c1.tap();
    const sT = await H.W.cardLook(c1, { mine: true, short: true });
    ok(H.W.cardTeachCount(sT) === 0 && H.W.cardTapCap(sT, 'load') === B.load, '9  and after its first load, nothing is left to teach for', JSON.stringify({ n: H.W.cardTeachCount(sT), load: H.W.cardTapCap(sT, 'load') }));
    // (a card that was not: an older file, or a mint that has moved on)
    untaught(c1);
    c1.tap();
    const s1 = await H.W.cardLook(c1, { mine: true, short: true });
    ok(H.W.cardTeachCount(s1) === 1 && H.W.cardTapCap(s1, 'change') === Math.floor((B.changeTapMs - B.payOwnMs - B.teachMs) / B.pieceMs) && H.W.cardTapCap(s1, 'load') === B.loadTeaching,
       '9  one keyset to teach: one teaching kept, for a load and for change', JSON.stringify({ n: H.W.cardTeachCount(s1), change: H.W.cardTapCap(s1, 'change') }));
  });

  /* ---- 10: a reader's refund key at a PIN tap is never what a load is locked to; a top-up comes back after its date ------------ */
  await scenario('10', async () => {
    const K = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 8000);
    const CT = K.window.CashuTS;
    const G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    const Q = G.multiply(BigInt('0x' + '11'.repeat(32))).toHex(true).toLowerCase();
    const c = newCard(H);
    await K.W.cardSetUp(c, { pin: '4321', recoverable: true });
    const R = c.state.record.refund;
    c.tap();
    const D0 = K.W.cardDateFor(await K.W.cardLook(c, { mine: true }));
    // a PIN tap whose GROUP_KEYS says the reader's own refund key for the date
    const send = c.send.bind(c);
    c.send = async (apdu) => {
      const got = await send(apdu);
      if (apdu.slice(0, 4) !== 'b01d' || apdu.slice(10, 18) === '00000000' || got.slice(-4) !== '9000') return got;
      return got.slice(0, 130) + Q + '9000';
    };
    c.tap();
    const read = await K.W.cardLook(c);
    await why(K.W.cardKeysAsk(c, read, '4321'));
    const lock = K.W.cardKeysToLock(c.key, D0, R);
    c.send = send;
    ok(!(lock && lock.refund === Q), '10  a reader’s refund key said at a PIN tap is never what a load is locked to', JSON.stringify(lock && lock.refund.slice(0, 12)));
    // a clean top-up, then taken back after its date with both clocks moved (the page's and the mint's)
    c.tap();
    const made = await K.W.cardPrepare(await K.W.cardLook(c, { mine: true }), 200).then((x) => x.sats, (e) => (e && e.card) || e.message);
    c.tap();
    const put = await K.W.cardWrite(c, { pin: '4321' }).then((x) => x.sats, (e) => (e && e.card) || e.message);
    const undoK = later(K, 20 * DAY), undoH = later(H, 20 * DAY);
    const had = await K.W.balanceSats();
    const backed = await K.W.cardTakeBack(c.key).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
    const gained = (await K.W.balanceSats()) - had;
    undoK(); undoH();
    ok(made === 200 && put === 200 && backed.amount === 200 && gained === 200 && K.W.cardOwed().filter((x) => x.card === c.key).length === 0,
       '10  a top-up written in a clean tap comes back after its date, with every clock moved', JSON.stringify({ made, put, back: backed.amount || backed.error, gained }));
  });

  /* ---- 11: an answer for another amount than the opening's never goes on, and is said as such ------------------------------- */
  await scenario('11', async () => {
    const T = await funded({ feePpk: 0, sharedMint: H.mint, words: nextWords() }, 0);
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1155', recoverable: true });
    await binaryLoad(H, c, 1024, { pin: '1155' });
    c.tap();
    await T.W.cardPay(c, { sats: 256, pin: '1155' });
    // the till's row says another amount for one output than the card's opening of that blinded message
    const rows = JSON.parse(T.storage.getItem('foxy.flashcard.owed') || '[]');
    const row = rows.filter((r) => r && r.card === c.key && Array.isArray(r.blind))[0];
    const B = row.blind[0].B_;
    row.blind[0].amount = row.blind[0].amount * 2;
    T.storage.setItem('foxy.flashcard.owed', JSON.stringify(rows));
    c.tap();
    await T.W.cardWrite(c, { change: true }).catch(() => null);
    const kept = T.W.cardStuck().filter((x) => x.card === c.key).reduce((all, r) => all.concat(r.blind), []);
    ok(kept.length === 1 && String(kept[0].B_).toLowerCase() === String(B).toLowerCase() && kept[0].why === 'signature' && owing(c).length === 1,
       '11  kept as an answer that does not fit (signature), the rest on the card', JSON.stringify(kept.map((x) => x.why)));
  });

  console.log(failed ? failed + ' flashcard-change-moved check(s) failed' : 'all flashcard-change-moved checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
