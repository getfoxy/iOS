'use strict';
/* cid-pool-burn.js — deliveries to ANY WALLET's published key cannot leave a run of unsigned counters past the gap a restore
 * from the words gives up at (review of the outside audit C, B4-H10; build/wallet/08e-cashu-id.js `cidPoolTake`,
 * `cidPoolSwap`, `cidPoolRow`, `cidPoolRefusals`, `cidPoolRefusedNote`, CID_POOL_REFUSED `foxy.cid.poolrefused`,
 * CID_POOL_REST_MS; 07-request-delivery.js `requestTurn`, `requestSwapOut`; the run, the ledger of counters reserved, `counterOutRun`).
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
 *   4  room     with the ten rows full, one more delivery is not refused ('again'): its request is left unmarked as heard
 *               (`cidAnyOwe`, `cidAnyAsked`), so the relays are asked for it again at the next listen, and that listen's end
 *               marks it as any other (review of b5/request-burn, fix 1)
 *   5  date     a kept row past its 30-day date stays while its ANY WALLET row lives (`cidPoolLives`), and is taken once its
 *               gate opens; a kept row whose ANY WALLET row is gone goes by its date (fix 1)
 *   6  pass     a continuing attack that keeps the request's gate shut every day: an honest payment with no DLEQ kept behind
 *               forged ones still lands, by the hour's pass given to one kept row at random (`cidPoolPassDue`), the run of
 *               unsigned counters staying under REQUEST_RUN_MOST; a forged kept row the mint refuses over three days is let go
 *               (`cidPoolKeptRefused`) (fix 1)
 *
 * Each scenario runs in a child process with a time limit. FOXY_WALLET_JS runs it against another joined wallet (on
 * 9d130f99, 1 and 3 fail). */
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCENARIOS = ['burn', 'honest', 'noheal', 'room', 'date', 'pass'];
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
      if (m.action === 'cashuIdInboxOpen') ctx.opens.push(Array.isArray(m.any) ? m.any.slice() : []);
      if (/^cashuId(Inbox|Copies)(Open|Close)$/.test(m.action)) return reply(w, m.id, m.action.endsWith('Close') ? 'ok' : '1');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!theMint) theMint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [DAY_MS, DAY_MS];
  ctx.W._cashuIdAheadMs = 3600000;
  Object.assign(ctx, { seen, opens: [], run: 0, longest: 0, signed: 0, refused: 0 });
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
    let swapped = 0, kept = 0, late = 0, again = 0;
    for (let k = 1; k <= 21; k++) {
      const r = await deliver(req, [forged(req.pub)]);
      swapped += r.swapped;
      if (r.st === 'kept') kept += 1;
      if (r.st === 'again') again += 1;
      if (k > 3 && r.swapped) late += 1;
    }
    ok(rx.longest <= 500, '1  21 forged deliveries: the longest run of unsigned counters stays at or under REQUEST_RUN_MOST (500)', 'longest ' + rx.longest + ', refused ' + rx.refused + ', signed ' + rx.signed);
    ok(swapped <= 3 && late === 0, '1  from the third refusal no unproved delivery reaches the swap', 'swapped ' + swapped + ', after the third ' + late);
    const poolRows = (rx.json('foxy.cid.inbox', []) || []).filter((r) => r.pool === true).length;
    ok(kept === 10 && poolRows === 10, '1  the next ten are kept to be read again, not dropped', 'kept ' + kept + ', pool rows ' + poolRows);
    ok(inboxKeys().length === 10, '1  and no more: the inbox keeps its other room for blinded deliveries (CID_POOL_INBOX_MAX)', String(inboxKeys().length));
    ok(again === 21 - 3 - 10, '1  the ones past them are not refused: their request is asked of the relays again', 'again ' + again);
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

  const anyRow = (id) => (rx.json('foxy.cid.any', []) || []).filter((r) => r.id === id)[0] || {};
  const poolRows = () => (rx.json('foxy.cid.inbox', []) || []).filter((r) => r.pool === true);
  const gateShut = (req) => {
    // the request's refusals kept fresh: the attack goes on, today
    const c = rx.json('foxy.cid.poolrefused', {});
    c['cid-any-' + req.id] = { n: Math.max(3, Number((c['cid-any-' + req.id] || {}).n) || 0), at: Date.now() - 60000 };
    rx.storage.setItem('foxy.cid.poolrefused', JSON.stringify(c));
  };
  const payerPage = async () => {
    const payer = page(OTHER_WORDS);
    await payer.W.connect(MINT, { remember: true });
    await payer.W.claim((await payer.W.invoice(5000, '')).hash);
    return async (req, sats, dleq) => {
      const pay = await payer.W.sendToken(sats, { unit: 'sat', lockTo: req.pub });
      const proofs = plain(W.tokenInfo(pay.token).proofs);
      if (!dleq) proofs.forEach((p) => { delete p.dleq; });
      return proofs;
    };
  };

  if (scenario === 'room') {
    const req = await W.cashuIdAnyRequest({ unit: 'sat' });
    for (let k = 0; k < 13; k++) await deliver(req, [forged(req.pub)]);
    ok(poolRows().length === 10, '4  ten forged deliveries kept, the room full', String(poolRows().length));
    // the listen that heard them ends: marked asked today
    W._cashuIdAnyHeard(req.id);
    const today = Math.floor(Date.now() / DAY_MS);
    ok(Number(anyRow(req.id).asked) === today, '4  a listen’s end marks the request asked today', JSON.stringify(anyRow(req.id)));
    const real = await payerPage();
    const honest = await real(req, 40, false);
    const r = await deliver(req, honest);
    ok(r.st === 'again' && r.swapped === 0, '4  an honest delivery with no room is not refused, and not swapped', JSON.stringify(r));
    ok(anyRow(req.id).owe === true && Number(anyRow(req.id).asked) === 0, '4  its request is marked to be asked of the relays again', JSON.stringify(anyRow(req.id)));
    ok(poolRows().length === 10, '4  nothing else kept or dropped', String(poolRows().length));
    // that listen's own end comes after: it does not mark the request heard
    W._cashuIdAnyHeard(req.id);
    ok(Number(anyRow(req.id).asked) === 0 && !anyRow(req.id).owe, '4  the end of the listen it came in leaves it unasked', JSON.stringify(anyRow(req.id)));
    // a request two days old, so a listen asks it only when it was not asked today (`cidAnyDue`): the next listen asks it
    const any = rx.json('foxy.cid.any', []);
    any.forEach((r) => { if (r.id === req.id) r.at = Date.now() - 2 * DAY_MS; });
    rx.storage.setItem('foxy.cid.any', JSON.stringify(any));
    const o0 = rx.opens.length;
    await W.cashuIdCheckNow();
    await settle(400);
    ok(rx.opens.slice(o0).some((l) => l.indexOf(req.id) >= 0), '4  the next listen asks the relays for it again', JSON.stringify(rx.opens.slice(o0)));
    W._cashuIdAnyHeard(req.id);
    ok(Number(anyRow(req.id).asked) === today, '4  the following listen’s end marks it as any other', JSON.stringify(anyRow(req.id)));
    const o1 = rx.opens.length;
    await W.cashuIdCheckNow();
    await settle(400);
    ok(!rx.opens.slice(o1).some((l) => l.indexOf(req.id) >= 0), '4  and the listen after that leaves it for tomorrow', JSON.stringify(rx.opens.slice(o1)));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'date') {
    const real = await payerPage();
    const req = await W.cashuIdAnyRequest({ unit: 'sat' });
    for (let k = 0; k < 3; k++) await deliver(req, [forged(req.pub)]);
    const bal = Number(await W.balanceSats());
    const d = await deliver(req, await real(req, 32, false));
    ok(d.st === 'kept' && poolRows().length === 1, '5  an honest one with no DLEQ is kept behind the gate', JSON.stringify(d) + ' rows ' + poolRows().length);
    ok(poolRows()[0].any === 'cid-any-' + req.id, '5  its row names its request’s lock row', JSON.stringify(poolRows()[0] && poolRows()[0].any));
    // forty days on: its date long past
    const rows = rx.json('foxy.cid.inbox', []);
    rows.forEach((r) => { r.drop = Date.now() - 10 * DAY_MS; r.at = Date.now() - 40 * DAY_MS; });
    rx.storage.setItem('foxy.cid.inbox', JSON.stringify(rows));
    gateShut(req);
    // (the hour's pass taken already)
    rx.storage.setItem('foxy.cid.poolpass', JSON.stringify(Date.now()));
    await W.cashuIdCheckNow();
    await settle(1500);
    ok(poolRows().length === 1, '5  read with its date past and its gate shut: still kept', String(poolRows().length));
    const c = rx.json('foxy.cid.poolrefused', {});
    Object.keys(c).forEach((k) => { c[k].at = Date.now() - 25 * 3600 * 1000; });
    rx.storage.setItem('foxy.cid.poolrefused', JSON.stringify(c));
    await W.cashuIdCheckNow();
    await settle(1500);
    ok(Number(await W.balanceSats()) === bal + 32 && poolRows().length === 0, '5  once the gate opens it is taken', String(Number(await W.balanceSats()) - bal) + ' rows ' + poolRows().length);
    // a row whose ANY WALLET row is gone goes by its date, as before
    rx.storage.setItem('foxy.cid.inbox', JSON.stringify([{ key: 'cid:old', body: '{}', at: Date.now() - 40 * DAY_MS, mint: MINT, drop: Date.now() - DAY_MS, pool: true, any: 'cid-any-00000000' }]));
    await W.cashuIdCheckNow();
    await settle(400);
    ok(poolRows().length === 0, '5  one whose request’s lock row is gone goes at its date', JSON.stringify(poolRows()));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'pass') {
    const real = await payerPage();
    const req = await W.cashuIdAnyRequest({ unit: 'sat' });
    for (let k = 0; k < 6; k++) await deliver(req, [forged(req.pub)]);
    const bal = Number(await W.balanceSats());
    const d = await deliver(req, await real(req, 32, false));
    ok(d.st === 'kept' && poolRows().length === 4, '6  three forged kept, and the honest one behind them', JSON.stringify(d) + ' rows ' + poolRows().length);
    let landed = 0, rounds = 0;
    for (; rounds < 40 && !landed; rounds++) {
      gateShut(req);
      rx.storage.setItem('foxy.cid.poolpass', JSON.stringify(Date.now() - 2 * 3600 * 1000));
      await W.cashuIdCheckNow();
      await settle(1500);
      if (Number(await W.balanceSats()) >= bal + 32) landed = rounds + 1;
    }
    ok(landed > 0, '6  the honest one lands under the continuing attack, by the hour’s pass', 'rounds ' + rounds + ', balance +' + (Number(await W.balanceSats()) - bal));
    ok(rx.longest <= 500, '6  the run stays at or under REQUEST_RUN_MOST (500)', 'longest ' + rx.longest);
    // with the pass taken this hour, no kept row reaches the swap
    gateShut(req);
    const n0 = rx.seen.length;
    await W.cashuIdCheckNow();
    await settle(1500);
    ok(rx.seen.slice(n0).filter((p) => /\/v1\/swap$/.test(p)).length === 0, '6  inside the hour, nothing more passes', JSON.stringify(rx.seen.slice(n0)));
    // forged rows refused over three days are let go
    for (let k = 0; k < 30 && poolRows().length; k++) {
      const rows = rx.json('foxy.cid.inbox', []);
      rows.forEach((r) => { if (r.nv) r.nv.first = Date.now() - 4 * DAY_MS; });
      rx.storage.setItem('foxy.cid.inbox', JSON.stringify(rows));
      gateShut(req);
      rx.storage.setItem('foxy.cid.poolpass', JSON.stringify(Date.now() - 2 * 3600 * 1000));
      await W.cashuIdCheckNow();
      await settle(1500);
    }
    ok(poolRows().length === 0, '6  forged kept rows refused over three days are let go', String(poolRows().length));
    ok(rx.longest <= 500, '6  and the run still stays at or under REQUEST_RUN_MOST', 'longest ' + rx.longest);
    process.exit(failed ? 1 : 0);
  }
  console.log('FAIL  no scenario ' + scenario);
  process.exit(1);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + (e && e.stack)); process.exit(1); });
