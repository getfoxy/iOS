'use strict';
/* flashcard-dropoff-pickup.js — who picks up money waiting for a card, and when (the keeper's rules, 2026-11-27).
 *
 *     node tests/flashcard-dropoff-pickup.js
 *     FOXY_CARD_VERSION=3.1 node tests/flashcard-dropoff-pickup.js
 *
 * Money waiting for a card: what another phone made for it and could not write, dropped off in the card's box (a change tail, switch
 * CARD_HANDOFF, on as Foxy ships), and money its owner sent it for pickup (switch CARD_DELIVERY). Every part runs twice: with the
 * delivery switch off, as build 3 ships, and on, as build 4 will (the drop-offs and the owner's own sends together). The app's card parts
 * (flashcard-ui-kit.js) with 26v-card-delivery.js and 26y-dropoff-pickup.js, the real wallet, a test mint and the model of the card. Held:
 *   1. the owner's phone, at a connect: MONEY WAITING for its card, ADD IT NOW, the PIN, the tap, ON THE CARD over the card's screen;
 *      LATER keeps it waiting, MY CARDS says so, and the tile offers it again;
 *   2. an owned card at another phone's payment: short and covered (put on first, in the payment's tap, and paid), short and not covered
 *      (refused as before, nothing picked up), not short (offered once paid, as for a card with no owner: the keeper's decision 5 of
 *      2026-12-03, option B; it was left alone, nothing offered);
 *   3. a card with no owner: needed (put on first and paid), not needed (offered after the payment, CHECK, the PIN, the tap), LATER;
 *   4. an offline till never looks; two cards: a pickup for one never writes the other; the mint saying spent writes nothing; a card lifted
 *      mid-pickup leaves what did not go on waiting. Books off by nothing at every step.
 */
const fs = require('fs');
const path = require('path');
const kit = require('./flashcard-kit');
const { funded, newCard, OTHER_WORDS } = kit;
const { nativePhone, PHONE_WORDS } = require('./harness');
const { appOn, until, pad, family, card: upCard } = require('./flashcard-ui-kit');

