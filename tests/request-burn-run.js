'use strict';
/* request-burn-run.js — however request payments are refused, the counters they leave unsigned never reach the gap a restore
 * from the words gives up at (review of b32/lows-sweep, MEDIUM 1 to 3; backlog 494 a; build/wallet/07-request-delivery.js
 * REQUEST_SWAP_MOST, REQUEST_RUN_MOST, REQUEST_RUN_HARD, REQUEST_SPENT_MOST, REQUEST_TURN_MOST_MS, `requestTurn`, `requestSwapOut`,
 * `requestOut`, `requestWaiting`, `requestRunKey`, `requestRunOf`, `runAhead`; the run itself since card-money-fix3 the ledger of
 * counters reserved, 03-seed-counters-logs.js `foxy.counter.out`, `counterOutRun`, read here by tests/counter-ledger-kit.js;
 * 20-helpers.js `_requestPaid`, `_requestHeal`; 99-proof-lock-and-export.js, the lock around `_requestHeal`).
 *
 *     node tests/request-burn-run.js
 *
 * The run is read off this phone's own traffic: every /v1/swap it sends adds its outputs to the run, and a swap the mint
 * signs ends it. The restore walk gives up after RESTORE_GAP (1,000) empty counters in a row.
 *
 *   1  sums     the arithmetic the bound rests on: one request swap reserves at most SHAPE_MOST + 53 counters (sixty shaped
 *               pieces and a safe integer's powers of two); the run is healed before it passes REQUEST_RUN_MOST, and stopped
 *               at REQUEST_RUN_HARD where nothing can heal it; either, with a session's counter skips (SKIP_BUDGET), stays
 *               under RESTORE_GAP
 *   2  burst    twelve forged posts to twelve open requests at once (the reviewer's 12-at-once run: 780 counters with
 *               nothing signed between): each counted while out, so no more start than fit, the run healed by a swap of the phone's own piece before it passes
 *               REQUEST_RUN_MOST, so the longest run stays at or under it, and every post is answered 422
 *   3  race     twenty-five posts of genuine pieces with their DLEQ to ONE request, each spent elsewhere between this
 *               phone's checkstate and its swap (the reviewer's run: 25 swaps, 1,000 counters, nothing counted): from the
 *               third "spent" the request takes nothing more, so three swaps at most, and the run stays under the bound
 *   4  noheal   a phone holding nothing at its mint (no piece to heal with): forged posts over many requests stop being
 *               swapped once the run would pass REQUEST_RUN_HARD, a real payment by inbox is then answered 422 with no swap
 *               (nothing taken); a day after the last burn the stop still holds (no clock ends it, review of
 *               b5/request-burn fix 3), a payment locked to this phone with its DLEQ (`held`) lands and ends the run, and
 *               payments by inbox go again; the receive screen is told while the stop holds (`requestRunStopped`)
 *   7  tapcap   the same phone: once payments by message are stopped, forged taps still go to the swap only while the run
 *               fits under REQUEST_TAP_MOST (RESTORE_GAP − SKIP_BUDGET − 1), then a tap is answered 422, nothing swapped
 *   8  clears   any swap or mint claim this phone makes at that mint and unit ends the run: a Lightning receive, a send
 *               (`mintQuoteProofs`, `swapGuard`), red team of b5/request-burn-29
 *   9  healcap  with REQUEST_HEAL_FEES_DAY spent on heal fees today at a mint that charges, no more heals: forged posts stop
 *               as on a phone with nothing to heal with, and the money is untouched; the next day heals again
 *   6  honest   what an honest payer pays for all this: a payment by message with no refusal before it asks the mint
 *               only its checkstate and its swap, as before, and lands; after one forged post (a run below the heal line)
 *               the next honest payment still asks only those two, no heal swap, and its landing ends the run; two
 *               payments posted together both land
 *   5  owntwin  this phone's own swap of a payment to a request with a twin, applied at the mint and answered "spent" with
 *               the outputs not found (a restore that cannot be made): the twin stays closed, so the customer is not asked
 *               to pay again in the other currency (review LOW 4)
 *
 * Each scenario runs in a child process with a time limit. FOXY_WALLET_JS runs it against another joined wallet (on
 * a5e85786, 1 to 5 fail; 6 holds what must not change, and on the base only its run check fails, there being no run). */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SCENARIOS = ['sums', 'burst', 'race', 'noheal', 'owntwin', 'honest', 'tapcap', 'clears', 'healcap'];
