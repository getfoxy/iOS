'use strict';
/* card-dropoff-redteam.js — the red team's findings of 2026-11-19 on money sent to a card for pickup and Drop Off IDs, held fixed.
 *
 *     node tests/card-dropoff-redteam.js
 *
 * Phones at one mint: the card's owner (H) and a person given a Drop Off ID (S). The relays are a list that answers as relays do (as
 * tests/card-dropoff-away.js: `since` honoured, each post backdated two days, a look past the phone's 24 days refused), handing each
 * body over in a task of its own as FoxyBridge+CardMail.swift does, and able to keep events back (`hold`) or fail every look (`down`).
 *
 *   1  (NEW-1) a drop-off made in the last week of its batch, the owner's Foxy shut five weeks: found, as the person's Foxy posts it again
 *      weekly to a key its code gives for any week; the person's Foxy keeps it until the owner's says it holds it safe, then lets it go;
 *   2  (NEW-2) after a restore from an older copy of the list, a deleted person stays ended; a share whose look fails shares nothing; a
 *      second phone on the same words that never heard of a delete ends the code instead of renewing it; "ended" stands on the person's
 *      Foxy whatever is posted after it;
 *   3  (NEW-3) signed junk in box 0 does not hold the owner's page up, and a look a bound cut short is not made again at the next connect;
 *   4  (NEW-4) at a fee mint, a drop-off worth no more than the fee is refused (never filed), the person's Foxy will not make one, and a
 *      row whose take-back can never pay is finished and not asked about again;
 *   5  (NEW-5) RESET ends the card's Drop Off IDs for good;
 *   6  (NEW-6) page code with no test hooks cannot turn the switch on;
 *   7  (NEW-7) a reader's figures are each unit's own;
 *   8  (cdMail) unsigned junk ahead of a real drop-off does not crowd it out of a look.
 */
const crypto = require('crypto');
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS } = require('./flashcard-kit');
// (the switch is off as Foxy ships: this suite's subject is what it turns on, 08j-card-delivery.js `CARD_DELIVERY`)
cardDeliveryOn();
const { nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const DAY = 86400;
const WEEK = 604800;
const BACKDATE = 2 * DAY;
const LOOK_MOST = 24 * DAY;
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const J = (t) => { try { return JSON.parse(t); } catch (e) { return {}; } };
const settle = async (n) => { for (let i = 0; i < (n || 50); i++) await new Promise((r) => setTimeout(r, 0)); };
const sha = (...p) => crypto.createHash('sha256').update(Buffer.concat(p.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : x)))).digest();

// ---- the relays -------------------------------------------------------------------------------------------------------------------
const relay = [];
const net = { only: null, hold: null, down: false };
const bech32Bytes = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
const nprofileKey = (s) => { const b = bech32Bytes(s); return b[0] === 0 && b[1] === 32 ? b.slice(2, 34).toString('hex') : ''; };
const xs = new Map();
const xOf = (w, s) => { if (!xs.has(s)) xs.set(s, w.CashuTS.pointFromHex(G).multiply(BigInt('0x' + s)).toHex(true).slice(2).toLowerCase()); return xs.get(s); };
const withRelays = (words) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.posted = [];
  phone.refused = 0;
  phone.looks = 0;
  phone.answer = (w, m) => {
    const nowSecs = Math.floor(w.Date.now() / 1000);
    if (m.action === 'nostrSend') {
      const e = { to: nprofileKey(m.target), body: m.body, created: nowSecs - BACKDATE, id: J(m.body).id };
      relay.push(e);
      phone.posted.push(e);
      return Promise.resolve(['3', null]);
    }
    if (m.action === 'cardMailLook') {
      phone.looks += 1;
      const asks = m.asks || [];
      if (net.down) return Promise.resolve([null, 'no relay answered']);
      if (asks.some((a) => !(Number(a.since) >= nowSecs - LOOK_MOST && Number(a.since) <= nowSecs))) { phone.refused += 1; return Promise.resolve([null, 'That is not a card’s box.']); }
      let all = [];
      asks.forEach((a) => {
        const wanted = {};
        (a.secrets || []).forEach((s) => { wanted[xOf(w, s)] = true; });
        all = all.concat(relay.filter((e) => wanted[e.to] && e.created >= a.since && (!net.only || net.only(e)) && !(net.hold && net.hold(e))));
      });
      // (one message a task, as FoxyBridge+CardMail.swift hands them over)
      return new Promise((resolve) => {
        let i = 0;
        const next = () => { if (i >= all.length) { resolve(['1', null]); return; } w.FoxyWallet._cardMail(all[i++].body); setTimeout(next, 0); };
        setTimeout(next, 0);
      });
    }
    return answer(w, m);
  };
  return phone;
};
const realNow = Date.now;
const at = (ctx, secs) => {
  ctx.window.Date.now = () => secs * 1000;
  ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(secs - 600, CHEAP), at: secs * 1000, height: 800000 + (secs % 1000) }));
};
const snap = (ctx) => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); o[k] = ctx.storage.getItem(k); } return o; };
const unsnap = (ctx, o) => {
  const keys = []; for (let i = 0; i < ctx.storage.length; i++) keys.push(ctx.storage.key(i));
  keys.forEach((k) => { if (!(k in o)) ctx.storage.removeItem(k); });
  Object.keys(o).forEach((k) => ctx.storage.setItem(k, o[k]));
};
const grantsOf = (ctx) => J(ctx.storage.getItem('foxy.card.dropoff') || '[]');
const sentOf = (ctx) => J(ctx.storage.getItem('foxy.dropsent') || '[]');

