'use strict';
/* card-pay-price-33.js — a card 3.3 is paid by its price (D263, D265, D267): the card picks, and the till reads only what the payment
 * needs.
 *
 *     FOXY_CARD_VERSION=3.2 node tests/card-pay-price-33.js
 *
 * A card 3.3 keeps its balance, its pieces, its change openings and its history to its holder. A till pays it by the price:
 * SPEND_ALL_BEGIN P1 bit 2 (bit 3 with no route), unit ‖ price ‖ its 16 random bytes; the card's picks read by handle (GET_PIECES
 * P2 = 2, GET_DLEQ); a PIN given for the payment is given to pay alone (VERIFY_PIN P2 = 01). Checked here, each against the stand-in
 * (tests/flashcard-card.js), which models the private reads and the picking rule:
 *   1  no PIN, online: BEGIN by price; no balance, piece list, history or change read; the card's own change made in the same payment
 *   2  no PIN, offline: BEGIN with bit 3, the least change; the change owed, which lights PICKUP MONEY (`cardChangeWaits`)
 *   3  with the PIN: VERIFY_PIN P2 = 01 before BEGIN by price, and still no reads
 *   3b the stand-in: LOAD_PROOF under a PIN given to pay alone only once a payment is signed in the tap (the card soon to come)
 *   4  flags bit 0 clear with no PIN: asked with the card held (`askPin`), VERIFY_PIN P2 = 01, no second BEGIN; without `askPin`, pin-needed
 *   5  6A89 said as the payer not having enough; two no-PIN payments given up a day, then 6982, said as the PIN wanted
 *   6  SPEND_ALL_AGAIN P1 = 0 without the PIN only with the till's 16 bytes
 *   6b and the claim of a no-PIN payment whose answer was lost asks P1 = 0 with that payment's stored 16 bytes (`cardClaimsAsked`)
 *   7  a card 3.2 is paid as before: by named places, its short listing read
 *   8  `cardOpeningsFree`: sixteen on a card 3.3, eight before
 *   8b its owner's phone (`mine`, MY CARDS) gives the grant before reading its pieces, and sees the real drawer
 *   9  the APDUs a payment takes, a card 3.2 against a card 3.3, said in the log
 */
const { funded, newCard, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : '  (' + detail + ')'));
  if (!good) failed += 1;
};
const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
const ins = (a) => String(a).slice(2, 4).toLowerCase();
const p1 = (a) => parseInt(String(a).slice(4, 6), 16);
const p2 = (a) => String(a).slice(6, 8).toLowerCase();
// what a payment by its price never reads: the balance and the pieces' lists (GET_PIECES P2 = 0 and 3), the history, change openings, DLEQ by place
const READS = (list) => list.filter((a) => ['11', '12', '13', '14', '18'].includes(ins(a)) || (ins(a) === '17' && p2(a) !== '02'));
const pay = (R, card, o) => R.W.cardPay(card, o).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message), e }));

async function aCard(H, version, noPin) {
  const c = newCard(H, undefined, { version });
  await H.W.cardSetUp(c, { pin: '1234', recoverable: false });
  await binaryLoad(H, c, 4096, { pin: '1234' });
  c.tap();
  if (noPin !== 0) await H.W.cardSetLimit(c, { noPin: noPin || 200000 });
  return c;
}

