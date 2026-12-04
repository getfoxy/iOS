'use strict';
/* flashcard-keys.js — keys per load: every piece on a Cashu Card 2.3 locked to the card's keys for its date.
 *
 *     node tests/flashcard-keys.js
 *
 * The card keeps a secret c. For a date D, t = SHA-256("CashuCard/key" || c || D) mod n and the card's key for D is P + t*G;
 * u, the same with "CashuCard/refund-key", gives the refund key R + u*G. The card signs only with d + t, never with d.
 *
 * The holder's phone reads c at set-up, sealed to its refund key (GET_CARD P1 = 3), and keeps it in the phone's keychain and
 * nowhere in the page's store. It locks every top-up to the keys of the load's date and says so (LOAD_PROOF P2 bit 1); a date is
 * kept for a week's top-ups and no longer. A till learns the keys of a date from SPEND_ALL_BEGIN, builds the payment with them and
 * holds the card's answer to them before anything is signed. A write is held to the card's own keys (GROUP_KEYS) first. A lost
 * card's money comes back after its date with r + u. Nothing is ever locked to P. The card is the model (tests/flashcard-card.js),
 * the mint the harness's, which checks every signature against the key the secret names.
 */
const fs = require('fs');
const path = require('path');
const { funded, newCard, binaryLoad, why, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const bal = (c) => c.W.balanceSats();
const sentLike = (card, prefix) => card.sent.filter((a) => a.slice(0, prefix.length) === prefix);
const slotsOf = (card) => card.state.slots.filter((x) => x.status === 1)
  .map((x) => ({ nonce: x.data.substr(24, 64), amount: parseInt(x.data.substr(16, 8), 16), date: parseInt(x.data.substr(154, 8), 16) }));
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
// a c that is not the card's
const OTHER_C = '5a'.repeat(32);

(async () => {
  const H = await funded({ feePpk: 0 }, 6000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  const drawn = card.state.c;
  let C0 = drawn;

  /* ---- 1: the card's secret, read at set-up and kept in the keychain ------------------------------------------------------ */
  card.sent.length = 0;
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  // (2.3: the claim gives the card its c from this phone's words, in place of the one it drew: flashcard-visit-claim.js)
  C0 = card.state.c;
  ok(C0 !== drawn, '1  the claim gives the card its c from this phone’s words, in place of the one it drew');
  {
    const kept = H.phone.cardSecrets.get(card.key) || [];
    ok(kept.length === 1 && kept[0].c === C0 && kept[0].refundKey === card.state.record.refund,
       '1  the set-up reads the card’s secret, sealed to this phone’s refund key, and the phone keeps it with that key',
       JSON.stringify(kept.map((x) => [x.c.slice(0, 8), x.refundKey.slice(0, 8)])));
    ok(sentLike(card, 'b01603').length === 1, '1  read once, sealed (GET_CARD P1 = 3)', String(sentLike(card, 'b01603').length));
    let inStore = [];
    for (let i = 0; i < H.storage.length; i++) { const k = H.storage.key(i); if (String(H.storage.getItem(k)).indexOf(C0) >= 0) inStore.push(k); }
    ok(inStore.length === 0, '1  and nowhere in the page’s store', inStore.join(' '));
    const zero = card.groupKeys(0);
    const mine = H.W.cardKeysOf(card.key, 0, card.state.record.refund);
    ok(!!mine && mine.key === zero.P && mine.key !== card.key, '1  the keys the phone works out for the date 0 are the card’s own, and not its key', mine && mine.key.slice(0, 10));
  }

  /* ---- 2: a top-up, locked to the keys of its date ------------------------------------------------------------------------- */
  let D = 0;
  {
    card.tap();
    card.sent.length = 0;
    const added = await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    ok(added.sats === 2000 && card.balance() === 2000, '2  2,000 sats are put on the card', String(card.balance()));
    const loads = sentLike(card, 'b030');
    ok(loads.length > 0 && loads.every((a) => (parseInt(a.slice(6, 8), 16) & 0xf7) === 3), '2  every LOAD_PROOF says the pieces are locked to the keys of their date (P2 bit 1)',
       loads.map((a) => a.slice(0, 8)).join(' '));
    const slots = slotsOf(card);
    D = slots[0].date;
    ok(slots.every((x) => x.date === D) && Math.abs(D - (now() + 14 * DAY)) < 600, '2  all of one date, fourteen days off', String(D - now()));
    const keys = card.groupKeys(D);
    const filed = (H.W.cardsKnown()[card.key] || {}).pieces || {};
    ok(slots.every((x) => filed[x.nonce] && filed[x.nonce].k === keys.P && filed[x.nonce].rk === keys.R),
       '2  each piece is filed with the card’s key and refund key for that date', keys.P.slice(0, 10) + ' ' + keys.R.slice(0, 10));
    ok(keys.P !== card.key && keys.R !== card.state.record.refund, '2  which are neither the card’s key nor the refund key its record names');
    ok(sentLike(card, 'b01d').length === 1, '2  and before the write the card was asked for its keys of that date once (GROUP_KEYS)', String(sentLike(card, 'b01d').length));
  }

  /* ---- 3: the week's date ------------------------------------------------------------------------------------------------- */
  {
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true });
    ok(H.W.cardDateFor(seen) === D, '3  a second top-up the same day takes the same date', String(H.W.cardDateFor(seen) - D));
    const real = H.window.Date.now.bind(H.window.Date);
    H.window.Date.now = () => real() + 5 * DAY * 1000;
    const later = H.W.cardDateFor(seen);
    H.window.Date.now = real;
    ok(later !== D && later > D, '3  five days on, a date with less than ten days left is not taken: a new one', String(later - D));
    // a date this phone first used eight days ago and still further off than this week's: past the week, so not taken again
    const all = JSON.parse(H.storage.getItem('foxy.flashcard.dates') || '{}');
    const far = D + 3600;
    all[card.key] = Object.assign({}, all[card.key] || {}, { [far]: now() - 8 * DAY });
    H.storage.setItem('foxy.flashcard.dates', JSON.stringify(all));
    const after = H.W.cardDateFor(seen);
    ok(after === D, '3  a date first used more than a week ago is never taken again, however far off it is: the week\u2019s own is', String(after - D));
    delete all[card.key][far];
    H.storage.setItem('foxy.flashcard.dates', JSON.stringify(all));
  }

  /* ---- 4: a till, paid by the card, learns the date's keys from the card --------------------------------------------------- */
  {
    card.tap();
    card.sent.length = 0;
    const before = await bal(R);
    const paid = await R.W.cardPay(card, { sats: 512, pin: '1234' });
    ok(paid.sats === 512 && (await bal(R)) === before + 512 && card.balance() === 2000 - 512, '4  a till is paid 512 exactly, and the mint took the card’s signature', String(card.balance()));
    const begins = sentLike(card, 'b022');
    ok(begins.length === 2 && begins[0].slice(4, 6) === '03' && begins[1].slice(4, 6) === '02' && begins.every((a) => a.slice(-2) === '45'),
       '4  BEGIN once to learn the keys of the date (before the PIN), once to pay, each saying keys per load and asking 69 bytes',
       begins.map((a) => a.slice(0, 6) + '..' + a.slice(-2)).join(' '));
    const learnt = R.W.cardKeysOf(card.key, D);
    ok(!!learnt && learnt.key === card.groupKeys(D).P && learnt.refund === card.groupKeys(D).R, '4  the till knows the card’s keys for that date now, from the card');
    ok(R.phone.cardSecrets.size === 0, '4  and holds no secret of the card');
  }

  /* ---- 5: never to P ------------------------------------------------------------------------------------------------------- */
  {
    const had = await bal(H);
    const lost = await H.W.sendToken(23, { unit: 'sat', lockTo: card.key, sigAll: true, purpose: 'card' });
    ok(lost.sats === 23 && (await bal(H)) === had - 23, '5  23 sats locked to the card’s own key (as a wallet before 2.3 would)');
    card.tap();
    await H.W.cardLook(card);
    ok(!H.W.cardOwed().some((r) => r.id === lost.hash), '5  a read of the card does not take them for money owed to it: the card could never spend them');
    card.tap();
    const put = await H.W.cardWrite(card, { pin: '1234' });
    ok(card.balance() === 2000 - 512 && put.left === 0, '5  and nothing of them is written to it', String(card.balance()));
  }

  /* ---- 6: a write held to the card's own keys ------------------------------------------------------------------------------- */
  let owedId = '';
  {
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true });
    const made = await H.W.cardPrepare(seen, 300);
    owedId = made.id;
    ok(H.W.cardOwed().some((r) => r.id === owedId), '6  300 made for the card, owed to it');
    // the card answers other keys now (as a card reset elsewhere and set up again would)
    card.state.c = OTHER_C;
    card.tap();
    card.sent.length = 0;
    const r = await H.W.cardWrite(card, { pin: '1234' }).then((x) => x, (e) => e);
    ok(card.balance() === 2000 - 512 && sentLike(card, 'b030').length === 0, '6  a card whose keys for the date are not the pieces’ is written nothing', String(card.balance()));
    ok(H.W.cardOwed().some((x) => x.id === owedId), '6  the row stays owed', JSON.stringify(r && (r.why || r.card || r.message)));
    ok(r && (r.why === 'keys-changed' || r.card === 'keys-changed' || /keys have changed/.test(String(r.why || r.message || ''))), '6  and the write says why',
       JSON.stringify(r && (r.why || r.card || r.message)));
    card.state.c = C0;
  }

  /* ---- 7: a lost card's money back after its date, with r + u ---------------------------------------------------------------- */
  {
    const real = H.window.Date.now.bind(H.window.Date);
    // (a day past its date: the owner takes back only then)
    H.window.Date.now = () => real() + 16 * DAY * 1000;
    const had = await bal(H);
    const back = await H.W.cardTakeBack(card.key).then((x) => x, (e) => ({ error: (e && e.card) || (e && e.message) }));
    H.window.Date.now = real;
    ok(back.sats === 2000 - 512 + 300 && (await bal(H)) === had + back.sats,
       '7  after the date this phone takes back what was on the card and what it held for it, signed with r + u (the mint checks it)', JSON.stringify(back));
  }

  /* ---- 8: a phone that is not the card's holder loads it under its PIN ------------------------------------------------------- */
  {
    // R, the till of 4, holds the 512 it was paid, and is not this card's holder
    const c2 = newCard(H);
    await H.W.cardSetUp(c2, { pin: '4321', recoverable: true });
    c2.tap();
    const seen = await R.W.cardLook(c2);
    const had = await bal(R);
    ok((await why(R.W.cardPrepare(seen, 100))) === 'keys-needed' && (await bal(R)) === had,
       '8  a phone that does not hold the card\u2019s secret and has not been given its PIN makes nothing for it');
    c2.tap();
    const read = await R.W.cardLook(c2);
    await R.W.cardKeysAsk(c2, read, '4321');
    const made = await R.W.cardPrepare(read, 100);
    c2.sent.length = 0;
    const put = await R.W.cardWrite(c2, { pin: '4321' });
    const s2 = slotsOf(c2);
    ok(made.sats === 100 && put.sats === 100 && c2.balance() === 100 && s2.every((x) => x.date > now() + 13 * DAY),
       '8  with the PIN in the tap it asks the card for the keys of the date (GROUP_KEYS) and loads 100 under them', String(c2.balance()));
    const k2 = R.W.cardKeysOf(c2.key, s2[0].date);
    ok(R.phone.cardSecrets.size === 0 && !!k2 && k2.key === c2.groupKeys(s2[0].date).P && k2.refund === c2.groupKeys(s2[0].date).R,
       '8  and it holds no secret of the card: the keys are the card\u2019s answer, the refund key for the date the holder\u2019s');
  }

  /* ---- 9: a card pulled as its secret is read ---------------------------------------------------------------------------------- */
  {
    const c3 = newCard(H);
    // (the third GET_CARD of the set-up's tap: its record read first, its record after the claim, then its secret, P1 = 3)
    c3.leaveBefore('16', 3);
    const r = await why(H.W.cardSetUp(c3, { pin: '1111', recoverable: true }));
    ok(!(H.phone.cardSecrets.get(c3.key) || []).length, '9  a card that leaves as its secret is asked for leaves the phone without it', r);
    c3.tap();
    const read = await H.W.cardLook(c3).then((x) => x, () => null);
    const had = await bal(H);
    ok(read && (await why(H.W.cardPrepare(read, 50))) === 'keys-needed' && (await bal(H)) === had, '9  and nothing is made for the card until it has it');
    c3.tap();
    await H.W.cardLook(c3, { mine: true });
    const kept = H.phone.cardSecrets.get(c3.key) || [];
    ok(kept.length === 1 && kept[0].c === c3.state.c, '9  the next read with the grant reads it, and the phone keeps it');
  }

  /* ---- 10: a payment whose keys the card does not answer is never signed ------------------------------------------------------ */
  {
    const c4 = newCard(H);
    await H.W.cardSetUp(c4, { pin: '2222', recoverable: true });
    c4.tap();
    await H.W.cardAdd(c4, { sats: 1024, pin: '2222' });
    // the till learns the keys of the date in one payment ...
    c4.tap();
    const first = await R.W.cardPay(c4, { sats: 512, pin: '2222' });
    ok(first.sats === 512 && c4.balance() === 512, '10  a till is paid 512 by a second card', String(c4.balance()));
    // ... and the card has other keys at the next
    c4.state.c = OTHER_C;
    c4.tap();
    c4.sent.length = 0;
    const r2 = await why(R.W.cardPay(c4, { sats: 256, pin: '2222' }));
    ok(r2 !== 'went through' && sentLike(c4, 'b024').length === 0 && c4.balance() === 512,
       '10  the card\u2019s answer to BEGIN names other keys than the payment was set out with: nothing is signed, and nothing leaves the card', r2 + ' ' + sentLike(c4, 'b024').length);
  }

  /* ---- 11: a secret held that is not the card's any more is read again ---------------------------------------------------- */
  {
    const c5 = newCard(H);
    await H.W.cardSetUp(c5, { pin: '5555', recoverable: true });
    const real5 = c5.state.c;
    // the phone launched again with the same keychain and store, and the secret it holds for the card one the card no longer has
    const snapshot = {};
    for (let i = 0; i < H.storage.length; i++) snapshot[H.storage.key(i)] = H.storage.getItem(H.storage.key(i));
    H.phone.cardSecrets.set(c5.key, [{ c: OTHER_C, refundKey: c5.state.record.refund }]);
    const H2 = await funded({ feePpk: 0, sharedMint: H.mint, phone: H.phone, storage: snapshot }, 0);
    c5.tap();
    await H2.W.cardLook(c5, { mine: true });
    const kept = H.phone.cardSecrets.get(c5.key) || [];
    ok(kept.length === 2 && kept[1].c === real5 && kept[0].c === OTHER_C,
       '11  the holder\u2019s read with the grant holds the secret kept to the card\u2019s keys, finds it is not the card\u2019s, reads the card\u2019s and keeps both, the card\u2019s last',
       JSON.stringify(kept.map((x) => x.c.slice(0, 8))));
    const k5 = H2.W.cardKeysOf(c5.key, now() + 14 * DAY, c5.state.record.refund);
    ok(!!k5 && k5.key === c5.groupKeys(now() + 14 * DAY).P, '11  and works the card\u2019s keys out from the card\u2019s');
  }

  /* ---- 12: change a till makes after the swap goes back under the payment's keys ------------------------------------------ */
  {
    const c6 = newCard(H);
    await H.W.cardSetUp(c6, { pin: '6666', recoverable: true });
    // one piece of 1024, which no price under it is made of exactly (`binaryLoad`)
    await binaryLoad(H, c6, 1024, { pin: '6666' });
    const d6 = slotsOf(c6)[0].date;
    // the mint's keys rotated since the load: the card makes no change of a keyset the mint does not sign now, so the till makes it.
    // (a till that came up after the rotation, so that it knows the mint's keys as they are now)
    H.mint.rotate();
    const T = await funded({ feePpk: 0, sharedMint: H.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above' }, 0);
    // (the retired keyset's keys asked before the tap, as the till's sheet asks them as it opens: no card is held for them, backlog 501)
    await T.W.cardKeysAhead();
    c6.tap();
    const paid = await T.W.cardPay(c6, { sats: 700, pin: '6666' }).then((x) => x, (e) => ({ error: (e && e.card) || (e && e.message) }));
    const owed = JSON.parse(T.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card === c6.key && r.token);
    const parts = owed.length ? T.W.tokenInfo(owed[0].token).proofs.map((p) => JSON.parse(p.secret)[1]) : [];
    const lock = (p) => p.data + '|' + ((p.tags || []).filter((t) => t[0] === 'locktime')[0] || [])[1] + '|' + ((p.tags || []).filter((t) => t[0] === 'refund')[0] || [])[1];
    ok(paid.sats === 700 && parts.length > 0 && parts.every((p) => lock(p) === c6.groupKeys(d6).P + '|' + d6 + '|' + c6.groupKeys(d6).R),
       '12  the change is locked to the card\u2019s key and refund key for the payment\u2019s date, with that date', JSON.stringify(paid.error || parts.map(lock).slice(0, 1)));
    c6.tap();
    const before = c6.balance();
    const put = await T.W.cardWrite(c6, { pin: '6666' }).then((x) => x, (e) => ({ error: (e && e.card) || (e && e.message) }));
    ok(c6.balance() > before && T.W.cardOwed().filter((r) => r.card === c6.key).length === 0, '12  and goes onto the card at the till\u2019s next tap with the PIN',
       JSON.stringify(put.error || { before, after: c6.balance() }));
  }

  /* ---- 13: keys a card says that are not its own are not believed ---------------------------------------------------------- */
  {
    const c7 = newCard(H);
    await H.W.cardSetUp(c7, { pin: '7777', recoverable: true });
    // what the phone hears of GROUP_KEYS is t and another point than P + t*G (a reader in between, say)
    const send = c7.send.bind(c7);
    c7.send = async (apdu) => {
      const got = await send(apdu);
      if (!/^b01d/.test(apdu) || got.slice(-4) !== '9000') return got;
      return got.slice(0, 64) + c7.state.record.refund + got.slice(130);
    };
    c7.tap();
    const read = await R.W.cardLook(c7);
    const had = await bal(R);
    const r = await why(R.W.cardKeysAsk(c7, read, '7777'));
    ok(r !== 'went through' && (await why(R.W.cardPrepare(read, 50))) === 'keys-needed' && (await bal(R)) === had,
       '13  a GROUP_KEYS answer whose key is not P + t*G of the card is refused, and nothing is made for the card', r);
    c7.send = send;
  }

  // the store as it is, for a page launched again on it
  const snap = (who) => { const o = {}; for (let i = 0; i < who.storage.length; i++) o[who.storage.key(i)] = who.storage.getItem(who.storage.key(i)); return o; };
  // the keys of a date as a card with another secret would say them (P + t*G of this card's key, so they pass the check against P)
  const keysUnder = (c, cHex, date) => { const was = c.state.c; c.state.c = cHex; const k = c.groupKeys(date); c.state.c = was; return k; };
  // a card whose answers to one instruction are lost in the tap, or changed on the way
  const between = (c, ins, change) => {
    const send = c.send.bind(c);
    c.send = async (apdu) => {
      if (apdu.slice(0, 4) !== 'b0' + ins) return send(apdu);
      if (change === 'lost') { c.sent.push(apdu); return '6700'; }
      const got = await send(apdu);
      return got.slice(-4) === '9000' ? change(got.slice(0, -4)) + '9000' : got;
    };
    return () => { c.send = send; };
  };

  /* A holder of its own for what follows, which came up after the mint's keys rotated (12) */
  const K_WORDS = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
  const K = await funded({ feePpk: 0, sharedMint: H.mint, words: K_WORDS }, 6000);

  /* ---- 14: a write whose keys the card does not say in the tap writes nothing ------------------------------------------------ */
  {
    const c8 = newCard(K);
    await K.W.cardSetUp(c8, { pin: '8888', recoverable: true });
    const C8 = c8.state.c;
    c8.tap();
    const seen = await K.W.cardLook(c8, { mine: true });
    const made = await K.W.cardPrepare(seen, 300);
    ok(K.W.cardOwed().some((r) => r.id === made.id), '14  300 made for a card, owed to it');
    // the card has another secret since (a reset, a new owner), and its answer to GROUP_KEYS is lost in the tap
    c8.state.c = OTHER_C;
    let heard = between(c8, '1d', 'lost');
    c8.tap();
    c8.sent.length = 0;
    const r = await K.W.cardWrite(c8, { pin: '8888' }).then((x) => x, (e) => e);
    ok(c8.balance() === 0 && sentLike(c8, 'b030').length === 0, '14  a card that does not say its keys for the date in the tap is written nothing',
       sentLike(c8, 'b030').length + ' LOAD_PROOF' + (typeof (r && r.card) === 'string' ? ', ' + r.card : ''));
    ok(K.W.cardOwed().some((x) => x.id === made.id), '14  and the money stays owed to it');
    heard();
    // the same with the card's own secret: an answer that is not heard is never taken for one that matches
    c8.state.c = C8;
    heard = between(c8, '1d', 'lost');
    c8.tap();
    c8.sent.length = 0;
    await K.W.cardWrite(c8, { pin: '8888' }).then((x) => x, (e) => e);
    ok(c8.balance() === 0 && sentLike(c8, 'b030').length === 0 && K.W.cardOwed().some((x) => x.id === made.id),
       '14  a card with its own keys, whose answer is lost, is written nothing either, and the money stays owed', String(c8.balance()));
    heard();
    c8.tap();
    const put = await K.W.cardWrite(c8, { pin: '8888' }).then((x) => x, (e) => ({ error: (e && e.card) || (e && e.message) }));
    ok(c8.balance() === 300 && !K.W.cardOwed().some((x) => x.id === made.id), '14  heard at the next tap, it goes on', JSON.stringify(put.error || c8.balance()));
    // a date whose keys the card said in an earlier tap: lost in this one, they are not taken from that tap either
    c8.tap();
    const again = await K.W.cardPrepare(await K.W.cardLook(c8, { mine: true }), 100);
    heard = between(c8, '1d', 'lost');
    c8.tap();
    c8.sent.length = 0;
    await K.W.cardWrite(c8, { pin: '8888' }).then((x) => x, (e) => e);
    heard();
    ok(c8.balance() === 300 && sentLike(c8, 'b030').length === 0 && K.W.cardOwed().some((x) => x.id === again.id),
       '14  keys the card said in an earlier tap are not taken for this one\u2019s: nothing is written, and the money stays owed', String(c8.balance()));
    c8.tap();
    await K.W.cardWrite(c8, { pin: '8888' });
    ok(c8.balance() === 400 && !K.W.cardOwed().some((x) => x.id === again.id), '14  and it goes on at the next tap that says them', String(c8.balance()));
  }

  /* ---- 15: keys said in the tap that are not the ones this phone's secret gives stop the tap -------------------------------- */
  {
    const c10 = newCard(K);
    await K.W.cardSetUp(c10, { pin: '1010', recoverable: true });
    c10.tap();
    await K.W.cardAdd(c10, { sats: 1024, pin: '1010' });
    const D10 = slotsOf(c10)[0].date;
    const real = c10.groupKeys(D10);
    const fake = keysUnder(c10, OTHER_C, D10);
    const same = (k) => !!k && k.key === real.P && k.refund === real.R;
    // a write: GROUP_KEYS answered with another t, and P + t*G and a refund key to match it
    c10.tap();
    const seen = await K.W.cardLook(c10, { mine: true });
    const made = await K.W.cardPrepare(seen, 100);
    let heard = between(c10, '1d', (d) => fake.t + fake.P + fake.R);
    c10.tap();
    c10.sent.length = 0;
    const r = await why(K.W.cardWrite(c10, { pin: '1010' }));
    heard();
    ok(r !== 'went through' && sentLike(c10, 'b030').length === 0 && c10.balance() === 1024 && K.W.cardOwed().some((x) => x.id === made.id),
       '15  a write whose GROUP_KEYS names another t than this phone’s secret gives is stopped: nothing is written, the money stays owed', r);
    ok(same(K.W.cardKeysOf(c10.key, D10, c10.state.record.refund)), '15  and the keys this phone holds for the date are still the card’s own');
    // a payment to this phone: BEGIN answered with the card's t and another refund key
    heard = between(c10, '22', (d) => d.slice(0, 72) + fake.R);
    c10.tap();
    c10.sent.length = 0;
    const p = await why(K.W.cardPay(c10, { sats: 256, pin: '1010' }));
    heard();
    ok(p !== 'went through' && sentLike(c10, 'b023').length === 0 && sentLike(c10, 'b024').length === 0 && c10.balance() === 1024,
       '15  a payment whose BEGIN names another refund key than this phone’s secret gives is stopped: nothing is signed', p);
    ok(same(K.W.cardKeysOf(c10.key, D10, c10.state.record.refund)), '15  and the keys this phone holds for the date are still the card’s own');
    c10.tap();
    await K.W.cardWrite(c10, { pin: '1010' });
    ok(c10.balance() === 1124 && !K.W.cardOwed().some((x) => x.id === made.id), '15  the next tap, heard as the card says it, writes it', String(c10.balance()));
  }

  /* ---- 16: a phone restored from its words alone, with the card gone ---------------------------------------------------------- */
  {
    const c11 = newCard(K);
    await K.W.cardSetUp(c11, { pin: '1111', recoverable: true });
    c11.tap();
    await K.W.cardAdd(c11, { sats: 512, pin: '1111' });
    // the same words on a phone whose keychain did not come back, and the page's store as it was
    const H4 = await funded({ feePpk: 0, sharedMint: K.mint, words: K_WORDS, storage: snap(K) }, 0);
    ok(!(H4.phone.cardSecrets.get(c11.key) || []).length, '16  a phone restored from its words holds no card secret');
    const real = H4.window.Date.now.bind(H4.window.Date);
    H4.window.Date.now = () => real() + 20 * DAY * 1000;
    const had = await bal(H4);
    const back = await H4.W.cardTakeBack(c11.key).then((x) => x, (e) => ({ error: (e && e.card) || (e && e.message) }));
    H4.window.Date.now = real;
    /* (2.3: the card was claimed with its c from these words, and its row on file says at which n: the restored phone works c out again
     * and keeps it, and the take-back is not refused for want of it. What the mint then says of a phone restored with no counters is
     * the restore's business, not this suite's.) */
    const worked = H4.phone.cardSecrets.get(c11.key) || [];
    ok(worked.length === 1 && worked[0].c === c11.state.c && back.error !== 'no-key',
       '16  so the card’s c is worked out again from the words, and its take-back after its date is not refused for want of a key', JSON.stringify(back.error || back.sats));
    void had;
  }

  /* ---- 17: the holder's read with the grant, where the card does not say its keys for the date 0 ---------------------------- */
  {
    const c9 = newCard(K);
    await K.W.cardSetUp(c9, { pin: '9999', recoverable: true });
    // launched again on the same keychain and store, so the secret held is held to the card again at the next read with the grant
    const H3 = await funded({ feePpk: 0, sharedMint: K.mint, words: K_WORDS, phone: K.phone, storage: snap(K) }, 0);
    let heard = between(c9, '1d', 'lost');
    c9.tap();
    let read = await H3.W.cardLook(c9, { mine: true });
    let had = await bal(H3);
    ok(read && (await why(H3.W.cardPrepare(read, 50))) === 'keys-needed' && (await bal(H3)) === had,
       '17  a secret held that the card could not be held to in the read is not used for a top-up: nothing is made');
    // the card has another secret since, and says nothing of its keys again
    c9.state.c = OTHER_C;
    c9.tap();
    read = await H3.W.cardLook(c9, { mine: true });
    had = await bal(H3);
    ok(read && (await why(H3.W.cardPrepare(read, 50))) === 'keys-needed' && (await bal(H3)) === had,
       '17  nor where the card has another secret: nothing is made under the old one');
    heard();
    // the holder's phone never takes the card's word for its keys: a PIN tap asks the card nothing and locks nothing while c is not trusted
    c9.tap();
    read = await H3.W.cardLook(c9);
    c9.sent.length = 0;
    const asked = await why(H3.W.cardKeysAsk(c9, read, '9999'));
    ok(asked === 'keys-needed' && !c9.sent.some((a) => /^b01d/.test(a)) && !H3.W.cardKeysToLock(c9.key, H3.W.cardDateFor(read), c9.state.record.refund),
       '17  and a PIN tap asks the card for no keys and locks nothing while the secret is not held to the card', asked);
    c9.tap();
    read = await H3.W.cardLook(c9, { mine: true });
    const kept = K.phone.cardSecrets.get(c9.key) || [];
    ok(kept.length === 1 && !kept.some((x) => x.c === OTHER_C), '17  a secret no n of these words gives (not this phone’s claim) is not kept', JSON.stringify(kept.map((x) => x.c.slice(0, 8))));
    ok(!H3.W.cardKeysToLock(c9.key, H3.W.cardDateFor(read), c9.state.record.refund), '17  and nothing is locked to its keys');
    // the card's c as these words give it at n = 2 (the card claimed again by this phone): read, kept, the newest last
    const two = JSON.parse((await K.phone.answer(K.window, { action: 'cardOwnerC', key: c9.key, n: 2 }))[0]).c;
    c9.state.c = two;
    c9.state.cTaken = 2;
    c9.tap();
    read = await H3.W.cardLook(c9, { mine: true });
    const kept2 = K.phone.cardSecrets.get(c9.key) || [];
    ok(kept2.length === 2 && kept2[1].c === two, '17  heard at the next read, the card’s new secret from the words is read and kept, the newest last', JSON.stringify(kept2.map((x) => x.c.slice(0, 8))));
    // (a page launched again on the same phone in this harness does not make ecash: the keys a load would be locked to are read instead)
    const date = H3.W.cardDateFor(read);
    const lockTo = H3.W.cardKeysToLock(c9.key, date, c9.state.record.refund);
    ok(!!lockTo && lockTo.key === c9.groupKeys(date).P && lockTo.refund === c9.groupKeys(date).R, '17  and a top-up is locked to its keys', JSON.stringify(lockTo));
  }

  /* A reader in the tap that answers for the card: `fix(data, apdu)` gives the answer's data in place of the card's. */
  const reader = (c, ins, fix) => {
    const send = c.send.bind(c);
    c.send = async (apdu) => {
      const got = await send(apdu);
      if (apdu.slice(0, 4) !== 'b0' + ins || got.slice(-4) !== '9000') return got;
      return fix(got.slice(0, -4), apdu) + '9000';
    };
    return () => { c.send = send; };
  };
  const CTk = K.window.CashuTS;
  const Gk = CTk.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
  // the reader's own refund key, whose private half it holds
  const Q = Gk.multiply(BigInt('0x' + '11'.repeat(32))).toHex(true).toLowerCase();
  const EVIL_C = '6b'.repeat(32);
  // the page launched again (the same words, store and keychain); `fund`: ecash made in it (once: a second page of the same words reuses counters)
  const relaunch = async (from, fund) => {
    const P = await funded({ feePpk: 0, sharedMint: K.mint, words: K_WORDS, storage: snap(from) }, 0);
    for (const [k, v] of from.phone.cardSecrets) P.phone.cardSecrets.set(k, v.map((x) => Object.assign({}, x)));
    if (fund) await P.W.claim((await P.W.invoice(3000, '')).hash);
    return P;
  };
  const rkOf = (who, c) => { const filed = ((who.W.cardsKnown()[c.key] || {}).pieces) || {}; return slotsOf(c).map((x) => filed[x.nonce] && filed[x.nonce].rk); };

  /* ---- 18: a GROUP_KEYS of the date 0 changed (not lost) at the holder's read with the grant, then a PIN tap's keys changed -------- */
  {
    const cB = newCard(K);
    await K.W.cardSetUp(cB, { pin: '4321', recoverable: true });
    const RB = cB.state.record.refund;
    // 300 on it from a phone that is not its holder, under the PIN (their keys asked in that tap)
    {
      const HL = await funded({ feePpk: 0, sharedMint: K.mint, words: 'scheme spot photo card baby mountain device kick cradle pact join borrow' }, 1000);
      cB.tap();
      const seenH = await HL.W.cardLook(cB);
      await HL.W.cardKeysAsk(cB, seenH, '4321');
      await HL.W.cardPrepare(seenH, 300);
      await HL.W.cardWrite((cB.tap(), cB), { pin: '4321' });
    }
    const DH = slotsOf(cB)[0].date;
    const S2 = await relaunch(K, true);
    const DB = S2.W.cardDateFor(await S2.W.cardLook((cB.tap(), cB), {}));
    // the first read with the grant of this session: date 0 answered under another c, P + t'G of the card's own P
    const fake0 = keysUnder(cB, EVIL_C, 0);
    let off = reader(cB, '1d', (d, apdu) => (apdu.slice(10, 18) === '00000000' ? fake0.t + fake0.P + d.slice(130) : d));
    cB.tap();
    await S2.W.cardLook(cB, { mine: true }).catch(() => null);
    off();
    ok(S2.W.cardKeysToLock(cB.key, DB, RB) === null, '18  a changed answer for the date 0 at the read with the grant: the secret held is used for nothing new');
    // a PIN tap with the card's real t and the reader's refund key
    off = reader(cB, '1d', (d, apdu) => (apdu.slice(10, 18) === '00000000' ? d : d.slice(0, 130) + Q));
    cB.tap();
    const read = await S2.W.cardLook(cB);
    const asked = await why(S2.W.cardKeysAsk(cB, read, '4321'));
    const had = await bal(S2);
    const made = await why(S2.W.cardPrepare(read, 300));
    cB.tap();
    cB.sent.length = 0;
    const put = await S2.W.cardWrite(cB, { pin: '4321' }).then((x) => x, (e) => ({ error: (e && e.card) || (e && e.message) }));
    off();
    ok(asked === 'keys-needed' && made === 'keys-needed' && (await bal(S2)) === had && sentLike(cB, 'b030').length === 0 && cB.balance() === 300,
       '18  then a PIN tap whose keys a reader changed: nothing is asked, made or written, and the card’s word is not taken',
       JSON.stringify({ asked, made, put: put.error || put.sats, loads: sentLike(cB, 'b030').length }));
    ok(!rkOf(S2, cB).some((x) => x === Q), '18  nothing is ever locked to the reader’s refund key');
    // while c is not trusted the holder reads pieces by what the card says: a reader that changes it is heard, for reading only
    off = reader(cB, '22', (d, apdu) => (/^b02203/.test(apdu) ? d.slice(0, 8) + keysUnder(cB, EVIL_C, DH).t + Q : d));
    cB.tap();
    // (read as a till reads it, with no grant: a payment to this phone)
    await S2.W.cardPay(cB, { pin: '4321', sats: 100 }).catch(() => null);
    off();
    ok(cB.balance() === 300, '18  a payment read by the reader’s keys takes nothing off', String(cB.balance()));
    /* 19 (the same card): a clean read with the grant holds c to the card again, and the next top-up is locked to c's keys alone */
    cB.tap();
    await S2.W.cardLook(cB, { mine: true });
    const lock = S2.W.cardKeysToLock(cB.key, DB, RB);
    ok(!!lock && lock.key === cB.groupKeys(DB).P && lock.refund === cB.groupKeys(DB).R, '19  a clean read with the grant: c is trusted again, and a top-up is locked to the card’s keys', JSON.stringify(lock && lock.refund.slice(0, 12)));
    const readBy = S2.W.cardKeysOf(cB.key, DH, RB);
    ok(!!readBy && readBy.refund === cB.groupKeys(DH).R && readBy.key === cB.groupKeys(DH).P, '19  and what the reader said is let go: the pieces are read by c’s keys again', JSON.stringify(readBy && readBy.refund.slice(0, 12)));
    const before = await bal(S2);
    const added = await S2.W.cardAdd((cB.tap(), cB), { sats: 200, pin: '4321' }).then((x) => x.sats, (e) => (e && e.card) || e.message);
    // (each piece's refund key is the card's for that piece's own date: the date a load takes is the clock's second when it is made)
    const filedRk = rkOf(S2, cB);
    ok(added === 200 && cB.balance() === 500 && slotsOf(cB).every((x, i) => !filedRk[i] || filedRk[i] === cB.groupKeys(x.date).R) && before - (await bal(S2)) === 200,
       '19  and 200 go on, every piece under the card’s refund key for the date', JSON.stringify({ added, bal: cB.balance() }));
    // a trusted c, then a PIN tap whose keys differ: stopped, and what was learnt before is let go (nothing of the reader's stays learnt)
    off = reader(cB, '1d', (d, apdu) => (apdu.slice(10, 18) === '00000000' ? d : d.slice(0, 130) + Q));
    cB.tap();
    const r2 = await why(S2.W.cardAdd(cB, { sats: 100, pin: '4321' }));
    off();
    ok(r2 === 'keys-changed' && S2.W.cardKeysToLock(cB.key, DB, RB) === null && (S2.W.cardKeysOf(cB.key, DB, RB) || {}).refund !== Q,
       '19  keys that differ at a later write stop it, and the secret is not trusted again until a read with the grant', r2);
    // and a write in a tap with the PIN and no grant (the card's answer to it lost) writes nothing while c is not trusted
    {
      const send = cB.send.bind(cB);
      cB.send = async (apdu) => (/^b045/.test(apdu) ? '6a91' : send(apdu));
      cB.tap();
      const had2 = cB.balance();
      const w2 = await S2.W.cardWrite(cB, { pin: '4321' }).then((x) => x, (e) => ({ error: (e && e.card) || e.message }));
      cB.send = send;
      ok(cB.balance() === had2 && S2.W.cardOwed().filter((x) => x.card === cB.key).length === 1 && (w2.why === 'keys-needed' || w2.error === 'keys-needed'),
         '19  a write with the PIN and no grant while c is not trusted: nothing is written, and the money stays owed', JSON.stringify({ why: w2.why || w2.error, bal: cB.balance() - had2 }));
    }
    cB.tap();
    await S2.W.cardLook(cB, { mine: true });
    const lock3 = S2.W.cardKeysToLock(cB.key, DB, RB);
    ok(!!lock3 && lock3.refund === cB.groupKeys(DB).R, '19  and that read trusts it again, with nothing of the reader’s kept', JSON.stringify(lock3 && lock3.refund.slice(0, 12)));
  }

  /* ---- 20: a phone with no c: keys a payment's BEGIN said are never what a later load is locked to --------------------------- */
  {
    const L = await funded({ feePpk: 0, sharedMint: K.mint, words: OTHER_WORDS }, 3000);
    const cc = newCard(K);
    await K.W.cardSetUp(cc, { pin: '2468', recoverable: true });
    cc.tap();
    let read = await L.W.cardLook(cc);
    await L.W.cardKeysAsk(cc, read, '2468');
    await L.W.cardPrepare(read, 600);
    cc.tap();
    await L.W.cardWrite(cc, { pin: '2468' });
    const Dc = slotsOf(cc)[0].date;
    const evil = keysUnder(cc, EVIL_C, Dc);
    const off = reader(cc, '22', (d, apdu) => (/^b02202/.test(apdu) ? d.slice(0, 8) + evil.t + Q : d));
    cc.tap();
    cc.sent.length = 0;
    const p = await L.W.cardPay(cc, { sats: 100, pin: '2468' }).then((x) => 'paid ' + x.sats, (e) => (e && e.card) || e.message);
    off();
    ok(p !== 'paid 100' && sentLike(cc, 'b024').length === 0 && cc.balance() === 600, '20  a payment whose BEGIN a reader changed is refused, nothing signed', p);
    const lock = L.W.cardKeysToLock(cc.key, Dc, cc.state.record.refund);
    ok(!(lock && (lock.refund === Q || lock.key === evil.P)), '20  and teaches nothing: no load is locked to what it said', JSON.stringify(lock && lock.refund.slice(0, 12)));
    // a clean load from L asks GROUP_KEYS under the PIN in its own tap, every time, and its pieces are the card's
    cc.tap();
    read = await L.W.cardLook(cc);
    cc.sent.length = 0;
    await L.W.cardKeysAsk(cc, read, '2468');
    const asked = sentLike(cc, 'b01d').length;
    const made = await L.W.cardPrepare(read, 200).then((x) => x.sats, (e) => (e && e.card) || e.message);
    cc.tap();
    await L.W.cardWrite(cc, { pin: '2468' }).catch(() => null);
    ok(asked === 1 && made === 200 && cc.balance() === 800 && L.W.cardOwed().filter((r) => r.card === cc.key).length === 0,
       '20  a later load asks the card for its keys in its own tap, and goes on whole', JSON.stringify({ asked, made, bal: cc.balance() }));
    // and the payment learns nothing from its own BEGIN, refused or not: a clean payment, then the keys to lock are still GROUP_KEYS's
    const evil2 = keysUnder(cc, EVIL_C, Dc);
    ok(!!L.W.cardKeysToLock(cc.key, Dc, cc.state.record.refund) && L.W.cardKeysToLock(cc.key, Dc, cc.state.record.refund).key !== evil2.P,
       '20  what the phone locks to is the card’s word under its PIN');
  }

  /* ---- 20b: a phone with no c that only ever heard a date's keys from a BEGIN (a till's read) locks nothing to them -------------- */
  {
    // (set up and loaded by the first holder: pages launched again on K's words, above, have used its counters since)
    const cd = newCard(H);
    await H.W.cardSetUp(cd, { pin: '1357', recoverable: true });
    await H.W.cardAdd((cd.tap(), cd), { sats: 1024, pin: '1357' });
    const Dd = slotsOf(cd)[0].date;
    const evil = keysUnder(cd, EVIL_C, Dd);
    // a till that knows nothing of the card; a reader changes the BEGIN that only asks for the keys (P1 = 3)
    const L2 = await funded({ feePpk: 0, sharedMint: K.mint, words: 'jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge' }, 0);
    const off = reader(cd, '22', (d, apdu) => (/^b02203/.test(apdu) ? d.slice(0, 8) + evil.t + Q : d));
    cd.tap();
    await L2.W.cardPay(cd, { sats: 100, pin: '1357' }).catch(() => null);
    off();
    ok(L2.W.cardKeysToLock(cd.key, Dd, cd.state.record.refund) === null, '20b keys a BEGIN said to a phone with no c (a till’s read) are never what it locks a load to');
  }

  /* ---- 21: the keychain refuses to give c: fail closed, and asked once a session ----------------------------------------- */
  {
    const ce = newCard(K);
    await K.W.cardSetUp(ce, { pin: '1357', recoverable: true });
    const S = await relaunch(K);
    let reads = 0;
    S.phone.hooks.refuse = (m) => { if (m.action === 'cardSecretRead') { reads += 1; return 'errSecInteractionNotAllowed'; } return ''; };
    const off = reader(ce, '1d', (d, apdu) => (apdu.slice(10, 18) !== '00000000' ? d.slice(0, 130) + Q : d));
    ce.tap();
    const read = await S.W.cardLook(ce);
    const asked = await why(S.W.cardKeysAsk(ce, read, '1357'));
    const had = await bal(S);
    const made = await why(S.W.cardPrepare(read, 300));
    ce.tap();
    ce.sent.length = 0;
    await S.W.cardWrite(ce, { pin: '1357' }).catch(() => null);
    off();
    ok(asked === 'keys-needed' && made === 'keys-needed' && (await bal(S)) === had && ce.balance() === 0 && sentLike(ce, 'b030').length === 0,
       '21  a holder whose keychain will not give c locks nothing and writes nothing, and takes no keys from the card', JSON.stringify({ asked, made }));
    ok(reads === 1, '21  the keychain is asked once in the session, not at every tap', String(reads));
    // a keychain that never answers: one wait of the session, and the next taps are not held by it
    const S3 = await relaunch(K);
    const answer = S3.phone.answer.bind(S3.phone);
    S3.phone.answer = (w, m) => (m.action === 'cardSecretRead' ? new Promise(() => {}) : answer(w, m));
    ce.tap(); await S3.W.cardLook(ce);
    ce.tap(); const t2 = Date.now(); await S3.W.cardLook(ce);
    const second = Date.now() - t2;
    ok(second < 2500, '21  a keychain that does not answer holds one tap of the session, not every one', second + ' ms');
  }

  /* ---- M10 (outside review of Build 31): option B's PIN tap refuses a locked card and a blocked one before VERIFY_PIN ------------
   * (SEND > FOXY CARD with the PIN typed before the tap, on a phone that does not hold the card: `cardKeysAsk`, and the app's
   * `fcSendPinOk`.) At 68b3f450 the PIN went to the card first, and only `cardPrepare` refused it after. */
  {
    const HM = await funded({}, 3000);
    const RM = await funded({ sharedMint: HM.mint, words: OTHER_WORDS }, 3000);
    for (const how of ['locked', 'blocked']) {
      const A = newCard(HM, undefined, { version: '3.3' });
      await HM.W.cardSetUp(A, { pin: '1234', recoverable: true, anyCard: true });
      if (how === 'locked') A.state.locked = true; else { A.state.pinState = 2; A.state.tries = 0; }
      A.tap(); A.sent.length = 0;
      const c = await RM.W.cardLook(A, { short: true });
      const before = A.sent.filter((a) => a.slice(0, 4) === 'b040').length;
      const r = await why(RM.W.cardKeysAsk(A, c, '1234', { only: c.key, unit: 'sat' }));
      const sent = A.sent.filter((a) => a.slice(0, 4) === 'b040').length - before;
      ok(sent === 0 && r === how, 'M10 a ' + how + ' card read for SEND > FOXY CARD is refused before its PIN is sent (VERIFY_PIN sent ' + sent + ')', r);
    }
    // a card before 1.23 (no `units`), sent the other unit than its record's: refused before VERIFY too
    const B = newCard(HM, undefined, { version: '3.3' });
    await HM.W.cardSetUp(B, { pin: '1234', recoverable: true, anyCard: true });
    B.tap(); B.sent.length = 0;
    const cb = await RM.W.cardLook(B, { short: true });
    const old = Object.assign({}, cb, { info: Object.assign({}, cb.info, { units: false }), record: Object.assign({}, cb.record, { unit: 'usd' }) });
    const ru = await why(RM.W.cardKeysAsk(B, old, '1234', { only: cb.key, unit: 'sat' }));
    ok(ru === 'wrong-unit' && B.sent.filter((a) => a.slice(0, 4) === 'b040').length === 0, 'M10 a card before 1.23 sent the other unit is refused before its PIN is sent', ru);
    // and the app's own check (26f-flashcard.js `fcSendPinOk`), lifted
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26f-flashcard.js'), 'utf8');
    const at = src.indexOf('  fcSendPinOk(');
    const body = src.slice(at, src.indexOf('\n  }\n', at) + 4);
    const C = new Function('return class { ' + body + ' }')();
    const app = new C();
    const Wst = { mintUrl: 'https://m.test', cardHold: () => '' };
    app.fcW = () => Wst; app.fcMintKey = (u) => u;
    const base = { proved: true, info: { setUp: true, pinSet: true, units: true }, record: { mint: 'https://m.test', unit: 'sat' } };
    const said = (patch, unit, alt) => app.fcSendPinOk(Object.assign({}, base, patch), unit, alt);
    ok(said({}) === '' && said({ info: Object.assign({}, base.info, { locked: true }) }) === 'locked'
      && said({ info: Object.assign({}, base.info, { pin: 'blocked' }) }) === 'blocked'
      && said({ info: Object.assign({}, base.info, { units: false }), record: { mint: 'https://m.test', unit: 'usd' } }, 'sat') === 'unit'
      && said({ info: Object.assign({}, base.info, { units: false }) }, 'usd', true) === ''
      && said({ record: { mint: 'https://m.test', unit: 'usd' } }, 'sat') === '',
      'M10 fcSendPinOk: locked, blocked and (before 1.23) the other unit fail before the PIN is sent; a 1.23+ card decides its unit itself');
  }

  console.log(failed ? failed + ' flashcard-keys check(s) failed' : 'all flashcard-keys checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
