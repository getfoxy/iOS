'use strict';
/* flashcard-change.js — a card that makes its own change (Cashu Card 2.3), as the model has it.
 *
 *     node tests/flashcard-change.js
 *
 * A payment's pieces are rarely worth its price. The card makes the difference itself (SPEND_ALL_CHANGE): the reader names the
 * amount, the mint's key for it and the keyset, one the card holds and was taught; the card draws a nonce and a blinding factor,
 * writes the secret as it writes its own pieces' (locked to its keys for the payment's date), hashes it to the curve and blinds it,
 * and signs for the blinded message with the rest of the payment. It keeps the opening (GET_CHANGE: its number, amount, keyset, date,
 * blinded message and key) until the piece comes back by LOAD_CHANGE. The day and the allowance hold the pieces whole; the wait is
 * held to what leaves the card for good, the pieces less that change: every payment within its limit is signed at its first asking (no floor, D205), and over the limit
 * on one payment ten for the first limit's worth and four for each after, less two for every three pieces of change.
 *
 * Each rule here is the applet's; tests/flashcard-model.js replays the applet's own conversation against the model, and
 * tests/flashcard-card-cases.js holds it to the applet's answers. The blinded message is checked with arithmetic of this file's
 * own, NUT-00's hash to the curve and a point multiplication from BigInt alone, which is itself held to NUT-00's vectors, and the
 * signature with the wallet's text for a piece's secret, so neither is the model's word for itself. The card is set up by its own
 * commands: a PIN, a record, its pieces loaded under the PIN and its keyset taught.
 */
const crypto = require('crypto');
const { loadReal } = require('./harness');
const { makeCard } = require('./flashcard-card');
const { waitAskings } = require('./flashcard-kit');
// the software of the run's cards (FOXY_CARD_VERSION, tests/flashcard-30-runs.js), and what they answer when chosen
const CARD_V = (/^3\.[012]$/.test(process.env.FOXY_CARD_VERSION || '') ? process.env.FOXY_CARD_VERSION : '2.3'), CARD_V_HEX = ({ '2.3': '0203', '3.0': '0300', '3.1': '0301', '3.2': '0302' })[CARD_V];
const { caseKit } = require('./flashcard-card-cases');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const ctx = loadReal({});
const W = ctx.W, CT = ctx.window.CashuTS;
const own = (buf) => ctx.window.Uint8Array.from(buf);
const KIT = caseKit(CT);

/* ---- NUT-00's hash to the curve, and a point multiplication, from BigInt alone ------------------------------------- */
const FIELD = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const ORDER = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const GEN = [0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n, 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n];
const mod = (a) => ((a % FIELD) + FIELD) % FIELD;
const power = (base, e) => {
  let out = 1n, b = mod(base);
  for (; e > 0n; e >>= 1n) { if (e & 1n) out = out * b % FIELD; b = b * b % FIELD; }
  return out;
};
const invert = (a) => power(a, FIELD - 2n);
const addPoints = (A, B) => {
  if (!A) return B;
  if (!B) return A;
  if (A[0] === B[0] && mod(A[1] + B[1]) === 0n) return null;
  const slope = A[0] === B[0] ? mod(3n * A[0] * A[0] * invert(2n * A[1])) : mod((B[1] - A[1]) * invert(B[0] - A[0]));
  const x = mod(slope * slope - A[0] - B[0]);
  return [x, mod(slope * (A[0] - x) - A[1])];
};
const timesPoint = (k, A) => {
  let out = null;
  for (; k > 0n; k >>= 1n) { if (k & 1n) out = addPoints(out, A); A = addPoints(A, A); }
  return out;
};
// the point a message hashes to: x is SHA-256 of SHA-256(domain || message) and a counter, little-endian, from 0; the even y
const hashToCurve = (message) => {
  const first = crypto.createHash('sha256').update(Buffer.concat([Buffer.from('Secp256k1_HashToCurve_Cashu_', 'ascii'), message])).digest();
  for (let counter = 0; counter < 65536; counter++) {
    const tail = Buffer.alloc(4);
    tail.writeUInt32LE(counter);
    const x = BigInt('0x' + crypto.createHash('sha256').update(Buffer.concat([first, tail])).digest('hex'));
    if (x >= FIELD) continue;
    const y2 = mod(x * x * x + 7n), y = power(y2, (FIELD + 1n) / 4n);
    if (mod(y * y) !== y2) continue;
    return [x, y % 2n === 0n ? y : FIELD - y];
  }
  throw new Error('no point');
};
const compressed = (p) => (p[1] % 2n === 0n ? '02' : '03') + p[0].toString(16).padStart(64, '0');
// the blinded message of a secret: Y + r*G, compressed, as hex
const blindedBy = (secret, rHex) => compressed(addPoints(hashToCurve(Buffer.from(secret, 'utf8')), timesPoint(BigInt('0x' + rHex), GEN)));

