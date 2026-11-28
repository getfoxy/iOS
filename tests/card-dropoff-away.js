'use strict';
/* card-dropoff-away.js — money dropped off for a Cashu Card 2.3 and never picked up comes back to the card's owner, however long the
 * owner's Foxy stays shut and on whatever weekday the money was sent.
 *
 *     node tests/card-dropoff-away.js
 *
 * Phones at one mint: the card's owner (H) and a person given a Drop Off ID (S). The relays are a list that answers as relays do: a
 * look gets only what was posted at or after its `since` (each post's `created_at` taken back the full two days NIP-59 allows, the
 * worst case), and a look that asks further back than the phone's look allows (FoxyBridge+CardMail.swift, 24 days) is refused whole.
 * Weeks are Unix weeks (they start on a Thursday at 00:00 UTC), so the weekday a drop-off is sent on moves where its weeks fall.
 *
 * What is held, for drop-offs sent on each of seven days in a row, the card never tapped with its PIN:
 *   - the person's Foxy opened every day: the owner's Foxy, opened first after 0 to 35 days, finds the drop-off, and a day after its
 *     date the money comes back to the owner (never to the person);
 *   - the person's Foxy opened only once, when it sent: the owner's Foxy finds it after 0 to 21 days;
 *   - a reader that reads the card in the week after a drop-off posted once finds it;
 *   - a drop-off the owner's phone filed is copied to the recovery key, and a phone restored from the words gets it back from there.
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
const THIRD_WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const J = (t) => { try { return JSON.parse(t); } catch (e) { return {}; } };
const settle = async (n) => { for (let i = 0; i < (n || 50); i++) await new Promise((r) => setTimeout(r, 0)); };

// ---- the relays: `since` honoured, every post backdated two days, a look past the phone's reach refused ------------------------
const relay = [];
// (a sweep below looks at one drop-off at a time: the others' posts are kept out of its looks, to keep the run short)
let relayOnly = null;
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
  phone.answer = (w, m) => {
    const nowSecs = Math.floor(w.Date.now() / 1000);
    if (m.action === 'nostrSend') {
      const to = nprofileKey(m.target);
      const e = { to, body: m.body, created: nowSecs - BACKDATE, id: J(m.body).id };
      relay.push(e);
      phone.posted.push(e);
      return Promise.resolve(['3', null]);
    }
    if (m.action === 'cardMailLook') {
      const asks = m.asks || [];
      if (asks.some((a) => !(Number(a.since) >= nowSecs - LOOK_MOST && Number(a.since) <= nowSecs))) { phone.refused += 1; return Promise.resolve([null, 'That is not a card’s box.']); }
      asks.forEach((a) => {
        const wanted = {};
        (a.secrets || []).forEach((s) => { wanted[xOf(w, s)] = true; });
        relay.filter((e) => wanted[e.to] && e.created >= a.since && (!relayOnly || relayOnly(e))).forEach((e) => w.FoxyWallet._cardMail(e.body));
      });
      return Promise.resolve(['1', null]);
    }
    return answer(w, m);
  };
  return phone;
};
// a phone's clock set to `secs` (both the page's clock and the kept block header that times a take-back)
const realNow = Date.now;
const at = (ctx, secs) => {
  ctx.window.Date.now = () => secs * 1000;
  ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(secs - 600, CHEAP), at: secs * 1000, height: 800000 + (secs % 1000) }));
};

// the owner's last read of its card as now (`cardSeenNote`'s `at`): a code is renewed only for a card read in the last four weeks (08k `doUnread`)
const seenNow = (ctx, key) => {
  const all = JSON.parse(ctx.storage.getItem('foxy.flashcard.seen') || '{}');
  if (all[key]) { all[key].at = ctx.window.Date.now(); ctx.storage.setItem('foxy.flashcard.seen', JSON.stringify(all)); }
};
(async () => {
  const t0 = Math.floor(realNow() / 1000);
  const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 20000);
  const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 20000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: withRelays(THIRD_WORDS) }, 0);
  [H, S, R].forEach((c) => { at(c, t0); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  const shared = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
  const tag = S.W.dropIdKeep(shared.code, 'Maya').tag;
  // the owner's store as it was before any drop-off was heard: each look below starts from it
  const KEY = 'foxy.card.deliveries';
  const clean = H.storage.getItem(KEY);

  /* ---- 1: the person's Foxy opened every day; the owner's opened first after 0 to 35 days ------------------------------------------- */
  const daily = [];
  for (let k = 0; k < 7; k++) {
    const t = t0 + k * DAY + 3600;
    at(S, t);
    const r = await S.W.dropIdSend(tag, 100 + k);
    // (read before the sender's own list lets it go, a week after its last post)
    const row = JSON.parse(S.storage.getItem('foxy.dropsent')).filter((x) => x.amount === 100 + k)[0];
    await S.W.dropSentPost();
    for (let d = 1; d <= 45; d++) { at(S, t + d * DAY); await S.W.dropSentPost(); }
    daily.push({ k, t, amount: r.amount, D: row.D, id: row.id });
  }
  {
    const missed = [];
    for (const s of daily) {
      relayOnly = (e) => e.id === s.id;
      for (let away = 0; away <= 35; away++) {
        if (clean === null) H.storage.removeItem(KEY); else H.storage.setItem(KEY, clean);
        at(H, s.t + away * DAY);
        await H.W.cardDropOwnerLook();
        const filed = H.W.cardDropRows().filter((x) => x.id === s.id && x.incoming && x.state === 'out' && x.D === s.D)[0];
        if (!filed) missed.push('sent on day ' + s.k + ', ' + away + ' days away');
      }
    }
    relayOnly = null;
    ok(missed.length === 0 && H.phone.refused === 0, '1  the person opens Foxy daily: the owner, back after 0 to 35 days, finds every drop-off sent on any of seven days',
       missed.length + ' missed' + (missed.length ? ': ' + missed.slice(0, 4).join('; ') : '') + (H.phone.refused ? ', ' + H.phone.refused + ' looks refused as too far back' : ''));
    // and the money comes back: all seven at once, the owner back 35 days after the last was sent
    if (clean === null) H.storage.removeItem(KEY); else H.storage.setItem(KEY, clean);
    const back35 = daily[6].t + 35 * DAY;
    at(H, back35);
    await H.W.cardDropOwnerLook();
    const hb = await H.W.balanceSats();
    const sb = await S.W.balanceSats();
    const got = await H.W.cardDropTakeBack();
    await settle();
    const want = daily.reduce((n, s) => n + s.amount, 0);
    ok(got.sat === want && (await H.W.balanceSats()) - hb === want && (await S.W.balanceSats()) === sb,
       '1  and a day after their dates the money comes back to the owner, never to the person', JSON.stringify({ got: got.sat, want }));
  }

  /* ---- 2: the person's Foxy opened once, when it sent; the owner's opened first after 0 to 21 days --------------------------------- */
  {
    const once = [];
    for (let k = 0; k < 7; k++) {
      const t = t0 + 60 * DAY + k * DAY + 7200;
      at(S, t);
      // (renewed at the owner's Foxy: the code's own four weeks have run out by now; its card read now and then, which renewal waits for, M1)
      at(H, t - 3600);
      seenNow(H, card.key);
      await H.W.dropOffRenew();
      await S.W.dropIdRefresh(tag);
      await S.W.dropIdSend(tag, 200 + k);
      await S.W.dropSentPost();
      const row = JSON.parse(S.storage.getItem('foxy.dropsent')).filter((x) => x.amount === 200 + k)[0];
      once.push({ k, t, D: row.D, id: row.id, first: new Set(relay.filter((e) => e.id === row.id)) });
    }
    // (the same phone sent all seven, a day apart, and so posted the earlier ones again: those later posts are taken off the relays)
    for (let i = relay.length - 1; i >= 0; i--) { const o = once.filter((x) => x.id === relay[i].id)[0]; if (o && !o.first.has(relay[i])) relay.splice(i, 1); }
    const fresh = H.storage.getItem(KEY);
    const missed = [];
    for (const s of once) {
      relayOnly = (e) => e.id === s.id;
      for (let away = 0; away <= 21; away++) {
        if (fresh === null) H.storage.removeItem(KEY); else H.storage.setItem(KEY, fresh);
        at(H, s.t + away * DAY);
        await H.W.cardDropOwnerLook();
        if (!H.W.cardDropRows().some((x) => x.id === s.id && x.incoming)) missed.push('sent on day ' + s.k + ', ' + away + ' days away');
      }
    }
    relayOnly = null;
    ok(missed.length === 0, '2  the person opens Foxy only to send: the owner, back after 0 to 21 days, finds every drop-off sent on any of seven days',
       missed.length + ' missed' + (missed.length ? ': ' + missed.slice(0, 4).join('; ') : ''));

    /* ---- 3: a reader in the week after a drop-off posted once finds it ---------------------------------------------------------- */
    // the one sent latest in its week: its later week's post was made before that week began
    const late = once.slice().sort((a, b) => ((b.t % WEEK) - (a.t % WEEK)))[0];
    const W1 = Math.floor(late.t / WEEK) + 1;
    const when = W1 * WEEK + 3600;
    if (when < late.D - 7 * DAY) {
      // (readers look in box 0 alone, held to the owner's mark: the owner's Foxy files it the day it was sent and posts it there for
      // every week its pickup touches, 08j-card-delivery.js `cdPostAll`)
      if (fresh === null) H.storage.removeItem(KEY); else H.storage.setItem(KEY, fresh);
      at(H, late.t + 3600);
      await H.W.cardDropOwnerLook();
      await H.W.cardDropPost();
      at(R, when);
      card.tap();
      await R.W.cardLook(card);
      const f = await R.W.cardPickupLook(card.key);
      ok(f.drops.some((d) => d.id === late.id), '3  a reader that reads the card the week after a drop-off posted once finds it, once the owner’s Foxy checked it', JSON.stringify({ found: f.drops.map((d) => d.amount) }));
    } else {
      ok(false, '3  (the drop-off sent latest in its week closes before the next week begins)');
    }
  }

  /* ---- 4: a drop-off the owner filed is copied to the recovery key, and a restored phone gets it back ------------------------------ */
  {
    H.W._cashuIdCopyMs = 1;
    const t = t0 + 120 * DAY;
    at(H, t - 3600);
    seenNow(H, card.key);
    await H.W.dropOffRenew();
    at(S, t);
    await S.W.dropIdRefresh(tag);
    await S.W.dropIdSend(tag, 333);
    await S.W.dropSentPost();
    const id = JSON.parse(S.storage.getItem('foxy.dropsent')).filter((x) => x.amount === 333)[0].id;
    at(H, t + 60);
    await H.W.cardDropOwnerLook();
    // (its copy goes a moment after it was filed: the clock here moves only when it is set)
    at(H, t + 120);
    await H.W.cardDropPost();
    const copy = H.phone.posted.map((p) => J(p.body)).filter((j) => j.type === 'foxy-card-drop-copy' && j.id === id)[0];
    ok(!!copy && copy.incoming === true, '4  the drop-off the owner’s phone filed is copied to its recovery key');
    const H2 = await funded({ feePpk: 0, sharedMint: H.mint, words: PHONE_WORDS, phone: withRelays(PHONE_WORDS) }, 0);
    H2.window.__foxyTestHooks = true;
    at(H2, t + 120);
    const said = copy ? await H2.W._cardDropCopy(copy) : 'none';
    const row = H2.W.cardDropRows().filter((x) => x.id === id)[0];
    ok(said === 'rebuilt' && row && row.incoming === true && row.state === 'out', '4  a phone restored from the words gets it back from the copy', said);
    /* and takes it back a day after its date (the test mint tells time by the first phone's clock: set too; and the restored phone's
     * counters where a restore of the words leaves them, past what the mint has signed for these words) */
    for (const [k, v] of H.phone.counters) H2.phone.counters.set(k, new Map(v));
    at(H2, row.D + DAY + 600);
    at(H, row.D + DAY + 600);
    const got = await H2.W.cardDropTakeBack();
    ok(got.sat === 333, '4  and a day after its date the money comes back to the restored phone', JSON.stringify(got));
  }

  void crypto;
  console.log(failed ? '\n' + failed + ' card-dropoff-away check(s) failed' : '\nall card-dropoff-away checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
