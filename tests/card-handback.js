'use strict';
/* card-handback.js — money a phone made for a card and could not write is dropped off for the card, and ANY Foxy phone that reads the
 * card later puts it on at the card's next tap with its PIN (build 3; owned and simple cards alike).
 *
 *     node tests/card-handback.js
 *
 * 08j-card-delivery.js `cdHandOffAll` (the maker), `cdHandOffLook` (a reader, after the card is let go), `cdRowsForTap` (the PIN tap).
 * The box is named from the card's key alone (H_W = SHA-256("foxy-card-handoff-v1" ‖ P ‖ W)), so any reader of the card finds it; the
 * delivery switch stays off as Foxy ships (CARD_DELIVERY), and this works without it (CARD_HANDOFF). Held here:
 *   1. the maker's final tap breaks: its row stays owed, marked as one another phone may put on; once the card is let go the pieces are
 *      posted to the card's box, sixteen to a message, and nothing is posted while a sheet is up;
 *   2. a third phone reads the card in a sheet: nothing is asked of the mint or the relays while the sheet is up; after it, the look finds
 *      the money, checks it with the mint, and says so to the screen; none of it is that phone's (no history, no balance);
 *   3. that phone's next tap with the PIN puts it on (the PIN tap rebuilds every secret under the card's own keys first);
 *   4. a fourth phone that found it too, and the maker's own next tap, write nothing twice: the card refuses a piece it holds; and nothing
 *      dropped off is written unless the mint said UNSPENT for it in the last two minutes, asked with no card held right before the sheet
 *      (`cardHandOffFresh`): put on elsewhere and spent within the hour, a phone that found it writes nothing;
 *   5. a simple card (undated pieces, no refund key): the same;
 *   6. a message in the box that is not the card's money is never offered.
 */
const crypto = require('crypto');
const { funded, newCard, OTHER_WORDS } = require('./flashcard-kit');
const { nativePhone, PHONE_WORDS } = require('./harness');

const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const FOURTH = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const now = () => Math.floor(Date.now() / 1000);
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const settle = async () => { for (let i = 0; i < 600; i++) await new Promise((r) => setTimeout(r, 0)); };
const relay = [];
const bech32Bytes = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
/* A phone whose Nostr goes to the shared `relay`; every send and look is noted in its page's trace (`holder.ctx.trace`), in order with
 * the card's sheet ('begin', 'end') and the mint's requests. */
