'use strict';
/* flashcard-nopin.js — a card's PIN, and the no-PIN allowance a card with one may carry.
 *
 *     node tests/flashcard-nopin.js
 *
 * Every card has a PIN from set-up: there is no card without one and no ADD PIN. A card with a PIN may carry a NO-PIN ALLOWANCE:
 * how much it signs for without the PIN in its no-PIN window, counting only what was signed for that way, each payment as the whole
 * of its pieces. The window begins at the first payment with no PIN; the holder's own phone ends it (any good proof of the card's
 * owner), and the clock alone never brings the allowance back. Over it, the card refuses the signature (6A9E, LIMIT REACHED. ENTER
 * PIN.) and the PIN is wanted for the WHOLE payment; with the PIN the payment is as it ever was and counts nothing. An allowance of
 * nothing, or a blocked PIN, is 6A94: the PIN for every payment.
 *
 * The card here is the model (tests/flashcard-card.js), which answers as the applet does (tests/flashcard-model.js). What is checked is
 * the card's rules as the model has them, and the wallet's side: what it reads (`card.noPin`, `cardNeedsPin`), what it asks for, the
 * `pin-needed` it rejects with (before the card is asked, or at its 6A94 or 6A9E with nothing left pending), the allowance and its
 * dollars, the log's flag, this phone's own NO PIN AMOUNT, and the words the app says.
 */
const { funded, newCard, why, settle, binaryLoad, MINT, OTHER_WORDS, CARD_V, CARD_V_HEX, CLAIMS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const bal = (c) => c.W.balanceSats();
const count = (card, ins) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins).length;
const swaps = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.swaps') || '[]');
const taken = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.taken') || '[]');
const DAY = 86400;
const SEL = '00a404000bf04341534855434152440100';
const INFO = 'b001040000';
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
// a third phone's words, for a till that is neither the holder nor the other till
const THIRD_WORDS = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
/* What `fn` (a payment) counts against the allowance: the whole of the pieces it burned on the card, its own change among them
 * (spec/APDU.md, "The no-PIN window"); and `own`, the change the card made for itself in it (the openings it began), which the
 * day's count leaves out. Answers { r, whole, own }. */
async function burned(card, fn) {
  const was = card.state.slots.map((x) => x.status);
  const open = card.state.openings.map((x) => x.state === 'empty' ? '' : x.nonce);
  const r = await fn();
  const whole = card.state.slots.reduce((t, x, i) => t + (was[i] === 1 && x.status === 2 ? parseInt(x.data.substr(16, 8), 16) : 0), 0);
  const own = card.state.openings.reduce((t, x, k) => t + (x.state !== 'empty' && x.nonce !== open[k] ? Number(x.amount) || 0 : 0), 0);
  return { r, whole, own };
}

/* A till (R) and a holder (H), who share a mint, and a card the holder set up with a PIN of 1234: 2,000 sats on it, loaded under the
 * PIN (`sats` for another amount, 0 for none). */
