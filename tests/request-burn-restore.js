'use strict';
/* request-burn-restore.js — the attack of B4-H10 as a person meets it: a stranger who has seen this phone's request codes and
 * its ANY WALLET code sends forged payments, again and again, over days and across app kills, between real payments; and then
 * the phone is lost, and its words are restored on another. The restore finds every sat the phone held, and the run of
 * counters the mint never signed stays inside the bound the code states (build/wallet/07-request-delivery.js `requestTurn`,
 * `requestRunAdd`, REQUEST_RUN_MOST, REQUEST_RUN_HARD; 08e-cashu-id.js `cidPoolTake`; 15-receiving.js `_recoverSwapsOnce`;
 * 13-restore.js `scanSeed`, RESTORE_GAP; review of b5/request-burn, fixes 2 and 3).
 *
 *     node tests/request-burn-restore.js            # every scenario
 *     node tests/request-burn-restore.js days       # one
 *
 * The run is read off this phone's own traffic, as tests/request-burn-run.js reads it: every /v1/swap adds its outputs, a
 * swap the mint signs ends it. The restore is a second phone with the same words and no counters, walking the same mint.
 *
 *   1  restore  a phone with money: forty forged posts to request codes and forty forged deliveries to ANY WALLET codes,
 *               with real payments of both kinds between them; the longest run stays at or under REQUEST_RUN_MOST (500), and
 *               the words restored elsewhere find the whole balance
 *   2  days     a phone that holds nothing at its mint (no heal): forged deliveries every "day" for seven days (25 hours moved
 *               on each), the reviewer's probe that reached 715, 780, 845, 910, 975 and passed RESTORE_GAP on day 6. The
 *               longest run stays at or under REQUEST_RUN_HARD (800) on every day (the stop has no clock, fix 3); a payment
 *               by message is then answered 422, nothing taken; a payment that cannot be refused (locked to this phone, no
 *               locktime, its DLEQ) still lands by ANY WALLET, ends the run, and the restore finds it
 *   3  kill     forged posts whose swaps are out when the app is killed (the mint never answers): the launch after finds each
 *               was never made and adds its outputs to the run (fix 2), so after three such kills the run is what the traffic
 *               says, never under it; the attack goes on after each, and the restore finds the whole balance
 *   4  relaunch forged request payments cut off by a kill (one plain, one locked to its request's key) stay waiting (`foxy.req.unclaimed`), and every walk after asks for it
 *               again (`claimUnclaimed`): the red team's probe, 17 launches and a restore that found 1,984 of 2,100. Twenty
 *               launches within minutes ask it once (refused as not verified, asked again 12 hours on, `claimNvDue`);
 *               twenty more, each 13 hours on, each ask it, through the request rule's turn, so the run is healed before it
 *               passes REQUEST_RUN_MOST; they are never counted in the balance nor hold the seed, said only as waiting to be checked (`unproved`,
 *               `noHold`), and the restore finds
 *               the pile
 *
 * Each scenario runs in a child process with a time limit. FOXY_WALLET_JS runs it against another joined wallet. */
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCENARIOS = ['restore', 'days', 'kill', 'relaunch'];
const LIMIT_MS = 420000;

if (!process.argv[2]) {
  let failed = 0;
  for (const name of SCENARIOS) {
    const r = spawnSync(process.execPath, [__filename, name], { timeout: LIMIT_MS, encoding: 'utf8', env: process.env });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal) { console.log('FAIL  ' + name + ' — never finished in ' + LIMIT_MS / 1000 + ' s (killed: ' + (r.signal || r.error.code) + ')'); failed += 1; continue; }
    if (r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + r.status + (r.stderr ? '\n' + String(r.stderr).slice(-800) : '')); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall request-burn-restore checks pass');
  process.exit(failed ? 1 : 0);
}

const { loadReal, fakeMint, nativePhone, noBooks, PHONE_WORDS } = require('./harness');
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
/* A page of the phone `phone` (its counters and lock keys), over `storage` where given. `ctx.hang`: its swaps are sent to the
 * mint, which applies nothing, and never answered (the app killed while they are out). */