const withRelays = (words, holder) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  const note = (x) => { if (holder.ctx) holder.ctx.trace.push(x); };
  phone.answer = (w, m) => {
    // (relays that do not answer: the message may or may not have reached one, as a phone cannot tell)
    // (a relay takes the message and the app is shut before it hears back: the post's answer never comes)
    if (m.action === 'nostrSend' && holder.relaysHang) { note('relay send'); relay.push({ to: bech32Bytes(m.target).slice(2, 34).toString('hex'), body: m.body }); return new Promise(() => {}); }
    if (m.action === 'nostrSend' && holder.relaysDown) { note('relay send failed'); return Promise.resolve([null, 'no relay answered']); }
    if (m.action === 'nostrSend') { note('relay send'); relay.push({ to: bech32Bytes(m.target).slice(2, 34).toString('hex'), body: m.body }); return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') {
      note('relay look');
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
const phoneAt = async (words, sats, o) => {
  const holder = {};
  const c = await funded(Object.assign({ feePpk: 0, words, phone: withRelays(words, holder) }, o || {}), sats);
  holder.ctx = c;
  c.holder = holder;
  c.window.__foxyTestHooks = true;
  return c;
};
function later(c, ms) {
  const real = c.window.Date.now.bind(c.window.Date);
  c.window.Date.now = () => real() + ms;
  return () => { c.window.Date.now = real; };
}
const N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
// a twin of a piece: the mint paid (with `pay`, the payer's own pieces) to sign the very secret given, for `amount` (as tests/card-dropoff-redteam.js)
function twinOf(Mw, mint, secret, amount, pay) {
  const CT = Mw.CashuTS;
  const r = (BigInt('0x' + crypto.randomBytes(32).toString('hex')) % (N - 1n)) + 1n;
  const Y = CT.hashToCurve(new Mw.Uint8Array(Buffer.from(secret, 'utf8')));
  const B_ = Y.add(CT.pointFromHex(G).multiply(r));
  const id = pay[0].id;
  const res = mint.handle({ url: 'https://m.test/v1/swap', method: 'POST', body: JSON.stringify({ inputs: pay, outputs: [{ amount, id, B_: B_.toHex(true) }] }) });
  const sg = JSON.parse(res.slice(res.indexOf('\n') + 1)).signatures[0];
  const Cp = CT.pointFromHex(sg.C_).add(CT.pointFromHex(mint.pubs[String(amount)]).multiply(r).negate());
  return { id, amount, secret, C: Cp.toHex(true), dleq: { e: sg.dleq.e, s: sg.dleq.s, r: r.toString(16).padStart(64, '0') } };
}
const handOffs = () => relay.filter((e) => { try { return JSON.parse(e.body).type === 'foxy-card-handoff'; } catch (x) { return false; } });
// what the hand-offs come to, each token once (every message is posted twice, `cdPostTwice`)
const handedSum = (W, list) => { const seen = {}; let n = 0; list.forEach((e) => { const t = JSON.parse(e.body).token; if (seen[t]) return; seen[t] = 1; n += W.tokenInfo(t).proofs.reduce((m, p) => m + Number(p.amount), 0); }); return n; };
const inSheet = (c, from) => {
  const tr = c.trace.slice(from);
  const b = tr.indexOf('begin'), e = tr.findIndex((x, i) => i > b && (x === 'end' || x === 'error'));
  return { tr, b, e, inside: (b >= 0 && e > b) ? tr.slice(b, e).filter((x) => /^(mint|relay) /.test(x)) : ['no sheet'], after: e > 0 ? tr.slice(e) : [] };
};

/* A maker's load for `card` (under its PIN, keys asked in the first tap), its final write cut at its first LOAD_PROOF in a sheet. */
async function brokenLoad(S, card, sats) {
  card.tap();
  const read = await S.W.cardLook(card);
  await S.W.cardKeysAsk(card, read, '1234');
  await S.W.cardPrepare(read, sats);
  const made = await S.W.balanceSats();
  const t0 = S.trace.length;
  S.nfc = card;
  // (the sheet's own tap of the card comes first, `cardBegin`: the card leaves at the write's first LOAD_PROOF after it)
  const broke = await S.W.cardSession('Hold the card', (link) => { card.leaveBefore('30', 1); return S.W.cardWrite(link, { pin: '1234' }); }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
  S.nfc = null;
  return { broke, t0, made };
}

(async () => {
  const H = await phoneAt(PHONE_WORDS, 20000);
  const S = await phoneAt(OTHER_WORDS, 3000, { sharedMint: H.mint });
  const R = await phoneAt(THIRD, 0, { sharedMint: H.mint });
  const R2 = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
  ok(H.W.cardDeliveryOn() === true && H.W.cardHandOff() === true, '0  as Foxy ships: delivery on (since 2026-11-27), drop-offs for a card on');
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });

  /* ---- 1: the maker's final tap breaks ------------------------------------------------------------------------------------------ */
  const { broke, t0, made: sBal } = await brokenLoad(S, card, 500);
  const owedS = S.W.cardOwed().filter((r) => r.card === card.key);
  ok(card.balance() === 0 && owedS.length === 1 && owedS[0].sats === 500, '1  the maker made 500 for the card and its last tap broke: owed on that phone', JSON.stringify({ broke, owed: owedS.map((r) => r.sats) }));
  await settle(); await settle();
  const hb = handOffs();
  const sh = inSheet(S, t0);
  const box = S.W._cardHandOffBox(card.key, Math.floor(now() / 604800));
  ok(hb.length >= 2 && handedSum(S.W, hb) === 500 && hb.every((e) => e.to === box.Q && JSON.parse(e.body).D > now() + 7 * 86400) && (await S.W.balanceSats()) === sBal,
     '1  once the card was let go, the 500 was posted to the card’s box of the week (named from its key), its date the pieces’', JSON.stringify({ n: hb.length, sum: handedSum(S.W, hb) }));
  ok(sh.inside.length === 0 && sh.after.indexOf('relay send') >= 0, '1  nothing was posted while the sheet was up', JSON.stringify(sh.tr));
  ok(S.W.cardOwed().filter((r) => r.card === card.key).every((r) => r.elsewhere === true), '1  the maker keeps its row, marked as one another phone may put on');

  /* ---- 2: a third phone reads the card in a sheet ------------------------------------------------------------------------------ */
  const heard = [];
  R.W._onCardWaiting = (v) => heard.push(v);
  const r0 = R.trace.length, rHist = JSON.parse(R.storage.getItem('foxy.cashu.log') || '[]').length;
  R.nfc = card;
  card.tap();
  await R.W.cardSession('Hold the card', (link) => R.W.cardLook(link));
  R.nfc = null;
  await settle(); await settle();
  const rs = inSheet(R, r0);
  const waiting = R.W.cardHandOffWaiting(card.key);
  ok(rs.inside.length === 0 && rs.after.indexOf('relay look') >= 0 && rs.after.some((x) => /^mint .*checkstate/.test(x)),
     '2  a reader asks neither the mint nor the relays while the sheet is up; after it, it looks in the card’s boxes and asks the mint', JSON.stringify(rs.tr));
  ok(waiting.amount === 500 && heard.length === 1 && heard[0].amount === 500 && heard[0].handoff === true,
     '2  the look finds the 500, checked (DLEQ, UNSPENT), and the screen is told', JSON.stringify({ waiting, heard }));
  ok((await R.W.balanceSats()) === 0 && JSON.parse(R.storage.getItem('foxy.cashu.log') || '[]').length === rHist, '2  none of it is that phone’s: no balance, no history');
  // a fourth phone finds it too, before anyone puts it on
  card.tap();
  await R2.W.cardLook(card);
  await settle(); await settle();
  ok(R2.W.cardHandOffWaiting(card.key).amount === 500, '2  a fourth phone that reads the card finds it too');

  /* ---- 3: the third phone's next tap with the PIN puts it on ---------------------------------------------------------------------- */
  const taps = [];
  for (let i = 0; i < 3 && card.balance() < 500; i++) {
    // (the mint asked again with no card held, right before the sheet, as the screen does: `cardHandOffFresh`)
    const f0 = R.trace.length;
    await R.W.cardHandOffFresh(card.key);
    if (i === 0) ok(R.trace.slice(f0).some((x) => /^mint .*checkstate/.test(x)), '3  right before the PIN tap\u2019s sheet, the mint is asked again for the pieces\u2019 states, no card held');
    card.tap();
    card.sent.length = 0;
    const got = await R.W.cardPickup(card, { pin: '1234', card: card.key }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
    taps.push(got.amount || got.error);
    if (i === 0) ok(card.sent.some((a) => /^b040/.test(a)) && card.sent.some((a) => /^b01d/.test(a)), '3  the PIN tap shows the PIN and asks the card its keys for the date before writing (GROUP_KEYS)');
  }
  ok(card.balance() === 500 && taps.length <= 2 && R.W.cardHandOffWaiting(card.key).amount === 0, '3  at the card’s next taps with the PIN there, the 500 goes on', JSON.stringify({ taps, card: card.balance() }));

  /* ---- 4: nothing twice --------------------------------------------------------------------------------------------------------- */
  card.tap();
  const twice = await R2.W.cardPickup(card, { pin: '1234', card: card.key }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
  ok(card.balance() === 500, '4  the fourth phone’s tap puts nothing on twice: the card refuses pieces it holds', JSON.stringify({ twice, card: card.balance() }));
  // (the maker's own row is written only once the mint has just said its pieces are unspent, asked with no card held)
  card.tap();
  const stale = await S.W.cardWrite(card, { pin: '1234' }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
  ok(card.balance() === 500 && S.W.cardOwed().filter((r) => r.card === card.key).length === 1, '4  the maker\u2019s tap with no fresh word from the mint writes nothing of what it dropped off', JSON.stringify({ stale: stale.sats, error: stale.error }));
  await S.W.cardHandOffFresh(card.key);
  card.tap();
  const again = await S.W.cardWrite(card, { pin: '1234' }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
  ok(card.balance() === 500 && S.W.cardOwed().filter((r) => r.card === card.key).length === 0,
     '4  the maker’s own next tap finds its pieces on the card: nothing twice, and its row ends', JSON.stringify({ again: again.sats, error: again.error, card: card.balance() }));

  /* ---- 4b: put on elsewhere and spent within the hour: a phone that found it writes nothing ---------------------------------------- */
  {
    const k4 = newCard(H);
    await H.W.cardSetUp(k4, { pin: '1234', recoverable: true });
    await brokenLoad(S, k4, 400);
    await settle(); await settle();
    const P = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
    k4.tap(); await R.W.cardLook(k4);
    k4.tap(); await P.W.cardLook(k4);
    await settle(); await settle();
    ok(R.W.cardHandOffWaiting(k4.key).amount === 400 && P.W.cardHandOffWaiting(k4.key).amount === 400, '4b two phones found the 400');
    for (let i = 0; i < 3 && k4.balance() < 400; i++) { await R.W.cardHandOffFresh(k4.key); k4.tap(); await R.W.cardPickup(k4, { pin: '1234', card: k4.key }).catch(() => null); }
    // the card spends it all, online, at another till
    k4.tap();
    const spent = await H.W.cardPay(k4, { sats: 400, pin: '1234' }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
    await settle();
    ok(k4.balance() === 0 && spent.sats === 400, '4b another phone put it on, and the card spent it', JSON.stringify({ card: k4.balance(), spent: spent.sats || spent.error }));
    // the other phone, two minutes later, with no fresh word: nothing handed to its tap
    const undo = later(P, 2 * 60 * 1000 + 1000);
    k4.tap();
    const late = await P.W.cardPickup(k4, { pin: '1234', card: k4.key }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
    undo();
    ok(k4.balance() === 0 && late.error === 'nothing', '4b two minutes after its look, with no fresh word from the mint, that phone writes nothing', JSON.stringify(late));
    // and asked again: the mint says spent, so it is let go and never written
    const fr = await P.W.cardHandOffFresh(k4.key);
    k4.tap();
    const after = await P.W.cardPickup(k4, { pin: '1234', card: k4.key }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
    ok(k4.balance() === 0 && fr.dropped >= 1 && fr.fresh === 0 && P.W.cardHandOffWaiting(k4.key).amount === 0 && after.error === 'nothing',
       '4b asked again, the mint says spent: let go, and the card is never given pieces the mint has spent', JSON.stringify({ fr, after: after.error || after.amount }));
  }

  /* ---- 4c: the review of b29's lows ------------------------------------------------------------------------------------------------ */
  {
    // marked before it is posted: relays that take nothing leave the row marked all the same (once the pieces could be out, they may be)
    const k5 = newCard(H);
    await H.W.cardSetUp(k5, { pin: '1234', recoverable: true });
    S.holder.relaysDown = true;
    await brokenLoad(S, k5, 200);
    await settle(); await settle();
    const row5 = S.W.cardOwed().filter((r) => r.card === k5.key);
    const box5 = S.W._cardHandOffBox(k5.key, Math.floor(now() / 604800));
    ok(row5.length === 1 && row5[0].elsewhere === true && !relay.some((e) => e.to === box5.Q),
       '4c a drop-off is marked as one another phone may put on before it is posted: the relays took nothing, and it is marked', JSON.stringify(row5.map((r) => r.elsewhere)));
    S.holder.relaysDown = false;
    // the fresh asking is per card: none for no card, and its circuit a new one each time
    const c0 = R.circuits.length;
    const none = await R.W.cardHandOffFresh('');
    await R.W.cardHandOffFresh(card.key);
    await R.W.cardHandOffFresh(card.key);
    const labels = R.circuits.slice(c0).filter((x) => /checkstate/.test(x.path)).map((x) => x.circuit);
    ok(none.fresh === 0 && R.circuits.slice(c0).length === labels.length && new Set(labels).size === labels.length,
       '4c the mint is asked again for one card at a time, never for all, each asking on a circuit of its own', JSON.stringify({ none, labels }));
    // nothing is asked while a sheet is up
    const c1 = R.trace.length;
    let inside = -1;
    R.nfc = card;
    await R.W.cardSession('Hold the card', async () => { const t = R.trace.length; await R.W.cardHandOffFresh(card.key); inside = R.trace.slice(t).filter((x) => /^mint /.test(x)).length; return null; });
    R.nfc = null;
    void c1;
    ok(inside === 0, '4c asked while a sheet is up, the mint is asked nothing', String(inside));
  }

  /* ---- 5: a simple card ---------------------------------------------------------------------------------------------------------- */
  {
    const k2 = newCard(H);
    await H.W.cardSetUp(k2, { pin: '1234', recoverable: false });
    const n0 = handOffs().length;
    const { broke: b2 } = await brokenLoad(S, k2, 300);
    await settle(); await settle();
    const box2 = S.W._cardHandOffBox(k2.key, Math.floor(now() / 604800));
    const mine = handOffs().slice(n0).filter((e) => e.to === box2.Q);
    ok(mine.length >= 1 && mine.every((e) => JSON.parse(e.body).D === 0) && handedSum(S.W, mine) === 300,
       '5  a simple card’s undated 300 is dropped off as well', JSON.stringify({ broke: b2, n: mine.length }));
    card.tap();
    k2.tap();
    await R.W.cardLook(k2);
    await settle(); await settle();
    ok(R.W.cardHandOffWaiting(k2.key).amount === 300, '5  a reader finds it', JSON.stringify(R.W.cardHandOffWaiting(k2.key)));
    const t5 = [];
    for (let i = 0; i < 3 && k2.balance() < 300; i++) {
      await R.W.cardHandOffFresh(k2.key);
      k2.tap();
      const got = await R.W.cardPickup(k2, { pin: '1234', card: k2.key }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
      t5.push(got.amount || got.error);
    }
    ok(k2.balance() === 300, '5  and its next tap with the PIN puts it on', JSON.stringify({ t5, card: k2.balance() }));
  }

  /* ---- 6: what is not the card's money is never offered ------------------------------------------------------------------------- */
  {
    const k3 = newCard(H);
    await H.W.cardSetUp(k3, { pin: '1234', recoverable: true });
    const W0 = Math.floor(now() / 604800);
    const b3 = S.W._cardHandOffBox(k3.key, W0);
    const D = now() + 14 * 86400;
    const one = await S.W.sendToken(1, { unit: 'sat', lockTo: G, lockUntil: D, refundTo: G, sigAll: true, denominations: [1], purpose: 'card' });
    const m = { v: 1, type: 'foxy-card-handoff', W: W0, j: 0, id: crypto.randomBytes(16).toString('hex'), D, token: one.token };
    const d = crypto.createHash('sha256').update(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token])).digest();
    m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(d), b3.s);
    relay.push({ to: b3.Q, body: JSON.stringify(m) });
    k3.tap();
    await R.W.cardLook(k3);
    await settle(); await settle();
      const w6 = R.W.cardHandOffWaiting(k3.key);
    await R.W.cardHandOffFresh(k3.key);
    k3.tap();
    const t6 = await R.W.cardPickup(k3, { pin: '1234', card: k3.key }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
    ok(k3.balance() === 0, '6  money in the card’s box not locked to this card’s keys is never written: its PIN tap rebuilds every secret first', JSON.stringify({ offered: w6.amount, tap: t6.error || t6.amount }));
    // the card's owner, who holds its secret, never even offers it
    k3.tap();
    await H.W.cardLook(k3);
    await settle(); await settle();
    ok(H.W.cardHandOffWaiting(k3.key).amount === 0, '6  and the card’s owner, who rebuilds the secrets from c, never offers it', JSON.stringify(H.W.cardHandOffWaiting(k3.key)));
  }

  /* ---- 7: forged drop-offs do not take a stranger's look (re-review LOW 1) ------------------------------------------------------- */
  {
    const k7 = newCard(H);
    await H.W.cardSetUp(k7, { pin: '1234', recoverable: true });
    const n0 = handOffs().length;
    await brokenLoad(S, k7, 200);
    await settle(); await settle();
    const W0 = Math.floor(now() / 604800);
    const b7 = S.W._cardHandOffBox(k7.key, W0);
    const realD = handOffs().slice(n0).filter((e) => e.to === b7.Q).map((e) => JSON.parse(e.body).D)[0];
    // seven messages of card-shaped pieces, each its own, their mint proofs spoiled, dated sooner than the real one (so sorted first)
    const Df = realD - 2 * 86400;
    for (let i = 0; i < 7; i++) {
      const one = await S.W.sendToken(1, { unit: 'sat', lockTo: G, lockUntil: Df, refundTo: G, sigAll: true, denominations: [1], purpose: 'card' });
      const dec = S.window.CashuTS.getDecodedToken(one.token, [H.mint.keysetId()]);
      dec.proofs.forEach((p) => { if (p.dleq) p.dleq.s = (p.dleq.s.slice(0, -2) + (p.dleq.s.slice(-2) === '00' ? '01' : '00')); });
      const m = { v: 1, type: 'foxy-card-handoff', W: W0, j: 0, id: crypto.randomBytes(16).toString('hex'), D: Df, token: S.window.CashuTS.getEncodedToken(dec) };
      const d = crypto.createHash('sha256').update(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token])).digest();
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(d), b7.s);
      relay.push({ to: b7.Q, body: JSON.stringify(m) });
    }
    const R3 = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
    k7.tap();
    await R3.W.cardLook(k7);
    await settle(); await settle();
    ok(R3.W.cardHandOffWaiting(k7.key).amount === 200, '7  seven forged drop-offs dated sooner, their mint proofs spoiled, do not crowd the real 200 out of a reader\u2019s look',
       JSON.stringify(R3.W.cardHandOffWaiting(k7.key)));
  }

  /* ---- 8: shut right after a post (re-review LOW 2): the row is one that may be out, written only with the mint's fresh word ---------- */
  {
    const k8 = newCard(H);
    await H.W.cardSetUp(k8, { pin: '1234', recoverable: true });
    S.holder.relaysHang = true;
    await brokenLoad(S, k8, 200);
    await settle(); await settle();
    const box8 = S.W._cardHandOffBox(k8.key, Math.floor(now() / 604800));
    const row8 = JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card === k8.key);
    const posted = relay.some((e) => e.to === box8.Q);
    // (a tap while the post is still going in this session is the maker's own, as before: only once the app opens again does the mark count)
    if (typeof S.W._cardHandOffRestart === 'function') S.W._cardHandOffRestart();
    // (as the app opens again: the row as stored, and the card's next tap with this phone and no fresh word from the mint)
    k8.tap();
    const w8 = await S.W.cardWrite(k8, { pin: '1234' }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
    ok(posted && row8.length === 1 && row8[0].elsewhere === true && row8[0].outUnsure === true && !row8[0].handedAt && k8.balance() === 0,
       '8  a relay took the drop-off and the post never answered: the row is marked as possibly out, and no tap writes it without the mint\u2019s fresh word',
       JSON.stringify({ posted, row: row8.map((r) => ({ elsewhere: r.elsewhere, outUnsure: r.outUnsure, handedAt: r.handedAt })), card: k8.balance(), w: w8.sats || w8.error }));
  }

  /* ---- 9: a twin (the same nonce, another C) is never taken for the piece (DEP-C2's shape, BACKLOG 449's build 3 watch) -------------- */
  {
    const k9 = newCard(H);
    await H.W.cardSetUp(k9, { pin: '1234', recoverable: true });
    // the maker's load breaks, and its drop-off is not posted yet (relays down)
    S.holder.relaysDown = true;
    await brokenLoad(S, k9, 200);
    await settle(); await settle();
    S.holder.relaysDown = false;
    const row9 = JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card === k9.key)[0];
    const real = S.W.tokenInfo(row9.token).proofs;
    /* (the biggest piece, its twin signed for 1 sat: a twin for the same amount is the same proof, C = k·Y, and harmless; one for
     * another amount has another C, and the card would hold 1 sat under the nonce of 64) */
    const small = real.slice().sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    const D9 = Number(JSON.parse(small.secret)[1].tags.filter((t) => t[0] === 'locktime')[0][1]);
    // Mallory read the secret (anybody who knows the card's key can read its box) and had the mint sign it again, for 1 sat
    const pay = S.W.tokenInfo((await S.W.sendToken(1, { unit: 'sat', denominations: [1] })).token).proofs;
    const twin = twinOf(S.window, H.mint, small.secret, 1, pay);
    const W0 = Math.floor(now() / 604800);
    const b9 = S.W._cardHandOffBox(k9.key, W0);
    const post = (token) => {
      const m = { v: 1, type: 'foxy-card-handoff', W: W0, j: 0, id: crypto.randomBytes(16).toString('hex'), D: D9, token };
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(crypto.createHash('sha256').update(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token])).digest()), b9.s);
      relay.push({ to: b9.Q, body: JSON.stringify(m) });
    };
    post(S.window.CashuTS.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: [twin] }));
    // a reader finds the twin alone, and puts it on: 1 sat under the nonce of the maker's piece
    const R9 = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
    k9.tap(); await R9.W.cardLook(k9);
    await settle(); await settle();
    ok(R9.W.cardHandOffWaiting(k9.key).amount === 1, '9  a twin of a piece dropped off alone is found as what it is (1 sat)', JSON.stringify(R9.W.cardHandOffWaiting(k9.key)));
    await R9.W.cardHandOffFresh(k9.key);
    k9.tap();
    await R9.W.cardPickup(k9, { pin: '1234', card: k9.key }).catch(() => null);
    ok(k9.balance() === 1, '9  and goes on the card (the card cannot tell)', String(k9.balance()));
    // the maker's own tap: its piece's nonce is on the card under another C, so that piece is not on it, and its row stays owed
    k9.tap();
    await S.W.cardWrite(k9, { pin: '1234' }).catch(() => null);
    const left9 = JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card === k9.key);
    ok(left9.length === 1 && k9.balance() === 1 + 200 - Number(small.amount) && Number(small.amount) > 1,
       '9  the maker\u2019s tap puts the rest on and keeps its row owed: a twin on the card is not its piece', JSON.stringify({ rows: left9.length, card: k9.balance() }));
    // its drop-off posted now, and the twin again beside it: a reader offers neither (the twin is on the card, the real piece is its twin)
    const withSmall = (list) => { for (let q = 0; q < list.length; q += 16) { const part = list.slice(q, q + 16); if (part.includes(small)) return part; } return []; };
    post(S.window.CashuTS.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: withSmall(real) }));
    // (the card's holder reads it whole, every piece with its C)
    k9.tap(); await H.W.cardLook(k9);
    await settle(); await settle();
    /* (this read lists no pieces, so the twin on the card is not seen here: of the two messages the real one, of more value, is offered and
     * the 1 sat twin is not (outside red team 2, RT-JS1; both were left before). Put on, the card answers 6A94 for every nonce it holds:
     * nothing goes on twice, and the twin is never replaced) */
    const w9 = H.W.cardHandOffWaiting(k9.key);
    ok(w9.amount !== 1 && w9.drops <= 1, '9  of a drop-off and its 1 sat twin, the twin is never the one offered', JSON.stringify(w9));
    await H.W.cardHandOffFresh(k9.key);
    k9.tap();
    await H.W.cardPickup(k9, { pin: '1234', card: k9.key }).catch(() => null);
    ok(k9.balance() === 1 + 200 - Number(small.amount), '9  and putting it on adds nothing the card holds already', String(k9.balance()));
  }
  /* ---- 10: two drop-offs that hold one nonce under two Cs: the larger is offered -------------------------------------------------- */
  {
    const k10 = newCard(H);
    await H.W.cardSetUp(k10, { pin: '1234', recoverable: true });
    S.holder.relaysDown = true;
    await brokenLoad(S, k10, 200);
    await settle(); await settle();
    S.holder.relaysDown = false;
    const row10 = JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card === k10.key)[0];
    const real = S.W.tokenInfo(row10.token).proofs;
    const small = real.slice().sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    const D10 = Number(JSON.parse(small.secret)[1].tags.filter((t) => t[0] === 'locktime')[0][1]);
    const pay = S.W.tokenInfo((await S.W.sendToken(1, { unit: 'sat', denominations: [1] })).token).proofs;
    const twin = twinOf(S.window, H.mint, small.secret, 1, pay);
    const W0 = Math.floor(now() / 604800);
    const b10 = S.W._cardHandOffBox(k10.key, W0);
    const post = (token) => {
      const m = { v: 1, type: 'foxy-card-handoff', W: W0, j: 0, id: crypto.randomBytes(16).toString('hex'), D: D10, token };
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(crypto.createHash('sha256').update(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token])).digest()), b10.s);
      relay.push({ to: b10.Q, body: JSON.stringify(m) });
    };
    // the real one first, the twin after it (read first: the look reads the newest first)
    for (let q = 0; q < real.length; q += 16) post(S.window.CashuTS.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: real.slice(q, q + 16) }));
    post(S.window.CashuTS.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: [twin] }));
    const R11 = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
    k10.tap(); await R11.W.cardLook(k10);
    await settle(); await settle();
    const w10 = R11.W.cardHandOffWaiting(k10.key);
    await R11.W.cardHandOffFresh(k10.key);
    k10.tap();
    const t10 = await R11.W.cardPickup(k10, { pin: '1234', card: k10.key }).then((r) => r, (e) => ({ error: (e && e.card) || (e && e.message) }));
    const smallIn = (() => { for (let q = 0; q < real.length; q += 16) { const part = real.slice(q, q + 16); if (part.includes(small)) return part.reduce((n, p) => n + Number(p.amount), 0); } return 0; })();
    /* (the twin of more value is kept, the 1 sat one left: both were left before, and the twin kept the real piece off the card;
     * outside red team 2, RT-JS1) */
    ok(w10.amount === 200 && k10.balance() === 200, '10 a drop-off and a 1 sat twin of one of its pieces in another: the real one is offered and written, the twin never takes the piece\u2019s place',
       JSON.stringify({ offered: w10.amount, tap: t10.error || t10.amount, card: k10.balance() }));
  }

  /* ---- 11: a copy anybody can post, with a piece's C or its proof changed, is no twin: the real drop-off is offered all the same -------
   * (the box is named and signed from the card's key alone, so whoever read the card can post to it; a copy that fails the mint's proof
   * (DLEQ) was counted as a twin, or as the same message read already, before that proof was checked: external audit 2026-11-23, B3-H4) */
  for (const how of ['another C', 'a broken proof']) {
    const k11 = newCard(H);
    await H.W.cardSetUp(k11, { pin: '1234', recoverable: true });
    S.holder.relaysDown = true;
    await brokenLoad(S, k11, 200);
    await settle(); await settle();
    S.holder.relaysDown = false;
    const row11 = JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card === k11.key)[0];
    const real = S.W.tokenInfo(row11.token).proofs;
    const D11 = Number(JSON.parse(real[0].secret)[1].tags.filter((t) => t[0] === 'locktime')[0][1]);
    const W0 = Math.floor(now() / 604800);
    const b11 = S.W._cardHandOffBox(k11.key, W0);
    const post = (token) => {
      const m = { v: 1, type: 'foxy-card-handoff', W: W0, j: 0, id: crypto.randomBytes(16).toString('hex'), D: D11, token };
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(crypto.createHash('sha256').update(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token])).digest()), b11.s);
      relay.push({ to: b11.Q, body: JSON.stringify(m) });
    };
    const parts = [];
    for (let q = 0; q < real.length; q += 16) parts.push(real.slice(q, q + 16));
    parts.forEach((part) => post(S.window.CashuTS.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: part })));
    // the copy after the real ones, so it is read first (the look reads the newest first)
    const copy = parts[0].map((p, i) => {
      if (i !== 0) return Object.assign({}, p);
      if (how === 'another C') return Object.assign({}, p, { C: G });
      const d = Object.assign({}, p.dleq);
      d.s = (d.s.slice(0, -1) + (d.s.slice(-1) === '0' ? '1' : '0'));
      return Object.assign({}, p, { dleq: d });
    });
    post(S.window.CashuTS.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: copy }));
    const R12 = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
    k11.tap(); await R12.W.cardLook(k11);
    await settle(); await settle();
    const w11 = R12.W.cardHandOffWaiting(k11.key);
    ok(w11.amount === 200, '11 a copy of a drop-off with ' + how + ' does not keep the real one from being offered', JSON.stringify(w11));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
