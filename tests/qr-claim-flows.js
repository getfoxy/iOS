'use strict';
/* qr-claim-flows.js — money sent to a Cashu Card 3.3's printed code, picked up by the phone (card33-qr SPEC.md section 6,
 * KEEPER-DECISIONS.md, FIXES-FINAL.md; the wallet's 08m-qr-claim.js and 08n-qr-taps.js) against the card model's 3.3 stand-in
 * (tests/flashcard-card.js, `version: '3.3'`) and the test's mint, with a payer that does what the mint's page does (tests/qr-kit.js).
 *
 *     node tests/qr-claim-flows.js
 *
 * Held here:
 *   A. the card's own phone: v read once at a PIN tap (sealed to its refund key, held to V) and kept in the keychain; a look finds the
 *      deposit, checks it at the mint and tells the app (verified, with its amount); the PIN tap claims it (BEGIN, inputs, outputs, SIGN,
 *      the signature held to K_p), the claim is kept before the swap, the swap goes after the tap and the mint takes the card's SIG_ALL;
 *      a tap with no PIN puts the pieces on; nothing is offered again; the mint was never asked while a card was held;
 *   B. a till without v: the 14 days' and the three late boxes, one box an ask; notes under 20 bits of work never queued; the next E's
 *      opened under the PIN (QR_KEYS P1 = 2, one key agreement each); checked after the tap; claimed at the next PIN tap and swapped at
 *      once; loaded;
 *   C. the caps: at most 16 inputs a claim tap (the rest at the next); at most 16 outputs (the keeper, 2026-12-03), each at most the day's limit;
 *   D. refusals: another card, no PIN, money locked to another card, the mint refusing the swap (restored, nothing signed, dropped in a held
 *      tap, a give-away refused 6A8D while dropped, forgotten only after a check at least 10 minutes after the drop);
 *   E. the swap's clock (F-M2): past 3 minutes, another boot, or a claim read back by another reader: never sent, restored only;
 *   F. tears: the card gone before SIGN (nothing owed, the next tap claims), SIGN's answer lost (no swap; the claim read back and handed
 *      to restore, dropped, and the money claimed again), a load torn (finished at the next tap);
 *   G. the dates: late money (L + 14 days past) claimed; the payer's window (the last 2 days before L, and L to L + 14 days) neither shown
 *      nor claimed; pending (2 to 10 days left) said as "may be waiting" and still claimed;
 *   H. set-up, then MONEY FOUND (KEEPER-DECISIONS 7): money sent to a new card's printed code before its set-up is told to the app at once;
 *   I. units: a currency the card has never held is refused without the holder's yes (`qr-unit`) and taken with it;
 *   J. the give-away: a deposit on its way is said (`cardQrOnWay`); a reset wipes v;
 *   K. the mailbox: the first look asks the last 31 days, the latest 16 first; a flooded day is paged down past the flood; an overfull
 *      second is marked "a delivery may be hidden"; an event dated more than 15 minutes ahead is ignored;
 *   P. the till's pickup in three taps (the keeper, 2026-12-03), each with the PIN: "Tap to search" (the keys and counts, nothing else),
 *      the look with no card held (the count of payments, no amount), "Tap to sign" (opened, checked offline, signed: no mint asked
 *      before the card signs, none while it is held), the swap with no card held, "Tap to load" (the fast load, CLAIM_READ P1 = 04 and
 *      LOAD_CHANGE P2 = 12); exactly three taps, each tap's held time said; a holder who leaves before "Tap to load" (the pieces owed,
 *      loaded at the next PIN tap); a swap refused for a spent piece, a swap whose answer is lost, a swap that times out: where the money
 *      and the card's ring end up in each. */
const { funded, newCard, CHEAP, mineHeader, MINT, OTHER_WORDS, binaryLoad } = require('./flashcard-kit');
const { kit, qrPhone, relays, DAY } = require('./qr-kit');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (good) { passed += 1; console.log('ok    ' + name); } else { failed += 1; console.log('FAIL  ' + name + (detail !== undefined ? '  (' + detail + ')' : '')); }
};
const today = () => Math.floor(Date.now() / 1000 / DAY);
const sent = (card, ins) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins);
const info5 = async (card) => { card.tap(); await card.send('00a404000bf04341534855434152440100'); await card.send('b04000000431323334'); const r = await card.send('b001050000'); const h = r.slice(0, -4); return { owed: parseInt(h.substr(118, 2), 16), ring: parseInt(h.substr(120, 2), 16), dropped: parseInt(h.substr(122, 2), 16) }; };

