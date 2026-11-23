'use strict';
/* flashcard-two-tap.js — RENEW, RESET, a limit's re-cut and TRANSFER never ask the mint while a card is held.
 *
 *     node tests/flashcard-two-tap.js
 *     FOXY_CARD_VERSION=3.0 node tests/flashcard-two-tap.js
 *     FOXY_CARD_VERSION=3.1 node tests/flashcard-two-tap.js
 *
 * The keeper's rule of 2026-11-21: the app never asks the mint while a card's link is open. The red team's report of 2026-11-22 (M3) found
 * RENEW, RESET (`cardEmptyAndReset`) and a limit's re-cut (`cardSetLimit`) swapping at the mint, and asking it which pieces are spent, with
 * the card held. Here every request the mint is sent while a call of the wallet holds a card's link is counted (`ctx.heldMint`, the kit),
 * and there must be none:
 *
 *   1  RENEW is two taps: the first signs and lets go, the mint swaps and the new pieces are made with no card held, the second writes them;
 *   2  with no fresh word of the mint's on the card's pieces the first tap signs nothing (`check-first`), and the mint is asked once it is let go;
 *   3  a RENEW whose second tap never comes leaves the pieces owed to the card, and any later write puts them on;
 *   4  RESET is one tap: the card signs all it holds, is reset, and only then, let go, is the money swapped in;
 *   5  a RESET cut short after the card signed: the money is swapped in all the same, and the next tap resets the empty card;
 *   6  a limit's re-cut is two taps: the limit and the signatures in the first, the pieces cut under it written in the second;
 *   7  TRANSFER is two taps: the first signs and lets go, the Lightning crossing and the new pieces with no card held, the second writes;
 *   8  WITHDRAW ALL from the card's screen: the mint's word had before the tap, and nothing asked while the card is held;
 *   9  WITHDRAW TO another mint: the list's quotes still on their way when the card is tapped wait until it is let go, and the crossing after.
 */
const { funded, newCard, wordFirst, MINT, MINT2 } = require('./flashcard-kit');
const { appOn, until, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const VERSION = process.env.FOXY_CARD_VERSION || '2.3';

/* A holder (H) and a card set up with a PIN of 1234, `sats` on it (2,000 unless said). */
async function world(sats, second) {
  const H = await funded(second ? { second: true } : {}, 20000);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: sats || 2000, pin: '1234' });
  card.tap();
  H.heldMint.length = 0;
  return { H, W: H.W, card };
}
// what the card holds, as its owner reads it (no mint is asked: a read)
const onCard = async (W, card) => { card.tap(); const c = await W.cardLook(card, { mine: true }); return c.balance; };
// the mint's word on the card's pieces, with no card held, as the card's screen asks it after its read
const wordAhead = async (W, card) => { card.tap(); const c = await W.cardLook(card, { mine: true }); return W.cardWordAhead(c); };

