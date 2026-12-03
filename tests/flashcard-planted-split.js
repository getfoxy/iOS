'use strict';
/* flashcard-planted-split.js — RESTORE LOST CARD: one piece no mint signed never blocks the take-back of the real money beside it.
 *
 *     node tests/flashcard-planted-split.js
 *
 * Red team 2026-11-26, F2 (MEDIUM-HIGH). The take-back swapped all of a date's pieces in one swap, and a planted piece among them (a
 * point no mint signed, loaded by a holder of the PIN) had the mint refuse the whole swap: 0 of 2,000 sats came back with one plant,
 * 1,309 of 2,520 with two. Now:
 *   1. the card's file says of each piece whether this phone put it on the card ('own') or held its mint proof ('dleq'), or neither
 *      ('none'), and a take-back swaps the first two apart from the third;
 *   2. a swap the mint refuses as pieces it did not sign is tried again in halves, down to single pieces: one bad piece costs only
 *      itself. A set of n pieces makes at most 2n - 1 swaps, and leaves at most one row a piece;
 *   3. killed at any write of such a RESTORE and launched again, no piece is lost, none is ever in two take-back rows at once, and the
 *      real money comes back;
 *   4. the seed's counters (review of b5/card-planted, fix 2): with 64 planted pieces one RESTORE burned 678 outputs in refused swaps in
 *      a row, and a restore from the words stops at 1,000. Now splitting stops once the run passes CARD_REFUSED_OUTS_MOST (300), the
 *      rest waits, and asked again at the next RESTORE a row posts the outputs it was made with: no new counter is used. */
const { funded, newCard, settle, page, MINT } = require('./flashcard-kit');
const { plant, snapOf, stored, quiet, fateFor, ANSWERS, TAKEN, CARDS } = require('./card-planted-kit');
const { noBooks, books } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const DAY = 24 * 3600 * 1000;
const res = (p) => p.then((r) => r, (e) => e);
const rowsOf = (c, key) => stored(c, TAKEN, []).filter((t) => t && t.card === key && t.lost);
const filedOf = (c, key) => ((stored(c, CARDS, {})[key] || {}).pieces) || {};
const later = (c, ms) => { const real = c.window.Date.now.bind(c.window.Date); c.window.Date.now = () => real() + ms; return () => { c.window.Date.now = real; }; };
// every nonce held by more than one of the card's take-back rows, in the store as it is
function twice(c, key) {
  const seen = {}, out = [];
  rowsOf(c, key).forEach((t) => {
    let ps = [];
    try { ps = c.W.tokenInfo(t.token).proofs; } catch (e) { ps = []; }
    ps.forEach((p) => { const n = String(p.secret); if (seen[n]) out.push(n.slice(0, 40)); seen[n] = true; });
  });
  return out;
}
async function world(plants, old) {
  const H = await funded({}, 20000); quiet(H);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  const pls = [];
  for (const amount of plants) pls.push(await plant(H, card, { kind: 'b', proof: 'random', amount }));
  card.tap();
  await H.W.cardLook(card, { mine: true, real: true });
  if (old) {
    // a file written before the marks, and no record of this phone's own loads or the proofs it held: nothing is vouched for
    const all = stored(H, CARDS, {});
    Object.values(all[card.key].pieces).forEach((x) => { delete x.pv; });
    H.storage.setItem(CARDS, JSON.stringify(all));
    H.storage.removeItem('foxy.flashcard.loaded');
    H.storage.removeItem('foxy.flashcard.real');
  }
  return { H, card, pls, bad: new Set(pls.map((p) => p.C)) };
}