async function phoneWithCard(o) {
  const opts = o || {};
  const rel = opts.relays || relays(2);
  const H = await funded({ feePpk: opts.feePpk || 0, units: opts.units, phone: qrPhone(opts.words, rel), words: opts.words, spare: !!opts.spare }, 20000);
  H.mintUrl = MINT;
  H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
  H.W._cardProofMs = 0; H.W._qrNoGaps = true;
  H.told = [];
  H.W._onCardQrWaiting = (v) => H.told.push(v);
  return H;
}
async function setUpCard(H, o) {
  const card = newCard(H, undefined, Object.assign({ floorBits: CHEAP, version: '3.3' }, (o && o.card) || {}));
  await H.W.cardSetUp(card, { pin: '1234', recoverable: !(o && o.likeCash) });
  card.tap();
  await H.W.cardLook(card, { mine: true });
  return card;
}
const tap = async (H, card, o) => { card.tap(); return H.W.cardQrTap(card, Object.assign({ pin: '1234', only: card.key }, o || {})); };
const load = async (H, card) => { card.tap(); return H.W.cardQrLoad(card, { only: card.key }); };
const settle = (H) => H.W._qr().settle();
const why = (p) => p.then(() => 'went through', (e) => (e && e.card) || (e && e.message) || String(e));

