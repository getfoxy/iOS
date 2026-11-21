'use strict';
/* card-handback.js — money a stranger's phone made for a card and could not write is handed to the card's owner, and goes on at the
 * card's next tap at any Foxy.
 *
 *     node tests/card-handback.js
 *
 * The keeper's item of 2026-11-21 (offline-change build): a phone that is not the card's owner makes pieces for it under the card's keys
 * for a date (SEND > FOXY CARD, GROUP_KEYS under the PIN), and the tap breaks before they are on. Nothing on the card or at the mint tells
 * another phone of them, so the phone that made them hands them over (08j-card-delivery.js `cdHandBackAll`): a hand-back in the card's
 * box 0 of the week, signed by the box's key, which only the owner looks at, checks, and files as one of its own sends (`cdHandBackIn`).
 * Held here, with the delivery switch on (it is off as Foxy ships: tests/card-delivery-off.js holds that nothing is sent then):
 *   1. the stranger's write breaks: its row stays owed, and once the card is let go one hand-back is posted, to box 0;
 *   2. a reader looking in the card's boxes is never offered it (box 0 is held to the owner's mark);
 *   3. the owner's look finds it, rebuilds every secret from c, asks the mint, and files it as one of its own sends (posted to box 0 with
 *      its mark for any reader where its pieces are cut as a delivery is; pieces cut for a card's drawer, as a load is, are not posted);
 *   4. the owner's next tap with the PIN puts it on; the stranger's own next tap writes nothing twice;
 *   5. a hand-back of pieces not locked to the card, or one posted twice, files nothing.
 */
const crypto = require('crypto');
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS } = require('./flashcard-kit');
const { nativePhone, PHONE_WORDS } = require('./harness');
cardDeliveryOn();

const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const FOURTH = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const now = () => Math.floor(Date.now() / 1000);
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const settle = async () => { for (let i = 0; i < 400; i++) await new Promise((r) => setTimeout(r, 0)); };
const relay = [];
const bech32Bytes = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
const withRelays = (words) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') { relay.push({ to: bech32Bytes(m.target).slice(2, 34).toString('hex'), body: m.body }); return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') {
      const wanted = {};
      (m.asks || []).forEach((a) => (a.secrets || []).forEach((s) => { wanted[w.CashuTS.pointFromHex(G).multiply(BigInt('0x' + s)).toHex(true).slice(2).toLowerCase()] = true; }));
      const hits = relay.filter((e) => wanted[e.to]).reverse();
      return new Promise((resolve) => {
        let i = 0;
        const next = () => { if (i >= hits.length) { resolve(['1', null]); return; } w.FoxyWallet._cardMail(hits[i++].body); setTimeout(next, 0); };
        setTimeout(next, 0);
      });
    }
    return answer(w, m);
  };
  return phone;
};
const handBacks = () => relay.filter((e) => { try { return JSON.parse(e.body).type === 'foxy-card-handback'; } catch (x) { return false; } });
// what the hand-backs come to, each token once (every message is posted twice, `cdPostTwice`)
const handedSum = (W, list) => { const seen = {}; let n = 0; list.forEach((e) => { const t = JSON.parse(e.body).token; if (seen[t]) return; seen[t] = 1; n += W.tokenInfo(t).proofs.reduce((m, p) => m + Number(p.amount), 0); }); return n; };

