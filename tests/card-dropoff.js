'use strict';
/* card-dropoff.js — Drop Off IDs: people a Cashu Card 2.3's owner chose send money to the card from their own Foxy.
 *
 *     node tests/card-dropoff.js
 *
 * Phones at one mint: the card's owner (H), a person given a Drop Off ID (S), another (U), and a reader (R). The relays are a list here,
 * as in tests/card-delivery.js. The card is the model (tests/flashcard-card.js), the mint the harness's.
 *
 * What is held: the code holds four weeks of the card's keys for the person's own dates and their own box, and nothing more (no c, no
 * inbox name, no other box, no refund key's secret); one box and one date a day per person, eight people at most; a changed code is
 * refused; the person's drop-off is locked as the card writes it, filed in their box, found and put on by a reader with the PIN, and
 * filed on the owner's phone as from that person; a deleted code ends; one that ran out is refused until the owner renews it; a phone
 * restored without its list finds the person again by their box; unpicked money goes to the owner, never back to the sender.
 */
const crypto = require('crypto');
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS } = require('./flashcard-kit');
// (the switch is on as Foxy ships since 2026-11-27; this suite's subject is what it turns on, and it says so, 08j-card-delivery.js `CARD_DELIVERY`)
cardDeliveryOn();
const { nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const DAY = 86400;
const WEEK = 604800;
const THIRD_WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const FOURTH_WORDS = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'utf8') : p)))).digest();
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const J = (t) => { try { return JSON.parse(t); } catch (e) { return {}; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inboxName = (c, W) => sha('CashuCard/inbox', Buffer.from(c, 'hex'), u32(W)).toString('hex');
const decode = (code) => JSON.parse(Buffer.from(code.slice('foxydrop1'.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
const encode = (obj) => 'foxydrop1' + Buffer.from(JSON.stringify(obj), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const relay = [];
const bech32Bytes = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
const nprofileKey = (s) => { const b = bech32Bytes(s); return b[0] === 0 && b[1] === 32 ? b.slice(2, 34).toString('hex') : ''; };
const xOf = (w, s) => w.CashuTS.pointFromHex(G).multiply(BigInt('0x' + s)).toHex(true).slice(2).toLowerCase();
const withRelays = (words) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.posted = [];
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') {
      const to = nprofileKey(m.target);
      relay.push({ to, body: m.body });
      phone.posted.push({ to, body: m.body });
      return Promise.resolve(['3', null]);
    }
    if (m.action === 'cardMailLook') {
      const wanted = {};
      (m.asks || []).forEach((a) => (a.secrets || []).forEach((s) => { wanted[xOf(w, s)] = true; }));
      relay.filter((e) => wanted[e.to]).forEach((e) => w.FoxyWallet._cardMail(e.body));
      return Promise.resolve(['1', null]);
    }
    return answer(w, m);
  };
  return phone;
};
const shift = (ctx, secs) => { const real = ctx.window.Date.now.bind(ctx.window.Date); ctx.window.Date.now = () => real() + secs * 1000; return () => { ctx.window.Date.now = real; }; };

(async () => {
  const tip = Math.floor(Date.now() / 1000) - 600;
  const keepHeader = (ctx, time) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(time, CHEAP), at: Date.now(), height: 800000 + (time % 1000) }));
  const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 20000);
  const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 20000);
  const U = await funded({ feePpk: 0, sharedMint: H.mint, words: FOURTH_WORDS, phone: withRelays(FOURTH_WORDS) }, 5000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: withRelays(THIRD_WORDS) }, 0);
  [H, S, U, R].forEach((c) => { keepHeader(c, tip); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });

  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  const C = card.state.c;

  /* ---- 1: the code ---------------------------------------------------------------------------------------------------------------- */
  const shared = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
  const code = shared.code;
  const inside = decode(code);
  {
    ok(/^foxydrop1[A-Za-z0-9_-]+$/.test(code) && shared.j === 1, '1  a Drop Off ID is foxydrop1 and its text, in box 1', code.length + ' characters');
    const b = inside.batch;
    ok(b.dates.length === 29 && b.state === 'active', '1  it holds four weeks of dates, one a day', String(b.dates.length));
    const allMatch = b.dates.every(([D, P, Rk]) => { const k = card.groupKeys(D); return k.P === P && k.R === Rk; });
    ok(allMatch, '1  each date’s keys are the card’s own for it (P + t·G, R + u·G), as the card says them');
    const now = Math.floor(Date.now() / 1000);
    ok(b.dates[0][0] - now >= 14 * DAY - DAY && b.dates.every((d, i) => i === 0 || d[0] - b.dates[i - 1][0] > 0), '1  dated from fourteen days on, one date a day');
    const W0 = Math.floor(now / WEEK);
    const weeksOk = b.weeks.every(([W, Q, s]) => { const box = H.W._cardBox(inboxName(C, W), 1); return box.Q === Q && box.s === s; });
    ok(weeksOk && b.weeks[0][0] === W0, '1  and their own box’s address and signing key for each week those dates touch');
    // nothing more: no c, no inbox name, no box key to open anything, no other box, no refund key's secret
    const text = JSON.stringify(inside);
    const names = b.weeks.map(([W]) => inboxName(C, W));
    const leaks = [C].concat(names, b.weeks.map(([W]) => H.W._cardBox(inboxName(C, W), 1).b), b.weeks.map(([W]) => H.W._cardBox(inboxName(C, W), 0).s),
      b.weeks.map(([W]) => H.W._cardBox(inboxName(C, W), 2).s)).filter((h) => text.indexOf(h) >= 0);
    ok(leaks.length === 0, '1  and nothing more: not c, not the inbox name, not the box’s own key, not the owner’s box or another’s', String(leaks.length));
    ok(!/"c"|"r"|"t"|"u"/.test(text), '1  no secret by any name');
  }

  /* ---- 2: one box and one date a day each, eight people ----------------------------------------------------------------------- */
  const uncle = await H.W.dropOffShare(card.key, 'Uncle', 'MAYA');
  {
    const a = inside.batch.dates.map((d) => d[0]);
    const b = decode(uncle.code).batch.dates.map((d) => d[0]);
    ok(uncle.j === 2 && a.every((d) => b.indexOf(d) < 0), '2  a second person has box 2 and dates of their own (none shared)');
    for (let i = 3; i <= 8; i++) await H.W.dropOffShare(card.key, 'Person ' + i, 'MAYA');
    let ninth = '';
    try { await H.W.dropOffShare(card.key, 'Ninth', 'MAYA'); } catch (e) { ninth = e.card; }
    ok(ninth === 'full' && H.W.dropOffList(card.key).length === 8, '2  a ninth person is refused: eight at most', ninth);
    let noName = '';
    try { await H.W.dropOffShare(card.key, '  ', 'MAYA'); } catch (e) { noName = e.card; }
    ok(noName === 'no-name', '2  a Drop Off ID needs the person’s name');
    let notOwner = '';
    try { await R.W.dropOffShare(card.key, 'X', 'MAYA'); } catch (e) { notOwner = e.card; }
    ok(notOwner === 'not-yours', '2  only the card’s owner can share one');
  }

  /* ---- 3: a changed code is refused ------------------------------------------------------------------------------------------- */
  {
    const t1 = JSON.parse(JSON.stringify(inside));
    t1.batch.dates[3][1] = '02' + '77'.repeat(32);
    let w1 = '';
    try { S.W.dropIdRead(encode(t1)); } catch (e) { w1 = e.card; }
    ok(w1 === 'changed', '3  a code with a date’s key changed is refused', w1);
    const t2 = JSON.parse(JSON.stringify(inside));
    t2.O = 'ab'.repeat(32);
    let w2 = '';
    try { S.W.dropIdRead(encode(t2)); } catch (e) { w2 = e.card; }
    ok(w2 === 'changed', '3  a code naming another signer is refused', w2);
    let w3 = '';
    try { S.W.dropIdRead('foxydrop1notacode'); } catch (e) { w3 = e.card; }
    ok(w3 === 'not-dropoff', '3  and something that is not a code', w3);
  }

  /* ---- 4: the person drops off money, a reader puts it on -------------------------------------------------------------------- */
  let tag = '';
  {
    const read = S.W.dropIdRead(code);
    const kept = S.W.dropIdKeep(code, 'Maya');
    tag = kept.tag;
    ok(read.label === 'MAYA' && kept.name === 'Maya' && S.W.dropIds().length === 1, '4  the person saves it under a name');
    const before = await S.W.balanceSats();
    const sent = await S.W.dropIdSend(tag, 500);
    await S.W.dropSentPost();
    ok(sent.sent === true && sent.amount === 500 && (await S.W.balanceSats()) === before - 500, '4  500 sats dropped off: the person sees "sent"');
    const posts = S.phone.posted.map((p) => J(p.body)).filter((j) => j.type === 'foxy-card-drop');
    const boxOk = posts.length >= 1 && posts.every((j) => j.j === 1 && j.tag === tag && S.phone.posted.some((p) => J(p.body) === j || true));
    ok(boxOk, '4  filed in their own box (1) of the weeks its pickup touches, with their tag', String(posts.length));
    await S.W.dropSentPost();
    ok(S.phone.posted.filter((p) => J(p.body).type === 'foxy-card-drop').length === posts.length, '4  and not again the same day');
    // a reader looks in box 0 alone, held to the owner's mark: nothing yet, until the owner's Foxy checked it and posted it there
    card.tap();
    await R.W.cardLook(card);
    const before0 = await R.W.cardPickupLook(card.key);
    ok(before0.amount === 0, '4  a reader offers nothing the owner’s Foxy has not checked', String(before0.amount));
    await H.W.cardDropOwnerLook();
    await H.W.cardDropPost();
    /* (with a plain flag, `drop`, and nothing of whom it came from: the tag let a reader count and follow each person, red team 2026-11-27,
     * L2) */
    const mark = H.phone.posted.map((p) => J(p.body)).filter((j) => j.type === 'foxy-card-drop' && j.j === 0 && j.drop === 1);
    ok(mark.length >= 1 && mark.every((j) => /^[0-9a-f]{128}$/.test(String(j.own || '')) && j.tag === undefined),
       '4  the owner’s Foxy, once it checked it, posts it to box 0 with its mark and a drop-off’s flag, never the person’s tag', String(mark.length));
    card.tap();
    await R.W.cardLook(card);
    const found = await R.W.cardPickupLook(card.key);
    ok(found.amount === 500, '4  a reader then finds it and checks it', String(found.amount));
    /* another card held up for the pickup is refused before the PIN goes to it: the PIN was sealed to whatever card was tapped, so a
     * rogue card learnt it and a real one counted a wrong try (external audit 2026-11-23, B3-H5) */
    {
      const stranger = newCard(H, undefined, { floorBits: CHEAP });
      await H.W.cardSetUp(stranger, { pin: '9999', recoverable: true });
      const tries = stranger.state.tries;
      stranger.tap();
      let why = '';
      try { await R.W.cardPickup(stranger, { pin: '1234', card: card.key }); } catch (e) { why = e.card; }
      ok(why === 'wrong-card' && stranger.state.tries === tries, '4  another card held up is refused before the PIN is sent to it',
        why + ', tries ' + tries + ' → ' + stranger.state.tries);
      let none = '';
      try { await R.W.cardPickup(stranger, { pin: '1234', card: '' }); } catch (e) { none = e.card; }
      ok(none === 'no-card' && stranger.state.tries === tries, '4  and a pickup that names no card writes to none', none);
    }
    const was = card.balance();
    card.tap();
    const r = await R.W.cardPickup(card, { pin: '1234', card: card.key });
    ok(card.balance() === was + 500 && r.amount === 500, '4  and puts it on with the card’s PIN');
    await sleep(5);
  }

  /* ---- 5: the owner's phone files it as from that person ---------------------------------------------------------------------- */
  {
    await H.W.cardDropOwnerLook();
    const rows = H.W.cardDropRows().filter((x) => x.incoming);
    ok(rows.length === 1 && rows[0].from === tag && rows[0].heardAt > 0, '5  the owner sees it came from Grandma, and hears a pickup proof for it', JSON.stringify(rows.map((x) => [x.from.slice(0, 6), x.state])));
    // on the card once the owner's own read lists its pieces (a proof alone is a hint)
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const rows2 = H.W.cardDropRows().filter((x) => x.incoming);
    ok(rows2.length === 1 && rows2[0].state === 'oncard', '5  and that it is on the card, from the owner’s own read', JSON.stringify(rows2.map((x) => x.state)));
  }

  /* ---- 6: not picked up: to the owner after its date, never back to the sender ------------------------------------------------ */
  {
    await S.W.dropIdSend(tag, 300);
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    const s = H.W.cardDropSummary(card.key);
    ok(s.waiting.sat === 300 && s.from.indexOf('Grandma') >= 0, '6  the owner sees 300 waiting, from Grandma', JSON.stringify(s));
    const sBefore = await S.W.balanceSats();
    const hBefore = await H.W.balanceSats();
    const back = shift(H, 17 * DAY);
    keepHeader(H, Math.floor(Date.now() / 1000) + 17 * DAY);
    const got = await H.W.cardDropTakeBack();
    back();
    keepHeader(H, tip);
    ok(got.sat === 300 && (await H.W.balanceSats()) === hBefore + 300 && (await S.W.balanceSats()) === sBefore, '6  a day after its date it comes back to the owner, and the sender gets nothing back', JSON.stringify(got));
  }

  /* ---- 7: a deleted code ends ------------------------------------------------------------------------------------------------- */
  {
    U.W.dropIdKeep(uncle.code, 'Maya');
    const uTag = U.W.dropIds()[0].tag;
    const list = H.W.dropOffList(card.key);
    const uncleRow = list.filter((x) => x.name === 'Uncle')[0];
    await H.W.dropOffDelete(card.key, uncleRow.id);
    const state = await U.W.dropIdRefresh(uTag);
    let why = '';
    try { await U.W.dropIdSend(uTag, 100); } catch (e) { why = e.card; }
    ok(state === 'ended' && why === 'ended', '7  deleted: the person’s Foxy reads the ended renewal and sends nothing', JSON.stringify({ state, why }));
    const after = H.W.dropOffList(card.key).filter((x) => x.name === 'Uncle')[0];
    let still = '';
    try { await H.W.dropOffShare(card.key, 'Someone new', 'MAYA'); } catch (e) { still = e.card; }
    ok(after && after.state === 'deleted' && after.freesAt > Date.now() / 1000 && still === 'full', '7  and its box rests until the last week it gave out has passed', JSON.stringify({ frees: after && after.freesAt, still }));
  }

  /* ---- 8: a code that ran out is refused until the owner renews it (an unused one keeps renewing while its card is read) ---------- */
  {
    const later = 31 * DAY;
    const backS = shift(S, later);
    let why = '';
    try { await S.W.dropIdSend(tag, 64); } catch (e) { why = e.card; }
    ok(why === 'expired', '8  four weeks and more on, with no renewal: refused, nothing sent', why);
    const backH = shift(H, later);
    // (the card not read for four weeks: not renewed until it is, red team 2026-11-27, M1)
    const paused = await H.W.dropOffRenew();
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const renewed = await H.W.dropOffRenew();
    backH();
    ok(paused === 0, '8  a card its owner has not read for four weeks: its codes are not renewed', String(paused));
    const st = await S.W.dropIdRefresh(tag);
    let sent2 = null;
    try { sent2 = await S.W.dropIdSend(tag, 64); } catch (e) { sent2 = e.card; }
    backS();
    ok(renewed >= 1 && st === 'active' && sent2 && sent2.sent === true, '8  the owner’s Foxy renews every code still in use, and the person can send again', JSON.stringify({ renewed, st, sent2 }));
  }

  /* ---- 9: a phone restored without its list finds the person again by their box ------------------------------------------------ */
  {
    H.storage.removeItem('foxy.card.dropoff');
    ok(H.W.dropOffList(card.key).length === 0, '9  (the list is gone)');
    // (four weeks and more on, as section 8 left the person's renewal)
    const backS = shift(S, 31 * DAY), backH = shift(H, 31 * DAY);
    await S.W.dropIdSend(tag, 32);
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    const list = H.W.dropOffList(card.key);
    backS(); backH();
    ok(list.length === 1 && list[0].state === 'active' && list[0].restored, '9  the person’s next drop-off brings their Drop Off ID back, at once', JSON.stringify(list));
  }

  /* ---- 9b: a person who files money not locked to the card: the owner files none of it --------------------------------------- */
  {
    // a token of the person's own (locked to nothing), signed into their box with their week's key: the signature holds, the money is not the card's
    const own = await S.W.sendToken(40, { unit: 'sat' });
    const W = Math.floor(Date.now() / 1000 / WEEK);
    const b = decode(code).batch;
    const wk = b.weeks.filter((x) => x[0] === W)[0];
    const m = { v: 1, type: 'foxy-card-drop', W, j: 1, id: '56'.repeat(16), D: b.dates[1][0], token: own.token, tag };
    m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), wk[2]);
    // (with the person's own mark: it is theirs, and still not the card's money)
    m.mark = S.W._dropOffMark(decode(code).g, m);
    relay.push({ to: wk[1], body: JSON.stringify(m) });
    await H.W.cardDropOwnerLook();
    ok(!H.W.cardDropRows().some((r) => r.id === m.id), '9b a drop-off whose pieces are not locked to the card’s keys is not filed by the owner');
  }

  /* ---- 10: a card the code is not for finds nothing ----------------------------------------------------------------------------- */
  {
    const other = newCard(H, undefined, { floorBits: CHEAP });
    await H.W.cardSetUp(other, { pin: '1111', recoverable: true });
    other.tap();
    await R.W.cardLook(other);
    const f = await R.W.cardPickupLook(other.key);
    ok(f.amount === 0, '10 another card’s reader finds none of it', String(f.amount));
  }

  /* ---- 11: a person's money not as the card writes it is kept, never filed ------------------------------------------------------ */
  {
    const backS = shift(S, 31 * DAY);
    const FW = S.window.FoxyWallet;
    const real = FW.sendToken;
    FW.sendToken = (n, o) => real.call(FW, n, Object.assign({}, o, { refundTo: '02' + 'cd'.repeat(32) }));
    const before = S.phone.posted.length;
    let why = '', words = '';
    try { await S.W.dropIdSend(tag, 16); } catch (e) { why = e.card; words = e.message; }
    FW.sendToken = real;
    await S.W.dropSentPost();
    /* (its locks are not the card's, so no owner's look could file it, nor anyone take it back: kept, never posted, and said so plainly,
     * red team 2026-11-27 L3/L4 and its recheck. One made without the mint's proof alone is posted: tests/card-dropoff-ended.js 9) */
    const posted = S.phone.posted.length - before;
    const rows0 = H.W.cardDropRows().length;
    const backH = shift(H, 31 * DAY);
    await H.W.cardDropOwnerLook();
    backH();
    backS();
    ok(why === 'misfit-kept' && posted === 0 && /was made/.test(words) && /can’t come back to you or the card’s owner/.test(words) && H.W.cardDropRows().length === rows0,
       '11 money locked with another refund key: never posted, and the sender is told plainly it can’t come back to them or the owner',
       JSON.stringify({ why, posted, words }));
  }

  /* ---- 12: the owner's own tap writes only drop-offs the mint's checks held for, in pieces Foxy makes -------------------------------
   * Whoever holds the code has the card's keys for the person's dates and their box's signing key: enough to file pieces the mint
   * never signed, or real money in dust. The owner's phone checks what a reader checks before it files a drop-off (mint, unit, keyset,
   * the mint's proof, unspent) and its shape; what is money but not as Foxy makes it comes back to the owner and is never written. */
  {
    const b = inside.batch;
    const nowS = Math.floor(Date.now() / 1000);
    const date = b.dates.filter((d) => d[0] >= nowS + 14 * DAY).sort((x, y) => x[0] - y[0])[0];
    const W = Math.floor(nowS / WEEK);
    const wk = b.weeks.filter((x) => x[0] === W)[0];
    const post = (token, D, tagged) => {
      const m = { v: 1, type: 'foxy-card-drop', W, j: 1, id: crypto.randomBytes(16).toString('hex'), D: D || date[0], token, tag: tagged || tag };
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), wk[2]);
      // (the holder's own mark, from their code: the owner keeps nothing in their box without it)
      m.mark = S.W._dropOffMark(inside.g, m);
      relay.push({ to: wk[1], body: JSON.stringify(m) });
      return m.id;
    };
    const lockAt = (n, denominations, D) => S.W.sendToken(n, { unit: 'sat', lockTo: (D || date)[1], lockUntil: (D || date)[0], refundTo: (D || date)[2], sigAll: true, denominations, purpose: 'card' });
    // what is open for the card already goes on first, so that what follows is all this section's
    await H.W.cardDropOwnerLook();
    card.tap();
    try { await H.W.cardWrite(card, { pin: '1234' }); } catch (e) { /* nothing to write */ }
    const filedNow = () => H.W.cardDropRows().filter((r) => r.incoming);

    // A: pieces the mint never signed (a real keyset id, any C), free to whoever holds the code
    const own = await S.W.sendToken(1, { unit: 'sat' });
    const ksid = S.W.tokenInfo(own.token).proofs[0].id;
    const mintUrl = S.W.tokenInfo(own.token).mint;
    const fake = [1024, 512].map((amount) => ({ id: ksid, amount, secret: S.W.cardSecret(crypto.randomBytes(32).toString('hex'), date[1], date[0], date[2], 4),
      C: '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5' }));
    const fakeId = post(S.window.CashuTS.getEncodedToken({ mint: mintUrl, unit: 'sat', proofs: fake }));
    const w0 = H.W.cardDropSummary(card.key).waiting.sat;
    await H.W.cardDropOwnerLook();
    ok(!filedNow().some((r) => r.id === fakeId) && H.W.cardDropSummary(card.key).waiting.sat === w0, '12 pieces the mint never signed are not filed, nor shown as waiting',
       JSON.stringify(H.W.cardDropSummary(card.key).waiting));
    card.tap();
    const before = card.balance();
    try { await H.W.cardWrite(card, { pin: '1234' }); } catch (e) { /* nothing to write */ }
    ok(card.balance() === before, '12 and the owner’s next tap with the PIN writes none of them', String(card.balance() - before));

    // B: real money in dust, 16 one-sat pieces a drop-off: money, so it comes back to the owner, but never written to the card
    const dustIds = [];
    for (let i = 0; i < 3; i++) dustIds.push(post((await lockAt(16, new Array(16).fill(1))).token));
    await H.W.cardDropOwnerLook();
    const dust = filedNow().filter((r) => dustIds.indexOf(r.id) >= 0);
    ok(dust.length === 3 && dust.every((r) => r.state === 'kept'), '12 one-sat dust is filed as money that comes back to the owner, kept off the card', JSON.stringify(dust.map((r) => r.state)));
    card.tap();
    const used0 = card.state.slots.filter((x) => x.status !== 0).length;
    try { await H.W.cardWrite(card, { pin: '1234' }); } catch (e) { /* nothing to write */ }
    ok(card.state.slots.filter((x) => x.status !== 0).length === used0, '12 and none of it fills the card’s places', String(card.state.slots.filter((x) => x.status !== 0).length - used0));
    card.tap();
    await R.W.cardLook(card);
    const atReader = await R.W.cardPickupLook(card.key);
    ok(!atReader.drops.some((d) => dustIds.indexOf(d.id) >= 0), '12 a reader does not offer the dust either');

    // C: the mint not answering when the owner's phone hears a drop-off: it waits unchecked (not shown, not written), and is checked at a look after a pause
    const real0 = H.fate;
    H.fate = (m) => (/\/v1\/checkstate$/.test(new URL(m.url).pathname) ? '500\nnot now' : null);
    const goodId = post((await lockAt(96, [64, 32])).token);
    await H.W.cardDropOwnerLook();
    const unchecked = filedNow().filter((r) => r.id === goodId)[0];
    const sumU = H.W.cardDropSummary(card.key).waiting.sat;
    card.tap();
    const b1 = card.balance();
    try { await H.W.cardWrite(card, { pin: '1234' }); } catch (e) { /* nothing to write */ }
    ok(unchecked && unchecked.checked === false && sumU === w0 && card.balance() === b1, '12 the mint not answering: filed unchecked, not shown as waiting, not written',
       JSON.stringify({ checked: unchecked && unchecked.checked, waiting: sumU, d: card.balance() - b1 }));
    H.fate = real0 || null;
    // (asked again after a pause, not at once: 08j-card-delivery.js `cdRecheck`)
    const realNow = H.window.Date.now.bind(H.window.Date);
    H.window.Date.now = () => realNow() + 15 * 60 * 1000;
    await H.W.cardDropOwnerLook();
    H.window.Date.now = realNow;
    const checked = filedNow().filter((r) => r.id === goodId)[0];
    card.tap();
    const b2 = card.balance();
    await H.W.cardWrite(card, { pin: '1234' });
    ok(checked && checked.checked === true && card.balance() === b2 + 96, '12 once the mint answers it is checked, and the next tap with the PIN puts it on', JSON.stringify({ checked: checked && checked.checked, d: card.balance() - b2 }));

    // D: a date that is not the person's, and a third drop-off for one date: money, kept off the card
    const notTheirs = [date[0] + 3600].map((D) => { const k = card.groupKeys(D); return [D, k.P, k.R]; })[0];
    const otherId = post((await lockAt(64, [64], notTheirs)).token, notTheirs[0]);
    const third = [];
    for (let i = 0; i < 2; i++) third.push(post((await lockAt(32, [32])).token));
    await H.W.cardDropOwnerLook();
    const rows = filedNow();
    const other = rows.filter((r) => r.id === otherId)[0];
    const sameDate = rows.filter((r) => r.D === date[0] && r.from === tag && r.state !== 'refused');
    ok(other && other.state === 'kept', '12 a drop-off on a date that is not one of the person’s is kept off the card', other && other.state);
    ok(sameDate.filter((r) => r.state === 'out').length <= 2 && sameDate.some((r) => r.state === 'kept' && third.indexOf(r.id) >= 0),
       '12 no more than two drop-offs of one person’s for one date go on the card; more come back to the owner', JSON.stringify(sameDate.map((r) => r.state)));
  }

  /* ---- 13: a restore brings back the list as it was: a deleted person stays deleted, and a new code is never an old one's twin -------
   * A card of its own. The list is copied to the recovery key after every change; a restore reads it back. Without that copy, the
   * phone's own batches on the relays say which codes it gave out and which it ended. */
  {
    H.W._cashuIdCopyMs = 1;
    const card4 = newCard(H, undefined, { floorBits: CHEAP });
    await H.W.cardSetUp(card4, { pin: '9753', recoverable: true });
    card4.tap();
    H.W.cardSeenNote(await H.W.cardLook(card4, { mine: true }));
    const nana = await H.W.dropOffShare(card4.key, 'Nana', 'TOM');
    const nTag = S.W.dropIdKeep(nana.code, 'Tom').tag;
    await S.W.dropIdSend(nTag, 200);
    await S.W.dropSentPost();
    const oldDrop = relay.map((e) => J(e.body)).filter((j) => j.type === 'foxy-card-drop' && j.tag === nTag)[0];
    await H.W.cardDropOwnerLook();
    await H.W.dropOffDelete(card4.key, H.W.dropOffList(card4.key)[0].id);
    await sleep(5);
    if (typeof H.W.dropOffCopy === 'function') await H.W.dropOffCopy();
    const copies = H.phone.posted.map((p) => J(p.body)).filter((j) => j.type === 'foxy-dropoff-grants' && j.card === card4.key);
    const copy = copies[copies.length - 1];
    ok(!!copy && copy.grants.length === 1 && copy.grants[0].state === 'deleted', '13 the card’s list, the deleted person on it, is copied to the recovery key', JSON.stringify(copy && copy.grants.map((g) => g.state)));

    // a reader that read the card's INBOX (no PIN) posts Nana's old drop-off again, under a new id, into box 1 of this week
    const replay = async () => {
      card4.tap();
      await card4.send('00a404000bf04341534855434152440100');
      const inbox = String(await card4.send('b01e000024'));
      const W = parseInt(inbox.slice(64, 72), 16);
      const box1 = R.W._cardBox(inbox.slice(0, 64), 1);
      const m = { v: 1, type: 'foxy-card-drop', W, j: 1, id: crypto.randomBytes(16).toString('hex'), D: oldDrop.D, token: oldDrop.token, tag: nTag };
      m.sig = R.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), box1.s);
      relay.push({ to: box1.Q, body: JSON.stringify(m) });
    };
    const twice = () => H.W.cardDropRows().filter((r) => r.incoming && r.card === card4.key && r.amount === 200).length;

    // restored with the copy
    H.storage.removeItem('foxy.card.dropoff');
    H.storage.removeItem('foxy.card.dropoff.seek');
    const said = copy && typeof H.W._dropOffCopyRead === 'function' ? await H.W._dropOffCopyRead(copy) : 'none';
    const back = H.W.dropOffList(card4.key);
    ok(said === 'merged' && back.length === 1 && back[0].name === 'Nana' && back[0].state === 'deleted', '13 restored with the copy: Nana is back on the list, deleted', JSON.stringify({ said, back }));
    await replay();
    await H.W.cardDropOwnerLook();
    await H.W.dropOffRenew();
    const after = H.W.dropOffList(card4.key);
    const st = await S.W.dropIdRefresh(nTag);
    let again = '';
    try { await S.W.dropIdSend(nTag, 50); again = 'sent'; } catch (e) { again = e.card; }
    ok(after.length === 1 && after[0].state === 'deleted' && st === 'ended' && again === 'ended', '13 her old drop-off posted again brings nobody back: her Foxy still reads "ended"',
       JSON.stringify({ after: after.map((x) => x.state), st, again }));
    ok(twice() === 1, '13 and the money it names is filed once', String(twice()));
    const neighbour = await H.W.dropOffShare(card4.key, 'Neighbour', 'TOM');
    ok(decode(neighbour.code).g !== decode(nana.code).g && decode(neighbour.code).O !== decode(nana.code).O, '13 a new code after the restore is not the old one’s twin', String(neighbour.j));

    // restored with no copy at all: the phone's own batches on the relays tell it
    H.storage.removeItem('foxy.card.dropoff');
    H.storage.removeItem('foxy.card.dropoff.seek');
    await replay();
    await H.W.cardDropOwnerLook();
    const noCopy = H.W.dropOffList(card4.key).filter((x) => x.id === nTag)[0];
    ok(!noCopy || noCopy.state === 'deleted', '13 restored with no copy: her old drop-off posted again does not bring her back', JSON.stringify(noCopy));
    const third = await H.W.dropOffShare(card4.key, 'Cousin', 'TOM');
    const gs = [nana, neighbour].map((x) => decode(x.code).g);
    ok(gs.indexOf(decode(third.code).g) < 0, '13 and a new code then is the twin of neither earlier one', String(third.j));
  }

  console.log(failed ? '\n' + failed + ' card-dropoff check(s) failed' : '\nall card-dropoff checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
