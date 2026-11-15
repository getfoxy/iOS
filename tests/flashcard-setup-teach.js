'use strict';
/* flashcard-setup-teach.js: no keys taught at set-up, the first load teaches them, in one long tap (Cashu Card 2.3).
 *
 *     node tests/flashcard-setup-teach.js
 *
 * A 2.3 card takes the teaching of a keyset it holds no piece of yet (KEYSET_KEYS P1 = 0 enters the keyset in its table). The keeper
 * decided (2026-11-15) that the set-up teaches nothing: the tap is about 1.2 s shorter, and a card of both currencies has each keyset
 * entered in its own unit by its first piece (a version 00 keyset ID names no unit). So:
 *
 *   1  the set-up of a card with an owner sends no KEYSET_KEYS and the card's table holds no taught keyset; the first load writes its
 *      pieces and then teaches the keyset of the pieces' unit, in the same tap, under the PIN (a dollar card the dollar keyset, a
 *      bitcoin card the bitcoin one); a keyset the mint has retired is not taught;
 *   2  a card of an older file answers 6A88 to the teaching: the set-up has nothing to be refused, so it goes on as ever, and the first
 *      load teaches as it always did; a card whose table holds no keyset of the mint's (the mint moved on) is taught by the deposit;
 *   3  a card with no owner (a holder with no phone) is taught nothing at its set-up and at its first deposit;
 *   4  the first load of a card is one long tap of up to 45 pieces with the teaching after them, a progress of pieces written of the
 *      whole, and later top-ups keep the five seconds (and the time of a teaching where they teach);
 *   5  a card lifted part way through that long tap keeps what was written, and the rest is owed to the next tap: the teaching is
 *      done in whichever tap finishes the load, and never twice.
 */