(async () => {
  /* ---- A: the card's own phone -------------------------------------------------------------------------------------------- */
  {
    const H = await phoneWithCard();
    const card = await setUpCard(H);
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [256, 32, 8, 4]);
    H.phone.qrRelays.events.push(...dep.events);
    const r1 = await tap(H, card);
    ok(r1.viewer === true && H.phone.viewKeys.has(card.key), 'A1  v read at the owner’s PIN tap and kept in the keychain');
    ok(sent(card, '1f').some((a) => a.slice(4, 6) === '01'), 'A2  QR_KEYS P1 = 1 asked for it (sealed to the refund key)');
    ok(!JSON.stringify(H.storage).includes(H.phone.viewKeys.get(card.key).v), 'A3  v is not in the page’s store');
    const w = await H.W.cardQrLook(card.key, { mint: MINT });
    ok(w.verified.sat === 300 && !w.may, 'A4  the look finds the deposit, checked: 300 verified', JSON.stringify(w));
    ok(H.told.some((t) => t.card === card.key && t.verified.sat === 300), 'A5  the app is told (MONEY FOUND with its amount)');
    ok(H.phone.qrRelays.asks.every((a) => typeof a.box === 'string' && /^[0-9a-f]{64}$/.test(a.box)), 'A6  every ask names one box');
    const askedBefore = H.circuits.length;
    const r2 = await tap(H, card);
    ok(r2.claimed && r2.claimed.amount === 300, 'A7  the PIN tap claims it', JSON.stringify(r2));
    ok(sent(card, '28').length === 1 && sent(card, '29').length === 4 && sent(card, '2b').length === 1, 'A8  BEGIN, four inputs, SIGN');
    const kept = H.W._qr().row(card.key).claims[0];
    ok(kept && kept.sig && kept.signWall > 0 && kept.signMono > 0 && kept.boot && kept.inputs.length === 4, 'A9  the claim is kept with SIGN’s two times and the inputs’ Ys');
    ok(H.heldMint.length === 0, 'A10 no mint request while the card was held', H.heldMint.join(','));
    await settle(H);
    const swaps = H.circuits.slice(askedBefore).filter((c) => c.path === '/v1/swap');
    ok(swaps.length === 1, 'A11 the swap went once, after the tap');
    ok(H.W._qr().row(card.key).claims[0].state === 'swapped', 'A12 the mint took the card’s SIG_ALL signature');
    const before = card.balance();
    const l = await load(H, card);
    ok(l.loaded === 4 && card.balance() - before === 300, 'A13 a tap with no PIN puts the 300 on', before + ' -> ' + card.balance());
    ok(sent(card, '27').filter((a) => parseInt(a.slice(4, 6), 16) >= 16).length >= 4, 'A14 LOAD_CHANGE P1 = 10 + i (candidate 4: after the sixteen change openings)');
    const after = H.W.cardQrWaiting(card.key);
    ok(!after.any, 'A15 nothing is offered again', JSON.stringify(after));
    ok((await info5(card)).owed === 0, 'A16 the card owes nothing');
    ok(!H.W.cardQrOnWay(card.key), 'A17 nothing on its way');
    // J: a reset wipes v
    await H.W.cardQrGivenAway(card.key);
    ok(!H.phone.viewKeys.has(card.key), 'J1  a give-away from this phone wipes v');
  }

  /* ---- B: a till without v ------------------------------------------------------------------------------------------------ */
  {
    const rel = relays(4);   // the phone's four relays (FoxyBridge+QrBox.swift)
    const H = await phoneWithCard({ relays: rel });
    const card = await setUpCard(H);
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
    T.W._qrNoGaps = true;
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [128, 64]);
    rel.events.push(...dep.events);
    rel.events.push(K.junk(card.qrKeys().V, today(), { bits: 0 }));
    rel.events.push(K.junk(card.qrKeys().V, today(), { bits: 20 }));
    // (the printed code's keys are given to the PIN alone: the holder's first PIN tap at the till reads them, nothing else is due)
    const r0 = await tap(T, card);
    ok(!r0.opened && !r0.claimed && !!T.W._qr().row(card.key).V, 'B0  the first PIN tap at a till reads the printed code’s keys');
    const w0 = await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    const asked = rel.asks.slice(-17);
    ok(new Set(asked.map((a) => a.box)).size === 17 && asked.every((a) => a.untils.length <= 4), 'B1  the till asks 17 boxes, one box an ask (14 days and 29 to 31 back), each at its four relays');
    ok(w0.may && !w0.verified.sat, 'B2  notes seen, nothing known: money may be waiting, no amount');
    const q = T.W._qr().row(card.key).queue;
    ok(q.length === 2, 'B3  the E’s with 20 bits of work queued; the one with none never', String(q.length));
    const r1 = await tap(T, card);
    ok(r1.opened === 2 && !r1.claimed && !r1.viewer, 'B4  the PIN tap opens the queued E’s (QR_KEYS P1 = 2), and claims nothing yet', JSON.stringify(r1));
    ok(sent(card, '1f').filter((a) => a.slice(4, 6) === '02').length === 2, 'B5  one key agreement for each distinct E');
    await settle(T);
    ok(T.W.cardQrWaiting(card.key).verified.sat === 192, 'B6  checked after the tap: 192 verified');
    const r2 = await tap(T, card);
    ok(r2.claimed && r2.claimed.amount === 192, 'B7  the next PIN tap claims it');
    await settle(T);
    const l = await load(T, card);
    ok(l.loaded >= 1 && T.W.cardQrOwed(card.key) === 0, 'B8  loaded at a tap with no PIN');
    ok(T.heldMint.length === 0, 'B9  no mint request while the card was held');
  }

  /* ---- L: a till looks in a card's mailbox only when its holder asks (the keeper, 2026-12-03) ------------------------------------ */
  {
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const card = await setUpCard(H);
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [16]);
    rel.events.push(...dep.events);
    await tap(T, card);
    for (let i = 0; i < 3; i++) await settle(T);
    const before = rel.asks.length;
    card.tap();
    await T.W.cardLook(card);
    for (let i = 0; i < 3; i++) await settle(T);
    ok(rel.asks.length === before, 'L1 a till that reads a card asks no box of its mailbox on its own', String(rel.asks.length - before));
    const w = await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    ok(rel.asks.length - before === 17 && w.may, 'L2 when the holder asks (PICKUP MONEY), it looks: 17 boxes');
  }

  /* ---- M: a payment never reads the printed code's keys or the pickup's counts (the keeper, 2026-12-03) -------------------------- */
  {
    const H = await phoneWithCard();
    const card = await setUpCard(H);
    ok((await (async () => { card.tap(); await card.send('00a404000bf04341534855434152440100'); return card.send('b01f000041'); })()) === '6982', 'M1 the card: QR_KEYS P1 = 0 with no PIN given in the tap is 6982');
    await binaryLoad(H, card, 2000, { pin: '1234' });
    card.sent.length = 0;
    card.tap();
    const paid = await H.W.cardPay(card, { sats: 100 }).then((r) => r, (e) => ({ no: e && (e.card || e.message) }));
    const qrAsks = card.sent.filter((a) => a.slice(0, 4) === 'b01f' || a.slice(0, 6) === 'b00105');
    ok(qrAsks.length === 0, 'M2 a payment tap with no PIN sends neither QR_KEYS nor GET_INFO P1 = 5', JSON.stringify({ qrAsks, paid: paid && (paid.no || 'paid') }));
    card.sent.length = 0;
    card.tap();
    await H.W.cardLook(card);
    ok(!card.sent.some((a) => a.slice(0, 4) === 'b01f' || a.slice(0, 6) === 'b00105'), 'M3 nor does a read with no PIN');
  }

  /* ---- N: a convert (5.4): a Lightning deposit whose page never minted, made the card's at a PIN tap and claimed (review M1) ------- */
  {
    const H = await phoneWithCard();
    const card = await setUpCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const qd = await K.quoteDeposit(H, card.qrKeys(), 96);
    H.phone.qrRelays.events.push(...qd.events);
    const w = await H.W.cardQrLook(card.key, { mint: MINT });
    ok(w.may && !w.verified.sat, 'N1 a paid quote waits: "money may be waiting", no amount', JSON.stringify(w));
    const r = await tap(H, card);
    ok(r.converted === 1 && sent(card, '28').some((a) => a.slice(4, 6) === '02' && a.slice(-2) === '42'), 'N2 the convert asks 66 bytes (Le 42), and the card gives R_pay after x(K_q)', JSON.stringify(r));
    await settle(H); await settle(H);
    const w2 = H.W.cardQrWaiting(card.key);
    ok(w2.verified.sat === 96, 'N3 minted with the card’s NUT-20 v1 signature, the pieces filed as a deposit', JSON.stringify(w2));
    const before = card.balance();
    const r2 = await tap(H, card);
    await settle(H);
    await load(H, card);
    ok(r2.claimed && r2.claimed.amount === 96 && card.balance() - before === 96, 'N4 and claimed in the same visit: 96 on the card', (card.balance() - before) + '');
  }

  /* ---- C: the caps ---------------------------------------------------------------------------------------------------------- */
  {
    const H = await phoneWithCard();
    const card = await setUpCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const dep = await K.deposit(H, card.qrKeys(), Array.from({ length: 20 }, () => 2));
    H.phone.qrRelays.events.push(...dep.events);
    await H.W.cardQrLook(card.key, { mint: MINT });
    const r1 = await tap(H, card);
    ok(r1.claimed && sent(card, '29').length === 16, 'C1  at most 16 inputs a claim tap', String(sent(card, '29').length));
    await settle(H);
    await load(H, card);
    card.sent.length = 0;
    const r2 = await tap(H, card);
    ok(r2.claimed && sent(card, '29').length === 4 && r2.claimed.amount === 8, 'C2  the other 4 at the next claim');
    const Q = H.W._qr();
    const plan = Q.plan({ info: { empty: 120, loadsLeft: 300 }, record: { limit: 4, unit: 'sat' } },
      { deposits: { x: { E: 'x', L: (today() + 15) * DAY, unit: 'sat', pieces: Array.from({ length: 16 }, (_, j) => ({ Y: 'y' + j, a: 2, state: 'UNSPENT' })) } }, claims: [] });
    ok(plan && plan.outputs.length <= 16 && plan.outputs.every((a) => a <= 4) && plan.inputs.length === 16, 'C3  at most 16 outputs, each at most the day’s limit', JSON.stringify(plan && plan.outputs));
    ok(Q.inputsMost(true) <= 16 && Q.inputsMost(false) === 16, 'C4  16 inputs (14 for a dated claim on a phone as slow as a 14 Pro)');
    // (card 3.3 candidate 4: at most 32 pieces a payment, 6A92)
    card.tap(); await card.send('00a404000bf04341534855434152440100');
    const p33 = Buffer.from(Array.from({ length: 33 }, (_, i) => i)).toString('hex');
    ok((await card.send('b0220200' + '21' + p33 + '45')).slice(-4) === '6a92', 'C5  the card: a payment of 33 pieces is 6A92');
  }

  /* ---- D, E, F: refusals, the swap's clock, tears (a card with no owner: its holder's PIN in a held tap drops and forgets) ------- */
  const holderCard = async () => {
    const H = await phoneWithCard();
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    await H.W.cardSetUpFor(card, { pin: '1234' });
    card.tap();
    await H.W.cardLook(card);
    const K = kit(H.window);
    await tap(H, card);
    const real = H.window.Date.now.bind(H.window.Date);
    // the 10-minute check made later by this phone's clock, then the PIN tap that forgets
    const later = async () => { H.window.Date.now = () => real() + 11 * 60000; await H.W.cardQrForgetCheck(card.key); const x = await tap(H, card); await settle(H); H.window.Date.now = real; return x; };
    // a deposit posted, seen by this phone (a till: no v on a card with no refund key), opened under the PIN and checked
    const ready = async (amounts, o) => {
      const d = await K.deposit(H, card.qrKeys(), amounts, o);
      H.phone.qrRelays.events.push(...d.events);
      H.W._qr().edit(card.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
      await H.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      const t = await tap(H, card);
      await settle(H);
      return { d, t };
    };
    return { H, card, K, ready, later };
  };
  {
    const { H, card, K, ready, later } = await holderCard();
    const other = await setUpCard(H);
    ok(await why(H.W.cardQrTap(card, { pin: '1234', only: other.key })) === 'wrong-card', 'D1  another card: refused, nothing sent');
    card.tap();
    ok(await why(H.W.cardQrTap(card, { only: card.key })) === 'pin-needed', 'D2  no PIN: refused');
    // money locked to another card's W, posted to this card's box: never filed
    const j = await ready([64], { lockTo: other.qrKeys().W });
    ok(j.t.opened === 1 && !H.W.cardQrWaiting(card.key).verified.sat, 'D3  money locked to another card is opened and never shown', JSON.stringify(H.W.cardQrWaiting(card.key)));
    // the mint refuses the swap: restored, nothing signed, dropped in a held tap, forgotten after the 10-minute check
    await ready([32]);
    H.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? '400\n{"detail":"Token already spent.","code":11001}' : null);
    const r = await tap(H, card);
    ok(r.claimed && r.claimed.amount === 32, 'D4  claimed', JSON.stringify(r));
    await settle(H);
    H.fate = null;
    ok(H.W._qr().row(card.key).claims.filter((c) => c.state === 'refused').length === 1, 'D5  a refused swap is restored, nothing signed: refused');
    const rd = await tap(H, card);
    ok(rd.dropped === 1 && sent(card, '51').some((a) => a.slice(4, 6) === '02'), 'D6  dropped at the next PIN tap (RESET_CARD P1 = 02, a held tap)', JSON.stringify(rd));
    ok((await info5(card)).dropped === 1, 'D7  the card says one dropped');
    ok((await card.send('b05100ad00')).slice(-4) === '6a8d', 'D8  a give-away is refused while a claim is dropped (6A8D)');
    ok(H.W.cardQrBusy(card.key), 'D9  the phone knows a pickup is not settled (the app says: try again in a few minutes)');
    await H.W.cardQrForgetCheck(card.key);
    let rf = await tap(H, card);
    ok(rf.forgotten === 0, 'D10 not forgotten before 10 minutes by the phone’s clock');
    rf = await later();
    ok(rf.forgotten === 1 && (await info5(card)).dropped === 0, 'D11 forgotten after the check made 10 minutes after the drop', JSON.stringify(rf));
    ok(rf.claimed && rf.claimed.amount === 32 && H.W._qr().row(card.key).claims.map((c) => c.state).join() === 'forgotten,swapped',
      'D12 the money the mint never took is claimed again from its note, as a new claim', JSON.stringify(H.W._qr().row(card.key).claims.map((c) => [c.state, c.sender, c.outs.length, c.inputs.length, c.cid.slice(0, 6)])) + ' ' + JSON.stringify(rf));
  }
  {
    // E: the swap's clock
    const { H, card, ready, later } = await holderCard();
    const Q = H.W._qr();
    await ready([16]);
    const swapsBefore = H.circuits.filter((c) => c.path === '/v1/swap').length;
    H.W._qrNoGaps = false;
    const r5 = await tap(H, card);
    ok(r5.claimed, 'E1  claimed');
    Q.edit(card.key, (row) => { row.claims.forEach((c) => { if (c.cid === r5.cid) c.signWall -= 4 * 60000; }); });
    H.W._qrNoGaps = true;
    await settle(H);
    ok(H.circuits.filter((c) => c.path === '/v1/swap').length === swapsBefore, 'E2  past 3 minutes: never sent');
    ok(H.circuits.some((c) => c.path === '/v1/restore'), 'E3  restored instead');
    ok(Q.maySend({ sender: true, boot: 'another', signWall: Date.now(), signMono: 1 }, 300000) === false, 'E4  another boot: never sent');
    ok(Q.maySend({ sender: false, boot: Q.boot, signWall: Date.now(), signMono: 1 }, 300000) === false, 'E5  a claim read back by another reader: never sent');
    ok(Q.maySend({ sender: true, boot: Q.boot, signWall: Date.now(), signMono: 0 }, 300000) === false, 'E6  a missing clock: never sent');
  }
  {
    // F: tears
    const { H, card, ready, later } = await holderCard();
    await ready([8]);
    card.tap();
    card.leaveBefore('2b', 1);
    const t1 = await why(H.W.cardQrTap(card, { pin: '1234', only: card.key }));
    ok(t1 === 'gone' && (await info5(card)).owed === 0, 'F1  the card gone before SIGN: nothing owed', t1);
    const swapsNow = H.circuits.filter((c) => c.path === '/v1/swap').length;
    card.tap();
    card.loseAnswerOf('2b', 1);
    const t2 = await why(H.W.cardQrTap(card, { pin: '1234', only: card.key }));
    await settle(H);
    ok(t2 === 'gone' && (await info5(card)).owed > 0 && H.circuits.filter((c) => c.path === '/v1/swap').length === swapsNow, 'F2  SIGN’s answer lost: owed on the card, no swap sent', t2);
    const t3 = await tap(H, card);
    await settle(H);
    ok(t3.owed && H.W._qr().row(card.key).claims.some((c) => !c.sender && c.state === 'refused'), 'F3  read back with the PIN, restored only, nothing signed', JSON.stringify(H.W._qr().row(card.key).claims.map((c) => [c.sender, c.state, c.outs.length])));
    await tap(H, card);
    const t4 = await later();
    ok(t4.claimed && t4.claimed.amount === 8, 'F4  the money claimed again, as a new claim', JSON.stringify(t4));
    card.tap();
    card.leaveAfter(6);
    const t5 = await why(H.W.cardQrLoad(card, { only: card.key }));
    const owedMid = H.W.cardQrOwed(card.key);
    const t6 = await load(H, card);
    ok(H.W.cardQrOwed(card.key) === 0 && card.balance() >= 8, 'F5  a load torn is finished at the next tap', t5 + ' ' + owedMid + ' ' + JSON.stringify(t6));
  }

  /* ---- G: the dates ---------------------------------------------------------------------------------------------------------- */
  {
    const H = await phoneWithCard();
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    const K = kit(H.window);
    // (each posted on its own day, as a page posts: its box and its created_at are that day's; all before this phone looked)
    const on = (d) => ({ day: today() - d, at: (today() - d) * DAY + 3600 });
    const late = await K.deposit(H, card.qrKeys(), [64], on(30));
    const windowAfter = await K.deposit(H, card.qrKeys(), [128], on(20));
    const windowBefore = await K.deposit(H, card.qrKeys(), [256], on(14));
    const pending = await K.deposit(H, card.qrKeys(), [512], on(8));
    [late, windowAfter, windowBefore, pending].forEach((d) => H.phone.qrRelays.events.push(...d.events));
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardLook(card, { mint: true });
    await tap(H, card);
    await settle(H);
    H.phone.qrRelays.asks.length = 0;
    H.W._qr().edit(card.key, (r) => { r.days = {}; r.firstDone = false; });
    const w = await H.W.cardQrLook(card.key, { mint: MINT, kind: 'first' });
    ok(w.late.sat === 64, 'G1  late money (L + 14 days past) is found', JSON.stringify(w));
    ok(w.pending.sat === 512 && w.verified.sat === 0, 'G2  pending (2 to 10 days left) is said as pending, never verified');
    ok(w.late.sat + w.pending.sat === 576, 'G3  the payer’s window (2 days before L, and L to L + 14 days) is neither shown nor counted');
    const firstAsks = H.phone.qrRelays.asks.filter((a) => a.untils.every((u) => u == null));
    ok(new Set(firstAsks.map((a) => a.box)).size >= 31, 'G4  the first look asks the last 31 days');
    const r1 = await tap(H, card);
    await settle(H);
    await load(H, card);
    const r2 = await tap(H, card);
    await settle(H);
    await load(H, card);
    const r3 = await tap(H, card);
    const amounts = [r1, r2, r3].map((r) => (r.claimed ? r.claimed.amount : 0)).sort((a, b) => a - b);
    ok(amounts.join(',') === '0,64,512', 'G5  late and pending are claimed; the window never', amounts.join(','));
  }

  /* ---- H: set-up, then MONEY FOUND --------------------------------------------------------------------------------------------- */
  {
    const H = await phoneWithCard();
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [64]);
    H.phone.qrRelays.events.push(...dep.events);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    const read = await H.W.cardLook(card, { mine: true });
    ok(H.W.cardQrHas(read), 'H1  a 3.3 card says it has a printed code');
    const w = await H.W.cardQrAfterSetUp(card.key, MINT);
    ok(w.any && H.told.some((t) => t.card === card.key && t.setUp), 'H2  right after set-up the app is told: MONEY FOUND', JSON.stringify(w));
    ok(w.may && !w.verified.sat, 'H3  with no v yet: "Money may be waiting." (no amount)');
    const r = await tap(H, card);
    ok(r.viewer && r.filed === 1, 'H4  ADD NOW: one tap with the new PIN reads v, and the note seen before is opened with it', JSON.stringify(r));
    await settle(H);
    const w2 = H.W.cardQrWaiting(card.key);
    ok(w2.verified.sat === 64, 'H5  then the amount is proved', JSON.stringify(w2));
  }

  /* ---- I: units ---------------------------------------------------------------------------------------------------------------- */
  {
    const H = await phoneWithCard({ units: ['sat', 'usd'] });
    const card = await setUpCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const dep = await K.deposit(H, card.qrKeys(), [64, 32, 4], { unit: 'usd' });
    H.phone.qrRelays.events.push(...dep.events);
    const w = await H.W.cardQrLook(card.key, { mint: MINT });
    ok(w.verified.usd === 100 && w.units.indexOf('usd') >= 0, 'I1  dollars sent to a sat card are verified apart (never added)', JSON.stringify(w));
    ok(await why(tap(H, card)) === 'qr-unit', 'I2  a currency the card never held: refused without the holder’s yes');
    const r = await tap(H, card, { unitOk: true });
    ok(r.claimed && r.claimed.unit === 'usd', 'I3  with the holder’s yes in the tap: claimed', JSON.stringify(r));
  }

  /* ---- K: the mailbox ----------------------------------------------------------------------------------------------------------- */
  {
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const card = await setUpCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const now = Math.floor(Date.now() / 1000);
    const dep = await K.deposit(H, card.qrKeys(), [32], { at: now - 600 });
    rel.events.push(...dep.events);
    for (let i = 0; i < 520; i++) rel.events.push(K.junk(card.qrKeys().V, today(), { bits: 0, at: now - 60 + (i % 50) }));
    rel.events.push(K.junk(card.qrKeys().V, today(), { bits: 0, at: now + 3600 }));
    const w = await H.W.cardQrLook(card.key, { mint: MINT, kind: 'first' });
    ok(w.verified.sat === 32, 'K1  a flooded day is paged down past the flood to the real note', JSON.stringify(w));
    const rel2 = relays(1);
    const H2 = await phoneWithCard({ relays: rel2 });
    const c2 = await setUpCard(H2);
    await tap(H2, c2);
    const t2 = Math.floor(Date.now() / 1000) - 30;
    for (let i = 0; i < 501; i++) rel2.events.push(K.junk(c2.qrKeys().V, today(), { bits: 0, at: t2 }));
    const w2 = await H2.W.cardQrLook(c2.key, { mint: MINT, kind: 'first' });
    ok(w2.hidden && w2.may, 'K2  an overfull second: "a delivery may be hidden"');
    const firstDays = rel.asks.slice(0, 16).map((a) => a.box);
    ok(firstDays.length === 16, 'K3  the first look starts with its latest 16 days');
  }

  /* ---- P: the till's pickup in three taps (the keeper, 2026-12-03) ------------------------------------------------------------ */
  {
    const rel = relays(4);
    const H = await phoneWithCard({ relays: rel });
    const card = await setUpCard(H);
    // (a till that keeps a circuit ready, as the app does: `spare`)
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS, spare: true });
    const K = kit(H.window);
    // (one payment of four pieces: a claim is one payment's, the card holding one claim at a time)
    const dep1 = await K.deposit(H, card.qrKeys(), [128, 64, 16, 8]);
    rel.events.push(...dep1.events);
    let taps = 0;
    const tapOf = (fn) => { taps += 1; card.tap(); card.sent.length = 0; return fn(); };
    const opts = { pin: '1234', only: card.key };
    const held = {};
    // 1. "Tap to search"
    const r1 = await tapOf(() => T.W.cardQrSearch(card, opts));
    held.search = r1.held;
    const s1 = card.sent.map((a) => a.slice(0, 6));
    ok(r1.search && !s1.some((a) => a === 'b01f02' || a.slice(0, 4) === 'b028' || a.slice(0, 4) === 'b02b'), 'P1  "Tap to search": the keys and the counts, no note opened and nothing signed', JSON.stringify(s1));
    ok(s1.includes('b01f00') && s1.includes('b00105'), 'P2  QR_KEYS P1 = 0 and GET_INFO P1 = 5 under the PIN');
    const w = await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    ok(w.notes === 1 && !w.verified.sat && w.may, 'P3  the look with no card held: a payment may be waiting, no amount', JSON.stringify(w));
    // (the circuit to the mint warmed as the screen says money may be waiting, for the swap after "Tap to sign")
    const warmed = await T.W.cardQrWarm(card.key);
    const warmCircuit = T.W._spare();
    const before = T.circuits.length, heldBefore = T.heldMint.length;
    // 2. "Tap to sign"
    const r2 = await tapOf(() => T.W.cardQrAdd(card, opts));
    held.sign = r2.held;
    const heldInSign = T.heldMint.slice(heldBefore);
    ok(r2.claimed && r2.claimed.amount === 216, 'P4  "Tap to sign": the note opened, checked offline, the claim signed (216)', JSON.stringify(r2));
    // (the swap may already have gone, the card let go: it is the only request, and none was made while the card was held)
    ok(T.circuits.slice(before).every((c) => c.path === '/v1/swap') && heldInSign.length === 0, 'P5  nothing asked of the mint before the card signed, nor while it was held', JSON.stringify({ after: T.circuits.slice(before).map((c) => c.path), held: heldInSign }));
    const claim = T.W._qr().row(card.key).claims.find((c) => c.cid === r2.cid);
    ok(claim && claim.outs.length <= 16 && claim.outs.length > 8 - 8, 'P6  up to 16 new pieces, shaped: ' + (claim ? claim.outs.map((o) => o.amount).join(' ') : ''), claim && claim.outs.length);
    await settle(T);
    ok(T.W._qr().row(card.key).claims.find((c) => c.cid === r2.cid).state === 'swapped' && T.circuits.slice(before).filter((c) => c.path === '/v1/swap').length === 1, 'P7  the swap with no card held, once');
    ok(!T.circuits.slice(before).some((c) => c.path === '/v1/checkstate'), 'P8  no separate check at the mint: the swap is the check');
    const swapCircuit = (T.circuits.slice(before).find((c) => c.path === '/v1/swap') || {}).circuit;
    ok(warmed === true && !!warmCircuit && swapCircuit === warmCircuit, 'P8b the swap goes on the circuit kept warm since money was found', JSON.stringify({ warmed, warmCircuit, swapCircuit }));
    // 3. "Tap to load"
    const bal = card.balance();
    const r3 = await tapOf(() => T.W.cardQrLoadFast(card, opts));
    held.load = r3.held;
    const s3 = card.sent;
    ok(r3.fast === claim.outs.length && r3.left === 0 && r3.added.sat === 216 && card.balance() - bal === 216, 'P9  "Tap to load": every piece by the fast load, 216 added', JSON.stringify(r3) + ' ' + (card.balance() - bal));
    // (candidate 5: the fast load of several, LOAD_CHANGE P2 = 12, P1 = FF, two pieces a command)
    const fast3 = s3.filter((a) => a.slice(0, 4) === 'b027' && a.slice(6, 8) === '12');
    ok(s3.some((a) => a.slice(0, 6) === 'b02c04') && fast3.length === Math.ceil(claim.outs.length / 2) && fast3.every((a) => a.slice(4, 6) === 'ff'), 'P10 CLAIM_READ P1 = 04 and LOAD_CHANGE P2 = 12, P1 = FF, two pieces a command', JSON.stringify(fast3.map((a) => a.slice(0, 10))));
    ok(taps === 3, 'P11 exactly three taps after the PIN: search, sign, load', String(taps));
    // (and none in any of the three: the till's spare circuit, opened again after the swap took it, waits for the card to be let go)
    ok(T.heldMint.length === 0, 'P11b no mint request while any of the three taps held the card', JSON.stringify(T.heldMint));
    ok((await info5(card)).owed === 0 && !T.W.cardQrWaiting(card.key).any, 'P12 nothing owed on the card and nothing offered again');
    console.log('      held in the stand-in: search ' + held.search + ' ms, sign ' + held.sign + ' ms (' + claim.inputs.length + ' inputs, ' + claim.outs.length + ' outputs), load ' + held.load + ' ms (' + claim.outs.length + ' pieces)');
    // the holder leaves before "Tap to load": the pieces stay owed, and go on at the next PIN tap
    const dep3 = await K.deposit(H, card.qrKeys(), [64, 32]);
    rel.events.push(...dep3.events);
    T.W._qr().edit(card.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
    await tapOf(() => T.W.cardQrSearch(card, opts));
    await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    const r4 = await tapOf(() => T.W.cardQrAdd(card, opts));
    await settle(T);
    ok(r4.claimed && (await info5(card)).owed > 0, 'P13 left before "Tap to load": the pieces owed on the card', JSON.stringify(r4));
    const bal2 = card.balance();
    await tap(T, card); await settle(T);
    for (let k = 0; k < 3 && (await info5(card)).owed > 0; k++) await load(T, card);
    ok(card.balance() - bal2 === 96 && (await info5(card)).owed === 0, 'P14 and put on at the card’s next PIN tap', String(card.balance() - bal2));
  }
  {
    // P15-P23: the swap after "Tap to sign" refused, its answer lost, or timed out (a card with no owner: its holder's PIN drops and forgets)
    const { H, card, K, later } = await holderCard();
    const opts = { pin: '1234', only: card.key };
    const post = async (amounts) => {
      const d = await K.deposit(H, card.qrKeys(), amounts);
      H.phone.qrRelays.events.push(...d.events);
      H.W._qr().edit(card.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
      card.tap(); await H.W.cardQrSearch(card, opts);
      await H.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      card.tap(); const r = await H.W.cardQrAdd(card, opts);
      await settle(H);
      return r;
    };
    const stateOf = (cid) => (H.W._qr().row(card.key).claims.find((c) => c.cid === cid) || {}).state;
    // refused: a piece already spent (another reader took it first): the swap answers 11001, and the mint says SPENT when asked
    const spentAll = (m) => {
      const at = new URL(m.url).pathname;
      if (/\/v1\/swap$/.test(at)) return '400\n{"detail":"Token already spent.","code":11001}';
      if (/\/v1\/checkstate$/.test(at)) { const b = JSON.parse(m.body || '{}'); return '200\n' + JSON.stringify({ states: (b.Ys || []).map((Y) => ({ Y, state: 'SPENT', witness: null })) }); }
      return null;
    };
    H.fate = spentAll;
    const ra = await post([32]);
    ok(ra.claimed && stateOf(ra.cid) === 'refused', 'P15 a swap refused (a spent piece): restored, nothing signed, refused', stateOf(ra.cid));
    let i5 = await info5(card);
    ok(i5.owed > 0, 'P16 the card still owes the claim’s rows until the next PIN tap');
    card.tap(); const rd = await H.W.cardQrSearch(card, opts);
    const rd2 = await tap(H, card);
    i5 = await info5(card);
    ok(rd.owed && rd2.dropped === 1 && i5.owed === 0 && i5.dropped === 1, 'P17 dropped at the next PIN tap: the ring holds it dropped, the card owes nothing', JSON.stringify({ rd2, i5 }));
    const rf = await later();
    H.fate = null;
    i5 = await info5(card);
    ok(rf.forgotten === 1 && !rf.claimed && i5.dropped === 0 && i5.owed === 0, 'P18 forgotten after the 10-minute check, nothing claimed again (the money was spent): the card free to reset, as before', JSON.stringify(rf));
    // the answer lost: the mint swapped, the phone never heard; the restore finds what it signed
    H.hang = () => ({ reach: true, failAfter: 20 });
    const rb = await post([16]);
    H.hang = null;
    await settle(H);
    ok(rb.claimed && stateOf(rb.cid) === 'swapped', 'P19 a swap whose answer is lost: the restore finds what the mint signed', stateOf(rb.cid));
    const bal = card.balance();
    card.tap(); const lb = await H.W.cardQrLoadFast(card, opts);
    ok(card.balance() - bal === 16 && lb.added.sat === 16 && lb.left === 0, 'P20 and "Tap to load" puts it on: 16 added', JSON.stringify(lb));
    // timed out: the mint never got the request, and the swap's wait ran out
    H.W._qrSwapWaitMs = 150;
    H.hang = () => ({ reach: false });
    const rc = await post([8]);
    H.hang = null;
    for (let k = 0; k < 10 && stateOf(rc.cid) === 'sent'; k++) await settle(H);
    ok(rc.claimed && stateOf(rc.cid) === 'refused', 'P21 a swap that times out, never reaching the mint: restored, nothing signed, refused', stateOf(rc.cid));
    const rc2 = await tap(H, card);
    ok(rc2.dropped === 1, 'P22 dropped at the next PIN tap', JSON.stringify(rc2));
    const rc3 = await later();
    ok(rc3.forgotten === 1 && rc3.claimed && rc3.claimed.amount === 8, 'P23 forgotten after the check, and the money the mint never took claimed again from its note', JSON.stringify(rc3));
    H.W._qrSwapWaitMs = 0;
  }

  console.log(failed ? failed + ' check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
