'use strict';
/* flashcard-takeback.js — a lost card's money, taken back with no card.
 *
 *     node tests/flashcard-takeback.js
 *
 * A recoverable card's pieces name a key of the phone that loaded it, which
 * may spend them once their date has passed. This is that road: not before
 * the date, only by the phone that set the card up, only what that phone
 * knew to be on the card, and never twice. The date is passed here by moving
 * the page's clock, which the test mint reads too.
 */
const { page, funded, newCard, why, history, wordFirst, renewTaps, MINT, OTHER_WORDS } = require('./flashcard-kit');
const { appOn, until, restore } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const bal = (c) => c.W.balanceSats();
// past a piece's date: a card's money is put on for fourteen days (thirty, before), so a month is past any piece's
const MONTH = 31 * 24 * 3600 * 1000;
/* Money onto a card cut in the powers of two the amount is made of, as the kit's `binaryLoad`, with the made-up drawer given in the
 * card's own unit too (`units`), where the page now reads what a card holds; written under the PIN. A card's first load is a full
 * binary set of every size, which has an exact set for any price: this is the card that needs change. */
async function binaryLoad(ctx, card, sats, o) {
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  const u = seen.record.unit === 'usd' ? 'usd' : 'sat';
  const units = Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) });
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, { pin: o.pin });
}
// a write that was refused, as what it was refused with, so that the checks after it still run
const tried = (p) => p.catch((e) => ({ refused: (e && e.card) || (e && e.message) || String(e) }));
function later(c, ms) {
  const real = c.window.Date.now.bind(c.window.Date);
  c.window.Date.now = () => real() + ms;
  return () => { c.window.Date.now = real; };
}