async function takeBack(plants, old) {
  const { H, card, pls, bad } = await world(plants, old);
  const marks = Object.values(filedOf(H, card.key)).map((x) => x.pv || '-');
  if (!old) {
    const f = filedOf(H, card.key);
    ok(pls.every((p) => f[p.nonce] && f[p.nonce].pv === 'none') && Object.keys(f).filter((n) => !pls.some((p) => p.nonce === n)).every((n) => f[n].pv === 'own'),
       plants.length + ' plant(s): the file marks this phone’s own loads and the planted pieces apart', marks.join(','));
  }
  const named = { n: 0 };
  let swaps = 0;
  fateFor(H, bad, ANSWERS.notVerified, named);
  const fate = H.fate;
  H.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) swaps += 1; return fate(m); };
  const b0 = await H.W.balanceSats();
  const back = later(H, 31 * DAY);
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  const got = (await H.W.balanceSats()) - b0;
  const rows = rowsOf(H, card.key);
  const label = plants.length + ' plant(s)' + (old ? ', an old file with no marks' : '');
  ok(!r.card && got === 2000, label + ': the real 2,000 sats come back at the first RESTORE', 'got ' + got + ' ' + JSON.stringify(r.card ? r.message : r));
  ok(rows.length === plants.length && !twice(H, card.key).length, label + ': one row is left for each planted piece, and no piece is in two rows', rows.length + ' rows');
  // the worst case is 2n - 1 swaps for a set of n pieces; the card's pieces are in at most two sets of 32 here
  const pieces = Object.keys(filedOf(H, card.key)).length;
  ok(swaps <= 2 * pieces, label + ': the swaps it took are bounded by twice the pieces (' + swaps + ' for ' + pieces + ')');
  ok(r.noAnswer === plants.reduce((a, b) => a + b, 0), label + ': the planted pieces are said as not answered yet, and the RESTORE ends well', JSON.stringify(r.noAnswer));
  back();
}

/* Killed at each write of a RESTORE that splits, launched again on what was on disk, and the RESTORE pressed again (the mint as before):
 * at no write is a piece in two rows, and once launched again the 2,000 come back, never more, and the planted piece is the only row. */
async function killedAt(n) {
  const { H, card, bad } = await world([8], true);
  const named = { n: 0 };
  fateFor(H, bad, ANSWERS.notVerified, named);
  const b0 = await H.W.balanceSats();
  // the books as they stood before the take-back: the page launched again is judged from there, not from a store cut part way
  const before = books(H);
  const Pr = H.window.Storage.prototype, set0 = Pr.setItem, rm0 = Pr.removeItem;
  let writes = 0, snap = null;
  const dup = [];
  const take = () => {
    writes += 1;
    const d = twice(H, card.key);
    if (d.length) dup.push(writes);
    if (writes !== n || snap) return;
    snap = snapOf(H);
    H.deaf = true;
  };
  const keys = [];
  Pr.setItem = function (k, v) { const out = set0.call(this, k, v); keys.push(k.replace('foxy.', '')); take(); return out; };
  Pr.removeItem = function (k) { const out = rm0.call(this, k); take(); return out; };
  const back = later(H, 31 * DAY);
  await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  Pr.setItem = set0; Pr.removeItem = rm0;
  noBooks(H, 'killed part way');
  if (!snap) return { n, over: true };
  const K = page({ storage: snap, phone: H.phone, sharedMint: H.mint }); quiet(K);
  K.booksFrom = before;
  fateFor(K, bad, ANSWERS.notVerified, named);
  // (the test mint reads the first page's clock)
  const bk = later(K, 31 * DAY + 10 * 60 * 1000), bh = later(H, 31 * DAY + 10 * 60 * 1000);
  if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
  const dbg = (what, x) => { if (process.env.FOXY_KILL) console.log('K ' + what, JSON.stringify(x && x.card ? x.card + ': ' + x.message : x).slice(0, 600)); };
  if (process.env.FOXY_KILL) dbg('writes', keys.slice(0, n).map((k, i) => (i + 1) + ':' + k).join(' '));
  if (process.env.FOXY_KILL) dbg('swaps at launch', stored(K, 'foxy.cashu.swaps', []).map((r) => [r.kind, r.into, r.unrestored]));
  if (process.env.FOXY_KILL) dbg('rows at launch', rowsOf(K, card.key).map((t) => [t.id, K.W.tokenInfo(t.token).proofs.length]));
  dbg('recover', await res(K.W.recoverSwaps())); await settle();
  dbg('settle', await res(K.W.cardSettle())); await settle();
  const again = twice(K, card.key);
  dbg('restore', await res(K.W.cardTakeBack(card.key))); await settle();
  dbg('settle', await res(K.W.cardSettle())); await settle();
  bk(); bh();
  const got = (await K.W.balanceSats()) - b0;
  const rows = rowsOf(K, card.key);
  if (process.env.FOXY_KILL) console.log('ROWS', JSON.stringify(rows.map((t) => [t.id, K.W.tokenInfo(t.token).proofs.map((p) => p.amount + (bad.has(String(p.C).toLowerCase()) ? '*' : '')), t.nv && t.nv.n])));
  const good = got === 2000 && !dup.length && !again.length && !twice(K, card.key).length && rows.length === 1;
  return { n, writes, got, dup: dup.slice(0, 3), rows: rows.length, good };
}

