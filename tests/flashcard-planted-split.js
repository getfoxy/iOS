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
/* (every page of the suite stays in this one process to the end, for the books check; the splitting RESTORE's kill loop alone held
 * 3,778 MB at Build 30 and 3,965 MB at Build 31 after a full collection, and the whole file ran out of node's default 4 GB heap in
 * Build 31's full check, 32 minutes in. As tests/store-prefix.js and tests/swap-race-calls.js do, it runs again in a child given more.) */
if (require('v8').getHeapStatistics().heap_size_limit < 6000 * 1024 * 1024) {
  const r = require('child_process').spawnSync(process.execPath, ['--max-old-space-size=8192', __filename, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
  process.exit(r.status === null ? 1 : r.status);
}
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
// what is counted on disk of the run of refused outputs: the ledger of counters reserved (card-money-fix3; foxy.req.run before it), or,
// before build 30, the card's own
const { runOf } = require('./counter-ledger-kit');
function runOnDisk(H, key) {
  const n = runOf(H);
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
const runAt = (H) => runOf(H);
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
  /* (build 30: counted as they are reserved, sets are set out up to the budget, a heal is swapped, and more are set out after it, all
   * before any is sent: the mint is shown more than 300 refused outputs in a row, but in the order of the counters, which is the order
   * a restore from the words walks, a heal's signed outputs come after each 300 at the most. So the gap is read off the counters:
   * what the phone has handed out past the end of the last swap the mint signed) */
  const ends = nextAt(H);
  let gapMost = 0;
  const f5 = H.fate;
  H.fate = (m) => {
    const said = f5(m);
    if (/\/v1\/swap$/.test(new URL(m.url).pathname)) {
      if (!said) Object.assign(ends, nextAt(H));
      const now = nextAt(H);
      gapMost = Math.max(gapMost, Object.keys(now).reduce((n, k) => n + Math.max(0, now[k] - (ends[k] || 0)), 0));
    }
    return said;
  };
  const r5 = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  ok(!r5.card && w.fresh > fresh1 && gapMost <= 300 && runAt(H) <= 300, 'many dates: once a heal ends the run, the next RESTORE takes more of what waited, and the gap in the counters stays at most 300',
     JSON.stringify({ card: r5.card, newOutputs: w.fresh - fresh1, gapMost, run: runAt(H), paused: r5.paused }));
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
  // (a Build 29 store: no run of the mint's, and no ledger of counters reserved)
  H.storage.removeItem('foxy.req.run');
  H.storage.removeItem('foxy.counter.out');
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

/* ---- 9: the run counted as counters are RESERVED (build 30, the design change after review H1b) ----------------------------------
 * The gap a restore from the words meets is read off the phone and the mint, not off the page: the counters the phone has handed out
 * (native's counter file, `phone.counters`) past the end of the last take-back swap the mint signed (its row's counters), each keyset
 * apart. What the page counts on disk (`foxy.req.run`) must never be less than that gap, at any write, and the gap never reaches the
 * restore gap of 1,000. */
const KSWAPS = 'foxy.flashcard.swaps';
const nextAt = (c) => { const out = {}; for (const b of c.phone.counters.values()) for (const [k, v] of b.entries()) out[k] = Math.max(out[k] || 0, Number(v) || 0); return out; };
function gapWatch(c, bad, from) {
  fateFor(c, bad, ANSWERS.notVerified, { n: 0 });
  const g = { ends: from ? Object.assign({}, from.ends) : nextAt(c), landed: from ? from.landed : 0, posted: from ? from.posted : 0 };
  const fate = c.fate;
  c.fate = (m) => {
    const said = fate(m);
    if (!/\/v1\/swap$/.test(new URL(m.url).pathname) || c.deaf) return said;
    g.posted += 1;
    if (process.env.FOXY_GAP_LOG) console.log('GAP swap', said ? 'refused' : 'lands', 'outs', (JSON.parse(m.body || '{}').outputs || []).length, 'run', runAt(c), 'gap', g.gap(), JSON.stringify(nextAt(c)), JSON.stringify(g.ends));
    if (said) return said;
    g.landed += 1;
    // the landed swap's counters, by the take-back row that holds its first input (a swap that is no take-back: all handed out so far)
    const ins = (JSON.parse(m.body || '{}').inputs || []).map((x) => String(x.secret));
    const row = stored(c, TAKEN, []).find((t) => { try { return c.W.tokenInfo(t.token).proofs.some((x) => ins.includes(String(x.secret))); } catch (e) { return false; } });
    const sw = row && stored(c, KSWAPS, []).find((r) => row.id === 'cardback-' + r.id || row.id.indexOf('cardback-' + r.id + '-') === 0);
    if (sw) {
      const key = Object.keys(nextAt(c)).find((k) => k === sw.keyset) || sw.keyset;
      g.ends[key] = Math.max(g.ends[key] || 0, Number(sw.counter) + (sw.amounts || []).length);
    } else g.ends = nextAt(c);
    return said;
  };
  g.gap = () => { const now = nextAt(c); return Object.keys(now).reduce((n, k) => n + Math.max(0, now[k] - (g.ends[k] || 0)), 0); };
  return g;
}
const runIn = (snap) => runOf(snap);
// a planted piece of `amount` dated `back` seconds before the card's own, under `keyset` (default the card's)
async function plantAt(H, card, amount, back, keyset) {
  const crypto = require('crypto');
  const { onCurveC } = require('./card-planted-kit');
  card.tap();
  await card.send(SELECT);
  await card.send('b0400000' + '04' + '31323334');
  const first = card.state.slots.filter((x) => x.status === 1)[0].data;
  const date = parseInt(first.substr(154, 8), 16) - back;
  const C = onCurveC(H.window);
  const piece = (keyset || first.substr(0, 16)) + amount.toString(16).padStart(8, '0') + crypto.randomBytes(32).toString('hex') + C + date.toString(16).padStart(8, '0');
  const said = await card.send('b0300102' + (177).toString(16) + piece + crypto.randomBytes(96).toString('hex') + '02');
  card.tap();
  return /9000$/.test(said) ? C.toLowerCase() : '';
}
/* A page killed: the phone hands it no counter from here on (in the test the killed page runs on, and its swaps set out after the kill
 * would take counters the phone it shares with the page launched again then counts as handed out; a killed app takes none). */
function deadFrom(c) {
  const ans = c.phone.answer;
  c.phone.answer = function (w, m) {
    if (w === c.window && m && /^counterReserve/.test(String(m.action))) return [null, 'killed'];
    return ans.apply(this, arguments);
  };
  return () => { c.phone.answer = ans; };
}
const POISON_KS = () => '00' + require('crypto').randomBytes(7).toString('hex');
/* A card with 2,000 of its owner's and `n` planted pieces of a date each, and one more under a keyset id the mint does not have (the
 * poison): its own 2,000 spent before the loss where `spent`, as its file says. */
async function poisoned(H, n, spent) {
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  const bad = new Set();
  for (let i = 0; i < n; i++) { const C = await plantAt(H, card, 1024, (i + 1) * 3600); if (C) bad.add(C); }
  const poison = await plantAt(H, card, 1024, (n + 5) * 3600, POISON_KS());
  if (poison) bad.add(poison);
  card.tap();
  await H.W.cardLook(card, { mine: true, real: true });
  if (spent) {
    const all = stored(H, CARDS, {});
    Object.values(all[card.key].pieces).forEach((x) => { if (x.pv === 'own') x.spent = true; });
    H.storage.setItem(CARDS, JSON.stringify(all));
  }
  return { card, bad, poison };
}

/* 9a. The poison (second review of b30/card-money-fix, H1b; its probe zz-rv2-poison MODE=keyset PRESS=4): 24 dated plants and one under a
 * keyset the mint does not have. Its swap could not be set out ("not a keyset of this mint"), which ended the whole batch after the 24
 * sets before it had their counters reserved: 288, 576, 864, 1,152 counters set out over four RESTOREs with the run at 0, and every
 * RESTORE failed. Now the piece is asked of the mint by its keyset first and given up, every set is counted as it is reserved, and four
 * RESTOREs leave the gap at the first one's, under the budget. */
async function poisonKeyset() {
  const H = await funded({}, 20000); quiet(H);
  const { card, bad, poison } = await poisoned(H, 24, true);
  noHeal(H);
  const g = gapWatch(H, bad);
  const steps = [];
  for (let k = 0; k < 4; k++) {
    const bk = later(H, 31 * DAY + k * 60000);
    const r = await res(H.W.cardTakeBack(card.key));
    await settle();
    bk();
    steps.push({ k, gap: g.gap(), run: runAt(H), posted: g.posted, err: r && (r.card || r.name) });
  }
  const f = filedOf(H, card.key);
  const pz = Object.values(f).find((x) => String(x.C || '').toLowerCase() === poison);
  ok(steps.every((x) => !x.err) && steps[0].posted > 0, 'poison: a piece under a keyset the mint does not have ends no RESTORE, and the sets beside it are sent', JSON.stringify(steps));
  ok(!!pz && pz.givenUp > 0 && pz.upWhy === 'no-keyset', 'poison: that piece is given up on the file, as one no mint of this card’s signed, and never set out', JSON.stringify(pz || null));
  ok(steps.every((x) => x.gap <= x.run && x.gap <= 300), 'poison: four RESTOREs: every counter set out is counted, and the gap stays within the budget of 300', JSON.stringify(steps));
}

/* 9b. A kill between the batch's sets being set out and its first row's write, three times (probe zz-rv2-kill): 1,200 counters set out
 * and nothing landed, with the run reading 300. Now each set is counted before its counters are reserved: launched again, the run on disk
 * already holds them, and no RESTORE after sets out more than the budget lets. */
async function killAfterSign() {
  const H = await funded({}, 20000); quiet(H);
  const { card, bad } = await poisoned(H, 60, true);
  let cur = H, g = null;
  const steps = [];
  for (let k = 0; k <= 3; k++) {
    g = gapWatch(cur, bad, g);
    noHeal(cur);
    const Pr = cur.window.Storage.prototype, set0 = Pr.setItem;
    let snap = null, gapAt = 0, alive = () => {};
    const booksBefore = books(cur);
    Pr.setItem = function (key, v) {
      const out = set0.call(this, key, v);
      if (k < 3 && !snap && key === TAKEN) { snap = snapOf(cur); gapAt = g.gap(); cur.deaf = true; alive = deadFrom(cur); }
      return out;
    };
    const bk = later(cur, 31 * DAY + k * 60000);
    await res(cur.W.cardTakeBack(card.key)); await settle(); bk();
    Pr.setItem = set0; alive();
    steps.push({ k, killed: !!snap, gapAtKill: gapAt, runAtKill: snap ? runIn(snap) : -1, gap: g.gap(), run: runAt(cur) });
    if (snap) {
      noBooks(cur, 'killed part way');
      const K = page({ storage: snap, phone: cur.phone, sharedMint: cur.mint }); quiet(K);
      K.booksFrom = booksBefore;
      const b2 = later(K, 31 * DAY);
      if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
      b2();
      cur = K;
    }
  }
  ok(steps.every((x) => (!x.killed || x.gapAtKill <= x.runAtKill) && x.gap <= 300),
     'killed after the sets were set out, three times: what is on disk counts every counter set out, and the gap stays within the budget', JSON.stringify(steps));
}

/* 9c. With refused payments by message alongside: many dates, the poison, three RESTOREs, and forged payments to open requests between
 * them, no heal. The gap stays under what the page counts, and far under 1,000. */
async function alongside() {
  const H = await funded({}, 20000); quiet(H);
  const { card, bad } = await poisoned(H, 16, true);
  noHeal(H);
  const ks = (stored(H, CARDS, {})[card.key] && Object.values(stored(H, CARDS, {})[card.key].pieces)[0] || {}).keyset
    || card.state.slots.filter((x) => x.status === 1)[0].data.substr(0, 16);
  const forged = () => { const C = require('./card-planted-kit').onCurveC(H.window); bad.add(C.toLowerCase()); return { id: ks, amount: 1024, secret: require('crypto').randomBytes(32).toString('hex'), C }; };
  const g = gapWatch(H, bad);
  const steps = [];
  for (let k = 0; k < 3; k++) {
    const bk = later(H, 31 * DAY + k * 60000);
    const r = await res(H.W.cardTakeBack(card.key));
    await settle();
    for (let q = 0; q < 3; q++) {
      const req = H.W.decodeRequest(H.W.paymentRequest(120, { purpose: 'receive' })) || {};
      H.W._requestPaid(JSON.stringify({ id: req.id, mint: MINT, unit: 'sat', proofs: [forged()] }), 'inbox-a' + k + q);
      await settle();
    }
    bk();
    steps.push({ k, gap: g.gap(), run: runAt(H), err: r && (r.card || r.name) });
  }
  ok(steps.every((x) => x.gap <= x.run && x.gap < 1000 && !x.err), 'with refused payments by message between RESTOREs: every counter set out is counted, and the gap stays far under 1,000',
     JSON.stringify(steps));
}

/* 9d. Killed at every write of a RESTORE of many dates and the poison, the owner's own 2,000 still on the card (the first swap lands, and
 * its landing must not end the count of the sets set out after it), launched again and RESTORE pressed twice more: at every write what is
 * on disk counts the gap, the gap stays under 1,000, and the 2,000 come back once. */
async function killedRun(n) {
  const H = await funded({}, 20000); quiet(H);
  const { card, bad } = await poisoned(H, 8, false);
  noHeal(H);
  const g = gapWatch(H, bad);
  const b0 = await H.W.balanceSats();
  // the books as they stood before the take-back: the page launched again is judged from there, not from a store cut part way
  const before = books(H);
  const Pr = H.window.Storage.prototype, set0 = Pr.setItem, rm0 = Pr.removeItem;
  let writes = 0, snap = null, gapAt = 0, short = null, alive = () => {};
  const take = () => {
    writes += 1;
    // (at every write, not only the one killed at)
    if (!snap && !short) { const d = runAt(H), gp = g.gap(); if (gp > d) short = { write: writes, gap: gp, run: d }; }
    if (writes !== n || snap) return;
    snap = snapOf(H); gapAt = g.gap(); H.deaf = true; alive = deadFrom(H);
  };
  Pr.setItem = function (k, v) { const out = set0.call(this, k, v); take(); return out; };
  Pr.removeItem = function (k) { const out = rm0.call(this, k); take(); return out; };
  const back = later(H, 31 * DAY);
  await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  Pr.setItem = set0; Pr.removeItem = rm0; alive();
  if (snap) noBooks(H, 'killed part way');
  if (!snap) return { n, over: true, short };
  const K = page({ storage: snap, phone: H.phone, sharedMint: H.mint }); quiet(K);
  K.booksFrom = before;
  noHeal(K);
  const gK = gapWatch(K, bad, g);
  const bk = later(K, 31 * DAY + 10 * 60 * 1000), bh = later(H, 31 * DAY + 10 * 60 * 1000);
  if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
  await res(K.W.recoverSwaps()); await settle();
  for (let k = 0; k < 2; k++) {
    const rk = await res(K.W.cardTakeBack(card.key)); await settle();
    if (process.env.FOXY_GAP_LOG) console.log('GAP restore', k, JSON.stringify(rk && rk.card ? rk.message : rk).slice(0, 300), 'rows', stored(K, TAKEN, []).filter((t) => t.lost).map((t) => t.id.slice(-6) + ':' + t.runCounted + ':' + t.runCtr).join(' '));
  }
  await res(K.W.cardSettle()); await settle();
  bk(); bh();
  const got = (await K.W.balanceSats()) - b0;
  const out = { n, writes, gapAt, runAt: runIn(snap), gap: gK.gap(), run: runAt(K), got, short };
  out.good = !short && gapAt <= out.runAt && out.gap <= out.run && out.gap < 1000 && got === 2000;
  return out;
}

/* 9e. The owner's own money past the budget (review of b30/card-money-fix, M3): a lost card's plants at a mint fill the budget, and
 * no heal is possible there. Another card's own 2,000, which the mint calls unspent, waited for as long as the run stayed full. Now one
 * set of it goes per RESTORE, of 12 outputs at most, while the run with it stays within 500; its pieces are marked, and never have the
 * pass again. */
async function passOnce() {
  const H = await funded({}, 40000); quiet(H);
  // (40 plants: the run counts what each set reserved, 10 or 11 outputs, no longer the 12 it could, so 30 no longer fill the budget)
  const A = await poisoned(H, 40, true);
  const B = newCard(H);
  await H.W.cardSetUp(B, { pin: '1234', recoverable: true });
  B.tap();
  await H.W.cardAdd(B, { sats: 2000, pin: '1234' });
  B.tap();
  await H.W.cardLook(B, { mine: true, real: true });
  noHeal(H);
  const g = gapWatch(H, A.bad);
  const w = { most: 0 };
  const back = later(H, 31 * DAY);
  await res(H.W.cardTakeBack(A.card.key)); await settle();
  const runA = runAt(H);
  const b0 = await H.W.balanceSats();
  const rb = await res(H.W.cardTakeBack(B.key)); await settle();
  const got1 = (await H.W.balanceSats()) - b0;
  w.most = Math.max(runA, runAt(H));
  const gap1 = g.gap(), run1 = runAt(H);
  const passed = Object.values(filedOf(H, B.key)).filter((x) => x.passed > 0).length;
  // (its landing ended the run: the next RESTORE takes what of it waited)
  const rb2 = await res(H.W.cardTakeBack(B.key)); await settle();
  const got = (await H.W.balanceSats()) - b0;
  back();
  ok(runA >= 288 && !rb.card && got1 > 0 && passed > 0 && gap1 <= run1 && w.most <= 500,
     'pass: with the budget full and no heal, one set of the owner\u2019s own money the mint calls unspent goes at the next RESTORE, and the run stays within 500',
     JSON.stringify({ runA, got1, paused: rb.paused, passed, run: run1, gap: gap1, card: rb.card }));
  ok(!rb2.card && got === 2000, 'pass: its landing ends the run, and the RESTORE after it brings the rest of the 2,000 back', JSON.stringify({ got, paused: rb2.paused }));
}
/* ... and a set given the pass that the mint turns down never has it again: the next RESTORE sets out nothing new for it. */
async function passNotTwice() {
  const H = await funded({}, 40000); quiet(H);
  // (40 plants: the run counts what each set reserved, 10 or 11 outputs, no longer the 12 it could, so 30 no longer fill the budget)
  const A = await poisoned(H, 40, true);
  const B = newCard(H);
  await H.W.cardSetUp(B, { pin: '1234', recoverable: true });
  B.tap();
  await H.W.cardAdd(B, { sats: 2000, pin: '1234' });
  B.tap();
  await H.W.cardLook(B, { mine: true, real: true });
  noHeal(H);
  const nonces = Object.keys(filedOf(H, B.key));
  const g = gapWatch(H, A.bad);
  const fate = H.fate;
  // the mint turns down every swap of B's pieces (as a mint with a bad hour might)
  H.fate = (m) => {
    if (/\/v1\/swap$/.test(new URL(m.url).pathname) && (JSON.parse(m.body || '{}').inputs || []).some((x) => nonces.some((nn) => String(x.secret).indexOf(nn) >= 0))) {
      fate(m); return ANSWERS.notVerified;
    }
    return fate(m);
  };
  const back = later(H, 31 * DAY);
  await res(H.W.cardTakeBack(A.card.key)); await settle();
  await res(H.W.cardTakeBack(B.key)); await settle();
  const run1 = runAt(H);
  const once = Object.keys(filedOf(H, B.key)).filter((n) => filedOf(H, B.key)[n].passed > 0);
  // its row dropped (as one given up would be): only the file's mark stands between those pieces and a second pass
  H.storage.setItem(TAKEN, JSON.stringify(stored(H, TAKEN, []).filter((t) => t.card !== B.key)));
  const sent = [];
  const f2 = H.fate;
  H.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) (JSON.parse(m.body || '{}').inputs || []).forEach((x) => sent.push(String(x.secret))); return f2(m); };
  const r2 = await res(H.W.cardTakeBack(B.key)); await settle();
  back();
  const again = once.filter((nn) => sent.some((sc) => sc.indexOf(nn) >= 0) || stored(H, TAKEN, []).some((t) => { try { return H.W.tokenInfo(t.token).proofs.some((x) => String(x.secret).indexOf(nn) >= 0); } catch (e) { return false; } }));
  ok(run1 <= 500 && once.length > 0 && !again.length && r2.paused > 0,
     'pass: pieces given the pass and turned down never have it again: the next RESTORE sets nothing out for them, and says they wait',
     JSON.stringify({ run1, passed: once.length, again: again.length, paused: r2.paused, gap: g.gap(), card: r2.card }));
}

/* 9f. What the screen says of what waits (26f-flashcard.js `fcBackOpen`): pieces never sent are not said as turned down by the mint,
 * and a dollar card is told to wait for dollars (review of b30/card-money-fix, M3). */
function waitWords() {
  const fs = require('fs'), path = require('path');
  const app = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
  const at = app.indexOf('\n  fcBackOpen(r, u) {');
  let body = '';
  if (at >= 0) { let i = app.indexOf('{', at), d = 0; for (; i < app.length; i++) { if (app[i] === '{') d++; else if (app[i] === '}' && --d === 0) break; } body = app.slice(at + 3, i + 1); }
  const said = (r, u) => new Function('return ({ fcSats: (n, u) => n + (u === "usd" ? " cents" : " sats"), ' + body + ' }).fcBackOpen(' + JSON.stringify(r) + ', ' + JSON.stringify(u) + ');')();
  const held = body ? said({ paused: 3000 }, 'sat') : '';
  const turned = body ? said({ paused: 500, pausedRefused: 500 }, 'usd') : '';
  ok(!!body && !/turned down/.test(held) && /restore from your words/.test(held) && /receives bitcoin/.test(held),
     'words: pieces never sent are said as held back, not as turned down by the mint, and a bitcoin card waits for bitcoin', held);
  ok(/turned down/.test(turned) && /receives dollars/.test(turned) && !/restore from your words/.test(turned),
     'words: pieces the mint turned down are said so, and a dollar card waits for dollars', turned);
}

/* 9g. The source, so that a new place that reserves counters for a card's take-back cannot leave them uncounted: every take-back swap is
 * set out only after its counters are counted, in the step that asks the budget, and the counting step awaits nothing. */
function sourcePins() {
  const fs = require('fs'), path = require('path');
  const rd = (f) => fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', f), 'utf8');
  const rdAny = rd;
  const a = rd('21a-flashcard.js'), j = rd('08j-card-delivery.js'), f = rd('08a-flashcard.js'), q = rd('08o-qr-pay.js');
  const calls = (src) => (src.match(/cardSwapPlan\(/g) || []).length;
  /* (card-money-fix3: the counting moved to the ledger every reservation writes, 03-seed-counters-logs.js `countersAt`; what each call
   * site holds now is the budget's room, `runClaim`, taken before its swap is set out) */
  ok(calls(a) === 1 && /return takeBudget\(uw, u, cardGroupOuts\(uw, group\)\)\.then\(function \(claim\) \{\s*if \(!claim\) claim = passTake\(uw, u, group, opt\);\s*if \(!claim\) \{ pausedFor\([^}]*\}\s*return cardSwapPlan\(uw, group\)/.test(a),
     'source: RESTORE LOST CARD sets a set’s swap out only after the budget gave it room (`takeBudget`, `passTake`)');
  ok(calls(j) === 1 && /claim = cardRunClaim\(uw, r\.unit, 'take-back', cardGroupOuts\(uw, live\)[^;]*;\s*if \(!claim\)[^\n]*return null; \}\s*\}\s*var planned = cardSwapPlan\(uw, live\)/.test(j),
     'source: money not picked up asks the budget before its take-back swap is set out (08j `cdTakeBack`)');
  ok(calls(q) === 1 && /claim = cardRunClaim\(uw, r\.unit, 'take-back', cardGroupOuts\(uw, live\)[^;]*;\s*if \(!claim\)[^\n]*return null; \}\s*\}\s*var planned = cardSwapPlan\(uw, live\)/.test(q),
     'source: a printed code\u2019s payment not picked up asks the budget before its take-back swap is set out (08o `qrpWatchAll`, as 08j)');
  ok(/var take = function \(\) \{ return cardRunClaim\(/.test(a) && /var first = !cardAllFormat\(row\.format\) && !cardRowSetOut\(back\);[\s\S]{0,160}takeBudget\(uw, u, cardRowOuts\(back\)\)/.test(a),
     'source: an older card’s row, whose swap is set out as it is first sent, asks the budget before it is sent');
  ok(/if \(row && row\.lost && !cardLostRunCount\(row\)\) \{[\s\S]{0,200}\}\s*\/\*[\s\S]{0,300}\*\/\s*return cardSwapTaken\(row, true\)/.test(a),
     'source: a settle asks the budget for a lost card’s row before it posts it (L6)');
  const r7 = rdAny('07-request-delivery.js'), s3 = rdAny('03-seed-counters-logs.js');
  const claim = (/function runClaim\([^)]*\) \{([\s\S]*?)\n  \}/.exec(r7) || [])[1] || '';
  ok(!!claim && /runAhead\(mint, unit\) \+ n > most\) return null;/.test(claim) && !/\.then\(|Promise|await|setTimeout/.test(claim), 'source: the budget (`runClaim`) gives room at once, awaiting nothing', claim.slice(0, 200));
  ok(/reserve: function \(id, n\) \{\s*var q = 0;\s*if \(n > 0\) \{ try \{ q = counterOutBegin\(at, id, n, null\); \}[^\n]*\n\s*return sharedCounters\.reserve\(id, n\)/.test(s3)
     && /reserveAt: function \(id, start, n\) \{\s*var q = 0;\s*if \(n > 0\) \{ try \{ q = counterOutBegin\(at, id, n, start\); \}[^\n]*\n\s*return sharedCounters\.reserveAt\(id, start, n\)/.test(s3),
     'source: every reservation is written in the ledger before the phone is asked to move the counter (`countersAt`)');
  const every = ['08a-flashcard.js', '08j-card-delivery.js', '08o-qr-pay.js', '21a-flashcard.js'].reduce((n, x) => n + calls(rd(x)), 0);
  const all = fs.readdirSync(path.join(__dirname, '..', 'build', 'wallet')).filter((x) => /\.js$/.test(x)).reduce((n, x) => n + calls(rd(x)), 0);
  ok(all === every && calls(f) === 2, 'source: cardSwapPlan is called nowhere else (its definition and the card payment’s, the take-backs’ above)', JSON.stringify({ all, every, f: calls(f) }));
}

/* 8b. The Build 29 counts, capped (review of b30/card-money-fix, L4): Build 29 set a card's `refusedOuts` back only when its own take-back
 * landed, so a row can carry a run that ended long ago; three lost cards of 300 each added 900, past REQUEST_RUN_HARD, and stopped
 * payments by message at that mint until the next landing. Now the first connect adds at most 372 for each mint and unit. */
async function upgradeCap() {
  const H = await funded({}, 20000); quiet(H);
  const cards = [];
  for (let i = 0; i < 3; i++) cards.push((await plantedCard(H, 0)).card);
  const all = stored(H, CARDS, {});
  cards.forEach((c) => { all[c.key].refusedOuts = 300; });
  H.storage.setItem(CARDS, JSON.stringify(all));
  H.storage.removeItem('foxy.req.run');
  H.storage.removeItem('foxy.counter.out');
  const K = page({ storage: snapOf(H), phone: H.phone, sharedMint: H.mint }); quiet(K);
  if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
  ok(runAt(K) === 372, 'upgrade: three lost cards that each counted 300 add 372 to the mint\u2019s run, not 900', 'run ' + runAt(K));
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
  if (!only || only === 'upgradeCap') await upgradeCap();
  if (!only || only === 'poison') await poisonKeyset();
  if (!only || only === 'killSign') await killAfterSign();
  if (!only || only === 'alongside') await alongside();
  if (!only || only === 'pass') { await passOnce(); await passNotTwice(); }
  if (!only || only === 'words') waitWords();
  if (!only || only === 'source') sourcePins();
  if (process.env.FOXY_KILLRUN) { console.log(JSON.stringify(await killedRun(Number(process.env.FOXY_KILLRUN)))); process.exit(0); }
  if (!only) {
    // (in a process of its own: every page of the suite is kept for the books check at its end, and the two loops together outgrow the heap)
    const r = require('child_process').spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { FOXY_ONLY: 'killRun' }), encoding: 'utf8' });
    const lines = String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l));
    lines.forEach((l) => console.log(l));
    if (r.status !== 0 || !lines.length) { console.log('FAIL  the kill loop of 9d exited ' + r.status + (r.signal ? ' (' + r.signal + ')' : '')); failed += lines.filter((l) => /^FAIL/.test(l)).length || 1; }
  }
  if (only === 'killRun') {
    const bad = [];
    let n = 1;
    for (; n < 400; n++) {
      const r = await killedRun(n);
      if (r.over) { if (r.short) bad.push(r); break; }
      if (!r.good) bad.push(r);
      if (process.env.FOXY_KILL_LOG) console.log(JSON.stringify(r));
    }
    ok(n > 5 && !bad.length, 'a RESTORE of many dates and the poison, killed at each of its ' + (n - 1) + ' writes and launched again: at every write the run on disk counts the gap, the gap stays under 1,000, and the 2,000 come back once',
       bad.slice(0, 4).map((b) => JSON.stringify(b)).join(' '));
  }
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
