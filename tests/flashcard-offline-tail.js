'use strict';
/* flashcard-offline-tail.js — a card pays a till with no route, and its change needs more pieces than the card makes itself: the tail.
 *
 *     node tests/flashcard-offline-tail.js
 *     FOXY_CARD_VERSION=3.1 node tests/flashcard-offline-tail.js
 *
 * The keeper's decision of 2026-11-27 ("the tail end of change should never be that much value", build/wallet/08a2-offline-tail.js): the
 * card makes its largest change pieces in its free openings, the rest (the tail) is this phone's own outputs in the signed swap, owed to
 * the card and never this phone's; once online it is set aside at settling, locked to the card, and the card picks it up at its next PIN
 * tap. Capped: 256 sats or 25 cents a payment, 1,000 sats or $1 owed by one till to one card. Pinned here, with the books off by 0 after
 * every step:
 *   1  a tail under the cap (1,024 pays 513: 511 of change, the card makes its eight largest, 1 sat of tail): kept, the price alone counted,
 *      the tail owed; settled, the tail set aside and locked to the card; the card's next PIN tap puts all of the change on; the row ends;
 *   2  a card with change already open (four openings): its four largest, the tail the rest (255 of change, 240 by the card, 15 tail);
 *   3  a tail exactly at the payment's cap (256), taken; one over it (384), refused in plain words before the card signs anything;
 *   4  the cap for one card across payments (laid smaller, 300, so two payments reach it): the second refused, saying what is owed; with the
 *      shipped cap, the same payment is taken, and the figure owed is the two tails;
 *   5  the app killed between settling and the re-lock: the tail held on disk, out of the pile and every balance; a relaunch locks it to the
 *      card; and a page killed with the pieces in both the row and the pile takes them out of the pile again;
 *   6  the mint refuses the payment at settling (spent elsewhere): no tail is owed, nothing is held, the entry failed;
 *   7  a dollar card: the tail in cents, kept, settled, made, put on; over 25 cents refused in dollars;
 *   8  a dollar card at a till that holds bitcoin (two balances): only the price is swapped into sats, never the tail;
 *   9  a card at another mint offline: still refused, as before;
 *  10  the screens: the till's card after the payment and the PIN pad's line say how much goes back to the card once the phone is online;
 *  13  a till whose home is now another mint (the red team's d10): its PIN tap puts the tail on, and the card's own change waits, kept
 *      (`keys`: the card's mint's keys are not in hand away from it); it is not lost: back at the card's mint the PIN tap puts it on, and a
 *      stranger's phone at the card's mint picks it up from the mint;
 *  14  a tie of change between two tail candidates goes to the least tail (`cardOfflineBest`, each ranked with its real tail);
 *  11  the keeper's rule for every offline payment (2026-11-27): the least change value in all wins, a tail or not: 31 with a tail of 1 over
 *      32 the card makes all of; and a tie on change goes to the set with no tail, then the fewest pieces.
 */
