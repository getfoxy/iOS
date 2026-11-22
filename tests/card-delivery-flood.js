'use strict';
/* card-delivery-flood.js — a reader's look in a card's boxes costs a bounded, small amount whatever the boxes hold, and never holds the
 * page up.
 *
 *     node tests/card-delivery-flood.js [messages-per-box]
 *
 * Any Foxy that reads someone else's Cashu Card 2.3 with no PIN (a payment's first tap, a till) looks in the card's boxes once the card
 * is let go (08j-card-delivery.js `cdLookSoon`, `cdPickupLook`). Whoever owns a card knows every box's key, and anyone who read the card's
 * INBOX once can sign into its boxes too: so what is in them is a stranger's choice. Held here, with the switch on:
 *
 *   1. The flood: one real send of 1,024 in sixteen 64-sat pieces, posted under new ids 100 times into each of the nine boxes of the week
 *      (900 messages, every one of which passes every check that asks nobody). The reader's page is never held up for more than
 *      STALL_MOST_MS at a time, the mint is asked UNSPENT once, the money is found once, and the look is not made again for that card
 *      at its next read ten minutes on.
 *   2. Many real sends (eight of sixteen pieces each, each posted ten times into box 0): the mint's proofs are checked for at most
 *      CD_LOOK_PIECES (48) pieces, the mint is asked once, and the page is never held up.
 *
 * Why it was 40 times worse before: the look checked the mint's proof (DLEQ, sixteen a message) of every message before the ten-a-box
 * cut, and pieces posted under many ids were counted once only after it, so 900 copies of one token were 14,400 mint proofs (one copy's
 * sixteen are enough) in one unbroken chain of promise steps, which never gives the page a turn; each message's box keys were worked out
 * again and its signature checked a second time; and the ninety that survived the cut were asked UNSPENT one request after another. The
 * same flood before that change cost the cut's ninety messages' proofs (1,440) and forty requests. Now: copies are counted once as they
 * are read, the cut comes before any proof, the proofs are checked a piece at a time with a breath for the page between, at most 48 a
 * look, and one request asks for all.
 *
 * The relays here hand each message over in a task of its own, as the phone does (FoxyBridge+CardMail.swift evaluates one
 * `_cardMail` a message).
 */
const crypto = require('crypto');
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS } = require('./flashcard-kit');
const { nativePhone } = require('./harness');
cardDeliveryOn();

