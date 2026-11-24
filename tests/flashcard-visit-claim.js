'use strict';
/* flashcard-visit-claim.js — a Cashu Card 2.3 at its set-up and at each visit of its owner's phone.
 *
 *     node tests/flashcard-visit-claim.js
 *
 * The set-up writes the holder's numbers in SET_LIMIT's one value (17 bytes, 18 with the no-PIN window off), and claims the card
 * with its c from this phone's words: s = HMAC-SHA256(seed, "CashuCard/c" || 00 || P) sealed to the card's PIN key (SET_OWNER P1 = 1),
 * the claim ending with the check of it and anchored at the newest block this phone holds. The c the card gives back is held to the
 * words, and a phone restored from them works the same c out. A card with no PIN takes the newest block as its clock in its first
 * set-up (SET_HEADER after SET_PIN, and the claim's anchor), however far ahead its clock was; a set-up cut short is finished after a
 * reset by its PIN, anchored at that block. At each owner's visit the rate follows this phone's price and figures set in dollars follow
 * it too, with nobody asked and within half and twice; REFRESH puts the rolls back to 0, and in the owner's back form brings a far
 * clock back, said as it is. A load the card refuses as paid before (its paid list) is never counted delivered. A dated piece within a
 * day of its date is not paid with, and is taken back only a day after it, by the network's newest block. The card is the model
 * (tests/flashcard-card.js), every owner's signature held to the keeper's yes as the phone holds it (harness.js `cardGate`).
 */
const { funded, newCard, page, why, mineHeader, CHEAP, PHONE_WORDS, CARD_V, settle, resetHold } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sentLike = (card, prefix) => card.sent.filter((a) => a.slice(0, prefix.length) === prefix);
const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const priceAt = (ctx, rate) => { ctx.W.lastPrice = () => ({ rate, at: Date.now(), ageMs: 0 }); };
const keepHeader = (ctx, time) => {
  const hex = mineHeader(time, CHEAP);
  ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex, at: Date.now(), height: 800000 + (time % 1000) }));
  return hex;
};
const nativeSays = async (ctx, m) => {
  const got = await ctx.phone.answer(ctx.window, m);
  return got && got[0] ? JSON.parse(got[0]) : { error: got && got[1] };
};
const u32 = (h, at) => parseInt(h.substr(at * 2, 8), 16);

