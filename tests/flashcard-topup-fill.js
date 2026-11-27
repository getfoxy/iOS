'use strict';
/* flashcard-topup-fill.js — a top-up fills the drawer like a first load (the keeper's rule, 2026-11-27).
 *
 *     node tests/flashcard-topup-fill.js
 *
 * "I want the top up to always be up to 45 pieces so a drawer can get really full and even have more guaranteed payments offline."
 * This pins, at the phone's own budget (230 ms a piece of a load, a second of the tap's own):
 *   1  a top-up onto a drawer that holds next to nothing (a dollar card and a bitcoin card): more pieces than the five seconds held, no
 *      more than 45, the first load's whole sets filled back (three of 1 … 256 cents, three of 1 … 2,048 sats), all of the money;
 *   2  a top-up onto a full drawer: only the pieces the money needs (its powers of two), nothing added for the sake of it;
 *   3  a top-up at a mint that charges for each piece: the lean cut, the five seconds as before;
 *   4  never past the card's free places (less the twelve a load keeps back): a card with 40 free is cut to 28;
 *   5  a top-up that teaches the card a keyset: its 45 less the pieces the teaching's time would have been.
 * Cases 1, 4 and 5 fail on acba4461 (a top-up held to the five seconds); 2 and 3 are the guards of the rule.
 */
const { funded, newCard } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sum = (l) => l.reduce((a, b) => a + b, 0);
const bits = (n) => n.toString(2).split('').filter((c) => c === '1').length;
const TOP = { usd: 256, sat: 2048 };
const wholeSets = (amounts, u) => {
  const c = {};
  amounts.forEach((a) => { c[a] = (c[a] || 0) + 1; });
  let n = Infinity;
  for (let d = 1; d <= TOP[u]; d *= 2) n = Math.min(n, c[d] || 0);
  return n;
};
const count = (l) => { const c = {}; l.forEach((a) => { c[a] = (c[a] || 0) + 1; }); return Object.keys(c).map(Number).sort((a, b) => a - b).map((k) => k + '×' + c[k]).join(' '); };
const added = (before, after) => { const out = after.slice(); before.forEach((a) => out.splice(out.indexOf(a), 1)); return out; };

// a card set up in `unit` with 1 on it (not a first load any more), at a mint of `feePpk`
async function nearlyEmpty(unit, feePpk) {
  const H = await funded({ units: ['sat', 'usd'], realTapCosts: true, feePpk }, 80000);
  if (unit === 'usd') await H.W.claim((await H.W.invoice(80000, '', { unit: 'usd' })).hash);
  const card = newCard(H, undefined, { format: 4 });
  await H.W.cardSetUp(card, unit === 'usd' ? { pin: '1234', unit: 'usd' } : { pin: '1234' });
  card.tap();
  await H.W.cardAdd(card, unit === 'usd' ? { amount: 1, unit: 'usd', pin: '1234' } : { sats: 1, pin: '1234' });
  return { H, card };
}
async function topUp(H, card, unit, amount) {
  card.tap();
  const before = (await H.W.cardLook(card, { mine: true })).pieces.map((x) => x.amount);
  card.tap();
  await H.W.cardAdd(card, unit === 'usd' ? { amount, unit: 'usd', pin: '1234' } : { sats: amount, pin: '1234' });
  card.tap();
  const after = (await H.W.cardLook(card, { mine: true })).pieces.map((x) => x.amount);
  return { before, after, wrote: added(before, after) };
}

