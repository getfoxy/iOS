'use strict';
/* flashcard-tap-time.js — five seconds a tap (decided 2026-11-06), and the phone's own part of a load made short.
 *
 *     node tests/flashcard-tap-time.js
 *
 * "For a good user experience the first load should not spend more than 5 seconds signing/loading"; "one binary set on first
 * load, refill at first online tap"; and a refill per tap keeps the five seconds. This pins:
 *
 *   the budget: 230 ms a piece of a load (measured on a card with the proof kept) and 205 ms a piece of change, the tap's own commands besides, and so how many
 *     pieces one load and one payment's change write (08a-flashcard.js, "five seconds a tap");
 *   the first load: one binary set of the amount, its piece count and its time by that budget ($25.00 is sixteen pieces);
 *   the first load's rest cut so that every price up to the whole is exact (12,345 and 100,000), as far as thirty pieces allow;
 *   the drawer deepening at later taps a whole set at a time, the smallest size short first, never past the tap's pieces, and the
 *     drawer after the first, second and fourth such taps;
 *   at the defaults, through real taps: a second offline payment from a first load refused for want of exact pieces, a payment's
 *     change cut and written inside its pieces, and a top-up through the card deepening it;
 *   the load sent to the phone as lists of commands, each command the size it always was, stopping at the first the card refuses,
 *     and sent one at a time by a phone that cannot; a card that leaves part way;
 *   no read of the card after a write that went whole, and one where it did not;
 *   the page's background work waiting while a card's sheet is up.
 */
const { funded, newCard, OTHER_WORDS, binaryLoad } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
// how many whole sets of 1, 2, 4 … 1,024 a drawer holds: the exact payments of any price up to 2,047 it makes offline, one after another
const sets = (amounts) => {
  const c = {};
  amounts.forEach((a) => { c[a] = (c[a] || 0) + 1; });
  let n = 0;
  for (;;) {
    for (let d = 1; d <= 1024; d *= 2) if ((c[d] || 0) < n + 1) return n;
    n += 1;
  }
};
const loads = (card) => card.sent.filter((a) => /^b030/.test(a));

