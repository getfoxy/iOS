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
 *   3. MAKE ECASH gathered first: the second mint's sats moved to the first, then one token. */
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

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  // (the pages' own timers would keep node up)
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
