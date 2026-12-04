'use strict';
/* flashcard-swap-race.js: a card payment's swap raced on two circuits kept ready at once (Build 31).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/flashcard-swap-race.js
 *
 * The mint's round trip is most of a card held for its change (1.5 to 3 s over Tor), and most of that is a circuit that happens to be
 * slow. Where a till or a card's screen may see a tap (`raceWanted`), a second circuit is kept ready beside the spare (the twin,
 * 03-seed-counters-logs.js `warmTwin`), and the card's swap goes on both together, the first answer taken (08a-flashcard.js
 * `cardSwapHedged`). The road is kept open while a tap may come, and no longer (`keepTick`).
 *
 * The stand-in phone: every circuit is fast or slow, drawn once for its label from a seeded generator (three in four answer in 0.6 to
 * 1.6 s, one in four in 3 to 6 s; a circuit nobody opened ahead costs 3 to 5 s more to build), all at a tenth of real time. The
 * mint does what it is asked half way through (the request there, the answer back).
 *   1  timings: 40 payments with the race off (the spare, then the Build 29 second asking at 1.2 s on a circuit built then) and 40 with
 *      it on: the median and p95 of the swap, before and after; the p95 at least a third lower, the median no higher
 *   2  one payment raced: both requests the very same body (the same outputs, so the same counters), on two circuits each opened ahead;
 *      paid once, one entry, no swap record left open, nothing failed, the loser's late answer changes nothing, the books off by 0
 *   3  the twin's answer lost after the mint did the swap, the spare's refused as spent: the payment is found by its outputs (NUT-09),
 *      once
 *   4  killed: the receiving page cut at every write of a raced payment (each of two orders of the answers), launched again on its
 *      storage and settled: paid once or not at all, the card's price taken exactly then, no row left open, the books off by 0
 *   6  the spare refused by a firewall with no code (403, 400), the twin's swap made and its answer lost: found, nothing lost (H1)
 *   7  the swap refused at its own gate (its record could not be written): neither copy leaves (M1)
 *   5  the road's keeper: armed by a till's screen, renews both before they grow old, backs off when nothing takes them, stops when Foxy
 *      is put away and starts again on a return, opens nothing while a card is held, and ends when no tap may come
 */
const { funded, newCard, binaryLoad, settle, history, OTHER_WORDS } = require('./flashcard-kit');
const { booksWrong, noBooks } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, cond, ms) => {
  const end = Date.now() + (ms || 5000);
  while (Date.now() < end) { if (await cond()) return true; await wait(10); }
  console.log('note  waited in vain for ' + what);
  return false;
};
const booksGood = (name, ...pages) => {
  const wrong = [];
  pages.forEach((c) => booksWrong(c).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books are off by 0', wrong.join(' | '));
};
const quiet = process.env.FOXY_RACE_TRACE ? null : console.log;
const hush = () => { if (quiet) console.log = (...a) => { const s = a.join(' '); if (/^(ok|FAIL|note) /.test(s)) quiet(...a); }; };
const loud = () => { if (quiet) console.log = quiet; };

// a seeded generator (mulberry32): the same circuits every run
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SCALE = 10;                                           // a tenth of real time
const quantile = (xs, q) => { const s = xs.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]; };

/* The circuits: each label's speed drawn once, and a label whose circuit nobody opened ahead (no keysets question went on it first) pays
 * for its building. The swap reaches the mint as it is sent, and its answer, whatever it is, comes back after the circuit's time. */
function circuits(R, seed) {
  const rnd = seeded(seed);
  const speed = new Map();
  const opened = () => new Set(R.circuits.filter((x) => x.circuit && /\/v1\/keysets$/.test(x.path)).map((x) => x.circuit));
  const timeOf = (label) => {
    if (!speed.has(label)) {
      const slow = rnd() < 0.25;
      const ms = slow ? 300 + rnd() * 300 : 60 + rnd() * 100;
      speed.set(label, { ms, build: 300 + rnd() * 200 });
    }
    const s = speed.get(label);
    return s.ms + (opened().has(label) ? 0 : s.build);
  };
  const seen = [];
  /* (half the circuit's time there, when the mint does what it is asked, and half back: of two asked together, the one on the quicker
   * circuit is the one the mint does, and the other is refused as signed already) */
  R.hang = (m) => {
    const row = { at: Date.now(), circuit: m.circuit || '', body: m.body, signed: 0 };
    seen.push(row);
    const ms = timeOf(m.circuit || ('bare-' + seen.length));
    setTimeout(() => {
      const text = R.mint.handle(m);
      setTimeout(() => { if (/^200\n/.test(String(text))) row.signed = Date.now(); R.W._scanResult(m.id, text); }, ms / 2);
    }, ms / 2);
    return { reach: false };
  };
  return seen;
}

