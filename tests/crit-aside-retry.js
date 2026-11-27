'use strict';
/* crit-aside-retry.js — a real payment waiting to be claimed is never set aside because its claim was cut off, and a row
 * that is set aside is shown, asked again, and never marked failed (review of b31/crit-fixes, R1;
 * build/wallet/07-request-delivery.js `claimTryBegin`, `claimTryEnd`, `claimAsideDue`, `unclaimedAside`,
 * `unclaimedAsideBack`; 20-helpers.js `claimUnclaimed`; 08e-cashu-id.js `cidInboxTry`, `cidDrain`).
 *
 *     node tests/crit-aside-retry.js
 *
 *   1  cutoff  a real 120-sat payment locked to a request, kept with no route; three launches whose claim never comes back
 *              (the mint is slow, the page is closed inside the claim); a fourth launch with the mint well claims it: in
 *              the balance, the row gone, its entry not failed
 *   2  aside   the same payment refused three times as no mint's ecash: set aside, out of the balance, its pieces shown with
 *              the money set aside (`_onSetAside`), its entry not landed but not failed, its row and lock key kept, not
 *              asked again the same day; a day on it is asked again, claimed, and no longer shown as set aside (its
 *              entry settled, its setAside flag gone: backlog 494 d)
 *   5  gone    a row set aside, whose pieces this phone then takes in by another road (its own receiveToken: a scan of
 *              the same token); a day on its claim is answered "spent", the row goes, and its pieces are no longer shown
 *              as set aside (review of b32/lows-sweep, LOW 5; 20-helpers.js `claimUnclaimed`'s gone path)
 *   3  order   a row whose claim was cut off three times is asked after the others, and both are claimed
 *   4  cid     an Ecash ID delivery kept for later, read at three launches whose claim never comes back: never set aside,
 *              and taken at the launch with the mint well
 *
 * Each scenario runs in a child process with a time limit. FOXY_WALLET_JS runs it against another joined wallet (on
 * 3da74d45, 1 to 4 fail; on a5e85786, 5 fails). */
const { spawnSync } = require('child_process');

const SCENARIOS = ['cutoff', 'aside', 'order', 'cid', 'gone'];
const LIMIT_MS = 90000;

if (!process.argv[2]) {
  let failed = 0;
  for (const name of SCENARIOS) {
    const r = spawnSync(process.execPath, [__filename, name], { timeout: LIMIT_MS, encoding: 'utf8', env: process.env });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal) { console.log('FAIL  ' + name + ' — never finished in ' + LIMIT_MS / 1000 + ' s (killed: ' + (r.signal || r.error.code) + ')'); failed += 1; continue; }
    if (r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + r.status + (r.stderr ? '\n' + String(r.stderr).slice(-800) : '')); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall aside-retry checks pass');
  process.exit(failed ? 1 : 0);
}

const { loadReal, fakeMint, nativePhone, noBooks, PHONE_WORDS } = require('./harness');
const MINT = 'https://m.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const scenario = process.argv[2];
const DAY_MS = 86400000;

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* A page on `storage` (a relaunch), at the one fake mint. `hang`: no checkstate or swap is ever answered, as a page closed
 * while a slow mint was asked. `cid`: the Ecash ID's relays and inbox stubbed, as tests/cashu-id.js does. */
