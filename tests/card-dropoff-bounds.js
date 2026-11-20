'use strict';
/* card-dropoff-bounds.js — what a Drop Off ID holder can make the card owner's phone keep is bounded, made-up money is never kept, and
 * finished rows go.
 *
 *     node tests/card-dropoff-bounds.js
 *
 * The owner's phone files what a holder drops off (08k-card-dropoff.js `doFile`). A holder can skip their own Foxy and post anything
 * signed with their box's key. Held here:
 *   1. made-up pieces (a real keyset id, any C, secrets built from the card's keys for the holder's dates) posted while the owner's Foxy
 *      is at its other mint: nothing is filed or written; back at the card's mint: refused, nothing written;
 *   2. 240 one-sat drop-offs for one date: at most five filed for that date, no more requests to the mint than that, and the list stays
 *      small;
 *   3. five a date over all the holder's dates: at most 96 rows from one person;
 *   4. the mint not answering: at most four of one person's wait for its word at a time; the rest are left on the relays and filed once
 *      it answers, so none is lost;
 *   5. after the take-back, rows keep no token, and a month on they are gone;
 *   6. a drop-off kept off the card while its pickup is still open is not called "not picked up";
 *   7. the holder's own Foxy sends at most five a date.
 */
const crypto = require('crypto');
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS, MINT, MINT2 } = require('./flashcard-kit');
const { nativePhone, PHONE_WORDS } = require('./harness');
cardDeliveryOn();