const { funded, newCard, binaryLoad, settle, history, MINT, MINT2, OTHER_WORDS, CARD_V } = require('./flashcard-kit');
const { booksWrong, noBooks } = require('./harness');
const { appOn, card: shown } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const read = (c, k, d) => { try { const v = JSON.parse(c.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const sum = (l) => (l || []).reduce((n, p) => n + (Number(p && p.amount) || 0), 0);
const pile = (c, unit) => read(c, 'foxy.cashu.proofs.' + MINT + (unit === 'usd' ? '@usd' : ''), []);
const owedRows = (c) => read(c, 'foxy.flashcard.owed', []);
const converts = (c) => read(c, 'foxy.cashu.convert', []);
const entryOf = (c, hash) => history(c).filter((e) => e.hash === hash)[0] || {};
const bal = (c) => c.W.balanceSats();
const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
const pending = (card) => card.state.openings.filter((x) => x.state === 'pending');
const signs = (card) => card.sent.filter((a) => /^b024/.test(a)).length;
const tailOf = (c, hash) => c.W.cardTails().filter((t) => t.entry === hash)[0] || {};
const booksGood = (name, ...pages) => {
  const wrong = [];
  pages.forEach((c) => booksWrong(c).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books are off by 0', wrong.join(' | '));
};

/* H, the card's owner, its card loaded in the powers of two of `o.binary` (a card with no exact set for most prices, `binaryLoad`);
 * R, a till at the same mint holding nothing. `o.usd`: a dollar card at a mint with both units, loaded in cents. */
async function world(o) {
  const opts = o || {};
  const units = opts.usd ? { units: ['sat', 'usd'] } : {};
  const H = await funded(Object.assign({}, units), 40000);
  if (opts.usd) await H.W.claim((await H.W.invoice(opts.binary * 2 + 1000, '', { unit: 'usd' })).hash);
  const R = await funded(Object.assign({ sharedMint: H.mint, words: OTHER_WORDS }, units), 0);
  const card = newCard(H, undefined, opts.usd ? { format: 4 } : undefined);
  await H.W.cardSetUp(card, Object.assign({ pin: '1234', recoverable: true }, opts.usd ? { unit: 'usd' } : {}));
  await binaryLoad(H, card, opts.binary || 1024, { pin: '1234' });
  return { H, R, card };
}
async function payOffline(R, card, amount, o) {
  offline(R);
  card.tap();
  card.sent.length = 0;
  const ask = (o && o.usd) ? { asks: [{ unit: 'usd', amount }] } : { sats: amount };
  return R.W.cardPay(card, Object.assign(ask, { pin: '1234', offline: true }, (o && o.more) || {})).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message), error: e }));
}
async function goOnline(R) {
  online(R);
  await R.W.claimUnclaimed();
  await settle();
  await settle();
}