let theMint = null;
function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: opts.words || PHONE_WORDS });
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    storage: opts.storage || undefined,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        if (opts.hang && (opts.hang === 'swap' ? /\/v1\/swap$/ : /\/v1\/(checkstate|swap)$/).test(String(m.url))) { ctx.hung = (ctx.hung || 0) + 1; return; }
        return reply(w, m.id, theMint.handle(m));
      }
      if (m.action === 'inboxAnswer') return reply(w, m.id, 'ok');
      if (m.action === 'nostrSend') { (ctx.relay = ctx.relay || []).push(m.body); return reply(w, m.id, '3'); }
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!theMint) theMint = fakeMint(w, { p2pk: true }); },
  });
  // (a relaunch claims what an earlier page wrote down: its books were that page's, judged from a store with money waiting)
  if (opts.storage) noBooks(ctx, 'a relaunch on an earlier page\u2019s store');
  ctx.W._nodeProbeDelay = [DAY_MS, DAY_MS];
  ctx.W._cashuIdRetryMs = 40;
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.dump = () => { const s = ctx.storage, d = {}; for (let i = 0; i < s.length; i++) d[s.key(i)] = s.getItem(s.key(i)); return d; };
  ctx.json = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  return ctx;
}
const offline = (W) => W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const rowsOf = (c) => c.json('foxy.req.unclaimed', {});
const entryOf = (c, id) => (c.json('foxy.cashu.log', []) || []).find((e) => e && e.hash === 'req-' + id) || null;
const asideSum = (c) => (c.json('foxy.cashu.unproved.aside', []) || []).reduce((n, r) => n + (r.proofs || []).reduce((m, p) => m + Number(p.amount), 0), 0);

// a real payment of `sats`, locked to a fresh request of `rx`, kept on foxy.req.unclaimed with no route; answers its request id
async function keptPayment(rx, payer, sats) {
  const ask = rx.W.decodeRequest(rx.W.paymentRequest(sats, { purpose: 'receive' })) || {};
  const pay = await payer.W.sendToken(sats, { unit: 'sat', lockTo: ask.lockTo });
  offline(rx.W);
  rx.W._requestPaid(JSON.stringify({ id: ask.id, mint: MINT, unit: 'sat', proofs: rx.W.tokenInfo(pay.token).proofs }), 'inbox-' + ask.id);
  await settle();
  return ask.id;
}
async function twoPages() {
  const rx = page();
  await rx.W.connect(MINT, { remember: true });
  await rx.W.primeLocks();
  const payer = page({ words: OTHER_WORDS });
  await payer.W.connect(MINT, { remember: true });
  await payer.W.claim((await payer.W.invoice(900, '')).hash);
  return { rx, payer };
}

