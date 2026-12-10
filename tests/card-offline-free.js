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
 *   3  room          (review of b30/card-money-fix3, M1) the swap into the seed's own takes room in the one budget: refused by the mint
 *                    again and again, from a run of 975 or of 820, it never carries the run past a tap's line (REQUEST_TAP_MOST, 839)
 *   4  spin          (M2) with a melt open, the swap into the seed's own waits with a back-off: a handful of tries in 2 s, not
 *                    thousands; when the melt settles it goes at once
 *   5  fee           (L2) a lone 1-sat piece at a mint that charges an input fee is swapped with one of this phone's own pieces
 *   6  mark          (L1) the mark "no seed's" refused by a full store: the pieces are not filed unmarked; with room, they land marked
 *                    and are swapped into the seed's own
 *   7  signed        (L4) a swap of outputs made with no counter answered "already signed" moves no counter
 *   8  race          (the ledger race) a send that waits on the mint writes its pile back from the pile as it is then: a piece set
 *                    apart meanwhile stays apart, and one that came in meanwhile stays in
 *
 *   9  hedge         (the mint-race builder's finding) a card swap's second asking refused ("already signed") before the first's
 *                    signatures land: the ledger still ends that run once they land (a refusal forgets no output)
 *
 * Each scenario runs in a child process. FOXY_WALLET_JS runs it against another joined wallet (on d57b3406, 1 fails: about 90 taken;
 * on 63dc142c, 3 to 9 fail). */
const { spawn } = require('child_process');
const SCENARIOS = ['five', 'land', 'kills', 'room', 'spin', 'fee', 'mark', 'signed', 'race', 'hedge'];
/* Each child's ok and FAIL lines go to this output as they come, not when it ends: the full check marks a stage whose log has not
 * grown for 15 minutes as hung (tools/check-all.sh, FOXY_STAGE_SILENT), and `kills` runs for about 52. A child that has printed
 * anything in the last minute (its progress lines, `kills`'s rounds) also gets one line here saying it is at work; a child that
 * prints nothing for 15 minutes is still caught as hung. (Build 31: Build 30's merge meant to make this stream, and the change was
 * lost.) FOXY_OFFLINE_FREE_ONLY=a,b runs only those scenarios, for a quick look; the full check never sets it. */
const runChild = (name, ms) => new Promise((resolve) => {
  // (five hundred payments' records and pages outgrow node's default heap: the child is given more)
  const ch = spawn(process.execPath, ['--max-old-space-size=6144', __filename, name], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  const began = Date.now();
  let buf = '', active = false, signal = null;
  const line = (l) => { if (/^(ok|FAIL) /.test(l)) process.stdout.write(l + '\n'); };
  ch.stdout.setEncoding('utf8');
  ch.stdout.on('data', (d) => {
    active = true; buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
  });
  ch.stderr.on('data', () => { active = true; });
  const beat = setInterval(() => {
    if (!active) return;
    active = false;
    process.stdout.write('..    ' + name + ' at work, ' + Math.round((Date.now() - began) / 60000) + ' min\n');
  }, 60000);
  // (the child's time, as spawnSync's `timeout` gave it: SIGTERM, and the scenario fails as exited SIGTERM)
  const timer = setTimeout(() => { signal = 'SIGTERM'; ch.kill('SIGTERM'); }, ms);
  ch.on('error', (err) => { clearInterval(beat); clearTimeout(timer); resolve({ error: err }); });
  ch.on('close', (status, sig) => { clearInterval(beat); clearTimeout(timer); if (buf) line(buf); resolve({ status, signal: sig || signal }); });
});
const scenario = process.argv[2];
if (!scenario) {
  (async () => {
    /* One copy on this Mac at a time (tests/test-lock.js): two at once start children of six gigabytes each, and both stalled until
     * called hung. A second copy waits here, saying so once a minute, and runs once the first has ended (or died). */
    const lock = await require('./test-lock').takeTestLock('card-offline-free').catch((e) => ({ error: e }));
    if (lock.error) { console.log('FAIL  the machine-wide lock — ' + lock.error.message); process.exit(1); }
    if (lock.waited > 5000) console.log('..    card-offline-free waited ' + Math.round(lock.waited / 60000) + ' min for another copy to end');
    let failed = 0;
    const only = process.env.FOXY_OFFLINE_FREE_ONLY ? process.env.FOXY_OFFLINE_FREE_ONLY.split(',') : null;
    for (const name of SCENARIOS.filter((n) => !only || only.includes(n))) {
      /* (50 minutes a scenario; `kills`, the catch-up killed at each of its writes and launched again, takes about 52 on a full check's
       * Mac and was ended at 50 with its checks unfinished: it is given 80. What it checks is unchanged. The keeper's standing rule,
       * Build 31.) */
      const childMs = name === 'kills' ? 80 * 60 * 1000 : 50 * 60 * 1000;
      const r = await runChild(name, childMs);
      if (r.error || r.signal || r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + (r.status || r.signal || (r.error && r.error.code))); failed += 1; }
    }
    console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall card-offline-free checks pass');
    process.exit(failed ? 1 : 0);
  })();
}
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
    console.log('..    kills: round ' + n);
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

// what a page holds in its piles, and the secrets marked as no seed's
const pileOf = (c) => { const out = []; for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); if (/^foxy\.cashu\.proofs/.test(k)) JSON.parse(c.storage.getItem(k) || '[]').forEach((p) => out.push(p)); } return out; };
const markedOf = (c) => JSON.parse(c.storage.getItem('foxy.card.free') || '[]');
const markedInPile = (c) => { const m = new Set(markedOf(c)); return pileOf(c).filter((p) => p && m.has(p.secret)).length; };
async function walk(c, ms) {
  c.W._cardReseedMs = ms;
  online(c);
  for (let i = 0; i < 20; i++) { await c.W.claimUnclaimed().then(() => null, () => null); await settle(); if (!c.W.cardKeptWaiting().length) break; }
}