const PER_BOX = Math.max(1, Number(process.argv[2]) || 100);
const STALL_MOST_MS = 300;
const THIRD_WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const WEEK = 604800;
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
  phone.looks = 0;
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') { relay.push({ to: bech32Bytes(m.target).slice(2, 34).toString('hex'), body: m.body }); return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') {
      phone.looks += 1;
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
/* a message signed as Foxy signs one: by the box's key, and (`ownKey`, where the card's owner signs it: a reader holds box 0 to it) by
 * the owner's key over the same fields (08j-card-delivery.js `cdOwnDigest`) */
let ownKey = '';
const signBox = (w, m, sHex) => {
  const a = [m.v, m.type, m.W, m.j, m.id, m.D, m.token];
  if (m.tag !== undefined) a.push(m.tag);
  const d = sha(JSON.stringify(a));
  m.sig = w.CashuTS.schnorrSignDigest(new Uint8Array(d), sHex);
  if (ownKey) m.own = w.CashuTS.schnorrSignDigest(new Uint8Array(sha('foxy-card-owner-v1', d)), ownKey);
  return m;
};
// the page's longest wait for a turn while `run` goes on: a timer in the same event loop
const timed = async (run) => {
  let gap = 0, last = Date.now();
  const beat = setInterval(() => { const n = Date.now(); gap = Math.max(gap, n - last); last = n; }, 5);
  const t0 = Date.now();
  const r = await run();
  const took = Date.now() - t0;
  clearInterval(beat);
  gap = Math.max(gap, Date.now() - last);
  return { r, gap, took };
};
const asked = (ctx) => ctx.trace.filter((t) => t === 'mint /v1/checkstate').length;

(async () => {
  const tip = now() - 600;
  const keepHeader = (ctx) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(tip, CHEAP), at: Date.now(), height: 800001 }));
  const X = await funded({ feePpk: 0, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 20000);
  [X].forEach((c) => { keepHeader(c); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });
  const card = newCard(X, undefined, { floorBits: CHEAP });
  await X.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  X.W.cardSeenNote(await X.W.cardLook(card, { mine: true }));
  const W = Math.floor(now() / WEEK);
  const name = X.W._cardInboxName(card.state.c, W);
  // X owns the card: every message of the flood carries the owner's mark, the worst a reader can be handed (where the wallet has one)
  ownKey = X.W._cardOwnerKey ? await X.W._cardOwnerKey(card.key) : '';
  const mkReader = async () => {
    const R = await funded({ feePpk: 0, sharedMint: X.mint, words: THIRD_WORDS, phone: withRelays(THIRD_WORDS) }, 0);
    keepHeader(R); R.window.__foxyTestHooks = true; R.W._cardProofMs = 0;
    // (the drop-off box of build 3 is a look of its own, tests/card-handback.js: these bounds are the delivery look's)
    if (R.W.cardHandOff) R.W.cardHandOff(false);
    return R;
  };
  /* An ordinary read of the card, no PIN, and the look in its boxes that follows it once the card is let go, to its end (the app's
   * `_onCardWaiting`): what it found, and how many looks were made. */
  const readAndLook = async (R) => {
    const done = new Promise((resolve) => { R.W._onCardWaiting = (v) => resolve(v); });
    card.tap();
    await R.W.cardLook(card);
    await done;
    const f = R.W.cardPickupFound(card.key);
    return { amount: f.amount, drops: { length: f.drops }, looks: R.phone.looks };
  };
  const sendOf = async (amount) => {
    const sent = await X.W.cardDropSend(card.key, amount, { most: 64 });
    const row = JSON.parse(X.storage.getItem('foxy.card.deliveries')).filter((r) => r.id === sent.id)[0];
    return { sent, row };
  };

  /* ---- 0: an ordinary look, for the bounds below to be held to ------------------------------------------------------------------- */
  {
    relay.length = 0;
    const { sent } = await sendOf(512);
    await X.W.cardDropPost();
    const R = await mkReader();
    card.tap();
    await R.W.cardLook(card);
    for (let i = 0; i < 400 && !R.W.cardPickupFound(card.key).amount; i++) await new Promise((r) => setTimeout(r, 10));
    ok(R.W.cardPickupFound(card.key).amount === 512 && R.phone.looks === 1, '0  a reader looks in the boxes once the card is let go, and finds a send', JSON.stringify(R.W.cardPickupFound(card.key)));
    const real = R.window.Date.now.bind(R.window.Date);
    R.window.Date.now = () => real() + 11 * 60 * 1000;
    card.tap();
    await R.W.cardLook(card);
    for (let i = 0; i < 100 && R.phone.looks === 1; i++) await new Promise((r) => setTimeout(r, 10));
    R.window.Date.now = real;
    ok(R.phone.looks === 2, '0  and again at a read ten minutes on, where its look met no bound', String(R.phone.looks));
    ok(sent.D > 0, '0  (that send stays as it is)');
  }

  /* ---- 1: the flood ---------------------------------------------------------------------------------------------------------------- */
  {
    const { sent, row } = await sendOf(1024);
    ok(X.W.tokenInfo(row.token).proofs.length === 16, '1  one real send of 1,024 in sixteen pieces');
    relay.length = 0;
    for (let j = 0; j < 9; j++) {
      const box = X.W._cardBox(name, j);
      for (let i = 0; i < PER_BOX; i++) {
        relay.push({ to: box.Q, body: JSON.stringify(signBox(X.window, { v: 1, type: 'foxy-card-drop', W, j, id: crypto.randomBytes(16).toString('hex'), D: sent.D, token: row.token }, box.s)) });
      }
    }
    const R = await mkReader();
    const a0 = asked(R);
    const t = await timed(() => readAndLook(R));
    const n = asked(R) - a0;
    console.log('      ' + (9 * PER_BOX) + ' messages: look ' + t.took + ' ms, longest wait for the page ' + t.gap + ' ms, UNSPENT asked ' + n + ' time(s)');
    ok(t.gap < STALL_MOST_MS, '1  the reader’s page never waits ' + STALL_MOST_MS + ' ms or more for a turn', t.gap + ' ms');
    ok(t.r.looks === 1 && n <= 1, '1  one look, and the mint is asked once in it at the most', JSON.stringify({ looks: t.r.looks, asked: n }));
    ok(t.r.amount === 1024 && t.r.drops.length === 1, '1  and the send is found, once', JSON.stringify({ amount: t.r.amount, drops: t.r.drops.length }));

    // its next read ten minutes on: that card is not looked in again for a while
    const real = R.window.Date.now.bind(R.window.Date);
    R.window.Date.now = () => real() + 11 * 60 * 1000;
    const looks0 = R.phone.looks;
    card.tap();
    await R.W.cardLook(card);
    await new Promise((r) => setTimeout(r, 300));
    R.window.Date.now = real;
    ok(R.phone.looks === looks0, '1  a look that met its bounds is not made again for that card at its next read ten minutes on', String(R.phone.looks - looks0));
  }

  /* ---- 2: many real sends -------------------------------------------------------------------------------------------------------- */
  {
    relay.length = 0;
    const box = X.W._cardBox(name, 0);
    for (let s = 0; s < 8; s++) {
      const { sent, row } = await sendOf(1024);
      for (let i = 0; i < 10; i++) {
        relay.push({ to: box.Q, body: JSON.stringify(signBox(X.window, { v: 1, type: 'foxy-card-drop', W, j: 0, id: crypto.randomBytes(16).toString('hex'), D: sent.D, token: row.token }, box.s)) });
      }
    }
    const R = await mkReader();
    const a0 = asked(R);
    const t = await timed(() => readAndLook(R));
    const n = asked(R) - a0;
    console.log('      eight sends, ten copies each: look ' + t.took + ' ms, longest wait ' + t.gap + ' ms, UNSPENT asked ' + n + ' time(s), offered ' + t.r.amount);
    ok(t.gap < STALL_MOST_MS, '2  the page never waits ' + STALL_MOST_MS + ' ms or more', t.gap + ' ms');
    ok(t.r.looks === 1 && n <= 1, '2  one look, and the mint is asked once in it at the most', JSON.stringify({ looks: t.r.looks, asked: n }));
    ok(t.r.drops.length === 3 && t.r.amount === 3 * 1024, '2  at most 48 pieces are checked and offered (three sends of sixteen), more than one tap puts on', JSON.stringify({ drops: t.r.drops.length, amount: t.r.amount }));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall card-delivery-flood checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