(async () => {
  if (scenario === 'cutoff') {
    const { rx, payer } = await twoPages();
    const id = await keptPayment(rx, payer, 120);
    ok(!!rowsOf(rx)[id] && Number(await rx.W.balanceSats()) === 120, '1  kept with no route, counted: 120');
    let store = rx.dump();
    for (let k = 1; k <= 3; k++) {
      const P = page({ storage: store, hang: true });
      await P.W.connect(MINT, { remember: true });
      P.W.claimUnclaimed();
      await settle(1500);
      ok((P.hung || 0) > 0, '1  launch ' + k + ': the claim was begun and never answered (page closed)');
      store = P.dump();
    }
    const Q = page({ storage: store });
    await Q.W.connect(MINT, { remember: true });
    await Q.W.claimUnclaimed();
    await settle(800);
    await Q.W.claimUnclaimed();
    await settle(400);
    const row = rowsOf(Q)[id];
    ok(!row, '1  launch 4, the mint well: the payment is claimed, its row gone', JSON.stringify(row && { tries: row.tries, aside: row.aside }));
    ok(Number(await Q.W.balanceSats()) === 120, '1  launch 4: 120 in the balance', String(await Q.W.balanceSats()));
    const e = entryOf(Q, id);
    ok(!!e && e.state !== 'failed' && !e.setAside, '1  launch 4: its entry is not failed nor set aside', JSON.stringify(e && { state: e.state, settled: e.settled, setAside: e.setAside }));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'aside') {
    const { rx, payer } = await twoPages();
    const id = await keptPayment(rx, payer, 120);
    let store = rx.dump();
    const P = page({ storage: store });
    const told = [];
    P.W.onSetAside((list) => told.push(list));
    await P.W.connect(MINT, { remember: true });
    // the wallet's own refusal, as no mint's ecash (`foxyNotEcash`): for a readable token only a stand-in gives it
    const real = P.W.receiveToken;
    let asked = 0;
    P.W.receiveToken = function () { asked += 1; const e = new Error('That is not a Cashu token.'); e.foxyNotEcash = true; return Promise.reject(e); };
    for (let k = 0; k < 4; k++) { await P.W.claimUnclaimed(); await settle(200); }
    const row = rowsOf(P)[id];
    ok(asked === 3, '2  refused three times, then not asked again the same day', 'asked ' + asked);
    ok(!!row && !!row.aside, '2  the row is set aside and kept', JSON.stringify(row && { tries: row.tries, aside: row.aside }));
    ok(!!P.json('foxy.req.lockkeys', {})[id], '2  its lock key is kept');
    ok(Number(await P.W.balanceSats()) === 0, '2  out of the balance', String(await P.W.balanceSats()));
    ok(asideSum(P) === 120, '2  its pieces are kept with the money set aside: 120', String(asideSum(P)));
    ok(told.length === 1 && told[0][0] && told[0][0].amount === 120, '2  and said once (_onSetAside, 120)', JSON.stringify(told));
    const e = entryOf(P, id);
    ok(!!e && e.state !== 'failed' && e.settled === false, '2  its entry is not landed, and not failed', JSON.stringify(e && { state: e.state, settled: e.settled, setAside: e.setAside }));
    P.W.receiveToken = real;
    // a day on (its last asking moved back two days): asked again, at the real mint
    const rows = rowsOf(P);
    rows[id].aside.tried = Date.now() - 2 * DAY_MS;
    rows[id].aside.at = Date.now() - 2 * DAY_MS;
    P.storage.setItem('foxy.req.unclaimed', JSON.stringify(rows));
    store = P.dump();
    const Q = page({ storage: store });
    await Q.W.connect(MINT, { remember: true });
    await Q.W.claimUnclaimed();
    await settle(800);
    ok(!rowsOf(Q)[id], '2  a day on, asked again and claimed', JSON.stringify(rowsOf(Q)[id] || null));
    ok(Number(await Q.W.balanceSats()) === 120, '2  120 in the balance', String(await Q.W.balanceSats()));
    ok(asideSum(Q) === 0, '2  and no longer shown as set aside', String(asideSum(Q)));
    const e2 = entryOf(Q, id);
    ok(!!e2 && e2.state !== 'failed', '2  its entry is not failed', JSON.stringify(e2 && { state: e2.state, settled: e2.settled }));
    // settled, and no longer said to be set aside (backlog 494 d)
    ok(!!e2 && e2.settled === true && !e2.setAside, '2  its entry is settled and no longer marked set aside', JSON.stringify(e2 && { settled: e2.settled, setAside: e2.setAside }));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'gone') {
    const { rx, payer } = await twoPages();
    const id = await keptPayment(rx, payer, 120);
    const P = page({ storage: rx.dump() });
    await P.W.connect(MINT, { remember: true });
    const real = P.W.receiveToken;
    P.W.receiveToken = function () { const e = new Error('That is not a Cashu token.'); e.foxyNotEcash = true; return Promise.reject(e); };
    for (let k = 0; k < 4; k++) { await P.W.claimUnclaimed(); await settle(200); }
    P.W.receiveToken = real;
    ok(!!(rowsOf(P)[id] || {}).aside && asideSum(P) === 120, '5  set aside: 120 shown with the money set aside', String(asideSum(P)));
    // the same pieces taken in by another road: this phone's own swap of its token
    const token = rowsOf(P)[id].token;
    let took = null;
    try { took = await P.W.receiveToken(token, {}); } catch (e) { took = e; }
    ok(!!took && !(took instanceof Error), '5  the token itself is taken in by this phone', String(took && (took.message || JSON.stringify(took))));
    const rows = rowsOf(P);
    if (rows[id]) { rows[id].aside.tried = Date.now() - 2 * DAY_MS; rows[id].aside.at = Date.now() - 2 * DAY_MS; P.storage.setItem('foxy.req.unclaimed', JSON.stringify(rows)); }
    const Q = page({ storage: P.dump() });
    await Q.W.connect(MINT, { remember: true });
    await Q.W.claimUnclaimed();
    await settle(800);
    ok(!rowsOf(Q)[id], '5  a day on, its claim is answered spent and the row goes', JSON.stringify(rowsOf(Q)[id] || null));
    ok(asideSum(Q) === 0, '5  and its pieces are no longer shown as set aside', String(asideSum(Q)));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'order') {
    const { rx, payer } = await twoPages();
    const first = await keptPayment(rx, payer, 64);
    const second = await keptPayment(rx, payer, 32);
    const rows = rowsOf(rx);
    rows[first].tries = { open: 3, bad: 0 };
    rx.storage.setItem('foxy.req.unclaimed', JSON.stringify(rows));
    const P = page({ storage: rx.dump() });
    await P.W.connect(MINT, { remember: true });
    const real = P.W.receiveToken;
    const order = [];
    P.W.receiveToken = function (t, o) { order.push(String(o && o.hash)); return real.apply(this, arguments); };
    await P.W.claimUnclaimed();
    await settle(800);
    await P.W.claimUnclaimed();
    await settle(400);
    ok(order[0] === 'req-' + second, '3  the row cut off three times is asked after the other', JSON.stringify(order));
    ok(!rowsOf(P)[first] && !rowsOf(P)[second], '3  both are claimed, neither set aside', JSON.stringify(rowsOf(P)));
    ok(Number(await P.W.balanceSats()) === 96, '3  96 in the balance', String(await P.W.balanceSats()));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'cid') {
    const A = page();
    const B = page({ words: OTHER_WORDS });
    await A.W.connect(MINT, { remember: true });
    await B.W.connect(MINT, { remember: true });
    await B.W.claim((await B.W.invoice(3000, '')).hash);
    const mine = await A.W.cashuIdMine();
    const added = await B.W.cashuIdAdd(mine.text, 'Alice');
    await B.W.cashuIdPay(added.cid.id, 7);
    const body = (B.relay || [])[0];
    ok(!!body, '4  a delivery of 7 went over the relays');
    // read first while the mint will not swap: kept for later
    const keep = theMint.handle;
    theMint.handle = (m) => (/\/v1\/swap$/.test(String(m.url)) ? '403\n<html>Attention Required</html>' : keep(m));
    const got = await A.W._cashuIdArrived(body);
    theMint.handle = keep;
    ok(A.json('foxy.cid.inbox', []).length === 1, '4  kept for later (' + got + ')');
    let store = A.dump();
    for (let k = 1; k <= 3; k++) {
      // (only the swap hangs: a relaunch asks the mint's checkstate about the swap cut off before, and that is answered)
      const P = page({ storage: store, hang: 'swap' });
      // (each step held to a time: a reading that never comes back holds what waits behind it, and the page is then closed)
      const upTo = (p) => Promise.race([Promise.resolve(p).catch(() => null), wait(3000)]);
      await upTo(P.W.connect(MINT, { remember: true }));
      await upTo(P.W.cashuIdMine());
      await upTo(P.W.cashuIdShown());
      await upTo(P.W.cashuIdCheckNow());
      await wait(500);
      const rows = P.json('foxy.cid.inbox', []);
      ok((P.hung || 0) > 0 && rows.length === 1 && !rows[0].aside, '4  launch ' + k + ': read, never answered, not set aside', JSON.stringify(rows.map((r) => ({ tries: r.tries, aside: r.aside }))));
      store = P.dump();
    }
    const Q = page({ storage: store });
    await Q.W.connect(MINT, { remember: true });
    await Q.W.cashuIdMine();
    try { await Q.W.cashuIdShown(); } catch (e) {}
    await Q.W.cashuIdCheckNow();
    await wait(1500);
    await Q.W.cashuIdCheckNow();
    await wait(1000);
    ok(!Q.json('foxy.cid.inbox', []).length, '4  launch 4, the mint well: taken, nothing left waiting', JSON.stringify(Q.json('foxy.cid.inbox', []).map((r) => ({ tries: r.tries, aside: r.aside }))));
    ok(Number(await Q.W.balanceSats()) >= 7, '4  in the balance', String(await Q.W.balanceSats()));
    process.exit(failed ? 1 : 0);
  }
  console.log('FAIL  no scenario ' + scenario);
  process.exit(1);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + (e && e.stack)); process.exit(1); });