function page(words, o) {
  const opts = o || {};
  const phone = opts.phone || nativePhone({ words: words || PHONE_WORDS });
  const seen = [], answers = [];
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    storage: opts.storage,
    bridge: (w, m) => {
      if (ctx.dead) return;
      if (m.action === 'mintRequest') {
        const where = String(m.url || '').replace(/^https:\/\/m\.test/, '');
        seen.push(where);
        if (/\/v1\/swap$/.test(where)) {
          let body = {};
          try { body = JSON.parse(m.body || '{}'); } catch (e) { body = {}; }
          const outs = (body.outputs || []).length;
          if (ctx.hang) { ctx.run += outs; ctx.longest = Math.max(ctx.longest, ctx.run); ctx.hung += 1; return; }
          const out = theMint.handle(m);
          const signed = /^200\b/.test(out);
          if (signed) ctx.signed += 1; else ctx.refused += 1;
          ctx.run = signed ? 0 : ctx.run + outs;
          ctx.longest = Math.max(ctx.longest, ctx.run);
          return reply(w, m.id, out);
        }
        return reply(w, m.id, theMint.handle(m));
      }
      if (m.action === 'inboxAnswer') { answers.push(m.status + ' ' + m.text); return reply(w, m.id, 'ok'); }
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
  Object.assign(ctx, { phone, seen, answers, run: opts.run || 0, longest: opts.longest || 0, signed: 0, refused: 0, hung: 0, hang: false, dead: false });
  ctx.json = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  return ctx;
}
const snapshot = (c) => {
  const all = {};
  for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); all[k] = c.storage.getItem(k); }
  return all;
};
const pileOf = (c) => c.json('foxy.cashu.proofs.' + MINT, []);
const swapsAsked = (asked) => asked.filter((p) => /\/v1\/swap$/.test(p)).length;

// what the same words find on a phone with no counters, at the same mint (13-restore.js `scanSeed`)
async function restored() {
  const fresh = page(PHONE_WORDS);
  noBooks(fresh, 'a restore: its pile comes from the walk, with no entries');
  await fresh.W.connect(MINT, { remember: true });
  /* The phone serves a restore only 1,000 counters past its next one: a row past it comes back partial, and adopting it moves
   * the counter, so the person's RESTORE again looks further (13-restore.js; the restore screen offers it for a partial row) */
  let rows = [], passes = 0;
  do {
    rows = await fresh.W.scanSeed(null, [MINT]);
    await fresh.W.adoptScan(rows, { merge: true });
    passes += 1;
  } while (passes < 8 && rows.some((r) => r.partial));
  return { sats: Number(await fresh.W.balanceSats()), passes, rows: rows.map((r) => ({ url: r.url, state: r.state, partial: !!r.partial })) };
}

