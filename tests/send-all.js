'use strict';
/* send-all.js — SEND ALL's engine (build/wallet/08s-send-all.js): plans, legs, the run's record, and what a kill leaves.
 *
 *     node tests/send-all.js
 *
 * The wallet is the real one; the mints and the address are stand-ins put on FoxyWallet's own doors (lookupLnurl,
 * quoteFeeAt, pay, connect, transferQuote, moveRun, cashuIdPay, sendToken, onchainQuote, onchainNeed, onchainPay), each
 * of which moves the stored piles as a mint's answer would. What is checked is SEND ALL's own rules:
 *   1. a Lightning address: every ticked pile ends at what cannot be sent, the fee change sent on in further rounds, and
 *      nothing taken past what was ticked (money arriving meanwhile stays; an unticked pile is not touched);
 *   2. an address's maximum and an exchange's cap split the payments;
 *   3. dollars pay a sat address at the mint's price, and the fee charged is the one said;
 *   4. a mint refusing mid-run: its pile stays, said with why, the others go on;
 *   5. a kill at every leg boundary: the leg in flight is never sent again, the run says it stopped, a new run spends only
 *      what is still in the piles;
 *   6. a leg the mint says is pending stops that pile only;
 *   7. Ecash ID: each balance as it is, no fee where the mint charges none, exactly zero;
 *   8. on chain: gathered at one mint, then one payment; refused under the mint's minimum; the address paid before said;
 *   9. an invoice: larger than all of it refused; smaller paid, with what stays said;
 *  10. the journal: a `sall` entry going, written before the leg's money left, and one with how it ended;
 *  11. a finished run's record let go (`sendAllForget`), never a running one; an on-chain address paid before (`sendAllPaidBefore`),
 *      read from the full address as `onchainPay` writes its note (review M4);
 *  12. the review's lows: an exact invoice's leftover said as the fee reserve (L1), dollars at the gathering mint (L2), a mint's
 *      piece fee shown for "each as it is" (L4), on chain with no fee offered stops before any move, and an address with an
 *      amount refused (L5);
 *  13. audit 2026-12-11 M7: a run under way holds Replace Seed (`settlingHolds`) and the removal of each mint it sends from or
 *      gathers at (`mintRemoveHolds`), between its legs too, and lets them go when it ends;
 *  14. the keeper's two-phone test (2026-12-11): an invoice gathered at one mint never crosses again for a move's fee change
 *      (it stays, said 'move-change'); the invoice's quote at the gathering mint is asked as the run begins, beside the move,
 *      and paid with; a move is warmed (`warm`); every row the run makes is its own (`sendAllOwns`: a move's melt and its
 *      landing, a leg's payment), and no other; and a mint's piece fee is each piece's own keyset's, never the largest of
 *      any keyset it has (an Ecash ID showed a fee at a mint that charges none).
 *
 * The parts of 08s-send-all.js it runs, through those doors: saSources, saFree, saLocked, saPerUnit, saPlan and its saGather, saLnLimits (stood in
 * as `lnurlLimits`), saLnGuess, saLnLeg and its tryOnce, saEcashAmount, saMoveLeg, saTarget, saPaidBefore, saSum, saRun and its saEach, saSeq, saRound, saAsk, saSettle, saSaid, saKept, saFresh, saStage and saNextOne, saVisit,
 * saSave, saSaveSoft, saStored, saLoad, saJournal, saRecover, saCostSaid, saTotals, saRunning, saPiecesFee, saAddrOf, reasonOf, saNow,
 * and its constants SA_KEY, SA_QUOTE_KEEP_MS, SA_ROUNDS_MOST; and the journal's J_NOW, which writes a `sall` at once. */
const { load, proof } = require('./harness');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const A = 'https://a.test', B = 'https://b.test', C = 'https://c.test';
const key = (m, u) => 'foxy.cashu.proofs.' + m + (u && u !== 'sat' ? '@' + u : '');
const USD = 100000;   // dollars a bitcoin: 1,000 sats a dollar, 10 sats a cent

function page(piles, o) {
  /* Each mint's keysets on file, as a phone that holds money there has them (`mintCacheFor`): with none, SEND ALL asks the
   * paying mint its quote again rather than price its pieces as free (`saFeeWallet`, outside audit #2 NEW-H6). */
  const cache = {};
  [A, B, C].forEach((m) => { cache[m] = { info: { nuts: {} }, keys: { keysets: [{ id: '00ad268c4d1f5826', unit: 'sat', active: true, input_fee_ppk: 0 }] } }; });
  const storage = Object.assign({ 'foxy.cashu.mints': JSON.stringify([A, B, C]), 'foxy.cashu.mint.cache': JSON.stringify(cache) }, (o && o.storage) || {});
  for (const [k, amt] of Object.entries(piles || {})) {
    const [m, u] = k.split(' ');
    storage[key(m, u)] = JSON.stringify(amt > 0 ? [proof(amt)] : []);
  }
  const R = load({ storage });
  const W = R.W;
  const pileOf = (m, u) => (JSON.parse(R.storage.getItem(key(m, u)) || '[]') || []).reduce((n, p) => n + Number(p.amount || 0), 0);
  const setPile = (m, u, amt) => R.storage.setItem(key(m, u), JSON.stringify(amt > 0 ? [proof(amt)] : []));
  const calls = { pay: [], look: [], quote: [], connect: [], cid: [], token: [], move: [], chain: [] };
  const lim = Object.assign({ min: 1, max: 0 }, (o && o.limits) || {});
  let qn = 0;
  // the address: an invoice for what is asked, inside its limits
  W.lookupLnurl = (addr, sats) => {
    calls.look.push(sats);
    if (sats < lim.min || (lim.max && sats > lim.max)) return Promise.reject(new Error('outside the address limits: ' + sats));
    return Promise.resolve({ pr: 'lnbcfake' + sats + 'x' + (++qn), addr, sats, at: Date.now() });
  };
  W.lnurlLimits = () => Promise.resolve({ min: lim.min, max: lim.max });
  W.amountOf = (pr) => { const m = /^lnbcfake(\d+)x/.exec(String(pr)); return m ? Number(m[1]) : 0; };
  // a mint's quote: the invoice's sats in the pile's unit, a reserve of 1% (2 at least), against the pile
  const spc = (u) => (u === 'usd' ? 1e6 / USD : 1);
  W.quoteFeeAt = (m, pr, u) => {
    const sats = W.amountOf(pr);
    const amount = u === 'usd' ? Math.ceil(sats / spc(u)) : sats;
    const reserve = Math.max(2, Math.ceil(amount / 100));
    const need = amount + reserve, have = pileOf(m, u);
    calls.quote.push({ m, u, sats, need });
    if (o && o.quoteRefuse && o.quoteRefuse(m, u)) return Promise.reject(new Error(m + ' did not answer'));
    return Promise.resolve({ mint: m, unit: u, amount, feeReserve: reserve, need, have, ok: need <= have,
      quote: { unit: u, amount, feeReserve: reserve, quote: { quote: 'mq' + (++qn) }, bolt11: pr, mint: m } });
  };
  W.mintRate = () => ({ usdPerBtc: USD });
  W.connect = (m) => { calls.connect.push(m); return Promise.resolve(); };
  // a melt: the invoice and a fee of 1 leave the pile; the rest of the reserve comes back (NUT-08)
  W.pay = (pr, stage, opts) => {
    const q = opts.quote;
    calls.pay.push({ m: q.mint, u: q.unit, amount: q.amount, sats: W.amountOf(pr) });
    if (o && o.payHook) { const h = o.payHook(calls.pay.length, q, { pileOf, setPile }); if (h) return h; }
    const have = pileOf(q.mint, q.unit);
    if (have < q.amount + q.feeReserve) return Promise.reject(Object.assign(new Error('not enough'), { unsent: true }));
    setPile(q.mint, q.unit, have - q.amount - 1);
    return Promise.resolve({ hash: 'h' + calls.pay.length, unit: q.unit, amount: q.amount, fee: 1, feeSats: q.unit === 'sat' ? 1 : 0 });
  };
  return { R, W, pileOf, setPile, calls };
}
const fresh = (W) => W.sendAllState();

