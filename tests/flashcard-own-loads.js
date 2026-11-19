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
const { funded, page, newCard, settle, OTHER_WORDS, PHONE_WORDS } = require('./flashcard-kit');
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
       && asked.message === 'This card holds 1 sat that can’t be checked, so it can’t be spent. Remove it so the card can be emptied? This can’t be undone.'
       && card.state.slots.every((x) => x.status !== 2),
       'R2  WITHDRAW ALL on the owner’s phone asks first, with the amount: nothing signed', asked.message);
    card.tap();
    const other = await res(H.W.cardWithdraw(card, { pin: '1234', dropUnchecked: '02' + '11'.repeat(32) }));
    ok(other.card === 'unchecked-drop', 'R2  a yes for another card is no yes for this one', String(other.card));
    card.tap();
    const yes = await res(H.W.cardWithdraw(card, { pin: '1234', dropUnchecked: card.key }));
    ok(yes.amount === 2000 && yes.spentOff === 1 && placed(card) === 0, 'R2  with the yes, the money comes off and the made-up piece is let go', JSON.stringify({ amount: yes.amount, spentOff: yes.spentOff, left: placed(card) }));
    card.tap();
    const reset = await res(H.W.cardReset(card, { pin: '1234' }));
    ok(reset.reset === true, 'R2  and RESET goes ahead', String(reset.card || reset.reset));
    await settle();
  }
  {
    const { H, card } = await forgedCard();
    card.tap();
    const r = await res(H.W.cardEmptyAndReset(card, { pin: '1234', dropUnchecked: card.key }));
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

  /* ---- R2 on the screen: MONEY THAT CAN'T BE CHECKED asks, REMOVE is the yes for that card alone, once ----------------------------- */
  {
    const { JSDOM } = require('jsdom');
    const { appOn } = require('./flashcard-ui-kit');
    const win = new JSDOM('<body><div id="dc-root"></div></body>', { url: 'https://foxy.test/' }).window;
    const app = appOn({ window: win, W: {} }, { screen: 'flashcard' });
    const KEY = '02' + 'ab'.repeat(32);
    app.state.fc = { key: KEY };
    let shown = null, again = 0;
    app.blockedCard = (id, spec) => { shown = { id, spec }; };
    app.fcFailed({ card: 'unchecked-drop', key: KEY, amount: 1, message: 'This card holds 1 sat that can\u2019t be checked, so it can\u2019t be spent. Remove it so the card can be emptied? This can\u2019t be undone.' },
                 { again: () => { again += 1; } });
    ok(!!shown && shown.spec.title === 'MONEY THAT CAN\u2019T BE CHECKED' && shown.spec.retry === 'REMOVE' && shown.spec.shut.label === 'CANCEL' && /holds 1 sat/.test(shown.spec.reason),
       'R2  the owner is asked, with the amount: MONEY THAT CAN’T BE CHECKED, REMOVE or CANCEL', shown && JSON.stringify({ title: shown.spec.title, retry: shown.spec.retry }));
    ok(app.fcDropOkFor() === undefined, 'R2  no yes before REMOVE');
    shown.spec.go();
    ok(again === 1 && app.fcDropOkFor() === KEY && app.fcDropOkFor() === undefined, 'R2  REMOVE runs the same flow again with the yes for this card, taken once');
    shown.spec.go();
    app.state.fc = { key: '03' + 'cd'.repeat(32) };
    ok(app.fcDropOkFor() === undefined, 'R2  and never for another card on show');
  }

  console.log('\n' + (failed ? failed + ' flashcard-own-loads check(s) failed' : 'all flashcard-own-loads checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
