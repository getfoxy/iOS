'use strict';
/* flashcard-rate-agreed.js — a Cashu Card 2.3's rate cannot be walked by a price that drifts one way at each owner's visit.
 *
 *     node tests/flashcard-rate-agreed.js
 *
 * The card's rate (sats to the dollar) weighs a payment in its other unit against its limits, the no-PIN allowance among them. At each
 * owner's visit the phone writes the rate at its own price with nobody asked (the keeper's rule), held within half and twice of the
 * card's rate now AND of the rate the keeper last agreed to: the one written at the set-up, or one a yes named (the phone's question
 * for the rate alone). A card kept before that rate was takes its rate at the first owner's read as the agreed one. Further off, the
 * card keeps its rate and its screen asks the owner; after the yes, the next read writes that rate and makes it the agreed one.
 *
 * Every price here is one the wallet's price check takes ($5,000 to $1,000,000), given as the screen gives it (`cardLook`'s `price`).
 * The card is the model (tests/flashcard-card.js); every owner's signature is held to the phone's rule as the phone holds it
 * (harness.js `cardGate`: CardOwner.rateKept, rateAgreed, repegged).
 */
const { funded, newCard, OTHER_WORDS, CHEAP } = require('./flashcard-kit');
const { appOn, vals } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const priceAt = (ctx, rate) => { ctx.W.lastPrice = () => ({ rate, at: Date.now(), ageMs: 0 }); };
const why = (e) => (e && e.card) || (e && e.message) || String(e);
// each visit's price: 1.9 times lower than the last, never under the price check's $5,000
const WALK = [100000, 52632, 27701, 14580, 7674, 5000, 5000];

// a card held to the phone's rule in each tap, as the sheet carries its commands
function watched(H, card) {
  const g = H.phone.gate;
  const send = card.send.bind(card);
  card.send = (a) => Promise.resolve(send(a)).then((r) => { g.saw(a, r); return r; });
  return async (fn) => { g.begin(); try { return await fn(); } finally { g.end(); } };
}
// an owner's read at `price`, the screen's way
const visit = (H, card, tap, price, more) => { card.tap(); return tap(() => H.W.cardLook(card, Object.assign({ mine: true, price }, more || {}))); };

async function dollarCard(sats) {
  const H = await funded({ feePpk: 0, units: ['sat', 'usd'] }, 200000);
  priceAt(H, 100000);
  const card = newCard(H, undefined, { floorBits: CHEAP });
  const tap = watched(H, card);
  await tap(() => H.W.cardSetUp(card, { pin: '1234', recoverable: true, unit: 'usd', hold: 'both', tapLimit: 500, noPin: 200, price: 100000 }));
  if (sats) { card.tap(); await tap(() => H.W.cardAdd(card, { sats, unit: 'sat', pin: '1234', price: 100000 })); }
  return { H, card, tap };
}

