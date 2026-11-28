'use strict';
/* card-delivery.js — money sent to a Cashu Card 2.3 for pickup, from its owner's phone, and put on at the card's next tap with its PIN.
 *
 *     node tests/card-delivery.js
 *
 * Two phones at one mint: the card's owner (H) and a reader (R, other words, a till or anybody's Foxy). The relays are a list here:
 * `nostrSend` puts a body under the key its nprofile names, and `cardMailLook` (FoxyBridge+CardMail.swift) hands the page every body
 * under a key whose secret it was given. The card is the model (tests/flashcard-card.js), the mint the harness's.
 *
 * What is held: the inbox name and box keys against a second implementation here; the owner's send (pieces locked to the card's keys
 * for a date fourteen days on, with its refund key, posted to the weeks its pickup window touches, never to P); the owner's own tap
 * puts it on; a reader finds it through the card's INBOX and puts it on with the PIN, once; a pickup proof moves MY CARDS on; and
 * every refusal: a forged signature, a delivery for another card, money locked to another key, a replayed delivery, a closed pickup,
 * a spent piece, a broken mint proof, a relay that is down, a reader at another mint; what was not picked up comes back after its date.
 */
const crypto = require('crypto');
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS, MINT2 } = require('./flashcard-kit');
// (the switch is on as Foxy ships since 2026-11-27; this suite's subject is what it turns on, and it says so, 08j-card-delivery.js `CARD_DELIVERY`)
cardDeliveryOn();
const { nativePhone, PHONE_WORDS } = require('./harness');

/* (money a phone made for a card and could not write is dropped off for the card in a box named from its key, looked in after every read
 * whatever the delivery switch says: tests/card-handback.js. Its looks and posts are switched off here, where every look and post counted
 * is the delivery's own) */
const fundedNoHandOff = async (...a) => { const c = await funded(...a); if (c.W.cardHandOff) c.W.cardHandOff(false); return c; };

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const DAY = 86400;
const WEEK = 604800;
const now = () => Math.floor(Date.now() / 1000);
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'utf8') : p)))).digest();
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const settle = async (n) => { for (let i = 0; i < (n || 200); i++) await new Promise((r) => setTimeout(r, 0)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (t) => { try { return JSON.parse(t); } catch (e) { return {}; } };

// ---- the relays ----------------------------------------------------------------------------------------------------------------
const relay = [];
let relayDown = false;
const bech32Words = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
const nprofileKey = (s) => { const b = bech32Words(s); return b[0] === 0 && b[1] === 32 ? b.slice(2, 34).toString('hex') : ''; };
let xOf = null;
const withRelays = (words) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.posted = [];
  phone.looks = [];
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') {
      if (relayDown) return Promise.resolve([null, 'No relay took the payment']);
      const to = nprofileKey(m.target);
      relay.push({ to, body: m.body, at: Date.now() });
      phone.posted.push({ to, body: m.body });
      return Promise.resolve(['3', null]);
    }
    if (m.action === 'cardMailLook') {
      if (relayDown) return Promise.resolve([null, 'no relay answered']);
      const wanted = {};
      (m.asks || []).forEach((a) => (a.secrets || []).forEach((s) => { wanted[xOf(w, s)] = true; }));
      phone.looks.push({ keys: Object.keys(wanted).length, asks: (m.asks || []).length, since: (m.asks || [])[0] && m.asks[0].since });
      relay.filter((e) => wanted[e.to]).forEach((e) => w.FoxyWallet._cardMail(e.body));
      return Promise.resolve(['1', null]);
    }
    return answer(w, m);
  };
  return phone;
};

// ---- a second implementation of the box keys ---------------------------------------------------------------------------------
const inboxName = (c, W) => sha('CashuCard/inbox', Buffer.from(c, 'hex'), u32(W)).toString('hex');
const scalar = (label, name, j) => { let b = Buffer.concat([Buffer.from(label), Buffer.from(name, 'hex'), Buffer.from([j])]);
  for (;;) { const k = BigInt('0x' + sha(b).toString('hex')) % N; if (k !== 0n) return k; b = Buffer.concat([b, Buffer.from([0xff])]); } };

