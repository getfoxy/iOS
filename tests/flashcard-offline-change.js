'use strict';
/* flashcard-offline-change.js — a card pays a till with no route and makes its own change, which any Foxy phone puts on later.
 *
 *     node tests/flashcard-offline-change.js
 *
 * The design is Local/reports/offline-change/DESIGN.md with the keeper's decisions of 2026-11-21 (D1 B no cap on simple cards, D2 B any
 * phone asks whatever mint the card names, D3 A read in the tap and fetch after, D4 A four change pieces, D5 A least change, D6 A seven days
 * of fresh keys, D7 A a stranger's private store for 14 days, D8 A the till's row marked and closed on the card's proof, D9 A the owner's
 * phone offers to free dead openings, D10 A NUT-09 for every card). This pins, at the wallet:
 *
 *   the offline tap: change signed by the card (CHANGE), the whole swap kept with the change in it, the till's kept amount the price alone,
 *     nothing asked of the mint; up to four change pieces; the least change; exact first; refused where no set fits, where the mint does
 *     not restore (NUT-09), where the mint's keys are older than seven days, or where the card has no opening free; never the change made
 *     by the till;
 *   settling: the swap posted at the first connection with the card's change in it, and the till's owed row marked "may have been picked
 *     up elsewhere", in no balance;
 *   the pickup: a stranger's phone reads the openings in a tap and asks the mint only once the tap is over; before the till posts, nothing
 *     is kept; after, the mint's answers are kept in a private store (no history, no balance), the screen is told, and the next tap puts
 *     the change on with no PIN, proved on the card by its r; a phone at another mint asks the card's mint; the store lets go after 14 days;
 *     the till's row ends once it sees the change on the card;
 *   a till that never posts: an owned card's owner takes the whole payment back after its date, and is offered the dead openings;
 *   a fee changed while offline: the kept swap is retired, as any, and the change with it.
 */
const { funded, newCard, settle, history, mineHeader, MINT, MINT2, OTHER_WORDS } = require('./flashcard-kit');
const { books, booksWrong } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;
const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const bal = (c) => c.W.balanceSats();
const count = (card, ins) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins).length;
const pinSent = (card) => card.sent.some((a) => /^b040/.test(a));
const pending = (card) => card.state.openings.filter((x) => x.state === 'pending');
const slotDates = (card) => Array.from(new Set(card.state.slots.filter((x) => x.status === 1).map((x) => parseInt(x.data.substr(154, 8), 16))));
const swaps = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.swaps') || '[]');
const owedRows = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.owed') || '[]');
const pickupRows = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.pickup') || '[]');
const unclaimedRows = (c) => JSON.parse(c.storage.getItem('foxy.req.unclaimed') || '{}');
const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
const mintAsks = (c, from) => c.trace.slice(from).filter((x) => /^mint /.test(x));
function later(c, ms) {
  const real = c.window.Date.now.bind(c.window.Date);
  c.window.Date.now = () => real() + ms;
  return () => { c.window.Date.now = real; };
}
const booksGood = (name, ...pages) => {
  const wrong = [];
  pages.forEach((c) => booksWrong(c).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name, wrong.join(' | '));
};
function waitOff(c) {
  const now = books(c), was = c.booksFrom || {};
  const key = MINT.replace(/\/+$/, '');
  return ((now[key] || { off: 0 }).off) - ((was[key] || { off: 0 }).off) - Math.round(Number(c.W.unclaimedSats()) || 0);
}
/* Money onto a card in the powers of two the amount is made of (a card with no exact set for most prices), under the PIN. */
async function binaryLoad(ctx, card, sats) {
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  const u = seen.record.unit === 'usd' ? 'usd' : 'sat';
  const units = Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) });
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, { pin: '1234' });
}
/* H, the card's owner (`o.simple`: a card set up as cash, no refund key: a simple card), the card loaded with `o.binary` in powers of two;
 * R, a till at the same mint with nothing. */
async function world(o) {
  const opts = o || {};
  const H = await funded({ feePpk: opts.feePpk, mintOpts: opts.mintOpts }, 9000);
  const R = await funded({ feePpk: opts.feePpk, sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: !opts.simple });
  await binaryLoad(H, card, opts.binary || 1024);
  return { H, R, card };
}
async function payOffline(R, card, sats, o) {
  offline(R);
  card.tap();
  card.sent.length = 0;
  return R.W.cardPay(card, Object.assign({ sats, pin: '1234', offline: true }, o || {})).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message), error: e }));
}