(async () => {
  let rx = page();
  await rx.W.connect(MINT, { remember: true });
  await rx.W.primeLocks();
  if (scenario !== 'days') await rx.W.claim((await rx.W.invoice(2000, '')).hash);
  await rx.W.cashuIdMine();
  await settle(200);
  Object.assign(rx, { run: 0, longest: 0, signed: 0, refused: 0 });
  const ks = JSON.parse(theMint.handle({ url: MINT + '/v1/keysets', method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].id;
  const keys = JSON.parse(theMint.handle({ url: MINT + '/v1/keys/' + ks, method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].keys;
  const top = Math.max(...Object.keys(keys).map(Number));
  const CT = rx.window.CashuTS;
  const point = () => CT.pointFromHex(G).multiply(BigInt('0x' + crypto.randomBytes(31).toString('hex')) + 1n).toHex(true);
  // a forged piece: a real keyset, an amount it issues, a C on the curve; locked to `pub` (ANY WALLET) or plain (a request)
  const forged = (pub) => ({ id: ks, amount: top, C: point(),
    secret: pub ? JSON.stringify(['P2PK', { nonce: crypto.randomBytes(16).toString('hex'), data: pub, tags: [['sigflag', 'SIG_INPUTS']] }])
      : crypto.randomBytes(32).toString('hex') });
  const payer = page(OTHER_WORDS);
  await payer.W.connect(MINT, { remember: true });
  await payer.W.claim((await payer.W.invoice(20000, '')).hash);
  const realOf = async (sats, o) => {
    const pay = await payer.W.sendToken(sats, Object.assign({ unit: 'sat' }, o && o.lockTo ? { lockTo: o.lockTo } : {}));
    const proofs = plain(rx.W.tokenInfo(pay.token).proofs);
    if (o && o.noDleq) proofs.forEach((p) => { delete p.dleq; });
    return proofs;
  };
  const request = (sats) => rx.W.decodeRequest(rx.W.paymentRequest(sats || 120, { purpose: 'receive' })) || {};
  const post = async (id, proofs, tag, wait) => {
    const a0 = rx.answers.length, n0 = rx.seen.length;
    rx.W._requestPaid(JSON.stringify({ id, mint: MINT, unit: 'sat', proofs }), 'inbox-' + tag);
    await settle(wait || 2500);
    return { said: rx.answers.slice(a0), asked: rx.seen.slice(n0) };
  };
  const deliver = async (req, proofs) => {
    const n0 = rx.seen.length;
    let st;
    try { st = await rx.W._cashuIdArrived(JSON.stringify({ id: req.id, memo: 'x', mint: MINT, unit: 'sat', proofs })); } catch (e) { st = 'threw ' + e.message; }
    await settle(400);
    return { st, swapped: swapsAsked(rx.seen.slice(n0)) };
  };
  const pileSats = () => pileOf(rx).reduce((n, p) => n + (Number(p && p.amount) || 0), 0);
  const age = (ms) => {
    // (the ledger of counters reserved, card-money-fix3, keeps no clock; its ranges are dated back all the same)
    const led = rx.json('foxy.counter.out', { e: [] });
    (led.e || []).forEach((x) => { x.at = Date.now() - ms; });
    rx.storage.setItem('foxy.counter.out', JSON.stringify(led));
    const c = rx.json('foxy.cid.poolrefused', {});
    Object.keys(c).forEach((k) => { c[k].at = Date.now() - ms; });
    rx.storage.setItem('foxy.cid.poolrefused', JSON.stringify(c));
  };

  if (scenario === 'restore') {
    let real = 0;
    for (let round = 0; round < 4; round++) {
      for (let k = 0; k < 10; k++) await post(request().id, [forged()], 'f' + round + '-' + k);
      for (let k = 0; k < 10; k++) { const req = await rx.W.cashuIdAnyRequest({ unit: 'sat' }); await deliver(req, [forged(req.pub)]); }
      // the real ones between: a request paid by message, and ANY WALLET with and without its DLEQ
      const r1 = await post(request(100).id, await realOf(100, { noDleq: round % 2 === 1 }), 'real' + round);
      if (r1.said.some((s) => /^200/.test(s))) real += 100;
      const req = await rx.W.cashuIdAnyRequest({ unit: 'sat' });
      const d = await deliver(req, await realOf(50, { lockTo: req.pub }));
      if (d.st === 'taken') real += 50;
    }
    const bal = pileSats();
    ok(Number(await rx.W.balanceSats()) === bal, '1  the balance is the pile: nothing forged is counted', (await rx.W.balanceSats()) + ' against ' + bal);
    ok(real === 600, '1  every real payment between the forged ones landed', 'landed ' + real + ' of 600');
    ok(rx.longest <= 500, '1  the longest run of unsigned counters stays at or under REQUEST_RUN_MOST (500)', 'longest ' + rx.longest + ', refused ' + rx.refused + ', signed ' + rx.signed);
    ok(bal >= 2000 + 600 - 40, '1  the phone keeps its money (a heal costs no more than the mint’s fee)', String(bal));
    const r = await restored();
    ok(r.sats === bal, '1  the words restored on another phone find the whole balance', 'restored ' + r.sats + ' of ' + bal + ' ' + JSON.stringify(r.rows));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'days') {
    ok(Number(await rx.W.balanceSats()) === 0, '2  this phone holds nothing at its mint');
    const perDay = [];
    for (let day = 0; day < 7; day++) {
      let sw = 0;
      for (let q = 0; q < 12; q++) { const req = await rx.W.cashuIdAnyRequest({ unit: 'sat' }); sw += (await deliver(req, [forged(req.pub)])).swapped; }
      for (let q = 0; q < 3; q++) sw += swapsAsked((await post(request().id, [forged()], 'd' + day + '-' + q)).asked);
      perDay.push(day + ': ' + sw + ' swapped, longest ' + rx.longest);
      age(25 * 3600 * 1000);
    }
    ok(rx.longest <= 800, '2  seven days of forged payments: the longest run stays at or under REQUEST_RUN_HARD (800)', perDay.join('; '));
    const r1 = await post(request(120).id, await realOf(120), 'real-plain');
    ok(r1.said.length === 1 && /^422 /.test(r1.said[0]) && swapsAsked(r1.asked) === 0, '2  a payment by message that could be refused is answered 422, nothing taken', JSON.stringify(r1));
    const req = await rx.W.cashuIdAnyRequest({ unit: 'sat' });
    const d = await deliver(req, await realOf(64, { lockTo: req.pub }));
    ok(d.st === 'taken' && Number(await rx.W.balanceSats()) === 64, '2  one that cannot be refused (locked to this phone, no locktime, its DLEQ) lands by ANY WALLET', JSON.stringify(d));
    ok(require('./counter-ledger-kit').runOf(rx) === 0, '2  and its landing ends the run', JSON.stringify(rx.json('foxy.counter.out', {})).slice(0, 300));
    const r2 = await post(request(120).id, await realOf(120), 'real-after');
    ok(r2.said.length === 1 && /^200/.test(r2.said[0]), '2  after which a payment by message lands again', JSON.stringify(r2.said));
    ok(rx.longest <= 800, '2  the longest run, all told, at or under 800', 'longest ' + rx.longest);
    const r = await restored();
    ok(r.sats === 64 + 120, '2  the words restored on another phone find both', 'restored ' + r.sats + ' ' + JSON.stringify(r.rows));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'kill') {
    const KILLS = 3;
    let landed = 0;
    for (let kill = 0; kill < KILLS; kill++) {
      // the attack, then four forged posts whose swaps are out when the app is killed
      for (let k = 0; k < 4; k++) await post(request().id, [forged()], 'k' + kill + '-' + k);
      rx.hang = true;
      const hung0 = rx.hung;
      for (let k = 0; k < 4; k++) rx.W._requestPaid(JSON.stringify({ id: request().id, mint: MINT, unit: 'sat', proofs: [forged()] }), 'inbox-h' + kill + '-' + k);
      for (let i = 0; i < 20 && rx.hung - hung0 < 4; i++) await settle(500);
      const out = rx.hung - hung0;
      const snap = snapshot(rx);
      rx.dead = true;
      // the next launch, three minutes on: the records look old enough to ask about
      const sw = JSON.parse(snap['foxy.cashu.swaps'] || '[]');
      sw.forEach((r) => { r.at = Number(r.at) - 200; delete r.tried; delete r.lastTry; });
      snap['foxy.cashu.swaps'] = JSON.stringify(sw);
      const before = rx.run;
      const runN = () => require('./counter-ledger-kit').runOf(rx);
      rx = page(PHONE_WORDS, { phone: rx.phone, storage: snap, run: rx.run, longest: rx.longest });
      await rx.W.connect(MINT, { remember: true });
      for (let i = 0; i < 3; i++) { await rx.W.recoverSwaps(); await settle(400); }
      const left = rx.json('foxy.cashu.swaps', []).length;
      ok(out >= 1 && left === 0, '3  kill ' + (kill + 1) + ': the ' + out + ' swap(s) out are found never made and let go', 'left ' + left);
      // (the traffic since too: the launch claims the cut-off payment kept on trust again, `claimUnclaimed`, and that is refused)
      ok(runN() >= rx.run, '3  kill ' + (kill + 1) + ': their outputs are added to the run, which is never under what the traffic says', 'run ' + runN() + ', traffic ' + rx.run + ' (' + before + ' at the kill)');
      const r = await post(request(100).id, await realOf(100), 'real' + kill);
      if (r.said.some((s) => /^200/.test(s))) landed += 100;
    }
    ok(landed === 100 * KILLS, '3  the real payments after each kill land', 'landed ' + landed);
    for (let k = 0; k < 8; k++) await post(request().id, [forged()], 'end' + k);
    /* What the phone holds at the mint (its pile): not the balance, which also counts a request payment taken in before its swap
     * (`unclaimedSats`), here the forged ones the kills cut off, kept on trust (a finding of this suite, reported, not this fix) */
    const bal = pileSats();
    ok(rx.longest <= 500 + 4 * 113, '3  the longest run stays inside the room four swaps out take past REQUEST_RUN_MOST', 'longest ' + rx.longest);
    const rr = await restored();
    ok(rr.sats === bal, '3  the words restored on another phone find the whole balance', 'restored ' + rr.sats + ' of ' + bal + ' ' + JSON.stringify(rr.rows));
    process.exit(failed ? 1 : 0);
  }


  if (scenario === 'relaunch') {
    /* two forged posts, each with its swap out when the app is killed (two kills: the second waits behind the first under the proof
     * lock): one plain, and one locked to its request's own key (the recheck's variant D: locked to this phone, so it was kept as
     * money, 65,536 in the balance, and held the seed) */
    let snap = null;
    const cut = async (proofsOf, tag) => {
      if (snap) { rx = page(PHONE_WORDS, { phone: rx.phone, storage: snap, run: rx.run, longest: rx.longest }); await rx.W.connect(MINT, { remember: true }); await rx.W.primeLocks(); await settle(400); }
      const hung0 = rx.hung;
      rx.hang = true;
      const q = request();
      rx.W._requestPaid(JSON.stringify({ id: q.id, mint: MINT, unit: 'sat', proofs: [proofsOf(q)] }), 'inbox-' + tag);
      for (let i = 0; i < 40 && rx.hung - hung0 < 1; i++) await settle(500);
      ok(rx.hung - hung0 === 1, '4  ' + tag + ': its swap is out at the kill', 'hung ' + (rx.hung - hung0));
      snap = snapshot(rx);
      rx.dead = true;
      const sw = JSON.parse(snap['foxy.cashu.swaps'] || '[]');
      sw.forEach((r) => { r.at = Number(r.at) - 200; delete r.tried; delete r.lastTry; });
      snap['foxy.cashu.swaps'] = JSON.stringify(sw);
      return q;
    };
    await cut(() => forged(), 'a plain forged post');
    await cut((q) => { ok(!!q.lockTo, '4  a request names its lock key'); return forged(q.lockTo); }, 'a forged post locked to its request\u2019s key');
    const launch = async (ageNv) => {
      if (ageNv) {
        const u = JSON.parse(snap['foxy.req.unclaimed'] || '{}');
        Object.values(u).forEach((r) => { if (r && r.nv) { r.nv.last = Date.now() - 13 * 3600 * 1000; r.nv.first = Math.min(Number(r.nv.first) || Date.now(), Date.now() - 13 * 3600 * 1000); } });
        snap['foxy.req.unclaimed'] = JSON.stringify(u);
      }
      rx = page(PHONE_WORDS, { phone: rx.phone, storage: snap, run: rx.run, longest: rx.longest });
      await rx.W.connect(MINT, { remember: true });
      for (let i = 0; i < 2; i++) { await rx.W.recoverSwaps(); await settle(400); }
      await settle(400);
      const out = { refused: rx.refused, rows: Object.keys(rx.json('foxy.req.unclaimed', {})).length, bal: Number(await rx.W.balanceSats()), pile: pileSats() };
      snap = snapshot(rx); rx.dead = true;
      return out;
    };
    let refusedSoon = 0, unprovedShown = 0;
    for (let L = 0; L < 20; L++) { const o = await launch(false); refusedSoon += o.refused; if (o.bal !== o.pile) unprovedShown += 1; }
    ok(refusedSoon <= 2, '4  twenty launches within minutes ask the mint for each at most once', 'refused ' + refusedSoon);
    ok(unprovedShown === 0, '4  and the balance never counts it (it is the pile)', 'launches that counted it ' + unprovedShown);
    { const rows = Object.values(rx.json('foxy.req.unclaimed', {}));
      ok(rows.length === 2 && rows.every((r) => r.unproved === true && r.noHold === true), '4  both wait marked unproved and holding no seed, the locked one too',
        JSON.stringify(rows.map((r) => ({ unproved: r.unproved, noHold: r.noHold, amount: r.amount }))));
      ok(Number(rx.W.unprovedWaiting()) === 2 && Number(rx.W.arrivingIn('sat')) === 0, '4  said as waiting to be checked, with no figure: never as an amount arriving',
        JSON.stringify({ unproved: rx.W.unprovedWaiting(), arriving: rx.W.arrivingIn('sat') })); }
    let refusedLate = 0;
    for (let L = 0; L < 20; L++) refusedLate += (await launch(true)).refused;
    ok(rx.longest <= 500, '4  twenty more, 13 hours apart: the longest run stays at or under REQUEST_RUN_MOST (500)', 'longest ' + rx.longest + ', refused ' + refusedLate);
    rx = page(PHONE_WORDS, { phone: rx.phone, storage: snap, run: rx.run, longest: rx.longest });
    await rx.W.connect(MINT, { remember: true });
    await settle(400);
    const r = await post(request(100).id, await realOf(100), 'real-after');
    ok(r.said.some((x) => /^200/.test(x)), '4  a real payment after them lands', JSON.stringify(r.said));
    const bal = pileSats();
    const rr = await restored();
    ok(rr.sats === bal, '4  the words restored on another phone find the whole pile', 'restored ' + rr.sats + ' of ' + bal + ' ' + JSON.stringify(rr.rows));
    process.exit(failed ? 1 : 0);
  }
  console.log('FAIL  no scenario ' + scenario);
  process.exit(1);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + (e && e.stack)); process.exit(1); });
