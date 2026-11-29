'use strict';
/* crit-request-burn.js — one request's QR cannot burn this phone's counters without end (review of b31/crit-fixes, R2;
 * build/wallet/07-request-delivery.js `reopenTaken`, `readPayment`; 20-helpers.js `_requestPaid`).
 *
 *     node tests/crit-request-burn.js
 *
 *   1  burn    16 forged proofs of 32768 (a key of the keyset, a signature on the curve, no DLEQ) posted to one open request:
 *              the mint refuses the first three at the swap; from then on the request takes only ecash whose signatures
 *              can be checked here, so the rest are answered 422 with no checkstate and no swap; at most 3 × 65 counters
 *              in all (it was 65 a post, 1,040 after 16, past RESTORE_GAP)
 *   2  curve   a forged proof whose signature is not a point on the curve: 422, no swap, no counter
 *   3  real    two forged posts to a request, then a real payment to it with its DLEQ taken off (a wallet that sends none):
 *              answered 200, in the balance
 *   4  proved  three forged posts close a request to unproved ecash: a real payment with no DLEQ is answered 422 with no
 *              swap, and one with its DLEQ lands
 *   5  wallet  no wallet-wide lock (review of b32/lows-sweep, MEDIUM 3): forged posts spread over eight requests (two
 *              each, under the per-request three) to a phone that holds money of its own: the run of counters they leave
 *              unsigned is healed before it passes REQUEST_RUN_MOST (500), and afterwards a fresh request still takes a
 *              real payment with no DLEQ, 200, and so does a second; nobody is told to pay only with ecash that can be
 *              checked (07-request-delivery.js REQUEST_RUN_KEY `foxy.req.run`, `requestRunAdd`; tests/request-burn-run.js
 *              holds the rest; the lock it replaces was REQUEST_REFUSED_KEY `foxy.req.refused`, REQUEST_REFUSED_WALLET_MOST,
 *              `requestRefusedNote`, `requestRefusedAll`, `requestRefusedClear`)
 *   6  twin    a forged post to a request with a twin that reuses a secret its mint already calls spent (the poster's own
 *              spent ecash, not this phone's): the twin is open again, so a real payment to it lands, and so does one to
 *              the request itself (it was: twin closed, "already been paid in the other currency"; review round 1); a carry
 *              job waiting on the request is open again, not dropped (B4-H09)
 *
 * FOXY_WALLET_JS runs it against another joined wallet (on 3da74d45, 1, 2 and 4 fail; 3 holds what must not break). */
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCENARIOS = ['burn', 'curve', 'real', 'proved', 'wallet', 'twin'];
const LIMIT_MS = 120000;

if (!process.argv[2]) {
  let failed = 0;
  for (const name of SCENARIOS) {
    const r = spawnSync(process.execPath, [__filename, name], { timeout: LIMIT_MS, encoding: 'utf8', env: process.env });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal) { console.log('FAIL  ' + name + ' — never finished in ' + LIMIT_MS / 1000 + ' s (killed: ' + (r.signal || r.error.code) + ')'); failed += 1; continue; }
    if (r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + r.status + (r.stderr ? '\n' + String(r.stderr).slice(-800) : '')); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall request-burn checks pass');
  process.exit(failed ? 1 : 0);
}

const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
const MINT = 'https://m.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const scenario = process.argv[2];

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };

