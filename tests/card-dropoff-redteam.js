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
 * Round two (the second red team of a431eb31):
 *   9  (R2-1) a drop-off on a keyset the owner's wallet has not loaded (the mint changed its keys) is filed after the mint's list is read
 *      again, and the person's Foxy is told it is safe only once the owner's copy of it is made;
 *   10 (R2-2, R2-3) one holder's flood of drop-offs posted again, their mint proofs spoiled, costs a look little, stalls nothing, is never
 *      named back as safe, and crowds out nobody: another person's drop-off is filed at the first look and the looks go on;
 *   11 (R2-5) pickup proofs that name none of the owner's pieces back nothing off;
 *   12 (R2-4) a delete's list copy goes at once, and a code held after a restore is let go only on two relays' word;
 *   13 (R2-7) a phone restored without its list finds a drop-off posted again past the weeks its box was posted to.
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
const BACKDATE = 2 * DAY;
const LOOK_MOST = 24 * DAY;
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const J = (t) => { try { return JSON.parse(t); } catch (e) { return {}; } };
const settle = async (n) => { for (let i = 0; i < (n || 50); i++) await new Promise((r) => setTimeout(r, 0)); };
const sha = (...p) => crypto.createHash('sha256').update(Buffer.concat(p.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : x)))).digest();

// ---- the relays -------------------------------------------------------------------------------------------------------------------
const relay = [];
// (`one`: every look answered by one relay alone, whatever it asked for)
/* (`one`: every look answered by one relay alone, whatever it asked for; `paged`: each REQ answered as a relay answers NostrInbox, newest
 * first and at most two pages of 500, junk wraps (`raw`, which never open) counted, and the REQs whose last page was full said as
 * " cut:" and their places, as FoxyBridge+CardMail.swift says them) */
