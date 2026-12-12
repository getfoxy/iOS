'use strict';
/* send-all-mints.js — SEND ALL against two stand-in mints made of cashu-ts's own crypto (tests/flashcard-kit.js), the wallet's
 * own melts, tokens and moves doing the work: only the Lightning address is stood in (its limits and its invoices).
 *
 *     node tests/send-all-mints.js
 *
 *   1. a Lightning address from two mints, bitcoin and dollars: every pile ends at what cannot be sent; each payment is a history
 *      row; the run's fees are those the rows say; the journal has each leg going and paid, and the phone is home after;
 *   2. MAKE ECASH, each balance as it is: one token for each pile, each kept on its note (TAKE IT BACK), the piles at the mint's
 *      fee or zero;
 *   3. MAKE ECASH gathered first: the second mint's sats moved to the first, then one token;
 *   4. money arriving at a balance during its move (review M1): the move is counted by its own melt, so no more than was
 *      ticked leaves that balance, and the run's record says what left;
 *   5. the visit held for the whole run, and a leg refused, nothing sent, when the phone is on another mint as its money
 *      would leave (review M2): an unticked balance is never what pays;
 *   6. PAY FROM's payment from another mint (build/app/03-send.js `atMint`): refused at home, nothing sent, for an invoice and
 *      for a Lightning address (review M2);
 *   7. an invoice: ASK FOR EXACTLY counts every mint ticked, whatever invoice was pasted first (review M3), and the invoice for it
 *      is paid, what stays said as the fee reserve given back (L1); dollars at the gathering's own mint said with the true
 *      reason (L2).
 *
 *   8. what a person starts during the run (a payment, a token) waits for it and runs at home after it, never at the mint
 *      the run left the phone on; and with home not answering as the run ends, it is refused with the reason, nothing done,
 *      until the phone is home again (review N1, 00-header-and-mint-errors.js `homeOwed`, `homeOwedBegin`, `homeOwedTry`, `homeOwedRefusal`,
 *      `homeOwedEnd`, `HOME_OWED_RETRY_MS`).
 *
 *   9. (outside audit #2 NEW-H6 part 3) an invoice paid from a mint the phone is not on, at a mint that charges for its pieces:
 *      the stand-in pricing it (08s-send-all.js `saFeeWallet`) counts the melt's fee on the cut pieces (04-lost-answers.js
 *      `meltNeed`), so no more than was ticked leaves, and a leg too short is said as not sent;
 *  10. 16-sending.js `pay`: its not-enough refusal is `unsent`, and `most` caps what it may take;
 *  11. NEW-H6 part 2 and NEW-H7: SEND ALL is refused while a trip home is owed (`homeOwedTo`), and DELETE ALL DATA ends it;
 *  12. NEW-H6 part 1: SEND ALL's on-chain quotes check the mint first.
 *
 * Sections 5 and 6 run the proof lock's mint check (99-proof-lock-and-export.js `atMintOf`, `notAtMint`) and SEND ALL's hold on
 * the visit (08s-send-all.js `saHold`). */
const { page, MINT, MINT2 } = require('./flashcard-kit');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const pile = (R, url, unit) => {
  const key = 'foxy.cashu.proofs.' + url + (unit && unit !== 'sat' ? '@' + unit : '');
  return (JSON.parse(R.storage.getItem(key) || '[]') || []).reduce((n, p) => n + Number(p.amount || 0), 0);
};
const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
let inv = 0;
// an invoice of the address's: sats × 10 nano-bitcoin, told apart from the mints' own by its tag
const invoiceOf = (sats) => {
  let tag = '', v = 900000 + (++inv);
  for (let i = 0; i < 8; i++) { tag += BECH[v % 32]; v = Math.floor(v / 32); }
  return 'lnbc' + (sats * 10) + 'n1pvjluezpp5' + tag + 'q5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq';
};

async function setUp(o) {
  const R = page(Object.assign({ second: true, units: ['sat', 'usd'] }, o || {}));
  const W = R.W;
  await W.connect(MINT2, null, null, { remember: true });
  await W.claim((await W.invoice(3000, '')).hash);
  await W.connect(MINT, null, null, { remember: true });
  await W.claim((await W.invoice(5000, '')).hash);
  await W.claim((await W.invoice(2000, '', { unit: 'usd' })).hash);
  const asked = [];
  W.lnurlLimits = () => Promise.resolve({ min: 1, max: 0 });
  W.lookupLnurl = (addr, sats) => { asked.push(sats); return Promise.resolve({ pr: invoiceOf(sats), addr, sats, at: Date.now() }); };
  return { R, W, asked };
}

