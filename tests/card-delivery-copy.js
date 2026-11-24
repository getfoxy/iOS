'use strict';
/* card-delivery-copy.js — a recovery copy of a send for pickup (kind `foxy-card-drop-copy`, read back after a restore of the owner's
 * words) is never believed on its secrets alone, and nothing rebuilt from one goes on a card before the mint's proof of it is held.
 *
 *     node tests/card-delivery-copy.js
 *
 * From the red-team round of 2026-11-20 (L1): whoever knows the card's keys for one date (a Drop Off ID holder, from their batch; a till
 * given GROUP_KEYS under the PIN) could post a "copy" of made-up pieces to the owner's recovery key in the week a restored phone reads its
 * copies back; the row came back as the owner's own send, and the owner's next tap with the PIN wrote its pieces to the card, with the
 * switch off too. Held here:
 *   1. switched off, as Foxy ships: such a copy is not read and nothing of it is kept (not even the card's file); the owner's tap writes
 *      none of it; a row an older build rebuilt from a copy is never written either; and a send a switched-on build left here is still
 *      written at the owner's tap, as promised (08j-card-delivery.js, `CARD_DELIVERY`);
 *   2. switched on: a row rebuilt from a copy is unchecked: shown nowhere, posted nowhere, written to no card; its check at the mint
 *      (the mint's proof, DLEQ, under the mint's own keys, and its word by NUT-07) puts a genuine one on the card at the next tap, and a
 *      made-up one is refused at its check and never reaches a card.
 */
const crypto = require('crypto');
const { funded, newCard, mineHeader, CHEAP } = require('./flashcard-kit');
const { nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const J = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
// a phone whose relays take every post and have nothing to hand back
const quiet = (words) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') return Promise.resolve(['3', null]);
    if (m.action === 'cardMailLook') return Promise.resolve(['1', null]);
    return answer(w, m);
  };
  return phone;
};
const OUT = 'foxy.card.deliveries';
const DELIVERY_KEYS = [OUT, 'foxy.card.dropoff', 'foxy.dropids', 'foxy.dropsent', 'foxy.card.dropoff.copy', 'foxy.card.dropoff.seek', 'foxy.flashcard.cards'];
const snapshot = (ctx) => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); o[k] = ctx.storage.getItem(k); } return o; };
const changed = (a, b) => Object.keys(Object.assign({}, a, b)).filter((k) => a[k] !== b[k]).sort();