const DAY = 86400, WEEK = 604800;
const now = () => Math.floor(Date.now() / 1000);
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'utf8') : p)))).digest();
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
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
      relay.filter((e) => wanted[e.to]).forEach((e) => w.FoxyWallet._cardMail(e.body));
      return Promise.resolve(['1', null]);
    }
    return answer(w, m);
  };
  return phone;
};
const shift = (ctx, secs) => { const real = ctx.window.Date.now.bind(ctx.window.Date); ctx.window.Date.now = () => real() + secs * 1000; return () => { ctx.window.Date.now = real; }; };
const asked = (ctx) => ctx.trace.filter((t) => t === 'mint /v1/checkstate').length;
const decode = (code) => JSON.parse(Buffer.from(code.slice('foxydrop1'.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));

(async () => {
  const tip = now() - 600;
  const keepHeader = (ctx, time) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(time, CHEAP), at: Date.now(), height: 800000 + (time % 1000) }));
  const H = await funded({ feePpk: 0, second: true, phone: withRelays(PHONE_WORDS) }, 5000);
  const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 3000);
  [H, S].forEach((c) => { keepHeader(c, tip); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  const shared = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
  const b = decode(shared.code).batch;
  const tag = S.W.dropIdKeep(shared.code, 'Maya').tag;
  const W = Math.floor(now() / WEEK);
  const wk = b.weeks.filter((x) => x[0] === W)[0];
  // the holder's dates whose pickup is open and whose window starts this week
  const dates = b.dates.filter((d) => d[0] >= now() + 14 * DAY).sort((x, y) => x[0] - y[0]);
  const bytes = () => (H.storage.getItem('foxy.card.deliveries') || '').length;
  const incoming = () => H.W.cardDropRows().filter((r) => r.incoming);
  const post = (token, D) => {
    const m = { v: 1, type: 'foxy-card-drop', W, j: shared.j, id: crypto.randomBytes(16).toString('hex'), D, token, tag };
    m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), wk[2]);
    // (the holder's own mark, from their code: the owner keeps nothing in their box without it)
    m.mark = S.W._dropOffMark(decode(shared.code).g, m);
    relay.push({ to: wk[1], body: JSON.stringify(m) });
  };
  const lockOne = (date, amount) => S.W.sendToken(amount || 1, { unit: 'sat', lockTo: date[1], lockUntil: date[0], refundTo: date[2], sigAll: true, denominations: [amount || 1], purpose: 'card' });

  /* ---- 1: made-up pieces --------------------------------------------------------------------------------------------------------- */
  {
    const own = await S.W.sendToken(1, { unit: 'sat' });
    const ksid = S.W.tokenInfo(own.token).proofs[0].id;
    for (let i = 0; i < 40; i++) {
      const date = dates[i % dates.length];
      const fake = [{ id: ksid, amount: 64, secret: S.W.cardSecret(crypto.randomBytes(32).toString('hex'), date[1], date[0], date[2], 4), C: '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5' }];
      post(S.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: fake }), date[0]);
    }
    const b0 = bytes();
    await H.W.connect(MINT2, null, null, { remember: true });
    await H.W.cardDropOwnerLook();
    ok(incoming().length === 0 && bytes() === b0, '1  made-up money posted while the owner’s Foxy is at its other mint: nothing filed, nothing written', JSON.stringify({ rows: incoming().length, bytes: bytes() - b0 }));
    await H.W.connect(MINT, null, null, { remember: true });
    await H.W.cardDropOwnerLook();
    ok(incoming().length === 0 && bytes() === b0, '1  back at the card’s mint: refused (the mint’s proof does not hold), nothing written', JSON.stringify({ rows: incoming().length, bytes: bytes() - b0 }));
    relay.length = 0;
  }

  /* ---- 2: 240 one-sat drop-offs for one date ------------------------------------------------------------------------------------ */
  {
    const date = dates[0];
    for (let i = 0; i < 240; i++) post((await lockOne(date)).token, date[0]);
    const a0 = asked(H);
    const b0 = bytes();
    for (let i = 0; i < 3; i++) await H.W.cardDropOwnerLook();
    const rows = incoming().filter((r) => r.D === date[0]);
    console.log('      240 posted for one date: ' + rows.length + ' filed, ' + (asked(H) - a0) + ' requests to the mint, ' + (bytes() - b0) + ' bytes');
    ok(rows.length === 5, '2  at most five are filed for one date', String(rows.length));
    ok(asked(H) - a0 <= 5, '2  and the mint is asked about those only', String(asked(H) - a0));
    ok(bytes() - b0 < 16 * 1024, '2  the list stays small', String(bytes() - b0));
    relay.length = 0;
  }

  /* ---- 3: five a date over all their dates: at most 96 from one person ----------------------------------------------------------- */
  {
    const many = b.dates.filter((d) => d[0] >= now() + 14 * DAY);
    let n = 0;
    for (const date of many) for (let i = 0; i < 5; i++) { post((await lockOne(date)).token, date[0]); n += 1; }
    for (let i = 0; i < 4; i++) await H.W.cardDropOwnerLook();
    const live = incoming().filter((r) => r.state === 'out' || r.state === 'kept').length;
    // (a Foxy files only dates no further off than the hold and two days, five each: a person's rows over their whole life stay under 96)
    const open = many.filter((d) => d[0] <= now() + 16 * DAY).length;
    console.log('      ' + n + ' posted over ' + many.length + ' dates: ' + live + ' filed (' + open + ' of the dates near enough to be filed), ' + bytes() + ' bytes in the list');
    ok(live <= 5 * open && live <= 96, '3  at most five a date, only for dates near enough, and never more than 96 from one person', String(live));
    ok(bytes() < 2 * 1024 * 1024, '3  and the list well under its bound', String(bytes()));
  }

  /* ---- 4, 5, 6 on a second card: the mint not answering, then the take-back ------------------------------------------------------- */
  const card2 = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card2, { pin: '4321', recoverable: true });
  card2.tap();
  H.W.cardSeenNote(await H.W.cardLook(card2, { mine: true }));
  const shared2 = await H.W.dropOffShare(card2.key, 'Uncle', 'SAM');
  const tag2 = S.W.dropIdKeep(shared2.code, 'Sam').tag;
  {
    relay.length = 0;
    const sent = [];
    for (let i = 0; i < 3; i++) { await S.W.dropIdSend(tag2, 100); sent.push(1); }
    await S.W.dropSentPost();
    // 6: two of a date go on the card, the third is kept off it: that one says nothing while its pickup is open
    await H.W.cardDropOwnerLook();
    const s6 = H.W.cardDropSummary(card2.key);
    ok(s6.waiting.sat === 200 && s6.due.sat === 0, '6  a drop-off kept off the card while its pickup is open is not called "not picked up"', JSON.stringify({ waiting: s6.waiting, due: s6.due }));
    // 4: the mint does not answer; the holder drops off two more today
    H.fate = (m) => (/\/v1\/checkstate$/.test(new URL(m.url).pathname) ? '500\nnot now' : null);
    for (let i = 0; i < 2; i++) await S.W.dropIdSend(tag2, 100);
    await S.W.dropSentPost();
    // and posts five more by hand, for their next date
    const b2 = decode(shared2.code).batch;
    const wk2 = b2.weeks.filter((x) => x[0] === W)[0];
    const today = incoming().filter((r) => r.card === card2.key)[0].D;
    /* (their next date: each date falls at a second of its own in its day, so at some hours of the real day it is a little further off than
     * a Foxy files; the owner's clock is moved on just enough for it, for this part alone) */
    const later = b2.dates.filter((d) => d[0] > today + 3600).sort((x, y) => x[0] - y[0]).slice(0, 1);
    const ahead = later.length ? Math.max(0, later[0][0] - (now() + 16 * DAY - 60)) : 0;
    const unAhead = shift(H, ahead);
    ok(later.length === 1 && ahead < DAY, '4  (their next date is near enough to be filed)', 'the owner’s clock ' + ahead + ' s on');
    for (const date of later) for (let i = 0; i < 5; i++) {
      const tok = (await S.W.sendToken(64, { unit: 'sat', lockTo: date[1], lockUntil: date[0], refundTo: date[2], sigAll: true, denominations: [64], purpose: 'card' })).token;
      const m = { v: 1, type: 'foxy-card-drop', W, j: shared2.j, id: crypto.randomBytes(16).toString('hex'), D: date[0], token: tok, tag: tag2 };
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), wk2[2]);
      m.mark = S.W._dropOffMark(decode(shared2.code).g, m);
      relay.push({ to: wk2[1], body: JSON.stringify(m) });
    }
    const posted = 5 + 5 * later.length;
    await H.W.cardDropOwnerLook();
    const of2 = () => incoming().filter((r) => r.card === card2.key);
    const waiting = of2().filter((r) => r.checked !== true).length;
    ok(waiting <= 4 && of2().length === 3 + waiting, '4  the mint not answering: at most four of one person wait for its word', JSON.stringify({ filed: of2().length, waiting }));
    H.fate = null;
    let t = 0;
    for (let i = 0; i < 6 && (of2().length < posted || of2().some((r) => r.checked !== true)); i++) { t += 3600; const back = shift(H, t); await H.W.cardDropOwnerLook(); back(); }
    ok(of2().length === posted && of2().every((r) => r.checked === true), '4  once it answers, every one is filed and checked: none lost', JSON.stringify({ filed: of2().length, posted, unchecked: of2().filter((r) => r.checked !== true).length }));
    unAhead();

    // 5: a day after their dates, the take-back; then rows keep no token, and a month on they are gone
    const lastD = Math.max.apply(null, of2().map((r) => r.D));
    const after = lastD - now() + 3 * DAY;
    const back = shift(H, after);
    keepHeader(H, now() + after);
    // (RESTORE LOST CARD on that card: its drop-offs alone)
    let got = null;
    try { got = await H.W.cardTakeBack(card2.key); } catch (e) { got = { error: e.card || e.message }; }
    const tokens = JSON.parse(H.storage.getItem('foxy.card.deliveries')).filter((r) => r.card === card2.key && r.incoming);
    ok(got && got.amount === 5 * 100 + 64 * 5 * later.length && tokens.every((r) => r.state === 'back' && !r.token), '5  all of it comes back, and the rows keep no token', JSON.stringify({ got, left: tokens.map((r) => r.state + '/' + (r.token ? 'token' : '-')) }));
    back();
    const back2 = shift(H, after + 31 * DAY);
    await H.W.cardDropOwnerLook();
    back2();
    ok(JSON.parse(H.storage.getItem('foxy.card.deliveries')).filter((r) => r.card === card2.key).length === 0, '5  a month on, they are gone');
  }

  /* ---- 7: the holder's own Foxy ------------------------------------------------------------------------------------------------- */
  {
    let why = '';
    try { await S.W.dropIdSend(tag2, 100); } catch (e) { why = e.card || e.message; }
    ok(why === 'today-full', '7  the holder’s own Foxy sends at most five a date', why);
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall card-dropoff-bounds checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