/* ---- a card to pay with, and a terminal to pay it ------------------------------------------------------------------ */
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
const hx1 = (n) => ('0' + (n & 255).toString(16)).slice(-2);
const lc = (h) => hx1(h.length / 2) + h;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const sha256hex = (text) => sha(Buffer.from(text, 'utf8'));
const sw = (a) => a.slice(-4);
const dat = (a) => a.slice(0, -4);
const SELECT = '00a404000bf04341534855434152440100';
const PIN = '31323334';
const REFUND = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const DATED = 1900000000;
// the mint's keyset (amounts 1 to 128, version 0), and another the card is not taught
const KS = KIT.mintKeyset(100, 8, 0), OTHER = KIT.mintKeyset(900, 8, 0);
const KEY = KS.keyOf(32).K;
// a blinded message of the terminal's: any point will do, the card does not look
const POINT = (n) => '02' + sha('point ' + n);

/* A card set up by its own commands: its first PIN, the PIN shown, a record with a refund key, the pieces `amounts` loaded under the
 * PIN (dated `date`), its keyset taught; then a new tap with the PIN given. */
async function newCard(amounts, date) {
  const card = makeCard({ window: ctx.window });
  card.tap();
  await card.send(SELECT);
  await card.send('b0410000' + lc(PIN));
  await card.send('b0400000' + lc(PIN));
  await card.send('b0320000' + lc(KIT.record(0, REFUND)));
  for (let i = 0; i < (amounts || []).length; i++) await card.send('b0300002' + lc(KIT.piece(KS.id, amounts[i], sha('nonce ' + i), date || 0)));
  for (const a of KS.teach) await card.send(a);
  await tap(card);
  return card;
}
// the card in the field, selected, and its PIN given
async function tap(card) {
  card.tap();
  await card.send(SELECT);
  return card.send('b0400000' + lc(PIN));
}
// the day's limit (0: none) and the limit on one payment (0: none), written into the card as its owner's limit would
function limits(card, day, one) { Object.assign(card.state, { tapLimit: one, windowStart: card.state.now, spent: 0 }); card.state.record.limit = day; }

