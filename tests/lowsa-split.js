'use strict';
/* lowsa-split.js — a bill's shares, held to the 2026-11-22 red team's low findings (build 3).
 *
 *     node tests/lowsa-split.js
 *
 *   SPL-H1  a share marked by a card's payment at the start of a reconcile is not ticked at its end when that payment
 *           ended unsettled while the reconcile was asking the mint about another share
 *   SPL-H2  the sweep keeps an expired unpaid invoice while an unpaid share of the bill on file is that invoice
 *   SPL-H3  the reconcile does not claim an invoice Foxy gave up on, and files a failed claim as paid, not collected
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const MINT = 'https://m.test';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

function page(mintOpts) {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const hooks = { onMint: null };
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        if (hooks.onMint) { const f = hooks.onMint; hooks.onMint = null; f(m); }
        return reply(w, m.id, mint.handle(m));
      }
      if (m.action === 'inboxAnswer') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, Object.assign({ p2pk: true }, mintOpts || {})); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.mint = () => mint;
  ctx.hooks = hooks;
  return ctx;
}

const get = (ctx, k, d) => { const v = ctx.storage.getItem(k); return v == null ? d : JSON.parse(v); };
const put = (ctx, k, v) => ctx.storage.setItem(k, JSON.stringify(v));
const rowsOf = (ctx) => (get(ctx, 'foxy.split.pending', null) || {}).rows || [];
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };

async function h1() {
  const ctx = page({ quotesUnpaid: true });
  noBooks(ctx, 'a card payment written straight into the history');
  const W = ctx.W;
  await W.connect(MINT, { remember: true });
  const a = await W.invoice(300, '');
  const b = await W.invoice(300, '');
  // share 0 paid by a card's payment kept offline, settled in the history; share 1 still owed, so the walk asks the mint
  const log = get(ctx, 'foxy.cashu.log', []);
  log.unshift({ dir: 'in', sats: 300, settled: true, hash: 'req-card1', cardKept: 'waiting', at: Date.now() });
  put(ctx, 'foxy.cashu.log', log);
  W.splitSave({ ways: 3, total: 900, at: Date.now(), mint: a.mint, rows: [
    { hash: a.hash, bolt11: a.bolt11, sats: 300, label: 'Split 2 of 3', paid: false, card: 'req-card1' },
    { hash: b.hash, bolt11: b.bolt11, sats: 300, label: 'Split 3 of 3', paid: false },
  ] });
  // while the mint is asked about share 1, the card's payment ends unsettled (`cardKeptEnd`): its share is open again
  ctx.hooks.onMint = () => {
    const bill = get(ctx, 'foxy.split.pending', null);
    bill.rows.forEach((r) => { if (r.card === 'req-card1') { r.paid = false; delete r.card; } });
    delete bill.done;
    put(ctx, 'foxy.split.pending', bill);
    const l = get(ctx, 'foxy.cashu.log', []);
    l.unshift({ dir: 'in', sats: 300, settled: false, state: 'failed', hash: 'req-card1', cardKept: 'spent', at: Date.now() });
    put(ctx, 'foxy.cashu.log', l.filter((t, i) => !(i > 0 && t.hash === 'req-card1')));
  };
  const n = await W.splitReconcile();
  await settle();
  const rows = rowsOf(ctx);
  ok(rows[0] && rows[0].paid === false && n === 0,
    'SPL-H1: a share whose card payment ended unsettled during the reconcile stays owed',
    'marked ' + n + ', rows ' + JSON.stringify(rows.map((r) => !!r.paid)));

  // and the plain case still ticks: a card payment that stands is a paid share
  const ctx2 = page({ quotesUnpaid: true });
  noBooks(ctx2, 'a card payment written straight into the history');
  const W2 = ctx2.W;
  await W2.connect(MINT, { remember: true });
  const c = await W2.invoice(300, '');
  const d = await W2.invoice(300, '');
  const log2 = get(ctx2, 'foxy.cashu.log', []);
  log2.unshift({ dir: 'in', sats: 300, settled: true, hash: 'req-card2', at: Date.now() });
  put(ctx2, 'foxy.cashu.log', log2);
  W2.splitSave({ ways: 3, total: 900, at: Date.now(), mint: c.mint, rows: [
    { hash: c.hash, bolt11: c.bolt11, sats: 300, label: 'Split 2 of 3', paid: false, card: 'req-card2' },
    { hash: d.hash, bolt11: d.bolt11, sats: 300, label: 'Split 3 of 3', paid: false },
  ] });
  const n2 = await W2.splitReconcile();
  await settle();
  ok(n2 === 1 && rowsOf(ctx2)[0].paid === true && rowsOf(ctx2)[1].paid === false,
    'SPL-H1: a share paid by a card payment that stands is still ticked', 'marked ' + n2);
}

async function h2() {
  const ctx = page({ quotesUnpaid: true });
  const W = ctx.W;
  await W.connect(MINT, { remember: true });
  const held = await W.invoice(300, '');
  const loose = await W.invoice(200, '');
  W.splitSave({ ways: 2, total: 600, at: Date.now(), mint: held.mint, rows: [
    { hash: held.hash, bolt11: held.bolt11, sats: 300, label: 'Split 2 of 2', paid: false },
  ] });
  // both ran out at the mint long ago
  const past = Math.floor(Date.now() / 1000) - 3600;
  ctx.mint().quotes[held.hash].expiry = past;
  ctx.mint().quotes[loose.hash].expiry = past;
  await W.sweepQuotes();
  await settle();
  const quotes = get(ctx, 'foxy.cashu.quotes', []).concat(get(ctx, 'foxy.cashu.quotes.old', []));
  const has = (h) => quotes.some((q) => q && q.quote === h);
  ok(has(held.hash), 'SPL-H2: an expired invoice an unpaid share still holds keeps its record (and its key)');
  ok(!has(loose.hash), 'SPL-H2: an expired invoice no share holds is still let go');
}

async function h3() {
  // given up: the reconcile leaves it for its card
  {
    const ctx = page({ quotesUnpaid: true });
    const W = ctx.W;
    await W.connect(MINT, { remember: true });
    const inv = await W.invoice(300, '');
    W.splitSave({ ways: 2, total: 600, at: Date.now(), mint: inv.mint,
      rows: [{ hash: inv.hash, bolt11: inv.bolt11, sats: 300, label: 'Split 2 of 2', paid: false }] });
    const q = get(ctx, 'foxy.cashu.quotes', []);
    q.forEach((e) => { if (e.quote === inv.hash) e.unclaimed = { since: 1, at: 1, tries: 3, refused: 3, reason: 'no' }; });
    put(ctx, 'foxy.cashu.quotes', q);
    ctx.mint().payQuote(inv.hash);
    const n = await W.splitReconcile();
    await settle();
    ok(ctx.mint().quotes[inv.hash].state === 'PAID',
      'SPL-H3: a paid invoice Foxy gave up claiming is not claimed by the reconcile', 'state ' + ctx.mint().quotes[inv.hash].state);
    const onFile = get(ctx, 'foxy.cashu.quotes', []).concat(get(ctx, 'foxy.cashu.quotes.old', [])).filter((x) => x && x.quote === inv.hash)[0];
    ok(n === 1 && rowsOf(ctx)[0].paid === true && !!(onFile && onFile.unclaimed),
      'SPL-H3: its share shows paid (not owed), and the invoice stays on file as paid and not collected',
      'marked ' + n + ', row ' + JSON.stringify(rowsOf(ctx)[0] && rowsOf(ctx)[0].paid) + ', on file ' + JSON.stringify(onFile && onFile.unclaimed));
  }
  // a claim that fails is filed as paid and not collected
  {
    const ctx = page({ quotesUnpaid: true });
    const W = ctx.W;
    await W.connect(MINT, { remember: true });
    const inv = await W.invoice(300, '');
    W.splitSave({ ways: 2, total: 600, at: Date.now(), mint: inv.mint,
      rows: [{ hash: inv.hash, bolt11: inv.bolt11, sats: 300, label: 'Split 2 of 2', paid: false }] });
    ctx.mint().payQuote(inv.hash);
    ctx.mint().dropAnswerOf('mint');
    const n = await W.splitReconcile();
    await settle();
    const e = get(ctx, 'foxy.cashu.quotes', []).concat(get(ctx, 'foxy.cashu.quotes.old', [])).filter((x) => x && x.quote === inv.hash)[0];
    ok(n === 0 && e && e.unclaimed && e.unclaimed.tries >= 1,
      'SPL-H3: a failed claim in the reconcile is filed as paid and not collected', JSON.stringify(e && e.unclaimed));
  }
}

(async () => {
  await h1();
  await h2();
  await h3();
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