/* ---- 4: the run of refused outputs is bounded, and asking again burns nothing ------------------------------------------------- */
/* A card loaded with 2,000 and `plants` planted pieces, its file read as its owner's: { H, card, bad }. */
async function plantedCard(H, plants) {
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  const bad = new Set();
  for (let i = 0; i < plants; i++) { const p = await plant(H, card, { kind: 'b', proof: 'random', amount: 1 << (i % 6) }); bad.add(p.C); }
  card.tap();
  await H.W.cardLook(card, { mine: true, real: true });
  return { card, bad };
}
/* The mint's swaps watched: `run` the outputs of refused swaps in a row, new ones (a swap it signs ends it), `most` the longest, `fresh` the
 * outputs it was ever shown in a refused swap, once each. `at(outs)` is called as each swap is posted, before it is answered. */
function watchSwaps(H, bad, at) {
  fateFor(H, bad, ANSWERS.notVerified, { n: 0 });
  const fate = H.fate;
  const w = { run: 0, most: 0, fresh: 0, seen: new Set() };
  H.fate = (m) => {
    if (!/\/v1\/swap$/.test(new URL(m.url).pathname)) return fate(m);
    const outs = (JSON.parse(m.body || '{}').outputs || []).map((o) => String(o.B_));
    if (at) at(outs, w);
    const said = fate(m);
    // (only outputs never posted before burn a counter: a row asked again posts the very outputs it was made with)
    if (said) {
      outs.forEach((b) => { if (!w.seen.has(b)) { w.fresh += 1; w.run += 1; w.seen.add(b); } });
      w.most = Math.max(w.most, w.run);
    } else w.run = 0;
    return said;
  };
  return w;
}
// a phone with none of its own pieces a heal could swap (20-helpers.js `_requestHeal`): put back by the function it returns
function noHeal(H) {
  const real = H.W._requestHeal;
  H.W._requestHeal = () => Promise.resolve({ skipped: 'no piece to swap' });
  return () => { H.W._requestHeal = real; };
}
// what is counted on disk of the run of refused outputs: the mint and unit's (foxy.req.run), or, before build 30, the card's own
function runOnDisk(H, key) {
  let n = 0;
  try { Object.values(JSON.parse(H.storage.getItem('foxy.req.run') || '{}')).forEach((r) => { n = Math.max(n, Number(r && r.n) || 0); }); } catch (e) {}
  const row = (stored(H, CARDS, {})[key] || {});
  return Math.max(n, Number(row.refusedOuts) || 0);
}

