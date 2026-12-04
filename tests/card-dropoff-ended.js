'use strict';
/* card-dropoff-ended.js — the red team's findings of 2026-11-27 on card delivery and Drop Off IDs, held fixed. Its three drivers
 * (deleted-code, reset-inflight, sweep) are cases 1, 4 and 6.
 *
 *     node tests/card-dropoff-ended.js
 *
 * Phones at one mint: the card's owner (H), a person given a Drop Off ID (S) and a reader (R). The relays are a list that hands every
 * body at a key looked for over (as tests/card-delivery.js), and can lose what a phone posts (`net.drop`) or fail a phone's looks
 * (`net.down`). Books: what the sender and the owner hold together never changes (the mint charges nothing here).
 *   1  (H1) a Drop Off ID deleted while its "ended" is lost: the person's drop-off five days on is filed (kept off the card), the person's
 *      Foxy is told it is safe and stops posting it, and it comes back to the owner once after its date;
 *   2  (H1) a batch more than three days old is not sent from while no look for a newer one answers ("ask them to share it again");
 *   3  (H1) a card reset with its "ended" lost: a drop-off three days on is filed and comes back to the owner;
 *   4  (reset-inflight) a drop-off in flight as the card is reset is filed, and comes back to the owner;
 *   5  (H1) a drop-off the owner's phone never says it holds is posted no more a year past its date, and kept;
 *   6  (L1, sweep) money a reader put on the card, its pickup proof heard: not swept back while the card is unread, on the card at the owner's
 *      next read, the books and MY CARDS agree;
 *   7  (M1) a card found to be another phone's ends its Drop Off IDs; one with a live Drop Off ID is not taken off MY CARDS; a card not read
 *      for four weeks has its codes looked into but not renewed, until it is read;
 *   7b (N1, sign-glitch) one failed owner signature in a read takes the card for nobody else's and ends nothing;
 *   8  (L2) the owner's post of a drop-off to box 0 carries a flag and no tag, and a reader still takes it for a drop-off;
 *   9  (L3) a drop-off made without the mint's proof is posted, filed kept by the owner, and comes back to the owner after its date; one
 *      the mint never signed is taken for no money after eight take-backs the mint refused, and asked about no more.
 */
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS } = require('./flashcard-kit');
// (on as Foxy ships since 2026-11-27; said here all the same, 08j-card-delivery.js `CARD_DELIVERY`)
cardDeliveryOn();
const { nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const DAY = 86400;
const WEEK = 604800;
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const THIRD = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const J = (t) => { try { return JSON.parse(t); } catch (e) { return {}; } };
const settle = async (n) => { for (let i = 0; i < (n || 50); i++) await new Promise((r) => setTimeout(r, 0)); };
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

// ---- the relays ----------------------------------------------------------------------------------------------------------------------
const relay = [];
const net = { drop: null, down: {}, failSign: {} };
const withRelays = (words, name) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.posted = [];
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') {
      const e = { to: nprofileKey(m.target), body: m.body };
      phone.posted.push(e);
      // (taken by the relay and lost)
      if (!(net.drop && net.drop(name, J(m.body)))) relay.push(e);
      return Promise.resolve(['3', null]);
    }
    // (the phone's owner signature failing once: a keychain busy, a timeout)
    if (m.action === 'cardOwnerSign' && net.failSign[name] > 0) { net.failSign[name] -= 1; return Promise.resolve([null, 'The keychain could not be read just now']); }
    if (m.action === 'cardMailLook') {
      if (net.down[name]) return Promise.resolve([null, 'no relay answered']);
      const wanted = {};
      (m.asks || []).forEach((a) => (a.secrets || []).forEach((s) => { wanted[xOf(w, s)] = true; }));
      relay.filter((e) => wanted[e.to]).forEach((e) => w.FoxyWallet._cardMail(e.body));
      return Promise.resolve([String(m.relays || 1), null]);
    }
    return answer(w, m);
  };
  return phone;
};
const at = (ctx, secs) => {
  ctx.window.Date.now = () => secs * 1000;
  ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(secs - 600, CHEAP), at: secs * 1000, height: 800000 + (secs % 1000) }));
};
const sentOf = (ctx) => J(ctx.storage.getItem('foxy.dropsent') || '[]');
const grantsOf = (ctx) => J(ctx.storage.getItem('foxy.card.dropoff') || '[]');
const ended = (who) => (n, j) => n === who && j.type === 'foxy-dropoff-batch' && j.state === 'ended';