(async () => {
  const H = await funded({ feePpk: 0 }, 20000);
  priceAt(H, 100000);
  const tip = now() - 600;
  keepHeader(H, tip);

  /* ---- 1: the set-up: one value, the window off, the claim with the card's c from the words, anchored ------------------------ */
  const card = newCard(H, undefined, { floorBits: CHEAP });
  card.sent.length = 0;
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true, tapLimit: 5000, noPin: 2000, tapUsd: 5, noPinUsd: 2 });
  {
    const pinLimits = sentLike(card, 'b033');
    const value = pinLimits.length === 1 ? pinLimits[0].slice(10) : '';
    ok(value.length === 36 && u32(value, 0) === 0 && u32(value, 4) === 5000 && u32(value, 8) === 2000 && value.substr(24, 2) === '07'
       && u32(value, 13) === 1000 && value.substr(34, 2) === '01',
       '1  SET_LIMIT_PIN carries one value of 18 bytes: no day, the two numbers, the budget 7, the rate at this phone’s price, the window off', value);
    ok(card.state.noPinDay === 1 && card.state.rate === 1000 && card.state.budget === 7 && card.state.tapLimit === 5000 && card.state.noPinLimit === 2000,
       '1  and the card holds them', JSON.stringify({ day: card.state.noPinDay, rate: card.state.rate, budget: card.state.budget }));
    const stage = sentLike(card, 'b0430100');
    ok(stage.length === 1 && stage[0].slice(8, 10) === '71', '1  SET_OWNER P1 = 1 gives the card its owner’s c, sealed (113 bytes)', stage.map((a) => a.slice(0, 10)).join(' '));
    const claims = sentLike(card, 'b0430000');
    // (a 3.0 card claims at the first asking right after its set-up's record, D221)
    ok(claims.length === (CARD_V !== '2.3' ? 1 : 4) && claims.every((a) => a.slice(8, 10) === 'a1'), '1  the claim is the key, the anchor and the check (161 bytes), asked ' + (CARD_V !== '2.3' ? 'once (D221)' : 'four times'),
       claims.length + ' ' + (claims[0] || '').slice(8, 10));
    ok(card.state.cTaken === 1 && !!card.state.owner, '1  the card took the owner’s c, its first (n = 1)', String(card.state.cTaken));
    ok(card.state.now === tip, '1  and its clock is the anchor', String(card.state.now - tip));
    const derived = await nativeSays(H, { action: 'cardOwnerC', key: card.key, n: 1 });
    ok(derived.c === card.state.c, '1  the card’s c is the one these words give at n = 1', (derived.c || derived.error || '').slice(0, 12));
    const kept = H.phone.cardSecrets.get(card.key) || [];
    ok(kept.length === 1 && kept[0].c === card.state.c, '1  the phone keeps it (the keychain’s copy)');
    ok(Number((H.W.cardsKnown()[card.key] || {}).ownerC) === 1, '1  and notes on the card’s row that its c is the words’ at n = 1',
       String((H.W.cardsKnown()[card.key] || {}).ownerC));
    const said = H.phone.said.filter((x) => x.action === 'cardOwnerC').map((x) => Object.keys(JSON.parse(x.text)).sort().join(','));
    ok(said.indexOf('check,envelope') >= 0 && said.every((k) => k === 'check,envelope' || k === 'n' || k === 'c'), '1  native answered an envelope and a check, an n, a c, and never s', said.join(' | '));
  }

  /* ---- 2: a phone restored from the same words works the same c out, with no card -------------------------------------------- */
  {
    const R = await funded({ feePpk: 0, sharedMint: H.mint, words: PHONE_WORDS }, 0);
    const got = await nativeSays(R, { action: 'cardOwnerC', key: card.key, n: 1 });
    ok(got.c === card.state.c, '2  a phone restored from the words gives the same c, with no card held', (got.c || got.error || '').slice(0, 12));
  }

  /* ---- 3: at each visit, the rate and the dollars follow the price, with nobody asked --------------------------------------- */
  {
    priceAt(H, 90000);
    card.tap();
    card.sent.length = 0;
    const seen = await H.W.cardLook(card, { mine: true });
    ok(card.state.rate === 1111, '3  the price moved to $90,000: the rate is written at 1,111 sats a dollar', String(card.state.rate));
    ok(card.state.tapLimit === 5555 && card.state.noPinLimit === 2222, '3  and the figures set in dollars are the sats $5 and $2 are worth now, rounded down',
       card.state.tapLimit + ' ' + card.state.noPinLimit);
    ok(seen.repaced === 5555 && sentLike(card, 'b034').length === 1, '3  in one SET_LIMIT', String(sentLike(card, 'b034').length));
    ok(H.phone.gate.declined.length === 0, '3  which the phone signed with nobody asked', H.phone.gate.declined.join(' | '));
    const v = (sentLike(card, 'b034')[0] || '').slice(10);
    const body = v.slice(2 + parseInt(v.slice(0, 2), 16) * 2);
    ok(body.length === 34 && body.substr(24, 2) === '07' && u32(body, 0) === 0, '3  17 bytes, the day’s and the budget as the card has them', String(body.length / 2));
    // a price that would move the rate past twice the card's own: the card keeps its rate, and nobody is asked
    priceAt(H, 30000);
    card.tap();
    card.sent.length = 0;
    await H.W.cardLook(card, { mine: true });
    ok(card.state.rate === 1111, '3  a price that would more than double the rate: the card keeps its rate', String(card.state.rate));
    ok(H.phone.gate.declined.length === 0 && (H.phone.cardApprovals || []).length === 0, '3  and nothing was asked or refused');
    // the phone signs no re-peg beyond twice the sats the keeper set: as a page that had been got at would ask
    priceAt(H, 90000);
  }

  /* ---- 4: REFRESH at a visit, and the owner's back form ---------------------------------------------------------------------- */
  {
    card.state.rolls = 3;
    card.tap();
    card.sent.length = 0;
    const seen = await H.W.cardLook(card, { mine: true });
    ok(sentLike(card, 'b053').length === 1 && card.state.rolls === 0, '4  a card that rolled its day since the last: REFRESH, and its rolls are 0', String(card.state.rolls));
    ok(seen.refreshed && !seen.refreshed.back && seen.refreshed.now === card.state.now, '4  said as it is', JSON.stringify(seen.refreshed));
    // a clock far past the newest block (a header far ahead): the back form brings it back, and the day's window with it
    card.state.now = tip + 5 * 3600;
    card.state.windowStart = tip + 4 * 3600;
    card.state.marks.loadDay = tip + 4 * 3600;
    card.tap();
    card.sent.length = 0;
    const back = await H.W.cardLook(card, { mine: true });
    const sent = sentLike(card, 'b053');
    ok(sent.length === 1 && sent[0].slice(-4, -2) === '01', '4  the back form: the header and 01 under the proof', (sent[0] || '').slice(-6));
    ok(card.state.now === tip && card.state.windowStart === tip && card.state.marks.loadDay === tip,
       '4  the clock, the day’s window and the day of loads begin again at the owner’s header', String(card.state.now - tip));
    ok(back.refreshed && back.refreshed.back && back.refreshed.moved, '4  and the phone says the clock moved', JSON.stringify(back.refreshed));
    // a REFRESH whose header the card's clock is past (not far): the rolls go, and the clock is said to have stayed
    card.state.now = tip + 3600;
    card.state.rolls = 1;
    card.tap();
    const stay = await H.W.cardLook(card, { mine: true });
    ok(card.state.rolls === 0 && card.state.now === tip + 3600 && stay.refreshed && !stay.refreshed.moved,
       '4  an older header: the rolls are 0, and the clock is not said to have moved', JSON.stringify(stay.refreshed));
    card.state.now = tip;
  }

  /* ---- 5: a c the card took from somebody else's envelope is not this phone's: nothing is locked to it ------------------------ */
  {
    const H5 = await funded({ feePpk: 0 }, 5000);
    priceAt(H5, 100000);
    keepHeader(H5, tip);
    const c5 = newCard(H5, undefined, { floorBits: CHEAP });
    await H5.W.cardSetUp(c5, { pin: '5555', recoverable: true });
    ok(c5.state.cTaken === 1, '5  set up with its c from these words');
    // the card holds another c now (a reader in the claim's tap gave it one of its own), and this phone's copy is lost
    c5.state.c = '5a'.repeat(32);
    H5.phone.cardSecrets.delete(c5.key);
    const again = page({ storage: H5.storage, phone: H5.phone });
    await again.W.connect('https://m.test', null, null, { remember: true });
    c5.tap();
    const seen = await again.W.cardLook(c5, { mine: true });
    const held = H5.phone.cardSecrets.get(c5.key) || [];
    ok(!held.some((x) => x.c === c5.state.c), '5  the card’s c, which no n of these words gives, is not kept', String(held.length));
    const made = await why(again.W.cardPrepare(seen, 500));
    ok(made === 'keys-needed', '5  and nothing is made for the card: its keys are not the ones this phone gave it', made);
  }

  /* ---- 6: a load the card refuses as paid before (its paid list) is never counted delivered -------------------------------- */
  {
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true });
    const made = await H.W.cardPrepare(seen, 300);
    const row = JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]').find((r) => r && r.id === made.id);
    const tok = H.W.tokenInfo(row.token);
    // the card has signed for those nonces before (its paid list), as a card that paid with them would have
    tok.proofs.forEach((p) => {
      const n = JSON.parse(p.secret)[1].nonce;
      card.state.paid.rows[card.state.paid.next] = n.slice(0, 16);
      card.state.paid.next += 1;
    });
    const before = card.balance();
    card.tap();
    const put = await H.W.cardWrite(card, { pin: '1234' }).then((x) => x, (e) => ({ error: (e && e.card) || (e && e.message) }));
    ok(card.balance() === before, '6  the card takes none of it (6A94)', String(card.balance() - before));
    ok(H.W.cardOwed().some((r) => r.id === made.id), '6  and the row stays owed, until the mint says its pieces are spent', JSON.stringify(put && (put.error || put.left)));
    ok(!(put && put.sats > 0), '6  nothing is said to have gone on', JSON.stringify(put && put.sats));
    // let the row go for the scenes after this one
    card.state.paid.next -= tok.proofs.length;
    tok.proofs.forEach((p, i) => { card.state.paid.rows[card.state.paid.next + i] = '00'.repeat(8); });
    await settle();   // (the row in doubt is asked of the mint with the card gone: the next tap writes it)
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' });
    ok(!H.W.cardOwed().some((r) => r.id === made.id) && card.balance() === before + 300, '6  (once the card takes them, they go on)', String(card.balance() - before));
  }

  /* ---- 7: a piece a cut-short tap put on, refused 6A94 after a short read, is found on the card and counted ------------------- */
  {
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true });
    const made = await H.W.cardPrepare(seen, 200);
    const before = card.balance();
    card.tap();
    card.loseAnswerOf('30', 1);
    await why(H.W.cardWrite(card, { pin: '1234' }));
    ok(card.balance() > before && H.W.cardOwed().some((r) => r.id === made.id), '7  a load whose answer was lost: on the card, and still owed here', String(card.balance() - before));
    await settle();
    card.tap();
    card.sent.length = 0;
    await H.W.cardWrite(card, { pin: '1234' });
    ok(card.balance() === before + 200 && !H.W.cardOwed().some((r) => r.id === made.id), '7  the next write finds it on the card and closes the row',
       String(card.balance() - before));
  }

  /* ---- 8: the first set-up's anchor (the card program's D204): a card with no PIN whose clock a header far ahead moved takes the
   * newest block as its clock in its first set-up, with no reset; a set-up cut short is finished after a reset by its PIN ---------- */
  {
    const H8 = await funded({ feePpk: 0 }, 0);
    priceAt(H8, 100000);
    keepHeader(H8, tip);
    const c8 = newCard(H8, undefined, { floorBits: CHEAP });
    const keyBefore = c8.key;
    c8.state.now = tip + 3 * 3600;
    c8.state.hardest = CHEAP;
    c8.sent.length = 0;
    const holds = [];
    await H8.W.cardSetUp(c8, { pin: '8888', recoverable: true, onHold: (n) => holds.push(n) });
    ok(sentLike(c8, 'b05100ad').length === 0, '8  no reset comes first: the card had no PIN', String(sentLike(c8, 'b05100ad').length));
    const order = c8.sent.map((a) => a.slice(2, 4));
    const pinAt = order.indexOf('41'), headerAt = order.indexOf('36', pinAt), limitAt = order.indexOf('33');
    ok(pinAt >= 0 && headerAt > pinAt && headerAt < limitAt && mineHeaderTimeHex(tip, c8.sent[headerAt]) !== 'not the newest block',
       '8  the newest block goes in SET_HEADER right after SET_PIN, before the holder’s numbers', order.join(' '));
    ok(c8.state.now === tip && !!c8.state.owner && c8.state.cTaken === 1, '8  the card is set up with its clock at the newest block', String(c8.state.now - tip));
    ok(c8.key === keyBefore && !!H8.W.cardsKnown()[c8.key], '8  with the key it had, on file here', c8.key.slice(0, 10));
    const claims = sentLike(c8, 'b0430000');
    ok(claims.length === (CARD_V !== '2.3' ? 1 : 4) && claims.every((a) => a.slice(8, 10) === 'a1'), '8  and the claim carries the same block as its anchor', claims.length + ' ' + (claims[0] || '').slice(8, 10));

    // a day's window and a day of loads begun at the far clock begin again at the anchor
    const c8b = newCard(H8, undefined, { floorBits: CHEAP });
    c8b.state.now = tip + 3 * 3600;
    c8b.state.hardest = CHEAP;
    c8b.state.marks.loadDay = tip + 3 * 3600;
    await H8.W.cardSetUp(c8b, { pin: '8888', recoverable: true });
    ok(c8b.state.now === tip && c8b.state.marks.loadDay === tip && !!c8b.state.owner, '8  the day of loads begun at the far clock begins again at the anchor',
       String(c8b.state.marks.loadDay - tip));

    // a set-up cut short (a PIN, no owner) cannot be claimed in another tap: the same PIN, held for, resets it at the newest block, then it is set up
    const c8c = newCard(H8, undefined, { floorBits: CHEAP });
    const keyCut = c8c.key;
    c8c.state.now = tip + 3 * 3600;
    c8c.state.hardest = CHEAP;
    c8c.leaveBefore('43', 1);
    ok((await why(H8.W.cardSetUp(c8c, { pin: '4444', recoverable: true }))) === 'gone' && c8c.state.pinState === 1 && !c8c.state.owner,
       '8  a set-up cut off before its claim leaves a PIN and no owner');
    c8c.tap();
    c8c.state.now = tip + 3 * 3600;
    const wrong = await why(H8.W.cardSetUp(c8c, { pin: '5555', recoverable: true }));
    ok(wrong === 'wrong-pin' && c8c.state.pinState === 1 && !c8c.state.owner && sentLike(c8c, 'b05100ad').length === 0,
       '8  tried again with another PIN: a wrong PIN, and nothing is reset', wrong);
    c8c.tap();
    c8c.sent.length = 0;
    const held = [];
    await H8.W.cardSetUp(c8c, { pin: '4444', recoverable: true, onHold: (n) => held.push(n) });
    const resets = sentLike(c8c, 'b05100ad');
    ok(resets.length === resetHold() && resets.every((a) => a.slice(10, 170) === mineHeaderTimeHex(tip, a)),
       '8  with its own PIN: the reset by the PIN, held for its seventeen askings (twenty-four with the seven of the history; 3.1: four, seven with three), anchored at the newest block', String(resets.length));
    ok(c8c.state.now === tip && !!c8c.state.owner && c8c.state.cTaken === 1 && c8c.key !== keyCut && !!H8.W.cardsKnown()[c8c.key],
       '8  then set up as new, its clock the anchor, with its new key on file here', String(c8c.state.now - tip));
    ok(held.length > resetHold(), '8  and every asking is told to the screen', String(held.length));
  }

  /* ---- 9: a dated piece within a day of its date: not paid with, and taken back only a day after it --------------------------- */
  {
    const H9 = await funded({ feePpk: 0 }, 5000);
    priceAt(H9, 100000);
    keepHeader(H9, tip);
    const c9 = newCard(H9, undefined, { floorBits: CHEAP });
    await H9.W.cardSetUp(c9, { pin: '9999', recoverable: true });
    c9.tap();
    await H9.W.cardAdd(c9, { sats: 1000, pin: '9999' });
    const D = c9.state.slots.filter((x) => x.status === 1).map((x) => parseInt(x.data.substr(154, 8), 16))[0];
    const T = await funded({ feePpk: 0, sharedMint: H9.mint }, 0);
    const real = T.window.Date.now.bind(T.window.Date);
    T.window.Date.now = () => (D - 12 * 3600) * 1000;
    c9.tap();
    const paid = await why(T.W.cardPay(c9, { sats: 100, pin: '9999' }));
    T.window.Date.now = real;
    ok(paid !== 'went through', '9  half a day before its date, a piece is not paid with', paid);
    // nor by its owner's own phone: a day's margin before a date is every reader's, the card's owner's too
    const realOwn = H9.window.Date.now.bind(H9.window.Date);
    H9.window.Date.now = () => (D - 12 * 3600) * 1000;
    c9.tap();
    const own = await why(H9.W.cardPay(c9, { sats: 100, pin: '9999' }));
    H9.window.Date.now = realOwn;
    ok(own !== 'went through', '9  nor by the card\u2019s owner\u2019s own phone', own);
    const realH = H9.window.Date.now.bind(H9.window.Date);
    H9.window.Date.now = () => (D + 2 * DAY) * 1000;
    keepHeader(H9, D + 12 * 3600);
    const soon = await H9.W.cardTakeBack(c9.key).then(() => 'taken', (e) => (e && e.card) || (e && e.message));
    ok(soon === 'too-soon', '9  two days on by this phone’s clock, but half a day past its date by the newest block: not taken back yet', soon);
    keepHeader(H9, D + DAY + 600);
    const late = await H9.W.cardTakeBack(c9.key).then(() => 'taken', (e) => (e && e.card) || (e && e.message));
    H9.window.Date.now = realH;
    ok(late !== 'too-soon', '9  a day past its date by the newest block: taken back', late);
  }

  /* ---- 11: a load is never cut into a piece above the card's day's limit (the card refuses one, 6A8F) ------------------------ */
  {
    const H11 = await funded({ feePpk: 0 }, 5000);
    priceAt(H11, 100000);
    keepHeader(H11, tip);
    const c11 = newCard(H11, undefined, { floorBits: CHEAP });
    await H11.W.cardSetUp(c11, { pin: '1111', recoverable: true, tapLimit: 4000, tapUsd: 4 });
    c11.tap();
    await H11.W.cardSetLimit(c11, { sats: 300 });
    c11.tap();
    const put = await H11.W.cardAdd(c11, { sats: 1000, pin: '1111' }).then((x) => x, (e) => ({ error: (e && e.card) || (e && e.message) }));
    const pieces = c11.state.slots.filter((x) => x.status === 1).map((x) => parseInt(x.data.substr(16, 8), 16));
    ok(put.sats === 1000 && pieces.length > 0 && pieces.every((a) => a <= 300), '11  a day\u2019s limit of 300 under a payment limit of 4,000: 1,000 goes on in pieces of 300 or less',
       JSON.stringify(put.error || pieces));
  }

  /* ---- 10: a page launched again whose keychain lost the card's c: worked out again from the words, and kept again ---------- */
  {
    // a page launched again whose keychain lost the card's c: it is worked out again from the words, and kept again
    H.phone.cardSecrets.delete(card.key);
    const again = page({ storage: H.storage, phone: H.phone });
    await again.W.connect('https://m.test', null, null, { remember: true });
    priceAt(again, 100000);
    card.tap();
    const seen = await again.W.cardLook(card, { mine: true });
    const back = H.phone.cardSecrets.get(card.key) || [];
    ok(seen.mine && back.length === 1 && back[0].c === card.state.c, '2  a keychain that lost it gets it back from the words at the next read', String(back.length));
    const keys = again.W.cardKeysOf(card.key, 0, card.state.record.refund);
    ok(!!keys && keys.key === card.groupKeys(0).P, '2  and the keys it works out are the card’s');
  }

  console.log('\n' + (failed ? failed + ' flashcard-visit-claim check(s) failed' : 'all flashcard-visit-claim checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });

// the header in a reset's data is the one this phone held (its time at bytes 68 to 71): the reset's data is that header
function mineHeaderTimeHex(tip, apdu) {
  const data = apdu.slice(10, 170);
  return data.length === 160 && Buffer.from(data, 'hex').readUInt32LE(68) === tip ? data : 'not the newest block';
}