const begin = (card, places) => card.send('b0220300' + lc(places.map(hx1).join('')));
const output = (card, amount, point) => card.send('b0230000' + lc(u32(amount) + point));
const change = (card, amount, keyset) => card.send('b0260000' + lc(u32(amount) + KEY + (keyset || KS.id)));
const sign = (card) => card.send('b0240000');
const listing = (card, page) => card.send('b019' + hx1(page || 0) + '0000');
// the signature, asked for until it comes: how many times the card said "not yet" first, and the signature
async function signed(card) {
  let waits = 0, a = '';
  for (;;) {
    a = await sign(card);
    if (a !== '00019000' || waits > 1100) break;
    waits += 1;
  }
  return { answer: a, waits, signature: sw(a) === '9000' && dat(a).length === 128 ? dat(a) : null };
}
// what a payment signs: its pieces' secrets and Cs, then its outputs, the amount in decimal and the point in hex
const message = (card, places, outs) => places.map((i) => {
  const p = W.cardParse.slot('02' + card.state.slots[i].data);
  return W.cardSecret(p.nonce, card.groupKeys(p.date).P, p.date, card.groupKeys(p.date).R, 4) + p.C;
}).join('') + outs.map(([amount, point]) => String(amount) + point).join('');
// a signature by the card's key for the payment's date, P + t*G
const verifies = (card, signature, text, date) => { try { return CT.schnorrVerifyMessage(signature, text, card.groupKeys(date || 0).P) === true; } catch (e) { return false; } };
// the openings an answer to GET_CHANGE lists: its number, amount, keyset, date, blinded message and key (83 bytes each)
function openings(answer) {
  const d = dat(answer), n = parseInt(d.substr(0, 2), 16), out = [];
  for (let k = 0; k < n; k++) {
    const o = d.substr(2 + 166 * k, 166);
    out.push({ number: parseInt(o.substr(0, 2), 16), amount: parseInt(o.substr(2, 8), 16), keyset: o.substr(10, 16), date: parseInt(o.substr(26, 8), 16), B: o.substr(34, 66), K: o.substr(100, 66) });
  }
  return { n, whole: d.length === 2 + 166 * n, list: out };
}
const pending = (card) => card.state.openings.filter((x) => x.state === 'pending');
const drafts = (card) => card.state.openings.filter((x) => x.state === 'draft');
const states = (card) => card.state.openings.map((x) => x.state[0]).join('');
// the askings past the floor a payment of `net` waits under a limit on one payment of `one` (0: none): none within it (or a
// thirty-second over), else ten for the first limit's worth over and four for each after
const over = (net, one) => waitAskings(net, one, 0);
// the askings a payment waits in all: the floor and what is past it, less two for every three pieces of change, never below none
const waitsOf = (net, one, made) => waitAskings(net, one, made);

