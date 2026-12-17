'use strict';
/* flashcard-units.js — a card of Cashu Card 2.3: dollars and bitcoin on one card at its one mint.
 *
 *     node tests/flashcard-units.js
 *
 * The card's part is the card program's spec/APDU.md (`SELECT` answering 02 03): a table of the keysets it holds and their units, its
 * limits in its own unit, the other unit weighed at a rate the owner's phone writes, one unit a payment, and the format byte 5 while it
 * holds a keyset of the other unit. The phone's part is design section 9, and this pins it against the model of the card
 * (tests/flashcard-card.js, held to the applet's own recording by tests/flashcard-model.js) and the test mint with a sat and a usd
 * keyset:
 *
 *   1  the model: the version, GET_INFO P1 = 3, the table and its mark, the cap on entries without it, the format by content, the
 *      conversion ceil(S x 100 / R), 6A99 to 6A9D and 6B00 in the applet's order, GET_BALANCE P1 = 1, GET_LOG P1 = 2, 3
 *   2  a card of one unit: set up, loaded, paid from, read, taken off; format 4
 *   3  two units loaded and read: format 5, the table, each unit's pieces and balance, the record's balance alone in `balance`
 *   4  the bytes the phone sends: a load of each unit (P2 = 03, the unit first), a limit (the owner's form), the PIN form at set-up
 *      (eighteen bytes, the rate and the no-PIN window with them), and a payment of each unit (the places of that unit alone)
 *   5  one ceiling across both units in the card's own unit: a dollar payment weighed at the rate, the allowance counted across units,
 *      the PIN asked
 *   6  the rate at its owner's visit: it follows the price within half and twice of the card's own, and a bitcoin card's figures set in
 *      dollars follow it past 2%; never a first rate unasked
 *   7  always ask: a till that asks both units of a card that holds both is told to ask (`choose-unit`); the holder's choice pays; a till
 *      of one unit, or a card that holds one, asks nothing
 *   8  SWAP between the two balances: off in one unit, swapped at the mint, on in the other; withdraw all of both in one tap
 *   9  the drawer: four of every size in each unit on a card of both, a refill of one unit never counting the other's pieces
 *   10 refusals in words: 6A9D a new currency by a phone that is not the owner, 6A99 sats onto a card with a limit and no rate (written
 *      first by the owner's phone), a format-5 card refused by a phone that knows no units
 *   12 the log and the receipts by unit (bit 5, the other unit's count, each receipt's unit)
 *   13 no format compared with 4 alone in the three files
 *   14 the screens: two pills, WITHDRAW asking which currency first on the CURRENCY screen and taking it off in that one, the till's
 *      PAY FROM WHICH? with a short currency greyed, and the rate guard asked once from the owner's read
 *   15 what review found: all of a card whose record's currency is empty, a card's SWAP priced before its money comes off and the fee's
 *      unused part put back, PAY FROM WHICH? at another mint, the dollars offered where the sats are short, no false pieces above the
 *      limit, no price no write, figures in the unit they are said in, a choice backed out of, the rate's price, LIMITS by what is held

 *   16 what a second look found: at another mint that charges for spending pieces, the currency chosen is the one its fee is worked out
 *      on and the one that pays, end to end; a card of both short of sats at a bitcoin till pays from its dollars, end to end, and says
 *      why; the limit screen of a card of both says its pieces stay as they are, and asks no PIN to recut; set-up with no price says
 *      the card was not set up
 *   17 the set-up's currency, asked of nobody (the keeper, 2026-12-03): at a mint of both, a card of both in dollars, its limit with its
 *      rate (none with no price and a limit: not set up), ADD FUNDS asking which every time, sats going on after; a card set up for
 *      BITCOIN before (older) never asks and refuses nothing the card can do, and SEND refuses dollars it cannot turn into sats; a
 *      set-up for somebody else in dollars too, the sats sent going on beside them. A card of both shows two pills at nothing from
 *      the moment set-up ends, the ceiling said for both and SWAP greyed with its reason while a side is empty; a phone that did
 *      not set it up shows what the card holds
 *   18 what the owner found: ADD FUNDS asks the PIN of a card of 1.21 and on from the card just read, and a load the card refuses
 *      for want of it asks for it; SEND > FOXY CARD to a card of both in the currency the send was started in, or asked once the card
 *      is read, a card of one currency still refusing the other; the card's SEND asks the way to pay first and the currency only on
 *      the confirmation, where both could pay
 *   19 ADD FUNDS as the owner pressed it on the card's screen of a card of both: the PIN pad before any card sheet, then one tap
 *      that writes; and money left waiting for the card (the row in its HISTORY, TAP CARD on NOT PAID) the same: PIN, then one tap,
 *      never a tap refused for want of the PIN and a second one after the pad
 *   22 the review of b30/setup-currency: a dollar card with no owner, a limit and no rate (an older holder's card) is refused sats
 *      before anything is made, in true words, its rate asked in the load's PIN tap; one with a rate takes them; sats made for one
 *      before (owed) are said to be locked to it; at a mint of dollars alone a card is set up in dollars, not as one of both; with
 *      the mint's currencies not known, the set-up does not begin
 *   23 LIMITS in the card's own unit (handoff 1C): a dollar card that holds bitcoin, $10 typed for NO PIN MAXIMUM and $5 a second
 *      for PER SECOND LIMIT, is 1,000 and 500 cents in the yes and on the card; both currencies, dollars alone, and a bitcoin card
 *      holding either; a figure in the other unit refused by the yes's number and by the write; CHECK YOUR LIMITS once, at the
 *      owner's read of a dollar card whose limits were written before this build
 *
 * Every page ends with its books per unit off by 0. */
const fs = require('fs');
const path = require('path');
const { funded, page, newCard, settle, why, renewTaps, OTHER_WORDS, MINT, MINT2, CARD_V_HEX, CARD_V } = require('./flashcard-kit');
// (a first load cut eight deep and written in one tap, as before 2026-11-06: this suite's drawers are such a load's; flashcard-tap-time.js holds the defaults)
require('./flashcard-kit').deepFirstLoads(8);
require('./flashcard-kit').uncappedTaps();
const { booksWrong } = require('./harness');
const { makeCard } = require('./flashcard-card');
const { appOn, until, pad, card: cardUp, vals, settle: uiSettle, speed } = require('./flashcard-ui-kit');
/* One of the app's methods, out of the text of its file, by its first line (as flashcard-ui-kit.js lifts them). */
const liftFrom = (file, sig) => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', file), 'utf8');
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('no method ' + sig);
  let i = src.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
  return src.slice(at + 3, i + 1);
};

let failed = 0, passed = 0;
// what LIMITS says under it in the card's MENU (what the card pays without its PIN)
const limitsSub = (v) => ((v.fcMenuItems || []).find((k) => k.label === 'LIMITS') || {}).sub || '';
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail !== undefined && !good ? ' — ' + detail : ''));
  if (good) passed += 1; else failed += 1;
};
const ONLY = String(process.env.ONLY || '').split(',').filter(Boolean).map(Number);
const want = (n) => !ONLY.length || ONLY.indexOf(n) >= 0;
const PRICE = 100000;   // dollars a bitcoin: a rate of 1,000 sats a dollar
const sw = (a) => a.slice(-4);
const cmds = (card, ins) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins);
const booksGood = (name, ...pages) => {
  const wrong = [];
  pages.forEach((c) => booksWrong(c).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books add up in each unit', wrong.join(' | '));
};
async function fundUsd(c, cents) { return c.W.claim((await c.W.invoice(cents, '', { unit: 'usd' })).hash); }

/* H, the card's owner, with sats and dollars at a mint of both, and a card set up in `unit` with the holder's two numbers
 * (dollars: $10.00 on one payment, $2.00 with no PIN) at PRICE; R, a stranger at the same mint (a till). */
async function world(o) {
  const opts = o || {};
  const H = await funded({ units: ['sat', 'usd'] }, opts.sats === undefined ? 50000 : opts.sats);
  await fundUsd(H, opts.cents || 20000);
  const R = await funded({ units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H, undefined, Object.assign({}, opts.card || {}));
  const setUp = Object.assign({ pin: '1234', unit: opts.unit || 'sat', price: PRICE }, opts.limits === false ? {} : { tapLimit: 10000, tapUsd: 10, noPin: 2000, noPinUsd: 2 });
  if (setUp.unit === 'usd' && opts.limits !== false) Object.assign(setUp, { tapLimit: 1000, tapUsd: 0, noPin: 200, noPinUsd: 0 });
  /* `opts.session`: through the phone's own card session, as the app sets a card up (flashcard-kit.js), so the phone's model of the
   * keeper's rule (`phone.gate`) pegs the set-up's figures at the claim, over its nonce for the card's AUTH (B3-H7). Without it the phone
   * never saw the set-up: the figures that are off (0) are nobody's, and a routine re-peg asks (CardOwner.figuresAdopted, AND-H10). */
  if (opts.session) {
    H.nfc = card;
    await H.W.cardSession('Hold the card.', (link) => H.W.cardSetUp(link, setUp));
  } else await H.W.cardSetUp(card, setUp);
  return { H, R, card };
}
const add = (H, card, amount, unit, o) => { card.tap(); return H.W.cardAdd(card, Object.assign({ amount, unit, pin: '1234', price: PRICE }, o || {})); };
const pay = (R, card, o) => { card.tap(); card.sent.length = 0; return R.W.cardPay(card, Object.assign({ pin: '1234' }, o)).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message), error: e })); };