/* WITHDRAW TO's methods (26n-card-withdraw-to.js), which the screens' kit does not carry, put on the app under test as they are written. */
function withdrawTo(a, H) {
  const fs = require('fs'), path = require('path');
  const text = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26n-card-withdraw-to.js'), 'utf8');
  const lift = (sig) => {
    const at = text.indexOf('\n  ' + sig);
    if (at < 0) throw new Error('no method ' + sig);
    let i = text.indexOf('{', at + 3 + sig.length - 1), depth = 0;
    for (; i < text.length; i++) { if (text[i] === '{') depth++; else if (text[i] === '}') { depth--; if (depth === 0) break; } }
    return text.slice(at + 3, i + 1);
  };
  const body = ['fcWdToAsk(go) {', 'fcWdLand(n, unit) {', 'fcWdQuote(to, run) {', 'fcWdCross(got, unit) {'].map(lift).join('\n');
  const Parts = new Function('window', 'return class {\n' + body + '\n};')(H.window);
  const proto = Parts.prototype;
  Object.getOwnPropertyNames(proto).filter((k) => k !== 'constructor').forEach((k) => { a[k] = proto[k].bind(a); });
  if (!a.goSwitchMint) a.goSwitchMint = () => {};
  if (!a.unitFigure) a.unitFigure = (n) => String(n);
  if (!a.mintNameOf) a.mintNameOf = (u) => String(u || '').replace(/^https?:\/\//, '');
}

(async () => {
  console.log('card software ' + VERSION);

  /* ---- 1: RENEW in two taps ------------------------------------------------------------------------------------------------- */
  {
    const { H, W, card } = await world();
    ok(await wordAhead(W, card), '1: the mint’s word on the card’s pieces is had before the tap, with no card held');
    const before = await onCard(W, card);
    H.heldMint.length = 0;
    card.tap();
    const r = await W.cardRenew(card, { pin: '1234' });
    ok(H.heldMint.length === 0, '1: the first tap asks the mint nothing while the card is held', JSON.stringify(H.heldMint));
    ok(r && r.write === true && r.amount === before, '1: it took all of it off and asks for the second tap', JSON.stringify({ amount: r && r.amount, before }));
    const owed = (r.owed || []).reduce((n, x) => n + x.amount, 0);
    ok(owed > 0 && owed <= before, '1: the pieces for the card are made and owed to it, with no card held', owed + ' of ' + before);
    ok(H.trace.some((t) => t === 'mint /v1/swap'), '1: the mint swapped what the card signed (after it was let go)');
    ok((await onCard(W, card)) === 0, '1: between the taps the card holds nothing');
    H.heldMint.length = 0;
    card.tap();
    const w = await W.cardWrite(card, { pin: '1234' });
    ok(H.heldMint.length === 0, '1: the second tap asks the mint nothing while the card is held', JSON.stringify(H.heldMint));
    ok(w && w.amount === owed && w.card && w.card.balance === owed, '1: the second tap puts it all on', JSON.stringify({ wrote: w && w.amount, owed }));
    ok(!W.cardOwed().some((x) => x.card === card.key), '1: nothing is owed to the card after it');
  }

  /* ---- 2: no fresh word: the first tap signs nothing ------------------------------------------------------------------------ */
  {
    const { H, W, card } = await world();
    const before = await onCard(W, card);
    // (a minute on from the load: what this phone wrote is no longer taken as unspent without the mint's word)
    W._cardWroteClear();
    const phone = await W.balanceSats();
    H.heldMint.length = 0;
    card.tap();
    let e = null;
    try { await W.cardRenew(card, { pin: '1234' }); } catch (x) { e = x; }
    ok(e && e.card === 'check-first' && !(e.withdrew > 0), '2: with no fresh word the tap is refused check-first, nothing taken off', e && (e.card + ' ' + e.message));
    ok(H.heldMint.length === 0, '2: and the mint is not asked while the card is held', JSON.stringify(H.heldMint));
    const checked = e && e.checking ? await e.checking : null;
    ok(!!checked && H.trace.some((t) => t === 'mint /v1/checkstate'), '2: the mint is asked once the card is let go');
    ok((await onCard(W, card)) === before && (await W.balanceSats()) === phone, '2: the card and the phone are as they were');
    H.heldMint.length = 0;
    card.tap();
    const r = await W.cardRenew(card, { pin: '1234' });
    ok(r && r.write === true && H.heldMint.length === 0, '2: the next tap goes on, with the word in hand', JSON.stringify(H.heldMint));
    card.tap();
    await W.cardWrite(card, { pin: '1234' });
  }

  /* ---- 3: the second tap never comes -------------------------------------------------------------------------------------- */
  {
    const { H, W, card } = await world();
    await wordAhead(W, card);
    card.tap();
    const r = await W.cardRenew(card, { pin: '1234' });
    const owed = (r.owed || []).reduce((n, x) => n + x.amount, 0);
    // the card goes away; a later write (NOT ON THE CARD YET's TAP CARD) puts it on
    ok(W.cardOwed().filter((x) => x.card === card.key).reduce((n, x) => n + x.amount, 0) === owed, '3: what the second tap was for is owed to the card');
    // the write cut short, then finished
    card.tap();
    card.leaveAfter(3);
    let cut = null;
    try { await W.cardWrite(card, { pin: '1234' }); } catch (x) { cut = x; }
    H.heldMint.length = 0;
    card.tap();
    const w = await W.cardWrite(card, { pin: '1234' });
    ok(H.heldMint.length === 0, '3: the later write asks the mint nothing while the card is held', JSON.stringify(H.heldMint));
    ok((await onCard(W, card)) === owed && !W.cardOwed().some((x) => x.card === card.key), '3: all of it is on the card in the end, nothing lost or twice',
       JSON.stringify({ cut: cut && cut.card, wrote: w && w.amount, owed }));
  }

  /* ---- 4: RESET in one tap, the swap after the card is let go ------------------------------------------------------------- */
  {
    const { H, W, card } = await world();
    await wordAhead(W, card);
    const before = await onCard(W, card);
    const phone = await W.balanceSats();
    H.heldMint.length = 0;
    card.tap();
    const r = await W.cardEmptyAndReset(card, { pin: '1234' });
    ok(H.heldMint.length === 0, '4: RESET asks the mint nothing while the card is held', JSON.stringify(H.heldMint));
    ok(r && r.reset === true && r.withdrew === before && !r.swapWaiting, '4: one tap: the money came off and the card is reset', JSON.stringify(r));
    const now4 = await W.balanceSats();
    ok(now4 > phone && now4 <= phone + before, '4: the money is in this phone', (now4 - phone) + ' of ' + before);
    ok(card.state.owner === null || !card.state.owner, '4: the card has no owner');
  }

  /* ---- 5: RESET cut short after the card signed --------------------------------------------------------------------------- */
  {
    const { H, W, card } = await world();
    await wordAhead(W, card);
    const before = await onCard(W, card);
    const phone = await W.balanceSats();
    H.heldMint.length = 0;
    card.tap();
    card.leaveBefore('51', 1);
    let e = null;
    try { await W.cardEmptyAndReset(card, { pin: '1234' }); } catch (x) { e = x; }
    ok(e && e.withdrew === before, '5: the reset did not happen and the money came off', e && (e.card + ' ' + e.withdrew));
    ok(H.heldMint.length === 0, '5: the mint was not asked while the card was held', JSON.stringify(H.heldMint));
    const now5 = await W.balanceSats();
    ok(now5 > phone, '5: the money was swapped into this phone all the same', String(now5 - phone));
    H.heldMint.length = 0;
    card.tap();
    const r = await W.cardEmptyAndReset(card, { pin: '1234' });
    ok(r && r.reset === true && !(r.withdrew > 0) && H.heldMint.length === 0, '5: the next tap resets the empty card', JSON.stringify(r));
  }

  /* ---- 6: a limit's re-cut in two taps ------------------------------------------------------------------------------------ */
  {
    const { H, W, card } = await world(3000);
    await wordAhead(W, card);
    const before = await onCard(W, card);
    await W.cardApprove({ label: 'set-limit', figures: ['tap'], numbers: { tap: 300 }, unit: 'sat', card: card.key, lift: true });
    H.heldMint.length = 0;
    card.tap();
    const c = await W.cardSetLimit(card, { tap: true, sats: 300, pin: '1234' });
    ok(H.heldMint.length === 0, '6: the first tap asks the mint nothing while the card is held', JSON.stringify(H.heldMint));
    ok(c && c.recut === 'owed' && c.owed && c.owed.length > 0, '6: the limit is set and the money is off, owed to the card cut under it', JSON.stringify(c && { recut: c.recut, above: c.aboveLimit }));
    const owed = c.owed.reduce((n, x) => n + x.amount, 0);
    H.heldMint.length = 0;
    card.tap();
    const w = await W.cardWrite(card, { pin: '1234' });
    ok(H.heldMint.length === 0, '6: the second tap asks the mint nothing while the card is held', JSON.stringify(H.heldMint));
    card.tap();
    const after = await W.cardLook(card, { mine: true });
    ok(w && after.balance === owed && owed <= before && W.cardAboveLimit(after) === 0, '6: the second tap puts it on, no piece above the limit',
       JSON.stringify({ wrote: w && w.amount, owed, before, above: W.cardAboveLimit(after) }));
  }

  /* ---- 7: TRANSFER in two taps --------------------------------------------------------------------------------------------- */
  {
    const { H, W, card } = await world(2000, true);
    card.tap();
    const q = await W.cardTransferQuote(await W.cardLook(card, { mine: true }), MINT2);
    await wordFirst(W, card);
    H.heldMint.length = 0;
    card.tap();
    const r = await W.cardTransfer(card, { pin: '1234', to: MINT2, most: q.fee });
    ok(H.heldMint.length === 0 && H.trace.some((t) => t === 'mint /v1/melt/bolt11'), '7: the first tap and the crossing ask no mint while the card is held', JSON.stringify(H.heldMint));
    ok(r && r.write === true && r.stage === 'owed' && r.lands === q.lands && card.state.record.mint !== MINT2, '7: the money is made for the card at the new mint, the card not yet told', JSON.stringify({ stage: r && r.stage, lands: r && r.lands, q: q.lands }));
    H.heldMint.length = 0;
    card.tap();
    const w = await W.cardWrite(card, { pin: '1234' });
    await r.visit.end();
    ok(H.heldMint.length === 0 && card.state.record.mint === MINT2 && card.balance() === q.lands && w.left === 0, '7: the second tap tells it its new mint and puts it on', JSON.stringify(H.heldMint));
  }

  /* ---- 8 and 9: WITHDRAW ALL from the card's screen, to this mint and to another --------------------------------------------- */
  for (const to of ['', MINT2]) {
    const n = to ? '9' : '8';
    const { H, W, card } = await world(2000, true);
    const a = appOn(H, { screen: 'home' });
    a.offlineNow = () => false;
    a.blockedCard = () => {};
    a.tillMints = () => [{ url: MINT }, { url: MINT2 }];
    withdrawTo(a, H);
    H.nfc = card;
    card.tap();
    a.setState({ fc: null, screen: 'flashcard', stack: ['home'] });
    a.fcRead();
    await until('the card to be read', () => a.state.fc && a.state.fc.key === card.key && !(a._fcTaps > 0));
    await settle();
    // (an hour on from that read, as far as the mint's word goes: the tap must not be the one to ask it)
    W._cardWroteClear();
    const phone = await W.balanceSats();
    H.heldMint.length = 0;
    H.trace.length = 0;
    if (to) {
      // WITHDRAW TO's list asks each other mint what the crossing costs; the card is tapped before they have answered
      a.fcWdToAsk(() => {});
      a._fcWdTo = MINT2;
      a._fcWdFee = 0;
      a.setState({ wdPick: false, screen: 'flashcard', stack: ['home'] });
    }
    card.tap();
    a.fcWithdrawRun(0, '1234');
    await until('everything to come off', () => card.balance() === 0 && !(a._fcTaps > 0));
    if (to) await until('the crossing to be made', () => a.toasts.some((t) => /^Moved /.test(t) || /not moved to/.test(t)));
    await settle();
    ok(card.balance() === 0 && H.heldMint.length === 0, n + ': WITHDRAW ALL' + (to ? ' TO another mint' : '') + ': all of it off, and no mint asked while the card was held',
       JSON.stringify({ held: H.heldMint, card: card.balance() }));
    if (to) {
      ok(H.trace.some((t) => /melt\/quote/.test(t)) && H.trace.some((t) => /mint\/quote/.test(t)) && a.toasts.some((t) => /^Moved /.test(t)),
         n + ': the list\u2019s quotes and the crossing were made all the same, with the card let go', JSON.stringify(a.toasts.slice(-2)));
    } else {
      ok((await W.balanceSats()) > phone, n + ': the money is in this phone', String((await W.balanceSats()) - phone));
    }
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