async function budget() {
  const H = await funded({}, 20000); quiet(H);
  const { card, bad } = await plantedCard(H, 64);
  const healBack = noHeal(H);
  const w = watchSwaps(H, bad);
  const back = later(H, 31 * DAY);
  const b0 = await H.W.balanceSats();
  const r1 = await res(H.W.cardTakeBack(card.key));
  await settle();
  const got = (await H.W.balanceSats()) - b0;
  /* (the budget, and what may still be sent after its last split: that split's halves and the second halves waiting up the split's
   * depth, five for a group of 32, each at most CARD_OUTPUTS_MOST: 300 + 6 x 12) */
  ok(got === 2000 && w.most <= 372, 'budget: one RESTORE with 64 planted pieces brings the 2,000 back, and its refused swaps use at most 372 outputs in a row',
     JSON.stringify({ got, most: w.most, err: r1.card, counted: runOnDisk(H, card.key) }));
  /* (build 30: what was not split for the budget is said as what it is, `paused`, never as the mint not answering; review of the six
   * fixes on b5/card-planted, c) */
  ok(!r1.card && r1.paused > 0, 'budget: what was not split is said as waiting for the budget, not as the mint not answering', JSON.stringify({ card: r1.card, paused: r1.paused, noAnswer: r1.noAnswer }));
  const fresh1 = w.fresh;
  const runAfter1 = w.run;
  const r2 = await res(H.W.cardTakeBack(card.key));
  await settle();
  await res(H.W.cardSettle()); await settle();
  ok(w.fresh === fresh1 && w.run >= runAfter1 && fresh1 > 0, 'budget: the next RESTORE and a settle ask the waiting rows again with the outputs they were made with: no new counter used',
     JSON.stringify({ newOutputs: w.fresh - fresh1, card: r2.card }));
  /* The run ended by a swap signed at the mint (a heal: one of this phone's own pieces swapped), the next RESTORE splits what waited:
   * it waits no longer for ever (review of the six fixes on b5/card-planted, c). */
  healBack();
  const r3 = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  ok(!r3.card && !(r3.paused > 0) && w.fresh > fresh1 && w.most <= 372,
     'budget: once a swap signed at the mint ends the run, the next RESTORE splits what waited, and the run stays at most 372 in a row',
     JSON.stringify({ card: r3.card, paused: r3.paused, newOutputs: w.fresh - fresh1, most: w.most }));
}

/* ---- 5: the run counted before each swap is sent ----------------------------------------------------------------------------
 * Counted after the mint's refusal, a kill after a split row's halves were written and sent, before the answer, lost about 24 outputs
 * from the count each time (review of the six fixes on b5/card-planted, a). At every swap posted, what is on disk counts the refused
 * run so far and this swap's outputs too. */
async function countedFirst() {
  const H = await funded({}, 20000); quiet(H);
  const { card, bad } = await plantedCard(H, 16);
  const short = [];
  watchSwaps(H, bad, (outs, w) => {
    const disk = runOnDisk(H, card.key);
    if (disk < w.run + outs.length) short.push({ disk, run: w.run, outs: outs.length });
  });
  const back = later(H, 31 * DAY);
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  ok(!r.card && !short.length, 'count first: at every take-back swap posted, its outputs are already counted on disk with the refused run before it',
     JSON.stringify(short.slice(0, 4)));
}

/* ---- 6: the run is the mint's, not each card's ------------------------------------------------------------------------------
 * Kept per card, two lost cards at one mint each added up to the budget, about 744 in a row (review of the six fixes on b5/card-planted,
 * b): the counters are the mint keyset's, one run whichever card. Two RESTOREs, one card after the other, no heal between. */
async function twoCards() {
  const H = await funded({}, 40000); quiet(H);
  const A = await plantedCard(H, 64);
  const B = await plantedCard(H, 64);
  /* (card B's own 2,000 spent before it was lost, as its file says: its RESTORE has only the planted pieces, and nothing of it lands
   * to end the run A's left) */
  const all = stored(H, CARDS, {});
  Object.values(all[B.card.key].pieces).forEach((x) => { if (x.pv === 'own') x.spent = true; });
  H.storage.setItem(CARDS, JSON.stringify(all));
  const bad = new Set([...A.bad, ...B.bad]);
  const healBack = noHeal(H);
  const w = watchSwaps(H, bad);
  const back = later(H, 31 * DAY);
  const b0 = await H.W.balanceSats();
  const ra = await res(H.W.cardTakeBack(A.card.key));
  await settle();
  const rb = await res(H.W.cardTakeBack(B.card.key));
  await settle();
  back(); healBack();
  const got = (await H.W.balanceSats()) - b0;
  ok(!ra.card && !rb.card && got === 2000 && w.most <= 372, 'two lost cards at one mint, one after the other: the 2,000 comes back, and the refused swaps of both use at most 372 outputs in a row',
     JSON.stringify({ got, most: w.most, a: ra.card, b: rb.card }));
  ok(rb.paused > 0, 'and the second card’s planted groups wait for the budget, said so', JSON.stringify({ paused: rb.paused, noAnswer: rb.noAnswer }));
}

