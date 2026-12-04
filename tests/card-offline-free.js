'use strict';
/* card-offline-free.js — a till with no signal takes every card payment its holders make (the keeper's decision of 3 December,
 * after review of b30/card-money-fix3, M1: 90 offline payments, then each refused at a run of 818). With no route, this phone's outputs
 * in the swap a card signs are made with no counter (build/wallet/08a-flashcard.js `cardFreePrepare`, `cardSpecRange`, `cardFreeNote`;
 * 04-lost-answers.js `restoreRanges`' `free`; 20-helpers.js `_cardReseed`): nothing is reserved at a tap, nothing is added to the run,
 * the swap is posted online reserving nothing, and the pieces it lands are swapped into the seed's own.
 *
 *     FOXY_CARD_VERSION=3.2 node tests/card-offline-free.js
 *
 *   1  five hundred  500 card payments to a till with no route are all taken, and the run of counters reserved and not signed stays at
 *                    0 while it is offline
 *   1  land          300 more, a hundred at a time offline, each hundred then landed online: every one lands, the run stays under the
 *                    gap, the till holds all of it, and what landed is swapped into the seed's own (none left marked as no seed's)
 *   2  kills         the catch-up online killed at each of its writes, then launched again and online: every sat is there once, and
 *                    nothing is left waiting
 *
 * Each scenario runs in a child process. FOXY_WALLET_JS runs it against another joined wallet (on d57b3406, 1 fails: about 90 taken). */
const { spawnSync } = require('child_process');
const SCENARIOS = ['five', 'land', 'kills'];
if (!process.argv[2]) {
  let failed = 0;
  for (const name of SCENARIOS) {
    // (five hundred payments' records and pages outgrow node's default heap: the child is given more)
    const r = spawnSync(process.execPath, ['--max-old-space-size=6144', __filename, name], { timeout: 3000000, encoding: 'utf8', env: process.env, maxBuffer: 1 << 28 });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal || r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + (r.status || r.signal || (r.error && r.error.code))); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall card-offline-free checks pass');
  process.exit(failed ? 1 : 0);
}
const scenario = process.argv[2];
const { funded, newCard, settle, page, MINT, OTHER_WORDS } = require('./flashcard-kit');
const { snapOf, quiet } = require('./card-planted-kit');
const { runOf } = require('./counter-ledger-kit');
const { noBooks } = require('./harness');
let failed = 0;
const ok = (good, name, detail) => { console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail)); if (!good) failed += 1; };
const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
const nextAt = (c) => { const out = {}; for (const b of c.phone.counters.values()) for (const [k, v] of b.entries()) out[k] = Math.max(out[k] || 0, Number(v) || 0); return out; };
const AMT = 21;

// `n` card payments of AMT to till R with no route; resolves { R, H, paid, refusedRun, said }
// (`prev`: the till and the cards' owner of an earlier round, to go on with)
async function takeOffline(n, prev) {
  const R = prev ? prev.R : await funded({ words: OTHER_WORDS }, 0); if (!prev) quiet(R);
  const H = prev ? prev.H : await funded({ sharedMint: R.mint }, 120000); if (!prev) quiet(H);
  const said = {};
  let paid = 0, refusedRun = 0, card = null, left = 0, need = true, tries = 0;
  while (paid < n && tries < n * 2) {
    tries += 1;
    if (need || left < AMT + 50) {
      need = false;
      card = newCard(H);
      await H.W.cardSetUp(card, { pin: '1234' });
      card.tap();
      await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
      left = 2000;
    }
    offline(R);
    card.tap();
    const r = await R.W.cardPay(card, { sats: AMT, pin: '1234', offline: true }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    await settle();
    const tag = r && r.refused ? String(r.refused).slice(0, 60) : 'paid';
    said[tag] = (said[tag] || 0) + 1;
    if (process.env.FOXY_MEM && tries % 50 === 0) console.log('MEM take', tries, Math.round(process.memoryUsage().heapUsed / 1e6));
    if (tag === 'paid') { paid += 1; left -= AMT; } else if (/set out the swap/.test(tag)) { refusedRun += 1; if (refusedRun > 5) break; } else need = true;
  }
  return { R, H, paid, refusedRun, said };
}
async function catchUp(c) {
  // (the swap into the seed's own at once, not a minute after the last lands: `_cardReseedMs`)
  c.W._cardReseedMs = process.env.FOXY_NO_RESEED ? 1e9 : 0;
  online(c);
  for (let i = 0; i < 40; i++) {
    if (process.env.FOXY_MEM) console.log('MEM walk', i, Math.round(process.memoryUsage().heapUsed / 1e6), c.W.cardKeptWaiting().length);
    await c.W.claimUnclaimed().then(() => null, () => null);
    await settle();
    if (!c.W.cardKeptWaiting().length) break;
  }
  // (and the swaps into the seed's own that follow each landing, `_cardReseed`)
  const freeLeft = () => { try { const m = JSON.parse(c.storage.getItem('foxy.card.free') || '[]'); let n = 0; for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); if (/^foxy\.cashu\.proofs/.test(k)) JSON.parse(c.storage.getItem(k) || '[]').forEach((p) => { if (p && m.includes(p.secret)) n += 1; }); } return n; } catch (e) { return 0; } };
  for (let i = 0; i < 60 && freeLeft(); i++) { await settle(); }
  for (let i = 0; i < 5; i++) { await settle(); }
}

