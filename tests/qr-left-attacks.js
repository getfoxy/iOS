'use strict';
/* L notes from a stranger (review 2 of qr/phone, H1): anyone holding the printed code's W and V can post an L note to the card's mailbox.
 *   S0-S7 (the reviewer's): pieces of the stranger's own, plain, each with a valid DLEQ: never MONEY FOUND, never owed, never posted again.
 *   S9-S12: pieces in the card's exact locked form: locked to another key, or to the card's key with another refund key: dropped; locked to
 *   the card's own keys for a date (real money for the card): counted once however many notes carry it, and it goes on.
 */
const { funded, newCard, CHEAP, mineHeader, MINT, OTHER_WORDS } = require('./flashcard-kit');
const { qrPhone, relays, kit } = require('./qr-kit');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (good) { passed += 1; console.log('ok    ' + name); } else { failed += 1; console.log('FAIL  ' + name + (detail !== undefined ? '  (' + detail + ')' : '')); }
};
async function phoneWithCard(o) {
  const opts = o || {};
  const rel = opts.relays || relays(2);
  const H = await funded({ feePpk: 0, phone: qrPhone(opts.words, rel), words: opts.words, spare: !!opts.spare }, 20000);
  H.mintUrl = MINT;
  H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
  H.W._cardProofMs = 0; H.W._qrNoGaps = true;
  H.told = [];
  H.W._onCardQrWaiting = (v) => H.told.push(v);
  return H;
}
async function setUpCard(H) {
  const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardLook(card, { mine: true });
  return card;
}
const settle = (H) => H.W._qr().settle();
const owedRows = (P, key) => JSON.parse(P.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => x && x.card === key);

