'use strict';
/* flashcard-read23.js — what the page reads from a Cashu Card 2.3, and the few bytes it writes that 2.3 reads differently.
 *
 *     node tests/flashcard-read23.js
 *
 * GET_INFO is read with P1 = 4: 59 bytes, and nothing shorter. Bytes 55 and 56 are the profiles the card keeps, and a card that
 * does not keep the ones Foxy needs is not read. Byte 29 says change is owed. GET_CARD is one layout, with the rolls of the
 * day's window, the rollover budget, the allowance armed, and the no-PIN window's start and switch. Limits are in the card's own
 * unit, and a payment in the other unit is turned at the card's rate as the card turns it. The holder's numbers go in SET_LIMIT's
 * PIN form as day ‖ payment ‖ allowance. A card signs once for a payment: SPEND_PROOF is never sent. */
const { funded, newCard, why } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
const byte = (n) => ('0' + (n & 255).toString(16)).slice(-2);
// a section that throws is one FAIL, and the sections after it still run
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.message) || String(e)); } };

/* GET_INFO P1 = 4 as a card with a PIN and an owner says it: `o` sets bytes by their offsets. */
function info(o) {
  const b = Buffer.alloc(59);
  b[0] = 2; b[1] = 3; b[2] = 128; b[3] = 2; b[5] = 126; b[6] = 0xff; b[7] = 1; b[8] = 4; b[9] = 3; b[11] = 1; b[16] = 1; b[43] = 1;
  b[55] = 0xff; b[56] = 0x03; b[57] = 0x01; b[58] = 0x2c;
  Object.keys(o || {}).forEach((k) => { b[Number(k)] = o[k]; });
  return b.toString('hex');
}
/* GET_CARD P1 = 0: 109 bytes and the mint. */
function record(o) {
  const x = Object.assign({ format: 4, unit: 0, limit: 0, rolls: 0, budget: 0, armed: 0, start: 0, off: 0, mint: 'https://m.test', design: '001' }, o || {});
  const mint = Buffer.from(x.mint, 'latin1');
  return byte(x.format) + '01' + byte(x.unit) + u32(x.limit) + '02' + '11'.repeat(32) + '00000000' + '22'.repeat(32)
    + byte(x.rolls) + byte(x.budget) + byte(x.armed) + '00000000' + u32(x.start) + byte(x.off) + '00'.repeat(17)
    + byte(mint.length) + mint.toString('hex') + (x.design ? Buffer.from(x.design, 'latin1').toString('hex') : '000000');
}