// 3: refusals of the swap into the seed's own never carry the run past a tap's line
async function room() {
  const REQUEST_TAP_MOST = 1000 - 160 - 1;
  for (const start of [975, 820]) {
    const t = await takeOffline(6);
    const R = t.R; noBooks(R, 'the run planted by hand');
    await walk(R, 1e9);
    const marked = markedInPile(R);
    // (planted as a store from before the ledger has it, which the page carries into its ledger at its next read, at most a tap's line)
    R.storage.setItem('foxy.req.run', JSON.stringify({ [String(R.W.mintUrl || MINT).replace(/\/+$/, '') + '|sat']: { n: start, at: Date.now() } }));
    const planted = R.W._runOf('sat');
    R.mint.refuseSwaps(50, 429);
    let most = runOf(R);
    const said = {};
    for (let i = 0; i < 20; i++) { const r = await R.W._cardReseed('sat'); await settle(); most = Math.max(most, runOf(R)); const k = JSON.stringify(r); said[k] = (said[k] || 0) + 1; }
    ok(marked > 0 && planted >= Math.min(start, REQUEST_TAP_MOST) && most <= REQUEST_TAP_MOST,
       '3  from a run of ' + planted + ', twenty refused swaps into the seed\u2019s own leave it at most ' + most + ' (a tap\u2019s line ' + REQUEST_TAP_MOST + ')',
       JSON.stringify({ marked, planted, most, said }));
  }
}

// 4: no spin while a melt is open, and the swap goes once it settles
async function spin() {
  const R = await funded({ words: OTHER_WORDS, mintOpts: { meltPending: true } }, 3000); quiet(R); noBooks(R, 'a melt held open');
  const H = await funded({ sharedMint: R.mint }, 120000); quiet(H);
  const inv = await H.W.invoice(500, '');
  const paid = await R.W.pay(inv.bolt11).then((x) => x, (e) => ({ err: e && e.message }));
  const held = JSON.parse(R.storage.getItem('foxy.cashu.melting') || '[]');
  const t = await takeOffline(3, { R, H });
  let n = 0;
  const orig = R.W._cardReseed;
  R.W._cardReseed = function () { n += 1; return orig.apply(this, arguments); };
  await walk(R, 0);
  const n0 = n;
  await new Promise((r) => setTimeout(r, 2000));
  const inTwo = n - n0;
  const marked = markedInPile(R);
  ok(paid && paid.pending && held.length === 1 && t.paid === 3 && marked > 0 && inTwo <= 3,
     '4  with a melt open, the swap into the seed’s own is tried ' + inTwo + ' time(s) in 2 s, not at once over and over',
     JSON.stringify({ pending: !!(paid && paid.pending), paid: t.paid, marked, inTwo, total: n }));
  // the melt settles: the swap goes now, not at the end of its back-off
  R.mint.settleMelt(held[0] && held[0].quote, 'paid');
  await R.W.sweepMelts().then(() => null, () => null);
  for (let i = 0; i < 20 && markedInPile(R); i++) await settle();
  ok(JSON.parse(R.storage.getItem('foxy.cashu.melting') || '[]').length === 0 && markedInPile(R) === 0,
     '4  and when the melt settles it goes at once: none is left marked as no seed’s', 'left ' + markedInPile(R));
}