(async () => {
  /* ---- 1: a tail under the cap: 1,024 pays 513, 511 of change, the card's eight largest (510), a tail of 1 ---------------------- */
  {
    const { H, R, card } = await world();
    const got = await payOffline(R, card, 513);
    const id = String(got.hash || '').slice(4);
    ok(got.kept === true && got.amount === 513 && got.change && got.change.amount === 511 && got.change.tail === 1 && got.change.offline === true,
       '1 with no route, 1,024 pays 513: kept, 511 of change due, 1 of it the tail (it was refused before: nine pieces)', JSON.stringify(got.refused ? got.error.message : got.change));
    ok(pending(card).length === 8 && pending(card).reduce((n, x) => n + x.amount, 0) === 510,
       '1 the card made its eight largest pieces (510) in its eight openings', JSON.stringify(pending(card).map((x) => x.amount)));
    const rec = R.W.cardKept(id) || {};
    const t = tailOf(R, got.hash);
    ok(rec.amount === 513 && rec.cardChange === 510 && rec.tail === 1 && t.state === 'owed' && t.n === 1 && t.card === card.key,
       '1 the kept record counts the price alone, and the tail is owed to that card', JSON.stringify({ amount: rec.amount, cc: rec.cardChange, tail: rec.tail, t: t.state }));
    const e = entryOf(R, got.hash);
    ok((await bal(R)) === 513 && e.sats === 513 && e.changeSats === 1 && e.changeState === 'not handed' && R.W.cardTailOwed(card.key) === 1,
       '1 the till’s balance and entry are the price; the entry says 1 sat of change still owed to the card', JSON.stringify({ bal: await bal(R), s: e.sats, c: e.changeSats, st: e.changeState }));
    booksGood('1 kept', R);
    await goOnline(R);
    const t2 = tailOf(R, got.hash);
    const row = owedRows(R).filter((r) => r.offTail && r.forHash === got.hash)[0] || {};
    const e2 = entryOf(R, got.hash);
    ok(R.W.cardKept(id).state === 'settled' && t2.state === 'made' && row.sats === 1 && row.card === card.key && row.owedId === undefined && t2.owedId === row.id,
       '1 online: settled, the tail locked to the card and filed as owed to it', JSON.stringify({ kept: R.W.cardKept(id).state, t: t2.state, row }));
    ok((await bal(R)) === 513 && sum(pile(R)) === 513 && e2.sats === 513 && e2.changeState === 'not handed' && /^card/.test(e2.memo),
       '1 the till holds 513, never the tail; its entry still says the change is owed to the card', JSON.stringify({ bal: await bal(R), pile: sum(pile(R)), s: e2.sats, memo: e2.memo }));
    booksGood('1 settled and re-locked', R);
    card.tap();
    const w = await R.W.cardWrite(card, { pin: '1234' }).then((r) => r, (x) => ({ e: x && (x.card || x.message) }));
    await R.W.cardTailRun();
    ok(card.balance() === 511 && tailOf(R, got.hash).state === 'done' && R.W.cardTailOwed(card.key) === 0 && entryOf(R, got.hash).changeState === 'given back',
       '1 the card’s next PIN tap at the till puts all 511 on, the tail with it; nothing owed any more', JSON.stringify({ card: card.balance(), w: w && (w.e || w.amount), t: tailOf(R, got.hash).state }));
    booksGood('1 picked up', R, H);
  }

  /* ---- 2: change already open: four openings, the card's four largest, the rest the tail --------------------------------------- */
  {
    const { R, card } = await world({ binary: 3072 });
    const first = await payOffline(R, card, 2040);
    const got = await payOffline(R, card, 769);
    ok(first.kept && first.change && first.change.amount === 8 && !first.change.tail && got.kept === true && got.change && got.change.amount === 255 && got.change.tail === 15,
       '2 with one change open: 1,024 pays 769, the card makes 240 (128+64+32+16), the tail is 15', JSON.stringify(got.refused ? got.error.message : got.change));
    ok(pending(card).length === 5, '2 five openings in use: one, and the four of this payment', String(pending(card).length));
    booksGood('2 kept', R);
    await goOnline(R);
    ok(tailOf(R, got.hash).state === 'made' && (await bal(R)) === 2040 + 769, '2 settled: the 15 locked to the card, the till holds the two prices', JSON.stringify(tailOf(R, got.hash)));
    booksGood('2 settled', R);
  }

  /* ---- 3: at the payment's cap, and over it -------------------------------------------------------------------------------------- */
  {
    // 8,192 + 2,048: 2,040 opens one (8 of change); then 256 from the 8,192 leaves 7,936, the card's four 7,680, a tail of 256
    const A = await world({ binary: 10240 });
    await payOffline(A.R, A.card, 2040);
    const at = await payOffline(A.R, A.card, 256);
    ok(at.kept === true && at.change && at.change.tail === 256 && A.R.W._cardTailCaps('sat').one === 256, '3 a tail of 256, the cap for one payment: taken', JSON.stringify(at.refused ? at.error.message : at.change));
    booksGood('3 at the cap', A.R);
    const B = await world({ binary: 10240 });
    await payOffline(B.R, B.card, 2040);
    const before = B.card.balance();
    const over = await payOffline(B.R, B.card, 128);
    ok(over.refused === 'inexact' && over.error.tailCap === 'big' && signs(B.card) === 0 && B.card.balance() === before && B.R.W.cardKeptWaiting().length === 1,
       '3 a tail of 384, over the cap: refused before the card signs anything', JSON.stringify({ refused: over.refused, cap: over.error && over.error.tailCap }));
    ok(/would leave more than 256 sats of change for this phone to send back later/.test((over.error && over.error.message) || ''), '3 and it says why, plainly', over.error && over.error.message);
    booksGood('3 over the cap', B.R);
  }

  /* ---- 4: the cap for one card, across payments --------------------------------------------------------------------------------- */
  {
    // 16,384 + 8,192 + 2,048: 2,040 (8 of change), 256 from the 8,192 (a tail of 256), then 14,400 from the 16,384: 1,984 of change, the
    // card's three (1,792) in the openings left, a tail of 192
    const { R, card } = await world({ binary: 26624 });
    await payOffline(R, card, 2040);
    const a = await payOffline(R, card, 256);
    R.W._cardTailCaps('sat', { one: 256, all: 300 });
    const b = await payOffline(R, card, 14400);
    ok(a.kept && a.change.tail === 256 && R.W.cardTailOwed(card.key) === 256 && b.refused === 'inexact' && b.error.tailCap === 'owed' && signs(card) === 0,
       '4 with 256 owed and 300 the most for one card, a payment with a tail of 192 is refused', JSON.stringify({ a: a.change, b: b.refused, cap: b.error && b.error.tailCap }));
    ok(/already owes this card 256 sats of change, and it can owe one card 300 sats at the most/.test((b.error && b.error.message) || ''), '4 saying what it owes the card, and the most', b.error && b.error.message);
    R.W._cardTailCaps('sat', null);
    const c = await payOffline(R, card, 14400);
    ok(R.W._cardTailCaps('sat').all === 1000 && c.kept === true && c.change.tail === 192 && R.W.cardTailOwed(card.key) === 448,
       '4 with the shipped cap of 1,000: taken, and 448 is owed to the card in all', JSON.stringify({ c: c.refused || c.change, owed: R.W.cardTailOwed(card.key) }));
    booksGood('4 two tails owed', R);
    await goOnline(R);
    ok(R.W.cardTailOwed(card.key) === 448 && R.W.cardTails().filter((t) => t.state === 'made').length === 2, '4 settled and locked: still owed until the card has them', String(R.W.cardTailOwed(card.key)));
    booksGood('4 settled', R);
  }

  /* ---- 5: the app killed between settling and the re-lock ---------------------------------------------------------------------- */
  {
    const { H, R, card } = await world();
    R.W._cardTailAuto(false);
    const got = await payOffline(R, card, 513);
    await goOnline(R);
    const t = tailOf(R, got.hash);
    ok(R.W.cardKept(got.hash.slice(4)).state === 'settled' && t.state === 'held' && typeof t.token === 'string' && sum(pile(R)) === 513 && (await bal(R)) === 513,
       '5 settled and not re-locked yet: the tail held on its row, out of the pile and the balance', JSON.stringify({ t: t.state, pile: sum(pile(R)) }));
    booksGood('5 held', R);
    // (a scan of the seed while the tail is held finds this phone's own outputs unspent: they are spoken for, never filed as balance, F1)
    const scanned = await R.W.scanSeed(null, [MINT]);
    await R.W.adoptScan(scanned, { merge: true });
    await settle();
    ok(sum(pile(R)) === 513 && (await bal(R)) === 513 && tailOf(R, got.hash).state === 'held', '5 a seed scan while it is held files none of the tail into the pile',
       JSON.stringify({ pile: sum(pile(R)), bal: await bal(R) }));
    booksGood('5 after a scan', R);
    // killed between the row and the pile's write: the tail's pieces in both
    const held = R.W.tokenInfo(t.token).proofs;
    R.storage.setItem('foxy.cashu.proofs.' + MINT, JSON.stringify(pile(R).concat(held)));
    // (this page is the one killed: the relaunch, on its storage, is the one judged from here)
    noBooks(R, 'killed, and relaunched as R2');
    const R2 = await funded({ sharedMint: H.mint, words: OTHER_WORDS, storage: R.storage }, 0);
    R2.booksFrom = R.booksFrom;
    online(R2);
    await R2.W.cardTailRun();
    await settle();
    ok(tailOf(R2, got.hash).state === 'made' && sum(pile(R2)) === 513 && owedRows(R2).some((r) => r.offTail && r.forHash === got.hash),
       '5 the relaunch takes the doubled pieces out of the pile again, and locks the tail to the card', JSON.stringify({ t: tailOf(R2, got.hash).state, pile: sum(pile(R2)) }));
    booksGood('5 relaunched and re-locked', R2);
    card.tap();
    await R2.W.cardWrite(card, { pin: '1234' }).then(null, () => null);
    ok(card.balance() === 511, '5 and the card picks it up at its next PIN tap', String(card.balance()));
  }

  /* ---- 6: the mint refuses at settling --------------------------------------------------------------------------------------- */
  {
    const { R, card } = await world();
    const got = await payOffline(R, card, 513);
    R.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? '400\n{"code":11001,"detail":"Token already spent"}' : null);
    await goOnline(R);
    R.fate = null;
    const e = entryOf(R, got.hash);
    ok(R.W.cardKept(got.hash.slice(4)).state !== 'settled' && e.state === 'failed' && tailOf(R, got.hash).state === 'void' && R.W.cardTailOwed(card.key) === 0 && (await bal(R)) === 0,
       '6 refused as spent: the payment failed, and no tail is owed or held', JSON.stringify({ kept: R.W.cardKept(got.hash.slice(4)).state, e: e.state, t: tailOf(R, got.hash).state }));
    booksGood('6 refused', R);
  }

  /* ---- 7: a dollar card ------------------------------------------------------------------------------------------------------- */
  {
    const { H, R, card } = await world({ usd: true, binary: 3072 });
    await payOffline(R, card, 2040, { usd: true });
    const got = await payOffline(R, card, 769, { usd: true });
    const t = tailOf(R, got.hash);
    ok(got.kept === true && got.unit === 'usd' && got.change && got.change.tail === 15 && t.unit === 'usd' && t.amount === 15 && !(t.sats > 0),
       '7 a dollar card: a tail of 15 cents, owed in cents', JSON.stringify(got.refused ? got.error.message : { change: got.change, t }));
    booksGood('7 kept', R);
    await goOnline(R);
    ok(tailOf(R, got.hash).state === 'made' && owedRows(R).some((r) => r.offTail && r.unit === 'usd' && r.amount === 15) && sum(pile(R, 'usd')) === 2040 + 769,
       '7 settled: the 15 cents locked to the card, the dollar pile the two prices', JSON.stringify({ t: tailOf(R, got.hash).state, pile: sum(pile(R, 'usd')) }));
    booksGood('7 settled', R);
    /* (a dollar card's top-up pieces are $5.12 at the most since b5/no-rate-at-setup, `cardPieceLimit`: $10.24 goes on as two 512s. 504
     * from one opens one (8 of change); 4 from the other leaves 508, the card's four 480 and a tail of 28 cents, over the 25) */
    const B = await world({ usd: true, binary: 1024 });
    const opened = await payOffline(B.R, B.card, 504, { usd: true });
    const over = await payOffline(B.R, B.card, 4, { usd: true });
    ok(opened.kept && opened.change && opened.change.amount === 8, '7 the card opens one change of 8 cents first', JSON.stringify(opened.change || opened.refused));
    ok(over.refused === 'inexact' && over.error.tailCap === 'big' && /more than \$\s?0\.25 of change/.test(over.error.message || ''),
       '7 a dollar tail over 25 cents: refused, said in dollars', over.error && over.error.message);
    booksGood('7 refused', B.R, H);
  }

  /* ---- 8: a dollar card at a till that holds bitcoin: the price is swapped into sats, never the tail -------------------------- */
  {
    const { R, card } = await world({ usd: true, binary: 3072 });
    R.W.setWalletChoice({ hold: 'bitcoin' });
    await payOffline(R, card, 2040, { usd: true });
    const got = await payOffline(R, card, 769, { usd: true });
    const cv = converts(R).filter((x) => 'req-' + x.id === got.hash)[0] || {};
    ok(got.kept === true && got.change.tail === 15 && entryOf(R, got.hash).convert === 'owed' && JSON.stringify(cv).indexOf('784') < 0,
       '8 kept at a till that holds bitcoin: owed its swap into sats, for the price', JSON.stringify(cv));
    await goOnline(R);
    ok(tailOf(R, got.hash).state === 'made' && owedRows(R).some((r) => r.offTail && r.unit === 'usd' && r.amount === 15),
       '8 settled: the tail stays cents and goes back to the card', JSON.stringify(tailOf(R, got.hash)));
    booksGood('8 two balances', R);
  }

  /* ---- 9: a card at another mint, offline: refused as before ----------------------------------------------------------------- */
  {
    const { H, card } = await world();
    const X = await funded({ second: true, sharedMint: H.mint, mint: MINT2, words: THIRD }, 0);
    const got = await payOffline(X, card, 513);
    ok(!!got.refused && !got.kept && X.W.cardTails().length === 0 && card.balance() === 1024, '9 a till at another mint with no route: refused, nothing signed, no tail', String(got.refused));
  }

  /* ---- 10: the screens ------------------------------------------------------------------------------------------------------- */
  {
    const { R } = await world();
    const a = appOn(R, { screen: 'confirm' });
    a.fcChangeOffline(511, 'sat', 0, 1);
    const c = shown(a) || {};
    ok(/511/.test(String(c.title)) && /This phone holds the customer’s change until it’s online\. Connect it soon\. .*1 of change goes back to the card once this phone is online\./.test(String(c.all)),
       '10 the till: the change due, and the line that says how much of it this phone sends back to the card once online', String(c.all));
    const b = appOn(R, { screen: 'confirm' });
    b.fcChangeOffline(24, 'sat');
    ok(String((shown(b) || {}).all).indexOf('goes back to the card once') < 0, '10 with no tail, no such line', String((shown(b) || {}).all));
    const p = appOn(R, { screen: 'confirm' });
    p._fcPayNote = { pays: 1024, back: 511, unit: 'sat', tail: 1 };
    const said = p.fcPayNoteWords(true);
    ok(/^ This phone is offline\. The card pays .*1,024 and gets .*511 back once this phone is online\. .*1 of change goes back to the card once this phone is online\.$/.test(said),
       '10 the PIN pad, for the card’s holder: the same line', said);
  }

  /* ---- 11: the least change in all wins ------------------------------------------------------------------------------------ */
  {
    // 2,048 + 1,024 + 1: 2,040 opens one (8 of change), so four openings are free; then 993: the 1,024 alone leaves 31 (five pieces, the
    // card's four and a tail of 1), the 1,024 and the 1 leave 32 (one piece, all the card's). The least change, 31, wins.
    const { R, card } = await world({ binary: 3073 });
    const first = await payOffline(R, card, 2040);
    const got = await payOffline(R, card, 993);
    ok(first.kept && first.change.amount === 8 && got.kept === true && got.change && got.change.amount === 31 && got.change.tail === 1 && card.balance() === 1,
       '11 the least change value wins: 31 with a tail of 1, not 32 the card makes all of; the 1 sat stays on the card',
       JSON.stringify({ first: first.change || first.refused, got: got.change || got.refused, card: card.balance() }));
    booksGood('11 least change', R);
    const order = R.W._cardOfflineOrder;
    ok(order({ change: 32, tail: 0, pieces: 3 }, { change: 32, tail: 1, pieces: 1 }) < 0 && order({ change: 31, tail: 1, pieces: 1 }, { change: 32, tail: 0, pieces: 1 }) < 0
       && order({ change: 32, tail: 1, pieces: 1 }, { change: 32, tail: 1, pieces: 2 }) < 0,
       '11 the order: least change first; on a tie of change, no tail wins (even with more pieces); then the fewest pieces');
  }

  /* ---- 11b: 1,024 + 1 pays 513: the 1,024 alone (511, the card's 510 and a tail of 1) over the 1,024 and the 1 (512, all the card's) */
  {
    const { R, card } = await world({ binary: 1025 });
    const got = await payOffline(R, card, 513);
    ok(got.kept === true && got.change && got.change.amount === 511 && got.change.tail === 1 && card.balance() === 1,
       '11b 1,024 + 1 pays 513 with the 1,024 alone: 511 of change, not 512 (red team d7)', JSON.stringify({ change: got.change || got.refused, card: card.balance() }));
    booksGood('11b', R);
  }

  /* ---- 12: across the tiers too: a set of more than 32 pieces that leaves less change wins, where the card can sign it in one tap -- */
  {
    // 128 and forty pieces of 2: 71 is paid with the 128 (57 of change) where a set of 32 pieces at the most is asked (32 x 2 = 64 is too
    // little), and with thirty-six 2s (1 of change) from the wider search: 36 pieces and one change output, about 3 s of the card's time
    const { H, R, card } = await world({ binary: 128 });
    let loaded = 0;
    for (let i = 0; i < 40; i++) {
      const r = await binaryLoad(H, card, 2, { pin: '1234' }).then(() => true, () => false);
      if (!r) break;
      loaded += 1;
    }
    const got = await payOffline(R, card, 71);
    const wideOk = !/^3\./.test(CARD_V);
    ok(loaded === 40 && got.kept === true && got.change && got.change.amount === (wideOk ? 1 : 57),
       wideOk ? '12 the wider set wins on less change: 36 pieces of 2 leave 1, not the 128’s 57'
              : '12 on 3.x a payment that makes the card’s change names 32 pieces at the most: the 128, 57 of change',
       JSON.stringify({ loaded, change: got.change || got.refused }));
    booksGood('12 across the tiers', R);
    ok(R.W._cardOfflineTapMs(36, 1) <= 5000 && R.W._cardOfflineTapMs(117, 0) > 5000, '12 the card time the wider set is held to: five seconds', String(R.W._cardOfflineTapMs(36, 1)));
  }

  /* ---- 13: a till whose home is now another mint ---------------------------------------------------------------------------- */
  for (const stranger of [false, true]) {
    const H = await funded({}, 40000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, second: true }, 0);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    await binaryLoad(H, card, 1024, { pin: '1234' });
    const got = await payOffline(R, card, 513);
    await goOnline(R);
    await R.W.connect(MINT2, null, null, { remember: true });
    await settle(); await settle();
    card.tap();
    await R.W.cardWrite(card, { pin: '1234' }).then(null, () => null);
    await settle();
    const kept = owedRows(R).filter((r) => r.card === card.key && Array.isArray(r.blind));
    ok(got.change.tail === 1 && card.balance() === 1 && kept.length === 1 && kept[0].sats === 510 && kept[0].stuck === true && kept[0].why === 'keys',
       '13 at a till now home at another mint, the PIN tap puts on the tail; the card’s own 510 waits, kept (older code: the same for any card change)',
       JSON.stringify({ card: card.balance(), kept: kept.map((r) => [r.sats, r.stuck, r.why]) }));
    if (stranger) {
      const B = await funded({ sharedMint: H.mint, words: THIRD }, 0);
      online(B);
      card.tap(); await B.W.cardLook(card); await settle(); await settle();
      card.tap();
      const put = await B.W.cardChangePickup(card).then((r) => r, () => ({}));
      ok(put.amount === 510 && card.balance() === 511, '13 not lost: a stranger’s phone at the card’s mint picks the 510 up from the mint', JSON.stringify({ put: put.amount, card: card.balance() }));
      booksGood('13 picked up elsewhere', R, B, H);
    } else {
      await R.W.connect(MINT, null, null, { remember: true });
      await settle();
      card.tap();
      await R.W.cardWrite(card, { pin: '1234' }).then(null, () => null);
      await settle();
      ok(card.balance() === 511 && owedRows(R).filter((r) => r.card === card.key).length === 0, '13 not lost: back at the card’s mint, the till’s PIN tap puts the 510 on', String(card.balance()));
      booksGood('13 back home', R, H);
    }
  }

  /* ---- 14: a tie of change between tail candidates goes to the least tail ----------------------------------------------------- */
  {
    const { R } = await world();
    const best = R.W._cardOfflineBest([{ set: ['easy'], change: 40, tail: 9, pieces: 3 }, { set: ['wide'], change: 40, tail: 2, pieces: 40 },
                                       { set: ['more'], change: 41, tail: 0, pieces: 1 }]);
    ok(best && best.set[0] === 'wide', '14 equal change: the least tail wins, even over fewer pieces', JSON.stringify(best && best.set));
  }

  /* ---- 15: a tail set aside while the swap into the seed's own is under way never takes a piece that swap spends (backlog 573) -------
   * (the tail was set aside outside the proof lock: a reseed that had picked its pieces and not yet listed them on its swap's record lost
   * one to the tail, spent it, and the re-lock put the spent piece back in the pile, the balance over by it. Now under the lock) */
  {
    const { R, card } = await world();
    R.W._cardTailAuto(false);
    R.W._cardReseedMs = 3600000;
    const got = await payOffline(R, card, 513);
    await goOnline(R);
    const t = tailOf(R, got.hash);
    const free = () => read(R, 'foxy.card.free', []);
    ok(R.W.cardKept(got.hash.slice(4)).state === 'settled' && t.state === 'held' && free().length > 0,
       '15 settled with a held tail, and pieces taken with no route wait to be swapped into the seed', JSON.stringify({ t: t.state, free: free().length }));
    // as a page killed after settling and before the tail was set aside: the tail owed again, its pieces back in the pile
    const heldBack = R.W.tokenInfo(t.token).proofs;
    R.storage.setItem('foxy.cashu.proofs.' + MINT, JSON.stringify(pile(R).concat(heldBack)));
    R.storage.setItem('foxy.flashcard.tails', JSON.stringify(read(R, 'foxy.flashcard.tails', []).map((x) => (x.id === t.id ? Object.assign({}, x, { state: 'owed', token: undefined }) : x))));
    const picked = {};
    let running = null;
    R.W._testCardReseedHold = () => {
      if (running) return null;
      const f = {};
      free().forEach((x) => { f[x] = true; });
      pile(R).forEach((p) => { if (f[p.secret]) picked[p.secret] = true; });
      // the tails' walk comes while the reseed holds its pieces, before its swap is on record
      running = R.W.cardTailRun();
      return new Promise((r) => setTimeout(r, 200));
    };
    const re = await R.W._cardReseed('sat');
    R.W._testCardReseedHold = null;
    await running;
    await settle();
    const t2 = tailOf(R, got.hash);
    const tailSecrets = t2.token ? R.W.tokenInfo(t2.token).proofs.map((p) => p.secret) : [];
    const lost = tailSecrets.filter((x) => picked[x]);
    ok(re && re.reseeded > 0 && Object.keys(picked).length > 0, '15 the reseed swapped its pieces', JSON.stringify({ re, picked: Object.keys(picked).length }));
    ok(lost.length === 0 && /^(held|pile)$/.test(t2.state),
       '15 the tail set aside during it holds none of the pieces that swap spent', JSON.stringify({ t: t2.state, spentInTail: lost.length }));
    // and once the re-lock runs, the pile holds no piece the reseed spent
    R.W._cardTailAuto(true);
    await R.W.cardTailRun();
    await settle();
    ok(!pile(R).some((p) => picked[p.secret]), '15 after the re-lock no spent piece is back in the pile', JSON.stringify(pile(R).filter((p) => picked[p.secret]).map((p) => p.amount)));
    booksGood('15 tail and reseed together', R);
  }

  console.log('\n' + (failed ? failed + ' flashcard-offline-tail check(s) failed' : 'all flashcard-offline-tail checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
