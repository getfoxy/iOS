'use strict';
/* flashcard-claim-money.js — a card with money on it is not connected to a phone (Cashu Card 2.3), and an empty one is, as its own.
 *
 *     node tests/flashcard-claim-money.js
 *
 * A card with a PIN and no owner is a holder's with no phone. A card of 2.3 takes a claim in its first set-up alone (the model of the
 * card, tests/flashcard-card.js), so CONNECT TO PHONE resets it by its PIN and sets it up again as this phone's, which a card holding
 * money cannot be. So a card with money on it, or change owed to it, is refused before anything is sent; and an empty one, once
 * connected, is this phone's like any card it set up: its record names this phone's refund key and every piece put on it is locked
 * with that key's key for its date.
 *
 * What is held to here:
 *   - a card with money on it is refused (`has-money`), and nothing is sent to it: no PIN, no reset, no claim, its money as it was;
 *   - a card owed change is refused the same way;
 *   - the screens: CONNECT TO PHONE on a card with money on it says to spend or move it first, before any PIN;
 *   - spent to nothing at a till and connected, its first top-up is made with this phone's key, which its record names;
 *   - money owed to it after a top-up cut short goes on at the next tap, though a row for some other card waits at another mint;
 *   - the books add up (the harness asks, as it asks every suite).
 */