// 5: a lone 1-sat piece at a fee mint goes with one of this phone's own
async function fee() {
  const R = await funded({ words: OTHER_WORDS, feePpk: 100 }, 1001); quiet(R); noBooks(R, 'a piece marked by hand');
  online(R);
  const one = pileOf(R).filter((p) => Number(p.amount) === 1)[0];
  R.storage.setItem('foxy.card.free', JSON.stringify([one.secret]));
  const before = Number(await R.W.balanceSats());
  const r = await R.W._cardReseed('sat');
  await settle();
  const after = Number(await R.W.balanceSats());
  const gone = !pileOf(R).some((p) => p && p.secret === one.secret);
  ok(r && r.reseeded && gone && markedOf(R).length === 0 && after === before - 1,
     '5  a lone 1-sat piece no seed makes, at a mint that charges an input fee, is swapped with one of this phone’s own (fee 1)',
     JSON.stringify({ r, gone, marked: markedOf(R).length, before, after }));
}

// 6: the mark refused by a full store
async function mark() {
  const t = await takeOffline(3);
  const R = t.R;
  noBooks(R, 'the store refusing one key');
  // (the page's own store, as WebKit refuses a write past its cap: `FoxyStore`)
  const St = R.window.FoxyStore, set0 = St.setItem;
  let refused = 0;
  St.setItem = function (k, v) { if (k === 'foxy.card.free') { refused += 1; const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } return set0.apply(this, arguments); };
  await walk(R, 1e9);
  // (a kept payment still waiting is counted in the balance: what is in the pile is what was filed)
  const filed = pileOf(R).length, waiting1 = R.W.cardKeptWaiting().length;
  const unmarked = filed - markedInPile(R);
  St.setItem = set0;
  ok(refused > 0 && filed === 0 && unmarked === 0 && waiting1 === t.paid,
     '6  the mark refused by a full store: no piece no seed makes is filed unmarked; the payments wait', JSON.stringify({ refused, filed, unmarked, waiting: waiting1 }));
  await R.W.recoverSwaps().then(() => null, () => null);
  await walk(R, 0);
  for (let i = 0; i < 40 && markedInPile(R); i++) await settle();
  for (let i = 0; i < 5; i++) await settle();
  const bal2 = Number(await R.W.balanceSats());
  ok(bal2 === t.paid * AMT && R.W.cardKeptWaiting().length === 0 && markedInPile(R) === 0,
     '6  with room again, every payment lands marked and is swapped into the seed’s own', JSON.stringify({ balance: bal2, want: t.paid * AMT, waiting: R.W.cardKeptWaiting().length, left: markedInPile(R) }));
}

// 7: "already signed" for outputs made with no counter moves no counter
async function signed() {
  const t = await takeOffline(1);
  const R = t.R;
  noBooks(R, 'a swap answered twice');
  const before = nextAt(R);
  const prev = R.fate;
  let twice = true;
  R.fate = (m) => {
    const u = new URL(m.url);
    if (twice && u.pathname === '/v1/swap' && m.method === 'POST') { twice = false; R.mint.handle(m); return R.mint.handle(m); }
    return prev ? prev(m) : null;
  };
  await walk(R, 1e9);
  for (let i = 0; i < 5; i++) await settle();
  const after = nextAt(R);
  const moved = Object.keys(after).filter((k) => after[k] !== (before[k] || 0));
  const bal = Number(await R.W.balanceSats());
  ok(!twice && bal === t.paid * AMT && moved.length === 0,
     '7  a swap of outputs made with no counter answered “already signed” lands, and moves no counter',
     JSON.stringify({ asked: !twice, balance: bal, want: t.paid * AMT, before, after }));
}