// a card set up and read on H, with a Drop Off ID shared to S; both clocks at `t`
async function pair(t, opts) {
  const o = opts || {};
  relay.length = 0;
  net.drop = null; net.down = {}; net.failSign = {};
  const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS, 'H') }, 20000);
  const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS, 'S') }, o.sFunds === undefined ? 20000 : o.sFunds);
  [H, S].forEach((c) => { at(c, t); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });
  H.W._cashuIdCopyMs = 1;
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true, anyCard: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  const shared = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
  await settle();
  const tag = S.W.dropIdKeep(shared.code, 'Maya').tag;
  return { H, S, card, tag };
}
const books = async (H, S) => (await H.W.balanceSats()) + (await S.W.balanceSats());
// the owner's connect, as far as the money goes: posts and copies (`cdPostAll`), its look (and the word to each person), the take-back
const ownerRound = async (H) => { await H.W.cardDropPost(); await H.W.cardDropOwnerLook(); return H.W.cardDropTakeBack(); };

(async () => {
  const t0 = Math.floor(Date.now() / 1000);

  /* ---- 1 (H1, deleted-code): a Drop Off ID deleted while its "ended" is lost ------------------------------------------------------- */
  {
    const { H, S, tag } = await pair(t0);
    net.drop = ended('H');
    await H.W.dropOffDelete(H.W.cardsMine()[0].key, H.W.dropOffList(H.W.cardsMine()[0].key)[0].id);
    net.drop = null;
    const b0 = await books(H, S);
    at(S, t0 + 5 * DAY); at(H, t0 + 5 * DAY);
    const st = await S.W.dropIdRefresh(tag);
    let sent = null;
    try { sent = await S.W.dropIdSend(tag, 500); } catch (e) { sent = e.card; }
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    const rows = H.W.cardDropRows().filter((r) => r.incoming);
    ok(st === 'active' && sent && sent.sent === true, '1  the person, never told of the delete, sends 500', JSON.stringify({ st, sent }));
    ok(rows.length === 1 && rows[0].state === 'kept' && rows[0].amount === 500, '1  the owner files it, kept off the card', JSON.stringify(rows.map((r) => [r.state, r.why, r.amount])));
    const sum = H.W.cardDropSummary(H.W.cardsMine()[0].key);
    ok(sum.waiting.sat === 0, '1  and it is not shown as waiting for the card', JSON.stringify(sum.waiting));
    // its copy made, a later look tells the person's Foxy it is safe: after its pickup closed, at the weekly post again
    at(H, t0 + 5 * DAY + 5);
    await H.W.cardDropPost();
    const t2 = t0 + 30 * DAY;
    at(S, t2); at(H, t2 + 60);
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    // (its next weekly round looks for the owner's word first)
    at(S, t2 + 8 * DAY);
    await S.W.dropSentPost();
    const srow = sentOf(S).filter((r) => r.amount === 500)[0];
    ok(srow && srow.state === 'got', '1  the person’s Foxy hears the owner holds it safe and stops posting it', JSON.stringify(srow && srow.state));
    const posts0 = S.phone.posted.length;
    at(S, t2 + 15 * DAY);
    await S.W.dropSentPost();
    ok(S.phone.posted.length === posts0, '1  and posts it no more', String(S.phone.posted.length - posts0));
    // long after its date: back to the owner, once
    at(H, t0 + 40 * DAY);
    const got = await ownerRound(H);
    const again = await H.W.cardDropTakeBack();
    const b1 = await books(H, S);
    ok(got.sat === 500 && again.sat === 0 && b1 === b0, '1  it comes back to the owner once; the books are off by 0',
       JSON.stringify({ got: got.sat, again: again.sat, off: b1 - b0 }));
  }

  /* ---- 2 (H1): a batch some days old is not sent from where no look answers ------------------------------------------------------- */
  {
    const { H, S, tag } = await pair(t0);
    const b0 = await books(H, S);
    at(S, t0 + 4 * DAY);
    net.down.S = true;
    await S.W.dropIdRefresh(tag).then(null, () => null);
    let why = '', words = '';
    try { await S.W.dropIdSend(tag, 300); } catch (e) { why = e.card; words = e.message; }
    net.down.S = false;
    ok(why === 'not-checked' && /share it again/.test(words) && /Nothing was sent/.test(words) && sentOf(S).length === 0 && (await books(H, S)) === b0,
       '2  four days on, no look answering: refused in plain words, nothing made', JSON.stringify({ why, words }));
    let sent = null;
    try { sent = await S.W.dropIdSend(tag, 300); } catch (e) { sent = e.card; }
    ok(sent && sent.sent === true, '2  with the look answering (asked by the send itself), it is sent', JSON.stringify(sent));
    at(S, t0 + 1 * DAY);
  }

  /* ---- 3 (H1): a card reset with its "ended" lost; a drop-off three days on ------------------------------------------------------- */
  {
    const { H, S, card, tag } = await pair(t0);
    const oldKey = card.key;
    net.drop = ended('H');
    card.tap();
    const link = { send: (a) => card.send(a), one: {} };
    await H.W.cardLook(link, { mine: true });
    const reset = await H.W.cardReset(link, { pin: '1234', only: card.key });
    await settle();
    net.drop = null;
    const b0 = await books(H, S);
    at(S, t0 + 3 * DAY); at(H, t0 + 3 * DAY);
    const st = await S.W.dropIdRefresh(tag);
    let sent = null;
    try { sent = await S.W.dropIdSend(tag, 400); } catch (e) { sent = e.card; }
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    const rows = H.W.cardDropRows().filter((r) => r.incoming && r.card === oldKey);
    ok(reset && reset.reset === true && st === 'active' && sent && sent.sent === true && rows.length === 1 && rows[0].state === 'kept',
       '3  after a reset whose "ended" was lost, the drop-off three days on is filed, kept off the card', JSON.stringify({ st, rows: rows.map((r) => [r.state, r.why]) }));
    at(H, t0 + 40 * DAY);
    const got = await ownerRound(H);
    ok(got.sat === 400 && (await books(H, S)) === b0, '3  and comes back to the owner; the books are off by 0', JSON.stringify({ got: got.sat, off: (await books(H, S)) - b0 }));
  }

  /* ---- 4 (reset-inflight): a drop-off in flight as the card is reset ------------------------------------------------------------- */
  {
    const { H, S, card, tag } = await pair(t0);
    const b0 = await books(H, S);
    await S.W.dropIdSend(tag, 500);
    await S.W.dropSentPost();
    card.tap();
    const link = { send: (a) => card.send(a), one: {} };
    await H.W.cardLook(link, { mine: true });
    await H.W.cardReset(link, { pin: '1234', only: card.key });
    await settle();
    await H.W.cardDropOwnerLook();
    const filed = H.W.cardDropRows().filter((r) => r.incoming);
    ok(filed.length === 1 && filed[0].state === 'kept', '4  the in-flight drop-off is filed by the owner after the reset, kept off the card', JSON.stringify(filed.map((r) => [r.state, r.why])));
    at(H, t0 + 40 * DAY); at(S, t0 + 40 * DAY);
    const got = await ownerRound(H);
    await S.W.dropSentPost();
    ok(got.sat === 500 && (await books(H, S)) === b0, '4  and comes back to the owner; the books are off by 0', JSON.stringify({ got: got.sat, off: (await books(H, S)) - b0 }));
  }

  /* ---- 5 (H1): nothing is posted for good ------------------------------------------------------------------------------------------ */
  {
    const { S, tag } = await pair(t0);
    await S.W.dropIdSend(tag, 200);
    // (the owner's phone never looks again)
    for (let w = 0; w <= 53; w += 4) { at(S, t0 + w * WEEK + 3600); await S.W.dropSentPost(); }
    at(S, t0 + 54 * WEEK);
    await S.W.dropSentPost();
    const n0 = S.phone.posted.length;
    at(S, t0 + 55 * WEEK);
    await S.W.dropSentPost();
    at(S, t0 + 56 * WEEK);
    await S.W.dropSentPost();
    const row = sentOf(S)[0];
    ok(row && row.state === 'unheard' && typeof row.token === 'string' && S.phone.posted.length === n0,
       '5  a year past its date, never answered for: posted no more, its token kept', JSON.stringify({ state: row && row.state, posts: S.phone.posted.length - n0 }));
  }

  /* ---- 6 (L1, sweep): money a reader put on the card ------------------------------------------------------------------------------- */
  {
    const { H, card } = await pair(t0);
    const R = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD, phone: withRelays(THIRD, 'R') }, 0);
    at(R, t0); R.window.__foxyTestHooks = true; R.W._cardProofMs = 0;
    const h0 = await H.W.balanceSats();
    const sent = await H.W.cardDropSend(card.key, 500);
    await H.W.cardDropPost();
    card.tap();
    await R.W.cardLook(card);
    await R.W.cardPickupLook(card.key);
    const was = card.balance();
    card.tap();
    await R.W.cardPickup(card, { pin: '1234', card: card.key });
    ok(card.balance() === was + 500, '6  a reader puts the 500 on the card', String(card.balance() - was));
    await settle();
    at(H, t0 + 60);
    await H.W.cardDropOwnerLook();
    const r1 = H.W.cardDropRows().filter((x) => x.id === sent.id)[0];
    ok(r1 && r1.state === 'out' && r1.heardAt > 0, '6  the owner hears the pickup proof', JSON.stringify(r1 && [r1.state, !!r1.heardAt]));
    // a day past its date, the card not read by the owner since
    at(H, t0 + 15 * DAY + 3600);
    const got = await H.W.cardDropTakeBack();
    const sum = H.W.cardDropSummary(card.key);
    const h1 = await H.W.balanceSats();
    ok(got.sat === 0 && h1 === h0 - 500 && sum.due.sat === 0 && sum.picked > 0,
       '6  not swept back while the card is unread: nothing counted twice, and nothing said to be coming back', JSON.stringify({ got: got.sat, owner: h1 - h0, due: sum.due, picked: sum.picked }));
    // the owner's next read: on the card
    card.tap();
    const look = await H.W.cardLook(card, { mine: true });
    H.W.cardSeenNote(look);
    const r2 = H.W.cardDropRows().filter((x) => x.id === sent.id)[0];
    const got2 = await H.W.cardDropTakeBack();
    const seen = H.W.cardSeen(card.key);
    const h2 = await H.W.balanceSats();
    ok(r2 && r2.state === 'oncard' && got2.sat === 0 && seen.sat === look.balance && look.balance >= 500 && h2 === h0 - 500,
       '6  at the owner’s next read it is on the card; the books and MY CARDS agree', JSON.stringify({ state: r2 && r2.state, got2: got2.sat, card: look.balance, seen: seen.sat, owner: h2 - h0 }));
  }

  /* ---- 7 (M1): a card that is another phone's now; a card not read for four weeks ------------------------------------------------- */
  {
    const { H, S, card, tag } = await pair(t0, { sFunds: 0 });
    const key = card.key;
    const mineRow = () => H.W.cardsMine().filter((r) => r.key === key)[0];
    ok(mineRow() && mineRow().removable === false, '7  a card with a live Drop Off ID is not taken off MY CARDS', JSON.stringify(mineRow() && mineRow().removable));
    // four weeks unread: looked into, not renewed
    at(H, t0 + 29 * DAY);
    const n1 = await H.W.dropOffRenew();
    const g1 = grantsOf(H)[0];
    ok(n1 === 0 && g1.state === 'active', '7  a card not read for four weeks: its code is not renewed (and not ended)', JSON.stringify({ n1, state: g1.state }));
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const n2 = await H.W.dropOffRenew();
    ok(n2 === 1, '7  read again, it is renewed at once', String(n2));
    // a read where the card's key is not proved, or one only saying "not mine", ends nothing (N1)
    card.tap();
    const look = await H.W.cardLook(card, { mine: true });
    H.W.cardSeenNote(Object.assign({}, look, { mine: false, proved: false, grantSaid: 'refused' }));
    H.W.cardSeenNote(Object.assign({}, look, { mine: false, grantSaid: undefined }));
    await settle();
    ok(look.proved === true && grantsOf(H)[0].state === 'active', '7  a refusal from a card that did not prove its key, or a "not mine" with no refusal, ends nothing', grantsOf(H)[0].state);
    // and a read where the proved card itself refused this phone's grant ends its codes
    H.W.cardSeenNote(Object.assign({}, look, { mine: false, grantSaid: 'refused' }));
    await settle();
    const g2 = grantsOf(H)[0];
    at(S, t0 + 29 * DAY + 60);
    const st = await S.W.dropIdRefresh(tag);
    ok(g2.state === 'deleted' && st === 'ended' && H.W.dropOffList(key).every((x) => x.state === 'deleted'),
       '7  a read that finds the card another phone’s ends its Drop Off IDs, and the person’s Foxy reads "ended"', JSON.stringify({ state: g2.state, st }));
    /* (build 30, card-money item 5: a card proved to be another phone's, with nothing tied to it and its Drop Off IDs ended, comes off
     * MY CARDS by itself, its row kept and marked; before, it stayed there marked handed over until taken off by hand) */
    const kept7 = H.W.cardsKnown()[key];
    ok(!mineRow() && !!kept7 && kept7.removed > 0 && kept7.hiddenWhy === 'handed', '7  and then it is off MY CARDS, its row kept', JSON.stringify(mineRow() || (kept7 && kept7.hiddenWhy)));
  }

  /* ---- 7b (N1, sign-glitch): one failed owner signature ends nothing ----------------------------------------------------------- */
  {
    const { H, S, card, tag } = await pair(t0);
    net.failSign.H = 1;
    card.tap();
    let look = null;
    try { look = await H.W.cardLook(card, { mine: true }); H.W.cardSeenNote(look); } catch (e) { look = { threw: e.card || e.message }; }
    await settle();
    const list = H.W.dropOffList(card.key);
    const seen = H.W.cardSeen(card.key) || {};
    ok(look && look.mine !== false && look.grantSaid === 'unsigned' && !seen.handed && list.length === 1 && list[0].state === 'active',
       '7b one failed owner signature: the card is not taken for another phone’s, and its Drop Off ID stays', JSON.stringify({ mine: look && look.mine, said: look && look.grantSaid, handed: seen.handed, list: list.map((x) => x.state) }));
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    let sent = null;
    try { sent = await S.W.dropIdSend(tag, 100); } catch (e) { sent = e.card; }
    let own = null;
    try { own = await H.W.cardDropSend(card.key, 100); } catch (e) { own = e.card; }
    ok(sent && sent.sent === true && own && !(typeof own === 'string'), '7b after the next good read the person and the owner can still send', JSON.stringify({ sent, own: typeof own === 'string' ? own : 'sent' }));
  }

  /* ---- 8 (L2): box 0 carries a flag, not the person's tag ------------------------------------------------------------------------- */
  {
    const { H, S, card, tag } = await pair(t0);
    await S.W.dropIdSend(tag, 300);
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    await H.W.cardDropPost();
    const box0 = H.phone.posted.map((p) => J(p.body)).filter((j) => j.type === 'foxy-card-drop' && j.j === 0);
    ok(box0.length >= 1 && box0.every((j) => j.drop === 1 && j.tag === undefined && JSON.stringify(j).indexOf(tag) < 0),
       '8  the owner’s post of a drop-off to box 0 says it is one, and nothing of whom it came from', JSON.stringify(box0.map((j) => [j.drop, j.tag])));
    const R = await funded({ feePpk: 0, sharedMint: H.mint, words: THIRD, phone: withRelays(THIRD, 'R') }, 0);
    at(R, t0); R.window.__foxyTestHooks = true; R.W._cardProofMs = 0;
    card.tap();
    await R.W.cardLook(card);
    const f = await R.W.cardPickupLook(card.key);
    ok(f.amount === 300, '8  a reader still finds it, as a drop-off', JSON.stringify({ amount: f.amount }));
  }

  /* ---- 9 (L3): a drop-off made without the mint's proof --------------------------------------------------------------------------- */
  {
    const { H, S, card, tag } = await pair(t0);
    const b0 = await books(H, S);
    const FW = S.window.FoxyWallet;
    const real = FW.sendToken;
    const CT = S.window.CashuTS;
    FW.sendToken = (n, o) => real.call(FW, n, o).then((made) => {
      const d = FW.tokenInfo(made.token);
      const proofs = d.proofs.map((p) => { const q = Object.assign({}, p); delete q.dleq; return q; });
      return Object.assign({}, made, { token: CT.getEncodedToken({ mint: d.mint, unit: d.unit, proofs }) });
    });
    let why = '', words = '';
    try { await S.W.dropIdSend(tag, 256); } catch (e) { why = e.card; words = e.message; }
    FW.sendToken = real;
    await settle();
    await S.W.dropSentPost();
    const posted = S.phone.posted.filter((p) => J(p.body).type === 'foxy-card-drop' && J(p.body).misfit === 1).length;
    await H.W.cardDropOwnerLook();
    const rows = H.W.cardDropRows().filter((r) => r.incoming && r.card === card.key);
    ok(why === 'misfit-kept' && /was made/.test(words) && !/Nothing was sent/.test(words) && posted >= 1,
       '9  made without the mint’s proof: the sender is told it was made, and it is posted all the same', JSON.stringify({ why, posted, words }));
    ok(rows.length === 1 && rows[0].state === 'kept' && rows[0].noProof === true && H.W.cardDropSummary(card.key).waiting.sat === 0,
       '9  the owner files it kept off the card, and shows it as no money', JSON.stringify(rows.map((r) => [r.state, r.why, r.noProof])));
    at(H, t0 + 40 * DAY);
    const got = await ownerRound(H);
    ok(got.sat === 256 && (await books(H, S)) === b0, '9  after its date the mint takes it back for the owner; the books are off by 0', JSON.stringify({ got: got.sat, off: (await books(H, S)) - b0 }));
  }

  /* ---- 9b (L3): pieces without the mint's proof that the mint never signed: the take-back stops asking ------------------------------ */
  {
    const { H, S, card, tag } = await pair(t0);
    const FW = S.window.FoxyWallet;
    const real = FW.sendToken;
    const CT = S.window.CashuTS;
    // (each piece's C swapped for another point: no money, which only the mint can tell)
    FW.sendToken = (n, o) => real.call(FW, n, o).then((made) => {
      const d = FW.tokenInfo(made.token);
      const proofs = d.proofs.map((p) => { const q = Object.assign({}, p, { C: G }); delete q.dleq; return q; });
      return Object.assign({}, made, { token: CT.getEncodedToken({ mint: d.mint, unit: d.unit, proofs }) });
    });
    try { await S.W.dropIdSend(tag, 128); } catch (e) { /* misfit-kept */ }
    FW.sendToken = real;
    await settle();
    await S.W.dropSentPost();
    await H.W.cardDropOwnerLook();
    const rows0 = H.W.cardDropRows().filter((r) => r.incoming && r.card === card.key);
    const states = [];
    for (let k = 0; k < 10; k++) {
      at(H, t0 + 40 * DAY + k * DAY);
      const got = await H.W.cardDropTakeBack();
      const r = H.W.cardDropRows().filter((x) => x.incoming && x.card === card.key)[0];
      states.push((r && r.state) + ':' + got.sat);
    }
    const last = H.W.cardDropRows().filter((x) => x.incoming && x.card === card.key)[0];
    ok(rows0.length === 1 && rows0[0].noProof === true && last && last.state === 'refused' && last.backTries === 8,
       '9b pieces the mint never signed are filed kept, and after eight take-backs the mint refused they are no money, asked about no more', states.join(' '));
  }

  console.log(failed ? '\n' + failed + ' card-dropoff-ended check(s) failed' : '\nall card-dropoff-ended checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