/* ---- 7: many dates, one budget -----------------------------------------------------------------------------------------------
 * A holder of the PIN plants pieces each with a date of its own: each date is a set of its own, and every set of a batch had its swap
 * set out (its counters reserved) before any was sent, none held to the budget. 100 plants of 1,024 sats, 85 dates, no heal: one
 * RESTORE made 1,020 refused outputs in a row, past the restore gap of 1,000, and with it every payment by message or by tap at that mint
 * stopped (review of b30/card-money, H1). Now the budget is asked before each set's swap is set out: the run stays at 300 at most, in one
 * RESTORE and in each one after, and a payment by message or by tap there goes at once, with no wait and no heal. */
const SELECT = '00a404000bf04341534855434152440100';
async function plantDated(H, card, amount, back) {
  const crypto = require('crypto');
  const { onCurveC } = require('./card-planted-kit');
  card.tap();
  await card.send(SELECT);
  await card.send('b0400000' + '04' + '31323334');
  const first = card.state.slots.filter((x) => x.status === 1)[0].data;
  const date = parseInt(first.substr(154, 8), 16) - back;
  const C = onCurveC(H.window);
  const piece = first.substr(0, 16) + amount.toString(16).padStart(8, '0') + crypto.randomBytes(32).toString('hex') + C + date.toString(16).padStart(8, '0');
  const said = await card.send('b0300102' + (177).toString(16) + piece + crypto.randomBytes(96).toString('hex') + '02');
  card.tap();
  return /9000$/.test(said) ? C.toLowerCase() : '';
}
const runAt = (H) => { let n = 0; try { Object.values(JSON.parse(H.storage.getItem('foxy.req.run') || '{}')).forEach((r) => { n = Math.max(n, Number(r && r.n) || 0); }); } catch (e) {} return n; };
async function manyDates() {
  const H = await funded({}, 20000); quiet(H);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  const bad = new Set();
  for (let i = 0; i < 100; i++) { const C = await plantDated(H, card, 1024, (i + 1) * 3600); if (C) bad.add(C); }
  card.tap();
  await H.W.cardLook(card, { mine: true, real: true });
  const dates = new Set(Object.values(filedOf(H, card.key)).map((x) => x.date)).size;
  const healBack = noHeal(H);
  const w = watchSwaps(H, bad);
  const back = later(H, 31 * DAY);
  const b0 = await H.W.balanceSats();
  const r1 = await res(H.W.cardTakeBack(card.key));
  await settle();
  const got = (await H.W.balanceSats()) - b0;
  const run1 = runAt(H);
  ok(dates > 40 && got === 2000 && w.most <= 300 && run1 <= 300,
     'many dates: ' + bad.size + ' planted pieces of ' + dates + ' dates, no heal: one RESTORE brings the 2,000 back, and its refused swaps use at most 300 outputs in a row',
     JSON.stringify({ dates, got, most: w.most, run: run1, err: r1.card }));
  ok(!r1.card && r1.paused > 0, 'many dates: the sets past the budget had no swap set out, and are said as waiting', JSON.stringify({ card: r1.card, paused: r1.paused, noAnswer: r1.noAnswer }));
  // (a payment by message or by tap there: `requestTurn` lets one go at once while the run and one swap fit REQUEST_RUN_MOST, 500)
  ok(run1 + 113 <= 500, 'many dates: a payment by message or by tap at that mint goes at once after it, with no wait and no heal', 'run ' + run1);
  const fresh1 = w.fresh;
  for (let k = 0; k < 3; k++) { await res(H.W.cardTakeBack(card.key)); await settle(); }
  await res(H.W.cardSettle()); await settle();
  ok(w.most <= 300 && runAt(H) <= 300 && w.fresh === fresh1, 'many dates: three RESTOREs more and a settle with no heal set out no new swap: the run stays at most 300',
     JSON.stringify({ most: w.most, run: runAt(H), newOutputs: w.fresh - fresh1 }));
  // a swap signed at the mint ends the run (a heal), and the next RESTORE goes on with what waited, the run still at most 300
  healBack();
  const r5 = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  ok(!r5.card && w.fresh > fresh1 && w.most <= 300, 'many dates: once a heal ends the run, the next RESTORE takes more of what waited, and the run stays at most 300',
     JSON.stringify({ card: r5.card, newOutputs: w.fresh - fresh1, most: w.most, paused: r5.paused }));
}