(async () => {
  const tip = now() - 600;
  const keepHeader = (ctx, time) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(time, CHEAP), at: Date.now(), height: 800000 + (time % 1000) }));
  const H = await fundedNoHandOff({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 40000);
  const R = await fundedNoHandOff({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 0);
  xOf = (w, s) => w.CashuTS.pointFromHex(G).multiply(BigInt('0x' + s)).toHex(true).slice(2).toLowerCase();
  [H, R].forEach((c) => { keepHeader(c, tip); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });

  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  const C = card.state.c;

  /* ---- 1: the names and the boxes, as a second implementation works them out ------------------------------------------------- */
  {
    const W = Math.floor(tip / WEEK);
    const n = H.W._cardInboxName(C, W);
    ok(n === inboxName(C, W), '1  the inbox name is SHA-256("CashuCard/inbox" || c || W)', n && n.slice(0, 12));
    card.tap();
    await card.send('00a404000bf04341534855434152440100');
    const said = card.send('b01e000024');
    const ans = await said;
    ok(String(ans).slice(0, 64) === n, '1  and is what the card answers INBOX this week', String(ans).slice(0, 12));
    let good = true;
    for (let j = 0; j < 9; j++) {
      const box = H.W._cardBox(n, j);
      const b = scalar('foxy-card-box-v1', n, j), s = scalar('foxy-card-sender-v1', n, j);
      if (box.b !== b.toString(16).padStart(64, '0') || box.s !== s.toString(16).padStart(64, '0') || box.Q !== xOf(H.window, box.b)) good = false;
    }
    ok(good, '1  boxes 0 to 8: b and s from the name by their labels, Q = x(b·G)');
    let threw = '';
    try { H.W._cardBox(n, 9); } catch (e) { threw = e.message; }
    ok(!!threw, '1  there is no tenth box (eight Drop Off IDs and the owner’s)');
    const split = H.W._cardDropSplit(1000, 0);
    ok(split.length <= 16 && split.reduce((a, b) => a + b, 0) === 1000, '1  a send is cut in powers of two, the fewest', split.join(' '));
    const capped = H.W._cardDropSplit(900, 64);
    ok(capped.every((x) => x <= 64) && capped.reduce((a, b) => a + b, 0) === 900, '1  and none above the card’s day’s limit', capped.length + ' pieces');
    let many = '';
    try { H.W._cardDropSplit(100000, 64); } catch (e) { many = e.card; }
    ok(many === 'too-many', '1  more than sixteen pieces is refused: one tap puts a send on', many);
  }

  /* ---- 2: the owner's send ------------------------------------------------------------------------------------------------------ */
  let sent = null;
  {
    const before = await H.W.balanceSats();
    sent = await H.W.cardDropSend(card.key, 1500);
    ok(sent && sent.amount === 1500 && (await H.W.balanceSats()) === before - 1500, '2  1,500 sats made for the card at its mint, from this phone', JSON.stringify(sent));
    ok(Math.abs(sent.D - (now() + 14 * DAY)) < 30 && sent.closes === sent.D - 7 * DAY, '2  dated fourteen days on, pickup closing seven days before it');
    const row = H.W.cardDropRows().filter((r) => r.id === sent.id)[0];
    const k = card.groupKeys(sent.D);
    ok(row && row.state === 'out' && row.key === k.P && row.refund === k.R && row.key !== card.key, '2  locked to the card’s key for that date with its refund key, never to P');
    const tokenRow = JSON.parse(H.storage.getItem('foxy.card.deliveries'))[0];
    const proofs = H.W.tokenInfo(tokenRow.token).proofs;
    ok(proofs.every((p) => p.secret === H.W.cardSecret(JSON.parse(p.secret)[1].nonce, k.P, sent.D, k.R, 4)), '2  every secret is the card’s own, byte for byte (locktime, refund, SIG_ALL)');
    ok(proofs.every((p) => p.dleq && p.dleq.e && p.dleq.s && p.dleq.r), '2  with the mint’s proof on every piece');
    await H.W.cardDropPost();
    const W0 = Math.floor(now() / WEEK), W1 = Math.floor((sent.D - 7 * DAY) / WEEK);
    const want = [W0, W1].filter((v, i, a) => a.indexOf(v) === i).map((W) => H.W._cardBox(inboxName(C, W), 0).Q).sort();
    const got = H.phone.posted.filter((p) => J(p.body).type === 'foxy-card-drop').map((p) => p.to).sort();
    // (each twice, each wrap at a second of its own: 08j-card-delivery.js `cdPostTwice`)
    const each = got.filter((v, i, a) => a.indexOf(v) === i);
    ok(JSON.stringify(each) === JSON.stringify(want) && got.length === 2 * want.length, '2  posted to box 0 of every week its pickup window touches, twice',
       got.length + ' posts to ' + each.length + ' of ' + want.length);
    await H.W.cardDropPost();
    ok(H.phone.posted.filter((p) => J(p.body).type === 'foxy-card-drop').length === got.length, '2  and not again the same day');
    const s = H.W.cardDropSummary(card.key);
    ok(s.waiting.sat === 1500, '2  MY CARDS: 1,500 waiting for pickup', JSON.stringify(s.waiting));
  }

  /* ---- 3: refusals before anything is made -------------------------------------------------------------------------------------- */
  {
    const no = async (p) => { try { await p; return 'went'; } catch (e) { return e.card || e.message; } };
    ok(await no(R.W.cardDropSend(card.key, 100)) === 'not-yours', '3  a phone that does not own the card cannot send it money for pickup');
  }

  /* ---- 3b: made, but not as the card writes it: kept, never posted ------------------------------------------------------------------ */
  {
    const FW = H.window.FoxyWallet;
    const real = FW.sendToken;
    // a send whose refund key is not the card's for that date (a fault anywhere between the keys and the mint)
    FW.sendToken = (n, o) => real.call(FW, n, Object.assign({}, o, { refundTo: H.W.cardKeysFrom(card.key, 'ab'.repeat(32), card.state.record.refund, o.lockUntil).refund }));
    let why = '';
    try { await H.W.cardDropSend(card.key, 40); } catch (e) { why = e.card || e.message; }
    FW.sendToken = real;
    const kept = H.W.cardDropRows().filter((r) => r.state === 'kept');
    const postedBefore = H.phone.posted.length;
    await H.W.cardDropPost();
    ok(why === 'misfit-kept' && kept.length === 1 && H.phone.posted.length === postedBefore,
       '3b pieces not as the card rebuilds them are kept for the take-back after their date, and never posted', JSON.stringify({ why, kept: kept.length }));
  }

  /* ---- 4: a reader finds it through the card's INBOX and puts it on with the PIN ----------------------------------------------------- */
  let readerProof = 0;
  {
    card.tap();
    const read = await R.W.cardLook(card);
    ok(R.W.cardInboxRead(card.key), '4  a reader’s read of a card with an owner reads its inbox (no PIN)');
    ok(card.sent.some((a) => /^b01e/.test(a)), '4  INBOX was asked of the card');
    const found = await R.W.cardPickupLook(card.key);
    ok(found.amount === 1500 && found.drops.length === 1, '4  it finds 1,500 sats waiting, checked (mint, unit, date, the mint’s proof, unspent)', JSON.stringify({ a: found.amount, n: found.drops.length }));
    ok(R.phone.looks.length === 1 && R.phone.looks[0].keys === 1, '4  one look, box 0 of the week alone read (the owner’s, held to its mark)', JSON.stringify(R.phone.looks));
    const was = card.balance();
    // the card pulled away part way through the load: what went on stays on, nothing is lost or doubled
    card.tap();
    card.leaveBefore('30', 3);
    let pulled = '';
    try { await R.W.cardPickup(card, { pin: '1234', card: card.key }); } catch (e) { pulled = e.card || e.message; }
    const part = card.balance() - was;
    ok(!!pulled && part >= 0 && part < 1500, '4  pulled away mid-load: the tap ends with some of it on', JSON.stringify({ pulled, part }));
    card.tap();
    const r = await R.W.cardPickup(card, { pin: '1234', card: card.key });
    ok(card.balance() === was + 1500, '4  the next tap with the PIN puts the rest on, each piece once', JSON.stringify({ amount: r.amount, bal: card.balance() - was }));
    ok(card.sent.some((a) => /^b01d/.test(a)), '4  after the card gave its keys for the date under the PIN (GROUP_KEYS)');
    ok(R.storage.getItem('foxy.flashcard.owed') === null || JSON.parse(R.storage.getItem('foxy.flashcard.owed')).length === 0, '4  and the reader keeps no row of it');
    await sleep(5);
    await settle();
    const proof = relay.filter((e) => J(e.body).type === 'foxy-card-pickup');
    ok(proof.length === 1, '4  the reader leaves a pickup proof in box 0', String(proof.length));
    readerProof = proof.length;
    // the same delivery again: nothing more goes on
    const again = await R.W.cardPickupLook(card.key);
    card.tap();
    const before2 = card.balance();
    let twice = '';
    try { await R.W.cardPickup(card, { pin: '1234', card: card.key }); } catch (e) { twice = e.card; }
    ok(card.balance() === before2 && (again.amount === 0 || twice === 'nothing' || twice === ''), '4  a delivery found again is not put on twice', JSON.stringify({ again: again.amount, twice }));
  }

  /* ---- 5: the owner hears the proof, and its own read of the card says what is on it ---------------------------------------------- */
  {
    const seen0 = H.W.cardSeen(card.key) || {};
    const moved = await H.W.cardDropOwnerLook();
    const row = H.W.cardDropRows().filter((r) => r.id === sent.id)[0];
    ok(moved === 1 && row.state === 'out' && row.heardAt > 0, '5  the owner’s phone checks the proof (AUTH under P over m) and keeps it as a hint: the send is not marked on the card by it', row.state);
    const seen = H.W.cardSeen(card.key) || {};
    ok(seen.sat === seen0.sat && seen.src !== 'pickup', '5  MY CARDS does not move on a proof', JSON.stringify({ src: seen.src, sat: seen.sat }));
    // the owner's own whole read of the card: the pieces are there, so the send is on the card, and MY CARDS shows what the card holds
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const row2 = H.W.cardDropRows().filter((r) => r.id === sent.id)[0];
    const seen2 = H.W.cardSeen(card.key) || {};
    ok(row2.state === 'oncard' && row2.at2 === 'pickup', '5  the owner’s own read lists its pieces: the send is on the card', row2.state);
    ok(seen2.sat === card.balance() && seen2.sat >= 1500, '5  MY CARDS moves on with that read, by what the card holds', JSON.stringify({ sat: seen2.sat, card: card.balance() }));
    ok(H.W.cardDropSummary(card.key).waiting.sat === 0, '5  and nothing is waiting any more');
  }

  /* ---- 6: the owner's own tap puts its open sends on ------------------------------------------------------------------------------- */
  {
    const s2 = await H.W.cardDropSend(card.key, 300);
    card.tap();
    const was = card.balance();
    const r = await H.W.cardWrite(card, { pin: '1234' });
    const row = H.W.cardDropRows().filter((x) => x.id === s2.id)[0];
    ok(card.balance() === was + 300 && row.state === 'oncard', '6  the owner’s next tap with the PIN puts what it sent on, with no box', JSON.stringify({ d: card.balance() - was, state: row.state }));
  }

  /* ---- 6b: a pickup proof any reader can make with one tap and no PIN, with nothing loaded ---------------------------------------------
   * The card answers AUTH to anyone, over any sixteen bytes. A reader that read INBOX (no PIN) can read the owner's send in box 0 (its
   * nonces), ask AUTH over the m those nonces give, and post that as a pickup proof signed with s(W,0). Raw commands here: none of the
   * app's write code. The send must stay waiting: still put on at the owner's next tap with its PIN, and still taken back after its
   * date when it never went on, and on show meanwhile. */
  const forgeProof = async (onCard, send) => {
    onCard.tap();
    await onCard.send('00a404000bf04341534855434152440100');
    const inbox = String(await onCard.send('b01e000024'));
    const W = parseInt(inbox.slice(64, 72), 16);
    const box0 = R.W._cardBox(inbox.slice(0, 64), 0);
    const drop = relay.map((e) => (e.to === box0.Q ? J(e.body) : null)).filter((j) => j && j.type === 'foxy-card-drop' && j.id === send.id)[0];
    const nonces = R.W.tokenInfo(drop.token).proofs.map((p) => JSON.parse(p.secret)[1].nonce);
    const rand16 = crypto.randomBytes(16).toString('hex');
    const m = sha('CashuCard/pickup', Buffer.from(nonces.join('') + rand16, 'hex')).slice(0, 16).toString('hex');
    const auth = String(await onCard.send('b0150000' + '10' + m + '50'));
    const hex = nonces.length.toString(16).padStart(2, '0') + nonces.join('') + rand16 + auth.slice(0, 160);
    const msg = { v: 1, type: 'foxy-card-pickup', W, j: 0, id: crypto.randomBytes(16).toString('hex'), D: 0, token: hex };
    msg.sig = R.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([msg.v, msg.type, msg.W, msg.j, msg.id, msg.D, msg.token]))), box0.s);
    relay.push({ to: box0.Q, body: JSON.stringify(msg) });
    return /9000$/.test(auth);
  };
  {
    const s9 = await H.W.cardDropSend(card.key, 1500);
    await H.W.cardDropPost();
    const seen0 = (H.W.cardSeen(card.key) || {}).sat || 0;
    const bal0 = card.balance();
    const answered = await forgeProof(card, s9);
    await H.W.cardDropOwnerLook();
    const row = H.W.cardDropRows().filter((r) => r.id === s9.id)[0];
    ok(answered && card.balance() === bal0 && row.state === 'out', '6b a proof a reader made with one tap and no PIN, nothing loaded: the send still waits', row.state);
    ok(((H.W.cardSeen(card.key) || {}).sat || 0) === seen0 && H.W.cardDropSummary(card.key).waiting.sat >= 1500, '6b MY CARDS is not moved, and the 1,500 still shows as waiting',
       JSON.stringify({ seen: (H.W.cardSeen(card.key) || {}).sat, waiting: H.W.cardDropSummary(card.key).waiting }));
    card.tap();
    const was = card.balance();
    await H.W.cardWrite(card, { pin: '1234' });
    const row2 = H.W.cardDropRows().filter((r) => r.id === s9.id)[0];
    ok(card.balance() === was + 1500 && row2.state === 'oncard', '6b the owner’s next tap with its PIN puts it on', JSON.stringify({ d: card.balance() - was, state: row2.state }));

    // a card of its own, never tapped with its PIN again: the send a proof claimed comes back after its date
    const card3 = newCard(H, undefined, { floorBits: CHEAP });
    await H.W.cardSetUp(card3, { pin: '2468', recoverable: true });
    card3.tap();
    H.W.cardSeenNote(await H.W.cardLook(card3, { mine: true }));
    const s10 = await H.W.cardDropSend(card3.key, 700);
    await H.W.cardDropPost();
    await forgeProof(card3, s10);
    await H.W.cardDropOwnerLook();
    // the owner's own whole read: its pieces are not on it, so it is not on the card, and MY CARDS says what the card holds
    card3.tap();
    H.W.cardSeenNote(await H.W.cardLook(card3, { mine: true }));
    const row3 = H.W.cardDropRows().filter((r) => r.id === s10.id)[0];
    ok(row3.state === 'out' && ((H.W.cardSeen(card3.key) || {}).sat || 0) === card3.balance(), '6b the owner’s own read does not list its pieces: still waiting, and MY CARDS shows what the card holds', row3.state);
    // between its pickup's close and a day after its date: still on show, as not picked up, and said on the restore screen
    const realNow = H.window.Date.now.bind(H.window.Date);
    const mid = s10.D - now() - DAY;
    H.window.Date.now = () => realNow() + mid * 1000;
    const sumMid = H.W.cardDropSummary(card3.key);
    const listMid = H.W.cardsList().filter((x) => x.key === card3.key)[0] || {};
    H.window.Date.now = realNow;
    ok(sumMid.waiting.sat === 0 && sumMid.due.sat === 700 && sumMid.dueAt === s10.D + DAY && listMid.sent === 700 && !listMid.sentDue,
       '6b after its pickup closed it still shows: 700 not picked up, back a day after its date, on RESTORE LOST CARD as not due yet', JSON.stringify({ due: sumMid.due, sent: listMid.sent, sentDue: listMid.sentDue }));
    // a day after its date: RESTORE LOST CARD on that card brings it back (as the next connect's take-back would)
    const later = s10.D - now() + DAY + 600;
    H.window.Date.now = () => realNow() + later * 1000;
    keepHeader(H, now() + later);
    const listDue = H.W.cardsList().filter((x) => x.key === card3.key)[0] || {};
    const hb = await H.W.balanceSats();
    let got = null;
    try { got = await H.W.cardTakeBack(card3.key); } catch (e) { got = { refused: e.card || e.message }; }
    await settle();
    const ha = await H.W.balanceSats();
    const row4 = H.W.cardDropRows().filter((r) => r.id === s10.id)[0];
    H.window.Date.now = realNow;
    keepHeader(H, tip);
    ok(listDue.sentDue === true && got && got.amount === 700 && ha - hb === 700 && row4.state === 'back', '6b a day after its date RESTORE LOST CARD brings the 700 back to the owner',
       JSON.stringify({ sentDue: listDue.sentDue, got, d: ha - hb, state: row4.state }));
  }

  /* ---- 7: a hostile relay, a forged or misdirected delivery ------------------------------------------------------------------------- */
  {
    const card2 = newCard(H, undefined, { floorBits: CHEAP });
    await H.W.cardSetUp(card2, { pin: '4321', recoverable: true });
    const s3 = await H.W.cardDropSend(card2.key, 200);
    await H.W.cardDropPost();
    // a delivery for card2, re-signed into card's own box 0 by someone who read card's inbox (a past reader)
    const W = Math.floor(tip / WEEK);
    const nameA = inboxName(C, W);
    const boxA = H.W._cardBox(nameA, 0);
    const forBody = relay.filter((e) => { const j = J(e.body); return j.type === 'foxy-card-drop' && j.id === s3.id; })[0];
    const moved = JSON.parse(forBody.body);
    moved.W = W; moved.j = 0;
    const digest = sha(JSON.stringify([moved.v, moved.type, moved.W, moved.j, moved.id, moved.D, moved.token]));
    moved.sig = H.window.CashuTS.schnorrSignDigest(new Uint8Array(digest), boxA.s);
    // (one with no owner's mark, as anybody who read the card's inbox could post, under another id: dropped unread)
    const unmarked = Object.assign({}, moved, { id: 'cd'.repeat(16) });
    delete unmarked.own;
    unmarked.sig = H.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([unmarked.v, unmarked.type, unmarked.W, unmarked.j, unmarked.id, unmarked.D, unmarked.token]))), boxA.s);
    relay.push({ to: boxA.Q, body: JSON.stringify(unmarked) });
    // (and the same carrying the owner's mark for this card, as only its owner could sign: it is read, and the tap refuses it below)
    moved.own = H.window.CashuTS.schnorrSignDigest(new Uint8Array(sha('foxy-card-owner-v1', digest)), await H.W._cardOwnerKey(card.key));
    relay.push({ to: boxA.Q, body: JSON.stringify(moved) });
    // a forged signature in box 1, on a real send for this card that its owner never posted (taken off the relays here)
    const sx = await H.W.cardDropSend(card.key, 24);
    await H.W.cardDropPost();
    const sxBody = J(relay.filter((e) => J(e.body).id === sx.id)[0].body);
    for (let i = relay.length - 1; i >= 0; i--) if (J(relay[i].body).id === sx.id) relay.splice(i, 1);
    const box1 = H.W._cardBox(nameA, 1);
    const forged = Object.assign({}, sxBody, { W, j: 1, id: 'ab'.repeat(16), sig: H.window.CashuTS.schnorrSignDigest(new Uint8Array(digest), 'cd'.repeat(32)) });
    relay.push({ to: box1.Q, body: JSON.stringify(forged) });
    // junk and an over-large body
    relay.push({ to: boxA.Q, body: 'not json' });
    relay.push({ to: boxA.Q, body: 'x'.repeat(70000) });
    card.tap();
    await R.W.cardLook(card);
    const found = await R.W.cardPickupLook(card.key);
    ok(found.drops.length === 1 && found.drops[0].id === s3.id, '7  a forged signature, junk, an over-large body and a message with no owner’s mark are dropped unread; one with the mark is read', JSON.stringify(found.drops.map((d) => d.id.slice(0, 6))));
    card.tap();
    const was = card.balance();
    let why = '';
    let wrote = -1;
    try { const r = await R.W.cardPickup(card, { pin: '1234', card: card.key }); wrote = r.wrote; } catch (e) { why = e.card || e.message; }
    ok(card.balance() === was && wrote <= 0, '7  money locked to another card’s keys is never written: the card’s own keys for the date do not rebuild it', JSON.stringify({ why, wrote }));
    // card2 itself finds its own
    card2.tap();
    await R.W.cardLook(card2);
    const f2 = await R.W.cardPickupLook(card2.key);
    ok(f2.amount === 200, '7  and the card it was for finds it in its own box', String(f2.amount));
    // the mint says its pieces are spent (picked up and paid with elsewhere, say): refused
    R.fate = (m) => (/\/v1\/checkstate$/.test(new URL(m.url).pathname)
      ? '200\n' + JSON.stringify({ states: (JSON.parse(m.body).Ys || []).map((Y) => ({ Y, state: 'SPENT', witness: null })) }) : null);
    card2.tap();
    await R.W.cardLook(card2);
    const f3 = await R.W.cardPickupLook(card2.key);
    R.fate = null;
    ok(f3.amount === 0, '7  a piece the mint says is spent is refused', String(f3.amount));
    // and the mint not answering: refused, nothing offered on no word
    R.fate = (m) => (/\/v1\/checkstate$/.test(new URL(m.url).pathname) ? '500\nnot now' : null);
    const f4 = await R.W.cardPickupLook(card2.key);
    R.fate = null;
    ok(f4.amount === 0, '7  a mint that does not answer: nothing offered', String(f4.amount));
  }

  /* ---- 7b: a forged pickup proof is not believed ----------------------------------------------------------------------------------- */
  {
    const s8 = await H.W.cardDropSend(card.key, 48);
    const row = JSON.parse(H.storage.getItem('foxy.card.deliveries')).filter((r) => r.id === s8.id)[0];
    const W = Math.floor(now() / WEEK);
    const box0 = H.W._cardBox(inboxName(C, W), 0);
    // in box 0, signed by its key (anyone who read the card's inbox can), naming the send's nonces, with an AUTH the card never gave
    const hex = row.nonces.length.toString(16).padStart(2, '0') + row.nonces.join('') + '00'.repeat(16) + '11'.repeat(80);
    const m = { v: 1, type: 'foxy-card-pickup', W, j: 0, id: '34'.repeat(16), D: 0, token: hex };
    m.sig = H.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token]))), box0.s);
    relay.push({ to: box0.Q, body: JSON.stringify(m) });
    await H.W.cardDropOwnerLook();
    const after = H.W.cardDropRows().filter((r) => r.id === s8.id)[0];
    ok(after.state === 'out', '7b a pickup proof whose AUTH is not the card\u2019s is not believed: the send still waits', after.state);
  }

  /* ---- 7c: a flood of a card's boxes hides nothing -------------------------------------------------------------------------------
   * A phone that read the card's INBOX once (no PIN) can sign into every box of that week: sixty messages with a later date, the
   * owner's own pieces with the date in their secrets moved (so the signature holds and the mint's proof does not). And anyone who
   * sees a box's address on a relay can post junk to it with no key: four hundred bodies heard before anything real. Neither pushes
   * out the owner's send at a reader, nor a pickup proof at the owner's phone. */
  {
    const s11 = await H.W.cardDropSend(card.key, 1200);
    await H.W.cardDropPost();
    const W = Math.floor(now() / WEEK);
    const box0 = H.W._cardBox(inboxName(C, W), 0);
    const real = J(relay.filter((e) => e.to === box0.Q && J(e.body).id === s11.id)[0].body);
    const ps = R.W.tokenInfo(real.token).proofs;
    for (let i = 0; i < 60; i++) {
      const D = s11.D + 1000 + i;
      const bogus = ps.map((p) => { const s = JSON.parse(p.secret); s[1].tags = s[1].tags.map((t) => (t[0] === 'locktime' ? ['locktime', String(D)] : t)); return Object.assign({}, p, { secret: JSON.stringify(s) }); });
      const tok = R.window.CashuTS.getEncodedToken({ mint: R.W.tokenInfo(real.token).mint, unit: 'sat', proofs: bogus });
      const m = { v: 1, type: 'foxy-card-drop', W, j: 0, id: crypto.randomBytes(16).toString('hex'), D, token: tok };
      m.sig = R.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token]))), box0.s);
      relay.unshift({ to: box0.Q, body: JSON.stringify(m) });
    }
    for (let i = 0; i < 400; i++) relay.unshift({ to: box0.Q, body: 'x' });
    card.tap();
    await R.W.cardLook(card);
    const found = await R.W.cardPickupLook(card.key);
    ok(found.drops.some((d) => d.id === s11.id), '7c sixty signed messages that are not money and four hundred junk bodies, heard first, do not hide the owner’s send from a reader',
       JSON.stringify({ found: found.drops.map((d) => d.amount) }));
    // the reader puts it on; its pickup proof reaches the owner's phone through the same flood
    card.tap();
    try { await R.W.cardPickup(card, { pin: '1234', card: card.key }); } catch (e) { /* nothing found to put on */ }
    await sleep(5);
    const proof = relay.filter((e) => e.to === box0.Q && J(e.body).type === 'foxy-card-pickup').pop();
    if (proof) { relay.splice(relay.indexOf(proof), 1); for (let i = 0; i < 400; i++) relay.unshift({ to: box0.Q, body: 'y' }); relay.push(proof); }
    await H.W.cardDropOwnerLook();
    const row = H.W.cardDropRows().filter((r) => r.id === s11.id)[0];
    ok(!!proof && row.heardAt > 0, '7c and the owner’s phone hears the pickup proof behind four hundred more', JSON.stringify({ proof: !!proof, heard: row.heardAt }));
    // (the flood off the relays, for what follows)
    for (let i = relay.length - 1; i >= 0; i--) { const b = relay[i].body; if (b === 'x' || b === 'y' || (J(b).D > s11.D && J(b).D <= s11.D + 1060 && J(b).j === 0 && J(b).type === 'foxy-card-drop')) relay.splice(i, 1); }
  }

  /* ---- 8: a broken mint proof, a closed pickup ------------------------------------------------------------------------------------- */
  {
    const s4 = await H.W.cardDropSend(card.key, 64);
    await H.W.cardDropPost();
    // a copy of it with the mint's proof broken, re-signed into the box (a past reader could)
    const W = Math.floor(tip / WEEK);
    const boxA = H.W._cardBox(inboxName(C, W), 0);
    const orig = JSON.parse(relay.filter((e) => { const j = J(e.body); return j.type === 'foxy-card-drop' && j.id === s4.id && j.W === W; })[0].body);
    // its pieces' proofs broken: a send of its own that its owner never posted (taken off the relays here)
    const sb = await H.W.cardDropSend(card.key, 8);
    await H.W.cardDropPost();
    const sbTok = J(relay.filter((e) => J(e.body).id === sb.id)[0].body).token;
    for (let i = relay.length - 1; i >= 0; i--) if (J(relay[i].body).id === sb.id) relay.splice(i, 1);
    const info = H.W.tokenInfo(sbTok);
    const p0 = Object.assign({}, info.proofs[0], { dleq: Object.assign({}, info.proofs[0].dleq, { s: '11'.repeat(32) }) });
    const badTok = H.window.CashuTS.getEncodedToken({ mint: info.mint, unit: "sat", proofs: [p0] });
    if (badTok) {
      const bad = Object.assign({}, orig, { id: 'ef'.repeat(16), D: sb.D, token: badTok });
      const dg = sha(JSON.stringify([bad.v, bad.type, bad.W, bad.j, bad.id, bad.D, bad.token]));
      bad.sig = H.window.CashuTS.schnorrSignDigest(new Uint8Array(dg), boxA.s);
      relay.push({ to: boxA.Q, body: JSON.stringify(bad) });
    }
    card.tap();
    await R.W.cardLook(card);
    const found = await R.W.cardPickupLook(card.key);
    ok(found.drops.some((d) => d.id === s4.id) && !found.drops.some((d) => d.id === 'ef'.repeat(16)), '8  a delivery whose mint proof does not hold is refused; the real one is offered',
       JSON.stringify(found.drops.map((d) => d.id.slice(0, 6))) + (badTok ? '' : ' (no encoder: bad proof not planted)'));
    // seven days and a minute on: pickup has closed
    const real = R.window.Date.now.bind(R.window.Date);
    R.window.Date.now = () => real() + (7 * DAY + 60) * 1000;
    const late = await R.W.cardPickupLook(card.key);
    R.window.Date.now = real;
    ok(late.amount === 0, '8  seven days before its date pickup has closed: nothing is offered', String(late.amount));
  }

  /* ---- 9: the relays down, then back ------------------------------------------------------------------------------------------------ */
  {
    relayDown = true;
    const before = relay.length;
    const s5 = await H.W.cardDropSend(card.key, 32);
    await H.W.cardDropPost();
    const row = H.W.cardDropRows().filter((r) => r.id === s5.id)[0];
    ok(relay.length === before && Object.keys(row.posted || {}).length === 0 && row.tries > 0, '9  relays down: nothing posted, the try counted, the money filed');
    relayDown = false;
    await H.W.cardDropPost();
    const row2 = H.W.cardDropRows().filter((r) => r.id === s5.id)[0];
    ok(Object.keys(row2.posted || {}).length >= 1, '9  back up: posted at the next round');
  }

  /* ---- 9b: a restore from the words reads the copy back -------------------------------------------------------------------------- */
  {
    H.W._cashuIdCopyMs = 1;
    const s7 = await H.W.cardDropSend(card.key, 128);
    await H.W.cardDropPost();
    await sleep(5);
    await H.W.cardDropPost();
    const copies = H.phone.posted.filter((p) => J(p.body).type === 'foxy-card-drop-copy' && J(p.body).id === s7.id);
    ok(copies.length === 1, '9b a copy of the send goes to this seed’s recovery key once a relay took it', String(copies.length));
    // the phone restored from the same words, with nothing in its store: the copy, read back, rebuilds the send and the card's row
    const H2 = await fundedNoHandOff({ feePpk: 0, sharedMint: H.mint, words: PHONE_WORDS, phone: withRelays(PHONE_WORDS) }, 0);
    H2.window.__foxyTestHooks = true;
    const said = copies.length ? await H2.W._cardDropCopy(J(copies[0].body)) : 'none';
    const row = H2.W.cardDropRows().filter((x) => x.id === s7.id)[0];
    ok(said === 'rebuilt' && row && row.state === 'out' && !!H2.W.cardsKnown()[card.key], '9b restored: the send and the card’s row come back from the copy and the words', said);
    // the same copy from other words is not believed
    const O = await fundedNoHandOff({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 0);
    O.window.__foxyTestHooks = true;
    const other = copies.length ? await O.W._cardDropCopy(J(copies[0].body)) : 'none';
    ok(other === 'refused' && O.W.cardDropRows().length === 0, '9b a copy whose refund key is not these words’ is refused', other);
    // a copy whose token was swapped for one locked elsewhere is refused
    const forged = Object.assign({}, J(copies[0].body), { id: '12'.repeat(16), token: J(relay.filter((e) => J(e.body).type === 'foxy-card-drop')[0].body).token });
    const H3 = await fundedNoHandOff({ feePpk: 0, sharedMint: H.mint, words: PHONE_WORDS, phone: withRelays(PHONE_WORDS) }, 0);
    H3.window.__foxyTestHooks = true;
    const f = await H3.W._cardDropCopy(forged);
    ok(f === 'refused', '9b a copy whose pieces are not locked as the words lock that date is refused', f);
  }

  /* ---- 10: not picked up, back to the owner a day after its date ----------------------------------------------------------------------- */
  {
    const open = H.W.cardDropRows().filter((r) => r.state === 'out');
    const sum = open.reduce((n, r) => n + r.amount, 0);
    const early = await H.W.cardDropTakeBack();
    ok(early.sat === 0, '10 nothing is taken back before its date');
    const real = H.window.Date.now.bind(H.window.Date);
    // two hours after the soonest date: inside the day the card keeps for a slow reader, so nothing yet (the refund key is good at the mint by now)
    const soonest = Math.min(...H.W.cardDropRows().filter((r) => r.state === 'out' || r.state === 'kept').map((r) => r.D));
    const inDay = soonest - now() + 2 * 3600;
    H.window.Date.now = () => real() + inDay * 1000;
    keepHeader(H, now() + inDay);
    const margin = await H.W.cardDropTakeBack();
    H.window.Date.now = real;
    keepHeader(H, tip);
    ok(margin.sat === 0 && margin.usd === 0,
       '10 two hours after its date nothing is taken back: a day is kept for a slow reader', JSON.stringify(margin));
    const later = 16 * DAY;
    H.window.Date.now = () => real() + later * 1000;
    keepHeader(H, now() + later);
    /* P2-H10: the mint says the pieces are PENDING (the card itself may be spending them): no word at all. Nothing is taken back,
     * and no row is called on the card with its token wiped; the next take-back asks again */
    const stored = () => JSON.parse(H.storage.getItem('foxy.card.deliveries') || '[]');
    const openIds = stored().filter((r) => (r.state === 'out' || r.state === 'kept') && r.token).map((r) => r.id);
    H.fate = (m) => (/\/v1\/checkstate$/.test(new URL(m.url).pathname)
      ? '200\n' + JSON.stringify({ states: (JSON.parse(m.body).Ys || []).map((Y) => ({ Y, state: 'PENDING', witness: null })) }) : null);
    const pending = await H.W.cardDropTakeBack();
    H.fate = null;
    const still = stored().filter((r) => openIds.indexOf(r.id) >= 0);
    ok(pending.sat === 0 && pending.usd === 0 && openIds.length > 0 && still.length === openIds.length && still.every((r) => (r.state === 'out' || r.state === 'kept') && !!r.token),
      '10 pieces the mint calls PENDING: nothing taken back, every row still out with its token (P2-H10)', JSON.stringify({ pending, states: still.map((r) => [r.state, !!r.token]) }));
    {
      // (red team DEP-C3: the mint saying PENDING of a piece is no word either way: nothing taken back, and the send not marked on the card)
      const outBefore = H.W.cardDropRows().filter((r) => r.state === 'out').map((r) => r.id);
      H.fate = (m) => {
        if (!/\/v1\/checkstate$/.test(new URL(m.url).pathname)) return null;
        const said = String(H.mint.handle(m));
        const head = said.slice(0, said.indexOf('\n')), body = JSON.parse(said.slice(said.indexOf('\n') + 1));
        (body.states || []).forEach((x) => { x.state = 'PENDING'; });
        return head + '\n' + JSON.stringify(body);
      };
      const pend = await H.W.cardDropTakeBack();
      H.fate = null;
      const stillOut = (JSON.parse(H.storage.getItem('foxy.card.deliveries') || '[]') || []).filter((r) => outBefore.indexOf(r.id) >= 0);
      ok(pend.sat === 0 && outBefore.length > 0 && stillOut.length === outBefore.length && stillOut.every((r) => r.state === 'out' && !!r.token),
         '10 DEP-C3: the mint saying its pieces are PENDING: nothing taken back, and the send kept as it was, token and all', JSON.stringify({ pend, states: stillOut.map((r) => r.state) }));
    }
    const before = await H.W.balanceSats();
    const back = await H.W.cardDropTakeBack();
    await settle();
    const after = await H.W.balanceSats();
    H.window.Date.now = real;
    ok(back.sat > 0 && after > before, '10 a day after its date, what was not picked up comes back by the refund key', JSON.stringify({ back, sum, d: after - before }));
    const rows = H.W.cardDropRows();
    ok(rows.filter((r) => r.state === 'oncard').every((r) => r.backAt === undefined), '10 what the card picked up is never taken back as not picked up');
  }

  /* ---- 11: a reader at another mint does not offer it ----------------------------------------------------------------------------- */
  {
    const X = await fundedNoHandOff({ feePpk: 0, second: true, mint: MINT2, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 0);
    keepHeader(X, tip);
    const s6 = await H.W.cardDropSend(card.key, 16);
    await H.W.cardDropPost();
    card.tap();
    await X.W.cardLook(card);
    const f = await X.W.cardPickupLook(card.key);
    ok(f.amount === 0, '11 a reader whose wallet is at another mint checks nothing it cannot, and offers nothing', String(f.amount));
    void s6;
  }

  console.log(failed ? '\n' + failed + ' card-delivery check(s) failed' : '\nall card-delivery checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
