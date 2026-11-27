'use strict';
/* flashcard-release.js — a card is let go when it has signed, and the mint is
 * asked after.
 *
 *     node tests/flashcard-release.js
 *
 * A card does its part in seconds: it is read, it is given its PIN, it signs. The
 * mint's part takes as long as Tor does, and used to be done with the card held
 * to the phone and its sheet open. Now the sheet ends the moment the signatures
 * are in, and the swap is asked with the card gone. This pins:
 *
 *   the order: the sheet ends, then the swap; nothing is sent to the card after;
 *   a payment makes one swap request and asks the mint nothing first;
 *   the signed pieces are written down before the card is let go;
 *   a payment with change: the card makes the four largest pieces of it in the
 *     payment's own swap, the rest is made after it, and the next tap takes it;
 *   a mint that refuses: the screen's error, and nothing owed back (a 2.3 card
 *     never takes back a piece it signed for: what is still good is its
 *     holder's, on the holder's phone's file of the card, after its date);
 *   an answer that is lost is not a refusal: the row and the swap record wait for
 *     the wallet's own recovery, and the payment is made when it comes;
 *   a till with no route is as it was (nothing to wait for, one sheet end);
 *   a card held on purpose (a renewal, a move) is held; a card that leaves as
 *     it signs is asked for its signature again at the next tap;
 *   the road to the mint opened as the sheet opens.
 *
 * The phone's NFC is the kit's: `ctx.nfc` is the card tapped, `ctx.trace` every
 * line of the sheet and every request to the mint in the order they happened.
 */