(async () => {
  const tip = Math.floor(Date.now() / 1000) - 600;
  const H = await funded({ feePpk: 0, phone: quiet(PHONE_WORDS) }, 20000);
  H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(tip, CHEAP), at: Date.now(), height: 800001 }));
  H.window.__foxyTestHooks = true;
  H.W._cardProofMs = 0;
  H.W._cashuIdCopyMs = 1;
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  const CT = H.window.CashuTS;
  const rows = () => J(H.storage.getItem(OUT)) || [];
  const setRows = (l) => H.storage.setItem(OUT, JSON.stringify(l));
  const live = () => Object.keys(card.state.slots).filter((k) => card.state.slots[k] && card.state.slots[k].status === 1).map((k) => card.secretOf(Number(k)));
  const tapPin = async () => {
    card.tap();
    const was = card.balance();
    let why = '';
    try { await H.W.cardWrite(card, { pin: '1234' }); } catch (e) { why = e.card || e.message; }
    return { added: card.balance() - was, why };
  };

  /* A send made by a switched-on build (the pieces are real, the mint signed them, locked to the card's keys for its date), and the copy
   * of it this phone's recovery key would get, as `cdCopyAll` writes it. `drop` takes the row out of this phone's list again: the copy is
   * all a restored phone has of it. */
  const send = async (amount, drop) => {
    H.W._cardDelivery(true);
    const s = await H.W.cardDropSend(card.key, amount);
    const row = rows().filter((r) => r.id === s.id)[0];
    const file = J(H.storage.getItem('foxy.flashcard.cards'))[card.key];
    const copy = { v: 1, type: 'foxy-card-drop-copy', id: row.id, card: card.key, refundKey: file.refundKey, index: Number(file.refundIndex),
                   ownerC: Number(file.ownerC) || 1, mint: row.mint, unit: row.unit, amount: row.amount, D: row.D, at: row.at, token: row.token,
                   from: '', incoming: false, kept: false, checked: true, sid: '', stag: '' };
    if (drop) setRows(rows().filter((r) => r.id !== s.id));
    return { s, row, copy };
  };
  /* The red team's copy: the secrets of real pieces for the card and a date, with signatures the mint never made, under an id of its own. */
  const forge = (from) => {
    const info = H.W.tokenInfo(from.row.token);
    const fakeC = () => CT.pointFromHex(G).multiply(BigInt('0x' + crypto.randomBytes(31).toString('hex'))).toHex(true);
    const fake = info.proofs.map((p) => ({ id: p.id, amount: p.amount, secret: p.secret, C: fakeC() }));
    const token = CT.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: fake });
    return { fake, copy: Object.assign({}, from.copy, { id: crypto.randomBytes(16).toString('hex'), token }) };
  };

  /* ---- 1: switched off ------------------------------------------------------------------------------------------------------------ */
  // (the secrets a forger knows: a real send's, whose row this phone no longer has)
  const base = await send(512, true);
  const forged = forge(base);
  {
    H.W._cardDelivery(false);
    ok(H.W.cardDeliveryOn() === false, '1  the switch is off');
    const before = snapshot(H);
    const said = await H.W._cardDropCopy(forged.copy);
    ok(said === 'seen' && !H.W.cardDropRows().some((r) => r.id === forged.copy.id), '1  a made-up copy is not read: no row comes of it', String(said));
    const real = await H.W._cardDropCopy(base.copy);
    ok(real === 'seen' && !H.W.cardDropRows().some((r) => r.id === base.copy.id), '1  nor is a genuine one: copies of this kind are not read while it is off', String(real));
    // (nor the card's file a copy rebuilds where it is missing)
    const files = J(H.storage.getItem('foxy.flashcard.cards'));
    const gone = Object.assign({}, files);
    delete gone[card.key];
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(gone));
    const again = await H.W._cardDropCopy(forged.copy);
    ok(again === 'seen' && !(J(H.storage.getItem('foxy.flashcard.cards')) || {})[card.key], '1  and no card is put on file from one', String(again));
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(files));
    const wrote = changed(before, snapshot(H));
    ok(!wrote.some((k) => DELIVERY_KEYS.indexOf(k) >= 0), '1  nothing of it is kept', wrote.join(', '));
    const t = await tapPin();
    const onCard = forged.fake.filter((p) => live().indexOf(p.secret) >= 0).length;
    ok(onCard === 0 && t.added === 0, '1  the owner’s next tap with the PIN writes none of it', JSON.stringify({ onCard, added: t.added, why: t.why }));
  }
  {
    // a row an older build rebuilt from a made-up copy, already on file when this build comes: never written, switched off
    H.W._cardDelivery(true);
    const said = await H.W._cardDropCopy(forged.copy);
    const old = rows().map((r) => {
      if (r.id !== forged.copy.id) return r;
      const o = Object.assign({}, r);
      delete o.provenAt;
      return o;
    });
    setRows(old);
    H.W._cardDelivery(false);
    const t = await tapPin();
    const onCard = forged.fake.filter((p) => live().indexOf(p.secret) >= 0).length;
    ok(said === 'rebuilt' && onCard === 0 && t.added === 0, '1  a row an older build rebuilt from a copy is never written either', JSON.stringify({ said, onCard, added: t.added, why: t.why }));
    ok(H.W.cardDropSummary(card.key).waiting.sat === 0, '1  nor shown as waiting for the card', JSON.stringify(H.W.cardDropSummary(card.key).waiting));
    setRows(rows().filter((r) => r.id !== forged.copy.id));
  }
  {
    // what a switched-on build sent and left here still goes on at the owner's tap (08j-card-delivery.js, `CARD_DELIVERY`)
    const left = await send(256, false);
    H.W._cardDelivery(false);
    const t = await tapPin();
    const row = H.W.cardDropRows().filter((r) => r.id === left.s.id)[0] || {};
    ok(t.added === 256 && row.state === 'oncard', '1  a send a switched-on build left here still goes on at the owner’s tap with the PIN', JSON.stringify({ added: t.added, state: row.state, why: t.why }));
  }

  /* ---- 2: switched on ------------------------------------------------------------------------------------------------------------- */
  H.W._cardDelivery(true);
  {
    const said = await H.W._cardDropCopy(forged.copy);
    const row = H.W.cardDropRows().filter((r) => r.id === forged.copy.id)[0] || {};
    ok(said === 'rebuilt' && row.restored === true && !(Number(row.provenAt) > 0), '2  a copy comes back as a row not checked yet', JSON.stringify([said, row.state, row.provenAt]));
    ok(H.W.cardDropSummary(card.key).waiting.sat === 0, '2  which says nothing on the card’s screen while it is unchecked', JSON.stringify(H.W.cardDropSummary(card.key).waiting));
    const t = await tapPin();
    const onCard = forged.fake.filter((p) => live().indexOf(p.secret) >= 0).length;
    ok(onCard === 0 && t.added === 0, '2  the owner’s tap with the PIN writes nothing unchecked', JSON.stringify({ onCard, added: t.added, why: t.why }));
    await H.W._cardDropRecheck();
    const after = H.W.cardDropRows().filter((r) => r.id === forged.copy.id)[0] || {};
    ok(after.state === 'refused' && !(Number(after.provenAt) > 0), '2  its check finds the mint never signed it: refused', JSON.stringify({ state: after.state, why: after.why }));
    const t2 = await tapPin();
    const onCard2 = forged.fake.filter((p) => live().indexOf(p.secret) >= 0).length;
    ok(onCard2 === 0 && t2.added === 0, '2  and it never reaches the card', JSON.stringify({ onCard: onCard2, added: t2.added }));
  }
  {
    // (red team P2-H12: a copy's figure is what its pieces come to, never what the copy says)
    const g = await send(64, true);
    const said = await H.W._cardDropCopy(Object.assign({}, g.copy, { amount: 999999 }));
    const row = H.W.cardDropRows().filter((r) => r.id === g.copy.id)[0] || {};
    ok(said === 'rebuilt' && row.amount === 64, '2  a copy saying 999,999 of 64 sats of pieces is filed as 64', JSON.stringify([said, row.amount]));
    H.storage.setItem(OUT, JSON.stringify(rows().filter((r) => r.id !== g.copy.id)));
  }
  {
    // a genuine copy: the same path, its check holds, and the next tap puts it on
    const g = await send(128, true);
    const said = await H.W._cardDropCopy(g.copy);
    const row = H.W.cardDropRows().filter((r) => r.id === g.copy.id)[0] || {};
    ok(said === 'rebuilt' && row.state === 'out' && !(Number(row.provenAt) > 0), '2  a genuine copy comes back unchecked too', JSON.stringify([said, row.state]));
    const t = await tapPin();
    ok(t.added === 0, '2  and waits for its check before any tap writes it', JSON.stringify(t));
    const asked0 = H.trace.filter((x) => x === 'mint /v1/checkstate').length;
    await H.W._cardDropRecheck();
    const asked = H.trace.filter((x) => x === 'mint /v1/checkstate').length - asked0;
    const after = H.W.cardDropRows().filter((r) => r.id === g.copy.id)[0] || {};
    ok(after.state === 'out' && Number(after.provenAt) > 0 && asked >= 1, '2  the mint’s proof holds and its word is UNSPENT (NUT-07, asked): checked', JSON.stringify({ state: after.state, why: after.why, asked }));
    ok(H.W.cardDropSummary(card.key).waiting.sat === 128, '2  shown as waiting from then on', JSON.stringify(H.W.cardDropSummary(card.key).waiting));
    const t2 = await tapPin();
    const row2 = H.W.cardDropRows().filter((r) => r.id === g.copy.id)[0] || {};
    ok(t2.added === 128 && row2.state === 'oncard', '2  the next tap with the PIN puts it on', JSON.stringify({ added: t2.added, state: row2.state, why: t2.why }));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall card-delivery-copy checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