async function till(o) {
  const opts = o || {};
  const H = await funded({}, 60000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
  // the spare and the twin opened again at once behind a job, and the Build 29 second asking at its held time, scaled
  R.W._spareAfterMs = 0;
  R.W._cardSwapAgainMs = 1200 / SCALE;
  R.W._checkAgainMs = 250;
  if (opts.raceOff) R.W._raceOff = true;
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, opts.load || 16384, { pin: '1234' });
  // the till's SET AMOUNT (a card's tap may come): the road opened, and the twin with it
  await R.W.warm(undefined, { hold: true });
  await settle();
  return { H, R, card };
}
const ready = (R, race) => () => !!R.W._spare() && (!race || !!R.W._twin());
const paidEntries = (R, sats) => history(R).filter((e) => e && e.dir === 'in' && !e.failed && e.state !== 'failed' && Number(e.sats) === sats);
const failedEntries = (R) => history(R).filter((e) => e && (e.failed || e.state === 'failed'));
const openSwaps = (R) => JSON.parse(R.window.localStorage.getItem('foxy.cashu.swaps') || '[]');

/* 40 payments, each exactly one piece of a card (no change to wait for between taps: the subject is the swap), over four cards of
 * 1 to 512 sats each, all at one till. */
async function timings(race) {
  const { H, R, card } = await till({ raceOff: !race, load: 1023 });
  const cards = [card];
  for (let i = 1; i < 4; i++) {
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
    await binaryLoad(H, c, 1023, { pin: '1234' });
    cards.push(c);
  }
  const seen = circuits(R, 31);
  const times = [], whole = [];
  let bad = 0, want = 0;
  for (let i = 0; i < 40; i++) {
    const c = cards[Math.floor(i / 10)], sats = 1 << (i % 10);
    await until('the road ready', ready(R, race));
    // (a till's SET AMOUNT shown again for each customer: a tap may come)
    await R.W.warm(undefined, { hold: true });
    const from = seen.length;
    c.tap();
    const r = await R.W.cardPay(c, { sats, pin: '1234' }).then((x) => x, (e) => ({ refused: (e && (e.card || e.message)) || String(e) }));
    const end = Date.now();
    if (r.refused || !seen[from]) { bad += 1; if (bad < 3 && quiet) quiet('note  refused: ' + JSON.stringify(r.refused || 'no swap seen')); continue; }
    want += sats;
    // the mint's round trip as the page had it: from the swap's first request to the answer that was the swap made
    await until('the signed answer noted', () => seen.slice(from).some((x) => x.signed), 2000);
    const got = seen.slice(from).filter((x) => x.signed).map((x) => x.signed);
    times.push((Math.min(...got) - seen[from].at) * SCALE);
    whole.push(end - seen[from].at);
    if (process.env.FOXY_RACE_TRACE2) quiet('trace ' + race + ' ' + i + ' ' + (end - seen[from].at) + 'ms swaps ' + seen.slice(from).map((x) => x.circuit.slice(0, 4) + '@' + (x.at - seen[from].at)).join(' '));
    await settle();
  }
  await wait(800); await settle();
  R.hang = null;
  return { times, whole, bad, R, H, want };
}

