'use strict';
/* reopen-received.js — a paid invoice found when Foxy comes back is RECEIVED within seconds (Build 34).
 *
 *     node tests/reopen-received.js
 *
 * The keeper's phone (2026-12-11, 10:55:07): an invoice paid while Foxy was away, Foxy opened again. The route opened at
 * +1.4 s; the invoice sweep's first question left at +3.8 s (the random pause before it, 1.5 to 5 s, beside the spare
 * circuits' warm-ups); the claim landed at +5.8 s; RECEIVED came up at +15 s, after the walk's other questions, asked one
 * after another with a pause before each. The rule now (15-receiving.js `_sweepQuotesOnce`, 03-seed-counters-logs.js
 * `sideBySide`): the walk's first question leaves at once, the rest a moment apart and side by side (at most four out), and
 * each claim is told to the page the moment it lands (`toldSwept`), once.
 *
 *   1  the first question is not held: it leaves within moments of the route opening, the spare's warm-up out beside it
 *   2  RECEIVED (`onSwept`) for the paid invoice while the walk's other questions are still out, with the balance already up
 *   3  side by side: six unpaid invoices are asked two to four at a time, never more than four (SWEEP_SIDE_BY_SIDE)
 *   4  said once, counted once: a claim told as it landed is not told again at the walk's end; two walks at once; the wake's
 *      note told as the walk begins, once; the receive screen's watch and the walk on the same invoice: one claim, one row
 *   5  MEASURE at the log's latencies (route +1.4 s, the paid invoice's question 1.4 s, the claim 0.5 s, other questions
 *      2.7 s, the spare's warm-up 2.1 s, the phone's own pauses): reopen to RECEIVED at most 4 s, the paid invoice first in
 *      the list and behind three unpaid ones
 *
 * The real page over a fake mint (tests/harness.js `fakeMint`), the phone's seed as `nativePhone` answers it. No real mint,
 * no real money. Fails on 9c904b80 (before this change): the first question waits for the pause, RECEIVED waits for the
 * walk's end, and the questions go one at a time. */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 600000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (c, key, dflt) => { try { const v = JSON.parse(c.storage.getItem(key)); return v === null ? dflt : v; } catch (e) { return dflt; } };
const rowsOf = (c, id) => read(c, 'foxy.cashu.log', []).filter((e) => e && e.hash === id);
const QUOTE_GET = /^\/v1\/mint\/quote\/bolt11\/(.+)$/;

/* A page on a fake mint and a phone. `c.lag(m, path)`: ms the mint takes to answer (0 by default). Every mint request is
 * written down (`c.asked`: method, path, quote, sent and answered times). */
function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const ctx = loadReal({
    spare: !!opts.spare,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const p = new URL(m.url).pathname;
        const q = (QUOTE_GET.exec(p) || [])[1] || '';
        const rec = { method: m.method, path: p, quote: q, at: Date.now(), done: 0 };
        ctx.asked.push(rec);
        const ms = ctx.lag ? ctx.lag(m, p, q) : 0;
        return setTimeout(() => {
          const said = (ctx.refuse && ctx.refuse(m, p, q)) || ctx.mint.handle(m);
          rec.done = Date.now();
          w.FoxyWallet._scanResult(m.id, said, null);
        }, ms || 0);
      }
      const got = phone.answer(w, m);
      if (!got) return setTimeout(() => w.FoxyWallet._scanResult(m.id, null, 'not in this test'), 0);
      return Promise.resolve(got).then((r) => setTimeout(() => w.FoxyWallet._scanResult(m.id, r[0], r[1]), 0));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { nut20: true, quotesUnpaid: true }); },
  });
  ctx.mint = mint;
  ctx.asked = [];
  ctx.lag = null;
  ctx.refuse = null;
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}
const up = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true });
const away = (c) => c.W._privacy({ tor: 'connecting', progress: 50, everUp: true });
const balance = (c) => c.W.balanceSats();
const asksOf = (c, q) => c.asked.filter((a) => a.method === 'GET' && a.quote === q);