(async () => {
  const rel = relays(4);
  const H = await phoneWithCard({ relays: rel });
  const card = await setUpCard(H);
  const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS, spare: true });
  // the stranger: a third phone with money of its own, which knows only the printed code (W, V, the mint)
  const S = await phoneWithCard({ relays: rel, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
  const keys = card.qrKeys();
  const forge = async (amount, n) => {
    const made = await S.W.sendToken(amount, { unit: 'sat' });
    const token = typeof made === 'string' ? made : (made.token || made.text || made.encoded);
    const info = S.W.tokenInfo(token);
    const hasR = (info.proofs || []).every((p) => p.dleq && p.dleq.r);
    S.W._qr().edit(card.key, (r) => { r.V = keys.V; r.W = keys.W; r.mint = MINT; });
    const rows = [];
    for (let i = 0; i < (n || 1); i++) rows.push({ id: 'fake' + Date.now() + '-' + i, card: card.key, token, kind: 'load', qr: 'fake' + i, at: 0, unit: 'sat', sats: amount, amount });
    S.storage.setItem('foxy.flashcard.owed', JSON.stringify(JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').concat(rows)));
    await S.W.cardQrLeftovers(card.key, [], { now: true });
    return { token, hasR, left: owedRows(S, card.key).length };
  };
  const f = await forge(64, 1);
  ok(f.hasR && f.left === 0, 'S0  the stranger posted an L note of its own plain pieces (64), with DLEQ r, to the card’s mailbox', JSON.stringify(f));

  const opts = { pin: '1234', only: card.key };
  const pickup = async () => {
    T.W._qr().edit(card.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
    card.tap(); await T.W.cardQrSearch(card, opts);
    const w = await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    card.tap(); const r = await T.W.cardQrAdd(card, Object.assign({ oneTap: true }, opts));
    await settle(T);
    return { w, r };
  };
  const p1 = await pickup();
  const found = p1.r && p1.r.loadsFound;
  ok(!(found && found.amount > 0), 'S1  the till does not offer the stranger’s 64 as money found for the card', JSON.stringify({ found, notes: p1.w && p1.w.notes }));
  const owed1 = T.W.cardQrOwed(card.key);
  ok(owed1 === 0, 'S2  nothing the card cannot take is owed to it on the till', String(owed1));
  const bal = card.balance();
  let l = null, err = '';
  card.tap(); try { l = await T.W.cardQrLoadFast(card, opts); } catch (e) { err = (e && e.card) || String(e); }
  ok(!(l && l.left > 0), 'S3  "Tap to load" does not leave the stranger’s pieces owed (FINISH would ask "Tap the card again." for ever)', JSON.stringify({ l, err, added: card.balance() - bal, owed: T.W.cardQrOwed(card.key) }));
  card.tap(); try { l = await T.W.cardQrLoadFast(card, opts); } catch (e) { err = (e && e.card) || String(e); }
  ok(!(l && l.left > 0), 'S4  a second "Tap to load": still owed?', JSON.stringify({ l, err, owed: T.W.cardQrOwed(card.key), rows: owedRows(T, card.key).map((x) => ({ id: x.id, qr: x.qr, stuck: !!x.stuck })) }));
  // S5: a real deposit after the junk: does it still go on?
  const K = kit(H.window);
  const dep = await K.deposit(H, card.qrKeys(), [32, 16]);
  rel.events.push(...dep.events);
  const p5 = await pickup();
  const bal5 = card.balance();
  card.tap(); const l5 = await T.W.cardQrLoadFast(card, opts);
  card.tap(); const l5b = await T.W.cardQrLoadFast(card, opts);
  ok(card.balance() - bal5 + (p5.r && p5.r.loadedNow ? p5.r.loadedNow.amount : 0) === 48, 'S5  a real deposit of 48 after the junk still goes on', JSON.stringify({ claimed: p5.r && p5.r.claimed, now: p5.r && p5.r.loadedNow, l5, l5b, added: card.balance() - bal5, owed: T.W.cardQrOwed(card.key) }));
  // S6: the same 64-sat piece in 20 more notes: what MONEY FOUND says
  await forge(64, 20);
  const p6 = await pickup();
  ok(!(p6.r && p6.r.loadsFound && p6.r.loadsFound.amount > 64), 'S6  the same piece in 20 notes is not shown as 20 times the money', JSON.stringify({ found: p6.r && p6.r.loadsFound, owed: T.W.cardQrOwed(card.key), rows: owedRows(T, card.key).length }));
  // S7: ADD LATER: the till posts the stranger's junk again, as the card's own leftovers
  const posts0 = (T.phone.qrPosts || []).length;
  await T.W.cardQrLeftovers(card.key, [], { now: true });
  const reposted = (T.phone.qrPosts || []).length - posts0;
  ok(reposted === 0, 'S7  ADD LATER does not post the stranger’s pieces to the card’s mailbox again as this till’s leftovers', JSON.stringify({ reposted, owedRowsAfter: owedRows(T, card.key).length }));
  // S9-S12: the card's locked form. Its keys for a date (the stand-in's own), and another key
  const D = Math.floor(Date.now() / 1000) + 40 * 86400;
  const gk = card.groupKeys(D);
  // (another key: the curve's generator, a valid point that is not the card's)
  const otherKey = require('./qr-kit').G;
  const forgeLocked = async (amount, n, lock) => {
    const made = await S.W.sendToken(amount, Object.assign({ unit: 'sat', sigAll: true }, lock));
    const token = typeof made === 'string' ? made : (made.token || made.text || made.encoded);
    const rows = [];
    for (let i = 0; i < n; i++) rows.push({ id: 'lock' + Date.now() + '-' + i, card: card.key, token, kind: 'load', qr: 'lock' + i, at: 0, unit: 'sat', sats: amount, amount });
    S.storage.setItem('foxy.flashcard.owed', JSON.stringify(JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').concat(rows)));
    await S.W.cardQrLeftovers(card.key, [], { now: true });
    return token;
  };
  const owedBefore = T.W.cardQrOwed(card.key);
  await forgeLocked(32, 2, { lockTo: otherKey, lockUntil: D, refundTo: gk.R });
  await forgeLocked(16, 2, { lockTo: gk.P, lockUntil: D, refundTo: otherKey });
  const p9 = await pickup();
  ok(!(p9.r && p9.r.loadsFound && p9.r.loadsFound.amount > 0) && T.W.cardQrOwed(card.key) === owedBefore,
    'S9  pieces in the card’s form locked to another key, or to its key with another refund key: not found, not owed', JSON.stringify({ found: p9.r && p9.r.loadsFound, owed: T.W.cardQrOwed(card.key) }));
  await forgeLocked(64, 12, { lockTo: gk.P, lockUntil: D, refundTo: gk.R });
  // (a till opens at most 8 notes a tap: the stranger's junk ahead of them in the queue takes some pickups)
  let found10 = 0;
  const seen10 = [];
  for (let k = 0; k < 8 && T.W.cardQrOwed(card.key) === owedBefore; k++) {
    const p10 = await pickup();
    const f = p10.r && p10.r.loadsFound ? p10.r.loadsFound.amount : 0;
    found10 += f; seen10.push(f);
  }
  for (let k = 0; k < 3; k++) { const p = await pickup(); const f = p.r && p.r.loadsFound ? p.r.loadsFound.amount : 0; found10 += f; seen10.push(f); }
  ok(found10 === 64, 'S10 the card’s own locked 64 in 12 notes: found once, 64', JSON.stringify(seen10));
  ok(T.W.cardQrOwed(card.key) - owedBefore === 64, 'S11 owed once: 64', String(T.W.cardQrOwed(card.key) - owedBefore));
  const bal12 = card.balance();
  card.tap(); const l12 = await T.W.cardQrLoadFast(card, opts);
  ok(card.balance() - bal12 === 64 && T.W.cardQrOwed(card.key) === 0, 'S12 and "Tap to load" puts the 64 on, once', JSON.stringify({ l12, added: card.balance() - bal12 }));
  // S13: a row the card will not take (a stranger's plain pieces filed by an earlier build): "Tap to load" once, then never asked again
  const junkMade = await S.W.sendToken(8, { unit: 'sat' });
  const junkTok = typeof junkMade === 'string' ? junkMade : (junkMade.token || junkMade.text || junkMade.encoded);
  T.storage.setItem('foxy.flashcard.owed', JSON.stringify(JSON.parse(T.storage.getItem('foxy.flashcard.owed') || '[]').concat([
    { id: 'mbjunk13', card: card.key, token: junkTok, kind: 'load', forHash: 'mb:junk13', qr: 'mb:junk13', at: Date.now(), fromMailbox: true, unit: 'sat', sats: 8, amount: 8 }])));
  ok(T.W.cardQrOwed(card.key) === 8, 'S13a an old row of 8 the card cannot take, owed on the till', String(T.W.cardQrOwed(card.key)));
  card.tap(); const l13 = await T.W.cardQrLoadFast(card, opts);
  ok(l13.left === 0 && T.W.cardQrOwed(card.key) === 0 && owedRows(T, card.key).every((x) => x.id !== 'mbjunk13'),
    'S13 "Tap to load" that cannot put it on lets it go: FINISH does not ask "Tap the card again." for it', JSON.stringify({ l13, owed: T.W.cardQrOwed(card.key) }));
  /* S14-S17 (review 3 M1): two real leftovers of the card's (locked to its own keys) found at the till; at "Tap to load" the card takes the
   * first and refuses the second for a reason that passes: full for now (6A84), or its limit / loads for the day (6A8F). The refused one stays
   * owed at this till, and goes on at a later "Tap to load" once the card has room. */
  const fullThenRoom = async (tag, sw, D2) => {
    const gk2 = card.groupKeys(D2);
    await forgeLocked(16, 1, { lockTo: gk2.P, lockUntil: D2, refundTo: gk2.R });
    await forgeLocked(32, 1, { lockTo: gk2.P, lockUntil: D2, refundTo: gk2.R });
    const owed0 = T.W.cardQrOwed(card.key);
    for (let k = 0; k < 6 && T.W.cardQrOwed(card.key) - owed0 < 48; k++) await pickup();
    const foundAt = T.W.cardQrOwed(card.key) - owed0;
    const send0 = card.send.bind(card);
    let loads = 0;
    card.send = (a) => {
      if (String(a).toLowerCase().slice(0, 4) === 'b030') { loads += 1; if (loads > 1) return Promise.resolve(sw); }
      return send0(a);
    };
    const b0 = card.balance();
    let lf = null, ef = '';
    card.tap(); try { lf = await T.W.cardQrLoadFast(card, opts); } catch (e) { ef = (e && e.card) || String(e); }
    card.send = send0;
    await settle(T);
    const added0 = card.balance() - b0;
    const owedMid = T.W.cardQrOwed(card.key);
    const b1 = card.balance();
    card.tap(); const l2 = await T.W.cardQrLoadFast(card, opts);
    await settle(T);
    return { foundAt, added0, owedMid, l: lf && lf.left, ef, added1: card.balance() - b1, owedEnd: T.W.cardQrOwed(card.key), left2: l2.left };
  };
  const D14 = D + 86400;
  const r14 = await fullThenRoom('full', '6a84', D14);
  ok(r14.foundAt === 48 && r14.added0 > 0 && r14.added0 < 48 && r14.owedMid === 48 - r14.added0,
    'S14 the card full for now (6A84) after one of two real leftovers: the other stays owed at this till', JSON.stringify(r14));
  ok(r14.added1 === 48 - r14.added0 && r14.owedEnd === 0, 'S15 and the same till puts it on at the next "Tap to load", once the card has room', JSON.stringify(r14));
  const r16 = await fullThenRoom('limit', '6a8f', D14 + 86400);
  ok(r16.foundAt === 48 && r16.added0 > 0 && r16.added0 < 48 && r16.owedMid === 48 - r16.added0,
    'S16 the card at its limit or loads for the day (6A8F) after one of two: the other stays owed at this till', JSON.stringify(r16));
  ok(r16.added1 === 48 - r16.added0 && r16.owedEnd === 0, 'S17 and the same till puts it on at a later "Tap to load"', JSON.stringify(r16));
  /* S18-S21 (outside review of Build 31, C3): a cash card (set up for its holder, no refund key). A till's leftovers for it are locked to
   * its key with no date and no refund key, as `qrTillOutput` and `cardPrepare` lock them: they are the card's money, found once and put
   * on. Pieces in the undated form locked to another key, or dated and naming a stranger's refund key (a cash card names none), are not the
   * card's. */
  const cash = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
  cash.tap(); await H.W.cardSetUpFor(cash, { pin: '5555', only: cash.key });
  cash.tap(); const cashLook = await H.W.cardLook(cash, {});
  const cashKeys = cash.qrKeys();
  const gk0 = cash.groupKeys(0);
  const cashOpts = { pin: '5555', only: cash.key };
  const forgeCash = async (amount, lock) => {
    const made = await S.W.sendToken(amount, Object.assign({ unit: 'sat', sigAll: true }, lock));
    const token = typeof made === 'string' ? made : (made.token || made.text || made.encoded);
    S.W._qr().edit(cash.key, (r) => { r.V = cashKeys.V; r.W = cashKeys.W; r.mint = MINT; });
    S.storage.setItem('foxy.flashcard.owed', JSON.stringify(JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').concat([
      { id: 'cash' + Date.now() + '-' + amount, card: cash.key, token, kind: 'load', qr: 'cash' + amount, at: 0, unit: 'sat', sats: amount, amount }])));
    await S.W.cardQrLeftovers(cash.key, [], { now: true });
    return token;
  };
  const pickupCash = async () => {
    T.W._qr().edit(cash.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
    cash.tap(); await T.W.cardQrSearch(cash, cashOpts);
    const w = await T.W.cardQrLook(cash.key, { mint: MINT, kind: 'till' });
    cash.tap(); const r = await T.W.cardQrAdd(cash, Object.assign({ oneTap: true }, cashOpts));
    await settle(T);
    return { w, r };
  };
  ok(cashLook && cashLook.record && cashLook.record.refundKey === '' && !!cashKeys, 'S18a a cash card: no refund key, a printed code', JSON.stringify(cashLook && cashLook.record && cashLook.record.refundKey));
  await forgeCash(24, { lockTo: otherKey });
  const Dc = Math.floor(Date.now() / 1000) + 40 * 86400;
  await forgeCash(40, { lockTo: cash.groupKeys(Dc).P, lockUntil: Dc, refundTo: otherKey });
  const p18 = await pickupCash();
  ok(!(p18.r && p18.r.loadsFound && p18.r.loadsFound.amount > 0) && T.W.cardQrOwed(cash.key) === 0,
    'S18 undated pieces locked to another key, or dated naming a stranger’s refund key: not found, not owed', JSON.stringify({ found: p18.r && p18.r.loadsFound, owed: T.W.cardQrOwed(cash.key) }));
  await forgeCash(500, { lockTo: gk0.P });
  let found19 = 0;
  for (let k = 0; k < 4 && !found19; k++) { const p = await pickupCash(); found19 += p.r && p.r.loadsFound ? p.r.loadsFound.amount : 0; }
  ok(found19 === 500, 'S19 the cash card’s own leftovers (no date, no refund key) are found: 500', String(found19));
  ok(T.W.cardQrOwed(cash.key) === 500, 'S20 owed once on the till: 500', String(T.W.cardQrOwed(cash.key)));
  const bal21 = cash.balance();
  cash.tap(); const l21 = await T.W.cardQrLoadFast(cash, cashOpts);
  ok(cash.balance() - bal21 === 500 && T.W.cardQrOwed(cash.key) === 0, 'S21 and "Tap to load" puts the 500 on the cash card, once', JSON.stringify({ l21, added: cash.balance() - bal21 }));
  /* S22 (outside review of Build 31, M15): a copy of the card's own piece whose r is written as r + n (a non-canonical scalar) is junk, so
   * the honest copy that comes after is not skipped as already held, and goes on. (The piece minted here with a small r, so r + n is still
   * 64 hex: the only way it can be.) */
  {
    const CT = S.window.CashuTS;
    const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
    const G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    const ask = (path, method, body) => {
      const t = String(S.mint.handle({ action: 'mintRequest', url: MINT + path, method, body: body ? JSON.stringify(body) : undefined, requestBody: body }));
      return JSON.parse(t.slice(t.indexOf('\n') + 1));
    };
    const ks = ask('/v1/keys', 'GET').keysets.filter((k) => (k.unit || 'sat') === 'sat')[0];
    const nonce = require('crypto').randomBytes(32).toString('hex');
    const secret = T.W.cardSecret(nonce, gk0.P, 0, '', cashLook.info.format);
    const r = 5n;
    const Y = CT.hashToCurve(new Uint8Array(Buffer.from(secret, 'utf8')));
    const B = Y.add(G.multiply(r)).toHex(true).toLowerCase();
    const q = ask('/v1/mint/quote/bolt11', 'POST', { amount: 32, unit: 'sat' });
    const sig = ask('/v1/mint/bolt11', 'POST', { quote: q.quote, outputs: [{ amount: 32, id: ks.id, B_: B }] }).signatures[0];
    const C = CT.pointFromHex(sig.C_).subtract(CT.pointFromHex(ks.keys['32']).multiply(r)).toHex(true).toLowerCase();
    const tokenWith = (rHex) => CT.getEncodedToken({ mint: MINT, unit: 'sat', proofs: [{ id: ks.id, amount: 32, secret, C, dleq: { e: sig.dleq.e, s: sig.dleq.s, r: rHex } }] });
    const postRow = async (token, tag) => {
      S.W._qr().edit(cash.key, (x) => { x.V = cashKeys.V; x.W = cashKeys.W; x.mint = MINT; });
      S.storage.setItem('foxy.flashcard.owed', JSON.stringify(JSON.parse(S.storage.getItem('foxy.flashcard.owed') || '[]').concat([
        { id: 'r22' + tag, card: cash.key, token, kind: 'load', qr: 'r22' + tag, at: 0, unit: 'sat', sats: 32, amount: 32 }])));
      await S.W.cardQrLeftovers(cash.key, [], { now: true });
    };
    await postRow(tokenWith((r + N).toString(16).padStart(64, '0')), 'bad');
    for (let k = 0; k < 2; k++) await pickupCash();
    const owedBad = T.W.cardQrOwed(cash.key);
    ok(owedBad === 0, 'S22a a copy of the card’s piece with r written as r + n is junk: not found, not owed', String(owedBad));
    await postRow(tokenWith(r.toString(16).padStart(64, '0')), 'good');
    for (let k = 0; k < 3 && T.W.cardQrOwed(cash.key) === 0; k++) await pickupCash();
    const b22 = cash.balance();
    cash.tap(); const l22 = await T.W.cardQrLoadFast(cash, cashOpts).then((x) => x, (e) => ({ err: (e && e.card) || String(e) }));
    ok(cash.balance() - b22 === 32 && T.W.cardQrOwed(cash.key) === 0, 'S22 the honest copy after it is found and goes on: 32', JSON.stringify({ l22, added: cash.balance() - b22, owed: T.W.cardQrOwed(cash.key) }));
  }
  /* S23-S24 (outside review of Build 32, L4, the verifier's vc-l4-stale): a till's leftover of 16, locked to the card's own key, sealed 48 hours
   * ago when its post failed, and posted now. A note is read only in its own day's box and only when stamped within that day: the note is
   * sealed again for today before it goes, so the owner's routine look finds it, and so does a look after a PIN tap. */
  {
    const rel4 = relays(2);
    const H4 = await phoneWithCard({ relays: rel4 });
    const card4 = await setUpCard(H4);
    card4.tap(); await H4.W.cardQrTap(card4, { pin: '1234', only: card4.key });
    const T4 = await phoneWithCard({ relays: rel4, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
    const k4 = card4.qrKeys();
    T4.W._qr().edit(card4.key, (r) => { r.V = k4.V; r.W = k4.W; r.mint = MINT; });
    const D4 = Math.floor(Date.now() / 1000) + 40 * 86400;
    const gk4 = card4.groupKeys(D4);
    const m4 = await T4.W.sendToken(16, { unit: 'sat', sigAll: true, lockTo: gk4.P, lockUntil: D4, refundTo: gk4.R });
    const tok4 = typeof m4 === 'string' ? m4 : (m4.token || m4.text || m4.encoded);
    T4.storage.setItem('foxy.flashcard.owed', JSON.stringify([{ id: 'left4', card: card4.key, token: tok4, kind: 'load', qr: 'left4', at: 0, unit: 'sat', sats: 16, amount: 16 }]));
    const realNow = T4.window.Date.now.bind(T4.window.Date);
    T4.window.Date.now = () => realNow() - 48 * 3600 * 1000;
    T4.phone.qrPostFails = true;
    await T4.W.cardQrLeftovers(card4.key, [], { now: true });
    T4.window.Date.now = realNow;
    const sealedDay = (JSON.parse(T4.storage.getItem('foxy.flashcard.owed') || '[]')[0] || { mb: [] }).mb.map((n) => n.day);
    T4.phone.qrPostFails = false;
    await T4.W.cardQrLeftovers(card4.key, [], { now: true });
    const tillRows = JSON.parse(T4.storage.getItem('foxy.flashcard.owed') || '[]').length;
    const look4 = async (kind) => {
      H4.W._qr().edit(card4.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((d) => { r.days[d].done = false; r.days[d].cur = []; }); });
      await H4.W.cardQrLook(card4.key, Object.assign({ mint: MINT }, kind ? { kind } : {}));
      await settle(H4);
    };
    const owed4 = () => owedRows(H4, card4.key).filter((x) => x.fromMailbox).map((x) => Number(x.sats || x.amount));
    await look4();
    const routine = owed4();
    const today4 = Math.floor(Date.now() / 1000 / 86400);
    ok(sealedDay[0] === today4 - 2 && tillRows === 0 && JSON.stringify(routine) === '[16]',
      'S23 a leftover sealed two days ago and posted now is sealed again for today: the owner’s routine look finds its 16', JSON.stringify({ sealedDay, today4, tillRows, routine }));
    H4.storage.setItem('foxy.flashcard.owed', JSON.stringify(JSON.parse(H4.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => !(x && x.fromMailbox))));
    H4.W._qr().edit(card4.key, (r) => { r.seen = []; r.ly = []; r.loads = {}; });
    card4.tap(); await H4.W.cardQrTap(card4, { pin: '1234', only: card4.key }).catch(() => null);
    await look4();
    ok(JSON.stringify(owed4()) === '[16]', 'S24 and a look after a PIN tap finds it too', JSON.stringify(owed4()));
    /* S25: a note sealed at 23:55 whose post comes back taken only after its day's window: not counted, the row kept, and the next round
     * seals it again for today; the owner finds the 8 */
    const m5 = await T4.W.sendToken(8, { unit: 'sat', sigAll: true, lockTo: gk4.P, lockUntil: D4, refundTo: gk4.R });
    const tok5 = typeof m5 === 'string' ? m5 : (m5.token || m5.text || m5.encoded);
    T4.storage.setItem('foxy.flashcard.owed', JSON.stringify([{ id: 'left5', card: card4.key, token: tok5, kind: 'load', qr: 'left5', at: 0, unit: 'sat', sats: 8, amount: 8 }]));
    const lateBy = (Math.floor(Date.now() / 1000) % 86400 + 300) * 1000;
    T4.window.Date.now = () => realNow() - lateBy;
    const answer5 = T4.phone.answer;
    T4.phone.answer = (w, m) => { if (m.action === 'qrNotePost') T4.window.Date.now = realNow; return answer5(w, m); };
    await T4.W.cardQrLeftovers(card4.key, [], { now: true });
    T4.phone.answer = answer5;
    T4.window.Date.now = realNow;
    const kept5 = JSON.parse(T4.storage.getItem('foxy.flashcard.owed') || '[]').map((x) => ({ id: x.id, took: (x.mb || []).map((n) => n.took) }));
    await T4.W.cardQrLeftovers(card4.key, [], { now: true });
    const left5 = JSON.parse(T4.storage.getItem('foxy.flashcard.owed') || '[]').length;
    await look4();
    const got5 = owed4();
    ok(kept5.length === 1 && kept5[0].took.every((t) => t === 0) && left5 === 0 && got5.filter((a) => a === 8).length === 1,
      'S25 a note taken only after its day is not counted: the row kept, sealed again for today, and the owner finds its 8 once', JSON.stringify({ kept5, left5, got5 }));
  }
  console.log(failed ? failed + ' check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
