'use strict';
/* card-ext-b32.js — the outside review of Build 32 (card 3.3 wire), its findings H8, H9, M7, M8, L6 and L7 held to the fix, on the 3.3
 * stand-in (tests/flashcard-card.js, held to candidate 14 by tests/card-33-conformance.js).
 *
 *     node tests/card-ext-b32.js
 *
 *   H8  an owned, unlocked 3.3 card's change given up by its owner: the owner's grant (GET_NONCE, ALLOW_LOAD) before GET_CHANGE, so the
 *       card lists it and RESET_CARD P1 = 1 gives it up; with no grant to be had (another phone's card, a locked one) the list is hidden,
 *       and the give-up is refused with this phone's row of that change kept (never the "not listed" bookkeeping)
 *   H9  a 3.3 PIN payment by its price with an open claim of the card on the till: VERIFY_PIN once, P2 = 01, never P2 = 00 then 01; at a
 *       mint that sends no DLEQ the pay-only LOAD_PROOF answers are read as such, the change all on, nothing owed (was a 4,095-sat row)
 *   M7  a SELECT that answers another minor than GET_INFO (a relay making a 3.3 read as a 3.2): not a Foxy card, nothing more asked
 *   M8  a reset of a locked owned 3.3 card that says (GET_INFO) it is owed change it will not list: change-owed, no RESET_CARD
 *   L6  a 3.3 card read with its places hidden: its PIN change shaped to CARD_SHAPED_MOST (15), not to one place
 *   L7c a withdraw from a 3.3 card under its PIN: VERIFY_PIN once (the unit's view keeps the PIN given in the selection)
 *   L7d a till's ask over 0xffffffff: refused before anything is sent to the card */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : '  (' + detail + ')'));
  if (!good) failed += 1;
};
const rh = (n) => crypto.randomBytes(n).toString('hex');
const ins = (c) => c.sent.map((a) => String(a).slice(0, 4).toLowerCase());
const verifies = (c, from) => c.sent.slice(from || 0).filter((a) => /^b040/i.test(a)).map((a) => String(a).slice(6, 8));
const why = (p) => p.then(() => 'went through', (e) => (e && e.card) || String(e));

/* The hold-through suite's world (a holder and a till at one mint, the app's card screens on the till), taken from its head as it is. */
function holdKit() {
  const src = fs.readFileSync(path.join(__dirname, 'flashcard-hold-through.js'), 'utf8');
  const head = src.slice(0, src.indexOf('(async () => {')).replace("recoverable: false }", "recoverable: false, anyCard: true }")
    + '\nmodule.exports = { world, mintAfter, pay, done, owedTo, until, pad };';
  const m = { exports: {} };
  new Function('module', 'exports', 'require', '__dirname', head)(m, m.exports, require, __dirname);
  return m.exports;
}

