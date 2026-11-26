'use strict';
/* crit-unclaimed-poison.js — a forged payment to an open request is never kept, a waiting row that can never be claimed never
 * holds up a launch, and a claim refused with nothing taken leaves the request open (neon audit CRIT-02, HIGH-03;
 * build/wallet/07-request-delivery.js `readPayment`, `claimTryBegin`, `claimTryEnd`, `unclaimedAside`, `reopenTaken`;
 * 20-helpers.js `claimUnclaimed`, `_requestPaid`).
 *
 *     node tests/crit-unclaimed-poison.js
 *
 *   1  a forged proof of 2^33, and one of 65536 (a power of two the keyset has no key for), posted to an open request:
 *      answered 422, nothing written to foxy.req.unclaimed, no checkstate or swap asked, no counter moved
 *   2  a forged proof of 32768 (a key of the keyset; the mint refuses it at the swap): answered 422, and the request's lock
 *      row is not left marked taken, nor its twin closed; the same request is still answered as open
 *   3  a relaunch with a forged 2^33 row already on foxy.req.unclaimed (written by a build before this fix): connect and the
 *      walk finish each time, the page reaches home; after three refusals (by the third launch) the row is set aside, kept on the list, out of
 *      the balance, its entry not landed, and not asked about again
 *   4  a row whose claim was begun three times and never finished (a page killed inside it): NOT set aside for that (a
 *      cut-off claim is no answer, review R1); it is asked again at the next walk, and only its refusal counts
 *      (tests/crit-aside-retry.js holds the real payment's side of this)
 *
 * Each scenario runs in a child process with a time limit: the bug was a page that froze, which no timer in the same
 * process can stop. FOXY_WALLET_JS runs it against another joined wallet (on b30/final's, 3 hangs and 1 and 2 fail). */
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCENARIOS = ['post', 'taken', 'relaunch', 'froze'];
const LIMIT_MS = 45000;

if (!process.argv[2]) {
  let failed = 0;
  for (const name of SCENARIOS) {
    const r = spawnSync(process.execPath, [__filename, name], { timeout: LIMIT_MS, encoding: 'utf8', env: process.env });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal) { console.log('FAIL  ' + name + ' — never finished in ' + LIMIT_MS / 1000 + ' s (killed: ' + (r.signal || r.error.code) + ')'); failed += 1; continue; }
    if (r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + r.status + (r.stderr ? '\n' + String(r.stderr).slice(-800) : '')); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall unclaimed-poison checks pass');
  process.exit(failed ? 1 : 0);
}

const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
const MINT = 'https://m.test';
const scenario = process.argv[2];

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };

// a page, on `storage` where one is given (a relaunch), with the same phone words
function page(storage) {
  let mint;
  const phone = nativePhone({ words: PHONE_WORDS });
  const seen = [], answers = [];
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') { seen.push(String(m.url || '').replace(/^https:\/\/m\.test/, '')); return reply(w, m.id, mint.handle(m)); }
      if (m.action === 'inboxAnswer') { answers.push(m.status + ' ' + m.text); return reply(w, m.id, 'ok'); }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  const counters = () => JSON.stringify(phone.counters ? [...phone.counters].map(([k, v]) => [k, v instanceof Map ? [...v] : v]) : null);
  const keyset = () => JSON.parse(mint.handle({ url: MINT + '/v1/keysets', method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].id;
  const dump = () => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) o[ctx.storage.key(i)] = ctx.storage.getItem(ctx.storage.key(i)); return o; };
  return { ctx, W: ctx.W, seen, answers, counters, keyset, dump };
}
const forgedProof = (ks, amount) => ({ id: ks, amount, secret: crypto.randomBytes(32).toString('hex'), C: '02' + crypto.randomBytes(32).toString('hex') });
const json = (s, k, d) => { try { return JSON.parse(s.getItem(k) || '') || d; } catch (e) { return d; } };
// a v3 token, written by hand as a build before this fix kept one
const cashuA = (proofs) => 'cashuA' + Buffer.from(JSON.stringify({ token: [{ mint: MINT, proofs }], unit: 'sat' })).toString('base64url');