const only = (n) => !process.env.FOXY_RACE_ONLY || process.env.FOXY_RACE_ONLY.split(',').indexOf(String(n)) >= 0;
(async () => {
  /* ---- 1: timings ---------------------------------------------------------------------------------------------------------------- */
  if (only(1)) {
  hush();
  const before = await timings(false);
  const after = await timings(true);
  loud();
  const say = (x) => 'median ' + Math.round(quantile(x.times, 0.5)) + ' ms, p95 ' + Math.round(quantile(x.times, 0.95)) + ' ms (' + x.times.length
    + ' payments; the page\u2019s own work after it, unscaled, median ' + Math.round(quantile(x.whole.map((v, i) => v - x.times[i] / SCALE), 0.5)) + ' ms)';
  console.log('note  the card payment’s swap, a quarter of circuits slow, at real time: before (spare, then 1.2 s on a new circuit) ' + say(before));
  console.log('note  the card payment’s swap, a quarter of circuits slow, at real time: after (raced on spare and twin)              ' + say(after));
  ok(before.bad === 0 && after.bad === 0 && before.times.length === 40 && after.times.length === 40, '1 every payment paid, race off and on', JSON.stringify({ before: before.bad, after: after.bad }));
  ok(quantile(after.times, 0.95) <= quantile(before.times, 0.95) * 2 / 3, '1 raced: the p95 at least a third lower',
     Math.round(quantile(before.times, 0.95)) + ' -> ' + Math.round(quantile(after.times, 0.95)));
  ok(quantile(after.times, 0.5) <= quantile(before.times, 0.5), '1 raced: the median no higher',
     Math.round(quantile(before.times, 0.5)) + ' -> ' + Math.round(quantile(after.times, 0.5)));
  const sum = (R) => history(R).filter((e) => e && e.dir === 'in' && !e.failed).reduce((n, e) => n + Number(e.sats || 0), 0);
  const want = after.want;
  ok(sum(after.R) === want && (await after.R.W.balanceSats()) === want && !openSwaps(after.R).length && !failedEntries(after.R).length,
     '1 raced: 40 payments, each written once, the till holds exactly their sum, no swap record open',
     JSON.stringify({ entries: sum(after.R), bal: await after.R.W.balanceSats(), want, open: openSwaps(after.R).length }));
  booksGood('1 raced', after.R, after.H);
  }

  /* ---- 2: one raced payment, looked at closely ---------------------------------------------------------------------------------- */
  if (only(2)) {
    hush();
    const { H, R, card } = await till();
    await until('the road ready', ready(R, true));
    const spare = R.W._spare(), twin = R.W._twin();
    const swaps = [];
    // the twin answers first; the spare's refusal ("already spent") comes later, after the payment is written
    R.hang = (m) => { swaps.push({ circuit: m.circuit, body: m.body }); return { reach: true, answerAfter: m.circuit === twin ? 20 : 150 }; };
    const had = card.balance();
    card.tap();
    const r = await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then((x) => x, (e) => ({ refused: (e && (e.card || e.message)) || String(e) }));
    await wait(400); await settle();
    loud();
    const two = swaps.slice(0, 2);
    ok(!!spare && !!twin && spare !== twin && two.length === 2 && new Set(two.map((s) => s.circuit)).size === 2
       && two.every((s) => s.circuit === spare || s.circuit === twin),
       '2 the swap went on the spare and the twin together, both opened ahead', JSON.stringify({ spare: !!spare, twin: !!twin, swaps: swaps.map((s) => s.circuit === spare ? 'spare' : s.circuit === twin ? 'twin' : 'other') }));
    ok(swaps.length >= 2 && swaps.every((x) => x.body === swaps[0].body), '2 every copy is the very same body: the same outputs, the same counters');
    // (and no third copy at the held 1.2 s on top of the raced pair, 120 ms here: re-review of cae6b1f8, N1)
    ok(swaps.length === 2, '2 raced: no third copy on top of the pair before 3 s', swaps.length + ' copies');
    ok(!r.refused && r.sats === 1000 && paidEntries(R, 1000).length === 1 && (await R.W.balanceSats()) === 1000 && card.balance() < had,
       '2 paid once: one entry, the till holds 1,000', JSON.stringify({ r: r.refused || r.sats, entries: paidEntries(R, 1000).length, bal: await R.W.balanceSats() }));
    ok(!openSwaps(R).length && !failedEntries(R).length && !R.W.cardAskedOpen() && R.W._askAgainOpen() === 0,
       '2 the loser’s late refusal changes nothing: no swap record, nothing failed, no row open, no timer', JSON.stringify({ open: openSwaps(R).length, failed: failedEntries(R).length, rows: R.W.cardAskedOpen() }));
    booksGood('2 raced', R, H);
  }

  /* ---- 3: the winner's answer lost after the mint did the swap ------------------------------------------------------------------- */
  if (only(3)) {
    hush();
    const { H, R, card } = await till();
    await until('the road ready', ready(R, true));
    const twin = R.W._twin();
    R.hang = (m) => (m.circuit === twin ? { reach: true, failAfter: 30 } : { reach: true, answerAfter: 60 });
    card.tap();
    const r = await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then((x) => x, (e) => ({ refused: (e && (e.card || e.message)) || String(e) }));
    R.hang = null;
    await R.W.recoverSwaps().then(null, () => null);
    await R.W.cardSettle().then(null, () => null);
    await wait(300); await settle();
    loud();
    ok((r.sats === 1000 || r.refused === 'waiting') && paidEntries(R, 1000).length === 1 && (await R.W.balanceSats()) === 1000 && !openSwaps(R).length && !R.W.cardAskedOpen(),
       '3 the twin’s answer lost, the spare refused as spent: found by its outputs, paid once', JSON.stringify({ r: r.refused || r.sats, entries: paidEntries(R, 1000).length, bal: await R.W.balanceSats(), open: openSwaps(R).length }));
    booksGood('3 lost and found', R, H);
  }

  /* ---- 6: the spare refused by a firewall (a code-less 403), the twin's swap made and its answer lost (review of 29d6c7e8, H1) ----- */
  if (only(6)) {
    for (const say of ['403\n<html>Forbidden</html>', '400\n{"detail":"Bad request"}']) {
      hush();
      const { H, R, card } = await till();
      await until('the road ready', ready(R, true));
      const spare = R.W._spare(), twin = R.W._twin();
      const log = [];
      R.hang = (m) => { log.push(m.circuit === spare ? 'spare' : m.circuit === twin ? 'twin' : 'other'); return m.circuit === spare ? null : { reach: true, failAfter: 200 }; };
      R.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) && m.circuit === spare ? say : null);
      R.late = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) && m.circuit === spare ? 40 : 0);
      const had = card.balance();
      card.tap();
      const r = await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then((x) => x, (e) => ({ refused: (e && (e.card || e.message)) || String(e) }));
      R.hang = null; R.fate = null; R.late = null;
      for (let k = 0; k < 2; k++) { await R.W.recoverSwaps().then(null, () => null); await R.W.cardSettle().then(null, () => null); await wait(300); await settle(); }
      const owed = R.W.cardOwed().filter((x) => x.card === card.key).reduce((n, x) => n + (x.sats || 0), 0);
      loud();
      ok(log.indexOf('spare') >= 0 && log.indexOf('twin') >= 0 && (await R.W.balanceSats()) === 1000 && had - card.balance() - owed === 1000,
         '6 the spare refused ' + say.split('\n')[0] + ' with no code, the twin’s swap made and lost: found by its outputs, the till holds 1,000 and the card’s change is owed to it',
         JSON.stringify({ log, r: r.refused || r.sats, bal: await R.W.balanceSats(), taken: had - card.balance(), owed }));
      booksGood('6 ' + say.split('\n')[0], R, H);
    }
  }

  /* ---- 7: the swap refused at its own gate (its record not on disk as it leaves): no copy leaves (review of 29d6c7e8, M1) ------- */
  if (only(7)) {
    hush();
    const { R, card } = await till();
    await until('the road ready', ready(R, true));
    const sent = [];
    R.hang = (m) => { sent.push(m.circuit); return null; };
    // (the record written, and then not read back whole as the swap leaves: the gate's own check, `onDisk`, refuses it as unsent)
    const store = R.window.FoxyStore, get = store.getItem;
    store.getItem = function (k) { return k === 'foxy.cashu.swaps' ? '[]' : get.apply(this, arguments); };
    card.tap();
    const r = await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then((x) => x, (e) => ({ refused: (e && (e.card || e.message)) || String(e) }));
    store.getItem = get;
    R.hang = null;
    await wait(300); await settle();
    loud();
    ok(sent.length === 0 && !!r.refused && (await R.W.balanceSats()) === 0, '7 the swap’s record not on disk as it leaves (its gate refuses it): neither copy left', JSON.stringify({ sent: sent.length, r: r.refused || r.sats }));
  }

  /* ---- 4: killed at every write -------------------------------------------------------------------------------------------------- */
  if (only(4)) {
    const gone = (e) => /the page is gone|^gone$/.test(String((e && e.message) || e));
    process.on('unhandledRejection', (e) => { if (!gone(e)) console.error('unhandled', e); });
    const snap = (s) => { const o = {}; for (let i = 0; i < s.length; i++) { const k = s.key(i); o[k] = s.getItem(k); } return o; };
    const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('timed out'), ms || 20000))]);
    const sats = 1000;
    for (const order of ['twin first', 'spare first']) {
      const plan = (R) => { const twin = R.W._twin(); return (m) => ({ reach: true, answerAfter: (m.circuit === twin) === (order === 'twin first') ? 15 : 90 }); };
      hush();
      // the writes of one raced payment, uncut
      let total = 0;
      {
        const { R, card } = await till({ load: 4096 });
        await until('the road ready', ready(R, true));
        R.hang = plan(R);
        const proto = R.window.Storage.prototype, set = proto.setItem;
        proto.setItem = function (k, v) { total += 1; return set.call(this, k, v); };
        card.tap();
        await R.W.cardPay(card, { sats, pin: '1234' });
        await wait(200);
        proto.setItem = set;
      }
      const bad = [], books = [], hung = [];
      for (let k = 1; k <= total; k++) {
        const { R, card } = await till({ load: 4096 });
        await until('the road ready', ready(R, true));
        R.hang = plan(R);
        const before = card.balance();
        const store = R.window.localStorage, proto = R.window.Storage.prototype, set = proto.setItem;
        let n = 0, dead = false, kept = null;
        proto.setItem = function (key, v) {
          if (dead) throw new Error('the page is gone');
          n += 1;
          set.call(this, key, v);
          if (n === k) { dead = true; kept = snap(store); }
        };
        const link = Object.create(card);
        link.send = (apdu) => (dead ? Promise.reject(new Error('gone')) : card.send(apdu));
        card.tap();
        await within(R.W.cardPay(link, { sats, pin: '1234' }).then(() => null, () => null));
        await wait(150);
        if (!kept) kept = snap(store);
        proto.setItem = set;
        R.hang = null;
        const R2 = await funded({ sharedMint: R.mint, phone: R.phone, words: OTHER_WORDS, storage: kept }, 0);
        R2.W._checkAgainMs = 250;
        R2.booksFrom = R.booksFrom;
        noBooks(R, 'cut part way: judged as the page launched again on its storage');
        await within(Promise.resolve(R2.W.recoverSwaps()).then(() => null, () => null), 30000);
        const end = await within(Promise.resolve(R2.W.cardSettle()).then(() => null, () => null), 30000);
        if (end === 'timed out') { hung.push(k); continue; }
        await within(settle(), 5000);
        const got = await R2.W.balanceSats();
        const owed = R2.W.cardOwed().filter((x) => x.card === card.key).reduce((s, x) => s + (x.sats || 0), 0);
        const taken = before - card.balance() - owed;
        // once, or not at all; never twice, never taken with nothing received
        if (!((got === sats && taken === sats) || (got === 0 && taken === 0))) bad.push('cut at write ' + k + ': received ' + got + ', taken ' + taken);
        // (taken with nothing received is a row still open, to be settled later: said, and judged by `open`)
        const open = R2.W.cardTaken().filter((x) => x.card === card.key).length;
        if (got === sats && open) bad.push('cut at write ' + k + ': paid and a row still open');
        const w = booksWrong(R2);
        noBooks(R2, 'judged by the test itself');
        if (w.length) books.push('cut at write ' + k + ': ' + w.join('; '));
      }
      loud();
      ok(total > 3 && bad.length === 0, '4 ' + order + ': cut at each of ' + total + ' writes and launched again, paid once or not at all, never twice', bad.slice(0, 4).join(' | '));
      ok(books.length === 0, '4 ' + order + ': the books are off by 0 after every cut', books.slice(0, 3).join(' | '));
      if (hung.length) console.log('note  4 ' + order + ': the relaunch after the cut at write(s) ' + hung.join(', ') + ' did not settle in 30 s');
    }
  }

  /* ---- 5: the road's keeper ------------------------------------------------------------------------------------------------------ */
  if (only(5)) {
    hush();
    const H = await funded({}, 20000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
    const W = R.W;
    W._spareAfterMs = 0;
    W._twinApartMs = 30;
    W._keepEveryMs = 120;
    W._keepMostMs = 480;
    // (the circuits kept ready live 300 ms here, not five minutes: each tick must renew them)
    W._spareForMs = 300;
    const opened = () => R.circuits.filter((x) => /\/v1\/keysets$/.test(x.path) && x.circuit).length;
    ok(!W._keepArmed(), '5 no keeper before any screen asks');
    await W.warm(undefined, { hold: true });
    await until('the spare and the twin', () => !!W._spare() && !!W._twin(), 1000);
    const s0 = W._spare(), t0 = W._twin();
    ok(!!s0 && !!t0 && W._keepArmed(), '5 a card’s screen opens the spare and the twin, and arms the keeper');
    await wait(160); await settle();
    const renewed = await until('both renewed', () => !!W._spare() && !!W._twin() && W._spare() !== s0 && W._twin() !== t0, 1000);
    ok(renewed && W._keepArmed(), '5 a tick: both renewed before they grow old, the next armed');
    // nothing takes them: the waits double up to the most, then it stops
    const n0 = opened();
    await wait(2600); await settle();
    const n1 = opened();
    ok(n1 - n0 >= 2 && n1 - n0 <= 14, '5 idle, it renews and backs off: ' + (n1 - n0) + ' circuits opened in 2.6 s at a 120 ms tick (unbacked it would be over 40)');
    await wait(2500);
    ok(!W._keepArmed(), '5 idle for ' + 8 + ' ticks in a row: it stops until woken');
    // put away: stopped, and nothing opened while away
    W._spareForMs = 0;
    await W.warm(undefined, { hold: true });
    W._stopAskingAgain();
    ok(!W._keepArmed(), '5 Foxy put away: the keeper stopped');
    const n2 = opened();
    await wait(400);
    ok(opened() === n2, '5 nothing opened while away');
    W._resumed(3);
    await settle();
    ok(W._keepArmed(), '5 a return starts it again');
    // a card held (the wallet's own hold, which `cardWhenFree` waits on): a return in the middle (the spare and the twin let go, the
    // spare asked for again) opens nothing until the card is let go; then both are opened, and the keeper goes on
    await W.warm(undefined, { hold: true });
    const release = W._cardHeldTest();
    const n3 = opened();
    W._resumed(3);
    await wait(400);
    const heldOpened = opened() - n3;
    release();
    await until('the road opened again', () => !!W._spare() && !!W._twin(), 3000);
    loud();
    ok(heldOpened === 0 && W._keepArmed() && !!W._spare() && !!W._twin(), '5 a card held: nothing opened, not even the spare after a return; let go, both opened and the keeper goes on',
       JSON.stringify({ heldOpened, after: opened() - n3, spare: !!W._spare(), twin: !!W._twin() }));
    // a screen's hold that ends before the next tick, no till: that tick renews nothing and ends (review of 29d6c7e8, L2)
    W._keepEveryMs = 200; W._keepMostMs = 200; W._spareForMs = 150;
    W._resumed(1);
    await until('both kept ready', () => !!W._spare() && !!W._twin(), 2000);
    W._holdFor(120);
    const n4 = opened();
    await wait(500); await settle();
    ok(opened() === n4 && !W._keepArmed(), '5 a hold ending before the next tick (a plain receive’s screen), no till: nothing renewed, the keeper ends',
       JSON.stringify({ opened: opened() - n4, armed: W._keepArmed() }));
    W._spareForMs = 0;
    // no tap may come (the hold's five minutes over, no till): the next tick ends it
    await W.warm(undefined, { hold: true });
    W._holdOver();
    await wait(1500);
    ok(!W._keepArmed(), '5 no tap may come: it ends, and is armed again only by a screen or a return');
  }

  console.log(failed ? failed + ' failed' : 'all pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { loud(); console.error(e); process.exit(1); });
