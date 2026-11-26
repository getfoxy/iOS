'use strict';
/* flashcard-rate-ten.js — the keeper's rule of 2026-11-19 for a card's rate, "10% everywhere", and the red team's proofs against the
 * rule before it, each now refused.
 *
 *     node tests/flashcard-rate-ten.js            (--record writes tests/fixtures/card-rate-vectors.json)
 *
 * Every limit the phone signs that carries a rate (sats to the dollar) carries one whose price is within 10% of the price the keeper last
 * agreed to for that card, up or down (rate x 11 >= agreed x 10 and rate x 9 <= agreed x 10, exactly), the card's own included, or the rate a yes named, whose alert names it in
 * dollars for one bitcoin and which becomes the rate agreed once signed. That holds for the rate written at a visit with nobody asked,
 * a lift, its put-back and a yes to figures that named no rate. A rate signed in a tap is never taken as agreed. With none agreed, only
 * none, on a card that said none. The agreed rate is taken at the first owner's read whichever of the key and the rate comes first.
 *
 *   A  red team main-night F1 (p1-rate-walk-by-lift.js): three withdrawals' lifts and put-backs walked an agreed 1,000 to 64,000
 *   B  red team sweep NEW-1: one lift's yes walked the rate anywhere in one tap; an ordinary yes to one figure took it to 4x
 *   C  red team main-night F4 (p4-no-rate-never-asked.js): a card set up with no price stayed at rate 0 and its owner was never asked
 *   D  red team main-night F5: an unasked rate the phone refused left nobody asked
 *   E  red team sweep LOW, the pegs kept 64 cards: a card pushed out took the rate it held as agreed at its next owner's read
 *   F  the page's model (harness.js `cardGate`) against every case of tests/fixtures/card-rate-vectors.json, which FoxyTests replays
 *      through CardOwner.way (NUT13Tests testThePagesModelAndThePhoneAgreeOnEveryRate): the model and the phone answer each the same
 *   G  the card's own rate is no exception (a card walked before the rule waits for a yes), and the order of the reads
 *   H  review of 6060463c: R1 a device's 9000 to SET_LIMIT_PIN or RESET_CARD moves no anchor, R2 the set-up list, R3 the yes's rate bounds
 */
const fs = require('fs');
const path = require('path');
const { cardGate, cardAuthFor } = require('./harness');
const { funded, newCard, OTHER_WORDS, CHEAP } = require('./flashcard-kit');
const { appOn, vals } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const quiet = console.log;
console.log = (...a) => { const s = a.join(' '); if (!/^\[(foxy|gate)\]/.test(s)) quiet(s); };

const KEY = '02' + '11'.repeat(32);
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
// this phone's owner key for a card in these flows (cardOwnerKey's answer, 04 || X || Y): a claim notes and pegs only for it (B3-H7)
const OWN = '04' + '77'.repeat(64);
const limit = (day, tap, noPin, rate) => u32(day) + u32(tap) + u32(noPin) + '07' + u32(rate);

/* A card of 2.3 read by its owner's phone in the model, as p1 read it: its key, the owner's grant, GET_INFO (59 bytes) with its figures
 * and rate, and its record (a dollar card at https://m.test). The key taken as proved in the tap (AUTH over the phone's nonce, as the
 * page's full read asks it; these keys have no secret here): only a proved card's rate, figures and record are kept (FOXY-HIGH-16).
 * `unproved`: a read that asked no proof. */
function ownerRead(g, key, lim, rate, unproved) {
  const info = Buffer.alloc(59);
  info[16] = 1;
  info.writeUInt32BE(lim.day, 12); info.writeUInt32BE(lim.tap, 30); info.writeUInt32BE(lim.noPin, 34); info.writeUInt32BE(rate, 44);
  const mint = Buffer.from('https://m.test', 'ascii');
  const rec = Buffer.alloc(109 + mint.length);
  rec[1] = 1; rec[2] = 1; rec[77] = 7; rec[87] = 0; rec[105] = mint.length; mint.copy(rec, 106);
  g.saw('b0100000', key + '9000');
  if (!unproved) g.seen.proved = true;
  g.saw('b0450000', '6200');
  g.saw('b0010400', info.toString('hex') + '9000');
  g.saw('b0160000', rec.toString('hex') + '9000');
}
const sign = (g, key, v) => g.allows({ key, label: 'set-limit', nonce: '00', value: v });

const priceAt = (ctx, rate) => { ctx.W.lastPrice = () => (rate ? { rate, at: Date.now(), ageMs: 0 } : null); };
function watched(H, card) {
  const g = H.phone.gate;
  const send = card.send.bind(card);
  card.send = (a) => Promise.resolve(send(a)).then((r) => { g.saw(a, r); return r; });
  // and the phone's sixteen bytes for the card's AUTH in the tap, as the session's link asks them (cardAuthNonce, B3-H7)
  card.authNonce = () => Promise.resolve(g.nonce()).then((n) => { if (!n) throw new Error('no nonce'); return n; });
  return async (fn) => { g.begin(); try { return await fn(); } finally { g.end(); } };
}
const visit = (H, card, tap, price, more) => { card.tap(); return tap(() => H.W.cardLook(card, Object.assign({ mine: true, price }, more || {}))); };