(async () => {
  /* ---- 1: the model ---------------------------------------------------------------------------------------------- */
  if (want(1)) {
    const c = await funded({ units: ['sat', 'usd'] }, 0);
    const card = makeCard({ window: c.window });
    const ask = (a) => card.send(a);
    ok((await ask('00a404000bf04341534855434152440100')) === CARD_V_HEX + '9000', 'SELECT answers ' + CARD_V_HEX);
    const info3 = await ask('b001030000');
    ok(sw(info3) === '9000' && info3.length === 51 * 2 + 4 && info3.substr(16, 2) === '04' && info3.substr(86, 2) === '00',
       'GET_INFO P1 = 3: 51 bytes, format 4, no book before the first SET_CARD', info3);
    // a card of sats with an owner and a PIN, as the phone sets one up
    const H = await funded({ units: ['sat', 'usd'] }, 0);
    // (a card of an older file, which enters a keyset only with a piece of it: the set-up teaches it nothing, so the table starts empty)
    const c2 = newCard(H, undefined, { teachNoEntry: false });
    await H.W.cardSetUp(c2, { pin: '1234', unit: 'sat', price: PRICE });
    ok(c2.state.book && c2.state.book.table.length === 6 && c2.state.book.table.every((x) => x.state === 0), 'the first SET_CARD makes the book: six free entries');
    const s = c2.state;
    const piece = (ks, amount, n) => ks + ('00000000' + amount.toString(16)).slice(-8) + ('0' + n).slice(-2).repeat(32) + '02' + 'ab'.repeat(32) + '00000000';
    const KS_A = 'aa00000000000001', KS_B = 'bb00000000000001', KS_C = 'aa00000000000002', KS_D = 'aa00000000000003', KS_E = 'aa00000000000004';
    // LOAD_PROOF: P2 bit 1 the loader's word on keys per load (always), bit 0 the unit first (`p2` 1); `p2` 4 a bit the card does not know
    const load = (p2, body, p1) => '' + 'b030' + ('0' + (p1 || 0)).slice(-2) + ('0' + (p2 | 2).toString(16)).slice(-2) + ('0' + (body.length / 2).toString(16)).slice(-2) + body;
    c2.tap();
    await c2.send('00a404000bf04341534855434152440100');
    await c2.send('b04000000431323334');
    ok(sw(await c2.send(load(0, piece(KS_A, 2000, 1)))) === '9000' && s.book.table[0].state === 0x40, 'a plain load enters its keyset as the record’s unit, unmarked (40)');
    ok(sw(await c2.send(load(1, '01' + piece(KS_B, 150, 2)))) === '6a9d', 'a new keyset labelled the other unit under the PIN alone: 6A9D, nothing written');
    ok(sw(await c2.send(load(4, '01' + piece(KS_B, 150, 2)))) === '6b00', 'a P2 with a bit the card does not know: 6B00');
    ok(sw(await c2.send(load(1, '02' + piece(KS_B, 150, 2)))) === '6a80', 'a unit over 01: 6A80');
    ok(sw(await c2.send(load(1, '01' + piece(KS_B, 150, 2).slice(0, 160)))) === '6700', 'a labelled length that is not 82, 163, 244 or 178: 6700');
    // ask the wallet for a real owner's grant through a tap of its own
    c2.tap();
    const seen = await H.W.cardLook(c2, { mine: true, price: PRICE });
    ok(seen.mine === true && c2.state.grant === true, 'the owner’s read gives the grant in the tap');
    await c2.send('b04000000431323334');
    ok(sw(await c2.send(load(1, '01' + piece(KS_B, 150, 2)))) === '9000' && s.book.table[1].state === 0xc1, 'with the PIN and the grant: entered, marked (C1)');
    ok((await c2.send('b001030000')).substr(16, 2) === '05' && (await c2.send('b016000000')).substr(0, 2) === '05', 'format 5 now, in GET_INFO and GET_CARD');
    ok(sw(await c2.send(load(1, '01' + piece(KS_A, 5, 3)))) === '6a9b', 'the sats keyset labelled dollars: 6A9B');
    ok((await c2.send('b016020000')) === '02' + KS_A + '40' + KS_B + 'c1' + '9000', 'GET_CARD P1 = 2: the count and each entry in use, its nine bytes');
    ok((await c2.send('b011010000')) === '02' + '0001000007d0' + '010100000096' + '9000', 'GET_BALANCE P1 = 1: sats first, then dollars, each its pieces and sum');
    ok((await c2.send('b011000000')) === '000007d09000', 'GET_BALANCE P1 = 0: the record’s unit alone');
    // a payment of both units at once
    c2.tap();
    await c2.send('00a404000bf04341534855434152440100');
    await c2.send('b04000000431323334');
    ok(sw(await c2.send('b02203000200' + '01')) === '6a9a', 'SPEND_ALL_BEGIN of a sats place and a dollar place: 6A9A');
    // the cap on entries without the mark: a third unmarked keyset is 6A9C while two live ones lack it
    ok(sw(await c2.send(load(0, piece(KS_C, 300, 4)))) === '9000', 'a second sats keyset under the PIN alone, unmarked');
    ok(sw(await c2.send(load(0, piece(KS_D, 400, 5)))) === '6a9c', 'a third unmarked one while two live ones lack the mark: 6A9C');
    // the conversion, as the card counts it into its allowance: ceil(S x 100 / R)
    const toCents = (S, R) => { const q = (BigInt(S) * 100n + BigInt(R) - 1n) / BigInt(R); return q > 4294967295n ? 4294967295 : Number(q); };
    ok(toCents(1, 1000) === 1 && toCents(1000, 1000) === 100 && toCents(1001, 1000) === 101 && toCents(4294967295, 100) === 4294967295 && toCents(4294967295, 99) === 4294967295,
       'the conversion is ceil(S x 100 / R), past four bytes taken as FF FF FF FF (U16)');
    // SET_LIMIT's lengths on a sats record (the owner's form): sixteen taken, the old twelve refused
    ok(c2.state.rate === 1000 && c2.state.tapLimit === 0, 'a card set up with no limit is given its rate all the same, while it is empty (the PIN form)');
    void KS_E;
    // GET_LOG P1 = 4: 6A86
    ok(sw(await c2.send('b018040000')) === '6a86', 'GET_LOG with P1 = 4: 6A86');
    booksGood('the model', c, H);
  }

  /* ---- 2: a card of one unit ------------------------------------------------------------------------------------- */
  if (want(2)) {
    const { H, R, card } = await world({ limits: false });
    const r = await add(H, card, 3000, 'sat');
    ok(r.amount === 3000 && r.unit === 'sat', 'a load of sats onto a card in sats', JSON.stringify(r && { amount: r.amount, unit: r.unit }));
    card.tap();
    card.sent.length = 0;
    const seen = await H.W.cardLook(card, { mine: true, price: PRICE });
    ok(seen.info.format === 4 && seen.info.units === true && !seen.info.twoUnits,
       'read: format 4, one currency', JSON.stringify([seen.info.format, seen.info.units, !!seen.table, cmds(card, '16').map((a) => a.substr(4, 2))]));
    ok(seen.balance === 3000 && seen.units.sat.balance === 3000 && seen.units.usd.balance === 0, 'its balance, all of it the record’s unit');
    ok(cmds(card, '01').length > 0 && cmds(card, '01').every((a) => a.substr(4, 2) === '04'), 'GET_INFO is asked with P1 = 4', cmds(card, '01').map((a) => a.substr(4, 2)).join());
    const p = await pay(R, card, { sats: 250 });
    ok(p.amount === 250 && p.unit === 'sat', 'a till paid 250 sats from it, nothing asked of the holder', JSON.stringify(p.refused || p.amount));
    ok(!cmds(card, '16').some((a) => a.substr(4, 2) === '02'), 'the till never asks for the table of a card of one unit');
    card.tap();
    const w = await H.W.cardWithdraw(card, { pin: '1234' }).then((x) => x, (e) => ({ refused: e.card || e.message }));
    ok(!w.refused && w.unit === 'sat' && w.amount > 0 && !w.also, 'all of it taken off, in its one unit', JSON.stringify(w.refused || w.amount));
    await settle();
    booksGood('one unit', H, R);
  }

  /* ---- 3 and 4: two units loaded and read; the bytes -------------------------------------------------------------- */
  if (want(3) || want(4)) {
    const { H, R, card } = await world({});
    ok(card.state.book.table.filter((x) => x.state).map((x) => x.keyset + ':' + x.state).join() === H.mint.keysetId().slice(0, 16) + ':66',
       'the set-up taught the card its own currency’s keyset and no other: entered as bitcoin and taught, unmarked (66), before the first deposit', JSON.stringify(card.state.book.table.filter((x) => x.state)));
    card.sent.length = 0;
    const s1 = await add(H, card, 3000, 'sat');
    const satLoads = cmds(card, '30');
    card.sent.length = 0;
    const u1 = await add(H, card, 500, 'usd');
    const usdLoads = cmds(card, '30');
    ok(s1.amount === 3000 && s1.unit === 'sat' && u1.amount === 500 && u1.unit === 'usd', 'sats and dollars loaded onto one card', JSON.stringify([s1.amount, u1.amount, u1.unit]));
    ok(satLoads.length > 0 && satLoads.every((a) => (parseInt(a.substr(6, 2), 16) & 0xf7) === 3 && a.substr(10, 2) === '00'), 'every sats load is labelled (P2 = 03: keys per load, and the unit first; 0B on a 3.0 card, the 04 form of D212), its unit byte 00 first', satLoads[0]);
    ok(usdLoads.length > 0 && usdLoads.every((a) => (parseInt(a.substr(6, 2), 16) & 0xf7) === 3 && a.substr(10, 2) === '01'), 'every dollar load is labelled, its unit byte 01 first', usdLoads[0]);
    ok(satLoads.every((a) => ['52', 'a3', 'f4', 'b2'].indexOf(a.substr(8, 2)) >= 0 || (a.substr(6, 2) === '0b' && a.substr(8, 2) === 'd2')), 'of the lengths a labelled load is: 82, 163, 244, or 178 with the proof (210 in the 04 form)',
       satLoads.map((a) => a.substr(8, 2)).join(' '));
    ok(card.state.book.table.filter((x) => x.state).map((x) => x.state).sort((a, b) => a - b).join(',') === '66,195', 'the sats keyset stays as the set-up taught it (66: bitcoin, taught, unmarked), and the first dollar load entered the dollar keyset marked and taught (195, C3), each in its own unit',
       JSON.stringify(card.state.book.table));
    card.tap();
    card.sent.length = 0;
    const seen = await H.W.cardLook(card, { mine: true, price: PRICE });
    ok(seen.info.format === 5 && seen.info.twoUnits === true && seen.table && seen.table.list.length === 2, 'read: format 5, and the table asked and read');
    ok(seen.units.sat.balance === 3000 && seen.units.usd.balance === 500 && seen.balance === 3000, 'each unit’s balance, and `balance` the record’s alone, never a sum across units');
    ok(seen.unitSums && seen.unitSums.sat.sum === 3000 && seen.unitSums.usd.sum === 500 && cmds(card, '11').some((a) => a.substr(4, 2) === '01'),
       'the holder’s read asks the card’s own sums (GET_BALANCE P1 = 1), and they agree with the table’s sorting');
    ok(seen.pieces.length === seen.units.sat.pieces.length + seen.units.usd.pieces.length && seen.units.usd.pieces.every((x) => x.unit === 'usd'), 'every piece sorted into its unit by the table');
    const units = H.W.cardUnits(seen);
    ok(units && units.length === 2 && units[0].unit === 'sat' && units[1].unit === 'usd', 'cardUnits: both, sats first');
    // the bytes of a payment of each unit
    const ps = await pay(R, card, { sats: 100 });
    const begSat = cmds(card, '22')[0] || '';
    const pu = await pay(R, card, { asks: [{ unit: 'usd', amount: 100 }], from: 'usd' });
    const begUsd = cmds(card, '22')[0] || '';
    const placesOf = (beg) => (beg.substr(10, parseInt(beg.substr(8, 2), 16) * 2).match(/../g) || []).map((h) => parseInt(h, 16));
    const unitOfPlace = (i) => (card.state.book.table.find((x) => x.keyset === card.state.slots[i].data.substr(0, 16)) || { state: -1 }).state & 1;
    ok(ps.amount === 100 && ps.unit === 'sat' && placesOf(begSat).every((i) => unitOfPlace(i) === 0), 'a sats payment names sats places alone', begSat);
    ok(pu.amount === 100 && pu.unit === 'usd' && placesOf(begUsd).every((i) => unitOfPlace(i) === 1), 'a dollar payment names dollar places alone', begUsd + ' ' + JSON.stringify(pu.refused || [pu.amount, pu.unit]));
    if (want(4)) {
      console.log('BYTES  a sats load (header, then the unit byte):     ' + satLoads[0].slice(0, 12) + '… (' + satLoads[0].length / 2 + ' bytes)');
      console.log('BYTES  a dollar load (header, then the unit byte):   ' + usdLoads[0].slice(0, 12) + '… (' + usdLoads[0].length / 2 + ' bytes)');
      console.log('BYTES  a sats payment, SPEND_ALL_BEGIN:              ' + begSat);
      console.log('BYTES  a dollar payment, SPEND_ALL_BEGIN:            ' + begUsd);
    }
    await settle();
    booksGood('two units', H, R);
  }

  /* ---- 4: a limit with the rate, and the PIN form at set-up --------------------------------------------------------- */
  if (want(4)) {
    const H = await funded({ units: ['sat', 'usd'] }, 0);
    const card = newCard(H, undefined, {});
    await H.W.cardSetUp(card, { pin: '1234', unit: 'sat', price: PRICE, tapLimit: 10000, tapUsd: 10, noPin: 2000, noPinUsd: 2 });
    const pinForm = cmds(card, '33')[0] || '';
    ok(pinForm === 'b033000012' + '00000000' + '00002710' + '000007d0' + '07' + '000003e8' + '01',
       'set-up: the PIN form of eighteen bytes: no daily limit, 10,000 and 2,000 sats (the card’s own unit), the budget, 1,000 sats a dollar, and the no-PIN window off', pinForm);
    ok(card.state.tapLimit === 10000 && card.state.noPinLimit === 2000 && card.state.rate === 1000, 'the card holds them so');
    card.tap();
    card.sent.length = 0;
    await H.W.cardSetLimit(card, { sats: 2500, tap: true, usd: 25, unit: 'sat', price: PRICE });
    const lim = cmds(card, '34')[0] || '';
    const value = lim.slice(-16);
    ok(lim && parseInt(lim.substr(8, 2), 16) === parseInt(lim.substr(10, 2), 16) + 1 + 8 && value === '00000000' + '000009c4'
       && card.state.tapLimit === 2500 && card.state.noPinLimit === 2000 && card.state.rate === 1000,
       'CHANGE LIMIT: the owner’s form of eight bytes, no daily limit and 2,500 sats on one payment; the allowance and the rate as the card has them', value);
    console.log('BYTES  a limit with the rate, SET_LIMIT (0x34):      ' + lim.slice(0, 10) + ' <proof> ' + value);
    console.log('BYTES  the PIN form at set-up, SET_LIMIT (0x33):     ' + pinForm);
  }

  /* ---- 5: one ceiling across both units, in the card's own unit ------------------------------------------------------ */
  if (want(5)) {
    const { H, R, card } = await world({});
    // the till is not told the card's rate: it guesses at its own price, as the card's answer has the last word
    R.W._rate = PRICE; R.W._rateAt = Date.now();
    await add(H, card, 3000, 'sat');
    await add(H, card, 500, 'usd');
    // no PIN: 150 sats of the 2,000 sats' allowance (the card's own unit, $2.00 at 1,000 sats a dollar)
    const p1 = await pay(R, card, { sats: 150, pin: '' });
    ok(p1.amount === 150 && card.state.noPinSpent === 150, 'a sats payment with no PIN: 150 sats of the allowance',
       JSON.stringify([p1.refused || p1.amount, card.state.noPinSpent]));
    // dollars with no PIN: weighed at the rate into the same allowance, $1.50 at 1,000 sats a dollar being 1,500 sats
    const p2 = await pay(R, card, { asks: [{ unit: 'usd', amount: 150 }], pin: '', from: 'usd' });
    ok(p2.amount === 150 && card.state.noPinSpent === 1650, 'a dollar payment with no PIN counts into the same allowance at the rate: 150 + 1,500 sats', JSON.stringify([p2.refused || p2.amount, card.state.noPinSpent]));
    card.tap();
    const asTill = await R.W.cardLook(card, { noAuth: true });
    ok(R.W.cardNeedsPin(R.W.cardInUnit(asTill, 'sat'), 400) === true && R.W.cardNeedsPin(R.W.cardInUnit(asTill, 'sat'), 300) === false,
       'the till’s reading: 400 sats is over the 350 left, and asks the PIN first; 300 does not');
    const p3 = await pay(R, card, { sats: 900, pin: '' });
    ok(p3.refused === 'pin-needed', 'and sats over what is left of it: the PIN, asked before anything is signed', JSON.stringify(p3.refused || p3.amount));
    const p4 = await pay(R, card, { sats: 900 });
    ok(p4.amount === 900, 'with the PIN it pays');
    await settle();
    booksGood('one ceiling', H, R);
  }

  /* ---- 6: the rate and the figures set in dollars, at its owner's visit -------------------------------------------------
   * At each visit of its owner's phone the card's rate follows today's price, within half and twice of its own (the phone signs no
   * other unasked), and a bitcoin card's figures set in dollars are made the sats those dollars are worth now, where they have drifted
   * more than 2%: one SET_LIMIT, nobody asked. */
  if (want(6)) {
    const { H, card } = await world({});
    await add(H, card, 3000, 'sat');
    const visit = async (price) => { card.tap(); card.sent.length = 0; return H.W.cardLook(card, { mine: true, price }); };
    await visit(101000);
    ok(cmds(card, '34').length === 1 && card.state.rate === H.W.cardRateOf(101000) && card.state.tapLimit === 10000 && card.state.noPinLimit === 2000,
       'the price moved 1%: the rate follows it, and the figures set in dollars, within 2% of their sats, stay', JSON.stringify([card.state.rate, card.state.tapLimit, card.state.noPinLimit]));
    const r4 = await visit(104000);
    ok(card.state.rate === Math.floor(1e8 / 104000) && r4.repaced === 9615 && card.state.tapLimit === 9615 && card.state.noPinLimit === 1923,
       'the price moved 4%: the rate, and the figures set in dollars made the sats they are worth now, rounded down', JSON.stringify([card.state.rate, card.state.tapLimit, card.state.noPinLimit]));
    await visit(104000);
    ok(cmds(card, '34').length === 0, 'read again at the same price: nothing written');
    const was = card.state.rate;
    await visit(260000);
    ok(card.state.rate === was && card.state.tapLimit === Math.floor(10 / 260000 * 1e8),
       'a price more than twice the card’s own: its rate left as it is; the figures set in dollars still the sats they are worth (the phone’s own rule holds those near what the keeper set, tests/flashcard-gate.js)',
       JSON.stringify([card.state.rate, card.state.tapLimit]));
    // a card that has a limit and no rate, read by its owner: its first rate is not written unasked
    const w3 = await world({});
    w3.card.state.rate = 0;
    w3.card.tap(); w3.card.sent.length = 0;
    await w3.H.W.cardLook(w3.card, { mine: true, price: PRICE });
    ok(cmds(w3.card, '34').length === 0 && w3.card.state.rate === 0, 'a card with a limit and no rate: its first not written unasked');
    /* the number a limit is written with, for the keeper's yes: in the card's own unit. (This passed 500 in and 500 out, and so could
     * never see a figure worked out in the other unit: it now gives a dollar card a figure in sats, which must be refused, 1C.) */
    ok(JSON.stringify(H.W.cardLimitFigure({ cardUnit: 'sat', sats: 500, unit: 'sat' })) === JSON.stringify({ n: 500, unit: 'sat' })
       && JSON.stringify(H.W.cardLimitFigure({ cardUnit: 'usd', sats: 500, unit: 'usd' })) === JSON.stringify({ n: 500, unit: 'usd' }),
       'the yes for a limit names its number in the card’s own unit: sats, or cents on a dollar card');
    ok((await why(Promise.resolve().then(() => H.W.cardLimitFigure({ cardUnit: 'usd', sats: 10000, unit: 'sat', price: PRICE })))) === 'bad-limit',
       'and $10 worked out in sats (10,000) is never named to a dollar card as 10,000 cents: refused');
    // the phone's yes names the rate: alone, or with a limit's figures; a rate that is no whole number of sats per dollar is never sent
    const asked = (w3.H.phone.cardApprovals || []).length;
    await w3.H.W.cardApprove({ label: 'set-limit', rate: 1000, card: w3.card.key });
    await w3.H.W.cardApprove({ label: 'set-limit', figures: ['tap'], numbers: { tap: 700 }, unit: 'usd', rate: 1000 });
    const sent = w3.H.phone.cardApprovals.slice(asked);
    ok(sent.length === 2 && sent[0].rate === 1000 && !('figures' in sent[0]) && !('numbers' in sent[0]) && !('unit' in sent[0]) && sent[0].card === w3.card.key
       && sent[1].rate === 1000 && sent[1].figures.join() === 'tap', 'the rate alone, and a limit with its rate, as the phone is asked', JSON.stringify(sent));
    ok((await why(w3.H.W.cardApprove({ label: 'set-limit', rate: 1.5 }))) === 'bad-limit' && w3.H.phone.cardApprovals.length === asked + 2, 'a rate that is no whole number is not sent');
    await settle();
    booksGood('the rate', H);
  }

  /* ---- 7: always ask -------------------------------------------------------------------------------------------- */
  if (want(7)) {
    const { H, R, card } = await world({});
    await add(H, card, 3000, 'sat');
    await add(H, card, 500, 'usd');
    const both = await pay(R, card, { asks: [{ unit: 'usd', amount: 100 }, { unit: 'sat', amount: 100 }] });
    ok(both.refused === 'choose-unit' && both.error.units.length === 2 && both.error.units.every((x) => !x.short) && cmds(card, '22').length === 0 && cmds(card, '40').length === 0,
       'a till that takes both, a card that holds both: the holder is asked, before any PIN or BEGIN', JSON.stringify(both.refused));
    const chose = await pay(R, card, { asks: [{ unit: 'usd', amount: 100 }, { unit: 'sat', amount: 100 }], from: 'sat', fromKey: card.key });
    ok(chose.unit === 'sat' && chose.amount === 100, 'the holder’s choice pays');
    const short = await pay(R, card, { asks: [{ unit: 'usd', amount: 1000 }, { unit: 'sat', amount: 100 }] });
    ok(short.unit === 'sat' && short.amount === 100, 'a currency that cannot cover it is not offered: the other pays, nothing asked', JSON.stringify(short.refused || short.unit));
    const one = await pay(R, card, { sats: 100 });
    ok(one.unit === 'sat' && one.amount === 100, 'a till of one unit asks nothing');
    const elsewhere = await pay(R, card, { asks: [{ unit: 'usd', amount: 100 }, { unit: 'sat', amount: 100 }], from: 'usd', fromKey: '02' + '11'.repeat(32) });
    ok(elsewhere.refused === 'choose-unit', 'a choice made for another card is not this card’s');
    await settle();
    booksGood('always ask', H, R);
  }

  /* ---- 8: SWAP, and all of both off in one tap --------------------------------------------------------------------- */
  if (want(8)) {
    const { H, card } = await world({});
    await add(H, card, 3000, 'sat');
    await add(H, card, 500, 'usd');
    const before = H.W.balanceOf('sat');
    card.tap();
    const off = await H.W.cardWithdraw(card, { pin: '1234', sats: 300, unit: 'usd' });
    ok(off.unit === 'usd' && off.amount === 300, 'tap 1: $3.00 off the card in dollars');
    const sw1 = await H.W.swapUnits('usd', 'sat', 300);
    ok(sw1 && sw1.state === 'done' && sw1.to && sw1.to.unit === 'sat' && sw1.to.amount > 0, 'no card: swapped at the mint', JSON.stringify(sw1 && sw1.state));
    const got = sw1.to.amount;
    const on = await add(H, card, got, 'sat');
    ok(on.unit === 'sat' && on.amount === got, 'tap 2: what arrived put on in sats', JSON.stringify([on.unit, on.amount, got]));
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true, price: PRICE });
    ok(seen.units.usd.balance === 200 && seen.units.sat.balance === 3000 + got, 'the card holds $2.00 and the sats more');
    ok(H.W.balanceOf('sat') === before, 'this phone’s own sats are as they were', String(H.W.balanceOf('sat') - before));
    card.tap();
    const all = await H.W.cardWithdraw(card, { pin: '1234' });
    ok(all.also && all.also.length === 1 && all.also[0].unit !== all.unit && all.amount > 0 && all.also[0].amount > 0, 'all of it: both units off in one tap, each in its own unit',
       JSON.stringify([all.unit, all.amount, all.also]));
    card.tap();
    const empty = await H.W.cardLook(card, { mine: true, price: PRICE });
    ok(empty.units.sat.balance === 0 && empty.units.usd.balance === 0, 'the card is empty');
    await settle();
    booksGood('swap', H);
    // RENEW: each currency off and on again in its own unit, in two taps (M3: both signed in the first, the card let go, then swapped)
    const w2 = await world({});
    await add(w2.H, w2.card, 2000, 'sat');
    await add(w2.H, w2.card, 400, 'usd');
    w2.H.heldMint.length = 0;
    const rn = await renewTaps(w2.H.W, w2.card, { pin: '1234' });
    w2.card.tap();
    const after = await w2.H.W.cardLook(w2.card, { mine: true, price: PRICE });
    ok(after.units.sat.balance > 1990 && after.units.sat.balance <= 2000 && after.units.usd.balance > 390 && after.units.usd.balance <= 400 && rn.hashes.length === 4 && w2.H.heldMint.length === 0,
       'RENEW of a card of both: each currency back on in its own unit, less the mint\u2019s fees, and the mint never asked with the card held', JSON.stringify([after.units.sat.balance, after.units.usd.balance, rn.hashes.length, w2.H.heldMint]));
    await settle();
    booksGood('renew', w2.H);
  }

  /* ---- 9: the drawer ------------------------------------------------------------------------------------------------ */
  if (want(9)) {
    const W0 = (await funded({ units: ['sat', 'usd'] }, 0)).W;
    const four = W0.cardDeepLadder(8188, 112, 32768, [], 4).denominations;
    const counts = {};
    four.forEach((d) => { counts[d] = (counts[d] || 0) + 1; });
    ok([1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024].every((d) => counts[d] === 4) && four.length === 44, 'a drawer four deep: four of every size from 1 to 1,024, 44 pieces, 8,188', JSON.stringify(counts));
    const eight = W0.cardDeepLadder(16376, 112, 32768, []).denominations;
    ok(eight.length === 88, 'and eight deep where no depth is said: 88 pieces, 16,376');
    const { H, card } = await world({ limits: false });
    await add(H, card, 3000, 'sat');
    await add(H, card, 600, 'usd');
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true, price: PRICE });
    const usdCounts = {};
    seen.units.usd.pieces.forEach((x) => { usdCounts[x.amount] = (usdCounts[x.amount] || 0) + 1; });
    // (the keeper's rule, 2026-11-21: a top-up fills the whole sets first, here the dollars' first set of 1 … 256 cents, then the small stock)
    ok([1, 2, 4, 8, 16, 32, 64, 128, 256].every((d) => usdCounts[d] >= 1) && usdCounts[1] >= 2 && seen.units.usd.balance === 600, 'the dollars, the card’s second unit: one whole set of 1 to 256 cents first, then the small sizes stocked with the rest of $6.00', JSON.stringify(usdCounts));
    const satCounts = {};
    seen.units.sat.pieces.forEach((x) => { satCounts[x.amount] = (satCounts[x.amount] || 0) + 1; });
    ok(satCounts[1] === 8, 'the first unit’s eight-deep drawer is not cut down', JSON.stringify(satCounts));
    const fitsUsd = H.W.cardLoadFits(seen, 100, 'usd');
    ok(fitsUsd && fitsUsd.ok, 'a top-up of dollars is cut for the dollar rungs alone');
    const held = H.W.cardHeld(H.W.cardInUnit(seen, 'usd'));
    ok(held.length === seen.units.usd.pieces.length, 'and counts the dollar pieces alone, never a sats piece');
  }

  /* ---- 10: refusals -------------------------------------------------------------------------------------------------- */
  if (want(10)) {
    const { H, R, card } = await world({});
    await add(H, card, 3000, 'sat');
    // a phone that is not the owner, with the PIN: dollars onto a sats card
    await fundUsd(R, 5000);
    card.tap();
    const no = await why(R.W.cardAdd(card, { amount: 200, unit: 'usd', pin: '1234' }));
    ok(no === 'owner-unit', 'a new currency by a phone that is not the card’s owner: refused in words (6A9D)', no);
    // a card with a limit and no rate (set so by something else): its own unit goes on as ever; the other is weighed at the rate, which
    // the owner's phone writes first
    card.state.rate = 0;
    const own = await add(H, card, 200, 'sat');
    ok(own.amount === 200 && card.state.rate === 0, 'sats onto a sats card with a limit and no rate: they go on, no rate asked for', JSON.stringify([own.amount, card.state.rate]));
    const r = await add(H, card, 300, 'usd');
    ok(r.amount === 300 && card.state.rate === 1000, 'dollars onto it: the owner’s phone writes the rate first, and they go on', JSON.stringify([r.amount, card.state.rate]));
    card.state.rate = 0;
    card.tap();
    const p = await pay(R, card, { asks: [{ unit: 'usd', amount: 100 }], from: 'usd' });
    ok(p.refused === 'no-rate' && /can’t pay in that currency/.test(p.error.message) && !/bitcoin/i.test(p.error.message),
       'a dollar payment from a sats card with a limit and no rate: 6A99, in words that name no currency it is not', JSON.stringify([p.refused, p.error && p.error.message]));
    card.state.rate = 1000;
    // a phone that knows no units, reading format 5, is the old page's refusal; this page reads it
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true, price: PRICE });
    ok(seen.info.format === 5, 'format 5 is read by this phone');
    card.tap();
    await card.send('00a404000bf04341534855434152440100');
    const said = H.W.cardParse.info((await card.send('b001040000')).slice(0, -4));
    ok(said.format === 5 && said.units && said.twoUnits && said.book && said.book.entries === 2, 'GET_INFO P1 = 4 of a card of both parsed: format 5, the book', JSON.stringify(said.book));
    await settle();
    booksGood('refusals', H, R);
  }

  /* ---- 12: the log and the receipts by unit ------------------------------------------------------------------------- */
  if (want(12)) {
    const { H, R, card } = await world({});
    await add(H, card, 3000, 'sat');
    await add(H, card, 500, 'usd');
    await pay(R, card, { sats: 100 });
    await pay(R, card, { asks: [{ unit: 'usd', amount: 50 }], from: 'usd' });
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true, price: PRICE });
    const log = seen.log;
    ok(log && log.other === 50 && log.otherUnit === 'usd' && log.sats >= 100, 'the log: the record’s count in sats and the other unit’s apart', JSON.stringify(log && [log.sats, log.other]));
    ok(log && log.last.some((x) => x.unit === 'usd' && x.otherUnit && x.sats === 50) && log.last.some((x) => x.unit === 'sat' && x.sats === 100), 'each entry says its unit (bit 5)');
    const rc = seen.receipts;
    ok(rc && rc.list.some((x) => x.unit === 'usd' && x.sats === 50) && rc.list.some((x) => x.unit === 'sat' && x.sats === 100), 'each receipt says its unit', JSON.stringify(rc && rc.list.map((x) => [x.unit, x.sats])));
    await settle();
    booksGood('the log', H, R);
  }

  /* ---- 13: no format compared with 4 alone -------------------------------------------------------------------------- */
  if (want(13)) {
    const files = ['build/wallet/08a-flashcard.js', 'build/wallet/21a-flashcard.js', 'build/app/26f-flashcard.js'];
    const found = [];
    files.forEach((f) => {
      fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split('\n').forEach((line, i) => {
        if (/format/i.test(line) && (/=== CARD_FORMAT_ALL\b/.test(line) || /={2,3} 4\b/.test(line)) && !/=== 5|CARD_FORMAT_UNITS/.test(line)) found.push(f + ':' + (i + 1) + ' ' + line.trim().slice(0, 120));
      });
    });
    ok(found.length === 0, 'no format is compared with 4 alone in the three files: 5 is format 4 to a phone that knows units', found.join(' | '));
  }

  /* ---- 14: the screens ---------------------------------------------------------------------------------------------- */
  if (want(14)) {
    // (set up through the phone's session, as the app sets a card up: the owner's reads below re-peg the figures the set-up pegged)
    const { H, R, card } = await world({ session: true });
    await add(H, card, 3000, 'sat');
    await add(H, card, 500, 'usd');
    H.nfc = card;
    const holder = appOn(H, { screen: 'flashcard', stack: ['home'] });
    holder.price = PRICE;
    holder.twoUnitsOn = () => true;
    holder.unitBalance = (u) => (u === 'usd' ? 10000 : 10000);
    // the CURRENCY screen's pick, the app's own (01-ui-basics.js)
    const pick = new Function('return {' + liftFrom('01-ui-basics.js', 'currencyPick(unit) {') + '}')();
    holder.currencyPick = pick.currencyPick;
    holder.fcRead();
    await until('the card read', () => !!holder.state.fc && !(holder._fcTaps > 0));
    await uiSettle();
    const fc = holder.state.fc;
    ok(fc.v123 && fc.bal && fc.bal.usd === 500 && fc.bal.sat === 3000 && holder.fcTwoUnits(fc), 'the card\u2019s screen knows it holds both, and each balance', JSON.stringify([fc.v123, fc.bal]));
    const v = vals(holder);
    ok(v.fcPillRows.length === 2 && v.fcPillRows[0].big === '5.00' && v.fcPillRows[1].big === '3,000', 'two pills: dollars, then bitcoin', JSON.stringify(v.fcPillRows.map((x) => x.big)));
    ok(/^PER SECOND LIMIT \$10\b/.test(holder.fcLimitWords(fc)) && /both currencies$/.test(limitsSub(v)), 'the ceiling once, in dollars, for both: $10.00 a payment, $10 a second (one second of it)', holder.fcLimitWords(fc) + ' / ' + limitsSub(v));
    ok(v.fcMenuItems.some((x) => x.label === 'SWAP') && v.fcButtons === undefined, 'SWAP is in the card’s menu, not on its screen');
    holder.fcWithdraw();
    ok(holder.state.screen === 'currency' && holder.state.currencyFlow === 'card' && holder.state.curCard && holder.state.curCard.question === 'WITHDRAW WHICH?'
       && holder.state.curCard.bal.usd === 500, 'WITHDRAW asks which currency first, with what the card holds of each');
    holder.currencyPick('usd');
    ok(holder.state.screen === 'amount' && holder.state.flow === 'cardWd' && holder.fcUnit() === 'usd', 'dollars chosen: SET AMOUNT in dollars');
    holder.state.amount = '1.00';
    holder.state.unit = 'USD';
    card.tap();
    holder.fcAmountNext();
    await until('the PIN pad', () => !!pad(holder));
    pad(holder).type('1234');
    await until('the money to come off', () => !(holder._fcTaps > 0) && card.state.slots.filter((x) => x.status === 1 && ((card.state.book.table.find((e) => e.keyset === x.data.substr(0, 16)) || {}).state & 0x41) === 0x41)
      .reduce((n, x) => n + parseInt(x.data.substr(16, 8), 16), 0) === 400);
    await uiSettle();
    ok(cardUp(holder) === null || !/WRONG|NOT/.test(cardUp(holder).title || ''), 'and $1.00 came off in dollars, the sats left alone', cardUp(holder) && cardUp(holder).all);
    // the till's question
    const till = appOn(R, { screen: 'home' });
    let again = 0;
    till.fcPayChoose({ card: 'choose-unit', key: card.key, units: [{ unit: 'usd', balance: 50, amount: 100, short: true }, { unit: 'sat', balance: 3000, amount: 100, short: false }] }, () => { again += 1; });
    ok(till.state.screen === 'currency' && till.state.curCard.question === 'PAY FROM WHICH?' && till.state.curCard.short.usd === 'NOT ENOUGH ON THE CARD' && !till.state.curCard.short.sat,
       'the till: PAY FROM WHICH?, the currency that cannot cover it greyed');
    till.currencyPick = pick.currencyPick;
    till.currencyPick('sat');
    ok(again === 1 && till._fcFrom && till._fcFrom.unit === 'sat' && till._fcFrom.key === card.key, 'the one chosen is this payment\u2019s, for this card, and the payment goes on');
    /* the rate, from its owner's read: no question about the price (the keeper's rule); one more than twice the card's own is not
     * written, and the card keeps its own */
    holder.price = 260000;
    card.tap();
    holder.fcRead();
    await until('the card read at a far price', () => !!holder.state.fc && !(holder._fcTaps > 0));
    await uiSettle();
    ok(!cardUp(holder) && card.state.rate === 1000, 'a price far from the card’s: nothing asked, and the card keeps its own rate', JSON.stringify([cardUp(holder) && cardUp(holder).title, card.state.rate]));
    holder.price = 101000;
    card.tap();
    holder.fcRead();
    await until('the card read at 1% more', () => !!holder.state.fc && !(holder._fcTaps > 0) && card.state.rate === Math.floor(1e8 / 101000));
    await uiSettle();
    ok(card.state.rate === Math.floor(1e8 / 101000) && !cardUp(holder) && card.state.tapLimit === 10000, 'the price moved 1%: the rate written in the read, nothing asked, the figures as they were', String(card.state.rate));
    booksGood('the screens', H, R);
  }

  /* ---- 15: what review found ---------------------------------------------------------------------------------------- */
  if (want(15)) {
    // (1) a card of sats holding dollars alone: all of it off, renewed and reset, on the wallet and on its screen
    {
      const mk = async () => {
        const w = await world({});
        await add(w.H, w.card, 1500, 'usd');
        return w;
      };
      let w = await mk();
      w.card.tap();
      const wd = await w.H.W.cardWithdraw(w.card, { pin: '1234' }).then((x) => x, (e) => ({ refused: e.card, msg: e.message }));
      ok(wd.unit === 'usd' && wd.amount === 1500, 'review 1: WITHDRAW of all from a sats card holding dollars alone takes the dollars', JSON.stringify(wd));
      await settle();
      w = await mk();
      const rn = await renewTaps(w.H.W, w.card, { pin: '1234' }).then((x) => x, (e) => ({ refused: e.card, msg: e.message }));
      w.card.tap();
      const after = await w.H.W.cardLook(w.card, { mine: true, price: PRICE });
      ok(!rn.refused && after.units.usd.balance > 1490 && after.units.usd.balance <= 1500 && after.units.sat.balance === 0,
         'review 1: RENEW of it puts the dollars back on as dollars', JSON.stringify([rn.refused, after.units.usd.balance, after.units.sat.balance]));
      await settle();
      w = await mk();
      w.H.nfc = w.card;
      const holder = appOn(w.H, { screen: 'flashcard', stack: ['home'] });
      holder.price = PRICE;
      holder.fcRead();
      await until('the card read', () => !!holder.state.fc && !(holder._fcTaps > 0));
      await uiSettle();
      const fc = holder.state.fc;
      ok(fc.balance === 0 && holder.fcAnyMoney(fc) && /\$15\.00/.test(holder.fcWholeWords(fc)), 'review 1: its screen knows it holds money though its record’s currency is empty');
      holder.fcReset();
      ok(cardUp(holder) && /\$15\.00 on it comes off/.test(cardUp(holder).reason), 'review 1: RESET’s warning names the dollars', cardUp(holder) && cardUp(holder).reason);
      cardUp(holder).press('CONTINUE');
      await until('the PIN pad', () => !!pad(holder));
      ok(!!pad(holder) && /\$15\.00/.test(pad(holder).sub), 'review 1: and asks the PIN to take them off', pad(holder) && pad(holder).sub);
      w.card.tap();
      pad(holder).type('1234');
      await until('the reset', () => !(holder._fcTaps > 0) && holder.state.screen === 'home');
      ok(w.card.state.owner === null && w.card.state.slots.every((x) => x.status !== 1), 'review 1: the card is emptied of its dollars and reset');
      await settle();
      booksGood('review 1', w.H);
    }

    // (2) a card's SWAP priced while its money is still on the card, and the fee's unused part put back on it
    {
      const { H, card } = await world({ cents: 5000 });
      await add(H, card, 5000, 'usd');
      ok(H.W.balanceOf('usd') === 0, 'review 2: this phone holds no dollars of its own');
      const no = await H.W.swapQuote('usd', 'sat', 2000, {}).then(() => 'quoted', (e) => e.message);
      const q = await H.W.swapQuote('usd', 'sat', 2000, { coming: 5000 }).then((x) => x, (e) => ({ refused: e.message }));
      ok(/more than your dollars/.test(no) && q.total > 0 && q.total <= 2000, 'review 2: the rate for the card’s dollars is asked with what comes off the card counted', JSON.stringify([no, q.total || q.refused]));
      card.tap();
      const off = await H.W.cardWithdraw(card, { pin: '1234', sats: q.total, unit: 'usd' });
      const sw2 = await H.W.swapRun(q, () => {});
      ok(sw2 && sw2.state === 'done', 'review 2: swapped at the mint');
      const left = Math.max(0, off.amount - sw2.from.amount);
      // what the fee did not use, and a little of this phone's own as a stand-in where the test mint used it all
      const back = Math.max(left, 1);
      if (H.W.balanceOf('usd') < back) await fundUsd(H, back);
      H.nfc = card;
      const holder = appOn(H, { screen: 'flashcard', stack: ['home'] });
      holder.price = PRICE;
      card.tap();
      // (the card SWAP was begun on, as the app passes it, `sc.key`: the wallet refuses a PIN that names no card)
      holder.fcSwapOn(sw2.to.amount, 'sat', '1234', sw2, { amount: back, unit: 'usd' }, card.key);
      await until('the second tap', () => !(holder._fcTaps > 0) && holder.state.screen === 'swapDone');
      card.tap();
      const seen = await H.W.cardLook(card, { mine: true, price: PRICE });
      ok(seen.units.usd.balance === 5000 - off.amount + back && seen.units.sat.balance === sw2.to.amount,
         'review 2: the swap’s sats and the fee’s unused dollars both go on in the second tap', JSON.stringify([seen.units.usd.balance, seen.units.sat.balance, off.amount, back]));
      ok(holder.toasts.some((t) => /fee was not used and is back on the card/.test(t)), 'review 2: and it is said', holder.toasts.join(' | '));
      const sc = appOn(H, { screen: 'flashcard' });
      sc._swapCard = { key: card.key, bal: { usd: 3000, sat: 0 } };
      const lifted = new Function('return {' + liftFrom('26i-swap.js', 'swapComing(u) {') + '}')();
      ok(lifted.swapComing.call(sc, 'usd').coming === 3000 && Object.keys(lifted.swapComing.call({ _swapCard: null }, 'usd')).length === 0,
         'review 2: the swap screen counts the card’s money as coming, and nothing for this phone’s own SWAP');
      await settle();
      booksGood('review 2', H);
    }

    // (3) a card of both at a till at another mint: its holder is asked which pays
    {
      const H = await funded({ units: ['sat', 'usd'] }, 50000);
      await fundUsd(H, 20000);
      const R = await funded({ units: ['sat', 'usd'], mint: MINT2, words: OTHER_WORDS }, 0);
      const card = newCard(H, undefined, {});
      await H.W.cardSetUp(card, { pin: '1234', unit: 'sat', price: PRICE, tapLimit: 10000, tapUsd: 10, noPin: 2000, noPinUsd: 2 });
      await add(H, card, 100, 'sat');
      await add(H, card, 3000, 'usd');
      const p = await pay(R, card, { asks: [{ unit: 'usd', amount: 500 }, { unit: 'sat', amount: 5000 }] });
      ok(p.refused === 'other-mint' && p.error.units && p.error.units.usd === 3000 && p.error.units.sat === 100, 'review 3: the other mint’s refusal says what the card holds in each', JSON.stringify(p.error && p.error.units));
      const till = appOn(R, { screen: 'receive', invoice: 'lnbcrt50u1test' });
      till.fcPickUnit = (o, then) => { till.asked = o; till.then = then; };
      till.fcXmOpen = (x) => { till.opened = x; };
      R.W.cardOnline = () => true;
      till.fcXmBegin(p.error, 5000, false, null);
      ok(till.asked && till.asked.question === 'PAY FROM WHICH?' && till.asked.bal.usd === 3000 && till.asked.bal.sat === 100 && !till.opened, 'review 3: PAY FROM WHICH? before the card’s mint is asked anything');
      till.then('usd');
      ok(till.opened && till.opened.payUnit === 'usd' && till.opened.balance === 3000, 'review 3: dollars chosen, the card pays from its dollars', JSON.stringify(till.opened && [till.opened.payUnit, till.opened.balance]));
      await settle();
    }

    // (4) a card of both at a till of sats alone, its sats short and its dollars enough: the dollars are offered, as a dollar card's are
    {
      const { H, R, card } = await world({});
      await add(H, card, 200, 'sat');
      await add(H, card, 2000, 'usd');
      const p = await pay(R, card, { sats: 1000 });
      ok(p.refused === 'other-unit' && p.error.balance === 2000 && p.error.cardUnit === 'usd', 'review 4: the till is told the card can pay in dollars', JSON.stringify([p.refused, p.error && p.error.balance]));
      const agreed = await pay(R, card, { asks: [{ unit: 'usd', amount: 100 }] });
      ok(agreed.unit === 'usd' && agreed.amount === 100, 'review 4: and the dollars agreed to pay');
      await settle();
      booksGood('review 4', H, R);
    }

    // (5) a card of one currency says no pieces above its limit
    {
      {
        const { H, card } = await world({});
        await add(H, card, 20000, 'sat');
        H.nfc = card;
        const holder = appOn(H, { screen: 'flashcard', stack: ['home'] });
        holder.price = PRICE;
        holder.fcRead();
        await until('the card read', () => !!holder.state.fc && !(holder._fcTaps > 0));
        await uiSettle();
        ok(holder.state.fc.above === 0, 'review 5: a sats card with $10 a tap and 20,000 sats: nothing above the limit', String(holder.state.fc.above));
        {
          const c = holder._fcCard;
          ok(holder.fcAbove(c, 100, 'usd') > 0 && holder.fcAbove(c, 100, 'usd') === H.W.cardAboveFor(c, 100, 'usd', PRICE), 'review 5: under a $1.00 limit its pieces above $1.00 are counted, in sats');
        }
        await settle();
      }
      const { H, card } = await world({});
      await add(H, card, 20000, 'sat');
      await add(H, card, 500, 'usd');
      card.tap();
      const seen = await H.W.cardLook(card, { mine: true, price: PRICE });
      H.nfc = card;
      const holder = appOn(H, { screen: 'flashcard' });
      holder.price = PRICE;
      ok(holder.fcAbove(seen, 100, 'usd', true) === 0 && holder.fcAbove(seen, 100, 'usd') > 0, 'review 5: a card of both is promised no recut under a new limit');
      await settle();
    }

    /* (6) no price, no write: a bitcoin card's figures typed in dollars are made sats at this phone's own price just before the write,
     * and with none nothing is written (26j-card-wheel.js `fcSuAtPrice`, 26f-flashcard.js `fcLimitRun`); the wallet writes the sats it
     * is given, the card's own unit, and needs no price for them */
    {
      const H = await funded({ units: ['sat', 'usd'] }, 50000);
      const R = await funded({ units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 0);
      H.W._rate = null; H.W._rateAt = 0;
      const card = newCard(H, undefined, {});
      await H.W.cardSetUp(card, { pin: '1234', unit: 'sat' });
      await add(H, card, 3000, 'sat', { price: 0 });
      card.tap();
      const r = await H.W.cardSetLimit(card, { sats: 500, tap: true, unit: 'sat' }).then(() => 'written', (e) => e.card);
      ok(r === 'written' && card.state.tapLimit === 500 && card.state.rate === 0, 'review 6: CHANGE LIMIT in sats with no price: the sats written, no rate', JSON.stringify([r, card.state.tapLimit]));
      const p = await pay(R, card, { sats: 100 });
      ok(p.amount === 100, 'review 6: and its sats still pay');
      const a = appOn(H, { screen: 'flashcard' });
      a.fcRatePrice = () => 0;
      ok(a.fcSuAtPrice({ tapLimit: 10000, tapUsd: 10, noPin: 0, noPinUsd: 0 }) === null && a.fcSuAtPrice({ tapLimit: 10000, tapUsd: 0 }).tapLimit === 10000,
         'review 6: set-up figures typed in dollars, with no price: nothing to write; typed in sats: as typed');
      const e = a.fcSuNoPrice();
      ok(e.card === 'no-price' && /the card was not set up/.test(e.message), 'review 6: and that set-up says the card was not set up', e.message);
      const card4 = newCard(H, undefined, {});
      const s4 = await H.W.cardSetUp(card4, { pin: '1234', unit: 'usd', tapLimit: 1000, noPin: 200 }).then(() => 'set up', (x) => x.card);
      ok(s4 === 'set up' && card4.state.tapLimit === 1000, 'review 6: a dollar card needs no price for its limits, as before', String(s4));
      await settle();
    }

    // (7) figures in the unit they are said in
    {
      const { H, R, card } = await world({});
      await add(H, card, 9000, 'sat');
      card.tap();
      // (a daily limit of $1.00 on a bitcoin card: 1,000 sats at the price, the card's own unit)
      await H.W.cardSetLimit(card, { sats: 1000, unit: 'sat', price: PRICE });
      // (the till's own price, which it weighs the card's sats at: the card says its rate to its holder alone)
      R.W._rate = PRICE; R.W._rateAt = Date.now();
      const p = await pay(R, card, { sats: 5000 });
      ok((p.refused === 'limit' || p.refused === 'tap-limit') && p.error.cardUnit === 'sat' && p.error.limit === 1000 && p.error.left <= 1000,
         'review 7: the day’s refusal says its limit and what is left in sats, not cents', JSON.stringify(p.error && [p.refused, p.error.limit, p.error.left, p.error.cardUnit]));
      const holder = appOn(H, { screen: 'flashcard' });
      ok(holder.fcCardHolds({ balance: 3000, units: { sat: { balance: 3000 }, usd: { balance: 500 } } }, 'usd') === 500 && holder.fcCardHolds({ balance: 70 }, 'sat') === 70,
         'review 7: "It now holds" reads the balance of the currency that went on');
      const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26f-flashcard.js'), 'utf8');
      ok(!/It now holds ' \+ this\.fcSats\(r\.card\.balance/.test(src), 'review 7: no line says the record’s balance in another currency');
      await settle();
      booksGood('review 7', H, R);
    }

    // suspected: a choice backed out of, a borrowed or old price, LIMITS on a card of dollars alone
    {
      const { H, R, card } = await world({});
      await add(H, card, 3000, 'sat');
      await add(H, card, 500, 'usd');
      const till = appOn(R, { screen: 'home' });
      const pick = new Function('return {' + liftFrom('01-ui-basics.js', 'currencyPick(unit) {') + '}')();
      till.currencyPick = pick.currencyPick;
      till.fcPayChoose({ card: 'choose-unit', key: card.key, units: [{ unit: 'usd', balance: 500, amount: 100 }, { unit: 'sat', balance: 3000, amount: 100 }] },
                       () => till.fcPayAsk(100, false, false, null, null, null, null, 'sat'));
      till.currencyPick('sat');
      ok(till._fcFrom && till._fcFrom.unit === 'sat' && !!pad(till), 'suspected: the choice is made, and the PIN is asked');
      pad(till).back();
      ok(till._fcFrom === null, 'suspected: backed out of the PIN, the choice is forgotten and the next payment asks again');
      const holder = appOn(H, { screen: 'flashcard' });
      holder.price = 50000;
      holder.peerRate = () => 50000;
      holder.state.satUsd = PRICE / 1e8;
      ok(holder.fcRatePrice() === PRICE, 'suspected: a card’s rate is never written at another phone’s price', String(holder.fcRatePrice()));
      holder.peerRate = () => 0;
      holder.price = PRICE;
      H.W._rate = PRICE; H.W._rateAt = Date.now() - 30 * 86400 * 1000;
      ok(holder.fcRatePrice() === 0, 'suspected: nor at a price older than this phone trusts', String(holder.fcRatePrice()));
      H.W._rateAt = Date.now();
      ok(holder.fcRatePrice() === PRICE, 'suspected: a fresh price of this phone’s own is used');
      /* LIMITS is in the unit the card keeps its limits in, its record's, whatever it holds (1C: this pinned a dollar card that held
       * bitcoin to sats, which wrote the sats as cents; changed on purpose) */
      holder.state.fc = { v123: true, unit: 'sat', bal: { usd: 500, sat: 0 }, units: ['sat', 'usd'], balance: 0 };
      ok(holder.fcLimitUnit() === 'sat', 'suspected: LIMITS on a bitcoin card holding dollars alone is in sats, its own unit');
      holder.state.fc = { v123: true, unit: 'usd', bal: { usd: 500, sat: 10 }, units: ['sat', 'usd'], balance: 500 };
      ok(holder.fcLimitUnit() === 'usd', 'suspected: and a dollar card’s in dollars where it holds bitcoin too');
      holder.state.fc = { v123: true, unit: 'sat', bal: { usd: 0, sat: 0 }, units: ['sat'], balance: 0 };
      ok(holder.fcLimitUnit() === 'sat', 'suspected: an empty card of bitcoin, as it was set up');
      await settle();
    }
  }

  /* ---- 16: what a second look found ---------------------------------------------------------------------------------- */
  if (want(16)) {
    // (3) a card of both at another mint that charges for spending pieces: the fee on the chosen currency's own pieces is shown, and that
    // currency pays, end to end
    for (const u of ['usd', 'sat']) {
      const H = page({ second: true, units: ['sat', 'usd'], feePpk: 400, mintOpts: { usdFeePpk: 400 }, mintOpts2: { quotesUnpaid: true } });
      await H.W.connect(MINT, null, null, { remember: true });
      await H.W.claim((await H.W.invoice(9000, '')).hash);
      await fundUsd(H, 20000);
      await H.W.primeLocks();
      const R = page({ second: true, sharedMint: H.mint, sharedMint2: H.mint2, words: OTHER_WORDS });
      await R.W.connect(MINT2, null, null, { remember: true });
      await R.W.primeLocks();
      // what Lightning does between the two test mints: a melt at the card's mint that is PAID pays the till's quote
      R.fate = (m) => {
        const url = new URL(m.url);
        if (url.origin !== MINT || url.pathname !== '/v1/melt/bolt11' || m.method !== 'POST') return null;
        const said = H.mint.handle(m);
        try {
          const body = JSON.parse(String(said).slice(String(said).indexOf('\n') + 1));
          const id = body && body.state === 'PAID' ? Object.keys(H.mint2.quotes).filter((k) => H.mint2.quotes[k].request === body.request)[0] : '';
          if (id) H.mint2.payQuote(id);
        } catch (e) { /* a refusal: nothing paid */ }
        return said;
      };
      const till = appOn(R, { screen: 'confirm', flow: 'receive', stack: ['home', 'amount'] }, { send: true, receive: true });
      till.mintNameOf = (x) => String(x || '').replace(/\/+$/, '').replace(/^https?:\/\//, '');
      till.mintName = () => till.mintNameOf(R.W.mintUrl);
      till.currencyPick = new Function('return {' + liftFrom('01-ui-basics.js', 'currencyPick(unit) {') + '}')().currencyPick;
      const card = newCard(H, undefined, {});
      await H.W.cardSetUp(card, { pin: '1234', unit: 'sat', price: PRICE });
      await add(H, card, 3000, 'sat');
      await add(H, card, 3000, 'usd');
      card.tap();
      const before = await H.W.cardLook(card, { mine: true, price: PRICE });
      R.nfc = card;
      const q = await R.W.invoice(600, '');
      till.setState({ screen: 'confirm', flow: 'receive', stack: ['home', 'amount'], wallet: 'sat', unit: 'SATS', amount: '600',
                      invoice: q.bolt11, invoiceHash: q.hash, recvUnit: 'sat', recvAmount: null, recvExpiresAt: null });
      till.asking = 600;
      card.tap();
      till.payByCard();
      await until('PAY FROM WHICH?', () => till.state.screen === 'currency');
      till.currencyPick(u);
      await until('the confirmation', () => till.state.screen === 'fcXmConfirm' && !!(till.state.fcXm && (till.state.fcXm.quote || till.state.fcXm.err)));
      const x = till.state.fcXm;
      ok(x.payUnit === u && x.cardFee > 0 && !x.err && x.balance === before.units[u].balance,
         'review 3 again (' + u + '): the confirmation counts the card’s mint’s fee on the chosen currency’s own pieces', JSON.stringify({ payUnit: x.payUnit, cardFee: x.cardFee, err: x.err }));
      card.tap();
      till.fcXmSpec().go();
      await until('the PIN pad', () => !!pad(till));
      card.tap();
      pad(till).type('1234');
      await until('the invoice to be paid', () => ['PAID', 'ISSUED'].indexOf(H.mint2.quotes[q.hash].state) >= 0, 4000);
      await until('the tap to be over', () => !(till._fcTaps > 0));
      await settle();
      card.tap();
      const after = await H.W.cardLook(card, { mine: true, price: PRICE });
      const other = u === 'usd' ? 'sat' : 'usd';
      ok(['PAID', 'ISSUED'].indexOf(H.mint2.quotes[q.hash].state) >= 0 && before.units[u].balance - after.units[u].balance === x.pay
         && after.units[other].balance === before.units[other].balance,
         'review 3 again (' + u + '): it pays what PAY said from that currency, and the other is untouched',
         JSON.stringify({ state: H.mint2.quotes[q.hash].state, spent: before.units[u].balance - after.units[u].balance, pay: x.pay, other: before.units[other].balance - after.units[other].balance }));
      await settle();
    }

    // (4) a card of both at a bitcoin till, its sats short and its dollars enough: the dollars pay, end to end, and it says why
    {
      const { H, R, card } = await world({});
      await add(H, card, 200, 'sat');
      await add(H, card, 2000, 'usd');
      card.tap();
      const before = await H.W.cardLook(card, { mine: true, price: PRICE });
      const till = appOn(R, { screen: 'confirm', flow: 'receive', stack: ['home', 'amount'] }, { send: true, receive: true });
      R.nfc = card;
      const q = await R.W.invoice(1000, '');
      till.setState({ screen: 'confirm', flow: 'receive', stack: ['home', 'amount'], wallet: 'sat', unit: 'SATS', amount: '1000',
                      invoice: q.bolt11, invoiceHash: q.hash, recvUnit: 'sat', recvAmount: null, recvExpiresAt: null });
      till.asking = 1000;
      card.tap();
      till.payByCard();
      // the PIN pad where the card will want its PIN, or the confirmation a dollar card asked for sats comes up on (`fcOuSpec`)
      await until('the dollars offered', () => till.state.screen === 'fcOuConfirm' || !!pad(till));
      const said = pad(till) ? pad(till).sub : till.state.screen === 'fcOuConfirm' ? till.fcOuSpec().subtitle : '';
      ok(/^Its ₿ 200 in bitcoin is not enough\. They asked for ₿ 1,000\./.test(said), 'review 4 again: the till says the card’s bitcoin is short, then what its dollars pay', said);
      card.tap();
      if (pad(till)) pad(till).type('1234'); else till.fcOuSpec().go();
      /* (2.3: the card counts the pieces whole against its no-PIN allowance, so dollar pieces worth more than what is left of it want
       * the PIN: LIMIT REACHED. ENTER PIN., then the PIN pad, and the same payment) */
      const limitUp = () => !!cardUp(till) && cardUp(till).title === 'LIMIT REACHED. ENTER PIN.';
      await until('LIMIT REACHED. ENTER PIN.', () => limitUp());
      cardUp(till).press('ENTER PIN');
      await until('the PIN pad', () => !!pad(till));
      card.tap();
      pad(till).type('1234');
      await until('the invoice to be paid', () => ['PAID', 'ISSUED'].indexOf(R.mint.quotes[q.hash].state) >= 0, 4000);
      await until('the tap to be over', () => !(till._fcTaps > 0));
      await settle();
      card.tap();
      const after = await H.W.cardLook(card, { mine: true, price: PRICE });
      ok(after.units.sat.balance === before.units.sat.balance && after.units.usd.balance < before.units.usd.balance,
         'review 4 again: the invoice is paid from the card’s dollars, its sats untouched', JSON.stringify([before.units.usd.balance - after.units.usd.balance, before.units.sat.balance - after.units.sat.balance]));
      await settle();
    }

    // (5) the limit screen of a card of both: its pieces above a new limit stay as they are, said plainly, and no PIN is asked to recut
    {
      const { H, card } = await world({});
      await add(H, card, 20000, 'sat');
      await add(H, card, 500, 'usd');
      H.nfc = card;
      const holder = appOn(H, { screen: 'flashcard', stack: ['home'] });
      holder.price = PRICE;
      holder.fcRead();
      await until('the card read', () => !!holder.state.fc && !(holder._fcTaps > 0));
      await uiSettle();
      holder._fcLimitTap = true;
      holder._fcLimitNoPin = false;
      holder.state.fcLimit = { sats: 100, usd: 0 };
      const warn = holder.fcLimitSpec().warn;
      ok(!/recut under the new limit/.test(warn) && /in pieces larger than that\. On a card that holds both currencies they are not recut: they stay as they are, and a till holds the card longer to pay with them\./.test(warn)
         && /\$/.test((/It holds (.*?) in pieces larger/.exec(warn) || [])[1] || ''),
         'review 5 again: no recut is promised; what stays above the limit is said, in dollars first', warn);
      let asked = 'not called';
      holder._fcLimitDone = (s, u, pin) => { asked = pin === undefined ? 'no PIN' : 'PIN'; };
      holder.state.screen = 'fcLimitConfirm';
      holder.fcLimitConfirmed();
      ok(asked === 'no PIN' && !pad(holder), 'review 5 again: and the limit is written with no PIN asked for a recut', asked);
      await settle();
    }

  }

  /* ---- 17: the set-up's currency, asked of nobody (the keeper, 2026-12-03): dollars at a mint that issues them ------------- */
  if (want(17)) {
    const H = await funded({ units: ['sat', 'usd'] }, 50000);
    await fundUsd(H, 20000);
    // the phone's screens, with the CURRENCY screen's own values and pick (25-render-confirm-and-blocked.js, 01-ui-basics.js)
    const screens = () => {
      const a = appOn(H, { screen: 'home' });
      a.price = PRICE;
      a.state.btcUsd = PRICE;
      H.W.agreedRate = () => Promise.resolve(PRICE);
      a.twoUnitsOn = () => true;
      a.unitBalance = (u) => (u === 'usd' ? 20000 : 50000);
      const lifted = new Function('return {' + [['01-ui-basics.js', 'currencyPick(unit) {'], ['01-ui-basics.js', 'unitWord(unit) {'],
        ['01-ui-basics.js', 'unitFigure(amount, unit) {'], ['25-render-confirm-and-blocked.js', 'renderCurrency(c) {']].map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')();
      Object.assign(a, lifted);
      a.satUsd = () => PRICE / 1e8;
      return a;
    };
    const cur = (a) => a.renderCurrency({ s: a.state, sc: 'currency' });
    // the PIN twice, after which the amounts come at once: no CURRENCY step (the keeper, 2026-12-03)
    const toAmounts = async (a, c) => {
      H.nfc = c;
      c.tap();
      a.goFlashcard();
      await until('the new card to be read', () => !!a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
      a.fcSetUp();
      pad(a).type('1234');
      pad(a).type('1234');
    };
    // (a set-up at this mint of both: a card of both, in dollars, its main currency chosen for its owner)
    const setUpAs = async (a, c) => {
      await toAmounts(a, c);
      // SKIP on every amount (26j-card-wheel.js, `fcSuSkip`): NO PIN AMOUNT and 24HR LIMIT on SET AMOUNT, the last of which is the tap
      // (the keeper, 2026-11-27: no MAX PER SECOND at set-up)
      a.fcSuSkip();
      c.tap();
      a.fcSuSkip();
      await until('the card to be set up', () => !!c.state.owner && a.state.fc && a.state.fc.key === c.key && a.state.fc.ownedHere === true && !(a._fcTaps > 0));
      await uiSettle();
    };

    /* (26j-card-wheel.js `fcSuUnit` and `fcSuMainUnit` choose the unit, `fcSuAmountBack` is the back button off NO PIN AMOUNT,
     * `fcSetUpStepsRun` the owner's tap and `fcSuAtPrice` its rate; 26f-flashcard.js `fcSendSetUpRun` the holder's, below.) */
    /* No currency is asked (the keeper, 2026-12-03): the PIN opens SET AMOUNT (26j-card-wheel.js, `fcSuAmount`) at once, in dollars,
     * the card's main currency at a mint that issues them, and NEXT carries the figure into the one tap, in cents. (Before, the set-up
     * asked DOLLARS, BITCOIN or BOTH here, and this was run for each.) */
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      await toAmounts(a, c);
      const unitNow = a.fcTypedUnit();
      ok(!cardUp(a) && a.state.screen === 'amount' && a.state.flow === 'cardSuNoPinTx' && a.state.currencyFlow !== 'card' && a.state.unit === 'USD'
         && a.state.amount === '10.00' && a.state.amountDefault === true && unitNow === 'usd',
         'no CURRENCY screen: the PIN opens NO PIN AMOUNT on SET AMOUNT, $10.00 filled in as the default, in dollars, for cents', JSON.stringify([a.state.screen, a.state.flow, a.state.unit, unitNow]));
      // the round back button off NO PIN AMOUNT is the card's screen: there is no question before it
      a.back();
      ok(a.state.screen === 'flashcard' && !a._fcSu && !cardUp(a), 'back off NO PIN AMOUNT leaves the set-up for the card’s screen', JSON.stringify([a.state.screen, a.state.stack]));
      a.fcSetUp();
      pad(a).type('1234');
      pad(a).type('1234');
      ok(a.state.screen === 'amount' && a.state.flow === 'cardSuNoPinTx' && a.state.amount === '10.00' && a.fcTypedUnit() === 'usd',
         'begun again, NO PIN AMOUNT again with its default', JSON.stringify([a.state.screen, a.state.flow, a.state.amount]));
      a.setState({ amount: '1.00', amountDefault: false });
      a.fcAmountNext();
      ok(a.state.screen === 'amount' && a.state.flow === 'cardSuNoPin' && a.fcTypedUnit() === 'usd', 'NEXT is NO PIN MAXIMUM, in the same unit', a.state.flow);
      a.setState({ amount: '2.00' });
      c.tap();
      a.fcAmountNext();
      ok(!speed(a) && a.state.flow !== 'cardSuTap', 'NEXT on NO PIN MAXIMUM is the tap, with no MAX PER SECOND', JSON.stringify([a.state.screen, a.state.flow]));
      await until('the card to be set up', () => !!c.state.owner && a.state.fc && a.state.fc.key === c.key && a.state.fc.ownedHere === true && !(a._fcTaps > 0));
      await uiSettle();
      ok(c.state.record.unit === 1 && c.state.noPinLimit === 200 && c.state.tapLimit === 0, 'NEXT wrote it to the card in the one tap, a dollar card: $2.00 in cents, and no per second limit',
         JSON.stringify([c.state.record.unit, c.state.noPinLimit, c.state.tapLimit]));
      const tx = a.fcW().cardNoPinTx(c.key);
      ok(!!tx && tx.unit === 'usd' && tx.n === 100, 'and $1.00 for one payment, NO PIN AMOUNT, kept on this phone', JSON.stringify(tx));
      /* Its limit came with its rate, at this phone's price: a card with a limit and no rate refuses its other currency (the card spec's
       * "Two units on one card", 6A99). So both go on under its limits, and both pay. */
      ok(c.state.rate === Math.floor(1e8 / PRICE) && c.state.rate > 0, 'and its rate with its limit, at this phone’s price', String(c.state.rate));
      const sIn = await add(H, c, 1500, 'sat');
      const uIn = await add(H, c, 300, 'usd');
      ok(sIn && sIn.amount === 1500 && uIn && uIn.amount === 300, 'bitcoin and dollars both go on the dollar card under its limit', JSON.stringify([sIn && sIn.amount, uIn && uIn.amount]));
      const RP = await funded({ units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 0);
      const pS = await pay(RP, c, { asks: [{ unit: 'sat', amount: 100 }], from: 'sat' });
      const pU = await pay(RP, c, { asks: [{ unit: 'usd', amount: 50 }], from: 'usd' });
      c.tap();
      const after = await H.W.cardLook(c, { mine: true, price: PRICE });
      ok(!pS.refused && !pU.refused && after.units.sat.balance < 1500 && after.units.usd.balance < 300, 'and it pays in each, within its limit',
         JSON.stringify([pS.refused, pU.refused, after.units.sat.balance, after.units.usd.balance]));
      a.back();
    }

    /* With no Bitcoin price, a dollar card given a limit is not set up: its rate would be none, and the card would then refuse bitcoin. */
    {
      const a = screens();
      a.fcRatePrice = () => 0;
      const c = newCard(H, undefined, {});
      await toAmounts(a, c);
      a.fcSuSkip();
      a.setState({ amount: '2.00', amountDefault: false });
      c.tap();
      a.fcAmountNext();
      await until('the set-up to end', () => !(a._fcTaps > 0) && (!!cardUp(a) || !!c.state.owner), 20000);
      await uiSettle();
      ok(!c.state.owner && !!cardUp(a) && cardUp(a).title === 'NO BITCOIN PRICE' && /its limits need a price to count bitcoin against them/.test(cardUp(a).reason || ''),
         'no price: NO BITCOIN PRICE, and nothing written to the card', JSON.stringify([!!c.state.owner, cardUp(a) && cardUp(a).title, c.state.rate]));
      // with no limit on the card, there is nothing to weigh bitcoin against: set up as it is, no rate needed
      const c2 = newCard(H, undefined, {});
      const b = screens();
      b.fcRatePrice = () => 0;
      await toAmounts(b, c2);
      b.fcSuSkip();
      c2.tap();
      b.fcSuSkip();
      await until('the card with no limit to be set up', () => !!c2.state.owner && !(b._fcTaps > 0), 20000);
      ok(c2.state.record.unit === 1 && c2.state.noPinLimit === 0, 'no price and no limit: the dollar card is set up all the same', JSON.stringify([c2.state.record.unit, c2.state.noPinLimit]));
    }

    // a card of both, set up with nothing asked: a dollar record, and ADD FUNDS asks which, sats going on after
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      await toAmounts(a, c);
      ok(a.state.screen === 'amount' && a.state.flow === 'cardSuNoPinTx' && !a.state.curCard, 'no question of what the card will hold: the amounts at once', a.state.screen);
      a.fcSuSkip();
      c.tap();
      a.fcSuSkip();
      await until('the card to be set up', () => !!c.state.owner && a.state.fc && a.state.fc.key === c.key && a.state.fc.ownedHere === true && !(a._fcTaps > 0));
      await uiSettle();
      ok(c.state.record.unit === 1 && a.state.fc.unit === 'usd' && (H.W.cardsKnown()[c.key] || {}).hold === 'both' && a.state.fc.only === ''
         && a.toasts.indexOf('The card is set up. It holds dollars and bitcoin.') >= 0,
         'a dollar record, both kept beside the card’s row on this phone, and the screen says it holds dollars and bitcoin',
         JSON.stringify({ unit: c.state.record.unit, hold: (H.W.cardsKnown()[c.key] || {}).hold, only: a.state.fc.only }));
      ok(c.state.book && c.state.book.table.filter((x) => x.state !== 0).map((x) => x.keyset + ':' + x.state).join() === H.mint.usdId.slice(0, 16) + ':67',
         'and both is not told the card: its table holds the dollar keyset its set-up taught (67: dollars, taught) and no bitcoin one, which its first bitcoin deposit teaches',
         JSON.stringify(c.state.book && c.state.book.table.filter((x) => x.state !== 0)));
      // two pills from the moment set-up ends, each at nothing, though the card holds neither yet; SWAP greyed with its reason
      let vb = vals(a);
      ok(vb.fcPillRows.length === 2 && vb.fcPillRows[0].big === '0.00' && vb.fcPillRows[0].small === '\u20bf 0'
         && vb.fcPillRows[1].big === '0' && vb.fcPillRows[1].small === '$0.00 USD',
         'BOTH: two pills at once, $0.00 with \u20bf 0 under and \u20bf 0 with $0.00 under', JSON.stringify(vb.fcPillRows.map((x) => [x.big, x.small])));
      const swapB = vb.fcMenuItems.find((x) => x.label === 'SWAP');
      a.toasts.length = 0;
      swapB.tap();
      ok(a.state.screen === 'flashcard' && a.toasts[0] === 'Put money on the card to swap.',
         'SWAP is offered, greyed, and says why while the card holds nothing', JSON.stringify([swapB.dim, a.toasts]));
      a.fcAdd();
      ok(a.state.screen === 'amount' && a.state.flow === 'cardAdd' && !a.state.curCard && a.fcTypedUnit() === 'sat',
         'DEPOSIT on it asks the amount first, with no currency asked yet', a.state.screen);
      /* The keypad while the amount comes first (`renderContext`): NEXT is not greyed by a room check in the wrong unit (the card's
       * room is asked after the choice, in its currency), nor by the bitcoin balance alone where no invoice can be asked for (the till
       * open): it is capped by the larger of the two balances, as home's SEND at a mint with two is. */
      {
        Object.assign(a, new Function('return {' + liftFrom('21-render-values.js', 'renderContext() {') + '}')());
        const keep = { fits: a.fcLoadFits, dep: a.fcDepCan, have: a.have, usd: a.state.balUsdCents };
        const asked = [];
        // a card with room for 5,000 of whatever it is asked about: $20 in cents fits, $20 read as 20,000 sats would not
        a.fcLoadFits = (n) => { asked.push(n); return n <= 5000 ? { ok: true } : { ok: false, why: 'THE CARD IS FULL' }; };
        a.state.balUsdCents = 20000;
        a.have = 50000;
        a.setState({ amount: '20.00', unit: 'USD' });
        let k = a.renderContext();
        ok(!k.sendOver && !k.roomOver && asked.length === 0, '$20 typed first: NEXT is not greyed, and the card’s room is not asked in the wrong unit', JSON.stringify({ over: k.sendOver, room: k.roomOver, asked }));
        a.fcDepCan = () => false;
        a.setState({ amount: '150.00', unit: 'USD' });
        k = a.renderContext();
        ok(!k.sendOver && Math.round(k.sendCapUsd) === 200, '$150 typed with $200 in dollars and $50 in bitcoin, no invoice possible: capped at the larger, NEXT not greyed',
           JSON.stringify({ cap: k.sendCapUsd, over: k.sendOver }));
        a.setState({ amount: '250.00', unit: 'USD' });
        ok(a.renderContext().sendOver === true, 'and $250, more than either holds, is over');
        a.fcLoadFits = keep.fits; a.fcDepCan = keep.dep; a.have = keep.have; a.state.balUsdCents = keep.usd;
        a.setState({ amount: '', unit: 'USD' });
      }
      a.setState({ amount: '2000', unit: 'SATS' });
      await a.refreshBalance();
      // this phone holds sats and no dollars: the sats alone cover it, so nothing is asked
      a.state.balUsdCents = 0;
      c.tap();
      a.fcAmountNext();
      ok(a.state.screen !== 'currency' && a.fcUnit() === 'sat', 'only this phone’s bitcoin covers it: no question, on in bitcoin', a.state.screen);
      await until('the PIN pad', () => !!pad(a));
      pad(a).type('1234');
      await until('the sats to go on', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.bal && a.state.fc.bal.sat >= 2000);
      await uiSettle();
      ok(a.state.fc.bal.sat >= 2000 && a.state.fc.bal.usd === 0 && a.state.fc.unit === 'usd', 'and sats go on a card whose record is dollars', JSON.stringify(a.state.fc.bal));
      vb = vals(a);
      ok(vb.fcPillRows.length === 2 && vb.fcPillRows[0].big === '0.00' && vb.fcPillRows[1].big === a.group(a.state.fc.bal.sat),
         'still two pills: the dollars at nothing, the sats as they are', JSON.stringify(vb.fcPillRows.map((x) => x.big)));
      const swapS = vb.fcMenuItems.find((x) => x.label === 'SWAP');
      ok(!!swapS, 'and SWAP is in its menu once one side holds something: it swaps into the empty one');
      /* DEPOSIT again, the amount first each time, and the question only where both of this phone's balances cover it (the keeper's
       * rule: a currency without enough for it is not offered). What follows the choice is stood in for: it is the flow it always was. */
      {
        const went = [];
        const addPin = a.fcAddPin;
        a.fcAddPin = (n) => went.push([n, a.fcUnit()]);
        const typed = (amount, unit, usdCents, sats) => {
          a.fcAdd();
          a.state.balUsdCents = usdCents;
          a.have = sats;
          a.setState({ amount, unit });
          a.fcAmountNext();
        };
        // $1.00 is 1,000 sats at the price: both cover it
        typed('1.00', 'USD', 5000, 5000);
        ok(a.state.screen === 'currency' && a.state.curCard && a.state.curCard.question === 'ADD WHICH TO THE CARD?' && !a.state.curCard.short.usd && !a.state.curCard.short.sat
           && cur(a).curCards.map((x) => x.name + (x.cursor === 'pointer' ? ' offered' : ' greyed')).join() === 'DOLLARS offered,BITCOIN offered' && went.length === 0,
         'both balances cover $1.00: ADD WHICH TO THE CARD?, both offered, after the amount', JSON.stringify(a.state.curCard && a.state.curCard.short));
        a.currencyPick('usd');
        ok(a.state.screen === 'amount' && went.length === 0, 'and the keypad is given back first');
        await uiSettle();
        ok(went.length === 1 && went[0][0] === 100 && went[0][1] === 'usd', 'dollars chosen: on with 100 cents, as SET AMOUNT in dollars went on', JSON.stringify(went));
        a.back();
        // dollars short: not offered, and nothing asked (cross-unit USD -> sat verifies price via agreedRate)
        typed('1.00', 'USD', 50, 5000);
        await uiSettle();
        ok(a.state.screen === 'amount' && !a.state.curCard && went.length === 2 && went[1][0] === 1000 && went[1][1] === 'sat',
           'this phone holds $0.50: dollars are not offered, and the 1,000 sats go on with nothing asked', JSON.stringify(went));
        a.back();
        // bitcoin short: the dollars, with nothing asked
        typed('1.00', 'USD', 5000, 400);
        ok(!a.state.curCard && went.length === 3 && went[2][0] === 100 && went[2][1] === 'usd', 'this phone holds ₿400: the dollars go on with nothing asked', JSON.stringify(went));
        a.back();
        /* neither covers, where the deposit can be asked for by invoice: which currency it is in, both offered and marked BY INVOICE,
         * and the one chosen goes to the invoice as it always did (`fcDepOpen`) */
        const deps = [];
        const depOpen = a.fcDepOpen;
        a.fcDepOpen = (n, u) => deps.push([n, u]);
        typed('25.00', 'USD', 50, 400);
        ok(a.fcDepCan() === true && a.state.screen === 'currency' && !a.state.curCard.short.usd && !a.state.curCard.short.sat
           && a.state.curCard.mark.usd === 'BY INVOICE' && a.state.curCard.mark.sat === 'BY INVOICE'
           && cur(a).curCards.map((x) => x.tag + (x.cursor === 'pointer' ? ' offered' : ' greyed')).join() === 'BY INVOICE offered,BY INVOICE offered',
           'neither covers $25.00, and it can be asked for by invoice: both offered, each marked BY INVOICE', cur(a).curCards.map((x) => x.tag + ' ' + x.cursor).join());
        cur(a).curCards[0].tap();
        await uiSettle();
        ok(deps.length === 1 && deps[0][0] === 2500 && deps[0][1] === 'usd' && went.length === 3, 'dollars chosen: the invoice for $25.00, as before', JSON.stringify(deps));
        a.setState({ screen: 'amount', stack: a.state.stack, flow: 'cardAdd' });
        a.back();
        typed('25.00', 'USD', 50, 400);
        cur(a).curCards[1].tap();
        await uiSettle();
        ok(deps.length === 2 && deps[1][0] === 25000 && deps[1][1] === 'sat', 'bitcoin chosen: the invoice for its sats', JSON.stringify(deps));
        a.setState({ screen: 'amount', flow: 'cardAdd' });
        a.back();
        a.fcDepOpen = depOpen;
        // neither covers, and no invoice can be asked for: the question with both greyed, saying why; back is the amount, still typed
        const depCan = a.fcDepCan;
        a.fcDepCan = () => false;
        typed('100.00', 'USD', 50, 400);
        ok(a.state.screen === 'currency' && a.state.curCard.short.usd === 'NOT ENOUGH ON THIS PHONE' && a.state.curCard.short.sat === 'NOT ENOUGH ON THIS PHONE' && went.length === 3,
           'neither covers $100.00: the question with both greyed, NOT ENOUGH ON THIS PHONE, and nothing goes on', JSON.stringify(a.state.curCard && a.state.curCard.short));
        a.toasts.length = 0;
        cur(a).curCards[0].tap();
        ok(a.toasts[0] === 'This phone holds less than that. Type a smaller amount.' && a.state.screen === 'currency' && went.length === 3, 'a greyed one says why when pressed', a.toasts[0]);
        a.back();
        ok(a.state.screen === 'amount' && a.state.amount === '100.00', 'and back is the amount, still typed');
        a.fcDepCan = depCan;
        a.fcAddPin = addPin;
        a.back();
      }
    }

    /* BOTH holding $10.00 and ₿0 (the owner's card): SWAP is offered, opens from dollars into bitcoin, and the two taps swap part of the
     * dollars into sats on the empty side; the card then holds both. */
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      await setUpAs(a, c);
      await add(H, c, 1000, 'usd');
      c.tap();
      a.fcRead();
      await until('the card read with its dollars', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.bal && a.state.fc.bal.usd === 1000);
      await uiSettle();
      a.offlineNow = () => false;
      // the swap screen's own (26i-swap.js): its units and what the card has to swap; the rate is asked below, not probed
      Object.assign(a, new Function('return {' + [['26i-swap.js', 'swapUnits() {'], ['26i-swap.js', 'swapComing(u) {'], ['26i-swap.js', 'swapHave(u) {']]
        .map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')());
      a.swapProbe = () => {};
      let v = vals(a);
      ok(v.fcPillRows.length === 2 && v.fcPillRows[0].big === '10.00' && v.fcPillRows[1].big === '0' && a.state.fc.bal.sat === 0,
         'BOTH with $10.00 and ₿0: two pills', JSON.stringify(v.fcPillRows.map((x) => x.big)));
      const sb = v.fcMenuItems.find((x) => x.label === 'SWAP');
      a.toasts.length = 0;
      ok(!!sb, 'SWAP is in the card’s menu');
      sb.tap();
      ok(a.state.screen === 'swap' && a.state.swapFrom === 'usd' && a.state.swapTo === 'sat' && a.swapHave('usd') === 1000 && !a.toasts.length,
         'SWAP opens the swap screen from dollars into bitcoin, with the card’s $10.00 to swap', JSON.stringify([a.state.screen, a.state.swapFrom, a.toasts]));
      await uiSettle();
      const q = await H.W.swapQuote('usd', 'sat', 400, a.swapComing('usd'));
      ok(q && q.total > 0 && q.total <= 1000, 'the mint quotes the card’s dollars', JSON.stringify(q && q.total));
      c.tap();
      a.fcSwapGo(q);
      await until('the PIN pad', () => !!pad(a));
      pad(a).type('1234');
      await until('the dollars to come off', () => !!a._swapRun || a.state.screen === 'swapDone' || !!cardUp(a));
      c.tap();
      await until('the swap and the second tap', () => !(a._fcTaps > 0) && (a.state.screen === 'swapDone' || !!cardUp(a)));
      await uiSettle();
      ok(a.state.screen === 'swapDone' && !cardUp(a), 'SWAPPED: both taps made', JSON.stringify([a.state.screen, cardUp(a) && cardUp(a).all]));
      /* To the card the swap is its two taps: those rows name the card, as the load onto the card does, so home's HISTORY leaves
       * them out (`cardKnownHere`) and the card's shows them. The swap's own legs, made on this phone between the taps, name no
       * card (`swapCard` is on its records only) and are in home's list as any swap is: named on the legs too, they counted the
       * swap twice in the card's list (history-notes §6). */
      {
        const log = await H.W.transactions(500);
        const legs = log.filter((e) => e.kind === 'swap' && e.swap === q.id);
        ok(legs.length === 2 && legs.every((e) => !e.card && e.memo === 'swap') && legs.some((e) => e.dir === 'out' && e.unit === 'usd') && legs.some((e) => e.dir === 'in' && !(e.unit && e.unit !== 'sat')),
           'the card’s swap writes its two legs, dollars out and sats in, and neither names the card', JSON.stringify(legs.map((e) => [e.dir, e.unit, e.card || '', e.memo])));
        ok(H.W.cardKnownHere(c.key) === true && H.W.cardKnownHere('02' + 'ab'.repeat(32)) === false && H.W.cardKnownHere('') === false,
           'the wallet says which cards are this phone’s own business, for home’s list to leave out');
        ok(log.some((e) => e.memo === 'to card' && e.card === c.key) && log.some((e) => e.memo === 'from card' && e.card === c.key),
           'the card’s two taps are rows naming the card too: what came off it and what went back on');
        booksGood('a card’s swap', H);
      }
      c.tap();
      const seen = await H.W.cardLook(c, { mine: true, price: PRICE });
      ok(seen.units.usd.balance > 0 && seen.units.usd.balance < 1000 && seen.units.sat.balance > 0,
         'the card holds both now: the dollars left and the sats the swap brought', JSON.stringify([seen.units.usd.balance, seen.units.sat.balance]));
      a.setState({ screen: 'flashcard', stack: [] });
      c.tap();
      a.fcRead();
      await until('the card read again', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.bal && a.state.fc.bal.sat > 0);
      await uiSettle();
      v = vals(a);
      ok(v.fcPillRows.length === 2 && v.fcPillRows[0].big !== '10.00' && v.fcPillRows[1].big !== '0',
         'and its screen shows both', JSON.stringify(v.fcPillRows.map((x) => x.big)));
      await settle();
    }
    /* CRD-H8: a card's swap whose quote ran out while the card was held is asked again, and what it spends is held to what came off
     * the card. A quote asked again "for what arrives" that would spend more is asked once more for what came off; one still over
     * is not run, and NOT SWAPPED offers what came off back. */
    for (const still of [false, true]) {
      const a = screens();
      const c = newCard(H, undefined, {});
      await setUpAs(a, c);
      await add(H, c, 1000, 'usd');
      c.tap();
      a.fcRead();
      await until('the card read with its dollars', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.bal && a.state.fc.bal.usd === 1000);
      await uiSettle();
      a.offlineNow = () => false;
      Object.assign(a, new Function('return {' + [['26i-swap.js', 'swapUnits() {'], ['26i-swap.js', 'swapComing(u) {'], ['26i-swap.js', 'swapHave(u) {']]
        .map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')());
      a.swapProbe = () => {};
      vals(a).fcMenuItems.find((x) => x.label === 'SWAP').tap();
      await uiSettle();
      const q = await H.W.swapQuote('usd', 'sat', 400, a.swapComing('usd'));
      // (run out, and asked "for what arrives": the swap screen's GET mode)
      const stale = Object.assign({}, q, { expiresAt: Date.now() - 1000, mode: 'get', asked: q.get });
      const real = H.W.swapQuote, asked = [];
      H.W.swapQuote = (f, t, n, o) => {
        asked.push([n, !!(o && o.get)]);
        return real.call(H.W, f, t, n, o).then((x) => ((o && o.get) || still ? Object.assign({}, x, { spend: (Number(x.spend) || x.total) + 50 }) : x));
      };
      c.tap();
      a.fcSwapGo(stale);
      await until('the PIN pad', () => !!pad(a));
      pad(a).type('1234');
      await until('the swap to be asked or refused', () => a.state.screen === 'swapDone' || !!cardUp(a));
      if (!still) {
        c.tap();
        await until('the second tap', () => !(a._fcTaps > 0) && (a.state.screen === 'swapDone' || !!cardUp(a)));
      }
      await uiSettle();
      H.W.swapQuote = real;
      if (still) {
        ok(!!cardUp(a) && cardUp(a).title === 'NOT SWAPPED' && asked.length === 2 && asked[1][1] === false && asked[1][0] === q.spend,
           'CRD-H8: still dearer than what came off when asked for that: not swapped, and what came off is offered back', JSON.stringify([cardUp(a) && cardUp(a).title, asked]));
      } else {
        ok(a.state.screen === 'swapDone' && asked.length === 2 && asked[1][1] === false && asked[1][0] === q.spend,
           'CRD-H8: the swap asked again for what arrives would spend more than came off: asked for what came off, and swapped', JSON.stringify([a.state.screen, asked, q.spend]));
      }
      if (cardUp(a)) cardUp(a).press(cardUp(a).has('LEAVE IT') ? 'LEAVE IT' : (cardUp(a).has('DONE') ? 'DONE' : 'CLOSE'));
      a.setState({ screen: 'flashcard', stack: [] });
      await settle();
    }
    /* CRD-H8: the swap's first tap cut short after part came off: that part is in this phone, and NOT SWAPPED says so and offers it
     * back; never "Nothing was taken". (The wallet's answer stood in for: part of it taken, the card gone.) */
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      await setUpAs(a, c);
      await add(H, c, 1000, 'usd');
      c.tap();
      a.fcRead();
      await until('the card read with its dollars', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.bal && a.state.fc.bal.usd === 1000);
      await uiSettle();
      a.offlineNow = () => false;
      Object.assign(a, new Function('return {' + [['26i-swap.js', 'swapUnits() {'], ['26i-swap.js', 'swapComing(u) {'], ['26i-swap.js', 'swapHave(u) {']]
        .map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')());
      a.swapProbe = () => {};
      vals(a).fcMenuItems.find((x) => x.label === 'SWAP').tap();
      await uiSettle();
      const q = await H.W.swapQuote('usd', 'sat', 400, a.swapComing('usd'));
      const realW = H.W.cardWithdraw;
      H.W.cardWithdraw = () => Promise.reject(Object.assign(new Error('The card was taken away part way.'), { card: 'partial', amount: 200, unit: 'usd', cardUnit: 'usd', left: 199 }));
      c.tap();
      a.fcSwapGo(q);
      await until('the PIN pad', () => !!pad(a));
      pad(a).type('1234');
      await until('the card over the screen', () => !!cardUp(a));
      await uiSettle();
      H.W.cardWithdraw = realW;
      const k = cardUp(a);
      ok(!!k && k.title === 'NOT SWAPPED' && /2\.00/.test(JSON.stringify(k.all || k)) && !/Nothing was taken/.test(JSON.stringify(k.all || k)),
         'CRD-H8: part of it came off before the card left: NOT SWAPPED with that part, never "Nothing was taken"', JSON.stringify(k && (k.all || k.title)));
      if (cardUp(a)) cardUp(a).press(cardUp(a).has('LEAVE IT') ? 'LEAVE IT' : 'CLOSE');
      a.setState({ screen: 'flashcard', stack: [] });
      await settle();
    }

    /* The swap's second tap is held to the card on the screen (`fcSwapOn`'s key, the wallet's `only`): another card at the reader, with
     * the same PIN, is refused before anything is made for it; nothing goes on it or is owed to it, and TAP CARD on the right card puts the
     * swap's sats on it. */
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      await setUpAs(a, c);
      await add(H, c, 600, 'usd');
      const c2 = newCard(H, undefined, {});
      await setUpAs(screens(), c2);
      await add(H, c2, 300, 'usd');
      H.nfc = c;
      c.tap();
      a.fcRead();
      await until('the card read with its dollars', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.key === c.key && a.state.fc.bal && a.state.fc.bal.usd === 600);
      await uiSettle();
      a.offlineNow = () => false;
      Object.assign(a, new Function('return {' + [['26i-swap.js', 'swapUnits() {'], ['26i-swap.js', 'swapComing(u) {'], ['26i-swap.js', 'swapHave(u) {']]
        .map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')());
      a.swapProbe = () => {};
      vals(a).fcMenuItems.find((x) => x.label === 'SWAP').tap();
      await uiSettle();
      const q = await H.W.swapQuote('usd', 'sat', 300, a.swapComing('usd'));
      c.tap();
      const traceFrom = H.trace.length;
      a.fcSwapGo(q);
      await until('the PIN pad', () => !!pad(a));
      pad(a).type('1234');
      await until('the dollars to come off', () => !!a._swapRun || a.state.screen === 'swapDone' || !!cardUp(a));
      const c2before = JSON.stringify(c2.balance());
      H.nfc = c2;
      c2.tap();
      await until('the swap and the second tap', () => !(a._fcTaps > 0) && (a.state.screen === 'swapDone' || !!cardUp(a)));
      await uiSettle();
      ok(a.state.screen !== 'swapDone' && !!cardUp(a) && cardUp(a).title === 'A DIFFERENT CARD'
         && /That is not the card on the screen\. Nothing was put on it\./.test(cardUp(a).reason),
         'another card at the swap’s second tap: refused, and the screen says it is not the card on the screen', JSON.stringify([a.state.screen, cardUp(a) && cardUp(a).all]));
      ok(JSON.stringify(c2.balance()) === c2before && !H.W.cardOwed().some((r) => r.card === c2.key),
         'nothing went on the other card, and nothing is owed to it', JSON.stringify([c2before, c2.balance(), H.W.cardOwed().map((r) => r.card === c2.key)]));
      {
        c2.tap();
        const s2 = await H.W.cardLook(c2, { mine: true, price: PRICE });
        ok(s2.units.usd.balance === 300 && !(s2.units.sat && s2.units.sat.balance > 0), 'the other card holds what it held', JSON.stringify([s2.units.usd.balance, s2.units.sat && s2.units.sat.balance]));
      }
      H.nfc = c;
      c.tap();
      cardUp(a).press('TAP CARD');
      await until('the second tap on the right card', () => !(a._fcTaps > 0) && (a.state.screen === 'swapDone' || (!!cardUp(a) && cardUp(a).title !== 'A DIFFERENT CARD')));
      await uiSettle();
      ok(a.state.screen === 'swapDone' && !cardUp(a), 'TAP CARD on the card on the screen: the swap is put on it', JSON.stringify([a.state.screen, cardUp(a) && cardUp(a).all]));
      {
        // the mint never asked while a sheet is up (the keeper's rule of 2026-11-21): the swap and the pieces made between the taps
        let open = false; const bad = []; let sheets = 0, between = 0;
        H.trace.slice(traceFrom).forEach((x) => {
          if (x === 'begin') { open = true; sheets += 1; } else if (x === 'end' || x === 'error') open = false;
          else if (/^mint /.test(x)) { if (open) bad.push(x); else between += 1; }
        });
        ok(bad.length === 0 && sheets >= 3 && between > 0, 'a card’s swap asks the mint only with no sheet up: the swap and the pieces between the taps', JSON.stringify({ bad, sheets, between }));
      }
      c.tap();
      const s1 = await H.W.cardLook(c, { mine: true, price: PRICE });
      ok(s1.units.usd.balance > 0 && s1.units.usd.balance < 600 && s1.units.sat.balance > 0 && !H.W.cardOwed().some((r) => r.card === c2.key),
         'the card on the screen holds the swap’s sats; the other card was never owed them', JSON.stringify([s1.units.usd.balance, s1.units.sat.balance]));
      booksGood('a card’s swap with another card at its second tap', H);
      await settle();
    }

    /* The swap's last tap, its sheet cancelled (the keeper's rule for money made for a card between its taps, 26f-flashcard.js
     * `fcNotYet`): the sheet came up by itself once the sats were made, and then NOT ON THE CARD YET with TRY AGAIN and LATER alone;
     * TRY AGAIN is the sheet again (its PIN first, which no screen keeps), held to this card; LATER leaves the sats owed to it here. */
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      await setUpAs(a, c);
      await add(H, c, 600, 'usd');
      H.nfc = c;
      c.tap();
      a.fcRead();
      await until('the card read with its dollars', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.key === c.key && a.state.fc.bal && a.state.fc.bal.usd === 600);
      await uiSettle();
      a.offlineNow = () => false;
      Object.assign(a, new Function('return {' + [['26i-swap.js', 'swapUnits() {'], ['26i-swap.js', 'swapComing(u) {'], ['26i-swap.js', 'swapHave(u) {']]
        .map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')());
      a.swapProbe = () => {};
      vals(a).fcMenuItems.find((x) => x.label === 'SWAP').tap();
      await uiSettle();
      const q = await H.W.swapQuote('usd', 'sat', 300, a.swapComing('usd'));
      c.tap();
      a.fcSwapGo(q);
      await until('the PIN pad', () => !!pad(a));
      pad(a).type('1234');
      // the card away for the last tap: its sheet comes up by itself and finds none
      let begins = 0;
      const tr0 = H.trace.length;
      H.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) H.nfc = null; return null; };
      await until('the last tap not made', () => !(a._fcTaps > 0) && !!cardUp(a) && H.W.cardOwed().some((r) => r.card === c.key));
      await uiSettle();
      H.fate = null;
      begins = H.trace.slice(tr0).filter((x) => x === 'begin').length;
      const up = cardUp(a);
      ok(begins >= 1 && !!up && up.all === 'NOT ON THE CARD YET | The money is made for this card. Tap the card to put it on. | TRY AGAIN | LATER',
         'a swap’s last sheet up by itself once the sats are made; cancelled, NOT ON THE CARD YET with TRY AGAIN and LATER only', JSON.stringify([begins, up && up.all]));
      // TRY AGAIN: the sheet again (after the PIN, where the card asks it), cancelled again: the same two choices
      const tr1 = H.trace.length;
      up.press('TRY AGAIN');
      await uiSettle();
      if (pad(a)) pad(a).type('1234');
      await until('the sheet again', () => H.trace.slice(tr1).indexOf('begin') >= 0);
      await until('cancelled again', () => !(a._fcTaps > 0) && !!cardUp(a));
      await uiSettle();
      ok(cardUp(a).title === 'NOT ON THE CARD YET' && cardUp(a).has('TRY AGAIN') && cardUp(a).has('LATER'),
         'TRY AGAIN opens the sheet again; cancelled again, the same two choices', cardUp(a).all);
      // LATER: the sats stay owed to this card, here
      const owedSats = H.W.cardOwed().filter((r) => r.card === c.key).reduce((n, r) => n + (Number(r.sats) || Number(r.amount) || 0), 0);
      cardUp(a).press('LATER');
      await uiSettle();
      ok(!cardUp(a) && owedSats > 0 && H.W.cardOwed().some((r) => r.card === c.key), 'LATER: the sats stay on this phone, owed to this card', String(owedSats));
      // and its next tap here puts them on
      H.nfc = c;
      c.tap();
      await H.W.cardWrite(c, { pin: '1234' });
      c.tap();
      const s1 = await H.W.cardLook(c, { mine: true, price: PRICE });
      ok(s1.units.sat.balance > 0 && !H.W.cardOwed().some((r) => r.card === c.key), 'and the card’s next tap puts them on', JSON.stringify(s1.units.sat.balance));
      booksGood('a card’s swap whose last sheet was cancelled', H);
      await settle();
    }

    /* BOTH with a no-PIN allowance: the ceiling is said for both currencies from the start. Read on another phone (one that did not set
     * it up), the card falls back to what it holds: one pill while it holds one currency, two once it holds both. */
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      await toAmounts(a, c);
      a.fcSuSkip();
      a.setState({ amount: '2.00' });
      c.tap();
      a.fcAmountNext();
      await until('the card to be set up', () => !!c.state.owner && a.state.fc && a.state.fc.key === c.key && a.state.fc.ownedHere === true && !(a._fcTaps > 0));
      await uiSettle();
      const v = vals(a);
      ok(v.fcPillRows.length === 2 && / \u00b7 both currencies$/.test(limitsSub(v)), 'BOTH: two pills, and the ceiling under LIMITS says both currencies', limitsSub(v));
      const R = await funded({ units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 0);
      const other = appOn(R, { screen: 'home' });
      other.price = PRICE;
      const readOn = async () => {
        R.nfc = c;
        c.tap();
        other.setState({ screen: 'home', stack: [], fc: null });
        other._fcCard = null;
        other.goFlashcard();
        await until('the card read on the other phone', () => !!other.state.fc && other.state.fc.key === c.key && !(other._fcTaps > 0));
        await uiSettle();
        return vals(other);
      };
      let vo = await readOn();
      ok(vo.fcPillRows.length === 1 && other.state.fc.ownedHere !== true, 'on a phone that did not set it up, a card that holds nothing yet shows one pill', String(vo.fcPillRows.length));
      await add(H, c, 1500, 'sat');
      await add(H, c, 250, 'usd');
      vo = await readOn();
      ok(vo.fcPillRows.length === 2 && vo.fcPillRows[0].big === '2.50' && vo.fcPillRows[1].big === '1,500', 'and two once it holds both', JSON.stringify(vo.fcPillRows.map((x) => x.big)));
    }

    /* BITCOIN alone, a card its owner set up to hold bitcoin while the set-up still asked (before the keeper's decision of 2026-12-03;
     * set up here as that set-up's tap did, `hold: 'sat'`): never asked, refuses nothing the card can do, and dollars on it all the same
     * make it a card of both */
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      H.nfc = c;
      c.tap();
      await H.W.cardSetUp(c, { pin: '1234', unit: 'sat', hold: 'sat', price: PRICE });
      c.tap();
      a.goFlashcard();
      await until('the bitcoin card to be read', () => !!a.state.fc && a.state.fc.key === c.key && a.state.fc.ownedHere === true && !(a._fcTaps > 0));
      await uiSettle();
      ok(c.state.record.unit === 0 && (H.W.cardsKnown()[c.key] || {}).hold === 'sat' && a.state.fc.only === 'sat', 'BITCOIN: a bitcoin record, and BITCOIN kept for it on this phone',
         JSON.stringify({ unit: c.state.record.unit, hold: (H.W.cardsKnown()[c.key] || {}).hold, only: a.state.fc.only }));
      a.fcAdd();
      ok(a.state.screen === 'amount' && a.state.flow === 'cardAdd' && a.fcUnit() === 'sat' && !a.state.curCard, 'ADD FUNDS asks nothing: SET AMOUNT in bitcoin at once', a.state.screen);
      a.setState({ amount: '3000', unit: 'SATS' });
      await a.refreshBalance();
      c.tap();
      a.fcAmountNext();
      await until('the PIN pad', () => !!pad(a));
      pad(a).type('1234');
      await until('the sats to go on', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.bal && a.state.fc.bal.sat >= 3000);
      await uiSettle();
      ok(a.state.fc.bal.sat >= 3000 && a.state.fc.only === 'sat', 'and the sats go on, the card still one of bitcoin', JSON.stringify(a.state.fc.bal));
      // SEND > FOXY CARD from this phone's dollars, with no price to turn them into sats: refused before anything is made
      c.tap();
      const read = await H.W.cardLook(c, { mine: true, price: PRICE });
      let no = null;
      try { await a.fcSendPrepare(read, 300, 'usd', null); } catch (e) { no = e; }
      ok(no && no.card === 'wrong-unit' && no.cardUnit === 'sat' && /holds bitcoin, so it is loaded from your bitcoin/.test(no.message),
         'SEND of dollars to it is refused in words, nothing made', no && no.message);
      // typed in dollars with a price, it is loaded with their sats at the price of the tap, whatever NEXT worked out (here 1,000)
      const made = await a.fcSendPrepare(read, 300, 'usd', { sats: 1000, have: 50000 });
      ok(made && made.unit === 'sat' && made.amount === Math.round(3 / PRICE * 1e8), 'SEND typed in dollars with a price puts their sats on it, at the price of the tap', JSON.stringify(made && [made.unit, made.amount]));
      c.tap();
      await H.W.cardWrite(c, { pin: '1234' });
      // the card itself is not bound: a payment from it, and dollars put on by the wallet asked for them
      const R = await funded({ units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 0);
      const p = await pay(R, c, { sats: 100 });
      ok(!p.refused, 'it pays as any card does', JSON.stringify(p.refused));
      const d = await add(H, c, 300, 'usd');
      ok(d && d.amount === 300, 'and the card takes dollars when they are put on it all the same: the choice was this phone’s, not the card’s', JSON.stringify(d && d.amount));
      c.tap();
      a.fcRead();
      await until('the card read again', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.bal && a.state.fc.bal.usd === 300);
      await uiSettle();
      ok(a.state.fc.only === '' && H.W.cardHold(await (async () => { c.tap(); return H.W.cardLook(c, { mine: true, price: PRICE }); })()) === 'both',
         'holding dollars, it is read as a card of both', a.state.fc.only);
      a.fcAdd();
      ok(a.state.screen === 'amount' && a.state.flow === 'cardAdd' && a._fcAddFirst === true, 'and DEPOSIT asks the amount, then which');
      a.back();
      await settle();
      booksGood('the set-up’s currency', H, R);
    }

    /* A set-up for somebody else (SEND > FOXY CARD to a new card) asks no currency either, and its main currency is not what is sent
     * (the keeper, 2026-12-03): at this mint of both, dollars, though bitcoin is being sent. The sats go on beside them. */
    {
      const a = screens();
      const c = newCard(H, undefined, {});
      H.nfc = c;
      a.fcSendSetUp(500, 'sat', null, null);
      pad(a).type('1234');
      pad(a).type('1234');
      ok(a.state.screen === 'amount' && a.state.flow === 'cardSuNoPin' && !cardUp(a) && a.state.currencyFlow !== 'card',
         'a set-up for the card’s holder goes from the PIN to NO PIN MAXIMUM, no currency and no NO PIN AMOUNT asked', a.state.screen + ' ' + a.state.flow);
      ok(a.fcTypedUnit() === 'usd' && a._fcSu && a._fcSu.unit === 'usd', 'its amount in dollars, the card’s main currency at a mint of dollars, though sats are sent',
         JSON.stringify([a.fcTypedUnit(), a._fcSu && a._fcSu.unit]));
      a.setState({ amount: '5.00', amountDefault: false });
      c.tap();
      a.fcAmountNext();
      await until('the holder’s card to be set up', () => !!c.state.record && c.state.record.unit !== undefined && c.state.pinState !== 0 && !(a._fcTaps > 0) && !!c.state.record.mint && c.state.record.mint !== '-', 20000);
      ok(c.state.record.unit === 1 && !c.state.owner && c.state.noPinLimit === 500 && c.state.rate > 0, 'the holder’s card is set up in dollars, with no owner, its $5.00 in cents, and its rate with it',
         JSON.stringify([c.state.record.unit, !!c.state.owner, c.state.noPinLimit]));
      c.tap();
      await until('the sats sent to go on beside its dollars', () => !(a._fcTaps > 0) && a.toasts.indexOf('The card is set up for the person who holds it.') >= 0, 20000);
      c.tap();
      const read = await H.W.cardLook(c, { price: PRICE });
      ok(read.units && read.units.sat.balance === 500 && read.units.usd.balance === 0 && read.record.unit === 'usd',
         'and the 500 sats sent are on it, beside its dollars', JSON.stringify(read.units && [read.units.sat.balance, read.units.usd.balance, read.record.unit]));
    }
  }

  /* ---- 21: a card's SWAP at a mint that charges for pieces, and at a rate that lapsed before the first tap -------------
   * The card has to give up the swap's fee on the pieces as well as the quote (`spend`, not `total`), or the melt is
   * refused for want of it; and a rate that ran out before the tap is asked again as it was typed (`mode` on `asked`),
   * so what arrives is still the figure typed. */
  if (want(21)) {
    const H = await funded({ units: ['sat', 'usd'], feePpk: 1000, mintOpts: { usdFeePpk: 1000 } }, 50000);
    await fundUsd(H, 20000);
    // the phone's screens, with the CURRENCY screen's own values and pick (25-render-confirm-and-blocked.js, 01-ui-basics.js)
    const screens = () => {
      const a = appOn(H, { screen: 'home' });
      a.price = PRICE;
      a.state.btcUsd = PRICE;
      H.W.agreedRate = () => Promise.resolve(PRICE);
      a.twoUnitsOn = () => true;
      a.unitBalance = (u) => (u === 'usd' ? 20000 : 50000);
      const lifted = new Function('return {' + [['01-ui-basics.js', 'currencyPick(unit) {'], ['01-ui-basics.js', 'unitWord(unit) {'],
        ['01-ui-basics.js', 'unitFigure(amount, unit) {'], ['25-render-confirm-and-blocked.js', 'renderCurrency(c) {']].map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')();
      Object.assign(a, lifted);
      a.satUsd = () => PRICE / 1e8;
      return a;
    };
    const cur = (a) => a.renderCurrency({ s: a.state, sc: 'currency' });
    // the PIN twice, after which the amounts come at once: no CURRENCY step (the keeper, 2026-12-03)
    const toAmounts = async (a, c) => {
      H.nfc = c;
      c.tap();
      a.goFlashcard();
      await until('the new card to be read', () => !!a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
      a.fcSetUp();
      pad(a).type('1234');
      pad(a).type('1234');
    };
    // (a set-up at this mint of both: a card of both, in dollars, its main currency chosen for its owner)
    const setUpAs = async (a, c) => {
      await toAmounts(a, c);
      // SKIP on every amount (26j-card-wheel.js, `fcSuSkip`): NO PIN AMOUNT and 24HR LIMIT on SET AMOUNT, the last of which is the tap
      // (the keeper, 2026-11-27: no MAX PER SECOND at set-up)
      a.fcSuSkip();
      c.tap();
      a.fcSuSkip();
      await until('the card to be set up', () => !!c.state.owner && a.state.fc && a.state.fc.key === c.key && a.state.fc.ownedHere === true && !(a._fcTaps > 0));
      await uiSettle();
    };
    /* (`dearer`: lapsed, and asked again as typed it spends 50 more than came off, so it is asked once more for what came off: at
     * this mint, which charges for pieces, that one is run and SWAPPED, never refused as dearer every time) */
    for (const lapsed of [false, true, 'dearer']) {
      const a = screens();
      const c = newCard(H, undefined, {});
      await setUpAs(a, c);
      await add(H, c, 1000, 'usd');
      c.tap();
      a.fcRead();
      await until('the card read with its dollars', () => !(a._fcTaps > 0) && a.state.fc && a.state.fc.bal && a.state.fc.bal.usd > 0);
      await uiSettle();
      a.offlineNow = () => false;
      Object.assign(a, new Function('return {' + [['26i-swap.js', 'swapUnits() {'], ['26i-swap.js', 'swapComing(u) {'], ['26i-swap.js', 'swapHave(u) {']]
        .map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')());
      a.swapProbe = () => {};
      vals(a).fcMenuItems.find((x) => x.label === 'SWAP').tap();
      await uiSettle();
      const onCard = a.state.fc.bal.usd;
      const q = await H.W.swapQuote('usd', 'sat', 400, Object.assign({ worth: true }, a.swapComing('usd')));
      const tag = lapsed === 'dearer' ? 'a lapsed rate, dearer asked again: ' : lapsed ? 'a lapsed rate: ' : 'at a fee mint: ';
      ok(q && q.amount === 400 && q.inputFee > 0 && q.spend === q.total + q.inputFee && q.spend <= onCard,
         tag + 'the card’s $ 4.00 of bitcoin is quoted with the fee on its pieces on top', JSON.stringify(q && [q.amount, q.total, q.inputFee, q.spend, onCard]));
      if (lapsed) q.expiresAt = Date.now() + 12000;
      const asks = [];
      const real = H.W.swapQuote;
      const answers = [];
      H.W.swapQuote = function (f, t, n, o) {
        asks.push([f, t, n, Object.assign({}, o || {})]);
        return real.apply(this, arguments).then((x) => {
          const y = lapsed === 'dearer' && answers.length === 0 ? Object.assign({}, x, { total: x.total + 50, spend: x.spend + 50 }) : x;
          answers.push(y);
          return y;
        });
      };
      c.tap();
      a.fcSwapGo(q);
      await until('the PIN pad', () => !!pad(a));
      pad(a).type('1234');
      await until('the dollars to come off', () => !!a._swapRun || a.state.screen === 'swapDone' || !!cardUp(a));
      c.tap();
      await until('the swap and the second tap', () => !(a._fcTaps > 0) && (a.state.screen === 'swapDone' || !!cardUp(a)));
      await uiSettle();
      H.W.swapQuote = real;
      ok(a.state.screen === 'swapDone' && !cardUp(a), tag + 'SWAPPED: both taps made, the melt not refused for its fee',
         JSON.stringify([a.state.screen, cardUp(a) && cardUp(a).all]));
      const log21 = await H.W.transactions(500);
      const legs = log21.filter((e) => e.kind === 'swap' && e.dir === 'in');
      const off21 = log21.filter((e) => e.memo === 'from card' && e.card === c.key && e.unit === 'usd')[0];
      // (what the swap's melt took, its fees with it, is no more than came off the card: none of it from this phone's own dollars)
      const out21 = log21.filter((e) => e.kind === 'swap' && e.dir === 'out')[0];
      const melted = out21 ? Math.round(Number(out21.amount) || 0) + Math.round(Number(out21.fee) || 0) : -1;
      ok(melted > 0 && melted <= q.spend, tag + 'the swap spent no more than came off the card, its fees with it', JSON.stringify([out21, q.spend]));
      if (!lapsed) ok(off21 && Number(off21.amount) === q.spend, tag + 'what came off the card is SPENDING, the fee on its pieces with it', JSON.stringify(off21 && off21.amount) + ' / ' + q.spend);
      if (lapsed) {
        /* (and where that would spend more than came off the card, which the fee on the phone's own pieces can make it, asked once more
         * for what came off and no more, CRD-H8) */
        ok(asks.length >= 1 && asks[0][2] === 400 && asks[0][3].worth === true && asks[0][3].card === c.key,
           tag + 'asked again as it was typed: $ 4.00 of bitcoin, for this card', JSON.stringify(asks));
        /* Which branch ran: asked as typed, and run where what that spends fits what came off; else asked once more for what came
         * off (CRD-H8). A quote asked for a figure, as that one is, counts no fee on the pieces (`inputFee` 0), so it spends no more
         * than came off even at this mint, and is run. */
        const a0 = answers[0];
        if (lapsed !== 'dearer' && a0.spend <= q.spend) {
          ok(asks.length === 1, tag + 'what it spends fits what came off: run as asked, not asked again', JSON.stringify(asks.map((x) => x[2])));
        } else {
          ok(a0.spend > q.spend && asks.length === 2 && asks[1][2] === q.spend && !asks[1][3].worth && !asks[1][3].get && asks[1][3].card === c.key
             && answers[1].spend <= q.spend && answers[1].total === answers[1].spend,
             tag + 'it spends more than came off: asked once more for what came off, which at this mint spends no more, and is run',
             JSON.stringify([asks.map((x) => x[2]), q.spend, answers.map((x) => [x.amount, x.total, x.spend])]));
        }
      } else {
        // (the shown quote is run while it holds; the taps can outlast it under load, and then it is asked again the same way)
        ok(asks.every((x) => x[2] === 400 && x[3].worth === true), tag + 'the quote shown is run, or one asked as it was typed', JSON.stringify(asks));
      }
      ok(legs.length > 0, tag + 'the sats arrived as a swap', String(legs.length));
      booksGood('a card’s swap ' + tag, H);
      a.setState({ screen: 'flashcard', stack: [] });
      await settle();
    }
  }

  /* ---- 18: what the keeper found trying the card screens (ADD FUNDS's PIN, SEND > FOXY CARD to a card of both, the card's SEND) ---- */
  if (want(18)) {
    const H = await funded({ units: ['sat', 'usd'] }, 50000);
    await fundUsd(H, 20000);
    const R = await funded({ units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const lifted = () => new Function('return {' + [['01-ui-basics.js', 'currencyPick(unit) {'], ['01-ui-basics.js', 'unitWord(unit) {'],
      ['01-ui-basics.js', 'unitFigure(amount, unit) {'], ['01-ui-basics.js', 'centsTyped() {']].map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')();
    const phone = (o) => {
      const a = appOn(H, { screen: 'home' }, o);
      Object.assign(a, (o && o.send) ? {} : lifted());
      if (o && o.send) Object.assign(a, { currencyPick: lifted().currencyPick, unitWord: lifted().unitWord, unitFigure: lifted().unitFigure });
      a.price = PRICE;
      a.state.btcUsd = PRICE;
      H.W.agreedRate = () => Promise.resolve(PRICE);
      a.twoUnitsOn = () => true;
      a.unitBalance = (u) => (u === 'usd' ? 20000 : 50000);
      a.satUsd = () => PRICE / 1e8;
      return a;
    };
    const both = newCard(H, undefined, {});
    both.tap();
    await H.W.cardSetUp(both, { pin: '1234', unit: 'usd', hold: 'both', price: PRICE });
    const usdOnly = newCard(H, undefined, {});
    usdOnly.tap();
    await H.W.cardSetUp(usdOnly, { pin: '1234', unit: 'usd', hold: 'usd', price: PRICE });
    const readOn = async (a, c) => {
      H.nfc = c;
      c.tap();
      a.setState({ screen: 'home', stack: [], fc: null, curCard: null });
      a._fcCard = null;
      a.goFlashcard();
      await until('the card read', () => !!a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
      await uiSettle();
    };

    // ADD FUNDS on a card of 1.21 and on asks the PIN, decided from the card just read, whatever the screen's figures say
    {
      const a = phone();
      await readOn(a, both);
      ok(a.state.fc.ownedHere === true && a.fcCardPinFirst() === true, 'the owner’s card, just read: every load wants its PIN');
      delete a.state.fc.pinFirst;
      a.fcAddPin(300);
      ok(!!pad(a) && pad(a).title === 'CARD PIN' && /^ADD /.test(pad(a).cta), 'ADD FUNDS asks the PIN, with nothing of the screen’s to say so', pad(a) && pad(a).cta);
      pad(a).back();
      const was = a._fcCard;
      // (the card on its screen is the one last read: the rule asks it, by its version; `fcPinInfo`)
      ok([['1.20', false], ['1.21', true], ['1.23', true], ['2.0', true], ['', true]].every(([ver, want]) => {
        a._fcCard = { key: both.key, info: { version: ver } };
        return a.fcCardPinFirst() === want;
      }) && (a._fcCard = null, a.fcCardPinFirst() === true), 'before 1.21 the owner’s proof loads; from 1.21, or where the card said no version, the PIN is asked');
      a._fcCard = was;
      // a load the card answers with "wants its PIN" where none was given: the PIN is asked, and what was made goes on with it
      a._fcFlowUnit = 'usd';
      both.tap();
      a.fcAddRun(250, '', true);
      await until('the PIN pad after the card asked for it', () => !!pad(a) && !(a._fcTaps > 0));
      ok(pad(a).title === 'CARD PIN' && /^PUT \$2\.50 ON CARD$/.test(pad(a).cta) && !cardUp(a), 'a load refused for want of the PIN asks the PIN, no refusal shown', pad(a).cta);
      both.tap();
      pad(a).type('1234');
      await until('the dollars to go on', () => !(a._fcTaps > 0) && !pad(a) && a.state.fc && a.state.fc.bal && a.state.fc.bal.usd === 250);
      ok(a.state.fc.bal.usd === 250 && (H.W.cardOwed() || []).length === 0, 'and they go on with it, nothing left owed and nothing made twice', JSON.stringify(a.state.fc.bal));
    }

    // SEND > FOXY CARD from home onto a card set up for both: in the currency the send was started in, or asked where it was not
    {
      const sendTo = async (c, wallet, amount, unit) => {
        const a = phone();
        a.walletNow = () => wallet;
        a.state.balUsdCents = 20000;
        await a.refreshBalance();
        a.setState({ screen: 'amount', stack: ['home', 'sendHow'], flow: 'cardSend', amount, unit });
        H.nfc = c;
        c.tap();
        a.fcAmountNext();
        await until('the sheet to end', () => !(a._fcTaps > 0) && (!!pad(a) || !!cardUp(a) || a.state.screen !== 'amount'));
        return a;
      };
      let a = await sendTo(both, 'sat', '500', 'SATS');
      ok(!!pad(a) && !cardUp(a), 'started in bitcoin, a card of both: no refusal, its PIN asked', cardUp(a) && cardUp(a).reason);
      both.tap();
      pad(a).type('1234');
      await until('the sats on the card', () => !(a._fcTaps > 0) && (a.state.screen === 'home' || (a.state.screen === 'paid' && a.state.paidSays === 'ON THE CARD')));
      if (a.state.screen === 'paid') { a.setState({ screen: 'home', stack: [] }); if (a.paidDismissed) a.paidDismissed(); }
      both.tap();
      let look = await H.W.cardLook(both, { mine: true, price: PRICE });
      ok(look.units.sat.balance === 500 && look.units.usd.balance === 250, 'and the sats go on beside its dollars', JSON.stringify([look.units.sat.balance, look.units.usd.balance]));
      a = await sendTo(both, 'usd', '1.00', 'USD');
      both.tap();
      pad(a).type('1234');
      await until('the dollars on the card', () => !(a._fcTaps > 0) && (a.state.screen === 'home' || (a.state.screen === 'paid' && a.state.paidSays === 'ON THE CARD')));
      if (a.state.screen === 'paid') { a.setState({ screen: 'home', stack: [] }); if (a.paidDismissed) a.paidDismissed(); }
      both.tap();
      look = await H.W.cardLook(both, { mine: true, price: PRICE });
      ok(look.units.usd.balance === 350 && look.units.sat.balance === 500, 'started in dollars, the dollars go on', JSON.stringify([look.units.sat.balance, look.units.usd.balance]));
      // not started in either, both of this phone's balances could pay: the card is read, and the CURRENCY screen asks which
      a = await sendTo(both, '', '1.00', 'USD');
      ok(a.state.screen === 'currency' && a.state.curCard && a.state.curCard.question === 'SEND WHICH TO THE CARD?' && !pad(a) && !cardUp(a),
         'not started in a currency: the card read, the CURRENCY screen asks which, nothing made yet', a.state.screen);
      a.currencyPick('sat');
      // (the PIN, then the tap: the keeper, 2026-12-02, option B)
      await until('the PIN pad', () => !!pad(a));
      ok(a.state.screen === 'amount' && !!pad(a) && /1,000/.test(pad(a).sub), 'bitcoin chosen: its PIN, for the sats the dollars typed come to', pad(a) && pad(a).sub);
      both.tap();
      pad(a).type('1234');
      await until('the sats on the card', () => !(a._fcTaps > 0) && (a.state.screen === 'home' || (a.state.screen === 'paid' && a.state.paidSays === 'ON THE CARD')));
      if (a.state.screen === 'paid') { a.setState({ screen: 'home', stack: [] }); if (a.paidDismissed) a.paidDismissed(); }
      both.tap();
      look = await H.W.cardLook(both, { mine: true, price: PRICE });
      ok(look.units.sat.balance === 1500 && look.units.usd.balance === 350, 'and they go on', JSON.stringify([look.units.sat.balance, look.units.usd.balance]));
      /* a card its owner set up for dollars alone: the guard stays. The PIN comes first (the keeper, 2026-12-02, option B, in place of
       * 2026-11-24's card first); the card is refused in the tap before the PIN is sent to it (`fcSendPinOk`, `fcSendGuard`) */
      a = await sendTo(usdOnly, 'sat', '500', 'SATS');
      const triesUsd = usdOnly.state.tries;
      usdOnly.sent.length = 0;
      if (pad(a)) { usdOnly.tap(); pad(a).type('1234'); }
      await until('the dollars-only card to refuse', () => !(a._fcTaps > 0) && !!cardUp(a));
      ok(!!cardUp(a) && /holds dollars, so it is loaded from your dollars/.test(cardUp(a).reason) && !pad(a)
         && !usdOnly.sent.some((x) => /^b040/i.test(x)) && usdOnly.state.tries === triesUsd,
         'a card set up for dollars alone still refuses bitcoin, nothing made, and the PIN typed first is not sent to it', cardUp(a) && cardUp(a).reason);
      /* Not started in a currency, and both of this phone's balances could pay $1.00: the currency is asked after the amount (the
       * owner's rule, 2026-10-23), before any card is read; dollars picked, the dollars-only card takes them. */
      a = await sendTo(usdOnly, '', '1.00', 'USD');
      ok(a.state.screen === 'currency' && !!a.state.curCard && a.state.curCard.question === 'SEND WHICH TO THE CARD?' && !pad(a),
         'not started in a currency, both balances covering it: SEND WHICH TO THE CARD? after the amount, before any card', a.state.screen + ' ' + JSON.stringify(a.state.curCard && a.state.curCard.question));
      a.currencyPick('usd');
      await until('the PIN pad for the dollars', () => !!pad(a));
      ok(!!pad(a) && /\$1\.00/.test(pad(a).sub), 'dollars picked: the PIN for $1.00, the card then takes its dollars', pad(a) && pad(a).sub);
      pad(a).back();
      await settle();
      // only one balance could pay: nothing asked, that one goes
      a = await sendTo(usdOnly, '', '150.00', 'USD');
      ok(a.state.screen !== 'currency' && !!pad(a) && /\$150\.00/.test(pad(a).sub), 'an amount only the dollars cover: no question, the dollars go', a.state.screen + ' ' + (pad(a) && pad(a).sub));
      pad(a).back();
      await settle();
    }

    // SEND on the card's screen: the way to pay first, and which currency only on the confirmation, only where both could pay
    {
      const a = phone({ send: true });
      await readOn(a, both);
      ok(a.state.fc.bal.usd > 0 && a.state.fc.bal.sat > 0, 'a card that holds both');
      a.fcOutOpen();
      ok(a.state.screen === 'sendHow' && a.state.sendFrom === 'card' && !a.state.curCard && !a._fcFlowUnit, 'SEND opens the ways to pay, no currency asked first', a.state.screen);
      // a bill pasted on SEND MONEY in card mode, as tests/flashcard-send.js pastes one
      const bill = async (sats) => {
        a.acceptTarget('lnbc' + (sats * 10) + 'n1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq');
        ok(a.state.screen === 'sendConfirm', 'the bill of ' + sats + ' sats on the confirmation', a.state.screen);
      };
      await bill(500);
      ok(a.fcOutUnitAsk() === true && a.state.screen === 'currency' && a.state.curCard && a.state.curCard.question === 'PAY FROM WHICH?',
         'a bill both could pay: PAY FROM WHICH? on the confirmation, once the bill is known', a.state.screen);
      a.currencyPick('usd');
      ok(a.state.screen === 'sendConfirm' && a._fcFlowUnit === 'usd' && a.fcUnit() === 'usd' && a.fcOutUnitAsk() === false, 'dollars chosen: back on the confirmation, paid in dollars');
      a.back();
      await bill(2000);
      ok(a.fcOutUnitAsk() === false && a.state.screen === 'sendConfirm' && a._fcFlowUnit === 'usd', 'a bill only the dollars cover: no question, the dollars', String(a._fcFlowUnit));
      a.back();
      // backed out of the question: back past the confirmation
      await bill(300);
      ok(a.fcOutUnitAsk() === true && a.state.screen === 'currency', 'asked again for another bill', a.state.screen);
      a.back();
      ok(a.state.screen === 'sendConfirm', 'backed out of PAY FROM WHICH?', a.state.screen);
      a.fcOutUnitAsk();
      ok(a.state.screen === 'sendHow', 'and the confirmation goes too: back to the ways to pay', a.state.screen);
      // WITHDRAW, the way to pay that is the card's own: its own question, asked once
      a.fcOutWithdraw();
      ok(a.state.screen === 'currency' && a.state.curCard && a.state.curCard.question === 'WITHDRAW WHICH?', 'WITHDRAW asks its own question, the only one', a.state.curCard && a.state.curCard.question);
    }
    await settle();
  }

  /* ---- 19: ADD FUNDS from the card's screen, as the owner pressed it: the PIN before the card is asked for, then one tap ---- */
  if (want(19)) {
    const H = await funded({ units: ['sat', 'usd'] }, 50000);
    await fundUsd(H, 20000);
    const lifted = new Function('return {' + [['01-ui-basics.js', 'currencyPick(unit) {'], ['01-ui-basics.js', 'unitWord(unit) {'],
      ['01-ui-basics.js', 'unitFigure(amount, unit) {'], ['01-ui-basics.js', 'centsTyped() {']].map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')();
    const both = newCard(H, undefined, {});
    both.tap();
    await H.W.cardSetUp(both, { pin: '1234', unit: 'usd', hold: 'both', price: PRICE });
    const a = appOn(H, { screen: 'home' });
    Object.assign(a, lifted);
    a.price = PRICE;
    a.twoUnitsOn = () => true;
    a.unitBalance = (u) => (u === 'usd' ? 20000 : 50000);
    a.satUsd = () => PRICE / 1e8;
    a.state.balUsdCents = 20000;
    await a.refreshBalance();
    H.nfc = both;
    both.tap();
    a.goFlashcard();
    await until('the card read', () => !!a.state.fc && a.state.fc.key === both.key && !(a._fcTaps > 0));
    await uiSettle();
    ok(a.state.fc.ownedHere === true && a.state.fc.v123 === true, 'the owner’s card of both, read on its screen');
    // what is asked, in order: each card sheet and each PIN pad
    const asked = [];
    const tap = a.fcTap.bind(a), askPin = a.fcAskPin.bind(a);
    a.fcTap = (...x) => { asked.push('tap'); return tap(...x); };
    a.fcAskPin = (...x) => { asked.push('pin'); return askPin(...x); };
    a.fcAdd();
    ok(a.state.screen === 'amount' && a.state.flow === 'cardAdd', 'DEPOSIT asks the amount first', a.state.screen);
    a.state.amount = '10.00';
    a.state.unit = 'USD';
    both.tap();
    a.fcAmountNext();
    // which pays, where both of this phone's balances cover it: dollars
    if (a.state.screen === 'currency') a.currencyPick('usd');
    await uiSettle();
    ok(asked[0] === 'pin' && !!pad(a) && /^ADD \$10\.00 TO CARD$/.test(pad(a).cta), 'NEXT: the PIN pad first, before the card is asked for', asked.join(' ') + ' | ' + (pad(a) && pad(a).cta));
    if (pad(a)) pad(a).type('1234');
    await until('the dollars on the card', () => !(a._fcTaps > 0) && !pad(a) && a.state.fc && a.state.fc.bal && a.state.fc.bal.usd === 1000);
    ok(asked.join(' ') === 'pin tap', 'and one tap writes it: no second tap, no PIN after it', asked.join(' '));
    ok(a.state.fc.bal.usd === 1000 && (H.W.cardOwed() || []).length === 0, 'the $10.00 is on the card, nothing left owed', JSON.stringify(a.state.fc.bal));
    /* The short read after the write asks the card nothing about its owner; the screen keeps what the card said before. On the
     * phone it forgot: SWAP and CHANGE LIMIT then said NOT THIS PHONE'S CARD to the phone that had set the card up. */
    ok(a.state.fc.ownedHere === true, 'and the card is still known as this phone’s own after the write (SWAP and CHANGE LIMIT stay open)', String(a.state.fc.ownedHere));
    /* The owner's own finding: ADD FUNDS's dollars made and left waiting for the card (CLOSE while they were being made, or a tap that
     * did not take), then "Press here, then tap it" on the card's screen. The card of 1.21 and on takes no load on its owner's proof
     * alone: its PIN is asked first, then one tap, and not a tap refused for want of it and a second one after the pad. */
    const waiting = async (cents, press) => {
      // the card's screen as the owner had it: CARD on home, the card read and known as this phone's own
      both.tap();
      a.setState({ screen: 'home', stack: [], fc: null });
      a.goFlashcard();
      await until('the card read again', () => !!a.state.fc && a.state.fc.key === both.key && !(a._fcTaps > 0));
      await uiSettle();
      await H.W.cardPrepare(a._fcCard, cents, { unit: 'usd' });
      ok((H.W.cardOwed() || []).length > 0, 'money waiting for the card: ' + press);
      asked.length = 0;
      ok(a.state.screen === 'flashcard' && a.state.fc.ownedHere === true, press + ': on the card’s screen, the card known as this phone’s');
      both.tap();
      if (press === 'the row in its history') {
        const note = a.fcHistNotes(a.state.fc).filter((n) => n.kind === 'owed')[0];
        ok(!!note && /waiting to go onto this card/.test(note.name), 'the card’s HISTORY says it is waiting', note && note.name);
        if (note) note.open();
      } else a.fcOutWrite();
      await uiSettle();
      ok(asked[0] === 'pin' && !!pad(a) && !(a._fcTaps > 0), press + ': the PIN pad first, no card asked for yet', asked.join(' '));
      if (pad(a)) pad(a).type('1234');
      await until('the waiting dollars on the card', () => !(a._fcTaps > 0) && !pad(a) && (H.W.cardOwed() || []).length === 0);
      await uiSettle();
      ok(asked.join(' ') === 'pin tap', press + ': and one tap puts it on', asked.join(' '));
    };
    await waiting(250, 'the row in its history');
    await waiting(150, 'TAP CARD on NOT PAID');
    ok(a.state.fc.bal.usd === 1400 && a.state.fc.ownedHere === true, 'all of it on the card, the card still this phone’s own', JSON.stringify(a.state.fc.bal) + ' ' + a.state.fc.ownedHere);
    await settle();
  }

  /* ---- 20: what the review found: a swap from the card left pending, and what a payment from the card keeps for its confirmation ---- */
  if (want(20)) {
    const H = await funded({ units: ['sat', 'usd'] }, 5000);
    const KEY = '02' + 'cd'.repeat(32);
    /* A swap from the card whose second half the mint has not answered (`fcSwapPending`): back on the card's screen, its figure less
     * what came off it, the swap's card over it saying the bitcoin goes to this phone; nothing of the swap is kept for the card. */
    {
      const a = appOn(H, { screen: 'swapDone', stack: ['flashcard'] });
      Object.assign(a, new Function('return {' + [['26i-swap.js', 'swapPendingCard(r, o) {'], ['01-ui-basics.js', 'unitFigure(amount, unit) {']]
        .map(([f, sig]) => liftFrom(f, sig)).join(',\n') + '}')());
      a.state.fc = { key: KEY, unit: 'usd', balance: 1000, bal: { usd: 1000, sat: 0 } };
      a._swapCard = { key: KEY, bal: { usd: 1000, sat: 0 } };
      a.fcSwapPending({ from: { unit: 'usd', amount: 400 }, to: { unit: 'sat', amount: 4900 } }, 410, 'usd');
      ok(a.state.screen === 'flashcard' && a.state.stack.length === 0 && a._swapCard === null && a.state.fc.bal.usd === 590 && a.state.fc.balance === 590 && a.state.fc.bal.sat === 0,
         'a pending swap from the card: back on the card’s screen, less what came off it, and nothing of the swap kept for the card', JSON.stringify([a.state.screen, a.state.fc.bal, a._swapCard]));
      ok(!!cardUp(a) && cardUp(a).title === 'SWAP STILL GOING THROUGH' && /The bitcoin it brings goes to this phone; ADD FUNDS puts it on the card\./.test(cardUp(a).reason),
         'and it says the bitcoin the swap brings goes to this phone, for ADD FUNDS to put on the card', cardUp(a) && cardUp(a).reason);
      const b = appOn(H, { screen: 'swapDone', stack: ['flashcard'] });
      Object.assign(b, { swapPendingCard: () => {} });
      b.state.fc = { key: KEY, unit: 'usd', balance: 1000, bal: { usd: 1000, sat: 0 } };
      b._swapCard = { key: '02' + 'ef'.repeat(32), bal: { usd: 1000, sat: 0 } };
      b.fcSwapPending({ from: { unit: 'usd', amount: 400 } }, 410, 'usd');
      ok(b.state.fc.bal.usd === 1000 && b.state.fc.balance === 1000, 'another card on the screen by then: its figure is left as it is', JSON.stringify(b.state.fc.bal));
    }
    /* The card a swap's second tap wrote (`_fcSwapWrote`, `fcSwapOn`) is for that swap's SWAPPED to close onto: a SWAPPED that closes
     * onto home lets it go, so a later swap's close never shows an earlier card. */
    {
      const a = appOn(H, { screen: 'swapDone', stack: ['home'] });
      const shown = [];
      Object.assign(a, new Function('return {' + liftFrom('26i-swap.js', 'swapDoneClose() {') + '}')());
      a.fcShow = (c) => shown.push(c && c.key);
      a.settleAnimate = () => {};
      a._fcSwapWrote = { key: KEY };
      a.swapDoneClose();
      ok(a.state.screen === 'home' && a._fcSwapWrote === null && shown.length === 0, 'SWAPPED closing onto home lets the card it kept go', JSON.stringify([a.state.screen, a._fcSwapWrote, shown]));
      a.setState({ screen: 'swapDone', stack: ['flashcard'] });
      a.swapDoneClose();
      ok(a.state.screen === 'flashcard' && shown.length === 0, 'and a later SWAPPED onto the card’s screen shows no earlier card', JSON.stringify(shown));
      a._fcSwapWrote = { key: KEY };
      a.setState({ screen: 'swapDone', stack: ['flashcard'] });
      a.swapDoneClose();
      ok(shown.join() === KEY && a._fcSwapWrote === null, 'its own swap’s card it shows, once', JSON.stringify(shown));
    }
    /* What came off the card for a payment from its screen (`_fcPaidOff`, kept by `fcOutPay`) is for that payment's confirmation to
     * step the card's figure by (`dismissPaid`). A payment not made leaves none behind: the next, a payment on chain that keeps none,
     * stepped the card's figure by the old one. */
    {
      const a = appOn(H, { screen: 'confirm', stack: ['flashcard'] });
      const sent = [];
      a.startSendNow = (to, o) => sent.push(o);
      a.fcW = () => ({ cardOutBack: () => Promise.resolve(null), cardOutDone: () => {}, reason: (e) => (e && e.message) || '' });
      const send = { key: KEY, unit: 'sat', to: 'lnbc1x' };
      a.fcOutPay({ hash: 'h-1', held: 'hold-1' }, send, 300);
      ok(a._fcPaidOff && a._fcPaidOff.key === KEY && a._fcPaidOff.off === 300 && a._fcPaidOff.unit === 'sat', 'a payment from the card keeps what came off it, for its confirmation', JSON.stringify(a._fcPaidOff));
      a.fcOutBack(sent[0], new Error('No route.'));
      ok(a._fcPaidOff === null, 'not made, back to the card: none kept', JSON.stringify(a._fcPaidOff));
      await uiSettle();
      a.fcOutPay({ hash: 'h-2', held: 'hold-2' }, send, 200);
      a.fcOutSettled(sent[1], false);
      ok(a._fcPaidOff === null, 'not made (pending, or stopped): none kept', JSON.stringify(a._fcPaidOff));
      a.fcOutPay({ hash: 'h-3', held: 'hold-3' }, send, 150);
      a.fcOutSettled(sent[2], true);
      ok(a._fcPaidOff && a._fcPaidOff.off === 150, 'made: kept, for the confirmation raised after it', JSON.stringify(a._fcPaidOff));
      const paidSrc = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '24-render-receive-and-send.js'), 'utf8');
      ok(/const off = this\._fcPaidOff;\s*this\._fcPaidOff = null;[\s\S]{0,400}?balance: fc\.unit === off\.unit \? Math\.max\(0, \(Number\(fc\.balance\) \|\| 0\) - off\.off\)/.test(paidSrc),
         'and the confirmation takes it once, stepping the card’s figure by it');
    }
  }

  /* ---- 22: the review of b30/setup-currency (M1, L1, L2) ---------------------------------------------------------------- */
  if (want(22)) {
    const H = await funded({ units: ['sat', 'usd'] }, 50000);
    await fundUsd(H, 20000);
    // a stranger's phone at the same mint, with sats to send
    const R = await funded({ units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 5000);
    await fundUsd(R, 1000);
    // an older holder's card: dollars, a no-PIN limit and no rate (Build 29 wrote these where dollars were sent with no price)
    const oldHolderCard = async () => {
      const c = newCard(H, undefined, {});
      H.nfc = c; c.tap();
      await H.W.cardSetUpFor(c, { pin: '1234', anyCard: true, unit: 'usd', noPin: 500, tapLimit: 0, tapUsd: 0, noPinUsd: 0, price: 0 });
      return c;
    };
    // A3/A4 (the reviewer's): sats sent by a stranger to it are refused before anything is made, in words that are true
    {
      const c = await oldHolderCard();
      ok(c.state.rate === 0 && c.state.noPinLimit === 500 && !c.state.owner && c.state.record.unit === 1, 'an older holder’s dollar card: a limit, no rate, no owner',
         JSON.stringify([c.state.rate, c.state.noPinLimit, !!c.state.owner]));
      R.nfc = c;
      const b0 = R.W.balanceOf('sat');
      let err = null;
      try { c.tap(); await R.W.cardAdd(c, { amount: 800, unit: 'sat', pin: '1234', price: PRICE }); } catch (e) { err = e; }
      await settle();
      const owed = (R.W.cardOwed() || []).filter((r) => r.card === c.key);
      ok(err && err.card === 'no-rate-holder' && /no Bitcoin price, so it can\u2019t take bitcoin\. Nothing was taken\. Send dollars instead, or RESET the card/.test(err.message)
         && R.W.balanceOf('sat') === b0 && owed.length === 0,
         'A4: sats to it are refused before anything is made: nothing leaves the sender, nothing owed, and the words say send dollars or RESET',
         JSON.stringify([err && err.card, err && err.message, b0 - R.W.balanceOf('sat'), owed.length]));
      // A3: the same from the phone that set it up, through the wallet's own steps
      const b1 = H.W.balanceOf('sat');
      let err3 = null;
      try {
        H.nfc = c; c.tap();
        await H.W.cardAdd(c, { amount: 800, unit: 'sat', pin: '1234', price: PRICE });
      } catch (e) { err3 = e; }
      await settle();
      ok(err3 && err3.card === 'no-rate-holder' && H.W.balanceOf('sat') === b1 && (H.W.cardOwed() || []).filter((r) => r.card === c.key).length === 0,
         'A3: and from the phone that set it up: refused, nothing made', JSON.stringify([err3 && err3.card, b1 - H.W.balanceOf('sat')]));
      // dollars still go on it
      let errU = null, inU = null;
      try { R.nfc = c; c.tap(); inU = await R.W.cardAdd(c, { amount: 100, unit: 'usd', pin: '1234', price: PRICE }); } catch (e) { errU = e; }
      ok(!errU && inU && inU.amount === 100, 'and dollars still go on it', JSON.stringify(errU && errU.message));
      // the screen says it as the card's own refusal, with nothing taken
      const a = appOn(R, { screen: 'home' });
      a.fcFailed(err);
      const up = cardUp(a);
      ok(!!up && up.title === 'NO BITCOIN ON THIS CARD' && /Send dollars instead/.test(up.reason || '') && !/owner/i.test((up.title || '') + (up.reason || '')),
         'the screen: NO BITCOIN ON THIS CARD, with no word of an owner it does not have', JSON.stringify(up && [up.title, up.reason]));
    }
    // a holder's dollar card that has its rate (set up today, with a price) takes sats from a stranger: its rate is asked and found
    {
      const c = newCard(H, undefined, {});
      H.nfc = c; c.tap();
      await H.W.cardSetUpFor(c, { pin: '1234', anyCard: true, unit: 'usd', noPin: 500, tapLimit: 0, tapUsd: 0, noPinUsd: 0, price: PRICE });
      R.nfc = c;
      let err = null, got = null;
      try { c.tap(); got = await R.W.cardAdd(c, { amount: 800, unit: 'sat', pin: '1234', price: PRICE }); } catch (e) { err = e; }
      ok(!err && got && got.sats === 800, 'a holder’s dollar card with its rate takes the stranger’s sats', JSON.stringify(err && [err.card, err.message]));
    }
    // sats made for an older card before this was asked (owed to it): its refusal at the write says they are locked to it, not that an owner will help
    {
      const c = await oldHolderCard();
      R.nfc = c; c.tap();
      const look = await R.W.cardLook(c, { short: true });
      await R.W.cardKeysAsk(c, look, '1234', { only: look.key });
      // (made as Build 29 made them, the phone taking the card to have a rate: the card's own refusal at the write is what is said)
      look.info.rateSaid = true;
      look.info.rate = 1000;
      await R.W.cardPrepare(look, 800, { unit: 'sat' });
      let err = null;
      try { c.tap(); await R.W.cardWrite(c, { pin: '1234', only: c.key }); } catch (e) { err = e; }
      ok(err && err.card === 'no-rate-holder' && /locked to this card: they can\u2019t go on it, and they can\u2019t come back/.test(err.message) && !/owner/.test(err.message),
         'owed sats from before: the card’s refusal says they are locked to it, in true words', JSON.stringify(err && [err.card, err.message]));
    }
    // rv23 (second review, M1): keys asked with no unit, the rate never asked: sats for it are still not made (`cardSatsBlocked`, fail closed)
    {
      const c = await oldHolderCard();
      R.nfc = c; c.tap();
      const look = await R.W.cardLook(c, { short: true });
      await R.W.cardKeysAsk(c, look, '1234', { only: look.key });
      const b0 = R.W.balanceOf('sat');
      let err = null;
      try { await R.W.cardPrepare(look, 800, { unit: 'sat' }); } catch (e) { err = e; }
      const owed = (R.W.cardOwed() || []).filter((r) => r.card === c.key);
      ok(!!err && err.card === 'rate-unknown' && owed.length === 0 && R.W.balanceOf('sat') === b0,
         'rv23: its rate not asked, sats are not made for it: nothing owed, nothing taken', JSON.stringify([err && err.card, owed.length, b0 - R.W.balanceOf('sat')]));
    }
    /* rv24 (second review, H1): SEND of dollars, typed in dollars, from a stranger's phone to a holder's dollar card: not refused as bitcoin
     * (an older card with no rate takes dollars), and no held read of its rate in the PIN tap (no history asked: no 18 in its commands) */
    for (const price of [0, PRICE]) {
      const c = newCard(H, undefined, {});
      H.nfc = c; c.tap();
      await H.W.cardSetUpFor(c, { pin: '1234', anyCard: true, unit: 'usd', noPin: 500, tapLimit: 0, tapUsd: 0, noPinUsd: 0, price });
      const a = appOn(R, { screen: 'home' });
      a.price = PRICE;
      a.state.btcUsd = PRICE;
      H.W.agreedRate = () => Promise.resolve(PRICE);
      a.twoUnitsOn = () => true;
      a.walletNow = () => 'usd';
      a.state.balUsdCents = 1000;
      await a.refreshBalance();
      a.setState({ screen: 'amount', stack: ['home', 'sendHow'], flow: 'cardSend', amount: '1.00', unit: 'USD' });
      R.nfc = c; c.tap();
      a.fcAmountNext();
      await until('the first sheet to end', () => !(a._fcTaps > 0) && (!!pad(a) || !!cardUp(a) || a.state.screen !== 'amount'), 20000);
      const sent0 = c.sent.length;
      if (pad(a)) {
        c.tap();
        pad(a).type('1234');
        await until('the send to end', () => !(a._fcTaps > 0) && (a.state.screen === 'home' || a.state.screen === 'paid' || !!cardUp(a)), 20000);
      }
      await uiSettle();
      const ins = c.sent.slice(sent0).map((x) => String(x).slice(2, 4));
      const up = cardUp(a);
      c.tap();
      const after = await R.W.cardLook(c, { short: true });
      ok((!up || up.title !== 'NO BITCOIN ON THIS CARD') && after.units && after.units.usd.balance === 100 && ins.indexOf('18') < 0,
         'rv24 (' + (price ? 'with its rate' : 'an older card, no rate') + '): $1.00 sent in dollars goes on, and no history is held for in the PIN tap',
         JSON.stringify([up && up.title, after.units && after.units.usd.balance, ins.join(',')]));
    }
    // L1: at a mint of dollars alone, a card of 1.23 is set up in dollars, not as one of both
    {
      const a = appOn(H, { screen: 'home' });
      a.price = PRICE;
      a.state.btcUsd = PRICE;
      H.W.agreedRate = () => Promise.resolve(PRICE);
      const W = H.W;
      const units = W.mintUnits;
      W.mintUnits = () => ['usd'];
      const c = newCard(H, undefined, {});
      H.nfc = c; c.tap();
      a.goFlashcard();
      await until('the new card to be read', () => !!a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
      a.fcSetUp();
      pad(a).type('1234'); pad(a).type('1234');
      const su = a._fcSu && a._fcSu.unit;
      a.fcSuSkip();
      c.tap();
      a.fcSuSkip();
      await until('the card to be set up', () => !!c.state.owner && !(a._fcTaps > 0), 20000);
      W.mintUnits = units;
      ok(su === 'usd' && c.state.record.unit === 1 && (W.cardsKnown()[c.key] || {}).hold !== 'both',
         'L1: at a mint of dollars alone, a dollar card, not one of both', JSON.stringify([su, c.state.record.unit, (W.cardsKnown()[c.key] || {}).hold]));
    }
    // L2: the mint's currencies not known yet: the set-up does not begin, and says why
    {
      const a = appOn(H, { screen: 'home' });
      a.price = PRICE;
      a.state.btcUsd = PRICE;
      H.W.agreedRate = () => Promise.resolve(PRICE);
      const W = H.W;
      const units = W.mintUnits;
      const c = newCard(H, undefined, {});
      H.nfc = c; c.tap();
      a.goFlashcard();
      await until('the new card to be read', () => !!a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
      W.mintUnits = () => [];
      a.toasts.length = 0;
      a.fcSetUp();
      W.mintUnits = units;
      ok(!pad(a) && !a._fcSu && a.toasts[0] === 'Foxy doesn\u2019t know yet which currencies this mint issues. Connect, then set the card up again.',
         'L2: with the mint’s currencies not known, no set-up begins, and the words say why', JSON.stringify(a.toasts));
    }
  }

  /* ---- 23: LIMITS in the card's own unit ---------------------------------------------------------------------------------
   * A card keeps every limit in its record's unit (cents on a dollar card), whatever it holds. LIMITS, as a person sets it on the card's
   * screen: a dollar card that holds bitcoin, $10 typed, is 1,000 cents in the yes the phone is asked and on the card; the same with both
   * currencies and with dollars alone; a bitcoin card $10 at the price in sats, whether it holds bitcoin or dollars alone. A figure in
   * the other unit is refused before anything is written. A dollar card whose limits an earlier Foxy wrote is shown CHECK YOUR LIMITS
   * once, at its owner's next read (`fcLimitsCheckMaybe`, `cardLimitsCheckedNote`, `cardLimitsCheckedAll`). */
  if (want(23)) {
    const ownerOn = async (H, card) => {
      H.nfc = card;
      const holder = appOn(H, { screen: 'flashcard', stack: ['home'] });
      holder.price = PRICE;
      card.tap();
      holder.fcRead();
      await until('the owner’s read', () => !!holder.state.fc && holder.state.fc.key === card.key && !(holder._fcTaps > 0));
      await uiSettle();
      return holder;
    };
    const lastYes = (H) => (H.phone.cardApprovals || []).filter((m) => m.label === 'set-limit' && m.figures).slice(-1)[0] || {};
    // NO PIN MAXIMUM from LIMITS: CONTINUE, NO LIMIT on NO PIN AMOUNT, the dollars typed on the keypad, NEXT, CONFIRM
    const setNoPin = async (holder, card, dollars) => {
      holder.toasts.length = 0;
      holder.fcLimitsGo('nopin');
      if (cardUp(holder)) cardUp(holder).press('CONTINUE');
      holder.fcLimitTxNext(0, 0);
      holder.state.amount = dollars; holder.state.unit = 'USD';
      holder.fcAmountNext();
      const shown = holder.state.screen === 'fcLimitConfirm' ? holder.fcLimitSpec().amount : '';
      card.tap();
      holder.fcLimitConfirmed();
      await until('the no PIN maximum to be set', () => holder.toasts.some((t) => /No PIN maximum set/.test(t)) && !(holder._fcTaps > 0));
      await uiSettle();
      return shown;
    };
    // PER SECOND LIMIT from LIMITS: the rate's chip, NEXT, CONFIRM
    const setPerSecond = async (holder, card, r) => {
      holder.toasts.length = 0;
      holder.fcLimitsGo('tap');
      if (cardUp(holder)) cardUp(holder).press('CONTINUE');
      const s = speed(holder);
      if (!s) return false;
      s.pick(r).next();
      card.tap();
      holder.fcLimitConfirmed();
      await until('the per second limit to be set', () => holder.toasts.some((t) => /limit set/.test(t)) && !(holder._fcTaps > 0));
      await uiSettle();
      return true;
    };

    // a dollar card that holds bitcoin
    {
      const { H, R, card } = await world({ unit: 'usd', session: true });
      await add(H, card, 20000, 'sat');
      const holder = await ownerOn(H, card);
      ok(holder.fcLimitUnit() === 'usd', '1C: LIMITS on a dollar card that holds bitcoin is in its own unit, dollars', holder.fcLimitUnit());
      const shown = await setNoPin(holder, card, '10.00');
      const yes = lastYes(H);
      ok(card.state.noPinLimit === 1000 && yes.unit === 'usd' && yes.numbers && yes.numbers.noPin === 1000 && String(shown).replace(/\s/g, '') === '$10.00',
         '1C: NO PIN MAXIMUM $10 on a dollar card that holds bitcoin: 1,000 cents shown, asked and written',
         JSON.stringify({ shown, card: card.state.noPinLimit, yes: [yes.unit, yes.numbers] }));
      R.W._rate = PRICE; R.W._rateAt = Date.now();
      const p = await pay(R, card, { sats: 12000, pin: '' });
      ok(p.refused === 'pin-needed', '1C: and a $12 payment in sats with no PIN asks for the PIN', JSON.stringify(p.refused || p.amount));
      const paced = await setPerSecond(holder, card, 5);
      const yes2 = lastYes(H);
      ok(paced && card.state.tapLimit === 500 && yes2.unit === 'usd' && yes2.numbers && yes2.numbers.tap === 500,
         '1C: PER SECOND LIMIT $5 on it: 500 cents asked and written', JSON.stringify({ paced, card: card.state.tapLimit, yes: [yes2.unit, yes2.numbers] }));
      await settle();
    }
    // a dollar card that holds both, and one that holds dollars alone
    for (const both of [true, false]) {
      const { H, card } = await world({ unit: 'usd', session: true });
      if (both) await add(H, card, 3000, 'sat');
      await add(H, card, 500, 'usd');
      const holder = await ownerOn(H, card);
      await setNoPin(holder, card, '10.00');
      ok(card.state.noPinLimit === 1000 && lastYes(H).numbers && lastYes(H).numbers.noPin === 1000,
         '1C: NO PIN MAXIMUM $10 on a dollar card that holds ' + (both ? 'both currencies' : 'dollars alone') + ': 1,000 cents', String(card.state.noPinLimit));
      await settle();
    }
    // a bitcoin card that holds bitcoin, and one that holds dollars alone: $10 is 10,000 sats at the price, its own unit
    for (const held of ['sat', 'usd']) {
      const { H, card } = await world({ unit: 'sat', session: true });
      await add(H, card, held === 'sat' ? 3000 : 500, held);
      const holder = await ownerOn(H, card);
      ok(holder.fcLimitUnit() === 'sat', '1C: LIMITS on a bitcoin card that holds ' + (held === 'sat' ? 'bitcoin' : 'dollars alone') + ' is in sats, its own unit', holder.fcLimitUnit());
      await setNoPin(holder, card, '10.00');
      const yes = lastYes(H);
      ok(card.state.noPinLimit === 10000 && yes.unit === 'sat' && yes.numbers && yes.numbers.noPin === 10000,
         '1C: NO PIN MAXIMUM $10 on that bitcoin card: 10,000 sats asked and written', JSON.stringify({ card: card.state.noPinLimit, yes: [yes.unit, yes.numbers] }));
      await settle();
    }
    // the second lock: a figure in another unit than the card's is refused, by the yes's number and by the write
    {
      const { H, card } = await world({ unit: 'usd' });
      await add(H, card, 3000, 'sat');
      ok((await why(Promise.resolve().then(() => H.W.cardLimitFigure({ cardUnit: 'usd', sats: 15625, unit: 'sat', price: 64000 })))) === 'bad-limit'
         && (await why(Promise.resolve().then(() => H.W.cardLimitFigure({ cardUnit: 'sat', sats: 1000, unit: 'usd' })))) === 'bad-limit',
         '1C: the yes’s number is refused in another unit than the card’s');
      // non-integer / coerced values (null, '', boolean, float, string) refused by both cardLimitFigure and cardSetLimit
      for (const bad of [null, '', false, true, 10.5, '1000']) {
        ok((await why(Promise.resolve().then(() => H.W.cardLimitFigure({ cardUnit: 'usd', sats: bad, unit: 'usd' })))) === 'bad-limit'
           && (await why(H.W.cardSetLimit(card, { sats: bad, noPin: true, unit: 'usd' }))) === 'bad-limit',
           '1C: non-integer/coerced limit refused (' + JSON.stringify(bad) + ')');
      }
      card.tap();
      const was = card.state.noPinLimit;
      const r = await why(H.W.cardSetLimit(card, { sats: 15625, noPin: true, unit: 'sat', price: PRICE }));
      ok(r === 'bad-limit' && card.state.noPinLimit === was,
         '1C: and the write of a limit in sats to a dollar card is refused, nothing written', JSON.stringify([r, card.state.noPinLimit, was]));
      card.tap();
      const r2 = await H.W.cardSetLimit(card, { sats: 1000, noPin: true, unit: 'usd', price: PRICE }).then(() => 'written', (e) => e.card);
      ok(r2 === 'written' && card.state.noPinLimit === 1000, '1C: in its own unit it is written', JSON.stringify([r2, card.state.noPinLimit]));
      await settle();
    }

    // CHECK YOUR LIMITS: once, at the owner's next read, for a dollar card whose limits this phone did not write in this build
    {
      const unmark = (H, key) => {
        const all = JSON.parse(H.storage.getItem('foxy.flashcard.limitsChecked') || '{}');
        delete all[key];
        H.storage.setItem('foxy.flashcard.limitsChecked', JSON.stringify(all));
      };
      const title = (holder) => (cardUp(holder) && cardUp(holder).title) || '';
      const { H, card } = await world({ unit: 'usd', session: true });
      await add(H, card, 3000, 'sat');
      let holder = await ownerOn(H, card);
      ok(title(holder) !== 'CHECK YOUR LIMITS', '1C: a dollar card set up in this build: nothing to check', title(holder));
      // as a card whose limits were written before (not in limitsChecked)
      unmark(H, card.key);
      // fcRead with an `after` callback (fcLiveFirst): must NOT pop CHECK YOUR LIMITS or mark it
      {
        H.nfc = card;
        const hAfter = appOn(H, { screen: 'flashcard', stack: ['home'] });
        hAfter.price = PRICE;
        let ran = false;
        card.tap();
        hAfter.fcRead(false, null, () => { ran = true; });
        await until('fcRead with after', () => ran && !(hAfter._fcTaps > 0));
        await uiSettle();
        ok(title(hAfter) !== 'CHECK YOUR LIMITS', '1C: fcRead with after callback does not pop CHECK YOUR LIMITS', title(hAfter));
      }
      // unacknowledged prompt (app killed before pressing LIMITS or CLOSE): not marked yet, still prompts on next read
      holder = await ownerOn(H, card);
      ok(title(holder) === 'CHECK YOUR LIMITS', '1C: still prompts after skipped fcRead(after)', title(holder));
      holder = await ownerOn(H, card);
      const up = cardUp(holder);
      ok(title(holder) === 'CHECK YOUR LIMITS' && up.has('LIMITS') && up.has('CLOSE'), '1C: a dollar card with limits from before: CHECK YOUR LIMITS at its owner’s read, LIMITS and CLOSE', up && up.all);
      if (up) up.press('LIMITS');
      ok(holder.state.screen === 'fcLimits', '1C: LIMITS opens the card’s limits', holder.state.screen);
      holder = await ownerOn(H, card);
      ok(title(holder) !== 'CHECK YOUR LIMITS', '1C: and only once', title(holder));
      // restored phone (card not in foxy.flashcard.cards): still prompts once, then stops after CLOSE
      {
        const rows = JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}');
        delete rows[card.key];
        H.storage.setItem('foxy.flashcard.cards', JSON.stringify(rows));
        unmark(H, card.key);
        const rh = await ownerOn(H, card);
        const rup = cardUp(rh);
        ok(title(rh) === 'CHECK YOUR LIMITS' && rup && rup.has('CLOSE'), '1C: restored phone (no card row on file) still shows CHECK YOUR LIMITS once', title(rh));
        if (rup) rup.press('CLOSE');
        const rh2 = await ownerOn(H, card);
        ok(title(rh2) !== 'CHECK YOUR LIMITS', '1C: restored phone does not prompt again after CLOSE', title(rh2));
      }
      const t0 = process.hrtime.bigint();
      const check = H.W.cardLimitsToCheck || (() => false);
      for (let i = 0; i < 1000; i++) check(holder._fcCard);
      console.log('TIME  CHECK YOUR LIMITS decided after an owner’s read: ' + (Number(process.hrtime.bigint() - t0) / 1e6 / 1000).toFixed(3) + ' ms (once a card is marked)');
      // a bitcoin card, and a dollar card with no limit: never asked
      const b = await world({ unit: 'sat', session: true });
      unmark(b.H, b.card.key);
      const bh = await ownerOn(b.H, b.card);
      ok(title(bh) !== 'CHECK YOUR LIMITS', '1C: a bitcoin card is not asked', title(bh));
      const n = await world({ unit: 'usd', session: true, limits: false });
      unmark(n.H, n.card.key);
      const nh = await ownerOn(n.H, n.card);
      ok(title(nh) !== 'CHECK YOUR LIMITS', '1C: nor a dollar card with no limit', title(nh));
      await settle();
    }
  }

  console.log(failed ? failed + ' flashcard-units check(s) failed, ' + passed + ' passed' : 'all flashcard-units checks pass (' + passed + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });

// what the card counts a sats payment's whole as, in cents, at its rate (the allowance counts the whole of the pieces)
function toC(state, sats) { return Math.ceil(sats * 100 / state.rate); }