async function run() {
  // ---- 1. a Lightning address ----------------------------------------------------------------------------------------
  console.log('1. a Lightning address, two mints ticked, one not');
  {
    const P = page({ [A + ' sat']: 5000, [B + ' sat']: 1200, [C + ' sat']: 777 });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(!plan.refuse && plan.legs.length === 2 && plan.legs.every((l) => l.op === 'ln'), 'the plan: one leg quoted for each pile', JSON.stringify(plan.legs.map((l) => [l.m, l.get, l.amt])));
    ok(plan.legs.every((l) => l.amt <= (l.m === A ? 5000 : 1200)), 'each leg costs no more than its pile', '');
    ok(plan.sum.sat.out === plan.legs[0].amt + plan.legs[1].amt && plan.get.sat === plan.legs[0].get + plan.legs[1].get, 'the sums are the legs', JSON.stringify(plan.sum));
    const payBefore = P.calls.pay.length;
    const r = await P.W.sendAllRun(plan);
    ok(payBefore === 0, 'the plan paid nothing', String(payBefore));
    ok(r.state === 'done', 'the run ends done', r.state);
    ok(P.pileOf(A, 'sat') <= 3 && P.pileOf(B, 'sat') <= 3, 'both piles end at what cannot be sent (fee change sent on)', P.pileOf(A) + ' / ' + P.pileOf(B));
    ok(P.calls.pay.length > 2, 'the fee change went in further rounds', String(P.calls.pay.length));
    ok(P.pileOf(C, 'sat') === 777, 'the pile not ticked is not touched', String(P.pileOf(C)));
    const went = 5000 + 1200 - P.pileOf(A) - P.pileOf(B);
    ok(r.sent.sat === went, 'what the run says went is what left the piles', r.sent.sat + ' / ' + went);
    ok(r.got.sat + r.fees.sat === went, 'what arrived and the fees add up to it', JSON.stringify({ got: r.got, fees: r.fees }));
    ok(r.fees.sat === P.calls.pay.length, 'the fees are those charged (1 a payment here), not the reserve quoted', r.fees.sat + ' / ' + P.calls.pay.length);
    ok(r.left.every((l) => l.amt <= 3 && /fees|below-min/.test(l.why)), 'what stays is said, with why', JSON.stringify(r.left));
    const j = P.W.journalRead({ kinds: ['sall'] });
    const gos = j.filter((e) => e.st === 'go').length, ends = j.filter((e) => e.st === 'paid').length;
    ok(gos === P.calls.pay.length && ends === gos, 'the journal: each leg said going, and said paid', gos + ' / ' + ends + ' / ' + P.calls.pay.length);
    ok(j.every((e) => !/lnbc/.test(JSON.stringify(e))), 'and no invoice in the journal', '');
  }
  {
    console.log('   money that arrives during the run stays');
    let added = false;
    const P = page({ [A + ' sat']: 2000 }, { payHook: (n, q, t) => { if (!added) { added = true; t.setPile(A, 'sat', t.pileOf(A, 'sat') + 4096); } return null; } });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }]);
    const r = await P.W.sendAllRun(plan);
    ok(r.sent.sat <= 2000, 'no more than was ticked leaves', JSON.stringify(r.sent));
    ok(P.pileOf(A, 'sat') >= 4096, 'the 4,096 that arrived meanwhile are still there', String(P.pileOf(A, 'sat')));
  }

  // ---- 2. splits -----------------------------------------------------------------------------------------------------
  console.log('\n2. an address that takes at most 1,000 sats, and an exchange capped at 700');
  {
    const P = page({ [A + ' sat']: 3500 }, { limits: { min: 10, max: 1000 } });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'big@pay.test' }, [{ m: A, u: 'sat' }]);
    const r = await P.W.sendAllRun(plan);
    ok(P.calls.pay.every((c) => c.sats <= 1000), 'no payment over the address’s maximum', JSON.stringify(P.calls.pay.map((c) => c.sats)));
    ok(P.calls.pay.length >= 4 && P.pileOf(A, 'sat') < 15, 'split into as many as it takes, down to under its minimum and fees', P.calls.pay.length + ' payments, ' + P.pileOf(A) + ' left');
    ok(r.left.length === 1 && r.left[0].why === 'below-min', 'what stays is said: below what that address takes', JSON.stringify(r.left));
  }
  {
    const P = page({ [A + ' sat']: 2500 });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'me@strike.test', cap: 700, ex: 'strike' }, [{ m: A, u: 'sat' }]);
    await P.W.sendAllRun(plan);
    ok(P.calls.pay.length >= 4 && P.calls.pay.every((c) => c.sats <= 700), 'an exchange’s cap: every payment at most 700', JSON.stringify(P.calls.pay.map((c) => c.sats)));
  }

  // ---- 3. dollars ----------------------------------------------------------------------------------------------------
  console.log('\n3. dollars to a sat address');
  {
    const P = page({ [A + ' usd']: 2000, [A + ' sat']: 300 });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'usd' }, { m: A, u: 'sat' }], { usdPerBtc: USD });
    const usd = plan.legs.filter((l) => l.u === 'usd')[0];
    ok(!!usd && usd.get > 0 && usd.amt <= 2000 && Math.abs(usd.get - usd.pay * 10) < 10, '$20.00 asks the address for sats at the mint’s price', JSON.stringify(usd && { get: usd.get, pay: usd.pay, amt: usd.amt }));
    ok(plan.sum.usd && plan.sum.sat && plan.get.sat === plan.legs.reduce((n, l) => n + l.get, 0), 'the sums are kept by unit; what arrives is sats', JSON.stringify({ sum: plan.sum, get: plan.get }));
    const r = await P.W.sendAllRun(plan);
    ok(P.pileOf(A, 'usd') <= 3 && P.pileOf(A, 'sat') <= 3, 'both piles emptied', P.pileOf(A, 'usd') + ' / ' + P.pileOf(A, 'sat'));
    ok(r.fees.usd === P.calls.pay.filter((c) => c.u === 'usd').length, 'the dollar fee is the one charged, in cents', JSON.stringify(r.fees));
  }

  // ---- 4. a mint refusing ----------------------------------------------------------------------------------------------
  console.log('\n4. a mint that refuses mid-run');
  {
    const P = page({ [A + ' sat']: 3000, [B + ' sat']: 2000, [C + ' sat']: 1000 }, {
      payHook: (n, q) => (q.mint === B ? Promise.reject(Object.assign(new Error('B said no'), { unsent: true })) : null) });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }, { m: C, u: 'sat' }]);
    const r = await P.W.sendAllRun(plan);
    ok(P.pileOf(B, 'sat') === 2000, 'B’s pile is whole', String(P.pileOf(B)));
    ok(P.pileOf(A, 'sat') <= 3 && P.pileOf(C, 'sat') <= 3, 'A and C were emptied after it', P.pileOf(A) + ' / ' + P.pileOf(C));
    const b = r.left.filter((l) => l.m === B)[0];
    ok(!!b && b.amt === 2000 && b.why === 'mint', 'B is said as staying, the mint said no', JSON.stringify(b));
    ok(r.legs.filter((l) => l.m === B).length === 1 && r.legs.filter((l) => l.m === B)[0].st === 'failed', 'one leg at B, failed, not tried again', JSON.stringify(r.legs.filter((l) => l.m === B)));
  }
  {
    const P = page({ [A + ' sat']: 3000, [B + ' sat']: 2000 }, { quoteRefuse: (m) => m === A });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(plan.legs.length === 1 && plan.left.some((l) => l.m === A && l.why === 'mint'), 'a mint that does not quote is said in the plan, the rest go', JSON.stringify(plan.left));
  }

  // ---- 5. a kill at every leg boundary ---------------------------------------------------------------------------------
  console.log('\n5. a kill at every leg boundary');
  for (const at of [1, 2, 3, 4]) {
    for (const paid of [false, true]) {
      // the page is killed while leg `at` is with the mint: before it paid (pieces out, no answer) or after (paid, answer lost)
      let hung = false;
      const P = page({ [A + ' sat']: 3000, [B + ' sat']: 1500 }, {
        payHook: (n, q, t) => {
          if (n !== at) return null;
          hung = true;
          const have = t.pileOf(q.mint, q.unit);
          t.setPile(q.mint, q.unit, have - q.amount - q.feeReserve);   // the pieces are out of the pile either way
          if (paid) P.paidAtMint = (P.paidAtMint || 0) + q.amount;
          return new Promise(() => {});
        } });
      const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
      P.W.sendAllRun(plan);
      for (let i = 0; i < 50 && !hung; i++) await new Promise((r) => setTimeout(r, 5));
      if (!hung) { ok(at > 3, 'leg ' + at + ' reached', 'the run ended first'); continue; }
      // a new launch: the same store
      const storage = {};
      for (let i = 0; i < P.R.storage.length; i++) { const k = P.R.storage.key(i); storage[k] = P.R.storage.getItem(k); }
      const Q = page({}, { storage });
      const s = Q.W.sendAllState();
      const unknown = s && s.legs.filter((l) => l.st === 'unknown');
      ok(!!s && s.state === 'stopped' && unknown.length === 1 && unknown[0].n === at,
         'killed in leg ' + at + (paid ? ' (paid)' : ' (not answered)') + ': the run says it stopped, that leg unknown', JSON.stringify(s && { st: s.state, legs: s.legs.map((l) => l.st) }));
      ok(s.legs.filter((l) => l.st === 'going').length === 0, 'no leg is left going', '');
      // a new run sends only what the piles still hold: the leg in flight is not paid again
      const before = Q.pileOf(A, 'sat') + Q.pileOf(B, 'sat');
      const plan2 = await Q.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
      const r2 = await Q.W.sendAllRun(plan2);
      ok((r2.sent.sat || 0) <= before && Q.calls.pay.every((c) => c.amount <= before), 'and the next run spends only what is still in the piles', (r2.sent.sat || 0) + ' of ' + before);
    }
  }

  // ---- 6. pending -------------------------------------------------------------------------------------------------------
  console.log('\n6. a payment the mint says is pending');
  {
    const P = page({ [A + ' sat']: 3000, [B + ' sat']: 2000 }, {
      payHook: (n, q, t) => {
        if (q.mint !== A) return null;
        t.setPile(A, 'sat', t.pileOf(A, 'sat') - q.amount - q.feeReserve);
        return Promise.resolve({ hash: 'hp', unit: 'sat', amount: q.amount, fee: 0, feeSats: 0, pending: true });
      } });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    const r = await P.W.sendAllRun(plan);
    ok(P.calls.pay.filter((c) => c.m === A).length === 1, 'A: one payment, pending, and no more at A', String(P.calls.pay.filter((c) => c.m === A).length));
    ok(P.pileOf(B, 'sat') <= 3, 'B goes on', String(P.pileOf(B)));
    ok(r.legs.some((l) => l.m === A && l.st === 'pending'), 'the leg is said pending', JSON.stringify(r.legs.map((l) => l.st)));
  }

  // ---- 7. Ecash ID ------------------------------------------------------------------------------------------------------
  console.log('\n7. Ecash ID: each balance as it is');
  {
    const mintCache = {};
    for (const m of [A, B]) mintCache[m] = { info: { nuts: { 11: { supported: true } } }, keys: { keysets: [{ id: '00', unit: 'sat' }] } };
    mintCache[C] = { info: { nuts: {} }, keys: { keysets: [{ id: '00', unit: 'sat' }] } };
    const P = page({ [A + ' sat']: 1234, [A + ' usd']: 567, [B + ' sat']: 89, [C + ' sat']: 50 }, { storage: { 'foxy.cashu.mint.cache': JSON.stringify(mintCache) } });
    P.W.sendShortfall = (amt) => ({ need: amt, have: amt, short: false, fee: 0 });
    let cur = '';
    P.W.connect = (m) => { cur = m; P.calls.connect.push(m); return Promise.resolve(); };
    P.W.cashuIdPay = (who, amt, o) => {
      const u = (o && o.unit) || 'sat';
      P.calls.cid.push({ m: cur, u, amt });
      P.setPile(cur, u, P.pileOf(cur, u) - amt);
      // real cidPay answers boolean `sent` (whether a relay took it), never the amount
      return Promise.resolve({ hash: 'c' + P.calls.cid.length, sent: true });
    };
    const picks = [{ m: A, u: 'sat' }, { m: A, u: 'usd' }, { m: B, u: 'sat' }, { m: C, u: 'sat' }];
    const plan = await P.W.sendAllPlan({ kind: 'cid', to: 'ecashid1xyz' }, picks);
    ok(plan.legs.length === 3 && plan.left.some((l) => l.m === C && l.why === 'no-locks'), 'three legs; the mint that cannot lock to an Ecash ID is said', JSON.stringify(plan.left));
    const r = await P.W.sendAllRun(plan);
    ok(P.pileOf(A, 'sat') === 0 && P.pileOf(A, 'usd') === 0 && P.pileOf(B, 'sat') === 0, 'every pile at exactly zero', [P.pileOf(A), P.pileOf(A, 'usd'), P.pileOf(B)].join(' / '));
    ok(r.fees.sat === 0 && (r.fees.usd || 0) === 0, 'no fees', JSON.stringify(r.fees));
    ok(r.got.sat === 1234 + 89 && r.got.usd === 567, 'what went to the Ecash ID is counted as sent, not fees', JSON.stringify(r.got));
    ok(P.calls.cid.some((c) => c.u === 'usd' && c.amt === 567), 'the dollars went as dollars', JSON.stringify(P.calls.cid));
    ok(P.pileOf(C, 'sat') === 50 && r.left.some((l) => l.m === C), 'C stays, said', JSON.stringify(r.left));
    // money arriving mid-run during a cid leg: saCostSaid counts the leg's own amount, not boolean `sent` (1)
    const P2 = page({ [A + ' sat']: 500 }, { storage: { 'foxy.cashu.mint.cache': JSON.stringify(mintCache) } });
    P2.W.sendShortfall = (amt) => ({ need: amt, have: amt, short: false, fee: 0 });
    P2.W.connect = () => Promise.resolve();
    P2.W.cashuIdPay = (who, amt) => {
      P2.setPile(A, 'sat', P2.pileOf(A, 'sat') - amt + 500);
      return Promise.resolve({ hash: 'cmid', sent: true });
    };
    const plan2 = await P2.W.sendAllPlan({ kind: 'cid', to: 'ecashid1xyz' }, [{ m: A, u: 'sat' }]);
    const r2 = await P2.W.sendAllRun(plan2);
    ok(r2.legs[0].took === 500 && r2.legs[0].get === 500 && r2.fees.sat === 0 && r2.left.length === 0,
      'mid-run arrival during Ecash ID leg counts leg.amt against the pile ceiling', JSON.stringify({ leg: r2.legs[0], fees: r2.fees, left: r2.left }));
    // when no relay took an Ecash ID leg yet (sent: false), the leg is marked cidUnsent
    const P3 = page({ [A + ' sat']: 400 }, { storage: { 'foxy.cashu.mint.cache': JSON.stringify(mintCache) } });
    P3.W.sendShortfall = (amt) => ({ need: amt, have: amt, short: false, fee: 0 });
    P3.W.connect = () => Promise.resolve();
    P3.W.cashuIdPay = (who, amt) => {
      P3.setPile(A, 'sat', P3.pileOf(A, 'sat') - amt);
      return Promise.resolve({ hash: 'cunsent', sent: false });
    };
    const plan3 = await P3.W.sendAllPlan({ kind: 'cid', to: 'ecashid1xyz' }, [{ m: A, u: 'sat' }]);
    const r3 = await P3.W.sendAllRun(plan3);
    ok(r3.legs[0].cidUnsent === true && r3.legs[0].get === 400 && r3.fees.sat === 0,
      'an Ecash ID leg no relay took yet is marked cidUnsent with full amount and zero fee', JSON.stringify({ leg: r3.legs[0], fees: r3.fees }));
  }

  // ---- 8. on chain -------------------------------------------------------------------------------------------------------
  console.log('\n8. on chain: gathered at one mint, then one payment');
  {
    const P = page({ [A + ' sat']: 40000, [B + ' sat']: 30000, [B + ' usd']: 1000 }, { storage: { 'foxy.txmeta': JSON.stringify({ old: { to: 'bc1qpaidbe…before', address: 'bc1qpaidbeforebefore' } }) } });
    P.W._onchainLimitsAt = (m) => Promise.resolve(m === A ? { send: { min: 25000, max: 0 } } : null);
    P.W.transferQuote = (from, sats, o) => {
      const u = (o && o.unit) || 'sat';
      const amountUnit = u === 'usd' ? Math.ceil(sats / 10) : sats;
      const gross = amountUnit + Math.max(2, Math.ceil(amountUnit / 100));
      const have = P.pileOf(from, u);
      if (gross > have) return Promise.reject(Object.assign(new Error('short'), { foxyNeed: gross, foxyHave: have, foxyFits: u === 'sat' ? have - Math.max(2, Math.ceil(have / 100)) - 1 : 0 }));
      return Promise.resolve({ from, to: o.to, gross, net: sats, amountUnit, unit: u === 'sat' ? undefined : u });
    };
    P.W.moveRun = (plan) => {
      const u = plan.unit || 'sat';
      P.calls.move.push({ from: plan.from, u, net: plan.net });
      P.setPile(plan.from, u, P.pileOf(plan.from, u) - plan.gross + 1);
      P.setPile(plan.to, 'sat', P.pileOf(plan.to, 'sat') + plan.net);
      return Promise.resolve({ sats: plan.net, feeSats: plan.gross - plan.net, mint: plan.to });
    };
    P.W.onchainQuote = (addr, sats) => { P.calls.chain.push(['quote', sats]); return Promise.resolve({ id: 'oq', address: addr, sats, options: [{ index: 0, fee: 500, blocks: 1 }, { index: 1, fee: 200, blocks: 6 }] }); };
    P.W.onchainNeed = (sats, fee) => ({ ok: sats + fee <= P.pileOf(A, 'sat'), need: sats + fee, have: P.pileOf(A, 'sat') });
    P.W.onchainPay = (q, idx, st, o) => {
      P.calls.chain.push(['pay', q.sats, idx, o && o.most]);
      const fee = q.options.filter((x) => x.index === idx)[0].fee;
      P.setPile(A, 'sat', P.pileOf(A, 'sat') - q.sats - fee);
      return Promise.resolve({ sats: q.sats, feeSats: fee, state: 'PENDING' });
    };
    const picks = [{ m: A, u: 'sat' }, { m: B, u: 'sat' }, { m: B, u: 'usd' }];
    const plan = await P.W.sendAllPlan({ kind: 'onchain', to: 'bc1qpaidbeforebefore' }, picks);
    ok(plan.target === A && !plan.refuse, 'gathered at the mint that pays on chain', JSON.stringify({ t: plan.target, r: plan.refuse }));
    ok(plan.paidBefore === true, 'the address paid before is said', String(plan.paidBefore));
    ok(plan.legs.filter((l) => l.op === 'move').length === 2 && plan.legs[plan.legs.length - 1].op === 'onchain', 'two moves, then the payment', JSON.stringify(plan.legs.map((l) => l.op)));
    const r = await P.W.sendAllRun(plan);
    ok(P.calls.chain.filter((c) => c[0] === 'pay').length === 1, 'one transaction', JSON.stringify(P.calls.chain));
    ok(P.calls.chain.filter((c) => c[0] === 'pay')[0][2] === 1, 'at the cheapest fee offered', JSON.stringify(P.calls.chain));
    // (outside audit #3 IOS-M3) capped at what was ticked, as the Lightning legs are: money that came after the plan is never the fee
    const paidWith = P.calls.chain.filter((c) => c[0] === 'pay')[0];
    ok(paidWith[3] > 0 && paidWith[3] >= paidWith[1] + 200, 'the payout is told the most it may take', JSON.stringify(paidWith));
    ok(P.pileOf(A, 'sat') < 1000 && P.pileOf(B, 'sat') < 400 && P.pileOf(B, 'usd') < 20, 'everything gathered went', [P.pileOf(A), P.pileOf(B), P.pileOf(B, 'usd')].join(' / '));
    ok(r.state === 'done', 'done', r.state);

    const Q = page({ [A + ' sat']: 10000, [B + ' sat']: 5000 });
    Q.W._onchainLimitsAt = P.W._onchainLimitsAt; Q.W.transferQuote = P.W.transferQuote;
    const small = await Q.W.sendAllPlan({ kind: 'onchain', to: 'bc1qnew' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(small.refuse === 'below-onchain-min', 'under the mint’s on-chain minimum: refused before anything moves', small.refuse);
    ok(Q.calls.move.length === 0 && Q.pileOf(B, 'sat') === 5000, 'nothing moved', '');
    ok(small.left.length === 2 && small.left.some((l) => l.m === A && l.why === 'below-onchain-min') && !small.legs.some((l) => l.op === 'move'),
       'each balance is listed as not included, with why', JSON.stringify(small.left));
  }

  // ---- 9. an invoice --------------------------------------------------------------------------------------------------
  console.log('\n9. an invoice for an exact amount');
  {
    const P = page({ [A + ' sat']: 5000 });
    const big = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake9000x1' }, [{ m: A, u: 'sat' }]);
    ok(big.refuse === 'too-big' && big.askMost > 0 && big.askMost < 5000, 'larger than it all: refused, with the most to ask for', JSON.stringify({ r: big.refuse, most: big.askMost }));
    const plan = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake3000x2' }, [{ m: A, u: 'sat' }]);
    ok(!plan.refuse, 'smaller: it can go', plan.refuse);
    const r = await P.W.sendAllRun(plan);
    ok(P.calls.pay.length === 1 && P.calls.pay[0].sats === 3000, 'paid once, the invoice’s amount', JSON.stringify(P.calls.pay));
    ok(r.left.length === 1 && r.left[0].why === 'invoice-smaller' && r.left[0].amt === P.pileOf(A, 'sat'), 'what stays is said: the invoice was smaller', JSON.stringify(r.left));
  }
  {
    console.log('   an invoice one mint can pay alone: nothing moves');
    const P = page({ [A + ' sat']: 5000, [B + ' sat']: 2000 });
    // (a move is quoted, for the figure to ask for, and never run)
    P.W.transferQuote = (from, sats, o) => Promise.resolve({ from, to: o.to, gross: sats + 10, net: sats });
    P.W.moveRun = () => { throw new Error('nothing should move'); };
    const plan = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake3000x3' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(!plan.refuse && plan.noMoves && plan.legs.length === 1, 'one leg, from A, no move', JSON.stringify(plan.legs.map((l) => l.op)));
    ok(plan.askMost > 5000, 'the figure to ask for still counts B (review M3)', String(plan.askMost));
    const r = await P.W.sendAllRun(plan);
    ok(P.calls.pay.length === 1 && P.pileOf(B, 'sat') === 2000 && r.left.some((l) => l.m === B && l.why === 'invoice-smaller'), 'paid from A; B stays, said', JSON.stringify(r.left));
    const Q = page({ [A + ' sat']: 2500, [B + ' sat']: 2000 });
    Q.W.transferQuote = (from, sats, o) => Promise.resolve({ from, to: o.to, gross: sats + 10, net: sats });
    Q.W.moveRun = (plan) => { Q.setPile(plan.from, 'sat', Q.pileOf(plan.from, 'sat') - plan.gross); Q.setPile(plan.to, 'sat', Q.pileOf(plan.to, 'sat') + plan.net); return Promise.resolve({ sats: plan.net, mint: plan.to }); };
    const plan2 = await Q.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake4000x4' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(!plan2.refuse && !plan2.noMoves && plan2.legs[0].op === 'move', 'one too small: B moves to A first', JSON.stringify({ r: plan2.refuse, legs: plan2.legs.map((l) => l.op) }));
    const r2 = await Q.W.sendAllRun(plan2);
    ok(Q.calls.pay.length === 1 && Q.calls.pay[0].sats === 4000 && r2.state === 'done', 'then the invoice, once', JSON.stringify(Q.calls.pay));
  }

  // ---- 11. the record let go; an address paid before ------------------------------------------------------------------
  console.log('\n13. a run under way holds Replace Seed and the removal of its mints (audit M7)');
  {
    let open = null;
    const gate = new Promise((r) => { open = r; });
    const P = page({ [A + ' sat']: 3000, [B + ' sat']: 2000, [C + ' sat']: 500 });
    // (the held first leg: the stand-in's own pay after the gate)
    const realPay = P.W.pay;
    let held = 0;
    P.W.pay = (pr, stage, opts) => { held += 1; return held === 1 ? gate.then(() => realPay(pr, stage, opts)) : realPay(pr, stage, opts); };
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(!P.W._settlingHolds().other, 'before the run: nothing holds Replace Seed', JSON.stringify(P.W._settlingHolds()));
    const going = P.W.sendAllRun(plan);
    for (let i = 0; i < 50 && !held; i++) await new Promise((r) => setTimeout(r, 0));
    ok(P.W.sendAllRunning() && P.W._settlingHolds().other, 'while it runs: Replace Seed waits for it', JSON.stringify(P.W._settlingHolds()));
    const hA = P.W.mintRemoveHolds(A), hB = P.W.mintRemoveHolds(B), hC = P.W.mintRemoveHolds(C);
    ok(hA.some((w) => /still going through/.test(w)) && hB.some((w) => /still going through/.test(w)) && !hC.some((w) => /still going through/.test(w)),
      'and each mint it sends from stays on the list; one it does not touch does not', JSON.stringify({ hA, hB, hC }));
    open();
    await going;
    ok(!P.W.sendAllRunning() && !P.W._settlingHolds().other && !P.W.mintRemoveHolds(A).some((w) => /still going through/.test(w)),
      'when it ends, both are let go', JSON.stringify({ s: P.W._settlingHolds(), hA: P.W.mintRemoveHolds(A) }));
  }

  console.log('\n11. a finished run let go; an address paid before');
  {
    const full = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
    const P = page({ [A + ' sat']: 1000 }, { storage: { 'foxy.txmeta': JSON.stringify({ h1: { to: 'bitcoin:BC1QOLD?amount=1' },
      // a payout as `onchainPay` tags it, confirmed (no longer in the payouts going): `to` short, the whole one in `address`
      h2: { to: full.slice(0, 10) + '\u2026' + full.slice(-6), address: full } }) } });
    const plan = await P.W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: A, u: 'sat' }]);
    await P.W.sendAllRun(plan);
    ok(P.W.sendAllState().state === 'done', 'the run is kept as done', '');
    ok(P.W.sendAllForget() === true && P.W.sendAllState() === null, 'and let go', '');
    P.R.storage.setItem('foxy.sendall', JSON.stringify({ v: 1, state: 'running', legs: [] }));
    P.W.sendAllState();   // (read: a running record with nothing running here is a kill's, and is stopped)
    ok(P.W.sendAllState().state === 'stopped', 'a run cut short is marked stopped when read', '');
    ok(P.W.sendAllPaidBefore('bc1qold') === true && P.W.sendAllPaidBefore('bc1qnew') === false, 'an address paid before is known, however it was written', '');
    ok(P.W.sendAllPaidBefore(full) === true && P.W.sendAllPaidBefore('bitcoin:' + full.toUpperCase()) === true, 'a confirmed payout, by its full address (review M4)', '');
    P.R.storage.setItem('foxy.cashu.onchain.out', JSON.stringify([{ quote: 'q', address: 'bc1qgoingnow', state: 'SENDING' }]));
    ok(P.W.sendAllPaidBefore('bc1qgoingnow') === true, 'and one still going', '');
  }

  // ---- 12. the review's lows --------------------------------------------------------------------------------------------
  console.log('\n12. an exact invoice, dollars at the gathering mint, piece fees, on chain with no fee');
  const mover = (P) => {
    P.W.transferQuote = (from, sats, o) => {
      const u = (o && o.unit) || 'sat';
      if (from === o.to) return Promise.reject(new Error('That is the mint it is already at.'));
      const amountUnit = u === 'usd' ? Math.ceil(sats / 10) : sats;
      return Promise.resolve({ from, to: o.to, gross: amountUnit + Math.max(2, Math.ceil(amountUnit / 100)), net: sats, amountUnit, unit: u === 'sat' ? undefined : u });
    };
    P.W.moveRun = (plan) => {
      const u = plan.unit || 'sat';
      P.calls.move.push({ from: plan.from, u, net: plan.net });
      P.setPile(plan.from, u, P.pileOf(plan.from, u) - plan.gross + 1);
      P.setPile(plan.to, 'sat', P.pileOf(plan.to, 'sat') + plan.net);
      // the melt as `moveRun` says it: what left the pile (the quote's gross less 1 of change), as the invoice and its fee
      return Promise.resolve({ sats: plan.net, mint: plan.to, melt: { amount: plan.amountUnit || plan.net, fee: plan.gross - 1 - (plan.amountUnit || plan.net) } });
    };
  };
  {
    const P = page({ [A + ' sat']: 5000, [A + ' usd']: 400, [B + ' sat']: 3000 });
    mover(P);
    const picks = [{ m: A, u: 'sat' }, { m: A, u: 'usd' }, { m: B, u: 'sat' }];
    const first = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake10x9' }, picks, { usdPerBtc: USD });
    ok(first.left.some((l) => l.m === A && l.u === 'usd' && l.why === 'usd-here'), 'dollars at the gathering mint: said with the true reason (L2)', JSON.stringify(first.left));
    const plan = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake' + first.askMost + 'x10' }, picks, { usdPerBtc: USD });
    ok(!plan.refuse && plan.asked === first.askMost, 'the invoice for exactly N fits', JSON.stringify({ r: plan.refuse, a: plan.asked, n: plan.askMost }));
    const r = await P.W.sendAllRun(plan);
    ok(r.legs.some((l) => l.op === 'invoice' && l.st === 'paid'), 'paid', JSON.stringify(r.legs.map((l) => [l.op, l.st])));
    const atA = r.left.filter((l) => l.m === A && l.u === 'sat')[0];
    ok(!!atA && atA.why === 'reserve', 'what stays at A is the fee reserve, not "the invoice was for less" (L1)', JSON.stringify(r.left));
    ok(r.left.some((l) => l.m === A && l.u === 'usd' && l.why === 'usd-here') && P.pileOf(A, 'usd') === 400, 'and the dollars stay, said (L2)', JSON.stringify(r.left));
  }
  {
    const mintCache = {};
    mintCache[A] = { info: { nuts: { 11: { supported: true } } }, keys: { keysets: [{ id: '00', unit: 'sat', input_fee_ppk: 1000 }] } };
    mintCache[B] = { info: { nuts: { 11: { supported: true } } }, keys: { keysets: [{ id: '01', unit: 'sat', input_fee_ppk: 0 }] } };
    const P = page({ [A + ' sat']: 1000, [B + ' sat']: 500 }, { storage: { 'foxy.cashu.mint.cache': JSON.stringify(mintCache) } });
    const plan = await P.W.sendAllPlan({ kind: 'token', gather: false }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    const la = plan.legs.filter((l) => l.m === A)[0], lb = plan.legs.filter((l) => l.m === B)[0];
    ok(la.fee === 1 && la.get === 999 && !la.est && lb.fee === 0 && !lb.est, 'MAKE ECASH each as it is: the fee of a mint that charges one is shown, none where none (L4)', JSON.stringify(plan.legs.map((l) => [l.m, l.fee, l.get, l.est])));
    const k = P.W.sendAllKeepFee([{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(k.known && k.sat === 1, 'and the choice screen is told it (`sendAllKeepFee`)', JSON.stringify(k));
    const k2 = P.W.sendAllKeepFee([{ m: B, u: 'sat' }]);
    ok(k2.known && k2.sat === 0, 'a mint that charges none: none', JSON.stringify(k2));
    const k3 = P.W.sendAllKeepFee([{ m: C, u: 'sat' }]);
    ok(!k3.known, 'a mint with nothing on file: not known', JSON.stringify(k3));
  }
  {
    const P = page({ [A + ' sat']: 40000, [B + ' sat']: 30000 });
    mover(P);
    P.W._onchainLimitsAt = (m) => Promise.resolve(m === A ? { send: { min: 1000, max: 0 } } : null);
    P.W.onchainQuote = (addr, sats) => { P.calls.chain.push(['quote', sats]); return Promise.resolve({ id: 'oq', address: addr, sats, options: [] }); };
    P.W.onchainPay = () => { P.calls.chain.push(['pay']); return Promise.reject(new Error('should not pay')); };
    const plan = await P.W.sendAllPlan({ kind: 'onchain', to: 'bc1qnofee' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(!plan.refuse && plan.legs.some((l) => l.op === 'move'), 'on chain: planned with a move', JSON.stringify(plan.legs.map((l) => l.op)));
    const r = await P.W.sendAllRun(plan);
    ok(P.calls.move.length === 0 && P.pileOf(B, 'sat') === 30000, 'a mint that offers no fee: stopped before any move (L5)', JSON.stringify(P.calls.move));
    ok(!P.calls.chain.some((c) => c[0] === 'pay') && r.state === 'done', 'nothing paid, and the run did not crash', r.state + ' ' + JSON.stringify(P.calls.chain));
    ok(r.left.length === 2 && r.left.every((l) => l.why === 'onchain-no'), 'every balance said, with why', JSON.stringify(r.left));
    const Q = page({ [A + ' sat']: 40000 });
    Q.W._onchainLimitsAt = P.W._onchainLimitsAt;
    const bip = await Q.W.sendAllPlan({ kind: 'onchain', to: 'bitcoin:bc1qwithamount?amount=0.001' }, [{ m: A, u: 'sat' }]);
    ok(bip.refuse === 'onchain-amount', 'an address that asks for a set amount is refused, said (L5)', bip.refuse);
  }

  // ---- 13. the keeper's two-phone test ----------------------------------------------------------------------------------
  console.log('\n13. the keeper’s two-phone test (2026-12-11)');
  {
    const P = page({ [A + ' sat']: 21469, [B + ' sat']: 10728 });
    const order = [];
    let mq = 0;
    P.W.transferQuote = (from, sats, o) => {
      mq += 1;
      return Promise.resolve({ from, to: o.to, gross: sats + Math.max(2, Math.ceil(sats / 100)), net: sats, meltQuote: { quote: 'melt-' + mq }, mintQuote: { quote: 'land-' + mq } });
    };
    const moveOpts = [];
    P.W.moveRun = (plan, st, opts) => {
      order.push('move');
      moveOpts.push(opts || {});
      P.calls.move.push({ from: plan.from, net: plan.net });
      // the melt's fee change comes back: 98 of the reserve, as Minibits gave it
      P.setPile(plan.from, 'sat', P.pileOf(plan.from, 'sat') - plan.gross + 98);
      P.setPile(plan.to, 'sat', P.pileOf(plan.to, 'sat') + plan.net);
      return new Promise((r) => setTimeout(() => { order.push('moved'); r({ sats: plan.net, mint: plan.to, melt: { amount: plan.net, fee: plan.gross - 98 - plan.net } }); }, 20));
    };
    const quoteAt = P.W.quoteFeeAt;
    P.W.quoteFeeAt = (m, pr, u) => { order.push('quote:' + m); return quoteAt(m, pr, u); };
    const picks = [{ m: A, u: 'sat' }, { m: B, u: 'sat' }];
    const first = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake10x77' }, picks);
    const plan = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake' + first.askMost + 'x78' }, picks);
    ok(!plan.refuse && plan.legs[0].op === 'move', 'planned: B moves to A, then the invoice', JSON.stringify({ r: plan.refuse, legs: plan.legs.map((l) => l.op) }));
    order.length = 0;
    const r = await P.W.sendAllRun(plan);
    ok(P.calls.move.length === 1, 'one crossing only: the move’s fee change is not crossed again on its own', JSON.stringify(P.calls.move));
    ok(r.left.some((l) => l.m === B && l.why === 'move-change' && l.amt === P.pileOf(B, 'sat')), 'the change stays at B, said as the change of moving', JSON.stringify(r.left));
    ok(order.indexOf('quote:' + A) >= 0 && order.indexOf('quote:' + A) < order.indexOf('moved'), 'the invoice’s quote at A was asked beside the move, before it ended', JSON.stringify(order));
    ok(order.filter((x) => x === 'quote:' + A).length === 1, 'and paid with: not asked again', JSON.stringify(order));
    ok(P.calls.pay.length === 1 && r.legs.some((l) => l.op === 'invoice' && l.st === 'paid'), 'the invoice paid once', JSON.stringify(P.calls.pay));
    ok(moveOpts[0] && moveOpts[0].warm === true, 'the move is warmed, as TRANSFER’s crossing is', JSON.stringify(moveOpts[0]));
    const mv = plan.legs.filter((l) => l.op === 'move')[0];
    const melt = mv.plan.meltQuote.quote, land = mv.plan.mintQuote.quote;
    ok(P.W.sendAllOwns(melt) && P.W.sendAllOwns(land), 'the move’s melt and its landing are the run’s own', melt + ' ' + land);
    ok(P.W.sendAllOwns('h1') && !P.W.sendAllOwns('someone-else') && !P.W.sendAllOwns(''), 'and the invoice’s payment; nothing else', '');
    P.W.sendAllForget();
    ok(!P.W.sendAllOwns(melt), 'a forgotten run owns nothing', '');
  }
  {
    console.log('   the early quote’s need is worked out again from the pile once the moves have landed (review L1)');
    const setUp = (bend) => {
      const P = page({ [A + ' sat']: 5000, [B + ' sat']: 3000 });
      P.W.transferQuote = (from, sats, o) => Promise.resolve({ from, to: o.to, gross: sats + 30, net: sats });
      P.W.moveRun = (plan) => { P.setPile(plan.from, 'sat', P.pileOf(plan.from, 'sat') - plan.gross); P.setPile(plan.to, 'sat', P.pileOf(plan.to, 'sat') + plan.net); return Promise.resolve({ sats: plan.net, mint: plan.to }); };
      P.asks = 0;
      const quoteAt = P.W.quoteFeeAt;
      P.W.quoteFeeAt = (m, pr, u) => quoteAt(m, pr, u).then((q) => { P.asks += 1; return P.asks === 1 ? bend(q) : q; });
      return P;
    };
    const go = async (P) => {
      const first = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake10x80' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
      const plan = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake' + first.askMost + 'x81' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
      P.asks = 0;
      return P.W.sendAllRun(plan);
    };
    // asked before the move landed, its need was for a pile too small: worked out again here, it fits, and is paid with
    const hi = setUp((q) => Object.assign({}, q, { need: q.need + 100000, ok: false }));
    const r1 = await go(hi);
    ok(hi.asks === 1 && hi.calls.pay.length === 1 && r1.legs.some((l) => l.op === 'invoice' && l.st === 'paid'), 'a need worked out on the pile before the move: worked out again, not asked again, then paid', JSON.stringify({ asks: hi.asks, pay: hi.calls.pay.length }));
    const leg1 = r1.legs.filter((l) => l.op === 'invoice')[0];
    ok(leg1 && leg1.amt < 100000, 'and the leg is sized from the pile as it is, not the stale figure', JSON.stringify(leg1));
    // one whose stale need looked small but whose amount and reserve do not fit what landed: asked again
    const lo = setUp((q) => Object.assign({}, q, { need: 1, feeReserve: q.feeReserve + 100000 }));
    const r2 = await go(lo);
    ok(lo.asks === 2 && lo.calls.pay.length === 1 && r2.legs.some((l) => l.op === 'invoice' && l.st === 'paid'), 'a stale need too small is not trusted: asked again, then paid', JSON.stringify({ asks: lo.asks, pay: lo.calls.pay.length }));
  }
  {
    console.log('   the early quote’s need at a mint with a piece fee, with the phone on another mint (review N1)');
    const mintCache = {};
    mintCache[A] = { info: { nuts: {} }, keys: { keysets: [{ id: '00b4cd27d8861a44', unit: 'sat', active: true, input_fee_ppk: 1000 }] } };
    const P = page({ [A + ' sat']: 5000, [B + ' sat']: 2000 }, { storage: { 'foxy.cashu.mint.cache': JSON.stringify(mintCache) } });
    P.W.transferQuote = (from, sats, o) => Promise.resolve({ from, to: o.to, gross: sats + 10, net: sats });
    P.W.moveRun = () => { throw new Error('nothing should move'); };
    const plan = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake3000x90' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    ok(plan.noMoves, 'paid by A alone, nothing moves', JSON.stringify(plan.legs.map((l) => l.op)));
    const r = await P.W.sendAllRun(plan);
    const leg = r.legs.filter((l) => l.op === 'invoice')[0] || {};
    /* the quote: 3,000 and a reserve of 30; A's one piece costs 1 sat to spend, and the 8 pieces 3,030 is cut into and 4 to
     * spare cost 12 more when the melt spends them (outside audit #2 NEW-H6: the stand-in left those out) */
    ok(leg.st === 'paid' && leg.amt === 3043, 'its need counts the paying mint’s piece fee, and the melt’s fee on the pieces cut for it, though the phone was elsewhere', JSON.stringify(leg));
  }
  {
    console.log('   only the rows the run made are its own (review M1, L2)');
    const P = page({ [A + ' sat']: 1000 });
    P.W.connect = () => Promise.resolve();
    P.W.sendShortfall = (amt) => ({ short: 0, need: amt });
    P.W.sendToken = (amt) => { P.setPile(A, 'sat', 0); return Promise.resolve({ hash: 'abcdef0123456789', token: 'cashuB…', sats: amt }); };
    const plan = await P.W.sendAllPlan({ kind: 'token', gather: false }, [{ m: A, u: 'sat' }]);
    await P.W.sendAllRun(plan);
    ok(P.W.sendAllOwns('abcdef0123456789'), 'the token the run made is its own', '');
    ok(!P.W.sendAllOwns('tokenclaim-abcdef0123456789') && !P.W.sendAllOwns('request-abcdef0123456789'), 'its claim later is not: that is the token paid, said SENT on its own screen', '');
    ok(!P.W.sendAllOwns('xxabcdef0123456789yy'), 'never a row that merely names one', '');
    // the page's own check, as built, with this wallet: a claim on the token's own screen is said
    const fs = require('fs'), path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
    const at = src.indexOf('\n  saOwnsEv(ev) {');
    let i = src.indexOf('{', at + 5), dd = 0;
    for (; i < src.length; i++) { if (src[i] === '{') dd++; else if (src[i] === '}') { dd--; if (!dd) break; } }
    const pg = new Function('return {' + src.slice(at + 3, i + 1) + '}')();
    global.window = { FoxyWallet: P.W };
    pg.state = { saOn: true, screen: 'tokenOut', stack: ['saDone'] };
    ok(!pg.saOwnsEv({ dir: 'out', sats: 1000, hash: 'tokenclaim-abcdef0123456789', to: 'ecash', tokenHash: 'abcdef0123456789' }), 'the page raises SENT for a SEND ALL token claimed on TOKEN 1 OF N', '');
    pg.state = { saOn: true, screen: 'saDone', stack: [] };
    ok(!pg.saOwnsEv({ dir: 'out', hash: 'tokenclaim-abcdef0123456789', tokenHash: 'abcdef0123456789' }), 'and on the report too', '');
    delete global.window;
    // a move whose melt quote ran out asks its own: that melt row is the run's too; a crossing cut short by a kill is not
    const Q = page({ [A + ' sat']: 5000, [B + ' sat']: 3000 });
    Q.W.transferQuote = (from, sats, o) => Promise.resolve({ from, to: o.to, gross: sats + 30, net: sats, meltQuote: { quote: 'old-melt' }, mintQuote: { quote: 'land-q' } });
    Q.W.moveRun = (pl) => { Q.setPile(pl.from, 'sat', Q.pileOf(pl.from, 'sat') - pl.gross); Q.setPile(pl.to, 'sat', Q.pileOf(pl.to, 'sat') + pl.net); return Promise.resolve({ sats: pl.net, mint: pl.to, meltQuote: 'new-melt', mintQuote: 'land-q' }); };
    const f1 = await Q.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake10x82' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    const p2 = await Q.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake' + f1.askMost + 'x83' }, [{ m: A, u: 'sat' }, { m: B, u: 'sat' }]);
    await Q.W.sendAllRun(p2);
    const ids = Q.W.sendAllOwnIds();
    ok(['old-melt', 'new-melt', 'land-q'].every((x) => ids.indexOf(x) >= 0) && Q.W.sendAllOwns('new-melt'), 'a melt asked again by the move, its landing and the old quote: all the run’s, for OK to mark', JSON.stringify(ids));
    Q.R.storage.setItem('foxy.sendall', JSON.stringify({ v: 1, state: 'running', legs: [{ n: 1, op: 'move', m: B, u: 'sat', st: 'going', qid: 'k-melt', land: 'k-land' }] }));
    Q.W.sendAllState();   // read after a kill: the leg in flight is marked unknown
    ok(!Q.W.sendAllOwns('k-land') && Q.W.sendAllOwnIds().indexOf('k-land') < 0, 'a crossing cut short by a kill is not the run’s: finished later, it says RECEIVED once', JSON.stringify(Q.W.sendAllOwnIds()));
  }

  {
    console.log('   the keeper’s run at his log’s latencies (one twentieth of the time): at most 12 s');
    // latencies from 14's log, 2026-12-11 11:38:53–11:39:26 (ms): a visit's connect, the melt, the far mint's connect (warmed:
    // its keys fetched while the melt runs), the claim, the far mint's invoice and the melt quote, and the last melt
    const L = { visit: 2000, melt: 3500, connect: 2800, warmConnect: 300, claim: 2500, mintQuote: 6100, meltQuote: 1200, finalQuote: 4000, finalMelt: 1000 };
    const S = 20;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms / S));
    const P = page({ [A + ' sat']: 21469, [B + ' sat']: 10728 });
    // (a move ends with the phone at the far mint, as `moveRun` connects there: no visit after it; the stand-in cannot move
    // the wallet's own `mintUrl`, so it is told)
    let landed = '';
    P.W.connect = (m) => (m === landed ? Promise.resolve() : wait(L.visit));
    P.W.transferQuote = (from, sats, o) => wait(L.mintQuote + L.meltQuote).then(() => ({ from, to: o.to, gross: sats + Math.max(2, Math.ceil(sats / 100)), net: sats, meltQuote: { quote: 'mm' }, mintQuote: { quote: 'll' } }));
    P.W.moveRun = (plan, st, opts) => wait(L.melt + (opts && opts.warm ? L.warmConnect : L.connect) + L.claim).then(() => {
      P.setPile(plan.from, 'sat', P.pileOf(plan.from, 'sat') - plan.gross + 98);
      P.setPile(plan.to, 'sat', P.pileOf(plan.to, 'sat') + plan.net);
      landed = plan.to;
      return { sats: plan.net, mint: plan.to, melt: { amount: plan.net, fee: plan.gross - 98 - plan.net } };
    });
    const quoteAt = P.W.quoteFeeAt, payAt = P.W.pay;
    P.W.quoteFeeAt = (m, pr, u) => wait(L.finalQuote).then(() => quoteAt(m, pr, u));
    P.W.pay = (pr, stg, o) => wait(L.finalMelt).then(() => payAt(pr, stg, o));
    const picks = [{ m: A, u: 'sat' }, { m: B, u: 'sat' }];
    const first = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake10x90' }, picks);
    const plan = await P.W.sendAllPlan({ kind: 'invoice', to: 'lnbcfake' + first.askMost + 'x91' }, picks);
    const t0 = Date.now();
    const r = await P.W.sendAllRun(plan);
    const secs = (Date.now() - t0) * S / 1000;
    console.log('      the run: ' + secs.toFixed(1) + ' s at the log’s latencies (it took 33.3 s on the phone)');
    ok(r.legs.some((l) => l.op === 'invoice' && l.st === 'paid') && secs <= 12, 'two mints to one invoice in 12 s or less', secs.toFixed(1) + ' s');
  }
  {
    console.log('   a mint’s piece fee: each piece’s own keyset');
    const mintCache = {};
    // the active keyset charges nothing; an old one charged 1 sat a piece
    mintCache[A] = { info: { nuts: {} }, keys: { keysets: [{ id: '00b4cd27d8861a44', unit: 'sat', active: true, input_fee_ppk: 0 }, { id: '00old', unit: 'sat', active: false, input_fee_ppk: 1000 }] } };
    const P = page({ [A + ' sat']: 1000 }, { storage: { 'foxy.cashu.mint.cache': JSON.stringify(mintCache) } });
    const plan = await P.W.sendAllPlan({ kind: 'token', gather: false }, [{ m: A, u: 'sat' }]);
    const l = plan.legs[0] || {};
    ok(l.fee === 0 && !l.est && l.get === 1000, 'pieces of a keyset with no fee: no fee, though an old keyset had one', JSON.stringify(l));
    ok(P.W.sendAllKeepFee([{ m: A, u: 'sat' }]).sat === 0, 'and EACH AS IT IS is told none', JSON.stringify(P.W.sendAllKeepFee([{ m: A, u: 'sat' }])));
    const old = {}; old[A] = { info: { nuts: {} }, keys: { keysets: [{ id: '00b4cd27d8861a44', unit: 'sat', input_fee_ppk: 1000 }] } };
    const Q = page({ [A + ' sat']: 1000 }, { storage: { 'foxy.cashu.mint.cache': JSON.stringify(old) } });
    const q = await Q.W.sendAllPlan({ kind: 'token', gather: false }, [{ m: A, u: 'sat' }]);
    ok(q.legs[0].fee === 1, 'pieces of a keyset with a fee: its fee', JSON.stringify(q.legs[0]));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exitCode = 1;
}

run().catch((e) => { console.error(e); process.exitCode = 1; });