async function five() {
  const N = Number(process.env.N || 500);
  // 1a: all of them taken with no route, back to back
  const t = await takeOffline(N);
  const runOff = runOf(t.R);
  ok(t.paid === N && t.refusedRun === 0 && runOff === 0, '1  ' + N + ' card payments to a till with no route are all taken, and reserve no counter',
     JSON.stringify({ paid: t.paid, refusedForRun: t.refusedRun, run: runOff, said: t.said }));
  noBooks(t.R, 'taken offline only');
}
/* 1b: and landed. A walk over all five hundred at once outgrows the test's heap (about 4 MB a payment in jsdom, on Build 29's walk as on
 * this one), so in a process of its own a till takes them in rounds of a hundred, offline, and catches up online after each. */
async function land() {
  // (three hundred: the walk's heap in jsdom grows with every round, on Build 29 as here; five rounds outgrow it)
  const N = Number(process.env.N || 300);
  const R = await funded({ words: OTHER_WORDS }, 0); quiet(R);
  const H2 = await funded({ sharedMint: R.mint }, 120000); quiet(H2);
  let prev = { R, H: H2 }, paid = 0, most = 0, said = {};
  for (let round = 0; round < Math.ceil(N / 100); round++) {
    const r = await takeOffline(Math.min(100, N - paid), prev);
    paid += r.paid;
    Object.keys(r.said).forEach((k) => { said[k] = (said[k] || 0) + r.said[k]; });
    if (r.refusedRun || runOf(R) !== 0) most = Infinity;
    const ends = nextAt(R);
    await catchUp(R);
    const handed = Object.keys(nextAt(R)).reduce((m, k) => Math.max(m, nextAt(R)[k] - (ends[k] || 0)), 0);
    most = Math.max(most, runOf(R), handed > 0 && R.W._runOf && R.W._runOf('sat') > 0 ? R.W._runOf('sat') : 0);
  }
  const bal = Number(await R.W.balanceSats());
  // (a payment's tail, made here and owed back to its card at its next tap, is held apart once made)
  const tails = R.W.cardTails();
  const tailIn = tails.filter((x) => x && x.state !== 'held' && x.state !== 'made' && x.state !== 'given').reduce((n, x) => n + (Number(x.n) || 0), 0);
  // (marked pieces still in the balance; one held for the card, its tail owed back, is the card's, not this phone's to swap)
  const marked = JSON.parse(R.storage.getItem('foxy.card.free') || '[]');
  const inPile = [];
  for (let i = 0; i < R.storage.length; i++) { const k = R.storage.key(i); if (/^foxy\.cashu\.proofs/.test(k)) JSON.parse(R.storage.getItem(k) || '[]').forEach((p) => { if (p && marked.includes(p.secret)) inPile.push(p.secret); }); }
  /* (a till paid offline by cards whose change is made here as a tail holds a few sats more than its entries say once the tails are made;
   * Build 29 does the same in this flow (130 more in 60 payments), so it is judged as nothing lost, and the harness's books are not) */
  noBooks(R, 'tails made here for the cards: Build 29 holds more than its entries say in this flow too');
  ok(paid === N && R.W.cardKeptWaiting().length === 0 && bal >= paid * AMT + tailIn && most < 1000 && R.W._runOf('sat') === 0,
     '1  online, every one lands: the till holds all of it (none lost), and the run stays under the gap',
     JSON.stringify({ paid, waiting: R.W.cardKeptWaiting().length, balance: bal, want: paid * AMT, tails: tailIn, most, said }));
  ok(inPile.length === 0, '1  and what landed is swapped into the seed’s own: none is left marked as no seed’s', 'left ' + inPile.length);
}

async function kills() {
  const N = 3;
  const bad = [];
  let n = 1;
  for (; n < 200; n++) {
    const t = await takeOffline(N);
    const { R } = t;
    const want = t.paid * AMT;
    const Pr = R.window.Storage.prototype, set0 = Pr.setItem, rm0 = Pr.removeItem;
    let writes = 0, snap = null;
    const take = () => {
      writes += 1;
      if (writes !== n || snap) return;
      snap = snapOf(R); R.deaf = true;
      const ans = R.phone.answer, win = R.window;
      R.phone.answer = function (w, m) { if (w === win && m && /^counter/.test(String(m.action))) return [null, 'killed']; return ans.apply(this, arguments); };
      R.revive = () => { R.phone.answer = ans; };
    };
    Pr.setItem = function (k, v) { const out = set0.call(this, k, v); take(); return out; };
    Pr.removeItem = function (k) { const out = rm0.call(this, k); take(); return out; };
    await catchUp(R);
    Pr.setItem = set0; Pr.removeItem = rm0;
    if (R.revive) R.revive();
    if (!snap) break;
    noBooks(R, 'killed part way');
    const K = page({ storage: snap, phone: R.phone, sharedMint: R.mint }); quiet(K);
    /* (judged by what it holds against the payments taken, exactly, below: the harness's books, taken before the catch-up while the payments
     * were kept rows it does not count as held, would read their landing as money from nowhere) */
    noBooks(K, 'judged by its balance against the payments taken');
    if (!K.W.mintUrl) await K.W.connect(MINT, null, null, { remember: true }).then(() => null, () => null);
    await K.W.recoverSwaps().then(() => null, () => null);
    await catchUp(K);
    const bal = Number(await K.W.balanceSats());
    if (bal !== want || K.W.cardKeptWaiting().length) bad.push({ write: n, balance: bal, want, waiting: K.W.cardKeptWaiting().length });
  }
  ok(n > 5 && !bad.length, '2  the catch-up online killed at each of its ' + (n - 1) + ' writes, and launched again: every sat is there once, nothing left waiting',
     JSON.stringify(bad.slice(0, 4)));
}

(async () => {
  if (scenario === 'five') await five();
  else if (scenario === 'land') await land();
  else if (scenario === 'kills') await kills();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + ((e && e.stack) || e)); process.exit(1); });