const net = { only: null, hold: null, down: false, one: false, paged: false };
// (a third seed of its own: never PHONE_WORDS, or the two phones' counters meet at the mint)
const THIRD_WORDS = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
if (THIRD_WORDS === PHONE_WORDS || THIRD_WORDS === OTHER_WORDS) throw new Error('the third phone must have words of its own');
const N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
const u32 = (n) => Buffer.from(('00000000' + (n >>> 0).toString(16)).slice(-8), 'hex');
const againKey = (g, W) => (BigInt('0x' + sha('foxy-dropoff-again-v1', Buffer.from(g, 'hex'), u32(W)).toString('hex')) % N).toString(16).padStart(64, '0');
// a twin of a piece: the mint paid (with `pay`, the payer's own pieces) to sign the very secret given (as tests/harness.js's mint signs any)
function twinOf(Mw, mint, secret, amount, pay) {
  const CT = Mw.CashuTS;
  const Gp = CT.pointFromHex(G);
  const r = (BigInt('0x' + crypto.randomBytes(32).toString('hex')) % (N - 1n)) + 1n;
  const Y = CT.hashToCurve(new Mw.Uint8Array(Buffer.from(secret, 'utf8')));
  const B_ = Y.add(Gp.multiply(r));
  const id = pay[0].id;
  const res = mint.handle({ url: 'https://m.test/v1/swap', method: 'POST', body: JSON.stringify({ inputs: pay, outputs: [{ amount, id, B_: B_.toHex(true) }] }) });
  const j = JSON.parse(res.slice(res.indexOf('\n') + 1));
  const sg = j.signatures[0];
  const Kp = CT.pointFromHex(mint.pubs[String(amount)]);
  const Cp = CT.pointFromHex(sg.C_).add(Kp.multiply(r).negate());
  return { id, amount, secret, C: Cp.toHex(true), dleq: { e: sg.dleq.e, s: sg.dleq.s, r: r.toString(16).padStart(64, '0') } };
}
const decodeCode = (c) => JSON.parse(Buffer.from(c.slice('foxydrop1'.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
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
      const keysOfLook = new Set();
      phone.lookKeys = (phone.lookKeys || []).concat([keysOfLook]);
      // (the keys worked out a few at a time, as the phone does it off the page's thread: the page's turns are the page's own)
      const secrets = [];
      asks.forEach((a) => (a.secrets || []).forEach((s) => secrets.push(s)));
      const work = (k) => new Promise((done) => {
        const step = () => { for (let x = 0; x < 4 && k < secrets.length; x++, k++) xOf(w, secrets[k]); if (k < secrets.length) setTimeout(step, 0); else done(); };
        step();
      });
      return work(0).then(() => new Promise((resolve) => {
        const cuts = [];
        asks.forEach((a, at) => {
          const wanted = {};
          (a.secrets || []).forEach((s) => { wanted[xOf(w, s)] = true; keysOfLook.add(xOf(w, s)); });
          let hits = relay.filter((e) => wanted[e.to] && e.created >= a.since && !(Number(a.until) > 0 && e.created > Number(a.until))
            && (!net.only || net.only(e)) && !(net.hold && net.hold(e)));
          if (net.paged) {
            hits = hits.slice().sort((x, y) => y.created - x.created);
            // (a full last page: the REQ cut short, with the oldest second its pages reached, as NostrInbox says it)
            if (hits.length >= 1000) cuts.push(at + '@' + hits[999].created);
            hits = hits.slice(0, 1000).filter((e) => !e.raw);
          }
          all = all.concat(hits);
        });
        const cutSaid = cuts.length ? ' cut:' + cuts.join(',') : '';
        let i = 0;
        // (one message a task, as FoxyBridge+CardMail.swift hands them over)
        const next = () => { if (i >= all.length) { resolve([(net.one ? '1' : String(m.relays || 1)) + cutSaid, null]); return; } w.FoxyWallet._cardMail(all[i++].body); setTimeout(next, 0); };
        setTimeout(next, 0);
      }));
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
// a person's own mark on a message for their box (a build before it had none: the message goes without)
const markWith = (ctx, g, m) => (ctx.W._dropOffMark ? ctx.W._dropOffMark(g, m) : undefined);
// the owner's last read of its card as now (`cardSeenNote`'s `at`), as a read does (08k-card-dropoff.js `doUnread`)
const seenNow = (ctx, key) => {
  const all = J(ctx.storage.getItem('foxy.flashcard.seen') || '{}');
  if (all[key]) { all[key].at = ctx.window.Date.now(); ctx.storage.setItem('foxy.flashcard.seen', JSON.stringify(all)); }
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

    // (red team P2-H12: a copy saying a renewal count no grant reaches is not believed, and its box's last week is held to what a batch reaches)
    {
      unsnap(H, after);
      H.storage.removeItem('foxy.card.dropoff');
      const big = Object.assign({}, copies[0], { grants: copies[0].grants.map((g) => Object.assign({}, g, { seq: 1e9, lastWeek: 1e9 })) });
      await H.W._dropOffCopyRead(big);
      const gBig = grantsOf(H).filter((g) => g.id === nTag)[0];
      const far = Object.assign({}, copies[0], { grants: copies[0].grants.map((g) => Object.assign({}, g, { lastWeek: 1e9 })) });
      await H.W._dropOffCopyRead(far);
      const gFar = grantsOf(H).filter((g) => g.id === nTag)[0];
      const weekNow = Math.floor(t / WEEK);
      ok(!gBig && !!gFar && gFar.lastWeek <= weekNow + 6, '2  P2-H12: a copy’s seq of 1e9 is not believed, and a last week of 1e9 is held to six weeks on',
         JSON.stringify({ big: gBig && gBig.seq, far: gFar && gFar.lastWeek, weekNow }));
    }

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
    // (its card read now and then: a code is renewed only for a card read in the last four weeks, 2026-11-27 M1)
    for (let k = 0; k < 2; k++) { t += 8 * DAY; at(H, t); seenNow(H, card.key); r4 += await H.W.dropOffRenew(); }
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
    const box0 = [];
    for (let W = W0 - 3; W <= W0; W++) {
      const box = X.W._cardBox(X.W._cardInboxName(card.state.c, W), 0);
      box0.push(box.Q);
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
    // (the keys each connect's looks asked for: box 0's, the lane the junk cut, and the others)
    const asked = async () => { const n0 = (H.phone.lookKeys || []).length; await connect(); return (H.phone.lookKeys || []).slice(n0); };
    const second = await asked();
    const box0In = (ls) => ls.some((set) => box0.some((q) => set.has(q)));
    ok(second.length >= 1 && !box0In(second), '3  at the next connect box 0, which the junk cut, is not looked in; the card’s other boxes still are',
       JSON.stringify({ looks: second.length, box0: box0In(second) }));
    at(H, t + 11 * 60);
    const third = await asked();
    ok(box0In(third), '3  and box 0 is looked in again once its wait is over', JSON.stringify({ looks: third.length, box0: box0In(third) }));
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
      // (the holder's own mark: these are theirs, and are refused for what they are worth, not for who posted them)
      m.mark = markWith(S, decodeCode(shared.code).g, m);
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
    // (the page as it ships: it never said it was a test's as it loaded)
    // (on as Foxy ships since 2026-11-27: what such code could do now is turn it off)
    const H = await funded({ feePpk: 0, release: true, phone: withRelays(PHONE_WORDS) }, 0);
    H.W._cardDelivery(false);
    const alone = H.W.cardDeliveryOn();
    H.window.__foxyTestHooks = true;
    H.W._cardDelivery(false);
    ok(alone === true && H.W.cardDeliveryOn() === true, '6  page code in a shipped page cannot turn the switch off, even setting the test flag first',
       JSON.stringify({ alone, after: H.W.cardDeliveryOn() }));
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

  /* ---- 9 (R2-1): the mint changed its keys ------------------------------------------------------------------------------------ */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 20000);
    at(H, t); H.window.__foxyTestHooks = true; H.W._cardProofMs = 0; H.W._cashuIdCopyMs = 1;
    const card = newCard(H, undefined, { floorBits: CHEAP });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const shared = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
    const oldId = H.mint.keysetId();
    H.mint.rotate();
    const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 20000);
    at(S, t);
    const tag = S.W.dropIdKeep(shared.code, 'Maya').tag;
    await S.W.dropIdSend(tag, 500);
    await S.W.dropSentPost();
    const row0 = sentOf(S)[0];
    const newSet = S.W.tokenInfo(row0.token).proofs.every((p) => p.id !== oldId);
    t += 3600; at(H, t); at(S, t);
    await H.W.cardDropOwnerLook();
    const filed = H.W.cardDropRows().filter((r) => r.incoming && r.id === row0.id)[0];
    const acks0 = relay.filter((e) => J(e.body).type === 'foxy-dropoff-got').length;
    ok(newSet && filed && filed.checked === true && filed.state === 'out' && acks0 === 0,
       '9  a drop-off on the mint’s new keyset is filed and checked once the mint’s list is read again; nothing is said to its person yet',
       JSON.stringify({ newSet, filed: filed && [filed.state, filed.checked], acks: acks0 }));
    at(H, t + 60);
    await H.W.cardDropPost();
    await H.W.cardDropOwnerLook();
    const acks = relay.filter((e) => J(e.body).type === 'foxy-dropoff-got' && (J(e.body).ids || []).indexOf(row0.id) >= 0).length;
    ok(acks >= 1, '9  once its copy at the recovery key is made, the owner’s phone says it holds it safe', String(acks));
  }

  /* ---- 10 (R2-2, R2-3): one holder's flood posted again ------------------------------------------------------------------------- */
  {
    relay.length = 0;
    const t = Math.floor(realNow() / 1000);
    const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 20000);
    const X = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 70000);
    const T = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: withRelays(THIRD_WORDS) }, 20000);
    [H, X, T].forEach((c) => { at(c, t); c.W._cardProofMs = 0; });
    const card = newCard(H, undefined, { floorBits: CHEAP });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const hostile = await H.W.dropOffShare(card.key, 'Ex', 'MAYA');
    const honest = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
    const hTag = X.W.dropIdKeep(hostile.code, 'x').tag;
    const gTag = T.W.dropIdKeep(honest.code, 'Maya').tag;
    await T.W.dropIdSend(gTag, 500);
    await T.W.dropSentPost();
    // the holder's one real 16-piece drop-off, its mint proofs spoiled, posted again 256 times a week under fresh ids
    await X.W.dropIdSend(hTag, 65535);
    const row = sentOf(X)[0];
    X.storage.setItem('foxy.dropsent', '[]');
    const dec = X.window.CashuTS.getDecodedToken(row.token, [H.mint.keysetId()]);
    dec.proofs.forEach((p) => { if (p.dleq) p.dleq.s = (p.dleq.s.slice(0, -2) + (p.dleq.s.slice(-2) === '00' ? '01' : '00')); });
    const bad = X.window.CashuTS.getEncodedToken(dec);
    const g = decodeCode(hostile.code).g;
    const W0 = Math.floor(t / WEEK);
    const junkIds = new Set();
    for (let W = W0 - 3; W <= W0; W++) {
      const a = againKey(g, W);
      const Xq = X.window.CashuTS.pointFromHex(G).multiply(BigInt('0x' + a)).toHex(true).slice(2);
      for (let i = 0; i < 256; i++) {
        const id = crypto.randomBytes(16).toString('hex');
        junkIds.add(id);
        const d = { v: 1, type: 'foxy-card-drop', W: row.weeks[0][0], j: row.j, id, D: row.D, token: bad, tag: hTag };
        const dd = sha(JSON.stringify([d.v, d.type, d.W, d.j, d.id, d.D, d.token, d.tag])).toString('hex');
        const m = { v: 1, type: 'foxy-dropoff-again', C: W, id, tag: hTag, drop: d };
        m.sig = X.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([1, m.type, W, id, hTag, dd]))), a);
        relay.unshift({ to: Xq, body: JSON.stringify(m), created: Math.max(W * WEEK, t - 20 * DAY) + 60, id });
      }
    }
    let gap = 0, last = Date.now();
    const beat = setInterval(() => { const x = Date.now(); gap = Math.max(gap, x - last); last = x; }, 5);
    const t0 = Date.now();
    await H.W._cardDropOnConnect();
    const took = Date.now() - t0;
    clearInterval(beat);
    const filed = H.W.cardDropRows().filter((r) => r.incoming && r.from === gTag).length;
    const named = relay.filter((e) => J(e.body).type === 'foxy-dropoff-got').reduce((n, e) => n + (J(e.body).ids || []).filter((id) => junkIds.has(id)).length, 0);
    ok(filed === 1, '10 another person’s drop-off is filed at the first look, whatever one holder posts again', String(filed));
    ok(took < 15000 && gap < 300 && named === 0, '10 the flood costs the look little, stalls nothing, and none of it is named back as safe',
       JSON.stringify({ took, gap, named }));
    const n0 = H.phone.looks;
    at(H, t + 300);
    await H.W._cardDropOnConnect();
    ok(H.phone.looks > n0, '10 and the next connect looks again: the holder’s lane waits, not the card', String(H.phone.looks - n0));
  }

  /* ---- 11 (R2-5): proofs that name nothing of the owner's ------------------------------------------------------------------------- */
  {
    relay.length = 0;
    const t = Math.floor(realNow() / 1000);
    const { H, S: X, card } = await pair(t);
    const W0 = Math.floor(t / WEEK);
    const box = X.W._cardBox(X.W._cardInboxName(card.state.c, W0), 0);
    for (let i = 0; i < 40; i++) {
      const hex = '01' + crypto.randomBytes(32).toString('hex') + crypto.randomBytes(96).toString('hex');
      const m = { v: 1, type: 'foxy-card-pickup', W: W0, j: 0, id: crypto.randomBytes(16).toString('hex'), D: 0, token: hex };
      m.sig = X.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token]))), box.s);
      relay.push({ to: box.Q, body: JSON.stringify(m), created: t - 60, id: m.id });
    }
    await H.W.cardDropSend(card.key, 300);
    await H.W.cardDropPost();
    let withBox0 = 0;
    for (let i = 0; i < 3; i++) {
      at(H, t + i * 300);
      const n0 = (H.phone.lookKeys || []).length;
      await H.W._cardDropOnConnect();
      if ((H.phone.lookKeys || []).slice(n0).some((set) => set.has(box.Q))) withBox0 += 1;
    }
    ok(withBox0 === 3, '11 forty proofs that name none of the owner’s pieces back nothing off: box 0 is looked in at every connect', String(withBox0));
  }

  /* ---- 12 (R2-4): a delete's copy at once; a held code let go only on two relays' word ---------------------------------------------- */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, tag } = await pair(t);
    t += 3600; at(H, t); await H.W.dropOffCopy();
    const copies0 = relay.filter((e) => J(e.body).type === 'foxy-dropoff-grants').length;
    await H.W.dropOffDelete(card.key, tag);
    await settle();
    const copies = relay.map((e) => J(e.body)).filter((j) => j.type === 'foxy-dropoff-grants');
    ok(copies.length === copies0 + 1 && copies[copies.length - 1].grants[0].state === 'deleted', '12 the list’s copy goes the moment a person is deleted, not minutes later',
       JSON.stringify(copies.map((c) => c.grants.map((g) => g.state))));
    // restored from the older copy; one relay alone answers the looks
    H.storage.removeItem('foxy.card.dropoff');
    await H.W._dropOffCopyRead(copies[0]);
    net.one = true;
    net.hold = (e) => J(e.body).type === 'foxy-dropoff-batch' && J(e.body).state === 'ended';
    t += 8 * DAY; at(H, t); at(S, t);
    const r = await H.W.dropOffRenew();
    net.one = false;
    net.hold = null;
    const g1 = grantsOf(H).filter((g) => g.id === tag)[0];
    ok(r === 0 && g1 && g1.held === true, '12 a code held after a restore is not let go on one relay’s word, even one that heard no "ended"', JSON.stringify({ r, g: g1 && [g1.state, g1.held] }));
  }

  /* ---- 13 (R2-7): restored without the list, a drop-off posted again past its box's weeks -------------------------------------------- */
  {
    relay.length = 0;
    const t0 = Math.floor(realNow() / 1000);
    const { H, S, tag } = await pair(t0);
    const t = t0 + 3600;
    at(S, t);
    await S.W.dropIdSend(tag, 300);
    const row = sentOf(S)[0];
    for (let d = 0; d <= 70; d++) { at(S, t + d * DAY); await S.W.dropSentPost(); }
    // the owner's phone restored from the words with no list, seventy days on
    ['foxy.card.dropoff', 'foxy.card.dropoff.seek', 'foxy.card.deliveries', 'foxy.card.dropoff.copy'].forEach((k) => H.storage.removeItem(k));
    at(H, t + 70 * DAY);
    net.only = (e) => e.id === row.id;
    await H.W.cardDropOwnerLook();
    net.only = null;
    const found = H.W.cardDropRows().filter((r) => r.incoming && r.id === row.id)[0];
    const boxPosts = S.phone.posted.filter((e) => J(e.body).type === 'foxy-card-drop' && J(e.body).id === row.id && e.created + BACKDATE > t + 42 * DAY).length;
    ok(boxPosts === 0 && !!found, '13 a phone restored without its list finds a drop-off seventy days old, posted again only to its person’s weekly key',
       JSON.stringify({ boxPostsInReach: boxPosts, found: found && found.state }));
  }

  /* ---- 14 (C1): another token under a person's id ------------------------------------------------------------------------------ */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, shared, tag } = await pair(t);
    await S.W.dropIdSend(tag, 500);
    const X = sentOf(S)[0];
    await S.W.dropSentPost();
    const g = decodeCode(shared.code).g;
    // a stranger who read the card's INBOX (no PIN): one sat of their own, locked as Grandma's is, under her id and tag, signed with the box's key
    const W0 = Math.floor(t / WEEK);
    const name = S.W._cardInboxName(card.state.c, W0);
    const b1 = S.W._cardBox(name, shared.j);
    const sec = JSON.parse(S.W.tokenInfo(X.token).proofs[0].secret)[1];
    const tg = {}; sec.tags.forEach((x) => { tg[x[0]] = x[1]; });
    const one = await S.W.sendToken(1, { unit: 'sat', lockTo: sec.data, lockUntil: Number(tg.locktime), refundTo: tg.refund, sigAll: true, denominations: [1], purpose: 'card' });
    const squat = { v: 1, type: 'foxy-card-drop', W: W0, j: shared.j, id: X.id, D: X.D, token: one.token, tag };
    squat.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([squat.v, squat.type, squat.W, squat.j, squat.id, squat.D, squat.token, squat.tag]))), b1.s);
    relay.push({ to: b1.Q, body: JSON.stringify(squat), created: t, id: X.id });
    t += 3600; at(H, t); at(S, t);
    await H.W.cardDropOwnerLook();
    const rows = H.W.cardDropRows().filter((r) => r.incoming);
    ok(rows.length === 1 && rows[0].amount === 500, '14 a stranger’s token under a person’s id, without the person’s own mark, is never filed: the person’s is', JSON.stringify(rows.map((r) => r.amount)));
    // the person's own second token under that same id, the first kept from the owner's look: filed under an id of its own, and the word
    // the owner sends names that token, which the person's Foxy does not take for its own
    relay.length = 0;
    H.storage.removeItem('foxy.card.deliveries');
    const other = await S.W.sendToken(64, { unit: 'sat', lockTo: sec.data, lockUntil: Number(tg.locktime), refundTo: tg.refund, sigAll: true, denominations: [64], purpose: 'card' });
    const m2 = { v: 1, type: 'foxy-card-drop', W: W0, j: shared.j, id: X.id, D: X.D, token: other.token, tag };
    m2.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m2.v, m2.type, m2.W, m2.j, m2.id, m2.D, m2.token, m2.tag]))), b1.s);
    m2.mark = markWith(S, g, m2);
    relay.push({ to: b1.Q, body: JSON.stringify(m2), created: t, id: X.id });
    await H.W.cardDropOwnerLook();
    at(H, t + 60);
    await H.W.cardDropPost();
    await H.W.cardDropOwnerLook();
    const acks = relay.filter((e) => J(e.body).type === 'foxy-dropoff-got' && (J(e.body).ids || []).indexOf(X.id) >= 0);
    for (let d = 7; d <= 30; d++) { at(S, t + d * DAY); await S.W.dropSentPost(); }
    const mine = sentOf(S).filter((r) => r.id === X.id)[0];
    ok(acks.length >= 1 && mine && mine.state === 'sent', '14 the owner’s word names the token it holds under that id; the person’s Foxy keeps its own, which is not that one',
       JSON.stringify({ acks: acks.length, state: mine && mine.state }));
  }

  /* ---- 15 (H1): a person's pieces with spoiled signatures do not poison the real ones ------------------------------------------------ */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, shared, tag } = await pair(t);
    await S.W.dropIdSend(tag, 500);
    const X = sentOf(S)[0];
    const dec = S.window.CashuTS.getDecodedToken(X.token, [H.mint.keysetId()]);
    dec.proofs.forEach((p) => { if (p.dleq) p.dleq.s = (p.dleq.s.slice(0, -2) + (p.dleq.s.slice(-2) === '00' ? '01' : '00')); });
    const bad = S.window.CashuTS.getEncodedToken(dec);
    const W0 = Math.floor(t / WEEK);
    const b1 = S.W._cardBox(S.W._cardInboxName(card.state.c, W0), shared.j);
    const m = { v: 1, type: 'foxy-card-drop', W: W0, j: shared.j, id: crypto.randomBytes(16).toString('hex'), D: X.D, token: bad, tag };
    m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), b1.s);
    m.mark = markWith(S, decodeCode(shared.code).g, m);
    relay.push({ to: b1.Q, body: JSON.stringify(m), created: t, id: m.id });
    await S.W.dropSentPost();
    t += 3600; at(H, t);
    await H.W.cardDropOwnerLook();
    const filed = H.W.cardDropRows().filter((r) => r.incoming && r.amount === 500).length;
    ok(filed === 1, '15 the same pieces with spoiled mint proofs, refused first, do not keep the real ones off the owner’s phone', String(filed));
  }

  /* ---- 16 (M1): a relay's pages full of junk at one box address ------------------------------------------------------------------ */
  {
    relay.length = 0;
    net.paged = true;
    const t = Math.floor(realNow() / 1000);
    const { H, S, card, tag } = await pair(t);
    await S.W.dropIdSend(tag, 500);
    await S.W.dropSentPost();
    const W0 = Math.floor(t / WEEK);
    const box0 = S.W._cardBox(S.W._cardInboxName(card.state.c, W0), 0);
    for (let i = 0; i < 1000; i++) relay.push({ to: box0.Q, body: null, raw: true, created: t + 60, id: crypto.randomBytes(16).toString('hex') });
    at(H, t + 3600);
    await H.W._cardDropOnConnect();
    const filed = H.W.cardDropRows().filter((r) => r.incoming && r.amount === 500).length;
    const n0 = H.phone.looks;
    at(H, t + 3900);
    await H.W._cardDropOnConnect();
    net.paged = false;
    ok(filed === 1 && H.phone.looks > n0, '16 a relay’s pages full of junk at box 0 hide nothing of the person’s box, and the next connect still looks', JSON.stringify({ filed, looks: H.phone.looks - n0 }));
  }

  /* ---- 17 (M2): a deleted person floods their own renewals key ----------------------------------------------------------------- */
  {
    relay.length = 0;
    net.paged = true;
    let t = Math.floor(realNow() / 1000);
    const { H, card, shared } = await pair(t);
    await H.W.dropOffDelete(card.key, H.W.dropOffList(card.key)[0].id);
    t += 6 * WEEK; at(H, t);
    await H.W.dropOffRenew().catch(() => 0);
    const g = decodeCode(shared.code).g;
    const W0 = Math.floor(t / WEEK);
    const chan = (BigInt('0x' + sha('foxy-dropoff-to-sender-v1', Buffer.from(g, 'hex'), u32(W0)).toString('hex')) % N).toString(16).padStart(64, '0');
    const Xq = H.window.CashuTS.pointFromHex(G).multiply(BigInt('0x' + chan)).toHex(true).slice(2);
    for (let i = 0; i < 1000; i++) relay.push({ to: Xq, body: null, raw: true, created: t - 60, id: crypto.randomBytes(16).toString('hex') });
    t += DAY; at(H, t);
    let r = null;
    try { r = await H.W.dropOffShare(card.key, 'Bob', 'MAYA'); } catch (e) { r = { error: e.card || e.message }; }
    net.paged = false;
    ok(r && r.code && r.j !== shared.j, '17 a deleted person’s flood at their own renewals key does not stop SHARE: the next box is given', JSON.stringify({ j: r && r.j, error: r && r.error }));
  }

  /* ---- 18 (M3): signed junk in every box without the person's mark -------------------------------------------------------------- */
  {
    relay.length = 0;
    const t = Math.floor(realNow() / 1000);
    const { H, S, card, tag } = await pair(t);
    const W0 = Math.floor(t / WEEK);
    const name = S.W._cardInboxName(card.state.c, W0);
    for (let jx = 1; jx <= 8; jx++) {
      const bx = S.W._cardBox(name, jx);
      for (let i = 0; i < 150; i++) {
        const m = { v: 1, type: 'foxy-card-drop', W: W0, j: jx, id: crypto.randomBytes(16).toString('hex'), D: t + 15 * DAY, token: 'cashuBjunk', tag };
        m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), bx.s);
        relay.unshift({ to: bx.Q, body: JSON.stringify(m), created: t, id: m.id });
      }
    }
    await S.W.dropIdSend(tag, 500);
    await S.W.dropSentPost();
    at(H, t + 3600);
    await H.W._cardDropOnConnect();
    const filed = H.W.cardDropRows().filter((r) => r.incoming && r.amount === 500).length;
    ok(filed === 1, '18 signed junk in all eight boxes, without a person’s own mark, keeps no drop-off out: filed at the first connect', String(filed));
  }

  /* ---- 19 (L5): forged pickup proofs naming the owner's open pieces -------------------------------------------------------------- */
  {
    relay.length = 0;
    const t = Math.floor(realNow() / 1000);
    const { H, S: X, card } = await pair(t);
    const sent = await H.W.cardDropSend(card.key, 1500);
    await H.W.cardDropPost();
    const nonces = H.W.cardDropRows().filter((r) => r.id === sent.id)[0].nonces;
    const W0 = Math.floor(t / WEEK);
    const box = X.W._cardBox(X.W._cardInboxName(card.state.c, W0), 0);
    for (let i = 0; i < 40; i++) {
      const hex = '01' + nonces[i % nonces.length] + crypto.randomBytes(16).toString('hex') + crypto.randomBytes(80).toString('hex');
      const m = { v: 1, type: 'foxy-card-pickup', W: W0, j: 0, id: crypto.randomBytes(16).toString('hex'), D: 0, token: hex };
      m.sig = X.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token]))), box.s);
      relay.push({ to: box.Q, body: JSON.stringify(m), created: t - 60, id: m.id });
    }
    let withBox0 = 0;
    for (let i = 0; i < 3; i++) {
      at(H, t + i * 300);
      const n0 = (H.phone.lookKeys || []).length;
      await H.W._cardDropOnConnect();
      if ((H.phone.lookKeys || []).slice(n0).some((set) => set.has(box.Q))) withBox0 += 1;
    }
    ok(withBox0 === 3, '19 forty forged proofs naming the owner’s own pieces (which anybody can read) back nothing off', String(withBox0));
  }

  /* ---- 20 (R4-1): a twin of a person's piece, dropped off first by another holder ------------------------------------------------ */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, shared, tag } = await pair(t);
    const M = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: withRelays(THIRD_WORDS) }, 1000);
    at(M, t); M.W._cardProofMs = 0;
    const mShare = await H.W.dropOffShare(card.key, 'Mallory', 'MAYA');
    const mCode = decodeCode(mShare.code);
    const mTag = M.W.dropIdKeep(mShare.code, 'Maya').tag;
    await S.W.dropIdSend(tag, 500);
    await S.W.dropSentPost();
    const X = sentOf(S)[0];
    const gp = S.W.tokenInfo(X.token).proofs;
    const small = gp.slice().sort((a, b) => a.amount - b.amount)[0];
    const pay = M.W.tokenInfo((await M.W.sendToken(small.amount, { unit: 'sat', denominations: [small.amount] })).token).proofs;
    const twin = M.window.CashuTS.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: [twinOf(M.window, H.mint, small.secret, small.amount, pay)] });
    const W0 = Math.floor(t / WEEK);
    const wk = mCode.batch.weeks.filter((w) => w[0] === W0)[0];
    const m = { v: 1, type: 'foxy-card-drop', W: W0, j: mShare.j, id: crypto.randomBytes(16).toString('hex'), D: X.D, token: twin, tag: mTag };
    m.sig = M.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), wk[2]);
    m.mark = markWith(M, mCode.g, m);
    // (heard first)
    relay.unshift({ to: wk[1], body: JSON.stringify(m), created: t, id: m.id });
    t += 3600; at(H, t);
    await H.W.cardDropOwnerLook();
    const mine = H.W.cardDropRows().filter((r) => r.incoming && r.stag === tag);
    const rest = mine.filter((r) => r.amount === 500 - small.amount)[0];
    const sharedRow = mine.filter((r) => r.amount === Number(small.amount))[0];
    ok(!!rest && rest.state === 'out' && rest.checked === true && !!sharedRow && sharedRow.state === 'kept',
       '20 a person’s drop-off sharing a piece with a twin another holder dropped off first: the rest goes on the card, the shared piece alone is kept off it',
       JSON.stringify(mine.map((r) => [r.amount, r.state, r.why, r.checked])));
    // the owner's next tap with the PIN puts the rest on
    card.tap();
    const was = card.balance();
    try { await H.W.cardWrite(card, { pin: '1234' }); } catch (e) { /* nothing to write */ }
    ok(card.balance() - was === 500 - small.amount, '20 and the owner’s next tap with the PIN puts the rest on the card', String(card.balance() - was));
  }

  /* ---- 21 (R4-2): a deleted holder's mark in another person's box ------------------------------------------------------------- */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 20000);
    const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 20000);
    [H, S].forEach((c) => { at(c, t); c.W._cardProofMs = 0; });
    const card = newCard(H, undefined, { floorBits: CHEAP });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const ex = await H.W.dropOffShare(card.key, 'Ex', 'MAYA');
    const gr = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
    const exTag = decodeCode(ex.code) && S.W.dropIdRead(ex.code).tag;
    await H.W.dropOffDelete(card.key, H.W.dropOffList(card.key).filter((x) => x.name === 'Ex')[0].id);
    const gTag = S.W.dropIdKeep(gr.code, 'Maya').tag;
    const W0 = Math.floor(t / WEEK);
    const b2 = S.W._cardBox(S.W._cardInboxName(card.state.c, W0), gr.j);
    for (let i = 0; i < 150; i++) {
      const m = { v: 1, type: 'foxy-card-drop', W: W0, j: gr.j, id: crypto.randomBytes(16).toString('hex'), D: t + 15 * DAY, token: 'cashuBjunk', tag: exTag };
      m.sig = S.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), b2.s);
      m.mark = markWith(S, decodeCode(ex.code).g, m);
      relay.unshift({ to: b2.Q, body: JSON.stringify(m), created: t, id: m.id });
    }
    await S.W.dropIdSend(gTag, 500);
    await S.W.dropSentPost();
    at(H, t + 3600);
    await H.W._cardDropOnConnect();
    const filed = H.W.cardDropRows().filter((r) => r.incoming && r.amount === 500).length;
    ok(filed === 1, '21 a deleted holder’s own mark in another person’s box keeps nothing out: that person is filed at the first connect', String(filed));
  }

  /* ---- 22 (R4-4): a deleted person's drop-offs never go on the card ------------------------------------------------------------- */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, tag } = await pair(t);
    // sent before the delete, heard after it: filed, kept off the card, back to the owner after its date
    await S.W.dropIdSend(tag, 300);
    await S.W.dropSentPost();
    t += 3600; at(H, t);
    await H.W.dropOffDelete(card.key, tag);
    await H.W.cardDropOwnerLook();
    const before = H.W.cardDropRows().filter((r) => r.incoming && r.amount === 300)[0];
    // sent two days after it by a Foxy that never read the "ended": nothing of it is filed as money for the card
    t += 2 * DAY; at(S, t); at(H, t);
    let late = null;
    try { late = await S.W.dropIdSend(tag, 200); } catch (e) { late = { error: e.card || e.message }; }
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    const after = H.W.cardDropRows().filter((r) => r.incoming && r.amount === 200 && r.state === 'out');
    ok(!!before && before.state === 'kept' && after.length === 0, '22 a deleted person’s drop-off is kept off the card; one sent after their "ended" is never filed for it',
       JSON.stringify({ before: before && [before.state, before.why], late: late && (late.sent || late.error), outAfter: after.length }));
  }

  /* ---- 23 (R4-3): read past a flood of newer wraps ------------------------------------------------------------------------------ */
  {
    relay.length = 0;
    net.paged = true;
    const t = Math.floor(realNow() / 1000);
    const { H, S, card, shared, tag } = await pair(t);
    const R = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: withRelays(THIRD_WORDS) }, 0);
    at(R, t + 120); R.W._cardProofMs = 0;
    await S.W.dropIdSend(tag, 500);
    await S.W.dropSentPost();
    await H.W.cardDropSend(card.key, 1500);
    await H.W.cardDropPost();
    const W0 = Math.floor(t / WEEK);
    const name = S.W._cardInboxName(card.state.c, W0);
    for (const jx of [0, shared.j]) {
      const bx = S.W._cardBox(name, jx);
      for (let i = 0; i < 1000; i++) relay.push({ to: bx.Q, body: null, raw: true, created: t + 60, id: crypto.randomBytes(16).toString('hex') });
    }
    card.tap();
    await R.W.cardLook(card);
    const found = await R.W.cardPickupLook(card.key);
    at(H, t + 3600);
    await H.W._cardDropOnConnect();
    const filed = H.W.cardDropRows().filter((r) => r.incoming && r.amount === 500).length;
    net.paged = false;
    ok(found.amount === 1500 && filed === 1, '23 a thousand newer junk wraps at box 0 and at a person’s box: a reader still finds the owner’s send, and the owner files the drop-off',
       JSON.stringify({ reader: found.amount, filed }));
  }

  /* ---- 24 (R5-3): a twin of a piece already on the card ------------------------------------------------------------------------- */
  {
    relay.length = 0;
    let t = Math.floor(realNow() / 1000);
    const { H, S, card, tag } = await pair(t);
    const M = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: withRelays(THIRD_WORDS) }, 1000);
    at(M, t); M.W._cardProofMs = 0;
    const mShare = await H.W.dropOffShare(card.key, 'Mallory', 'MAYA');
    const mCode = decodeCode(mShare.code);
    const mTag = M.W.dropIdKeep(mShare.code, 'Maya').tag;
    await S.W.dropIdSend(tag, 500);
    await S.W.dropSentPost();
    const X = sentOf(S)[0];
    t += 3600; at(H, t);
    await H.W.cardDropOwnerLook();
    card.tap();
    try { await H.W.cardWrite(card, { pin: '1234' }); } catch (e) { /* nothing to write */ }
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const g = H.W.cardDropRows().filter((r) => r.incoming && r.amount === 500)[0];
    // Mallory: a twin of the smallest piece, now on the card, dropped off in her own box
    const small = S.W.tokenInfo(X.token).proofs.slice().sort((a, b) => a.amount - b.amount)[0];
    const pay = M.W.tokenInfo((await M.W.sendToken(small.amount, { unit: 'sat', denominations: [small.amount] })).token).proofs;
    const twin = M.window.CashuTS.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: [twinOf(M.window, H.mint, small.secret, small.amount, pay)] });
    const W0 = Math.floor(t / WEEK);
    const wk = mCode.batch.weeks.filter((w) => w[0] === W0)[0];
    const m = { v: 1, type: 'foxy-card-drop', W: W0, j: mShare.j, id: crypto.randomBytes(16).toString('hex'), D: X.D, token: twin, tag: mTag };
    m.sig = M.window.CashuTS.schnorrSignDigest(new Uint8Array(sha(JSON.stringify([m.v, m.type, m.W, m.j, m.id, m.D, m.token, m.tag]))), wk[2]);
    m.mark = markWith(M, mCode.g, m);
    relay.push({ to: wk[1], body: JSON.stringify(m), created: t, id: m.id });
    await H.W.cardDropOwnerLook();
    at(H, X.D + 2 * DAY);
    await H.W.cardDropTakeBack();
    await settle();
    const spent = H.mint.spentSecrets.indexOf(String(small.secret)) >= 0;
    const tw = H.W.cardDropRows().filter((r) => r.incoming && r.stag === mTag)[0];
    ok(!!g && g.state === 'oncard' && !spent && !(tw && tw.state === 'back'), '24 a twin of a piece already on the card is never taken back: the card’s piece stays good',
       JSON.stringify({ grandma: g && g.state, spent, twin: tw && tw.state }));
  }

  console.log('\n' + (failed ? failed + ' FAILED' : 'all passed'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
