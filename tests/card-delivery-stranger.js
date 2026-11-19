'use strict';
/* card-delivery-stranger.js — what a stranger posts in a card's boxes never hides the owner's send, is never offered, and a tap that puts
 * nothing on never says the money was there already.
 *
 *     node tests/card-delivery-stranger.js
 *
 * Anyone who reads a card's INBOX once, with no PIN, knows every box's key for that week and can sign into them. Readers now look in box 0
 * alone and keep there only what carries the owner's mark (08j-card-delivery.js `cdOwnOk`: a signature by a key worked out from the card's
 * refund key, which only the owner's phone can sign with). Held here:
 *   A. Y taps the card once, no PIN, makes one sat of Y's own (locked to Y's key, a later date) and posts it under ten ids into box 0:
 *      every reader still finds the owner's 1,500, and only that;
 *   B. the holder gives the PIN and taps: the 1,500 goes on;
 *   C. Y's own 1,024 in sixteen pieces, ten times into each of the nine boxes: a reader's page is never held up, and it is offered only
 *      the owner's;
 *   D. money the card will not take that carries the owner's mark (as only an owner's mistake could): the PIN tap writes nothing, and the
 *      screen says the card would not take it, never "That was on the card already."
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS } = require('./flashcard-kit');
const { nativePhone, PHONE_WORDS } = require('./harness');
const { appOn } = require('./flashcard-ui-kit');
cardDeliveryOn();

const THIRD_WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
// Y's own keys (points whose secrets Y holds: 1·G and 2·G)
const Y_KEY = G;
const Y_REFUND = '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'utf8') : p)))).digest();
const now = () => Math.floor(Date.now() / 1000);

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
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
      // newest first, as relays answer; one message a task, as the phone hands them over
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
const signBox = (w, m, sHex, ownKey) => {
  const d = sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token]));
  m.sig = w.CashuTS.schnorrSignDigest(new Uint8Array(d), sHex);
  if (ownKey) m.own = w.CashuTS.schnorrSignDigest(new Uint8Array(sha('foxy-card-owner-v1', d)), ownKey);
  return m;
};
const APP_DIR = process.env.FOXY_APP_PARTS_DIR || path.join(__dirname, '..', 'build', 'app');
const EXTRA = ['26v-card-delivery.js', '26w-card-dropoff.js'].map((f) => fs.readFileSync(path.join(APP_DIR, f), 'utf8')).join('\n');

(async () => {
  const tip = now() - 600;
  const keepHeader = (ctx) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(tip, CHEAP), at: Date.now(), height: 800001 }));
  const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 20000);
  const Y = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 3000);
  const mkR = async () => {
    const R = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: withRelays(THIRD_WORDS) }, 0);
    keepHeader(R); R.window.__foxyTestHooks = true; R.W._cardProofMs = 0;
    return R;
  };
  [H, Y].forEach((c) => { keepHeader(c); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  const sent = await H.W.cardDropSend(card.key, 1500);
  await H.W.cardDropPost();

  // Y: one tap, no PIN: the week's name, so every box's key
  card.tap();
  await card.send('00a404000bf04341534855434152440100');
  const inbox = String(await card.send('b01e000024'));
  const name = inbox.slice(0, 64), W = parseInt(inbox.slice(64, 72), 16);
  const D = sent.D + 600;

  /* ---- A, B: one sat of Y's own, ten ids, box 0 ---------------------------------------------------------------------------------- */
  const one = await Y.W.sendToken(1, { unit: 'sat', lockTo: Y_KEY, lockUntil: D, refundTo: Y_REFUND, sigAll: true, denominations: [1], purpose: 'card' });
  const box0 = Y.W._cardBox(name, 0);
  for (let i = 0; i < 10; i++) relay.push({ to: box0.Q, body: JSON.stringify(signBox(Y.window, { v: 1, type: 'foxy-card-drop', W, j: 0, id: crypto.randomBytes(16).toString('hex'), D, token: one.token }, box0.s)) });
  const R1 = await mkR();
  card.tap();
  await R1.W.cardLook(card);
  const a = await R1.W.cardPickupLook(card.key);
  ok(a.amount === 1500 && a.drops.length === 1, 'A  after one no-PIN tap and one sat of a stranger’s in box 0, a reader finds the owner’s 1,500, and only that', JSON.stringify({ amount: a.amount, drops: a.drops.length }));
  card.tap();
  const was = card.balance();
  let got = null;
  try { got = await R1.W.cardPickup(card, { pin: '1234', card: card.key }); } catch (e) { got = { error: e.card || e.message }; }
  ok(card.balance() === was + 1500 && got && got.amount === 1500, 'B  the holder gives the PIN and taps: the 1,500 goes on', JSON.stringify({ d: card.balance() - was, got }));

  /* ---- C: Y's own 1,024 in sixteen pieces, in all nine boxes --------------------------------------------------------------------- */
  const sent2 = await H.W.cardDropSend(card.key, 700);
  await H.W.cardDropPost();
  const big = await Y.W.sendToken(1024, { unit: 'sat', lockTo: Y_KEY, lockUntil: D, refundTo: Y_REFUND, sigAll: true, denominations: new Array(16).fill(64), purpose: 'card' });
  for (let j = 0; j < 9; j++) {
    const box = Y.W._cardBox(name, j);
    for (let i = 0; i < 10; i++) relay.push({ to: box.Q, body: JSON.stringify(signBox(Y.window, { v: 1, type: 'foxy-card-drop', W, j, id: crypto.randomBytes(16).toString('hex'), D, token: big.token }, box.s)) });
  }
  const R2 = await mkR();
  card.tap();
  await R2.W.cardLook(card);
  let gap = 0, last = Date.now();
  const beat = setInterval(() => { const n = Date.now(); gap = Math.max(gap, n - last); last = n; }, 5);
  const c = await R2.W.cardPickupLook(card.key);
  clearInterval(beat);
  gap = Math.max(gap, Date.now() - last);
  ok(c.amount === 700 && c.drops.length === 1 && c.drops[0].id === sent2.id, 'C  a stranger’s money in all nine boxes is never offered: the owner’s 700 is', JSON.stringify({ amount: c.amount, drops: c.drops.length }));
  ok(gap < 300, 'C  and the reader’s page is never held up', gap + ' ms');
  // another reader found it too; R2 puts it on, and then that reader's tap writes nothing more and says it is on the card
  const R5 = await mkR();
  card.tap();
  await R5.W.cardLook(card);
  const c5 = await R5.W.cardPickupLook(card.key);
  card.tap();
  await R2.W.cardPickup(card, { pin: '1234', card: card.key });
  card.tap();
  const bal5 = card.balance();
  let r5 = null;
  try { r5 = await R5.W.cardPickup(card, { pin: '1234', card: card.key }); } catch (e) { r5 = { error: e.card || e.message }; }
  ok(c5.amount === 700 && r5 && !r5.error && card.balance() === bal5, 'C  money a second reader put on already is not written twice', JSON.stringify({ found: c5.amount, d: card.balance() - bal5, amount: r5 && r5.amount, error: r5 && r5.error }));

  /* ---- D: money the card will not take, with the owner's mark ---------------------------------------------------------------------- */
  {
    const two = await Y.W.sendToken(2, { unit: 'sat', lockTo: Y_KEY, lockUntil: D + 60, refundTo: Y_REFUND, sigAll: true, denominations: [2], purpose: 'card' });
    const ownKey = H.W._cardOwnerKey ? await H.W._cardOwnerKey(card.key) : '';
    relay.length = 0;
    relay.push({ to: box0.Q, body: JSON.stringify(signBox(Y.window, { v: 1, type: 'foxy-card-drop', W, j: 0, id: crypto.randomBytes(16).toString('hex'), D: D + 60, token: two.token }, box0.s, ownKey)) });
    const R3 = await mkR();
    card.tap();
    await R3.W.cardLook(card);
    const d = await R3.W.cardPickupLook(card.key);
    card.tap();
    const was3 = card.balance();
    let r = null;
    try { r = await R3.W.cardPickup(card, { pin: '1234', card: card.key }); } catch (e) { r = { error: e.card || e.message }; }
    ok(d.amount === 2 && card.balance() === was3 && r && r.amount === 0 && r.already === false, 'D  money not locked to the card goes nowhere, and the tap does not call it on the card already',
       JSON.stringify({ offered: d.amount, d: card.balance() - was3, r: r && { amount: r.amount, already: r.already, error: r.error } }));
    // the screen's words for it
    const app = appOn(H, { screen: 'home' });
    const X = new Function('window', 'return class {\n' + EXTRA + '\n};')(H.window);
    Object.getOwnPropertyNames(X.prototype).forEach((k) => { if (k !== 'constructor') app[k] = X.prototype[k].bind(app); });
    app.fcAskPin = (o, go) => go('1234');
    app.fcTap = () => Promise.resolve(r);
    app.fcFailed = () => {};
    app.fcPickupRun(card.key, 2, 'sat');
    await new Promise((res) => setTimeout(res, 20));
    const said = app.toasts.slice(-1)[0] || '';
    ok(/can’t go on this card/.test(said) && !/on the card already/.test(said), 'D  the screen says the card would not take it', said);
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall card-delivery-stranger checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
