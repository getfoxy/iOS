'use strict';
/* wake-collect.js — a paid invoice collected in SOMETHING NEW's background run, from what was made with it (Build 34).
 *
 *     node tests/wake-collect.js
 *
 * The keeper (2026-12-10): the 6-hour wake collects a PAID Lightning invoice made after this update, with what was made ready
 * when the invoice was made (build/wallet/08t-prepared-collect.js), and nothing else; and it prefetches what the open needs
 * first (a PAID invoice asked first, a deposit due at once). Cases:
 *
 *   1  made ready: RECEIVE's invoice gets its outputs, signature and keys kept under a hash of its quote, its counter ranges on
 *      its record; not with SOMETHING NEW off, not where the seed would ask for Face ID, not for an invoice with little left
 *   2  collected once: paid, the background run collects it with the seed locked (Face ID on: every seed action refused),
 *      one claim at the mint, one row, the balance up by it, the record and the material gone; run again, and the open's
 *      sweep, collect nothing more; the books add up; the journal has the claim's step done, and no secret
 *   3  the run and a claim at once (the receive screen's watch waking with it): one claim at the mint
 *   4  a cut at each step, recovered at the open with nothing doubled or lost: killed while asking the state; the claim sent and
 *      its answer lost (the mint signed); the answer lost and a second run; after the writes
 *   5  material let go: on ISSUED, on expiry unpaid, with its record gone (the tidy)
 *   7  the review's fixes: a late wake answer after the open recovered is not counted again (H1); the screen still up, and
 *      the open's sweep, say PAID once for what the wake collected (M1); the prepared phase is capped and side by side (M2);
 *      the open restores from every range ever reserved (L1)
 *   8  the second review: P8 the screen up and the wake's answer lost says PAID; P9 one sweep says a late landing once; P7 a
 *      recover under way when the wake lands counts once; L-b a collect at another mint is said there
 *   9  the third review: the open's sweep never waits in line behind a wake's claim (measured); the wake lands under the
 *      proof lock (L3)
 *  10  audit 2026-12-11 H1: at a mint that says NUT-12, the wake's claim answer with no DLEQ proof, or one that does not check,
 *      lands nothing and raises the mint's trouble flag; the open restores the money; a mint without NUT-12 is still collected
 *  11  audit 2026-12-11 H5: an unpaid invoice made ready never holds Replace Seed, a claim the wake sent does; the old seed's
 *      prepared claims and untold collections go with it, and one made ready across a Replace keeps nothing
 *  12  audit 2026-12-11 M13: invoices made at once never pass PREP_KEEP_MOST together
 *  13  review of b34/audit-money M-1: a Replace takes the old seed's unsent prepared ranges off the record, so the new seed's
 *      claim, its answer lost, holds a second Replace, and the open restores the money
 *  14  review L-3: DELETE ALL DATA's wallet side refuses while the proof lock is held, and erases the store only after what
 *      took the lock under the phone's Delete alert has finished
 *  15  review L-6: the erase waits for the proof lock no longer than its cap (30 s; 400 ms here)
 *  16  outside audit #2 NEW-H4: what the wake collected for an invoice a receive screen watches is said PAID by that screen
 *      only, at the walk's end and beside it
 *  17  outside audit #2 OPEN-H9 (b): Foxy to the front mid-wake takes the route in at once (`_newLookEnd`)
 *  18  outside audit #2 M13: room asked before the wake's claim; a claim refused before it left is marked unsent again
 *  19  outside audit #2 H10: a new Ecash ID shown drops the look's next-day REQs on the phone (`lookDrop`), only while on
 *   6  nothing else is collected: an invoice paid with no material is only found, marked for the open, and the open asks it first
 *      (measured: how much sooner it lands); a deposit seen paid is due first at the open
 *
 * What it runs, by name: prepLater, prepSeedQuiet, prepSeedWarm, prepProtection, prepKeep, prepKeyOf, prepKeys, prepGood, prepLoad,
 * prepWipe, prepUnsentMark, prepUnsent, prepUnsentDrop, prepMaking, prepTidy, prepFits, prepOutputs, prepCollect, prepCollectAll, prepPost, prepLand and their constants PREP_KEY,
 * PREP_KEEP_MOST, PREP_RUN_MOST, PREP_LEAST_LEFT_S, PREP_ASK_MS, PREP_HEX64 (08t-prepared-collect.js); newBackground, newLook,
 * newSeenPaid, newSeenDeposit, newOutstanding's order and skip, NEW_PREP_MS (08s-something-new.js); prepToldKeep, prepToldTake,
 * PREP_TOLD_KEY, PREP_TOLD_MOST, prepRuns, recoverAfterClaim, RECOVER_WAIT_MS; liveUnheld's second look (04-lost-answers.js);
 * newLookDrop (08s-something-new.js) as cidVisit and cidShownAgain call it (08e-cashu-id.js), _newLookEnd (21n-something-new.js);
 * the proof lock's claim and recoverIssued sharing a wake's claim, lockedClaim and lockedRecover (99-proof-lock-and-export.js);
 * _sweepQuotesOnce's beside walk for an invoice the wake is claiming (15-receiving.js); recoverIssued's claim lock and outputsEver, the watch's ISSUED word (15-receiving.js); jDropRange and jFlush (08p-journal.js); _sweepQuotesOnce's paidSeen order
 * (15-receiving.js); _onchainDueOf's seenPaid (16a-onchain.js).
 *
 * The real page over a fake mint that wants NUT-20 signatures (tests/harness.js `fakeMint`), the phone's seed actions as
 * `nativePhone` answers them. No real mint, no real money. Fails on 605a4710 (before this change): nothing is made ready
 * and nothing is collected in the background. */
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 240000).unref();
const settle = async (n) => { for (let i = 0; i < (n || 200); i++) await new Promise((r) => setTimeout(r, 0)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (c, key, dflt) => { try { const v = JSON.parse(c.storage.getItem(key)); return v === null ? dflt : v; } catch (e) { return dflt; } };
const quoteRec = (c, id) => read(c, 'foxy.cashu.quotes', []).concat(read(c, 'foxy.cashu.quotes.old', [])).filter((e) => e && e.quote === id)[0] || null;
const rowsOf = (c, id) => read(c, 'foxy.cashu.log', []).filter((e) => e && e.hash === id);
const snapshotOf = (c) => { const o = {}; for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); o[k] = c.storage.getItem(k); } return o; };
const NEW_ON = JSON.stringify({ on: true, asked: true });

/* A page on the shared mint and a phone (`o.phone`, the same one across a relaunch, as its counters are). `o.protection`:
 * how the seed is kept ('none' default, 'device' for Face ID). `o.storage`: a relaunch's store. `o.hold(m, path)`: true to
 * take a mint request away from the page (answered by the test, or never). */
function page(o) {
  const opts = o || {};
  const phone = opts.phone || nativePhone({ words: PHONE_WORDS });
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), opts.lag || 0);
  let ctx = null;
  let mint = opts.mint || null;
  ctx = loadReal({
    storage: opts.storage || { 'foxy.new': NEW_ON },
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const p = new URL(m.url).pathname;
        ctx.asked.push({ method: m.method, path: p, at: Date.now() });
        if (ctx.hold && ctx.hold(m, p)) return;
        const said = ctx.mint.handle(m);
        return ctx.lagMs ? setTimeout(() => w.FoxyWallet._scanResult(m.id, said, null), ctx.lagMs) : reply(w, m.id, said);
      }
      if (m.action === 'seedProtection') return reply(w, m.id, JSON.stringify({ mode: ctx.protection, passcode: true }));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mint) mint = fakeMint(w, Object.assign({ nut20: true, quotesUnpaid: true }, opts.mintOpts || {}));
    },
  });
  ctx.mint = mint;
  ctx.phone = phone;
  ctx.asked = [];
  ctx.hold = opts.hold || null;
  ctx.lagMs = 0;
  ctx.protection = opts.protection || 'none';
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}
// the seed locked, as with Face ID in the background: every seed action refused
const lockSeed = (c) => { c.phone.hooks.unlock = () => false; };
const unlockSeed = (c) => { c.phone.hooks.unlock = null; };
const claims = (c) => c.asked.filter((a) => a.method === 'POST' && a.path === '/v1/mint/bolt11').length;
const proofsSum = (c) => { let n = 0; for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); if (k.indexOf('foxy.cashu.proofs') === 0) n += (read(c, k, []) || []).reduce((s, p) => s + Number(p.amount || 0), 0); } return n; };
const prepMs = [];
async function made(c, sats) {
  const began = Date.now();
  const inv = await c.W.invoice(sats, 'lunch');
  const shown = Date.now();
  for (let i = 0; i < 40 && !c.W._prepLoad(inv.hash); i++) await settle(20);
  if (c.W._prepLoad(inv.hash)) prepMs.push([shown - began, Date.now() - shown]);
  return inv;
}