(async () => {
  /* ---- A: main-night F1, the page's model of the rule (as p1 ran it) ------------------------------------------------------------ */
  {
    const g = cardGate();
    let cardRate = 1000;
    const lim = { day: 5000, tap: 500, noPin: 200 };
    const visitOf = (fn) => { g.begin(); ownerRead(g, KEY, lim, cardRate); const r = fn(); g.end(); return r; };
    visitOf(() => null);
    ok(g.agreedOf(KEY) === 1000, 'A  the agreed rate taken at the first owner’s read: 1,000', String(g.agreedOf(KEY)));
    ok(!visitOf(() => sign(g, KEY, limit(5000, 500, 200, 4000))), 'A  control: four times the agreed rate, unasked: refused');
    ok(!visitOf(() => sign(g, KEY, limit(5000, 500, 200, 2000))), 'A  twice the agreed rate, unasked: refused now (half and twice before)');
    ok(visitOf(() => sign(g, KEY, limit(5000, 500, 200, 1111))), 'A  1,111 unasked (a price 10% under the agreed $100,000): signed');
    ok(!visitOf(() => sign(g, KEY, limit(5000, 500, 200, 1112))), 'A  1,112, a sat further: refused');
    ok(visitOf(() => sign(g, KEY, limit(5000, 500, 200, 910))), 'A  910 unasked (a price 9.9% over): signed');
    ok(!visitOf(() => sign(g, KEY, limit(5000, 500, 200, 909))), 'A  909 (a price 10.01% over): refused');
    const walk = [];
    for (let w = 1; w <= 3; w++) {
      g.approve({ label: 'set-limit', lift: true, card: KEY });
      const res = visitOf(() => {
        const a = sign(g, KEY, limit(0, 0, 200, cardRate * 2));
        const b = sign(g, KEY, limit(5000, 500, 200, cardRate * 4));
        if (a && b) cardRate *= 4;
        return { liftSigned: a, putBackSigned: b };
      });
      walk.push(res);
    }
    ok(walk.every((x) => !x.liftSigned && !x.putBackSigned) && cardRate === 1000, 'A  p1: three withdrawals, lift at twice and put-back at four times: none signed, the card stays at 1,000',
       JSON.stringify(walk));
    // what an honest withdrawal still does: the lift and the put-back at the card's own rate
    g.approve({ label: 'set-limit', lift: true, card: KEY });
    const honest = visitOf(() => [sign(g, KEY, limit(0, 0, 200, cardRate)), sign(g, KEY, limit(5000, 500, 200, cardRate))]);
    ok(honest[0] && honest[1], 'A  an honest withdrawal’s lift and put-back at the card’s own rate still sign', JSON.stringify(honest));
    // the most a lift and a put-back reach, withdrawal after withdrawal: 10% of the agreed rate
    for (let w = 1; w <= 5; w++) {
      g.approve({ label: 'set-limit', lift: true, card: KEY });
      const up = Math.floor(cardRate * 1.1);
      const res = visitOf(() => [sign(g, KEY, limit(0, 0, 200, Math.min(up, 1100))), sign(g, KEY, limit(5000, 500, 200, up))]);
      if (res[0] && res[1]) cardRate = up;
    }
    ok(cardRate === 1100 && g.agreedOf(KEY) === 1000, 'A  five withdrawals each reaching for 10% more: the card stops at 1,100, the agreed rate stays 1,000',
       JSON.stringify({ cardRate, agreed: g.agreedOf(KEY) }));
  }

  /* ---- B: sweep NEW-1, the walk in one session under one lift's yes; and an ordinary yes to one figure ------------------------- */
  {
    for (const dir of ['up', 'down']) {
      const g = cardGate();
      g.begin(); ownerRead(g, KEY, { day: 100000, tap: 20000, noPin: 5000 }, 1000); g.end();
      g.approve({ label: 'set-limit', lift: true, card: KEY });
      g.begin(); ownerRead(g, KEY, { day: 100000, tap: 20000, noPin: 5000 }, 1000);
      let rate = 1000, signed = 0;
      for (let i = 0; i < 40; i++) {
        const next = dir === 'up' ? Math.min(4294967295, rate * 2) : Math.max(1, Math.ceil(rate / 2));
        const v = signed % 2 === 0 ? limit(0, 0, 5000, next) : limit(100000, 20000, 5000, next);
        if (!sign(g, KEY, v)) break;
        rate = next; signed += 1;
      }
      g.end();
      ok(signed === 0 && rate === 1000, 'B  NEW-1 ' + dir + ': one lift’s yes, lift and put-back alternating at ' + (dir === 'up' ? 'twice' : 'half') + ' each: the first is refused',
         JSON.stringify({ signed, rate }));
    }
    const g = cardGate();
    g.begin(); ownerRead(g, KEY, { day: 100000, tap: 20000, noPin: 5000 }, 1000); g.end();
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 30000 }, unit: 'usd', card: KEY });
    g.begin(); ownerRead(g, KEY, { day: 100000, tap: 20000, noPin: 5000 }, 1000);
    const a = sign(g, KEY, limit(100000, 20000, 5000, 2000));
    const c = sign(g, KEY, limit(100000, 30000, 5000, 4000));
    const d = sign(g, KEY, limit(100000, 30000, 5000, 1100));
    g.end();
    ok(!a && !c && d && g.agreedOf(KEY) === 1000, 'B  NEW-1 small: unasked 2,000 and a figure’s yes carrying 4,000 refused; the yes signs at 1,100, and 1,100 is not agreed',
       JSON.stringify({ unasked: a, yes4000: c, yes1100: d, agreed: g.agreedOf(KEY) }));
    // the rate written in a tap is no stepping stone: 1,100 then 1,210 in the same tap
    g.begin(); ownerRead(g, KEY, { day: 100000, tap: 30000, noPin: 5000 }, 1000);
    const s1 = sign(g, KEY, limit(100000, 30000, 5000, 1100));
    const s2 = sign(g, KEY, limit(100000, 30000, 5000, 1210));
    g.end();
    ok(s1 && !s2, 'B  1,100 signed, then 1,210 in the same tap refused: a rate signed in a tap is not the card’s, nor agreed', JSON.stringify([s1, s2]));
    // nor across taps: the card holding 1,100 says so, and 1,210 is still 10% past the agreed 1,000
    g.begin(); ownerRead(g, KEY, { day: 100000, tap: 30000, noPin: 5000 }, 1100);
    ok(!sign(g, KEY, limit(100000, 30000, 5000, 1210)) && sign(g, KEY, limit(100000, 30000, 5000, 1100)), 'B  the next tap: 1,210 refused, the card’s own 1,100 signed');
    g.end();
  }

  /* ---- C: main-night F4, a card set up with no price is asked for one once this phone has a price ------------------------------ */
  {
    const H = await funded({ feePpk: 0, units: ['sat', 'usd'] }, 200000);
    priceAt(H, 0);
    const card = newCard(H, undefined, { floorBits: CHEAP });
    const tap = watched(H, card);
    await tap(() => H.W.cardSetUp(card, { pin: '1234', recoverable: true, unit: 'usd', hold: 'both', tapLimit: 500, noPin: 200 }));
    ok(card.state.rate === 0, 'C  set up with no price: the card holds no rate', String(card.state.rate));
    priceAt(H, 100000);
    const asks = [];
    let seen = null;
    for (let v = 0; v < 2; v++) { seen = await visit(H, card, tap, 100000); asks.push(seen.rateAsk || 0); }
    ok(asks.every((x) => x === 1000) && card.state.rate === 0 && H.phone.gate.declined.length === 0, 'C  each owner’s visit at $100,000 asks for 1,000 and writes nothing unasked',
       JSON.stringify({ asks, rate: card.state.rate }));
    const a = appOn(H, { screen: 'flashcard' });
    a.fcShow(seen);
    const notes = vals(a).fcNotes.map((n) => n.text);
    ok(notes.includes('This card doesn’t have a Bitcoin price yet. Press here, then tap your card.'), 'C  its screen says it has no Bitcoin price yet', notes.join(' | '));
    await H.W.cardApprove({ label: 'set-limit', rate: 1000, card: card.key });
    const after = await visit(H, card, tap, 100000, { rate: 1000 });
    ok(card.state.rate === 1000 && !(after.rateAsk > 0) && H.phone.gate.agreedOf(card.key) === 1000 && Number(H.W.cardsKnown()[card.key].rateAgreed) === 1000,
       'C  after the owner’s yes the card holds 1,000, agreed on the row and on the phone', JSON.stringify({ rate: card.state.rate, phone: H.phone.gate.agreedOf(card.key) }));
    // with no fresh price, nothing is asked: there is no rate to ask about
    const H2 = await funded({ feePpk: 0, units: ['sat', 'usd'] }, 0);
    priceAt(H2, 0);
    const card2 = newCard(H2, undefined, { floorBits: CHEAP });
    const tap2 = watched(H2, card2);
    await tap2(() => H2.W.cardSetUp(card2, { pin: '1234', recoverable: true, unit: 'usd', tapLimit: 500, noPin: 200 }));
    const none = await visit(H2, card2, tap2, 0);
    ok(!(none.rateAsk > 0), 'C  with no fresh price, nothing to ask', String(none.rateAsk));
  }

  /* ---- D: main-night F5, a rate the phone declined is asked about; the phone's agreed rate and the row's come back together ----- */
  {
    const H = await funded({ feePpk: 0, units: ['sat', 'usd'] }, 0);
    priceAt(H, 100000);
    const card = newCard(H, undefined, { floorBits: CHEAP });
    const tap = watched(H, card);
    await tap(() => H.W.cardSetUp(card, { pin: '1234', recoverable: true, unit: 'usd', tapLimit: 500, noPin: 200, price: 100000 }));
    // the phone's agreed rate moved where this row did not see it (another flow's yes, say): the row says 1,000, the phone 1,300
    H.phone.gate.pegs.forEach((p) => { if (p.card === card.key) p.rate = 1300; });
    const c = await visit(H, card, tap, 95000);
    ok(card.state.rate === 1000 && H.phone.gate.declined.length === 1 && c.rateAsk === 1052, 'D  1,052 unasked: within 10% of the row’s 1,000, past the phone’s 1,300: declined, and the owner is asked',
       JSON.stringify({ rate: card.state.rate, declined: H.phone.gate.declined.length, ask: c.rateAsk }));
    await H.W.cardApprove({ label: 'set-limit', rate: c.rateAsk, card: card.key });
    await visit(H, card, tap, 95000, { rate: c.rateAsk });
    ok(card.state.rate === 1052 && H.phone.gate.agreedOf(card.key) === 1052 && Number(H.W.cardsKnown()[card.key].rateAgreed) === 1052, 'D  the yes: 1,052 written, and agreed on both',
       JSON.stringify({ rate: card.state.rate, phone: H.phone.gate.agreedOf(card.key) }));
    // a yes to the rate the card already holds is written and used, so the phone takes it as agreed too
    H.phone.gate.pegs.forEach((p) => { if (p.card === card.key) p.rate = 2000; });
    await H.W.cardApprove({ label: 'set-limit', rate: 1052, card: card.key });
    await visit(H, card, tap, 95000, { rate: 1052 });
    ok(H.phone.gate.agreedOf(card.key) === 1052, 'D  a yes to the card’s own rate makes it the phone’s agreed one as well', String(H.phone.gate.agreedOf(card.key)));
  }

  /* ---- E: sweep LOW, the pegs pushed out by other cards: the rate the card holds is not taken back as agreed ------------------- */
  {
    const H = await funded({ feePpk: 0, units: ['sat', 'usd'] }, 0);
    priceAt(H, 100000);
    const card = newCard(H, undefined, { floorBits: CHEAP });
    const tap = watched(H, card);
    await tap(() => H.W.cardSetUp(card, { pin: '1234', recoverable: true, unit: 'usd', tapLimit: 500, noPin: 200, price: 100000 }));
    await visit(H, card, tap, 92000);
    ok(card.state.rate === 1086 && H.phone.gate.agreedOf(card.key) === 1000, 'E  an honest visit: 1,086, agreed still 1,000', String(card.state.rate));
    // 600 other cards read by this phone's owner (a relay's made-up keys, say): the rates read fill the pegs, and push nothing out
    const g = H.phone.gate;
    const fake = (n) => '02' + ('0000' + n.toString(16)).slice(-4) + '33'.repeat(30);
    for (let n = 0; n < 600; n++) { g.begin(); ownerRead(g, fake(n), { day: 0, tap: 500, noPin: 200 }, 1); g.end(); }
    ok(g.pegs.length === 512 && g.agreedOf(card.key) === 1000, 'E  600 others read: 511 of their rates kept and this card’s agreed rate stays (a read takes one only with room)',
       JSON.stringify({ kept: g.pegs.length, agreed: g.agreedOf(card.key) }));
    // a device answering 9000 to SET_LIMIT_PIN under keys that say they have an owner pegs nothing (review R1)
    for (let n = 0; n < 600; n++) { g.begin(); g.saw('b0100000', fake(2000 + n) + '9000'); g.saw('b033000011' + limit(0, 500, 200, 1000), '9000'); g.end(); }
    ok(g.agreedOf(card.key) === 1000 && !g.pegs.some((p) => p.card === fake(2000)),
       'E  600 SET_LIMIT_PIN answered 9000 outside a set-up: nothing pegged', String(g.pegs.length));
    /* 512 others set up (each saying it has no owner, then a SET_LIMIT_PIN the phone saw, with its rate, then the claim, each key proved
     * by AUTH in its own tap, over the phone's nonce: B3-H7): those do push it out */
    const ownerless = Buffer.alloc(59); ownerless[16] = 0;
    for (let n = 0; n < 512; n++) {
      g.begin();
      g.saw('b0100000', fake(1000 + n) + '9000');
      g.seen.proved = true;
      g.saw('b0010400', ownerless.toString('hex') + '9000');
      g.saw('b033000011' + limit(0, 500, 200, 1000), '9000');
      // the claim, with this phone's own owner key for the card (cardOwnerKey's, noted: B3-H7)
      g.ownerKey(fake(1000 + n), OWN);
      g.saw('b043000041' + OWN, '9000');
      g.end();
    }
    ok(g.pegs.length === 512 && g.agreedOf(card.key) === 0, 'E  512 others kept: this card’s agreed rate is pushed out', String(g.pegs.length));
    const c = await visit(H, card, tap, 95000);
    ok(g.agreedOf(card.key) === 0, 'E  its next owner’s read does not take the 1,086 it holds as agreed (the pegs are full)', String(g.agreedOf(card.key)));
    ok(card.state.rate === 1086 && c.rateAsk === 1052 && g.declined.length === 1, 'E  1,052 unasked is declined (the row would allow it) and the owner is asked',
       JSON.stringify({ rate: card.state.rate, ask: c.rateAsk, declined: g.declined.length }));
    const roomy = cardGate();
    roomy.seen.proved = true;
    ok(g.seedsAgreed('02' + '44'.repeat(32), 1000) === false && roomy.seedsAgreed('02' + '44'.repeat(32), 1000) === true,
       'E  with room, a card’s first owner’s read still takes its rate as agreed (an older card)');
  }

  /* ---- G: the card's own rate is no exception; the agreed rate is taken whichever read comes first ---------------------------- */
  {
    const g = cardGate();
    const lim = { day: 5000, tap: 500, noPin: 200 };
    g.begin(); ownerRead(g, KEY, lim, 1000); g.end();
    // a card walked before this rule: it says 15,000 to a phone that agreed 1,000
    g.begin(); ownerRead(g, KEY, lim, 15000);
    const own = sign(g, KEY, limit(5000, 500, 200, 15000));
    g.end();
    g.approve({ label: 'set-limit', lift: true, card: KEY });
    g.begin(); ownerRead(g, KEY, lim, 15000);
    const lift = sign(g, KEY, limit(0, 0, 200, 15000));
    g.end();
    ok(!own && !lift && g.agreedOf(KEY) === 1000, 'G  a card walked to 15,000: its own rate written again, or in a lift, is refused; it waits for the keeper’s yes',
       JSON.stringify({ own, lift }));
    g.approve({ label: 'set-limit', rate: 15000, card: KEY });
    g.begin(); ownerRead(g, KEY, lim, 15000);
    const yes = sign(g, KEY, limit(5000, 500, 200, 15000));
    g.end();
    ok(yes && g.agreedOf(KEY) === 15000, 'G  the keeper’s yes to 15,000 signs it and makes it the agreed rate', String(g.agreedOf(KEY)));
    // its page: the read at a price that wants exactly the walked rate still asks
    const H = await funded({ feePpk: 0, units: ['sat', 'usd'] }, 0);
    priceAt(H, 100000);
    const card = newCard(H, undefined, { floorBits: CHEAP });
    const tap = watched(H, card);
    await tap(() => H.W.cardSetUp(card, { pin: '1234', recoverable: true, unit: 'usd', tapLimit: 500, noPin: 200, price: 100000 }));
    card.state.rate = 1562;
    const c = await visit(H, card, tap, 63980);
    ok(card.state.rate === 1562 && c.rateAsk === 1562 && H.phone.gate.declined.length === 0, 'G  page: a card holding 1,562 against an agreed 1,000, at the price that wants 1,562: nothing written, its owner asked',
       JSON.stringify({ rate: card.state.rate, ask: c.rateAsk }));
    // the order of the reads: GET_INFO (the rate, after the grant) before GET_KEY
    const o = cardGate();
    o.begin();
    const info = Buffer.alloc(59); info[16] = 1; info.writeUInt32BE(5000, 12); info.writeUInt32BE(500, 30); info.writeUInt32BE(200, 34); info.writeUInt32BE(1000, 44);
    o.saw('b0450000', '6200');
    o.saw('b0010400', info.toString('hex') + '9000');
    // (its key a real one, proved after it as the page's full read does: the rate said before the proof is taken at the proof)
    const real = cardAuthFor(0x11n);
    o.saw('b0100000', real.key + '9000');
    const proof = cardAuthFor(0x11n, undefined, o.nonce());
    o.saw(proof.apdu, proof.answer);
    o.end();
    ok(o.agreedOf(real.key) === 1000, 'G  the rate read before the key is taken as agreed all the same', String(o.agreedOf(real.key)));
    // and a read after a rate was signed in the tap is not
    const q = cardGate();
    q.begin(); ownerRead(q, KEY, lim, 0);
    q.approve({ label: 'set-limit', rate: 900, card: KEY });
    q.end();
    q.begin(); ownerRead(q, KEY, lim, 0);
    const first = sign(q, KEY, limit(5000, 500, 200, 900));
    q.pegs = [];
    ownerRead(q, KEY, lim, 900);
    q.end();
    ok(first && q.agreedOf(KEY) === 0, 'G  a rate read after one was signed in the same tap is not taken as agreed', String(q.agreedOf(KEY)));
  }

  /* ---- H: review of 6060463c, R1 (p1-device-repegs-anchor.js) and R2: a device answering 9000 moves no anchor ---------------- */
  {
    const pinSet = (v) => 'b0330000' + (v.length / 2).toString(16).padStart(2, '0') + v;
    const g = cardGate();
    /* the keeper's set-up: the card says it has no owner, and its key never took one here; it proves its key (AUTH); the holder's numbers
     * and rate 1,000, held until the card takes this phone as its owner (the claim, SET_OWNER P1 = 0), and pegged then (red team
     * 2026-11-23 H3) */
    const real = cardAuthFor(77n);
    // the card's AUTH in this tap, over the sixteen bytes the phone hands out for it (cardAuthNonce, `nonce`: B3-H7)
    const prove = (gate, auth) => { const a = cardAuthFor(auth.k, auth.signer, gate.nonce()); gate.saw(a.apdu, a.answer); };
    const setUp = (gate, auth, claim) => {
      gate.begin(); gate.saw('b0100000', auth.key + '9000'); prove(gate, auth); gate.saw('b0010400', Buffer.alloc(59).toString('hex') + '9000');
      gate.saw(pinSet(limit(0, 500, 200, 1000) + '01'), '9000');
      ok(gate.agreedOf(auth.key) === 0, 'H  H3: nothing pegged at the SET_LIMIT_PIN\u2019s 9000 itself');
      // the claim, with this phone's own owner key for the card (cardOwnerKey's, noted: B3-H7)
      gate.ownerKey(auth.key, OWN);
      if (claim) gate.saw('b043000041' + OWN, '9000');
      gate.end();
    };
    const unclaimed = cardGate();
    setUp(unclaimed, real, false);
    ok(unclaimed.agreedOf(real.key) === 0 && !unclaimed.pegs.length, 'H  H3: a set-up cut short before the claim pegs nothing');
    const unproved = cardGate();
    setUp(unproved, cardAuthFor(77n, 78n), true);
    ok(unproved.agreedOf(real.key) === 0 && !unproved.pegs.length, 'H  H3: a device that cannot prove the key pegs nothing at its claim', JSON.stringify(unproved.pegs));
    setUp(g, real, true);
    ok(g.agreedOf(real.key) === 1000, 'H  the set-up\u2019s SET_LIMIT_PIN pegs its rate at the claim of a card that proved its key: 1,000');
    /* B3-H7 (external audit 2026-11-23): only numbers the keeper can set here are pegged at the claim, each figure 0 to 999,999,999 and
     * the rate 100 to 20,000 sats a dollar; and a rate said at an owner's read outside them is not taken as agreed */
    [[limit(0, 1e9, 200, 1000), 'a figure past the keypad\u2019s nine digits'], [limit(0, 500, 0xffffffff, 1000), '0xFFFFFFFF without a PIN'],
     [limit(0, 500, 200, 99), 'a rate under 100'], [limit(0, 500, 200, 20001), 'a rate over 20,000']].forEach(([v, why]) => {
      const b = cardGate();
      b.begin(); b.saw('b0100000', real.key + '9000'); prove(b, real); b.saw('b0010400', Buffer.alloc(59).toString('hex') + '9000');
      b.saw(pinSet(v + '01'), '9000'); b.ownerKey(real.key, OWN); b.saw('b043000041' + OWN, '9000'); b.end();
      ok(!b.pegs.length, 'H  B3-H7: ' + why + ' pegs nothing at the claim', JSON.stringify(b.pegs));
    });
    /* B3-H7: a claim that gave the card another owner key than this phone's for it (or with none derived here) makes the card somebody
     * else's: not noted as set up here, and nothing pegged */
    [[OWN.slice(0, -2) + '78', 'another owner key'], [null, 'no owner key derived for it here']].forEach(([mine, why]) => {
      const b = cardGate();
      b.begin(); b.saw('b0100000', real.key + '9000'); prove(b, real); b.saw('b0010400', Buffer.alloc(59).toString('hex') + '9000');
      b.saw(pinSet(limit(0, 500, 200, 1000) + '01'), '9000');
      if (mine) b.ownerKey(real.key, mine);
      b.saw('b043000041' + OWN, '9000'); b.end();
      ok(!b.pegs.length && !b.setUp.includes(real.key), 'H  B3-H7: a claim with ' + why + ' is not noted as set up, and pegs nothing', JSON.stringify({ pegs: b.pegs, setUp: b.setUp }));
    });
    /* B3-H7: the card's own genuine proof over bytes the page chose (no nonce from the phone), or a proof from an earlier tap, pegs
     * nothing at the claim: only a proof in the claim's own tap, over the phone's own nonce, does */
    {
      const b = cardGate();
      b.begin(); b.saw('b0100000', real.key + '9000'); b.saw(real.apdu, real.answer); b.saw('b0010400', Buffer.alloc(59).toString('hex') + '9000');
      b.saw(pinSet(limit(0, 500, 200, 1000) + '01'), '9000'); b.ownerKey(real.key, OWN); b.saw('b043000041' + OWN, '9000'); b.end();
      ok(!b.pegs.length, 'H  B3-H7: a proof over the page\u2019s own bytes pegs nothing at the claim', JSON.stringify(b.pegs));
      const e = cardGate();
      e.begin(); e.saw('b0100000', real.key + '9000'); prove(e, real); e.end();
      e.begin(); e.saw('b0100000', real.key + '9000'); e.saw('b0010400', Buffer.alloc(59).toString('hex') + '9000');
      e.saw(pinSet(limit(0, 500, 200, 1000) + '01'), '9000'); e.ownerKey(real.key, OWN); e.saw('b043000041' + OWN, '9000'); e.end();
      ok(!e.pegs.length, 'H  B3-H7: a proof from an earlier tap pegs nothing at this tap\u2019s claim', JSON.stringify(e.pegs));
      const r2 = cardGate();
      r2.begin(); r2.saw('b0100000', real.key + '9000'); const n1 = r2.nonce(); const a1 = cardAuthFor(77n, undefined, n1); r2.saw(a1.apdu, a1.answer);
      r2.saw(a1.apdu, a1.answer); r2.end();
      r2.begin(); r2.saw('b0100000', real.key + '9000'); r2.nonce(); r2.saw(a1.apdu, a1.answer);
      ok(r2.seen.proved === false, 'H  B3-H7: a recorded proof replayed in a later tap, over that tap\u2019s new nonce, proves nothing');
      r2.end();
    }
    // (each over a card that proved its key in the tap: an unproved one's rate is never taken, FOXY-HIGH-16)
    const provedGate = () => { const x = cardGate(); x.seen.proved = true; return x; };
    ok(provedGate().seedsAgreed('02' + '44'.repeat(32), 99) === false && provedGate().seedsAgreed('02' + '44'.repeat(32), 20001) === false
       && provedGate().seedsAgreed('02' + '44'.repeat(32), 100) === true && provedGate().seedsAgreed('02' + '44'.repeat(32), 20000) === true
       && cardGate().seedsAgreed('02' + '44'.repeat(32), 1000) === false,
       'H  B3-H7: a rate said outside 100 to 20,000 is not taken as agreed');
    g.pegs.forEach((p) => { if (p.card === real.key) p.card = KEY; });
    g.setUp.push(KEY);
    // a device giving the card's key and answering 9000 to a SET_LIMIT_PIN, then to a RESET_CARD nobody signed
    const device = (apdus) => { g.begin(); g.saw('b0100000', KEY + '9000'); apdus.forEach((a) => g.saw(a, '9000')); g.end(); };
    device([pinSet(limit(0, 0, 1e9, 1900) + '01')]);
    ok(g.agreedOf(KEY) === 1000 && JSON.stringify(g.pegs.find((p) => p.card === KEY).figures) === JSON.stringify({ day: 0, tap: 500, noPin: 200 }),
       'H  R1: a device\u2019s SET_LIMIT_PIN answered 9000 outside a set-up pegs nothing', JSON.stringify(g.pegs));
    device(['b0510000']);
    ok(g.agreedOf(KEY) === 1000 && g.setUp.includes(KEY), 'H  R1: a RESET_CARD answered 9000 that this phone did not sign forgets nothing');
    // a reset this phone signed in the tap (the keeper's yes), then the card's 9000: forgotten
    g.approve({ label: 'reset', value: '', card: KEY });
    g.begin(); ownerRead(g, KEY, { day: 5000, tap: 500, noPin: 200 }, 1000);
    const signed = g.allows({ key: KEY, label: 'reset', nonce: '00', value: '' });
    g.saw('b0510000', '9000');
    g.end();
    ok(signed && g.agreedOf(KEY) === 0 && !g.setUp.includes(KEY), 'H  a reset signed and answered 9000 forgets the card', JSON.stringify({ signed, agreed: g.agreedOf(KEY) }));
    // R2: 512 others set up do not push the keeper's card out of the set-up list; the 513th is refused
    const s2 = cardGate();
    s2.setUp = [KEY];
    let kept = 0;
    for (let n = 0; n < 520; n++) if (s2.keepSetUp('03' + ('0000' + n.toString(16)).slice(-4) + '44'.repeat(30))) kept += 1;
    ok(s2.setUp.length === 512 && s2.setUp[0] === KEY && kept === 511, 'H  R2: the set-up list full, the keeper\u2019s card stays and new keys are refused', String(kept));
    // R3: a yes may name only a rate from the page's own price check, 100 to 20,000 sats a dollar ($1,000,000 to $5,000)
    ok(s2.approve({ label: 'set-limit', rate: 4294967295 }) === false && s2.approve({ label: 'set-limit', rate: 99 }) === false
       && s2.approve({ label: 'set-limit', rate: 20001 }) === false && s2.approve({ label: 'set-limit', rate: 100 }) !== false,
       'H  R3: a yes to a rate outside $5,000 to $1,000,000 is refused');
    /* red team 2026-11-22 H3: a phone restored from the words keeps no list of the cards it set up. A device giving the card's key,
     * saying it has no owner and answering 9000 to a SET_LIMIT_PIN of 0, 0, 0, then to the claim, pegs nothing: it never proved the key
     * (red team 2026-11-23 H3). At the real card's next tap, a limit turning every figure off is not signed unasked, and a second such
     * answer pegs nothing either */
    const r = cardGate();
    const fake = (v) => { r.begin(); r.saw('b0100000', KEY + '9000'); r.saw('b0010400', Buffer.alloc(59).toString('hex') + '9000'); r.saw(pinSet(v), '9000'); r.ownerKey(KEY, OWN); r.saw('b043000041' + OWN, '9000'); r.end(); };
    fake(limit(0, 0, 0, 1000) + '01');
    const poisoned = JSON.stringify((r.pegs.find((p) => p.card === KEY) || {}).figures);
    ok(poisoned === undefined, 'H  H3: the device\u2019s answer and claim peg nothing (it never proved the key)', String(poisoned));
    r.begin(); ownerRead(r, KEY, { day: 5000, tap: 500, noPin: 200 }, 1000); r.seen.unit = 0;
    const allOff = sign(r, KEY, limit(0, 0, 0, 1000));
    r.end();
    ok(!allOff, 'H  H3: on the real card\u2019s next tap, a limit turning every figure off is not signed unasked');
    r.begin(); ownerRead(r, KEY, { day: 0, tap: 0, noPin: 0 }, 1000); r.seen.unit = 0;
    const stillOff = sign(r, KEY, limit(0, 0, 0, 1000));
    r.end();
    /* AND-H10: the first owner's read kept the card's figures (5,000 / 500 / 200) as the keeper's. A tap whose GET_INFO says every figure
     * is off (a relay rewriting it) has the same limit, off, asked of the keeper: what the card says in a tap is not the keeper's */
    ok(!stillOff, 'H  AND-H10: a card that now says its figures are off is not written off unasked: the kept figures are the keeper\u2019s');
    fake(limit(9e8, 9e8, 9e8, 1000) + '01');
    const keptFigs = (r.pegs.find((p) => p.card === KEY) || {}).held || {};
    ok(keptFigs.day === 5000 && keptFigs.tap === 500 && keptFigs.noPin === 200,
       'H  H3: a second SET_LIMIT_PIN and claim answered 9000 peg nothing either: the figures kept are the real card\u2019s', JSON.stringify(r.pegs));
    /* AND-H10, the relay at an owner visit: an honest visit kept the figures, then a GET_INFO rewritten to 0/0/0 or to 0x7FFFFFFF each,
     * on a bitcoin card and a dollar card: the routine rate update carrying those figures signs nothing unasked, and the honest one does */
    for (const unit of [0, 1]) {
      const h = cardGate();
      h.begin(); ownerRead(h, KEY, { day: 100000, tap: 5000, noPin: 2000 }, 1000); h.seen.unit = unit; h.end();
      const relayed = (lim) => { h.begin(); ownerRead(h, KEY, lim, 1000); h.seen.unit = unit; const r2 = sign(h, KEY, limit(lim.day, lim.tap, lim.noPin, 1010)); h.end(); return r2; };
      ok(!relayed({ day: 0, tap: 0, noPin: 0 }), 'H  AND-H10: unit ' + unit + ', a relayed GET_INFO of 0/0/0: every limit off is not signed unasked');
      ok(!relayed({ day: 0x7FFFFFFF, tap: 0x7FFFFFFF, noPin: 0x7FFFFFFF }), 'H  AND-H10: unit ' + unit + ', 0x7FFFFFFF each is not signed unasked');
      ok(relayed({ day: 100000, tap: 5000, noPin: 2000 }), 'H  AND-H10: unit ' + unit + ', the honest card\u2019s routine rate update is signed unasked');
    }
    // GET_KEY changed mid-tap: nothing the first card said is the second's
    const k2 = '03' + '22'.repeat(32);
    const m = cardGate();
    m.begin(); ownerRead(m, KEY, { day: 100000, tap: 5000, noPin: 2000 }, 1000); m.saw('b0100000', k2 + '9000');
    ok(m.seen.key === k2 && !m.seen.limits && !m.seen.granted && m.seen.said == null, 'H  AND-H10: a second key in the tap starts the seen card afresh', JSON.stringify(m.seen));
    m.end();
  }

  /* ---- F: the model and the phone, case by case ------------------------------------------------------------------------------- */
  {
    const fix = path.join(__dirname, 'fixtures', 'card-rate-vectors.json');
    const v = vectors();
    if (process.argv.includes('--record')) {
      fs.writeFileSync(fix, JSON.stringify(v).replace(/\],\[/g, '],\n[') + '\n');
      quiet('wrote ' + fix + ' (' + v.cases.length + ' cases)');
    } else {
      const kept = JSON.parse(fs.readFileSync(fix, 'utf8'));
      ok(JSON.stringify(kept) === JSON.stringify(v), 'F  tests/fixtures/card-rate-vectors.json holds what the model answers now (run with --record after a change)',
         kept.cases.length + ' cases kept, ' + v.cases.length + ' now');
    }
    const ways = {};
    v.cases.forEach((c) => { ways[c[6]] = (ways[c[6]] || 0) + 1; });
    ok(Object.keys(ways).length === 5, 'F  every way is in the cases: ' + JSON.stringify(ways));
  }

  /* ---- I: B3-H7 through the phone's own card session (flashcard-kit.js): a set-up's AUTH over the phone's nonce pegs at the claim; a
   * phone with no such step (`noAuthNonce`) still sets the card up and notes it, the page saying its proof is its own, nothing is pegged at
   * the claim, and the card's figures and rate are taken at the owner's read after it ------------------------------------------------------ */
  {
    const warned = [];
    const warn = console.warn;
    console.warn = (...a) => { warned.push(a.join(' ')); };
    try {
      const setUpVia = async (noNonce) => {
        const H = await funded({ feePpk: 0, units: ['sat', 'usd'] }, 0);
        priceAt(H, 100000);
        const card = newCard(H, undefined, { floorBits: CHEAP });
        H.nfc = card;
        H.noAuthNonce = noNonce;
        warned.length = 0;
        const set = await H.W.cardSession('Hold the card.', (link) => H.W.cardSetUp(link, { pin: '1234', recoverable: true, unit: 'usd', tapLimit: 500, noPin: 200, price: 100000 }))
          .then(() => true, (e) => String((e && e.message) || e));
        return { H, card, set, g: H.phone.gate };
      };
      const a = await setUpVia(false);
      const pa = a.g.pegs.find((p) => p.card === a.card.key);
      ok(a.set === true && a.g.setUp.includes(a.card.key) && pa && pa.rate === 1000 && pa.figures.tap === 500 && pa.figures.noPin === 200
         && !warned.some((w) => /no nonce from the phone/.test(w)),
         'I  B3-H7: a set-up through the phone\u2019s session, its AUTH over the phone\u2019s nonce: noted and pegged at the claim', JSON.stringify({ set: a.set, peg: pa }));
      const b = await setUpVia(true);
      /* nothing of the keeper's pegged at the claim (no set figures); and since FOXY-HIGH-16 nothing taken at the read after it either: a
       * card that never proved its key over the phone's nonce has none of its own answers kept as the keeper's */
      const pb = b.g.pegs.find((p) => p.card === b.card.key);
      ok(b.set === true && b.card.state.owner && b.g.setUp.includes(b.card.key) && (!pb || Object.keys(pb.figures || {}).length === 0),
         'I  B3-H7: a phone with no nonce step: the set-up still completes and the card is noted as set up, no figures pegged at the claim',
         JSON.stringify({ set: b.set, peg: pb }));
      ok(warned.some((w) => /no nonce from the phone; this proof is the page/.test(w)), 'I  B3-H7: and the page says its proof is its own', JSON.stringify(warned));
      ok(!pb || (!(pb.rate > 0) && !pb.held),
         'I  FOXY-HIGH-16: nor are its figures and rate taken later from its unproved reads: a limit written for it asks the keeper', JSON.stringify(pb));
    } finally {
      console.warn = warn;
    }
  }

  console.log('\n' + (failed ? failed + ' flashcard-rate-ten check(s) failed' : 'all flashcard-rate-ten checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { quiet('THREW ' + ((e && e.stack) || e)); process.exit(1); });

/* The cases, compact: tables of seen states, yes sets, kept lifts and pegs, and each case as [seen, yeses, lifts, pegs, shape, rate, way].
 * The phone builds each the same way (NUT13Tests testThePagesModelAndThePhoneAgreeOnEveryRate). Rates around 10% of the agreed one and
 * the card's own, with none agreed, 1,000 agreed and an agreed rate near the 32-bit top. */
function vectors() {
  const key = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const other = '03' + '22'.repeat(32);
  const full = { day: 1000, tap: 200, noPin: 50 }, lifted = { day: 0, tap: 0, noPin: 50 };
  const shapes = {
    own: (r) => limit(1000, 200, 50, r),
    lift: (r) => limit(0, 0, 50, r),
    tap: (r) => limit(1000, 700, 50, r),
    repeg: (r) => limit(1000, 400, 50, r),
    short: () => u32(1000) + u32(200) + u32(50),
  };
  const shapeNames = Object.keys(shapes);
  const out = { key, shapes: shapeNames, seens: [], yeses: [], lifts: [[], [{ card: key, from: full }]], pegs: [], cases: [], seeds: [], saws: [], refused: [] };
  const top = 4294967295;
  const cap = (n) => Math.max(0, Math.min(top, Math.floor(n)));
  const inRange = (n) => Math.max(100, Math.min(20000, Math.floor(n)));
  for (const agreed of [0, 1000, 20000, 4000000000]) {
    const B = agreed || 1000;
    // the agreed rate alone; and on a bitcoin card, with the one payment's figure pegged at 300 sats (CardOwner.repegged)
    // and with every figure pegged at 0, turned off, which never lets a 0 through unasked (red team 2026-11-22 H3)
    const pegSets = [agreed ? [{ card: key, rate: agreed }] : [], [{ card: key, rate: agreed || undefined, figures: { tap: 300 } }],
      [{ card: key, rate: agreed || undefined, figures: { day: 0, tap: 0, noPin: 0 } }],
      // and the card's figures held as it had them at its first owner's read, on either unit: what a limit with nobody asked is held to (AND-H10)
      [{ card: key, rate: agreed || undefined, held: { day: 1000, tap: 200, noPin: 50 } }]].map((x) => out.pegs.push(x) - 1);
    const yesSets = [
      [],
      [{ label: 'set-limit', lift: true, card: key }],
      [{ label: 'set-limit', figures: ['tap'], numbers: { tap: 700 }, unit: 'usd', card: key }],
      [{ label: 'set-limit', figures: ['tap'], numbers: { tap: 700 }, unit: 'usd', card: key, rate: inRange(B * 2) }],
      [{ label: 'set-limit', rate: inRange(B + B / 20), card: key }],
    ];
    const yesIdx = yesSets.map((y) => out.yeses.push(y) - 1);
    const rates = [...new Set([0, 1, B, Math.floor(B * 10 / 11), Math.ceil(B * 10 / 11), Math.ceil(B * 10 / 11) - 1, Math.floor(B * 10 / 9), Math.floor(B * 10 / 9) + 1,
      B + Math.floor(B / 20), B * 2, Math.floor(B / 2), top].map(cap))];
    const states = [];
    for (const [limits, liftIdx] of [[full, 0], [lifted, 1], [full, 1]]) {
      for (const said of [null, 0, B, cap(B * 2)]) states.push([{ key, limits, rate: said, said, unit: 1, budget: 7, window: 0, owned: true }, liftIdx]);
    }
    // a bitcoin card; and a tap where a rate was signed after the card said its own (`rate` then differs from `said`)
    states.push([{ key, limits: full, rate: B, said: B, unit: 0, budget: 7, window: 0, owned: true }, 0]);
    states.push([{ key, limits: full, rate: cap(B * 10 / 9), said: B, rateSigned: true, unit: 1, budget: 7, window: 0, owned: true }, 0]);
    states.push([{ key, limits: full, rate: B, said: cap(B * 2), rateSigned: true, unit: 0, budget: 7, window: 0, owned: true }, 0]);
    for (const [seen, liftIdx] of states) {
      const seenIdx = out.seens.push(seen) - 1;
      for (const pegIdx of (seen.unit === 0 ? pegSets : [pegSets[0], pegSets[3]])) {
        for (const yi of yesIdx) {
          for (const shape of shapeNames) {
            if (shape === 'repeg' && seen.unit !== 0) continue;
            for (const r of (shape === 'short' ? [0] : rates)) {
              const g = cardGate();
              out.yeses[yi].forEach((b) => g.approve(b));
              g.begin();
              // (a card that proved its key in this tap, as the replay holds it: NUT13Tests, FOXY-HIGH-16)
              Object.assign(g.seen, seen, { limits: Object.assign({}, seen.limits), granted: true, proved: true });
              g.pegs = out.pegs[pegIdx].map((p) => Object.assign({ card: p.card, figures: Object.assign({}, p.figures || {}) }, p.held ? { held: Object.assign({}, p.held) } : {},
                                                                 p.rate ? { rate: p.rate } : {}));
              g.lifts = out.lifts[liftIdx].map((l) => ({ card: l.card, from: Object.assign({}, l.from) }));
              const way = g.way({ key, label: 'set-limit', nonce: '00', value: shapes[shape](r) }) || 'none';
              out.cases.push([seenIdx, yi, liftIdx, pegIdx, shapeNames.indexOf(shape), r, way]);
            }
          }
        }
      }
    }
  }
  // whether a card's rate at an owner's read is taken as agreed: with room, none agreed and a rate; never with the pegs full
  for (const [filler, agreed, rate] of [[0, 0, 1000], [0, 0, 0], [0, 1000, 1200], [511, 0, 1000], [512, 0, 1000], [512, 1000, 1000]]) {
    const g = cardGate();
    g.pegs = [];
    for (let n = 0; n < filler; n++) g.pegs.push({ card: '02' + ('0000' + n.toString(16)).slice(-4) + '33'.repeat(30), figures: {}, rate: 1 });
    if (agreed) g.pegs.push({ card: key, figures: {}, rate: agreed });
    // (a card that proved its key in this tap, as the replay holds it: FOXY-HIGH-16)
    g.seen.proved = true;
    out.seeds.push([filler, agreed, rate, g.seedsAgreed(key, rate)]);
  }
  /* what a SET_LIMIT_PIN and a RESET_CARD answered 9000 do (CardOwner.pegsAtSetUp then pegsAtClaim, dropsAtReset), as the model's own `saw` does them:
   * [unowned, setUpBefore, reset signed for (null, the key, another), pegs at the set-up, drops at the reset, a peg kept for the key before] */
  for (const unowned of [false, true]) {
    for (const setUpBefore of [false, true]) {
      for (const resetFor of [null, key, other]) {
       for (const keptBefore of [false, true]) {
        const g = cardGate();
        g.begin();
        Object.assign(g.seen, { key, unowned, setUpBefore, resetSigned: resetFor });
        if (keptBefore) g.pegs = [{ card: key, figures: {}, rate: 555 }];
        g.saw('b033000011' + limit(0, 500, 200, 1000), '9000');
        // held until the claim of a card that proved its key, and pegged there (CardOwner.pegsAtClaim, red team 2026-11-23 H3)
        g.seen.proved = true;
        // the claim, with this phone's own owner key for the card (B3-H7)
        g.ownerKey(key, OWN);
        g.saw('b043000041' + OWN, '9000');
        const pegged = g.agreedOf(key) === 1000;
        g.pegs = [{ card: key, figures: {}, rate: 777 }];
        g.setUp = [key];
        g.saw('b0510000', '9000');
        const dropped = g.agreedOf(key) === 0 && !g.setUp.includes(key);
        out.saws.push([unowned, setUpBefore, resetFor === null ? 0 : resetFor === key ? 1 : 2, pegged, dropped, keptBefore]);
       }
      }
    }
  }
  // yeses the phone refuses to ask, and the model to keep: a rate of 0, negative, a fraction, a string, or outside $5,000 to $1,000,000
  for (const rate of [0, -1000, 1000.5, '1000', 99, 20001, 4294967295]) {
    const body = { label: 'set-limit', rate, card: key };
    const g = cardGate();
    out.refused.push([body, g.approve(body) === false && g.approvals.length === 0]);
  }
  return out;
}