const { makeCard } = require('./flashcard-card');
const { page, funded, newCard, binaryLoad, why, history, settle, MINT, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const bal = (c) => c.W.balanceSats();
const amounts = (card) => card.state.slots.filter((x) => x.status === 1).map((x) => parseInt(x.data.substr(16, 8), 16)).sort((a, b) => b - a);
const offline = (W) => W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (W) => W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
const row = (c, hash) => history(c).filter((e) => e.hash === hash)[0] || {};
const asked = (c, path) => c.circuits.filter((x) => x.path === path).length;
// a third phone's words (not the first phone's, PHONE_WORDS: two phones of one seed make the same outputs)
const THIRD = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const FOURTH = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';

/* One tap of `card` on `ctx`, as the app makes it: a session on the phone's
 * sheet, the card paid from inside it. `how` is what to do with the link. */
function tap(ctx, card, how, opts) {
  ctx.nfc = card;
  card.tap();
  return ctx.W.cardSession('Hold the card to the top of the phone', how, opts);
}
/* Cashu Card 2.3: every payment waits a floor before its signature, three SPEND_ALL_SIGN answered "not yet", two fewer for every
 * three pieces of change the card made (`made`). A payment of one signature is this many SIGN commands, the signature the last. */
const signsFor = (made) => 1;   // (D205: no floor; the card signs at its first asking within its limit)
const JSONERR = (code, detail) => '400\n' + JSON.stringify({ code, detail });

(async () => {
  const H = await funded({}, 12000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234' });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });

  /* ---- 1: a normal payment: SEND, the card gone before the mint answers, then RECEIVE ---- */
  {
    const steps = [];
    let atSwap = null;
    // the first swap is the payment's; the second, after it, makes the change
    R.fate = (m) => {
      if (!atSwap && /\/v1\/swap$/.test(String(m.url || ''))) atSwap = { ended: R.ended, taken: R.W.cardTaken().length, sheet: R.sheet.slice() };
      return null;
    };
    R.trace.length = 0;
    R.sheet.length = 0;
    R.circuits.length = 0;
    card.sent.length = 0;
    const held = card.balance();
    const paid = await tap(R, card, (link) => R.W.cardPay(link, { sats: 600, pin: '1234', on: (s) => steps.push(s) }));
    R.fate = null;
    const signed = card.sent.filter((a) => /^b024/.test(a)).length;
    const gave = held - card.balance();
    // (a card loaded as a drawer has the pieces of any price up to what it holds: it pays exactly, with no change)
    ok(paid.sats === 600 && (await bal(R)) === 600 && R.W.cardTaken().length === 0 && signed === signsFor(0) && gave === 600,
       'SEND: a card pays 600 with one signature, in pieces that make it exactly, and the receiver keeps 600', JSON.stringify({ sats: paid.sats, bal: await bal(R), signed, gave }));
    ok(!(paid.change && paid.change.sats > 0) && R.W.cardOwed().length === 0,
       'an exact payment leaves no change for the card', JSON.stringify({ change: paid.change, owed: R.W.cardOwed().map((r) => [r.kind, r.sats]) }));
    const order = R.trace.filter((x) => x === 'begin' || x === 'end' || x === 'error' || x === 'mint /v1/swap');
    ok(order.join(' ') === 'begin end mint /v1/swap', 'the sheet ends, then the swap is asked, with the card gone', R.trace.join(', '));
    ok(!!atSwap && atSwap.ended === true && atSwap.sheet.filter((x) => /^end:/.test(x)).length === 1, 'at the moment the mint is asked the sheet has ended', JSON.stringify(atSwap && atSwap.sheet));
    ok(R.sheet.filter((x) => /^end:/.test(x)).length === 1 && R.sheet.filter((x) => /^error:/.test(x)).length === 0 && R.sheet[R.sheet.length - 1] === 'end: Done. See the screen.',
       'it ends once, as "Done. See the screen.", and never again after the mint', R.sheet.join(' | '));
    ok(R.refusedAfterEnd === 0, 'nothing is sent to the card after the sheet has ended', String(R.refusedAfterEnd));
    ok(atSwap && atSwap.taken === 1, 'the signed pieces were written down (in the card store) before the card was let go', JSON.stringify(atSwap && atSwap.taken));
    ok(steps.join(' ') === 'reading signing checking done', 'the screen is told: the card is let go (checking), and then it is done', steps.join(' '));
    ok(asked(R, '/v1/swap') === 1 && asked(R, '/v1/checkstate') === 0,
       'one swap for the payment, and the mint is asked nothing about the pieces first', R.circuits.map((x) => x.path.replace('/v1/', '')).join(', '));
    const entry = row(R, paid.hash);
    ok(entry.memo === 'card' && entry.card === card.key && entry.sats === 600 && !(entry.changeSats > 0),
       'its entry is a card’s: 600 kept, and no change', JSON.stringify(entry));
    // what the card was asked: read, a PIN, the payment's pieces and outputs, its one signature, and nothing after it
    const ins = card.sent.map((a) => a.slice(0, 6));
    // (the floor's waits are SPEND_ALL_SIGN commands answered "not yet": the last of them is the signature)
    ok(/^b024/.test(ins[ins.length - 1]) && ins.filter((a) => /^b024/.test(a)).length === signsFor(0) && ins.slice(-signsFor(0)).every((a) => /^b024/.test(a)),
       'the last thing the card was asked is its one signature', ins.join(' '));
  }

  /* ---- 1c: a payment with change: the card makes its own, the rest is made after the swap, and the next tap takes it ---- */
  // (eight again on purpose: the keeper set six on 2026-11-27 00:05 and changed it back to eight at about 12:35, CARD_CHANGE_PIECES)
  /* (2026-11-26: the price is 1 and the change 1,023, ten pieces, of which the card makes its eight (1,020) and this phone the 3; the 200 of
   * before left 824, five pieces, which the card now makes all of, with nothing made after the swap) */
  {
    // (a receiver of its own: the change waits on it for the card's next tap)
    const Rc = await funded({ sharedMint: H.mint, words: FOURTH }, 0);
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234' });
    // one piece of 1,024: a payment of 1 gives 1023 back, 512 + 256 + 128 + 64 + 32 + 16 + 8 + 4 + 2 + 1
    await binaryLoad(H, c, 1024, { pin: '1234' });
    const steps = [];
    Rc.trace.length = 0;
    Rc.sheet.length = 0;
    Rc.circuits.length = 0;
    c.sent.length = 0;
    const rb = await bal(Rc);
    const paid = await tap(Rc, c, (link) => Rc.W.cardPay(link, { sats: 1, pin: '1234', on: (s) => steps.push(s) }));
    const owed = Rc.W.cardOwed();
    const owedSum = owed.reduce((n, r) => n + r.sats, 0);
    const own = c.sent.filter((a) => /^b026/.test(a)).length;
    ok(paid.sats === 1 && (await bal(Rc)) === rb + 1 && c.balance() === 0 && paid.change && paid.change.sats === 1023 && paid.change.written === false,
       'a card of one piece of 1,024 pays 1, and the 1023 over it is change for the card', JSON.stringify({ sats: paid.sats, change: paid.change, card: c.balance() }));
    // (the card makes the eight largest powers of two of its change itself, SPEND_ALL_CHANGE; the 3 left is made by this phone after the swap)
    ok(own === 8 && owed.length >= 1 && owed.every((r) => r.kind === 'change' && r.card === c.key) && owedSum === 1023,
       'the card makes 1020 of it itself, in eight pieces, and all 1023 waits for its next tap as change', JSON.stringify({ own, owed: owed.map((r) => [r.kind, r.sats]) }));
    const order = Rc.trace.filter((x) => x === 'begin' || x === 'end' || x === 'error' || x === 'mint /v1/swap');
    ok(order.join(' ') === 'begin end mint /v1/swap mint /v1/swap', 'the sheet ends, then the swap is asked, then the rest of the change is made: all with the card gone', Rc.trace.join(', '));
    ok(steps.join(' ') === 'reading signing checking making done', 'the screen is told: the card is let go (checking), the change is made, and then it is done', steps.join(' '));
    ok(asked(Rc, '/v1/swap') === 2 && asked(Rc, '/v1/checkstate') === 0,
       'one swap for the payment and one for the rest of its change, and the mint is asked nothing about the pieces first', Rc.circuits.map((x) => x.path.replace('/v1/', '')).join(', '));
    const entry = row(Rc, paid.hash);
    ok(entry.memo === 'card' && entry.card === c.key && entry.sats === 1 && entry.grossSats === 1024 && entry.changeSats === 1023 && entry.changeState === 'not handed',
       'its entry is a card’s: 1 kept, what the card gave, and the change not yet handed over', JSON.stringify(entry));
    ok(/^b024/.test(c.sent[c.sent.length - 1]), 'the last thing the card was asked is its signature', c.sent.map((a) => a.slice(0, 6)).join(' '));

    /* RECEIVE: the next tap, with no PIN, finishes the change the card made itself (LOAD_CHANGE). The 3 made here are pieces, and a
     * piece goes onto a card only under its PIN: they wait for a tap with it. */
    c.sent.length = 0;
    const back = await tap(Rc, c, (link) => Rc.W.cardWrite(link, { change: true })).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    const waiting = Rc.W.cardOwed();
    ok(c.balance() === 1020 && waiting.length === 1 && waiting[0].sats === 3,
       'RECEIVE: the next tap puts on the card the 1020 it made itself, and the 3 made here waits for the PIN', JSON.stringify({ refused: back.refused, card: c.balance(), owed: waiting.map((r) => r.sats) }));
    ok(!c.sent.some((a) => /^b040/.test(a)), 'with no PIN sent');
    const rest = await tap(Rc, c, (link) => Rc.W.cardWrite(link, { pin: '1234' })).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(c.balance() === 1023 && Rc.W.cardOwed().length === 0 && row(Rc, paid.hash).changeState === 'given back' && (await bal(Rc)) === rb + 1,
       'and a tap with the PIN puts on the 3: the entry says given back, and the receiver still holds 1', JSON.stringify({ refused: rest.refused, card: c.balance(), state: row(Rc, paid.hash).changeState }));
  }

  /* ---- 1b: how long the card is held for a one-piece payment ------------------------- */
  {
    const one = newCard(H);
    await H.W.cardSetUp(one, { pin: '1234' });
    await binaryLoad(H, one, 1024, { pin: '1234' });
    R.trace.length = 0;
    one.sent.length = 0;
    const got = await tap(R, one, (link) => R.W.cardPay(link, { sats: 1024, pin: '1234' }));
    const names = { '00a4': 'select', b001: 'info', b037: 'time', b010: 'key', b015: 'auth', b016: 'record', b017: 'pieces', b01a: 'proof', b044: 'nonce', b040: 'pin',
                    b022: 'begin', b023: 'outputs', b024: 'sign' };
    const cmds = one.sent.map((a) => names[a.slice(0, 4)] || a.slice(0, 6));
    const signs = cmds.filter((x) => x === 'sign').length;
    const secs = (cmds.length - signs) * 0.06 + signs * 0.74;
    /* A till's read (no AUTH, no owner's record), the short listing and then the chosen piece's place named with its mint's proof
     * (it is proved before it is named), the sealed PIN, and the payment: its piece, this phone's outputs, one signature. */
    /* (2.3: a till learns the keys of the pieces' date by a SPEND_ALL_BEGIN that is given up, before the piece is named; and the
     * floor every payment waits is three SPEND_ALL_SIGN answered "not yet" before the one that signs) */
    const want = 'select info time key record pieces begin pieces proof nonce pin begin outputs sign';
    ok(got.sats === 1024 && cmds.filter((x, i) => !(x === 'outputs' && cmds[i - 1] === 'outputs')).join(' ') === want && signs === signsFor(0) && !cmds.includes('auth'),
       'a payment of one piece holds the card for ' + cmds.length + ' commands, ending in its one signature', cmds.join(' '));
    console.log('      held: ' + cmds.length + ' commands, the floor’s waits and one signature: about ' + secs.toFixed(1) + ' s of the card’s work (0.06 s a command, 0.74 s a signature or a wait), and then the sheet ends');
  }

  /* ---- 2: the mint refuses, and the next tap puts the money back --------------------- */
  {
    /* A card of 512, 64, 16 and 8: a copy of it pays 512 with the one piece that makes it, and the card then pays 600 with all four
     * (the only pieces that make 600), the 512 among them. */
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234' });
    await binaryLoad(H, card, 600, { pin: '1234' });
    // a limit, to see that the day stays charged
    card.tap();
    await H.W.cardSetLimit(card, { sats: 1200 });
    const before = amounts(card);
    const spentBefore = card.state.spent;
    const sheetLen = R.sheet.length;

    // a copy of the card pays 512 first, behind the till's back: the mint will call that piece spent
    const twin = card.copy();
    const R2 = await funded({ sharedMint: H.mint, words: THIRD }, 0);
    const twinPaid = await tap(R2, twin, (link) => R2.W.cardPay(link, { sats: 512, pin: '1234' }));
    ok(twinPaid.sats === 512, 'a copy of the card has paid 512 elsewhere (the mint has seen that piece spent)');

    const rb = await bal(R);
    R.trace.length = 0;
    R.circuits.length = 0;
    const steps = [];
    const refused = await tap(R, card, (link) => R.W.cardPay(link, { sats: 600, pin: '1234', on: (s) => steps.push(s) })).then(() => null, (e) => e);
    const signedFor = card.state.spent - spentBefore;
    ok(refused && refused.card === 'putback' && refused.noPutBack === true && signedFor === 600 && refused.owed === 88 && refused.lost === 512 && refused.limited === true,
       'the card pays 600 with the piece the copy spent among them, and the mint refuses it: 512 of the 600 it signed is spent, 88 is still good, and the error says so', refused && refused.message);
    ok(R.trace.filter((x) => x === 'end' || x === 'error' || x === 'mint /v1/swap').join(' ') === 'end mint /v1/swap' && R.sheet[R.sheet.length - 1] === 'end: Done. See the screen.',
       'the sheet had ended before the swap, and says nothing more now', R.trace.join(', '));
    ok(steps.join(' ') === 'reading signing checking', 'the screen was on checking with the mint', steps.join(' '));
    /* (and, first, once for the swap's own outputs: "already spent" may be this very swap delivered twice, tests/flashcard-takeback-word.js) */
    ok(asked(R, '/v1/swap') === 1 && asked(R, '/v1/restore') === 1 && asked(R, '/v1/checkstate') === 1, 'one swap, and then, with the card gone, the mint is asked for its outputs and which pieces are still good', R.circuits.map((x) => x.path.replace('/v1/', '')).join(', '));
    ok((await bal(R)) === rb && R.W.cardTaken().length === 0, 'nothing was paid, and nothing is left in the card store');
    /* (2.3: the card keeps every nonce it signed for on its paid list and never takes one back, so the 88 that are still good cannot
     * go back on it. Nothing is owed to it; they are its holder's, on the file of the card on the phone that loaded them, for the
     * take-back after their date.) */
    const owed = R.W.cardOwed();
    const burned = card.state.slots.filter((x) => x.status === 2).map((x) => ({ nonce: x.data.substr(24, 64), amount: parseInt(x.data.substr(16, 8), 16) }));
    const filed = (H.W.cardsKnown()[card.key] || {}).pieces || {};
    ok(owed.length === 0, 'nothing is owed back to the card: the pieces it signed cannot go back on it', JSON.stringify(owed.map((r) => [r.kind, r.sats])));
    ok(burned.filter((x) => x.amount !== 512).length === 3 && burned.every((x) => !!filed[x.nonce]),
       'and the 88 still good is its holder’s: each of those pieces is on the file of the card on the phone that loaded it, for after its date', JSON.stringify(burned.map((x) => x.amount)));
    ok(card.state.spent === spentBefore + 600, 'the card’s day stays charged for all it signed', String(card.state.spent - spentBefore));
    ok(card.state.slots.filter((x) => x.status === 2).length === 4, 'and its four places stay burned until it is tapped again');

    // the tap that puts it back: the places are cleared and the same pieces loaded
    const tapAgain = await tap(R, card, (link) => R.W.cardWrite(link, { pin: '1234' }));
    ok(!tapAgain.back && !tapAgain.sats && R.W.cardOwed().length === 0,
       'the next tap puts nothing back', JSON.stringify({ back: tapAgain.back, sats: tapAgain.sats }));
    const after = amounts(card);
    const lostSum = before.reduce((a, b) => a + b, 0) - after.reduce((a, b) => a + b, 0);
    // (a till frees a used place only where the mint has said every piece in them is spent: these three it has not)
    ok(lostSum === 600 && card.balance() === 0 && card.state.slots.filter((x) => x.status === 2).length === 4,
       'the card holds what it did less the 600 it signed, and its places stay used: the till cannot free a place whose piece is still good', JSON.stringify({ lost: lostSum, card: amounts(card).join('+'), burned: card.state.slots.filter((x) => x.status === 2).length }));
    ok(card.state.spent === spentBefore + 600, 'the day is as charged: loading gives it nothing back', String(card.state.spent));
    ok((await bal(R)) === rb, 'and the receiver was paid nothing');
    ok(R.sheet.filter((x) => /^error:/.test(x)).length === 0, 'no sheet of this ended in an error');
  }

  /* ---- 2b: a refusal that is not a spent piece: all of it goes back ------------------- */
  {
    card.tap();
    await H.W.cardSetLimit(card, { sats: 0 });
    const holds = card.balance();
    const rb = await bal(R);
    let swaps = 0;
    // the mint says no to the signature (the pieces are untouched at the mint)
    R.fate = (m) => { if (/\/v1\/swap$/.test(String(m.url || ''))) { swaps += 1; return JSONERR(11000, 'signature for P2PK does not verify'); } return null; };
    R.circuits.length = 0;
    const refused = await tap(R, card, (link) => R.W.cardPay(link, { sats: 600, pin: '1234' })).then(() => null, (e) => e);
    R.fate = null;
    const gone = holds - card.balance();
    ok(refused && refused.card === 'putback' && refused.noPutBack === true && gone >= 600 && refused.owed === gone && refused.lost === 0 && refused.limited === false && swaps === 1,
       'a mint that refuses the signatures leaves all it signed good, and the screen is told so, and that the card has no limit to stay charged', refused && refused.message);
    const signedOff = card.state.slots.filter((x) => x.status === 2).map((x) => x.data.substr(24, 64));
    const filed = (H.W.cardsKnown()[card.key] || {}).pieces || {};
    ok(R.W.cardOwed().length === 0 && R.W.cardTaken().length === 0 && (await bal(R)) === rb && signedOff.length > 0 && signedOff.every((n) => !!filed[n]),
       'nothing is owed back to the card and nothing was paid: what it signed is on its holder’s file of the card, for after its date', JSON.stringify({ owed: R.W.cardOwed().length, filed: signedOff.filter((n) => !!filed[n]).length + '/' + signedOff.length }));
    const put = await tap(R, card, (link) => R.W.cardWrite(link, { pin: '1234' }));
    ok(!put.back && card.balance() === holds - gone && R.W.cardOwed().length === 0, 'the next tap puts nothing back: the card holds the rest', String(card.balance()));
    // and it pays with the rest, and its change goes back at the tap after (RECEIVE)
    const left = card.balance();
    const again = await tap(R, card, (link) => R.W.cardPay(link, { sats: 600, pin: '1234' }));
    if (again.change && again.change.sats > 0 && !again.change.written) await tap(R, card, (link) => R.W.cardWrite(link, { change: true }));
    ok(again.sats === 600 && (await bal(R)) === rb + 600 && card.balance() === left - 600 && R.W.cardOwed().length === 0, 'and then pays the 600 with the pieces it still holds', JSON.stringify({ bal: (await bal(R)) - rb, card: card.balance(), was: left }));

    /* pieces the mint says it could not verify: one answer never ends the payment (review 2026-11-20, H1). The row waits,
     * marked, and is asked again; only once the mint has refused it so over days is it let go as pieces the mint did not
     * sign, and nothing is put back on the card for it */
    const rb2 = await bal(R);
    R.fate = (m) => (/\/v1\/swap$/.test(String(m.url || '')) ? JSONERR(10003, 'Proof could not be verified.') : null);
    const bad = await tap(R, card, (link) => R.W.cardPay(link, { sats: 100, pin: '1234' })).then(() => null, (e) => e);
    ok(bad && bad.card === 'waiting' && R.W.cardTaken().length === 1 && R.W.cardOwed().length === 0 && (await bal(R)) === rb2,
       'pieces the mint says once it could not verify wait, their row kept', bad && bad.card);
    for (let i = 0; i < 3; i++) await R.W.cardSettle();
    const badRows = JSON.parse(R.storage.getItem('foxy.flashcard.taken') || '[]');
    badRows.forEach((r) => { if (r.nv) r.nv.first = Date.now() - 4 * 24 * 60 * 60 * 1000; });
    R.storage.setItem('foxy.flashcard.taken', JSON.stringify(badRows));
    const badOut = await R.W.cardSettle();
    R.fate = null;
    ok(badOut.some((x) => x.state === 'bad') && R.W.cardOwed().length === 0 && R.W.cardTaken().length === 0 && (await bal(R)) === rb2,
       'refused so over days, they are let go as pieces the mint did not sign, and are not put back on a card', JSON.stringify(badOut));
    // a mint too busy to answer is not a refusal of the pieces: the row waits
    R.fate = (m) => (/\/v1\/swap$/.test(String(m.url || '')) ? '429\n' + JSON.stringify({ detail: 'slow down' }) : null);
    // a price one piece of the card makes exactly
    const small = amounts(card).pop();
    const busy = await tap(R, card, (link) => R.W.cardPay(link, { sats: small, pin: '1234' })).then(() => null, (e) => e);
    R.fate = null;
    ok(busy && busy.card === 'waiting' && R.W.cardTaken().length === 1 && R.W.cardOwed().length === 0, 'a mint that says it is too busy has not refused: the row waits, and nothing is owed back', busy && busy.card);
    await R.W.cardSettle();
    ok(R.W.cardTaken().length === 0 && (await bal(R)) === rb2 + small, 'and the next asking pays it', String((await bal(R)) - rb2));
  }

  /* ---- 2c: all of it spent: nothing to put back ------------------------------------------ */
  {
    card.tap();
    await H.W.cardAdd(card, { sats: 900, pin: '1234' });
    card.tap();
    const twin = card.copy();
    const first = await tap(R, twin, (link) => R.W.cardPay(link, { sats: 40, pin: '1234' }));
    const rb = await bal(R);
    const second = await tap(R, card, (link) => R.W.cardPay(link, { sats: 40, pin: '1234' })).then(() => null, (e) => e);
    ok(first.sats === 40 && second && second.card === 'spent' && R.W.cardOwed().length === 0 && R.W.cardTaken().length === 0 && (await bal(R)) === rb,
       'a copy that pays after the card is told the mint has the pieces spent: there is nothing to put back', second && second.card);
  }

  /* ---- 3: the answer is lost ------------------------------------------------------------ */
  {
    const Hh = await funded({}, 4000);
    const Rl = await funded({ sharedMint: Hh.mint, words: OTHER_WORDS }, 0);
    const c = newCard(Hh);
    await Hh.W.cardSetUp(c, { pin: '1234' });
    // one piece of 1,024: a payment of 100 gives 924 back, six pieces, all made by the card itself since 2026-11-26 (the four largest, 912, before)
    await binaryLoad(Hh, c, 1024, { pin: '1234' });
    const real = Rl.mint.handle.bind(Rl.mint);
    // the mint makes the swap and the answer never arrives, and the mint is out of reach after it
    Rl.fate = (m) => {
      if (!/\/v1\/swap$/.test(String(m.url || ''))) return null;
      real(m);
      Rl.deaf = true;
      return '0\n';
    };
    Rl.circuits.length = 0;
    Rl.sheet.length = 0;
    const lost = await tap(Rl, c, (link) => Rl.W.cardPay(link, { sats: 100, pin: '1234' })).then(() => null, (e) => e);
    Rl.fate = null;
    ok(lost && lost.card === 'waiting' && lost.id, 'the answer is lost: that is not a refusal, it is waiting', lost && lost.message);
    ok(Rl.sheet.filter((x) => /^end:/.test(x)).length === 1 && Rl.sheet.filter((x) => /^error:/.test(x)).length === 0, 'the sheet had ended before it, and says nothing now');
    ok(Rl.W.cardTaken().length === 1 && Rl.W.cardOwed().length === 0, 'the signed pieces stay in the card store, and nothing is owed back');
    ok(JSON.parse(Rl.storage.getItem('foxy.cashu.swaps') || '[]').length === 1, 'and the swap record is kept for the wallet’s own recovery');
    ok((await bal(Rl)) === 0, 'nothing is counted yet');
    // the connection comes back: the wallet’s own recovery finds the swap, and the card’s row is closed
    Rl.deaf = false;
    const signedWorth = 1024 - c.balance();
    await Rl.W.recoverSwaps();
    await settle();
    // (the card's own change is blinded by the card, and is not this phone's to keep)
    ok(signedWorth === 1024 && (await bal(Rl)) === signedWorth - 924 && Rl.W.cardTaken().length === 1,
       'the wallet’s own recovery finds the swap first: what the card signed, less the change it made itself, is in the pile, and the card’s row is still there to be closed', String(await bal(Rl)));
    const rows = await Rl.W.cardSettle();
    await settle();
    const owedNow = Rl.W.cardOwed();
    ok((await bal(Rl)) === 100 && Rl.W.cardTaken().length === 0 && JSON.parse(Rl.storage.getItem('foxy.cashu.swaps') || '[]').length === 0
       && rows.length === 1 && rows[0].state === 'paid' && rows[0].change === 924
       && owedNow.length >= 1 && owedNow.every((r) => r.kind === 'change' && r.card === c.key) && owedNow.reduce((n, r) => n + r.sats, 0) === rows[0].change,
       'on the next connection it is found: the receiver keeps 100, the over-payment is made into change for the card, and the row and the record are gone',
       JSON.stringify({ bal: await bal(Rl), rows, owed: owedNow.map((r) => [r.kind, r.sats]) }));
    const entries = history(Rl).filter((e) => e.hash === lost.id);
    ok(entries.length === 1 && entries[0].memo === 'card' && entries[0].card === c.key && entries[0].state === 'success' && entries[0].sats === 100
       && entries[0].grossSats === signedWorth && entries[0].changeState === 'not handed',
       'with one entry, a card’s: 100 kept, the change owed to the card', JSON.stringify(entries.map((e) => [e.memo, e.state, e.sats, e.grossSats, e.changeState])));
    ok(asked(Rl, '/v1/swap') >= 1 && c.balance() === 1024 - signedWorth, 'and the card was not asked for anything again', String(c.balance()));
    // its next tap takes the change it made itself, with no PIN (and a tap with the PIN, which finds nothing more)
    c.tap();
    const back = await Rl.W.cardWrite(c, { change: true }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    c.tap();
    const back2 = await Rl.W.cardWrite(c, { pin: '1234' }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(c.balance() === 1024 - signedWorth + rows[0].change && Rl.W.cardOwed().length === 0,
       'and the card’s next taps receive it', JSON.stringify({ card: c.balance(), refused: back.refused || back2.refused }));

    // an answer that never came because the request never got there: the next asking makes the swap
    const c2 = newCard(Hh);
    await Hh.W.cardSetUp(c2, { pin: '1234' });
    c2.tap();
    await Hh.W.cardAdd(c2, { sats: 500, pin: '1234' });
    const Rm = await funded({ sharedMint: Hh.mint, words: THIRD }, 0);
    Rm.fate = (m) => (/\/v1\/swap$/.test(String(m.url || '')) ? (Rm.deaf = true, '0\n') : null);
    const never = await tap(Rm, c2, (link) => Rm.W.cardPay(link, { sats: 50, pin: '1234' })).then(() => null, (e) => e);
    Rm.fate = null;
    Rm.deaf = false;
    ok(never && never.card === 'waiting' && Rm.W.cardTaken().length === 1, 'a request that never got there is waiting too');
    const settled = await Rm.W.cardSettle();
    await settle();
    ok(settled.length === 1 && settled[0].state === 'paid' && (await bal(Rm)) === 50 && Rm.W.cardTaken().length === 0, 'and is made when the wallet asks again', JSON.stringify(settled));
  }

  /* ---- 4: a till with no route is as it was ----------------------------------------------- */
  {
    const Hh = await funded({}, 3000);
    const Ro = await funded({ sharedMint: Hh.mint, words: OTHER_WORDS }, 0);
    const c = newCard(Hh);
    await Hh.W.cardSetUp(c, { pin: '1234' });
    c.tap();
    await Hh.W.cardAdd(c, { sats: 2000, pin: '1234' });
    offline(Ro.W);
    Ro.trace.length = 0;
    Ro.sheet.length = 0;
    Ro.circuits.length = 0;
    const steps = [];
    const got = await tap(Ro, c, (link) => Ro.W.cardPay(link, { sats: 592, pin: '1234', offline: true, on: (s) => steps.push(s) }));
    ok(got.kept === true && got.sats === 592 && Ro.W.cardKeptWaiting().length === 1 && Ro.W.trustedWaiting().length === 0 && Ro.W.cardTaken().length === 0,
       'with no route a card’s payment is proved, signed over to this phone and kept for the mint');
    ok(Ro.trace.join(' ') === 'begin end' && Ro.sheet[Ro.sheet.length - 1] === 'end: Done. See the screen.', 'the mint is never asked, and the sheet ends once, at the end', Ro.trace.join(', '));
    ok(steps.join(' ') === 'reading signing done', 'the screen is told reading, signing, done: there is no mint to wait for', steps.join(' '));
    ok(Ro.circuits.length === 0 && Ro.refusedAfterEnd === 0, 'no request of any kind went out');
    online(Ro.W);
  }

  /* ---- 5: a card held on purpose is held ----------------------------------------------------- */
  {
    const Hh = await funded({}, 3000);
    const c = newCard(Hh);
    await Hh.W.cardSetUp(c, { pin: '1234' });
    c.tap();
    await Hh.W.cardAdd(c, { sats: 1000, pin: '1234' });
    Hh.trace.length = 0;
    Hh.sheet.length = 0;
    const steps = [];
    const took = await tap(Hh, c, (link) => Hh.W.cardWithdraw(link, { pin: '1234', hold: true, on: (s) => steps.push(s) }));
    ok(took.sats === 1000 && took.card && took.card.balance === 0, 'a withdrawal that holds the card reads it again at the end', JSON.stringify({ sats: took.sats }));
    const at = Hh.trace.indexOf('mint /v1/swap'), end = Hh.trace.indexOf('end');
    ok(at > 0 && end > at && steps.join(' ') === 'reading signing mint done', 'and the sheet stays until after the swap', Hh.trace.join(', ') + ' / ' + steps.join(' '));

    // not held: the owner’s withdrawal lets the card go, and does not read it again
    c.tap();
    await Hh.W.cardAdd(c, { sats: 500, pin: '1234' });
    Hh.trace.length = 0;
    Hh.sheet.length = 0;
    Hh.circuits.length = 0;
    const out = await tap(Hh, c, (link) => Hh.W.cardWithdraw(link, { pin: '1234' }));
    /* (the holder's own taking-off asks the mint first which pieces are spent, with the card held and before it signs: one spent piece
     * would have the mint refuse the whole of the card's one signature) */
    ok(out.sats === 500 && Hh.trace.filter((x) => x === 'begin' || x === 'end' || /^mint /.test(x)).join(', ') === 'begin, mint /v1/checkstate, end, mint /v1/swap'
       && asked(Hh, '/v1/checkstate') === 1 && asked(Hh, '/v1/swap') === 1,
       'a withdrawal that does not hold asks the mint which pieces are spent before the card signs, lets the card go once it has signed, and does not read the card again', Hh.trace.join(', '));
    /* What its result carries for the holder's screen is the card as the tap knew it, worked out from the read at its start and not read again: no
     * pieces left, and the balance the card has. */
    ok(out.card && out.card.balance === 0 && out.card.pieces.length === 0 && out.card.key === c.key && c.balance() === 0 && out.card.info.unspent === 0,
       'its result carries the card as the tap knew it: worked out from the read at the start, and with nothing left on it', JSON.stringify(out.card && { balance: out.card.balance, pieces: out.card.pieces.length }));

    // (1,024 and 512, paid whole: no change)
    // the card leaves as it is asked to sign: nothing signed, nothing paid, nothing owed, and the sheet says so
    await binaryLoad(Hh, c, 1536, { pin: '1234' });
    let b0 = await bal(Hh);
    Hh.sheet.length = 0;
    const left = await tap(Hh, c, (link) => { c.leaveAtSignature(1); return Hh.W.cardPay(link, { sats: 1536, pin: '1234' }); }).then(() => null, (e) => e);
    ok(left && left.card === 'interrupted' && left.resumable === true && Hh.W.cardOwed().length === 0 && c.balance() === 1536 && c.state.slots.every((x) => x.status !== 2)
       && (await bal(Hh)) === b0 && Hh.sheet.some((x) => /^error:/.test(x)),
       'a card that leaves as it is asked to sign: it signed nothing and holds all it did, nothing is owed, and the sheet says it left too soon',
       JSON.stringify({ card: left && left.card, bal: c.balance(), sheet: Hh.sheet }));
    c.sent.length = 0;
    const paidNow = await tap(Hh, c, (link) => Hh.W.cardPay(link, { sats: 1536, pin: '1234' }));
    ok(paidNow.sats === 1536 && c.balance() === 0 && c.sent.filter((a) => /^b024/.test(a)).length === signsFor(c.sent.filter((a) => /^b026/.test(a)).length) && (await bal(Hh)) === b0 + 1536 && Hh.W.cardAskedOpen() === 0,
       'and its next tap pays it with one signature', JSON.stringify({ sats: paidNow.sats, ins: c.sent.map((a) => a.slice(0, 6)) }));
    // the card signs, and leaves before its answer: the signature is asked for again at its next tap (SPEND_ALL_AGAIN)
    await binaryLoad(Hh, c, 1536, { pin: '1234' });
    b0 = await bal(Hh);
    Hh.sheet.length = 0;
    const half = await tap(Hh, c, (link) => { c.loseSignature(1); return Hh.W.cardPay(link, { sats: 1536, pin: '1234' }); }).then(() => null, (e) => e);
    ok(half && half.card === 'interrupted' && half.resumable === true && Hh.W.cardOwed().length === 0 && Hh.W.cardAskedOpen() === 1 && (await bal(Hh)) === b0
       && Hh.sheet.some((x) => /^error:/.test(x)),
       'a card that leaves after it signed and before its answer: nothing paid yet, the signature waits to be asked for again, nothing owed back, and the sheet says it left too soon',
       JSON.stringify({ card: half && half.card, asked: Hh.W.cardAskedOpen(), sheet: Hh.sheet }));
    c.sent.length = 0;
    const again = await tap(Hh, c, (link) => Hh.W.cardPay(link, { sats: 1536, pin: '1234' }));
    ok(again.sats === 1536 && Hh.W.cardAskedOpen() === 0 && c.sent.some((a) => /^b025/.test(a)) && !c.sent.some((a) => /^b02[24]/.test(a))
       && (await bal(Hh)) === b0 + 1536,
       'and its next tap asks the card for the signature it gave, signs nothing new, and the payment is made', JSON.stringify({ sats: again.sats, ins: c.sent.map((a) => a.slice(0, 6)) }));
  }

  /* ---- 6: the road to the mint is opened as the sheet opens ----------------------------------- */
  {
    const Hh = await funded({}, 3000);
    const c = newCard(Hh);
    await Hh.W.cardSetUp(c, { pin: '1234' });
    c.tap();
    await Hh.W.cardAdd(c, { sats: 1000, pin: '1234' });
    // a page that opens a circuit ahead of time, and has not opened one yet
    const Rw = page({ sharedMint: Hh.mint, words: OTHER_WORDS, spare: true });
    Rw.W._spareAfterMs = 86400000;
    await Rw.W.connect(MINT, null, null, { remember: true });
    await Rw.W.primeLocks();
    ok(!Rw.W._spare(), 'a phone with no circuit made ready');
    Rw.circuits.length = 0;
    Rw.trace.length = 0;
    const paid = await tap(Rw, c, (link) => Rw.W.cardPay(link, { sats: 100, pin: '1234' }), { warm: true });
    const keysets = Rw.circuits.filter((x) => x.path === '/v1/keysets');
    const swap = Rw.circuits.filter((x) => x.path === '/v1/swap')[0];
    ok(paid.sats === 100 && keysets.length >= 1 && Rw.trace.indexOf('mint /v1/keysets') < Rw.trace.indexOf('begin'),
       'the mint is asked for its keysets on a new circuit before the sheet opens, not after the card has signed', Rw.trace.slice(0, 4).join(', '));
    ok(!!swap && !!keysets[0] && swap.circuit === keysets[0].circuit && swap.circuit.length > 0,
       'and the swap leaves on that circuit', JSON.stringify({ swap: swap && swap.circuit.slice(0, 8), warm: keysets[0] && keysets[0].circuit.slice(0, 8) }));

    // a tap that only reads does not open one
    const Rr = page({ sharedMint: Hh.mint, words: OTHER_WORDS, spare: true });
    Rr.W._spareAfterMs = 86400000;
    await Rr.W.connect(MINT, null, null, { remember: true });
    Rr.circuits.length = 0;
    Rr.nfc = c;
    c.tap();
    await Rr.W.cardSession('Hold the card to the top of the phone', (link) => Rr.W.cardLook(link));
    await settle();
    ok(!Rr.W._spare(), 'a tap that only reads a card opens no circuit ahead of time', Rr.circuits.map((x) => x.path).join(', '));
  }

  /* ---- 7: change the mint did not make is made at the next connection --------------------- */
  const sum = (rows) => rows.reduce((n, r) => n + r.sats, 0);
  const allChange = (rows, key) => rows.length >= 1 && rows.every((r) => r.kind === 'change' && r.card === key);
  {
    const Hd = await funded({}, 3000);
    const Rd = await funded({ sharedMint: Hd.mint, words: OTHER_WORDS }, 0);
    const c = newCard(Hd);
    await Hd.W.cardSetUp(c, { pin: '1234' });
    /* One piece of 1,024: a payment of 1 gives 1023 back. The card makes 1020 of it itself (512 down to 4) in the payment's
     * own swap; the 3 left is made after it, by a second swap. */
    await binaryLoad(Hd, c, 1024, { pin: '1234' });
    // the payment's swap goes through; the one that makes the rest of its change is refused
    let swaps = 0;
    Rd.fate = (m) => { if (/\/v1\/swap$/.test(String(m.url || ''))) { swaps += 1; if (swaps === 2) return JSONERR(11000, 'not now'); } return null; };
    const paid = await tap(Rd, c, (link) => Rd.W.cardPay(link, { sats: 1, pin: '1234' }));
    Rd.fate = null;
    await settle();
    const due = Rd.W.cardDue();
    const own0 = Rd.W.cardOwed();
    /* (the change the result says is what the next tap can take: the card's own 1020, which it finishes with no PIN; the 3 not made is
     * due, and is made at the next connection) */
    ok(paid.sats === 1 && paid.change && !paid.change.unmade && paid.change.written === false && paid.change.sats === 1020 && allChange(own0, c.key) && sum(own0) === 1020
       && due.length === 1 && due[0].sats === 3 && due[0].card === c.key,
       'a payment whose change the mint did not make stands: the card’s own 1020 is owed to it and is what its next tap takes, and the 3 is written down as due to the card',
       JSON.stringify({ change: paid.change, owed: own0.map((r) => [r.kind, r.sats]), due }));
    const e0 = row(Rd, paid.hash);
    ok((await bal(Rd)) === 4 && e0.sats === 4 && e0.changeState === 'never sent',
       'until it is made the receiver holds 4 (the 1 and the 3), and its entry says what it holds', JSON.stringify({ bal: await bal(Rd), sats: e0.sats, state: e0.changeState }));
    // the next connection
    const tried = await Rd.W.cardDueRetry();
    await settle();
    const e1 = row(Rd, paid.hash);
    const owed = Rd.W.cardOwed();
    ok(tried.length === 1 && tried[0].state === 'made' && Rd.W.cardDue().length === 0 && allChange(owed, c.key) && sum(owed) === 1023,
       'the next connection makes it, owed to the card like any change', JSON.stringify({ tried, owed: owed.map((r) => [r.kind, r.sats]) }));
    ok((await bal(Rd)) === 1 && e1.sats === 1 && e1.changeState === 'not handed',
       'and the receiver is back to the 1 it was paid, its entry the same', JSON.stringify({ bal: await bal(Rd), sats: e1.sats, state: e1.changeState }));
    const back = await tap(Rd, c, (link) => Rd.W.cardWrite(link, { change: true })).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(c.balance() === 1020 && sum(Rd.W.cardOwed()) === 3, 'and the card’s next tap receives what it made itself, with no PIN', JSON.stringify({ refused: back.refused, card: c.balance() }));
    const back2 = await tap(Rd, c, (link) => Rd.W.cardWrite(link, { pin: '1234' })).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(c.balance() === 1023 && Rd.W.cardOwed().length === 0 && row(Rd, paid.hash).changeState === 'given back',
       'and a tap with the PIN the 3 made here: the entry says given back', JSON.stringify({ refused: back2.refused, card: c.balance() }));
    ok((await Rd.W.cardDueRetry()).length === 0, 'with nothing left to try');
  }

  /* ---- 7b: the change's answer is lost: the recovery finds it, and it goes to the card ------- */
  {
    const Hd = await funded({}, 3000);
    const Rd = await funded({ sharedMint: Hd.mint, words: OTHER_WORDS }, 0);
    const c = newCard(Hd);
    await Hd.W.cardSetUp(c, { pin: '1234' });
    // one piece of 1,024, as above: the card makes 1020 of the 1023 itself, and the 3 is the second swap's
    await binaryLoad(Hd, c, 1024, { pin: '1234' });
    const real = Rd.mint.handle.bind(Rd.mint);
    let swaps = 0;
    // the mint makes the change, its answer never comes, and the mint is out of reach after it
    // (with the mint still in reach, the wallet's own swap finds the answer at once, and the change is owed as usual)
    Rd.fate = (m) => {
      if (!/\/v1\/swap$/.test(String(m.url || ''))) return null;
      swaps += 1;
      if (swaps !== 2) return null;
      real(m);
      Rd.deaf = true;
      return '0\n';
    };
    const paid = await tap(Rd, c, (link) => Rd.W.cardPay(link, { sats: 1, pin: '1234' }));
    Rd.fate = null;
    await settle();
    ok(paid.sats === 1 && paid.change && !paid.change.unmade && paid.change.sats === 1020 && Rd.W.cardDue().length === 1 && Rd.W.cardDue()[0].sats === 3
       && allChange(Rd.W.cardOwed(), c.key) && sum(Rd.W.cardOwed()) === 1020,
       'a payment whose change answer was lost stands: the card’s own change is owed to it, and the rest is due', JSON.stringify({ change: paid.change, due: Rd.W.cardDue() }));
    ok(row(Rd, paid.hash).changeState === 'making', 'and its entry is left for the recovery to finish', row(Rd, paid.hash).changeState);
    const early = await Rd.W.cardDueRetry();
    ok(early.length === 1 && early[0].state === 'waiting' && sum(Rd.W.cardOwed()) === 1020, 'while the swap is still being asked about, nothing is made twice', JSON.stringify(early));
    Rd.deaf = false;
    await Rd.W.recoverSwaps();
    await settle();
    const tried = await Rd.W.cardDueRetry();
    await settle();
    const owed = Rd.W.cardOwed();
    const tags = Rd.W.tagsFor(paid.hash) || {};
    ok(tried.length === 1 && tried[0].state === 'made' && allChange(owed, c.key) && sum(owed) === 1023 && !tags.changeToken && !tags.owedChange,
       'the recovery finds the change, and it is owed to the card, not left as a code on the payment', JSON.stringify({ tried, owed: owed.map((r) => [r.kind, r.sats]), tags }));
    ok((await bal(Rd)) === 1 && row(Rd, paid.hash).sats === 1, 'the receiver holds the 1 it was paid', String(await bal(Rd)));
    const back = await tap(Rd, c, (link) => Rd.W.cardWrite(link, { change: true })).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    const back2 = await tap(Rd, c, (link) => Rd.W.cardWrite(link, { pin: '1234' })).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(c.balance() === 1023 && Rd.W.cardOwed().length === 0, 'and the card’s next taps receive it, the 3 made here under the PIN', JSON.stringify({ card: c.balance(), refused: back.refused || back2.refused }));
  }

  console.log('\n' + (failed ? failed + ' flashcard-release check(s) failed' : 'all flashcard-release checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