const LIMIT_MS = 180000;

if (!process.argv[2]) {
  let failed = 0;
  for (const name of SCENARIOS) {
    const r = spawnSync(process.execPath, [__filename, name], { timeout: LIMIT_MS, encoding: 'utf8', env: process.env });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal) { console.log('FAIL  ' + name + ' — never finished in ' + LIMIT_MS / 1000 + ' s (killed: ' + (r.signal || r.error.code) + ')'); failed += 1; continue; }
    if (r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + r.status + (r.stderr ? '\n' + String(r.stderr).slice(-800) : '')); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall request-burn-run checks pass');
  process.exit(failed ? 1 : 0);
}

const scenario = process.argv[2];
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};

if (scenario === 'sums') {
  const src = fs.readFileSync(process.env.FOXY_WALLET_JS || path.join(__dirname, '..', 'Web', 'foxy-wallet.js'), 'utf8');
  const num = (name) => {
    const m = new RegExp('var ' + name + ' = ([^;]+);').exec(src);
    if (!m) return NaN;
    const expr = m[1].replace(/\b(SHAPE_MOST)\b/g, () => String(num('SHAPE_MOST'))).replace(/\s*\/\/.*$/, '');
    return /^[0-9+*\s()]+$/.test(expr) ? Function('return (' + expr + ')')() : NaN;
  };
  const SHAPE_MOST = num('SHAPE_MOST'), SWAP = num('REQUEST_SWAP_MOST'), MOST = num('REQUEST_RUN_MOST'), HARD = num('REQUEST_RUN_HARD');
  const SKIP = num('SKIP_BUDGET'), GAP = num('RESTORE_GAP');
  // the stop's own lines in `requestTurn`: past REQUEST_RUN_HARD it answers 'stop', with no clock that lets it go
  const turn = (/function requestTurn\(mint, unit, heal, most\) \{[\s\S]*?\n  \}\n/.exec(src) || [''])[0];
  ok(Number.MAX_SAFE_INTEGER.toString(2).length === 53, '1  a safe integer has 53 powers of two');
  ok(SWAP === SHAPE_MOST + 53, '1  one request swap reserves at most SHAPE_MOST + 53 counters', JSON.stringify({ SWAP, SHAPE_MOST }));
  ok(SWAP > 0 && SWAP < MOST && MOST <= HARD, '1  a swap fits under the heal line, and the heal line under the stop', JSON.stringify({ SWAP, MOST, HARD }));
  ok(MOST + SKIP < GAP, '1  healed: REQUEST_RUN_MOST + SKIP_BUDGET < RESTORE_GAP', JSON.stringify({ MOST, SKIP, GAP }));
  ok(HARD + SKIP < GAP, '1  nothing to heal with: REQUEST_RUN_HARD + SKIP_BUDGET < RESTORE_GAP', JSON.stringify({ HARD, SKIP, GAP }));
  const TAP = (/var REQUEST_TAP_MOST = ([^;]+);/.exec(src) || [])[1];
  ok(TAP === 'RESTORE_GAP - SKIP_BUDGET - 1', '1  a tap\u2019s line: REQUEST_TAP_MOST + SKIP_BUDGET < RESTORE_GAP', String(TAP));
  const WAIT = Number((/var REQUEST_TURN_MOST_MS = (\d+);/.exec(src) || [])[1]);
  ok(WAIT > 0 && WAIT <= 30000, '1  a turn waits at most 30 s, well inside the onion inbox\u2019s 100 s for its payer', String(WAIT));
  ok(!!turn && /var hard = Number\(most\) > 0 \? Number\(most\) : REQUEST_RUN_HARD;/.test(turn) && /if \(ahead <= hard\) return done\('go'\);\s*return done\('stop'\);/.test(turn) && !/Date\.now\(\) - run\.at/.test(turn)
     && !/REQUEST_RUN_REST_MS/.test(src), '1  past REQUEST_RUN_HARD the stop holds, with no clock that ends it', turn.slice(-300));
  // the receive screen's word for it (build/app/12-receive.js `recvRunNote`, 24-render-receive-and-send.js `recvNote`)
  const app = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
  const at = app.indexOf('\n  recvRunNote(unit) {');
  let body = '';
  if (at >= 0) { let i = app.indexOf('{', at), d = 0; for (; i < app.length; i++) { if (app[i] === '{') d++; else if (app[i] === '}' && --d === 0) break; } body = app.slice(at + 3, i + 1); }
  const noteOf = (stopped) => new Function('window', 'return ({' + body + '}).recvRunNote(\'sat\');')({ FoxyWallet: { requestRunStopped: () => stopped } });
  ok(!!body && noteOf(false) === '' && /^Some payments by message from other wallets may be turned away for now\. Payments from Foxy still arrive\.$/.test(noteOf(true)),
     '1  the receive screen says, under a Cashu request, that some payments by message may be turned away, and what still arrives');
  ok(/recvNote: onchain \? this\.ocReceiveNote\(\) : cashu \? this\.recvRunNote\(/.test(app), '1  and shows it in the request\u2019s note');
  // and home's line under the balance says an unproved payment with no figure (16-history-lists.js, W.unprovedWaiting)
  ok(/W\.unprovedWaiting && W\.unprovedWaiting\(\)[\s\S]{0,80}return unproved > 0 \? 'a payment waiting to be checked with the mint' : '';/.test(app),
     '1  home says a payment waits to be checked, with no figure, where one is unproved');
  process.exit(failed ? 1 : 0);
}

const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
const MINT = 'https://m.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const SPENT = '400\n' + JSON.stringify({ detail: 'Token already spent.', code: 11001 });
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };

let theMint = null;
/* A page. `track`: its swaps make the run (`ctx.run`, `ctx.longest`). `race`: secrets whose swap is answered "spent" as if
 * spent elsewhere after the checkstate (the mint is not asked). `lose`: this many of its swaps are applied at the mint and
 * answered "spent", and its restores fail. */
function page(words, o) {
  const opts = o || {};
  const phone = nativePhone({ words: words || PHONE_WORDS });
  const seen = [], answers = [];
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const where = String(m.url || '').replace(/^https:\/\/m\.test/, '');
        seen.push(where);
        if (/\/v1\/swap$/.test(where)) {
          let body = {};
          try { body = JSON.parse(m.body || '{}'); } catch (e) { body = {}; }
          const outs = (body.outputs || []).length;
          const raced = ctx.race && (body.inputs || []).some((p) => ctx.race.has(p.secret));
          let out;
          if (raced) out = SPENT;
          else {
            out = theMint.handle(m);
            if (ctx.lose > 0) { ctx.lose -= 1; out = SPENT; }
          }
          const signed = /^200\b/.test(out);
          if (signed) ctx.signedSwaps += 1; else ctx.refusedSwaps += 1;
          ctx.run = signed ? 0 : ctx.run + outs;
          ctx.longest = Math.max(ctx.longest, ctx.run);
          return reply(w, m.id, out);
        }
        if (opts.noRestore && /\/v1\/restore$/.test(where)) return reply(w, m.id, null, 'The request timed out.');
        return reply(w, m.id, theMint.handle(m));
      }
      if (m.action === 'inboxAnswer') { answers.push(m.status + ' ' + m.text); return reply(w, m.id, 'ok'); }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!theMint) theMint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  Object.assign(ctx, { seen, answers, run: 0, longest: 0, signedSwaps: 0, refusedSwaps: 0, race: null, lose: 0 });
  ctx.json = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  return ctx;
}
const keysetOf = () => JSON.parse(theMint.handle({ url: MINT + '/v1/keysets', method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].id;
function forged(ctx, ks) {
  const C = ctx.window.CashuTS.pointFromHex(G).multiply(BigInt('0x' + crypto.randomBytes(31).toString('hex')) + 1n).toHex(true);
  return { id: ks, amount: 32768, secret: crypto.randomBytes(32).toString('hex'), C };
}
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : x)));
const post = async (ctx, id, proofs, tag, over) => {
  const a0 = ctx.answers.length, n0 = ctx.seen.length;
  ctx.W._requestPaid(JSON.stringify({ id, mint: MINT, unit: 'sat', proofs }), 'inbox-' + tag, over);
  await settle(2500);
  return { said: ctx.answers.slice(a0), asked: ctx.seen.slice(n0) };
};
const swapsIn = (asked) => asked.filter((p) => /\/v1\/swap$/.test(p)).length;
const request = (ctx, sats, extra) => ctx.W.decodeRequest(ctx.W.paymentRequest(sats || 120, Object.assign({ purpose: 'receive' }, extra || {}))) || {};

