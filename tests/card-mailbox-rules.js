'use strict';
/* card-mailbox-rules.js — when a phone looks in a card's boxes for money waiting for it (the keeper's decision of 2026-12-02, option D
 * amended; 08l-dropoff-pickup.js `cdpReadLook`, `cdpLookBoth`, `cdpLook`, and 26y-dropoff-pickup.js `fcDpShort`, `fcDpFound`).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/card-mailbox-rules.js
 *
 * Held, each on a card of the run's software:
 *   A. a friend's phone (not a till) looks at every tap: a drop-off made five minutes after its last look is found at the next read (it
 *      used to wait half an hour);
 *   B. a till looks first where a payment is short, an owned card's included, whatever its waits: the PIN is asked to put it on and pay;
 *   C. a till pays a covered payment first and looks only once that payment is done (it used to look as soon as the card was let go, while
 *      the payment still waited on the mint);
 *   D. a short payment's look holds the screen about a second at the most (it was four);
 *   E. money only the card's PIN tap can check is offered as MONEY FOUND with no amount: "Money may be waiting.", ADD NOW, ADD LATER;
 *   F. a drop-off box a look found flooded is not looked in again for six hours, even at a phone that looks at every tap (it was looked in
 *      again half an hour on);
 *   G. money found for a card that is on the card since (its maker put it on) is no longer said to wait, and a till asks no PIN for it
 *      (review of b30 M1);
 *   H. a drop-off found once and not found again is offered for an hour from its own find, however many looks come after (M1);
 *   I. a drop-off the mint says SPENT at a later look is no longer offered (M1);
 *   J. where both of a card's boxes are due, the look covers both, one after the other, each its own request: never the hand-off box's
 *      REQ beside box 0's in one request to one relay (review of b30 M2: a relay that saw both together, working with a merchant that
 *      read the card, could tie the owner's sends to the card); and each names its box to the phone, which asks box 0 at another relay
 *      than the hand-off look just before it where there is one (review of b30 mailbox-fix L-c);
 *   K. a drop-off for an owned card that a till put on in a short payment: the owner's phone, which had found it, stops saying it waits
 *      at its next read of the card (review of b30 L1: nothing tells the owner sooner; the pieces stay UNSPENT at the mint on the card);
 *   L. a read with no proof of the card's key (a payment's) that lists a drop-off's pieces (a pretend card with the real one's key)
 *      hides that drop-off no longer than its own look: the next read of the real card offers it again (review of b30 mailbox-fix L-b).
 *   M. the keeper's decision 5 of 2026-12-03, option B ("Always. Any phone collects an owned card's waiting money at any tap."): a
 *      friend's phone (not a till) that takes a covered payment from an owned card offers what waits for it once paid, a drop-off and the
 *      owner's own send (delivery on) alike, dated pieces locked to the card with the owner's refund key; ADD NOW, the card's PIN and one
 *      tap put all of it on with no word from the owner's phone. The owner's phone, which had found it waiting, sees it on the card at its
 *      next read and no longer as waiting (its send on the card, MY CARDS saying what the card holds, nothing counted twice), and the
 *      maker's own next PIN tap writes nothing twice and ends its owed row. Both fail on the code before that decision (it offered
 *      nothing for another phone's card unless a payment was short).
 *   N. on a friend's phone, money for an owned card that is all its owner's sends shows an amount only where every piece is held to the
 *      card's keys for its date (review of b30 mailbox-owned L1). Each send has a date of its own, whose keys only the owner's phone
 *      (from c) or the card under its PIN can give: so a friend's phone says "Money may be waiting." with no amount, alone or beside a
 *      drop-off, until the PIN tap checks it.
 *   O. a message in an owned card's box 0 under its owner's mark whose pieces are locked to another card's keys is never said with an
 *      amount at a friend's phone: left where it knows the card's keys for the date, and said with no amount where it does not (review of
 *      b30 mailbox-owned L1: the owner's mark alone made it "₿200 Waiting to go onto this card.");
 *   P. a till never shows the amount of an owner's waiting money: "Money may be waiting." there, the PIN pad with no amount (L2, POS-H4).
 * B and C also check that the till holds what it was paid (review of b30 mailbox-fix L-a: with a till on another phone's words, the mint
 * refused its outputs and the card's balance alone said paid).
 * Every check of A to F fails on Build 29's code, and G to I on the first b30 mailbox commit's.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const kit = require('./flashcard-kit');
const { funded, newCard, OTHER_WORDS } = kit;
const { nativePhone, PHONE_WORDS } = require('./harness');
const { appOn, until, pad, family, card: upCard } = require('./flashcard-ui-kit');

const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
// (the tills' words are their own: a till on a seed another phone of the shared mint already used would have its first outputs refused
// by the mint as already signed, and B and C would pass on the card's balance alone; review of b30 mailbox-fix L-a)
const FOURTH = 'jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge';
const FIFTH = 'vessel ladder alter error federal sibling chat ability sun glass valve picture';
const SIXTH = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const SEVENTH = 'scheme spot photo card baby mountain device kick cradle pact join borrow';
const EIGHTH = 'cat swing flag economy stadium alone churn speed unique patch report train';
const NINTH = 'void come effort suffer camp survey warrior heavy shoot primary clutch crush';
const TENTH = 'panda eyebrow bullet gorilla call smoke muffin taste mesh discover soft ostrich';
const ELEVENTH = 'dignity pass list indicate nasty swamp pool script soccer toe leaf photo';
const TWELFTH = 'hamster diagram private dutch cause delay private meat slide toddler razor book';
const THIRTEENTH = 'ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic';
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'utf8') : p)))).digest();
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const inboxName = (c, W) => sha('CashuCard/inbox', Buffer.from(c, 'hex'), u32(W)).toString('hex');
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
      // (each look's secrets, one list a look: whether one request named two boxes' kinds, A)
      (holder.asked = holder.asked || []).push([].concat.apply([], (m.asks || []).map((a) => a.secrets || [])));
      // (and which box each look says it is in, for the phone to keep the two at different relays, J)
      (holder.boxOf = holder.boxOf || []).push(m.box);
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
// a read of the card with no PIN, and the looks after it to their end (or 3 s): a second look one after the first is waited for too
async function readAndWait(P, card, how) {
  const l0 = P.holder.looks || 0;
  card.tap();
  await P.W.cardLook(card, how);
  for (let i = 0; i < 300 && (P.holder.looks || 0) === l0; i++) await wait(10);
  for (let quiet = 0, n = P.holder.looks || 0; quiet < 20; quiet++) {
    await settle(); await wait(10);
    if ((P.holder.looks || 0) !== n) { n = P.holder.looks || 0; quiet = 0; }
  }
  await settle(); await settle();
  return (P.holder.looks || 0) - l0;
}
// the secrets of a card's hand-off boxes of this week and the two before (08j-card-delivery.js `cdHandOffPrep`)
const handSecrets = (P, key) => {
  const W0 = Math.floor(Date.now() / 1000 / WEEK);
  const out = {};
  for (let k = 0; k < 4; k++) { const b = P.W._cardHandOffBox(key, W0 - k); if (b) out[b.b] = true; }
  return out;
};
const fam = (a) => family(a);

(async () => {
  relay = [];
  const H = await phoneAt(PHONE_WORDS, 20000);
  // (enough for every section's loads, M to P included)
  const S = await phoneAt(OTHER_WORDS, 12000, { sharedMint: H.mint });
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
    for (let i = 0; i < 300 && (await T.W.balanceSats()) < 50; i++) await wait(10);
    const tillB1 = await T.W.balanceSats();
    ok(card.balance() === 350 && tillB1 === 50 && T.holder.looks >= 1 && T.W.cardDropWaiting(card.key).amount === 0, 'B  a covered payment at the till: paid (the till holds the 50), looked after, nothing waits', JSON.stringify({ bal: card.balance(), till: tillB1, looks: T.holder.looks }));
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
      for (let i = 0; i < 300 && (await T.W.balanceSats()) < 500; i++) await wait(10);
      const tillB2 = await T.W.balanceSats();
      ok(card.balance() === 350 + 300 - 450 && tillB2 === 50 + 450, 'B  in one tap it went on and the payment was made (the till holds the 450 too)', JSON.stringify({ card: card.balance(), till: tillB2 }));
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
    for (let i = 0; i < 300 && (await T.W.balanceSats()) < 60; i++) await wait(10);
    const tillC = await T.W.balanceSats();
    ok(card.balance() === 440 && tillC === 60, 'C  a covered payment at the till is paid (the till holds the 60)', JSON.stringify({ card: card.balance(), till: tillC }));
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

  /* ---- G: money on the card since is not offered, and a till asks no PIN for it (review of b30 M1) ----------------------------- */
  await section('G on the card since', async () => {
    const T = await phoneAt(SEVENTH, 0, { sharedMint: H.mint });
    const card = await owned(400);
    await readAndWait(T, card);
    const owedA = await brokenLoad(S, card, 300);
    later(T, 5 * 60 * 1000);
    await readAndWait(T, card);
    const w1 = T.W.cardDropWaiting(card.key);
    ok(owedA === 300 && w1.amount === 300, 'G  a friend’s phone finds the 300 the maker dropped off', JSON.stringify(w1));
    // the maker puts its own drop-off on the card: the mint's fresh word, then its PIN tap
    await S.W.cardHandOffFresh(card.key);
    card.tap();
    await S.W.cardWrite(card, { pin: '1234' }).then((r) => r, () => null);
    await settle(); await settle();
    ok(card.balance() === 700, 'G  the maker put it on: the card holds 700', String(card.balance()));
    later(T, 10 * 60 * 1000);
    await readAndWait(T, card);
    const w2 = T.W.cardDropWaiting(card.key);
    ok(w2.amount === 0, 'G  at the friend’s next read, what is on the card is no longer said to wait', JSON.stringify(w2));
    T.W.cardDropTill(true);
    const t = app(T, { screen: 'confirm' });
    t.asking = 800;
    T.nfc = card;
    card.tap();
    t.payByCard();
    await until('a PIN pad or a refusal', () => !!pad(t) || (!!upCard(t) && upCard(t).title !== 'MONEY WAITING'));
    ok(!pad(t) && card.balance() === 700, 'G  an 800 payment on the 700 card at a till: refused, no PIN asked for money that is on the card already', pad(t) ? 'PIN ASKED: ' + pad(t).sub : String(upCard(t) && upCard(t).title));
    if (upCard(t)) t.dismissCard(t._blockedKind);
    T.W.cardDropTill(false);
    T.nfc = null;
  });

  /* ---- H: a find is kept for an hour from its own find (review of b30 M1) ------------------------------------------------------- */
  await section('H own time', async () => {
    const T = await phoneAt(EIGHTH, 0, { sharedMint: H.mint });
    const card = await owned(100);
    await readAndWait(T, card);
    await brokenLoad(S, card, 300);
    later(T, 5 * 60 * 1000);
    await readAndWait(T, card);
    ok(T.W.cardDropWaiting(card.key).amount === 300, 'H  a friend’s phone finds the 300 dropped off', JSON.stringify(T.W.cardDropWaiting(card.key)));
    // the relay no longer gives the drop-off (it let it go): later looks find nothing new
    const hs = {};
    const W0 = Math.floor(Date.now() / 1000 / WEEK);
    for (let k = 0; k < 4; k++) hs[T.W._cardHandOffBox(card.key, W0 - k).Q] = true;
    relay = relay.filter((e) => !hs[e.to]);
    later(T, 30 * 60 * 1000);
    const nA = await readAndWait(T, card);
    ok(nA >= 1 && T.W.cardDropWaiting(card.key).amount === 300, 'H  half an hour on, a look finds nothing new and the earlier find still waits', JSON.stringify({ nA, w: T.W.cardDropWaiting(card.key) }));
    later(T, 31 * 60 * 1000);
    const nB = await readAndWait(T, card);
    ok(nB >= 1 && T.W.cardDropWaiting(card.key).amount === 0, 'H  an hour after its own find it is let go, though a look came in between', JSON.stringify({ nB, w: T.W.cardDropWaiting(card.key) }));
  });

  /* ---- I: what the mint says SPENT at a later look is let go (review of b30 M1) -------------------------------------------------- */
  await section('I spent', async () => {
    const T = await phoneAt(SIXTH, 0, { sharedMint: H.mint });
    const card = await owned(100);
    await readAndWait(T, card);
    await brokenLoad(S, card, 300);
    later(T, 5 * 60 * 1000);
    await readAndWait(T, card);
    ok(T.W.cardDropWaiting(card.key).amount === 300, 'I  a friend’s phone finds the 300 dropped off', JSON.stringify(T.W.cardDropWaiting(card.key)));
    // the mint says every piece asked about is SPENT now
    T.fate = (m) => (/\/v1\/checkstate$/.test(new URL(m.url).pathname) ? T.mint.handle(m).replace(/"UNSPENT"/g, '"SPENT"') : null);
    later(T, 5 * 60 * 1000);
    await readAndWait(T, card);
    T.fate = null;
    ok(T.W.cardDropWaiting(card.key).amount === 0, 'I  at the next look the mint says SPENT: no longer offered', JSON.stringify(T.W.cardDropWaiting(card.key)));
  });

  /* ---- J: two boxes, two requests (review of b30 M2) ------------------------------------------------------------------------------ */
  await section('J two requests', async () => {
    kit.cardDeliveryOn();
    const H2 = await phoneAt(FIFTH, 20000);
    H2.W._cardDelivery(true);
    const T = await phoneAt(FOURTH, 0, { sharedMint: H2.mint });
    T.W._cardDelivery(true);
    // (a card's box 0 is read only from a card whose clock was set: both phones hold a block header, as tests/card-delivery.js)
    const tip = Math.floor(Date.now() / 1000) - 600;
    [H2, T].forEach((c) => { c.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: kit.mineHeader(tip, kit.CHEAP), at: Date.now(), height: 800000 + (tip % 1000) })); c.W._cardProofMs = 0; });
    const card = newCard(H2, undefined, { floorBits: kit.CHEAP });
    await H2.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H2.W.cardSeenNote(await H2.W.cardLook(card, { mine: true }));
    await loadCard(H2, card, 300, '1234');
    T.holder.asked = []; T.holder.boxOf = [];
    const n = await readAndWait(T, card);
    const hs = handSecrets(T, card.key);
    const kinds = T.holder.asked.map((list) => ({ hand: list.some((x) => hs[x]), box0: list.some((x) => !hs[x]) }));
    ok(n >= 2 && kinds.some((k) => k.hand) && kinds.some((k) => k.box0), 'J  a friend’s phone reads a card whose boxes are both due: both looked in', JSON.stringify({ n, kinds }));
    ok(kinds.length > 0 && kinds.every((k) => k.hand !== k.box0), 'J  each request names one box’s kind only: the hand-off box never beside box 0 at one relay', JSON.stringify(kinds));
    // (each says which box it is in, so the phone makes box 0's at a relay other than the hand-off look's just before, L-c)
    const saidBox = kinds.map((k, i) => (k.hand ? 'hand' : 'zero') === T.holder.boxOf[i]);
    ok(kinds.length > 0 && saidBox.every(Boolean), 'J  each look tells the phone which box it is in, for box 0 to be asked at another relay than the hand-off box', JSON.stringify(T.holder.boxOf));
  });

  /* ---- K: the owner's phone learns at its next read that a till put the drop-off on (review of b30 L1) ----------------------------- */
  await section('K owner learns', async () => {
    const T = await phoneAt(THIRD, 0, { sharedMint: H.mint });
    T.W.cardDropTill(true);
    const card = await owned(200);
    await brokenLoad(S, card, 300);
    H.window.Date.now = ((real) => () => real() + 6 * 60 * 1000)(H.window.Date.now.bind(H.window.Date));
    await H.W._cardDropOnConnect();
    for (let i = 0; i < 300 && H.W.cardDropWaiting(card.key).amount === 0; i++) await wait(10);
    ok(H.W.cardDropWaiting(card.key).amount === 300, 'K  the owner’s phone finds the 300 dropped off for its card', JSON.stringify(H.W.cardDropWaiting(card.key)));
    // a till, short: puts it on and pays in one tap
    const t = app(T, { screen: 'confirm' });
    t.asking = 400;
    T.nfc = card;
    card.tap();
    t.payByCard();
    await until('a PIN pad or a refusal', () => !!pad(t) || (!!upCard(t) && upCard(t).title !== 'MONEY WAITING'));
    if (pad(t)) { card.tap(); pad(t).type('1234'); await until('the payment', () => card.balance() !== 200); }
    await settle(); await settle();
    T.nfc = null;
    T.W.cardDropTill(false);
    ok(card.balance() === 100, 'K  the till put it on and was paid 400', String(card.balance()));
    ok(H.W.cardDropWaiting(card.key).amount === 300, 'K  the owner’s phone has not been told yet (it learns at its next read)', JSON.stringify(H.W.cardDropWaiting(card.key)));
    await readAndWait(H, card);
    ok(H.W.cardDropWaiting(card.key).amount === 0, 'K  at its next read of the card, the owner’s phone no longer says it waits', JSON.stringify(H.W.cardDropWaiting(card.key)));
  });

  /* ---- L: a read with no proof adds nothing that lasts to what is known on the card (review of b30 mailbox-fix L-b) ---------------- */
  await section('L unproved read', async () => {
    const T = await phoneAt(NINTH, 0, { sharedMint: H.mint });
    const card = await owned(400);
    await readAndWait(T, card);
    const owedL = await brokenLoad(S, card, 300);
    later(T, 5 * 60 * 1000);
    await readAndWait(T, card);
    ok(owedL === 300 && T.W.cardDropWaiting(card.key).amount === 300, 'L  a friend’s phone finds the 300 dropped off', JSON.stringify(T.W.cardDropWaiting(card.key)));
    // a pretend card with the real one's key that lists the drop-off's pieces (here a copy, the maker's pieces put on it alone)
    const fake = card.copy();
    await S.W.cardHandOffFresh(card.key);
    fake.tap();
    await S.W.cardWrite(fake, { pin: '1234' }).then((r) => r, () => null);
    await settle(); await settle();
    ok(fake.balance() === 700 && card.balance() === 400, 'L  the pretend card lists the 300; the real one does not hold it', JSON.stringify({ fake: fake.balance(), real: card.balance() }));
    // read with no proof, as a payment reads a card
    later(T, 60 * 1000);
    await readAndWait(T, fake, { noAuth: true });
    // (and the look after the next read hears nothing: what was found is still held, not dropped for the read with no proof)
    const box = relay;
    relay = [];
    later(T, 60 * 1000);
    await readAndWait(T, card);
    relay = box;
    ok(T.W.cardDropWaiting(card.key).amount === 300, 'L  the next read of the real card offers the 300 again: the read with no proof did not hide it for the session',
       JSON.stringify(T.W.cardDropWaiting(card.key)));
  });

  /* ---- M: a friend's phone collects an owned card's waiting money at a covered tap (the keeper, 2026-12-03, decision 5 option B) ---- */
  await section('M friend collects', async () => {
    kit.cardDeliveryOn();
    const T = await phoneAt(TENTH, 0, { sharedMint: H.mint });
    T.W._cardDelivery(true);
    H.W._cardDelivery(true);
    // (a card's box 0 is read only from a card whose clock was set: the phones hold a block header, as J and tests/card-delivery.js)
    const tip = Math.floor(Date.now() / 1000) - 600;
    [H, S, T].forEach((c) => { c.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: kit.mineHeader(tip, kit.CHEAP), at: Date.now(), height: 800000 + (tip % 1000) })); c.W._cardProofMs = 0; });
    const card = newCard(H, undefined, { floorBits: kit.CHEAP });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    await loadCard(S, card, 400, '1234');
    const owedM = await brokenLoad(S, card, 300);
    await H.W.cardDropSend(card.key, 200, { unit: 'sat' });
    await settle();
    const sent = () => H.W.cardDropRows().filter((r) => r.card === card.key);
    const hb = await H.W.balanceSats();
    // the owner's phone finds both waiting
    later(H, 6 * 60 * 1000);
    await H.W._cardDropOnConnect();
    for (let i = 0; i < 300 && H.W.cardDropWaiting(card.key).amount < 500; i++) await wait(10);
    ok(owedM === 300 && H.W.cardDropWaiting(card.key).amount === 500 && sent().length === 1 && sent()[0].state === 'out',
       'M  the owner’s phone finds 500 waiting for its card: the maker’s 300 drop-off and its own 200 send', JSON.stringify({ owedM, w: H.W.cardDropWaiting(card.key), sent: sent().map((r) => r.state) }));
    // a friend's phone, not a till: a covered payment of 50
    const t = app(T, { screen: 'confirm' });
    t.asking = 50;
    T.nfc = card;
    card.tap();
    t.payByCard();
    await payThrough(t, card, '1234', () => card.balance() < 400);
    for (let i = 0; i < 300 && (await T.W.balanceSats()) < 50; i++) await wait(10);
    await until('the money found screen', () => !!fam(t) && fam(t).title === 'MONEY FOUND');
    const f = fam(t);
    const wT = T.W.cardDropWaiting(card.key);
    ok(card.balance() === 350 && (await T.W.balanceSats()) === 50 && T.W.cardDropOwner(card.key) === 'owned' && wT.amount === 500 && f && f.has('ADD NOW') && f.has('ADD LATER'),
       'M  a friend’s phone paid 50 by an owned card, then offers the 500 waiting for it: MONEY FOUND, ADD NOW or ADD LATER',
       JSON.stringify({ card: card.balance(), who: T.W.cardDropOwner(card.key), w: wT, f: f && f.all }));
    if (f) {
      f.press('ADD NOW');
      await until('the PIN pad', () => !!pad(t));
      card.tap();
      pad(t).type('1234');
      for (let i = 0; i < 600 && card.balance() === 350; i++) await wait(10);
      await settle(); await settle();
    }
    T.nfc = null;
    ok(card.balance() === 850 && T.W.cardDropWaiting(card.key).amount === 0 && (await T.W.balanceSats()) === 50,
       'M  ADD NOW, the PIN and one tap at the friend’s phone put all 500 on the card (the drop-off and the owner’s send): nothing waits there now, and none of it is the friend’s',
       JSON.stringify({ card: card.balance(), w: T.W.cardDropWaiting(card.key), friend: await T.W.balanceSats() }));
    // the owner's phone, which had it as waiting: at its next read, on the card and no longer waiting, counted once
    ok(H.W.cardDropWaiting(card.key).amount === 500, 'M  the owner’s phone has not been told yet (it learns at its next read)', JSON.stringify(H.W.cardDropWaiting(card.key)));
    later(H, 10 * 60 * 1000);
    await readAndWait(H, card, { mine: true });
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    await settle(); await settle();
    const a = app(H, { screen: 'home' });
    const row = H.W.cardsMine().filter((r) => r.key === card.key)[0];
    const warn = row && a.myCardWarn ? (a.myCardWarn(row, Math.floor(Date.now() / 1000)) || {}).text : '';
    const seenSat = ((H.W.cardSeen(card.key) || {}).sat || 0);
    ok(H.W.cardDropWaiting(card.key).amount === 0 && seenSat === 850 && sent().length === 1 && sent()[0].state === 'oncard' && warn !== 'Money waiting for your card. Tap it to add.'
       && (await H.W.balanceSats()) === hb,
       'M  at its next read the owner’s phone shows it on the card (850), not as waiting: its send is on the card, MY CARDS says nothing waits, nothing counted twice',
       JSON.stringify({ w: H.W.cardDropWaiting(card.key), seenSat, sent: sent().map((r) => r.state), warn, owner: (await H.W.balanceSats()) - hb }));
    // the maker's own next PIN tap: nothing written twice, its owed row ends
    await S.W.cardHandOffFresh(card.key);
    card.tap();
    await S.W.cardWrite(card, { pin: '1234' }).then((r) => r, () => null);
    await settle(); await settle();
    ok(card.balance() === 850 && owedTo(S, card.key) === 0, 'M  the maker’s next PIN tap writes nothing twice and its owed row ends', JSON.stringify({ card: card.balance(), owed: owedTo(S, card.key) }));
    H.W._cardDelivery(false);
  });

  /* ---- N: the proved part's amount on a friend's phone (owner sends under the owner's mark) ---------------------------------------- */
  await section('N proved amount', async () => {
    kit.cardDeliveryOn();
    const T = await phoneAt(ELEVENTH, 0, { sharedMint: H.mint });
    T.W._cardDelivery(true);
    H.W._cardDelivery(true);
    const tip = Math.floor(Date.now() / 1000) - 600;
    [H, S, T].forEach((c) => { c.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: kit.mineHeader(tip, kit.CHEAP), at: Date.now(), height: 800000 + (tip % 1000) })); c.W._cardProofMs = 0; });
    const card = newCard(H, undefined, { floorBits: kit.CHEAP });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    await loadCard(S, card, 400, '1234');
    await H.W.cardDropSend(card.key, 200, { unit: 'sat' });
    await settle();
    const t = app(T, { screen: 'confirm' });
    const payFound = async (bal) => {
      t.state.screen = 'confirm';
      t.asking = 10;
      T.nfc = card;
      card.tap();
      t.payByCard();
      await payThrough(t, card, '1234', () => card.balance() < bal);
      await until('the money found screen', () => !!fam(t) && fam(t).title === 'MONEY FOUND');
      return fam(t);
    };
    // only the owner's send: its amount, as proved
    const f1 = await payFound(400);
    ok(f1 && f1.amount === '' && f1.reason === 'Money may be waiting.' && f1.has('ADD NOW') && (T.W.cardDropWaiting(card.key).proved || {}).amount === 0,
       'N  a friend’s phone that cannot hold an owner’s send to the card’s keys for its date says no amount: "Money may be waiting."', f1 && (f1.amount + ' | ' + f1.all));
    if (f1) f1.press('ADD LATER');
    await settle();
    // and a drop-off beside it: the proved 200, and more may be waiting
    later(T, 2 * 60 * 1000);
    await brokenLoad(S, card, 300);
    const f2 = await payFound(390);
    ok(f2 && f2.amount === '' && f2.reason === 'Money may be waiting.' && !/200|500/.test(f2.all),
       'N  and with a drop-off beside it: still no amount, "Money may be waiting."', f2 && (f2.amount + ' | ' + f2.all));
    if (f2) f2.press('ADD LATER');
    T.nfc = null;
    await settle();
    H.W._cardDelivery(false);
  });

  // an owned card of H's with a clock, delivery on at H and `P`, loaded by S (as N)
  const clockCard = async (P, sats) => {
    kit.cardDeliveryOn();
    P.W._cardDelivery(true);
    H.W._cardDelivery(true);
    const tip = Math.floor(Date.now() / 1000) - 600;
    [H, S, P].forEach((c) => { c.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: kit.mineHeader(tip, kit.CHEAP), at: Date.now(), height: 800000 + (tip % 1000) })); c.W._cardProofMs = 0; });
    const card = newCard(H, undefined, { floorBits: kit.CHEAP });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    await loadCard(S, card, sats, '1234');
    return { card, tip };
  };
  // a covered payment of 10 by `card` at `t`, to its MONEY FOUND (or 3 s with none)
  const payLook = async (P, t, card) => {
    const bal = card.balance();
    t.state.screen = 'confirm';
    t.asking = 10;
    P.nfc = card;
    card.tap();
    t.payByCard();
    await payThrough(t, card, '1234', () => card.balance() < bal);
    for (let i = 0; i < 300 && !(fam(t) && fam(t).title === 'MONEY FOUND'); i++) await wait(10);
    P.nfc = null;
    return fam(t) && fam(t).title === 'MONEY FOUND' ? fam(t) : null;
  };

  /* ---- O: box 0 under the owner's mark, pieces locked to another card (review of b30 mailbox-owned L1) ------------------------------ */
  await section('O other keys', async () => {
    const T = await phoneAt(TWELFTH, 0, { sharedMint: H.mint });
    const { card, tip } = await clockCard(T, 400);
    const card2 = newCard(H, undefined, { floorBits: kit.CHEAP });
    await H.W.cardSetUp(card2, { pin: '4321', recoverable: true });
    const before = relay.length;
    const s2 = await H.W.cardDropSend(card2.key, 200, { unit: 'sat' });
    await settle();
    // card2's send, moved into card's box 0 and marked by card's owner (an owner's bug, or a maker posting ecash locked elsewhere)
    const body = relay.slice(before).map((e) => JSON.parse(e.body)).filter((j) => j.id === s2.id && j.type === 'foxy-card-drop')[0];
    const W = Math.floor(tip / WEEK);
    const boxA = H.W._cardBox(inboxName(card.state.c, W), 0);
    const moved = Object.assign({}, body, { W, j: 0 });
    const digest = sha(JSON.stringify([moved.v, moved.type, moved.W, moved.j, moved.id, moved.D, moved.token]));
    moved.sig = H.window.CashuTS.schnorrSignDigest(new Uint8Array(digest), boxA.s);
    moved.own = H.window.CashuTS.schnorrSignDigest(new Uint8Array(sha('foxy-card-owner-v1', digest)), await H.W._cardOwnerKey(card.key));
    relay.push({ to: boxA.Q, body: JSON.stringify(moved) });
    const t = app(T, { screen: 'confirm' });
    const f = await payLook(T, t, card);
    const w = T.W.cardDropWaiting(card.key);
    ok(!!body && !(f && f.amount) && !((w.proved || {}).amount > 0),
       'O  pieces under the owner’s mark but locked to another card’s keys: never said with an amount at a friend’s phone',
       JSON.stringify({ posted: !!body, f: f && (f.amount + ' | ' + f.all), w }));
    if (f) f.press('ADD LATER');
    await settle();
    H.W._cardDelivery(false);
  });

  /* ---- P: a till never shows an owner's waiting amount (review of b30 mailbox-owned L2, POS-H4) ----------------------------------- */
  await section('P till no amount', async () => {
    const T = await phoneAt(THIRTEENTH, 0, { sharedMint: H.mint });
    const { card } = await clockCard(T, 400);
    await H.W.cardDropSend(card.key, 200, { unit: 'sat' });
    await settle();
    T.W.cardDropTill(true);
    const t = app(T, { screen: 'confirm' });
    t.state.till = { role: 'cashier', since: Date.now() };
    const f = await payLook(T, t, card);
    ok(!!f && f.amount === '' && f.reason === 'Money may be waiting.' && !/200/.test(f.all), 'P  at a till, an owner’s 200 sent to its card: MONEY FOUND with no amount, "Money may be waiting."', f && (f.amount + ' | ' + f.all));
    if (f) {
      f.press('ADD NOW');
      await until('the PIN pad', () => !!pad(t));
      ok(!!pad(t) && !/200/.test(pad(t).sub), 'P  and the PIN pad says no amount either', pad(t) && pad(t).sub);
      if (pad(t)) { T.nfc = card; card.tap(); pad(t).type('1234'); for (let i = 0; i < 600 && card.balance() < 590; i++) await wait(10); T.nfc = null; }
    }
    ok(card.balance() === 590, 'P  ADD NOW puts it on the card as anywhere else', String(card.balance()));
    T.W.cardDropTill(false);
    H.W._cardDelivery(false);
  });

  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' FAILED' : '\nall card-mailbox-rules checks pass');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
