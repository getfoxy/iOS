'use strict';
/* flashcard-own-loads.js — "trust own loads, refuse proofless" (the keeper's choice of 2026-11-19, review R1 and R2 of b19/cardapp).
 *
 *     node tests/flashcard-own-loads.js
 *
 * A piece on a card with no mint's proof is named in a payment only where it is exactly one this phone put on that card from its own
 * swap (`foxy.flashcard.loaded`: card, keyset, amount, C and nonce), a record kept in the wallet's store and so across a relaunch. Any
 * other phone, or a piece not on that record, is never named. No card that says it has no room for proofs is loaded again, and no card
 * is loaded at a mint that gives no proof. On its owner's own phone, with the PIN, WITHDRAW ALL and RESET can let go of pieces that
 * can't be checked and are on no record, once the owner has said yes with the amount shown; "Try a smaller amount" is never said for
 * all of a card.
 */
const crypto = require('crypto');
const { funded, page, newCard, settle, binaryLoad, wordFirst, OTHER_WORDS, PHONE_WORDS } = require('./flashcard-kit');
const { nativePhone } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const SELECT = '00a404000bf04341534855434152440100';
const hx = (n) => ('0' + n.toString(16)).slice(-2);
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
const placed = (card) => card.state.slots.filter((x) => x.status === 1).length;
const res = (p) => p.then((r) => r, (e) => e);
const quiet = (c) => { c.window.console.log = () => {}; c.window.console.warn = () => {}; };

// a card with no room for proofs, set up and loaded with 1,000 by this phone
async function noRoomCard() {
  const H = await funded({}, 20000);
  quiet(H);
  const card = newCard(H, undefined, { proofRoom: false });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 1000);
  card.tap();
  await H.W.cardWrite(card, { pin: '1234' });
  return { H, card };
}

// a card with 2,000 on it and a made-up 1-sat piece with no proof, put on by a reader that was given the PIN
async function forgedCard() {
  const H = await funded({}, 60000);
  quiet(H);
  const card = newCard(H, undefined, {});
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 2000);
  card.tap();
  await H.W.cardWrite(card, { pin: '1234' });
  card.tap();
  await card.send(SELECT);
  await card.send('b0400000' + '04' + '31323334');
  const first = card.state.slots.filter((x) => x.status !== 0)[0].data;
  const C = Buffer.from(H.window.CashuTS.getPubKeyFromPrivKey(H.window.Uint8Array.from(crypto.randomBytes(32)))).toString('hex');
  const said = await card.send('b0300002' + hx(81) + first.substr(0, 16) + u32(1) + crypto.randomBytes(32).toString('hex') + C + first.substr(154, 8) + '01');
  return { H, card, said };
}