(async () => {
  /* ---- H8 ------------------------------------------------------------------------------------------------------------------- */
  {
    const H = await funded({}, 3000);
    const A = newCard(H, undefined, { version: '3.3' });
    await H.W.cardSetUp(A, { pin: '1234', recoverable: true, anyCard: true });
    await binaryLoad(H, A, 200, { pin: '1234', only: A.key });
    const ks = (A.state.slots.find((x) => x.status === 1) || {}).data.substr(0, 16);
    const plant = (n) => {
      const B_ = '02' + rh(32);
      A.state.openings[n] = { state: 'pending', amount: 8, keyset: ks, date: 0, nonce: rh(32), r: rh(32), B: B_, K: '02' + rh(32) };
      return B_;
    };
    // a: the owner gives up a listed opening with no PIN: the grant, the list, the reset
    const B3 = plant(3);
    A.tap(); A.sent.length = 0;
    const a = await why(H.W.cardGiveUp(A, { number: 3, B_: B3, pin: '', only: A.key }));
    const cmds = ins(A);
    const getChange = cmds.indexOf('b019'), grant = cmds.indexOf('b045');
    ok(a === 'went through' && A.state.openings[3].state !== 'pending', 'H8: the owner gives up an opening of an unlocked 3.3 card', a + ' / ' + A.state.openings[3].state);
    ok(grant >= 0 && getChange > grant && cmds.indexOf('b051') > getChange, 'H8: ALLOW_LOAD before GET_CHANGE, RESET_CARD after it', cmds.join(' '));
    ok(verifies(A).length === 0, 'H8: no PIN sent to an owned unlocked card for it', verifies(A).join(','));
    // b: another phone (not the owner) with a row of that change: the list hidden, refused, its row kept, nothing sent to give it up
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const B5 = plant(5);
    const owed = JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]');
    owed.push({ id: 'ext-b32-row', card: A.key, blind: [{ B_: B5, amount: 8, id: ks }], sats: 8, unit: 'sat' });
    R.storage.setItem('foxy.flashcard.owed', JSON.stringify(owed));
    A.tap(); A.sent.length = 0;
    const b = await why(R.W.cardGiveUp(A, { number: 5, B_: B5, pin: '1234', only: A.key }));
    const left = JSON.parse(R.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r.id === 'ext-b32-row').length;
    ok(b === 'refused' && left === 1 && A.state.openings[5].state === 'pending', 'H8: a hidden list (no grant) is refused, this phone’s row kept, the card still owed it',
       b + ' / row ' + left + ' / ' + A.state.openings[5].state);
    ok(!ins(A).includes('b051'), 'H8: no RESET_CARD when the list is hidden', ins(A).join(' '));
    // c: the owner's phone with the same kind of row, the card locked and no PIN: no grant to be had, hidden, refused as locked, row kept
    const owedH = JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]');
    owedH.push({ id: 'ext-b32-row-h', card: A.key, blind: [{ B_: B5, amount: 8, id: ks }], sats: 8, unit: 'sat' });
    H.storage.setItem('foxy.flashcard.owed', JSON.stringify(owedH));
    A.state.locked = true;
    A.tap(); A.sent.length = 0;
    const c = await why(H.W.cardGiveUp(A, { number: 5, B_: B5, pin: '', only: A.key }));
    const leftH = JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r.id === 'ext-b32-row-h').length;
    ok(c === 'locked' && leftH === 1 && A.state.openings[5].state === 'pending' && !ins(A).includes('b051'),
       'H8: a locked owned card with no PIN: refused as locked, the owner’s row kept, nothing given up', c + ' / row ' + leftH + ' / ' + A.state.openings[5].state);
    // d: locked, with the PIN (to read, P2 = 00): listed, given up on the card, the row of it gone
    A.tap(); A.sent.length = 0;
    const d = await why(H.W.cardGiveUp(A, { number: 5, B_: B5, pin: '1234', only: A.key }));
    const leftD = JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r.id === 'ext-b32-row-h').length;
    ok(d === 'went through' && A.state.openings[5].state !== 'pending' && leftD === 0 && verifies(A).join(',') === '00',
       'H8: locked, with the PIN: listed and given up on the card, its row gone', d + ' / ' + A.state.openings[5].state + ' / row ' + leftD + ' / ' + verifies(A).join(','));
    A.state.locked = false;

    /* ---- M8: locked, owed change it will not list ------------------------------------------------------------------------ */
    const B7 = plant(7);
    void B7;
    A.state.locked = true;
    A.tap(); A.sent.length = 0;
    const m8 = await why(H.W.cardReset(A, { pin: '1234', only: A.key }));
    ok(m8 === 'change-owed' && !ins(A).includes('b051'), 'M8: a locked owned 3.3 owed change it hides: change-owed, no RESET_CARD', m8 + ' / ' + ins(A).join(' '));
    A.state.locked = false;
  }

  /* ---- M7 ------------------------------------------------------------------------------------------------------------------- */
  {
    const H = await funded({}, 3000);
    const A = newCard(H, undefined, { version: '3.3' });
    await H.W.cardSetUp(A, { pin: '1234', recoverable: true, anyCard: true });
    A.tap();
    const fine = await why(H.W.cardLook(A));
    const relay = Object.create(A);
    relay.send = async (apdu) => {
      const r = await A.send(apdu);
      return /^00a40400/i.test(String(apdu)) && /^0303/.test(r) ? '0302' + r.slice(4) : r;
    };
    A.tap(); A.sent.length = 0;
    const flipped = await why(H.W.cardLook(relay));
    ok(fine === 'went through', 'M7: the card as it is reads', fine);
    ok(flipped === 'not-a-card' && ins(A).filter((x) => x !== '00a4' && x !== 'b001').length === 0,
       'M7: a SELECT of 3.2 beside a GET_INFO of 3.3 is no Foxy card, nothing more asked', flipped + ' / ' + ins(A).join(' '));
  }

  /* ---- L7c, L7d ------------------------------------------------------------------------------------------------------------- */
  {
    const H = await funded({}, 3000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const A = newCard(H, undefined, { version: '3.3' });
    await H.W.cardSetUp(A, { pin: '1234', recoverable: true, anyCard: true });
    await binaryLoad(H, A, 500, { pin: '1234', only: A.key });
    A.tap(); A.sent.length = 0;
    const wd = await why(H.W.cardWithdraw(A, { pin: '1234', only: A.key, sats: 100 }));
    ok(wd === 'went through' && verifies(A).length === 1, 'L7c: a withdraw under the PIN sends VERIFY_PIN once', wd + ' / ' + verifies(A).length + ' / ' + ins(A).join(' '));
    ok(A.sent.length === 19, 'L7c: the withdraw’s commands, 19 (was 21: GET_NONCE and VERIFY_PIN again)', A.sent.length + ': ' + ins(A).join(' '));
    A.tap(); A.sent.length = 0;
    const big = await why(R.W.cardPay(A, { sats: 2 ** 32 + 5, pin: '1234', only: A.key }));
    ok(big === 'bad-amount' && A.sent.length === 0, 'L7d: 2^32 + 5 asked of a card: refused, nothing sent', big + ' / ' + ins(A).join(' '));
  }

  /* ---- H9: the PIN's purpose said as the card keeps it (review of b32/ext2-card, L-3) ---------------------------------------- */
  {
    const H = await funded({}, 3000);
    const A = newCard(H, undefined, { version: '3.3' });
    await H.W.cardSetUp(A, { pin: '1234', recoverable: false, anyCard: true });
    H.window.__foxyTestHooks = true;
    for (const [order, want] of [[[0, 1], { shown: false, paid: true, card: true }], [[1, 0], { shown: true, paid: false, card: false }]]) {
      A.tap(); A.sent.length = 0;
      const said = await H.W._cardPinPurposes(A, '1234', order).then((x) => x, (e) => ({ err: (e && e.card) || String(e) }));
      const last = Array.isArray(said) ? said[said.length - 1] : said;
      ok(Array.isArray(said) && last.shown === want.shown && last.paid === want.paid && A.state.payPin === want.card && verifies(A).join(',') === order.map((p) => '0' + p).join(','),
         'H9: P2 = ' + order.map((p) => '0' + p).join(' then ') + ' in one selection: the talk says ' + (want.paid ? 'pinPaid alone' : 'pinShown alone') + ', as the card keeps it',
         JSON.stringify(said) + ' / card payPin ' + A.state.payPin + ' / ' + verifies(A).join(','));
    }
    H.window.__foxyTestHooks = false;
  }

  /* ---- L-1: a by-price sale whose SIGN answer was lost, asked again with the PIN: one VERIFY_PIN, P2 = 01, eight commands ----- */
  {
    const H = await funded({ feePpk: 0 }, 80000);
    const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
    R.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
    for (const amt of [300, 4096]) {
      const c = newCard(H, undefined, { version: '3.3' });
      await H.W.cardSetUp(c, { pin: '1234', recoverable: false, anyCard: true });
      await binaryLoad(H, c, 4096, { pin: '1234', only: c.key });
      c.tap(); c.sent.length = 0;
      c.loseAnswerOf('24', 1);
      await R.W.cardPay(c, { sats: amt, pin: '1234', only: c.key }).then(() => null, () => null);
      c.tap(); c.sent.length = 0;
      const r2 = await R.W.cardPay(c, { sats: amt, pin: '1234', only: c.key }).then((x) => x, (e) => ({ refused: (e && e.card) || String(e) }));
      ok(!r2.refused && r2.amount === amt && verifies(c).join(',') === '01' && c.sent.length === 8,
         'L-1: ' + amt + ' asked again after a lost SIGN answer: paid, one VERIFY_PIN (P2 = 01), 8 commands',
         (r2.refused || r2.amount) + ' / ' + verifies(c).join(',') + ' / ' + c.sent.length + ': ' + ins(c).join(' '));
    }
  }

  /* ---- L6 ------------------------------------------------------------------------------------------------------------------- */
  {
    const H = await funded({}, 3000);
    const hidden = { key: '02' + 'ab'.repeat(32), info: { version: '3.3', placesHidden: true, slots: 128, empty: 0, spent: 0, unspent: 0, changeOwed: false }, openingsN: 0, record: { unit: 'sat' }, pieces: [] };
    const shown = { key: hidden.key, info: Object.assign({}, hidden.info, { placesHidden: false, empty: 2, spent: 0 }), openingsN: 0, record: { unit: 'sat' }, pieces: [] };
    ok(H.W._cardShapedMost(hidden, 1) === 15, 'L6: hidden places: shaped to 15', H.W._cardShapedMost(hidden, 1));
    ok(H.W._cardShapedMost(shown, 1) === 3, 'L6: places said (2 empty, 1 signed): shaped to 3', H.W._cardShapedMost(shown, 1));
    const cut = H.W._cardChangeCut(hidden, 100, 15);
    ok(cut.length > 1 && cut.reduce((a, b) => a + b, 0) === 100, 'L6: change of 100 on a hidden-places card cut in more than one piece', JSON.stringify(cut));
  }

  /* ---- H9 ------------------------------------------------------------------------------------------------------------------- */
  {
    const { world, mintAfter, pay, done, owedTo, until, pad } = holdKit();
    for (const dleq of [true, false]) {
      const w = await world();
      const c = newCard(w.H, undefined, { version: '3.3' });
      await w.H.W.cardSetUp(c, { pin: '1234', recoverable: false, anyCard: true });
      await binaryLoad(w.H, c, 4096, { pin: '1234' });
      c.tap();
      // an open claim of this card on the till (a payment whose SIGN answer was lost): one row of CARD_SWAPS
      const piece = c.state.slots.find((x) => x.status === 1);
      w.R.storage.setItem('foxy.flashcard.swaps', JSON.stringify([{ id: 'ext-b32-claim', at: Date.now() - 60000, digest: 'ab'.repeat(32), unit: 'sat',
        asked: { card: c.key, want: 5, proofs: [{ id: piece.data.substr(0, 16), amount: 1, secret: '["P2PK",{"nonce":"' + '11'.repeat(32) + '","data":"02' + '22'.repeat(32) + '"}]', C: '02' + '33'.repeat(32) }] } }]));
      w.H.mint.dleqIs(dleq);
      mintAfter(w, c, 40);
      pay(w, c, 1);
      await until('pad', () => !!pad(w.till));
      const at = c.sent.length;
      pad(w.till).type('1234');
      await done(w, () => c.balance() === 4095 || owedTo(w, c).length > 0 || w.R.ends.length > 1).catch(() => {});
      const ver = verifies(c, at);
      const loads = c.sent.slice(at).filter((a) => /^b030/i.test(a));
      const tag = dleq ? 'a mint with DLEQ' : 'a mint with no DLEQ';
      ok(ver.length === 1 && ver[0] === '01', 'H9 (' + tag + '): one VERIFY_PIN, P2 = 01', ver.join(','));
      ok(c.balance() === 4095 && owedTo(w, c).length === 0, 'H9 (' + tag + '): the change all on the card (4,095), nothing owed',
         c.balance() + ' / owed ' + owedTo(w, c).map((r) => r.sats).join(','));
      ok(loads.length > 0 && loads.every((a) => a.slice(4, 6) === (dleq ? '01' : '00')), 'H9 (' + tag + '): the change by LOAD_PROOF, the pay-only answers read as such', loads.map((a) => a.slice(0, 8)).join(' '));
      w.H.mint.dleqIs(true);
    }
  }

  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