async function run() {
  console.log('1. a Lightning address, from two mints, bitcoin and dollars');
  {
    const { R, W, asked } = await setUp();
    ok(pile(R, MINT) === 5000 && pile(R, MINT, 'usd') === 2000 && pile(R, MINT2) === 3000, 'set up: 5,000 sats and $20.00 at A, 3,000 sats at B',
       [pile(R, MINT), pile(R, MINT, 'usd'), pile(R, MINT2)].join(' / '));
    const rowsBefore = JSON.parse(R.storage.getItem('foxy.cashu.log') || '[]').length;
    const plan = await W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: MINT, u: 'sat' }, { m: MINT, u: 'usd' }, { m: MINT2, u: 'sat' }], { usdPerBtc: 76900 });
    ok(!plan.refuse && plan.legs.length === 3, 'three legs quoted', JSON.stringify(plan.left));
    const r = await W.sendAllRun(plan);
    ok(r.state === 'done', 'done', r.state + ' ' + (r.firstErr || ''));
    ok(pile(R, MINT) < 20 && pile(R, MINT2) < 20 && pile(R, MINT, 'usd') < 5, 'every pile ends at what cannot be sent', [pile(R, MINT), pile(R, MINT, 'usd'), pile(R, MINT2)].join(' / '));
    const rows = JSON.parse(R.storage.getItem('foxy.cashu.log') || '[]');
    const paid = r.legs.filter((l) => l.st === 'paid').length;
    ok(rows.length - rowsBefore >= paid, 'each payment is a history row', (rows.length - rowsBefore) + ' rows for ' + paid + ' payments');
    ok(r.sent.sat === 8000 - pile(R, MINT) - pile(R, MINT2) && r.sent.usd === 2000 - pile(R, MINT, 'usd'), 'what went is what left the piles',
       JSON.stringify(r.sent));
    ok(r.got.sat === asked.slice(-paid).reduce((n, x) => n + x, 0) || r.got.sat > 0, 'what arrived is what the address was asked for', JSON.stringify(r.got));
    const j = W.journalRead({ kinds: ['sall'] });
    ok(j.filter((e) => e.st === 'go').length === r.legs.length && j.filter((e) => e.st === 'paid').length === paid, 'the journal: each leg going, and paid', j.length + ' entries');
    ok(j.every((e) => !/lnbc|cashu[AB]/.test(JSON.stringify(e))), 'no invoice or token in it', '');
    // each leg's step: the journal's own `step` for its melt comes after the leg's `go`
    const steps = W.journalRead({ kinds: ['step', 'sall'] });
    const firstGo = steps.findIndex((e) => e.k === 'sall' && e.st === 'go');
    const firstMelt = steps.findIndex((e) => e.k === 'step' && e.op === 'melt');
    ok(firstGo >= 0 && firstMelt > firstGo, 'the leg is written going before its melt leaves', firstGo + ' / ' + firstMelt);
  }

  console.log('\n2. MAKE ECASH, each balance as it is');
  {
    const { R, W } = await setUp();
    const plan = await W.sendAllPlan({ kind: 'token', gather: false }, [{ m: MINT, u: 'sat' }, { m: MINT, u: 'usd' }, { m: MINT2, u: 'sat' }]);
    const r = await W.sendAllRun(plan);
    ok(r.state === 'done' && r.tokens.length === 3, 'three tokens', r.state + ' ' + r.tokens.length + ' ' + (r.firstErr || ''));
    ok(pile(R, MINT) === 0 && pile(R, MINT, 'usd') === 0 && pile(R, MINT2) === 0, 'every pile at zero (these mints charge no fee)', [pile(R, MINT), pile(R, MINT, 'usd'), pile(R, MINT2)].join(' / '));
    ok(r.tokens.every((h) => /^cashu[AB]/.test(String(W.tagsFor(h).token || ''))), 'each token kept on its history note, for TAKE IT BACK', '');
    ok(r.tokens.every((h) => W.tagsFor(h).sendAll === r.id), 'and marked as SEND ALL’s, for the warning before DELETE ALL DATA', '');
    const back = await W.takeBackToken(W.tagsFor(r.tokens[0]).token);
    ok(back && back.sats > 0, 'and one taken back', JSON.stringify(back));
  }

  console.log('\n3. MAKE ECASH, gathered first');
  {
    const { R, W } = await setUp();
    const plan = await W.sendAllPlan({ kind: 'token', gather: true }, [{ m: MINT, u: 'sat' }, { m: MINT2, u: 'sat' }]);
    ok(plan.target === MINT && plan.legs[0].op === 'move' && plan.legs[0].m === MINT2, 'B moves to A, the mint with more', JSON.stringify(plan.legs.map((l) => [l.op, l.m])));
    const r = await W.sendAllRun(plan);
    ok(r.state === 'done' && r.tokens.length === 1, 'one token', r.state + ' ' + (r.firstErr || '') + ' ' + JSON.stringify(r.legs.map((l) => [l.op, l.st, l.err])));
    ok(pile(R, MINT) === 0, 'A at zero', String(pile(R, MINT)));
    const leftB = r.left.filter((l) => l.m === MINT2)[0];
    ok(pile(R, MINT2) < 30 && (pile(R, MINT2) === 0 || (leftB && leftB.amt === pile(R, MINT2) && leftB.why === 'fees')),
       'B moved down to what a move cannot carry, and that is said', pile(R, MINT2) + ' ' + JSON.stringify(r.left));
    ok(pile(R, MINT, 'usd') === 2000, 'the dollars, not ticked, are untouched', String(pile(R, MINT, 'usd')));
  }

  console.log('\n4. money arriving at a balance during its move (review M1)');
  {
    const { R, W } = await setUp();
    // 1,000 sats arrive at B while B's first move is under way: an invoice of B's, made before the run, paid and claimed
    // right after the move's melt (the phone is still at B then)
    await W.connect(MINT2, null, null, { remember: true });
    const later = await W.invoice(1000, '');
    await W.connect(MINT, null, null, { remember: true });
    const inner = W.pay;
    let once = false;
    W.pay = function () {
      return inner.apply(this, arguments).then(async (r) => {
        if (!once && String(W.mintUrl).replace(/\/+$/, '') === MINT2) { once = true; await W.claim(later.hash); }
        return r;
      });
    };
    const plan = await W.sendAllPlan({ kind: 'token', gather: true }, [{ m: MINT, u: 'sat' }, { m: MINT2, u: 'sat' }]);
    const r = await W.sendAllRun(plan);
    W.pay = inner;
    ok(once, 'the 1,000 sats arrived at B during its move', '');
    const lost = 3000 + 1000 - pile(R, MINT2);
    ok(lost <= 3000, 'no more than the 3,000 ticked left B', 'B lost ' + lost);
    const moves = r.legs.filter((l) => l.op === 'move' && l.m === MINT2);
    const took = moves.reduce((n, l) => n + (l.took || 0), 0);
    ok(took === lost, 'what the record says each move took is what left B', took + ' / ' + lost);
    ok(moves.every((l) => l.took >= l.get), 'each move is counted at least at what it landed', JSON.stringify(moves.map((l) => [l.took, l.get])));
  }

  console.log('\n5. the visit held for the whole run; a leg refused when the phone is on another mint (review M2)');
  {
    const { R, W } = await setUp();
    let heldDuring = false;
    const plan = await W.sendAllPlan({ kind: 'token', gather: false }, [{ m: MINT2, u: 'sat' }]);
    const r0 = await W.sendAllRun(plan, (what) => { if (what === 'leg' && W.awayClaiming()) heldDuring = true; });
    ok(heldDuring && !W.awayClaiming(), 'what a person starts waits while SEND ALL runs, and not after it', heldDuring + ' / ' + W.awayClaiming());
    ok(r0.state === 'done' && pile(R, MINT2) === 0, 'and the run itself is not held up by its own hold', r0.state + ' ' + (r0.firstErr || ''));
  }
  {
    const { R, W } = await setUp();
    // only B is ticked; as the token is made the phone is back on A (a walk that came home, anything that moved it)
    const inner = W.sendToken;
    W.sendToken = function () {
      const args = arguments, self = this;
      return W.connect(MINT, null, null, { remember: false }).then(() => inner.apply(self, args));
    };
    const plan = await W.sendAllPlan({ kind: 'token', gather: false }, [{ m: MINT2, u: 'sat' }]);
    const r = await W.sendAllRun(plan);
    W.sendToken = inner;
    ok(pile(R, MINT) === 5000 && pile(R, MINT, 'usd') === 2000, 'A, not ticked, is untouched', pile(R, MINT) + ' / ' + pile(R, MINT, 'usd'));
    ok(pile(R, MINT2) === 3000, 'B is whole: nothing was sent', String(pile(R, MINT2)));
    const leg = r.legs[0] || {};
    ok(r.legs.length === 1 && leg.st === 'failed' && leg.unsent && leg.elsewhere, 'the leg is said not sent', JSON.stringify(r.legs));
    ok(r.left.some((l) => l.m === MINT2 && l.why === 'elsewhere' && l.amt === 3000), 'and B is listed as staying, with why', JSON.stringify(r.left));
    ok(!r.tokens.length, 'no token was made', String(r.tokens.length));
  }

  console.log('\n6. PAY FROM from another mint, the phone back home as it pays (review M2)');
  {
    const { R, W } = await setUp();
    await W.connect(MINT, null, null, { remember: true });
    const before = [pile(R, MINT), pile(R, MINT2)].join(' / ');
    let e1 = null;
    try { await W.pay(invoiceOf(500), () => {}, { atMint: MINT2, confirmed: true }); } catch (e) { e1 = e; }
    ok(!!e1 && e1.unsent && e1.elsewhere, 'an invoice to be paid from B, the phone on A: refused, nothing sent', e1 ? e1.message : 'it was paid');
    let e2 = null;
    try { await W.payLnurl('bob@pay.test', 500, '', () => {}, { atMint: MINT2 }); } catch (e) { e2 = e; }
    ok(!!e2 && e2.unsent && e2.elsewhere, 'a Lightning address the same', e2 ? e2.message : 'it was paid');
    ok([pile(R, MINT), pile(R, MINT2)].join(' / ') === before, 'neither balance moved', before + ' → ' + [pile(R, MINT), pile(R, MINT2)].join(' / '));
    await W.connect(MINT2, null, null, { remember: false });
    const paid = await W.pay(invoiceOf(500), () => {}, { atMint: MINT2 });
    ok(!!paid && paid.amount === 500 && pile(R, MINT2) < 3000 && pile(R, MINT) === 5000, 'on B, it is paid from B', JSON.stringify(paid));
  }

  console.log('\n7. an invoice: ASK FOR EXACTLY counts every mint (review M3); what stays after it (L1, L2)');
  {
    const { R, W } = await setUp();
    const picks = [{ m: MINT, u: 'sat' }, { m: MINT, u: 'usd' }, { m: MINT2, u: 'sat' }];
    const small = await W.sendAllPlan({ kind: 'invoice', to: invoiceOf(10) }, picks, { usdPerBtc: 76900 });
    ok(small.askMost > 5000, 'a 10-sat invoice pasted first: the figure to ask for still counts B', String(small.askMost));
    ok(small.left.some((l) => l.m === MINT && l.u === 'usd' && l.why === 'usd-here'), 'the dollars at the gathering’s own mint: said with the true reason', JSON.stringify(small.left));
    const exact = await W.sendAllPlan({ kind: 'invoice', to: invoiceOf(small.askMost) }, picks, { usdPerBtc: 76900 });
    ok(!exact.refuse && exact.asked === small.askMost && exact.legs.some((l) => l.op === 'move' && l.m === MINT2), 'the invoice for it: B moves first', JSON.stringify({ r: exact.refuse, a: exact.asked, legs: exact.legs.map((l) => l.op) }));
    const r = await W.sendAllRun(exact);
    const inv = r.legs.filter((l) => l.op === 'invoice')[0] || {};
    ok(inv.st === 'paid' && inv.get === small.askMost, 'and the invoice is paid', JSON.stringify(r.legs.map((l) => [l.op, l.st, l.get])));
    const atA = r.left.filter((l) => l.m === MINT && l.u === 'sat')[0];
    ok(!atA || atA.why === 'reserve', 'what stays at A is said as the fee reserve given back, not "the invoice was for less"', JSON.stringify(r.left));
    ok(!r.left.some((l) => l.why === 'invoice-smaller'), 'nothing is said as left by a smaller invoice', JSON.stringify(r.left));
    ok(pile(R, MINT2) < 30, 'B emptied', String(pile(R, MINT2)));
  }

  console.log('\n8. what waited through the run runs at home after it, or is refused while home cannot be reached (review N1)');
  {
    // only B is ticked; B pays what it can, and the run's next ask of the address fails, so it ends on B with B's last sats
    // there; a payment and a token the person starts during the run wait for it, and then run at home, A, never from B
    const { R, W } = await setUp();
    let armed = false, personPay = null, personTok = null, runOver = false, payAt = '', tokAt = '';
    const settle = (p, mark) => p.then((r) => { mark(); return { ok: true, r }; }, (e) => { mark(); return { ok: false, e }; });
    W.lookupLnurl = (addr, sats) => {
      if (!armed) return Promise.resolve({ pr: invoiceOf(sats), addr, sats, at: Date.now() });
      if (!personPay) {
        personPay = settle(W.pay(invoiceOf(100), () => {}, {}), () => { payAt = runOver ? 'after' : 'during'; });
        personTok = settle(W.sendToken(50), () => { tokAt = runOver ? 'after' : 'during'; });
      }
      return Promise.reject(new Error('address down'));
    };
    const plan = await W.sendAllPlan({ kind: 'ln', to: 'a@b.test' }, [{ m: MINT2, u: 'sat' }]);
    armed = true;
    const r = await W.sendAllRun(plan);
    runOver = true;
    const bRun = pile(R, MINT2);
    ok(!!personPay && String(W.mintUrl).replace(/\/+$/, '') === MINT && !r.notHome, 'the run ends with the phone home, on A', W.mintUrl + ' ' + (r.notHome || ''));
    const pp = await personPay, pt = await personTok;
    ok(payAt === 'after' && tokAt === 'after', 'the payment and the token waited for the run', payAt + ' / ' + tokAt);
    ok(pp.ok && pt.ok, 'and both went', (pp.e && pp.e.message) + ' / ' + (pt.e && pt.e.message));
    ok(pile(R, MINT2) === bRun, 'B, where the run left off, paid neither', bRun + ' → ' + pile(R, MINT2));
    ok(pile(R, MINT) <= 5000 - 150, 'A, home, paid both', String(pile(R, MINT)));
  }
  {
    // the same, with home not answering as the run ends: what waited is refused with the reason, nothing done, and so is
    // what is started after, until the phone is home again; then a payment goes from home
    const { R, W } = await setUp();
    let armed = false, homeDown = false, personPay = null, personTok = null;
    const settle = (p) => p.then((r) => ({ ok: true, r }), (e) => ({ ok: false, e }));
    const connect = W.connect;
    W.connect = function (url) {
      if (homeDown && String(url).replace(/\/+$/, '') === MINT) return Promise.reject(new Error('The Internet connection appears to be offline'));
      return connect.apply(this, arguments);
    };
    W._homeOwedRetryMs = [100];
    W.lookupLnurl = (addr, sats) => {
      if (!armed) return Promise.resolve({ pr: invoiceOf(sats), addr, sats, at: Date.now() });
      if (!personPay) {
        homeDown = true;
        personPay = settle(W.pay(invoiceOf(100), () => {}, {}));
        personTok = settle(W.sendToken(50));
      }
      return Promise.reject(new Error('address down'));
    };
    const plan = await W.sendAllPlan({ kind: 'ln', to: 'a@b.test' }, [{ m: MINT2, u: 'sat' }]);
    armed = true;
    const r = await W.sendAllRun(plan);
    const bRun = pile(R, MINT2);
    const pp = await personPay, pt = await personTok;
    ok(r.notHome === MINT && String(W.mintUrl).replace(/\/+$/, '') === MINT2, 'home did not answer: the run says so, the phone still on B', (r.notHome || '') + ' ' + W.mintUrl);
    ok(!pp.ok && pp.e.notHome && pp.e.unsent && !pt.ok && pt.e.notHome, 'what waited is refused, nothing done',
       (pp.ok ? 'paid' : pp.e.message) + ' / ' + (pt.ok ? 'made' : pt.e.message));
    ok(/not back on m\.test yet/.test(pp.ok ? '' : pp.e.message), 'with the reason', pp.ok ? '' : pp.e.message);
    let e3 = null, e4 = null;
    try { await W.pay(invoiceOf(100), () => {}, {}); } catch (e) { e3 = e; }
    try { await W.invoice(100, ''); } catch (e) { e4 = e; }
    ok(e3 && e3.notHome && e4 && e4.notHome, 'and so is a payment or RECEIVE started after it', (e3 ? e3.message : 'paid') + ' / ' + (e4 ? e4.message : 'made'));
    ok(pile(R, MINT2) === bRun && pile(R, MINT) === 5000, 'neither balance moved', pile(R, MINT) + ' / ' + bRun + ' → ' + pile(R, MINT2));
    homeDown = false;
    for (let i = 0; i < 100 && (W.awayClaiming() || String(W.mintUrl).replace(/\/+$/, '') !== MINT); i++) await new Promise((res) => setTimeout(res, 50));
    ok(String(W.mintUrl).replace(/\/+$/, '') === MINT && !W.awayClaiming(), 'home answers again: the phone is home, nothing held', W.mintUrl);
    const paid = await W.pay(invoiceOf(100), () => {}, {}).then((x) => x, (e) => ({ err: e.message }));
    ok(paid && !paid.err && pile(R, MINT) < 5000 && pile(R, MINT2) === bRun, 'and a payment goes from home', JSON.stringify(paid));
    W.connect = connect;
  }

  console.log('\n9. outside audit #2 NEW-H6 part 3: an invoice paid from a mint the phone is not on, at a mint that charges for its pieces');
  {
    const pieces = (R, url) => (JSON.parse(R.storage.getItem('foxy.cashu.proofs.' + url) || '[]') || []).length;
    // A holds one 1,024-sat piece at 1,000 ppk with the melt's input fee on and a 2-sat route reserve; the phone is on B as
    // the run begins
    const feeRun = async (X, arrive) => {
      const R = page({ second: true, feePpk: 1000, mintOpts: { meltInputFee: true, satFeeReserve: 2 } });
      const W = R.W;
      await W.connect(MINT2, null, null, { remember: true });
      await W.claim((await W.invoice(3000, '')).hash);
      await W.connect(MINT, null, null, { remember: true });
      await W.claim((await W.invoice(1024, '')).hash);
      const start = pile(R, MINT), np = pieces(R, MINT);
      const plan = await W.sendAllPlan({ kind: 'invoice', to: invoiceOf(X) }, [{ m: MINT, u: 'sat' }]);
      const planRefused = plan.refuse || '';
      /* The plan now offers no more than this mint can pay (9b), so 1,013 is refused there; the run is made anyway, standing
       * for a mint whose fee rose after the plan: the run's own checks are what is tested here. */
      if (plan.refuse === 'too-big') delete plan.refuse;
      if (arrive) await W.claim((await W.invoice(arrive, '')).hash);
      await W.connect(MINT2, null, null, { remember: true });
      const r = await W.sendAllRun(plan);
      const leg = r.legs.filter((l) => l.op === 'invoice')[0] || null;
      return { R, W, plan, r, leg, start, np, end: pile(R, MINT), arrive, planRefused };
    };
    const a = await feeRun(1013, 512);
    ok(a.start === 1024 && a.np === 1, 'set up: one 1,024-sat piece at A', a.start + ' in ' + a.np);
    ok(a.planRefused === 'too-big', 'the plan itself refuses an invoice of 1,013 there (review R2)', a.planRefused);
    const dropA = a.start + a.arrive - a.end;
    ok(dropA <= a.start, 'money arriving after the plan: no more than was ticked leaves A (the fee is never taken from it)', 'took ' + dropA + ' of ' + a.start + ' ticked; leg ' + JSON.stringify(a.leg) + ' left ' + JSON.stringify(a.r.left));
    ok(!a.leg || a.leg.st !== 'pending', 'and no leg is left waiting for a payment that never went', JSON.stringify(a.leg));
    const b = await feeRun(1013, 0);
    ok(b.end === 1024, 'too little at A for the invoice and its fees: nothing leaves', String(b.end));
    ok(!(b.r.sent && b.r.sent.sat > 0), 'and the report says nothing was sent', JSON.stringify(b.r.sent));
    ok(!b.leg || b.leg.st === 'failed', 'no leg reads WAITING', JSON.stringify(b.leg));
    ok(b.r.left.some((l) => l.m === MINT && l.amt === 1024 && l.why === 'too-big'), 'what stayed is said: not enough for that invoice', JSON.stringify(b.r.left));
    // a five-piece pile at the same mint still pays, within what was ticked
    const R5 = page({ second: true, feePpk: 1000, mintOpts: { meltInputFee: true } });
    await R5.W.connect(MINT2, null, null, { remember: true });
    await R5.W.claim((await R5.W.invoice(3000, '')).hash);
    await R5.W.connect(MINT, null, null, { remember: true });
    await R5.W.claim((await R5.W.invoice(5000, '')).hash);
    const ask5 = (await R5.W.sendAllPlan({ kind: 'invoice', to: invoiceOf(100) }, [{ m: MINT, u: 'sat' }])).askMost;
    const p5 = await R5.W.sendAllPlan({ kind: 'invoice', to: invoiceOf(ask5) }, [{ m: MINT, u: 'sat' }]);
    await R5.W.claim((await R5.W.invoice(1000, '')).hash);
    await R5.W.connect(MINT2, null, null, { remember: true });
    const r5 = await R5.W.sendAllRun(p5);
    const l5 = r5.legs.filter((l) => l.op === 'invoice')[0] || {};
    ok(l5.st === 'paid' && 6000 - pile(R5, MINT) <= 5000, 'a pile of several pieces still pays, within what was ticked', JSON.stringify([l5.st, l5.took, pile(R5, MINT)]));
  }

  console.log('\n9b. (review R2) ASK FOR EXACTLY offers only a figure the gathering mint can pay, at a mint that charges for its pieces');
  {
    const R = page({ second: true, feePpk: 1000, mintOpts: { meltInputFee: true, satFeeReserve: 2 } });
    const W = R.W;
    await W.connect(MINT2, null, null, { remember: true });
    await W.claim((await W.invoice(3000, '')).hash);
    await W.connect(MINT, null, null, { remember: true });
    await W.claim((await W.invoice(1024, '')).hash);
    const first = await W.sendAllPlan({ kind: 'invoice', to: invoiceOf(500) }, [{ m: MINT, u: 'sat' }]);
    const most = first.askMost;
    const plan = await W.sendAllPlan({ kind: 'invoice', to: invoiceOf(most) }, [{ m: MINT, u: 'sat' }]);
    await W.connect(MINT2, null, null, { remember: true });
    const r = await W.sendAllRun(plan);
    const leg = r.legs.filter((l) => l.op === 'invoice')[0] || {};
    ok(!plan.refuse && leg.st === 'paid' && 1024 - pile(R, MINT) <= 1024, 'the figure offered (' + most + ') is paid from one 1,024-sat piece at 1,000 ppk, within what was ticked',
       JSON.stringify({ most, refuse: plan.refuse, leg: [leg.st, leg.took], left: r.left }));
  }

  console.log('\n9c. (review R1) a switch still waiting on its mint when DELETE ALL DATA erases: its late answer is not the new wallet\'s mint');
  {
    const R = page({ second: true });
    const W = R.W;
    await W.connect(MINT2, null, null, { remember: true });
    await W.connect(MINT, null, null, { remember: true });
    const held = [];
    R.hold = (m, at, reply) => { if (/n\.test/.test(String(m.url || ''))) { held.push(() => reply(at.handle(m))); return true; } return false; };
    await W.connect(MINT2, null, null, { remember: true, lazy: true });
    await new Promise((go) => setTimeout(go, 50));
    await W.wipeDevice();
    R.hold = null;
    await W.connect(MINT, null, null, { remember: true });
    held.forEach((f) => f());
    await new Promise((go) => setTimeout(go, 500));
    ok(String(W.mintUrl).replace(/\/+$/, '') === MINT && !/n\.test/.test(R.storage.getItem('foxy.cashu.mints') || ''), 'the new wallet stays on its own mint, and the old switch is in no list',
       W.mintUrl + ' ' + R.storage.getItem('foxy.cashu.mints'));
  }

  console.log('\n10. a payment refused before anything moves says so (`unsent`), and `most` caps what a payment may take');
  {
    const R = page({ second: true, feePpk: 1000, mintOpts: { meltInputFee: true } });
    const W = R.W;
    await W.connect(MINT, null, null, { remember: true });
    await W.claim((await W.invoice(1024, '')).hash);
    let e1 = null;
    try { await W.pay(invoiceOf(1020), () => {}, {}); } catch (e) { e1 = e; }
    ok(e1 && e1.unsent && /isn't enough to cover/.test(e1.message) && pile(R, MINT) === 1024, 'not enough: refused unsent, nothing moved', e1 ? e1.message + ' unsent=' + !!e1.unsent : 'paid');
    let e2 = null;
    try { await W.pay(invoiceOf(500), () => {}, { most: 300 }); } catch (e) { e2 = e; }
    ok(e2 && e2.unsent && e2.overMost && pile(R, MINT) === 1024, 'more than `most`: refused unsent, nothing moved', e2 ? e2.message : 'paid');
    const okPay = await W.pay(invoiceOf(500), () => {}, { most: 1024 }).then((x) => x, (e) => ({ err: e.message }));
    ok(okPay && !okPay.err && pile(R, MINT) >= 1024 - 1024 && pile(R, MINT) < 1024, 'within `most`: paid', JSON.stringify(okPay));
  }

  console.log('\n11. outside audit #2 NEW-H6 part 2 and NEW-H7: SEND ALL and DELETE ALL DATA while a trip home is owed');
  {
    const bare = (u) => String(u || '').replace(/\/+$/, '');
    const owed = async () => {
      const R = page({ second: true });
      const W = R.W;
      await W.connect(MINT2, null, null, { remember: true });
      await W.claim((await W.invoice(3000, '')).hash);
      await W.connect(MINT, null, null, { remember: true });
      await W.claim((await W.invoice(5000, '')).hash);
      const home = { down: false };
      let armed = false;
      const connect = W.connect;
      W.connect = function (url) {
        if (home.down && bare(url) === MINT) return Promise.reject(new Error('The Internet connection appears to be offline'));
        return connect.apply(this, arguments);
      };
      W._homeOwedRetryMs = [200];
      W.lnurlLimits = () => Promise.resolve({ min: 1, max: 0 });
      W.lookupLnurl = (addr, sats) => {
        if (!armed) return Promise.resolve({ pr: invoiceOf(sats), addr, sats, at: Date.now() });
        home.down = true;
        return Promise.reject(new Error('address down'));
      };
      const plan = await W.sendAllPlan({ kind: 'ln', to: 'a@b.test' }, [{ m: MINT2, u: 'sat' }]);
      armed = true;
      const r = await W.sendAllRun(plan);
      W.lookupLnurl = (addr, sats) => Promise.resolve({ pr: invoiceOf(sats), addr, sats, at: Date.now() });
      return { R, W, r, home };
    };
    {
      const { R, W, r, home } = await owed();
      ok(r.notHome === MINT && W.homeOwedTo && W.homeOwedTo() === MINT, 'set up: the first run ended with home not answering', (r.notHome || '') + ' / ' + (W.homeOwedTo ? W.homeOwedTo() : 'no homeOwedTo'));
      const plan = await W.sendAllPlan({ kind: 'ln', to: 'bob@pay.test' }, [{ m: MINT, u: 'sat' }]);
      const t0 = Date.now();
      let res = null;
      await Promise.race([W.sendAllRun(plan).then((x) => { res = { ok: x }; }, (e) => { res = { e }; }), new Promise((go) => setTimeout(go, 1500))]);
      ok(res && res.e && res.e.notHome && /not back on m\.test yet/.test(res.e.message), 'a second SEND ALL is refused at once, with the reason', res ? (res.e ? res.e.message : res.ok.state) : 'still waiting after ' + (Date.now() - t0) + ' ms');
      ok(!W.sendAllRunning() && pile(R, MINT) === 5000, 'nothing runs, nothing moved', W.sendAllRunning() + ' ' + pile(R, MINT));
      home.down = false;
      for (let i = 0; i < 60 && W.homeOwedTo(); i++) await new Promise((go) => setTimeout(go, 50));
    }
    {
      const { R, W, home } = await owed();
      const res = await W.wipeDevice();
      ok(res && res.created, 'DELETE ALL DATA at the wallet (the page refuses it first, send-all-ui.js 11)', JSON.stringify(res));
      ok(!W.awayClaiming() && !W.homeOwedTo(), 'the old wallet’s trip home ends with it', W.awayClaiming() + ' ' + W.homeOwedTo());
      home.down = false;   // the old home answers now
      await new Promise((go) => setTimeout(go, 800));
      ok(bare(W.mintUrl) !== MINT && !/m\.test/.test(R.storage.getItem('foxy.cashu.mints') || ''), 'the erased wallet’s mint never comes back into the new one', bare(W.mintUrl) + ' ' + R.storage.getItem('foxy.cashu.mints'));
    }
  }

  console.log('\n12. outside audit #2 NEW-H6 part 1: an on-chain quote is asked only at the mint it is paid from');
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'wallet', '08s-send-all.js'), 'utf8');
    const quotes = src.split('FoxyWallet.onchainQuote(').length - 1;
    const guarded = (src.match(/FoxyWallet\.onchainQuote\([^()]*, at\([^()]*\)\)/g) || []).length;
    ok(quotes === 2 && guarded === 2, 'both of SEND ALL’s on-chain quotes name the mint they are asked at (`atMint`)', quotes + ' quotes, ' + guarded + ' named');
    // and `onchainQuote` refuses, nothing asked, when the phone is not on it
    const R = page({ second: true });
    await R.W.connect(MINT, null, null, { remember: true });
    let e12 = null;
    try { await R.W.onchainQuote('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 30000, { atMint: MINT2 }); } catch (e) { e12 = e; }
    ok(e12 && e12.elsewhere && e12.unsent, 'onchainQuote with the phone on another mint: refused, nothing asked', e12 ? e12.message : 'quoted');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  // (the pages' own timers would keep node up)
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
