'use strict';
/* counter-ledger-tapfund.js — a refused tap payment is sent back only through the one budget (review of b30/card-money-fix3, H1;
 * build/wallet/07-request-delivery.js `refundRefused`): a tap that names no open request, forged unlocked pieces with no DLEQ and a
 * key to send them back to. The phone swapped them to send them back with no budget asked: 200 taps left a run of 1,005. Now a refund
 * swap needs every piece's DLEQ proved (`mintSigned`) and takes the request rule's turn with a tap's line.
 *
 *     FOXY_CARD_VERSION=3.2 node tests/counter-ledger-tapfund.js
 *
 * FOXY_WALLET_JS runs it against another joined wallet (on bcc2b81f it fails: the longest run passes 1,000). */
const crypto = require('crypto');
const { runOf } = require('./counter-ledger-kit');
let failed = 0;
const ok = (g, n, d) => { console.log((g ? 'ok    ' : 'FAIL  ') + n + (d ? ' — ' + d : '')); if (!g) failed += 1; };
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
const MINT = 'https://m.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const SPENT = '400\n' + JSON.stringify({ detail: 'Token already spent.', code: 11001 });
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };
/* A tap's settle: until nothing the page shows has moved for QUIET turns (its answers, the mint's questions, its store), at most
 * `n` turns. A fixed 3,000 turns a tap was 310 taps x 3,000 x setTimeout's 1 ms floor (1.2 to 1.5 ms on a loaded Mac): 17 min with
 * nothing printed before the first `ok`, past check-all's 15-minute watchdog (Build 34 fe25a351, HUNG). The page answers a tap within
 * about 10 turns (a refund's refused swap at 7 to 9), so 400 quiet turns are a wide margin. */
const QUIET = Number(process.env.FOXY_SETTLE_QUIET || 400);
const settleQuiet = async (ctx, n) => {
  const sig = () => ctx.answers.length + ':' + ctx.seen.length + ':' + ctx.storage.length + ':' + ctx.signedSwaps + ':' + ctx.refusedSwaps;
  let last = sig(), still = 0;
  for (let i = 0; i < n && still < QUIET; i++) {
    await new Promise((r) => setTimeout(r, 0));
    const s = sig();
    if (s === last) still += 1; else { last = s; still = 0; }
  }
};
// a line now and then on stdout, so a long run is seen to be at work (check-all's watchdog reads stdout only)
const progress = (what, k, n) => { if (k > 0 && k % 25 === 0) console.log('…   ' + what + ' ' + k + ' of ' + n); };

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
  const rx = page(undefined, {});
  await rx.W.connect(MINT, { remember: true });
  await rx.W.primeLocks();
  const ks = keysetOf();
  const N = Number(process.env.N || 230);
  // a real point to send the refund back to
  const changeKey = Buffer.from(rx.window.CashuTS.getPubKeyFromPrivKey(rx.window.Uint8Array.from(crypto.randomBytes(32)))).toString('hex');
  for (let k = 0; k < N; k++) {
    const proofs = [];
    for (let i = 0; i < 20; i++) { const f = forged(rx, ks); f.amount = 2 ** (i % 16); proofs.push(f); }
    const a0 = rx.answers.length, n0 = rx.seen.length;
    rx.W._requestPaid(JSON.stringify({ id: 'nosuch' + k, mint: MINT, unit: 'sat', proofs, changeTo: changeKey }), 'wire-' + k, 'tap');
    await settleQuiet(rx, 3000);
    progress('forged taps', k, N);
    if (process.env.FOXY_LEDGER_LOG && (k % 5 === 0 || k === N - 1)) console.log('tap', k, 'swaps so far refused', rx.refusedSwaps, 'longest', rx.longest, 'ledger run', runOf(rx), 'said', rx.answers.slice(a0).join('|').slice(0, 80));
  }
  ok(rx.longest < 1000, 'refused-tap refunds of forged pieces never leave 1,000 unsigned counters in a row', JSON.stringify({ longest: rx.longest, refused: rx.refusedSwaps, signed: rx.signedSwaps, ledger: runOf(rx), stopped: rx.W.requestRunStopped('sat') }));
  // and pieces whose DLEQ is good but that their payer spent before the tap: the refund's swap is refused, and is held to the budget
  const rx2 = page(undefined, {});
  await rx2.W.connect(MINT, { remember: true });
  await rx2.W.primeLocks();
  const payer = page(OTHER_WORDS);
  await payer.W.connect(MINT, { remember: true });
  await payer.W.claim((await payer.W.invoice(1100000, '')).hash);
  const pay = await payer.W.sendToken(1048575, { unit: 'sat' });
  const real = plain(rx2.W.tokenInfo(pay.token).proofs);
  rx2.race = new Set(real.map((p) => p.secret));
  let turned = 0;
  for (let k = 0; k < 80; k++) {
    const n0 = rx2.seen.length;
    rx2.W._requestPaid(JSON.stringify({ id: 'none' + k, mint: MINT, unit: 'sat', proofs: real, changeTo: changeKey }), 'spent-' + k, 'tap');
    await settleQuiet(rx2, 3000);
    progress('spent-piece taps', k, 80);
    if (!swapsIn(rx2.seen.slice(n0))) turned += 1;
  }
  ok(real.every((p) => p.dleq) && rx2.refusedSwaps > 0 && turned > 0 && rx2.longest <= 1000 - 160 - 1 + 40,
     'refunds of proved pieces spent since are held to a tap\u2019s line: they stop, and the run stays under the gap',
     JSON.stringify({ longest: rx2.longest, refused: rx2.refusedSwaps, notSwapped: turned, ledger: runOf(rx2) }));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL threw ' + (e && e.stack)); process.exit(1); });
