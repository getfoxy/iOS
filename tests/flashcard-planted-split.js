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
async function budget() {
  const H = await funded({}, 20000); quiet(H);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  const bad = new Set();
  for (let i = 0; i < 64; i++) { const p = await plant(H, card, { kind: 'b', proof: 'random', amount: 1 << (i % 6) }); bad.add(p.C); }
  card.tap();
  await H.W.cardLook(card, { mine: true, real: true });
  const named = { n: 0 };
  fateFor(H, bad, ANSWERS.notVerified, named);
  const fate = H.fate;
  let run = 0, most = 0;
  const outsSeen = new Set();
  let fresh = 0;
  H.fate = (m) => {
    if (!/\/v1\/swap$/.test(new URL(m.url).pathname)) return fate(m);
    const outs = (JSON.parse(m.body || '{}').outputs || []).map((o) => String(o.B_));
    const said = fate(m);
    if (said) {
      outs.forEach((b) => { if (!outsSeen.has(b)) { fresh += 1; outsSeen.add(b); } });
      run += outs.length; most = Math.max(most, run);
    } else run = 0;
    return said;
  };
  const back = later(H, 31 * DAY);
  const b0 = await H.W.balanceSats();
  const r1 = await res(H.W.cardTakeBack(card.key));
  await settle();
  const got = (await H.W.balanceSats()) - b0;
  /* (the budget, and what may still be sent after its last split: that split's halves and the second halves waiting up the split's
   * depth, five for a group of 32, each at most CARD_OUTPUTS_MOST: 300 + 6 x 12) */
  ok(got === 2000 && most <= 372, 'budget: one RESTORE with 64 planted pieces brings the 2,000 back, and its refused swaps use at most 372 outputs in a row',
     JSON.stringify({ got, most, err: r1.card, counted: (stored(H, CARDS, {})[card.key] || {}).refusedOuts }));
  ok(!r1.card && r1.noAnswer > 0, 'budget: what was not split is said as money still waiting', JSON.stringify({ card: r1.card, noAnswer: r1.noAnswer }));
  const fresh1 = fresh;
  const runAfter1 = run;
  const r2 = await res(H.W.cardTakeBack(card.key));
  await settle();
  await res(H.W.cardSettle()); await settle();
  back();
  ok(fresh === fresh1 && run >= runAfter1 && fresh1 > 0, 'budget: the next RESTORE and a settle ask the waiting rows again with the outputs they were made with: no new counter used',
     JSON.stringify({ newOutputs: fresh - fresh1, card: r2.card }));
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