(async () => {
  /* ---- 1: a dollar card, a price that falls 1.9 times at each of five visits: the rate stops at twice the agreed --------------- */
  {
    const { H, card, tap } = await dollarCard(60000);
    const rates = [card.state.rate];
    let asked = 0;
    for (let v = 1; v <= 5; v++) {
      const c = await visit(H, card, tap, WALK[v]);
      rates.push(card.state.rate);
      if (c.rateAsk > 0) asked += 1;
    }
    ok(rates[0] === 1000 && rates[1] === 1899, '1  set up at 1,000 sats a dollar; the first visit moves it with nobody asked (an honest-sized step)', rates.join(' > '));
    ok(Math.max(...rates) <= 2000, '1  five visits walk it no further than twice the rate agreed at the set-up', rates.join(' > '));
    ok(H.phone.gate.declined.length === 0, '1  and the phone was never asked to sign past it (the page holds the same rule)', JSON.stringify(H.phone.gate.declined));
    ok(asked >= 3, '1  each visit that would go further says so, for the owner to be asked', String(asked));
    ok(Number((H.W.cardsKnown()[card.key] || {}).rateAgreed) === 1000, '1  the agreed rate is the set-up’s', String((H.W.cardsKnown()[card.key] || {}).rateAgreed));

    /* ---- 2: what that buys a thief: a payment in sats with no PIN, far past the $2 allowance, is refused ----------------------- */
    const R = await funded({ feePpk: 0, units: ['sat', 'usd'], sharedMint: H.mint, words: OTHER_WORDS }, 0);
    priceAt(R, 5000);
    card.tap();
    const paid = await R.W.cardPay(card, { sats: 20000 }).then((r) => 'paid ' + r.sats, (e) => 'refused: ' + why(e));
    ok(/^refused: pin-needed/.test(paid), '2  20,000 sats with no PIN on a $2 allowance: refused, the PIN wanted', paid);
  }

  /* ---- 3: an honest move inside half and twice: written with nobody asked, and nothing asked of the owner ------------------- */
  {
    const { H, card, tap } = await dollarCard(0);
    const c = await visit(H, card, tap, 60000);
    ok(card.state.rate === 1666 && !(c.rateAsk > 0) && H.phone.gate.declined.length === 0, '3  $100,000 to $60,000: 1,666 sats a dollar, nobody asked', String(card.state.rate));
  }

  /* ---- 4: past twice the agreed rate: kept and asked; the owner's yes writes it at the next read, and it is the agreed one now ---- */
  {
    const { H, card, tap } = await dollarCard(0);
    await visit(H, card, tap, 52632);
    const c = await visit(H, card, tap, 27701);
    ok(card.state.rate === 1899 && c.rateAsk === 3609, '4  $27,701 wants 3,609, more than twice the agreed 1,000: the card keeps 1,899 and the read asks', JSON.stringify({ rate: card.state.rate, ask: c.rateAsk }));
    // on the card's screen: an amber note, which asks the phone's own question for the rate alone, then reads the card with that rate
    const a = appOn(H, { screen: 'flashcard' });
    a.fcShow(c);
    const note = vals(a).fcNotes.filter((n) => n.text === 'This card\u2019s Bitcoin price is out of date. Press here, then tap it.')[0];
    ok(!!note, '4  the card’s screen says its Bitcoin price is out of date', vals(a).fcNotes.map((n) => n.text).join(' | '));
    const did = [];
    a.fcApprove = (op) => { did.push(op); return Promise.resolve(true); };
    a.fcRead = (open, own, after, ended, rate) => { did.push({ read: rate }); };
    if (note) { note.tap(); await new Promise((r) => setTimeout(r, 10)); }
    ok(did.length === 2 && did[0].label === 'set-limit' && did[0].rate === 3609 && !did[0].figures && did[1].read === 3609,
       '4  pressed: the phone asks “Change this card’s Bitcoin price?” for 3,609 alone, then the read writes it', JSON.stringify(did));
    // the phone's own question for the rate alone, before the tap; then the read writes it
    await H.W.cardApprove({ label: 'set-limit', rate: c.rateAsk, card: card.key });
    const after = await visit(H, card, tap, 27701, { rate: c.rateAsk });
    ok(card.state.rate === 3609 && !(after.rateAsk > 0) && H.phone.gate.declined.length === 0, '4  after the owner’s yes the next read writes 3,609, the yes signed', String(card.state.rate));
    ok(Number(H.W.cardsKnown()[card.key].rateAgreed) === 3609, '4  and it is the agreed rate now', String(H.W.cardsKnown()[card.key].rateAgreed));
    ok(card.state.tapLimit === 500 && card.state.noPinLimit === 200, '4  every figure the card’s own', JSON.stringify([card.state.tapLimit, card.state.noPinLimit]));
    await visit(H, card, tap, 14580);
    ok(card.state.rate === 6858 && H.phone.gate.declined.length === 0, '4  so a later honest step is held near it, with nobody asked', String(card.state.rate));
  }

  /* ---- 5: a card kept before an agreed rate was: the rate it holds at the first owner's read is the agreed one --------------- */
  {
    const { H, card, tap } = await dollarCard(0);
    await visit(H, card, tap, 52632);
    // as an older version left it: no agreed rate on the card's row, nor in the phone's peg
    const rows = JSON.parse(H.storage.getItem('foxy.flashcard.cards'));
    delete rows[card.key].rateAgreed;
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(rows));
    H.phone.gate.pegs.forEach((p) => { delete p.rate; });
    const rates = [card.state.rate];
    for (let v = 2; v <= 6; v++) { await visit(H, card, tap, WALK[v]); rates.push(card.state.rate); }
    ok(rates[0] === 1899 && Math.max(...rates) <= 3798 && H.phone.gate.declined.length === 0,
       '5  an older card: its rate at the first read after the update (1,899) is the agreed one, and the walk stops at twice it', rates.join(' > '));
    ok(Number(H.W.cardsKnown()[card.key].rateAgreed) === 1899, '5  kept on its row');
  }

  /* ---- 6: a bitcoin card with no figures set in dollars: the same --------------------------------------------------------- */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    priceAt(H, 100000);
    const card = newCard(H, undefined, { floorBits: CHEAP });
    const tap = watched(H, card);
    await tap(() => H.W.cardSetUp(card, { pin: '1234', recoverable: true, tapLimit: 5000, noPin: 2000, price: 100000 }));
    const rates = [card.state.rate];
    for (let v = 1; v <= 5; v++) { await visit(H, card, tap, WALK[v]); rates.push(card.state.rate); }
    ok(rates[0] === 1000 && Math.max(...rates) <= 2000 && H.phone.gate.declined.length === 0, '6  a bitcoin card, figures in sats: the rate stops at twice the agreed', rates.join(' > '));
  }

  /* ---- 7: the phone's rule alone (a page that did not hold it): a rate past twice the agreed is not signed ------------------ */
  {
    const { H, card, tap } = await dollarCard(0);
    await visit(H, card, tap, 52632);
    // the page's own copy of the agreed rate gone, and set far: the page asks for 3,609 unasked, and the phone refuses it
    const rows = JSON.parse(H.storage.getItem('foxy.flashcard.cards'));
    rows[card.key].rateAgreed = 3000;
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(rows));
    await visit(H, card, tap, 27701);
    ok(card.state.rate === 1899 && H.phone.gate.declined.length === 1, '7  the phone holds the agreed rate itself: 3,609 unasked is declined and the card keeps 1,899',
       JSON.stringify({ rate: card.state.rate, declined: H.phone.gate.declined.length }));
  }

  console.log('\n' + (failed ? failed + ' flashcard-rate-agreed check(s) failed' : 'all flashcard-rate-agreed checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
