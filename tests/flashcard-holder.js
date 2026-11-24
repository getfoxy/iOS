'use strict';
/* flashcard-holder.js — the card of a holder with no phone (Cashu Card 2.3), its set-up's screens, and CONNECT TO PHONE.
 *
 *     node tests/flashcard-holder.js
 *
 * Three parts, against the model of the card (tests/flashcard-card.js):
 *
 *   the card itself     what the model holds to, command by command: SELECT's 02 03, 6A97 on a card with no PIN, the first
 *                       set-up (from its first PIN to the next SELECT) the only time a card with no owner takes a record, the
 *                       PIN form of the limit and a claim (6A91 after it), the claim's six askings, a wrong PIN that never
 *                       blocks, the history held for ten askings, refused in a tap that paid, and no payment after it;
 *   the wallet          `cardSetUp` with the holder's two numbers, `cardSetUpFor` (the first paying phone, no owner, no key
 *                       of its own), `cardGuestLook` (VIEW AS GUEST, nothing kept) and `cardClaim` (CONNECT TO PHONE: an empty
 *                       card reset by its PIN and set up again as this phone's, keeping what its holder had);
 *   the screens         driven as a person drives them (flashcard-ui-kit.js): the owner's set-up, its PIN pads, YES and NO
 *                       and SET AMOUNT for each; SEND > FOXY CARD to a new card, which this phone sets up for its holder and does not
 *                       own; VIEW AS GUEST and TIE OWNERSHIP TO THIS PHONE; RESTORE LOST CARD; CARD at the top left of home
 *                       and HOME at the top left of the card's screen, and a swipe that does the same with nothing drawn for it,
 *                       HISTORY first in each MENU, a tap asked for every time;
 *                       and no daily limit anywhere on the card's screen.
 *
 * And the set-up's two amounts in the card's own money, on SET AMOUNT: a dollar card's in dollars only, a bitcoin card's in dollars
 * first with the screen's swap to sats, the card sent cents or sats as before. No card in this suite makes change: every payment here
 * is of exact pieces (the change a card makes for itself, mended or given up, is tests/flashcard-mend.js). */
const crypto = require('crypto');
const { funded, newCard, why, OTHER_WORDS, MINT, CARD_V, CARD_V_HEX, historyHold, resetHold } = require('./flashcard-kit');
// the seconds the line says four limits' worth holds a card: the tap's own work, then the wait past the limit (2.3, 3.0: 13; 3.1: 2 askings a limit's worth past the first, about 4)
// (a phone with no card read yet says 10 and 4, the 3.0 numbers, as `fcWaitOver` does for a card not read: those lines stay 13)
const SECS = CARD_V === '3.1' ? 4 : 13;
const HH = historyHold();
const { appOn, until, pad, card, vals, settle, keyIn, welcome, limits, speed, named, restore } = require('./flashcard-ui-kit');
// the card's limit as its face had it, which its HISTORY says now (26f-flashcard.js, `fcLimitWords`, `fcHistNotes`)
const limitOf = (a) => a.fcLimitWords(a.state.fc);

let failed = 0;
// the card's MENU, at the top right: its rows, and what LIMITS says under it (what the card pays without its PIN)
const menuOf = (v) => (v.fcMenuItems || []).map((k) => k.label).join();
const limitsSub = (v) => ((v.fcMenuItems || []).find((k) => k.label === 'LIMITS') || {}).sub || '';
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

const SELECT = '00a404000bf04341534855434152440100';
const hexOf = (pin) => Buffer.from(pin, 'latin1').toString('hex');
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
const ins = (c) => c.sent.filter((a) => a.slice(0, 2) === 'b0').map((a) => a.slice(2, 4));
const sw = (r) => String(r).slice(-4);
const card4 = (ctx) => newCard(ctx);
// SEND > FOXY CARD asks the card's PIN before any tap (every card needs its PIN to be loaded, 26f-flashcard.js `fcSendPinFirst`): typed
// here, and dropped where the card turns out to be new (its set-up asks for a PIN of its own)
const pinAhead = (a) => { const p = pad(a); if (p && p.title === 'CARD PIN') p.type('8642'); };
// whether a phone keeps any of a card's history: what it read of its log, or its receipts
const keptFor = (ctx, key) => ['foxy.flashcard.receipts', 'foxy.flashcard.logseen'].some((k) => {
  try { return !!(JSON.parse(ctx.storage.getItem(k) || '{}') || {})[key]; } catch (e) { return true; }
});

/* SET AMOUNT, while the set-up asks one of its two amounts (26j-card-wheel.js, `fcSuAmount`): which, the unit on the screen, the unit
 * the card takes, what is typed, and the line under it; `type(figure, unit)` puts a figure on it as the keypad would ('USD' a dollar
 * string, 'SATS' whole sats; the swap is the screen's own, so the unit is said), `next()` is NEXT, `skip()` SKIP under it (23-render-home-and-amount.js,
 * `amtAltTap`: `fcSuSkip`) and `back()` the round back button. */
function amt(a) {
  const s = a.state;
  if (s.screen !== 'amount' || !/^cardSu(NoPinTx|NoPin|Tap)$/.test(String(s.flow))) return null;
  return {
    flow: s.flow, unit: s.unit, cardUnit: a.fcTypedUnit(), amount: s.amount, line: a.fcSuAmountLine(),
    type(fig, unit) { a.setState({ amount: String(fig), unit: unit || s.unit }); return amt(a); },
    next() { a.fcAmountNext(); },
    skip() { a.fcSuSkip(); },
    back() { a.back(); },
  };
}

