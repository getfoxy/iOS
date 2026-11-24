'use strict';
/* lowsa-change-key.js — each payment asks for change to a key of its own (red team 2026-11-22, TAP-M6).
 *
 *     node tests/lowsa-change-key.js
 *
 * The key a payment asks its change to be locked to (`changeTo`) was kept under the request's id alone, so two payments
 * to one request id named the same key and could be tied together, and the rows were never dropped. Now each payment's
 * key is kept under the request's id and a fresh nonce, and its row is marked done once the payment is settled with nothing
 * over, and goes a week after that (a refund from a receiver at another mint is locked to it). */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const ONION = 'http://' + 'a'.repeat(55) + 'd.onion/' + 'ab'.repeat(8);
let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

(async () => {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const bodies = [];
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'onionPost') { bodies.push(m.body); return reply(w, m.id, '200\n{"ok":true}'); }
      if (m.action === 'inboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  const W = ctx.W;
  await W.seedReady();
  await W.connect(MINT, { remember: true });
  await W.claim((await W.invoice(1000, '')).hash);
  if (W.primeLocks) await W.primeLocks();
  const CT = ctx.window.CashuTS;
  const text = new CT.PaymentRequest([{ type: 'post', target: ONION }], 'samerequest01', 21, 'sat', [MINT], 'x', true).toEncodedRequest();
  for (let i = 0; i < 2; i++) await W.payRequest(W.decodeRequest(text), () => {});
  const to = bodies.map((b) => { try { return JSON.parse(b).changeTo || ''; } catch (e) { return ''; } });
  ok(to.length === 2 && to[0] && to[1] && to[0] !== to[1], 'TAP-M6: two payments to one request id ask for change to two different keys', JSON.stringify(to));
  /* Kept a week, marked done: a receiver at another mint that cannot carry the payment home sends it back locked to
   * this key (04-lost-answers.js), and an offline phone takes that only on a row (`lockRowFor`). */
  const rows = () => JSON.parse(ctx.storage.getItem('foxy.req.lockkeys') || '{}');
  const changeIds = () => Object.keys(rows()).filter((k) => /^change-/.test(k));
  const x = (k) => String(k || '').toLowerCase().slice(-64);
  const kept = changeIds().map((k) => rows()[k]);
  ok(kept.length === 2 && to.every((k) => kept.some((r) => x(r.pub) === x(k) && Number(r.done) > 0)),
    'TAP-M6: a payment settled with nothing over keeps its change key row, marked done, for a refund to find', JSON.stringify(kept));
  // a week and a day on, the next payment that finishes takes those rows away, and keeps its own
  const all = rows();
  changeIds().forEach((k) => { all[k].done = Date.now() - 8 * 24 * 3600 * 1000; });
  ctx.storage.setItem('foxy.req.lockkeys', JSON.stringify(all));
  await W.payRequest(W.decodeRequest(text), () => {});
  const left = changeIds();
  const third = (() => { try { return JSON.parse(bodies[bodies.length - 1]).changeTo || ''; } catch (e) { return ''; } })();
  ok(left.length === 1 && x(rows()[left[0]].pub) === x(third), 'TAP-M6: rows done more than a week ago go; the newest stays', JSON.stringify(left));
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