let theMint = null;
function page(words) {
  const phone = nativePhone({ words: words || PHONE_WORDS });
  const seen = [], answers = [];
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') { seen.push(String(m.url || '').replace(/^https:\/\/m\.test/, '')); return reply(w, m.id, theMint.handle(m)); }
      if (m.action === 'inboxAnswer') { answers.push(m.status + ' ' + m.text); return reply(w, m.id, 'ok'); }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!theMint) theMint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.seen = seen;
  ctx.answers = answers;
  // every counter this phone has reserved, added up
  ctx.counters = () => {
    let n = 0;
    const add = (v) => { if (v instanceof Map) v.forEach(add); else if (Array.isArray(v)) v.forEach(add); else if (typeof v === 'number') n += v; };
    if (phone.counters) phone.counters.forEach(add);
    return n;
  };
  return ctx;
}
const keysetOf = () => JSON.parse(theMint.handle({ url: MINT + '/v1/keysets', method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].id;
// a forged piece: a key of the keyset, a secret of its own, and a signature on the curve (`onCurve`) or off it
function forged(ctx, ks, onCurve) {
  const CT = ctx.window.CashuTS;
  let C = '';
  if (onCurve) C = CT.pointFromHex(G).multiply(BigInt('0x' + crypto.randomBytes(31).toString('hex')) + 1n).toHex(true);
  else {
    for (;;) { C = '02' + crypto.randomBytes(32).toString('hex'); try { CT.pointFromHex(C); } catch (e) { break; } }
  }
  return { id: ks, amount: 32768, secret: crypto.randomBytes(32).toString('hex'), C };
}
const post = async (ctx, id, proofs, tag) => {
  const a0 = ctx.answers.length, n0 = ctx.seen.length, c0 = ctx.counters();
  ctx.W._requestPaid(JSON.stringify({ id, mint: MINT, unit: 'sat', proofs }), 'inbox-' + tag);
  await settle(2000);
  return { said: ctx.answers.slice(a0), asked: ctx.seen.slice(n0), counters: ctx.counters() - c0 };
};
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : x)));

