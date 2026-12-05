'use strict';
/* card-33-conformance.js — the 3.3 stand-in (tests/flashcard-card.js, `version: '3.3'`) held to Cashu Card 3.3 candidate 14
 * (cashucard 39c42b1b; rows 0 to 31 written against candidate 13, 6d7872fb, whose answers candidate 14 keeps) on the printed-QR claim's
 * wire, the PIN to pay's loads before and after a payment, and SET_PIN with no forgotten PIN (D276): a table of APDU exchanges, each with
 * the answer the applet gives and where that answer is written (APDU.md, CashuApplet.java, or the applet's own JUnit test). A future
 * applet change that moves one of these answers shows here as a failing line, before the page's suites pass against a card that is
 * no longer the real one.
 *
 *     node tests/card-33-conformance.js
 *
 * The claims are the worked sat deposit of the shared vectors (tests/fixtures/qr-claim/worked-sat.json, five outputs), made again
 * byte for byte, and a filler claim of the same deposit before it so that the vector's claim sits in record 1 and rows 5 to 9 (its
 * outputs j = 0 to 4): the first-free order of D268, where a row's number is not its output's. The card's claim counter is put
 * back to 0 after the filler (a test's poke) so the vector's cid, and with it every B_ and the mint's recorded answers, are made again.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { page } = require('./flashcard-kit');
const { makeCard } = require('./flashcard-card');

let failed = 0, passed = 0;
const ok = (good, name, detail) => { if (good) { passed += 1; console.log('ok    ' + name); } else { failed += 1; console.log('FAIL  ' + name + (detail !== undefined ? '  (' + detail + ')' : '')); } };
const w = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'qr-claim', 'worked-sat.json'), 'utf8'));
const claim = w.deposits[0].claims[0];
const keysetId = Object.keys(w.mint.keys)[0];
const SELECT = '00a404000bf04341534855434152440100';
const PIN = 'b04000000431323334';        // VERIFY_PIN, the PIN to read (P2 = 00)
const PIN_PAY = 'b04000010431323334';    // VERIFY_PIN P2 = 01, the PIN to pay alone (3.3, D263)
const byte = (v) => ('0' + (v & 0xff).toString(16)).slice(-2);
const sw = (a) => a.slice(-4);
const body = (a) => a.slice(0, -4);

function readyCard(c) {
  const card = makeCard({ window: c.window, key: w.inputs.card.d, c: w.inputs.card.c, version: '3.3', w: w.inputs.w, v: w.inputs.v });
  const s0 = card.state;
  s0.record = { set: true, unit: 0, limit: w.inputs.card.day_limit, refund: w.inputs.card.R || '00'.repeat(33), mint: 'https://forge.flashapp.me', design: '' };
  s0.book = { table: Array.from({ length: 6 }, (_, i) => (i === 0 ? { keyset: keysetId.slice(0, 16), state: 0x40 | 0x02, top: '00'.repeat(32) } : { keyset: '00'.repeat(8), state: 0, top: '00'.repeat(32) })), last: 0, other: 0, units: Array.from({ length: 16 }, () => 0) };
  s0.openKeys = true;
  s0.paid = { rows: Array.from({ length: 1024 }, () => '00'.repeat(8)), next: 0, round: false, sigs: Array.from({ length: 16 }, () => ({ mark: 0, sig: '' })) };
  return card;
}
// the vector's claim, made again: BEGIN, its inputs, its outputs, SIGN; the answers of each
async function makeClaim(card) {
  const got = { begin: await card.send(claim.CLAIM_BEGIN.apdu), inputs: [], outputs: [] };
  for (const a of claim.CLAIM_INPUT) got.inputs.push(await card.send(a));
  for (const x of claim.outputs) got.outputs.push(await card.send(x.CLAIM_OUTPUT));
  got.sign = await card.send(claim.CLAIM_SIGN);
  return got;
}
const tap = async (card, pin) => { card.tap(); await card.send(SELECT); if (pin) await card.send(pin); };

(async () => {
  const c = page({});
  const card = readyCard(c);
  card.tap();
  await card.send(SELECT);
  ok(sw(await card.send('b0410000043132333400')) === '9000', '0   the card takes its first PIN');

  /* ---- CLAIM_READ with no PIN (APDU.md "CLAIM_READ (0x2C)": P1 0, 1 and 4 `6982` with no PIN, D269; CashuApplet processClaimRead,
   * the outside review's HIGH-4: `if (p1 <= 1 && !readerTold()) 6982`) ---- */
  await tap(card);
  ok(await card.send('b02c000000') === '6982', '1   CLAIM_READ P1 = 0 with no PIN: 6982 (HIGH-4)');
  ok(await card.send('b02c010000') === '6982', '2   CLAIM_READ P1 = 1 with no PIN: 6982 (HIGH-4)');
  ok(await card.send('b02c042000') === '6a83', '3   CLAIM_READ P1 = 4, P2 = 32: 6A83, before the PIN is asked (processClaimRead: P2 then readerTold)');
  ok(await card.send('b02c040000') === '6982', '4   CLAIM_READ P1 = 4 with no PIN: 6982 (D262: r never to a stranger)');
  ok(await card.send('b02c100000') === '6982' && await card.send('b02c110000') === '6982', '5   CLAIM_READ P1 = 10 and 11 with no PIN: 6982');
  ok(await card.send('b02c190000') === '6a86' && await card.send('b02c020000') === '6a86', '6   CLAIM_READ P1 = 19 and 02: 6A86');
  const p5none = await card.send('b001050000');
  ok(sw(p5none) === '9000' && body(p5none).length === 128 && body(p5none).slice(118) === '00'.repeat(5), '7   GET_INFO P1 = 5 with no PIN: 64 bytes, the claims’ counts zeros (APDU.md "GET_INFO P1 = 5"; CashuApplet 2083)', p5none);

  /* ---- with the PIN: the claim's bounds (APDU.md: `6A83` a P2 past 7, P1 = 0 past 3) ---- */
  await tap(card, PIN);
  ok(await card.send('b02c000400') === '6a83', '8   CLAIM_READ P1 = 0, P2 = 4: 6A83 (four records, D268)');
  ok(await card.send('b02c100800') === '6a83', '9   CLAIM_READ P1 = 10, P2 = 8: 6A83 (eight ring places)');
  ok(await card.send('b02c000000') === '00'.repeat(135) + '9000', '10  CLAIM_READ P1 = 0 of a record of no claim: 135 zeros (D269, HIGH-1)');

  /* ---- two claims owed at once: the filler in record 0, rows 0 to 4; the vector's in record 1, rows 5 to 9 (D268) ---- */
  const filler = await makeClaim(card);
  ok(sw(filler.sign) === '9000' && body(filler.sign).length === 128, '11  a first claim signed (record 0)');
  card.state.qr.counter = 0;                     // (the poke: the vector's cid is u32(1))
  await tap(card, PIN);
  const v = await makeClaim(card);
  ok(v.begin === claim.CLAIM_BEGIN.answer + '9000', '12  a second CLAIM_BEGIN while one is owed: K_p, 9000 (D268: up to four owed; until candidate 6 6A8D)', v.begin);
  ok(v.outputs.map((a) => a.slice(0, 66)).join() === claim.outputs.map((x) => x.B_).join(), '13  its outputs are the vector’s B_: each from c, the cid and its output j, whatever row holds it');
  const p5 = body(await card.send('b001050000'));
  ok(parseInt(p5.substr(118, 2), 16) === 10 && parseInt(p5.substr(120, 2), 16) === 2 && parseInt(p5.substr(122, 2), 16) === 0,
    '14  GET_INFO P1 = 5 with the PIN: 10 rows owed, 2 ring entries, none dropped (ClaimSeveralTest: byte 59 the owed rows)', p5.slice(118));
  ok(parseInt(p5.substr(124, 4), 16) === 256 - 2, '15  two key agreements spent: one a deposit’s claim (APDU.md: mode P counts one, mode Q two; LOW-3)', p5.slice(124));
  const rec1 = body(await card.send('b02c000100'));
  ok(rec1.length === 270 && rec1.slice(0, 2) === '01' && rec1.substr(68, 64) === claim.cid && parseInt(rec1.substr(140, 2), 16) === 5,
    '16  CLAIM_READ P1 = 0, P2 = 1: record 1 owed, its cid the vector’s, n = 5 (ClaimSeveralTest: rec[0], rec[34..66], rec[70])', rec1.slice(0, 4));
  // every row, three a page, P2 the row to read from
  const rows = [];
  for (let from = 0, more = true; more && from < 32;) {
    const h = body(await card.send('b02c01' + byte(from) + '00'));
    let n = 0;
    for (let at = 0; at + 162 <= h.length; at += 162) { rows.push({ i: parseInt(h.substr(at, 2), 16), st: parseInt(h.substr(at + 2, 2), 16), B: h.substr(at + 28, 66) }); n += 1; }
    more = n === 3; from = rows.length ? rows[rows.length - 1].i + 1 : 32;
  }
  ok(rows.length === 10 && rows.every((r, k) => r.i === k), '17  ten rows, side by side in the first rows free (D268)', JSON.stringify(rows.map((r) => r.i)));
  ok(rows.slice(0, 5).every((r, j) => r.st === (0x80 | j)) && rows.slice(5).every((r, j) => r.st === (0x80 | (1 << 4) | j)),
    '18  each row’s state byte ROW_OWED | record << 4 | j: 80..84 and 90..94 (APDU.md candidate 6: "A row’s state byte says whose it is")', JSON.stringify(rows.map((r) => r.st.toString(16))));
  ok(rows.slice(5).every((r, j) => r.B === claim.outputs[j].B_), '19  row 5 + j holds the vector’s output j (row i ≠ output j)');
  const fast = body(await card.send('b02c040500'));
  ok(fast.slice(0, 2) === '05' && fast.substr(2, 64) === claim.outputs[0].nonce, '20  CLAIM_READ P1 = 4 from row 5: its nonce is its own claim’s output 0’s (2.4: c, that cid, u8(j); ClaimSeveralTest row 9)', fast.slice(0, 70));
  const ring = body(await card.send('b02c100000'));
  ok(ring.slice(0, 2) === '02' && ring.substr(2, 2) === '00' && ring.substr(2 + 86, 2) === '01' && ring.substr(2 + 86 + 2, 64) === claim.cid
    && ring.substr(2 + 86 + 76, 2) === '01' && ring.substr(2 + 86 + 78, 8) === '00000000',
    '21  CLAIM_READ P1 = 10: two entries in use, places 0 and 1, the vector’s owed (1) with no row loaded (43 bytes an entry)', ring.slice(0, 100));

  /* ---- the vector's rows loaded at LOAD_CHANGE P1 = 10 + i, i = 5 + j (APDU.md "Loading a claim's pieces") ---- */
  card.state.qr.rows.forEach((row) => { if (row.state === 'pending') row.shown = true; });
  const wide = (h) => c.window.CashuTS.pointFromHex(h).toHex(false);
  let loaded = true;
  for (const x of claim.outputs) {
    const K = w.mint.keys[x.id][String(x.amount)];
    const a = await card.send('b027' + byte(16 + 5 + x.i) + '02c2' + wide(x.C_) + wide(K) + x.dleq_e + x.dleq_s + '53');
    loaded = loaded && sw(a) === '9000' && a.slice(4, 4 + 162).includes(x.C.slice(2));
  }
  ok(loaded, '22  every row of record 1 loads at P1 = 10 + 5 + j, each its piece’s C the vector’s');
  ok(body(await card.send('b02c000100')) === '00'.repeat(135) && body(await card.send('b02c000000')).slice(0, 2) === '01',
    '23  record 1 none with its last row (claimRowDone), record 0 still owed');
  const ring2 = body(await card.send('b02c100000'));
  ok(ring2.substr(2 + 86 + 76, 2) === '02' && ring2.substr(2 + 86 + 78, 8) === '1f000000',
    '24  its ring entry finished (2), outputs 0 to 4 loaded: 1F 00 00 00, a bit each by j (ClaimSeveralTest: 0x0F for four)', ring2.slice(2 + 86 + 70, 2 + 86 + 86));

  /* ---- the drop: its authority first (D275, MED-2) ---- */
  await tap(card);
  ok(await card.send('b05102ad20' + crypto.randomBytes(32).toString('hex')) === '6982',
    '25  RESET_CARD P1 = 2 with no PIN and a cid it does not hold: 6982, the authority before the claims (D275; until candidate 12 6A80)');

  /* ---- four records owed, then a fifth BEGIN 6A8D (ClaimSeveralTest fourDepositsOneTap) ---- */
  for (let k = 0; k < 3; k++) { await tap(card, PIN); const g = await makeClaim(card); if (sw(g.sign) !== '9000') ok(false, '26  claim ' + k, g.sign); }
  await tap(card, PIN);
  ok(await card.send(claim.CLAIM_BEGIN.apdu) === '6a8d', '26  four records owed: a fifth deposit’s CLAIM_BEGIN 6A8D');

  /* ---- 16 card-built outputs a tap (ClaimSeveralTest sixteenATap: the 17th 6A92) ---- */
  const card2 = readyCard(c);
  card2.tap(); await card2.send(SELECT); await card2.send('b0410000043132333400');
  for (let k = 0; k < 3; k++) await makeClaim(card2);            // 15 outputs in the tap
  await card2.send(claim.CLAIM_BEGIN.apdu);
  await card2.send(claim.CLAIM_INPUT[0]);
  ok(await card2.send(claim.outputs[0].CLAIM_OUTPUT) !== '6a92', '27  the 16th card-built output of the tap is made');
  await card2.send('b001050000');                                 // (anything else gives the claim up)
  await card2.send(claim.CLAIM_BEGIN.apdu);
  await card2.send(claim.CLAIM_INPUT[0]);
  const o1 = await card2.send(claim.outputs[0].CLAIM_OUTPUT);
  const o2 = await card2.send(claim.outputs[1].CLAIM_OUTPUT);
  ok(sw(o1) === '9000' && o2 === '6a92', '28  past 15 signed and one made, the next output 6A92 (CLAIM_TAP_OUT, the claims signed in the tap counted)', o1.slice(-4) + ' ' + o2);

  /* ---- the PIN to pay alone loads nothing with no payment signed in the selection (D275, LOW-2a) ---- */
  const card3 = readyCard(c);
  card3.tap(); await card3.send(SELECT); await card3.send('b0410000043132333400');
  await tap(card3, PIN_PAY);
  const piece = keysetId.slice(0, 16) + '00000001' + '11'.repeat(32) + '02' + '22'.repeat(32) + '00000000';
  ok(await card3.send('b0300002' + '51' + piece) === '6a8f', '29  LOAD_PROOF under the PIN to pay with no payment’s outputs: 6A8F before the places (LOW-2a)');
  ok(await card3.send('b02c000000') === '6982', '30  and the PIN to pay reads no claim (CLAIM_READ P1 = 0: 6982, readerTold)');
  await tap(card3, PIN);
  ok(sw(await card3.send('b0300002' + '51' + piece)) === '9000', '31  the PIN to read loads it as ever: its place');

  /* ---- the PIN to pay's loads after a payment signed in the selection (the review of b32/card33-wire, MEDIUM-2; what the phone's H3 fix
   * leans on). The answers are the applet's at 39c42b1b: CashuApplet processLoadProof (`payOnly`: payLoad's count, sum, unit and keyset,
   * then `loadOne`/`asIf`, the answer `buf[0] = done`), RedTeamC8FixedTest payPinLoadBoundToThePayment (L2) and RedTeamC9FixedTest
   * payPinNamedKeysetTellsNothing (L2b). ---- */
  const card4 = readyCard(c);
  card4.tap(); await card4.send(SELECT); await card4.send('b0410000043132333400');
  const ks = keysetId.slice(0, 16);
  const pieceOf = (keyset, amount, nonce) => keyset + ('0000000' + amount.toString(16)).slice(-8) + (nonce || crypto.randomBytes(32).toString('hex')) + '02' + crypto.randomBytes(32).toString('hex') + '00000000';
  const loadP = (cd, p) => cd.send('b0300002' + '51' + p);
  const held8 = crypto.randomBytes(32).toString('hex');
  await tap(card4, PIN);
  ok(sw(await loadP(card4, pieceOf(ks, 8, held8))) === '9000' && sw(await loadP(card4, pieceOf(ks, 8))) === '9000' && sw(await loadP(card4, pieceOf(ks, 8))) === '9000', '32  three pieces of 8 on under the PIN to read');
  const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const out37 = (a) => ('0000000' + a.toString(16)).slice(-8) + G;
  // a payment by its price (SPEND_ALL_BEGIN P1 = 06: unit, price, the till's 16 bytes), its till outputs, SIGN through its wait
  const payBy = async (cd, price, outs, named) => {
    const b = await cd.send('b0220600' + '15' + '00' + ('0000000' + price.toString(16)).slice(-8) + crypto.randomBytes(16).toString('hex'));
    const data = (named || '') + outs.map(out37).join('');
    const o = await cd.send('b023' + (named ? '01' : '00') + '00' + byte(data.length / 2) + data);
    let s = '';
    for (let k = 0; k < 64; k++) { s = await cd.send('b024000000'); if (s !== '00019000') break; }
    return { begin: sw(b), outputs: o, sign: sw(s) === '9000' && body(s).length === 128 };
  };
  const pieces4 = () => card4.state.slots.filter((x) => x && x.status === 1).length;
  await tap(card4, PIN_PAY);
  const p1 = await payBy(card4, 5, [1, 4]);
  ok(p1.begin === '9000' && p1.outputs === '9000' && p1.sign, '33  under the PIN to pay alone, a payment of 5 by its price signed, its till outputs 1 and 4 (count 2, sum 5)', JSON.stringify(p1));
  const n0 = pieces4();
  ok(await loadP(card4, pieceOf('ab'.repeat(8), 1)) === '6a8f' && pieces4() === n0,
    '34  the keyset limit: a piece of another keyset than the payment’s (its first spent piece’s) 6A8F, nothing written (L2: "another keyset than the payment’s")');
  ok(await loadP(card4, pieceOf(ks, 3)) === '019000' && pieces4() === n0 + 1,
    '35  the count byte: a piece of 3 within the bound answers 01 9000, the count that went on, not a place (processLoadProof: buf[0] = done)');
  ok(await loadP(card4, pieceOf(ks, 4)) === '6a8f' && pieces4() === n0 + 1, '36  the sum limit: a piece of 4 with 2 of the sum left 6A8F (L2: "over the outputs’ sum")');
  ok(await loadP(card4, pieceOf(ks, 1, held8)) === '019000' && pieces4() === n0 + 1,
    '37  as if: a nonce the card holds answers 01 9000 as a piece that went on, nothing written (L2: a held nonce, `asIf`)');
  ok(await loadP(card4, pieceOf(ks, 1)) === '6a8f' && pieces4() === n0 + 1, '38  the count limit: the as-if piece took the second output, so the next is 6A8F (L2: "past the outputs’ count")');
  // the PAY_AS_IF mark: SPEND_ALL_OUTPUTS P1 = 01 naming a keyset the table does not hold
  await tap(card4, PIN_PAY);
  const notHeld = 'cd'.repeat(8);
  const p2 = await payBy(card4, 8, [8], notHeld);
  const n1 = pieces4();
  const entries = JSON.stringify(card4.state.book.table.map((e) => e.keyset));
  ok(p2.sign && await loadP(card4, pieceOf(notHeld, 1)) === '019000' && pieces4() === n1 && JSON.stringify(card4.state.book.table.map((e) => e.keyset)) === entries,
    '39  as if, the keyset named not held (PAY_AS_IF): a load in it answers 01 9000, nothing written, no keyset entered (L2b)', JSON.stringify(p2));
  ok(await loadP(card4, pieceOf(notHeld, 1)) === '6a8f', '40  and the bound holds for it: a second past the one output 6A8F (L2b)');

  /* ---- the keyset table read before a PIN payment's BEGIN (the keeper, 2026-12-04, d7 A; backlog 574): GET_CARD P1 = 2 is said to any
   * reader (APDU.md at 39c42b1b: "the keyset table (`GET_CARD` P1 = 2)" among what a stranger learns; CashuApplet processGetCard, P1 = 2:
   * no PIN or grant asked, the state byte with ENTRY_OWN cleared), and it touches neither pinVerifiedFlag nor allState (no payment begun
   * before it to give up), so the PIN to pay given in the tap still holds for the payment after it. ---- */
  await tap(card4);
  ok(await card4.send('b016020000') === '01' + ks + '42' + '9000', '40a GET_CARD P1 = 2 with no PIN: the table, one entry (the keyset, in use, its keys taught)');
  await tap(card4, PIN_PAY);
  const tbl = await card4.send('b016020000');
  const p3 = await payBy(card4, 1, [1]);
  ok(sw(tbl) === '9000' && p3.begin === '9000' && p3.sign && await loadP(card4, pieceOf(ks, 1)) === '019000' && await loadP(card4, pieceOf(ks, 1)) === '6a8f',
    '40b under the PIN to pay alone, the table read before BEGIN: the payment by its price signed after it, its load bound as ever (01 9000, then 6A8F)', JSON.stringify({ tbl: sw(tbl), p3 }));

  /* ---- SET_PIN on a card 3.3 with a PIN (candidate 14, D276, the keeper 2026-12-04): APDU.md SET_PIN at 39c42b1b ("on a card with a
   * PIN, 6982 with its PIN not given to read in this tap (whatever its wrong tries)"), CashuApplet processSetPin (requirePinSetAndVerified,
   * then requireHeld on a used card: TAP_READ not set 6982), HandOverTest aForgottenPinKeepsTheMoneysRecord, HoldNoLongerThanNeededTest ---- */
  const WRONG = 'b04000000439393939';
  const through = async (cd, apdu) => { let a = ''; for (let k = 0; k < 4000; k++) { a = await cd.send(apdu); if (a !== '6a98') break; } return a; };
  // (SET_PIN wants nothing unspent or owed, requireNothingOwed: the card emptied first, a payment of all its places under the PIN)
  await tap(card4, PIN);
  const places = card4.state.slots.map((x, i) => (x && x.status === 1 ? i : -1)).filter((i) => i >= 0);
  const all = await card4.send('b0220200' + byte(places.length) + places.map(byte).join(''));
  const total = parseInt(body(all).slice(0, 8), 16);
  const allOut = await card4.send('b0230000' + '25' + out37(total));
  let allSig = '';
  for (let k = 0; k < 64; k++) { allSig = await card4.send('b024000000'); if (allSig !== '00019000') break; }
  ok(sw(all) === '9000' && allOut === '9000' && sw(allSig) === '9000' && pieces4() === 0, '41a the card emptied: every place paid', JSON.stringify({ all: sw(all), allOut, allSig: sw(allSig), left: pieces4() }));
  await tap(card4);
  const wrongs = [];
  for (let k = 0; k < 3; k++) wrongs.push(await through(card4, WRONG));
  ok(wrongs.join() === '63c1,63c2,63c3', '41  three wrong tries in a row on a card with no owner: 63C1, 63C2, 63C3, never blocked', wrongs.join());
  ok(await card4.send('b04100000435363738') === '6982', '42  SET_PIN after three wrong tries: 6982, no forgotten PIN replaced (D276; until candidate 14 9000)');
  ok(card4.state.log.taps > 0 && card4.state.pin === '31323334', '43  and the PIN and the card’s history stay (HandOverTest: the forgotten PIN not replaced)');
  ok(await through(card4, PIN) === '9000', '44  the right PIN, after its wait, opens it');
  const s45 = await card4.send('b04100000435363738'); ok(s45 === '6982', '45  under the PIN, on a used card with no held tap: 6982 (requireHeld, TAP_READ not set)', s45);
  await tap(card4, PIN_PAY);
  ok(await card4.send('b04100000435363738') === '6982', '46  under the PIN to pay alone: 6982 (requirePinSetAndVerified: pinVerifiedFlag 1 alone)');
  await tap(card4, PIN);
  const heldLog = await through(card4, 'b018000000');
  ok(sw(heldLog) === '9000' && await card4.send('b04100000435363738') === '9000', '47  under the PIN in a held tap: the PIN replaced (9000)', sw(heldLog));
  await tap(card4);
  ok(await card4.send(PIN) === '63c1' && await through(card4, 'b04000000435363738') === '9000', '48  the old PIN is wrong now, the new one opens it');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
