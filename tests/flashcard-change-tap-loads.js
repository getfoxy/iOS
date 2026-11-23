'use strict';
/* flashcard-change-tap-loads.js — the change tap after a card's payment hands over the card's own change and nothing else.
 *
 *     node tests/flashcard-change-tap-loads.js
 *
 * The change tap asks the card no proof of its key (to keep the tap short) and no PIN. A card of 2.3 takes pieces (LOAD_PROOF) only
 * with its PIN given in the tap, and its answer to a load (the places it stored them in) proves nothing of the card. So in a tap with
 * no PIN only rows of the card's own change (LOAD_CHANGE, finished from its own openings) are written; any other row this phone owes
 * the card (a top-up cut short, money going back) is not sent at all, stays owed and untouched, and goes on at a tap with the PIN.
 * A device that repeats a card's public answers and says 9000 to every load is handed nothing it could strike a row off with.
 *
 * The card is the model (tests/flashcard-card.js), at a till that is a second phone.
 * And (5, red team 2026-11-22 H1) a card held to the same sheet again is asked to prove its key again: a pretend card replaying the
 * card's key gets no PIN and no piece.
 */
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

// a device that answers every public command as the real card does, and says 9000 to LOAD_PROOF (30) without passing it on
// (`liePin`: and says in GET_INFO, byte 7, that the card has no PIN)
function pretend(real, liePin) {
  const p = Object.create(real);
  p.sent = [];
  p.auth = 0;
  p.send = (apdu) => {
    const a = String(apdu).toLowerCase();
    p.sent.push(a);
    const ins = a.slice(2, 4);
    if (ins === '15') { p.auth += 1; return Promise.resolve('6d00'); }
    if (ins === '30') { const n = parseInt(a.slice(8, 10), 16) || 81; return Promise.resolve(a.slice(4, 6) === '01' ? '0a019000' : '0a'.repeat(Math.max(1, Math.round(n / 81))) + '9000'); }
    return Promise.resolve(real.send(apdu)).then((r) => (liePin && ins === '01' && /9000$/.test(r) && r.length > 18 ? r.slice(0, 14) + '00' + r.slice(16) : r));
  };
  p.tap = () => real.tap();
  return p;
}
const owedRows = (R) => R.W.cardOwed().map((r) => ({ kind: r.kind, amount: r.amount || r.sats, blind: !!r.blind, tried: !!r.tried }));

/* A card that pays a till with change owed, while that till also owes it a top-up of 300 left from a tap cut short. */
async function world() {
  const H = await funded({ feePpk: 0 }, 20000);
  const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 2000, { pin: '1234' });
  await R.W.claim((await R.W.invoice(1000, '')).hash);
  card.tap();
  const seen = await R.W.cardLook(card);
  await R.W.cardKeysAsk(card, seen, '1234');
  await R.W.cardPrepare(seen, 300);
  card.tap();
  const paid = await R.W.cardPay(card, { sats: 1000, pin: '1234' });
  return { H, R, card, paid };
}