const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const FOURTH = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const section = async (name, fn) => { if (process.env.DP_ONLY && name.indexOf(process.env.DP_ONLY) < 0) return; try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.stack) || String(e)); } };
const settle = async () => { for (let i = 0; i < 600; i++) await new Promise((r) => setTimeout(r, 0)); };
let relay = [];
let deliveryWanted = false;
const bech32Bytes = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
// a phone whose Nostr goes to the shared `relay`; `holder.looks` counts its looks in boxes
const withRelays = (words, holder) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') { relay.push({ to: bech32Bytes(m.target).slice(2, 34).toString('hex'), body: m.body }); return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') {
      holder.looks = (holder.looks || 0) + 1;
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
  c.holder = holder;
  c.window.__foxyTestHooks = true;
  // (each pass sets the delivery switch itself: build 4 turns it on by default, so the off pass turns it off, red team L2)
  c.W._cardDelivery(deliveryWanted);
  return c;
};
const EXTRA = ['26v-card-delivery.js', '26y-dropoff-pickup.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'build', 'app', f), 'utf8')).join('\n');
// the card parts with these two files' methods; the wallet's word that money waits goes to the app, as 15-paid-wake-keyboard.js has it
function app(ctx, start) {
  const a = appOn(ctx, start);
  const X = new Function('window', 'return class {\n' + EXTRA + '\n};')(ctx.window);
  Object.getOwnPropertyNames(X.prototype).forEach((k) => { if (k !== 'constructor') a[k] = X.prototype[k].bind(a); });
  // (the class fields of those files)
  const x = new X();
  Object.keys(x).forEach((k) => { if (!(k in a)) a[k] = x[k]; });
  a.FC_DP_POLL_MS = 5;
  ctx.W._onCardWaiting = (v) => { if (a.fcPickupOffer) a.fcPickupOffer(v); };
  return a;
}

/* A maker's load for `card` (under its PIN, keys asked in the first tap), its final write cut at its first LOAD_PROOF: owed on that phone,
 * and dropped off in the card's box once the card is let go (tests/card-handback.js). */
const owedTo = (S, key) => S.W.cardOwed().filter((r) => r.card === key).reduce((n, r) => n + (Number(r.sats) || 0), 0);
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
// a load that goes on whole
async function loadCard(S, card, sats, pin) {
  card.tap();
  const read = await S.W.cardLook(card);
  await S.W.cardKeysAsk(card, read, pin);
  await S.W.cardPrepare(read, sats);
  card.tap();
  await S.W.cardWrite(card, { pin });
  await settle();
}
// a payment's taps: the PIN typed wherever the pad comes up, until `done`
async function payThrough(t, card, pin, done) {
  for (let i = 0; i < 4000 && !done(); i++) {
    if (pad(t)) { card.tap(); pad(t).type(pin); }
    await new Promise((r) => setTimeout(r, 0));
  }
}
const handOffs = () => relay.filter((e) => { try { return JSON.parse(e.body).type === 'foxy-card-handoff'; } catch (x) { return false; } });
/* What the phones hold, what every card holds, and what waits for each card as `viewer` sees it (money that is no phone's and on no card
 * yet): off by nothing at every step, nothing lost and nothing twice. */
const books = async (phones, cards, viewer) => {
  let n = 0;
  for (const p of phones) n += await p.W.balanceSats();
  cards.forEach((c) => { n += c.balance() + (viewer ? viewer.W.cardDropWaiting(c.key).amount : 0); });
  return n;
};
const fam = (a) => family(a);
const famUp = (a, title) => until('the screen ' + title, () => !!fam(a) && fam(a).title === title);

async function run(delivery) {
  relay = [];
  deliveryWanted = delivery;
  const tag = delivery ? '[delivery on] ' : '[delivery off] ';
  const H = await phoneAt(PHONE_WORDS, 20000);
  const S = await phoneAt(OTHER_WORDS, 6000, { sharedMint: H.mint });
  const T = await phoneAt(THIRD, 0, { sharedMint: H.mint });
  ok(H.W.cardDeliveryOn() === delivery && H.W.cardHandOff() === true, tag + '0  the switches: drop-offs on, delivery ' + (delivery ? 'on' : 'off'));
  const card1 = newCard(H);
  await H.W.cardSetUp(card1, { pin: '1234', recoverable: true });
  H.W.cardSetName(card1.key, 'Maya');
  card1.tap();
  H.W.cardSeenNote(await H.W.cardLook(card1, { mine: true }));
  const card2 = newCard(H);
  await H.W.cardSetUp(card2, { pin: '1234', recoverable: true });
  H.W.cardSetName(card2.key, 'Leo');
  card2.tap();
  H.W.cardSeenNote(await H.W.cardLook(card2, { mine: true }));
  const all = [H, S, T];
  const cards = [card1, card2];
  const cards0 = cards;

  /* ---- 1: the owner's phone, at a connect ------------------------------------------------------------------------------------- */
  await section(tag + '1 owner', async () => {
    const b0 = await books(all, cards);
    const owed = await brokenLoad(S, card1, 500);
    if (delivery) await H.W.cardDropSend(card1.key, 300, { unit: 'sat' });
    await settle();
    const total = owed + (delivery ? 300 : 0);
    ok(owed === 500 && handOffs().length >= 2, tag + '1  the maker’s write broke: 500 owed there and dropped off for the card');
    const a = app(H, { screen: 'home' });
    H.W._cardDropOnConnect();
    await famUp(a, 'MONEY FOUND');
    let f = fam(a);
    const want = '₿' + total;
    ok(f && f.amount.replace(/\s/g, '') === want && f.has('ADD NOW') && f.has('ADD LATER') && /maya/i.test(f.chip),
       tag + '1  at a connect the owner’s phone looks in its cards’ boxes: MONEY WAITING ' + want + ' for Maya, ADD IT NOW or LATER', f && f.all + ' | ' + f.amount + ' | ' + f.chip);
    ok(card1.balance() === 0 && (await H.W.balanceSats()) === 20000 - (delivery ? 300 : 0), tag + '1  none of it is the owner’s balance, and nothing is on the card yet');
    const b1 = await books(all, cards, H);
    ok(b1 === b0, tag + '1  books off by nothing: what S made waits for the card', b1 + ' vs ' + b0);
    // LATER: it stays waiting, MY CARDS says so, and the tile offers it again
    f.press('ADD LATER');
    await settle();
    const w1 = H.W.cardDropWaiting(card1.key);
    const tile = a.myCardsVals().rows.filter((r) => /maya/i.test(r.name))[0];
    ok(w1.amount === total && tile && tile.warn && tile.warnText === 'Money waiting for your card. Tap it to add.', tag + '1  LATER keeps it waiting; MY CARDS’ tile says so', JSON.stringify({ w1, warn: tile && tile.warnText }));
    H.W._cardDropOnConnect();
    await settle();
    ok(!fam(a), tag + '1  the next connect does not say the same again');
    tile.tap();
    await famUp(a, 'MONEY FOUND');
    f = fam(a);
    ok(f && f.has('ADD NOW'), tag + '1  the tile pressed offers it again');
    // ADD IT NOW: the PIN, the tap, ON THE CARD over the card's screen
    f.press('ADD NOW');
    await until('the PIN pad', () => !!pad(a));
    ok(/To put ₿/.test(pad(a).sub), tag + '1  ADD IT NOW asks the card’s PIN', pad(a).sub);
    H.nfc = card1;
    card1.tap();
    pad(a).type('1234');
    await until('ON THE CARD', () => a.state.screen === 'paid');
    const left = H.W.cardDropWaiting(card1.key).amount;
    ok(a.state.paidSays === 'ON THE CARD' && a.state.paidAmount === card1.balance() && card1.balance() > 0 && card1.balance() + left === total
       && a.state.stack.indexOf('flashcard') >= 0 && a.state.fc && a.state.fc.key === card1.key,
       tag + '1  the tap puts it on: ON THE CARD, over that card’s screen (DONE lands there)', JSON.stringify({ says: a.state.paidSays, amt: a.state.paidAmount, card: card1.balance(), left, stack: a.state.stack }));
    ok((await books(all, cards, H)) === b0, tag + '1  books off by nothing', (await books(all, cards, H)) + ' vs ' + b0);
    // (more than one tap's worth: the rest at the next, offered again)
    if (left > 0) {
      ok(a.toasts.indexOf('More is waiting for its next tap.') >= 0, tag + '1  more than one tap takes: said, and the rest offered again');
      a.state.screen = 'home'; a.state.stack = [];
      a.fcDpNotice({ card: card1.key }, true);
      await famUp(a, 'MONEY FOUND');
      fam(a).press('ADD NOW');
      await until('the PIN pad', () => !!pad(a));
      card1.tap();
      pad(a).type('1234');
      await until('ON THE CARD', () => a.state.screen === 'paid');
    }
    H.nfc = null;
    await settle(); await settle();
    ok(card1.balance() === total && H.W.cardDropWaiting(card1.key).amount === 0 && !(a.myCardWarn(H.W.cardsMine().filter((r) => r.key === card1.key)[0], Math.floor(Date.now() / 1000)) || {}).text,
       tag + '1  all of it on the card; nothing waits for it now, and the tile says nothing', String(card1.balance()));
    ok(card2.balance() === 0, tag + '1  the other card was not written');
    ok((await books(all, cards, H)) === b0, tag + '1  books off by nothing');
    // the maker's own next PIN tap, with the mint's fresh word: nothing written twice (the card refuses pieces it holds)
    await S.W.cardHandOffFresh(card1.key);
    card1.tap();
    await S.W.cardWrite(card1, { pin: '1234' }).then((r) => r, () => null);
    ok(card1.balance() === total && S.W.cardOwed().filter((r) => r.card === card1.key).length === 0, tag + '1  the maker’s own next tap writes nothing twice, and its row ends', String(card1.balance()));
  });

  /* ---- 1b: two cards, and the mint saying spent -------------------------------------------------------------------------------- */
  await section(tag + '1b two cards', async () => {
    await brokenLoad(S, card2, 400);
    const a = app(H, { screen: 'home' });
    H.window.Date.now = ((real) => () => real() + 31 * 60 * 1000)(H.window.Date.now.bind(H.window.Date));
    H.W._cardDropOnConnect();
    await famUp(a, 'MONEY FOUND');
    const f = fam(a);
    ok(f && /leo/i.test(f.chip) && f.amount.replace(/\s/g, '') === '₿400', tag + '1b  a second card: its own notice, for Leo, ₿400', f && f.chip + ' ' + f.amount);
    f.press('ADD NOW');
    await until('the PIN pad', () => !!pad(a));
    // the wrong card held up: refused, nothing written to it, and the money waits
    H.nfc = card1;
    card1.tap();
    const before1 = card1.balance();
    pad(a).type('1234');
    await settle(); await settle();
    H.nfc = null;
    ok(card1.balance() === before1 && card2.balance() === 0 && H.W.cardDropWaiting(card2.key).amount === 400, tag + '1b  the other card held up: nothing written to it, and Leo’s money still waits', JSON.stringify({ c1: card1.balance(), c2: card2.balance() }));
    a.dismissCard && a.dismissCard(a._blockedKind);
    // put on elsewhere (S's own next PIN tap) and spent from the card: the owner's phone asks the mint again, and nothing is written
    await S.W.cardHandOffFresh(card2.key);
    card2.tap();
    await S.W.cardWrite(card2, { pin: '1234' }).then((r) => r, () => null);
    ok(card2.balance() === 400, tag + '1b  the maker’s own PIN tap put it on');
    card2.tap();
    await T.W.cardPay(card2, { sats: 400, pin: '1234', only: card2.key }).then((r) => r, (e) => e);
    await settle();
    ok(card2.balance() === 0, tag + '1b  and the card spent it', String(card2.balance()));
    await H.W.cardHandOffFresh(card2.key);
    ok(H.W.cardDropWaiting(card2.key).amount === 0, tag + '1b  the mint now says spent: nothing waits on the owner’s phone, nothing to write twice', JSON.stringify(H.W.cardDropWaiting(card2.key)));
  });

  /* ---- 2: an owned card at another phone's payment ----------------------------------------------------------------------------- */
  await section(tag + '2 owned at a till', async () => {
    // (a card of the owner's whose money is of one date with what waits, so that one payment can spend both: `two-dates`)
    const card1 = newCard(H);
    await H.W.cardSetUp(card1, { pin: '1234', recoverable: true });
    await loadCard(S, card1, 400, '1234');
    const cards = [card1, card2, cards0[0]];
    const owed = await brokenLoad(S, card1, 300);
    const tb0 = await T.W.balanceSats();
    const have = card1.balance();
    const t = app(T, { screen: 'confirm' });
    // not short: paid, nothing picked up in the payment, and what waits offered after it
    t.asking = 100;
    T.nfc = card1;
    card1.tap();
    t.payByCard();
    await payThrough(t, card1, '1234', () => card1.balance() < have);
    await settle(); await settle();
    ok(card1.balance() === have - 100 && (await T.W.balanceSats()) === tb0 + 100, tag + '2  not short: paid 100', card1.balance() + ' ' + have);
    /* (the keeper, 2026-12-03, decision 5 option B: "Always. Any phone collects an owned card's waiting money at any tap." It used to be
     * left alone here, nothing offered; now it is offered once the payment is made, as for a card with no owner. LATER keeps it waiting
     * for the short payments below) */
    await famUp(t, 'MONEY FOUND');
    const W2 = T.W.cardDropWaiting(card1.key).amount;
    ok(T.W.cardDropOwner(card1.key) === 'owned' && W2 >= owed && fam(t).has('ADD NOW') && fam(t).has('ADD LATER') && fam(t).amount === '' && /Money may be waiting/.test(fam(t).all),
       tag + '2  not short: the till found what waits for the owned card and, the payment made, offers it: ADD NOW or ADD LATER', JSON.stringify({ who: T.W.cardDropOwner(card1.key), w: T.W.cardDropWaiting(card1.key), owed, f: fam(t) && fam(t).all }));
    fam(t).press('ADD LATER');
    await settle();
    ok(T.W.cardDropWaiting(card1.key).amount === W2 && card1.balance() === have - 100, tag + '2  ADD LATER: nothing written, and it still waits', JSON.stringify({ w: T.W.cardDropWaiting(card1.key), card: card1.balance() }));
    // short and not covered: refused as before
    const h1 = card1.balance();
    const b2 = await books(all, cards, T);
    t.state.screen = 'confirm';
    t.asking = h1 + W2 + 50;
    card1.tap();
    t.payByCard();
    await until('the refusal', () => !!upCard(t) || !!pad(t));
    ok(!pad(t) && card1.balance() === h1 && T.W.cardDropWaiting(card1.key).amount === W2, tag + '2  short and not covered: refused as before, nothing picked up, no PIN asked', upCard(t) && upCard(t).all);
    if (upCard(t)) t.dismissCard(t._blockedKind);
    // short and covered: the PIN, one tap that puts it on and pays
    await settle();
    t.state.screen = 'confirm';
    // (the most one payment can take once what waits is on: one date's pieces, the wallet's `cardDropCovers`)
    let most = h1 + W2;
    while (most > h1 && !T.W.cardDropCovers(card1.key, most, 'sat').covers) most -= 1;
    ok(most > h1, tag + '2  what waits makes a payment of more than the card holds enough', most + ' ' + h1);
    t.asking = most;
    // (and that tap is never held for change, b5/hold-through: every hold-through decision with a drop-off to put on answers 0)
    const holds = [];
    const ht0 = t.fcHoldThrough.bind(t);
    t.fcHoldThrough = (x) => { const r = ht0(x); holds.push({ drop: !!(x && x.dropKey), r }); return r; };
    const sheet0 = T.sheet.length;
    card1.tap();
    t.payByCard();
    await until('the PIN pad', () => !!pad(t));
    ok(pad(t).sub === 'To check the money waiting for this card, put it on and pay.', tag + '2  short and covered: what waits found with the card gone, and the PIN asked to put it on and pay', pad(t).sub);
    card1.tap();
    pad(t).type('1234');
    await until('the payment', () => card1.balance() !== h1);
    await settle(); await settle();
    ok(card1.balance() === h1 + W2 - most && (await T.W.balanceSats()) === tb0 + 100 + most && T.W.cardDropWaiting(card1.key).amount === 0,
       tag + '2  in one tap it went on and the payment was made', JSON.stringify({ card: card1.balance(), till: await T.W.balanceSats() }));
    ok((await books(all, cards, T)) === b2, tag + '2  books off by nothing', (await books(all, cards, T)) + ' vs ' + b2);
    const said2 = T.sheet.slice(sheet0);
    ok(holds.some((h) => h.drop) && holds.filter((h) => h.drop).every((h) => h.r === 0) && !said2.some((x) => /Adding .* change|^say: Paying /.test(x)),
       tag + '2  the tap that puts on what waits and pays is never held for change (no hold, no ADDING CHANGE)', JSON.stringify({ holds, said: said2.filter((x) => /^say:/.test(x)) }));
    t.fcHoldThrough = ht0;
    T.nfc = null;
  });

  /* ---- 3: a card with no owner -------------------------------------------------------------------------------------------------- */
  await section(tag + '3 no owner', async () => {
    const card3 = newCard(S);
    await S.W.cardSetUpFor(card3, { pin: '5555' });
    await loadCard(S, card3, 1000, '5555');
    const T2 = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
    const owed = await brokenLoad(S, card3, 200, '5555');
    const t = app(T2, { screen: 'confirm' });
    const all3 = [H, S, T, T2], cards3 = [card1, card2, card3];
    // not needed: paid, then offered after; LATER leaves it waiting
    const h0 = card3.balance();
    t.asking = 50;
    T2.nfc = card3;
    card3.tap();
    t.payByCard();
    await payThrough(t, card3, '5555', () => card3.balance() < h0);
    ok(card3.balance() === h0 - 50 && !(fam(t) && /WAITING|FOUND/.test(fam(t).title)), tag + '3  no owner, not needed: the payment first, with no PIN asked for what waits', String(card3.balance()));
    await famUp(t, 'MONEY FOUND');
    ok(T2.W.cardDropOwner(card3.key) === 'none' && fam(t).has('ADD NOW') && fam(t).has('ADD LATER') && fam(t).amount === '' && /Money may be waiting/.test(fam(t).all), tag + '3  then, the payment made, what waits is offered: CHECK or LATER', fam(t) && fam(t).all);
    fam(t).press('ADD LATER');
    await settle();
    const W3 = T2.W.cardDropWaiting(card3.key).amount;
    ok(card3.balance() === h0 - 50 && W3 === owed, tag + '3  LATER: nothing written, and it still waits', W3 + ' ' + owed);
    const b3 = await books(all3, cards3, T2);
    // needed: short, covered by what waits: put on first and paid in one tap
    const h1 = card3.balance();
    t.state.screen = 'confirm';
    t.asking = h1 + W3 - 5;
    card3.tap();
    t.payByCard();
    await until('the PIN pad', () => !!pad(t));
    ok(pad(t).sub === 'To check the money waiting for this card, put it on and pay.', tag + '3  needed: the PIN asked to put it on and pay, with no amount promised for money only the PIN tap can check', pad(t).sub);
    card3.tap();
    pad(t).type('5555');
    await until('the payment', () => card3.balance() !== h1);
    await settle(); await settle();
    ok(card3.balance() === 5 && T2.W.cardDropWaiting(card3.key).amount === 0, tag + '3  needed: it went on first and the payment was made', String(card3.balance()));
    ok((await books(all3, cards3, T2)) === b3, tag + '3  books off by nothing', (await books(all3, cards3, T2)) + ' vs ' + b3 + ' needed');
    // after a payment, CHECK: the PIN and the tap put it on
    await brokenLoad(S, card3, 100, '5555');
    T2.window.Date.now = ((real) => () => real() + 31 * 60 * 1000)(T2.window.Date.now.bind(T2.window.Date));
    t._fcMayAsked = {};
    await loadCard(S, card3, 200, '5555');
    const h2 = card3.balance();
    t.state.screen = 'confirm';
    t.asking = 20;
    card3.tap();
    t.payByCard();
    await payThrough(t, card3, '5555', () => card3.balance() < h2);
    await famUp(t, 'MONEY FOUND');
    const W4 = T2.W.cardDropWaiting(card3.key).amount;
    const b4 = await books(all3, cards3, T2);
    fam(t).press('ADD NOW');
    await until('PIN', () => !!pad(t));
    card3.tap();
    pad(t).type('5555');
    await until('it to go on', () => card3.balance() === h2 - 20 + W4);
    await settle(); await settle();
    ok(W4 > 0 && card3.balance() === h2 - 20 + W4, tag + '3  after the payment: CHECK, the PIN and the tap put it on', card3.balance() + ' ' + W4);
    ok((await books(all3, cards3, T2)) === b4, tag + '3  books off by nothing', (await books(all3, cards3, T2)) + ' vs ' + b4 + ' ' + JSON.stringify(T2.W.cardDropWaiting(card3.key)) + ' ' + card3.balance());
    T2.nfc = null;
  });

  /* ---- 5: lifted mid-pickup, and the lock coming up ------------------------------------------------------------------------------ */
  await section(tag + '5 lifted and locked', async () => {
    const owed = await brokenLoad(S, card2, 300);
    const a = app(H, { screen: 'home' });
    H.window.Date.now = ((real) => () => real() + 6 * 60 * 1000)(H.window.Date.now.bind(H.window.Date));
    H.W._cardDropOnConnect();
    await famUp(a, 'MONEY FOUND');
    ok(/leo/i.test(fam(a).chip), tag + '5  Leo’s notice');
    const before = card2.balance();
    const b0 = await books(all, cards, H);
    // the lock comes up while the mint is asked: no tap, the PIN let go
    fam(a).press('ADD NOW');
    await until('PIN', () => !!pad(a));
    const sheets = H.sheet.length;
    H.nfc = card2;
    card2.tap();
    pad(a).type('1234');
    a._lockGen = (a._lockGen || 0) + 1;
    await settle();
    ok(H.sheet.length === sheets && card2.balance() === before && H.W.cardDropWaiting(card2.key).amount === owed, tag + '5  locked before the tap: no sheet, nothing written, it still waits', JSON.stringify({ sheets: H.sheet.length - sheets, c: card2.balance(), w: H.W.cardDropWaiting(card2.key), owed }));
    // lifted before anything went on (the wallet's tap, the sheet not asked again): nothing written, all of it still waits
    await H.W.cardHandOffFresh(card2.key);
    card2.tap();
    const lifted = await H.W.cardSession('Hold the card', (link) => { card2.leaveBefore('30', 1); return H.W.cardDropAdd(link, { pin: '1234', card: card2.key }); }).then((r) => r, (e) => ({ error: (e && e.card) || String(e) }));
    ok(lifted.error && card2.balance() === before && H.W.cardDropWaiting(card2.key).amount === owed, tag + '5  lifted mid-pickup: refused, nothing written, it all still waits', JSON.stringify({ lifted: lifted.error, c: card2.balance(), w: H.W.cardDropWaiting(card2.key).amount }));
    ok((await books(all, cards, H)) === b0, tag + '5  books off by nothing');
    // and the next tap puts it on
    await H.W.cardHandOffFresh(card2.key);
    card2.tap();
    const again = await H.W.cardDropAdd(card2, { pin: '1234', card: card2.key }).then((r) => r, (e) => ({ error: (e && e.card) || String(e) }));
    ok(card2.balance() === before + owed && again.went && again.went.amount === owed, tag + '5  the next tap puts it on', JSON.stringify({ c: card2.balance(), went: again.went, error: again.error }));
    ok((await books(all, cards, H)) === b0, tag + '5  books off by nothing');
    H.nfc = null;
  });

  /* ---- 6: the red team's cases (2026-11-28): a cancelled sheet, a wrong PIN, a mint that charges, a stranger's piece --------------- */
  // (a short payment covered by what waits, up to its PIN pad: the till, the card's balance and what waits)
  // (every card up or queued taken down, as a person closing each would)
  const clearCards = (t) => { t._cardQueue = []; for (let i = 0; i < 5 && t._blockedEl && t._blockedEl.parentNode; i++) t.dismissCard(t._blockedKind); };
  const shortToPad = async (t, Tp, c, pin) => {
    t.asking = 10; Tp.nfc = c; c.tap(); t.payByCard();
    const h0 = c.balance();
    await payThrough(t, c, pin, () => c.balance() < h0);
    await settle(); await settle();
    const h1 = c.balance(); const Wt = Tp.W.cardDropWaiting(c.key).amount;
    t.state.screen = 'confirm'; t.asking = h1 + Wt + 50; c.tap(); t.payByCard();
    await until('the refusal', () => (!!upCard(t) && upCard(t).title !== 'MONEY WAITING') || !!pad(t));
    await settle();
    clearCards(t);
    let most = h1 + Wt; while (most > h1 && !Tp.W.cardDropCovers(c.key, most, 'sat').covers) most -= 1;
    t.state.screen = 'confirm'; t.asking = most; c.tap(); t.payByCard();
    await until('the PIN pad', () => !!pad(t));
    return { h1, Wt, most };
  };
  await section(tag + '6 leak', async () => {
    const H6 = await phoneAt(PHONE_WORDS, 20000);
    const S6 = await phoneAt(OTHER_WORDS, 6000, { sharedMint: H6.mint });
    const T6 = await phoneAt(FOURTH, 0, { sharedMint: H6.mint });
    const cA = newCard(H6); await H6.W.cardSetUp(cA, { pin: '1234', recoverable: true }); await loadCard(S6, cA, 400, '1234');
    await brokenLoad(S6, cA, 300);
    const cB = newCard(H6); await H6.W.cardSetUp(cB, { pin: '4321', recoverable: true }); await loadCard(S6, cB, 500, '4321');
    const t = app(T6, { screen: 'confirm' });
    const { h1 } = await shortToPad(t, T6, cA, '1234');
    // the holder walks off: the sheet finds no card
    T6.nfc = null;
    pad(t).type('1234');
    await settle(); await settle(); await settle();
    ok(!t._fcDpNext && cA.balance() === h1, tag + '6  a cancelled sheet lets the pickup go: nothing kept for the next customer', JSON.stringify(t._fcDpNext));
    if (t._blockedKind && t.dismissCard) t.dismissCard(t._blockedKind);
    const hB = cB.balance(); const tb = await T6.W.balanceSats();
    t.state.screen = 'confirm'; t.asking = 50; T6.nfc = cB; cB.tap(); t.payByCard();
    await payThrough(t, cB, '4321', () => cB.balance() < hB || (!!upCard(t) && /CARD/.test(upCard(t).title || '')));
    await settle();
    ok(cB.balance() === hB - 50 && (await T6.W.balanceSats()) === tb + 50, tag + '6  the next customer’s PIN payment is theirs alone, and is made', upCard(t) && upCard(t).all);
    T6.nfc = null;
  });
  await section(tag + '6 wrong PIN', async () => {
    const H6 = await phoneAt(PHONE_WORDS, 20000);
    const S6 = await phoneAt(OTHER_WORDS, 6000, { sharedMint: H6.mint });
    const T6 = await phoneAt(THIRD, 0, { sharedMint: H6.mint });
    const c = newCard(H6); await H6.W.cardSetUp(c, { pin: '1234', recoverable: true }); await loadCard(S6, c, 400, '1234');
    await brokenLoad(S6, c, 300);
    const t = app(T6, { screen: 'confirm' });
    const { h1, Wt, most } = await shortToPad(t, T6, c, '1234');
    const tb = await T6.W.balanceSats();
    c.tap(); pad(t).type('9999');
    await until('the wrong PIN', () => !!upCard(t) && /WRONG PIN/.test(upCard(t).all));
    ok(c.balance() === h1, tag + '6  a wrong PIN on the pickup’s pad: nothing written, nothing taken');
    upCard(t).press('TRY AGAIN');
    for (let i = 0; i < 4000; i++) { if (pad(t)) { c.tap(); pad(t).type('1234'); break; } await new Promise((r) => setTimeout(r, 0)); }
    for (let i = 0; i < 4000 && (await T6.W.balanceSats()) === tb; i++) await new Promise((r) => setTimeout(r, 0));
    await settle(); await settle();
    ok(c.balance() === h1 + Wt - most && (await T6.W.balanceSats()) === tb + most && T6.W.cardDropWaiting(c.key).amount === 0, tag + '6  TRY AGAIN with the right PIN: put on and paid, in that flow', JSON.stringify({ c: c.balance(), d: (await T6.W.balanceSats()) - tb }));
    T6.nfc = null;
  });
  await section(tag + '6 fee', async () => {
    const H6 = await phoneAt(PHONE_WORDS, 20000, { feePpk: 1000 });
    const S6 = await phoneAt(OTHER_WORDS, 6000, { sharedMint: H6.mint });
    const T6 = await phoneAt(THIRD, 0, { sharedMint: H6.mint });
    const c = newCard(H6); await H6.W.cardSetUp(c, { pin: '1234', recoverable: true }); await loadCard(S6, c, 400, '1234');
    await brokenLoad(S6, c, 300);
    const t = app(T6, { screen: 'confirm' });
    const { h1, Wt, most } = await shortToPad(t, T6, c, '1234');
    ok(most < h1 + Wt, tag + '6  at a mint that charges, what is covered is less the fee', most + ' < ' + (h1 + Wt));
    const tb = await T6.W.balanceSats();
    c.tap(); pad(t).type('1234');
    for (let i = 0; i < 4000; i++) { if (upCard(t) || t.state.screen === 'paid' || (await T6.W.balanceSats()) > tb) break; if (pad(t)) { c.tap(); pad(t).type('1234'); } await new Promise((r) => setTimeout(r, 0)); }
    await settle(); await settle();
    ok((await T6.W.balanceSats()) === tb + most && !(upCard(t) && /NOT ENOUGH/.test(upCard(t).title || '')), tag + '6  the PIN asked only for a payment that is then made', upCard(t) && upCard(t).all);
    T6.nfc = null;
  });
  await section(tag + '6 stranger', async () => {
    const crypto = require('crypto');
    const NN = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
    const H6 = await phoneAt(PHONE_WORDS, 20000);
    const S = await phoneAt(OTHER_WORDS, 6000, { sharedMint: H6.mint });
    const H = H6;
    const card3 = newCard(S);
    await S.W.cardSetUpFor(card3, { pin: '5555' });
    await loadCard(S, card3, 1000, '5555');
    const T6 = await phoneAt(THIRD, 0, { sharedMint: H.mint });
    // a piece locked to somebody else's key, in the card's format, posted to the card's box (whoever read the card can)
    const CT = S.window.CashuTS;
    const mk = CT.pointFromHex(G).multiply(12345678901234567890n).toHex(true);
    const D = Math.floor(Date.now() / 1000) + 20 * 86400;
    const secret = '["P2PK",{"nonce":"' + crypto.randomBytes(32).toString('hex') + '","data":"' + mk + '","tags":[["locktime","' + D + '"],["refund","' + mk + '"],["sigflag","SIG_ALL"]]}]';
    const pay = S.W.tokenInfo((await S.W.sendToken(2048, { unit: 'sat', denominations: [2048] })).token).proofs;
    const r = (BigInt('0x' + crypto.randomBytes(32).toString('hex')) % (NN - 1n)) + 1n;
    const B_ = CT.hashToCurve(new S.window.Uint8Array(Buffer.from(secret, 'utf8'))).add(CT.pointFromHex(G).multiply(r));
    const res = H.mint.handle({ url: 'https://m.test/v1/swap', method: 'POST', body: JSON.stringify({ inputs: pay, outputs: [{ amount: 2048, id: pay[0].id, B_: B_.toHex(true) }] }) });
    const sg = JSON.parse(res.slice(res.indexOf('\n') + 1)).signatures[0];
    const fake = { id: pay[0].id, amount: 2048, secret, C: CT.pointFromHex(sg.C_).add(CT.pointFromHex(H.mint.pubs['2048']).multiply(r).negate()).toHex(true), dleq: { e: sg.dleq.e, s: sg.dleq.s, r: r.toString(16).padStart(64, '0') } };
    const W0 = Math.floor(Date.now() / 1000 / 604800);
    const box = S.W._cardHandOffBox(card3.key, W0);
    const m = { v: 1, type: 'foxy-card-handoff', W: W0, j: 0, id: crypto.randomBytes(16).toString('hex'), D, token: CT.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: [fake] }) };
    m.sig = CT.schnorrSignDigest(new Uint8Array(crypto.createHash('sha256').update(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token])).digest()), box.s);
    relay.push({ to: box.Q, body: JSON.stringify(m) });
    const t = app(T6, { screen: 'confirm' });
    const h0 = card3.balance();
    t.asking = 50; T6.nfc = card3; card3.tap(); t.payByCard();
    await payThrough(t, card3, '5555', () => card3.balance() < h0);
    await famUp(t, 'MONEY FOUND');
    ok(fam(t).amount === '', tag + '6  a stranger’s piece in the box: offered with no amount promised');
    fam(t).press('ADD LATER');
    await settle();
    const h1 = card3.balance(); const tb = await T6.W.balanceSats();
    t.state.screen = 'confirm'; t.asking = h1 + 500; card3.tap(); t.payByCard();
    await until('a pad or refusal', () => !!pad(t) || (!!upCard(t) && upCard(t).title !== 'MONEY WAITING'));
    ok(!pad(t) || pad(t).sub === 'To check the money waiting for this card, put it on and pay.', tag + '6  the pad promises no amount for it', pad(t) && pad(t).sub);
    if (pad(t)) { card3.tap(); pad(t).type('5555'); }
    await until('the refusal', () => !!upCard(t) && /NOT ENOUGH/.test(upCard(t).title || ''));
    await settle();
    ok(card3.balance() === h1 && (await T6.W.balanceSats()) === tb && T6.W.cardDropWaiting(card3.key).amount === 0, tag + '6  the PIN tap writes none of it, nothing is taken, and it is not waiting any more', JSON.stringify(T6.W.cardDropWaiting(card3.key)));
    if (upCard(t)) t.dismissCard(t._blockedKind);
    // a second short payment: no PIN asked for it again
    t.state.screen = 'confirm'; t.asking = h1 + 500; card3.tap(); t.payByCard();
    await until('the refusal', () => !!pad(t) || (!!upCard(t) && /NOT ENOUGH/.test(upCard(t).title || '')));
    ok(!pad(t), tag + '6  and a second short payment is refused with no PIN asked for it');
    T6.nfc = null;
  });

  /* ---- 4: an offline till never looks ----------------------------------------------------------------------------------------- */
  await section(tag + '4 offline', async () => {
    await brokenLoad(S, card1, 150);
    const T3 = await phoneAt(FOURTH, 0, { sharedMint: H.mint });
    T3.W.setOffline(true, true);
    const looks0 = T3.holder.looks || 0;
    const w = await T3.W.cardDropLook(card1.key);
    ok((T3.holder.looks || 0) === looks0 && w.amount === 0, tag + '4  with no route no look is made, and nothing is offered');
  });

  /* ---- 1c: the owner's own phone, a payment more than the card holds (Build 29; last, so its tap and its clock leave the other parts alone) -------------------------------------------------- *
   * Not picked up in the payment (rule 1: the owner's own flows), but the refusal says money waits for the card and offers ADD NOW, the
   * owner's path: it said only "It holds ₿21". */
  await section(tag + '1c owner short', async () => {
    const cardO = newCard(H);
    await H.W.cardSetUp(cardO, { pin: '1234', recoverable: true });
    await loadCard(H, cardO, 40, '1234');
    cardO.tap();
    H.W.cardSeenNote(await H.W.cardLook(cardO, { mine: true }));
    const cardsO = [cardO, card1, card2];
    await brokenLoad(S, cardO, 300);
    const a = app(H, { screen: 'home' });
    H.window.Date.now = ((real) => () => real() + 31 * 60 * 1000)(H.window.Date.now.bind(H.window.Date));
    H.W._cardDropOnConnect();
    await famUp(a, 'MONEY FOUND');
    fam(a).press('ADD LATER');
    await settle();
    const waits = H.W.cardDropWaiting(cardO.key).amount;
    const has = cardO.balance();
    const b0 = await books(all, cardsO, H);
    ok(waits >= 300 && has === 40, tag + '1c  money waits for the owner’s card, and it holds 40', JSON.stringify({ waits, has }));
    /* (over a till the same refusal offers nothing: whoever holds the phone there may be the cashier, POS-H4; review of 1146c52d, L4) */
    a.state.screen = 'confirm';
    a.state.till = { role: 'keeper', since: Date.now() - 1000 };
    a.asking = has + 100;
    H.nfc = cardO;
    cardO.tap();
    a.payByCard();
    await until('the refusal over the till', () => !!pad(a) || (!!upCard(a) && /NOT ENOUGH/.test(upCard(a).title || '')));
    const ct = upCard(a);
    ok(!pad(a) && ct && !ct.has('ADD NOW') && !/waiting/i.test(ct.reason || '') && cardO.balance() === has && H.W.cardDropWaiting(cardO.key).amount === waits,
       tag + '1c  over a till the owner’s short payment is refused as before: no ADD NOW, no word of the money waiting, nothing picked up', ct && (ct.all || ct.reason));
    if (upCard(a)) a.dismissCard(a._blockedKind);
    await settle();
    a.state.till = false;
    a.state.screen = 'confirm';
    a.asking = has + 100;
    cardO.tap();
    a.payByCard();
    await until('the refusal', () => !!pad(a) || (!!upCard(a) && /NOT ENOUGH/.test(upCard(a).title || '')));
    const c = upCard(a);
    ok(!pad(a) && c && /^It holds ₿40\. ₿\d+ is waiting for your card\. Add it now with the card’s PIN, then pay again\./.test(c.reason || '') && c.has('ADD NOW') && c.has('CLOSE'),
       tag + '1c  the refusal says money waits for the card, with ADD NOW; no PIN asked, nothing picked up in the payment', c && (c.all || c.reason));
    ok(cardO.balance() === has && H.W.cardDropWaiting(cardO.key).amount === waits && (await books(all, cardsO, H)) === b0,
       tag + '1c  nothing was taken or put on; books off by nothing');
    c.press('ADD NOW');
    await until('the PIN pad', () => !!pad(a));
    ok(/^To put ₿/.test(pad(a).sub), tag + '1c  ADD NOW asks the card’s PIN to put it on (the owner’s own path)', pad(a).sub);
    cardO.tap();
    pad(a).type('1234');
    await until('ON THE CARD', () => a.state.screen === 'paid');
    await settle(); await settle();
    H.nfc = null;
    ok(a.state.paidSays === 'ON THE CARD' && cardO.balance() > has && (await books(all, cardsO, H)) === b0,
       tag + '1c  the tap puts it on: ON THE CARD; books off by nothing', JSON.stringify({ says: a.state.paidSays, card: cardO.balance() }));
  });
}

(async () => {
  await run(false);
  kit.cardDeliveryOn();
  await run(true);
  console.log(failed ? '\n' + failed + ' dropoff-pickup check(s) failed' : '\nall dropoff-pickup checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