(async () => {
  if (scenario === 'post' || scenario === 'taken') {
    const P = page();
    const { W, ctx } = P;
    await W.connect(MINT, { remember: true });
    await W.primeLocks();
    const ks = P.keyset();
    if (scenario === 'post') {
      for (const amount of [2 ** 33, 65536]) {
        const ask = W.decodeRequest(W.paymentRequest(120, { purpose: 'receive' })) || {};
        const c0 = P.counters(), n0 = P.seen.length, a0 = P.answers.length;
        W._requestPaid(JSON.stringify({ id: ask.id, mint: MINT, unit: 'sat', proofs: [forgedProof(ks, amount)] }), 'inbox-' + amount);
        await settle(2000);
        const said = P.answers.slice(a0);
        ok(said.length === 1 && /^422 /.test(said[0]), '1  a forged ' + amount + ' posted to a request: answered 422', JSON.stringify(said));
        ok(!Object.keys(json(ctx.storage, 'foxy.req.unclaimed', {})).length, '1  ' + amount + ': nothing written to foxy.req.unclaimed', ctx.storage.getItem('foxy.req.unclaimed'));
        ok(!P.seen.slice(n0).some((p) => /checkstate|swap/.test(p)), '1  ' + amount + ': no checkstate and no swap asked', JSON.stringify(P.seen.slice(n0)));
        ok(P.counters() === c0, '1  ' + amount + ': no counter moved', c0 + ' -> ' + P.counters());
      }
      ok(Number(await W.balanceSats()) === 0, '1  nothing counted in the balance');
    } else {
      const twinText = W.paymentRequest(120, { purpose: 'receive' });
      const twin = W.decodeRequest(twinText) || {};
      const ask = W.decodeRequest(W.paymentRequest(120, { purpose: 'receive', twin: twinText })) || {};
      const pay = () => W._requestPaid(JSON.stringify({ id: ask.id, mint: MINT, unit: 'sat', proofs: [forgedProof(ks, 32768)] }), 'inbox-' + Date.now());
      pay();
      await settle(2000);
      ok(P.answers.length === 1 && /^422 /.test(P.answers[0]), '2  a forged 32768 the mint refuses: answered 422', JSON.stringify(P.answers));
      const row = json(ctx.storage, 'foxy.req.lockkeys', {})[ask.id] || null;
      ok(!!row && row.taken === undefined, '2  the request’s lock row is not left marked taken', JSON.stringify(row));
      const open = json(ctx.storage, 'foxy.req.open', {});
      ok(!!open[ask.id], '2  the request is still open');
      ok(!!open[twin.id] && !open[twin.id].twinPaid, '2  its twin is not left closed', JSON.stringify(open[twin.id]));
      const twinRow = json(ctx.storage, 'foxy.req.lockkeys', {})[twin.id] || null;
      ok(!twinRow || twinRow.taken === undefined, '2  nor the twin’s lock row marked taken', JSON.stringify(twinRow));
      pay();
      await settle(2000);
      ok(P.answers.length === 2 && !/already|been paid/i.test(P.answers[1]), '2  a second payment to it is read as a payment, not "already paid"', JSON.stringify(P.answers));
    }
    process.exit(failed ? 1 : 0);
  }

  // 3 and 4: a store with a row on foxy.req.unclaimed, then relaunches on it
  const first = page();
  await first.W.connect(MINT, { remember: true });
  const ks = first.keyset();
  const id = 'poison01';
  const amount = 2 ** 33;
  const rows = json(first.ctx.storage, 'foxy.req.unclaimed', {});
  rows[id] = { token: cashuA([forgedProof(ks, amount)]), at: Date.now(), amount, unit: 'sat', sats: amount, mint: MINT };
  if (scenario === 'froze') rows[id].tries = { open: 3, bad: 0 };
  first.ctx.storage.setItem('foxy.req.unclaimed', JSON.stringify(rows));
  let store = first.dump();
  const launches = scenario === 'froze' ? 1 : 4;
  for (let k = 1; k <= launches; k++) {
    const P = page(store);
    const n0 = P.seen.length;
    const t0 = Date.now();
    await P.W.connect(MINT, { remember: true });
    await P.W.claimUnclaimed();
    await settle(200);
    ok(Date.now() - t0 < 20000, (scenario === 'froze' ? '4' : '3') + '  launch ' + k + ': connect and the walk finish (' + (Date.now() - t0) + ' ms)');
    const row = json(P.ctx.storage, 'foxy.req.unclaimed', {})[id];
    ok(!!row, (scenario === 'froze' ? '4' : '3') + '  launch ' + k + ': the row is kept on the list, not deleted');
    ok(!P.seen.slice(n0).some((p) => /checkstate|swap/.test(p)), (scenario === 'froze' ? '4' : '3') + '  launch ' + k + ': no checkstate and no swap asked for it', JSON.stringify(P.seen.slice(n0)));
    const aside = !!(row && row.aside);
    const due = scenario === 'froze' ? Infinity : 3;
    // (a launch walks once at connect and may walk again: three refusals are reached by the third launch, never at the first)
    if (k === 1 || k >= due) ok(aside === (k >= due), (scenario === 'froze' ? '4' : '3') + '  launch ' + k + ': ' + (k >= due ? 'set aside' : 'not set aside yet'), JSON.stringify(row && { tries: row.tries, aside: row.aside }));
    if (k >= due) {
      ok(Number(await P.W.balanceSats()) === 0, (scenario === 'froze' ? '4' : '3') + '  launch ' + k + ': not counted in the balance', String(await P.W.balanceSats()));
      ok(!!row.stranded, (scenario === 'froze' ? '4' : '3') + '  launch ' + k + ': no longer holds the seed (stranded)');
    }
    if (scenario === 'froze') ok(!!row && row.tries && row.tries.open === 0 && row.tries.bad >= 1, '4  launch 1: asked again; its cut-offs no longer count, its refusal does', JSON.stringify(row && row.tries));
    if (k === 4) ok(JSON.stringify(row.tries) === JSON.stringify(json(store && { getItem: (x) => store[x] }, 'foxy.req.unclaimed', {})[id].tries),
      '3  launch 4: set aside, it is not asked about again');
    store = P.dump();
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + (e && e.stack)); process.exit(1); });
