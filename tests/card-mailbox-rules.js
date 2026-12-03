'use strict';
/* card-mailbox-rules.js — when a phone looks in a card's boxes for money waiting for it (the keeper's decision of 2026-12-02, option D
 * amended; 08l-dropoff-pickup.js `cdpReadLook`, `cdpLookBoth`, `cdpLook`, and 26y-dropoff-pickup.js `fcDpShort`, `fcDpFound`).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/card-mailbox-rules.js
 *
 * Held, each on a card of the run's software:
 *   A. a friend's phone (not a till) looks at every tap: a drop-off made five minutes after its last look is found at the next read (it
 *      used to wait half an hour), and one look covers both of the card's boxes (it used to be two looks in a row);
 *   B. a till looks first where a payment is short, an owned card's included, whatever its waits: the PIN is asked to put it on and pay;
 *   C. a till pays a covered payment first and looks only once that payment is done (it used to look as soon as the card was let go, while
 *      the payment still waited on the mint);
 *   D. a short payment's look holds the screen about a second at the most (it was four);
 *   E. money only the card's PIN tap can check is offered as MONEY FOUND with no amount: "Money may be waiting.", ADD NOW, ADD LATER;
 *   F. a drop-off box a look found flooded is not looked in again for six hours, even at a phone that looks at every tap (it was looked in
 *      again half an hour on).
 * Every check here fails on Build 29's code.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const kit = require('./flashcard-kit');
const { funded, newCard, OTHER_WORDS } = kit;
const { nativePhone, PHONE_WORDS } = require('./harness');
const { appOn, until, pad, family, card: upCard } = require('./flashcard-ui-kit');

const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const FOURTH = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const FIFTH = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const SIXTH = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const SEVENTH = 'scheme spot photo card baby mountain device kick cradle pact join borrow';
const EIGHTH = 'cat swing flag economy stadium alone churn speed unique patch report train';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const WEEK = 604800;
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const section = async (name, fn) => { if (process.env.MB_ONLY && name.indexOf(process.env.MB_ONLY) < 0) return; try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.stack) || String(e)); } };
const settle = async () => { for (let i = 0; i < 600; i++) await new Promise((r) => setTimeout(r, 0)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let relay = [];
const bech32Bytes = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
/* a phone whose Nostr goes to the shared `relay`: `holder.looks` counts its looks, `holder.during` the looks made while a card payment of
 * this phone's was still on its way (`holder.paying`), `holder.slow` holds each look's answer back that long */