(async () => {
  /* ---- 1: offline, a card of one 1,024 piece pays 1,000: the card makes 24 of change (16 + 8) itself ------------------------------- */
  const A = await world();
  const { H, R, card } = A;
  const B = await funded({ sharedMint: H.mint, words: THIRD }, 0);
  let id = '';
  {
    const trace0 = R.trace.length;
    const before = await bal(R);
    const got = await payOffline(R, card, 1000);
    id = (got.hash || '').slice(4);
    ok(got.kept === true && got.sats === 1000 && got.change && got.change.amount === 24 && got.change.offline === true && got.change.written === false,
       'with no route a card of one 1,024 piece pays 1,000: kept, and 24 of change due to it once the till is online', JSON.stringify({ kept: got.kept, change: got.change, refused: got.refused }));
    ok(count(card, '26') === 2 && pending(card).length === 2 && pending(card).map((x) => x.amount).sort((a, b) => a - b).join() === '8,16',
       'the card made its own change, two outputs (16 + 8), and holds both openings owed', JSON.stringify(pending(card).map((x) => x.amount)));
    ok(card.balance() === 0, 'the 1,024 piece is gone from the card', String(card.balance()));
    ok(mintAsks(R, trace0).length === 0, 'and the mint was asked nothing', mintAsks(R, trace0).join(','));
    const rec = R.W.cardKept(id) || {};
    const sw = swaps(R)[0] || {};
    ok(rec.amount === 1000 && rec.cardChange === 24 && rec.request.outputs.length === sw.amounts.length + 2
       && rec.request.outputs.slice(-2).map((x) => x.amount).join() === '16,8' && rec.swap.change && rec.swap.change.outs.length === 2 && rec.swap.change.forHash === id,
       'the kept record holds the whole request, the card’s change after the till’s outputs, and counts the price alone',
       JSON.stringify({ amount: rec.amount, cc: rec.cardChange, outs: rec.request && rec.request.outputs.length, mine: sw.amounts }));
    ok((await bal(R)) === before + 1000 && waitOff(R) === 0, 'the till’s balance is 1,000 up, not 1,024, and its books add up', String((await bal(R)) - before));
    const e = history(R).filter((x) => x.hash === got.hash)[0] || {};
    ok(e.sats === 1000 && e.cardKept === 'waiting' && e.cardChange === 24, 'its entry says 1,000 received, and the card’s 24 waiting', JSON.stringify({ s: e.sats, cc: e.cardChange }));
  }

  /* ---- 1b: the notice before the PIN, and MY CARDS while the till has not posted (review of b29) -------------------------------- */
  {
    const W1 = await world();
    const noPin = await payOffline(W1.R, W1.card, 1000, { pin: undefined });
    const n = (noPin.error && noPin.error.offlineChange) || {};
    ok(noPin.refused === 'pin-needed' && n.pays === 1024 && n.back === 24 && W1.card.balance() === 1024,
       '1b with no PIN given, the card is asked nothing more, and the refusal says what it pays and gets back, for the notice on the pad', JSON.stringify(n));
  }
  {
    card.tap();
    const seen0 = await H.W.cardLook(card, { mine: true, change: true });
    H.W.cardSeenNote(seen0);
    const rec = (JSON.parse(H.storage.getItem('foxy.flashcard.seen') || '{}'))[card.key] || {};
    ok(rec.change === 'coming', '1b MY CARDS on the owner’s phone: change on its way while the till has not posted (the mint has signed nothing)', JSON.stringify(rec.change));
  }

  /* ---- 2: before the till posts, another phone reads the card: the mint is asked only after the tap, and has signed nothing ---------- */
  {
    online(B);
    const t0 = B.trace.length;
    card.tap();
    card.sent.length = 0;
    const seen = await B.W.cardLook(card);
    const during = mintAsks(B, t0).length;
    ok(seen.info.changeOwed === true && count(card, '19') >= 1 && during === 0,
       'a stranger’s phone reads the card’s openings in the tap (GET_CHANGE), and asks the mint nothing while the card is there', JSON.stringify({ during, get: count(card, '19') }));
    await settle();
    const after = mintAsks(B, t0);
    ok(after.some((x) => /\/v1\/restore$/.test(x)) && pickupRows(B).length === 0 && B.W.cardPickupWaiting(card.key).amount === 0,
       'after the tap it asks the mint by the blinded messages (NUT-09), finds nothing signed yet, and keeps nothing', after.join(','));
  }

  /* ---- 3: the till is online: the swap is posted with the card's change in it, and its owed row is marked -------------------------- */
  {
    const posted0 = H.mint.posted.length;
    online(R);
    await R.W.claimUnclaimed();
    await settle();
    const rec = R.W.cardKept(id) || {};
    // (the card-signed swap; what it landed is then swapped into the seed's own, made with no counter offline: `_cardReseed`)
    const swap = H.mint.posted.slice(posted0).filter((p) => p.path === '/v1/swap' && p.B_.join() === (rec.request ? rec.request.outputs.map((x) => x.B_).join() : ''));
    ok(rec.state === 'settled' && swap.length === 1 && swap[0].B_.length === rec.request.outputs.length && swap[0].B_.join() === rec.request.outputs.map((x) => x.B_).join(),
       'online, the till posts the swap the card signed, its change in it', JSON.stringify({ state: rec.state, n: swap.length }));
    const rows = owedRows(R).filter((r) => r.card === card.key);
    ok(rows.length === 1 && rows[0].elsewhere === true && rows[0].sats === 24 && rows[0].forHash === id && R.W.cardOwed()[0].elsewhere === true,
       'the till keeps its row of the card’s 24, marked as one another phone may pick up (decision 8)', JSON.stringify(rows.map((r) => [r.sats, r.elsewhere])));
    ok((await bal(R)) === 1000, 'and its balance is 1,000: the card’s change is in no balance here', String(await bal(R)));
    booksGood('the till’s books add up once nothing waits', R);
  }

  /* ---- 4: the stranger's phone, a tap after: the mint's answers kept privately, the screen told ------------------------------------- */
  {
    const heard = [];
    const stop = B.W.onCardPickup((x) => heard.push(x));
    const hist0 = history(B).length, bal0 = await bal(B);
    const t0 = B.trace.length;
    card.tap();
    await B.W.cardLook(card);
    ok(mintAsks(B, t0).length === 0 && card.balance() === 0, 'read again: nothing asked of the mint in the tap, nothing written yet');
    await settle();
    const rows = pickupRows(B);
    ok(rows.length === 1 && rows[0].card === card.key && rows[0].blind.length === 2 && rows[0].blind.every((b) => /^[0-9a-f]+$/.test(b.path) && b.dleq),
       'after the tap the mint’s answers are kept in the private store, each with its key’s path', JSON.stringify(rows.map((r) => r.blind.length)));
    ok(heard.length === 1 && heard[0].amount === 24 && heard[0].key === card.key, 'and the screen is told, for its "Tap again"', JSON.stringify(heard));
    ok(history(B).length === hist0 && (await bal(B)) === bal0 && B.W.cardOwed().length === 0, 'none of it in this phone’s history, balance or owed rows');
    stop();

    /* the "Tap again" tap: the change goes on with no PIN, proved by its r */
    card.tap();
    card.sent.length = 0;
    const put = await B.W.cardChangePickup(card);
    ok(put.amount === 24 && card.balance() === 24 && pending(card).length === 0 && !pinSent(card),
       'the next tap puts the 24 on the card with no PIN, and the openings close', JSON.stringify({ put: put.amount, card: card.balance() }));
    ok(count(card, '38') >= 2 && count(card, '27') === 2 && count(card, '1a') >= 1,
       'each key shown (KEYSET_KEYS P1 = 3), each piece loaded (LOAD_CHANGE), and proved by its r (GET_DLEQ)',
       JSON.stringify({ keys: count(card, '38'), load: count(card, '27'), dleq: count(card, '1a') }));
    ok(pickupRows(B).length === 0 && history(B).length === hist0 && (await bal(B)) === bal0, 'the private store lets it go; nothing of it was this phone’s');
  }

  /* ---- 5: the till sees the change on the card at its next tap, and its row ends -------------------------------------------------- */
  {
    card.tap();
    await R.W.cardLook(card);
    ok(owedRows(R).filter((r) => r.card === card.key).length === 0, 'at the card’s next tap there, the till proves the 24 on the card by its r, and its row ends',
       JSON.stringify(owedRows(R).map((r) => [r.sats, r.elsewhere])));
    booksGood('the books of the till and the stranger add up', R, B);
    // and the card pays with its change, exact
    online(B);
    card.tap();
    const paid = await B.W.cardPay(card, { sats: 24, pin: '1234' }).then((r) => r, (e) => ({ refused: e && (e.card || e.message) }));
    ok(paid.sats === 24 && card.balance() === 0, 'and the card pays its 24 of change', JSON.stringify(paid));
  }

  /* ---- 5b: a till's change row from an offline payment, never seen on the card here, let go after 60 days (review of b29) -------- */
  {
    const W5 = await world();
    await payOffline(W5.R, W5.card, 1000);
    online(W5.R);
    await W5.R.W.claimUnclaimed(); await settle();
    const had = owedRows(W5.R).filter((r) => r.elsewhere).length;
    const u = later(W5.R, 61 * DAY);
    W5.card.tap();
    await W5.R.W.cardLook(W5.card);
    u();
    ok(had === 1 && owedRows(W5.R).filter((r) => r.elsewhere).length === 0, '5b the till\u2019s row of a card\u2019s offline change, older than 60 days, is let go at a tap', JSON.stringify({ had }));
  }

  /* ---- 6: least change, four pieces at most, exact first --------------------------------------------------------------------------- */
  {
    // 1,024 + 512 on the card (binary 1,536): 1,500 leaves 36 (32 + 4); 1,024 pays exactly
    const W6 = await world({ binary: 1536 });
    const ex = await payOffline(W6.R, W6.card, 1024);
    ok(ex.kept === true && ex.change === null && count(W6.card, '26') === 0, 'an exact set is taken first, with no change', JSON.stringify({ change: ex.change, refused: ex.refused }));
    const W6b = await world({ binary: 1536 });
    const lc = await payOffline(W6b.R, W6b.card, 1500);
    ok(lc.kept === true && lc.change && lc.change.amount === 36 && count(W6b.card, '26') === 2, 'otherwise the set that leaves the least change: 36, in two pieces',
       JSON.stringify({ change: lc.change, refused: lc.refused }));
    // 1,024 pays 1,009: change 15 is four pieces (8+4+2+1), allowed
    const W6c = await world();
    const four = await payOffline(W6c.R, W6c.card, 1009);
    ok(four.kept === true && four.change && four.change.amount === 15 && count(W6c.card, '26') === 4, 'change of 15 is four pieces (decision 4): taken', JSON.stringify({ change: four.change, refused: four.refused }));
    /* (re-pinned 2026-11-27 on purpose, the keeper's "Right up to 8 when nothing else is open": change of five pieces was refused here, four
     * the most; with no change open on the card it is eight, and with any open still four, below) */
    // 1,024 pays 993: change 31 is five pieces, with nothing open on the card: taken, the card makes all five
    const W6d = await world();
    const five = await payOffline(W6d.R, W6d.card, 993);
    ok(five.kept === true && five.change && five.change.amount === 31 && count(W6d.card, '26') === 5 && pending(W6d.card).length === 5,
       'change of 31, five pieces, with no change open on the card: taken, all five made by the card', JSON.stringify({ change: five.change, refused: five.refused }));
    // 1,024 pays 769: change 255 is eight pieces, the card's eight openings: taken
    const W6e = await world();
    const eight = await payOffline(W6e.R, W6e.card, 769);
    ok(eight.kept === true && eight.change && eight.change.amount === 255 && count(W6e.card, '26') === 8 && pending(W6e.card).length === 8,
       'change of 255, eight pieces, with no change open: taken, the card’s eight openings', JSON.stringify({ change: eight.change, refused: eight.refused }));
    /* (re-pinned 2026-11-27 on purpose, the keeper's "build out the more than 8 drop off": change past the card's openings is no longer
     * refused, its tail is made by the till once online, tests/flashcard-offline-tail.js. These refusals stand with that switched off, and
     * each is held below to the tail's taking it with it on) */
    // 1,024 pays 513: change 511 is nine pieces: refused, nothing signed (the tail switched off)
    const W6f = await world();
    W6f.R.W.cardOfflineTail(false);
    const nine = await payOffline(W6f.R, W6f.card, 513);
    ok(nine.refused === 'inexact' && nine.error.offlineChange === true && count(W6f.card, '24') === 0 && W6f.card.balance() === 1024 && W6f.R.W.cardKeptWaiting().length === 0,
       'change that would be nine pieces is refused, before the card signs anything', nine.error && nine.error.message);
    // one change already open (2,048 paid 2,040 leaves 8, one opening owed): then 1,024 paying 993, change of five pieces, is refused, four the most
    const W6g = await world({ binary: 3072 });
    W6g.R.W.cardOfflineTail(false);
    const first = await payOffline(W6g.R, W6g.card, 2040);
    const then = await payOffline(W6g.R, W6g.card, 993);
    const fourThen = await payOffline(W6g.R, W6g.card, 1009);
    ok(first.kept === true && first.change && first.change.amount === 8 && then.refused === 'inexact' && then.error.offlineChange === true && then.error.full === false
       && fourThen.kept === true && fourThen.change && fourThen.change.amount === 15,
       'with one change open: five pieces refused, four (15 of change) still taken', JSON.stringify({ first: first.change, then: then.refused, four: fourThen.change || fourThen.refused }));
    /* the refusal says the count this payment had (review of b5/drawer-fill: it said four whatever it was): eight with none open, four
     * with one open, and three with five of the eight openings taken (2,048 paying 2,017 leaves 31 in five pieces, then 1,024 paying 1,009) */
    const said = (e) => { const m = /with its change in (\d+) pieces or fewer/.exec((e && e.message) || ''); return m ? Number(m[1]) : null; };
    const W6h = await world({ binary: 3072 });
    W6h.R.W.cardOfflineTail(false);
    const fiveOpen = await payOffline(W6h.R, W6h.card, 2017);
    const three = await payOffline(W6h.R, W6h.card, 1009);
    ok(said(nine.error) === 8 && said(then.error) === 4 && fiveOpen.kept === true && fiveOpen.change && fiveOpen.change.amount === 31
       && three.refused === 'inexact' && three.error.full === false && said(three.error) === 3,
       'the refusal says the real count: 8 with none open, 4 with one open, 3 with five of the eight taken',
       JSON.stringify({ nine: said(nine.error), one: said(then.error), five: said(three.error), msg: three.error && three.error.message }));
    // with the tail on (as shipped): the same three are taken, the card's largest pieces in its openings and the rest owed to it
    const T9 = await world();
    const nineT = await payOffline(T9.R, T9.card, 513);
    const T5 = await world({ binary: 3072 });
    await payOffline(T5.R, T5.card, 2040);
    const fiveT = await payOffline(T5.R, T5.card, 993);
    const T3 = await world({ binary: 3072 });
    await payOffline(T3.R, T3.card, 2017);
    const threeT = await payOffline(T3.R, T3.card, 1009);
    ok(nineT.kept && nineT.change.tail === 1 && fiveT.kept && fiveT.change.tail === 1 && threeT.kept && threeT.change.tail === 1,
       'with the tail on, the three are taken: the card makes its largest pieces, and 1 sat of each is owed to it',
       JSON.stringify([nineT.change || nineT.refused, fiveT.change || fiveT.refused, threeT.change || threeT.refused]));
    // the rule itself: eight only where this tap counted no change open; four where it counted some, or did not count them
    const most = W6g.R.W._cardOfflineMost;
    ok(typeof most === 'function' && most({ openingsN: 0 }) === 8 && most({ openingsN: 1 }) === 4 && most({ info: { changeOwed: true } }) === 4 && most({ info: {} }) === 4 && most(null) === 4,
       'eight with none open, four with one open, four where the openings were not read', typeof most === 'function' ? [most({ openingsN: 0 }), most({ openingsN: 1 }), most({ info: { changeOwed: true } })].join() : 'none');
  }

  /* ---- 7: the mint's rules: NUT-09 for every card (decision 10), keys seen within seven days (decision 6) -------------------------- */
  {
    const W7 = await world({ mintOpts: { noNut9: true } });
    const no9 = await payOffline(W7.R, W7.card, 1000);
    ok(no9.refused === 'inexact' && !no9.error.offlineChange && W7.card.balance() === 1024 && W7.R.W.cardOfflineChangeWhy() === 'no-restore',
       'at a mint that does not give signatures again (no NUT-09): exact only, refused in the old words', JSON.stringify({ refused: no9.refused, why: W7.R.W.cardOfflineChangeWhy() }));
    const W7b = await world();
    // the mint's keys and fee as this phone wrote them down, last from the mint itself eight days ago
    const cache = JSON.parse(W7b.R.storage.getItem('foxy.cashu.mint.cache') || '{}');
    Object.keys(cache).forEach((m) => { cache[m].at = Math.floor(Date.now() / 1000) - 8 * 86400; });
    W7b.R.storage.setItem('foxy.cashu.mint.cache', JSON.stringify(cache));
    const stale = await payOffline(W7b.R, W7b.card, 1000);
    const why = W7b.R.W.cardOfflineChangeWhy();
    const exact = await payOffline(W7b.R, W7b.card, 1024);
    ok(Object.keys(cache).length > 0 && why === 'stale' && stale.refused === 'inexact' && !stale.error.offlineChange && exact.kept === true && exact.change === null,
       'with the mint’s keys and fee last seen more than seven days ago: no change offline', JSON.stringify({ why, refused: stale.refused }));
    // the switch
    const W7c = await world();
    W7c.R.W.cardOfflineChange(false);
    const off = await payOffline(W7c.R, W7c.card, 1000);
    W7c.R.W.cardOfflineChange(true);
    ok(off.refused === 'inexact' && W7c.card.balance() === 1024, 'switched off, exact only, as before', String(off.refused));
  }

  /* ---- 8: openings full: two offline payments' change waiting, then only exact ----------------------------------------------------- */
  {
    // 2,048 + 1,024 + ... : binary 7,936 (4096+2048+1024+512+256): pay 4,090 (change 6: 4+2), 2,040 (8), then 1,020 needs change 4
    const W8 = await world({ binary: 7936 });
    // (the tail switched off: this is the card's openings alone; with it on, the last payment is taken below, re-pinned 2026-11-27)
    W8.R.W.cardOfflineTail(false);
    const p1 = await payOffline(W8.R, W8.card, 4090);
    const p2 = await payOffline(W8.R, W8.card, 2047);
    const p3 = await payOffline(W8.R, W8.card, 1017);
    const p4 = await payOffline(W8.R, W8.card, 509);
    const used = pending(W8.card).length;
    ok(p1.kept && p2.kept && p3.kept && p1.change.amount === 6 && p2.change.amount === 1 && p3.change.amount === 7,
       'three offline payments, each with change the card made', JSON.stringify([p1.change, p2.change, p3.change, p4.refused || (p4.change && p4.change.amount)]));
    ok(used <= 8 && (p4.refused === 'inexact' ? used >= 6 : true) && (p4.kept ? p4.change.amount === 3 && used === 8 : true),
       'and never more change outputs than the card’s eight openings: the fourth is taken only where they still fit', JSON.stringify({ used, p4: p4.refused || 'kept' }));
    const p5 = await payOffline(W8.R, W8.card, 250);
    ok(p5.refused === 'inexact' && p5.error.full === (used === 8) && pending(W8.card).length === used, 'with its openings full, a payment that needs change is refused', JSON.stringify({ refused: p5.refused, msg: p5.error && p5.error.message }));
    // with the tail on: the change, none of it the card's (no opening free), is all tail and owed to the card, within the cap
    W8.R.W.cardOfflineTail(true);
    const p5t = await payOffline(W8.R, W8.card, 250);
    ok(p5t.kept === true && p5t.change && p5t.change.tail === p5t.change.amount && p5t.change.tail <= 256 && pending(W8.card).length === used,
       'with the tail on, the same payment is taken: all of its change owed to the card, no opening used', JSON.stringify({ change: p5t.change, refused: p5t.refused }));
    booksGood('the books add up', W8.R);
  }

  /* ---- 9: a pickup at a phone at another mint: it asks the mint the card names (decision 2) --------------------------------------- */
  {
    const W9 = await world();
    const got = await payOffline(W9.R, W9.card, 1000);
    online(W9.R);
    await W9.R.W.claimUnclaimed(); await settle();
    const C = await funded({ second: true, sharedMint: W9.H.mint, mint: MINT2, words: THIRD }, 0);
    const t0 = C.trace.length;
    W9.card.tap();
    await C.W.cardLook(C === null ? null : W9.card).then(null, () => null);
    const during = mintAsks(C, t0).length;
    await settle();
    const rows = pickupRows(C);
    ok(got.kept && during === 0 && rows.length === 1 && rows[0].mint === MINT.replace(/\/+$/, '') && C.circuits.slice(-3).every((x) => /^pickup:/.test(x.circuit) || x.circuit === ''),
       'a phone at another mint reads the card, asks the card’s mint once the tap is over, and keeps its answers', JSON.stringify({ during, rows: rows.length, circuits: C.circuits.slice(-3).map((x) => x.circuit) }));
    W9.card.tap();
    const put = await C.W.cardChangePickup(W9.card);
    ok(put.amount === 24 && W9.card.balance() === 24, 'and the next tap there puts the 24 on', JSON.stringify({ put: put.amount }));

    /* the private store is let go after fourteen days */
    const W9b = await world();
    await payOffline(W9b.R, W9b.card, 1000);
    online(W9b.R);
    await W9b.R.W.claimUnclaimed(); await settle();
    const S = await funded({ sharedMint: W9b.H.mint, words: THIRD }, 0);
    W9b.card.tap();
    await S.W.cardLook(W9b.card);
    await settle();
    const kept = S.W.cardPickupWaiting(W9b.card.key).amount;
    const undo = later(S, 14 * DAY + HOUR);
    const gone = S.W.cardPickupWaiting(W9b.card.key).amount;
    undo();
    ok(kept === 24 && gone === 0, 'a stranger’s phone keeps the mint’s answers fourteen days at the most (decision 7)', JSON.stringify({ kept, gone }));
  }

  /* ---- 10: a pickup in the same tap as a payment: the card takes all of it, then pays ---------------------------------------------- */
  {
    const W10 = await world({ binary: 1536 });
    await payOffline(W10.R, W10.card, 1500);   // change 36, card keeps 0 + ... (512 + 1024 spent: the 1,500 is both)
    online(W10.R);
    await W10.R.W.claimUnclaimed(); await settle();
    const P = await funded({ sharedMint: W10.H.mint, words: THIRD }, 0);
    W10.card.tap();
    await P.W.cardLook(W10.card);
    await settle();
    W10.card.tap();
    W10.card.sent.length = 0;
    const paid = await P.W.cardPay(W10.card, { sats: 32, pin: '1234' }).then((r) => r, (e) => ({ refused: e && (e.card || e.message) }));
    const loadAt = W10.card.sent.findIndex((a) => /^b027/.test(a)), beginAt = W10.card.sent.findIndex((a) => /^b02202/.test(a));
    ok(paid.sats === 32 && paid.pickedUp && paid.pickedUp.amount === 36 && loadAt >= 0 && beginAt > loadAt && W10.card.balance() === 4,
       'a payment tap with change waiting: the 36 goes on first, then the card pays 32 from it', JSON.stringify({ paid: paid.sats, picked: paid.pickedUp, loadAt, beginAt, card: W10.card.balance() }));
  }

  /* ---- 11: a till that never posts: the owner takes the whole payment back after its date; the dead openings are offered for give-up only
   * where this phone knows that payment's exact input pieces and its own take-back swapped every one of them (review of b29, MEDIUM) ---- */
  {
    // 11a: another phone's till (its inputs unknown here): the take-back offers nothing, since that till may still post
    const W11 = await world();
    await payOffline(W11.R, W11.card, 1000);
    const past = (Number(W11.R.W.cardKept(W11.R.W.cardKeptWaiting()[0].id).dates.first) * 1000) + DAY + HOUR - Date.now();
    const u = later(W11.H, past);
    const back = await W11.H.W.cardTakeBack(W11.card.key).then((r) => r, (e) => ({ refused: e && (e.card || e.message) }));
    ok(back.sats === 1024, '11 the till never posts: past the date the owner takes back the whole 1,024, change and price together', JSON.stringify(back));
    W11.card.tap();
    const seen = await W11.H.W.cardLook(W11.card, { mine: true, change: true });
    // (the mint is asked with the card let go, b25: its word comes on `later`)
    const owes11 = (seen.owes && seen.owes.later) ? await seen.owes.later : seen.owes;
    const ops = (owes11 && owes11.openings) || [];
    u();
    ok(ops.length === 2 && ops.every((x) => x.state === 'unmade' && !x.giveUp && !x.tookBack),
       '11 another phone took the payment: its inputs are not known here, so its openings are never offered for give-up', JSON.stringify(ops));

    // 11b: the owner's own phone took the payment offline (its record holds the exact inputs), and its take-back swapped every one of them
    const W11b = await world();
    const own = await payOffline(W11b.H, W11b.card, 1000);
    const pastB = (Number(own.date) || 0) * 1000 + DAY + HOUR - Date.now();
    online(W11b.H);
    const uB = later(W11b.H, pastB);
    const backB = await W11b.H.W.cardTakeBack(W11b.card.key).then((r) => r, (e) => ({ refused: e && (e.card || e.message) }));
    W11b.card.tap();
    const seenB = await W11b.H.W.cardLook(W11b.card, { mine: true, change: true });
    const owes11b = (seenB.owes && seenB.owes.later) ? await seenB.owes.later : seenB.owes;
    const opsB = (owes11b && owes11b.openings) || [];
    uB();
    ok(own.kept === true && backB.sats === 1024 && opsB.length === 2 && opsB.every((x) => x.state === 'unmade' && x.giveUp && x.tookBack),
       '11 the payment’s inputs known here and every one swapped by this phone’s take-back: its two dead openings are offered (decision 9)', JSON.stringify({ kept: own.kept, back: backB.sats || backB.refused, ops: opsB }));
    // (and the kept payment, posted, is found spent by this phone's own take-back: it ends, and the books add up)
    await W11b.H.W.claimUnclaimed(); await settle();
    const endB = W11b.H.W.cardKept(own.hash.slice(4)) || {};
    ok(endB.state === 'unwound', '11 the payment this phone kept, posted after its own take-back, ends unwound, never settled a second time', JSON.stringify({ state: endB.state }));
  }

  /* ---- 12: a simple card (no owner phone): change allowed with no cap (decision 1), and lost if the till never posts ---------------- */
  {
    const W12 = await world({ simple: true });
    const got = await payOffline(W12.R, W12.card, 1000);
    ok(got.kept === true && got.change && got.change.amount === 24 && !(slotDates(W12.card)[0] > 0),
       'a simple card pays offline with change too, no cap', JSON.stringify({ kept: got.kept, change: got.change, refused: got.refused }));
  }

  /* ---- 13: a fee changed while offline: retired, the change with it --------------------------------------------------------------- */
  {
    const W13 = await world();
    const got = await payOffline(W13.R, W13.card, 1000);
    const kid = got.hash.slice(4);
    W13.H.mint.feeIs(500);
    online(W13.R);
    await W13.R.W.connect(MINT, null, null, { remember: true });
    await W13.R.W.claimUnclaimed(); await settle();
    const rec = W13.R.W.cardKept(kid) || {};
    ok(rec.state === 'retired' && owedRows(W13.R).length === 0 && (await bal(W13.R)) === 0,
       'a fee raised after the tap: the swap can never be posted, retired, and no change is owed by the till', JSON.stringify({ state: rec.state }));
    W13.H.mint.feeIs(0);
    // and a keyset retired: the same signed swap is posted on the active keyset, the change with it
    const W13b = await world();
    const got2 = await payOffline(W13b.R, W13b.card, 1000);
    W13b.H.mint.rotate();
    online(W13b.R);
    await W13b.R.W.connect(MINT, null, null, { remember: true });
    await W13b.R.W.claimUnclaimed(); await settle();
    const rec2 = W13b.R.W.cardKept(got2.hash.slice(4)) || {};
    const row2 = owedRows(W13b.R).filter((r) => r.card === W13b.card.key)[0] || {};
    ok(rec2.state === 'settled' && (await bal(W13b.R)) === 1000 && row2.sats === 24,
       'a keyset retired while offline: posted on the active one, and the card’s change is owed in it', JSON.stringify({ state: rec2.state, row: row2.sats }));
    /* (a stranger's phone: the change signed in another keyset than the card's openings were bound to is the holder's to move, with the
     * PIN; it is remembered as such and the mint is not asked about it again at every tap, review of b29) */
    const Sx = await funded({ sharedMint: W13b.H.mint, words: THIRD }, 0);
    W13b.card.tap(); await Sx.W.cardLook(W13b.card); await settle();
    const t1 = Sx.trace.length;
    W13b.card.tap(); await Sx.W.cardLook(W13b.card); await settle();
    const again = mintAsks(Sx, t1).filter((x) => /\/v1\/restore$/.test(x)).length;
    ok(pickupRows(Sx).length === 0 && again === 0, '13 a stranger’s phone keeps nothing it cannot put on (a moved keyset), and does not ask the mint about it again', JSON.stringify({ again }));
  }

  /* ---- 14: through the phone's own sheet: nothing is asked of the mint between the sheet's begin and its end ------------------- */
  {
    const W14 = await world();
    await payOffline(W14.R, W14.card, 1000);
    online(W14.R);
    await W14.R.W.claimUnclaimed(); await settle();
    const S = await funded({ sharedMint: W14.H.mint, words: THIRD }, 0);
    S.nfc = W14.card;
    const t0 = S.trace.length;
    await S.W.cardSession('Hold your card', (link) => S.W.cardLook(link));
    await settle();
    const tr = S.trace.slice(t0);
    const b = tr.indexOf('begin'), e = tr.findIndex((x) => x === 'end' || x === 'error');
    const inside = tr.slice(b, e).filter((x) => /^mint /.test(x));
    const after = tr.slice(e).filter((x) => /\/v1\/restore$/.test(x));
    ok(b >= 0 && e > b && inside.length === 0 && after.length === 1 && S.W.cardPickupWaiting(W14.card.key).amount === 24,
       'in a sheet: the openings read inside it, the mint asked only once it has ended', JSON.stringify(tr));
    S.nfc = W14.card;
    await S.W.cardSession('Tap again', (link) => S.W.cardChangePickup(link));
    ok(W14.card.balance() === 24 && S.W.cardPickupWaiting(W14.card.key).amount === 0, 'and the "Tap again" sheet puts it on', String(W14.card.balance()));
  }

  void mineHeader;
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