(async () => {
  /* ---- R1: a card with no room for proofs, loaded by this phone ------------------------------------------------------------------ */
  {
    const { H, card } = await noRoomCard();
    const rec = JSON.parse(H.storage.getItem('foxy.flashcard.loaded') || '{}')[card.key];
    ok(placed(card) > 0 && !!rec && Object.keys(rec.pieces).length === placed(card),
       'R1  every piece this phone put on the card is on its record (keyset, amount, C by nonce)', JSON.stringify({ onCard: placed(card), recorded: rec ? Object.keys(rec.pieces).length : 0 }));
    // another phone, with the PIN: no record of these pieces, so none is named
    const T = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    quiet(T);
    card.tap();
    const till = await res(T.W.cardPay(card, { sats: 100, pin: '1234' }));
    ok(till.card === 'unproved' && card.state.slots.every((x) => x.status !== 2), 'R1  a till with no record of them names none of them: refused, nothing signed', String(till.card));
    // this phone, launched again from what it stored: pays from them
    const snapshot = (ctx) => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); o[k] = ctx.storage.getItem(k); } return o; };
    // (the phone launched again: its native side as it keeps it, the counters, lock keys and cards' secrets, and the page's store)
    const phone = nativePhone({ words: PHONE_WORDS });
    for (const [k, v] of H.phone.counters) phone.counters.set(k, new Map(v));
    for (const [k, v] of H.phone.locks) phone.locks.set(k, v);
    if (H.phone.cardSecrets && phone.cardSecrets) for (const [k, v] of H.phone.cardSecrets) phone.cardSecrets.set(k, v);
    const P = page({ storage: snapshot(H), phone, sharedMint: H.mint });
    quiet(P);
    await P.W.connect('https://m.test', null, null, { remember: true });
    await P.W.primeLocks();
    card.tap();
    const paid = await res(P.W.cardPay(card, { sats: 100, pin: '1234' }));
    ok(paid.sats === 100, 'R1  the phone that loaded it, launched again, pays from them: its record is kept', JSON.stringify({ paid: paid.sats, refused: paid.card, msg: String(paid.message || paid) }));
    card.tap();
    const all = await res(P.W.cardWithdraw(card, { pin: '1234' }));
    ok(all.amount === 900 && placed(card) === 0, 'R1  and WITHDRAW ALL takes the rest off', JSON.stringify({ amount: all.amount, refused: typeof all.card === 'string' ? all.card : '', left: placed(card) }));
    card.tap();
    const reset = await res(P.W.cardReset(card, { pin: '1234' }));
    ok(reset.reset === true, 'R1  and RESET goes ahead', String(reset.card || reset.reset));
    await settle();
  }
  {
    const { H, card } = await noRoomCard();
    // (the mint's word on its pieces first, with no card held: M3)
    await wordFirst(H.W, card);
    card.tap();
    const r = await res(H.W.cardEmptyAndReset(card, { pin: '1234' }));
    ok(r.reset === true && r.withdrew === 1000, 'R1  EMPTY+RESET of such a card on the phone that loaded it', JSON.stringify({ reset: r.reset, withdrew: r.withdrew, refused: r.card }));
    await settle();
  }
  {
    const { H, card } = await noRoomCard();
    const before = await H.W.balanceSats();
    card.tap();
    const again = await res(H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 500));
    ok(again.card === 'no-proof-room' && again.message === 'This card has no room left to keep the mint’s proofs, so it can’t take more money.'
       && (await H.W.balanceSats()) === before && H.W.cardOwed().length === 0,
       'R1  a card that said it has no room for proofs is loaded no more: refused before any money moves', String(again.card));
    await settle();
  }
  /* ---- R1: a mint that gives no proof: no card is loaded there ------------------------------------------------------------------ */
  {
    const H = await funded({ dleq: false }, 20000);
    quiet(H);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    const before = await H.W.balanceSats();
    card.tap();
    const r = await res(H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 1000));
    ok(r.card === 'mint-no-proofs' && /doesn’t send the proof a card needs to check its money, so this card can’t be loaded there\.$/.test(r.message)
       && (await H.W.balanceSats()) === before && H.W.cardOwed().length === 0,
       'R1  at a mint that gives no proof the card is not loaded: refused before any money moves', r.message);
    await settle();
  }
  /* ---- R2: a made-up piece with no proof, on no record ---------------------------------------------------------------------------- */
  {
    const { H, card, said } = await forgedCard();
    card.tap();
    const asked = await res(H.W.cardWithdraw(card, { pin: '1234' }));
    ok(/9000$/.test(said) && asked.card === 'unchecked-drop' && asked.amount === 1 && asked.key === card.key
       && asked.message === 'This card holds 1 sat this phone can\u2019t check. It may be from an older load or another phone. Remove it so the card can be emptied? If it\u2019s real, RESTORE LOST CARD in the menu brings it back after its date.' && /^[0-9a-f]{64}$/.test(asked.set)
       && card.state.slots.every((x) => x.status !== 2),
       'R2  WITHDRAW ALL on the owner’s phone asks first, with the amount: nothing signed', asked.message);
    card.tap();
    const other = await res(H.W.cardWithdraw(card, { pin: '1234', dropUnchecked: { key: '02' + '11'.repeat(32), set: asked.set } }));
    ok(other.card === 'unchecked-drop', 'R2  a yes for another card is no yes for this one', String(other.card));
    card.tap();
    const bare = await res(H.W.cardWithdraw(card, { pin: '1234', dropUnchecked: card.key }));
    ok(bare.card === 'unchecked-drop', 'R2  a yes that names no set of pieces is no yes', String(bare.card));
    card.tap();
    const wrongSet = await res(H.W.cardWithdraw(card, { pin: '1234', dropUnchecked: { key: card.key, set: 'ab'.repeat(32) } }));
    ok(wrongSet.card === 'unchecked-drop' && card.state.slots.every((x) => x.status !== 2),
       'R2  a yes for another set of pieces than the card holds now (more were put on since it was asked) is no yes: nothing signed', String(wrongSet.card));
    card.tap();
    const yes = await res(H.W.cardWithdraw(card, { pin: '1234', dropUnchecked: { key: card.key, set: asked.set } }));
    ok(yes.amount === 2000 && yes.spentOff === 1 && placed(card) === 0, 'R2  with the yes, the money comes off and the made-up piece is let go', JSON.stringify({ amount: yes.amount, spentOff: yes.spentOff, left: placed(card) }));
    card.tap();
    const reset = await res(H.W.cardReset(card, { pin: '1234' }));
    ok(reset.reset === true, 'R2  and RESET goes ahead', String(reset.card || reset.reset));
    await settle();
  }
  {
    const { H, card } = await forgedCard();
    await wordFirst(H.W, card);
    card.tap();
    const q = await res(H.W.cardEmptyAndReset(card, { pin: '1234' }));
    card.tap();
    const r = await res(H.W.cardEmptyAndReset(card, { pin: '1234', dropUnchecked: { key: card.key, set: q.set } }));
    ok(r.reset === true && r.withdrew === 2000 && placed(card) === 0, 'R2  EMPTY+RESET with the yes, in one go', JSON.stringify({ reset: r.reset, withdrew: r.withdrew, refused: r.card }));
    await settle();
  }
  {
    // a till taking all of it (not the owner's phone): never "Try a smaller amount", and nothing let go
    const { H, card } = await forgedCard();
    const T = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    quiet(T);
    card.tap();
    const r = await res(T.W.cardPay(card, { all: true, pin: '1234' }));
    ok(r.card === 'unproved' && !/smaller/.test(String(r.message)) && card.state.slots.every((x) => x.status !== 2),
       'R2  all of a card, anywhere but its owner’s phone: refused, never "Try a smaller amount", nothing signed', r.message);
    await settle();
  }

  /* ---- review round 2, R3: the record holds the piece's date, which is part of the secret the mint signed --------------------------
   * A relay in one of the owner's own top-up taps strips a piece's proof, moves its date to another load's and says "proof kept": the
   * record (written with the date the piece was made with) does not match it, so it is never named beside the real ones. */
  {
    const H = await funded({}, 20000);
    quiet(H);
    const card = newCard(H, undefined, {});
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 1000);
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' });
    const D1 = parseInt(card.state.slots.find((x) => x.status === 1).data.substr(154, 8), 16);
    H.storage.setItem('foxy.flashcard.dates', '{}');
    await new Promise((r) => setTimeout(r, 1500));
    card.tap();
    await H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 1000);
    const send0 = card.send.bind(card);
    let done = false, nonce = '', moved = 0;
    card.send = async (apdu) => {
      const a = String(apdu).toLowerCase();
      if (done || !/^b03001/.test(a)) return send0(apdu);
      done = true;
      const lc = parseInt(a.substr(8, 2), 16);
      const data = a.substr(10, lc * 2);
      const p2 = parseInt(a.substr(6, 2), 16);
      const shift = (p2 & 1) ? 2 : 0;
      let piece = data.substr(shift, 162);
      // (3.0, D212's 04 form: C came whole; the stand-in sends the 33-byte form, which the card stores the same)
      if (p2 & 8) {
        const w = data.substr(shift + 88, 130);
        piece = data.substr(shift, 88) + ((parseInt(w.substr(128, 2), 16) & 1) ? '03' : '02') + w.substr(2, 64) + data.substr(shift + 218, 8);
      }
      nonce = piece.substr(24, 64);
      moved = parseInt(piece.substr(154, 8), 16);
      piece = piece.substr(0, 154) + ('00000000' + D1.toString(16)).slice(-8);
      const body = data.substr(0, shift) + piece;
      const r = await send0('b03000' + ('0' + (p2 & 0xf7).toString(16)).slice(-2) + ('0' + (body.length / 2).toString(16)).slice(-2) + body + '01');
      return /9000$/.test(r) ? r.slice(0, -4) + '01' + '9000' : r;
    };
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' });
    card.send = send0;
    const rec = (JSON.parse(H.storage.getItem('foxy.flashcard.loaded') || '{}')[card.key] || { pieces: {} }).pieces[nonce];
    const at = card.state.slots.findIndex((x) => x.status === 1 && x.data.substr(24, 64) === nonce);
    const real = card.state.slots.map((x, i) => (x.status === 1 && i !== at ? i : -1)).filter((i) => i >= 0);
    card.tap();
    const r = await res(H.W.cardWithdraw(card, { pin: '1234' }));
    ok(moved !== D1 && !!rec && rec.date === moved && at >= 0 && r.card === 'unchecked-drop' && real.every((i) => card.state.slots[i].status === 1),
       'R3  a piece whose date a relay moved does not match this phone’s record (which holds its date): not named, nothing signed, the owner is asked',
       JSON.stringify({ recorded: rec && rec.date, onCard: D1, refused: r.card }));
    /* R8 (review round 3): an owner's read of the card does not rewrite what the write filed for that piece; after REMOVE the take-back
     * after its date (RESTORE LOST CARD) is built from the date the mint signed, and brings it back */
    card.tap();
    await H.W.cardLook(card, { mine: true });
    const fileOf = () => ((JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}')[card.key] || {}).pieces || {})[nonce] || {};
    const afterRead = fileOf().date;
    card.tap();
    const gone = await res(H.W.cardWithdraw(card, { pin: '1234', dropUnchecked: { key: card.key, set: r.set } }));
    const filed = fileOf();
    const real0 = H.window.Date.now.bind(H.window.Date);
    H.window.Date.now = () => real0() + 31 * 86400 * 1000;
    const back = await res(H.W.cardTakeBack(card.key));
    H.window.Date.now = real0;
    const spentNow = H.mint.spentSecrets.some((x) => x.indexOf(nonce) >= 0);
    ok(afterRead === moved && gone.amount > 0 && filed.date === moved && !!filed.gone && back && back.sats >= 512 && spentNow,
       'R8  the owner’s read keeps the date the write filed; after REMOVE, RESTORE LOST CARD takes the moved piece back by its real date',
       JSON.stringify({ afterRead, moved, filed: filed.date, back: back && (back.sats || back.card), spentNow }));
    await settle();
  }
  /* ---- review round 2, R4: the card's own change goes on this phone's record ------------------------------------------------------- */
  {
    const H = await funded({}, 20000);
    quiet(H);
    const card = newCard(H, undefined, { proofRoom: false });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    await binaryLoad(H, card, 1000, { pin: '1234' });
    const rec = () => Object.keys(((JSON.parse(H.storage.getItem('foxy.flashcard.loaded') || '{}')[card.key]) || {}).pieces || {});
    let changed = 0;
    for (const amt of [1, 3, 5]) {
      card.tap();
      const p = await res(H.W.cardPay(card, { sats: amt, pin: '1234' }));
      card.tap();
      await res(H.W.cardWrite(card, { change: true }));
      if (p && p.change && (p.change.amount || p.change.sats)) changed += 1;
    }
    const onCard = card.state.slots.filter((x) => x.status === 1).map((x) => x.data.substr(24, 64));
    const notRec = onCard.filter((n) => !rec().includes(n));
    card.tap();
    const all = await res(H.W.cardWithdraw(card, { pin: '1234' }));
    ok(changed > 0 && notRec.length === 0 && all.amount === 1000 - 9 && card.state.slots.every((x) => x.status !== 1),
       'R4  the change the card made for itself is on the record: on a card with no room for proofs WITHDRAW ALL takes it all, nothing asked',
       JSON.stringify({ changed, notRecorded: notRec.length, amount: all.amount, refused: typeof all.card === 'string' ? all.card : '' }));
    await settle();
  }
  /* ---- review round 2, R5: one load's answer byte flipped by a relay does not mark the card as having no room ------------------------ */
  {
    const H = await funded({}, 20000);
    quiet(H);
    const card = newCard(H, undefined, {});
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 500);
    const send0 = card.send.bind(card);
    let done = false;
    card.send = async (apdu) => {
      const r = await send0(apdu);
      if (done || !/^b03001/i.test(String(apdu)) || !/^[0-9a-f]{2}019000$/i.test(r)) return r;
      done = true;
      return r.slice(0, 2) + '00' + '9000';
    };
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' });
    card.send = send0;
    card.tap();
    const later = await res(H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 300));
    ok(done && !H.storage.getItem('foxy.flashcard.noroom') && !(later && later.card),
       'R5  a relay that flips one load’s answer to "no room" is asked again (GET_DLEQ on that place) and not believed: later top-ups go on',
       JSON.stringify({ note: H.storage.getItem('foxy.flashcard.noroom'), later: later && later.card }));
    await settle();
  }
  /* ---- review round 2, R7: a card this phone owns is never let go of its record for want of room -------------------------------------- */
  {
    const H = await funded({}, 20000);
    quiet(H);
    const card = newCard(H, undefined, {});
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 300);
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' });
    // 70 other phones' cards on the record, all written after it (a till's customers)
    const all = JSON.parse(H.storage.getItem('foxy.flashcard.loaded') || '{}');
    const now = Date.now();
    for (let k = 0; k < 70; k++) all['02' + ('0' + k.toString(16)).slice(-2).repeat(32)] = { at: now + k + 1, order: [], pieces: {} };
    H.storage.setItem('foxy.flashcard.loaded', JSON.stringify(all));
    // one more load to another card makes the record let go of some
    const other = newCard(H, undefined, {});
    await H.W.cardSetUp(other, { pin: '1234', recoverable: false });
    card.tap();
    other.tap();
    await H.W.cardPrepare(await H.W.cardLook(other, { short: true }), 100);
    other.tap();
    await res(H.W.cardWrite(other, { pin: '1234' }));
    const after = JSON.parse(H.storage.getItem('foxy.flashcard.loaded') || '{}');
    ok(!!after[card.key] && !!after[other.key] && Object.keys(after).length <= 64 + 1,
       'R7  the record lets go of other phones’ cards first, and keeps the card this phone owns', JSON.stringify({ own: !!after[card.key], cards: Object.keys(after).length }));
    await settle();
  }

  /* ---- R2 on the screen: MONEY THIS PHONE CAN'T CHECK asks, REMOVE is the yes for that card and that set alone, once ----------------- */
  {
    const { JSDOM } = require('jsdom');
    const { appOn } = require('./flashcard-ui-kit');
    const win = new JSDOM('<body><div id="dc-root"></div></body>', { url: 'https://foxy.test/' }).window;
    const app = appOn({ window: win, W: {} }, { screen: 'flashcard' });
    const KEY = '02' + 'ab'.repeat(32);
    app.state.fc = { key: KEY };
    let shown = null, again = 0;
    app.blockedCard = (id, spec) => { shown = { id, spec }; };
    const SET = 'cd'.repeat(32);
    app.fcFailed({ card: 'unchecked-drop', key: KEY, set: SET, amount: 1, message: 'This card holds 1 sat this phone can\u2019t check. It may be from an older load or another phone. Remove it so the card can be emptied? If it\u2019s real, RESTORE LOST CARD in the menu brings it back after its date.' },
                 { again: () => { again += 1; } });
    ok(!!shown && shown.spec.title === 'MONEY THIS PHONE CAN\u2019T CHECK' && shown.spec.retry === 'REMOVE' && shown.spec.shut.label === 'CANCEL' && /holds 1 sat/.test(shown.spec.reason),
       'R2  the owner is asked, with the amount: MONEY THIS PHONE CAN’T CHECK, REMOVE or CANCEL', shown && JSON.stringify({ title: shown.spec.title, retry: shown.spec.retry }));
    ok(app.fcDropOkFor() === undefined, 'R2  no yes before REMOVE');
    shown.spec.go();
    const got = app.fcDropOkFor();
    ok(again === 1 && got && got.key === KEY && got.set === SET && app.fcDropOkFor() === undefined, 'R2  REMOVE runs the same flow again with the yes for this card and the set it was shown, taken once', JSON.stringify(got));
    shown.spec.go();
    app.state.fc = { key: '03' + 'cd'.repeat(32) };
    ok(app.fcDropOkFor() === undefined, 'R2  and never for another card on show');
  }

  console.log('\n' + (failed ? failed + ' flashcard-own-loads check(s) failed' : 'all flashcard-own-loads checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