(async () => {
  const rx = page(undefined, { noRestore: scenario === 'owntwin' });
  // a mint that charges a sat a piece, known from the start (`healcap`)
  if (scenario === 'healcap') theMint.feeIs(1000);
  await rx.W.connect(MINT, { remember: true });
  await rx.W.primeLocks();
  const ks = keysetOf();
  const payer = page(OTHER_WORDS);
  await payer.W.connect(MINT, { remember: true });
  await payer.W.claim((await payer.W.invoice(20000, '')).hash);
  const realOf = async (sats, dleq, lockTo) => {
    const pay = await payer.W.sendToken(sats, Object.assign({ unit: 'sat' }, lockTo ? { lockTo } : {}));
    const proofs = plain(rx.W.tokenInfo(pay.token).proofs);
    if (!dleq) proofs.forEach((p) => { delete p.dleq; });
    return proofs;
  };
  // the phone's own money, which a heal swaps (`_requestHeal`); not for `noheal`
  if (scenario !== 'noheal' && scenario !== 'tapcap') {
    await rx.W.claim((await rx.W.invoice(2000, '')).hash);
    await settle(200);
    rx.run = 0; rx.longest = 0; rx.signedSwaps = 0; rx.refusedSwaps = 0;
  }

  if (scenario === 'burst') {
    const ids = [];
    for (let q = 0; q < 12; q++) ids.push(request(rx).id);
    const a0 = rx.answers.length;
    ids.forEach((id, i) => rx.W._requestPaid(JSON.stringify({ id, mint: MINT, unit: 'sat', proofs: [forged(rx, ks)] }), 'inbox-b' + i));
    for (let k = 0; k < 40 && rx.answers.length - a0 < 12; k++) await settle(1500);
    const said = rx.answers.slice(a0);
    ok(said.length === 12 && said.every((s) => /^422 /.test(s)), '2  all twelve forged posts are answered 422', JSON.stringify(said));
    ok(rx.longest <= 500, '2  the longest run of unsigned counters stays at or under REQUEST_RUN_MOST (500)', 'longest ' + rx.longest + ', refused ' + rx.refusedSwaps + ', signed ' + rx.signedSwaps);
    ok(rx.signedSwaps >= 1, '2  the run was healed by a swap the mint signed', 'signed ' + rx.signedSwaps);
    ok(Number(await rx.W.balanceSats()) >= 1990, '2  the phone keeps its money (a heal costs no more than the mint’s fee)', String(await rx.W.balanceSats()));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'race') {
    const req = request(rx);
    const pieces = await realOf(512, true);
    ok(pieces.every((p) => !!p.dleq), '3  genuine pieces, each with its DLEQ');
    rx.race = new Set(pieces.map((p) => p.secret));
    let raced = 0, last = [];
    for (let k = 1; k <= 25; k++) {
      const r = await post(rx, req.id, pieces, 'r' + k);
      raced += r.asked.filter((p) => /\/v1\/swap$/.test(p)).length;
      last = r.said;
      if (k > 3) ok(swapsIn(r.asked) === 0, '3  post ' + k + ': not swapped', JSON.stringify(r.asked));
    }
    ok(raced <= 3, '3  no more than three swaps of the raced pieces', String(raced));
    ok(last.length === 1 && /^422 /.test(last[0]), '3  the request answers 422, nothing taken', JSON.stringify(last));
    ok(rx.longest <= 500, '3  the run stays at or under REQUEST_RUN_MOST', 'longest ' + rx.longest);
    const open = rx.json('foxy.req.open', {})[req.id] || {};
    ok(Number(open.spent) >= 3, '3  the request counted its "spent" answers', JSON.stringify(open));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'noheal') {
    ok(Number(await rx.W.balanceSats()) === 0, '4  this phone holds nothing at its mint');
    let stoppedAt = 0;
    for (let q = 0; q < 12 && !stoppedAt; q++) {
      const id = request(rx).id;
      for (let k = 1; k <= 2 && !stoppedAt; k++) {
        const r = await post(rx, id, [forged(rx, ks)], 'n' + q + '-' + k);
        ok(r.said.length === 1 && /^422 /.test(r.said[0]), '4  forged post: 422', JSON.stringify(r.said));
        if (!swapsIn(r.asked)) stoppedAt = q * 2 + k;
      }
    }
    ok(stoppedAt > 0, '4  forged posts stop being swapped', 'refused swaps ' + rx.refusedSwaps);
    ok(rx.longest <= 800, '4  the run stays at or under REQUEST_RUN_HARD (800)', 'longest ' + rx.longest);
    const r1 = await post(rx, request(rx).id, await realOf(120, true), 'real1');
    ok(r1.said.length === 1 && /^422 /.test(r1.said[0]) && swapsIn(r1.asked) === 0, '4  a real payment by inbox is then answered 422 with no swap',
      JSON.stringify(r1));
    ok(rx.W.requestRunStopped('sat') === true, '4  and the receive screen is told payments by message are stopped here (`requestRunStopped`)');
    // a day after the last burn, moved back by hand: the stop still holds (it ended here, and one swap a day passed the gap; the ledger
    // of counters reserved, card-money-fix3, keeps no clock that could end it, and its ranges are dated back all the same)
    const led = JSON.parse(rx.storage.getItem('foxy.counter.out') || '{"e":[]}');
    (led.e || []).forEach((x) => { x.at = Date.now() - 25 * 3600 * 1000; });
    rx.storage.setItem('foxy.counter.out', JSON.stringify(led));
    const r3 = await post(rx, request(rx).id, await realOf(120, true), 'real2');
    ok(r3.said.length === 1 && /^422 /.test(r3.said[0]) && swapsIn(r3.asked) === 0, '4  a day after the last burn the stop still holds: 422, no swap', JSON.stringify(r3));
    // one that cannot be refused: locked to this request's key alone, no locktime, its DLEQ (`held`)
    const lr = request(rx);
    ok(!!lr.lockTo, '4  a request names a lock key', JSON.stringify(lr).slice(0, 200));
    const r4 = await post(rx, lr.id, await realOf(120, true, lr.lockTo), 'held');
    ok(r4.said.length === 1 && /^200/.test(r4.said[0]), '4  a payment locked to this phone with its DLEQ lands through the stop', JSON.stringify(r4.said));
    ok(require('./counter-ledger-kit').runOf(rx) === 0, '4  and its landing ends the run', JSON.stringify(rx.json('foxy.counter.out', {})).slice(0, 300));
    ok(rx.W.requestRunStopped('sat') === false, '4  and the screen\u2019s word for it goes');
    const r5 = await post(rx, request(rx).id, await realOf(120, true), 'real3');
    ok(r5.said.length === 1 && /^200/.test(r5.said[0]), '4  after which a payment by inbox lands again', JSON.stringify(r5.said));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'honest') {
    const runNow = () => require('./counter-ledger-kit').runOf(rx);
    const r1 = await post(rx, request(rx).id, await realOf(120, false), 'h1');
    ok(r1.said.length === 1 && /^200/.test(r1.said[0]), '6  an honest payment by message lands', JSON.stringify(r1.said));
    ok(JSON.stringify(r1.asked) === JSON.stringify(['/v1/checkstate', '/v1/swap']), '6  asking the mint only its checkstate and its swap', JSON.stringify(r1.asked));
    const f = await post(rx, request(rx).id, [forged(rx, ks)], 'f1');
    ok(f.said.length === 1 && /^422 /.test(f.said[0]) && runNow() > 0 && runNow() + 113 <= 500, '6  one forged post: a run below the heal line', 'run ' + runNow());
    const r2 = await post(rx, request(rx).id, await realOf(120, true), 'h2');
    ok(r2.said.length === 1 && /^200/.test(r2.said[0]), '6  the next honest payment lands', JSON.stringify(r2.said));
    ok(JSON.stringify(r2.asked) === JSON.stringify(['/v1/checkstate', '/v1/swap']), '6  with no heal swap before it', JSON.stringify(r2.asked));
    ok(runNow() === 0, '6  and its landing ends the run', 'run ' + runNow());
    const a = request(rx, 64).id, b = request(rx, 32).id;
    const pa = await realOf(64, false), pb = await realOf(32, true);
    const a0 = rx.answers.length;
    rx.W._requestPaid(JSON.stringify({ id: a, mint: MINT, unit: 'sat', proofs: pa }), 'inbox-ta');
    rx.W._requestPaid(JSON.stringify({ id: b, mint: MINT, unit: 'sat', proofs: pb }), 'inbox-tb');
    for (let k = 0; k < 20 && rx.answers.length - a0 < 2; k++) await settle(500);
    const both = rx.answers.slice(a0);
    ok(both.length === 2 && both.every((x) => /^200/.test(x)), '6  two payments posted together both land', JSON.stringify(both));
    process.exit(failed ? 1 : 0);
  }


  if (scenario === 'tapcap') {
    const TAP_MOST = 1000 - 160 - 1;
    let stopped = 0;
    for (let q = 0; q < 14 && !stopped; q++) {
      const r = await post(rx, request(rx).id, [forged(rx, ks)], 't' + q);
      if (!swapsIn(r.asked)) stopped = q + 1;
    }
    ok(stopped > 0, '7  payments by message are stopped', 'refused ' + rx.refusedSwaps);
    let turned = null;
    for (let q = 0; q < 6 && !turned; q++) {
      const r = await post(rx, request(rx).id, [forged(rx, ks)], 'tap' + q, 'tap');
      if (!swapsIn(r.asked)) turned = r;
    }
    ok(!!turned && turned.said.length === 1 && /^422 This phone cannot take this payment by tap for now\. Nothing was taken\.$/.test(turned.said[0]),
      '7  forged taps go on only to the tap line, then a tap is answered 422', JSON.stringify(turned));
    ok(rx.longest <= TAP_MOST, '7  the longest run stays at or under REQUEST_TAP_MOST (' + TAP_MOST + '), under the gap with every skip', 'longest ' + rx.longest);
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'clears') {
    const runNow = () => require('./counter-ledger-kit').runOf(rx);
    await post(rx, request(rx).id, [forged(rx, ks)], 'c1');
    ok(runNow() > 0, '8  a forged post leaves a run', String(runNow()));
    await rx.W.claim((await rx.W.invoice(50, '')).hash);
    ok(runNow() === 0, '8  a Lightning receive at that mint ends it (`mintQuoteProofs`)', String(runNow()));
    await post(rx, request(rx).id, [forged(rx, ks)], 'c2');
    ok(runNow() > 0, '8  another forged post, another run', String(runNow()));
    await rx.W.sendToken(30, { unit: 'sat' });
    ok(runNow() === 0, '8  a send at that mint ends it (`swapGuard`)', String(runNow()));
    process.exit(failed ? 1 : 0);
  }

  if (scenario === 'healcap') {
    const today = Math.floor(Date.now() / 86400000);
    rx.storage.setItem('foxy.req.healfee', JSON.stringify({ [MINT + '|sat']: { day: today, n: 21 } }));
    const bal = Number(await rx.W.balanceSats());
    let stopped = 0;
    for (let q = 0; q < 14 && !stopped; q++) {
      const r = await post(rx, request(rx).id, [forged(rx, ks)], 'h' + q);
      if (!swapsIn(r.asked)) stopped = q + 1;
    }
    ok(stopped > 0 && rx.signedSwaps === 0, '9  today’s heal fees spent: no heal, and forged posts stop', 'stopped at ' + stopped + ', heals ' + rx.signedSwaps);
    ok(rx.longest <= 800, '9  the run stays at or under REQUEST_RUN_HARD (800)', 'longest ' + rx.longest);
    ok(Number(await rx.W.balanceSats()) === bal, '9  the money is untouched', bal + ' to ' + (await rx.W.balanceSats()));
    ok(rx.W.requestRunStopped('sat') === true, '9  and the receive screen is told payments by message are stopped here');
    rx.storage.setItem('foxy.req.healfee', JSON.stringify({ [MINT + '|sat']: { day: today - 1, n: 21 } }));
    await post(rx, request(rx).id, [forged(rx, ks)], 'next-day');
    ok(rx.signedSwaps >= 1, '9  the next day a heal is made again', 'heals ' + rx.signedSwaps);
    process.exit(failed ? 1 : 0);
  }
  if (scenario === 'owntwin') {
    const twinText = rx.W.paymentRequest(120, { purpose: 'receive' });
    const twin = rx.W.decodeRequest(twinText) || {};
    const req = request(rx, 120, { twin: twinText });
    const proofs = await realOf(120, true);
    rx.lose = 1;
    const r = await post(rx, req.id, proofs, 'own');
    ok(r.said.length === 1, '5  the payer is answered once', JSON.stringify(r.said));
    const open = rx.json('foxy.req.open', {});
    ok(!!open[twin.id] && open[twin.id].twinPaid === req.id, '5  the twin stays closed: its own swap may have taken the payment',
      JSON.stringify(open[twin.id] || null));
    ok(rx.json('foxy.cashu.swaps', []).some((s) => s && s.into === 'req-' + req.id), '5  the swap’s record is kept to be finished later');
    process.exit(failed ? 1 : 0);
  }

  console.log('FAIL  no scenario ' + scenario);
  process.exit(1);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + (e && e.stack)); process.exit(1); });