const { funded, newCard, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sentLike = (card, prefix) => card.sent.filter((a) => a.slice(0, prefix.length) === prefix);
const ENTRY_KEYS = 0x02;
const taughtOf = (card) => card.state.book ? card.state.book.table.filter((x) => (x.state & 0x40) && (x.state & ENTRY_KEYS)).map((x) => x.keyset) : [];
const loadsOf = (card) => sentLike(card, 'b030');

(async () => {
  const H = await funded({ feePpk: 0, realTapCosts: true }, 200000);
  const W = H.W;
  const B = W.cardTapBudget();
  const KS = H.mint.keysetId().slice(0, 16);

  /* ---- 1: the set-up teaches nothing; the first load writes its pieces and then teaches the keyset, in its tap -------------------------- */
  {
    const card = newCard(H);
    card.sent.length = 0;
    await W.cardSetUp(card, { pin: '1234', recoverable: true });
    ok(sentLike(card, 'b038').length === 0, '1  the set-up sends no KEYSET_KEYS', String(sentLike(card, 'b038').length));
    ok(card.state.owner && taughtOf(card).length === 0 && card.state.book.table.filter((x) => x.state & 0x40).length === 0,
       '1  and the card has its owner, and its table holds no keyset, taught or entered', JSON.stringify(card.state.book.table.filter((x) => x.state)));
    ok(card.balance() === 0, '1  nothing is on the card');
    // the first load: pieces, then the teaching
    card.tap();
    card.sent.length = 0;
    const r = await W.cardAdd(card, { sats: 3000, pin: '1234' });
    const teach = sentLike(card, 'b038');
    const lastLoad = card.sent.map((a) => a.slice(0, 4)).lastIndexOf('b030');
    ok(r.amount === 3000 && card.balance() === 3000 && loadsOf(card).length > 0, '1  the first load writes its pieces', String(loadsOf(card).length));
    ok(teach.map((a) => a.slice(4, 6)).join() === '00,01,01,01,02' && teach[0].slice(10, 26) === KS,
       '1  and teaches the mint’s keyset: begun with its name, sixteen keys six a command, and finished', teach.map((a) => a.slice(4, 6)).join());
    ok(lastLoad >= 0 && card.sent.indexOf(teach[0]) > lastLoad, '1  after the pieces, in the same tap');
    ok(taughtOf(card).join() === KS && card.state.book.table.filter((x) => x.state & 0x40).length === 1,
       '1  the card’s table now holds the keyset, taught, and holds no other', taughtOf(card).join());
    // the next load teaches nothing: the card says it was taught
    card.tap();
    card.sent.length = 0;
    await W.cardAdd(card, { sats: 300, pin: '1234' });
    ok(sentLike(card, 'b038').length === 0, '1  a second load teaches nothing', String(sentLike(card, 'b038').length));
  }

  /* ---- 1b: a dollar card is taught the mint's dollar keyset at its first load, a bitcoin card its bitcoin one ------------------------- */
  {
    const U = await funded({ feePpk: 0, realTapCosts: true, units: ['sat', 'usd'] }, 1000);
    await U.W.claim((await U.W.invoice(2000, '', { unit: 'usd' })).hash);
    const usd = U.mint.usdId.slice(0, 16), sat = U.mint.keysetId().slice(0, 16);
    const rows = (c) => c.state.book.table.filter((x) => (x.state & 0x40) && (x.state & ENTRY_KEYS)).map((x) => x.keyset + ':' + (x.state & 1));
    const dollars = newCard(U);
    await U.W.cardSetUp(dollars, { pin: '1234', recoverable: true, unit: 'usd' });
    ok(rows(dollars).length === 0, '1b a dollar card is taught nothing at its set-up', rows(dollars).join());
    dollars.tap();
    await U.W.cardAdd(dollars, { amount: 500, unit: 'usd', pin: '1234' });
    ok(rows(dollars).join() === usd + ':1', '1b its first load teaches the mint’s dollar keyset and not the bitcoin one', rows(dollars).join());
    const bits = newCard(U);
    await U.W.cardSetUp(bits, { pin: '1234', recoverable: true });
    ok(rows(bits).length === 0, '1b a bitcoin card at the same mint is taught nothing at its set-up', rows(bits).join());
    bits.tap();
    await U.W.cardAdd(bits, { sats: 700, pin: '1234' });
    ok(rows(bits).join() === sat + ':0', '1b its first load teaches the bitcoin keyset and not the dollar one', rows(bits).join());
  }

  /* ---- 1c: a mint that has moved on: only the keyset in use is taught, at the first load --------------------------------------------------------------- */
  {
    const R = await funded({ feePpk: 0, realTapCosts: true }, 1000);
    const old = R.mint.keysetId().slice(0, 16);
    R.mint.rotate();
    const fresh = R.mint.keysetId().slice(0, 16);
    const P = await funded({ feePpk: 0, realTapCosts: true, sharedMint: R.mint, words: OTHER_WORDS }, 1000);
    const c = newCard(P);
    await P.W.cardSetUp(c, { pin: '1234', recoverable: true });
    c.tap();
    await P.W.cardAdd(c, { sats: 500, pin: '1234' });
    const rows = c.state.book.table.filter((x) => (x.state & 0x40) && (x.state & ENTRY_KEYS)).map((x) => x.keyset);
    ok(old !== fresh && rows.join() === fresh, '1c at its first load the keyset the mint signs in now is taught, and the one it retired is not', JSON.stringify({ old, fresh, taught: rows }));
  }

  /* ---- 2: an older file answers 6A88: nothing counted taught, the first load teaches ------------------------------------------------ */
  {
    const old = newCard(H, undefined, { teachNoEntry: false });
    old.sent.length = 0;
    const set = await W.cardSetUp(old, { pin: '2222', recoverable: true }).then(() => 'set', (e) => (e && e.card) || (e && e.message));
    const t = sentLike(old, 'b038');
    ok(set === 'set' && t.length === 0 && old.state.owner && taughtOf(old).length === 0,
       '2  a card that answers 6A88: nothing asked of it at set-up, so the set-up goes on and the card has its owner, nothing taught', JSON.stringify({ set, teach: t.map((a) => a.slice(4, 6)), taught: taughtOf(old) }));
    old.tap();
    old.sent.length = 0;
    const r = await W.cardAdd(old, { sats: 3000, pin: '2222' });
    const teach = sentLike(old, 'b038');
    const lastLoad = old.sent.map((a) => a.slice(0, 4)).lastIndexOf('b030');
    ok(r.amount === 3000 && teach.map((a) => a.slice(4, 6)).join() === '00,01,01,01,02' && old.sent.indexOf(teach[0]) > lastLoad && taughtOf(old).join() === KS,
       '2  its first load teaches the keyset after the pieces, as it always did', teach.map((a) => a.slice(4, 6)).join());

    // a card whose table holds no keyset of the mint's any more (the mint moved on): the deposit teaches the keyset it needs
    const moved = newCard(H);
    await W.cardSetUp(moved, { pin: '3333', recoverable: true });
    moved.state.book.table.forEach((x) => { x.state = 0; });
    ok(taughtOf(moved).length === 0, '2  (a card whose table lost the keyset taught at its set-up)');
    moved.tap();
    moved.sent.length = 0;
    const r2 = await W.cardAdd(moved, { sats: 1000, pin: '3333' });
    ok(r2.amount === 1000 && taughtOf(moved).join() === KS && sentLike(moved, 'b038').length === 5,
       '2  the deposit teaches the keyset the card does not hold taught', JSON.stringify({ taught: taughtOf(moved), teach: sentLike(moved, 'b038').length }));
  }

  /* ---- 3: a card with no owner is taught at its first deposit, not at its set-up ------------------------------------------------------ */
  {
    const holder = newCard(H);
    holder.sent.length = 0;
    await W.cardSetUpFor(holder, { pin: '4444' });
    ok(sentLike(holder, 'b038').length === 0 && taughtOf(holder).length === 0, '3  a card set up for a holder with no phone is taught nothing at its set-up');
    holder.tap();
    await W.cardPrepare(await W.cardLook(holder, { short: true }), 800);
    holder.tap();
    holder.sent.length = 0;
    await W.cardWrite(holder, { pin: '4444' });
    ok(taughtOf(holder).join() === KS && sentLike(holder, 'b038').length === 5, '3  its first deposit teaches the keyset', JSON.stringify(taughtOf(holder)));
  }

  /* ---- 4: the first load is one long tap, up to 45 pieces, with the teaching after them ----------------------------------------------------- */
  {
    // (a debug build's `-FoxyFirstDepth 4`: a first load that is more than five seconds of pieces)
    W._cardFirstDepth = 4;
    const long = newCard(H);
    await W.cardSetUp(long, { pin: '1234', recoverable: true });
    long.tap();
    const seen = await W.cardLook(long, { mine: true, short: true });
    const made = await W.cardPrepare(seen, 2500);
    ok(made.pieces > B.load && made.pieces <= B.firstLoad && W.cardTapEstimate('load', made.pieces) > 5000,
       '4  a first load of more pieces than five seconds hold is cut whole: ' + made.pieces + ' pieces', made.pieces + ' of at most ' + B.firstLoad);
    long.tap();
    long.sent.length = 0;
    H.batches.length = 0;
    const steps = [];
    H.nfc = long;
    const r = await W.cardSession('Hold the card.', (link) => W.cardWrite(link, { pin: '1234', progress: (p) => { if (p.step === 'writing') steps.push(p.i + '/' + p.n); } }));
    ok(r.amount === 2500 && long.balance() === 2500 && loadsOf(long).length === made.pieces, '4  written in one tap: all its pieces, all of the money', loadsOf(long).length + ' pieces');
    const teach4 = sentLike(long, 'b038');
    ok(teach4.map((a) => a.slice(4, 6)).join() === '00,01,01,01,02' && long.sent.indexOf(teach4[0]) > long.sent.map((a) => a.slice(0, 4)).lastIndexOf('b030') && taughtOf(long).join() === KS,
       '4  and the teaching of the mint’s keys after them, in the same tap', teach4.map((a) => a.slice(4, 6)).join());
    const at = steps.map((x) => Number(x.split('/')[0]));
    ok(at.length > 1 && steps.every((x) => x.split('/')[1] === String(made.pieces)) && at.every((n, i) => n >= 1 && n <= made.pieces && (i === 0 || n > at[i - 1])) && at[at.length - 1] > made.pieces - 8,
       '4  the progress says the piece it is at of the whole, ' + made.pieces + ', rising to the last list', steps[0] + ' ... ' + steps[steps.length - 1]);
    W._cardFirstDepth = 0;

    // more than 45 pieces of plan (eight deep): cut to 45, all of the money still on it
    W._cardFirstDepth = 8;
    const wide = newCard(H);
    await W.cardSetUp(wide, { pin: '1234', recoverable: true });
    wide.tap();
    const made2 = await W.cardPrepare(await W.cardLook(wide, { mine: true, short: true }), 30000);
    ok(made2.pieces <= B.firstLoad && made2.pieces > B.load, '4  a plan of more pieces is cut to what the long tap holds: ' + made2.pieces, String(made2.pieces));
    wide.tap();
    wide.sent.length = 0;
    const r2 = await W.cardWrite(wide, { pin: '1234' });
    ok(r2.amount === 30000 && wide.balance() === 30000 && loadsOf(wide).length === made2.pieces && loadsOf(wide).length <= B.firstLoad,
       '4  and written whole in one tap', JSON.stringify({ wrote: loadsOf(wide).length, bal: wide.balance() }));
    W._cardFirstDepth = 0;

    // later top-ups keep the five seconds: taught (what fits after the teaching, none where taught) and untaught
    long.tap();
    const top = await W.cardPrepare(await W.cardLook(long, { mine: true, short: true }), 2500);
    ok(top.pieces <= B.load && W.cardTapEstimate('load', top.pieces) <= 5000 && top.pieces > 0,
       '4  a top-up after it keeps the five seconds: ' + top.pieces + ' pieces', W.cardTapEstimate('load', top.pieces) + ' ms by the budget');
    const un = newCard(H, undefined, { teachNoEntry: false });
    await W.cardSetUp(un, { pin: '5555', recoverable: true });
    await W.cardAdd(un, { sats: 300, pin: '5555' });
    un.tap();
    const cap = W.cardTapCap(await W.cardLook(un, { mine: true, short: true }), 'load');
    ok(cap <= B.load && cap >= 1, '4  and a tap that has still to teach keeps that time too: at most ' + cap + ' pieces', String(cap));
  }

  /* ---- 4b: the first load fills the 45 with the small-piece stock, and every price up to the whole stays exact ---------------------- */
  {
    const amt = [1000, 2500, 5000, 13004, 32510, 65020];
    for (const n of amt) {
      const cut = W.cardStockCut('sat', n, B.firstLoad, 0, [], 1, true).denominations;
      const small = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024].filter((d) => d <= W.cardSmallTop('sat') && d * 5 <= n);
      const have = (d) => cut.filter((x) => x === d).length;
      ok(cut.reduce((a, b) => a + b, 0) === n && cut.length <= B.firstLoad && cut.length >= 36 && small.slice(0, 4).every((d) => have(d) >= 3) && W.cardReach(cut) >= Math.min(n, 2047),
         '4b a first load of ' + n + ' fills the long tap with stock: ' + cut.length + ' pieces, at least three of each of the smallest sizes, all of the money, every price exact', cut.join(' '));
    }
  }

  /* ---- 4c: a mint that charges for each piece gets the lean binary set, which its fee sum can always split ------------------------- */
  {
    const F = await funded({ feePpk: 1000, realTapCosts: true }, 6000);
    for (const n of [1990, 2000]) {
      const c = newCard(F);
      await F.W.cardSetUp(c, { pin: '1234', recoverable: true });
      c.tap();
      const made = await F.W.cardPrepare(await F.W.cardLook(c, { mine: true, short: true }), n).then((m) => m, (e) => ({ error: e.message }));
      ok(!made.error && made.pieces <= 24, '4c at a mint that charges a sat a piece, a first load of ' + n + ' is made, in the lean binary set: ' + (made.error || made.pieces + ' pieces'));
    }
  }

  /* ---- 5: lifted in the middle of the long tap: what was written stays, the rest is owed ----------------------------------------------- */
  {
    W._cardFirstDepth = 4;
    const cut = newCard(H);
    await W.cardSetUp(cut, { pin: '1234', recoverable: true });
    cut.tap();
    const made = await W.cardPrepare(await W.cardLook(cut, { mine: true, short: true }), 2500);
    cut.tap();
    cut.sent.length = 0;
    // it leaves a few commands into the list of pieces
    let gone = null;
    H.nfc = cut;
    await W.cardSession('Hold the card.', (link) => {
      const many = link.sendMany;
      link.sendMany = (apdus) => { cut.leaveAfter(20); link.sendMany = many; return many(apdus); };
      return W.cardWrite(link, { pin: '1234' });
    }).catch((e) => { gone = e; });
    const part = cut.balance();
    const owed = W.cardOwed().filter((x) => x.card === cut.key);
    ok(!!gone && gone.card === 'gone' && part > 0 && part < 2500 && owed.length > 0,
       '5  lifted part way: what was written is on the card and the rest stays owed to it', JSON.stringify({ e: gone && gone.card, bal: part, owed: owed.length }));
    const teachedFirst = sentLike(cut, 'b038').length;
    cut.tap();
    cut.sent.length = 0;
    const r = await W.cardSession('Hold the card.', (link) => W.cardWrite(link, { pin: '1234' }));
    const teach5 = sentLike(cut, 'b038');
    ok(cut.balance() === 2500 && W.cardOwed().filter((x) => x.card === cut.key).length === 0 && teachedFirst === 0
       && teach5.map((a) => a.slice(4, 6)).join() === '00,01,01,01,02' && taughtOf(cut).join() === KS,
       '5  the next tap finishes it: all the money, nothing owed, the keyset taught once, in the tap that finished it and not in the lifted one', JSON.stringify({ bal: cut.balance(), wrote: loadsOf(cut).length, of: made.pieces, amount: r.amount }));
    ok(new Set(cut.state.slots.filter((x) => x.status === 1).map((x) => x.data)).size === made.pieces, '5  and no piece is on the card twice');
    W._cardFirstDepth = 0;
  }

  console.log(failed ? failed + ' flashcard-setup-teach check(s) failed' : 'all flashcard-setup-teach checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