(async () => {
  const tip = now() - 600;
  const keepHeader = (ctx) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(tip, CHEAP), at: Date.now(), height: 800001 }));
  const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 20000);
  const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 3000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD, phone: withRelays(THIRD) }, 0);
  [H, S, R].forEach((c) => { keepHeader(c); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));

  /* ---- 1: the stranger's write breaks; the hand-back once the card is let go ---------------------------------------------------- */
  card.tap();
  const read = await S.W.cardLook(card);
  await S.W.cardKeysAsk(card, read, '1234');
  const made = await S.W.cardPrepare(read, 500);
  const sBal = await S.W.balanceSats();
  card.tap();
  card.leaveBefore('30', 1);
  const broke = await S.W.cardWrite(card, { pin: '1234' }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
  const owedS = S.W.cardOwed().filter((r) => r.card === card.key);
  ok(made.sats === 500 && card.balance() === 0 && owedS.length === 1 && owedS[0].sats === 500,
     '1  the stranger made 500 for the card and the tap broke before it was on: owed on that phone', JSON.stringify({ broke, owed: owedS.map((r) => r.sats) }));
  await settle(); await settle();
  const hb = handBacks();
  const body = hb.length ? JSON.parse(hb[0].body) : {};
  const name = S.W.cardInboxRead(card.key);
  ok(hb.length >= 1 && handedSum(S.W, hb) === 500 && body.j === 0 && typeof body.token === 'string' && body.D > now() + 7 * 86400 && (await S.W.balanceSats()) === sBal,
     '1  once the card was let go, a hand-back went to the card’s box 0, its token the pieces, its date theirs', JSON.stringify({ n: hb.length, j: body.j, name: !!name }));

  /* ---- 2: a reader is never offered it ----------------------------------------------------------------------------------------- */
  card.tap();
  await R.W.cardLook(card);
  const look = await R.W.cardPickupLook(card.key);
  ok(look.amount === 0, '2  a reader looking in the card’s boxes is offered nothing: box 0 is held to the owner’s mark', JSON.stringify({ amount: look.amount }));

  /* ---- 3: the owner's look files it as its own send ----------------------------------------------------------------------------- */
  await H.W.cardDropOwnerLook();
  const rows = H.W.cardDropRows().filter((r) => r.card === card.key && r.handBack);
  ok(rows.length >= 1 && rows.reduce((n, r) => n + r.amount, 0) === 500 && rows.every((r) => r.state === 'out'),
     '3  the owner\u2019s phone checked every piece against the card\u2019s keys and the mint, and filed the 500 as its own send', JSON.stringify(rows.map((r) => [r.amount, r.state])));

  /* ---- 4: the owner's next PIN tap puts it on; the stranger's own next tap writes nothing twice ----------------------------------
   * (pieces cut for a card's drawer are not the shape a reader takes a delivery in, `cdDropShape`: such a hand-back goes on at the owner's
   * own tap, and is not posted for readers; one cut as a delivery is) */
  // (what one tap writes is bounded, `cdFit`: a 500 in two messages may take two taps)
  const taps = [];
  for (let i = 0; i < 3 && card.balance() < 500; i++) {
    card.tap();
    const w = await H.W.cardWrite(card, { pin: '1234' }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
    taps.push(w.amount || w.error);
  }
  ok(card.balance() === 500 && taps.length <= 2, '4  at the owner\u2019s next taps with the PIN, the 500 goes on the card', JSON.stringify({ taps, card: card.balance() }));
  card.tap();
  const again = await S.W.cardWrite(card, { pin: '1234' }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
  ok(card.balance() === 500 && S.W.cardOwed().filter((r) => r.card === card.key).length === 0,
     '4  the stranger\u2019s next tap writes nothing twice: the card holds 500, and its row ends', JSON.stringify({ again: again.sats, error: again.error, card: card.balance() }));

  /* ---- 5: what files nothing --------------------------------------------------------------------------------------------------- */
  {
    // pieces locked to somebody else's key, under the card's box key
    const D = body.D;
    const one = await S.W.sendToken(1, { unit: 'sat', lockTo: G, lockUntil: D, refundTo: G, sigAll: true, denominations: [1], purpose: 'card' });
    const m = { v: 1, type: 'foxy-card-handback', W: body.W, j: 0, id: crypto.randomBytes(16).toString('hex'), D, token: one.token };
    // signed as the stranger's own was: by box 0's key of that week (the same as the hand-back above, which any INBOX reader has)
    const sHex = S.W._cardHandBackKey ? S.W._cardHandBackKey(card.key, body.W) : '';
    if (sHex) {
      const d = crypto.createHash('sha256').update(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token])).digest();
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(d), sHex);
      relay.push({ to: hb[0].to, body: JSON.stringify(m) });
    }
    relay.push({ to: hb[0].to, body: hb[0].body });
    const before = H.W.cardDropRows().length;
    await H.W.cardDropOwnerLook();
    const after = H.W.cardDropRows().length;
    ok(!!sHex && after === before, '5  a hand-back of pieces not the card’s, and the same one posted again, file nothing', JSON.stringify({ before, after }));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