(async () => {
  /* ---- 1: a pretend card in the change tap: handed the change alone; the 300 stays owed ------------------------------------ */
  {
    const { R, card, paid } = await world();
    const before = card.balance();
    const owedMid = owedRows(R);
    ok(paid.change && paid.change.sats > 0 && owedMid.some((r) => !r.blind && r.amount === 300), '1  (the card paid 1,000 with change owed, and the till owes it a top-up of 300)', JSON.stringify(owedMid));
    const fake = pretend(card);
    card.tap();
    const w = await R.W.cardWrite(fake, { change: true }).then((x) => ({ amount: x.amount, left: x.left, why: x.why }), (e) => ({ error: (e && e.card) || e.message }));
    const loads = fake.sent.filter((a) => a.slice(2, 4) === '30').length;
    const after = owedRows(R);
    ok(loads === 0, '1  no piece (LOAD_PROOF) is sent in a tap with no PIN', String(loads));
    ok(after.some((r) => !r.blind && r.amount === 300 && !r.tried), '1  the 300 stays owed, untouched', JSON.stringify(after));
    ok(w.why === 'pin-needed' && w.left === 1 && card.balance() === before + paid.change.sats, '1  the change goes on, and the rest is said to want the PIN', JSON.stringify(w));
    // the next tap with the PIN, on the real card: the 300 goes on
    card.tap();
    const p = await R.W.cardWrite(card, { pin: '1234' }).then((x) => x.amount, (e) => 'refused: ' + ((e && e.card) || e.message));
    ok(p === 300 && card.balance() === before + paid.change.sats + 300 && !owedRows(R).length, '1  a tap with the PIN puts the 300 on the real card', String(p));
  }

  /* ---- 2: the real card in the change tap: the same, with no load sent for it to refuse -------------------------------------- */
  {
    const { R, card, paid } = await world();
    const before = card.balance();
    card.tap();
    card.sent.length = 0;
    const w = await R.W.cardWrite(card, { change: true }).then((x) => ({ amount: x.amount, left: x.left, why: x.why }), (e) => ({ error: (e && e.card) || e.message }));
    const loads = card.sent.filter((a) => a.slice(2, 4) === '30').length;
    ok(w.amount === paid.change.sats && w.left === 1 && w.why === 'pin-needed' && loads === 0 && card.balance() === before + paid.change.sats,
       '2  the real card: its change on, the 300 left for the PIN, no load sent', JSON.stringify(Object.assign({ loads }, w)));
  }

  /* ---- 3: only the top-up owed, no change: the owner's tap with no PIN sends nothing and is refused as wanting the PIN ----------------------- */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true });
    await H.W.cardKeysAsk(card, seen, '1234');
    await H.W.cardPrepare(seen, 500);
    // the owner's own tap with its grant and no PIN (a card of 2.3 takes no piece on the grant)
    card.tap();
    card.sent.length = 0;
    const w = await H.W.cardWrite(card, { owner: true }).then((x) => ({ amount: x.amount, left: x.left, why: x.why }), (e) => ({ error: (e && e.card) || e.message, msg: e && e.message }));
    const loads = card.sent.filter((a) => a.slice(2, 4) === '30').length;
    ok(loads === 0 && w.error === 'pin-needed' && H.W.cardOwed().length === 1 && !H.W.cardOwed()[0].tried,
       '3  a top-up alone, in the owner’s tap with no PIN: nothing sent, refused as wanting the PIN, still owed and untouched', JSON.stringify(Object.assign({ loads }, w)));
  }

  /* ---- 4: a pretend card that says in this tap it has no PIN (red team 2026-11-19, main-night F2): the change alone, the 300 kept -------- */
  {
    const { R, card, paid } = await world();
    const before = card.balance();
    const fake = pretend(card, true);
    card.tap();
    const w = await R.W.cardWrite(fake, { change: true }).then((x) => ({ amount: x.amount, left: x.left, why: x.why }), (e) => ({ error: (e && e.card) || e.message }));
    const loads = fake.sent.filter((a) => a.slice(2, 4) === '30').length;
    const after = owedRows(R);
    ok(loads === 0 && after.some((r) => !r.blind && r.amount === 300 && !r.tried) && w.why === 'pin-needed' && card.balance() === before + paid.change.sats,
       '4  a device that says "no PIN" is still sent no piece: the 300 stays owed, untouched', JSON.stringify(Object.assign({ loads, owed: after }, w)));
  }

  /* ---- 5: red team 2026-11-22 H1 (p3-link-again-skips-auth.js): a load tap whose card left part way, and the same sheet held to a
   * pretend card replaying its key: the card is asked to prove its key again (AUTH), and a device that cannot is sent no PIN and no
   * piece, and nothing is struck off what is owed ------------------------------------------------------------------------------ */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: false });
    card.tap();
    const seen = await H.W.cardLook(card, { short: true });
    await H.W.cardKeysAsk(card, seen, '1234');
    card.tap();
    await H.W.cardPrepare(seen, 5000);
    const fake = pretend(card);
    let left = false;
    H.nfc = {
      tap: () => { if (!left) card.tap(); },
      send: (apdu) => {
        if (left) return fake.send(apdu);
        if (String(apdu).toLowerCase().slice(2, 4) === '30') { left = true; return Promise.reject(new Error('card lost')); }
        return card.send(apdu);
      },
    };
    card.tap();
    const before = card.balance();
    const w = await H.W.cardSession('Tap card', (link) => H.W.cardWrite(link, { pin: '1234', only: card.key }),
                                    { again: (e) => (e && e.card === 'gone' ? 'Hold for the rest.' : '') })
      .then((x) => ({ amount: x.amount, left: x.left }), (e) => ({ error: (e && e.card) || e.message }));
    H.nfc = null;
    const fakeSaid = fake.sent.map((a) => a.slice(2, 4));
    const owed = H.W.cardOwed().filter((r) => r.card === card.key).reduce((n, r) => n + (Number(r.amount) || Number(r.sats) || 0), 0);
    ok(left && fake.auth > 0 && !fakeSaid.includes('40') && !fakeSaid.includes('30') && card.balance() === before && owed === 5000,
       '5  the sheet asks for the card again: a device giving its key is asked to prove it, and is sent no PIN and no piece; the 5,000 stays owed',
       JSON.stringify(Object.assign({ auth: fake.auth, said: fakeSaid.join(' '), owed }, w)));
  }

  console.log('\n' + (failed ? failed + ' flashcard-change-tap-loads check(s) failed' : 'all flashcard-change-tap-loads checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