/* ---- 8: the run a Build 29 page counted on the card's file ----------------------------------------------------------------
 * Build 29 counted the run on each lost card's file (`refusedOuts`). A phone part way through such a run when it upgraded began the
 * mint's run afresh, a new 300 on top of what it had burned (review of b30/card-money, M1). Now the first connect after the upgrade adds
 * it to the mint's run once, and the next RESTORE stays within what is left of the budget. */
async function upgraded() {
  const H = await funded({}, 20000); quiet(H);
  const { card, bad } = await plantedCard(H, 32);
  /* (its own 2,000 spent before it was lost, as its file says: nothing of its RESTORE lands to end the run, as in `twoCards`) */
  const all = stored(H, CARDS, {});
  Object.values(all[card.key].pieces).forEach((x) => { if (x.pv === 'own') x.spent = true; });
  all[card.key].refusedOuts = 280;
  H.storage.setItem(CARDS, JSON.stringify(all));
  H.storage.removeItem('foxy.req.run');
  const relaunch = async (from) => {
    const K = page({ storage: snapOf(from), phone: from.phone, sharedMint: from.mint }); quiet(K);
    if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
    return K;
  };
  const K1 = await relaunch(H);
  const run1 = runAt(K1);
  const K2 = await relaunch(K1);
  const run2 = runAt(K2);
  ok(run1 === 280 && run2 === 280, 'upgrade: the run Build 29 counted on a lost card’s file is added to the mint’s run at the first launch, and only once',
     JSON.stringify({ first: run1, second: run2 }));
  noHeal(K2);
  const w = watchSwaps(K2, bad);
  const back = later(K2, 31 * DAY), bh = later(H, 31 * DAY);
  const r = await res(K2.W.cardTakeBack(card.key));
  await settle();
  back(); bh();
  ok(!r.card && runAt(K2) <= 300 && w.fresh <= 20, 'upgrade: the RESTORE after it burns no more than what is left of the 300',
     JSON.stringify({ card: r.card, run: runAt(K2), newRefused: w.fresh, paused: r.paused }));
}

(async () => {
  if (process.env.FOXY_ONLY === 'budget') { await budget(); console.log(failed ? failed + ' failed' : 'all pass'); process.exit(failed ? 1 : 0); }
  // (one kill, for looking into it: FOXY_KILL=29)
  if (process.env.FOXY_KILL) { console.log(JSON.stringify(await killedAt(Number(process.env.FOXY_KILL)))); process.exit(0); }
  const only = process.env.FOXY_ONLY;
  if (!only || only === 'one') await takeBack([8], false);
  if (!only || only === 'two') await takeBack([8, 512], false);
  if (!only || only === 'old') await takeBack([8], true);
  if (!only || only === 'oldTwo') await takeBack([8, 512], true);
  if (!only || only === 'budget') await budget();
  if (!only || only === 'first') await countedFirst();
  if (!only || only === 'twoCards') await twoCards();
  if (!only || only === 'dates') await manyDates();
  if (!only || only === 'upgrade') await upgraded();
  if (!only || only === 'kill') {
    const bad = [];
    let n = 1;
    for (; n < 200; n++) {
      const r = await killedAt(n);
      if (r.over) break;
      if (!r.good) bad.push(r);
      if (process.env.FOXY_KILL_LOG) console.log(JSON.stringify(r));
    }
    ok(n > 5 && !bad.length, 'a splitting RESTORE killed at each of its ' + (n - 1) + ' writes: no piece ever in two rows, and launched again the 2,000 come back once',
       bad.map((b) => JSON.stringify(b)).join(' '));
  }
  console.log('\n' + (failed ? failed + ' flashcard-planted-split check(s) failed' : 'all flashcard-planted-split checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