const withRelays = (words, holder) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') { relay.push({ to: bech32Bytes(m.target).slice(2, 34).toString('hex'), body: m.body }); return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') {
      holder.looks = (holder.looks || 0) + 1;
      if ((holder.paying || 0) > 0) holder.during = (holder.during || 0) + 1;
      const wanted = {};
      (m.asks || []).forEach((a) => (a.secrets || []).forEach((s) => { wanted[w.CashuTS.pointFromHex(G).multiply(BigInt('0x' + s)).toHex(true).slice(2).toLowerCase()] = true; }));
      const hits = relay.filter((e) => wanted[e.to]).reverse();
      return new Promise((resolve) => {
        let i = 0;
        const next = () => { if (i >= hits.length) { resolve(['1', null]); return; } w.FoxyWallet._cardMail(hits[i++].body); setTimeout(next, 0); };
        setTimeout(next, holder.slow || 0);
      });
    }
    return answer(w, m);
  };
  return phone;
};
const phoneAt = async (words, sats, o) => {
  const holder = {};
  const c = await funded(Object.assign({ feePpk: 0, words, phone: withRelays(words, holder) }, o || {}), sats);
  c.holder = holder;
  c.window.__foxyTestHooks = true;
  c.W._cardDelivery(false);
  // (every card payment of this phone counted while it is on its way, for C)
  const pay = c.W.cardPay;
  c.W.cardPay = function () {
    holder.paying = (holder.paying || 0) + 1;
    const p = pay.apply(this, arguments);
    const done = () => { holder.paying -= 1; };
    p.then(done, done);
    return p;
  };
  return c;
};
const later = (c, ms) => { c.window.Date.now = ((real) => () => real() + ms)(c.window.Date.now.bind(c.window.Date)); };
const EXTRA = ['26v-card-delivery.js', '26y-dropoff-pickup.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'build', 'app', f), 'utf8')).join('\n');
function app(ctx, start) {
  const a = appOn(ctx, start);
  const X = new Function('window', 'return class {\n' + EXTRA + '\n};')(ctx.window);
  Object.getOwnPropertyNames(X.prototype).forEach((k) => { if (k !== 'constructor') a[k] = X.prototype[k].bind(a); });
  const x = new X();
  Object.keys(x).forEach((k) => { if (!(k in a)) a[k] = x[k]; });
  a.FC_DP_POLL_MS = 5;
  ctx.W._onCardWaiting = (v) => { if (a.fcPickupOffer) a.fcPickupOffer(v); };
  return a;
}
const owedTo = (S, key) => S.W.cardOwed().filter((r) => r.card === key).reduce((n, r) => n + (Number(r.sats) || 0), 0);
// a maker's load cut at its first LOAD_PROOF: owed on that phone and dropped off in the card's box (tests/card-handback.js)
async function brokenLoad(S, card, sats, pin) {
  const p = pin || '1234';
  const was = owedTo(S, card.key);
  card.tap();
  const read = await S.W.cardLook(card);
  await S.W.cardKeysAsk(card, read, p);
  await S.W.cardPrepare(read, sats);
  S.nfc = card;
  await S.W.cardSession('Hold the card', (link) => { card.leaveBefore('30', 1); return S.W.cardWrite(link, { pin: p }); }).then((r) => r, () => null);
  S.nfc = null;
  await settle(); await settle();
  return owedTo(S, card.key) - was;
}
async function loadCard(S, card, sats, pin) {
  card.tap();
  const read = await S.W.cardLook(card);
  await S.W.cardKeysAsk(card, read, pin);
  await S.W.cardPrepare(read, sats);
  card.tap();
  await S.W.cardWrite(card, { pin });
  await settle();
}
async function payThrough(t, card, pin, done) {
  for (let i = 0; i < 4000 && !done(); i++) {
    if (pad(t)) { card.tap(); pad(t).type(pin); }
    await new Promise((r) => setTimeout(r, 0));
  }
}
// a read of the card with no PIN, and the look after it to its end (or 3 s)
async function readAndWait(P, card) {
  const l0 = P.holder.looks || 0;
  card.tap();
  await P.W.cardLook(card);
  for (let i = 0; i < 300 && (P.holder.looks || 0) === l0; i++) await wait(10);
  await settle(); await settle();
  return (P.holder.looks || 0) - l0;
}
const fam = (a) => family(a);

(async () => {
  relay = [];
  const H = await phoneAt(PHONE_WORDS, 20000);
  const S = await phoneAt(OTHER_WORDS, 8000, { sharedMint: H.mint });
  const owned = async (sats) => {
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
    await loadCard(S, c, sats, '1234');
    return c;
  };

  /* ---- A: a friend's phone looks at every tap ------------------------------------------------------------------------------------ */
  await section('A friend', async () => {
    const T = await phoneAt(THIRD, 0, { sharedMint: H.mint });
    T.W._cardDelivery(true);
    const card = await owned(400);
    const n1 = await readAndWait(T, card);
    ok(n1 === 1 && T.W.cardDropWaiting(card.key).amount === 0, 'A  a friend’s phone reads an owned card: one look, in both its boxes (delivery on), nothing waits yet', String(n1));
    const owedA = await brokenLoad(S, card, 300);
    later(T, 5 * 60 * 1000);
    const n2 = await readAndWait(T, card);
    ok(n2 === 1, 'A  five minutes on, its next read looks again (no ten- or thirty-minute wait at a phone that is not a till)', String(n2));
    ok(owedA === 300 && T.W.cardDropWaiting(card.key).amount === 300, 'A  and finds the drop-off made since', JSON.stringify(T.W.cardDropWaiting(card.key)));
  });

  /* ---- B and C: a till ------------------------------------------------------------------------------------------------------------- */
  await section('B till short', async () => {
    const T = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
    if (T.W.cardDropTill) T.W.cardDropTill(true);
    const card = await owned(400);
    const t = app(T, { screen: 'confirm' });
    // a covered payment first: paid, and the till's look after it finds nothing
    t.asking = 50;
    T.nfc = card;
    card.tap();
    t.payByCard();
    await payThrough(t, card, '1234', () => card.balance() < 400);
    for (let i = 0; i < 200 && !(T.holder.looks > 0); i++) await wait(10);
    await settle(); await settle();
    ok(card.balance() === 350 && T.holder.looks >= 1 && T.W.cardDropWaiting(card.key).amount === 0, 'B  a covered payment at the till: paid, looked after, nothing waits', JSON.stringify({ bal: card.balance(), looks: T.holder.looks }));
    const owed = await brokenLoad(S, card, 300);
    later(T, 5 * 60 * 1000);
    if (upCard(t)) t.dismissCard(t._blockedKind);
    t.state.screen = 'confirm';
    t.asking = 350 + 100;
    const l0 = T.holder.looks;
    card.tap();
    t.payByCard();
    await until('a PIN pad or a refusal', () => !!pad(t) || (!!upCard(t) && upCard(t).title !== 'MONEY WAITING'));
    ok(owed === 300 && T.holder.looks > l0, 'B  short at the till five minutes later: it looks first, an owned card’s boxes too, whatever the till’s waits', JSON.stringify({ looks: T.holder.looks - l0 }));
    ok(!!pad(t) && pad(t).sub === 'To check the money waiting for this card, put it on and pay.', 'B  and asks the PIN to put on what waits and pay', pad(t) ? pad(t).sub : (upCard(t) && upCard(t).all));
    if (pad(t)) {
      card.tap();
      pad(t).type('1234');
      await until('the payment', () => card.balance() !== 350);
      await settle(); await settle();
      ok(card.balance() === 350 + 300 - 450, 'B  in one tap it went on and the payment was made', String(card.balance()));
    }
    T.nfc = null;
  });

  await section('C till covered', async () => {
    const T = await phoneAt(FIFTH, 0, { sharedMint: H.mint });
    if (T.W.cardDropTill) T.W.cardDropTill(true);
    const card = await owned(500);
    const t = app(T, { screen: 'confirm' });
    // the mint answers the payment's swap late: the payment is still on its way well after the card is let go
    T.hang = () => ({ reach: true, answerAfter: 900 });
    T.holder.looks = 0; T.holder.during = 0;
    t.asking = 60;
    T.nfc = card;
    card.tap();
    t.payByCard();
    await payThrough(t, card, '1234', () => card.balance() < 500);
    for (let i = 0; i < 400 && !(T.holder.looks > 0); i++) await wait(10);
    await settle();
    T.hang = null;
    T.nfc = null;
    ok(card.balance() === 440, 'C  a covered payment at the till is paid', String(card.balance()));
    ok(T.holder.looks >= 1 && !T.holder.during, 'C  the look in the card’s boxes comes only once the payment is done, never while it waits on the mint', JSON.stringify({ looks: T.holder.looks, during: T.holder.during }));
  });

  /* ---- D: a short payment's look holds the screen about a second ----------------------------------------------------------------- */
  await section('D cap', async () => {
    const T = await phoneAt(SIXTH, 0, { sharedMint: H.mint });
    const card = await owned(200);
    await brokenLoad(S, card, 300);
    const t = app(T, { screen: 'confirm' });
    // every look answers after 3 s: past the cap, the refusal stands as it always was
    T.holder.slow = 3000;
    t.asking = 400;
    T.nfc = card;
    card.tap();
    t.payByCard();
    await until('LOOKING FOR MONEY WAITING', () => !!upCard(t) && upCard(t).title === 'MONEY WAITING');
    const t0 = Date.now();
    await until('the refusal', () => !!pad(t) || (!!upCard(t) && upCard(t).title !== 'MONEY WAITING'));
    const took = Date.now() - t0;
    ok(!pad(t) && took < 1800, 'D  the look holds the screen about a second at the most; then the refusal stands, nothing asked', took + ' ms');
    T.holder.slow = 0;
    T.nfc = null;
    if (upCard(t)) t.dismissCard(t._blockedKind);
    await wait(3200);
    await settle();
  });

  /* ---- E: money only the PIN tap can check is offered with no amount ------------------------------------------------------------ */
  await section('E unproved', async () => {
    const T = await phoneAt(SEVENTH, 0, { sharedMint: H.mint });
    const card = newCard(S);
    await S.W.cardSetUpFor(card, { pin: '5555' });
    await loadCard(S, card, 500, '5555');
    await brokenLoad(S, card, 200, '5555');
    const t = app(T, { screen: 'confirm' });
    t.asking = 30;
    T.nfc = card;
    card.tap();
    t.payByCard();
    await payThrough(t, card, '5555', () => card.balance() < 500);
    await until('the money found screen', () => !!fam(t) && /MONEY/.test(fam(t).title));
    const f = fam(t);
    ok(f && f.title === 'MONEY FOUND' && f.amount === '' && f.reason === 'Money may be waiting.' && f.has('ADD NOW') && f.has('ADD LATER') && !/200/.test(f.all),
       'E  a drop-off no look could prove: MONEY FOUND, no amount, "Money may be waiting.", ADD NOW or ADD LATER', f && (f.title + ' | ' + f.all + ' | ' + f.amount));
    if (f) f.press('ADD LATER');
    T.nfc = null;
    await settle();
  });

  /* ---- F: a flooded drop-off box is paused for six hours ---------------------------------------------------------------------- */
  await section('F flood', async () => {
    const T = await phoneAt(EIGHTH, 0, { sharedMint: H.mint });
    const card = await owned(100);
    const W = Math.floor(Date.now() / 1000 / WEEK);
    const box = T.W._cardHandOffBox(card.key, W);
    const sha = (s) => crypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest();
    for (let i = 0; i < 130; i++) {
      const m = { v: 1, type: 'foxy-card-handoff', W, j: 0, id: crypto.randomBytes(16).toString('hex'), D: 0, token: 'cashuB' + crypto.randomBytes(8).toString('hex') };
      m.sig = T.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token]))), box.s);
      relay.push({ to: box.Q, body: JSON.stringify(m) });
    }
    const n1 = await readAndWait(T, card);
    ok(n1 === 1, 'F  a read looks in the flooded drop-off box once', String(n1));
    later(T, 31 * 60 * 1000);
    const n2 = await readAndWait(T, card);
    ok(n2 === 0, 'F  half an hour on, at a phone that looks every tap, that box is not looked in again (six hours’ pause)', String(n2));
    later(T, 6 * 3600 * 1000);
    const n3 = await readAndWait(T, card);
    ok(n3 === 1, 'F  and six hours on it is looked in again', String(n3));
  });

  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' FAILED' : '\nall card-mailbox-rules checks pass');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
