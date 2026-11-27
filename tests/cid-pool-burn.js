'use strict';
/* cid-pool-burn.js — deliveries to ANY WALLET's published key cannot leave a run of unsigned counters past the gap a restore
 * from the words gives up at (review of the outside audit C, B4-H10; build/wallet/08e-cashu-id.js `cidPoolTake`,
 * `cidPoolSwap`, `cidPoolRow`, `cidPoolRefusals`, `cidPoolRefusedNote`, CID_POOL_REFUSED `foxy.cid.poolrefused`,
 * CID_POOL_REST_MS; 07-request-delivery.js `requestTurn`, `requestSwapOut`, `requestRunAdd`, `requestRunClear`).
 *
 *     node tests/cid-pool-burn.js
 *
 * The run is read off this phone's own traffic, as tests/request-burn-run.js reads it: every /v1/swap adds its outputs, a
 * swap the mint signs ends it. RESTORE_GAP is 1,000.
 *
 *   1  burn     twenty-one forged deliveries locked to the pool key (a real keyset, the top amount, a C on the curve): the
 *               reviewer's probe burnt 1,365 counters with nothing signed between. The longest run stays at or under
 *               REQUEST_RUN_MOST (500); from the request's third refusal in a day no unproved delivery reaches the swap; those
 *               are kept to be read again, not dropped, ten at most (CID_POOL_INBOX_MAX), so they cannot fill the inbox
 *   2  honest   real payments to the pool key: one with the mint's DLEQ and one without arrive on a fresh phone; after the
 *               attack, one with its DLEQ still arrives at once, one without is kept, and is taken when the inbox is read
 *               again a day after the last refusal
 *   3  noheal   a phone holding nothing at its mint: forged deliveries spread over many ANY WALLET requests stop reaching
 *               the swap once the run would pass REQUEST_RUN_HARD (800), and the longest run stays at or under it
 *
 * Each scenario runs in a child process with a time limit. FOXY_WALLET_JS runs it against another joined wallet (on
 * 9d130f99, 1 and 3 fail). */
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCENARIOS = ['burn', 'honest', 'noheal'];
const LIMIT_MS = 240000;

if (!process.argv[2]) {
  let failed = 0;
  for (const name of SCENARIOS) {
    const r = spawnSync(process.execPath, [__filename, name], { timeout: LIMIT_MS, encoding: 'utf8', env: process.env });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal) { console.log('FAIL  ' + name + ' — never finished in ' + LIMIT_MS / 1000 + ' s (killed: ' + (r.signal || r.error.code) + ')'); failed += 1; continue; }
    if (r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + r.status + (r.stderr ? '\n' + String(r.stderr).slice(-800) : '')); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall cid-pool-burn checks pass');
  process.exit(failed ? 1 : 0);
}

const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
const MINT = 'https://m.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const DAY_MS = 86400000;
const scenario = process.argv[2];
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : x)));

let theMint = null;
function page(words) {
  const phone = nativePhone({ words: words || PHONE_WORDS });
  const seen = [];
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const where = String(m.url || '').replace(/^https:\/\/m\.test/, '');
        seen.push(where);
        const out = theMint.handle(m);
        if (/\/v1\/swap$/.test(where)) {
          let body = {};
          try { body = JSON.parse(m.body || '{}'); } catch (e) { body = {}; }
          const signed = /^200\b/.test(out);
          ctx.run = signed ? 0 : ctx.run + (body.outputs || []).length;
          ctx.longest = Math.max(ctx.longest, ctx.run);
          if (signed) ctx.signed += 1; else ctx.refused += 1;
        }
        return reply(w, m.id, out);
      }
      if (m.action === 'nostrSend') return reply(w, m.id, '3');
      if (/^cashuId(Inbox|Copies)(Open|Close)$/.test(m.action)) return reply(w, m.id, m.action.endsWith('Close') ? 'ok' : '1');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!theMint) theMint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [DAY_MS, DAY_MS];
  ctx.W._cashuIdAheadMs = 3600000;
  Object.assign(ctx, { seen, run: 0, longest: 0, signed: 0, refused: 0 });
  ctx.json = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  return ctx;
}