(async () => {
  /* ---- 1: the budget ---------------------------------------------------------------------------------------------------- */
  const H = await funded({ realTapCosts: true }, 200000);
  const W = H.W;
  const B = W.cardTapBudget();
  ok(B.tapMs === 5000 && B.provedPieceMs === 230 && B.pieceMs === 205 && B.payOwnMs === 1500 && B.firstDepth === 1 && B.holdAskMs === 650 && B.holdAskings.claim === 4 && B.holdAskings.history === 7 && B.holdAskings.reset === 24, 'five seconds a tap, budgeted at 230 ms a piece of a load where this phone has not timed the card (the mint\u2019s proof kept with it, measured on a card) and 205 ms a piece of change, a payment\u2019s own time with no floor in it; a first load one set deep; the held taps 4, 7 and 24 askings', JSON.stringify(B));
  // (a change tap: four seconds, the keeper's rule of 2026-11-21)
  ok(B.load === Math.floor((5000 - B.loadOwnMs) / B.provedPieceMs) && B.load >= 14 && B.load <= 20 && B.changeTapMs === 4000 && B.change === Math.floor((4000 - B.payOwnMs) / B.pieceMs) && B.change >= 10,
     'a load writes at most what fits after its own read and PIN in five seconds, change what fits after the signing in four', B.load + ' and ' + B.change);
  ok(W.cardTapEstimate('load', B.load) <= 5000 && W.cardTapEstimate('load', B.load + 1) > 5000 && W.cardTapEstimate('change', B.change) <= 4000 && W.cardTapEstimate('change', B.change + 1) > 4000,
     'and those are the most that fit five seconds', String(W.cardTapEstimate('load', B.load)));
  ok(B.teachMs > 0 && B.loadTeaching === Math.floor((5000 - B.loadOwnMs - B.teachMs) / B.provedPieceMs) && W.cardTapEstimate('load', B.loadTeaching) + B.teachMs <= 5000
     && W.cardTapEstimate('load', B.loadTeaching + 1) + B.teachMs > 5000 && B.loadTeaching >= 10 && B.loadTeaching <= 16,
     'a load that also teaches the card its mint’s keys writes what fits the five seconds after the teaching', B.loadTeaching + ' pieces, ' + B.teachMs + ' ms of teaching');
  ok(B.firstLoad === 45 && B.firstLoad > B.load && W.cardTapEstimate('load', B.firstLoad) > 5000 && W.cardTapEstimate('load', B.firstLoad) < 12000,
     'a card\u2019s first load is the one long tap, up to 45 pieces (about eight seconds), whatever the five seconds hold for the taps after it', B.firstLoad + ' pieces, ' + W.cardTapEstimate('load', B.firstLoad) + ' ms by the budget');

  /* ---- 2: the first load is one binary set -------------------------------------------------------------------------------- */
  const first = W.cardStockCut('sat', 2500, B.firstLoad, 0, [], B.firstDepth, true).denominations;
  ok(first.length <= B.firstLoad && first.length >= 8 && first.reduce((a, b) => a + b, 0) === 2500,
     '$25.00 (2,500 cents) as a first load: no more pieces than the first load\u2019s tap holds, all of the money in them, the small sizes stocked', first.join(' '));
  ok(W.cardTapEstimate('load', first.length) <= W.cardTapEstimate('load', B.firstLoad),
     'and its tap, the one long tap and by the budget, with no teaching in it (the set-up taught the mint’s keys): ' + W.cardTapEstimate('load', first.length) + ' ms');

  // a real card, loaded for the first time by its owner, through the phone's sheet
  const card = newCard(H);
  await W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  let seen = await W.cardLook(card, { mine: true, short: true });
  ok(seen.info.wide && seen.info.many, 'a card of 128 places, cut deep');
  let made = await W.cardPrepare(seen, 2500);
  ok(made.pieces === first.length, 'the first load onto it is the cut above, the small sizes stocked within the 45 pieces', String(made.pieces));
  H.nfc = card;
  H.batches.length = 0;
  card.sent.length = 0;
  // (under the PIN, as every load is)
  let r = await W.cardSession('Hold the card.', (link) => W.cardWrite(link, { pin: '1234' }));
  // (the set-up taught the mint's keys: the load's tap writes its pieces and nothing after them)
  /* (PERF-CARD-10, `cardFormPicked`: a card not timed yet is sent its first two pieces by themselves, the first in the 33-byte form
   * (184 bytes with its proof) and the second in the 04 form (216), each timed; the rest go in lists in the faster of the two. Both
   * forms are LOAD_PROOF as the 3.1 applet reads it: the 04 form is made the 33-byte form in place before anything is checked or
   * written, so the card stores the same bytes and its transaction is the same; both fit a short APDU, and the 04 form was every
   * piece's before.) */
  const sizes = loads(card).map((a) => a.length / 2);
  // (a card with no 04 form, 2.3, is not timed: one size, all in lists)
  const probed = sizes[0] !== sizes[1];
  ok(r.amount === 2500 && card.balance() === 2500 && loads(card).length === made.pieces && H.batches.every((n) => n <= 8) && H.batches.reduce((a, b) => a + b, 0) + (probed ? 2 : 0) >= made.pieces,
     'written in lists of at most eight to the phone after the two pieces that time the card, a command a piece as ever', JSON.stringify({ lists: H.batches, loads: loads(card).length }));
  ok(probed ? (sizes[0] === 184 && sizes[1] === 216 && sizes.slice(2).every((n) => n === sizes[2]) && (sizes[2] === 184 || sizes[2] === 216))
     : sizes.every((n) => n === sizes[0]),
     'the first load command in the 33-byte form, the second in the 04 form, and every one after them the same size, of the form kept', JSON.stringify(sizes.slice(0, 4)));
  const after = card.sent.slice(card.sent.indexOf(loads(card).slice(-1)[0]) + 1);
  ok(after.length === 0 && card.sent.filter((a) => /^b038/.test(a)).length === 0 && r.card.balance === 2500 && r.card.info.unspent === made.pieces,
     'nothing taught and nothing read after the pieces: what the card holds is known from what went on', JSON.stringify({ after: after.map((a) => a.slice(0, 6)), bal: r.card.balance }));

  /* ---- 3: later taps deepen it, five seconds at a time ----------------------------------------------------------------------- */
  let have = first.slice();
  const table = [{ tap: 'first load', wrote: first.length, onCard: have.length, sets: sets(have), ms: W.cardTapEstimate('load', first.length) }];
  for (let t = 1; t <= 4; t++) {
    const add = W.cardDeepLadder(2500, B.load, 0, have, 8, true).denominations;
    have = have.concat(add);
    table.push({ tap: 'top-up ' + t, wrote: add.length, onCard: have.length, sets: sets(have), ms: W.cardTapEstimate('load', add.length) });
  }
  ok(table.slice(1).every((x) => x.wrote <= B.load && x.ms <= 5000) && table[0].wrote <= B.firstLoad, 'every tap after the first writes no more than five seconds of pieces, the first no more than its 45', JSON.stringify(table.map((x) => x.wrote)));
  ok(table[1].sets >= 1 && table[4].sets > table[3].sets && table[3].sets > table[2].sets && table[2].sets > table[1].sets,
     'a whole set deeper with every top-up, as the pieces of a tap allow (a first load of this size is cut too short for a whole set)', JSON.stringify(table.map((x) => x.sets)));
  ok(JSON.stringify(table.map((x) => [x.wrote, x.onCard, x.sets])) === JSON.stringify([[36, 36, 1], [8, 44, 2], [7, 51, 3], [10, 61, 4], [17, 78, 6]]),
     'the drawer after the first load and four top-ups of $25.00', JSON.stringify(table.map((x) => [x.wrote, x.onCard, x.sets])));
  // the change of a payment, cut into the drawer's gaps, a whole set at a time and the smallest first, within the change's pieces
  const short = [1024, 512, 256, 128, 64, 32, 16, 8, 4, 2, 1];
  // (the change tap's twelve pieces: the next set's ten and what is left, 477, in two would be more, so the set's sizes as far as they fit)
  const back = W.cardDeepLadder(1500, 24, 0, short, 8, true).denominations;
  ok(back.length <= 24 && [1, 2, 4, 8, 16, 32, 64, 128, 256, 512].every((d) => back.indexOf(d) >= 0) && back.indexOf(1024) < 0
     && back.reduce((a, b) => a + b, 0) === 1500,
     'change of 1,500 onto a drawer one set deep, with the pieces for it: one more of each size from the smallest up as far as the money goes, the rest in powers of two', back.join(' '));
  const backTap = W.cardDeepLadder(1500, B.change, 0, short, 8, true).denominations;
  ok(backTap.length <= B.change && backTap.reduce((a, b) => a + b, 0) === 1500, 'and in a change tap’s ' + B.change + ' pieces: all of it, never more pieces than fit', backTap.join(' '));
  const capped = W.cardDeepLadder(3071, B.change, 0, [], 8, true).denominations;
  ok(capped.length <= B.change && sets(capped) >= 1,
     'more money than a tap can cut whole: as many whole sets as its pieces allow, never more pieces than fit', capped.length + ' pieces');
  const full = W.cardDeepLadder(16376 + 3000, 200, 0, [], 8, true).denominations;
  ok(sets(full) === 8 && full.length === 88 + 7, 'with the room, the plan itself: eight of every size, and 3,000 more in seven powers of two', String(full.length));

  // a top-up of the real card: the pieces it writes, and its tap
  card.tap();
  seen = await W.cardLook(card, { mine: true, short: true });
  made = await W.cardPrepare(seen, 2500);
  const topPieces = made.pieces;
  /* (the keeper's rule, 2026-11-21: a top-up fills the whole sets back first; this card's first load, 2,500 sats, was too little for a whole
   * set of 1 … 2,048, so the top-up's first pieces are the 2,048 and the sizes short of one set, then the small stock with what is left) */
  ok(topPieces >= 4 && topPieces <= B.load && W.cardTapEstimate('load', made.pieces) <= 5000, 'the card’s first top-up: its whole set filled first, in no more pieces than five seconds hold', String(made.pieces));

  /* ---- 4: a phone that cannot send a list, a refusal, a card that leaves -------------------------------------------------------- */
  H.noMany = true;
  H.batches.length = 0;
  card.sent.length = 0;
  r = await W.cardSession('Hold the card.', (link) => W.cardWrite(link, { pin: '1234' }));
  ok(r.amount === 2500 && card.balance() === 5000 && H.batches.length === 0 && loads(card).length === topPieces,
     'a phone with no list: the same pieces, one command at a time', JSON.stringify({ bal: card.balance(), lists: H.batches }));
  H.noMany = false;
  // a card that leaves in the middle of a list: what went on stays on, the rest at the next tap, nothing twice
  card.tap();
  seen = await W.cardLook(card, { mine: true, short: true });
  await W.cardPrepare(seen, 1000);
  const owedBefore = W.cardOwed().length;
  card.sent.length = 0;
  let gone = null;
  await W.cardSession('Hold the card.', (link) => {
    // the card leaves three commands into the first list
    const many = link.sendMany;
    link.sendMany = (apdus) => { card.leaveAfter(3); link.sendMany = many; return many(apdus); };
    return W.cardWrite(link, { pin: '1234' });
  }).catch((e) => { gone = e; });
  const part = card.balance();
  ok(!!gone && gone.card === 'gone' && part > 5000 && part < 6000 && W.cardOwed().length === owedBefore,
     'taken away part way through a list: what went on is on, the rest still owed', JSON.stringify({ e: gone && gone.card, bal: part }));
  r = await W.cardSession('Hold the card.', (link) => W.cardWrite(link, { pin: '1234' }));
  ok(card.balance() === 6000 && W.cardOwed().length === 0, 'and the next tap finishes it, nothing written twice', String(card.balance()));

  /* ---- 5: the read after a write that did not go whole is made ------------------------------------------------------------------ */
  card.tap();
  seen = await W.cardLook(card, { mine: true, short: true });
  await W.cardPrepare(seen, 300);
  // a row filed for another unit is left owed, and the card is read again after the write
  const rows = JSON.parse(H.storage.getItem('foxy.flashcard.owed'));
  rows.push(Object.assign({}, rows[0], { id: 'not-this-one', unit: 'usd', amount: 5, sats: 0, token: rows[0].token }));
  H.storage.setItem('foxy.flashcard.owed', JSON.stringify(rows));
  card.sent.length = 0;
  r = await W.cardSession('Hold the card.', (link) => W.cardWrite(link, { pin: '1234' }));
  const tail = card.sent.slice(card.sent.indexOf(loads(card).slice(-1)[0]) + 1);
  ok(r.left === 1 && tail.some((a) => /^00a4/.test(a) || /^b001/.test(a)), 'a write that left a row owed reads the card again after it', JSON.stringify(tail.map((a) => a.slice(0, 4))));
  H.storage.setItem('foxy.flashcard.owed', JSON.stringify(W.cardOwed().filter((x) => x.id !== 'not-this-one')));

  /* ---- 6: the page's background work waits while a sheet is up ------------------------------------------------------------------ */
  const ran = [];
  ok(!W.cardSheetUp(), 'no sheet up');
  W.cardAfter(() => ran.push('now'));
  ok(ran.join() === 'now', 'with no sheet up, work runs at once');
  let during = null;
  await W.cardSession('Hold the card.', (link) => {
    during = W.cardSheetUp();
    W.cardAfter(() => ran.push('after'));
    ok(ran.join() === 'now', 'while the sheet is up, it waits');
    return W.cardLook(link, { short: true });
  });
  await new Promise((go) => setTimeout(go, 10));
  ok(during === true && !W.cardSheetUp() && ran.join() === 'now,after', 'and runs once the sheet is down', ran.join());

  /* ---- 7: a phone test of the first load's depth: `-FoxyFirstDepth N` on a debug build, and the line the test is read from ---------- */
  {
    const D = await funded({ realTapCosts: true }, 20000);
    // as Foxy/FoxyWebView.swift hands it to a debug build's page launched with `-FoxyFirstDepth 4`
    D.window.FOXY_DEBUG = true;
    D.window.__foxyFirstDepth = 4;
    const lines = [];
    const log0 = D.window.console.log;
    D.window.console.log = (...a) => { lines.push(a.join(' ')); return log0.apply(D.window.console, a); };
    const c4 = newCard(D);
    await D.W.cardSetUp(c4, { pin: '1234', recoverable: true });
    c4.tap();
    const s4 = await D.W.cardLook(c4, { mine: true, short: true });
    const m4 = await D.W.cardPrepare(s4, 2500);
    // (a first load is the one long tap)
    const want4 = D.W.cardStockCut('sat', 2500, B.firstLoad, 0, [], 4, true).denominations;
    ok(m4.pieces === want4.length && lines.some((l) => /a first load is cut 4 deep for this run/.test(l)),
       '-FoxyFirstDepth 4: a first load is cut four deep for that run, and the log says so once', m4.pieces + ' pieces');
    D.nfc = c4;
    lines.length = 0;
    const w4 = await D.W.cardSession('Hold the card.', (link) => D.W.cardWrite(link, { pin: '1234' }));
    const line = lines.filter((l) => /card: wrote \d+ piece\(s\) in \d+ ms, contact \d+ ms from read to done/.test(l))[0] || '';
    const m = /wrote (\d+) piece\(s\) in (\d+) ms, contact (\d+) ms/.exec(line) || [];
    ok(w4.amount === 2500 && Number(m[1]) === m4.pieces && Number(m[3]) >= Number(m[2]),
       'every write ends with "card: wrote N piece(s) in M ms, contact T ms from read to done", the contact from the card\u2019s first answer in the sheet', line);
    D.window.console.log = log0;
    // not a debug build's page: the argument is not read
    const E = await funded({ realTapCosts: true }, 20000);
    E.window.__foxyFirstDepth = 4;
    const c1 = newCard(E);
    await E.W.cardSetUp(c1, { pin: '1234', recoverable: true });
    c1.tap();
    const m1 = await E.W.cardPrepare(await E.W.cardLook(c1, { mine: true, short: true }), 2500);
    ok(m1.pieces === first.length, 'a page that is not a debug build\u2019s cuts the first load as decided, the same cut as above', String(m1.pieces));
  }

  /* ---- 8: every price exact on a first load, and the defaults through real payments and writes --------------------------------- */
  {
    for (const [amt, top] of [[12345, 0], [100000, 0], [32973, 0], [2500, 0]]) {
      const cut = W.cardDeepLadder(amt, B.load, top, [], 1, true, true).denominations;
      ok(cut.length <= B.load && cut.reduce((a, b) => a + b, 0) === amt && W.cardReach(cut) >= 1,
         'a first load of ' + amt + ': all of it, in no more pieces than a tap holds (' + cut.length + ')', 'exact up to ' + W.cardReach(cut));
    }
    const big = W.cardDeepLadder(1310000, B.load, 0, [], 1, true, true).denominations;
    ok(big.length <= B.load && big.reduce((a, b) => a + b, 0) === 1310000 && W.cardReach(big) <= 1310000,
       'a first load of 1,310,000: a tap\u2019s pieces cannot make every price exact; every price up to ' + W.cardReach(big) + ' is', big.length + ' pieces');

    // a card loaded once, by its owner, at the defaults; a till at the same mint
    const O = await funded({ realTapCosts: true }, 9000);
    const T = await funded({ sharedMint: O.mint, words: OTHER_WORDS, realTapCosts: true }, 0);
    const k = newCard(O);
    await O.W.cardSetUp(k, { pin: '1234', recoverable: true });
    k.tap();
    await O.W.cardAdd(k, { sats: 2000, pin: '1234' });
    // (a first load is cut in what a tap holds; a second load deepens the drawer, as the first top-up always has)
    k.tap();
    await O.W.cardAdd(k, { sats: 2000, pin: '1234' });
    const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
    const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
    const pay = (sats, o) => { k.tap(); return T.W.cardPay(k, Object.assign({ sats, pin: '1234' }, o || {})).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message) })); };
    offline(T);
    /* (the card's own change made offline, which a till allows since the keeper's decisions of 2026-11-21 (tests/flashcard-offline-change.js),
     * is switched off here: this check's subject is how far the drawer pays exactly) */
    T.W.cardOfflineChange(false);
    /* (the first load is a whole binary set and the second load stocks the small sizes: the drawer pays the price exactly more than
     * once, one after another, and then it is refused for want of exact pieces, never paid with change while offline) */
    let exactPaid = 0, stoppedBy = null;
    for (let i = 0; i < 8 && !stoppedBy; i++) {
      const got = await pay(700, { offline: true });
      if (got.refused) stoppedBy = got.refused; else if (got.sats === 700) exactPaid += 1; else stoppedBy = 'odd';
    }
    ok(exactPaid >= 2 && stoppedBy === 'inexact' && k.balance() === 4000 - 700 * exactPaid,
       'offline, the drawer of two loads pays one price exactly more than once, and then the same price is refused for want of exact pieces (NO CHANGE WHILE OFFLINE)',
       JSON.stringify({ paid: exactPaid, stoppedBy, card: k.balance() }));
    T.W.cardOfflineChange(true);
    online(T);
    await T.W.claimUnclaimed().catch(() => {});
    /* (coming online starts the swap of the pieces the offline payments landed into this phone's own seed (`_cardReseed`, a timer at
     * 0 ms), and it reserves counters on the same wallet. A payment set out while it runs saw two reservations, and was refused with
     * "could not set out the swap", the card not asked, nothing spent (found 2026-12-05: about 2 runs in 7; fixed in Build 35, pinned in
     * part 12). Here the swap is let land first all the same, as the change is the subject; the wait is bounded, and the check below
     * says so if it did not end) */
    for (let i = 0; i < 400 && JSON.parse(T.storage.getItem('foxy.card.free') || '[]').length; i++) await new Promise((r) => setTimeout(r, 50));
    ok(JSON.parse(T.storage.getItem('foxy.card.free') || '[]').length === 0,
       'back online, the pieces taken with no route are swapped into this phone\u2019s seed before the next payment is set out', T.storage.getItem('foxy.card.free'));
    // online, the same price is paid with change, and the change is cut and written inside its tap's pieces
    const heldBefore = k.balance();
    const three = await pay(700);
    const owedChange = T.W.cardOwed().filter((r) => r.card === k.key);
    const changePieces = owedChange.reduce((n, r) => n + (T.W.tokenInfo(r.token) || { proofs: [] }).proofs.length, 0);
    k.tap();
    // (the card's own change goes back on with LOAD_CHANGE: a refusal of it is this check's to say, below)
    await T.W.cardWrite(k, { change: true }).catch(() => T.W.cardWrite(k, { pin: '1234' })).catch((e) => e);
    ok(three.sats === 700 && !three.refused && changePieces <= B.change && k.balance() === heldBefore - 700,
       'online, the price is paid with change, cut inside a payment\u2019s pieces and written at the change tap', JSON.stringify({ card: k.balance(), change: three.change, changePieces }));
    // a top-up through the card deepens it
    k.tap();
    const balBefore = k.balance();
    const before = sets((await O.W.cardLook(k, { mine: true })).pieces.map((x) => x.amount));
    k.tap();
    const seenK = await O.W.cardLook(k, { mine: true, short: true });
    const top = await O.W.cardPrepare(seenK, 2500);
    k.tap();
    await O.W.cardWrite(k, { pin: '1234' });
    k.tap();
    const afterK = await O.W.cardLook(k, { mine: true });
    // (re-pinned 2026-11-27 on purpose: a top-up is one long tap of up to the first load's 45, the keeper's rule; it was B.load, the five seconds)
    ok(top.pieces <= B.firstLoad && k.balance() === balBefore + 2500 && sets(afterK.pieces.map((x) => x.amount)) > before,
       'a top-up through the card: inside the long tap\u2019s 45 pieces, and a whole set deeper', JSON.stringify({ pieces: top.pieces, before, sets: sets(afterK.pieces.map((x) => x.amount)) }));
  }

  /* ---- 9: once the card has signed it is let go at once, change or none; the holder is never asked to hold while the mint answers ---- */
  {
    const O = await funded({ realTapCosts: true }, 9000);
    const T = await funded({ sharedMint: O.mint, words: OTHER_WORDS, realTapCosts: true }, 0);
    const k = newCard(O);
    await O.W.cardSetUp(k, { pin: '1234', recoverable: true });
    await binaryLoad(O, k, 4160, { pin: '1234' });
    T.nfc = k;
    // the mint takes its time over the swap
    T.hang = () => ({ reach: true, answerAfter: 500 });
    T.sheet.length = 0;
    k.tap();
    const slow = await T.W.cardSession('Hold the card.', (link) => T.W.cardPay(link, { sats: 100, pin: '1234', keepSheet: true })).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    const endAt = T.sheet.findIndex((x) => /^end:/.test(x));
    ok(!slow.refused && slow.sats === 100 && slow.change && slow.change.sats > 0 && !slow.change.written && endAt >= 0,
       'a payment whose change is owed: the card is let go, the change stays owed to it', JSON.stringify({ paid: slow.refused || slow.sats, change: slow.change, sheet: T.sheet }));
    ok(!T.sheet.some((x) => /^say:/.test(x)) && T.sheet.filter((x) => /^again:/.test(x)).length === 0,
       'and the sheet says nothing more to hold on to while the mint answers, and does not ask for the card again', T.sheet.join(' | '));
    ok(T.W.cardOwed().some((r) => r.card === k.key), 'the change is owed to the card, for its next tap anywhere');
    T.hang = null;
  }

  /* ---- 10: what a payment tap asks of the card: a proof read once, and a refusal of the outputs ends the payment ---------------------------- */
  {
    const O = await funded({ realTapCosts: true }, 9000);
    const T = await funded({ sharedMint: O.mint, words: OTHER_WORDS, realTapCosts: true }, 0);
    const k = newCard(O);
    await O.W.cardSetUp(k, { pin: '1234', recoverable: true });
    await binaryLoad(O, k, 4160, { pin: '1234' });
    T.nfc = k;
    const dleq = () => k.sent.filter((a) => a.slice(0, 4) === 'b01a').length;
    // a payment given up after its pieces were proved (a wrong PIN): the same pieces are asked for again at the next tap
    k.tap();
    k.sent.length = 0;
    T.batches.length = 0;
    const first = await T.W.cardPay(k, { sats: 100, pin: '0000' }).then(() => 'paid', (e) => (e && e.card) || (e && e.message));
    const read1 = dleq();
    const held1 = T.W._cardProvedCount();
    k.tap();
    k.sent.length = 0;
    const second = await T.W.cardPay(k, { sats: 100, pin: '1234' }).then((r) => r.sats, (e) => (e && e.card) || (e && e.message));
    ok(second === 100 && read1 > 0 && held1 > 0 && dleq() === 0,
       'a piece proved at an earlier tap as the very piece it is (keyset, amount, point, secret) is not read for its proof again', JSON.stringify({ first, read1, held1, second, readNow: dleq() }));
    // the card refuses the first command of outputs: the payment is given up, and the card is never asked to sign
    {
      const O3 = await funded({ realTapCosts: true }, 20000);
      const T3 = await funded({ sharedMint: O3.mint, words: OTHER_WORDS, realTapCosts: true }, 0);
      const k3 = newCard(O3);
      await O3.W.cardSetUp(k3, { pin: '1234', recoverable: true });
      k3.tap();
      await O3.W.cardAdd(k3, { sats: 8000, pin: '1234' });
      k3.tap();
      await O3.W.cardAdd(k3, { sats: 8000, pin: '1234' });
      const refusing = Object.create(k3);
      refusing.send = (a) => (/^b023/i.test(a) ? Promise.resolve('6a80') : k3.send(a));
      T3.nfc = refusing;
      k3.tap();
      k3.sent.length = 0;
      const out = await T3.W.cardSession('Hold the card.', (link) => T3.W.cardPay(link, { sats: 3333, pin: '1234' })).then((r) => 'paid ' + r.sats, (e) => (e && e.card) || (e && e.message));
      ok(!/^paid/.test(out) && k3.sent.filter((a) => /^b024/i.test(a)).length === 0 && k3.balance() === 16000,
         'a refusal of the outputs ends the payment: the card is not asked to sign, and nothing is taken', JSON.stringify({ out, signs: k3.sent.filter((a) => /^b024/i.test(a)).length, card: k3.balance() }));
    }
    // a card that answers differently is a different piece: held by everything the proof is of, so any one of them changed is read and proved
    {
      const piece = { id: '00aabbccddeeff00', amount: 64, C: '02' + 'ab'.repeat(32), secret: '["P2PK",{"nonce":"n"}]' };
      const same = T.W._cardProvedKey(Object.assign({}, piece));
      ok(same === T.W._cardProvedKey(piece) && ['id', 'amount', 'C', 'secret'].every((f) => T.W._cardProvedKey(Object.assign({}, piece, { [f]: f === 'amount' ? 128 : f === 'C' ? '03' + 'cd'.repeat(32) : f === 'id' ? '00aabbccddeeff01' : '["P2PK",{"nonce":"m"}]' })) !== same),
         'a proof is held by the keyset, the amount, the point and the secret together: change any one and it is not the piece that was proved');
    }
    // a card that answers differently is a different piece: it is read and proved
    T.W._cardProvedReset();
    ok(T.W._cardProvedCount() === 0, 'and what is held as proved is let go at once where asked');
  }

  /* ---- 11: the newest block is kept fresh on home and while a card's screen or the till is up, with one timer ------------------------- */
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'app', '26u-header-warm.js'), 'utf8');
    let asked = 0;
    const fakeWindow = { FoxyWallet: { headerWarm: () => { asked += 1; return Promise.resolve({}); } } };
    const Warm = new Function('window', 'return class {\n' + src + '\n};')(fakeWindow);
    const a = new Warm();
    a.state = { screen: 'home', fc: null, till: null };
    a.syncHeaderWarm();
    a.syncHeaderWarm();
    ok(asked === 1 && !!a._headerWarmT, 'arriving on home: the newest block is asked for at once, and one timer runs (not one more per render)', String(asked));
    a.state = { screen: 'flashcard', fc: { key: 'k' }, till: null };
    a.syncHeaderWarm();
    ok(asked === 1 && !!a._headerWarmT, 'home to a card: the same timer goes on, nothing asked twice', String(asked));
    a.state = { screen: 'send', fc: null, till: null };
    a.syncHeaderWarm();
    ok(!a._headerWarmT, 'a screen that is neither home, a card nor the till ends the timer');
    a.state = { screen: 'home', fc: null, till: null };
    a.syncHeaderWarm();
    ok(asked === 2 && !!a._headerWarmT, 'back on home: asked again at once (the wallet reuses one kept under ten minutes)', String(asked));
    a.state = { screen: 'send', fc: null, till: { role: 'keeper' } };
    a.syncHeaderWarm();
    ok(asked === 2 && !!a._headerWarmT, 'the till keeps it on off home');
    a.state = { screen: 'send', fc: null, till: null };
    a.syncHeaderWarm();
    ok(!a._headerWarmT, 'and it ends with the till');
  }

  /* ---- 12: a payment set out while the swap into the seed's own runs waits for it, and is not refused ---------------------------------
   * (found 2026-12-05/06: a card payment prepared while `_cardReseed` was at the mint saw the reseed's counters reserved on the same
   * wallet as well as its own, and was refused "could not set out the swap", nothing spent, fine on a retry. The plan now waits for the
   * reseed it meets, and a reseed that meets a plan being set out steps aside and is tried again) */
  {
    const O = await funded({ realTapCosts: true }, 20000);
    const T = await funded({ sharedMint: O.mint, words: OTHER_WORDS, realTapCosts: true }, 0);
    const k = newCard(O);
    await O.W.cardSetUp(k, { pin: '1234', recoverable: true });
    await binaryLoad(O, k, 16383, { pin: '1234' });
    const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
    const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
    const pay = (sats, o) => { k.tap(); return T.W.cardPay(k, Object.assign({ sats, pin: '1234' }, o || {})).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message) })); };
    // (the swap into the seed's own held back, so this check starts it itself)
    T.W._cardReseedMs = 3600000;
    offline(T);
    const off1 = await pay(64, { offline: true });
    online(T);
    const free = () => JSON.parse(T.storage.getItem('foxy.card.free') || '[]').length;
    const landed = async () => { await T.W.claimUnclaimed().catch(() => {}); for (let i = 0; i < 200 && !free(); i++) await new Promise((r) => setTimeout(r, 25)); };
    await landed();
    ok(off1.sats === 64 && free() > 0, 'a payment taken with no route leaves pieces no seed makes', JSON.stringify({ paid: off1.refused || off1.sats, free: free() }));
    // the reseed's swap takes 700 ms at the mint; nothing else is held
    let swaps = 0;
    T.hang = () => (++swaps === 1 ? { reach: true, answerAfter: 700 } : null);
    /* the payment is started after the reseed has begun and before it has reserved its counters (held there 150 ms): the window the
     * refusal was found in */
    const said = [];
    const log0 = console.log;
    let paying = null, t0 = 0;
    T.W._testCardReseedHold = () => {
      if (paying) return null;
      t0 = Date.now();
      console.log = (...a) => { said.push(a.join(' ')); log0(...a); };
      paying = pay(100);
      return new Promise((r) => setTimeout(r, 150));
    };
    // (and the payment's plan held open 300 ms, so the reseed's counters would be reserved inside it, were it not waited for)
    T.W._testCardPlanHold = () => new Promise((r) => setTimeout(r, 300));
    const reseed = T.W._cardReseed('sat');
    await new Promise((r) => setTimeout(r, 30));
    const paid = paying ? await paying : { refused: 'the reseed never began' };
    console.log = log0;
    const waited = Date.now() - t0;
    T.W._testCardReseedHold = null;
    T.W._testCardPlanHold = null;
    const setOut = Number((/card: signed in \d+ ms \(set out (\d+)/.exec(said.join('\n')) || [])[1]);
    const r = await reseed;
    T.hang = null;
    ok(!paid.refused && paid.sats === 100, 'a card payment set out while the swap into the seed’s own is at the mint is paid, not refused', JSON.stringify({ paid: paid.refused || paid.sats }));
    ok(r && r.reseeded > 0 && free() === 0, 'and that swap lands as well', JSON.stringify(r));
    ok(setOut >= 0 && setOut < 900, 'and its swap is set out without waiting on the mint’s answer to that swap (700 ms), only for its counters to be reserved (held 150 ms here; the plan itself held 300 ms)', 'set out in ' + setOut + ' ms');
    console.log('     (the payment met a reseed 700 ms long at the mint: set out in ' + setOut + ' ms, ' + waited + ' ms in all, the card let go at its signature)');
    // and the other way round: a reseed that starts while a payment is being set out steps aside (busy), and goes after it
    offline(T);
    const off2 = await pay(16, { offline: true });
    online(T);
    await landed();
    ok(off2.sats === 16 && free() > 0, 'a second payment with no route leaves pieces no seed makes again');
    let during = null;
    const hook = T.W._testCardPlanHold;
    T.W._testCardPlanHold = () => { if (during) return null; during = T.W._cardReseed('sat'); return during; };
    const paid2 = await pay(100);
    T.W._testCardPlanHold = hook;
    const r2 = await during;
    ok(!paid2.refused && paid2.sats === 100 && r2 && r2.skipped === 'busy', 'a reseed started while a payment is being set out steps aside, and the payment is paid', JSON.stringify({ paid: paid2.refused || paid2.sats, r2 }));
    const r3 = await T.W._cardReseed('sat');
    ok(r3 && r3.reseeded > 0 && free() === 0, 'and the reseed after it lands', JSON.stringify(r3));
    // a reseed that stalls before it reserves holds a payment 1.5 s at the most, never longer
    offline(T);
    const off3 = await pay(8, { offline: true });
    online(T);
    await landed();
    let paying3 = null;
    const said3 = [];
    T.W._testCardReseedHold = () => {
      if (paying3) return null;
      console.log = (...a) => { said3.push(a.join(' ')); log0(...a); };
      paying3 = pay(100);
      return new Promise((r) => setTimeout(r, 4000));
    };
    const reseed4 = T.W._cardReseed('sat');
    await new Promise((r) => setTimeout(r, 30));
    const got3 = paying3 ? await paying3 : { refused: 'the reseed never began' };
    console.log = log0;
    T.W._testCardReseedHold = null;
    await reseed4;
    const setOut3 = Number((/card: signed in \d+ ms \(set out (\d+)/.exec(said3.join('\n')) || [])[1]);
    ok(off3.sats === 8 && !got3.refused && got3.sats === 100 && setOut3 >= 1400 && setOut3 < 2500,
       'a reseed that stalls before it reserves its counters holds a card payment\u2019s setting out 1.5 s at the most, and then it is paid', JSON.stringify({ paid: got3.refused || got3.sats, setOut: setOut3 }));
  }

  console.log('\n| tap | pieces written | estimated contact (230 ms a piece) | pieces on the card | whole sets (exact offline payments) |');
  table.forEach((x) => console.log('| ' + x.tap + ' | ' + x.wrote + ' | ' + (x.ms / 1000).toFixed(2) + ' s | ' + x.onCard + ' | ' + x.sets + ' |'));
  console.log('\n' + (failed ? failed + ' flashcard-tap-time check(s) failed' : 'all flashcard-tap-time checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