(async () => {
  const H = await funded({}, 20000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 20000);
  const G = await funded({ sharedMint: H.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above' }, 0);

  /* ======== the card itself ======================================================================================= */
  {
    const c = card4(H);
    const sel = async (x) => { x.tap(); return x.send(SELECT); };
    ok((await sel(c)) === CARD_V_HEX + '9000', 'SELECT answers ' + CARD_V_HEX.slice(0, 2) + ' ' + CARD_V_HEX.slice(2));
    c.tap();
    const seen = await H.W.cardLook(c);
    ok(seen.info.version === CARD_V && seen.info.pinFirst && seen.info.guests, 'and the phone reads it: a PIN first, and a card a holder with no phone can have', seen.info.version);

    // no PIN: 6A97 to a load, CLEAR_SPENT, a payment and a claim (a card is given its PIN before anything)
    await sel(c);
    const said = [await c.send('b0300000' + '51' + '00'.repeat(81)), await c.send('b031000001'), await c.send('b0220000' + '01' + '00'),
                  await c.send('b0430000' + '41' + '04' + '11'.repeat(64))].map(sw);
    ok(said.join() === '6a97,6a97,6a97,6a97', 'a card with no PIN answers 6A97 to a load, CLEAR_SPENT, a payment’s first step and a claim', said.join());

    /* The first set-up: from the SET_PIN that gives the card its PIN until the next SELECT. In it the card takes a record, the PIN form
     * of the limit and a claim from whoever holds it; after it none of them. */
    const rec = '00' + '00'.repeat(33) + '00'.repeat(65) + '0e' + Buffer.from('https://m.test').toString('hex');
    const setCard = 'b0320000' + (rec.length / 2).toString(16).padStart(2, '0') + rec;
    const limits = (tap, noPin) => 'b0330000' + '11' + u32(0) + u32(tap) + u32(noPin) + '07' + u32(0);
    // an owner's key as a phone makes one: a P-256 point, uncompressed
    const p256 = () => { const j = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });
      return '04' + Buffer.from(j.x, 'base64url').toString('hex') + Buffer.from(j.y, 'base64url').toString('hex'); };
    await sel(c);
    ok(sw(await c.send('b0410000' + '04' + hexOf('1234'))) === '9000' && sw(await c.send('b0400000' + '04' + hexOf('1234'))) === '9000'
       && sw(await c.send(setCard)) === '9000', 'its first PIN begins its first set-up, and in it the card takes a record');
    ok(sw(await c.send(limits(300, 50))) === '9000' && c.state.tapLimit === 300 && c.state.noPinLimit === 50 && c.state.record.limit === 0,
       'and SET_LIMIT’s PIN form: the limit on one payment and the no-PIN allowance, and no daily limit', JSON.stringify([c.state.tapLimit, c.state.noPinLimit]));
    // the claim: three askings answered keep holding, the fourth claims; another command between begins the count again
    const key = p256();
    const claim = () => c.send('b0430000' + '41' + key).then(sw);
    const firstThree = [await claim(), await claim(), await claim()];
    await c.send('b001010000');
    const again = [];
    for (let i = 0; i < 4; i++) again.push(await claim());
    // (3.0, the card program's D221: a claim right after the first set-up's record, in its own time in the field, is one asking)
    if (CARD_V !== '2.3') ok(firstThree[0] === '9000' && c.state.owner === key, 'the claim right after the set-up’s record claims at its first asking (3.0, D221)', firstThree.join());
    else ok(firstThree.every((x) => x === '6a98') && again.slice(0, 3).every((x) => x === '6a98') && again[3] === '9000' && c.state.owner === key,
       'the claim: three askings answer 6A98, keep holding, and the fourth claims (about 3 s); a GET_INFO between begins the count again', again.join());
    ok(sw(await c.send('b0220000' + '01' + '00')) === '6985', 'and no payment follows a claim in its own tap: 6985');
    await sel(c);
    await c.send('b0400000' + '04' + hexOf('1234'));
    ok(sw(await c.send(limits(1, 1))) === '6a91', 'once it has an owner the PIN form of the limit is 6A91');
    ok(sw(await c.send('b0220000' + '01' + '00')) !== '6985', 'a new tap after a claim pays as ever (the claim’s tap is over)');

    // a SELECT ends the first set-up: a card with a PIN and no owner takes no record, no PIN form of the limit and no claim after it
    const d = card4(H);
    await sel(d);
    await d.send('b0410000' + '04' + hexOf('1234'));
    await d.send('b0400000' + '04' + hexOf('1234'));
    ok(sw(await d.send(setCard)) === '9000', 'another card takes its record in its first set-up');
    await sel(d);
    await d.send('b0400000' + '04' + hexOf('1234'));
    const late = [await d.send(setCard), await d.send(limits(300, 50))].map(sw);
    const lateClaim = [];
    for (let i = 0; i < 6; i++) lateClaim.push(sw(await d.send('b0430000' + '41' + key)));
    ok(late.join() === '6a91,6a91' && lateClaim.every((x) => x === '6a91') && !d.state.owner,
       'after a SELECT the first set-up is over: a record, the PIN form of the limit and a claim are 6A91, and the card has no owner', late.concat(lateClaim).join());
    // a card with no owner never blocks its PIN: 63CX, X the wrong tries in a row, and the next try waits (6A98, keep holding)
    await sel(d);
    const wrong1 = sw(await d.send('b0400000' + '04' + hexOf('9999')));
    const waits = sw(await d.send('b0400000' + '04' + hexOf('9999')));
    ok(wrong1 === '63c1' && waits === '6a98' && d.state.pinState === 1, 'a wrong PIN on a card with no owner is 63C1, and the next try waits first (6A98): it never blocks', wrong1 + ' ' + waits);
  }

  /* ---- the history, held for -------------------------------------------------------------------------------- */
  {
    const c = card4(H);
    c.tap();
    await R.W.cardSetUpFor(c, { pin: '2468' });
    c.tap();
    await R.W.cardPrepare(await R.W.cardLook(c, { short: true }), 800);
    c.tap();
    await R.W.cardWrite(c, { pin: '2468' });
    c.tap();
    await c.send(SELECT);
    ok(sw(await c.send('b018000000')) === '6982', 'the history of a card with a PIN and no owner wants its PIN in the tap: 6982');
    await c.send('b0400000' + '04' + hexOf('2468'));
    const askings = [];
    for (let i = 0; i < HH; i++) askings.push(sw(await c.send('b018000000')));
    ok(askings.slice(0, HH - 1).every((x) => x === '6a98') && askings[HH - 1] === '9000', 'with it, six askings in a row are 6A98, keep holding, and the seventh answers (about 4 s; 3.1: two, then the third)', askings.join(' '));
    ok(sw(await c.send('b018010000')) === '9000' && sw(await c.send(SELECT)) === '9000' && sw(await c.send('b018000000')) === '6982'
       && sw(await c.send('b0400000' + '04' + hexOf('2468'))) === '9000' && sw(await c.send('b018000000')) === '9000',
       'once answered, the receipts are open in the same tap, and the log after a SELECT with the PIN given again, with no hold');
    ok(sw(await c.send('b0220000' + '01' + '00')) === '6985', 'and no payment follows a history read in its tap: 6985');
    // a GET_INFO between askings begins the count again
    c.tap();
    await c.send(SELECT);
    await c.send('b0400000' + '04' + hexOf('2468'));
    for (let i = 0; i < Math.min(4, HH - 1); i++) await c.send('b018000000');
    await c.send('b001010000');
    const after = [];
    for (let i = 0; i < HH; i++) after.push(sw(await c.send('b018000000')));
    ok(after.slice(0, HH - 1).every((x) => x === '6a98') && after[HH - 1] === '9000', 'another command between askings begins the count again', after.join(' '));
    // a tap that paid shows no history
    c.tap();
    const paid = await G.W.cardPay(c, { sats: 800, pin: '2468' });
    ok(paid.sats === 800 && c.balance() === 0, 'the card pays a till 800 exactly (no change)', String(paid.sats));
    await c.send(SELECT);
    await c.send('b0400000' + '04' + hexOf('2468'));
    ok(sw(await c.send('b018000000')) === '6985', 'and in that tap its history is refused, 6985, before any asking is counted');
  }

  /* ======== the wallet ============================================================================================ */
  {
    // the owner's set-up with the holder's two numbers: under the PIN before the claim
    const c = card4(H);
    c.tap();
    const held = [];
    const made = await H.W.cardSetUp(c, { pin: '1234', tapLimit: 2000, noPin: 400, tapUsd: 1.2, noPinUsd: 0.25, onHold: (n) => held.push(n) });
    const order = ins(c);
    const from = order.lastIndexOf('41');
    const tail = order.slice(from).filter((x) => x !== '44');
    ok(made.info.owner && made.mine === true && c.state.tapLimit === 2000 && c.state.noPinLimit === 400 && c.state.record.limit === 0,
       'set up with its two numbers: its owner is this phone, its limit on one payment 2,000 and its no-PIN allowance 400, and no daily limit');
    const claims = c.sent.filter((a) => /^b0430000/.test(a)).length;
    ok(tail.slice(0, CARD_V === '3.1' ? 4 : 5).join() === (CARD_V === '3.1' ? '41,32,33,43' : '41,40,32,33,43') && claims === (CARD_V !== '2.3' ? 1 : 4) && held.length === (CARD_V !== '2.3' ? 1 : 4),
       'in the order PIN, PIN shown, record, SET_LIMIT’s PIN form, then four askings of the claim, each told to the screen', tail.join());
    ok(H.W.cardPaceUsd(c.key) === 1.2 && H.W.cardNoPinUsd(c.key) === 0.25, 'and the dollars they were chosen in are kept, so the sats follow the price');
    const none = card4(H);
    none.tap();
    await H.W.cardSetUp(none, { pin: '1234' });
    ok(none.state.tapLimit === 0 && none.state.noPinLimit === 0 && none.state.record.limit === 0, 'and with no numbers chosen, the card has no limit and no allowance');
    // cut off before its claim: a PIN, a record and no owner, which the same set-up tried again finishes under that PIN
    const cut = card4(H);
    cut.tap();
    cut.leaveBefore('43', 1);
    ok((await why(H.W.cardSetUp(cut, { pin: '1234', tapLimit: 100 }))) === 'gone' && !cut.state.owner && cut.state.record.set && cut.state.pinState === 1,
       'a set-up cut off before its claim leaves a PIN and a record, and no owner');
    cut.tap();
    const again = await H.W.cardSetUp(cut, { pin: '1234', tapLimit: 100 });
    ok(again.mine === true && !!cut.state.owner && cut.state.tapLimit === 100, 'and the same set-up tried again finishes it, the PIN shown before it is set again');
  }
  {
    // the first paying phone: no owner, no key of its own, the money under the holder's PIN
    const c = card4(H);
    c.tap();
    const set = await R.W.cardSetUpFor(c, { pin: '5555', tapLimit: 300, noPin: 40 });
    ok(!c.state.owner && c.state.pinState === 1 && c.state.record.set && c.state.record.refund === '00'.repeat(33) && c.state.tapLimit === 300 && c.state.noPinLimit === 40,
       'set up for its holder: a PIN, a record with no refund key (a cash card), the two numbers, and no owner', JSON.stringify([c.state.owner, c.state.record.refund.slice(0, 4)]));
    ok(set.info.setUp && !set.info.owner && !ins(c).includes('43') && !R.W.cardsKnown()[c.key], 'and no claim was asked for, and this phone keeps no row for it: it cannot take it back');
    c.tap();
    ok((await why(R.W.cardSetUpFor(c, { pin: '1111' }))) === 'has-pin', 'set up once, it is not set up again for anybody');
    {
      // a card printed in EL1, its design written on the chip by the card maker (the mint "-", no refund key): set up for its holder, it keeps it
      const maker = 'b0320000' + '68' + '00' + '00'.repeat(33) + '00'.repeat(65) + '01' + '2d' + hexOf('EL1');
      const p1 = card4(H);
      await p1.send(SELECT);
      await p1.send(maker);
      p1.tap();
      await R.W.cardSetUpFor(p1, { pin: '5555', design: '001' });
      ok(p1.state.record.mint === MINT && p1.state.record.design === 'EL1' && p1.state.pinState === 1 && !p1.state.owner,
         'a card the maker wrote EL1 on, set up for its holder with the app’s 001, is at this phone’s mint and still EL1', JSON.stringify([p1.state.record.mint, p1.state.record.design]));
      // cut off after its PIN and before its record: any phone takes it up again with the PIN it has (the card keeps it, having a record)
      const p2 = card4(H);
      await p2.send(SELECT);
      await p2.send(maker);
      p2.tap();
      p2.leaveBefore('32', 1);
      ok((await why(R.W.cardSetUpFor(p2, { pin: '5555', design: '001' }))) === 'gone' && p2.state.pinState === 1 && p2.state.record.mint === '-',
         'a set-up for the holder cut off before its record leaves the PIN on the maker’s record');
      p2.tap();
      const seen2 = await G.W.cardLook(p2, { short: true });
      ok(!seen2.info.setUp && !seen2.info.hasRecord && seen2.info.recordSet && seen2.info.pinSet && seen2.design === 'EL1',
         'another phone reads it as a set-up cut short, in EL1, with no mint', JSON.stringify({ setUp: seen2.info.setUp, hasRecord: seen2.info.hasRecord }));
      p2.tap();
      /* taken up there with the PIN it has, it is finished there (a copy of the card as it stands, so the same card can be tried with another
       * PIN below) */
      const p3 = card4(H);
      await p3.send(SELECT);
      await p3.send(maker);
      p3.tap();
      p3.leaveBefore('32', 1);
      await why(R.W.cardSetUpFor(p3, { pin: '5555', design: '001' }));
      p3.tap();
      await G.W.cardSetUpFor(p3, { pin: '5555' });
      ok(p3.state.record.mint === MINT && p3.state.record.design === 'EL1' && !p3.state.owner && p3.state.pin === hexOf('5555'), 'and with the PIN it has, it is finished there, still EL1', p3.state.record.mint);
      /* with another PIN: the card is a printed card with a PIN and nothing else of anybody's (the maker's record, no owner, nothing on it),
       * which is what a PIN given on the shelf leaves too, so the card forgets it after three wrong tries in a row and takes the one typed
       * (the keeper's A of 2026-11-13, red team 2026-11-19) */
      p2.tap();
      const other = await G.W.cardSetUpFor(p2, { pin: '7777' }).then(() => 'set up', (e) => why(Promise.reject(e)));
      ok(other === 'set up' && p2.state.pin === hexOf('7777') && p2.state.record.mint === MINT && p2.state.record.design === 'EL1' && !p2.state.owner,
         'taken up there with another PIN, the PIN it was given before its record went on is forgotten, and it is set up under the new one', String(other));
    }
    c.tap();
    await R.W.cardPrepare(await R.W.cardLook(c, { short: true }), 1200);
    c.tap();
    const w = await R.W.cardWrite(c, { pin: '5555' });
    ok(w.card.balance === 1200 && w.card.pieces.every((p) => p.date === 0), 'the money goes on under the holder’s PIN, in pieces with no date: nobody can take them back', String(w.card.balance));
    c.tap();
    const look = await R.W.cardLook(c, { mine: true });
    ok(look.mine !== true && !R.W.cardIsMine(look), 'and read by that phone afterwards, the card is not its own');

    // VIEW AS GUEST, on a third phone: the history, held for, and nothing of it kept
    c.tap();
    const asked = [];
    const g = await G.W.cardGuestLook(c, { pin: '5555', onHold: (n) => asked.push(n) });
    ok(g.guest && g.balance === 1200 && g.log && g.log.last.length >= 1 && g.receipts && g.receipts.guest && asked.length === HH && g.tap.limit === 300,
       'VIEW AS GUEST: the PIN, seven askings told to the screen, the log, the receipts and the limit on one payment', JSON.stringify([asked.length, g.log.last.length, g.tap.limit]));
    ok(!keptFor(G, c.key), 'and the guest’s phone keeps none of it');
    c.tap();
    ok((await why(G.W.cardGuestLook(c, { pin: '0000' }))) === 'wrong-pin', 'a wrong PIN is the card’s own refusal, with its tries');
    c.tap();
    const sentBefore = c.sent.length;
    ok((await why(G.W.cardClaim(c, { pin: '5555' }))) === 'has-money' && !c.state.owner
       && !c.sent.slice(sentBefore).some((a) => /^b0(40|43|51)/.test(a)) && c.balance() === 1200,
       'CONNECT TO PHONE of a card with money on it is refused before anything is asked: no PIN, no reset, no claim, the money as it was',
       c.sent.slice(sentBefore).map((a) => a.slice(2, 4)).join());
    // the card emptied at a till, exactly; then claimed: reset by its PIN, set up again under it as it was, and claimed
    c.tap();
    await H.W.cardPay(c, { sats: 1200, pin: '5555' });
    const was = { mint: c.state.record.mint, unit: c.state.record.unit, design: c.state.record.design, tap: c.state.tapLimit, noPin: c.state.noPinLimit, key: c.key };
    ok(c.balance() === 0 && was.tap === 300 && was.noPin === 40, 'emptied at a till, its limit on one payment 300 and its allowance 40', JSON.stringify(was));
    c.tap();
    const held = [];
    const claimFrom = c.sent.length;
    const mineNow = await G.W.cardClaim(c, { pin: '5555', onHold: (n) => held.push(n) });
    const row = G.W.cardsKnown()[c.key];
    const claimAsked = c.sent.slice(claimFrom).filter((a) => /^b0430000/.test(a)).length;
    // 3.1: the reset held for 4, the claim for all 4 askings (the card had a PIN before its reset: D234, with D236's hadPin), the history 3
    ok(mineNow.mine === true && !!c.state.owner && c.sent.some((a) => /^b05100ad/.test(a))
       && (CARD_V === '3.1' ? held.length === resetHold() + 4 + historyHold() && claimAsked === 4 : held.length >= 6),
       'emptied, it is tied to the phone: reset by its PIN, held for, then claimed in its first set-up (3.1: the claim held for all four askings)', JSON.stringify([held.length, claimAsked, !!c.state.owner]));
    ok(c.state.pin === hexOf('5555') && c.state.record.mint === was.mint && c.state.record.unit === was.unit && c.state.record.design === was.design,
       'set up again under the same PIN, at the mint, in the unit and the design it had', JSON.stringify([c.state.record.mint, c.state.record.unit, c.state.record.design]));
    ok(c.state.tapLimit === was.tap && c.state.noPinLimit === was.noPin && c.state.record.limit === 0,
       'and with the holder’s numbers as they were: 300 on one payment, 40 with no PIN, no daily limit', JSON.stringify([c.state.tapLimit, c.state.noPinLimit]));
    ok(/^0[23]/.test(c.state.record.refund) && row && row.refundKey === c.state.record.refund,
       'and given that phone’s refund key: its money can be taken back from now on', c.state.record.refund.slice(0, 6));
    c.tap();
    ok((await why(G.W.cardGuestLook(c, { pin: '5555' }))) === 'has-owner', 'a card with an owner has no guest view: its history is its owner’s');
    // a claim cut short after the reset and its new PIN, before the claim itself: the next CONNECT TO PHONE finishes it under the same PIN
    {
      const k = card4(H);
      k.tap();
      await R.W.cardSetUpFor(k, { pin: '4321', tapLimit: 500, noPin: 60 });
      k.tap();
      ok((await why(G.W.cardClaim(k, { pin: '9999' }))) === 'wrong-pin' && !k.sent.some((a) => /^b05100ad/.test(a)) && k.state.tapLimit === 500,
         'a wrong PIN: the card’s own refusal, and nothing reset');
      k.tap();
      k.leaveBefore('43', 1);
      ok((await why(G.W.cardClaim(k, { pin: '4321' }))) === 'gone' && !k.state.owner && k.state.pinState === 1,
         'cut off after its reset and its new PIN, before the claim: a PIN and no owner');
      k.tap();
      const done = await G.W.cardClaim(k, { pin: '4321' });
      ok(done.mine === true && !!k.state.owner && k.state.pin === hexOf('4321') && /^0[23]/.test(k.state.record.refund),
         'and CONNECT TO PHONE again finishes it, under the same PIN', JSON.stringify([!!k.state.owner, k.state.tapLimit, k.state.noPinLimit]));
    }
  }

  /* ======== the screens =========================================================================================== */

  /* ---- B5: the owner's set-up, from the card's own screen -------------------------------------------------------- */
  {
    const holder = appOn(H);
    holder.price = 60000;
    await holder.refreshBalance();
    const c = card4(H);
    H.nfc = c;
    holder.goFlashcard();
    await until('the new card to be read', () => !!holder.state.fc);
    let v = vals(holder);
    ok(v.fcNew && v.fcNewLine === 'Welcome to Foxy Card. Set it up to put money on it.' && typeof v.fcSetUp === 'function' && !('fcRestore' in v) && !v.fcGuest,
       'a new card is welcomed, with SET UP CARD and no RESTORE LOST CARD (that is home’s MENU’s)', v.fcNewLine);
    ok(welcome(holder) && welcome(holder).buttons === 'SET UP CARD,CANCEL' && welcome(holder).line === '' && welcome(holder).design === 'OBP',
       'it lands on WELCOME TO YOUR FOXY CARD, over the card’s screen: the picture of the design it will be given, SET UP CARD and CANCEL', JSON.stringify(welcome(holder)));
    welcome(holder).press('SET UP CARD');
    let nm = named(holder);
    ok(nm && !pad(holder) && holder.state.screen === 'fcName' && nm.title === 'NAME CARD' && nm.draft === '' && nm.grey && nm.skipShown && nm.mode === 'su'
       && holder.state.stack.slice(-1)[0] === 'flashcard',
       'SET UP CARD asks NAME CARD first, over the card’s screen: the field empty, NEXT grey, SKIP under it', JSON.stringify(nm));
    nm.next();
    ok(named(holder) && holder.toasts.slice(-1)[0] === 'Type a name first.' && !pad(holder), 'NEXT with nothing typed is refused', holder.toasts.slice(-1)[0]);
    nm = named(holder).type('   ');
    ok(nm.grey, 'and spaces alone are no name: NEXT stays grey');
    nm = named(holder).type('Lunch card');
    ok(nm.draft === 'Lunch card' && !nm.grey, 'a name typed lights NEXT', JSON.stringify(nm));
    nm.back();
    ok(!named(holder) && !pad(holder) && holder.state.screen === 'flashcard' && welcome(holder) && !holder._fcSu, 'its round back button is the welcome again, nothing asked', holder.state.screen);
    welcome(holder).press('SET UP CARD');
    ok(named(holder) && named(holder).draft === '', 'SET UP CARD again: NAME CARD empty');
    named(holder).type('Lunch card').next();
    ok(pad(holder) && pad(holder).title === 'CREATE A PIN' && pad(holder).sub === '4 to 8 digits' && !pad(holder).hasCancel && !named(holder),
       'NEXT with a name asks CREATE A PIN, on the card PIN pad, with the way out at the top', pad(holder) && pad(holder).title);
    pad(holder).back();
    ok(!pad(holder) && named(holder) && named(holder).draft === 'Lunch card' && holder.state.stack.slice(-1)[0] === 'flashcard',
       'the PIN pad’s round back button is NAME CARD again, with the name as it was typed', JSON.stringify(named(holder)));
    named(holder).next();
    pad(holder).type('2580');
    ok(pad(holder).title === 'RE-ENTER PIN', 'then RE-ENTER PIN');
    pad(holder).type('2581');
    ok(pad(holder).title === 'CREATE A PIN' && /did not match/.test(pad(holder).note), 'two that differ start it again', pad(holder).note);
    pad(holder).type('2580');
    pad(holder).type('2580');
    let s = amt(holder);
    ok(s && !card(holder) && s.flow === 'cardSuNoPinTx' && s.unit === 'USD' && s.amount === '10.00' && holder.state.amountDefault === true && s.cardUnit === 'sat' && holder.state.stack.slice(-1)[0] === 'flashcard' && s.line === '',
       'at a mint with one balance, no currency is asked, and no question either: NO PIN AMOUNT on SET AMOUNT straight away, the most for one payment: $10.00 filled in as the default, in dollars first, for a card that holds sats, and no seconds line', JSON.stringify(s));
    // (the first key typed replaces the default rather than typing after it: amount-entry.js, which has the keypad)
    s.back();
    ok(!amt(holder) && !card(holder) && !holder._fcSu && holder.state.screen === 'flashcard' && welcome(holder) && c.state.pin !== hexOf('2580') && !c.state.owner,
       'its round back button leaves the set-up, to the card’s screen and its welcome as they were, nothing written', JSON.stringify([holder.state.screen, holder.state.stack]));
    welcome(holder).press('SET UP CARD');
    // (a name longer than the cap is cut as it is typed, and kept trimmed)
    nm = named(holder).type('  The card in the blue wallet, upstairs');
    ok(Array.from(nm.draft).length === 24 && nm.draft === '  The card in the blue w', 'a name is cut at 24 characters as it is typed', JSON.stringify(nm.draft));
    named(holder).type('  Lunch card ').next();
    pad(holder).type('2580');
    pad(holder).type('2580');
    // (the default cleared, as del clears it: NEXT with nothing there is refused as ever)
    holder.setState({ amount: '', amountDefault: false });
    amt(holder).next();
    ok(amt(holder) && holder.toasts.slice(-1)[0] === 'Type an amount first.', 'NEXT with nothing typed is refused, as on LIMITS', holder.toasts.slice(-1)[0]);
    amt(holder).type('3.00').next();
    s = amt(holder);
    ok(s && s.flow === 'cardSuNoPin' && s.amount === '9.00' && holder.state.amountDefault === true && holder._fcSu.noPinTx === Math.round(3 / 60000 * 1e8) && holder._fcSu.noPinTxUsd === 3
       && holder.fcSuDayWords().title === 'NO PIN MAXIMUM',
       'NEXT on NO PIN AMOUNT is NO PIN MAXIMUM, the card’s own figure, with three times the $3.00 filled in, $9.00, the $3.00 for one payment kept', JSON.stringify([s, holder._fcSu.noPinTx]));
    s.back();
    s = amt(holder);
    ok(s && s.flow === 'cardSuNoPinTx' && s.amount === '3.00' && holder.state.stack.slice(-1)[0] === 'flashcard', '24HR LIMIT’s round back button is NO PIN AMOUNT again, with the $3.00 chosen filled in', JSON.stringify(s));
    amt(holder).type('3.00').next();
    amt(holder).type('5.00').next();
    let sp = speed(holder);
    ok(!amt(holder) && !card(holder) && sp && sp.mode === 'su' && sp.figure === '10' && sp.chosen === '$10' && sp.chips === '$1,$2,$5,$10,$25,$50' && sp.alt === 'SKIP' && holder.state.stack.slice(-1)[0] === 'flashcard',
       'NEXT carries it on to MAX PER SECOND, no question first: $10 a second chosen, of $1 $2 $5 $10 $25 $50, SKIP under NEXT', JSON.stringify(sp));
    sp.back();
    s = amt(holder);
    ok(!speed(holder) && s && s.flow === 'cardSuNoPin' && s.amount === '5.00' && holder.state.amountDefault === true && holder.state.stack.slice(-1)[0] === 'flashcard' && holder._fcSu,
       'its round back button is 24HR LIMIT again, over the card’s screen, with the $5.00 chosen filled in', JSON.stringify(s));
    amt(holder).type('5.00').next();
    sp = speed(holder);
    ok(sp.pick(25).figure === '25' && speed(holder).chosen === '$25' && sp.pick(5).chosen === '$5', 'a chip pressed is the figure, and the chip that is orange');
    speed(holder).other();
    s = amt(holder);
    ok(s && s.flow === 'cardSuTap' && s.unit === 'USD' && s.amount === '' && s.line === '' && holder.state.stack.slice(-1)[0] === 'fcSpeed',
       'the figure opens SET AMOUNT for another rate, empty, with no line before a figure', JSON.stringify(s));
    ok(amt(holder).type('10.00').line === 'It will take ' + SECS + ' seconds to pay $40.00.', 'typed, the line under it says the seconds a payment of four limits holds a card of 2.3: the tap\u2019s own work, then the wait past the limit', amt(holder).line);
    ok(amt(holder).type('20.00').line === 'It will take ' + SECS + ' seconds to pay $80.00.', 'and follows the figure as it is typed', amt(holder).line);
    amt(holder).back();
    sp = speed(holder);
    ok(!amt(holder) && sp && sp.mode === 'su' && sp.chosen === '$5' && holder.state.stack.slice(-1)[0] === 'flashcard' && holder.state.flow !== 'cardSuTap',
       'its round back button is MAX PER SECOND again, where it came from, at the rate it showed', JSON.stringify([sp, holder.state.stack]));
    speed(holder).back();
    ok(amt(holder) && amt(holder).flow === 'cardSuNoPin', 'and MAX PER SECOND’s is 24HR LIMIT again');
    amt(holder).type('5.00').next();
    c.tap();
    H.sheet.length = 0;
    speed(holder).next();
    await until('the card to be set up', () => !!c.state.owner && holder.state.fc && holder.state.fc.ownedHere === true);
    ok(c.state.pin === hexOf('2580') && c.state.noPinLimit === Math.round(5 / 60000 * 1e8) && c.state.tapLimit === Math.round(10 / 60000 * 1e8) && c.state.record.limit === 0,
       'one tap wrote the PIN, the amount without it and the limit on one payment in sats at the price (MAX PER SECOND come back to at its $10 default: $10), and no daily limit', JSON.stringify([c.state.noPinLimit, c.state.tapLimit]));
    ok(JSON.stringify(H.W.cardNoPinTx(c.key)) === JSON.stringify({ n: Math.round(3 / 60000 * 1e8), unit: 'sat', usd: 3 }) && c.state.noPinLimit !== Math.round(3 / 60000 * 1e8) && c.state.tapLimit !== Math.round(3 / 60000 * 1e8),
       'and NO PIN AMOUNT, $3.00 for one payment, is kept on this phone and not on the card, which has no such figure', JSON.stringify(H.W.cardNoPinTx(c.key)));
    ok(H.sheet.filter((x) => x === 'say: Keep holding.').length >= (CARD_V !== '2.3' ? 1 : 4) && holder.toasts.indexOf('The card is set up.') >= 0,
       'the sheet said Keep holding at every asking of the claim, and the screen said it is set up', String(H.sheet.filter((x) => x === 'say: Keep holding.').length));
    v = vals(holder);
    ok(v.fcUsable && !v.fcGuest && limitOf(holder) === 'PER SECOND LIMIT $10' && v.fcLimitLine === undefined && !welcome(holder) && v.fcNoPinShown === undefined && /^No PIN up to \$5\.00 · \$[\d,.]+ left$/.test(limitsSub(v)) && v.fcDayShown === undefined,
       'its limit as a rate, in its HISTORY and not on its screen, the no PIN limit and what is left of it under LIMITS in its menu, nothing of a day, and no welcome', [limitOf(holder), limitsSub(v)].join(' | '));
    ok(menuOf(v) === 'HISTORY,RENAME CARD,LIMITS,CHANGE PIN,TRANSFER,RESET' && v.fcMenuShown === true && v.fcCloseShown === false,
       'the MENU at the top right, in place of the close button, holds HISTORY, RENAME CARD, LIMITS, CHANGE PIN, TRANSFER and RESET, in that order: no RESTORE, a card being read is not lost', menuOf(v));
    ok(H.W.cardName(c.key) === 'LUNCH CARD' && H.W.cardsKnown()[c.key].name === 'LUNCH CARD' && v.fcTitle === 'LUNCH CARD' && v.fcVerifiedShown === undefined && !!holder.fcVerifiedWords(holder.state.fc)[0],
       'the name typed on NAME CARD is kept on the card’s row on this phone, trimmed, once the card is set up, and is the card screen’s title, alone: the Verified words are in its HISTORY', JSON.stringify([H.W.cardName(c.key), v.fcTitle, holder.fcVerifiedWords(holder.state.fc)[0]]));
    ok(c.state.record && !JSON.stringify(c.state).includes('Lunch'), 'the card itself is told nothing of it');
    // RENAME CARD: the same screen, the name filled in; NEXT keeps the new one, back leaves it as it was
    holder.setState({ open0: true });
    vals(holder).fcMenuItems.filter((k) => k.label === 'RENAME CARD')[0].tap();
    let rn = named(holder);
    ok(rn && rn.title === 'RENAME CARD' && rn.draft === 'LUNCH CARD' && !rn.grey && !rn.skipShown && rn.mode === 'rename' && !holder.state.open0 && holder.state.stack.slice(-1)[0] === 'flashcard',
       'RENAME CARD in the menu opens the same screen, titled RENAME CARD, with the name filled in and no SKIP', JSON.stringify(rn));
    rn.type('Coffee').back();
    ok(!named(holder) && holder.state.screen === 'flashcard' && H.W.cardName(c.key) === 'LUNCH CARD', 'back leaves it as it was', H.W.cardName(c.key));
    holder.fcRename();
    named(holder).type('Coffee card').next();
    ok(!named(holder) && holder.state.screen === 'flashcard' && H.W.cardName(c.key) === 'COFFEE CARD' && vals(holder).fcTitle === 'COFFEE CARD',
       'NEXT keeps the new name, and the card’s screen is titled with it', vals(holder).fcTitle);
    v = vals(holder);
    ok(v.fcMenuItems.every((k) => typeof k.tap === 'function' && /^M/.test(k.path)) && v.fcMenuItems.filter((k) => k.label !== 'LIMITS').every((k) => k.sub === ''),
       'each row a tap with its own drawing, and only LIMITS has a line under it');
    // (MENU is home's own button, `toggleMenu`, which turns `open0`)
    ok(v.fcMenuOpen === false && (holder.setState({ open0: true }), vals(holder).fcMenuOpen === true) && (holder.setState({ open0: false }), vals(holder).fcMenuOpen === false),
       'MENU opens the drawer, as home’s does, and closes it');
    ok(v.fcRowShown === undefined && v.fcButtons === undefined && !menuOf(v).split(',').includes('SWAP') && typeof v.fcAdd === 'function' && typeof v.fcSend === 'function',
       'no row under DEPOSIT and WITHDRAW, and no SWAP in the menu of a card of one currency: no SCAN, no PASTE, no SWAP', menuOf(v));
    ok(v.fcLinks === undefined && v.fcNoPinLine === undefined && v.fcBlockLine === undefined, 'and the old row, the no-PIN line and the block line are gone from the screen');

    // SKIP and SKIP: nothing set, no limit sent
    const n = card4(H);
    H.nfc = n;
    n.tap();
    holder.fcRead();
    await until('the second card to be read', () => holder.state.fc && holder.state.fc.key === n.key);
    holder.fcSetUp();
    pad(holder).type('1357');
    pad(holder).type('1357');
    amt(holder).skip();
    ok(amt(holder) && amt(holder).flow === 'cardSuNoPin' && holder._fcSu && holder._fcSu.noPinTx === 0 && holder._fcSu.noPinTxUsd === 0,
       'SKIP on NO PIN AMOUNT: no figure for one payment, and on to 24HR LIMIT', JSON.stringify(holder._fcSu && [holder._fcSu.noPinTx, holder._fcSu.noPinTxUsd]));
    amt(holder).skip();
    ok(!amt(holder) && speed(holder) && speed(holder).mode === 'su' && holder._fcSu && holder._fcSu.noPin === 0 && holder._fcSu.noPinUsd === 0,
       'SKIP on 24HR LIMIT: no allowance, and on to MAX PER SECOND', JSON.stringify(holder._fcSu && [holder._fcSu.noPin, holder._fcSu.noPinUsd]));
    speed(holder).skip();
    await until('the second card to be set up', () => !!n.state.owner && holder.state.fc && holder.state.fc.key === n.key && holder.state.fc.ownedHere === true);
    ok(n.state.tapLimit === 0 && n.state.noPinLimit === 0 && limitOf(holder) === 'NO LIMIT',
       'SKIP and SKIP: a card set up in one tap with no limits', limitOf(holder));

    // the daily limit (C15): a card with one shows nothing of it, and LIMITS offers none
    n.tap();
    await H.W.cardSetLimit(n, { sats: 900 });
    n.tap();
    holder.fcRead();
    await until('the card with a daily limit', () => holder.state.fc && holder.state.fc.limit === 900);
    v = vals(holder);
    ok(limitOf(holder) === '' && v.fcLimitShown === undefined && v.fcDayLeft === undefined, 'a card with a daily limit says nothing of it', JSON.stringify(limitOf(holder)));
    holder.fcSetLimit();
    ok(limits(holder) && !card(holder) && holder.state.screen === 'fcLimits' && limits(holder).rows.join(' / ') === ['PER SECOND LIMIT | How fast the card can pay | NO LIMIT | ', 'NO PIN MAXIMUM | Most it pays without a PIN | NONE | '].join(' / '),
       'LIMITS opens CARD LIMITS: the per second limit and the no PIN limit, each with what it is now, and no daily limit', limits(holder) && limits(holder).rows.join(' / '));
    // the no-PIN keypad asks of the PIN, not of a day
    holder._fcLimitNoPin = true;
    ok(holder.fcLimitQuestion() === 'What\u2019s the most this card should pay in total before asking for a PIN?',
       'the no-PIN keypad asks nothing of a day', holder.fcLimitQuestion());
    holder._fcLimitNoPin = false;
    limits(holder).press('NO PIN MAXIMUM');
    ok(!limits(holder) && holder.state.screen === 'flashcard' && card(holder) && card(holder).title === 'SET NO PIN MAXIMUM', 'NO PIN MAXIMUM opens its own steps from the card’s screen', card(holder) && card(holder).title);
    card(holder).press('CANCEL');
    holder.fcSetLimit();
    limits(holder).press('CLOSE');
    ok(!limits(holder) && holder.state.screen === 'flashcard' && !card(holder), 'CLOSE is the card’s screen again');

    // B9 from home's MENU (RESTORE LOST CARD, `fcRestoreLost`): RESTORE CARD, and this card's row, empty, has nothing to restore and cannot be pressed
    ok(typeof holder.fcRestoreThis === 'undefined', 'the card’s screen has no restore of its own');
    holder.fcRestoreLost();
    const nName = holder.fcName(n.key).toUpperCase();
    const nRow = restore(holder) && restore(holder).rows.filter((x) => x.indexOf(nName + ' | ') === 0)[0];
    ok(!holder.state.fc && holder.state.screen === 'fcRestore' && nRow === nName + ' | Empty when last seen | Nothing To Restore'
       && restore(holder).ready.indexOf(nName) < 0 && restore(holder).inert && restore(holder).row(nName).ink === 'rgba(var(--ink-rgb),.5)',
       'RESTORE LOST CARD opens RESTORE CARD, with this card in it: empty, Nothing / To Restore in grey, and no press', nRow);
    holder.back();
  }

  /* ---- the amounts' unit, by what the card holds (the design's rule) --------------------------------------------------
   * A dollar card's amounts are typed in dollars and nothing else; a bitcoin card's in dollars first or in sats by SET AMOUNT's own swap;
   * what the card is sent is what it takes (cents, or sats) either way. */
  {
    const a = appOn(H, { screen: 'flashcard' });
    a.price = 60000;
    // a bitcoin card: dollars first; typed in sats, both amounts are sats, and no dollars are kept for them
    let chose = null;
    a.fcSetUpSteps({ unit: 'sat', run: (c) => { chose = c; } });
    pad(a).type('2580'); pad(a).type('2580');
    // (NO PIN AMOUNT, the figure for one payment, skipped: this part is about the units of the card's own figures)
    amt(a).skip();
    ok(amt(a).unit === 'USD' && amt(a).cardUnit === 'sat', 'a bitcoin card’s SET AMOUNT opens in dollars, for sats', JSON.stringify(amt(a)));
    amt(a).type('2000', 'SATS').next();
    speed(a).other();
    ok(amt(a).flow === 'cardSuTap' && amt(a).type('10000', 'SATS').line === 'It will take 13 seconds to pay ₿ 40,000.', 'another rate, swapped to sats: the seconds line is in sats', amt(a).line);
    ok(amt(a).type('20000', 'SATS').line === 'It will take 13 seconds to pay ₿ 80,000.', 'and follows the figure in sats', amt(a).line);
    ok(amt(a).type('10.00', 'USD').line === 'It will take 13 seconds to pay $40.00.', 'swapped back, the line is in dollars', amt(a).line);
    amt(a).type('50000', 'SATS').next();
    ok(chose && chose.noPin === 2000 && chose.noPinUsd === 0 && chose.tapLimit === 50000 && chose.tapUsd === 0 && a.state.screen === 'flashcard',
       'what the card is sent is one second of the sats typed a second, and no dollars are kept for figures typed in sats', JSON.stringify(chose));
    // typed in dollars, a bitcoin card is sent their sats, and the dollars are kept, as LIMITS keeps them
    chose = null;
    a.fcSetUpSteps({ unit: 'sat', run: (c) => { chose = c; } });
    pad(a).type('2580'); pad(a).type('2580');
    // (NO PIN AMOUNT, the figure for one payment, skipped: this part is about the units of the card's own figures)
    amt(a).skip();
    amt(a).type('2.00').next();
    speed(a).pick(10).next();
    ok(chose && chose.noPin === Math.round(2 / 60000 * 1e8) && chose.noPinUsd === 2 && chose.tapLimit === Math.round(10 / 60000 * 1e8) && chose.tapUsd === 10 && a.state.screen === 'flashcard',
       'in dollars: their sats at the price, and the dollars kept; $10 a second is a limit of $10', JSON.stringify(chose));
    // a dollar card: dollars and nothing else, price or not
    chose = null;
    a.fcSetUpSteps({ unit: 'usd', run: (c) => { chose = c; } });
    pad(a).type('2580'); pad(a).type('2580');
    // (NO PIN AMOUNT, the figure for one payment, skipped: this part is about the units of the card's own figures)
    amt(a).skip();
    ok(amt(a).unit === 'USD' && amt(a).cardUnit === 'usd', 'a dollar card’s SET AMOUNT is in dollars, for cents', JSON.stringify(amt(a)));
    amt(a).type('2.00').next();
    ok(speed(a) && speed(a).chosen === '$10', 'its rate on MAX PER SECOND, in dollars, at $10 a second');
    speed(a).other();
    ok(amt(a).type('10.00').line === 'It will take 13 seconds to pay $40.00.', 'another rate too, its seconds line in dollars', amt(a).line);
    amt(a).next();
    ok(chose && chose.noPin === 200 && chose.tapLimit === 1000 && chose.noPinUsd === 0 && chose.tapUsd === 0, 'and the card is sent cents, one second of the rate', JSON.stringify(chose));
    chose = null;
    a.fcSetUpSteps({ unit: 'usd', run: (c) => { chose = c; } });
    pad(a).type('2580'); pad(a).type('2580');
    // (NO PIN AMOUNT, the figure for one payment, skipped: this part is about the units of the card's own figures)
    amt(a).skip();
    amt(a).skip();
    speed(a).next();
    ok(chose && chose.noPin === 0 && chose.tapLimit === 1000 && chose.tapUsd === 0, 'NEXT on $10 a second: a limit of $10.00, in cents', JSON.stringify(chose));
    a.price = 0;
    a.fcSetUpSteps({ unit: 'usd', run: () => {} });
    pad(a).type('2580'); pad(a).type('2580');
    ok(amt(a).unit === 'USD' && amt(a).cardUnit === 'usd', 'with no Bitcoin price a dollar card is still in dollars, never sats', JSON.stringify(amt(a)));
    amt(a).back();
    ok(!amt(a) && !a._fcSu && a.state.screen === 'flashcard', 'its round back button leaves the set-up');
    // LIMITS takes its figure on the SET AMOUNT keypad: a dollar card's in dollars with no swap, a bitcoin card's in dollars with the swap to sats
    {
      const k = appOn(H, { screen: 'flashcard', fc: { unit: 'usd', key: 'x' } }, { send: true });
      k.price = 60000;
      k.fcAmount('cardLimit');
      const usdPad = k.state.unit === 'USD' && k.usdKeypad() === true;
      k.setState({ screen: 'flashcard', stack: [], fc: { unit: 'sat', key: 'y' } });
      k.fcAmount('cardLimit');
      const satPad = k.state.unit === 'USD' && k.usdKeypad() === false;
      k.price = 0;
      k.setState({ screen: 'flashcard', stack: [] });
      k.fcAmount('cardLimit');
      ok(usdPad && satPad && k.state.unit === 'SATS', 'LIMITS: a dollar card’s keypad is dollars with no swap; a bitcoin card’s is dollars with its swap to sats, and sats with no price',
         JSON.stringify([usdPad, satPad, k.state.unit]));
    }
    // a bitcoin card with no price: sats alone, as dollars cannot be turned into the sats it holds
    chose = null;
    a.fcSetUpSteps({ unit: 'sat', run: (c) => { chose = c; } });
    pad(a).type('2580'); pad(a).type('2580');
    // (NO PIN AMOUNT, the figure for one payment, skipped: this part is about the units of the card's own figures)
    amt(a).skip();
    ok(amt(a).unit === 'SATS' && amt(a).cardUnit === 'sat', 'a bitcoin card with no price: SET AMOUNT in sats', JSON.stringify(amt(a)));
    amt(a).type('500', 'SATS').next();
    ok(!speed(a) && amt(a) && amt(a).flow === 'cardSuTap' && amt(a).amount === '' && a.state.stack.slice(-1)[0] === 'flashcard',
       'its rate cannot be said in dollars: typed on SET AMOUNT, over the card’s screen, with no MAX PER SECOND', JSON.stringify([a.state.screen, a.state.stack]));
    amt(a).back();
    ok(amt(a) && amt(a).flow === 'cardSuNoPin' && amt(a).amount === '500' && a.state.unit === 'SATS' && a.state.amountDefault === true && a.state.stack.slice(-1)[0] === 'flashcard' && a._fcSu,
       'the rate typed with no MAX PER SECOND behind it: its round back button is 24HR LIMIT again, with the ₿500 chosen filled in (no price, so no $30.00 default)', JSON.stringify([a.state.screen, a.state.flow, a.state.amount, a.state.unit]));
    amt(a).type('500', 'SATS').next();
    amt(a).type('900', 'SATS').skip();
    ok(chose && chose.noPin === 500 && chose.tapLimit === 0 && chose.tapUsd === 0 && !a._fcSu && a.state.screen === 'flashcard' && !amt(a),
       'SKIP on the rate typed: no limit on a payment, the figure typed and not taken, and on to the tap; the no-PIN amount kept', JSON.stringify(chose));
    // and SKIP on the rate typed from MAX PER SECOND, at a price
    a.price = 60000;
    chose = null;
    a.fcSetUpSteps({ unit: 'sat', run: (c) => { chose = c; } });
    pad(a).type('2580'); pad(a).type('2580');
    // (NO PIN AMOUNT, the figure for one payment, skipped: this part is about the units of the card's own figures)
    amt(a).skip();
    amt(a).type('3.00').next();
    speed(a).other();
    amt(a).type('7.00').skip();
    ok(chose && chose.noPin === Math.round(3 / 60000 * 1e8) && chose.noPinUsd === 3 && chose.tapLimit === 0 && chose.tapUsd === 0 && a.state.screen === 'flashcard' && !speed(a) && !amt(a),
       'SKIP on the rate typed from MAX PER SECOND: no limit either, and the card’s screen as it was', JSON.stringify([chose, a.state.screen]));
    // SKIP on MAX PER SECOND itself, with an allowance typed: the allowance, and no limit
    chose = null;
    a.fcSetUpSteps({ unit: 'usd', run: (c) => { chose = c; } });
    pad(a).type('2580'); pad(a).type('2580');
    // (NO PIN AMOUNT, the figure for one payment, skipped: this part is about the units of the card's own figures)
    amt(a).skip();
    amt(a).type('4.00').next();
    speed(a).pick(25).skip();
    ok(chose && chose.noPin === 400 && chose.tapLimit === 0 && chose.tapUsd === 0 && a.state.screen === 'flashcard' && !speed(a),
       'SKIP on MAX PER SECOND: no limit, the chip chosen not taken, and the no-PIN amount kept', JSON.stringify(chose));
  }

  /* ---- B6: SEND > FOXY CARD to a new card: this phone sets it up for its holder, and does not own it -------------------- */
  const cash = card4(H);
  {
    const payer = appOn(R);
    payer.price = 60000;
    await payer.refreshBalance();
    R.nfc = cash;
    cash.tap();
    payer.fcSendCard();
    ok(payer.state.screen === 'amount' && payer.state.flow === 'cardSend', 'SEND > FOXY CARD asks for the amount first');
    keyIn(payer, 1500); pinAhead(payer);
    await until('the welcome', () => !!welcome(payer));
    ok(payer.state.screen === 'fcWelcome' && welcome(payer).buttons === 'SET UP CARD,CANCEL' && !pad(payer)
       && welcome(payer).line === 'Set it up for the person who holds it. Then tap it once more to put the money on.',
       'a new card held to the phone lands on WELCOME TO YOUR FOXY CARD, a screen of its own over SEND’s keypad, saying whose it will be', JSON.stringify(welcome(payer)));
    welcome(payer).press('CANCEL');
    ok(!welcome(payer) && payer.state.screen === 'amount' && payer.state.flow === 'cardSend' && payer.state.amount === '1500', 'CANCEL is SEND’s keypad again, as it was');
    cash.tap();
    keyIn(payer, 1500); pinAhead(payer);
    await until('the welcome again', () => !!welcome(payer));
    welcome(payer).press('SET UP CARD');
    ok(named(payer) && named(payer).title === 'NAME CARD' && named(payer).skipShown && payer.state.stack.slice(-1)[0] === 'fcWelcome' && !pad(payer),
       'a card set up for its holder from SEND > FOXY CARD is asked NAME CARD first too, over the welcome', JSON.stringify(payer.state.stack));
    named(payer).back();
    ok(!named(payer) && payer.state.screen === 'fcWelcome' && welcome(payer), 'whose back button is the welcome again');
    welcome(payer).press('SET UP CARD');
    named(payer).type('Mum').next();
    ok(pad(payer) && pad(payer).title === 'CREATE A PIN' && pad(payer).sub === '4 to 8 digits' && R.W.cardOwed().length === 0,
       'a new card held to the phone: nothing is made for it, and the set-up begins with CREATE A PIN, 4 to 8 digits', pad(payer).sub);
    ok(R.sheet.some((x) => x === 'error: Set up the card first'), 'the sheet ended with the "!", saying the card is to be set up first', R.sheet.slice(-1)[0]);
    pad(payer).type('8642');
    ok(pad(payer).title === 'RE-ENTER PIN' && pad(payer).sub === 'Type it again', 'RE-ENTER PIN, in the same words', pad(payer).sub);
    pad(payer).type('8642');
    ok(!card(payer) && amt(payer) && amt(payer).flow === 'cardSuNoPin' && amt(payer).amount === '30.00' && payer.state.stack.slice(-1)[0] === 'fcWelcome',
       'then NO PIN MAXIMUM on SET AMOUNT, over the welcome, three times the $10.00 filled in, $30.00: no NO PIN AMOUNT for a holder’s card, whose rule would be kept on this phone, not where the card pays', JSON.stringify([payer.state.stack, amt(payer) && amt(payer).flow]));
    amt(payer).back();
    ok(!amt(payer) && !payer._fcSu && payer.state.screen === 'fcWelcome' && welcome(payer) && payer.state.flow === 'cardSend' && payer.state.amount === '1500' && payer.state.unit === 'SATS' && cash.state.pinState === 0,
       'its round back button leaves the set-up for the welcome, SEND’s figure kept as it was, nothing written', JSON.stringify([payer.state.screen, payer.state.flow, payer.state.amount]));
    welcome(payer).press('SET UP CARD');
    named(payer).type('Mum').next();
    pad(payer).type('8642'); pad(payer).type('8642');
    amt(payer).type('2.00').next();
    ok(speed(payer) && speed(payer).mode === 'su' && payer.state.stack.slice(-1)[0] === 'fcWelcome', 'NEXT is MAX PER SECOND, over the welcome', JSON.stringify(payer.state.stack));
    cash.tap();
    speed(payer).skip();
    ok(payer.state.flow === 'cardSend' && payer.state.amount === '1500' && payer.state.unit === 'SATS',
       'SKIP puts SEND’s figure back as it was, and goes on to the tap', JSON.stringify([payer.state.screen, payer.state.flow, payer.state.amount]));
    await until('the money to be on the card', () => cash.balance() === 1500 && payer.state.screen === 'paid');
    ok(!cash.state.owner && cash.state.record.refund === '00'.repeat(33) && cash.state.pin === hexOf('8642') && cash.state.noPinLimit === Math.round(2 / 60000 * 1e8) && cash.state.tapLimit === 0,
       'one tap: the holder’s PIN, no owner, no refund key, a no-PIN amount of $2.00 in 24 hours, and the 1,500 under the PIN', JSON.stringify([cash.state.noPinLimit, cash.balance()]));
    ok(R.W.cardNoPinTx(cash.key) === null, 'and no NO PIN AMOUNT is kept for it on the paying phone', JSON.stringify(R.W.cardNoPinTx(cash.key)));
    ok(!ins(cash).includes('43') && !R.W.cardsKnown()[cash.key] && payer.toasts.indexOf('The card is set up for the person who holds it.') >= 0,
       'no claim was asked for, the phone keeps no row of it, and the screen says whose card it is', payer.toasts.slice(-2).join(' / '));
    // (the app's success screen, ON THE CARD, as every load that ends at Home: the design's rule)
    ok(payer.state.screen === 'paid' && payer.state.paidSays === 'ON THE CARD' && payer.state.paidAmount === 1500, 'and what went on, on the success screen as any money put on a card is said', JSON.stringify([payer.state.screen, payer.state.paidSays, payer.state.paidAmount]));
    payer.setState({ screen: 'home', stack: [] }); if (payer.paidDismissed) payer.paidDismissed(); await new Promise((ok2) => setTimeout(ok2, 100));
    // read on the same phone's FOXY CARD screen: somebody else's card
    cash.tap();
    payer.goFlashcard();
    await until('the cash card to be read', () => payer.state.fc && payer.state.fc.key === cash.key);
    const v = vals(payer);
    ok(payer.state.fc.ownedHere === false && payer.state.fc.mine === false && v.fcGuest && !v.fcUsable && v.fcBalance === '₿ 1,500'
       && v.fcGuestLine === 'This card belongs to whoever holds it. It is not tied to any phone.',
       'and read on that phone it is not its own: its balance, and VIEW AS GUEST and TIE OWNERSHIP TO THIS PHONE, and nothing to move its money', v.fcBalance);
    ok(R.W.cardName(cash.key) === 'MUM' && !R.W.cardsKnown()[cash.key] && v.fcTitle === 'MUM' && !(v.fcMenuItems || []).some((k) => k.label === 'RENAME CARD'),
       'the name typed for the holder’s card is kept on this phone with no row of the card made for it, and titles its screen; it has no RENAME CARD, not being this phone’s', JSON.stringify([R.W.cardName(cash.key), v.fcTitle, menuOf(v)]));
    ok(!(v.fcMenuItems || []).some((k) => /RESTORE/.test(k.label)), 'and no RESTORE in its menu: a card being read is not lost', menuOf(v));
  }

  /* ---- B7: VIEW AS GUEST and TIE OWNERSHIP TO THIS PHONE, on a friend's phone ------------------------------------------ */
  {
    const friend = appOn(G);
    friend.price = 60000;
    G.nfc = cash;
    cash.tap();
    friend.goFlashcard();
    await until('the card to be read', () => friend.state.fc && friend.state.fc.key === cash.key);
    let v = vals(friend);
    ok(v.fcGuest && v.fcBalance === '₿ 1,500' && !friend.state.fc.log, 'its balance at once, with no PIN and nothing held for, and no history yet');
    v.fcGuestView();
    ok(pad(friend) && pad(friend).title === 'CARD PIN' && pad(friend).cta === 'VIEW AS GUEST', 'VIEW AS GUEST asks for the card’s PIN', pad(friend) && pad(friend).cta);
    G.sheet.length = 0;
    cash.tap();
    pad(friend).type('8642');
    await until('the log to be shown', () => card(friend) && /OWN LOG/.test(card(friend).title));
    ok(G.sheet.filter((x) => x === 'say: Keep holding.').length >= HH - 1 && cash.state.tapRead === true,
       'the sheet says Keep holding while the card is held for (seven askings), and the card has read its history out', String(G.sheet.filter((x) => x === 'say: Keep holding.').length));
    ok(/Shown as a guest: nothing of it is kept on this phone\./.test(card(friend).reason) && / put on/.test(card(friend).reason) && !card(friend).has('COPY RECEIPTS'),
       'the card’s own log, said to be shown as a guest, with the money put on and nothing to copy', card(friend).reason);
    card(friend).press('CLOSE');
    v = vals(friend);
    ok(friend.state.fc.guestRead && v.fcBalance === '₿ 1,500' && !/NO PIN UP TO/.test(limitOf(friend)) && !v.fcLimitShown, 'and the screen shows the balance with it, and nothing of the no-PIN limit', limitOf(friend));
    ok(!keptFor(G, cash.key), 'nothing of the history is kept on the friend’s phone');
    ok(G.storage.getItem('foxy.flashcard.reads') === null, 'and no read of the card is kept anywhere: a guest’s read is kept nowhere');
    // a tap that paid: the card's 6985, said in plain words
    cash.state.tapPaid = true;
    G.nfc = { send: (a) => cash.send(a), tap: () => {} };
    friend.fcGuestRun('8642');
    await until('the refusal', () => card(friend) && card(friend).title === 'THE CARD HAS JUST PAID');
    ok(/does not show its history in the same tap/.test(card(friend).reason), 'a tap that paid shows no history, and says why', card(friend).reason);
    card(friend).press('CLOSE');
    G.nfc = cash;
    // TIE OWNERSHIP with money on the card
    vals(friend).fcGuestTie();
    ok(card(friend) && card(friend).title === 'MONEY ON THE CARD' && card(friend).reason === 'Spend or move the money on this card first. Only an empty card can be tied to a phone.' && !pad(friend),
       'CONNECT TO PHONE of a card with money on it: spend or move the money first, before any PIN', card(friend) && card(friend).all);
    card(friend).press('CLOSE');
    // emptied at a till, and read again: TIE OWNERSHIP
    cash.tap();
    await H.W.cardPay(cash, { sats: 1500, pin: '8642' });
    cash.tap();
    friend.fcRead();
    await until('the empty card', () => friend.state.fc && friend.state.fc.key === cash.key && friend.state.fc.balance === 0);
    vals(friend).fcGuestTie();
    ok(!card(friend) && pad(friend) && pad(friend).title === 'CARD PIN' && pad(friend).cta === 'CONNECT'
       && pad(friend).sub === 'We set the card up again under this PIN to connect it to this phone. Hold it still for about a minute when you tap it.',
       'CONNECT TO PHONE goes straight to the card’s PIN, and says the card is set up again under it and held for about a minute', pad(friend) && pad(friend).sub);
    G.sheet.length = 0;
    const tieFrom = cash.sent.length;
    cash.tap();
    pad(friend).type('8642');
    await until('the claim', () => friend.state.fc && friend.state.fc.ownedHere === true);
    v = vals(friend);
    // 3.1: the reset 4, the claim's 4 askings (a card that had a PIN before its reset keeps the full claim: D234, D236), the history 3, and one more
    const keepSaid = G.sheet.filter((x) => x === 'say: Keep holding.').length;
    const tieClaims = cash.sent.slice(tieFrom).filter((a) => /^b0430000/.test(a)).length;
    ok(!!cash.state.owner && (CARD_V === '3.1' ? keepSaid === resetHold() + 4 + historyHold() + 1 && tieClaims === 4 : keepSaid >= 20) && friend.toasts.indexOf('Connected to this phone.') >= 0
       && v.fcUsable && !v.fcGuest && friend.state.fc.recoverable,
       'the claim, Keep holding at every asking: this phone owns the card now, with its own key in it, and its screen is an owner’s', JSON.stringify([keepSaid, tieClaims, friend.toasts.slice(-1)[0]]));
  }

  /* ---- B9: RESTORE LOST CARD from home's MENU -------------------------------------------------------------------------- */
  {
    const fresh = await funded({ sharedMint: H.mint, words: 'army van defense carry jealous true garbage claim echo media make crunch' }, 0);
    const empty = appOn(fresh, { screen: 'flashcard' });
    empty.fcRestoreLost();
    ok(card(empty) && card(empty).title === 'RESTORE LOST CARD' && /set up no card whose money it can take back/.test(card(empty).reason),
       'RESTORE LOST CARD on a phone that loaded no card says so, and that a card set up for somebody else cannot be restored', card(empty) && card(empty).reason);
    const holderApp = appOn(H, { screen: 'flashcard', fc: { key: 'x', setUp: false } });
    holderApp.fcRestoreLost();
    const rs = restore(holderApp);
    ok(!card(holderApp) && holderApp.state.screen === 'fcRestore' && !holderApp.state.fc && rs && rs.rows.length >= 2 && rs.rows.length === H.W.cardsList().length && rs.inert,
       'on the phone that loaded cards: RESTORE CARD, a row for each', rs && rs.rows.join(' / '));

    /* A card loaded and locked till its date: its row says when it unlocks, in amber, and has no press (the design's rule: only an
     * unlocked card can be pressed). Hours, then minutes, under a day; days, hours and minutes are rounded up. */
    const lc = newCard(H);
    await H.W.cardSetUp(lc, { pin: '1234', recoverable: true });
    lc.tap();
    await H.W.cardAdd(lc, { sats: 1024, pin: '1234' });
    const held = H.W.cardsList().filter((r) => r.key === lc.key)[0];
    const lcName = holderApp.fcName(lc.key).toUpperCase();
    const lcRow = () => restore(holderApp).row(lcName);
    const days = Math.ceil((held.first - Math.floor(Date.now() / 1000)) / 86400);
    ok(held.first > 0 && held.first <= held.date && !held.due && lcRow() && lcRow().top === 'Unlocks in' && lcRow().bottom === days + ' Days'
       && lcRow().ink === '#F7931A' && lcRow().plain && !lcRow().ready && lcRow().tap === null
       && lcRow().sub === holderApp.fcPrice(1024, 'sat').replace(/^\$/, '$ ') + ' when last seen',
       'a locked card: Unlocks in / ' + days + ' Days in amber, what it held dollars first, and no press', JSON.stringify(lcRow()));
    ok(holderApp.fcLockLeft(86400 * 2) === '2 Days' && holderApp.fcLockLeft(86401) === '2 Days' && holderApp.fcLockLeft(86400) === '1 Day'
       && holderApp.fcLockLeft(3600) === '1 Hour' && holderApp.fcLockLeft(2 * 3600 + 1) === '3 Hours' && holderApp.fcLockLeft(540) === '9 Minutes'
       && holderApp.fcLockLeft(20) === '1 Minute',
       'when it unlocks, rounded up: days, then hours, then minutes');
  }

  /* ---- B10: CARD at the top left of home, HOME at the top left of the card's screen, the swipe for each, HISTORY in each MENU, a tap asked for -- */
  {
    const CLOCK = 'M12 7v5l3.5 2M12 3.5a8.5 8.5 0 1 0 8.5 8.5A8.5 8.5 0 0 0 12 3.5Z';
    // a phone with no card: CARD is there all the same, and opens the card's screen asking for a card, as MENU > FOXY CARD did
    const fresh = await funded({ sharedMint: H.mint, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' }, 0);
    const a = appOn(fresh);
    // (home's CARD button and its MENU's HISTORY are pinned on the mounted app: tests/home-shield.js; CARD is `goFlashcard`)
    let v = vals(a);
    ok(!('pageTabs' in v) && !('pageTabsShown' in v), 'home has no HOME | CARD pill');
    const blank = card4(fresh);
    fresh.nfc = blank;
    fresh.sheet.length = 0;
    blank.tap();
    a.goFlashcard();
    ok(a.state.screen === 'flashcard' && fresh.sheet.some((x) => /^begin: /.test(x)), 'CARD asks for a card to be tapped, on the card’s screen', fresh.sheet.join(' / '));
    await until('the new card to be read', () => a.state.fc && a.state.fc.key === blank.key && !(a._fcTaps > 0));
    ok(vals(a).fcNew && vals(a).fcNewSetUp, 'and a new card tapped shows its set-up, as MENU > FOXY CARD did');
    ok(typeof vals(a).fcHome === 'function' && vals(a).fcMenuItems.length === 0, 'the card’s screen has HOME at the top left; a new card has no menu');
    vals(a).fcHome();
    ok(a.state.screen === 'home' && !a.state.fc && a.state.stack.length === 0, 'HOME is home again');

    // a card this phone owns, with money on it
    const b = appOn(H);
    const own = card4(H);
    own.tap();
    await H.W.cardSetUp(own, { pin: '1357' });
    own.tap();
    await H.W.cardPrepare(await H.W.cardLook(own, { short: true }), 700);
    own.tap();
    await H.W.cardWrite(own, { pin: '1357' });
    await settle();
    H.nfc = own;
    own.tap();
    H.sheet.length = 0;
    b.goFlashcard();
    ok(b.state.screen === 'flashcard' && !b.state.fc && H.sheet.some((x) => /^begin: /.test(x)), 'CARD asks for the tap: nothing of the card is shown before it is read');
    await until('the owned card read', () => b.state.fc && b.state.fc.key === own.key && b.state.fc.balance === 700);
    v = vals(b);
    ok(v.fcBalance === '₿ 700' && !('fcMemoShown' in v) && !('fcMemoLine' in v) && !('fcCardTap' in v), 'the card as read, with no “As read” line and no picture to press', v.fcBalance);
    ok(H.storage.getItem('foxy.flashcard.reads') === null, 'and no read of the card is kept on the phone');
    ok(/^HISTORY,(RENAME CARD,)?LIMITS,CHANGE PIN/.test(menuOf(v)) && v.fcMenuItems[0].path === CLOCK, 'the card’s MENU starts with HISTORY, the clock', menuOf(v));
    b.setState({ open0: true });
    vals(b).fcMenuItems[0].tap();
    ok(b.state.screen === 'history' && b.state.histCard === own.key && !b.state.open0, 'HISTORY in the card’s menu is the card’s own history');
    b.back();
    ok(b.state.screen === 'flashcard' && b.state.fc && b.state.fc.key === own.key, 'and back is the card’s screen');
    vals(b).fcHome();
    ok(b.state.screen === 'home' && !b.state.fc && b.state.stack.length === 0, 'HOME on the card’s screen is home');
    // CARD again: the same card is asked for again, not shown from before
    H.sheet.length = 0;
    own.tap();
    b.goFlashcard();
    await until('the sheet', () => H.sheet.some((x) => /^begin: /.test(x)));
    ok(b.state.screen === 'flashcard' && !b.state.fc && H.sheet.some((x) => /^begin: /.test(x)), 'CARD again asks for the tap again');
    await until('the card read again', () => b.state.fc && b.state.fc.key === own.key && !(b._fcTaps > 0));
    vals(b).fcHome();
    /* The swipe, back as it was before CARD and HOME, and doing what they do: to the left on home is CARD (the tap asked for, nothing
     * of the card shown from before), to the right on the card's screen is HOME. No dots, no hint, no kept read. */
    ok(typeof b.fcKeptRead !== 'function' && typeof b.fcLastCard !== 'function', 'no kept read for the swipe');
    b.fcWatchSwipe();
    const doc = H.window.document;
    const touch = (kind, x, y) => {
      const ev = new H.window.Event(kind, { bubbles: true });
      ev[kind === 'touchend' ? 'changedTouches' : 'touches'] = [{ clientX: x, clientY: y }];
      doc.body.dispatchEvent(ev);
    };
    v = vals(b);
    ok(!('swipeDots' in v) && !('swipeHintShown' in v) && !('pageTabs' in v) && !('pageTabsShown' in v), 'home draws nothing for the swipe: no dots, no hint, no pill');
    H.sheet.length = 0;
    own.tap();
    touch('touchstart', 300, 400);
    touch('touchend', 150, 410);
    // (this phone owns cards: CARD, by a swipe as by the button, is MY CARDS, 26u-my-cards.js; a swipe to the left opens no sheet)
    ok(b.state.screen === 'switchMint' && b.state.myCards === true && !b.state.fc && !H.sheet.some((x) => /^begin: /.test(x)), 'a swipe to the left on home is CARD: MY CARDS, as it is for a phone that owns a card', b.state.screen);
    b.setState({ screen: 'home', stack: [], myCards: false });
    // (and the card's own screen, by CARD on a phone that owns none, or from MY CARDS: asked for here as CARD asks)
    own.tap();
    b.goFlashcard('swipe');
    await until('the sheet', () => H.sheet.some((x) => /^begin: /.test(x)));
    ok(b.state.screen === 'flashcard' && !b.state.fc && H.sheet.some((x) => /^begin: /.test(x)), 'the card’s screen asks for the tap', H.sheet.join(' / '));
    await until('the card read by the swipe', () => b.state.fc && b.state.fc.key === own.key && !(b._fcTaps > 0));
    v = vals(b);
    ok(!('swipeDots' in v) && !('swipeHintShown' in v) && !('pageTabs' in v) && !('fcMemoLine' in v), 'and the card’s screen draws nothing for it either');
    touch('touchstart', 100, 400);
    touch('touchend', 260, 395);
    ok(b.state.screen === 'home' && !b.state.fc && b.state.stack.length === 0, 'a swipe to the right on the card’s screen is HOME');
    ok(H.storage.getItem('foxy.flashcard.reads') === null && H.storage.getItem('foxy.flashcard.last') === null, 'and nothing of the card is kept for it');
    H.sheet.length = 0;
    touch('touchstart', 10, 400);
    touch('touchend', 200, 400);
    touch('touchstart', 300, 400);
    touch('touchend', 150, 400);
    ok(b.state.screen === 'switchMint' && b.state.myCards === true && H.sheet.filter((x) => /^begin: /.test(x)).length === 0, 'a swipe from the left edge is the back gesture’s, not this one: only the second opened MY CARDS');
    b.setState({ screen: 'home', stack: [], myCards: false });
    own.tap();
    b.goFlashcard('swipe');
    await until('the card read again by the swipe', () => b.state.fc && b.state.fc.key === own.key && !(b._fcTaps > 0));
    touch('touchstart', 10, 400);
    touch('touchend', 200, 400);
    ok(b.state.screen === 'flashcard', 'and on the card’s screen too');
    touch('touchstart', 300, 400);
    touch('touchend', 150, 400);
    ok(b.state.screen === 'flashcard', 'a swipe to the left on the card’s screen does nothing');
    touch('touchstart', 100, 400);
    touch('touchend', 140, 400);
    ok(b.state.screen === 'flashcard', 'a short movement is not a swipe');
    // nothing over the screen, and no card flow under way
    b.fcAskPin({ title: 'CARD PIN', subtitle: '' }, () => {});
    ok(b.fcSwipe('right') === false && b.state.screen === 'flashcard', 'with a PIN pad up, nothing');
    pad(b).back();
    b.setState({ open0: true });
    ok(b.fcSwipe('right') === false && b.state.screen === 'flashcard', 'with the menu open, nothing');
    b.setState({ open0: false });
    b._fcTaps = 1;
    ok(b.fcSwipe('right') === false && b.state.screen === 'flashcard', 'while a card is being tapped, nothing');
    b._fcTaps = 0;
    ok(b.fcSwipe('right') === true && b.state.screen === 'home', 'and once nothing is up, the swipe is HOME');
    b.setState({ open0: true });
    ok(b.fcSwipe('left') === false && b.state.screen === 'home', 'on home with the menu open, nothing');
    b.setState({ open0: false });
    b._fcSwipeOff();
    H.storage.setItem('foxy.flashcard.reads', '{"x":{}}');
    H.storage.setItem('foxy.flashcard.last', '{"key":"x"}');
    b.fcDropOldStores();
    ok(H.storage.getItem('foxy.flashcard.reads') === null && H.storage.getItem('foxy.flashcard.last') === null, 'an earlier build’s kept reads are cleared');
  }

  /* ======== a first payer's set-up cut short, and the model's order ================================================ */
  {
    // the model: SET_CARD on an empty card with no PIN is open (rule 1); and a used, loaded card with no owner is refused 6A91, its
    // first set-up over, by SET_CARD and SET_LIMIT's PIN form alike
    const rec = '00' + '00'.repeat(33) + '00'.repeat(65) + '08' + Buffer.from('https://').toString('hex');
    const setCard = 'b0320000' + (rec.length / 2).toString(16).padStart(2, '0') + rec;
    const opened = [];
    { const c = card4(H); c.tap(); await c.send(SELECT); opened.push(sw(await c.send(setCard))); }
    ok(opened.join() === '9000', 'SET_CARD on an empty card with no PIN is open', opened.join());
    const used = card4(H);
    used.tap();
    await R.W.cardSetUpFor(used, { pin: '2468' });
    used.tap();
    await R.W.cardPrepare(await R.W.cardLook(used, { short: true }), 500);
    used.tap();
    await R.W.cardWrite(used, { pin: '2468' });
    used.tap();
    await used.send(SELECT);
    await used.send('b0400000' + '04' + hexOf('2468'));
    const lim = sw(await used.send('b0330000' + '11' + u32(0) + u32(1) + u32(1) + '07' + u32(0)));
    const rew = sw(await used.send(setCard));
    ok(lim === '6a91' && rew === '6a91', 'a used card with money and no owner, PIN given: 6A91 to the PIN form of the limit and to SET_CARD, its first set-up over', lim + ' ' + rew);

    // the wallet: a first payer's set-up cut between the PIN and the record is taken up again, with no owner and no key of this phone's
    const w1 = card4(H);
    w1.tap();
    w1.leaveBefore('32', 1);
    ok((await why(R.W.cardSetUpFor(w1, { pin: '5555', tapLimit: 300, noPin: 40 }))) === 'gone' && w1.state.pinState === 1 && !w1.state.record.set,
       'a first payer’s set-up cut before the record leaves a PIN and no record');
    w1.tap();
    ok((await R.W.cardLook(w1, { short: true })).forHolder === true, 'and this phone notes that it began it');
    w1.tap();
    await R.W.cardSetUpFor(w1, { pin: '5555', tapLimit: 300, noPin: 40 });
    ok(!w1.state.owner && w1.state.record.refund === '00'.repeat(33) && w1.state.tapLimit === 300 && w1.state.noPinLimit === 40 && !ins(w1).includes('43'),
       'the same set-up again finishes it: the record with no refund key, both numbers, and no claim', JSON.stringify([w1.state.tapLimit, w1.state.noPinLimit]));
    w1.tap();
    ok((await R.W.cardLook(w1, { short: true })).forHolder === false && !R.W.cardsKnown()[w1.key], 'and once finished the note is gone, and the phone keeps no row of the card');
    // cut between the record and the numbers: taken up again under the PIN the card has (shown, not set), the numbers written
    const w2 = card4(H);
    w2.tap();
    w2.leaveBefore('33', 1);
    ok((await why(R.W.cardSetUpFor(w2, { pin: '5555', tapLimit: 300, noPin: 40 }))) === 'gone' && w2.state.record.set && w2.state.tapLimit === 0,
       'a first payer’s set-up cut before the holder’s numbers leaves a record and no numbers');
    w2.tap();
    ok((await why(R.W.cardSetUpFor(w2, { pin: '1111', tapLimit: 300, noPin: 40 }))) === 'wrong-pin' && w2.state.tapLimit === 0,
       'taken up again, the PIN the card has is shown first: another PIN is refused and writes nothing');
    w2.tap();
    const before = ins(w2).length;
    await R.W.cardSetUpFor(w2, { pin: '5555', tapLimit: 300, noPin: 40 });
    const tail = ins(w2).slice(before);
    ok(w2.state.tapLimit === 300 && w2.state.noPinLimit === 40 && !w2.state.owner && w2.state.pin === hexOf('5555') && tail.indexOf('40') >= 0
       && tail.indexOf('51') > tail.indexOf('40') && tail.indexOf('41') > tail.indexOf('51') && tail.lastIndexOf('33') > tail.lastIndexOf('32') && tail.indexOf('43') < 0,
       'with the holder’s PIN it is reset by it, given the same PIN in a new first set-up, the record and the numbers written again, and no owner',
       tail.filter((x) => x !== '44' && x !== '18' && x !== '51').join());
    // a card set up for its holder elsewhere (no note here), or one with money on it, is not set up again
    const elsewhere = card4(H);
    elsewhere.tap();
    await H.W.cardSetUpFor(elsewhere, { pin: '7777' });
    elsewhere.tap();
    ok((await why(R.W.cardSetUpFor(elsewhere, { pin: '7777', tapLimit: 999 }))) === 'has-pin' && elsewhere.state.tapLimit === 0,
       'a card another phone set up for its holder is not set up again here: money goes on it with its PIN');

    // the screens: SEND > FOXY CARD, cut before the holder's numbers, TRY AGAIN writes them and then the money
    // SET AMOUNT for the first, $2.00 without the PIN in 24 hours (NO PIN AMOUNT, this phone's own, skipped), and $10 a second on MAX PER SECOND for the second ($30.00 on one payment)
    const wheelSet = (a) => {
      if (speed(a)) { speed(a).pick(10).next(); return; }
      if (amt(a).flow === 'cardSuNoPinTx') amt(a).skip();
      amt(a).type('2.00', 'USD').next();
    };
    // SKIP on the no-PIN amounts (one for a holder's card, 24HR LIMIT; two for this phone's own), then on the limit
    const skipNoPin = (a) => { while (amt(a) && /^cardSuNoPin/.test(amt(a).flow)) amt(a).skip(); };
    const skipBoth = (a) => { skipNoPin(a); (speed(a) || amt(a)).skip(); };
    // every new card is met by WELCOME TO YOUR FOXY CARD, whose SET UP CARD is the set-up's first pad
    const throughWelcome = async (a, what) => {
      await until(what + ', after the welcome', () => !!welcome(a));
      welcome(a).press('SET UP CARD');
      // (NAME CARD first: SKIP, no name)
      if (named(a)) named(a).skip();
      return until(what, () => !!pad(a));
    };
    const payer = appOn(R);
    payer.price = 60000;
    await payer.refreshBalance();
    const u1 = card4(H);
    R.nfc = u1;
    u1.tap();
    payer.fcSendCard();
    keyIn(payer, 1500); pinAhead(payer);
    await throughWelcome(payer, 'the set-up pad');
    pad(payer).type('8642'); pad(payer).type('8642');
    wheelSet(payer); wheelSet(payer);
    u1.tap();
    u1.leaveBefore('33', 1);
    await until('the failure card', () => !!card(payer) && /AGAIN/.test(card(payer).all));
    ok(u1.state.tapLimit === 0 && u1.balance() === 0 && R.W.cardOwed().length === 0, 'cut before the holder’s numbers: nothing set, nothing made');
    u1.tap();
    card(payer).press('TRY AGAIN');
    await until('the money on the card', () => u1.balance() === 1500);
    await settle();
    ok(u1.state.tapLimit === Math.round(10 / 60000 * 1e8) && u1.state.noPinLimit === Math.round(2 / 60000 * 1e8) && !u1.state.owner && !ins(u1).includes('43'),
       'TRY AGAIN takes the set-up up again: the holder’s two numbers are on the card with the money, and still no owner', JSON.stringify([u1.state.tapLimit, u1.state.noPinLimit]));
    if (card(payer)) card(payer).press('DONE');

    // cut before the record and left: this phone's FOXY CARD screen does not offer to set it up as its own
    const u2 = card4(H);
    R.nfc = u2;
    payer.setState({ screen: 'home', stack: [], fc: null });
    u2.tap();
    payer.fcSendCard();
    keyIn(payer, 1500); pinAhead(payer);
    await throughWelcome(payer, 'the set-up pad');
    pad(payer).type('8642'); pad(payer).type('8642');
    skipBoth(payer);
    u2.tap();
    u2.leaveBefore('32', 1);
    await until('the failure card', () => !!card(payer) && /AGAIN/.test(card(payer).all));
    // (BACK, not CANCEL: a set-up's failed tap keeps its entries and goes back to its last step, 26j-card-wheel.js `fcSuKeepCard`)
    ok(card(payer).has('BACK') && !card(payer).has('CANCEL'), 'the failed tap of a holder’s set-up offers TRY AGAIN and BACK', card(payer).all);
    card(payer).press('BACK');
    ok(!card(payer) && speed(payer) && speed(payer).mode === 'su' && payer._fcSu && payer._fcSu.pin === '8642', 'BACK is MAX PER SECOND again, the holder’s PIN kept', JSON.stringify(speed(payer)));
    payer.setState({ screen: 'home', stack: [], fc: null });
    u2.tap();
    payer.goFlashcard();
    await until('the cut card read', () => payer.state.fc && payer.state.fc.key === u2.key);
    let v = vals(payer);
    ok(v.fcNew && !v.fcNewSetUp && v.fcNewLine === 'Its set-up for the person who holds it was cut short. Send it money to finish it.',
       'its FOXY CARD screen on the phone that began it: no SET UP CARD, and a line saying to send it money to finish', v.fcNewLine);
    payer.fcSetUp();
    ok(!pad(payer) && card(payer) && /Send it money to finish/.test(card(payer).reason) && !u2.state.owner,
       'and the owner’s set-up is not run on it from there', card(payer) && card(payer).all);
    card(payer).press('CLOSE');
    // a fresh send to it: the set-up's steps again, which finish it for its holder and put the money on
    payer.setState({ screen: 'home', stack: [], fc: null });
    u2.tap();
    payer.fcSendCard();
    keyIn(payer, 1500); pinAhead(payer);
    await throughWelcome(payer, 'the set-up pad again');
    ok(pad(payer).title === 'CREATE A PIN' && R.sheet.some((x) => x === 'error: Finish setting up the card'),
       'a later send to it takes its set-up up again, from CREATE A PIN (the card has no record, so it takes the PIN typed now)', pad(payer).title);
    pad(payer).type('8642'); pad(payer).type('8642');
    skipBoth(payer);
    u2.tap();
    await until('the money on the card', () => u2.balance() === 1500);
    await settle();
    ok(!u2.state.owner && u2.state.record.refund === '00'.repeat(33) && !R.W.cardsKnown()[u2.key], 'finished for its holder: no owner, no refund key, no row on this phone');
    if (card(payer)) card(payer).press('DONE');

    // cut before the numbers and left: a later send asks the holder's PIN once, and writes the numbers before the money
    const u3 = card4(H);
    R.nfc = u3;
    payer.setState({ screen: 'home', stack: [], fc: null });
    u3.tap();
    payer.fcSendCard();
    keyIn(payer, 1500); pinAhead(payer);
    await throughWelcome(payer, 'the set-up pad');
    pad(payer).type('8642'); pad(payer).type('8642');
    skipNoPin(payer); wheelSet(payer);
    u3.tap();
    u3.leaveBefore('33', 1);
    await until('the failure card', () => !!card(payer) && /AGAIN/.test(card(payer).all));
    card(payer).press('BACK');
    payer.setState({ screen: 'home', stack: [], fc: null });
    u3.tap();
    payer.fcSendCard();
    keyIn(payer, 1500); pinAhead(payer);
    await until('the welcome of a card cut short', () => !!welcome(payer) && welcome(payer).line === 'Its set-up was cut short. The person who holds it finishes it here.');
    await throughWelcome(payer, 'the PIN pad');
    ok(pad(payer).title === 'CARD PIN' && /set-up was cut short/.test(pad(payer).sub), 'a later send to a card cut before its numbers asks the holder’s PIN once', pad(payer).title + ' / ' + pad(payer).sub);
    pad(payer).type('8642');
    skipNoPin(payer); wheelSet(payer);
    u3.tap();
    await until('the money on the card', () => u3.balance() === 1500);
    await settle();
    ok(u3.state.tapLimit === Math.round(10 / 60000 * 1e8) && !u3.state.owner, 'and the holder’s limit is written with the money', String(u3.state.tapLimit));
    if (card(payer)) card(payer).press('DONE');

    // the card's own log says nothing of a daily limit
    ok(!/daily limit/.test(require('fs').readFileSync(require('path').join(__dirname, '../build/app/26f-flashcard.js'), 'utf8').split('fcLogCard() {')[1].split('\n  }\n')[0]),
       'the card’s own log screen says nothing of a daily limit');
  }

  /* ---- B11: what the owner chose at set-up drives the card’s screen ----------------------------------------------------
   * BOTH: two pills from the moment set-up ends, each at nothing, ADD FUNDS asking which and SWAP greyed while it holds nothing; each read
   * of it shows it so. DOLLARS: one pill, and ADD FUNDS asks nothing. */
  {
    const U = await funded({ units: ['sat', 'usd'] }, 0);
    const twoCard = card4(U);
    twoCard.tap();
    await U.W.cardSetUp(twoCard, { pin: '2468', unit: 'usd', hold: 'both', price: 60000 });
    const oneCard = card4(U);
    oneCard.tap();
    await U.W.cardSetUp(oneCard, { pin: '2468', unit: 'usd', hold: 'usd', price: 60000 });
    const a = appOn(U);
    a.price = 60000;
    a.twoUnitsOn = () => true;
    a.unitBalance = () => 1000;
    const readIt = async (c) => {
      U.nfc = c;
      c.tap();
      a.setState({ screen: 'home', stack: [], fc: null, curCard: null });
      a._fcCard = null;
      a.goFlashcard();
      await until('the card read', () => !!a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
      await settle();
      return vals(a);
    };
    let v = await readIt(twoCard);
    ok(v.fcPillRows.length === 2 && v.fcPillRows[0].big === '0.00' && v.fcPillRows[1].big === '0',
       'a card set up for both shows two pills at nothing before anything is on it', JSON.stringify(v.fcPillRows.map((x) => x.big)));
    ok(!!v.fcMenuItems.find((x) => x.label === 'SWAP') && v.fcButtons === undefined, 'and SWAP in its menu, not on its screen, while the card holds nothing');
    a.fcAdd();
    ok(a.state.screen === 'amount' && a.state.flow === 'cardAdd' && !a.state.curCard && a._fcAddFirst === true, 'and DEPOSIT asks the amount first, which currency after', a.state.screen);
    a.back();
    // read again from home's CARD, as every time: the two pills again, from the card and this phone's note of what it was set up to hold
    v = await readIt(twoCard);
    ok(v.fcPillRows.length === 2 && U.storage.getItem('foxy.flashcard.reads') === null, 'read again, both pills again, and nothing of it kept on the phone');
    v = await readIt(oneCard);
    ok(v.fcPillRows.length === 1 && v.fcPillRows[0].big === '0.00', 'a card set up for dollars shows one pill', JSON.stringify(v.fcPillRows.map((x) => x.big)));
    a.fcAdd();
    ok(a.state.screen === 'amount' && a.state.flow === 'cardAdd' && !a.state.curCard && a.fcUnit() === 'usd', 'and ADD FUNDS asks no currency', a.state.screen);
  }

  console.log('\n' + (failed || until.failed ? (failed + until.failed) + ' flashcard-holder check(s) failed' : 'all flashcard-holder checks pass'));
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