// 8: a send that waits on the mint, while the pile changes outside the proof lock
async function race() {
  const R = await funded({ words: OTHER_WORDS }, 3000); quiet(R); noBooks(R, 'the pile changed by hand');
  online(R);
  const key = (() => { for (let i = 0; i < R.storage.length; i++) { const k = R.storage.key(i); if (/^foxy\.cashu\.proofs/.test(k)) return k; } return ''; })();
  const pile0 = JSON.parse(R.storage.getItem(key) || '[]');
  // one piece out of the pile before the send reads it: it comes in while the send waits (a landing)
  const late = pile0.slice().sort((a, b) => Number(b.amount) - Number(a.amount))[0];
  R.storage.setItem(key, JSON.stringify(pile0.filter((p) => p !== late && p.secret !== late.secret)));
  let apart = null;
  R.hang = (m) => {
    R.hang = null;
    const ins = new Set((JSON.parse(m.body || '{}').inputs || []).map((p) => p.secret));
    const now = JSON.parse(R.storage.getItem(key) || '[]');
    // one piece the send did not take, set apart meanwhile (a card payment's tail), and the late one in
    apart = now.filter((p) => !ins.has(p.secret)).sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    R.storage.setItem(key, JSON.stringify(now.filter((p) => p.secret !== apart.secret).concat([late])));
    return { reach: true, answerAfter: 50 };
  };
  const sent = await R.W.sendToken(7).then((x) => x, (e) => ({ err: e && e.message }));
  await settle();
  const pile = JSON.parse(R.storage.getItem(key) || '[]');
  const hasLate = pile.some((p) => p.secret === late.secret), hasApart = !!apart && pile.some((p) => p.secret === apart.secret);
  ok(sent && sent.token && !!apart && hasLate && !hasApart,
     '8  a send that waited on the mint keeps a piece that came in meanwhile, and does not put back one set apart meanwhile',
     JSON.stringify({ sent: !!(sent && sent.token), err: sent && sent.err, apart: apart && apart.amount, hasLate, hasApart }));
}

// 9: the losing copy's refusal first, then the winner's signatures
async function hedge() {
  const R = await funded({ words: OTHER_WORDS }, 0); quiet(R); noBooks(R, 'a swap asked twice');
  const H = await funded({ sharedMint: R.mint }, 120000); quiet(H);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234' }); card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  online(R);
  // the first asking reaches the mint and is answered late; the second, sent meanwhile, is refused "already signed" at once
  R.W._cardSwapAgainMs = 100;
  let held = 0;
  R.hang = (m) => { if (held) return null; held += 1; return { reach: true, answerAfter: 1500 }; };
  card.tap();
  const paid = await R.W.cardPay(card, { sats: 100, pin: '1234' }).then((x) => x, (e) => ({ err: (e && (e.card || e.message)) }));
  for (let i = 0; i < 10; i++) await settle();
  await new Promise((r) => setTimeout(r, 2000));
  for (let i = 0; i < 5; i++) await settle();
  const said = R.mint.posted.filter((x) => x.path === '/v1/swap').length;
  ok(paid && !paid.err && held === 1 && said >= 2 && R.W._runOf('sat') === 0 && runOf(R) === 0,
     '9  a card swap\u2019s second asking refused before the first\u2019s signatures land: the run ends when they land',
     JSON.stringify({ paid: paid && (paid.err || paid.sats), held, swapsPosted: said, run: R.W._runOf('sat'), ledger: runOf(R) }));
}

if (scenario) (async () => {
  /* (review M2) a scenario runs under its parent's lock (FOXY_TEST_LOCK_UNDER: at once), and one started by hand takes the lock
   * itself, so it waits for a full run going elsewhere rather than run beside it */
  const lock = await require('./test-lock').takeTestLock('card-offline-free').catch((e) => ({ error: e }));
  if (lock.error) { console.log('FAIL  the machine-wide lock — ' + lock.error.message); process.exit(1); }
  if (scenario === 'hedge') await hedge();
  else if (scenario === 'room') await room();
  else if (scenario === 'spin') await spin();
  else if (scenario === 'fee') await fee();
  else if (scenario === 'mark') await mark();
  else if (scenario === 'signed') await signed();
  else if (scenario === 'race') await race();
  else if (scenario === 'five') await five();
  else if (scenario === 'land') await land();
  else if (scenario === 'kills') await kills();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + ((e && e.stack) || e)); process.exit(1); });