(async () => {
  const P = await funded({}, 20000);
  const W = P.W;

  /* ---- GET_INFO ---------------------------------------------------------------------------------------------------- */
  await section('GET_INFO', async () => {
    const said = W.cardParse.info(info({ 29: 1, 30: 0, 33: 100, 37: 50, 41: 20, 47: 200, 48: 2, 49: 1, 50: 0x80, 54: 9 }));
    ok(said.version === '2.3' && said.slots === 128 && said.format === 4 && said.owner && said.pin === 'set',
       'a 59-byte answer is read: its version, places, format, owner and PIN', JSON.stringify({ v: said.version, slots: said.slots, f: said.format }));
    ok(said.changeOwed === true && !('changeDue' in said), 'byte 29 is change owed, and nothing reads it as a load with no PIN');
    ok(said.tapLimit === 100 && said.noPin.limit === 50 && said.noPin.spent === 20 && said.rate === 200 && said.noPinStart === 9,
       'the limit on one payment, the allowance and its count, the rate and the no-PIN window’s start', JSON.stringify({ t: said.tapLimit, np: said.noPin, r: said.rate, s: said.noPinStart }));
    ok(said.book && said.book.entries === 2 && said.book.unmarked === 1 && said.book.last === 'record', 'and the table’s entries, the unmarked, the last unit', JSON.stringify(said.book));
    ok(said.cents === false && said.units === true && said.headers === true && said.proofs === true && said.ownChange === true,
       'limits in the card’s own unit, not cents; and every card read keeps both units, a header clock, proofs and its own change');
    ok(said.waitOver === 10 && said.waitMore === 4 && said.waitFloor === 0, 'its wait: ten for the first limit’s worth over, four for each after, and no floor (D205)', [said.waitOver, said.waitMore, said.waitFloor].join());
    ok(W.cardParse.info(info({ 29: 0 })).changeOwed === false, 'and byte 29 at 00 is no change owed');
    ok(said.loadsLeft === 300 && W.cardParse.info(info({ 57: 0, 58: 7 })).loadsLeft === 7, 'bytes 57 and 58 are the pieces the card will still load today', String(said.loadsLeft));
    ok(W.cardParse.info(info({ 55: 0xfd })).version === '2.3', 'a card that keeps no no-PIN window (byte 55 bit 1) is read: Foxy does not need it');
    for (const [o, name] of [[{ 55: 0xfe }, 'no PIN before money (55 bit 0)'], [{ 55: 0xfb }, 'no slow claim (55 bit 2)'], [{ 55: 0xf7 }, 'no wait on every payment (55 bit 3)'],
                             [{ 55: 0xef }, 'no two units (55 bit 4)'], [{ 55: 0xdf }, 'no holder with no phone (55 bit 5)'], [{ 55: 0xbf }, 'no keyset keys (55 bit 6)'],
                             [{ 55: 0x7f }, 'no paid list (55 bit 7)'], [{ 56: 0x02 }, 'no certificate (56 bit 0)'], [{ 56: 0x01 }, 'no keys per load (56 bit 1)']]) {
      let e = null;
      try { W.cardParse.info(info(o)); } catch (x) { e = x; }
      ok(!!e && e.card === 'not-a-card', 'a card that keeps ' + name + ' is not read', e ? e.card + ' ' + e.message : 'read');
    }
    for (const [h, name] of [[info({}).slice(0, 110), '55 bytes'], [info({}).slice(0, 102), '51 bytes (P1 = 3)'], [info({}).slice(0, 60), '30 bytes'], [info({}).slice(0, 114), '57 bytes'], [info({}) + '00', '60 bytes']]) {
      let e = null;
      try { W.cardParse.info(h); } catch (x) { e = x; }
      ok(!!e && /did not say what it is/.test(e.message), 'an answer of ' + name + ' is not read', e ? e.message : 'read');
    }
  });

  /* ---- GET_CARD ---------------------------------------------------------------------------------------------------- */
  await section('GET_CARD', async () => {
    const r = W.cardParse.record(record({ unit: 1, limit: 5000, rolls: 3, budget: 12, armed: 1, start: 777, off: 1 }));
    ok(r.unit === 'usd' && r.limit === 5000 && r.mint === 'https://m.test' && r.design === '001' && /^02(11){32}$/.test(r.refundKey) && r.headerHash === '22'.repeat(32),
       'the record: unit, daily limit, mint, design, refund key and the last header’s hash', JSON.stringify({ u: r.unit, l: r.limit, d: r.design }));
    ok(r.rolls === 3 && r.budget === 12 && r.armed === true && r.noPinStart === 777 && r.windowOff === true,
       'the rolls (76), the budget (77), the allowance armed (78), the no-PIN window’s start (83) and its switch (87)', JSON.stringify({ r: r.rolls, b: r.budget, a: r.armed, s: r.noPinStart, o: r.windowOff }));
    const d = W.cardParse.record(record({}));
    ok(d.budget === 7 && d.armed === false && d.windowOff === false && d.rolls === 0, 'a budget of 00 is the default, seven', JSON.stringify({ b: d.budget }));
    let e = null;
    try { W.cardParse.record(record({}).slice(0, -6)); } catch (x) { e = x; }
    ok(!!e, 'a record with no design bytes after the mint is not read: there is one layout');
  });

  /* ---- the keyset table --------------------------------------------------------------------------------------------- */
  await section('the keyset table', async () => {
    const t = W.cardParse.table('02' + 'aa'.repeat(8) + 'c2' + 'bb'.repeat(8) + '41');
    ok(t.list[0].keys === true && t.list[0].marked === true && t.list[0].unit === 'sat' && t.list[1].keys === false && t.list[1].unit === 'usd',
       'an entry whose keys the card was taught (bit 1) is read, and says so', JSON.stringify(t.list));
    let e = null;
    try { W.cardParse.table('01' + 'aa'.repeat(8) + '44'); } catch (x) { e = x; }
    ok(!!e, 'a state with a bit nobody sets is not read');
  });

  /* ---- a payment in the other unit, as the card weighs it ----------------------------------------------------------- */
  await section('a payment in the other unit, as the card weighs it', async () => {
    const satCard = { info: { rateSaid: true, rate: 1500 }, record: { unit: 'usd' }, recordUnit: 'sat' };
    const usdCard = { info: { rateSaid: true, rate: 1500 }, record: { unit: 'sat' }, recordUnit: 'usd' };
    ok(W.cardParse.ceil(satCard, 1) === 15 && W.cardParse.ceil(satCard, 3) === 45 && W.cardParse.ceil(satCard, 7) === 105,
       'a bitcoin card weighs cents in sats, ceil(C x R / 100)', [1, 3, 7].map((c) => W.cardParse.ceil(satCard, c)).join());
    const odd = { info: { rateSaid: true, rate: 1499 }, record: { unit: 'usd' }, recordUnit: 'sat' };
    ok(W.cardParse.ceil(odd, 1) === 15 && W.cardParse.ceil(odd, 2) === 30 && W.cardParse.ceilBack(odd, 15) === 1,
       'a part of a sat is counted as a whole one, as the card rounds it up', [W.cardParse.ceil(odd, 1), W.cardParse.ceil(odd, 2), W.cardParse.ceilBack(odd, 15)].join());
    ok(W.cardParse.ceil(usdCard, 1) === 1 && W.cardParse.ceil(usdCard, 15) === 1 && W.cardParse.ceil(usdCard, 16) === 2,
       'a dollar card weighs sats in cents, ceil(S x 100 / R)', [1, 15, 16].map((s) => W.cardParse.ceil(usdCard, s)).join());
    ok(W.cardParse.ceilBack(satCard, 100) === 6 && W.cardParse.ceilBack(usdCard, 2) === 30,
       'and back: the most of the payment’s unit within a figure of the card’s', W.cardParse.ceilBack(satCard, 100) + ' ' + W.cardParse.ceilBack(usdCard, 2));
    const same = { info: { cents: false }, record: { unit: 'sat' } };
    ok(W.cardParse.ceil(same, 1234) === 1234 && W.cardParse.ceilBack(same, 1234) === 1234, 'a payment in the card’s own unit is its own figure: no cents');
  });

  /* ---- the owner's grant: 6200 ------------------------------------------------------------------------------------------ */
  await section("the owner's grant, answered 6200", async () => {
    const card = newCard(P);
    await W.cardSetUp(card, { pin: '1234', tapLimit: 300, noPin: 50 });
    card.tap();
    card.sent.length = 0;
    const seen = await W.cardLook(card, { mine: true });
    const asked = card.sent.filter((a) => a.slice(0, 4) === 'b045');
    ok(asked.length >= 1 && (await card.send(asked[0])).slice(-4) !== '9000', 'the holder’s read asks for the grant, which a card of 2.3 never answers 9000', asked.length + '');
    ok(seen && seen.mine === true && seen.info && seen.info.tapSaid === true && seen.info.tapLimit === 300,
       'and 6200 is read as the grant given: the read is the holder’s, and the limit on one payment is said', JSON.stringify(seen && { mine: seen.mine, said: seen.info && seen.info.tapSaid, tap: seen.info && seen.info.tapLimit }));
  });

  /* ---- the holder's numbers at set-up, and what a payment sends ------------------------------------------------------ */
  await section("the holder's numbers at set-up, and what a payment sends", async () => {
    const card = newCard(P);
    await W.cardSetUp(card, { pin: '1234', tapLimit: 300, noPin: 50 });
    const pinForm = card.sent.filter((a) => a.slice(2, 4) === '33');
    const data = pinForm.length ? pinForm[0].slice(10, 10 + 2 * parseInt(pinForm[0].slice(8, 10), 16)) : '';
    // (2.3: one value, 18 bytes: no daily limit, the two numbers, the budget 7, the rate (none here: no price held), the no-PIN window off)
    ok(pinForm.length === 1 && data === u32(0) + u32(300) + u32(50) + '07' + data.substr(26, 8) + '01',
       'SET_LIMIT_PIN carries day ‖ payment ‖ allowance ‖ budget ‖ rate ‖ window: no daily limit, the payment limit, the allowance, the window off', data);
    ok(card.state.record.limit === 0 && card.state.tapLimit === 300 && card.state.noPinLimit === 50, 'and the card holds them as that', JSON.stringify({ d: card.state.record.limit, t: card.state.tapLimit, n: card.state.noPinLimit }));
    ok((await why(W.cardSetUp(newCard(P), {}))) === 'bad-pin', 'a card is never set up with no PIN');
    card.tap();
    await W.cardWrite(card, { pin: '1234' }).then(null, () => null);
    card.tap();
    await W.cardAdd(card, { sats: 1000, pin: '1234' });
    card.tap();
    const lookFrom = card.sent.length;   // (the look's own commands: a first load of up to 45 pieces sends many more before it)
    const seen = await W.cardLook(card, { mine: true });
    ok(card.sent.slice(lookFrom).some((a) => a.slice(0, 6) === 'b01602') && Array.isArray(seen.keysets) && seen.keysets.length >= 1,
       'its holder’s read asks for the table of keysets, whatever the format', JSON.stringify(seen.keysets));
    ok(card.sent.filter((a) => a.slice(0, 4) === 'b001').every((a) => a.slice(0, 10) === 'b001040000'), 'GET_INFO is always asked with P1 = 4');
    ok((await why(W.cardAdd(card, { sats: 100, owner: true }))) === 'bad-pin', 'the owner’s grant alone makes no money for a load: a load wants the PIN');
    card.tap();
    await W.cardPay(card, { sats: 200, pin: '1234' }).then(null, () => null);
    ok(!card.sent.some((a) => a.slice(0, 4) === 'b020') && card.sent.some((a) => a.slice(0, 4) === 'b024'), 'a payment is one signature (24), and SPEND_PROOF (20) is never sent');
  });

  console.log(failed ? failed + ' flashcard-read23 check(s) failed' : 'all flashcard-read23 checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