(async () => {
  /* ---- 1. made ready ---- */
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const inv = await made(A, 1000);
    const m = A.W._prepLoad(inv.hash);
    const rec = quoteRec(A, inv.hash);
    ok(!!m && m.quote === inv.hash && m.outs.reduce((n, x) => n + x.a, 0) === 1000 && /^[0-9a-f]{64,}$/.test(m.sig || '') && m.mint === MINT,
      'RECEIVE\'s invoice is made ready: its outputs (1,000 in all), its NUT-20 signature, its mint', JSON.stringify(m && { n: m.outs.length, sig: !!m.sig, mint: m.mint }));
    const key = A.W._prepKeys()[0] || '';
    ok(A.W._prepKeys().length === 1 && key.indexOf('foxy.cashu.prep.') === 0 && key.indexOf(inv.hash) < 0,
      'kept in the wallet\'s own store under a hash of the quote, never its id', key);
    ok(!!rec && Array.isArray(rec.outputs) && rec.outputs.length === 1 && rec.outputs[0].count === m.outs.length
      && JSON.stringify(rec.outputs[0]) === JSON.stringify(m.rng[0]),
      'its counter ranges are on the invoice\'s record, where recoverIssued reads them', JSON.stringify(rec && rec.outputs));
    ok(Object.keys(m.keys).every((a) => A.mint.pubs[a] === m.keys[a]), 'with the keyset\'s public keys for its amounts');

    // SOMETHING NEW off: nothing made ready
    const B = page({ storage: {} });
    await B.W.connect(MINT, null, null, { remember: true });
    const invB = await B.W.invoice(500, '');
    await settle(200);
    ok(B.W._prepKeys().length === 0, 'with SOMETHING NEW off, nothing is made ready');

    // Face ID on and the seed not in hand this visit: nothing made ready, and nothing asked of the person
    const C = page({ protection: 'device' });
    await C.W.connect(MINT, null, null, { remember: true });
    C.W._resumed(10);   // a trip away: the secrets of before are gone
    let asked = 0;
    // (only what making it ready would ask: the invoice's own quote key pool is the phone's as before)
    C.phone.hooks.unlock = (action) => { if (action === 'counterReserve' || action === 'counterReserveAt') asked += 1; return true; };
    const invC = await C.W.invoice(700, '');
    await settle(200);
    ok(C.W._prepKeys().length === 0 && asked === 0, 'Face ID on and the seed not read this visit: nothing made ready, and no Face ID asked',
      'kept ' + C.W._prepKeys().length + ', asked ' + asked);
    // the seed read this visit (a claim reserved counters): the next invoice is made ready
    C.phone.hooks.unlock = null;
    C.mint.payQuote(invC.hash);
    await C.W.sweepQuotes();
    const invC2 = await made(C, 750);
    ok(!!C.W._prepLoad(invC2.hash), 'Face ID on, the seed read this visit already: made ready');

    // little time left: not made ready
    const recShort = Object.assign({}, quoteRec(A, inv.hash), { quote: 'short-one', expiry: Math.floor(Date.now() / 1000) + 300 });
    ok(await A.W._prepLater({ prepareMint: () => { throw new Error('should not be asked'); } }, recShort) === false,
      'an invoice with under ten minutes left is not made ready');
    void invB;
  }

  /* ---- 2. collected once, with the seed locked ---- */
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    lockSeed(A);
    const issued0 = A.mint.issuedSats();
    const out = await A.W.newBackground({ ms: 20000 });
    ok(out.collected === 1 && out.found.indexOf('q:' + inv.hash) >= 0, 'paid, the background run collects it, with the seed locked (Face ID on)', JSON.stringify(out));
    ok(claims(A) === 1 && A.mint.issuedSats() - issued0 === 1000, 'one claim at the mint, for 1,000', 'claims ' + claims(A));
    ok(proofsSum(A) - before === 1000, 'the balance is up by 1,000', String(proofsSum(A) - before));
    const rows = rowsOf(A, inv.hash);
    ok(rows.length === 1 && rows[0].settled === true && rows[0].sats === 1000 && rows[0].dir === 'in', 'one row, the payment', JSON.stringify(rows));
    ok(!quoteRec(A, inv.hash) && !A.W._prepLoad(inv.hash) && A.W._prepKeys().length === 0, 'the record and the material are gone');
    const out2 = await A.W.newBackground({ ms: 20000 });
    ok(out2.collected === 0 && claims(A) === 1, 'run again: nothing more is claimed', JSON.stringify(out2));
    unlockSeed(A);
    await A.W.sweepQuotes();
    ok(claims(A) === 1 && proofsSum(A) - before === 1000 && rowsOf(A, inv.hash).length === 1, 'the open\'s sweep: nothing doubled');
    // the journal: the claim's step, done, and none of the material in it
    let jtext = '';
    for (let i = 0; i < A.storage.length; i++) { const k = A.storage.key(i); if (k.indexOf('foxy.journal') === 0) jtext += A.storage.getItem(k); }
    const steps = [...jtext.matchAll(/"k":"step"[^}]*"op":"mint"/g)].length;
    if (process.env.FOXY_DEBUG_J) console.log(jtext.slice(-3000));
    ok(steps >= 1 && /"k":"done"[^}]*"ok":true[^}]*"sigs":\d/.test(jtext), 'the journal has the claim\'s step before it left, and done after', 'steps ' + steps);
    ok(jtext.indexOf(inv.hash) < 0, 'the journal never names the quote (a hash instead)');
  }

  /* ---- 3. the run and a claim at once ---- */
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 800);
    A.mint.payQuote(inv.hash);
    A.lagMs = 30;
    const [o1, got2] = await Promise.all([A.W.newBackground({ ms: 20000 }), wait(40).then(() => A.W.claim(inv.hash).catch((e) => 'refused: ' + e.message))]);
    await settle(100);
    ok(claims(A) === 1 && proofsSum(A) - before === 800 && rowsOf(A, inv.hash).length === 1,
      'the run and the screen\'s claim at once: one claim at the mint, 800 once', 'claims ' + claims(A) + ' got ' + got2 + ' ' + JSON.stringify(o1));
  }

  /* ---- 4. a cut at each step ---- */
  const cut = async (name, holdWhen, after) => {
    const phone = nativePhone({ words: PHONE_WORDS });
    const A = page({ phone });
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    const issued0 = A.mint.issuedSats();
    let snap = null;
    A.hold = (m, p) => {
      const hit = holdWhen(m, p);
      if (!hit) return false;
      // the page is killed here: the store is as it is on disk (every gated request waits for what came before it)
      snap = snapshotOf(A);
      if (hit === 'mint-acts') A.mint.handle(m);   // the mint signs, the answer never comes back
      return true;
    };
    lockSeed(A);
    const out = await A.W.newBackground({ ms: 6000 });
    if (after === 'done') snap = snapshotOf(A);
    ok(!!snap, name + ': the cut happened', JSON.stringify(out));
    // the open: a page from what is on disk, the same phone and mint, the seed in hand
    unlockSeed(A);
    const B = page({ phone, mint: A.mint, storage: snap });
    await B.W.connect(MINT, null, null, { remember: true });
    await B.W.sweepQuotes();
    await settle(100);
    if (after === 'second') {
      // a second run on the same page first: the mint says ISSUED, the material goes, nothing is sent
      const C = page({ phone, mint: A.mint, storage: snap });
      await C.W.connect(MINT, null, null, { remember: true });
      lockSeed(C);
      const o2 = await C.W.newBackground({ ms: 10000 });
      ok(claims(C) === 0 && !C.W._prepLoad(inv.hash), name + ': a second run sends nothing and lets the material go', JSON.stringify(o2));
    }
    const gained = proofsSum(B) - before;
    const got = A.mint.issuedSats() - issued0;
    ok(gained === 1000 && got === 1000 && rowsOf(B, inv.hash).length === 1 && !quoteRec(B, inv.hash),
      name + ': recovered at the open, 1,000 once, one row, nothing doubled or lost',
      'gained ' + gained + ', mint issued ' + got + ', rows ' + rowsOf(B, inv.hash).length + ', record ' + !!quoteRec(B, inv.hash));
    // and asked again: nothing more
    await B.W.sweepQuotes();
    ok(proofsSum(B) - before === 1000, name + ': a second open adds nothing');
  };
  await cut('killed while asking the state', (m, p) => /\/v1\/mint\/quote\/bolt11\//.test(p));
  await cut('the claim sent, the mint signed, its answer lost', (m, p) => p === '/v1/mint/bolt11' && 'mint-acts');
  await cut('the claim sent and lost, then a second run', (m, p) => p === '/v1/mint/bolt11' && 'mint-acts', 'second');
  await cut('killed after the writes', () => false, 'done');

  /* ---- 5. material let go ---- */
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    // ISSUED by the open (claimed while Foxy was in front): the record goes with the claim, and the material with it
    const inv = await made(A, 300);
    A.mint.payQuote(inv.hash);
    await A.W.sweepQuotes();
    ok(!quoteRec(A, inv.hash) && !A.W._prepLoad(inv.hash), 'claimed at the open: the material goes with the record');
    // expired and unpaid: the run lets it go
    const inv2 = await made(A, 400);
    const key = A.W._prepKeys()[0];
    const m = JSON.parse(A.storage.getItem(key));
    m.exp = Math.floor(Date.now() / 1000) - 600;
    A.storage.setItem(key, JSON.stringify(m));
    A.mint.quotes[inv2.hash].expiry = m.exp;
    await A.W.newBackground({ ms: 10000 });
    ok(!A.W._prepLoad(inv2.hash) && claims(A) === 1, 'expired unpaid: the run lets the material go, and claims nothing');
    // its record gone some other way: the tidy lets it go
    const inv3 = await made(A, 500);
    A.storage.setItem('foxy.cashu.quotes', JSON.stringify(read(A, 'foxy.cashu.quotes', []).filter((e) => e.quote !== inv3.hash)));
    A.W._prepTidy();
    ok(!A.W._prepLoad(inv3.hash), 'with its record gone, the tidy lets it go');
    // ISSUED seen by the run (another phone, or the open, took it): let go, nothing sent
    const inv4 = await made(A, 600);
    A.mint.payQuote(inv4.hash);
    A.mint.quotes[inv4.hash].state = 'ISSUED';
    const n0 = claims(A);
    await A.W.newBackground({ ms: 10000 });
    ok(!A.W._prepLoad(inv4.hash) && claims(A) === n0 && !!quoteRec(A, inv4.hash), 'ISSUED: let go, nothing sent, the record left for the open\'s recoverIssued');
  }

  /* ---- 6. nothing else is collected; the open asks what the look saw first ---- */
  {
    const A = page({ storage: {} });   // SOMETHING NEW off while the invoices are made: none is made ready
    await A.W.connect(MINT, null, null, { remember: true });
    const first = await A.W.invoice(900, 'old one');
    const others = [];
    for (let i = 0; i < 6; i++) others.push(await A.W.invoice(100 + i, ''));
    await settle(100);
    A.storage.setItem('foxy.new', NEW_ON);
    A.mint.payQuote(first.hash);
    const before = proofsSum(A);
    const out = await A.W.newBackground({ ms: 20000 });
    ok(out.collected === 0 && claims(A) === 0 && out.found.indexOf('q:' + first.hash) >= 0 && proofsSum(A) === before,
      'an invoice paid with nothing made ready is found, never collected in the background', JSON.stringify(out));
    ok(Number((quoteRec(A, first.hash) || {}).paidSeen) > 0, 'and marked for the open');
    // the open: each question takes 300 ms, as over Tor; the paid one is asked first
    A.asked = [];
    A.lagMs = 300;
    const t0 = Date.now();
    let landed = 0;
    const poll = setInterval(() => { if (!landed && proofsSum(A) > before) landed = Date.now() - t0; }, 10);
    await A.W.sweepQuotes();
    for (let i = 0; i < 500 && !landed; i++) await wait(20);
    clearInterval(poll);
    const gets = A.asked.filter((a) => a.method === 'GET' && /\/v1\/mint\/quote\/bolt11\//.test(a.path)).map((a) => a.path.split('/').pop());
    ok(gets[0] === first.hash && proofsSum(A) - before === 900, 'the open asks the paid one first and collects it', gets.slice(0, 3).join(','));
    // the same open without the mark, for the measure
    const Z = page({ storage: {} });
    await Z.W.connect(MINT, null, null, { remember: true });
    const zfirst = await Z.W.invoice(900, 'old one');
    for (let i = 0; i < 6; i++) await Z.W.invoice(100 + i, '');
    Z.mint.payQuote(zfirst.hash);
    const zbefore = proofsSum(Z);
    Z.lagMs = 300;
    const z0 = Date.now();
    let zlanded = 0;
    const zpoll = setInterval(() => { if (!zlanded && proofsSum(Z) > zbefore) zlanded = Date.now() - z0; }, 10);
    await Z.W.sweepQuotes();
    for (let i = 0; i < 500 && !zlanded; i++) await wait(20);
    clearInterval(zpoll);
    console.log('MEASURE  the open, 7 invoices, 300 ms a question: the paid one lands after ' + landed + ' ms with the wake\'s mark, '
      + zlanded + ' ms without');
    ok(landed > 0 && zlanded > 0 && landed < zlanded, 'the mark makes the money land sooner at the open', landed + ' vs ' + zlanded);
  }

  /* ---- 7. review fixes (REVIEW-wake-collect.md) ---- */
  // H1: the wake's claim sent (the mint signs), the open's sweep comes while its answer is on the way, then the answer lands
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    let held = null;
    A.hold = (m, p) => { if (p === '/v1/mint/bolt11' && !held) { held = { m, said: A.mint.handle(m) }; return true; } return false; };
    lockSeed(A);
    const run = A.W.newBackground({ ms: 20000 });
    for (let i = 0; i < 300 && !held; i++) await wait(10);
    unlockSeed(A);
    await A.W.sweepQuotes();
    await settle(200);
    const mid = proofsSum(A) - before;
    A.W._scanResult(held.m.id, held.said, null);
    await run;
    await settle(200);
    await A.W.sweepQuotes();
    await settle(100);
    const rows = rowsOf(A, inv.hash).filter((r) => r.dir === 'in' && r.settled);
    ok(proofsSum(A) - before === 1000 && rows.length === 1,
      'H1: the open\'s sweep while the wake\'s claim is out, then its answer: 1,000 once, one row', 'mid ' + mid + ' end ' + (proofsSum(A) - before) + ' rows ' + rows.length);
  }
  // H1, the other order: the open recovers first (the wake's claim given up), then the wake's answer arrives late
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    let held = null;
    A.hold = (m, p) => { if (p === '/v1/mint/bolt11' && !held) { held = { m, said: A.mint.handle(m) }; return true; } return false; };
    lockSeed(A);
    const out = await A.W.newBackground({ ms: 6000 });   // the claim's wait ends with no answer
    unlockSeed(A);
    await A.W.sweepQuotes();
    await settle(200);
    const mid = proofsSum(A) - before;
    A.W._scanResult(held.m.id, held.said, null);   // the answer, long after
    await settle(300);
    const rows = rowsOf(A, inv.hash).filter((r) => r.dir === 'in' && r.settled);
    ok(mid === 1000 && proofsSum(A) - before === 1000 && rows.length === 1,
      'H1: the open recovered it, then the wake\'s answer came: nothing added, one row', 'mid ' + mid + ' end ' + (proofsSum(A) - before) + ' rows ' + rows.length + ' ' + JSON.stringify(out));
  }
  // M1: the receive screen's watch still up when the wake collects: it says PAID once; and the open's sweep says it once
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const inv = await made(A, 900);
    const told = [];
    const stop = A.W.watch(inv.hash, (r) => told.push(r), { early: true, onExpired: () => {} });
    await wait(300);
    A.mint.payQuote(inv.hash);
    lockSeed(A);
    const o = await A.W.newBackground({ ms: 20000 });
    unlockSeed(A);
    for (let i = 0; i < 100 && !told.length; i++) await wait(100);
    if (typeof stop === 'function') stop();
    ok(o.collected === 1 && told.length === 1 && Number(told[0].sats || told[0].amount) === 900,
      'M1: the receive screen still up says PAID once for money the wake collected', JSON.stringify(told) + ' ' + JSON.stringify(o));
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    await A.W.sweepQuotes();
    ok(swept.length === 0, 'and the open\'s sweep does not say it again', JSON.stringify(swept));
    // no screen up: the open's sweep says it, once
    const inv2 = await made(A, 700);
    A.mint.payQuote(inv2.hash);
    lockSeed(A);
    await A.W.newBackground({ ms: 20000 });
    unlockSeed(A);
    swept = [];
    await A.W.sweepQuotes();
    await A.W.sweepQuotes();
    ok(swept.length === 1 && swept[0].quote === inv2.hash && swept[0].amount === 700,
      'M1: with no screen up, the open\'s sweep says the money the wake collected, once', JSON.stringify(swept));
  }
  // M2: sixteen prepared and unpaid, 1.5 s a question: the look still runs and finds an older paid invoice, within the run
  {
    const A = page({ storage: {} });
    await A.W.connect(MINT, null, null, { remember: true });
    const old = await A.W.invoice(1234, 'older');
    await settle(100);
    A.storage.setItem('foxy.new', NEW_ON);
    for (let i = 0; i < 16; i++) await made(A, 100 + i);
    A.mint.payQuote(old.hash);
    A.lagMs = 1500;
    const t0 = Date.now();
    const o = await A.W.newBackground({ ms: 22000 });
    const ms = Date.now() - t0;
    console.log('MEASURE  16 prepared and unpaid at 1.5 s a question: the run took ' + ms + ' ms, ' + o.checks + ' questions');
    ok(o.found.indexOf('q:' + old.hash) >= 0 && ms < 22000 + 1500,
      'M2: the prepared phase is capped and side by side: the look still finds the older paid invoice in time', ms + ' ms ' + JSON.stringify({ found: o.found, cut: o.cut }));
  }
  // L1: a claim's list written over the prepared ranges; the wake's answer lost: the open still restores from every range ever reserved
  {
    const phone = nativePhone({ words: PHONE_WORDS });
    const A = page({ phone });
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    // a claim that read the record before the prepared ranges were written puts its own list there (one range of no use)
    const recs = read(A, 'foxy.cashu.quotes', []).map((r) => (r.quote === inv.hash
      ? Object.assign({}, r, { outputs: [{ keysetId: r.outputs[0].keysetId, start: r.outputs[0].start + 500, count: 3 }] }) : r));
    A.storage.setItem('foxy.cashu.quotes', JSON.stringify(recs));
    let snap = null;
    A.hold = (m, p) => { if (p === '/v1/mint/bolt11') { snap = snapshotOf(A); A.mint.handle(m); return true; } return false; };
    lockSeed(A);
    await A.W.newBackground({ ms: 6000 });
    unlockSeed(A);
    const B = page({ phone, mint: A.mint, storage: snap });
    await B.W.connect(MINT, null, null, { remember: true });
    await B.W.sweepQuotes();
    await settle(100);
    ok(proofsSum(B) - before === 1000 && rowsOf(B, inv.hash).length === 1, 'L1: the prepared ranges written over: the open restores 1,000 once from every range ever reserved',
      String(proofsSum(B) - before));
  }

  /* ---- 8. second review (REVIEW-wake-collect-fix.md): one sweep only, no extra sweep to hide a late word ---- */
  // P8: the receive screen up while the wake's claim is out and its answer never comes: the screen says PAID, once
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 900);
    const told = [];
    let post = null;
    A.hold = (m, p) => { if (p === '/v1/mint/bolt11' && !post) { A.mint.handle(m); post = m; return true; } return false; };
    A.mint.payQuote(inv.hash);
    lockSeed(A);
    const run = A.W.newBackground({ ms: 6000 });
    for (let i = 0; i < 300 && !post; i++) await wait(10);
    unlockSeed(A);
    const stop = A.W.watch(inv.hash, (r) => told.push(r), { early: true });
    await run;
    for (let i = 0; i < 300 && !told.length; i++) await wait(50);
    if (typeof stop === 'function') stop();
    ok(told.length === 1 && proofsSum(A) - before === 900 && !quoteRec(A, inv.hash),
      'P8: the screen up, the wake\'s answer never comes: the screen says PAID, 900 in, once', 'told ' + JSON.stringify(told) + ' gained ' + (proofsSum(A) - before));
  }
  // P9: the open's one sweep while the wake's claim is out, then its answer lands: said once, by that sweep
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    let held = null;
    A.hold = (m, p) => { if (p === '/v1/mint/bolt11' && !held) { held = { m, said: A.mint.handle(m) }; return true; } return false; };
    lockSeed(A);
    const run = A.W.newBackground({ ms: 20000 });
    for (let i = 0; i < 300 && !held; i++) await wait(10);
    unlockSeed(A);
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    const sweep = A.W.sweepQuotes();
    await wait(300);
    A.W._scanResult(held.m.id, held.said, null);   // the answer lands while the sweep waits for it
    await sweep; await run; await settle(300);
    ok(swept.length === 1 && swept[0].quote === inv.hash && proofsSum(A) - before === 1000 && rowsOf(A, inv.hash).length === 1
      && A.storage.getItem('foxy.new.collected') === null,
      'P9: the open\'s one sweep while the wake\'s claim is out: the money is said once, 1,000 once, no note left', JSON.stringify(swept) + ' gained ' + (proofsSum(A) - before));
  }
  // P7: recoverIssued under way when the wake's answer lands (during its checkstate, then its restore): 1,000 once
  for (const variant of ['checkstate', 'restore']) {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    const H = {};
    let stage = 'rget';
    A.hold = (m, p) => {
      if (stage === 'rget' && m.method === 'GET' && p.indexOf('/v1/mint/quote/bolt11/') === 0) { H.rget = m; stage = 'wake'; return true; }
      if (stage === 'wake' && p === '/v1/mint/bolt11') { H.post = { m, said: A.mint.handle(m) }; stage = 'after'; return true; }
      if (stage === 'after' && p === '/v1/' + variant) { H.late = m; return true; }
      return false;
    };
    const rec = A.W.recoverIssued(inv.hash);
    for (let i = 0; i < 300 && !H.rget; i++) await wait(10);
    const run = A.W.newBackground({ ms: 20000 });
    for (let i = 0; i < 300 && !H.post; i++) await wait(10);
    A.W._scanResult(H.rget.id, A.mint.handle(H.rget), null);
    for (let i = 0; i < 300 && !H.late; i++) await wait(10);
    // the wake's answer lands while the recover's request is out; then that request is answered, and only then is either waited for
    // (the wake files its money under the proof lock, which the recover holds: waited for first, the two stalled 30 s, review L4)
    A.W._scanResult(H.post.m.id, H.post.said, null);
    await settle(50);
    const midHeld = proofsSum(A) - before;
    if (H.late) A.W._scanResult(H.late.id, A.mint.handle(H.late), null);
    const t7 = Date.now();
    await rec; await run; await settle(200);
    ok(Date.now() - t7 < 5000 && midHeld === 0, 'P7 (' + variant + '): the wake\'s landing waits for the recover holding the lock, and nothing stalls',
      'waited ' + (Date.now() - t7) + ' ms, gained ' + midHeld + ' while the recover held the lock');
    ok(proofsSum(A) - before === 1000 && rowsOf(A, inv.hash).filter((r) => r.dir === 'in' && r.settled).length === 1,
      'P7 (' + variant + '): a recover under way when the wake\'s answer lands: 1,000 once, one row', 'gained ' + (proofsSum(A) - before));
  }
  // L-b: what the wake collected at another mint is said at that mint, never as money at home
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    A.storage.setItem('foxy.new.collected', JSON.stringify([
      { quote: 'q-away', unit: 'sat', n: 300, mint: 'https://other.test', at: Date.now() },
      { quote: 'q-home', unit: 'sat', n: 200, mint: MINT, at: Date.now() }]));
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    await A.W.sweepQuotes();
    const away = swept.find((x) => x.quote === 'q-away') || {};
    const home = swept.find((x) => x.quote === 'q-home') || {};
    ok(away.away === true && away.awayAt === 'https://other.test' && away.mint === 'https://other.test' && !home.away && home.amount === 200,
      'L-b: a wake collect at another mint is said at that mint; one at home as at home', JSON.stringify(swept));
  }

  /* ---- home's MONEY FOUND for what the wake collected (b34/hc-followup) ---- */
  // HC1: the wake's note is MONEY FOUND on the next opening, and let go as landed, once, when the sweep tells it (RECEIVED)
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    A.storage.setItem('foxy.new.collected', JSON.stringify([
      { quote: 'q-away', unit: 'sat', n: 300, mint: 'https://other.test', at: Date.now() },
      { quote: 'q-home', unit: 'sat', n: 200, mint: MINT, at: Date.now() }]));
    const f0 = A.W.moneyFound();
    ok(f0.sat === 500, 'HC1: what the wake collected is MONEY FOUND on the next opening (500)', JSON.stringify(f0));
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    await A.W.sweepQuotes();
    const f1 = A.W.moneyFound();
    ok(swept.length === 2 && f1.sat === 0 && f1.landed === f0.landed + 2 && f1.landedSat === f0.landedSat + 500,
      'HC1: told by the sweep (RECEIVED as usual): let go as landed, once each, with what it brought', JSON.stringify([f0, f1, swept.length]));
    await A.W.sweepQuotes();
    ok(A.W.moneyFound().landed === f1.landed, 'HC1: and not again at the next sweep', JSON.stringify(A.W.moneyFound()));
  }
  // HC2: an invoice settled beside the walk while the wake's claim is out: MONEY FOUND while it settles, never twice, let go once
  for (const ending of ['lands', 'fails']) {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    let held = null;
    A.hold = (m, p) => { if (p === '/v1/mint/bolt11' && !held) { held = { m, said: A.mint.handle(m) }; return true; } return false; };
    lockSeed(A);
    const run = A.W.newBackground({ ms: 20000 });
    for (let i = 0; i < 300 && !held; i++) await wait(10);
    unlockSeed(A);
    const seen = [];
    A.W._onArriving = () => seen.push(A.W.moneyFound().sat);
    const f0 = A.W.moneyFound();
    const sweep = A.W.sweepQuotes();
    await wait(300);
    const during = A.W.moneyFound().sat;
    if (ending === 'lands') A.W._scanResult(held.m.id, held.said, null);
    else A.W._scanResult(held.m.id, null, 'The request timed out.');
    await sweep; await run; await settle(400);
    const f1 = A.W.moneyFound();
    ok(during === 1000 && Math.max(0, ...seen) <= 1000, 'HC2 (' + ending + '): settled beside the walk: MONEY FOUND 1,000 while it settles, never counted twice',
      during + ' ' + JSON.stringify(seen));
    ok(f1.sat === 0 && f1.usd === 0 && f1.unknown === 0, 'HC2 (' + ending + '): and let go once it is settled, never left found for good', JSON.stringify(f1));
    if (ending === 'lands') ok(f1.landedSat - f0.landedSat === 1000, 'HC2 (lands): counted as landed once, 1,000 (home holds it for its RECEIVED)', JSON.stringify([f0, f1]));
    await A.W.sweepQuotes(); await settle(200);
    const f2 = A.W.moneyFound();
    ok(f2.sat === 0 && f2.landed === f1.landed, 'HC2 (' + ending + '): nothing found or let go again after', JSON.stringify([f1, f2]));
  }

  // HC3: the walk asks first (PAID), the wake's claim starts before the walk's, and the walk's claim shares it: landed once, 1,000
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    let ask = null, post = null;
    A.hold = (m, p) => {
      if (!ask && m.method === 'GET' && p === '/v1/mint/quote/bolt11/' + inv.hash) { ask = { m, said: A.mint.handle(m) }; return true; }
      if (p === '/v1/mint/bolt11' && !post) { post = { m, said: A.mint.handle(m) }; return true; }
      return false;
    };
    const f0 = A.W.moneyFound();
    const sweep = A.W.sweepQuotes();
    for (let i = 0; i < 300 && !ask; i++) await wait(10);
    lockSeed(A);
    const run = A.W.newBackground({ ms: 20000 });
    for (let i = 0; i < 300 && !post; i++) await wait(10);
    unlockSeed(A);
    A.W._scanResult(ask.m.id, ask.said, null);
    await wait(300);
    const during = A.W.moneyFound().sat;
    A.W._scanResult(post.m.id, post.said, null);
    await sweep; await run; await settle(400);
    const f1 = A.W.moneyFound();
    ok(!!ask && !!post && during === 1000 && proofsSum(A) - before === 1000 && f1.sat === 0
      && f1.landed - f0.landed === 1 && f1.landedSat - f0.landedSat === 1000,
      'HC3: the walk\'s claim shares the wake\'s: MONEY FOUND 1,000, then landed once, 1,000 (never 2,000 in the hold)',
      during + ' ' + (proofsSum(A) - before) + ' ' + JSON.stringify([f0, f1]));
  }

  /* ---- 9. third review (REVIEW-wake-collect-fix2.md) ---- */
  // M1: the open's sweep while a wake's claim is out: a second paid invoice after it lands at once, and the sweep is not held
  {
    const A = page({ storage: {} });
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const other = await A.W.invoice(777, 'second');       // not made ready (SOMETHING NEW off when it was made)
    await settle(50);
    A.storage.setItem('foxy.new', NEW_ON);
    const inv = await made(A, 1000);                       // made ready; newer, so first in the list
    A.mint.payQuote(inv.hash);
    A.mint.payQuote(other.hash);
    let post = null;
    A.hold = (m, p) => { if (p === '/v1/mint/bolt11' && !post) { A.mint.handle(m); post = m; return true; } return false; };
    lockSeed(A);
    const run = A.W.newBackground({ ms: 20000 });
    for (let i = 0; i < 300 && !post; i++) await wait(10);
    unlockSeed(A);
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    const t0 = Date.now();
    let landed = 0;
    const poll = setInterval(() => { if (!landed && proofsSum(A) - before >= 777) landed = Date.now() - t0; }, 10);
    await A.W.sweepQuotes();
    const sweepMs = Date.now() - t0;
    for (let i = 0; i < 300 && !landed; i++) await wait(10);
    clearInterval(poll);
    console.log('MEASURE  the open\'s sweep with a wake claim out: the second paid invoice landed after ' + landed + ' ms, the sweep returned after ' + sweepMs + ' ms');
    ok(landed > 0 && landed < 2000 && sweepMs < 2000, 'M1 (3rd): a second paid invoice after a wake claim still out lands at once, and the sweep is not held',
      'landed ' + landed + ' ms, sweep ' + sweepMs + ' ms');
    await run;
    for (let i = 0; i < 600 && proofsSum(A) - before < 1777; i++) await wait(50);
    await settle(100);
    ok(proofsSum(A) - before === 1777 && rowsOf(A, inv.hash).filter((r) => r.settled).length === 1
      && swept.filter((x) => x.quote === inv.hash).length === 1 && swept.filter((x) => x.quote === other.hash).length === 1,
      'and the wake\'s invoice is restored once its claim gives up, and each is said once', (proofsSum(A) - before) + ' ' + JSON.stringify(swept.map((x) => x.quote.slice(-2))));
  }
  // L3: the wake files its money under the proof lock: while a locked call holds it, the landing waits; then it lands
  {
    const A = page({ storage: {} });
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const holder = await A.W.invoice(300, 'holds the lock');
    await settle(50);
    A.storage.setItem('foxy.new', NEW_ON);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    let post = null, held = null;
    A.hold = (m, p) => {
      if (p === '/v1/mint/bolt11' && !post) { post = { m, said: A.mint.handle(m) }; return true; }
      if (!held && m.method === 'GET' && p === '/v1/mint/quote/bolt11/' + holder.hash) { held = m; return true; }
      return false;
    };
    lockSeed(A);
    const run = A.W.newBackground({ ms: 20000 });
    for (let i = 0; i < 300 && !post; i++) await wait(10);
    // a locked call (a restore's question) takes the proof lock and waits on the mint
    const rec = A.W.recoverIssued(holder.hash);
    for (let i = 0; i < 300 && !held; i++) await wait(10);
    A.W._scanResult(post.m.id, post.said, null);
    await wait(300);
    const whileHeld = proofsSum(A) - before;
    A.W._scanResult(held.id, A.mint.handle(held), null);
    await rec; await run; await settle(200);
    unlockSeed(A);
    ok(whileHeld === 0 && proofsSum(A) - before === 1000 && rowsOf(A, inv.hash).length === 1,
      'L3: the wake\'s landing waits while a locked call holds the proof lock, then lands once', 'while held ' + whileHeld + ', after ' + (proofsSum(A) - before));
  }

  /* ---- 10. b34/receive-speed's review M1: the open's sweep tells what the wake collected as it begins ---- */
  // M1a: the receive screen up on the invoice across the wake, its question held until the open's sweep has begun: the
  // sweep leaves the wake's note to that screen, which says PAID once (the reviewer's rv-screen-race)
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    await A.W.invoice(300, 'other');
    const inv = await made(A, 900);
    const told = [];
    let block = true; const queued = [];
    A.hold = (m, p) => {
      if (block && m.method === 'GET' && p.indexOf('/v1/mint/quote/bolt11/') === 0) { queued.push(m); return true; }
      return false;
    };
    A.mint.payQuote(inv.hash);
    block = false;
    lockSeed(A);
    await A.W.newBackground({ ms: 20000 });
    unlockSeed(A);
    block = true; A.lagMs = 400;
    const stop = A.W.watch(inv.hash, (r) => told.push(r), { early: true, onExpired: () => {} });
    await wait(50);
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    const sw = A.W.sweepQuotes();
    await wait(20);
    block = false;
    queued.splice(0).forEach((m) => { const mine = m.url.indexOf(inv.hash) >= 0; setTimeout(() => A.W._scanResult(m.id, A.mint.handle(m), null), mine ? 0 : 1400); });
    await sw;
    for (let i = 0; i < 60 && !told.length; i++) await wait(100);
    await wait(300);
    if (typeof stop === 'function') stop();
    A.lagMs = 0;
    const said = told.length + swept.filter((x) => x.quote === inv.hash).length;
    ok(told.length === 1 && Number(told[0].amount) === 900 && said === 1 && proofsSum(A) - before === 900 && rowsOf(A, inv.hash).length === 1,
      'M1a (b34/receive-speed): the screen up across the wake, the open\'s sweep first: the screen says PAID once, 900 once',
      JSON.stringify({ told, swept: swept.map((x) => x.quote.slice(-4)), gained: proofsSum(A) - before }));
  }
  // M1b: the note already told by the sweep (no screen up then), the screen's watch afterwards sees ISSUED with nothing to add:
  // PAID from the invoice's own row, once, and a second watch on it says nothing
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 800);
    A.mint.payQuote(inv.hash);
    lockSeed(A);
    await A.W.newBackground({ ms: 20000 });
    unlockSeed(A);
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    await A.W.sweepQuotes();
    const told = [], told2 = [];
    const stop = A.W.watch(inv.hash, (r) => told.push(r), { early: true, onExpired: () => {} });
    for (let i = 0; i < 60 && !told.length; i++) await wait(50);
    await wait(200);
    if (typeof stop === 'function') stop();
    const stop2 = A.W.watch(inv.hash, (r) => told2.push(r), { early: true, onExpired: () => {} });
    await wait(600);
    if (typeof stop2 === 'function') stop2();
    ok(swept.filter((x) => x.quote === inv.hash).length === 1 && told.length === 1 && Number(told[0].amount) === 800 && told2.length === 0
      && proofsSum(A) - before === 800 && rowsOf(A, inv.hash).length === 1,
      'M1b (b34/receive-speed): the note told already, the screen\'s watch sees ISSUED: PAID from its row once, never a second time, 800 once',
      JSON.stringify({ told, told2, swept: swept.length, gained: proofsSum(A) - before }));
  }

  /* ---- 6b. a deposit the look saw paid: due at once at the open, whatever its pacing ---- */
  {
    const J = page({ mintOpts: { onchain: true } });
    await J.W.connect(MINT, null, null, { remember: true });
    await J.W.primeQuoteKeys();
    const addr = await J.W.onchainAddress();
    // made two hours ago: asked every quarter hour; asked a moment ago, it is not due
    const aged = (checked) => J.storage.setItem('foxy.cashu.onchain', JSON.stringify(read(J, 'foxy.cashu.onchain', []).map((r) => (r.quote === addr.quote
      ? Object.assign({}, r, { at: Date.now() - 7200000, shown: Date.now() - 7200000, checked }) : r))));
    aged(Date.now());
    ok(J.W.onchainDuePass().here.length === 0, 'an address asked a moment ago is not due by its pacing');
    // last asked twenty minutes ago: the look asks it
    aged(Date.now() - 1200000);
    J.mint.onchainCredit(addr.quote, 20000);
    const out = await J.W.newBackground({ ms: 20000 });
    const oc = read(J, 'foxy.cashu.onchain', []).filter((r) => r.quote === addr.quote)[0] || {};
    ok(out.found.some((k) => k.indexOf('o:' + addr.quote) === 0) && oc.seenPaid === 20000 && claims(J) === 0,
      'the look finds the deposit, marks it seen paid, and takes nothing', JSON.stringify(out) + ' ' + oc.seenPaid);
    const due = J.W.onchainDuePass().here.map((r) => r.quote);
    ok(due[0] === addr.quote, 'the open\'s first on-chain pass asks it at once, though the look marked it asked', JSON.stringify(due));
    const took = await J.W.onchainClaim(addr.quote);
    ok(took && took.sats === 20000, 'and claims it at the open', JSON.stringify(took));
  }

  /* ---- 10. audit 2026-12-11 H1: a NUT-12 mint's signatures with no DLEQ proof are refused by the wake, as the open refuses them ---- */
  {
    // the mint answers the wake's claim with signatures `how` changes: 'rogue' signs with a key of its own and sends no proof;
    // 'strip' keeps its own signatures and drops the proof; 'badproof' signs with its own key and sends a proof that does not check
    const tampered = async (name, how, o) => {
      const phone = nativePhone({ words: PHONE_WORDS });
      const A = page(Object.assign({ phone }, (o && o.page) || {}));
      await A.W.connect(MINT, null, null, { remember: true });
      const before = proofsSum(A);
      const inv = await made(A, 1000);
      if (o && o.oldMaterial) {
        // material kept by a build before this one: no `n12` on it
        const k = A.W._prepKeys()[0];
        const m0 = read(A, k, null); delete m0.n12; A.storage.setItem(k, JSON.stringify(m0));
      }
      const m = A.W._prepLoad(inv.hash);
      A.mint.payQuote(inv.hash);
      const real = A.mint.handle;
      const trouble = [];
      A.W._onMintTrouble = (t) => trouble.push(t);
      A.mint.handle = (q) => {
        const said = real(q);
        if (!(q.method === 'POST' && /\/v1\/mint\/bolt11$/.test(q.url)) || how === 'none') return said;
        const outs = (q.requestBody || JSON.parse(q.body || '{}')).outputs || [];
        const nl = said.indexOf('\n'); const body = JSON.parse(said.slice(nl + 1));
        if (!Array.isArray(body.signatures)) return said;
        const CT = A.window.CashuTS;
        const rogue = CT.createNewMintKeys(16, new A.window.Uint8Array(64).fill(99), { versionByte: 0 }).privKeys;
        body.signatures = body.signatures.map((s, i) => {
          if (how === 'strip') { const c = Object.assign({}, s); delete c.dleq; return c; }
          const C_ = CT.createBlindSignature(CT.pointFromHex(outs[i].B_), rogue[String(s.amount)], s.id).C_.toHex(true);
          return how === 'badproof' ? Object.assign({}, s, { C_ }) : { id: s.id, amount: s.amount, C_ };
        });
        return said.slice(0, nl) + '\n' + JSON.stringify(body);
      };
      lockSeed(A);
      const out = await A.W.newBackground({ ms: 20000 });
      A.mint.handle = real;
      const gained = proofsSum(A) - before;
      return { A, phone, inv, m, out, gained, trouble, before };
    };
    {
      const t = await tampered('rogue', 'rogue');
      ok(t.m && t.m.n12 === true, 'audit H1: made ready at a mint that says NUT-12, the material says so (n12)', JSON.stringify(t.m && t.m.n12));
      ok(t.gained === 0 && t.out.collected === 0 && !t.A.W._prepLoad(t.inv.hash),
        'audit H1: a NUT-12 mint\'s claim answer signed by another key with no DLEQ proof lands nothing; the material goes', 'gained ' + t.gained + ' ' + JSON.stringify(t.out));
      ok(t.trouble.some((x) => x && x.badSignatures && x.where === 'claim'), 'audit H1: and the mint\'s trouble flag is raised (bad signatures, at a claim)', JSON.stringify(t.trouble));
      // the open restores the mint's own signatures by the words: the money is not lost
      unlockSeed(t.A);
      const B = page({ phone: t.phone, mint: t.A.mint, storage: snapshotOf(t.A) });
      await B.W.connect(MINT, null, null, { remember: true });
      await B.W.sweepQuotes();
      await settle(100);
      ok(proofsSum(B) - t.before === 1000 && rowsOf(B, t.inv.hash).length === 1, 'audit H1: the open then restores the 1,000 once, with their proofs', String(proofsSum(B) - t.before));
    }
    {
      const t = await tampered('strip', 'strip');
      ok(t.gained === 0 && t.trouble.some((x) => x && x.badSignatures), 'audit H1: the mint\'s own signatures with the proof dropped: refused too', 'gained ' + t.gained);
    }
    {
      const t = await tampered('old', 'strip', { oldMaterial: true });
      ok(t.gained === 0, 'audit H1: material kept before this build (no n12) is held to the proof as well', 'gained ' + t.gained);
    }
    {
      const t = await tampered('badproof', 'badproof');
      ok(t.gained === 0 && t.trouble.some((x) => x && x.badSignatures), 'audit H1: a proof that does not check: refused, the trouble flag raised', 'gained ' + t.gained + ' ' + JSON.stringify(t.trouble));
    }
    {
      // a mint that does not say NUT-12: its signatures carry no proof, and the wake still collects them
      const t = await tampered('no nut 12', 'none', { page: { mintOpts: { dleq: false } } });
      ok(t.m && t.m.n12 === false && t.gained === 1000 && t.trouble.length === 0, 'audit H1: at a mint that does not say NUT-12, the wake still collects (n12 false)',
        JSON.stringify({ n12: t.m && t.m.n12, gained: t.gained }));
    }
  }

  /* ---- 11. audit 2026-12-11 H5: an unpaid invoice made ready never holds Replace Seed; a claim sent does; nothing of the old seed's is kept ---- */
  {
    const OTHER = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const replace = async (P) => {
      P.phone.hooks.enter = () => OTHER;
      const other = await P.W.enterSeedNative();
      const rows = await P.W.scanSeed({ candidate: other }, [MINT]);
      P.W._privacy({ tor: 'up', everUp: true });
      return P.W.adoptScan(rows, { candidate: other, overwrite: true }).then(() => 'ADOPTED', (e) => 'REFUSED: ' + (e && e.message));
    };
    const prepLeft = (P) => { const l = []; for (let i = 0; i < P.storage.length; i++) { const k = P.storage.key(i); if (/^foxy\.cashu\.prep\.|^foxy\.new\.collected$/.test(k)) l.push(k); } return l; };
    {
      const P = page();
      await P.W.seedReady();
      await P.W.connect(MINT, null, null, { remember: true });
      const inv = await made(P, 500);
      // something the wake collected and nobody was told of yet, from the seed that goes
      P.storage.setItem('foxy.new.collected', JSON.stringify([{ quote: 'q-old', unit: 'sat', n: 21, mint: MINT, at: Date.now() }]));
      const rec = quoteRec(P, inv.hash);
      ok(!!P.W._prepLoad(inv.hash) && rec && rec.outputs.length === 1 && Array.isArray(rec.prepRng) && rec.prepRng.length === 1,
        'audit H5: an unpaid invoice made ready: its ranges on the record, named as not sent', JSON.stringify(rec && { o: rec.outputs, p: rec.prepRng }));
      const r = await replace(P);
      ok(r === 'ADOPTED', 'audit H5: an unpaid invoice made ready does not hold Replace Seed (as with SOMETHING NEW off)', r);
      ok(prepLeft(P).length === 0, 'audit H5: and the old seed\'s prepared claims and untold collections are gone with it', JSON.stringify(prepLeft(P)));
    }
    {
      // the wake's claim sent and its answer lost (the mint signed): only these words find the pieces, so Replace waits
      const P = page();
      await P.W.seedReady();
      await P.W.connect(MINT, null, null, { remember: true });
      const inv = await made(P, 500);
      P.mint.payQuote(inv.hash);
      P.hold = (m, p) => { if (m.method === 'POST' && p === '/v1/mint/bolt11') { P.mint.handle(m); return true; } return false; };
      lockSeed(P);
      const o5 = await P.W.newBackground({ ms: 6000 });
      unlockSeed(P);
      P.hold = null;
      const rec = quoteRec(P, inv.hash);
      ok(rec && !rec.prepRng && claims(P) === 1, 'audit H5: the wake takes the mark off before its claim leaves', JSON.stringify({ p: rec && rec.prepRng, claims: claims(P), o5 }));
      const r = await replace(P);
      ok(/^REFUSED: A payment or swap is still settling/.test(r), 'audit H5: a claim the wake sent holds Replace Seed until it is settled', r);
    }
    {
      // the seed replaced while an invoice is being made ready: what was made under the old seed is not kept
      const P = page();
      await P.W.seedReady();
      await P.W.connect(MINT, null, null, { remember: true });
      const proto = P.window.CashuTS.Wallet.prototype;
      const real = proto.prepareMint;
      let open = null;
      const gate = new Promise((r) => { open = r; });
      let asked = 0;
      proto.prepareMint = function () { asked += 1; return Promise.resolve(real.apply(this, arguments)).then((x) => gate.then(() => x)); };
      const inv = await P.W.invoice(500, 'mid');
      for (let i = 0; i < 40 && !asked; i++) await settle(20);
      const r = await replace(P);
      open();
      await settle(400);
      proto.prepareMint = real;
      ok(asked === 1 && r === 'ADOPTED' && !P.W._prepLoad(inv.hash) && prepLeft(P).length === 0,
        'audit H5: an invoice made ready across a Replace Seed keeps nothing of the old seed\'s', JSON.stringify({ asked, r, left: prepLeft(P) }));
    }
  }

  /* ---- 12. audit 2026-12-11 M13: invoices made at once never pass the cap on prepared invoices together ---- */
  {
    const B = page();
    await B.W.connect(MINT, null, null, { remember: true });
    for (let i = 0; i < 15; i++) { await B.W.invoice(100 + i, 'x'); await settle(300); }
    const before = B.W._prepKeys().length;
    await Promise.all([B.W.invoice(300, 'a'), B.W.invoice(301, 'b'), B.W.invoice(302, 'c')]);
    for (let i = 0; i < 60; i++) await settle(20);
    ok(before === 15 && B.W._prepKeys().length === 16, 'audit M13: 15 made ready, then three invoices at once: 16 kept, never past the cap', before + ' -> ' + B.W._prepKeys().length);
    // the count of those being made goes down again: one let go, and the next is made ready
    B.storage.removeItem(B.W._prepKeys()[0]);
    const inv = await B.W.invoice(400, 'after');
    for (let i = 0; i < 40 && !B.W._prepLoad(inv.hash); i++) await settle(20);
    ok(!!B.W._prepLoad(inv.hash), 'audit M13: and once there is room again, the next invoice is made ready', String(B.W._prepKeys().length));
  }

  /* ---- 13. review of b34/audit-money M-1: a Replace, the new seed's claim lost, a second Replace: held ---- */
  {
    const OTHER = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
    const replace = async (P, words) => {
      P.phone.hooks.enter = () => words;
      const other = await P.W.enterSeedNative();
      const rows = await P.W.scanSeed({ candidate: other }, [MINT]);
      P.W._privacy({ tor: 'up', everUp: true });
      return P.W.adoptScan(rows, { candidate: other, overwrite: true }).then(() => 'ADOPTED', (e) => 'REFUSED: ' + (e && e.message));
    };
    const P = page();
    await P.W.seedReady();
    await P.W.connect(MINT, null, null, { remember: true });
    const inv = await made(P, 500);
    const r1 = await replace(P, OTHER);
    let rec = quoteRec(P, inv.hash);
    ok(r1 === 'ADOPTED' && rec && !rec.prepRng && !(rec.outputs || []).length && !(rec.outputsEver || []).length,
      'review M-1: at the Replace, the old seed\'s unsent prepared ranges come off the record', JSON.stringify(rec && { o: rec.outputs, e: rec.outputsEver, p: rec.prepRng }));
    P.mint.payQuote(inv.hash);
    const before = proofsSum(P);
    let lost = 0;
    P.hold = (m, p) => { if (m.method === 'POST' && p === '/v1/mint/bolt11' && !lost) { lost++; P.mint.handle(m); setTimeout(() => P.W._scanResult(m.id, null, 'The network connection was lost.'), 0); return true; } return false; };
    try { await P.W.sweepQuotes(); } catch (e) {}
    await settle(300);
    P.hold = null;
    rec = quoteRec(P, inv.hash);
    const held = P.W._settlingHolds();
    ok(lost === 1 && proofsSum(P) === before && rec && !rec.prepRng && held.other,
      'review M-1: the new seed\'s claim, its answer lost, holds Replace Seed', JSON.stringify({ lost, o: rec && rec.outputs, p: rec && rec.prepRng, held }));
    const r2 = await replace(P, THIRD);
    ok(/^REFUSED: A payment or swap is still settling/.test(r2), 'review M-1: a second Replace waits for it', r2);
    try { await P.W.sweepQuotes(); } catch (e) {}
    await settle(300);
    ok(proofsSum(P) - before === 500, 'review M-1: and the open restores the 500 under the words that claimed it', String(proofsSum(P) - before));
  }

  /* ---- 14. review of b34/audit-money L-3: DELETE ALL DATA's wallet side ---- */
  {
    const P = page();
    await P.W.connect(MINT, null, null, { remember: true });
    const holder = await P.W.invoice(300, 'holds the lock');
    await settle(200);
    let heldQ = null;
    P.hold = (m, p) => { if (!heldQ && m.method === 'GET' && p === '/v1/mint/quote/bolt11/' + holder.hash) { heldQ = m; return true; } return false; };
    // something that takes the proof lock under the phone's Delete alert (a restore's question, held at the mint)
    let started = null;
    P.phone.hooks.wipe = () => { started = P.W.recoverIssued(holder.hash).then(() => 'done', () => 'done'); return true; };
    let wiped = null;
    const going = P.W.wipeDevice().then((r) => { wiped = r; return r; }, (e) => { wiped = { err: e.message }; });
    for (let i = 0; i < 300 && !heldQ; i++) await wait(10);
    await wait(100);
    const keysWhileHeld = (() => { let n = 0; for (let i = 0; i < P.storage.length; i++) if (P.storage.key(i).indexOf('foxy.') === 0) n++; return n; })();
    ok(!!heldQ && wiped === null && keysWhileHeld > 0, 'review L-3: what took the proof lock under the Delete alert finishes before the store is erased', JSON.stringify({ held: !!heldQ, wiped, keysWhileHeld }));
    P.W._scanResult(heldQ.id, P.mint.handle(heldQ), null);
    await going; await started;
    ok(wiped && wiped.removed > 0, 'review L-3: then the store is erased', JSON.stringify(wiped));
    P.phone.hooks.wipe = null;
    // and the wallet refuses on its own while the proof lock is held, before the phone's alert is asked
    const Q = page();
    await Q.W.connect(MINT, null, null, { remember: true });
    const h2 = await Q.W.invoice(300, 'holds');
    await settle(200);
    let hq = null;
    Q.hold = (m, p) => { if (!hq && m.method === 'GET' && p === '/v1/mint/quote/bolt11/' + h2.hash) { hq = m; return true; } return false; };
    const rr = Q.W.recoverIssued(h2.hash);
    for (let i = 0; i < 300 && !hq; i++) await wait(10);
    let asked = 0;
    Q.phone.hooks.wipe = () => { asked++; return true; };
    const said = await Q.W.wipeDevice().then(() => 'wiped', (e) => 'refused: ' + e.message);
    ok(/^refused: Something else is moving money/.test(said) && asked === 0, 'review L-3: while the proof lock is held the wallet refuses before the alert', said + ' asked ' + asked);
    Q.W._scanResult(hq.id, Q.mint.handle(hq), null);
    await rr.then(null, () => {});
  }

  /* ---- 15. review of b34/audit-money L-6: the erase waits for the proof lock no longer than its cap ---- */
  {
    const P = page();
    await P.W.connect(MINT, null, null, { remember: true });
    const holder = await P.W.invoice(300, 'holds the lock');
    await settle(200);
    let heldQ = null;
    // a holder that never lets go: its question at the mint is never answered
    P.hold = (m, p) => { if (!heldQ && m.method === 'GET' && p === '/v1/mint/quote/bolt11/' + holder.hash) { heldQ = m; return true; } return false; };
    P.W._wipeLockWaitMs = 400;
    P.phone.hooks.wipe = () => { P.W.recoverIssued(holder.hash).then(null, () => {}); return true; };
    const t0 = Date.now();
    let wiped = null;
    const going = P.W.wipeDevice().then((r) => { wiped = r; }, (e) => { wiped = { err: e.message }; });
    for (let i = 0; i < 300 && wiped === null; i++) await wait(10);
    const ms = Date.now() - t0;
    const left = (() => { let n = 0; for (let i = 0; i < P.storage.length; i++) if (P.storage.key(i).indexOf('foxy.') === 0) n++; return n; })();
    ok(!!heldQ && wiped && wiped.removed > 0 && ms >= 400 && ms < 2500,
      'review L-6: a proof lock never let go holds the erase no longer than its cap, then the store is erased', JSON.stringify({ held: !!heldQ, wiped, ms, left }));
    await going;
    P.phone.hooks.wipe = null;
  }

  /* ---- 16. outside audit #2 NEW-H4: the open's sweep leaves to a receive screen's watch what the wake collected for it,
   * at the walk's end (15-receiving.js `_sweepQuotesOnce`) and beside the walk: PAID said once, never also by the sweep ---- */
  {
    // the walk's end: the screen's own question answered 1.4 s late, the sweep's at once (M1a turned around)
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    await A.W.invoice(300, 'other');
    const inv = await made(A, 900);
    const told = [];
    let block = true; const queued = [];
    A.hold = (m, p) => {
      if (block && m.method === 'GET' && p.indexOf('/v1/mint/quote/bolt11/') === 0) { queued.push(m); return true; }
      return false;
    };
    A.mint.payQuote(inv.hash);
    block = false;
    lockSeed(A);
    await A.W.newBackground({ ms: 20000 });
    unlockSeed(A);
    block = true; A.lagMs = 400;
    const stop = A.W.watch(inv.hash, (r) => told.push(r), { early: true, onExpired: () => {} });
    await wait(50);
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    const sw = A.W.sweepQuotes();
    await wait(20);
    block = false;
    queued.splice(0).forEach((m) => { const mine = m.url.indexOf(inv.hash) >= 0; setTimeout(() => A.W._scanResult(m.id, A.mint.handle(m), null), mine ? 1400 : 0); });
    await sw;
    for (let i = 0; i < 60 && !told.length; i++) await wait(100);
    await wait(500);
    if (typeof stop === 'function') stop();
    A.lagMs = 0;
    const sweptMine = swept.filter((x) => x.quote === inv.hash);
    ok(told.length === 1 && Number(told[0].amount) === 900 && sweptMine.length === 0 && proofsSum(A) - before === 900 && rowsOf(A, inv.hash).length === 1,
      'audit #2 NEW-H4: the screen up across the wake, its question slower than the sweep\'s: the screen says PAID once, the sweep says nothing, 900 once',
      JSON.stringify({ told: told.map((x) => x.amount), swept: sweptMine.map((x) => x.amount), gained: proofsSum(A) - before }));
  }
  {
    // beside the walk: the wake's claim out while the sweep runs, the screen's questions slow (2.5 s each)
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 1000);
    A.mint.payQuote(inv.hash);
    let held = null;
    A.hold = (m, p) => { if (p === '/v1/mint/bolt11' && !held) { held = { m, said: A.mint.handle(m) }; return true; } return false; };
    lockSeed(A);
    const run = A.W.newBackground({ ms: 20000 });
    for (let i = 0; i < 300 && !held; i++) await wait(10);
    unlockSeed(A);
    const told = [];
    const prevHold = A.hold;
    A.hold = (m, p) => {
      if (m.method === 'GET' && p.indexOf('/v1/mint/quote/bolt11/' + inv.hash) === 0) {
        setTimeout(() => A.W._scanResult(m.id, A.mint.handle(m), null), 2500); return true;
      }
      return prevHold(m, p);
    };
    const stop = A.W.watch(inv.hash, (r) => told.push(r), { early: true, onExpired: () => {} });
    await wait(30);
    A.hold = prevHold;
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    const sweep = A.W.sweepQuotes();
    await wait(300);
    A.W._scanResult(held.m.id, held.said, null);
    await sweep; await run; await settle(300);
    for (let i = 0; i < 80 && !told.length; i++) await wait(100);
    await wait(500);
    if (typeof stop === 'function') stop();
    const sweptMine = swept.filter((x) => x.quote === inv.hash);
    ok(told.length === 1 && Number(told[0].amount) === 1000 && sweptMine.length === 0 && proofsSum(A) - before === 1000 && rowsOf(A, inv.hash).length === 1,
      'audit #2 NEW-H4: settled beside the walk with the screen up: the screen says PAID once, the sweep says nothing, 1,000 once',
      JSON.stringify({ told: told.map((x) => x.amount), swept: sweptMine.map((x) => x.amount), gained: proofsSum(A) - before }));
  }

  /* ---- 17. outside audit #2 OPEN-H9 (b): Foxy brought to the front in the middle of a wake: the phone ends the look's
   * quiet (`_newLookEnd`) and pushes the route, which the page takes in at once; the look's work still finishes ---- */
  {
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 700);
    A.W._privacy({ tor: 'connecting', progress: 0, everUp: true });   // put away, Tor parked
    A.mint.payQuote(inv.hash);
    A.lagMs = 3000;                                                      // a slow mint in the wake
    lockSeed(A);
    const run = A.W.newBackground({ ms: 20000 });
    await wait(300);
    A.W._privacy({ tor: 'up', progress: 100, everUp: true });            // before the front: still held back
    const heldBefore = !A.W.routeOpen();
    A.W._newLookEnd();
    A.W._privacy({ tor: 'up', progress: 100, everUp: true });
    const openMid = A.W.routeOpen() && !A.W._newLooking();
    const r = await run;
    unlockSeed(A);
    A.lagMs = 0;
    await settle(300);
    ok(heldBefore && openMid && r && r.collected === 1 && proofsSum(A) - before === 700 && rowsOf(A, inv.hash).length === 1,
      'audit #2 OPEN-H9 (b): Foxy to the front mid-wake opens the route at once; the wake still collects 700 once',
      JSON.stringify({ heldBefore, openMid, r, gained: proofsSum(A) - before }));
  }

  /* ---- 18. outside audit #2 M13: the wake asks for room before its claim, and a claim refused before it left marks its
   * ranges unsent again ---- */
  {
    // a store with no room: no claim leaves, the invoice and its mark wait for the open, which lands 600 once
    const A = page();
    await A.W.connect(MINT, null, null, { remember: true });
    const before = proofsSum(A);
    const inv = await made(A, 600);
    A.mint.payQuote(inv.hash);
    A.W._storeCap = 1;
    lockSeed(A);
    const r = await A.W.newBackground({ ms: 15000 });
    unlockSeed(A);
    A.W._storeCap = 0;
    const posts = claims(A);
    const rec = quoteRec(A, inv.hash);
    const markKept = !!(rec && Array.isArray(rec.prepRng) && rec.prepRng.length);
    let swept = [];
    A.W._onSwept = (l) => { swept = swept.concat(l); };
    await A.W.sweepQuotes(); await settle(300); await wait(300);
    ok(posts === 0 && r.collected === 0 && markKept && proofsSum(A) - before === 600 && rowsOf(A, inv.hash).length === 1,
      'audit #2 M13: no room in the store: the wake sends no claim, its mark stays; the open lands 600 once',
      JSON.stringify({ posts, r, markKept, gained: proofsSum(A) - before, rows: rowsOf(A, inv.hash).length }));
  }
  {
    // the claim refused before it left (Tor not up): its ranges marked unsent again, so Replace Seed is not held
    const OTHER = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const P = page();
    await P.W.seedReady();
    await P.W.connect(MINT, null, null, { remember: true });
    const inv = await made(P, 500);
    P.mint.payQuote(inv.hash);
    P.hold = (m, p) => { if (m.method === 'POST' && p === '/v1/mint/bolt11') { setTimeout(() => P.W._scanResult(m.id, null, 'Foxy is still connecting to Tor.'), 0); return true; } return false; };
    lockSeed(P);
    await P.W.newBackground({ ms: 6000 });
    unlockSeed(P);
    P.hold = null;
    const rec = quoteRec(P, inv.hash);
    const marked = !!(rec && Array.isArray(rec.prepRng) && rec.prepRng.length);
    P.phone.hooks.enter = () => OTHER;
    const other = await P.W.enterSeedNative();
    const rows = await P.W.scanSeed({ candidate: other }, [MINT]);
    P.W._privacy({ tor: 'up', everUp: true });
    const said = await P.W.adoptScan(rows, { candidate: other, overwrite: true }).then(() => 'ADOPTED', (e) => 'REFUSED: ' + (e && e.message));
    ok(marked && said === 'ADOPTED', 'audit #2 M13: a wake claim refused before it left marks its ranges unsent again; Replace Seed is not held',
      JSON.stringify({ marked, said }));
  }

  /* ---- 19. outside audit #2 H10: a new Ecash ID shown tells the phone to let go of the look's next-day REQs (`lookDrop`),
   * only while SOMETHING NEW is on ---- */
  for (const on of [true, false]) {
    const P = page(on ? {} : { storage: { 'foxy.new': JSON.stringify({ on: false, asked: true }) } });
    await P.W.seedReady();
    const h = P.window.webkit.messageHandlers.foxy;
    const post = h.postMessage;
    const drops = [];
    h.postMessage = (m) => { if (m && m.action === 'somethingNew' && m.op === 'lookDrop') drops.push(m); return post(m); };
    await P.W.cashuIdNext().then(null, () => {});
    await settle(100);
    h.postMessage = post;
    ok(on ? drops.length >= 1 : drops.length === 0,
      'audit #2 H10: a new Ecash ID shown ' + (on ? 'tells the phone to drop the look\'s next-day REQs' : 'tells the phone nothing while SOMETHING NEW is off'),
      JSON.stringify({ drops: drops.length }));
  }

  if (prepMs.length) {
    const most = Math.max(...prepMs.map((x) => x[1]));
    console.log('MEASURE  making an invoice ready, after it is shown (never before): at most ' + most + ' ms over ' + prepMs.length + ' invoices (this machine, a stand-in phone)');
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  the suite threw: ' + (e && e.stack)); process.exit(1); });