(async () => {
  /* ---- 1: a top-up onto a drawer that holds next to nothing ------------------------------------------------------------------ */
  let B = null;
  for (const [unit, amount] of [['usd', 2000], ['sat', 20000]]) {
    const { H, card } = await nearlyEmpty(unit, 0);
    B = B || H.W.cardTapBudget();
    const r = await topUp(H, card, unit, amount);
    const ms = H.W.cardTapEstimate('load', r.wrote.length);
    console.log('      ' + unit + ' top-up of ' + amount + ': ' + r.wrote.length + ' pieces, ' + count(r.wrote) + ', ' + ms + ' ms by the budget');
    ok(r.wrote.length > B.load && r.wrote.length <= B.firstLoad && sum(r.wrote) === amount && wholeSets(r.after, unit) >= 3,
       (unit === 'usd' ? '$20.00' : '20,000 sats') + ' onto a card holding 1: one long tap of more than the five seconds’ ' + B.load + ' pieces and no more than 45, three whole sets filled, all of the money',
       r.wrote.length + ' pieces, ' + wholeSets(r.after, unit) + ' whole sets');
  }
  ok(B.firstLoad === 45, 'the long tap is the first load’s 45 pieces', String(B.firstLoad));

  /* ---- 2: a full drawer takes only what the money needs ----------------------------------------------------------------------- */
  {
    const H = await funded({ realTapCosts: true }, 80000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 1, pin: '1234' });
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true, short: true });
    // eight of every size (the deep plan and every set), as `binaryLoad` holds a drawer full
    const full = [];
    for (let i = 0; i < 16; i++) for (let k = 0; k < 8; k++) full.push({ nonce: 'f'.repeat(i + 1) + k, amount: Math.pow(2, i) });
    // (cut from the card as its unit, `cardInUnit`: the unit's pieces too, as `binaryLoad` does)
    const units = seen.units ? Object.assign({}, seen.units, { sat: Object.assign({}, seen.units.sat, { pieces: seen.units.sat.pieces.concat(full) }) }) : seen.units;
    const view = Object.assign({}, seen, { pieces: seen.pieces.concat(full), units, info: Object.assign({}, seen.info, { empty: 100 }) });
    const made = await H.W.cardPrepare(view, 20000);
    ok(made.pieces === bits(20000), 'a full drawer: 20,000 sats in its ' + bits(20000) + ' powers of two and no more pieces', String(made.pieces));
  }

  /* ---- 3: a mint that charges for each piece keeps the lean cut ---------------------------------------------------------------- */
  {
    const { H, card } = await nearlyEmpty('sat', 1000);
    card.tap();
    const made = await H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), 20000);
    // (the mint's fee for the pieces is made with them, in its own powers of two: 20 sats on 20,000 here)
    const feeBits = bits(Math.max(0, made.amount - 20000));
    ok(made.pieces <= H.W.cardTapBudget().load + feeBits && made.pieces > 0,
       'at a mint that charges for each piece a top-up keeps the five seconds’ lean cut (and its fee’s ' + feeBits + ' pieces)', made.pieces + ' pieces for ' + made.amount);
  }

  /* ---- 4: never past the free places ------------------------------------------------------------------------------------------- */
  {
    const { H, card } = await nearlyEmpty('sat', 0);
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true, short: true });
    const view = Object.assign({}, seen, { info: Object.assign({}, seen.info, { empty: 40, spent: 0 }) });
    const made = await H.W.cardPrepare(view, 20000);
    ok(made.pieces <= 40 - 12 && made.pieces > H.W.cardTapBudget().load,
       'forty places free: no more than the 28 a load may fill (twelve kept back), and more than the five seconds held', String(made.pieces));
  }

  /* ---- 5: a top-up that teaches keeps the teaching's time -------------------------------------------------------------------- */
  {
    const H = await funded({ realTapCosts: true }, 3000);
    const un = newCard(H, undefined, { teachNoEntry: false });
    await H.W.cardSetUp(un, { pin: '5555', recoverable: true });
    await H.W.cardAdd(un, { sats: 300, pin: '5555' });
    un.tap();
    const seen = await H.W.cardLook(un, { mine: true, short: true });
    const teach = H.W.cardTapCap(seen, 'load') < H.W.cardTapBudget().load;
    const cap = typeof H.W.cardTopUpCap === 'function' ? H.W.cardTopUpCap(seen) : 0;
    const B5 = H.W.cardTapBudget();
    ok(cap > B5.load && (teach ? cap === 45 - Math.ceil(B5.teachMs / B5.provedPieceMs) : cap === 45),
       'a top-up that also teaches: 45 pieces less the teaching’s ' + Math.ceil(B5.teachMs / B5.provedPieceMs), String(cap) + (teach ? ' (teaching)' : ' (nothing to teach)'));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