// a card set up on H, with a Drop Off ID shared to S; both clocks at `t`
async function pair(t, o) {
  const opts = o || {};
  const H = await funded({ feePpk: opts.feePpk || 0, phone: withRelays(PHONE_WORDS) }, 20000);
  const S = await funded({ feePpk: opts.feePpk || 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 20000);
  [H, S].forEach((c) => { at(c, t); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });
  H.W._cashuIdCopyMs = 1;
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  // (`noShare`: a card with no Drop Off ID, whose eight boxes the owner's look seeks in once a day)
  if (opts.noShare) return { H, S, card };
  const shared = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
  await settle();
  const tag = S.W.dropIdKeep(shared.code, 'Maya').tag;
  return { H, S, card, shared, tag };
}

(async () => {
  /* ---- 1 (NEW-1): late in the batch, the owner away five weeks ----------------------------------------------------------------- */
  {
    relay.length = 0;
    const t0 = Math.floor(realNow() / 1000);
    const { H, S, tag } = await pair(t0);
    const KEY = 'foxy.card.deliveries';
    const clean = H.storage.getItem(KEY);
    // sent on day 27 of the batch, and on day 26 (that one the owner never comes back for)
    const t = t0 + 27 * DAY + 3600;
    at(S, t - DAY);
    await S.W.dropIdSend(tag, 126);
    at(S, t);
    await S.W.dropIdSend(tag, 127);
    const late = sentOf(S).filter((x) => x.amount === 127)[0];
    const never = sentOf(S).filter((x) => x.amount === 126)[0];
    for (let d = 0; d <= 35; d++) { at(S, t + d * DAY); await S.W.dropSentPost(); }
    const found = [];
    net.only = (e) => e.id === late.id;
    for (const away of [28, 30, 35]) {
      if (clean === null) H.storage.removeItem(KEY); else H.storage.setItem(KEY, clean);
      at(H, t + away * DAY);
      await H.W.cardDropOwnerLook();
      found.push(away + 'd:' + (H.W.cardDropRows().some((x) => x.id === late.id && x.incoming) ? 'found' : 'LOST'));
    }
    net.only = null;
    ok(!/LOST/.test(found.join(' ')), '1  a drop-off on day 27 of its batch is found by an owner back four to five weeks after it', found.join(' '));
    const again = S.phone.posted.filter((e) => J(e.body).type === 'foxy-dropoff-again' && J(e.body).id === late.id);
    ok(again.length >= 4, '1  the person’s Foxy posts it again weekly once its pickup has closed, to a key its code gives for any week', again.length + ' posts');
    // the owner's phone copies it to the recovery key, and at its next look says it holds it safe
    at(H, t + 35 * DAY + 60);
    await H.W.cardDropPost();
    const row = H.W.cardDropRows().filter((x) => x.id === late.id)[0];
    net.only = (e) => e.id === late.id || J(e.body).type === 'foxy-dropoff-got';
    await H.W.cardDropOwnerLook();
    net.only = null;
    const acks = H.phone.posted.filter((e) => J(e.body).type === 'foxy-dropoff-got' && (J(e.body).ids || []).indexOf(late.id) >= 0);
    ok(row && row.copiedAt > 0 && acks.length >= 1, '1  the owner’s phone, its copy at the recovery key made, tells the person’s Foxy it holds the drop-off safe',
       JSON.stringify({ copied: !!(row && row.copiedAt), acks: acks.length }));
    ok(acks.every((e) => J(e.body).ids.indexOf(never.id) < 0), '1  and says nothing of one it never heard');
    // the person's Foxy, at its next weekly round, hears that and lets that one go; the other it keeps, and keeps posting
    for (let d = 36; d <= 49; d++) { at(S, t + d * DAY); await S.W.dropSentPost(); }
    const left = sentOf(S);
    const postsAfter = S.phone.posted.filter((e) => J(e.body).type === 'foxy-dropoff-again' && J(e.body).id === late.id && e.created + BACKDATE > t + 43 * DAY);
    ok(!left.some((x) => x.id === late.id) && postsAfter.length === 0, '1  the person’s Foxy lets the one the owner holds go, and posts it no more',
       JSON.stringify({ kept: left.filter((x) => x.id === late.id).map((x) => x.state), posts: postsAfter.length }));
    for (let d = 50; d <= 90; d += 1) { at(S, t + d * DAY); await S.W.dropSentPost(); }
    const kept = sentOf(S).filter((x) => x.id === never.id)[0];
    const lastPost = Math.max(...S.phone.posted.filter((e) => J(e.body).id === never.id).map((e) => e.created + BACKDATE));
    ok(kept && kept.state === 'sent' && lastPost >= t + 84 * DAY, '1  one the owner never said it holds is kept and posted again weekly, three months on',
       JSON.stringify({ state: kept && kept.state, lastPostDay: Math.round((lastPost - t) / DAY) }));
  }

  /* ---- 2 (NEW-2): a delete undone by an older copy, a failed look, or a second phone --------------------------------------------- */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, shared, tag: nTag } = await pair(t);
    t += 3600; at(H, t); await H.W.dropOffCopy();
    // a second phone on the same words, as it stood before the delete (this phone's store, put back below)
    const before = snap(H);
    await H.W.dropOffDelete(card.key, nTag);
    t += 3600; at(H, t); at(S, t); await H.W.dropOffCopy();
    const copies = relay.map((e) => J(e.body)).filter((j) => j.type === 'foxy-dropoff-grants' && j.card === card.key);
    ok((await S.W.dropIdRefresh(nTag)) === 'ended', '2  the person’s Foxy reads "ended" after the delete');

    // A: restored from the older copy only
    const after = snap(H);
    H.storage.removeItem('foxy.card.dropoff');
    H.storage.removeItem('foxy.card.dropoff.seek');
    const said = await H.W._dropOffCopyRead(copies[0]);
    const held = grantsOf(H).filter((g) => g.id === nTag)[0];
    ok(said === 'merged' && held && held.held === true, '2A restored from an older copy, the person comes back held, not renewed', JSON.stringify({ said, held: held && held.held }));
    t += 8 * DAY; at(H, t); at(S, t);
    const r1 = await H.W.dropOffRenew();
    const g1 = grantsOf(H).filter((g) => g.id === nTag)[0];
    const st = await S.W.dropIdRefresh(nTag);
    let sent = null;
    try { sent = await S.W.dropIdSend(nTag, 64); } catch (e) { sent = { error: e.card || e.message }; }
    ok(r1 === 0 && g1 && g1.state === 'deleted' && st === 'ended' && sent && sent.error === 'ended',
       '2A its own batches looked for, the "ended" heard: the code stays ended, and the person cannot send', JSON.stringify({ r1, state: g1 && g1.state, st, sent }));

    // A2: held, and the look fails: nothing renewed, still held
    unsnap(H, after);
    H.storage.removeItem('foxy.card.dropoff');
    await H.W._dropOffCopyRead(copies[0]);
    net.down = true;
    const r2 = await H.W.dropOffRenew();
    net.down = false;
    const g2 = grantsOf(H).filter((g) => g.id === nTag)[0];
    ok(r2 === 0 && g2 && g2.held === true && g2.state === 'active', '2A a held code whose look does not answer is not renewed, and stays held', JSON.stringify({ r2, g2: g2 && [g2.state, g2.held] }));

    // B: restored with no list, the look at share time fails: nothing is shared
    unsnap(H, after);
    H.storage.removeItem('foxy.card.dropoff');
    H.storage.removeItem('foxy.card.dropoff.seek');
    net.down = true;
    let share = null;
    try { share = await H.W.dropOffShare(card.key, 'Neighbour', 'TOM'); } catch (e) { share = { error: e.card || e.message }; }
    net.down = false;
    ok(share && share.error === 'not-checked' && grantsOf(H).length === 0, '2B a share whose look at the old codes does not answer shares nothing', JSON.stringify(share));
    // and with the look answering, the new code is not the old one's twin
    const fresh = await H.W.dropOffShare(card.key, 'Neighbour', 'TOM');
    const dec = (code) => JSON.parse(Buffer.from(code.slice('foxydrop1'.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    ok(fresh && fresh.code && dec(fresh.code).g !== dec(shared.code).g && grantsOf(H).filter((g) => g.state === 'deleted').length >= 1,
       '2B with the look answering, the ended code is listed again as ended and the new one is not its twin',
       JSON.stringify(grantsOf(H).map((g) => [g.j, g.gen, g.state])));

    // C: a second phone on the same words, which never heard of the delete; the deleting phone posted "ended" again weekly
    unsnap(H, after);
    for (let w = 1; w <= 3; w++) { t += 7 * DAY + 60; at(H, t); await H.W.dropOffRenew(); }
    const ends = H.phone.posted.filter((e) => J(e.body).type === 'foxy-dropoff-batch' && J(e.body).tag === nTag && J(e.body).state === 'ended');
    unsnap(H, before);
    t += DAY; at(H, t); at(S, t);
    const activeBefore = H.phone.posted.filter((e) => J(e.body).type === 'foxy-dropoff-batch' && J(e.body).tag === nTag && J(e.body).state === 'active').length;
    const r3 = await H.W.dropOffRenew();
    const activeAfter = H.phone.posted.filter((e) => J(e.body).type === 'foxy-dropoff-batch' && J(e.body).tag === nTag && J(e.body).state === 'active').length;
    const g3 = grantsOf(H).filter((g) => g.id === nTag)[0];
    ok(ends.length >= 4 && r3 === 0 && activeAfter === activeBefore && g3 && g3.state === 'deleted',
       '2C a second phone on the same words, about to renew a code deleted on the first three weeks ago, hears its "ended" and ends it too',
       JSON.stringify({ ends: ends.length, r3, active: activeAfter - activeBefore, state: g3 && g3.state }));

    // D: "ended" stands on the person's Foxy, even past an active renewal posted after it (a relay that kept the "ended" back from a stale phone)
    unsnap(H, before);
    net.hold = (e) => J(e.body).type === 'foxy-dropoff-batch' && J(e.body).state === 'ended';
    let r4 = 0;
    for (let k = 0; k < 2; k++) { t += 8 * DAY; at(H, t); r4 += await H.W.dropOffRenew(); }
    at(S, t);
    const st4 = await S.W.dropIdRefresh(nTag);
    net.hold = null;
    ok(r4 === 2 && st4 === 'ended', '2D the person’s Foxy, once it read "ended", stays ended whatever renewal is posted after it (a relay kept the "ended" back from a stale phone)',
       JSON.stringify({ r4, st4 }));
  }

  /* ---- 3 (NEW-3): signed junk in box 0; the owner's page; the back-off ---------------------------------------------------------- */
  {
    relay.length = 0;
    const t = Math.floor(realNow() / 1000);
    const { H, S: X, card } = await pair(t, { noShare: true });
    await H.W.cardDropSend(card.key, 1500);
    await H.W.cardDropPost();
    const W0 = Math.floor(t / WEEK);
    let n = 0;
    for (let W = W0 - 3; W <= W0; W++) {
      const box = X.W._cardBox(X.W._cardInboxName(card.state.c, W), 0);
      for (let i = 0; i < 150; i++) {
        const hex = '01' + crypto.randomBytes(32).toString('hex') + crypto.randomBytes(16).toString('hex') + crypto.randomBytes(80).toString('hex');
        const m = { v: 1, type: 'foxy-card-pickup', W, j: 0, id: crypto.randomBytes(16).toString('hex'), D: 0, token: hex };
        m.sig = X.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token]))), box.s);
        relay.push({ to: box.Q, body: JSON.stringify(m), created: W * WEEK + 3600, id: m.id });
        n += 1;
      }
    }
    // (the page's turns, timed from inside it: what the relay model itself does between them is not the page's)
    let gap = 0, last = Date.now();
    const beat = setInterval(() => { const x = Date.now(); gap = Math.max(gap, x - last); last = x; }, 5);
    // (what a connect does: `cdOnConnect`; a build without the test door looks as it did on every connect)
    const connect = () => (H.W._cardDropOnConnect ? H.W._cardDropOnConnect() : H.W.cardDropOwnerLook());
    const looks0 = H.phone.looks;
    await connect();
    clearInterval(beat);
    const looked = H.phone.looks - looks0;
    ok(looked >= 1 && gap < 300, '3  ' + n + ' signed junk proofs in box 0: the owner’s page gets a turn at least every 300 ms (on a connect)', gap + ' ms');
    const looks1 = H.phone.looks;
    await connect();
    ok(H.phone.looks === looks1, '3  a look a bound cut short is not made again at the next connect', String(H.phone.looks - looks1));
    at(H, t + 11 * 60);
    const looks2 = H.phone.looks;
    await connect();
    ok(H.phone.looks > looks2, '3  and is made again once the wait is over', String(H.phone.looks - looks2));
  }

  /* ---- 4 (NEW-4): worth no more than the fee ------------------------------------------------------------------------------------ */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, shared, tag } = await pair(t, { feePpk: 1000 });
    // a holder's own one-sat pieces, locked as Foxy locks a drop-off, posted to its box
    const batch = S.W._dropIdBatch(shared.code);
    t += 3600; at(S, t); at(H, t);
    const W0 = Math.floor(t / WEEK);
    const dates = batch.dates.filter((d) => d[0] >= t + 14 * DAY).sort((a, b) => a[0] - b[0]);
    const wk = batch.weeks.filter((w) => w[0] === W0)[0];
    const made = [];
    for (let i = 0; i < 2; i++) {
      const d = dates[i];
      const one = await S.W.sendToken(1, { unit: 'sat', lockTo: d[1], lockUntil: d[0], refundTo: d[2], sigAll: true, denominations: [1], purpose: 'card' });
      const info = S.W.tokenInfo(one.token);
      const bare = info.proofs.filter((p) => Number(p.amount) === 1);
      const tok1 = S.window.CashuTS.getEncodedToken({ mint: info.mint, proofs: bare, unit: 'sat' });
      const m = { v: 1, type: 'foxy-card-drop', W: W0, j: batch.j, id: crypto.randomBytes(16).toString('hex'), D: d[0], token: tok1, tag };
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), wk[2]);
      relay.push({ to: wk[1], body: JSON.stringify(m), created: t - 2 * DAY, id: m.id });
      made.push({ m, d, bare });
    }
    await H.W.cardDropOwnerLook();
    ok(H.W.cardDropRows().filter((r) => r.incoming).length === 0, '4  one-sat drop-offs at a mint that charges a sat a piece are refused: none is filed');
    const b0 = await S.W.balanceSats();
    let small = null;
    try { small = await S.W.dropIdSend(tag, 1); } catch (e) { small = { error: e.card || e.message }; }
    const b1 = await S.W.balanceSats();
    ok(small && small.error === 'too-small' && b0 === b1, '4  the person’s Foxy will not make one: nothing is sent', JSON.stringify({ small, moved: b0 - b1 }));
    // one an earlier build filed (as it filed these): at its take-back it is finished, and asked about no more
    const x = made[0];
    const nonce = (p) => { const j = JSON.parse(p.secret); return j[1].nonce; };
    const own = { id: x.m.id, D: x.d[0] };
    const rows = J(H.storage.getItem('foxy.card.deliveries') || '[]');
    rows.push({ id: x.m.id, card: card.key, mint: H.W.tokenInfo(x.m.token).mint, unit: 'sat', amount: 1, D: x.d[0], at: t, weeks: [], token: x.m.token,
                nonces: x.bare.map(nonce), key: x.d[1], refund: x.d[2], state: 'out', posted: {}, tries: 0, incoming: true, checked: true, checkedAt: Date.now(), from: tag });
    H.storage.setItem('foxy.card.deliveries', JSON.stringify(rows));
    const asked = [];
    for (let k = 0; k < 3; k++) {
      at(H, own.D + 2 * DAY + k * 7 * DAY);
      const n0 = H.trace.filter((x) => x === 'mint /v1/checkstate').length;
      await H.W.cardDropTakeBack();
      await settle();
      asked.push(H.trace.filter((x) => x === 'mint /v1/checkstate').length - n0);
    }
    const r = H.W.cardDropRows().filter((x) => x.id === own.id)[0];
    const sum = H.W.cardDropSummary(card.key);
    ok(r && r.state === 'dust' && asked[1] === 0 && asked[2] === 0 && sum.due.sat === 0,
       '4  a send whose take-back can never pay is finished at its first try: not asked about again, not shown as waiting', JSON.stringify({ state: r && r.state, asked, due: sum.due }));
  }

  /* ---- 5 (NEW-5): RESET ends the card's Drop Off IDs ------------------------------------------------------------------------------ */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, tag } = await pair(t);
    const oldKey = card.key;
    card.tap();
    const link = { send: (a) => card.send(a), one: {} };
    await H.W.cardLook(link, { mine: true });
    const reset = await H.W.cardReset(link, { pin: '1234' });
    await settle();
    const g = grantsOf(H).filter((x) => x.card === oldKey);
    ok(reset && reset.reset === true && g.length === 1 && g[0].state === 'deleted' && H.W.dropOffList(oldKey).every((x) => x.state === 'deleted'),
       '5  RESET ends the card’s Drop Off IDs, kept as ended in the store (a restart does not bring them back)', JSON.stringify(g.map((x) => x.state)));
    t += 8 * DAY; at(H, t); at(S, t);
    const n = await H.W.dropOffRenew();
    const st = await S.W.dropIdRefresh(tag);
    ok(n === 0 && st === 'ended', '5  nothing is renewed for it, and the person’s Foxy reads "ended"', JSON.stringify({ n, st }));
  }

  /* ---- 6 (NEW-6): the switch ---------------------------------------------------------------------------------------------------- */
  {
    const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 0);
    H.window.__foxyTestHooks = true;
    H.W._cardDelivery(false);
    H.window.__foxyTestHooks = false;
    H.W._cardDelivery(true);
    ok(H.W.cardDeliveryOn() === false, '6  page code in a build with no test hooks cannot turn the switch on');
  }

  /* ---- 7 (NEW-7): each unit on its own ------------------------------------------------------------------------------------------ */
  {
    const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 0);
    H.window.__foxyTestHooks = true;
    const by = H.W._cardDropByUnit ? H.W._cardDropByUnit([{ unit: 'sat', amount: 500 }, { unit: 'usd', amount: 125 }, { unit: 'sat', amount: 12 }]) : null;
    ok(by && by.amount === 512 && by.unit === 'sat' && by.also.length === 1 && by.also[0].unit === 'usd' && by.also[0].amount === 125,
       '7  sats and cents found for a card are summed each on their own, never into one figure', JSON.stringify(by));
  }

  /* ---- 8 (cdMail): unsigned junk ahead of a real drop-off ---------------------------------------------------------------------- */
  {
    relay.length = 0;
    const t = Math.floor(realNow() / 1000);
    const { H, S, card, shared, tag } = await pair(t);
    const batch = S.W._dropIdBatch(shared.code);
    const W0 = Math.floor(t / WEEK);
    const wk = batch.weeks.filter((w) => w[0] === W0)[0];
    for (let i = 0; i < 1200; i++) {
      const m = { v: 1, type: 'foxy-card-drop', W: W0, j: batch.j, id: crypto.randomBytes(16).toString('hex'), D: t + 15 * DAY, token: 'x', tag, sig: crypto.randomBytes(64).toString('hex') };
      relay.push({ to: wk[1], body: JSON.stringify(m), created: t - 2 * DAY, id: m.id });
    }
    const r = await S.W.dropIdSend(tag, 300);
    await settle();
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    const filed = H.W.cardDropRows().filter((x) => x.incoming && x.from === tag);
    ok(r.sent === true && filed.length === 1, '8  1,200 unsigned bodies ahead of a real drop-off in its box do not crowd it out of the owner’s look', String(filed.length));
    void card;
  }

  console.log('\n' + (failed ? failed + ' FAILED' : 'all passed'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