/* Invoices made in order (the newest is first in the list the walk reads), `paidAt` the index of the paid one among them,
 * counting from the first made; and then Foxy put away (the route gone) with its sweep held. */
async function invoices(c, n, paidAt, sats) {
  const made = [];
  for (let i = 0; i < n; i++) made.push((await c.W.invoice((sats || 100) + i, 'n' + i)).hash);
  if (paidAt >= 0) c.mint.payQuote(made[paidAt]);
  return made;
}
async function putAwayAndHold(c) {
  away(c);
  await c.W.sweepQuotes();
}

(async () => {
  /* ---- 1 + 2. the first question at once, RECEIVED as the claim lands ---- */
  {
    const c = page({ spare: true });
    await c.W.connect(MINT, null, null, { remember: true });
    // three unpaid, made first; the paid one newest: the walk reaches it first, as on the keeper's phone
    const made = await invoices(c, 4, 3, 500);
    const paid = made[3];
    await putAwayAndHold(c);
    c.W._sweepPause = [1500, 5000];      // the phone's pause between background checks
    c.W._sweepApart = [100, 300];        // and the phone's spacing of the invoice walk's questions (SWEEP_APART)
    c.W._sweepApartFirst = [20, 80];     // the first few (SWEEP_APART_FIRST)
    c.lag = (m, p, q) => (p === '/v1/keysets' ? 2100 : q === paid ? 1400 : q ? 2700 : p === '/v1/mint/bolt11' ? 500 : 0);
    const before = await balance(c);
    let told = null;
    c.W._onSwept = (l) => {
      if (told || !l.some((x) => x.quote === paid)) return;
      told = { at: Date.now(), out: c.asked.filter((a) => a.quote && a.quote !== paid && !a.done).length, list: l.map((x) => x.quote) };
      balance(c).then((b) => { told.gained = b - before; });
    };
    const mark = c.asked.length;
    const t0 = Date.now();
    up(c);
    for (let i = 0; i < 400 && !told; i++) await wait(25);
    const first = c.asked.slice(mark).filter((a) => a.quote)[0] || {};
    const warm = c.asked.slice(mark).filter((a) => a.path === '/v1/keysets')[0];
    ok(first.quote === paid && first.at - t0 < 200,
      '1: the walk\'s first question leaves at once when the route opens, not after a pause',
      'first question ' + (first.at - t0) + ' ms after the route opened, of ' + String(first.quote).slice(-4));
    ok(!!warm && (!warm.done || warm.done > first.at), '1: the spare\'s warm-up is out beside it, not before it',
      warm ? 'warm-up answered at +' + (warm.done - t0) + ' ms' : 'no warm-up');
    await wait(50);
    ok(!!told && told.out > 0 && told.gained === 503 && told.list.length === 1,
      '2: RECEIVED is told the moment the claim lands, the balance up, while the walk\'s other questions are still out',
      JSON.stringify(told));
    console.log('MEASURE  reopen (route +0 here) to RECEIVED, paid invoice first: ' + (told ? told.at - t0 : -1) + ' ms');
    await c.W.sweepQuotes();
    await wait(50);
  }

  /* ---- 3. side by side, at most four ---- */
  {
    const c = page();
    await c.W.connect(MINT, null, null, { remember: true });
    const made = await invoices(c, 6, -1);
    c.W._sweepApart = [20, 20];
    c.lag = (m, p, q) => (q ? 300 : 0);
    const mark = c.asked.length;
    const t0 = Date.now();
    await c.W.sweepQuotes();
    const ms = Date.now() - t0;
    const gets = c.asked.slice(mark).filter((a) => a.quote);
    let most = 0;
    gets.forEach((g) => { most = Math.max(most, gets.filter((h) => h.at <= g.at && (h.done || Infinity) > g.at).length); });
    const apart = gets.slice(1).map((g, i) => g.at - gets[i].at);
    ok(gets.length === 6 && new Set(gets.map((g) => g.quote)).size === 6, '3: every invoice asked once', gets.length + ' question(s)');
    ok(most >= 2 && most <= 4, '3: asked side by side, never more than four out at once', 'at most ' + most + ' out at once');
    ok(apart.every((d) => d >= 15), '3: never two in the same instant: each a moment after the one before', JSON.stringify(apart));
    ok(ms < 6 * 300, '3: six questions of 300 ms took less than one after another would', ms + ' ms');
    ok(made.length === 6, '3: made six');
  }

  /* ---- 3b. a mint that says "too many" in the middle of the burst (review L2 of b34/receive-speed) ---- */
  {
    const c = page();
    await c.W.connect(MINT, null, null, { remember: true });
    const made = await invoices(c, 8, -1);
    c.W._sweepApart = [20, 20];
    c.W._sweepPause = [200, 200];         // the old pacing, as the phone's 1.5 to 5 s
    c.lag = (m, p, q) => (q ? 150 : 0);
    let refused = 0;
    c.refuse = (m, p, q) => (q && refused++ === 1 ? '429\n{"detail":"Rate limit exceeded."}' : null);
    const mark = c.asked.length;
    await c.W.sweepQuotes();
    const gets = c.asked.slice(mark).filter((a) => a.quote);
    const after = gets.filter((g) => g.at >= (gets[1].done || 0));
    let overlap = 0;
    after.forEach((g, i) => { if (i > 0 && g.at < after[i - 1].done) overlap += 1; });
    const gaps = after.slice(1).map((g, i) => g.at - after[i].done);
    ok(refused >= 2 && new Set(gets.map((g) => g.quote)).size === 8, '3b: every invoice still asked, the refused one included', gets.length + ' question(s)');
    ok(after.length >= 3 && overlap === 0 && gaps.every((d) => d >= 190),
      '3b: after the mint says "too many", one question at a time, each the old pause after the last answer', JSON.stringify(gaps));
    ok(made.length === 8, '3b: made eight');
  }

  /* ---- 4. said once, counted once ---- */
  // a claim told as it landed, the walk's end tells nothing more; and a second sweep at once shares the walk
  {
    const c = page();
    await c.W.connect(MINT, null, null, { remember: true });
    const before = await balance(c);
    const made = await invoices(c, 3, -1, 300);
    c.mint.payQuote(made[0]);
    c.mint.payQuote(made[2]);
    c.lag = (m, p, q) => (q === made[1] ? 400 : q ? 50 : 0);
    let swept = [];
    c.W._onSwept = (l) => { swept = swept.concat(l); };
    const a = c.W.sweepQuotes(), b = c.W.sweepQuotes();
    const [ga, gb] = await Promise.all([a, b]);
    await wait(50);
    await c.W.sweepQuotes();
    await wait(50);
    const count = (q) => swept.filter((x) => x.quote === q).length;
    ok(count(made[0]) === 1 && count(made[2]) === 1 && swept.length === 2,
      '4: each claim said once, across two sweeps at once and one after', JSON.stringify(swept.map((x) => x.quote.slice(-4))));
    ok((await balance(c)) - before === 300 + 302 && rowsOf(c, made[0]).length === 1 && rowsOf(c, made[2]).length === 1,
      '4: and counted once: 602 in, one row each', String((await balance(c)) - before));
    ok(ga.length === 2 && gb.length === 2 && ga[0].quote === made[2] && ga[1].quote === made[0],
      '4: the walk still answers every claim, in the list\'s order', JSON.stringify(ga.map((x) => x.quote.slice(-4))));
  }
  // the wake's note: told as the walk begins, before its questions are answered; once
  {
    const c = page();
    await c.W.connect(MINT, null, null, { remember: true });
    await invoices(c, 2, -1);
    c.storage.setItem('foxy.new.collected', JSON.stringify([{ quote: 'q-woke', unit: 'sat', n: 250, mint: MINT, at: Date.now() }]));
    for (let i = 0; i < 200 && c.asked.some((a) => !a.done); i++) await wait(10);   // the connect's own sweeps, done
    c.lag = (m, p, q) => (q ? 800 : 0);
    const told = [];
    const mark = c.asked.length;
    c.W._onSwept = (l) => l.forEach((x) => told.push({ quote: x.quote, at: Date.now(), answered: c.asked.slice(mark).filter((a) => a.quote && a.done).length }));
    const f0 = c.W.moneyFound();
    await c.W.sweepQuotes();
    await c.W.sweepQuotes();
    const f1 = c.W.moneyFound();
    const woke = told.filter((x) => x.quote === 'q-woke');
    ok(woke.length === 1 && woke[0].answered === 0 && c.asked.slice(mark).filter((a) => a.quote).length >= 2,
      '4: what the wake collected is told as the walk begins, before any question is answered, once', JSON.stringify(told));
    ok(f0.sat === 250 && f1.sat === 0 && f1.landedSat - f0.landedSat === 250, '4: and its MONEY FOUND let go as landed, once', JSON.stringify([f0, f1]));
  }
  // the receive screen's watch up on the invoice the walk claims: one claim at the mint, one row, counted once
  {
    const c = page();
    await c.W.connect(MINT, null, null, { remember: true });
    const before = await balance(c);
    const made = await invoices(c, 2, -1, 700);
    const told = [];
    const stop = c.W.watch(made[1], (r) => told.push(r), { early: true, onExpired: () => {} });
    await wait(100);
    c.mint.payQuote(made[1]);
    let swept = [];
    c.W._onSwept = (l) => { swept = swept.concat(l); };
    await c.W.sweepQuotes();
    for (let i = 0; i < 100 && !told.length; i++) await wait(50);
    if (typeof stop === 'function') stop();
    await wait(50);
    const posts = c.asked.filter((a) => a.method === 'POST' && a.path === '/v1/mint/bolt11').length;
    ok(posts === 1 && (await balance(c)) - before === 701 && rowsOf(c, made[1]).length === 1 && told.length <= 1
      && swept.filter((x) => x.quote === made[1]).length <= 1,
      '4: the receive screen\'s watch and the walk on one invoice: one claim, one row, 701 once, each says it at most once',
      JSON.stringify({ posts, gained: (await balance(c)) - before, watch: told.length, swept: swept.length }));
  }

  /* ---- 5. MEASURE at the log's latencies ---- */
  const measure = async (label, n, paidAt, most) => {
    const c = page({ spare: true });
    await c.W.connect(MINT, null, null, { remember: true });
    const made = await invoices(c, n, paidAt, 400);
    const paid = made[paidAt];
    await putAwayAndHold(c);
    c.W._sweepPause = [1500, 5000];
    c.W._sweepApart = [100, 300];
    c.W._sweepApartFirst = [20, 80];
    c.lag = (m, p, q) => (p === '/v1/keysets' ? 2100 : q === paid ? 1400 : q ? 2700 : p === '/v1/mint/bolt11' ? 500 : 0);
    let at = 0;
    c.W._onSwept = (l) => { if (!at && l.some((x) => x.quote === paid)) at = Date.now(); };
    const t0 = Date.now();
    await wait(1400);                     // the route comes up 1.4 s after the return
    up(c);
    for (let i = 0; i < 2400 && !at; i++) await wait(25);   // (up to a minute: before Build 34 it was 15 s and more)
    const ms = at ? at - t0 : -1;
    console.log('MEASURE  reopen to RECEIVED, ' + label + ': ' + ms + ' ms');
    // the target, 4 s, whether the paid invoice is first (the keeper's phone) or behind three unpaid ones (three spacings of
    // SWEEP_APART_FIRST before it, 80 ms at most each)
    ok(ms > 0 && ms <= most, '5: reopen to RECEIVED within ' + (most / 1000) + ' s, ' + label, ms + ' ms');
    for (let i = 0; i < 400 && c.asked.filter((a) => a.quote && !a.done).length; i++) await wait(25);
  };
  for (let k = 0; k < 3; k++) await measure('the paid invoice first (run ' + (k + 1) + ')', 4, 3, 4000);
  for (let k = 0; k < 3; k++) await measure('the paid invoice behind three unpaid (run ' + (k + 1) + ')', 4, 0, 4000);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  the suite threw: ' + (e && e.stack)); process.exit(1); });