async function world(o) {
  const opts = o || {};
  const H = await funded({}, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  if (opts.sats !== 0) { await H.W.cardAdd(card, { sats: opts.sats || 2000, pin: '1234' }); card.tap(); }
  return { H, R, card };
}

(async () => {
  /* ---- 1: what the card says, and what the wallet makes of it ------------------------------------------------------- */
  {
    const W = (await funded({}, 0)).W;
    // GET_INFO P1 = 4, 59 bytes, of a set-up card with an owner: the allowance in bytes 34 to 41, its window's start in 51 to 54
    const longInfo = (limit, spent, now, begun, pin) => '02' + '03' + '80' + '00' + '00' + '80' + 'ff' + (pin ? '01' : '00') + '04' + '03' + '00' + '01'
      + u32(0) + '01' + u32(now) + u32(0) + u32(0) + '00' + u32(0) + u32(limit) + u32(spent) + '00' + '01' + u32(0) + '01' + '00' + '00' + u32(begun) + 'ff' + '03' + '012c';
    const info = W.cardParse.info(longInfo(500, 120, 1000, 900, true));
    ok(info.version === '2.3' && info.noPinKnown === true && info.noPin.limit === 500 && info.noPin.spent === 120 && info.noPinStart === 900 && info.pinSet === true && info.pin === 'set' && info.setUp === true,
       'GET_INFO says the allowance and what is spent of it, in bytes 34 to 41, and when its window began, in 51 to 54', JSON.stringify([info.noPin, info.noPinStart]));

    // the allowance in its window
    const day = (i) => W.cardParse.noPin(W.cardParse.info(i));
    const within = day(longInfo(500, 120, 1000, 900, true));
    ok(within.set && within.limit === 500 && within.spent === 120 && within.left === 380, 'inside the window: what is left is the allowance less what was spent', JSON.stringify(within));
    const old = day(longInfo(500, 120, 900 + DAY, 900, true));
    ok(old.set && old.spent === 120 && old.left === 380, 'a window begun 24 hours ago still counts what was spent: the clock alone never brings the allowance back', JSON.stringify(old));
    const trust = day(longInfo(500, 120, 0, 0, true));
    ok(trust.set && trust.spent === 120 && trust.left === 380, 'with no block header yet the window has no start, and the count the card says runs all the same', JSON.stringify(trust));
    const spentUp = day(longInfo(500, 700, 1000, 900, true));
    ok(spentUp.left === 0, 'and never less than nothing');
    const unset = day(longInfo(0, 0, 1000, 900, true));
    ok(unset.set === false && unset.left === 0, 'no allowance is none', JSON.stringify(unset));

    // whether the card will ask for the PIN
    const card = (np, pin) => ({ info: W.cardParse.info(longInfo(np.limit, np.spent, 1000, 900, pin)), noPin: day(longInfo(np.limit, np.spent, 1000, 900, pin)) });
    ok(W.cardNeedsPin(card({ limit: 0, spent: 0 }, true), 1) === true, 'a card with a PIN and no allowance asks for it for any payment');
    ok(W.cardNeedsPin(card({ limit: 500, spent: 120 }, true), 380) === false && W.cardNeedsPin(card({ limit: 500, spent: 120 }, true), 381) === true,
       'with an allowance it asks only when the payment is more than is left of it: the whole payment, never a part');
    ok(W.cardNeedsPin({ info: Object.assign({}, W.cardParse.info(longInfo(500, 0, 1000, 900, true)), { pin: 'blocked' }), noPin: day(longInfo(500, 0, 1000, 900, true)) }, 1) === true, 'a blocked card asks (and the card refuses the PIN: it is blocked)');

    /* NO PIN AMOUNT: this phone's own rule on one payment (the card has no such figure): within the allowance and over the rule, the
     * PIN is asked all the same; kept on this phone only, in the row of the card's dollars, and none is no rule. */
    const keyed = (np, pin) => Object.assign(card(np, pin), { key: 'nopin-tx-card', record: { unit: 'sat' } });
    ok(W.cardNoPinTx('nopin-tx-card') === null && W.cardNeedsPin(keyed({ limit: 500, spent: 0 }, true), 400) === false, 'no NO PIN AMOUNT kept: the allowance alone decides');
    W.cardSetNoPinTx('nopin-tx-card', 100, 'sat', 0);
    ok(JSON.stringify(W.cardNoPinTx('nopin-tx-card')) === JSON.stringify({ n: 100, unit: 'sat', usd: 0 }), 'a NO PIN AMOUNT of 100 is kept on this phone', JSON.stringify(W.cardNoPinTx('nopin-tx-card')));
    ok(W.cardNeedsPin(keyed({ limit: 500, spent: 0 }, true), 100) === false && W.cardNeedsPin(keyed({ limit: 500, spent: 0 }, true), 101) === true,
       'a payment of up to 100 goes without the PIN; one of 101, inside the allowance of 500, asks for it');
    ok(W.cardNeedsPin(keyed({ limit: 500, spent: 450 }, true), 80) === true, 'the allowance still counts: 80 is under the rule, and over the 50 left');
    W.cardSetNoPinTx('nopin-tx-card', 300, 'usd', 0);
    W.cardSetNoPinTx('nopin-tx-card', 0, 'sat', 0);
    ok(W.cardNoPinTx('nopin-tx-card') === null && W.cardNeedsPin(keyed({ limit: 500, spent: 0 }, true), 400) === false, 'set to none, it is gone');
    W.cardSetNoPinTx('nopin-tx-card', 300, 'usd', 0);
    ok(W.cardNeedsPin(keyed({ limit: 500, spent: 0 }, true), 1) === true, 'a rule in dollars, a payment in sats and no price to weigh them at: the PIN is asked');
    W.cardSetNoPinTx('nopin-tx-card', 0, 'sat', 0);
  }

  /* ---- 2: the card's own rules, as the model has them (the bytes) ----------------------------------------------------- */
  {
    const P = await funded({}, 0);
    const c = newCard(P);
    const read = async (apdu) => { const r = await c.send(apdu); return { sw: r.slice(-4), data: r.slice(0, -4) }; };
    ok((await c.send(SEL)) === CARD_V_HEX + '9000', 'a card says ' + CARD_V + ' when chosen');
    const fresh = await read(INFO);
    ok(fresh.sw === '9000' && fresh.data.length === 118 && fresh.data.substr(68, 16) === '0000000000000000' && fresh.data.substr(102, 8) === '00000000' && fresh.data.substr(14, 2) === '00',
       'GET_INFO P1 = 4 is 59 bytes; on a new card there is no PIN (byte 7), and bytes 34 to 41 and 51 to 54 are nothing', fresh.data.slice(0, 20) + ' ... ' + fresh.data.slice(60));
    // the allowance and its count are said to anybody: set them in the model, and a reader with no proof and no PIN sees them
    c.state.noPinLimit = 5000; c.state.noPinSpent = 1234;
    const said = await read(INFO);
    ok(said.data.substr(68, 8) === u32(5000) && said.data.substr(76, 8) === u32(1234), 'and are the allowance and the count, big-endian, to a reader that has proved nothing', said.data.slice(68, 84));
    // no ADD PIN: SET_PIN on a card with an owner is refused, with or without the owner's grant in the tap
    const own = newCard(P);
    await own.send(SEL);
    own.state.owner = '04' + '11'.repeat(64);
    ok((await own.send('b0410000' + '04' + '31323334')) === '6a91' && own.state.pinState === 0, 'SET_PIN on a card with an owner is refused, 6A91');
    own.state.grant = true;
    ok((await own.send('b0410000' + '04' + '31323334')) === '6a91' && own.state.pinState === 0, 'and so it is with the owner’s grant in the tap: an owned card has its PIN from set-up');
    // a payment is begun with no PIN, and the card looks at the PIN where it signs
    const pay = newCard(P);
    await pay.send(SEL);
    pay.state.slots[0] = { status: 1, data: '00'.repeat(4) + '00'.repeat(4) + '00000040' + '00'.repeat(69) };
    ok((await pay.send('b0220200' + '01' + '00')).slice(-4) === '6a97', 'a card with no PIN begins no payment: 6A97, the PIN before money');
    pay.state.pinState = 1; pay.state.pin = '31323334';
    ok((await pay.send('b0220200' + '01' + '00')).slice(-4) === '9000' && pay.state.all !== null, 'with a PIN set and none shown, BEGIN is taken');
    ok((await pay.send('b024000040')) === '6a94' && pay.state.all === null && pay.state.log.refused === 0 && pay.state.log.tampers === 0 && pay.state.log.taps === 0,
       'and with no allowance SIGN is 6A94, which gives the payment up and writes nothing in the log');
    // a blocked PIN has no allowance: the beginning is taken (no PIN is asked there) and the signature is refused all the same
    pay.state.pinState = 2; pay.state.noPinLimit = 5000;
    ok((await pay.send('b0220200' + '01' + '00')).slice(-4) === '9000' && (await pay.send('b024000040')) === '6a94', 'a blocked card signs nothing with no PIN, whatever allowance it has: 6A94');
    // before the limits: a reader with no PIN and no allowance writes no refusal in the log, whatever it asks for
    pay.state.pinState = 1; pay.state.noPinLimit = 0; pay.state.record.limit = 10;
    await pay.send('b0220200' + '01' + '00');
    ok((await pay.send('b024000040')) === '6a94' && pay.state.log.refused === 0, 'and the PIN is asked before the limits are: a payment over the day’s limit, with no PIN, is 6A94 and nothing in the log');
    pay.state.pin = '31323334'; pay.state.pinState = 1;
    await pay.send('b0400000' + '04' + '31323334');
    await pay.send('b0220200' + '01' + '00');
    ok((await pay.send('b024000040')).slice(-4) === '6a8f' && pay.state.log.refused === 1, 'with the PIN shown it is the limit that refuses it, 6A8F, and the log writes that');
    // over the allowance with no PIN: 6A9E, LIMIT REACHED, written in the log as a refusal over a limit
    pay.tap();
    await pay.send(SEL);
    pay.state.record.limit = 0; pay.state.noPinLimit = 50; pay.state.noPinSpent = 0;
    await pay.send('b0220200' + '01' + '00');
    const overAllowance = await pay.send('b024000040');
    ok(overAllowance === '6a9e' && pay.state.all === null && pay.state.log.refused === 2 && pay.state.noPinSpent === 0,
       'a payment of 64 past an allowance of 50 with no PIN is 6A9E: given up, written as a refusal over a limit, and counted nowhere', overAllowance + ' refused ' + pay.state.log.refused);
  }

  /* ---- 3: every card is set up with a PIN ----------------------------------------------------------------------------- */
  {
    const H = await funded({}, 0);
    const card = newCard(H);
    ok((await why(H.W.cardSetUp(card, { recoverable: true }))) === 'bad-pin' && card.state.pinState === 0 && !card.state.record.set && !card.state.owner,
       'a set-up with no PIN is refused before the card is told anything', JSON.stringify([card.state.pinState, card.state.record.set]));
    ok(typeof H.W.cardAddPin === 'undefined', 'and the wallet has no call that adds a PIN later: a card has one from its set-up');
    card.tap();
    const made = await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    ok(made.info.pin === 'set' && made.info.hasRecord && made.info.owner === true && made.noPin.known === true && made.noPin.set === false && made.noPin.left === 0,
       'set up with its PIN, a card has no allowance until one is set: every payment asks for the PIN', JSON.stringify([made.info.pin, made.noPin]));
  }

  /* ---- 4: the owner's phone loads under the PIN; an allowance pays with none, and the card's limits hold -------------- */
  {
    const { H, R, card } = await world({ sats: 0 });
    card.tap();
    const hb0 = await bal(H);
    const grantOnly = await why(H.W.cardAdd(card, { sats: 2000, owner: true }));
    ok(['pin-needed', 'bad-pin'].includes(grantOnly) && card.balance() === 0 && (await bal(H)) === hb0 && H.W.cardOwed().length === 0,
       'the owner’s grant alone opens no load: refused for the PIN before any money is made for it, nothing on the card', grantOnly + ', owed ' + H.W.cardOwed().length + ', balance ' + (await bal(H)) + ' of ' + hb0);
    card.tap();
    const added = await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    ok(added.card.balance === 2000 && card.balance() === 2000, 'with the PIN in the tap the owner’s phone loads it', String(card.balance()));
    card.tap();
    await H.W.cardSetLimit(card, { sats: 5000, noPin: true });
    card.tap();
    card.sent.length = 0;
    card.state.waited = 0;
    const steps = [];
    const paid = await R.W.cardPay(card, { sats: 500, on: (s) => steps.push(s) });
    ok(paid.sats === 500 && (await bal(R)) === 500 && card.balance() === 1500, 'within its allowance a card pays 500 sats with no PIN typed', (await bal(R)) + ', card ' + card.balance());
    // (every payment waits a floor: SIGN is asked again for each "not yet", and signs once)
    ok(count(card, '40') === 0 && count(card, '24') === card.state.waited + 1 && card.state.waited <= 3, 'no PIN is shown to the card, and one signature is asked, after the floor’s waits', card.sent.map((a) => a.slice(2, 4)).join(' '));
    ok(steps[0] === 'reading', 'the sheet goes on as it ever did', steps.join(' '));
    // the limits hold
    card.tap();
    await H.W.cardSetLimit(card, { sats: 700 });
    card.tap();
    const dayOk = await R.W.cardPay(card, { sats: 300 });
    card.tap();
    const over = await why(R.W.cardPay(card, { sats: 600 }));
    ok(dayOk.sats === 300 && over === 'limit', 'the daily limit holds with no PIN: 300 of 700 is paid, and 600 more is over it', over);
    card.tap();
    await H.W.cardSetLimit(card, { sats: 0 });
    card.tap();
    await H.W.cardSetLimit(card, { sats: 200, tap: true });
    card.tap();
    const waits = [];
    const slow = await R.W.cardPay(card, { sats: 500, progress: (q) => { if (q.step === 'waiting') waits.push(q); } });
    ok(slow.sats === 500 && waits.length > 0 && card.state.log.sats > 0, 'and so does the limit on one payment: a payment over it waits, with no PIN as with one', waits.length + ' notes');
    // another phone has no PIN to load it with: nothing goes on
    card.tap();
    const before = card.balance();
    const rb = await bal(R);
    const owedBefore = R.W.cardOwed().length;
    const noPin = await why(R.W.cardAdd(card, { sats: 100 }));
    ok(noPin === 'bad-pin' && card.balance() === before && (await bal(R)) === rb && R.W.cardOwed().length === owedBefore,
       'another phone with no PIN loads nothing onto it, and makes no money for it', noPin + ', card ' + card.balance() + ' of ' + before + ', owed ' + owedBefore + ' then ' + R.W.cardOwed().length + ', phone ' + rb);
    await settle();
  }

  /* ---- 4b: a record with no owner and no PIN is not a set-up: a card given a record by hand reads as new ------------- */
  {
    const H4 = await funded({}, 0);
    const c4 = newCard(H4);
    await c4.send('00a404000bf04341534855434152440100');
    const rec = 'b0320000' + '72' + '00' + '00'.repeat(33) + '00'.repeat(65) + '0e' + Buffer.from('https://m.test', 'latin1').toString('hex');
    ok((await c4.send(rec)).slice(-4) === '9000', 'a blank card takes a record from anyone');
    c4.tap();
    const seen = await H4.W.cardLook(c4);
    ok(seen.info.hasRecord === true && seen.info.owner === false && seen.info.setUp === false && seen.info.pinSet === false,
       'a record with no owner and no PIN is not a set-up: the card reads as new, to be set up, with its record kept', JSON.stringify({ setUp: seen.info.setUp, owner: seen.info.owner }));
  }

  /* ---- 5: a card with a PIN and no allowance: every payment asks for the PIN ------------------------------------------- */
  {
    const { H, R, card } = await world();
    ok(card.state.noPinLimit === 0 && card.balance() === 2000, 'a card set up and loaded with no allowance set has none', String(card.state.noPinLimit));
    // a payment with no PIN: said before the card is asked for anything
    card.tap();
    card.sent.length = 0;
    const early = await R.W.cardPay(card, { sats: 100 }).then(() => null, (e) => e);
    /* (2026-11-19: before it says so, the tap does the work that needs no PIN, the pieces chosen made whole with the keys of their date
     * (SPEND_ALL_BEGIN P1 = 3, which begins nothing that is signed) and their mint's proofs read; never the PIN, an output or a signature) */
    ok(early && early.card === 'pin-needed' && early.early === true && early.set === false && card.sent.filter((a) => a.slice(0, 6) === 'b02202').length === 0
       && count(card, '23') === 0 && count(card, '24') === 0 && count(card, '40') === 0 && count(card, '44') === 0,
       'a payment with no PIN is stopped before the card is asked to begin one: pin-needed, early, with no PIN, output or signature asked', early && (early.card + ' ' + card.sent.map((a) => a.slice(2, 4)).join(' ')));
    // (and its key probe, SPEND_ALL_BEGIN P1 = 3, is never followed in that tap by OUTPUTS, SIGN_ALL, AGAIN or CHANGE: it begins nothing that is signed)
    const probeAt = card.sent.findIndex((a) => a.slice(0, 6) === 'b02203');
    ok(probeAt >= 0 && !card.sent.slice(probeAt + 1).some((a) => /^b0(23|24|25|26)/.test(a)),
       'its key probe (SPEND_ALL_BEGIN P1 = 3) is followed by no output, signature, second signature or change asked', card.sent.map((a) => a.slice(2, 4)).join(' '));
    ok(swaps(R).length === 0 && taken(R).length === 0 && card.balance() === 2000 && (await bal(R)) === 0, 'with nothing pending anywhere');
    // at a till, in a sheet: it ends saying the PIN is wanted, as a sheet's note and not as an error
    R.nfc = card;
    R.sheet.length = 0;
    const sheeted = await R.W.cardSession('Hold the card to the top of the phone', (link) => R.W.cardPay(link, { sats: 100 })).then(() => null, (e) => e);
    ok(sheeted && sheeted.card === 'pin-needed' && R.sheet[R.sheet.length - 1] === 'error: Enter the card’s PIN on the screen.' && R.sheet.filter((l) => /^end/.test(l)).length === 0,
       'in the till’s sheet it ends with the "!" (not the tick), saying what to do next: Enter the card’s PIN on the screen.', R.sheet.join(' | '));
    card.tap();
    const paid = await R.W.cardPay(card, { sats: 100, pin: '1234' });
    ok(paid.sats === 100 && (await bal(R)) === 100 && card.balance() === 1900, 'and with the PIN it pays', String(card.balance()));
    card.tap();
    const pro = await H.W.cardLook(card, { mine: true });
    ok(pro.log.last[0].noPin === false, 'a payment made with the PIN is not marked no-PIN in the log');
    await settle();
  }

  /* ---- 6: the allowance: within it the card signs with no PIN; over it, the PIN for the whole payment ------------------- */
  {
    const { H, R, card } = await world();
    card.tap();
    // the owner sets an allowance of 500 sats: SET_LIMIT under the proof, the allowance its value's bytes 8 to 11, the day's and the payment's as the card has them
    card.sent.length = 0;
    const set = await H.W.cardSetLimit(card, { sats: 500, noPin: true, usd: 0 });
    const cmd = card.sent.filter((a) => a.slice(0, 4) === 'b034')[0] || '';
    const value = cmd.slice(12 + 2 * parseInt(cmd.substr(10, 2), 16), 10 + 2 * parseInt(cmd.substr(8, 2), 16));
    ok(set.noPin.set && set.noPin.limit === 500 && set.noPin.left === 500 && card.state.noPinLimit === 500 && value.length >= 24 && value.substr(16, 8) === u32(500),
       'the owner sets an allowance of 500: one SET_LIMIT, the allowance in bytes 8 to 11 of the value under the proof', JSON.stringify(set.noPin) + ' ' + value);
    ok(card.state.record.limit === 0 && card.state.tapLimit === 0, 'with the day’s limit and the payment’s as they were');
    // 300 sats with no PIN: within it, counted as the whole of the pieces it burned
    card.tap();
    card.sent.length = 0;
    const one = await burned(card, () => R.W.cardPay(card, { sats: 300 }));
    const w1 = one.whole;
    ok(one.r.sats === 300 && (await bal(R)) === 300 && count(card, '40') === 0 && w1 >= 300 && w1 <= 500 && card.state.noPinSpent === w1,
       'a payment of 300 within the allowance is signed with no PIN, and the card counts the whole of its pieces', 'spent ' + card.state.noPinSpent + ' of pieces ' + w1);
    card.tap();
    const seen = await R.W.cardLook(card, { noAuth: true });
    ok(seen.noPin.set && seen.noPin.limit === 500 && seen.noPin.spent === w1 && seen.noPin.left === 500 - w1 && seen.info.noPin.spent === w1,
       'and any phone reads what is left, said to a till as to anybody', JSON.stringify(seen.noPin));
    // more than is left: the wallet knows from the read
    card.tap();
    card.sent.length = 0;
    const early = await R.W.cardPay(card, { sats: 500 - w1 + 1 }).then(() => null, (e) => e);
    ok(early && early.card === 'pin-needed' && early.early === true && early.set === true && early.left === 500 - w1 && count(card, '22') === 0,
       'a payment of one more than is left: pin-needed before the card is asked, saying what is left', early && JSON.stringify([early.card, early.need, early.left]));
    // NO PIN AMOUNT on the phone that reads the card: 60 is within what is left, and over the 50 this phone keeps for it
    R.W.cardSetNoPinTx(seen.key, 50, 'sat', 0);
    ok(!H.W.cardNoPinTx(seen.key), 'NO PIN AMOUNT is kept on the phone that set it, and the card is told nothing of it');
    card.tap();
    card.sent.length = 0;
    const ruled = await R.W.cardPay(card, { sats: 60 }).then(() => null, (e) => e);
    ok(ruled && ruled.card === 'pin-needed' && ruled.early === true && ruled.limitReached === false && count(card, '22') === 0 && card.state.noPinSpent === w1,
       'a payment of 60, within what is left and over this phone’s 50: pin-needed before the card is asked, not LIMIT REACHED', ruled && JSON.stringify([ruled.card, ruled.early, ruled.limitReached]));
    card.tap();
    const ruledPin = await R.W.cardPay(card, { sats: 60, pin: '1234' });
    ok(ruledPin.sats === 60 && card.state.noPinSpent === w1, 'with the PIN it goes, and counts nothing against the allowance');
    // another till has no such rule: with R's still set, it is paid 60 with no PIN, under the card's allowance alone
    const T = await funded({ sharedMint: H.mint, words: THIRD_WORDS }, 0);
    card.tap();
    card.sent.length = 0;
    const till = await burned(card, () => T.W.cardPay(card, { sats: 60 }));
    ok(till.r.sats === 60 && count(card, '40') === 0 && card.state.noPinSpent === w1 + till.whole && !!R.W.cardNoPinTx(seen.key),
       'a phone without the rule (a till) is paid 60 with no PIN while the other phone keeps its 50: the card itself does not know it', 'spent ' + card.state.noPinSpent);
    R.W.cardSetNoPinTx(seen.key, 0, 'sat', 0);
    // never split: what is left takes a smaller payment of its own
    const w2 = card.state.noPinSpent;
    card.tap();
    const part = await burned(card, () => R.W.cardPay(card, { sats: 20 }));
    ok(part.r.sats === 20 && card.state.noPinSpent === w2 + part.whole && card.state.noPinSpent <= 500, 'a smaller payment of 20 is within what is left, and counts', 'spent ' + card.state.noPinSpent);
    // the PIN for the whole payment: a payment over the allowance with the PIN is as it ever was, and counts nothing against it
    const w3 = card.state.noPinSpent;
    card.tap();
    const big = await R.W.cardPay(card, { sats: 600, pin: '1234' });
    ok(big.sats === 600 && card.state.noPinSpent === w3 && (await bal(R)) === 980, 'with the PIN a payment of 600 goes, and only what was signed for with no PIN counts against the allowance', 'spent ' + card.state.noPinSpent);
    card.tap();
    const mine = await H.W.cardLook(card, { mine: true });
    const marks = mine.log.last.map((x) => x.noPin);
    ok(marks.slice(0, 5).join() === 'false,true,true,false,true', 'the log marks the taps made with no PIN, newest first', marks.join());
    await settle();
  }

  /* ---- 7: the card's own word: 6A9E or 6A94 clears the payment; the wallet rejects with pin-needed and nothing pending --- */
  {
    const { H, R, card } = await world();
    card.tap();
    await H.W.cardSetLimit(card, { sats: 100, noPin: true });
    card.tap();
    // a link that tells the wallet the allowance is bigger than it is (GET_INFO P1 = 4, bytes 34 to 37), so that the card is asked and answers for itself
    const lying = { send: async (a) => {
      const r = await card.send(a);
      if (a.slice(0, 6) === 'b00104' && r.length === 122) return r.slice(0, 68) + u32(100000) + r.slice(76);
      return r;
    } };
    card.sent.length = 0;
    const logBefore = [card.state.log.refused, card.state.log.tampers];
    const e = await R.W.cardPay(lying, { sats: 300 }).then(() => null, (x) => x);
    ok(e && e.card === 'pin-needed' && e.sw === '6a9e' && e.limitReached === true && !e.early, 'the card’s own 6A9E at the signature, past its allowance, is pin-needed and LIMIT REACHED', e && JSON.stringify([e.card, e.sw, e.limitReached, e.early]));
    // (begun once to check the pieces' proofs with its t, and again for the signature: any command between gives a payment up)
    ok(count(card, '22') === 2 && count(card, '24') === 1 && count(card, '40') === 0, 'the card was begun and asked to sign once, and shown no PIN', card.sent.map((a) => a.slice(2, 4)).join(' '));
    ok(card.state.all === null && card.balance() === 2000 && card.state.slots.every((x) => x.status !== 2), 'it signed nothing and gave the payment up: nothing burned, nothing pending on the card', String(card.balance()));
    // (a card held to the claim rules, CLAIMS: the payment let go keeps its claim, to be asked for by its digest at the card's next taps)
    ok(swaps(R).length === (CLAIMS ? 1 : 0) && taken(R).length === 0 && R.W.cardAskedOpen() === (CLAIMS ? 1 : 0) && R.W.cardOwed().length === 0 && (await bal(R)) === 0, 'and nothing is pending on the till: no row asked for' + (CLAIMS ? ' but the claim kept' : '') + ', none taken, none owed');
    ok(card.state.log.refused === logBefore[0] + 1 && card.state.log.tampers === logBefore[1] && card.state.noPinSpent === 0,
       'the card writes it in its log as a refusal over a limit, not a tamper, and counts it against nothing', JSON.stringify([card.state.log.refused, card.state.log.tampers, card.state.noPinSpent]));
    // again, with the PIN: the same payment goes
    card.tap();
    const paid = await R.W.cardPay(card, { sats: 300, pin: '1234' });
    ok(paid.sats === 300 && (await bal(R)) === 300, 'and the second tap, with the PIN, pays it', String(await bal(R)));
    // a wrong PIN is a wrong PIN, and costs a try
    card.tap();
    const wrong = await R.W.cardPay(card, { sats: 300, pin: '9999' }).then(() => null, (x) => x);
    ok(wrong && wrong.card === 'wrong-pin' && wrong.tries === 2, 'a wrong PIN is as ever: said, with the tries left');
    // with no allowance the card's word is 6A94: the PIN for every payment, and nothing in its log
    card.tap();
    await H.W.cardSetLimit(card, { sats: 0, noPin: true });
    card.tap();
    const logNow = JSON.stringify([card.state.log.refused, card.state.log.tampers, card.state.log.run]);
    const none = await R.W.cardPay(lying, { sats: 50 }).then(() => null, (x) => x);
    ok(none && none.card === 'pin-needed' && none.sw === '6a94' && !none.limitReached && !none.early && logNow === JSON.stringify([card.state.log.refused, card.state.log.tampers, card.state.log.run]),
       'with no allowance, the card’s own 6A94 is pin-needed, not LIMIT REACHED, and nothing in its log', none && JSON.stringify([none.card, none.sw, none.limitReached]));
    await settle();
  }

  /* ---- 8: the no-PIN window: begun by a payment with no PIN, ended by the holder's own phone, never by the clock alone ---- */
  {
    const { H, R, card } = await world();
    card.tap();
    await H.W.cardSetLimit(card, { sats: 400, noPin: true });
    ok(card.state.noPinLimit === 400 && card.state.now === 0, 'an allowance set before the card has seen a block header');
    card.tap();
    const p1 = await burned(card, () => R.W.cardPay(card, { sats: 250 }));
    const w1 = p1.whole, left = 400 - w1;
    ok(w1 >= 250 && w1 <= 400 && card.state.noPinSpent === w1, 'a payment of 250 with no PIN counts the whole of its pieces', card.state.noPinSpent + ' of pieces ' + w1);
    card.tap();
    const trust = await R.W.cardLook(card, { noAuth: true });
    ok(trust.noPin.spent === w1 && trust.noPin.left === left, 'and the wallet reads what is left, in a window that has no start until the card has a clock', JSON.stringify(trust.noPin));
    // a header arrives: the count stays
    card.state.now = 1700000000;
    card.tap();
    const next = await R.W.cardLook(card, { noAuth: true });
    ok(next.noPin.spent === w1 && next.noPin.left === left, 'a block header that comes keeps the count', JSON.stringify(next.noPin));
    // a day on by the card's clock, and nothing else
    card.state.now = 1700000000 + DAY + 5;
    card.tap();
    const later = await R.W.cardLook(card, { noAuth: true });
    ok(later.noPin.spent === w1 && later.noPin.left === left, 'a day on by the card’s clock the count is as it was: the clock alone never brings the allowance back', JSON.stringify(later.noPin));
    card.tap();
    const asks = await why(R.W.cardPay(card, { sats: left + 1 }));
    ok(asks === 'pin-needed' && card.state.noPinSpent === w1, 'and a payment of one more than is left asks for the PIN', asks);
    // the PIN given for a payment neither counts nor brings the allowance back
    card.tap();
    const withPin = await R.W.cardPay(card, { sats: left + 1, pin: '1234' }).then((r) => r, (e) => ({ no: e }));
    ok(!withPin.no && card.state.noPinSpent === w1, 'with the PIN that payment goes, and counts nothing against the allowance', withPin.no ? String(withPin.no.message) : String(card.state.noPinSpent));
    card.tap();
    ok((await why(R.W.cardPay(card, { sats: left + 1 }))) === 'pin-needed', 'and the same payment with no PIN after it still asks for it');
    // the holder's own phone: its proof ends the window
    card.tap();
    await H.W.cardLook(card, { mine: true });
    ok(card.state.noPinSpent === 0, 'held to the holder’s own phone, the window ends: the count is nothing', String(card.state.noPinSpent));
    card.tap();
    const begun = await burned(card, () => R.W.cardPay(card, { sats: 100 }).then((r) => r, (e) => ({ no: e })));
    card.tap();
    const read = await R.W.cardLook(card, { noAuth: true });
    // (when the window began is history: said to the PIN or the owner's proof, zeros to a look that gives neither)
    ok(!begun.r.no && card.state.noPinSpent === begun.whole && begun.whole >= 100 && card.state.noPinStart === card.state.now && read.info.noPinStart === 0,
       'the next payment with no PIN begins a new window at the card’s clock and counts from nothing', JSON.stringify([card.state.noPinSpent, card.state.noPinStart, card.state.now]));
    // the day's limit keeps a window of its own
    card.tap();
    await H.W.cardSetLimit(card, { sats: 5000 });
    ok(card.state.windowStart === card.state.now && card.state.spent === 0 && card.state.noPinSpent === 0,
       'a daily limit set begins the day’s window at the card’s clock, and the holder’s proof that sets it ends the no-PIN window');
    card.tap();
    const p150 = await burned(card, () => R.W.cardPay(card, { sats: 150 }));
    const day150 = p150.whole - p150.own;
    ok(card.state.spent === day150 && day150 >= 150 && card.state.noPinSpent === p150.whole,
       'a payment with no PIN counts against both: the day what left the card, the allowance the whole of its pieces', JSON.stringify([card.state.spent, card.state.noPinSpent, p150.whole, p150.own]));
    card.tap();
    await H.W.cardSetLimit(card, { sats: 1000, noPin: true });
    ok(card.state.spent === day150 && card.state.noPinLimit === 1000 && card.state.noPinSpent === 0, 'an allowance changed keeps the day’s count, and counts from nothing itself', JSON.stringify([card.state.spent, card.state.noPinSpent]));
    card.tap();
    // (what the payment counts: 200, or more where it is paid from a larger piece: a payment counts the whole of its pieces)
    const p200 = await burned(card, () => R.W.cardPay(card, { sats: 200 }).then((r) => r, (e) => ({ no: e })));
    const counted = p200.r.no ? -1 : p200.whole;
    card.tap();
    const limit = await why(R.W.cardPay(card, { sats: 1000 - counted + 1 }));
    ok(counted >= 200 && card.state.noPinSpent === counted && limit === 'pin-needed', 'a payment of one more than is left of the allowance asks for the PIN first', counted + ' counted, ' + limit);
    // the daily limit applies to a payment made with the PIN as to any
    card.tap();
    await H.W.cardSetLimit(card, { sats: 400 });
    card.tap();
    const dayOver = await why(R.W.cardPay(card, { sats: 500, pin: '1234' }));
    ok(dayOver === 'limit', 'and the daily limit holds for a payment made with the PIN', dayOver);
    await settle();
  }

  /* ---- 9: the dollars: an allowance set in dollars follows the price -------------------------------------------------- */
  {
    const D = await world();
    D.card.tap();
    // $1.00 at $100,000 a bitcoin is 1,000 sats
    await D.H.W.cardSetLimit(D.card, { sats: 1000, noPin: true, usd: 1 });
    ok(D.H.W.cardNoPinUsd(D.card.key) === 1 && D.H.W.cardPaceUsd(D.card.key) === 0, 'an allowance set in dollars is kept in dollars on the phone that set it, apart from the limit on one tap’s');
    D.card.tap();
    await D.H.W.cardSetLimit(D.card, { sats: 800, tap: true, usd: 0.8 });
    ok(D.H.W.cardNoPinUsd(D.card.key) === 1 && D.H.W.cardPaceUsd(D.card.key) === 0.8, 'both are kept, each in its own: setting one leaves the other’s dollars');
    D.card.tap();
    D.card.sent.length = 0;
    const same = await D.H.W.cardLook(D.card, { mine: true, price: 101000 });
    ok(same.info.noPin.limit === 1000 && !same.repacedNoPin && count(D.card, '34') === 0, 'a price that has moved a little leaves the card as it is', String(same.info.noPin.limit));
    // at a read by the holder's own phone a figure that has drifted is set again with no question asked: floor($1.00 x 100,000,000 / 80,000) = 1,250 sats
    D.card.tap();
    D.card.sent.length = 0;
    const moved = await D.H.W.cardLook(D.card, { mine: true, price: 80000 });
    ok(moved.info.noPin.limit === 1250 && moved.repacedNoPin === 1250 && moved.noPin.limit === 1250 && D.card.state.noPinLimit === 1250 && D.card.state.tapLimit === 1000 && moved.repaced === 1000,
       'a price that has moved is followed at the holder’s own phone’s read, no yes asked: the allowance is set to what the dollars are worth now (and so is the limit on one payment)',
       JSON.stringify([moved.info.noPin, moved.repaced]));
    ok(D.card.state.record.limit === 0, 'with the day’s limit as it was');
    D.card.tap();
    const read = await D.R.W.cardLook(D.card, { mine: true, price: 50000, repeg: true });
    D.card.tap();
    const still = await D.H.W.cardLook(D.card, { mine: true, price: 80000, repeg: true });
    ok(!read.repacedNoPin && still.info.noPin.limit === 1250 && !still.repacedNoPin, 'another phone, which did not set it, changes nothing');
    D.card.tap();
    await D.H.W.cardSetLimit(D.card, { sats: 0, noPin: true });
    ok(D.H.W.cardNoPinUsd(D.card.key) === 0 && D.H.W.cardPaceUsd(D.card.key) === 0.8, 'no allowance forgets its dollars and not the tap’s');
    await settle();
  }

  /* ---- 10: a blocked card, and the owner's unblocking --------------------------------------------------------------- */
  {
    const { H, R, card } = await world();
    card.tap();
    await H.W.cardSetLimit(card, { sats: 1000, noPin: true });
    for (let i = 0; i < 3; i++) { card.tap(); await why(R.W.cardPay(card, { sats: 100, pin: '0000' })); }
    card.tap();
    ok((await why(R.W.cardPay(card, { sats: 100 }))) === 'blocked', 'a blocked card signs for nobody, allowance or none: no PIN gets the card’s refusal, blocked');
    card.tap();
    ok((await H.W.cardChangePin(card, { newPin: '1111' })) === true, 'its owner unblocks it with a new PIN');
    card.tap();
    const paid = await R.W.cardPay(card, { sats: 100 });
    ok(paid.sats === 100, 'and the allowance, which was kept, pays with no PIN again');
    await settle();
  }

  /* ---- 11: change comes back to a card paid with no PIN, and a signature the card gave as it left is asked for again ------- */
    /* (2026-11-26: 65, whose change from the 4,096 is 4,031, eleven pieces: the card makes eight and the till's phone the other three, which
     * wait for the PIN. The 100 of before left 3,996, eight pieces, which the card now makes all of.) */
  {
    const { H, R, card } = await world({ sats: 0 });
    await binaryLoad(H, card, 4160, { pin: '1234' });
    card.tap();
    await H.W.cardSetLimit(card, { noPin: 5000 });
    card.tap();
    card.sent.length = 0;
    const p100 = await burned(card, () => R.W.cardPay(card, { sats: 65, keepSheet: true }));
    const paid = p100.r;
    ok(paid.sats === 65 && count(card, '40') === 0 && paid.change && paid.change.sats > 0 && p100.own > 0, 'a payment of 65 from a piece of 4,096 with no PIN: the card makes change', JSON.stringify(paid.change));
    ok(p100.whole === 4096 && card.state.noPinSpent === 4096, 'and the allowance counts the whole piece, its change among it: change is the card’s only once it is written back',
       card.state.noPinSpent + ' of pieces ' + p100.whole);
    card.tap();
    card.sent.length = 0;
    const back = await R.W.cardWrite(card, { change: true }).then((r) => r, (e) => ({ no: e }));
    ok(!back.no && back.sats === p100.own && card.balance() === 4160 - 65 - (paid.change.sats - p100.own) && count(card, '40') === 0,
       'and the tap after it writes the change back on the card with no PIN: the card’s own change wants none', back.no ? String(back.no.message) : String(card.balance()));
    // the part of the change made on the till's phone goes on as a load, which wants the PIN: it stays owed to the card, whole
    const rest = R.W.cardOwed().filter((x) => x.card === card.key);
    ok(back.left === 1 && back.why === 'pin-needed' && rest.length === 1 && rest[0].sats === paid.change.sats - p100.own,
       'what the till’s phone made of the change waits for the PIN, owed to the card in full', JSON.stringify({ left: back.left, why: back.why, owed: rest.map((x) => x.sats) }));
    // the answer is lost on the air: the card signed
    card.tap();
    card.loseSignature(1);
    const cut = await R.W.cardPay(card, { sats: 64 }).then(() => null, (e) => e);
    ok(cut && cut.card === 'interrupted' && card.state.lastSig && R.W.cardAskedOpen() === 1, 'a card taken away as it signed: the signature is asked for again at the next tap', cut && cut.card);
    card.tap();
    card.sent.length = 0;
    const again = await R.W.cardPay(card, { sats: 64 }).then((r) => r, (e) => ({ no: e }));
    ok(R.W.cardAskedOpen() === 0 && !again.no && count(card, '25') >= 1 && count(card, '40') === 0, 'given under the allowance, it is given again with no PIN', card.sent.map((a) => a.slice(2, 4)).join(' '));
    await settle();
  }
  {
    const { H, R, card } = await world({ sats: 0 });
    await binaryLoad(H, card, 4160, { pin: '1234' });
    card.tap();
    await H.W.cardSetLimit(card, { noPin: 500 });
    card.tap();
    card.sent.length = 0;
    card.loseSignature(1);
    const cut = await R.W.cardPay(card, { sats: 64 }).then(() => null, (e) => e);
    ok(cut && cut.card === 'interrupted' && card.state.noPinSpent > 0 && R.W.cardAskedOpen() === 1, 'a payment within the allowance whose answer was lost: signed, counted, and asked back', cut && cut.card);
    card.tap();
    const done = await R.W.cardPay(card, { sats: 64 });
    ok(done.sats === 64 && R.W.cardAskedOpen() === 0 && (await bal(R)) === 64 && count(card, '25') >= 1 && count(card, '40') === 0,
       'a signature given under the allowance is given again with no PIN, and the payment is in hand after all', String(await bal(R)));
    // and one that needed the PIN is given again with it only: the card asks, and the phone asks the person
    card.tap();
    await H.W.cardSetLimit(card, { noPin: 0 });
    card.tap();
    card.loseSignature(1);
    const cutPin = await R.W.cardPay(card, { sats: 64, pin: '1234' }).then(() => null, (e) => e);
    card.tap();
    const noPin = await R.W.cardPay(card, { sats: 64 }).then(() => null, (e) => e);
    ok(cutPin && cutPin.card === 'interrupted' && noPin && noPin.card === 'pin-needed' && noPin.again === true && R.W.cardAskedOpen() === 1,
       'one given with the PIN is the PIN’s to give again: pin-needed, and it stays asked for', noPin && noPin.card);
    card.tap();
    const doneWith = await R.W.cardPay(card, { sats: 64, pin: '1234' });
    ok(doneWith.sats === 64 && R.W.cardAskedOpen() === 0 && (await bal(R)) === 128, 'and with the PIN the payment is in hand', String(await bal(R)));
    card.tap();
    await R.W.cardWrite(card, { change: true }).catch(() => null);
    await settle();
  }

  /* ---- 12: in the card's own unit, by the card's clock, and LIMIT REACHED. ENTER PIN. --------------------------------------
   * The allowance is in the card's unit (sats on a bitcoin card). Only payments made without the PIN count; the window begins at the
   * first of them (by the card's clock) and ends at any good proof from the holder's own phone; neither the PIN given for a payment
   * nor the clock alone brings it back. Used up, the card answers 6A9E (LIMIT REACHED. ENTER PIN.), and the same payment goes with
   * the PIN. GET_INFO P1 = 4 says when the window began (bytes 51 to 54). */
  {
    const PRICE = 100000;
    const H = await funded({}, 20000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    R.W._rate = PRICE; R.W._rateAt = Date.now(); H.W._rate = PRICE; H.W._rateAt = Date.now();
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', unit: 'sat', price: PRICE, noPin: 20000, recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { amount: 6000, unit: 'sat', pin: '1234', price: PRICE });
    const T0 = 1793725040;
    card.state.now = T0;
    ok(card.state.noPinLimit === 20000, 'the allowance is written in the card’s own unit: 20,000 sats on a bitcoin card', String(card.state.noPinLimit));
    card.tap();
    card.sent.length = 0;
    const first = await R.W.cardPay(card, { sats: 300, price: PRICE }).then((r) => r, (e) => ({ no: e }));
    ok(!first.no && card.state.noPinSpent > 0, 'a payment within it goes with no PIN, and counts', first.no ? String(first.no.message) : String(card.state.noPinSpent));
    ok(card.sent.some((x) => /^b00104/.test(x)), 'the card is read with GET_INFO P1 = 4', card.sent.filter((x) => /^b001/.test(x)).join());
    card.tap();
    const read = await R.W.cardLook(card);
    ok(card.state.noPinStart === T0 && read.info.noPinStart === 0 && read.noPin.spent === card.state.noPinSpent,
       'its window begins at that first payment without the PIN, by the card’s clock; a read says what was spent, and when it began only to the PIN', JSON.stringify({ start: card.state.noPinStart - T0, said: read.info.noPinStart, spent: read.noPin.spent }));
    // over what is left: stopped before the card is asked, said as the limit reached
    card.state.noPinSpent = 19900;
    card.tap();
    const over = await R.W.cardPay(card, { sats: 900, price: PRICE }).then(() => null, (e) => e);
    ok(over && over.card === 'pin-needed' && over.early === true && over.limitReached === true,
       'over what is left: pin-needed before the card is asked, LIMIT REACHED (limitReached)', over && JSON.stringify({ c: over.card, r: over.limitReached }));
    // the card's own word: 6A9E at its signature, where the read thought there was room
    const send0 = card.send.bind(card);
    card.send = (apdu) => { if (/^b024/.test(apdu)) card.state.noPinSpent = card.state.noPinLimit; return send0(apdu); };
    card.state.noPinSpent = 0;
    card.tap();
    const at = await R.W.cardPay(card, { sats: 100, price: PRICE }).then(() => null, (e) => e);
    card.send = send0;
    ok(at && at.card === 'pin-needed' && at.limitReached === true && at.sw === '6a9e' && /Limit reached, enter PIN/.test(at.message),
       'the card’s own 6A9E is a PIN ask, LIMIT REACHED. ENTER PIN.', at && JSON.stringify({ c: at.card, sw: at.sw, m: at.message }));
    card.state.noPinSpent = 19900;
    card.tap();
    const withPin = await R.W.cardPay(card, { sats: 900, pin: '1234', price: PRICE }).then((r) => r, (e) => ({ no: e }));
    ok(!withPin.no, 'the same payment with the PIN goes through', withPin.no ? String(withPin.no.message) : '');
    ok(card.state.noPinSpent === 19900, 'and neither counts nor brings the allowance back: the PIN given for a payment does not start it over', String(card.state.noPinSpent));
    // a day on by the card's clock, with no proof from the holder's phone since: still used up
    card.state.noPinSpent = card.state.noPinLimit;
    card.state.now = T0 + DAY + 1;
    card.tap();
    const later = await R.W.cardPay(card, { sats: 200, price: PRICE }).then((r) => r, (e) => ({ no: e }));
    ok(later.no && later.no.card === 'pin-needed' && card.state.noPinSpent === card.state.noPinLimit,
       'a day later by the card’s clock it is still used up: the clock alone never brings it back', later.no ? later.no.card : 'paid');
    // the holder's own phone: its proof ends the window
    card.tap();
    await H.W.cardLook(card, { mine: true, price: PRICE });
    card.tap();
    const ended = await R.W.cardLook(card);
    ok(card.state.noPinSpent === 0 && ended.info.noPinStart === 0, 'held to its holder’s own phone, the window ends: nothing counted, and no window running',
       JSON.stringify([card.state.noPinSpent, ended.info.noPinStart]));
    card.tap();
    const again = await R.W.cardPay(card, { sats: 200, price: PRICE }).then((r) => r, (e) => ({ no: e }));
    card.tap();
    const anew = await R.W.cardLook(card);
    ok(!again.no && card.state.noPinStart === T0 + DAY + 1 && anew.noPin.spent === card.state.noPinSpent && card.state.noPinSpent > 0, 'and the next payment with no PIN goes, and begins a new window at the card’s clock',
       again.no ? String(again.no.message) : String(card.state.noPinStart - T0));
  }
  {
    // the app's side: LIMIT REACHED. ENTER PIN. before the PIN, and the words of the allowance
    const { appOn, card: face } = require('./flashcard-ui-kit');
    const H = await funded({}, 0);
    const a = appOn(H, { screen: 'flashcard', stack: ['home'] });
    let asked = 0;
    a.fcLimitReached(() => { asked += 1; });
    ok(face(a) && face(a).title === 'LIMIT REACHED. ENTER PIN.' && face(a).has('ENTER PIN') && asked === 0, 'the app says LIMIT REACHED. ENTER PIN. in a card, before the PIN', face(a) && face(a).all);
    face(a).press('ENTER PIN');
    ok(asked === 1, 'and ENTER PIN goes on to the PIN, for the same payment');
    const fs = require('fs'), path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26f-flashcard.js'), 'utf8');
    ok(/if \(e && e\.card === 'pin-needed' && !pin\) \{(?:\s*\/\/[^\n]*|\s*this\._fcPayNote = [^\n]*;)*\s*const ask = \(\) => this\.fcPayAsk\([^)]*\);\s*if \(e\.limitReached\) \{ this\.fcLimitReached\(ask\); return; \}/.test(src),
       'a card’s payment that reaches the limit says so first and then asks the PIN, signing the same payment with it', 'fcPayRun');
    const amount = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '23-render-home-and-amount.js'), 'utf8');
    const wheel = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26j-card-wheel.js'), 'utf8');
    ok(amount.indexOf("s.flow === 'cardSuNoPin' ? (this.fcSuDayWords ? this.fcSuDayWords().question") >= 0
       && wheel.indexOf("title: 'NO PIN MAXIMUM', question: 'What\\u2019s the most this card should pay in total before asking for a PIN?'") >= 0
       && !/NO PIN MAXIMUM', question: '[^']*24 hours/.test(wheel),
       'the set-up asks for the no-PIN total in the keeper’s words, on NO PIN MAXIMUM, in total and never in 24 hours', 'amountSubtitle');
    ok(amount.indexOf("? 'What is the most this card should pay in one transaction without asking for your PIN?'") >= 0,
       'and before it, NO PIN AMOUNT, the most for one payment', 'amountSubtitle');
    const from = src.indexOf("title: 'SET NO PIN MAXIMUM'");
    const explainer = from >= 0 ? src.slice(from, src.indexOf("retry: 'CONTINUE'", from)) : '';
    ok(!!explainer && !/24 hours/.test(explainer) && /next held to this phone/.test(explainer),
       'the NO PIN MAXIMUM explainer says the holder’s own phone starts the allowance over, and names no 24 hours', 'fcLimitAsk');
  }

  await settle();
  console.log('\n' + (failed ? failed + ' flashcard-nopin check(s) failed' : 'all flashcard-nopin checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