(async () => {
  const rx = page();
  const W = rx.W, CT = rx.window.CashuTS;
  await W.connect(MINT, { remember: true });
  if (scenario !== 'noheal') await W.claim((await W.invoice(500, '')).hash);
  await W.cashuIdMine();
  await settle(200);
  Object.assign(rx, { run: 0, longest: 0, signed: 0, refused: 0 });
  const ks = JSON.parse(theMint.handle({ url: MINT + '/v1/keysets', method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].id;
  const keys = JSON.parse(theMint.handle({ url: MINT + '/v1/keys/' + ks, method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].keys;
  const top = Math.max(...Object.keys(keys).map(Number));
  const forged = (pub) => ({ id: ks, amount: top,
    secret: JSON.stringify(['P2PK', { nonce: crypto.randomBytes(16).toString('hex'), data: pub, tags: [['sigflag', 'SIG_INPUTS']] }]),
    C: CT.pointFromHex(G).multiply(BigInt('0x' + crypto.randomBytes(31).toString('hex')) + 1n).toHex(true) });
  const deliver = async (req, proofs) => {
    const n0 = rx.seen.length;
    let st;
    try { st = await W._cashuIdArrived(JSON.stringify({ id: req.id, memo: 'x', mint: MINT, unit: 'sat', proofs })); } catch (e) { st = 'threw ' + e.message; }
    await settle(400);
    return { st, swapped: rx.seen.slice(n0).filter((p) => /\/v1\/swap$/.test(p)).length };
  };
  const inboxKeys = () => (rx.json('foxy.cid.inbox', []) || []).map((r) => r.key);

  if (scenario === 'burn') {
    const req = await W.cashuIdAnyRequest({ unit: 'sat' });
    let swapped = 0, kept = 0, late = 0;
    for (let k = 1; k <= 21; k++) {
      const r = await deliver(req, [forged(req.pub)]);
      swapped += r.swapped;
      if (r.st === 'kept') kept += 1;
      if (k > 3 && r.swapped) late += 1;
    }
    ok(rx.longest <= 500, '1  21 forged deliveries: the longest run of unsigned counters stays at or under REQUEST_RUN_MOST (500)', 'longest ' + rx.longest + ', refused ' + rx.refused + ', signed ' + rx.signed);
    ok(swapped <= 3 && late === 0, '1  from the third refusal no unproved delivery reaches the swap', 'swapped ' + swapped + ', after the third ' + late);
    const poolRows = (rx.json('foxy.cid.inbox', []) || []).filter((r) => r.pool === true).length;
    ok(kept === 10 && poolRows === 10, '1  the next ten are kept to be read again, not dropped', 'kept ' + kept + ', pool rows ' + poolRows);
    ok(inboxKeys().length === 10, '1  and no more: the inbox keeps its other room for blinded deliveries (CID_POOL_INBOX_MAX)', String(inboxKeys().length));
    ok(Number(await W.balanceSats()) >= 490, '1  the phone keeps its money', String(await W.balanceSats()));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'honest') {
    const payer = page(OTHER_WORDS);
    await payer.W.connect(MINT, { remember: true });
    await payer.W.claim((await payer.W.invoice(5000, '')).hash);
    const real = async (req, sats, dleq) => {
      const pay = await payer.W.sendToken(sats, { unit: 'sat', lockTo: req.pub });
      const proofs = plain(W.tokenInfo(pay.token).proofs);
      if (!dleq) proofs.forEach((p) => { delete p.dleq; });
      return proofs;
    };
    const req = await W.cashuIdAnyRequest({ unit: 'sat' });
    let bal = Number(await W.balanceSats());
    const a = await deliver(req, await real(req, 100, true));
    ok(a.st === 'taken' && Number(await W.balanceSats()) === bal + 100, '2  a real payment with its DLEQ arrives', JSON.stringify(a));
    bal = Number(await W.balanceSats());
    const b = await deliver(req, await real(req, 50, false));
    ok(b.st === 'taken' && Number(await W.balanceSats()) === bal + 50, '2  and one without', JSON.stringify(b));
    for (let k = 0; k < 4; k++) await deliver(req, [forged(req.pub)]);
    bal = Number(await W.balanceSats());
    const c = await deliver(req, await real(req, 64, true));
    ok(c.st === 'taken' && Number(await W.balanceSats()) === bal + 64, '2  after the attack, one with its DLEQ arrives at once', JSON.stringify(c));
    // (that landing ends the request's count: the attack again, then one without a DLEQ)
    for (let k = 0; k < 4; k++) await deliver(req, [forged(req.pub)]);
    bal = Number(await W.balanceSats());
    const d = await deliver(req, await real(req, 32, false));
    ok(d.st === 'kept' && d.swapped === 0 && Number(await W.balanceSats()) === bal, '2  after the attack, one without its DLEQ is kept, not swapped, not dropped', JSON.stringify(d));
    const counts = rx.json('foxy.cid.poolrefused', {});
    Object.keys(counts).forEach((k) => { counts[k].at = Date.now() - 25 * 3600 * 1000; });
    rx.storage.setItem('foxy.cid.poolrefused', JSON.stringify(counts));
    await W.cashuIdCheckNow();
    await settle(1500);
    ok(Number(await W.balanceSats()) === bal + 32, '2  a day after the last refusal the inbox is read again and it is taken', String(Number(await W.balanceSats()) - bal));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'noheal') {
    ok(Number(await W.balanceSats()) === 0, '3  this phone holds nothing at its mint');
    let stopped = 0;
    for (let q = 0; q < 10 && !stopped; q++) {
      const req = await W.cashuIdAnyRequest({ unit: 'sat' });
      for (let k = 0; k < 2 && !stopped; k++) {
        const r = await deliver(req, [forged(req.pub)]);
        if (!r.swapped) stopped = q * 2 + k + 1;
      }
    }
    ok(stopped > 0, '3  forged deliveries stop reaching the swap', 'refused ' + rx.refused);
    ok(rx.longest <= 800, '3  the longest run stays at or under REQUEST_RUN_HARD (800)', 'longest ' + rx.longest);
    process.exit(failed ? 1 : 0);
  }
  console.log('FAIL  no scenario ' + scenario);
  process.exit(1);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + (e && e.stack)); process.exit(1); });
