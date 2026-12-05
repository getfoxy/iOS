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
const { funded, newCard, CHEAP, mineHeader, MINT, OTHER_WORDS, binaryLoad, settle: kitSettle } = require('./flashcard-kit');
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
const load = async (H, card) => { card.tap(); return H.W.cardQrLoad(card, { pin: '1234', only: card.key }); };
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
    const addFrom = card.sent.length;
    const r2 = await tap(H, card);
    const addNowTap = card.sent.length - addFrom;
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
    const finishFrom = card.sent.length;
    const l = await load(H, card);
    console.log('      commands a tap (ADD NOW): the claim tap ' + addNowTap + ', FINISH ' + (card.sent.length - finishFrom));
    ok(l.loaded === 4 && card.balance() - before === 300, 'A13 a tap with its PIN puts the 300 on (card 3.3 candidate 13 reads its pickup to the PIN alone)', before + ' -> ' + card.balance());
    // (the rows by the fast load of several, P1 = FF, each entry's number 10 + i: after the sixteen change openings, candidate 4)
    const nums = sent(card, '27').flatMap((a) => (a.slice(4, 6) === 'ff' ? [parseInt(a.slice(10, 12), 16)].concat(parseInt(a.slice(8, 10), 16) === 212 ? [parseInt(a.slice(10 + 212, 12 + 212), 16)] : []) : [parseInt(a.slice(4, 6), 16)]));
    ok(nums.filter((n) => n >= 16 && n < 48).length >= 4, 'A14 LOAD_CHANGE to rows 10 + i (candidate 4: after the sixteen change openings)', JSON.stringify(nums));
    // (review C4.3: FINISH never asks a card 3.3 for its pickup with no PIN, CLAIM_READ's HIGH-4: refused here, before the card is asked)
    card.tap();
    const sentBefore = card.sent.length;
    const noPin = await why(H.W.cardQrLoad(card, { only: card.key }));
    ok(noPin === 'pin-needed' && card.sent.length === sentBefore, 'A13b a load with no PIN is refused before any command (no CLAIM_READ with no PIN)', noPin + ' ' + (card.sent.length - sentBefore));
    const after = H.W.cardQrWaiting(card.key);
    ok(!after.any, 'A15 nothing is offered again', JSON.stringify(after));
    ok((await info5(card)).owed === 0, 'A16 the card owes nothing');
    ok(!H.W.cardQrOnWay(card.key), 'A17 nothing on its way');
    // J: a reset wipes v
    await H.W.cardQrGivenAway(card.key);
    ok(!H.phone.viewKeys.has(card.key), 'J1  a give-away from this phone wipes v');
  }

  /* ---- A20: the owed tap reads each record it needs once (b32 review LOW-4: the hold no longer than it needs) ---- */
  {
    const H = await phoneWithCard();
    const card = await setUpCard(H);
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [256, 32, 8, 4]);
    H.phone.qrRelays.events.push(...dep.events);
    await tap(H, card);
    await H.W.cardQrLook(card.key, { mint: MINT });
    await tap(H, card);
    await settle(H);
    card.tap(); card.sent.length = 0;
    const r = await H.W.cardQrTap(card, { pin: '1234', only: card.key });
    const p0 = card.sent.filter((a) => a.slice(0, 6) === 'b02c00'), p1 = card.sent.filter((a) => a.slice(0, 6) === 'b02c01');
    console.log('      commands a tap (the owed tap, one claim of 4 rows): ' + card.sent.length);
    ok(r.owed && r.loaded === 4 && p0.length === 1 && p0[0].slice(6, 8) === '00' && p1.length === 2,
      'A20 a PIN tap with one claim owed: CLAIM_READ P1 = 0 once (its record, named by its rows), the row pages once; its 4 pieces on',
      JSON.stringify({ loaded: r.loaded, p0: p0.map((a) => a.slice(0, 8)), p1: p1.length, n: card.sent.length }));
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

  /* ---- N5-N6 (outside review of Build 32, M6): a convert's mint answer with one signature's proof spoiled: what was proved filed, the
   * convert kept signed (asked again after the next read, by its B_), the quote no second convert's; then all of it found and claimed ---- */
  {
    const H = await phoneWithCard();
    const card = await setUpCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const qd = await K.quoteDeposit(H, card.qrKeys(), 96);
    H.phone.qrRelays.events.push(...qd.events);
    await H.W.cardQrLook(card.key, { mint: MINT });
    // (every answer spoiled, the mint's and each restore's, until the fate is lifted)
    let spoiled = 0;
    H.fate = (m) => {
      if (!/^\/v1\/(mint\/bolt11|restore)$/.test(new URL(m.url).pathname)) return null;
      const ans = H.mint.handle(m);
      const [head, ...rest] = String(ans).split('\n');
      const j = JSON.parse(rest.join('\n'));
      const sigs = j.signatures || j.promises || [];
      if (!sigs[0] || !sigs[0].dleq) return null;
      const e = String(sigs[0].dleq.e);
      sigs[0].dleq.e = (e[0] === '0' ? '1' : '0') + e.slice(1);
      spoiled += 1;
      return head + '\n' + JSON.stringify(j);
    };
    const r = await tap(H, card);
    await settle(H); await settle(H);
    H.fate = null;
    const row = () => H.W._qr().row(card.key);
    const cv = () => row().converts.find((x) => x.E) || {};
    const q0 = row().quotes[cv().quote] || {};
    const w1 = H.W.cardQrWaiting(card.key);
    ok(r.converted === 1 && spoiled >= 1 && cv().state === 'signed' && q0.covered && w1.verified.sat === 32,
      'N5 one signature of a convert\u2019s mint with no proof that holds: the 32 proved filed, the convert kept signed, its quote no second convert\u2019s',
      JSON.stringify({ converted: r.converted, spoiled, state: cv().state, covered: q0.covered, verified: w1.verified }));
    const before = card.balance();
    // (spoiled several times, the convert waits its back-off before it is asked again (review of b32/ext2-qrpay R6): that wait passed)
    const tries5 = Number(cv().tries) || 0;
    const r2a = await tap(H, card);
    await settle(H); await settle(H);
    const heldBack = cv().state === 'signed' && (Number(cv().tries) || 0) === tries5;
    H.W._qr().edit(card.key, (rw) => { rw.converts.forEach((x) => { x.tried = Date.now() - 25 * 3600000; }); });
    // (then the taps of the same visit, each with its PIN and load, until what is waiting is on the card)
    let got = (r2a && r2a.claimed && r2a.claimed.amount) || 0, converted = 0;
    const taps = [];
    for (let k = 0; k < 4 && card.balance() - before < 96; k++) {
      const rk = await tap(H, card);
      await settle(H); await settle(H);
      await load(H, card);
      taps.push(rk && rk.claimed);
      got += (rk && rk.claimed && rk.claimed.amount) || 0;
      converted += (rk && rk.converted) || 0;
    }
    ok(tries5 >= 2 && heldBack && !converted && cv().state === 'minted' && got === 96 && card.balance() - before === 96,
      'N6 asked again after its back-off (not at the very next read): the rest found by its B_, the convert minted, no second convert, all 96 claimed',
      JSON.stringify({ tries5, heldBack, taps, converted, state: cv().state, added: card.balance() - before }));
  }

  {
    // N7 (M6): the mint asked again after a read waits for the card to be free, as the first asking does (`qrMintSoon`)
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'wallet', '08n-qr-taps.js'), 'utf8');
    const body = (src.match(/function qrAfterRead\(key\) \{[\s\S]*?\n  \}\n/) || [''])[0];
    ok(/cardWhenFree\(function \(\) \{ return qrMint\(key, cv\.quote\); \}\)/.test(body) && !/return qrMint\(key, cv\.quote\); \}\);\n/.test(body.replace(/cardWhenFree\(function \(\) \{ return qrMint\(key, cv\.quote\); \}\)/, '')),
      'N7 a convert asked again after a read goes by cardWhenFree, never while a newer tap holds a card');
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
    // (D263, the privacy red team's H2: named places are the holder's, 6982 with no PIN; with the PIN given to read, 33 pieces are 6A92)
    const noPin33 = (await card.send('b0220200' + '21' + p33 + '45')).slice(-4);
    await card.send('b04000000431323334');
    ok(noPin33 === '6982' && (await card.send('b0220200' + '21' + p33 + '45')).slice(-4) === '6a92', 'C5  the card: a payment of 33 named pieces is 6982 with no PIN (D263), 6A92 with it');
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
    /* (card 3.3 candidate 13, D275: the reset asks its authority before the claims: with no PIN 6982; the PIN given in a held tap, then
     * 6A8D while a claim is dropped) */
    card.tap();
    await card.send('00a404000bf04341534855434152440100');
    const d8a = (await card.send('b05100ad00')).slice(-4);
    await card.send('b04000000431323334');
    for (let k = 0; k < 80 && (await card.send('b018000000')).slice(-4) !== '9000'; k++);
    const d8b = (await card.send('b05100ad00')).slice(-4);
    ok(d8a === '6982' && d8b === '6a8d', 'D8  a give-away is refused while a claim is dropped: no PIN 6982 first, then 6A8D under it', d8a + ' ' + d8b);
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
    const t5 = await why(H.W.cardQrLoad(card, { pin: '1234', only: card.key }));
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

  /* ---- H6-H9: a brand-new card's first tap reads V with no PIN, and its mailbox is looked in while the PIN is typed (the keeper,
   * 2026-12-03): MONEY FOUND at once when the set-up ends; V never asked without the PIN once one is set ---- */
  {
    const H = await phoneWithCard();
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [32]);
    H.phone.qrRelays.events.push(...dep.events);
    card.tap(); card.sent.length = 0;
    await H.W.cardLook(card);
    const first = card.sent.filter((a) => a.slice(0, 4) === 'b01f');
    ok(first.length === 1 && first[0].slice(4, 6) === '00' && !card.sent.some((a) => a.slice(0, 4) === 'b040'),
      'H6  a brand-new card’s first tap: QR_KEYS P1 = 0 with no PIN (none set yet), and nothing else asked for it', JSON.stringify(first));
    await settle(H);
    const before = H.W.cardQrWaiting(card.key);
    ok(before.any, 'H7  its mailbox looked in once the card is let go, before the set-up (while the PIN is typed)', JSON.stringify(before));
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    H.told.length = 0;
    const t0 = Date.now();
    const w = await H.W.cardQrAfterSetUp(card.key, MINT);
    ok(w.any && H.told.some((t) => t.card === card.key && t.setUp) && Date.now() - t0 < 1000, 'H8  set-up ends: MONEY FOUND at once, from the look already made', JSON.stringify({ any: w.any, ms: Date.now() - t0 }));
    card.tap(); card.sent.length = 0;
    await H.W.cardLook(card);
    ok(!card.sent.some((a) => a.slice(0, 4) === 'b01f'), 'H9  once its PIN is set, a read with no PIN never asks for V');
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

  /* ---- P: the till's pickup in three taps (the keeper, 2026-12-03) ------------------------------------------------------------
   * Since Build 31 (the keeper, 2026-12-03, card 3.3 D271/D272, replacing D267's till-only claim, which candidate 10 refuses 6A8F): "Tap to
   * sign" signs a mixed claim, the card's few big outputs (CLAIM_OUTPUT P1 = 00, its rows) and the till's small change (P1 = 01, no row),
   * the till's at most a tenth; "Tap to load" puts the card's rows on by LOAD_CHANGE's fast form with the tag and the till's pieces by
   * LOAD_PROOF with the mint's proof, under the same PIN. P6, P7, P9, P10, P13 to P23 say that rule now. */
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
    const cmds = { search: card.sent.length };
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
    cmds.sign = card.sent.length;
    const heldInSign = T.heldMint.slice(heldBefore);
    ok(r2.claimed && r2.claimed.amount === 216, 'P4  "Tap to sign": the note opened, checked offline, the claim signed (216)', JSON.stringify(r2));
    // (the swap may already have gone, the card let go: it is the only request, and none was made while the card was held)
    ok(T.circuits.slice(before).every((c) => c.path === '/v1/swap') && heldInSign.length === 0, 'P5  nothing asked of the mint before the card signed, nor while it was held', JSON.stringify({ after: T.circuits.slice(before).map((c) => c.path), held: heldInSign }));
    const claim = T.W._qr().row(card.key).claims.find((c) => c.cid === r2.cid);
    const s2 = card.sent;
    const tillOuts = s2.filter((a) => a.slice(0, 6) === 'b02a01').length, cardOuts = s2.filter((a) => a.slice(0, 6) === 'b02a00').length;
    const cardN = claim ? claim.outs.filter((o) => !o.till).length : 0, tillN = claim ? claim.outs.filter((o) => o.till).length : 0;
    const sumOf = (l) => l.reduce((a, o) => a + o.amount, 0);
    const cardSum = claim ? sumOf(claim.outs.filter((o) => !o.till)) : 0, tillSum = claim ? sumOf(claim.outs.filter((o) => o.till)) : 0;
    // (review 3 M2: the till's outputs first, so a refusal of its share comes before the card builds any of its own; the card's rows 0 up)
    const firstCard = s2.map((a) => a.slice(0, 6)).indexOf('b02a00'), lastTill = s2.map((a) => a.slice(0, 6)).lastIndexOf('b02a01');
    const rowsInOrder = claim ? claim.outs.filter((o) => !o.till).every((o, j) => o.row === j) : false;
    ok(claim && cardN >= 1 && cardN <= 16 && tillN >= 1 && tillN <= 45 && cardOuts === cardN && tillOuts === tillN && 9 * tillSum <= cardSum && lastTill < firstCard && rowsInOrder,
      'P6  a mixed claim (D271): the till’s small change first (' + tillN + ', ' + tillSum + ', at most a tenth), then the card’s outputs (' + cardN + ', ' + cardSum + '), its rows 0 up',
      JSON.stringify({ outs: claim && claim.outs.map((o) => (o.till ? 't' : 'c') + o.amount).join(' ') }));
    ok(card.state.qr && card.state.qr.recs[0] && card.state.qr.recs[0].n === cardN && card.state.qr.ring.some((e) => e && e.state === 'owed' && e.n === cardN) && (await info5(card)).owed === cardN,
      'P6b the card owes its own outputs’ rows alone (n = ' + cardN + '), as a claim it built', JSON.stringify(card.state.qr && card.state.qr.ring));
    await settle(T);
    const owedRows = () => JSON.parse(T.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => x && x.card === card.key && x.qr);
    ok(T.W._qr().row(card.key).claims.find((c) => c.cid === r2.cid).state === 'swapped' && T.circuits.slice(before).filter((c) => c.path === '/v1/swap').length === 1 && owedRows().length >= 1 && T.W.cardQrOwed(card.key) === 216,
      'P7  the swap with no card held, once; the till’s pieces made here, the card’s rows signed (216 owed, for "Tap to load")', JSON.stringify({ rows: owedRows().length, owed: T.W.cardQrOwed(card.key) }));
    ok(!T.circuits.slice(before).some((c) => c.path === '/v1/checkstate'), 'P8  no separate check at the mint: the swap is the check');
    const swapCircuit = (T.circuits.slice(before).find((c) => c.path === '/v1/swap') || {}).circuit;
    ok(warmed === true && !!warmCircuit && swapCircuit === warmCircuit, 'P8b the swap goes on the circuit kept warm since money was found', JSON.stringify({ warmed, warmCircuit, swapCircuit }));
    // 3. "Tap to load"
    const bal = card.balance();
    const r3 = await tapOf(() => T.W.cardQrLoadFast(card, opts));
    held.load = r3.held;
    const s3 = card.sent;
    cmds.load = s3.length;
    console.log('      commands a tap (printed-QR claim, Tap to load): search ' + cmds.search + ', sign ' + cmds.sign + ', load ' + cmds.load);
    ok(r3.proved === tillN && r3.fast === cardN && r3.left === 0 && r3.added.sat === 216 && card.balance() - bal === 216, 'P9  "Tap to load": every piece by the fast PIN loads, 216 added', JSON.stringify(r3) + ' ' + (card.balance() - bal));
    // (LOAD_PROOF with the mint's proof, the 33-byte C, a piece a command: every piece on the card keeps its proof)
    const L3 = s3.filter((a) => a.slice(0, 4) === 'b030');
    const unproved = card.state.slots.map((x, i) => (x && x.status === 1 && !(card.state.dleq && card.state.dleq[i]) ? i : -1)).filter((i) => i >= 0);
    const F3 = s3.filter((a) => a.slice(0, 4) === 'b027');
    ok(L3.length === tillN && L3.every((a) => a.slice(4, 6) === '01' && (parseInt(a.slice(6, 8), 16) & 8) === 0) && F3.length >= 1 && F3.every((a) => a.slice(6, 8) === '12' || a.slice(4, 6) === 'ff') && unproved.length === 0,
      'P10 the till’s pieces by LOAD_PROOF P1 = 01, the card’s rows by LOAD_CHANGE’s fast form with the tag; every piece keeps the mint\u2019s proof', JSON.stringify({ L: L3.length, F: F3.map((a) => a.slice(0, 8)), unproved: unproved.length }));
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
    const c4 = T.W._qr().row(card.key).claims.find((c) => c.cid === r4.cid);
    const till4 = c4 ? c4.outs.filter((o) => o.till).reduce((a, o) => a + o.amount, 0) : -1;
    ok(r4.claimed && (await info5(card)).owed > 0 && T.W.cardQrOwed(card.key) === 96 && till4 > 0, 'P13 left before "Tap to load": the card owes its own rows, the till keeps its share for the card', JSON.stringify({ r4, owed: T.W.cardQrOwed(card.key), till4 }));
    const bal2 = card.balance();
    // (card 3.3 candidate 13: no tap with no PIN reads a pickup's rows, HIGH-4; the next PIN tap puts the card's own rows on)
    const nl0 = await why(T.W.cardQrLoad(card, { only: card.key }));
    card.tap();
    const nl = await T.W.cardQrTap(card, opts);
    ok(nl0 === 'pin-needed' && card.balance() - bal2 === 96 - till4 && T.W.cardQrOwed(card.key) === till4, 'P13b a load with no PIN is refused; the next PIN tap puts the card’s own rows on (LOAD_CHANGE), not the till’s pieces ("Tap to load")', nl0 + ' ' + JSON.stringify(nl));
    await tapOf(() => T.W.cardQrLoadFast(card, opts));
    ok(card.balance() - bal2 === 96 && T.W.cardQrOwed(card.key) === 0, 'P14 and put on at the next "Tap to load" with the PIN', String(card.balance() - bal2));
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
    // (a mixed claim, D271, is the card's own claim too: refused, it is dropped on the card at the next PIN tap as any claim it built)
    ok(ra.claimed && stateOf(ra.cid) === 'refused', 'P15 a swap refused (a spent piece): restored, nothing signed, refused', stateOf(ra.cid));
    let i5 = await info5(card);
    ok(i5.owed > 0 && i5.dropped === 0, 'P16 the card owes the claim of its own outputs until it is dropped', JSON.stringify(i5));
    card.tap(); await H.W.cardQrSearch(card, opts);
    card.sent.length = 0;
    const rd2 = await tap(H, card);
    i5 = await info5(card);
    ok(rd2.dropped === 1 && stateOf(ra.cid) === 'dropped' && i5.owed === 0 && i5.dropped === 1, 'P17 dropped on the card at the next PIN tap (RESET_CARD drop)', JSON.stringify({ rd2, i5 }));
    const rf = await later();
    H.fate = null;
    i5 = await info5(card);
    ok(stateOf(ra.cid) === 'forgotten' && !rf.claimed && i5.dropped === 0 && i5.owed === 0, 'P18 forgotten after the 10-minute check, nothing claimed again (the money was spent): the card free to reset', JSON.stringify({ rf, state: stateOf(ra.cid), i5 }));
    // the answer lost: the mint swapped, the phone never heard; the restore finds what it signed
    H.hang = () => ({ reach: true, failAfter: 20 });
    const rb = await post([16]);
    H.hang = null;
    // (the lost answer is heard only after the mint swapped, tests/flashcard-kit.js; and the restore it starts waited for, as P21 waits)
    for (let k = 0; k < 10 && ['sent', 'signed'].indexOf(stateOf(rb.cid)) >= 0; k++) await settle(H);
    ok(rb.claimed && stateOf(rb.cid) === 'swapped' && H.W.cardQrOwed(card.key) === 16, 'P19 a swap whose answer is lost: the restore finds what the mint signed, ready for the card', stateOf(rb.cid));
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
    ok(!rc2.claimed && stateOf(rc.cid) === 'dropped', 'P22 dropped on the card at the next PIN tap, and not claimed again before its 10-minute check', JSON.stringify(rc2));
    const rc3 = await later();
    ok(stateOf(rc.cid) === 'forgotten' && rc3.claimed && rc3.claimed.amount === 8, 'P23 forgotten after the check, and the money the mint never took claimed again from its note', JSON.stringify(rc3));
    H.W._qrSwapWaitMs = 0;
  }

  /* ---- S: the simple card's first visit (the keeper, 2026-12-03): tap 1 reads V with no PIN and starts the search; tap 2 finishes the
   * set-up and, in the same hold, gives the PIN, opens what was found and signs over the till's outputs; the swap with no card held; tap
   * 3 "Tap to load". Not yet searched, or over the card's limit: the set-up alone, and a "Tap to sign" after. Never waits on the mint. */
  {
    const H = await phoneWithCard();
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [64, 32]);
    H.phone.qrRelays.events.push(...dep.events);
    let taps = 0;
    const tapOf = (fn) => { taps += 1; card.tap(); card.sent.length = 0; return fn(); };
    await tapOf(() => H.W.cardLook(card));
    await settle(H);
    const heldBefore = H.heldMint.length, circ = H.circuits.length;
    const done = await tapOf(() => H.W.cardSetUpSign(card, { pin: '1234', recoverable: true, only: card.key }));
    const s2 = card.sent.map((a) => a.slice(0, 4));
    const q = done.qrSign || {};
    ok(q.signed && q.claimed && q.claimed.amount === 96 && s2.includes('b028') && s2.includes('b02b') && card.sent.some((a) => a.slice(0, 6) === 'b02a01'),
      'S1  tap 2: set up, then in the same hold the PIN, the note opened and a mixed claim signed (96)', JSON.stringify({ q, s2: [...new Set(s2)] }));
    ok(H.heldMint.length === heldBefore && !H.circuits.slice(circ).some((c) => c.path === '/v1/swap' && c.heldAt), 'S2  the set-up + sign tap never waits on the mint: nothing asked while the card was held', JSON.stringify(H.heldMint.slice(heldBefore)));
    console.log('      held in the stand-in: the set-up + sign tap ' + q.held + ' ms, ' + ((H.W._qr().row(card.key).claims[0] || {}).outs || []).length + ' outputs');
    await settle(H);
    ok(H.W.cardQrOwed(card.key) === 96 && H.circuits.slice(circ).filter((c) => c.path === '/v1/swap').length === 1, 'S3  the swap once the card was let go: 96 ready for "Tap to load"', String(H.W.cardQrOwed(card.key)));
    const bal = card.balance();
    await tapOf(() => H.W.cardQrLoadFast(card, { pin: '1234', only: card.key }));
    ok(card.balance() - bal === 96 && taps === 3, 'S4  tap 3 "Tap to load": 96 on, three taps in all', JSON.stringify({ added: card.balance() - bal, taps }));
  }
  {
    // the search not over by tap 2: the set-up alone, and a normal "Tap to sign" after
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const ans = rel.answer;
    let slow = true;
    rel.answer = (m) => ans(m);
    const orig = H.phone.answer;
    H.phone.answer = (w, m) => (m.action === 'qrBoxAsk' && slow ? new Promise((go) => setTimeout(go, 400)).then(() => orig(w, m)) : orig(w, m));
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [32]);
    rel.events.push(...dep.events);
    card.tap(); await H.W.cardLook(card);
    card.tap(); card.sent.length = 0;
    const done = await H.W.cardSetUpSign(card, { pin: '1234', recoverable: true, only: card.key });
    ok(done.key === card.key && done.qrSign && !done.qrSign.signed && done.qrSign.needSign && !card.sent.some((a) => a.slice(0, 4) === 'b028'),
      'S5  the search not over by tap 2: the set-up alone, a "Tap to sign" asked for after', JSON.stringify(done.qrSign));
    slow = false;
    await settle(H);
  }
  {
    // over the card's limit: the till's share would pass it (D272), so the claim of the card's own outputs alone, in the same tap
    const H = await phoneWithCard();
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [64, 32]);
    H.phone.qrRelays.events.push(...dep.events);
    card.tap(); await H.W.cardLook(card);
    await settle(H);
    const setUp = H.W.cardSetUp;
    H.W.cardSetUp = (link, o) => setUp.call(H.W, link, o).then((c) => { card.state.record.limit = 64; card.state.spent = 0; card.state.windowStart = 0; return c; });
    card.tap(); card.sent.length = 0;
    const done = await H.W.cardSetUpSign(card, { pin: '1234', recoverable: true, only: card.key });
    H.W.cardSetUp = setUp;
    const c6 = H.W._qr().row(card.key).claims.find((c) => c.cid === (done.qrSign || {}).cid) || { outs: [] };
    const t6 = c6.outs.filter((o) => o.till).reduce((a, o) => a + o.amount, 0);
    ok(done.qrSign && done.qrSign.signed && card.sent.some((a) => a.slice(0, 6) === 'b02a00') && c6.outs.every((o) => o.amount <= 64) && t6 <= 64 && 9 * t6 <= 96 - t6,
      'S6  a deposit over the card’s limit (64): signed in the same tap, every output and the till’s share within the limit', JSON.stringify({ q: done.qrSign, outs: c6.outs.map((o) => (o.till ? 't' : 'c') + o.amount).join(' ') }));
  }

  /* ---- T: the same first visit at a till's request (the keeper, 2026-12-03): tap 1 is the payment's own read, which finds the card new
   * (`empty`, `fresh`, its key; nothing taken) and reads V with no PIN; the search runs while the PIN is typed; tap 2 is the set-up for its
   * holder (`cardSetUpFor`, no owner) and the sign in the same hold (`cardSetUpForSign`); the swap with no card held; tap 3 "Tap to load". */
  {
    const H = await phoneWithCard();
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [64, 32]);
    H.phone.qrRelays.events.push(...dep.events);
    let taps = 0;
    const tapOf = (fn) => { taps += 1; card.tap(); card.sent.length = 0; return fn(); };
    const refused = await tapOf(() => H.W.cardPay(card, { sats: 50 }).then(() => null, (e) => e));
    ok(refused && refused.card === 'empty' && refused.fresh === true && refused.key === card.key && card.sent.some((a) => a.slice(0, 6) === 'b01f00'),
      'T1  tap 1, the till’s request: the card is new (nothing taken), said with its key, and V read with no PIN', JSON.stringify(refused && { card: refused.card, fresh: refused.fresh }));
    await settle(H);
    ok(H.W.cardQrWaiting(card.key).any, 'T2  its mailbox looked in while the PIN is typed: money may be waiting');
    const heldBefore = H.heldMint.length, circ = H.circuits.length;
    const done = await tapOf(() => H.W.cardSetUpForSign(card, { pin: '1234', anyCard: true, unit: 'sat', only: card.key, noPin: 60 }));
    const s2 = card.sent.map((a) => a.slice(0, 4));
    const q = done.qrSign || {};
    ok(!card.state.owner && q.signed && q.claimed && q.claimed.amount === 96 && s2.includes('b028') && s2.includes('b02b') && card.sent.some((a) => a.slice(0, 6) === 'b02a01'),
      'T3  tap 2: set up for its holder (no owner) and, in the same hold, a mixed claim signed (96)', JSON.stringify({ q, owner: card.state.owner }));
    ok(H.heldMint.length === heldBefore, 'T4  nothing asked of the mint while the card was held', JSON.stringify(H.heldMint.slice(heldBefore)));
    await settle(H);
    ok(H.W.cardQrOwed(card.key) === 96 && H.circuits.slice(circ).filter((c) => c.path === '/v1/swap').length === 1, 'T5  the swap once the card was let go', String(H.W.cardQrOwed(card.key)));
    const bal = card.balance();
    await tapOf(() => H.W.cardQrLoadFast(card, { pin: '1234', only: card.key }));
    ok(card.balance() - bal === 96 && taps === 3, 'T6  tap 3 "Tap to load": 96 on the holder’s card, three taps in all', JSON.stringify({ added: card.balance() - bal, taps }));
    // (the keeper, 2026-12-03) the no-PIN limit the holder chose at the till is on the card, and a payment under it needs no PIN
    card.tap();
    const read = await H.W.cardLook(card);
    const R = await phoneWithCard({ words: OTHER_WORDS });
    card.tap();
    // (a payment the card's pieces make exactly: a mixed claim leaves it big pieces, which a no-PIN allowance counts whole)
    const paid = await R.W.cardPay(card, { sats: 16 }).then((r) => r, (e) => ({ refused: (e && e.card) || String(e) }));
    ok(read.info.noPin && read.info.noPin.limit === 60 && !paid.refused && (paid.amount === 16 || paid.sats === 16),
      'T7  the no-PIN limit chosen at set-up (60) is on the card, and a payment of 16 under it goes through with no PIN', JSON.stringify({ noPin: read.info.noPin, paid: paid.refused || paid.amount }));
    card.tap();
    const over = await R.W.cardPay(card, { sats: 64 }).then(() => 'paid', (e) => (e && e.card) || String(e));
    ok(over === 'pin-needed', 'T8  and one past what is left of it asks the PIN', over);
    await kitSettle(); await settle(R); await settle(H);
  }

  /* ---- Q: PICKUP MONEY in one tap when the mint is quick (the keeper, 2026-12-03): "Tap to add" with `oneTap` signs, swaps in the same
   * hold on the warm circuit, and where the mint answers within the 2 s budget (QR_ONE_TAP_MS) loads in that hold too; a slow mint: the card
   * let go, "Tap to load" after, nothing lost; an answer just after the budget: never loaded twice. */
  {
    const rel = relays(4);
    const H = await phoneWithCard({ relays: rel });
    const card = await setUpCard(H);
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS, spare: true });
    const K = kit(H.window);
    const opts = { pin: '1234', only: card.key };
    const swapsOf = () => T.circuits.filter((c) => c.path === '/v1/swap').length;
    const searchLook = async (amounts) => {
      const d = await K.deposit(H, card.qrKeys(), amounts);
      rel.events.push(...d.events);
      T.W._qr().edit(card.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
      card.tap(); await T.W.cardQrSearch(card, opts);
      await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      await T.W.cardQrWarm(card.key);
    };
    // a quick mint: one tap
    await searchLook([64, 32]);
    let bal = card.balance(), sw = swapsOf();
    card.tap(); card.sent.length = 0;
    const q1 = await T.W.cardQrAdd(card, Object.assign({ oneTap: true }, opts));
    ok(q1.claimed && q1.oneTap === 'loaded' && q1.loadedNow && q1.loadedNow.amount === 96 && q1.left === 0 && card.balance() - bal === 96
      && card.sent.some((a) => a.slice(0, 4) === 'b02b') && card.sent.some((a) => a.slice(0, 4) === 'b030'),
      'Q1  a quick mint: signed, swapped and loaded in the one tap (96 on), nothing left for "Tap to load"', JSON.stringify({ oneTap: q1.oneTap, now: q1.loadedNow, left: q1.left, added: card.balance() - bal }));
    await settle(T);
    ok(swapsOf() - sw === 1 && T.W.cardQrOwed(card.key) === 0 && card.balance() - bal === 96, 'Q2  one swap, nothing owed after, nothing put on twice', JSON.stringify({ swaps: swapsOf() - sw, owed: T.W.cardQrOwed(card.key) }));
    // a slow mint: past the budget the card is let go; "Tap to load" after, nothing lost
    T.W._qrOneTapMs = 100;
    T.hang = () => ({ reach: true, answerAfter: 400 });
    await searchLook([32, 16]);
    bal = card.balance(); sw = swapsOf();
    card.tap();
    const t0 = Date.now();
    const q3 = await T.W.cardQrAdd(card, Object.assign({ oneTap: true }, opts));
    const held3 = Date.now() - t0;
    ok(q3.claimed && q3.oneTap === 'late' && !q3.loadedNow && card.balance() === bal && held3 < 400, 'Q3  a slow mint: the card let go at the budget, nothing loaded in that tap', JSON.stringify({ oneTap: q3.oneTap, held3 }));
    await new Promise((go) => setTimeout(go, 500)); await settle(T);
    T.hang = null;
    ok(T.W.cardQrOwed(card.key) === 48 && swapsOf() - sw === 1, 'Q4  its swap answered after: 48 kept for "Tap to load", swapped once', String(T.W.cardQrOwed(card.key)));
    card.tap(); const l4 = await T.W.cardQrLoadFast(card, opts);
    ok(card.balance() - bal === 48 && l4.left === 0 && T.W.cardQrOwed(card.key) === 0, 'Q5  the two-tap fallback: "Tap to load" puts the 48 on, nothing lost', JSON.stringify({ added: card.balance() - bal, l4 }));
    // an answer just after the budget: never loaded in the tap that let the card go, and loaded once at "Tap to load"
    T.hang = () => ({ reach: true, answerAfter: 130 });
    await searchLook([16, 8]);
    bal = card.balance();
    card.tap();
    const q6 = await T.W.cardQrAdd(card, Object.assign({ oneTap: true }, opts));
    await new Promise((go) => setTimeout(go, 300)); await settle(T);
    T.hang = null;
    ok(q6.oneTap === 'late' && card.balance() === bal && T.W.cardQrOwed(card.key) === 24, 'Q6  an answer just after the budget: nothing loaded once the card was let go, 24 kept', JSON.stringify({ oneTap: q6.oneTap, owed: T.W.cardQrOwed(card.key), added: card.balance() - bal }));
    card.tap(); await T.W.cardQrLoadFast(card, opts);
    card.tap(); await T.W.cardQrLoadFast(card, opts);
    ok(card.balance() - bal === 24 && T.W.cardQrOwed(card.key) === 0, 'Q7  and "Tap to load" twice puts it on once: 24, not 48', String(card.balance() - bal));
    T.W._qrOneTapMs = 0;
  }

  /* ---- M: leftovers to the mailbox (the keeper, 2026-12-03) ----------------------------------------------------------------------
   * A holder who leaves after "Tap to sign", before "Tap to load": the till's pieces (already the card's) go as they are, sealed in L notes
   * to the card's mailbox; the till lets its copy go only once two relays took each note; a later pickup opens the note under the PIN and
   * loads the pieces by LOAD_PROOF, with no claim and no swap. A kill at each write loses nothing. */
  {
    const rel = relays(4);
    const H = await phoneWithCard({ relays: rel });
    const card = await setUpCard(H);
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS, spare: true });
    const K = kit(H.window);
    const opts = { pin: '1234', only: card.key };
    const owedRows = (P) => JSON.parse(P.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => x && x.card === card.key);
    const pickupSign = async (P) => {
      P.W._qr().edit(card.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
      card.tap(); await P.W.cardQrSearch(card, opts);
      await P.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      card.tap(); const r = await P.W.cardQrAdd(card, opts);
      await settle(P);
      return r;
    };
    const dep = await K.deposit(H, card.qrKeys(), [64, 32]);
    rel.events.push(...dep.events);
    const r1 = await pickupSign(T);
    ok(r1.claimed && T.W.cardQrOwed(card.key) === 96 && owedRows(T).length >= 1, 'M1  "Tap to sign" done, the holder leaves: 96 held on the till for the card', JSON.stringify({ owed: T.W.cardQrOwed(card.key) }));
    // (a mixed claim, D271: the card's own rows go on at its next tap with no PIN, as any claim it built; the till's share is what is left)
    card.tap(); await T.W.cardQrTap(card, opts);
    const share = T.W.cardQrOwed(card.key);
    ok(share > 0 && share < 96 && 9 * share <= 96 - share, 'M1b the card’s own rows on at its next PIN tap; the till’s share (' + share + ', at most a tenth) left here', String(share));
    // kill 1: the posting fails (no relay answers) after the notes are sealed and kept: the row stays, its notes kept, not loadable here
    T.phone.qrPostFails = true;
    const posts0 = (T.phone.qrPosts || []).length;
    await T.W.cardQrLeftovers(card.key, [], { now: true });
    const kept = owedRows(T);
    ok(kept.length >= 1 && kept.every((x) => Array.isArray(x.mb) && x.mb.length >= 1 && x.mb.every((n) => n.took === 0)) && T.W.cardQrOwed(card.key) === 0,
      'M2  a post that fails: the row kept with its sealed notes, and no longer loaded here', JSON.stringify(kept.map((x) => x.mb && x.mb.length)));
    const inners = kept.flatMap((x) => x.mb.map((n) => n.inner));
    // kill 2: one relay up: one took it, not two: still kept
    T.phone.qrPostFails = false;
    rel.down = new Set([1, 2, 3]);
    await T.W.cardQrLeftovers(card.key, [], { now: true });
    const kept2 = owedRows(T);
    ok(kept2.length === kept.length && kept2.flatMap((x) => x.mb.map((n) => n.inner)).join() === inners.join() && kept2.every((x) => x.mb.every((n) => n.took === 1)),
      'M3  one relay took it: kept until two have; the same notes posted again, never new ones', JSON.stringify(kept2.map((x) => x.mb.map((n) => n.took))));
    // kill 3: the copy kept after the post (a kill before the row was let go): posted again on the next try, the same note
    rel.down = new Set();
    const before = JSON.stringify(owedRows(T));
    await T.W.cardQrLeftovers(card.key, [], { now: true });
    ok(owedRows(T).length === 0 && T.W.cardQrOwed(card.key) === 0, 'M4  two relays took each note: the till keeps nothing');
    const all = JSON.parse(T.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => x && x.card !== card.key);
    T.storage.setItem('foxy.flashcard.owed', JSON.stringify(all.concat(JSON.parse(before))));
    await T.W.cardQrLeftovers(card.key, [], { now: true });
    const posted = (T.phone.qrPosts || []).slice(posts0);
    ok(owedRows(T).length === 0 && posted.every((m) => inners.indexOf(m.inner) >= 0) && posted.length >= 3 * inners.length,
      'M5  a kill before the row was let go: the same notes posted again, then let go', JSON.stringify({ posted: posted.length, notes: inners.length }));
    ok(posted.every((m) => { const j = JSON.parse(m.inner); return Object.keys(j).join() === 'v,E,n,c'; }), 'M6  each an L note sealed as a deposit’s (v, E, n, c)');
    // a later pickup, at another till: the note opened under the PIN, its pieces loaded by LOAD_PROOF, no claim and no swap
    // (the same till, which kept nothing: what it posted is all there is)
    const T2 = T;
    const swaps0 = T2.circuits.filter((c) => c.path === '/v1/swap').length;
    card.sent.length = 0;
    const r2 = await pickupSign(T2);
    const signSent = card.sent.slice();
    ok(!r2.claimed && r2.loadsFound && r2.loadsFound.amount === share && !signSent.some((a) => a.slice(0, 4) === 'b02b' || a.slice(0, 4) === 'b028'),
      'M7  the next pickup opens the L note (QR_KEYS P1 = 2) and finds the till’s share: no BEGIN, no SIGN', JSON.stringify({ r2, ins: signSent.map((a) => a.slice(0, 6)) }));
    ok(T2.W.cardQrOwed(card.key) === share && T2.circuits.filter((c) => c.path === '/v1/swap').length === swaps0, 'M8  the mint asked only which are unspent, never a swap: the share ready for "Tap to load"', String(T2.W.cardQrOwed(card.key)));
    const bal = card.balance();
    card.sent.length = 0;
    card.tap(); const l = await T2.W.cardQrLoadFast(card, opts);
    ok(card.balance() - bal === share && card.sent.filter((a) => a.slice(0, 4) === 'b030').length === l.loaded && l.loaded > 0 && !card.sent.some((a) => a.slice(0, 4) === 'b028') && T2.W.cardQrOwed(card.key) === 0, 'M9  "Tap to load" puts the share on by LOAD_PROOF', JSON.stringify(l) + ' ' + (card.balance() - bal));
    // the same notes again (the copies a kill made): nothing more goes on
    T2.W._qr().edit(card.key, (r) => { r.seen = []; r.queue = []; r.tried = []; });
    const r3 = await pickupSign(T2);
    card.tap(); await T2.W.cardQrLoadFast(card, opts);
    ok(card.balance() - bal === share, 'M10 the copies a kill posted put nothing on twice', JSON.stringify({ r3: r3.loadsFound, bal: card.balance() - bal }));
    /* M15-M16: GET CHANGE on the same card at the same till right after its mixed pickup (D271), the owner having loaded it since under a
     * date this till has never heard: it goes through (a tap that asks the mint first is let go and the next goes on), the big piece off and
     * its change made for the load tap. Before the fix the till learnt no keys for that date, the mint's word never covered those pieces,
     * and every tap was check-first. */
    {
      // (the owner's load under a date of its own, new to this till: none of its own dates reused, a second past any the till has heard)
      H.storage.removeItem('foxy.flashcard.dates');
      await new Promise((go) => setTimeout(go, 1100));
      card.tap();
      const seenM = await H.W.cardLook(card, { mine: true });
      await H.W.cardPrepare(seenM, 1024);
      card.tap(); await H.W.cardWrite(card, { pin: '1234' });
      await kitSettle();
      const balM = card.balance();
      const tries = [];
      const fillM = (k) => { card.tap(); return T.W.cardChangeFill(card, opts).catch(async (e) => {
        tries.push((e && e.card) || String(e));
        if (!(e && e.card === 'check-first') || k >= 3) throw e;
        await e.checking;
        return fillM(k + 1);
      }); };
      const gM = await fillM(0).then((x) => x, (e) => ({ failed: (e && e.card) || String(e) }));
      await kitSettle();
      ok(gM.amount > 0 && tries.length <= 1 && card.balance() === balM - gM.amount,
        'M15 GET CHANGE right after a mixed pickup at the same till: through at the first tap or the one after the mint is asked', JSON.stringify({ amount: gM.amount, failed: gM.failed, tries }));
      card.tap(); const lM = await T.W.cardChangeLoad(card, Object.assign({ rows: (gM.tap2 || []).concat(gM.tap3 || []) }, opts)).then((x) => x, (e) => ({ failed: (e && e.card) || String(e) }));
      ok(!lM.failed && card.balance() === balM, 'M16 and its load tap puts the change back: the card holds what it held', JSON.stringify({ lM: lM.failed || lM.written, bal: card.balance(), balM }));
    }
  }
  {
    /* M11-M14: GET CHANGE's leftovers (the keeper, 2026-12-03): the small change a till made for the card's big piece, left before its load
     * tap, goes to the card's mailbox as it is; a later pickup opens the L note and "Tap to load" puts it on. (A card of its own since the
     * mixed claims of D271: see the report of review 2's fixes for GET CHANGE right after a pickup at the same till.) */
    const rel = relays(4);
    const H = await phoneWithCard({ relays: rel });
    const card = await setUpCard(H);
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS, spare: true });
    const opts = { pin: '1234', only: card.key };
    const owedRows = (P) => JSON.parse(P.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => x && x.card === card.key);
    const pickupSign = async (P) => {
      P.W._qr().edit(card.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
      card.tap(); await P.W.cardQrSearch(card, opts);
      await P.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      card.tap(); const r = await P.W.cardQrAdd(card, opts);
      await settle(P);
      return r;
    };
    // (the till has read the card's printed code once, at a "Tap to search", as a till that GET CHANGE runs at has)
    card.tap(); await T.W.cardQrSearch(card, opts);
    await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true });
    await H.W.cardPrepare(seen, 1024);
    card.tap(); await H.W.cardWrite(card, { pin: '1234' });
    await kitSettle();
    const balG = card.balance();
    card.tap();
    // (with no fresh word from the mint on the card's pieces, GET CHANGE asks it first with the card let go, and the next tap goes on)
    const fill = (k) => T.W.cardChangeFill(card, opts).catch(async (e) => {
      if (!(e && e.card === 'check-first') || k >= 3) throw e;
      await e.checking;
      card.tap();
      return fill(k + 1);
    });
    const g = await fill(0);
    await kitSettle();
    const gIds = (g.tap2 || []).concat(g.tap3 || []);
    const gRows = owedRows(T).filter((x) => gIds.indexOf(x.id) >= 0);
    ok(g.amount > 0 && gIds.length >= 1 && gRows.length === gIds.length && card.balance() === balG - g.amount,
      'M11 GET CHANGE’s first tap: the big piece off the card, its small change made here for the load tap', JSON.stringify({ amount: g.amount, rows: gIds.length, pieces: g.pieces }));
    ok(gRows.every((x) => Number(x.left) > 0), 'M11b its rows marked as left before the load tap: a kill between the taps still posts them (review 2 LOW 3)', JSON.stringify(gRows.map((x) => x.left || 0)));
    // the holder leaves before the load tap: the rows named go to the mailbox as they are
    const postsG = (T.phone.qrPosts || []).length;
    await T.W.cardQrLeftovers(card.key, gIds, { now: true });
    const postedG = (T.phone.qrPosts || []).slice(postsG);
    ok(owedRows(T).filter((x) => gIds.indexOf(x.id) >= 0).length === 0 && postedG.length >= gIds.length && postedG.every((m) => Object.keys(JSON.parse(m.inner)).join() === 'v,E,n,c'),
      'M12 left before the load tap: posted to the card’s mailbox in L notes (taken by two relays), and the till keeps nothing', JSON.stringify({ posted: postedG.length, rows: gIds.length }));
    // a later pickup: the note opened under the PIN, nothing signed, and "Tap to load" puts the change on
    card.sent.length = 0;
    const rg = await pickupSign(T);
    ok(!rg.claimed && rg.loadsFound && rg.loadsFound.amount === g.amount && !card.sent.some((a) => a.slice(0, 4) === 'b02b'),
      'M13 the next pickup finds GET CHANGE’s change in the mailbox: ' + g.amount + ', no claim and no swap', JSON.stringify({ found: rg.loadsFound, claimed: !!rg.claimed }));
    card.tap(); const lg = await T.W.cardQrLoadFast(card, opts);
    ok(card.balance() === balG && lg.loaded > 0 && T.W.cardQrOwed(card.key) === 0, 'M14 and "Tap to load" puts it on: the card holds what it held before GET CHANGE, now in small change', JSON.stringify({ bal: card.balance(), balG, lg }));
  }

  /* ---- H14 (outside review of Build 31): a seed wiped or replaced lets every card's v go, the page's copy too ------------- */
  {
    const H = await phoneWithCard();
    const card = await setUpCard(H);
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [256, 32, 8, 4]);
    H.phone.qrRelays.events.push(...dep.events);
    const r1 = await tap(H, card);
    ok(r1.viewer === true && H.phone.viewKeys.has(card.key), 'H14a v read at the owner’s PIN tap');
    // DELETE ALL DATA's seedWipe: the phone lets the keychain's viewing keys go (SeedStore.deleteAll(prefix: CardViewKeys.prefix))
    H.phone.viewKeys.clear();
    const forgot = await H.W.seedForget().then((x) => x, (e) => 'refused: ' + ((e && e.message) || e));
    const w = await H.W.cardQrLook(card.key, { mint: MINT }).then((x) => x, (e) => ({ threw: (e && e.message) || String(e) }));
    ok(forgot === 'replaced' && !(w && w.verified && w.verified.sat > 0),
      'H14b after the seed is wiped, the page holds no copy of v: the next wallet reads no note about the old one’s card', JSON.stringify({ forgot, w }));
  }

  /* ---- R: a claim whose rows are not in record 0 (card 3.3 candidate 6, D268; review C4.1, C4.2) -----------------------------------
   * The card puts each claim in the first record free and each row in the first row free, its state byte ROW_OWED | record << 4 | j.
   * Another claim owed before this phone's (another reader's) leaves this phone's in record 1 and rows 2 on, row i not its output j. The
   * card is laid out so here, as the applet would have it, and both of the phone's loads must find its rows by B_, never by i. */
  for (const how of ['fast', 'slow']) {
    const H = await phoneWithCard();
    const card = await setUpCard(H);
    const K = kit(H.window);
    const dep = await K.deposit(H, card.qrKeys(), [64, 32, 8]);
    H.phone.qrRelays.events.push(...dep.events);
    await tap(H, card);
    await H.W.cardQrLook(card.key, { mint: MINT });
    const r = await tap(H, card);
    await settle(H);
    const q = card.state.qr;
    const mine = q.rows.filter((x) => x.state === 'pending');
    // another reader's claim in record 0, two rows; this phone's moved to record 1, rows 2 on
    const otherCid = require('crypto').randomBytes(32).toString('hex');
    const place = q.ring.findIndex((e) => !e);
    q.ring[place] = { cid: otherCid, E: '00'.repeat(33), D: 0, n: 2, state: 'owed', loaded: 0, seq: 9 };
    q.recs[1] = Object.assign({}, q.recs[0]);
    q.recs[0] = { E: '02' + '11'.repeat(32), cid: otherCid, D: 0, n: 2, sig: '00'.repeat(64), place };
    q.rows = q.rows.map(() => ({ state: 'empty' }));
    for (let j = 0; j < 2; j++) q.rows[j] = Object.assign({}, mine[0], { rec: 0, j, B: '02' + require('crypto').randomBytes(32).toString('hex'), nonce: require('crypto').randomBytes(32).toString('hex'), r: '01'.repeat(32), amount: 1 });
    mine.forEach((x, k) => { q.rows[2 + k] = Object.assign({}, x, { rec: 1 }); });
    const before = card.balance();
    let got;
    if (how === 'fast') { card.tap(); got = await H.W.cardQrLoadFast(card, { pin: '1234', only: card.key }); }
    else got = await tap(H, card);
    await settle(H);
    const left = q.rows.filter((x) => x.state === 'pending');
    ok(r.claimed && card.balance() - before === r.claimed.amount && left.length === 2 && left.every((x) => x.rec === 0),
      'R' + (how === 'fast' ? '1' : '2') + '  ' + (how === 'fast' ? '"Tap to load" (CLAIM_READ P1 = 04)' : 'the next PIN tap (CLAIM_READ P1 = 01 once, then P1 = 00 for each record its owed rows name)')
      + ' finds the claim in record 1, rows 2 on, by B_: all of it on, the other reader’s rows left', JSON.stringify({ added: card.balance() - before, want: r.claimed && r.claimed.amount, left: left.map((x) => [x.rec, x.j]), got }));
  }

  /* ---- O (outside review of Build 31, H11): the card's own phone files a till's leftovers from the mailbox as owed rows; MONEY FOUND says
   * them (verified, with their amount, `owed`), and "Tap to load" with the PIN puts them on ---- */
  {
    const rel = relays(4);
    const H = await phoneWithCard({ relays: rel });
    const card = await setUpCard(H);
    const opts = { pin: '1234', only: card.key };
    await tap(H, card);
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS, spare: true });
    const keys = card.qrKeys();
    const D = Math.floor(Date.now() / 1000) + 40 * 86400;
    const gk = card.groupKeys(D);
    const made = await T.W.sendToken(300, { unit: 'sat', sigAll: true, lockTo: gk.P, lockUntil: D, refundTo: gk.R });
    const token = typeof made === 'string' ? made : (made.token || made.text || made.encoded);
    T.W._qr().edit(card.key, (r) => { r.V = keys.V; r.W = keys.W; r.mint = MINT; });
    T.storage.setItem('foxy.flashcard.owed', JSON.stringify([{ id: 'left1', card: card.key, token, kind: 'load', qr: 'cid1', at: 0, unit: 'sat', sats: 300, amount: 300 }]));
    await T.W.cardQrLeftovers(card.key, [], { now: true });
    H.told = [];
    await H.W.cardQrLook(card.key, {});
    await settle(H);
    const w = H.W.cardQrWaiting(card.key);
    ok(w.any && w.verified.sat === 300 && w.owed && w.owed.sat === 300 && w.notes === 1, 'O1  the card’s own phone: a till’s leftovers from the mailbox, filed as owed, are MONEY FOUND: 300', JSON.stringify(w));
    const bal = card.balance();
    card.tap(); const l = await H.W.cardQrLoadFast(card, opts);
    const w2 = H.W.cardQrWaiting(card.key);
    ok(card.balance() - bal === 300 && !w2.any, 'O2  and "Tap to load" with the PIN puts them on; nothing waits after', JSON.stringify({ added: card.balance() - bal, l: l && l.loaded, any: w2.any }));
  }

  console.log(failed ? failed + ' check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