(async () => {
  /* ---- 1: the arithmetic this file holds the card's point to is NUT-00's --------------------------------------- */
  {
    const vectors = [
      ['00'.repeat(32), '024cce997d3b518f739663b757deaec95bcd9473c30a14ac2fd04023a739d1a725'],
      ['00'.repeat(31) + '01', '022e7158e11c9506f1aa4248bf531298daa7febd6194f003edcd9b93ade6253acf'],
      ['00'.repeat(31) + '02', '026cdbe15362df59cd1dd3c9c11de8aedac2106eca69236ecd9fbe117af897be4f'],
    ];
    for (const [m, y] of vectors) {
      ok(compressed(hashToCurve(Buffer.from(m, 'hex'))) === y, 'NUT-00 hash to the curve of ...' + m.slice(-2) + ', from BigInt alone');
      ok(CT.hashToCurve(own(Buffer.from(m, 'hex'))).toHex(true) === y, 'and the library the model blinds with gives that point too');
    }
    const r = 'c0ffee00'.repeat(8);
    const viaLibrary = CT.blindMessage(own(Buffer.from('a secret', 'utf8')), BigInt('0x' + r)).B_.toHex(true);
    ok(viaLibrary === blindedBy('a secret', r), 'and blinding is Y + r*G in both');
    // two change outputs the applet itself made, from its recording at 1.12: the card under the simulator, whose key was this
    const theirKey = '02fa05ed0a3649886270bacec5ddc1a3643009a759bee996f9a6ac060c9992a82e';
    for (const [nonce, rr, point] of [
      ['335df88135e195878644ef8cc50591e080a3dca55f48da8550c717af07e42d32', '495c82408dfab85487983026dbe15ff09ce7fa77c6c0caa08da2c91047e12eeb', '03fe48cef60156090fc3d6c081b1eb4bdf0c1fe88ef7d732d0fd7b6284dad60fc4'],
      ['e82c8dc8e79888965c74deaf43cfaedf3b6b18308685eefc750ce60be6d9bdfd', 'd6c2ad27c6a736529e043f808a7a4119cb936b50d02d85a2d4459ae0f3defac2', '0367f815e29b79fc0be19504d75d328f24cf428aee3613c41d468b06ae51c6bfda'],
    ]) {
      ok(blindedBy(W.cardSecret(nonce, theirKey, 0, REFUND, 4), rr) === point, 'the applet’s own change output ' + point.slice(0, 8) + ' is that secret, hashed to the curve, plus r times G (this file’s arithmetic)');
    }
  }


  /* ---- 2: which card it is -------------------------------------------------------------------------------------- */
  {
    const c = await newCard([100]);
    ok((await c.send(SELECT)) === CARD_V_HEX + '9000', 'SELECT says ' + CARD_V);
    await c.send('b0400000' + lc(PIN));
    const info = W.cardParse.info(dat(await c.send('b001040000')));
    ok(info.version === CARD_V && info.ownChange && info.shaped && info.costed && info.headers, 'and the wallet reads it as 2.3: its own change, the wait shaped and costed, a clock of block headers',
       JSON.stringify([info.version, info.ownChange, info.shaped, info.costed, info.headers]));
    ok(sw(await listing(c)) === '9000' && openings(await listing(c)).n === 0, 'GET_CHANGE lists nothing on a card that has made no change');
    ok((await c.copy().send(SELECT)) === CARD_V_HEX + '9000', 'and a copy of a card is the same card');
  }

  /* ---- 3: a payment with change: one signature over the pieces, the terminal's output and the card's own ------- */
  for (const date of [0, DATED]) {
    const what = date ? 'pieces with a date' : 'pieces with none';
    const card = await newCard([128, 64], date);
    ok((await begin(card, [0, 1])).slice(0, 8) === u32(192), what + ': a payment of two pieces begins, and says they are worth 192');
    const terminal = POINT(1);
    ok((await output(card, 136, terminal)) === '9000', 'the terminal’s output of 136 is taken');
    const a = await change(card, 32), b = await change(card, 16);
    ok(sw(a) === '9000' && sw(b) === '9000' && dat(a).length === 66 && dat(b).length === 66 && /^0[23]/.test(dat(a)) && /^0[23]/.test(dat(b)) && dat(a) !== dat(b),
       'the card makes change of 32 and of 16, and answers a blinded message for each: 33 bytes, a point, not the same', dat(a).slice(0, 12) + ' / ' + dat(b).slice(0, 12));
    ok(states(card) === 'ddeeeeee', 'both openings are drafts, in the first places', states(card));
    const paid = await signed(card);
    ok(!!paid.signature && paid.waits === waitsOf(136, 0, 2), 'with no limit on a payment it waits nothing: ' + waitsOf(136, 0, 2) + ' askings', String(paid.waits));
    const outs = [[136, terminal], [32, dat(a)], [16, dat(b)]];
    ok(verifies(card, paid.signature, message(card, [0, 1], outs), date), 'one signature, by the card’s key for the date, over the pieces, the terminal’s output and then the card’s two change outputs, in that order');
    ok(!verifies(card, paid.signature, message(card, [0, 1], outs.slice(0, 1)), date), 'and not over the terminal’s output alone');
    ok(!verifies(card, paid.signature, message(card, [0, 1], [outs[0], outs[2], outs[1]]), date), 'nor with the change in another order');
    ok(card.state.slots[0].status === 2 && card.state.slots[1].status === 2, 'both pieces are burned');
    ok(states(card) === 'ppeeeeee', 'and the openings are pending now', states(card));
    const said = openings(await listing(card, 0));
    ok(said.n === 2 && said.whole, 'GET_CHANGE lists two openings of 83 bytes', String(said.n));
    ok(said.list[0].amount === 32 && said.list[1].amount === 16 && said.list.every((o) => o.keyset === KS.id && o.date === date && o.K === KEY)
       && said.list[0].B === dat(a) && said.list[1].B === dat(b),
       'with the change’s amounts, the keyset and date of the pieces it was made from, the key it is bound to, and its blinded message', JSON.stringify(said.list.map((o) => [o.amount, o.date])));
    const kept = card.state.openings.slice(0, 2);
    ok(kept.every((o) => /^[0-9a-f]{64}$/.test(o.nonce) && BigInt('0x' + o.r) > 0n && BigInt('0x' + o.r) < ORDER) && kept[0].nonce !== kept[1].nonce && kept[0].r !== kept[1].r,
       'a nonce and a blinding factor to each (the factor under the curve’s order), and no two alike');
    ok(kept.every((o, k) => blindedBy(W.cardSecret(o.nonce, card.groupKeys(o.date).P, o.date, card.groupKeys(o.date).R, 4), o.r) === [dat(a), dat(b)][k]),
       'and each opening opens the blinded message the card answered: the secret in the card’s own form' + (date ? ', with its date and refund key' : '') + ', hashed to the curve, plus r times G');
    ok(card.state.log.sats === 144 && card.state.log.ring[(card.state.log.taps - 1) & 7].pieces === 2,
       'the card’s log has 144 sats for the payment, what left it (the pieces less its own change), and the two pieces', String(card.state.log.sats));
    const receipt = card.state.receipts.ring[(card.state.receipts.count - 1) & 15];
    ok(receipt.sats === 144 && receipt.out === terminal && receipt.hash === sha256hex(message(card, [0, 1], outs)),
       'and its receipt is for 144, the hash of what was signed, and the terminal’s first output', String(receipt.sats));
    // they outlive the tap, and a copy of the card
    await tap(card);
    ok(pending(card).length === 2 && pending(card.copy()).length === 2 && card.copy().state.openings[1].r === kept[1].r, 'the openings last past a tap, and are on a copy of the card');
  }

  /* ---- 4: what SPEND_ALL_CHANGE refuses, and what it does not ------------------------------------------------------ */
  {
    const gone = async (c, what) => ok(sw(await sign(c)) === '6985', what + ': and the payment is given up, there is nothing to sign');
    let c = await newCard([128, 64]);
    ok(sw(await change(c, 16)) === '6985', 'no payment begun: 6985');
    await begin(c, [0, 1]);
    ok(sw(await change(c, 0)) === '6a80', 'nothing is no change: 6A80');
    await gone(c, 'refused');
    await begin(c, [0, 1]);
    ok(sw(await change(c, 193)) === '6a80', 'more than the pieces come to: 6A80');
    await gone(c, 'refused');
    await begin(c, [0, 1]);
    ok(sw(await change(c, 128)) === '9000' && sw(await change(c, 65)) === '6a80', 'by several outputs too: 128, and 65 more is over 192');
    await gone(c, 'refused');
    ok(drafts(c).length === 1, 'the draft it made first stays until the next beginning', states(c));
    await begin(c, [0, 1]);
    ok(sw(await change(c, 16, OTHER.id)) === '6a9f', 'a keyset the card was not taught: 6A9F');
    await gone(c, 'refused');
    await begin(c, [0, 1]);
    ok(sw(await c.send('b0260000' + lc(u32(16) + KEY))) === '6700', 'an amount and a key with no keyset after them: 6700');
    await gone(c, 'refused');
    await begin(c, [0, 1]);
    ok(sw(await change(c, 192)) === '9000', 'all of it as change is allowed: nothing leaves the card');
    ok(sw(await output(c, 1, POINT(2))) === '6985', 'but no output of the terminal’s after the card’s change: 6985');
    await gone(c, 'refused');
    ok(c.state.slots[0].status === 1 && c.state.slots[1].status === 1 && pending(c).length === 0, 'nothing was burned by any of it, and nothing is pending');
    // it is a step of the payment, and the terminal's outputs may be none
    await begin(c, [0, 1]);
    const only = await change(c, 64);
    const paid = await signed(c);
    ok(sw(only) === '9000' && !!paid.signature && verifies(c, paid.signature, message(c, [0, 1], [[64, dat(only)]])), 'SPEND_ALL_CHANGE is a step of the payment, and a payment may be all change and no output of the terminal’s');
    ok(c.state.receipts.ring[0].out === '00'.repeat(33), 'whose receipt then has no first output (the card’s own change is not one)');
    // anything but the next step gives a payment begun up, GET_CHANGE and GET_INFO among them
    for (const [name, apdu] of [['GET_CHANGE', 'b019000000'], ['GET_INFO', 'b001000000'], ['GET_PUBKEY', 'b010000000'], ['a command that does not exist', 'b07f000000']]) {
      c = await newCard([128, 64]);
      await begin(c, [0, 1]);
      await change(c, 16);
      await c.send(apdu);
      await gone(c, name + ' between the change and the signature');
    }
    c = await newCard([128, 64]);
    await begin(c, [0, 1]);
    await change(c, 16);
    await c.send(SELECT);
    await gone(c, 'a SELECT');
    ok(drafts(c).length === 1, 'the draft it had made stays, for the next beginning to let go', states(c));
  }

  /* ---- 5: eight openings at most, drafts let go at the next beginning, pages of three ---------------------------- */
  {
    const c = await newCard([128, 128, 128, 128]);
    await begin(c, [0]);
    for (const a of [32, 16]) await change(c, a);
    ok(states(c) === 'ddeeeeee', 'two drafts', states(c));
    await begin(c, [0]);
    ok(states(c) === 'eeeeeeee', 'a new beginning lets the drafts of a payment never signed go', states(c));
    await change(c, 32);
    await change(c, 16);
    await signed(c);
    await begin(c, [1]);
    for (const a of [32, 16, 8]) await change(c, a);
    await signed(c);
    await begin(c, [2]);
    for (const a of [32, 16, 8]) await change(c, a);
    ok(states(c) === 'pppppddd', 'eight openings: five pending and three drafts', states(c));
    ok(sw(await change(c, 4)) === '6a84', 'a ninth: 6A84, no room, and the payment given up', states(c));
    await begin(c, [2]);
    for (const a of [32, 16, 8]) await change(c, a);
    await signed(c);
    ok(states(c) === 'pppppppp', 'all eight pending', states(c));
    const pages = [openings(await listing(c, 0)), openings(await listing(c, 1)), openings(await listing(c, 2)), openings(await listing(c, 3))];
    ok(pages.map((x) => x.n).join() === '3,3,2,0' && pages.every((x) => x.whole), 'GET_CHANGE: pages of three, three, two, then none', pages.map((x) => x.n).join());
    ok(pages.slice(0, 3).reduce((all, x) => all.concat(x.list.map((o) => o.number)), []).join() === '0,1,2,3,4,5,6,7', 'each opening once, by its number', '');
  }

  /* ---- 6: the wait: the floor, the limit's worths over it, and what the change takes off --------------------------- */
  {
    // a limit on one payment of 64: payments of a limit's worth, two, three and four, with no change, one piece, two and three
    const cases = [];
    for (const [pieces, outs] of [[[64], 64], [[128], 128], [[128, 64], 192], [[128, 128], 256]]) {
      for (const made of [0, 1, 2, 3]) {
        if (made === 0) { cases.push({ pieces, net: outs, made }); continue; }
        // the change, in pieces of 8, 4 and 2 off the terminal's output; what leaves the card is the pieces less it
        const amounts = [8, 4, 2].slice(0, made);
        cases.push({ pieces, net: outs - amounts.reduce((x, y) => x + y, 0), made, amounts });
      }
    }
    const rows = [];
    for (const x of cases) {
      const c = await newCard(x.pieces);
      limits(c, 0, 64);
      await begin(c, x.pieces.map((_, i) => i));
      await output(c, x.net, POINT(3));
      for (const a of (x.amounts || [])) await change(c, a);
      const paid = await signed(c);
      const want = waitsOf(x.net, 64, x.made);
      rows.push([x.net, x.made, paid.waits, want, !!paid.signature]);
    }
    ok(rows.every((r) => r[2] === r[3] && r[4]), 'every payment waits max(0, W - floor(2 x change / 3)), W none within the limit, else 10 + 4 x (N - 2) (3.1: 2 x (N - 1), one off for every two outputs): the table',
       rows.map((r) => r[0] + '/' + r[1] + ': ' + r[2] + (r[2] === r[3] ? '' : ' (want ' + r[3] + ')')).join(', '));
    ok(rows.filter((r) => r[1] === 0).map((r) => r[2]).join() === (/^3\.[12]$/.test(CARD_V) ? '0,2,4,6' : '0,10,14,18'), 'with no change: none within the limit, ' + (/^3\.[12]$/.test(CARD_V) ? '2 for two limits’ worth, 4 for three, 6 for four (3.1)' : '10 for two limits’ worth, 14 for three, 18 for four'),
       rows.filter((r) => r[1] === 0).map((r) => r[2]).join());
    // a thirty-second over the limit is within it
    const c = await newCard([64, 2]);
    limits(c, 0, 64);
    await begin(c, [0, 1]);
    await output(c, 66, POINT(4));
    ok((await signed(c)).waits === 0, 'a thirty-second over the limit is within it: signed at the first asking');
    // the waits are not counted down by anything but the signature itself: another command gives the payment up
    const d = await newCard([128]);
    limits(d, 0, 64);
    await begin(d, [0]);
    await output(d, 128, POINT(5));
    await sign(d);
    await d.send('b001000000');
    ok(sw(await sign(d)) === '6985', 'a GET_INFO between the askings gives the payment up: 6985');
  }

  /* ---- 7: the beginning that lets drafts go, and the one that does not ---------------------------------------- */
  {
    const c = await newCard([128, 64]);
    await begin(c, [0]);
    await change(c, 32);
    await change(c, 16);
    await c.send('b001000000');
    ok(states(c) === 'ddeeeeee', 'a payment given up leaves its drafts where they are');
    ok(sw(await begin(c, [0, 200])) === '6a83' && states(c) === 'ddeeeeee', 'and a beginning that is refused (a place the card has not) lets none of them go');
    ok(sw(await begin(c, [5])) === '6a88' && states(c) === 'ddeeeeee', 'nor one that names an empty place');
    ok(sw(await begin(c, [0, 0])) === '6a80' && states(c) === 'ddeeeeee', 'nor one that names a place twice');
    ok(sw(await begin(c, [0])) === '9000' && states(c) === 'eeeeeeee', 'a beginning that goes through lets every draft go');
    await change(c, 16);
    ok(states(c) === 'deeeeeee', 'and the first free place is the lowest: the next change takes the first');
    await change(c, 8);
    await signed(c);
    ok(states(c) === 'ppeeeeee', 'signed for, they are pending');
    await begin(c, [1]);
    await change(c, 4);
    ok(states(c) === 'ppdeeeee', 'a payment after it takes the next free place', states(c));
  }

  /* ---- 8: the hook that replays a recording of the applet --------------------------------------------------------- */
  {
    const c = await newCard([128]);
    const nonce = 'ab'.repeat(32), r = '0123456789abcdef'.repeat(4);
    c.setChange(nonce.toUpperCase(), r);
    await begin(c, [0]);
    ok(sw(await change(c, 0)) === '6a80', 'a change that is refused does not use what it was given');
    await begin(c, [0]);
    const a = await change(c, 16), b = await change(c, 16);
    ok(c.state.openings[0].nonce === nonce && c.state.openings[0].r === r, 'the next change made is made of the nonce and the blinding factor given');
    ok(dat(a) === blindedBy(W.cardSecret(nonce, c.groupKeys(0).P, 0, c.groupKeys(0).R, 4), r), 'so its blinded message is that secret’s', dat(a).slice(0, 12));
    ok(c.state.openings[1].nonce !== nonce && /^[0-9a-f]{64}$/.test(c.state.openings[1].nonce) && c.state.openings[1].r !== r && dat(b) !== dat(a), 'and the one after it is the card’s own again');
    let threw = 0;
    for (const bad of [['ab', r], [nonce, 'cd'], [nonce, '0'.repeat(64)], [nonce, 'f'.repeat(64)], [nonce.slice(2) + 'zz', r]]) { try { c.setChange(bad[0], bad[1]); } catch (e) { threw += 1; } }
    ok(threw === 5, 'a nonce or a factor that is not 32 bytes, or a factor that is zero or not under the curve’s order, is refused by the hook');
  }

  console.log('\n' + (failed ? failed + ' flashcard-change check(s) failed' : 'all flashcard-change checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