(async () => {
  const H = await funded({}, 6000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  // 2,000 in the powers of two it is made of (1,024 + 512 + 256 + 128 + 64 + 16): 1,000 is paid with the 1,024, and 24 of change
  await binaryLoad(H, card, 2000, { pin: '1234' });
  card.tap();
  const paid = await R.W.cardPay(card, { sats: 1000, pin: '1234' });
  ok(paid.sats === 1000 && paid.change && paid.change.sats === 24 && paid.change.written === false && card.balance() === 976,
     'a card holding 2,000 pays 1,000 and is let go; its 24 of change waits for the next tap', JSON.stringify(paid.change));
  card.tap();
  const wrote = await tried(R.W.cardWrite(card, { pin: '1234' }));
  ok(card.balance() === 1000, 'which writes it back, without the holder’s phone being there', card.balance() + ' ' + JSON.stringify(wrote.refused || ''));

  const list = H.W.cardsList();
  ok(list.length === 1 && list[0].key === card.key && list[0].sats === 2000 && list[0].due === false && list[0].date > Date.now() / 1000,
     'the phone that loaded it lists the card, what it last knew on it, and its date', JSON.stringify(list.map((c) => [c.sats, c.due])));

  /* ---- not before its date, and not by anyone else ------------------------- */
  const soon = await H.W.cardTakeBack(card.key).then(() => null, (e) => e);
  ok(soon && soon.card === 'too-soon' && soon.sats === 2000 && soon.date === list[0].date, 'before its date nothing can be taken back, and the date is said', soon && soon.message);
  ok((await why(R.W.cardTakeBack(card.key))) === 'unknown', 'a phone that did not set the card up cannot take it back at all');
  const cash = newCard(H);
  await H.W.cardSetUp(cash, { pin: '0000', recoverable: false });
  ok((await why(H.W.cardTakeBack(cash.key))) === 'unknown', 'nor can anyone take back a card set up as cash');

  /* ---- a month on: the card is lost --------------------------------------- */
  const undo = later(H, MONTH);
  const hBefore = await bal(H);
  ok(H.W.cardsList()[0].due === true, 'a month on, the list says the card can be taken back');
  const back = await H.W.cardTakeBack(card.key);
  ok(back.sats === 976 && (await bal(H)) === hBefore + 976, 'what the phone loaded and the card had not spent comes back: 976 of the 2,000', String(back.sats));
  const entry = history(H).filter((e) => e.hash === back.hash)[0] || {};
  ok(entry.dir === 'in' && entry.sats === 976 && entry.memo === 'from card', 'with one entry, from the card');
  /* marked as a lost card's take-back (`lost`): that card cannot be read, so its own list cannot be opened, and home's history
   * keeps this row (26-render-history-and-contacts.js; the list itself is pinned in history-notes §6) */
  ok(entry.card === card.key && entry.lost === true, 'and the entry names the card and is marked the take-back of a lost card', JSON.stringify([entry.card === card.key, entry.lost]));
  /* (the 1,024 the card paid with at the other phone: the mint says it is spent, which is never acted on, so it was sent to be taken
   * back too, refused, and is kept as spent and not restored until a RESTORE a day later is refused again: tests/flashcard-takeback-word.js) */
  ok(H.W.cardTaken().length === 1 && back.unrestored === 1024, 'and nothing left waiting but the 1,024 the mint refused as already spent', JSON.stringify([H.W.cardTaken().length, back.unrestored]));
  const again = await H.W.cardTakeBack(card.key);
  ok(again.sats === 0 && (await bal(H)) === hBefore + 976, 'taken back a second time, there is nothing more', String(again.sats));

  /* ---- the card turns up again -------------------------------------------- */
  undo();
  card.tap();
  const rBefore = await bal(R);
  const stale = await R.W.cardPay(card, { sats: 500, pin: '1234' }).then(() => null, (e) => e);
  /* (the till is told the mint has not said what became of it: this phone's own swap could be what spent it, and only a fortnight
   * of nothing at its counters with its pieces spent lets it go, tests/flashcard-takeback-word.js) */
  ok(stale && (stale.card === 'spent' || stale.card === 'waiting') && (await bal(R)) === rBefore, 'found again, the card cannot spend what was taken back: nothing is paid', stale && stale.message);

  /* ---- a phone that has read the card since knows its change too ---------- */
  {
    const c2 = newCard(H);
    await H.W.cardSetUp(c2, { pin: '1234', recoverable: true });
    await binaryLoad(H, c2, 1024, { pin: '1234' });
    c2.tap();
    const p2 = await R.W.cardPay(c2, { sats: 200, pin: '1234' });
    c2.tap();
    await tried(R.W.cardWrite(c2, { pin: '1234' }));
    ok(p2.change && p2.change.sats === 824 && c2.balance() === 824, 'another card pays 200 from one piece and holds 824 of change');
    c2.tap();
    await H.W.cardLook(c2);          // the holder checks its balance: the change is now known to the phone
    const undo2 = later(H, MONTH);
    const h0 = await bal(H);
    const b2 = await H.W.cardTakeBack(c2.key);
    undo2();
    ok(b2.sats === 824 && (await bal(H)) === h0 + 824, 'read by its holder’s phone after it was paid with, a card is taken back change and all', String(b2.sats));
  }

  /* ---- the last day before a card's date ----------------------------------
   * A stranger's phone with a route stops taking a piece a day before its date
   * (a week, with none: tests/flashcard-offline.js). The phone
   * that loaded the card is not a stranger to it, and must still be able to
   * empty it and to give its money a new date. */
  {
    const DAY = 24 * 3600 * 1000;
    const c3 = newCard(H);
    await H.W.cardSetUp(c3, { pin: '1234', recoverable: true });
    c3.tap();
    await H.W.cardAdd(c3, { sats: 1024, pin: '1234' });
    const date0 = H.W.cardsList().filter((c) => c.key === c3.key)[0].date;
    const undoH = later(H, 13.5 * DAY), undoR = later(R, 13.5 * DAY);
    c3.tap();
    const looked = await H.W.cardLook(c3);
    ok(H.W.cardIsMine(looked) === true && R.W.cardIsMine(looked) === false, 'a card knows no owner, and each phone knows whether it is its own');
    c3.tap();
    ok((await why(R.W.cardPay(c3, { sats: 100, pin: '1234' }))) === 'renew' && c3.balance() === 1024,
       'half a day before its date another phone will not be paid by it, and nothing is signed');
    /* (2.3: within a day of its date no reader pays with a piece, its own phone included: renewed a day and a half before it, which the
     * renewal's own threshold, ten of the fourteen days, comes long before) */
    // (the mint's word on its pieces first, with no card held, as the card's screen has it: M3)
    await wordFirst(H.W, c3);
    c3.tap();
    const ownLate = await why(H.W.cardRenew(c3, { pin: '1234' }));
    ok(ownLate !== 'went through' && c3.balance() === 1024, 'half a day before its date its own phone cannot renew it either, and nothing is signed', ownLate);
    undoH(); undoR();
    const undoH2 = later(H, 12.5 * DAY), undoR2 = later(R, 12.5 * DAY);
    // (two taps, M3)
    const renewed = await renewTaps(H.W, c3, { pin: '1234' });
    const date1 = H.W.cardsList().filter((c) => c.key === c3.key)[0].date;
    ok(renewed.sats === 1024 && renewed.left === 0 && c3.balance() === 1024 && date1 > date0 + 12 * 24 * 3600 && date1 < date0 + 13 * 24 * 3600,
       'its own phone renews it in two taps: the same 1,024 on the card, dated fourteen days on from the renewal', renewed.sats + ' ' + (date1 - date0));
    c3.tap();
    const p3 = await R.W.cardPay(c3, { sats: 100, pin: '1234' });
    ok(p3.sats === 100, 'and renewed, it pays');
    // RECEIVE: the change goes back on at the next tap, with no PIN
    if (p3.change && p3.change.sats > 0 && !p3.change.written) {
      c3.tap();
      await tried(R.W.cardWrite(c3, { change: true }));
    }
    c3.tap();
    const h1 = await bal(H);
    const out = await H.W.cardWithdraw(c3, { pin: '1234' });
    ok(out.sats === 924 && (await bal(H)) === h1 + 924 && c3.balance() === 0, 'its own phone empties what is left', String(out.sats));
    ok(H.W.cardsList().filter((c) => c.key === c3.key)[0].sats === 0, 'and its list no longer says the card holds what it has spent',
       String(H.W.cardsList().filter((c) => c.key === c3.key)[0].sats));
    undoH2(); undoR2();

    // past its date: the card's own key is no longer asked, and the phone says which road is open
    const c4 = newCard(H);
    await H.W.cardSetUp(c4, { pin: '1234', recoverable: true });
    c4.tap();
    await H.W.cardAdd(c4, { sats: 512, pin: '1234' });
    const undo4 = later(H, MONTH);
    c4.tap();
    ok((await why(H.W.cardWithdraw(c4, { pin: '1234' }))) === 'past-date' && c4.balance() === 512,
       'past its date the card is not asked to sign: its phone is told to take it back instead');
    const b4 = await H.W.cardTakeBack(c4.key);
    undo4();
    ok(b4.sats === 512, 'which it does, with no card', String(b4.sats));
  }

  /* ---- taken back after a launch -----------------------------------------
   * The card's row on file is the one record of what it held and when it can be taken back: kept across a launch, and the
   * phone launched again takes the card back on its date as TAKE IT BACK does, once and no more. */
  {
    const c5 = newCard(H);
    await H.W.cardSetUp(c5, { pin: '1234', recoverable: true });
    c5.tap();
    await H.W.cardAdd(c5, { sats: 1024, pin: '1234' });
    const b0 = await bal(H);
    const row5 = H.W.cardsList().filter((c) => c.key === c5.key)[0];
    ok(row5 && row5.amount === 1024 && row5.due === false && row5.first > 0 && !row5.takenBack,
       'before its date the card’s row says what it held and is not due', JSON.stringify(row5));

    // the phone launched again: the card's row is still there
    const kept = {};
    for (let i = 0; i < H.storage.length; i++) kept[H.storage.key(i)] = H.storage.getItem(H.storage.key(i));
    const H2 = page({ storage: kept, phone: H.phone, sharedMint: H.mint });
    const again = H2.W.cardsList().filter((c) => c.key === c5.key)[0];
    ok(again && again.amount === 1024 && again.date === row5.date && again.first === row5.first,
       'launched again, the phone still has the card’s row as it was', JSON.stringify(again));
    // a month on (the test mint reads the first page's clock): connected, the card is taken back
    const undoA = later(H, MONTH), undoB = later(H2, MONTH);
    await H2.W.connect(MINT, null, null, { remember: true });
    const got = await H2.W.cardTakeBack(c5.key);
    const entry5 = history(H2).filter((e) => e.hash === got.hash)[0] || {};
    ok(got.amount === 1024 && got.unit === 'sat' && (await H2.W.balanceSats()) === b0 + 1024,
       'its date come, the phone launched again takes it back', JSON.stringify(got));
    ok(entry5.dir === 'in' && entry5.sats === 1024 && entry5.lost === true && entry5.card === c5.key,
       'its entry is the ordinary take-back of a lost card', JSON.stringify([entry5.dir, entry5.sats, entry5.lost]));
    ok(H2.W.cardsList().filter((c) => c.key === c5.key)[0].takenBack > 0, 'and the card’s row says it was taken back');
    ok((await H2.W.cardTakeBack(c5.key)).amount === 0 && (await H2.W.balanceSats()) === b0 + 1024, 'and it is never taken twice');
    undoA(); undoB();
  }

  /* ---- RESTORE CARD asks the mint what is still there -------------------------
   * Opened with a route, RESTORE CARD asks the mint, one request a card at this mint and by the take-back's own check
   * (21a-flashcard.js `cardsStillAtMint`), which of the pieces this phone knew are still unspent: the row then says what the
   * take-back will bring, "at the mint", and nothing is spent or swapped by the asking. A card at another mint is not asked;
   * an answer that does not come leaves the row as it was; the next opening's "when last seen" is already the smaller figure. */
  {
    const asked = (c, p) => c.circuits.filter((x) => x.path === p).length;
    const CARDS = 'foxy.flashcard.cards';
    const c6 = newCard(H);
    await H.W.cardSetUp(c6, { pin: '1234', recoverable: true });
    await binaryLoad(H, c6, 2000, { pin: '1234' });
    // paid with at another phone, which this phone never sees: 1,024 of what it knew is spent at the mint, and the 24 of change unknown here
    c6.tap();
    const p6 = await R.W.cardPay(c6, { sats: 1000, pin: '1234' });
    c6.tap();
    await tried(R.W.cardWrite(c6, { pin: '1234' }));
    ok(p6.sats === 1000 && c6.balance() === 1000 && H.W.cardsList().filter((c) => c.key === c6.key)[0].amount === 2000,
       'a card holding 2,000 pays 1,000 at another phone; this phone still has 2,000 on file');

    // a card whose money is at another mint: on file here, never asked about
    const far = '02' + 'ab'.repeat(32);
    const filed = JSON.parse(H.storage.getItem(CARDS));
    filed[far] = Object.assign({}, filed[c6.key], { mint: 'https://n.test', at: 1, seen: 1 });
    H.storage.setItem(CARDS, JSON.stringify(filed));
    ok(H.W.cardsList().filter((c) => c.key === far)[0].amount === 2000, 'and a card at another mint is on file with 2,000');

    /* What the mint SAYS of a lost card's pieces is shown and never acted on (tests/flashcard-takeback-word.js): asked at any number of
     * looks, a piece it says is spent stays in the row's figure and the row keeps its press; only a refused take-back counts. */
    const pre = later(H, MONTH - 15 * 60 * 1000);
    for (const k of H.W.cardsList().filter((c) => !c.takenBack && c.amount > 0 && c.key !== far).map((c) => c.key)) await H.W.cardsStillAtMint(k);
    pre();
    ok(H.W.cardsList().filter((c) => c.key === c6.key)[0].amount === 2000, 'asked, the mint’s “spent” is noted and not believed: the row still says 2,000',
       String(H.W.cardsList().filter((c) => c.key === c6.key)[0].amount));
    const undo6 = later(H, MONTH);
    const a = appOn(H, { screen: 'home', stack: [] });
    a.price = 60000;
    const name6 = a.fcName(c6.key).toUpperCase(), farName = a.fcName(far).toUpperCase(), name5 = a.fcName(H.W.cardsList().filter((c) => c.amount > 0 && c.key !== c6.key && c.key !== far)[0].key).toUpperCase();
    const sub = (n) => (restore(a) && restore(a).row(n) ? restore(a).row(n).sub : '');
    const atThisMint = H.W.cardsList().filter((c) => !c.takenBack && c.amount > 0 && c.key !== far).length;
    const checks0 = asked(H, '/v1/checkstate'), swaps0 = asked(H, '/v1/swap'), bal0 = await bal(H);
    a.fcRestoreLost();
    ok(sub(name6) === '$ 1.20 when last seen' && restore(a).row(name6).ready && sub(farName) === '$ 1.20 when last seen',
       'opened, a ready card’s row says what this phone last knew on it, as before', sub(name6));
    await until('every card at this mint to be asked about', () => asked(H, '/v1/checkstate') - checks0 === atThisMint);
    for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0));
    ok(sub(name6) === '$ 1.20 when last seen' && restore(a).row(name6).ready && restore(a).row(name6).top === 'Ready',
       'the mint says 1,024 of it is spent: noted, not believed; the row still says what this phone knew, and is still ready', sub(name6));
    ok(asked(H, '/v1/checkstate') - checks0 === atThisMint && atThisMint >= 2,
       'one request for each card at this mint with pieces on file, and none more', (asked(H, '/v1/checkstate') - checks0) + ' of ' + atThisMint);
    ok(sub(farName) === '$ 1.20 when last seen', 'a card at another mint is not asked, and its row is as it was', sub(farName));
    ok(/when last seen$/.test(sub(name5)) && restore(a).row(name5).ready,
       'a card whose pieces were all taken back elsewhere keeps its press: the mint’s word alone gives nothing up', sub(name5));
    ok(asked(H, '/v1/swap') === swaps0 && (await bal(H)) === bal0 && !H.W.cardsList().filter((c) => c.key === c6.key)[0].takenBack,
       'nothing is swapped, spent or taken back by the asking');
    ok(H.W.cardsList().filter((c) => c.key === c6.key)[0].amount === 2000, 'and the card’s row on file still says 2,000',
       String(H.W.cardsList().filter((c) => c.key === c6.key)[0].amount));
    ok((await H.W.cardsStillAtMint(far)) === null && asked(H, '/v1/checkstate') - checks0 === atThisMint,
       'asked by itself, the card at another mint answers nothing and sends nothing');

    // the next opening, and the mint does not answer: the rows stay as they are
    H.deaf = true;
    const checks1 = asked(H, '/v1/checkstate');
    const left1 = H.W.cardsList().filter((c) => !c.takenBack && c.amount > 0 && c.key !== far).length;
    a.fcRestoreLost();
    await until('the asking to fail', () => asked(H, '/v1/checkstate') - checks1 === left1);
    for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0));
    ok(left1 === atThisMint && sub(name6) === '$ 1.20 when last seen' && restore(a).row(name6).ready,
       'with no answer from the mint the rows are left as they were', sub(name6) + ' / ' + left1);
    ok((await H.W.cardsStillAtMint(c6.key)) === null, 'and the look answers nothing, never an error');
    H.deaf = false;

    // offline (the phone's own OFFLINE): nothing is asked, and the rows read as they do
    a.offline = true;
    const checks2 = asked(H, '/v1/checkstate');
    a.fcRestoreLost();
    for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0));
    ok(asked(H, '/v1/checkstate') === checks2 && sub(name6) === '$ 1.20 when last seen', 'offline, the mint is not asked and the row reads as when last seen', sub(name6));
    a.offline = false;

    /* pressed: what the mint holds comes back (976), and the 1,024 it says is spent is sent all the same and refused; it is said as
     * already spent, coming back here if this phone spent it, and the row keeps its press */
    a.fcRestoreLost();
    const swaps1 = asked(H, '/v1/swap');
    restore(a).press(name6);
    await until('the money to be back', () => a.state.screen === 'paid');
    ok(a.state.paidAmount === 976 && (await bal(H)) === bal0 + 976 && asked(H, '/v1/swap') > swaps1,
       'pressed, the 976 the mint holds comes back', String(a.state.paidAmount));
    ok(a.toasts.some((t) => /already spent\. If this phone spent it, it comes back here\./.test(t)), 'and the 1,024 refused is said, not given up', a.toasts.join(' | '));
    undo6();
    // (the card at another mint goes, so that nothing after this reads it)
    const tidy = JSON.parse(H.storage.getItem(CARDS));
    delete tidy[far];
    H.storage.setItem(CARDS, JSON.stringify(tidy));
  }

  /* ---- a card loaded on two dates -----------------------------------------
   * A top-up five days on is dated fourteen days from then: on the first date only the first load can be taken back. That part is
   * taken back, and the rest stays the card's, offered again on its own date: the row is not marked taken back while something
   * is left for later (it once was, and RESTORE CARD then said "Restored to this phone" and never offered the rest). */
  {
    const DAY = 24 * 3600 * 1000;
    const c7 = newCard(H);
    await H.W.cardSetUp(c7, { pin: '1234', recoverable: true });
    c7.tap();
    await H.W.cardAdd(c7, { sats: 256, pin: '1234' });
    const undo7a = later(H, 5 * DAY);
    c7.tap();
    await H.W.cardAdd(c7, { sats: 128, pin: '1234' });
    undo7a();
    const row0 = H.W.cardsList().filter((c) => c.key === c7.key)[0];
    ok(row0 && row0.amount === 384 && row0.first < row0.date - 4 * 24 * 3600, 'loaded on two dates five days apart, the card’s row has both',
       JSON.stringify(row0 && [row0.amount, row0.first, row0.date]));
    const b7 = await bal(H);
    const undo7b = later(H, 15 * DAY);
    const first = await H.W.cardTakeBack(c7.key);
    const row1 = H.W.cardsList().filter((c) => c.key === c7.key)[0];
    ok(first.amount === 256 && first.later === 128 && (await bal(H)) === b7 + 256, 'on the first date, the first load comes back and the rest is said to be for later',
       JSON.stringify(first));
    ok(row1 && !row1.takenBack && row1.amount === 128 && row1.due === false && row1.first === row0.date,
       'and the card’s row is not marked taken back: it says the 128 left and waits for its own date', JSON.stringify(row1));
    // RESTORE CARD says so: the row is locked until that date, not "Restored to this phone"
    const a7 = appOn(H, { screen: 'home', stack: [] });
    a7.price = 60000;
    a7.fcRestoreLost();
    for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0));
    const r7 = restore(a7) && restore(a7).row(a7.fcName(c7.key).toUpperCase());
    ok(!!r7 && !r7.ready && r7.top === 'Unlocks in' && r7.sub !== 'Restored to this phone', 'RESTORE CARD shows it locked until the rest’s date',
       r7 && [r7.sub, r7.top, r7.bottom].join(' | '));
    undo7b();
    const undo7c = later(H, 20 * DAY);
    const rest = await H.W.cardTakeBack(c7.key);
    undo7c();
    ok(rest.amount === 128 && !(rest.later > 0) && (await bal(H)) === b7 + 384, 'on its own date the rest comes back too', JSON.stringify(rest));
    ok(H.W.cardsList().filter((c) => c.key === c7.key)[0].takenBack > 0 && H.W.cardsList().filter((c) => c.key === c7.key)[0].amount === 0,
       'and only then is the row taken back, with nothing left on it');
  }

  /* ---- the hold and its margins ------------------------------------------
   * One figure, the hold, that a local test build may shorten (`window.__foxyCardHoldSecs`). At the fourteen days: ahead 14 d, a
   * receiver offline 7 d (a week, as it was at thirty), online 24 h, the card's own phone 10 min, a top-up's date kept while 10 d off,
   * and renewal offered with 10 d left: above the week an offline receiver needs, so a card is renewed before such a phone refuses
   * it. A shortened hold scales every margin, the offline one included (seven of the fourteen days), so the test build behaves as
   * the fourteen days do. */
  {
    const D = 24 * 3600;
    const m = H.W.cardMargins();
    ok(m.hold === 14 * D && m.ahead === 14 * D && m.offline === 7 * D && m.online === D && m.own === D && m.reuse === 10 * D,
       'at the fourteen days: ahead 14 d, offline 7 d, online a day, the owner a day as any reader (2.3), a date kept while 10 d off', JSON.stringify(m));
    ok(H.W.cardRefreshLeft() === 10 * D, 'the owner renews with ten days left', String(H.W.cardRefreshLeft()));
    const a = appOn(H, { screen: 'home', stack: [] });
    ok(a.fcRenewSecs() === 10 * D && a.fcOwnSecs() === D && a.fcHoldDays() === 14, 'and the app offers renewal with ten days left, a day before the date at the latest, for 14 days',
       a.fcRenewSecs() + ' / ' + a.fcOwnSecs() + ' / ' + a.fcHoldDays());
    ok(a.fcRenewSecs() > m.offline, 'renewal comes before a phone with no route would refuse the card: ten days left is above the week it needs');
    H.window.__foxyCardHoldSecs = 600;
    const s = H.W.cardMargins();
    ok(s.hold === 600 && s.ahead === 600 && s.offline === 300 && s.online === 43 && s.own === 43 && s.reuse === 429,
       'a ten-minute hold scales them all, the offline margin to half of it as the week is half of fourteen days', JSON.stringify(s));
    ok(a.fcRenewSecs() === 429 && a.fcOwnSecs() === 43 && a.fcRenewSecs() > a.fcOwnSecs() && a.fcRenewSecs() > s.offline,
       'and the app’s renewal with it, above the offline margin there too (it once kept ten minutes, longer than such a hold’s renewal window)',
       a.fcRenewSecs() + ' / ' + a.fcOwnSecs());
    delete H.window.__foxyCardHoldSecs;
    ok(H.W.cardMargins().hold === 14 * D, 'and with none set, fourteen days again');
  }

  // (a wait that ran out is a failure too: `until` says so)
  failed += until.failed;
  console.log('\n' + (failed ? failed + ' flashcard-takeback check(s) failed' : 'all flashcard-takeback checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