(async () => {
  const H = await funded({ feePpk: 0 }, 80000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const counts = {};

  // 1. no PIN, online
  {
    const card = await aCard(H, '3.3');
    online(R);
    card.tap(); card.sent.length = 0;
    const r = await pay(R, card, { sats: 1000 });
    await settle();
    const begins = card.sent.filter((a) => ins(a) === '22');
    counts['3.3 no PIN, online'] = card.sent.length;
    ok(!r.refused && begins.length === 1 && (p1(begins[0]) & 4) && !(p1(begins[0]) & 8) && begins[0].slice(8, 10) === '15',
      '1  no PIN, online: one BEGIN by price (P1 bit 2, not bit 3), 21 bytes of data', JSON.stringify({ r: r.refused, begins }));
    ok(READS(card.sent).length === 0 && !card.sent.some((a) => ins(a) === '19' && card.sent.indexOf(a) < card.sent.indexOf(begins[0])),
      '1b no balance, piece list, history or change opening read before the payment', JSON.stringify(READS(card.sent)));
    const picked = card.state.pickedLast;
    ok(picked && picked.price === 1000 && card.sent.filter((a) => ins(a) === '17' && p2(a) === '02').length === Math.ceil(picked.list.length / 3),
      '1c the card picked; its pieces read by handle (GET_PIECES P2 = 2, three a command)', JSON.stringify(picked));
    const change = card.sent.filter((a) => ins(a) === '26').length;
    const sum = picked.list.reduce((m, i) => m + parseInt(card.state.slots[i].data.substr(16, 8), 16), 0);
    let bits = 0; for (let v = sum - 1000; v > 0; v = Math.floor(v / 2)) bits += v % 2;
    ok(change === bits, '1d the card makes all of its change in the payment, one opening a power of two (' + bits + ')', JSON.stringify({ change, bits, sum }));
  }

  // 2. no PIN, offline
  {
    const card = await aCard(H, '3.3');
    offline(R);
    card.tap(); card.sent.length = 0;
    const r = await pay(R, card, { sats: 1000, offline: true });
    counts['3.3 no PIN, offline'] = card.sent.length;
    const begins = card.sent.filter((a) => ins(a) === '22');
    const owed = card.state.openings.filter((x) => x.state === 'pending').length;
    ok(!r.refused && begins.length === 1 && (p1(begins[0]) & 12) === 12 && READS(card.sent).length === 0 && owed > 0,
      '2  no PIN, offline: BEGIN by price with bit 3, no reads, the change owed', JSON.stringify({ r: r.refused, begins, owed, reads: READS(card.sent) }));
    online(R);
    card.tap();
    const seen = await R.W.cardLook(card);
    ok(R.W.cardChangeWaits(seen) === true, '2b the change owed lights PICKUP MONEY (GET_INFO byte 29)');
  }

  // 3. with the PIN
  {
    const card = await aCard(H, '3.3', 0);
    online(R);
    card.tap(); card.sent.length = 0;
    const r = await pay(R, card, { sats: 1000, pin: '1234' });
    counts['3.3 with the PIN, online'] = card.sent.length;
    const verify = card.sent.filter((a) => ins(a) === '40');
    const begins = card.sent.filter((a) => ins(a) === '22');
    ok(!r.refused && verify.length === 1 && p2(verify[0]) === '01' && card.sent.indexOf(verify[0]) < card.sent.indexOf(begins[0])
      && begins.length === 1 && (p1(begins[0]) & 4) && READS(card.sent).length === 0,
      '3  with the PIN: VERIFY_PIN P2 = 01 before one BEGIN by price, no reads', JSON.stringify({ r: r.refused, verify, begins, reads: READS(card.sent) }));
  }

  // 3b. the stand-in's LOAD_PROOF under a PIN given to pay alone: refused with no payment signed in the tap
  {
    const card = await aCard(H, '3.3');
    card.tap();
    await card.send('00a404000bf04341534855434152440100');
    const v = (await card.send('b040000104' + '31323334')).slice(-4);
    const lp = (await card.send('b0300102' + 'b1' + '00'.repeat(177))).slice(-4);
    ok(v === '9000' && lp === '6982', '3b the stand-in: LOAD_PROOF under the PIN to pay alone, no payment signed in the tap: 6982', JSON.stringify({ v, lp }));
  }

  // 4. flags bit 0 clear, no PIN: asked with the card held, no BEGIN again
  {
    const card = await aCard(H, '3.3');
    const send0 = card.send.bind(card);
    // (the allowance the card answers in GET_INFO covers the price; its BEGIN says the pieces it picked do not fit it)
    card.send = (a) => send0(a).then((r) => (ins(a) === '22' && /9000$/.test(r) ? r.slice(0, 138) + '00' + r.slice(140) : r));
    online(R);
    card.tap(); card.sent.length = 0;
    let asked = 0;
    const r = await pay(R, card, { sats: 1000, askPin: () => { asked += 1; return Promise.resolve('1234'); } });
    const begins = card.sent.filter((a) => ins(a) === '22');
    const verify = card.sent.filter((a) => ins(a) === '40');
    ok(!r.refused && asked === 1 && begins.length === 1 && verify.length === 1 && p2(verify[0]) === '01' && card.sent.indexOf(verify[0]) > card.sent.indexOf(begins[0])
      && card.state.priceTries.n === 0,
      '4  flags bit 0 clear: the PIN asked with the card held, VERIFY_PIN P2 = 01 after BEGIN, no BEGIN again, the try taken back',
      JSON.stringify({ r: r.refused, asked, begins: begins.length, verify, tries: card.state.priceTries }));
    card.send = send0;
    const card2 = await aCard(H, '3.3');
    const send2 = card2.send.bind(card2);
    card2.send = (a) => send2(a).then((x) => (ins(a) === '22' && /9000$/.test(x) ? x.slice(0, 138) + '00' + x.slice(140) : x));
    card2.tap(); card2.sent.length = 0;
    const r2 = await pay(R, card2, { sats: 1000 });
    ok(r2.refused === 'pin-needed' && !card2.sent.some((a) => ins(a) === '24'), '4b and with no way to ask it in the tap: pin-needed, nothing signed', JSON.stringify({ r: r2.refused }));
    card2.send = send2;
  }

  // 5. 6A89, and the no-PIN tries
  {
    const card = await aCard(H, '3.3');
    online(R);
    card.tap();
    const r = await pay(R, card, { sats: 100000 });
    ok(r.refused === 'not-enough' && r.e.message === 'The payer does not have enough to cover this payment.' && card.state.priceTries.n === 1,
      '5  6A89: said as the payer not having enough; counted on the card', JSON.stringify({ r: r.refused, m: r.e && r.e.message, tries: card.state.priceTries }));
    card.tap();
    await pay(R, card, { sats: 100000 });
    card.tap();
    const r3 = await pay(R, card, { sats: 100 });
    ok(r3.refused === 'pin-needed' && r3.e.sw === '6982', '5b after two given up, the third no-PIN BEGIN is 6982: the PIN asked for', JSON.stringify({ r: r3.refused, sw: r3.e && r3.e.sw }));
    card.tap();
    const r4 = await pay(R, card, { sats: 100, pin: '1234' });
    ok(!r4.refused, '5c the PIN pays', JSON.stringify({ r: r4.refused }));
  }

  // 6. SPEND_ALL_AGAIN P1 = 0 with no PIN: only with the till's 16 bytes
  {
    const card = await aCard(H, '3.3');
    online(R);
    card.tap(); card.sent.length = 0;
    await pay(R, card, { sats: 300 });
    const begin = card.sent.filter((a) => ins(a) === '22')[0];
    const till16 = begin.slice(10 + 10, 10 + 42);
    card.tap();
    await card.send('00a404000bf04341534855434152440100');
    const without = (await card.send('b025000040')).slice(-4);
    const wrong = (await card.send('b0250000' + '10' + '00'.repeat(16) + '40')).slice(-4);
    const right = await card.send('b0250000' + '10' + till16 + '40');
    ok(without === '6982' && wrong === '6982' && right.slice(-4) === '9000' && right.length === 132,
      '6  SPEND_ALL_AGAIN P1 = 0 with no PIN: 6982 without the till’s 16 bytes, the signature with them', JSON.stringify({ without, wrong, right: right.slice(-4) }));
  }

  // 6b. the claim path: a no-PIN payment's SIGN answer lost, its digest not answered (P1 = 1, 6A88), and the card's last signature asked
  // (P1 = 0) with the 16 bytes its BEGIN gave, kept on the payment's row
  {
    const card = await aCard(H, '3.3');
    online(R);
    card.tap(); card.sent.length = 0;
    card.loseAnswerOf('24', 1);
    const r1 = await pay(R, card, { sats: 300 });
    const till16 = card.sent.filter((a) => ins(a) === '22')[0].slice(20, 52);
    card.tap(); card.sent.length = 0;
    const send0 = card.send.bind(card);
    card.send = (a) => (/^b02501/.test(a) ? Promise.resolve('6a88') : send0(a));
    const r2 = await pay(R, card, { sats: 300 });
    await settle();
    const again0 = card.sent.filter((a) => ins(a) === '25' && p1(a) === 0);
    ok(r1.refused === 'interrupted' && !r2.refused && again0.length >= 1 && again0[0] === 'b0250000' + '10' + till16 + '40',
      '6b the claim of a no-PIN payment whose answer was lost: SPEND_ALL_AGAIN P1 = 0 with its stored 16 bytes, the signature had, no PIN asked',
      JSON.stringify({ r1: r1.refused, r2: r2.refused, again0 }));
    card.send = send0;
  }

  // 7. a card 3.2: as before
  for (const pin of ['', '1234']) {
    const card = await aCard(H, '3.2', pin ? 0 : undefined);
    online(R);
    card.tap(); card.sent.length = 0;
    const r = await pay(R, card, pin ? { sats: 1000, pin } : { sats: 1000 });
    counts['3.2 ' + (pin ? 'with the PIN' : 'no PIN') + ', online'] = card.sent.length;
    const begins = card.sent.filter((a) => ins(a) === '22');
    ok(!r.refused && begins.length >= 1 && begins.every((a) => !(p1(a) & 4)) && card.sent.some((a) => ins(a) === '17' && p2(a) === '03')
      && card.sent.filter((a) => ins(a) === '40').every((a) => p2(a) === '00'),
      '7  a card 3.2' + (pin ? ' with the PIN' : '') + ': by named places, its short listing read, VERIFY_PIN P2 = 00', JSON.stringify({ r: r.refused, begins }));
  }
  {
    const card = await aCard(H, '3.2');
    offline(R);
    card.tap(); card.sent.length = 0;
    await pay(R, card, { sats: 1000, offline: true });
    counts['3.2 no PIN, offline'] = card.sent.length;
    online(R);
  }

  // 8b. the owner's read of a card 3.3: the grant (ALLOW_LOAD) before the pieces (GET_PIECES), so the drawer is seen
  {
    const card = newCard(H, undefined, { version: '3.3' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    await binaryLoad(H, card, 4096, { pin: '1234' });
    card.tap(); card.sent.length = 0;
    const read = await H.W.cardLook(card, { mine: true });
    const iGrant = card.sent.findIndex((a) => ins(a) === '45'), iPieces = card.sent.findIndex((a) => ins(a) === '17');
    ok(read.info.owner && read.balance === 4096 && read.pieces.length >= 1 && iGrant >= 0 && iPieces > iGrant
      && card.sent.filter((a) => ins(a) === '45').length === 1,
      '8b its owner’s read: the grant once, before the pieces; the real drawer seen',
      JSON.stringify({ owner: read.info.owner, balance: read.balance, pieces: read.pieces.length, iGrant, iPieces }));
  }

  // 8. the openings a card has free
  {
    const of = (v, n, owed) => H.W._cardOpeningsFree({ info: { version: v, changeOwed: !!owed }, openingsN: n });
    ok(of('3.3', 0) === 16 && of('3.3', 3) === 13 && of('3.2', 3) === 5 && of('3.3', undefined) === 16 && of('3.2', undefined) === 8,
      '8  free openings: sixteen on a card 3.3, eight before', JSON.stringify([of('3.3', 0), of('3.3', 3), of('3.2', 3), of('3.3', undefined), of('3.2', undefined)]));
  }

  console.log('      APDUs a payment of 1,000 from a card of 4,096 (no hold): ' + JSON.stringify(counts));
  console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('THREW', e); process.exit(1); });