(async () => {
  const rx = page();
  await rx.W.connect(MINT, { remember: true });
  await rx.W.primeLocks();
  const ks = keysetOf();
  const ask = rx.W.decodeRequest(rx.W.paymentRequest(120, { purpose: 'receive' })) || {};

  if (scenario === 'burn') {
    const c0 = rx.counters();
    let swapped = 0;
    for (let k = 1; k <= 16; k++) {
      const r = await post(rx, ask.id, [forged(rx, ks, true)], k);
      ok(r.said.length === 1 && /^422 /.test(r.said[0]), '1  forged post ' + k + ': answered 422', JSON.stringify(r.said));
      if (r.asked.some((p) => /\/v1\/swap$/.test(p))) swapped += 1;
      if (k > 3) ok(!r.asked.some((p) => /checkstate|swap/.test(p)) && r.counters === 0, '1  post ' + k + ': no checkstate, no swap, no counter', JSON.stringify({ asked: r.asked, counters: r.counters }));
    }
    const used = rx.counters() - c0;
    ok(swapped <= 3, '1  the mint was asked to swap no more than three of them', String(swapped));
    ok(used <= 3 * 65, '1  16 forged posts reserved no more than 3 × 65 counters', String(used));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'curve') {
    const r = await post(rx, ask.id, [forged(rx, ks, false)], 'off');
    ok(r.said.length === 1 && /^422 /.test(r.said[0]), '2  a signature off the curve: answered 422', JSON.stringify(r.said));
    ok(!r.asked.some((p) => /checkstate|swap/.test(p)) && r.counters === 0, '2  no checkstate, no swap, no counter', JSON.stringify({ asked: r.asked, counters: r.counters }));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'wallet') {
    const payer = page(OTHER_WORDS);
    await payer.W.connect(MINT, { remember: true });
    await payer.W.claim((await payer.W.invoice(900, '')).hash);
    // this phone's own money, which ends a run before it grows too long (`_requestHeal`)
    await rx.W.claim((await rx.W.invoice(500, '')).hash);
    await settle(200);
    const runNow = () => { let v = {}; try { v = JSON.parse(rx.storage.getItem('foxy.req.run') || '{}') || {}; } catch (e) { v = {}; } return Object.values(v).reduce((n, r) => Math.max(n, Number(r && r.n) || 0), 0); };
    let longest = 0, said = [];
    for (let q = 0; q < 8; q++) {
      const a = rx.W.decodeRequest(rx.W.paymentRequest(120, { purpose: 'receive' })) || {};
      for (let k = 1; k <= 2; k++) {
        const r = await post(rx, a.id, [forged(rx, ks, true)], 'w' + q + '-' + k);
        ok(r.said.length === 1 && /^422 /.test(r.said[0]), '5  request ' + (q + 1) + ', forged post ' + k + ': answered 422', JSON.stringify(r.said));
        said = said.concat(r.said);
        longest = Math.max(longest, runNow());
      }
    }
    ok(longest > 0 && longest <= 500, '5  the run of counters left unsigned stays at or under REQUEST_RUN_MOST (500)', String(longest));
    const realOf = async (dleq) => {
      const pay = await payer.W.sendToken(120, { unit: 'sat' });
      const proofs = plain(rx.W.tokenInfo(pay.token).proofs);
      if (!dleq) proofs.forEach((p) => { delete p.dleq; });
      return proofs;
    };
    const fresh = () => (rx.W.decodeRequest(rx.W.paymentRequest(120, { purpose: 'receive' })) || {}).id;
    const r1 = await post(rx, fresh(), await realOf(false), 'bare');
    ok(r1.said.length === 1 && /^200/.test(r1.said[0]), '5  no lock: a fresh request takes a real payment with no DLEQ, 200', JSON.stringify(r1.said));
    const r2 = await post(rx, fresh(), await realOf(false), 'bare2');
    ok(r2.said.length === 1 && /^200/.test(r2.said[0]), '5  and a second, 200', JSON.stringify(r2.said));
    ok(!said.concat(r1.said, r2.said).some((t) => /signatures can be checked right now/.test(t)), '5  nobody was told to pay only with ecash that can be checked');
    ok(Number(await rx.W.balanceSats()) >= 500 + 238, '5  both in the balance, beside this phone\u2019s own', String(await rx.W.balanceSats()));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'twin') {
    const payer = page(OTHER_WORDS);
    await payer.W.connect(MINT, { remember: true });
    await payer.W.claim((await payer.W.invoice(900, '')).hash);
    // the poster's own ecash, spent at the mint by the poster
    const own = await payer.W.sendToken(128, { unit: 'sat' });
    const spentPiece = plain(payer.W.tokenInfo(own.token).proofs)[0];
    await payer.W.receiveToken(own.token);
    const twinText = rx.W.paymentRequest(120, { purpose: 'receive' });
    const twin = rx.W.decodeRequest(twinText) || {};
    const req = rx.W.decodeRequest(rx.W.paymentRequest(120, { purpose: 'receive', twin: twinText })) || {};
    // a payment being brought home was waiting on this request (04-lost-answers.js `carryArrived`): its job names the request
    rx.storage.setItem('foxy.cashu.carry', JSON.stringify([{ id: 'cj-twin', home: MINT, from: MINT, net: 0, ask: 120, kept: 0, state: 'arrived',
      reqId: req.id, hash: 'req-' + req.id, at: Date.now() }]));
    const r0 = await post(rx, req.id, [{ id: spentPiece.id, amount: spentPiece.amount, secret: spentPiece.secret, C: forged(rx, ks, true).C }], 'spent');
    ok(r0.said.length === 1 && /^(409|422) /.test(r0.said[0]), '6  the forged post reusing a spent secret is refused', JSON.stringify(r0.said));
    /* and its carry job is open again, not dropped as if the ecash were gone (`carryGone(p.id, spent && !spentElsewhere)`, review C
     * B4-H09): reverted to `carryGone(p.id, spent)`, the job is dropped and this fails */
    const job = (JSON.parse(rx.storage.getItem('foxy.cashu.carry') || '[]') || []).filter((j) => j && j.id === 'cj-twin')[0];
    ok(!!job && job.state === 'asked' && !job.reqId, '6  the carry job waiting on the request is open again', JSON.stringify(job || null));
    const openNow = JSON.parse(rx.storage.getItem('foxy.req.open') || '{}');
    ok(!!openNow[twin.id] && !openNow[twin.id].twinPaid, '6  the twin is open again', JSON.stringify(openNow[twin.id]));
    const lockRow = JSON.parse(rx.storage.getItem('foxy.req.lockkeys') || '{}')[req.id];
    ok(!!lockRow && !lockRow.taken, '6  the request keeps its lock row, not marked taken', JSON.stringify(lockRow));
    const real = async (to) => plain(rx.W.tokenInfo((await payer.W.sendToken(120, { unit: 'sat', lockTo: to.lockTo })).token).proofs);
    const r1 = await post(rx, twin.id, await real(twin), 'twin');
    ok(r1.said.length === 1 && /^200/.test(r1.said[0]), '6  a real payment to the twin: answered 200', JSON.stringify(r1.said));
    // and the request itself, on another phone that saw the same forgery (a request and its twin are one sale: one of them)
    const rq = page();
    await rq.W.connect(MINT, { remember: true });
    await rq.W.primeLocks();
    const req2 = rq.W.decodeRequest(rq.W.paymentRequest(120, { purpose: 'receive', twin: rq.W.paymentRequest(120, { purpose: 'receive' }) })) || {};
    await post(rq, req2.id, [{ id: spentPiece.id, amount: spentPiece.amount, secret: spentPiece.secret, C: forged(rq, ks, true).C }], 'spent2');
    const r2 = await post(rq, req2.id, await real(req2), 'self');
    ok(r2.said.length === 1 && /^200/.test(r2.said[0]), '6  a real payment to the request itself: answered 200', JSON.stringify(r2.said));
    process.exit(failed ? 1 : 0);
  }

  // 3 and 4: real ecash from another phone, unlocked
  const payer = page(OTHER_WORDS);
  await payer.W.connect(MINT, { remember: true });
  await payer.W.claim((await payer.W.invoice(900, '')).hash);
  const realProofs = async (dleq) => {
    const pay = await payer.W.sendToken(120, { unit: 'sat' });
    const proofs = plain(rx.W.tokenInfo(pay.token).proofs);
    if (!dleq) proofs.forEach((p) => { delete p.dleq; });
    return proofs;
  };
  const forgedPosts = scenario === 'real' ? 2 : 3;
  for (let k = 1; k <= forgedPosts; k++) await post(rx, ask.id, [forged(rx, ks, true)], k);

  if (scenario === 'real') {
    const proofs = await realProofs(false);
    ok(proofs.every((p) => !p.dleq), '3  the real payment carries no DLEQ');
    const r = await post(rx, ask.id, proofs, 'real');
    ok(r.said.length === 1 && /^200/.test(r.said[0]), '3  after two forged posts, a real payment with no DLEQ: answered 200', JSON.stringify(r.said));
    ok(Number(await rx.W.balanceSats()) >= 119, '3  in the balance', String(await rx.W.balanceSats()));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'proved') {
    const bare = await realProofs(false);
    const r1 = await post(rx, ask.id, bare, 'bare');
    ok(r1.said.length === 1 && /^422 /.test(r1.said[0]), '4  closed to unproved ecash: a real payment with no DLEQ is answered 422', JSON.stringify(r1.said));
    ok(!r1.asked.some((p) => /checkstate|swap/.test(p)) && r1.counters === 0, '4  with no checkstate, no swap and no counter', JSON.stringify({ asked: r1.asked, counters: r1.counters }));
    const proved = await realProofs(true);
    ok(proved.every((p) => !!p.dleq), '4  the next carries its DLEQ');
    const r2 = await post(rx, ask.id, proved, 'proved');
    ok(r2.said.length === 1 && /^200/.test(r2.said[0]), '4  and is answered 200', JSON.stringify(r2.said));
    ok(Number(await rx.W.balanceSats()) >= 119, '4  in the balance', String(await rx.W.balanceSats()));
    process.exit(failed ? 1 : 0);
  }
  console.log('FAIL  no scenario ' + scenario);
  process.exit(1);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + (e && e.stack)); process.exit(1); });