const { funded, newCard, why, OTHER_WORDS } = require('./flashcard-kit');
const { appOn, until, pad, card: face, vals, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const ins = (c) => c.sent.filter((a) => a.slice(0, 2) === 'b0').map((a) => a.slice(2, 4));
// the refund key in each unspent piece's secret, and the one the card's keys for that piece's date name (keys per load)
const tagsOf = (c) => c.state.slots.filter((x) => x.status === 1).map((x) => {
  const sec = c.secretOf(c.state.slots.indexOf(x));
  try {
    const tags = JSON.parse(sec)[1].tags || [];
    const date = Number((tags.find((g) => g[0] === 'locktime') || [0, 0])[1]);
    return { refund: (tags.find((g) => g[0] === 'refund') || [0, ''])[1], want: date ? c.groupKeys(date).R : '' };
  } catch (e) { return { refund: '?', want: '' }; }
});

(async () => {
  const H = await funded({}, 20000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 20000);
  const G = await funded({ sharedMint: H.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above' }, 0);

  /* A card set up for its holder by the first phone that paid it (R): no owner, no refund key, money on it under the PIN. */
  const holders = async (sats) => {
    const c = newCard(H);
    c.tap();
    await R.W.cardSetUpFor(c, { pin: '5555' });
    c.tap();
    await R.W.cardPrepare(await R.W.cardLook(c, { short: true }), sats);
    c.tap();
    await R.W.cardWrite(c, { pin: '5555' });
    return c;
  };

  /* ---- with money on it: refused, and nothing sent ------------------------------------------------------------------ */
  {
    const c = await holders(1200);
    c.tap();
    const before = ins(c).length;
    const e = await G.W.cardClaim(c, { pin: '5555' }).then(() => null, (x) => x);
    const sent = ins(c).slice(before);
    ok(e && e.card === 'has-money' && /Spend or move the money/.test(e.message) && !c.state.owner && c.balance() === 1200
       && !sent.some((x) => x === '40' || x === '43' || x === '51'),
       'a card with money on it is refused, and no PIN, no reset and no claim is sent to it', (e && e.message) + ' / ' + sent.join());
  }

  /* ---- change owed to it: refused the same way ----------------------------------------------------------------------- */
  {
    const c = await holders(600);
    c.state.openings[0] = { state: 'pending', amount: 1, nonce: 'ab'.repeat(32) };
    c.tap();
    const before = ins(c).length;
    const e = await G.W.cardClaim(c, { pin: '5555' }).then(() => null, (x) => x);
    ok(e && e.card === 'has-money' && !c.state.owner && !ins(c).slice(before).some((x) => x === '51' || x === '43'),
       'a card owed change is refused, and nothing is reset', e && e.message);
  }

  /* ---- the screens: CONNECT TO PHONE on a card with money on it ----------------------------------------------------- */
  {
    const c = await holders(1500);
    const app = appOn(G);
    app.price = 60000;
    G.nfc = c;
    c.tap();
    app.goFlashcard();
    await until('the card to be read', () => app.state.fc && app.state.fc.key === c.key);
    const v = vals(app);
    ok(v.fcGuest && v.fcBalance === '₿ 1,500', 'a card with money on it, read as somebody else’s', v.fcBalance);
    const sentBefore = c.sent.length;
    v.fcGuestTie();
    ok(face(app) && face(app).title === 'MONEY ON THE CARD' && face(app).reason === 'Spend or move the money on this card first. Only an empty card can be tied to a phone.'
       && !pad(app) && c.sent.length === sentBefore,
       'CONNECT TO PHONE says to spend or move the money first, before any PIN, and nothing is sent', face(app) && face(app).all);
    face(app).press('CLOSE');
  }

  /* ---- spent to nothing, then connected: its first top-up is made with this phone's key ------------------------------- */
  {
    const c = await holders(300);
    c.tap();
    await H.W.cardPay(c, { sats: 300, pin: '5555' });
    ok(c.balance() === 0 && c.state.record.refund === '00'.repeat(33), 'spent to nothing at a till, a cash card', String(c.balance()));
    c.tap();
    const got = await G.W.cardClaim(c, { pin: '5555' });
    const key = (G.W.cardsKnown()[c.key] || {}).refundKey;
    ok(got.mine === true && !!c.state.owner && /^0[23]/.test(String(key)) && c.state.record.refund === key,
       'connected: this phone’s, its record naming this phone’s refund key', String(key).slice(0, 8));
    await G.W.claim((await G.W.invoice(2000, '')).hash);
    c.tap();
    await G.W.cardCheck(await G.W.cardLook(c, { mine: true, real: true }));
    await settle();
    c.tap();
    await G.W.cardAdd(c, { sats: 500, pin: '5555' });
    const tags = tagsOf(c);
    ok(c.balance() === 500 && tags.length > 0 && tags.every((x) => x.refund && x.refund === x.want),
       'its first top-up is locked with this phone’s key for each piece’s date', JSON.stringify([c.balance(), tags.slice(0, 1)]));

    /* ---- the money owed after a top-up cut short goes on at the next tap, though a row for some other card waits at another
     * mint: the first row elsewhere does not send this phone to switch while this card's own money waits here ---- */
    c.tap();
    c.leaveBefore('30', 1);
    await why(G.W.cardAdd(c, { sats: 700, pin: '5555' }));
    const owedHere = G.W.cardOwed().filter((r) => r.card === c.key);
    ok(c.balance() === 500 && owedHere.length === 1, 'a top-up cut short before its write: the pieces owed to the card here', JSON.stringify([c.balance(), owedHere.length]));
    const rows = JSON.parse(G.storage.getItem('foxy.flashcard.owed') || '[]');
    rows.push({ id: 'owed-elsewhere', card: '02' + 'ab'.repeat(32), sats: 64, kind: 'load', mint: 'https://testnut.cashu.space', at: Date.now() });
    G.storage.setItem('foxy.flashcard.owed', JSON.stringify(rows));
    const app = appOn(G);
    app.price = 60000;
    G.nfc = c;
    c.tap();
    app.goFlashcard();
    await until('the card with money owed to be read', () => app.state.fc && app.state.fc.key === c.key);
    c.tap();
    app.fcWriteAsk({});
    await settle();
    if (pad(app)) { c.tap(); pad(app).type('5555'); }
    await until('the owed money to be on the card', () => !G.W.cardOwed().some((r) => r.card === c.key) || (face(app) && face(app).title === 'A DIFFERENT MINT'));
    await settle();
    ok(!(face(app) && face(app).title === 'A DIFFERENT MINT') && c.balance() === 1200 && !G.W.cardOwed().some((r) => r.card === c.key),
       'TAP CARD writes it: a row at another mint for another card does not send this phone to switch', JSON.stringify([c.balance(), face(app) && face(app).title]));
    ok(G.W.cardOwed().some((r) => r.id === 'owed-elsewhere'), 'and that other row is left as it was');
    G.storage.setItem('foxy.flashcard.owed', JSON.stringify(JSON.parse(G.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r.id !== 'owed-elsewhere')));
  }

  failed += until.failed;
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
