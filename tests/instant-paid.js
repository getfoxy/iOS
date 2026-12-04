'use strict';
/* instant-paid.js — instant pay (NUT-17 quote socket, PERF-APP-06) never makes receiving worse than polling alone.
 *
 *     node tests/instant-paid.js
 *
 * The real page (Web/foxy-wallet.js) with a fake mint over the bridge, and a stand-in for the phone's socket
 * (FoxyBridge+MintPush.swift / MintPushes.swift): `mintQuoteSubscribe` answered as a case says (opened, refused, never),
 * and the socket's words handed to the page as the phone does (`_quotePushed(quote, state, mint)`).
 *
 * THE RULE, one case per way a socket can go: with instant pay on, an invoice is never seen as paid later than with it
 * off, nothing is credited or claimed on the socket's word, one payment is one claim, and nothing is left running.
 *   a  the mint does not list NUT-17 for bolt11 mint quotes: no socket asked; the poll is today's
 *   b  the socket cannot open, or is refused: the poll is today's, at once
 *   c  the socket opens and stays silent for ever: the poll is today's, and the paid invoice shows when today's would
 *   d  the socket ends mid-wait: the poll is today's; tried again at most PUSH_TRIES times, PUSH_GAP_MS apart, from polls
 *   e  a notice: PAID is the same question a poll asks; forged, early, repeated, other quote, junk, a flood
 *   f  two invoices at once, one quote watched twice, a PAID push while a poll is out: one claim, one PAID
 *   g  nothing left running: the socket let go and every timer of the watch ended when it is paid, expires or is left
 *   h  a held melt (build 30): a socket for a melt the mint answered PENDING, a nudge to the sweep's GET and nothing more
 * The phone's own half (ends on put-away, frame caps, clocks cancelled) is FoxyTests/MintPushesTests.swift.
 */
const { loadReal, fakeMint, nativePhone } = require('./harness');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const MINT = 'https://m.test';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [];

/* A page with a fake mint and a stand-in phone socket.
 *   o.nut17: the mint lists NUT-17 for bolt11 mint quotes; o.info17: what it lists under 17 instead (a raw object)
 *   o.sub: how the phone answers `mintQuoteSubscribe`: 'ok' (default), 'refuse', 'never' (no answer at all)
 *   o.cap: the phone's four places held to (MintPushes refuses a fifth); o.units: the mint's units (['sat', 'usd'])
 *   o.slowQuote: ms the mint takes to answer a quote's state */
function page(o) {
  const phone = nativePhone({ words: WORDS });
  let mint = null;
  const subs = [], unsubs = [], quoteGets = [], claims = [], meltGets = [], meltPosts = [];
  const open = new Set();
  const timers = new Map();
  // the fake mint's options, read live by it (o.mintOpts: more of them, `meltPending` say)
  const mo = Object.assign({ quotesUnpaid: true, nut17: o.nut17 !== false, units: o.units }, o.mintOpts || {});
  const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const p = new URL(m.url).pathname;
        // o.hold: a question the mint never answers (a circuit gone quiet)
        if (o.hold && o.hold(m, p)) return;
        if (/\/v1\/mint\/quote\/bolt11\/./.test(p)) quoteGets.push(Date.now());
        if (p === '/v1/mint/bolt11') claims.push(Date.now());
        if (/\/v1\/melt\/quote\/bolt11\/./.test(p)) meltGets.push(p.split('/').pop());
        if (p === '/v1/melt/bolt11') meltPosts.push(Date.now());
        let said = mint.handle(m);
        if (p === '/v1/info' && o.info17 !== undefined) {
          const nl = said.indexOf('\n');
          const info = JSON.parse(said.slice(nl + 1));
          if (o.info17 === null) delete info.nuts[17]; else info.nuts[17] = o.info17;
          said = said.slice(0, nl) + '\n' + JSON.stringify(info);
        }
        if (o.slowQuote && /\/v1\/mint\/quote\/bolt11\/./.test(p)) return setTimeout(() => w.FoxyWallet._scanResult(m.id, said, null), o.slowQuote);
        return answer(w, m.id, said);
      }
      if (m.action === 'mintQuoteSubscribe') {
        subs.push({ at: w.Date.now(), quote: m.quote, url: m.url, circuit: m.circuit, kind: m.kind });
        const how = o.sub || 'ok';
        if (how === 'never') return;
        // the phone's four places (`MintPush.mostOpen`), with o.cap
        if (o.cap && open.size >= 4) return answer(w, m.id, null, 'The mint\'s socket could not be opened.');
        if (how === 'refuse') return answer(w, m.id, null, 'The mint\'s socket could not be opened.');
        open.add(m.quote);
        return answer(w, m.id, 'ok');
      }
      if (m.action === 'mintQuoteUnsubscribe') { unsubs.push(m); open.delete(m.quote); return answer(w, m.id, 'ok'); }
      const got = phone.answer(w, m);
      if (!got) return answer(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      mint = fakeMint(w, mo);
      // every timer the page arms, and whether it is still to fire (g)
      const set = w.setTimeout.bind(w), clear = w.clearTimeout.bind(w);
      w.setTimeout = (fn, ms, ...a) => {
        const id = set((...b) => { timers.delete(id); fn(...b); }, ms, ...a);
        timers.set(id, { ms, src: String(fn).slice(0, 80) });
        return id;
      };
      w.clearTimeout = (id) => { timers.delete(id); clear(id); };
    },
  });
  const W = ctx.window.FoxyWallet;
  // the phone's socket ends of itself (Tor rebuilt, network changed, the mint's close, Foxy put away)
  const closeSocket = (q) => { open.delete(q); return W._quotePushed(q, 'CLOSED', MINT); };
  // the page's clock moved by hand; its timers are real
  const real = ctx.window.Date.now.bind(ctx.window.Date);
  let ahead = 0;
  ctx.window.Date.now = () => real() + ahead;
  const later = (ms) => { ahead += ms; };
  return Object.assign(ctx, { W, subs, unsubs, quoteGets, claims, meltGets, meltPosts, mo, open, timers, closeSocket, later, mint: () => mint });
}

/* One invoice, watched as the receive screen watches it (`early`), with instant pay on or off. */
async function watched(o) {
  const P = page(o);
  P.W.MINT_PUSH = !!o.on;
  await P.W.seedReady(); await P.W.connect(MINT);
  const inv = await P.W.invoice(100, '');
  P.paid = [];
  P.stop = P.W.watch(inv.hash, (x) => { P.paid.push({ at: Date.now(), x }); }, Object.assign({ early: true }, o.watch || {}));
  P.q = inv.hash;
  P.w = P.W._watches[inv.hash];
  await wait(60);
  return P;
}

/* The schedule the watch keeps (its next wait) at ages through its life, for a page as `fiddle` leaves it. */
function schedule(P) {
  const out = [];
  for (const step of [0, 10000, 30000, 120000, 300000, 900000]) {
    P.later(step - (out.length ? [0, 10000, 30000, 120000, 300000, 900000][out.length - 1] : 0));
    out.push(P.w.nextWait());
  }
  return out.join(',');
}

/* How long from the mint being paid to the screen being told, in ms. `push`: the phone's socket says PAID at once. */
async function timeToPaid(P, push) {
  P.mint().payQuote(P.q);
  const t0 = Date.now();
  if (push) P.W._quotePushed(P.q, 'PAID', MINT);
  for (let i = 0; i < 120 && !P.paid.length; i++) await wait(50);
  return P.paid.length ? P.paid[0].at - t0 : Infinity;
}

const OFF_SCHEDULE = '1000,1000,2000,5000,10000,30000';

/* ---- the switch: on in this build; off: exactly today ----------------------------------------------------------- */
cases.push(async () => {
  const P0 = page({});
  ok(P0.W.MINT_PUSH === true, 'switch: instant pay is on as the page loads');
  const P = await watched({ on: false });
  ok(P.subs.length === 0, 'off: no socket is asked for, at a mint that lists NUT-17');
  ok(schedule(P) === OFF_SCHEDULE, 'off: the poll keeps today\'s schedule (1 s to 15 s, then 2, 5, 10, 30)', schedule(P));
  P.stop();
  const P2 = await watched({ on: false });
  const ms = await timeToPaid(P2, false);
  ok(ms < 1600 && P2.paid.length === 1, 'off: a paid invoice shows within one poll (' + ms + ' ms)', String(ms));
  P2.stop();
});

/* ---- a: the mint does not list it ---------------------------------------------------------------------------------- */
for (const [name, info17] of [['no NUT-17', null], ['NUT-17 without bolt11_mint_quote',
  { supported: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_melt_quote', 'proof_state'] }] }], ['NUT-17 marked unsupported', { supported: false }]]) {
  cases.push(async () => {
    const P = await watched({ on: true, info17 });
    ok(P.subs.length === 0, 'a (' + name + '): on, no socket is asked for');
    const ms = await timeToPaid(P, false);
    ok(ms < 1600 && P.paid.length === 1, 'a (' + name + '): the paid invoice shows within one poll, as today (' + ms + ' ms)', String(ms));
    P.stop();
  });
}

/* ---- the two mints Foxy points at, NUT-17 as each publishes it in /v1/info (read 2026-11-26), through cashu-ts's own
 * reading of the info: Forge (Nutshell 0.22.1) lists bolt11_mint_quote for sat and not for usd; Minibits (cdk-mintd
 * 0.18.3) for sat. A sat invoice at either asks for one socket; Forge's usd is refused by `mintPushes(view, 'usd')`. */
const FORGE_17 = { supported: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_melt_quote', 'proof_state', 'bolt11_mint_quote'] },
  { method: 'bolt11', unit: 'usd', commands: ['bolt11_melt_quote', 'proof_state'] }] };
const MINIBITS_17 = { supported: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_mint_quote', 'bolt11_melt_quote', 'proof_state'] },
  { method: 'onchain', unit: 'sat', commands: ['onchain_mint_quote', 'onchain_melt_quote', 'proof_state'] }] };
for (const [name, info17] of [['Forge', FORGE_17], ['Minibits', MINIBITS_17]]) {
  cases.push(async () => {
    const P = await watched({ on: true, info17 });
    ok(P.subs.length === 1 && P.subs[0].url === MINT, 'mints (' + name + ' as published): a sat invoice asks for one socket', JSON.stringify(P.subs));
    ok(schedule(P) === OFF_SCHEDULE, 'mints (' + name + '): the poll keeps today\'s schedule beside it', schedule(P));
    P.stop();
  });
}

/* ---- b: cannot open, or refused ------------------------------------------------------------------------------------ */
for (const how of ['refuse', 'never']) {
  cases.push(async () => {
    const P = await watched({ on: true, sub: how });
    ok(P.subs.length === 1, 'b (' + how + '): the socket is asked for once at the start');
    ok(schedule(P) === OFF_SCHEDULE, 'b (' + how + '): the poll keeps today\'s schedule', schedule(P));
    P.stop();
    const P2 = await watched({ on: true, sub: how });
    const gets = P2.quoteGets.length;
    await wait(1100);
    ok(P2.quoteGets.length > gets, 'b (' + how + '): polling goes on at once, not after the socket\'s answer');
    const ms = await timeToPaid(P2, false);
    ok(ms < 1600 && P2.paid.length === 1, 'b (' + how + '): the paid invoice shows within one poll (' + ms + ' ms)', String(ms));
    P2.stop();
  });
}
// the mint answering the subscribe with an error: the phone ends the socket and says CLOSED (MintPushesTests), so the page
// sees the socket open and then end
cases.push(async () => {
  const P = await watched({ on: true });
  P.closeSocket(P.q);
  ok(schedule(P) === OFF_SCHEDULE, 'b (subscribe refused by the mint, then CLOSED): the poll keeps today\'s schedule', schedule(P));
  P.stop();
});

/* ---- c: open, subscribed, silent for ever -------------------------------------------------------------------------- */
cases.push(async () => {
  const P = await watched({ on: true });
  ok(P.subs.length === 1 && P.open.has(P.q), 'c: the socket is open');
  P.W._quotePushed(P.q, 'UNPAID', MINT);
  ok(schedule(P) === OFF_SCHEDULE, 'c: open and silent (after its first UNPAID), the poll keeps today\'s schedule at every age', schedule(P));
  P.stop();
  const P2 = await watched({ on: true });
  const ms = await timeToPaid(P2, false);
  ok(ms < 1600 && P2.paid.length === 1, 'c: and the paid invoice shows within one poll, as with it off (' + ms + ' ms)', String(ms));
  P2.stop();
});
// the hole the old code had: a forged or early PAID made the socket "work", and the poll slowed to 8 s, then 30 s
cases.push(async () => {
  const P = await watched({ on: true });
  P.W._quotePushed(P.q, 'PAID', MINT);
  await wait(300);
  ok(P.paid.length === 0, 'c: a PAID the mint does not confirm is not paid');
  ok(schedule(P) === OFF_SCHEDULE.replace(/^1000,1000/, '1000,1000'), 'c: and after it, silence costs nothing: today\'s schedule (was 8 s then 30 s)', schedule(P));
  P.stop();
});
// a real wait at the age where the old code polled every thirty seconds: an invoice two minutes old
cases.push(async () => {
  const P = await watched({ on: true });
  P.W._quotePushed(P.q, 'ISSUED', MINT);   // proof the socket "works", as the old code took it
  await wait(200);
  P.later(25000);
  await wait(1200);
  ok(P.w.nextWait() === 2000, 'c: an invoice whose socket said something, 25 s on: asked every 2 s (was 8 s)', String(P.w.nextWait()));
  const ms = await timeToPaid(P, false);
  ok(ms < 2600 && P.paid.length === 1, 'c: and the socket now silent, the paid invoice shows within one 2 s poll (' + ms + ' ms)', String(ms));
  P.stop();
});

/* ---- d: the socket ends mid-wait ----------------------------------------------------------------------------------- */
cases.push(async () => {
  const P = await watched({ on: true });
  const gets = P.quoteGets.length;
  ok(P.closeSocket(P.q) === true, 'd: the phone saying CLOSED reaches the watch');
  ok(schedule(P) === OFF_SCHEDULE, 'd: after the end, the poll keeps today\'s schedule', schedule(P));
  P.stop();
  ok(gets >= 1, 'd: polling never waited on the socket');
});
cases.push(async () => {
  const P = await watched({ on: true });
  ok(P.subs.length === 1, 'd: one socket at the start');
  P.closeSocket(P.q);
  await wait(2200);
  ok(P.subs.length === 1, 'd: not tried again within twenty seconds of the last try, however many polls come', String(P.subs.length));
  P.later(20000);
  await wait(1200);
  ok(P.subs.length === 2 && P.open.has(P.q), 'd: tried again from a poll once twenty seconds have gone (Foxy back, Tor rebuilt)', String(P.subs.length));
  for (let i = 0; i < 6; i++) { P.closeSocket(P.q); P.later(20000); await wait(1200); }
  ok(P.subs.length === 3, 'd: three tries a watch at most, however often it ends', String(P.subs.length));
  const pace = P.w.nextWait();
  const ms = await timeToPaid(P, false);
  ok(pace === 5000 && P.paid.length === 1 && ms < pace + 600, 'd: and with no socket left (2 min 20 s in), the paid invoice shows within one of today\'s 5 s polls (' + ms + ' ms)', String(ms));
  P.stop();
});
cases.push(async () => {
  const P = await watched({ on: true, sub: 'refuse' });
  for (let i = 0; i < 6; i++) { P.later(20000); await wait(1100); }
  ok(P.subs.length === 3, 'd: a socket that is always refused is asked for three times a watch, twenty seconds apart at least', String(P.subs.length));
  const at = P.subs.map((s) => s.at);
  ok(at.every((t, i) => i === 0 || t - at[i - 1] >= 20000), 'd: the tries are twenty seconds apart at least', JSON.stringify(at.map((t) => t - at[0])));
  P.stop();
});

/* ---- e: notices ---------------------------------------------------------------------------------------------------- */
cases.push(async () => {
  const P = await watched({ on: true });
  await wait(1100);
  const ms = await timeToPaid(P, true);
  ok(P.paid.length === 1 && ms < 400, 'e: a PAID notice: the mint asked at once, and the paid invoice shows in ' + ms + ' ms (a poll: up to 1–30 s)', String(ms));
  ok(P.claims.length === 1, 'e: one claim, as for a poll\'s PAID', String(P.claims.length));
  const logs = P.logs ? P.logs : null;
  P.stop();
});
cases.push(async () => {
  const P = await watched({ on: true });
  const before = await P.W.balanceSats();
  // forged and early: the mint has not been paid
  for (let i = 0; i < 20; i++) P.W._quotePushed(P.q, 'PAID', MINT);
  await wait(600);
  ok(P.paid.length === 0 && P.claims.length === 0, 'e: a forged or early PAID (twenty of them) claims nothing and shows nothing paid',
    JSON.stringify({ paid: P.paid.length, claims: P.claims.length }));
  ok(await P.W.balanceSats() === before, 'e: and credits nothing');
  // repeated, once the mint is paid
  P.mint().payQuote(P.q);
  for (let i = 0; i < 20; i++) P.W._quotePushed(P.q, 'PAID', MINT);
  for (let i = 0; i < 40 && !P.paid.length; i++) await wait(50);
  await wait(500);
  P.W._quotePushed(P.q, 'PAID', MINT);
  P.W._quotePushed(P.q, 'ISSUED', MINT);
  await wait(500);
  ok(P.paid.length === 1 && P.claims.length === 1, 'e: repeated PAIDs, before and after the claim: one claim, one PAID',
    JSON.stringify({ paid: P.paid.length, claims: P.claims.length }));
  const after = await P.W.balanceSats();
  ok(after === before + 100, 'e: credited once, from the mint\'s signed answer', String(after - before));
  P.stop();
});
cases.push(async () => {
  const P = await watched({ on: true });
  const gets = P.quoteGets.length;
  ok(P.W._quotePushed(P.q, 'ISSUED', MINT) === true, 'e: an ISSUED notice is a reason to ask');
  await wait(300);
  ok(P.quoteGets.length > gets && P.paid.length === 0, 'e: and the mint, still saying UNPAID, is believed: nothing paid');
  ok(P.W._quotePushed('someotherquote', 'PAID', MINT) === false, 'e: a notice for a quote not watched does nothing');
  ok(P.W._quotePushed(P.q, 'PAID', 'https://other.test') === false, 'e: a notice from another mint than the socket\'s does nothing');
  for (const junk of [{ x: 1 }, null, '', 'paid', 'P'.repeat(1 << 20), 42]) P.W._quotePushed(P.q, junk, MINT);
  ok(schedule(P) === OFF_SCHEDULE && P.paid.length === 0, 'e: malformed and huge words are the socket\'s end, nothing more', schedule(P));
  P.stop();
});
cases.push(async () => {
  const P = await watched({ on: true });
  await wait(1100);
  const gets = P.quoteGets.length;
  for (let i = 0; i < 200; i++) P.W._quotePushed(P.q, i % 2 ? 'PAID' : 'UNPAID', MINT);
  await wait(900);
  ok(P.quoteGets.length - gets <= 3 && P.paid.length === 0, 'e: two hundred words in a second: one question at a time, never a second beside it ('
    + (P.quoteGets.length - gets) + ' asked)', String(P.quoteGets.length - gets));
  P.stop();
});

/* ---- f: one payment, one claim ------------------------------------------------------------------------------------- */
cases.push(async () => {
  const P = page({});
  P.W.MINT_PUSH = true;
  await P.W.seedReady(); await P.W.connect(MINT);
  const a = await P.W.invoice(100, ''), b = await P.W.invoice(200, '');
  const paidA = [], paidB = [];
  const sa = P.W.watch(a.hash, (x) => paidA.push(x), { early: true });
  const sb = P.W.watch(b.hash, (x) => paidB.push(x), { early: true });
  await wait(60);
  ok(P.subs.length === 2 && P.subs[0].quote !== P.subs[1].quote && P.subs[0].circuit !== P.subs[1].circuit,
    'f: two invoices at once: a socket each, each on its own invoice\'s circuit');
  P.mint().payQuote(a.hash);
  P.W._quotePushed(a.hash, 'PAID', MINT);
  await wait(500);
  ok(paidA.length === 1 && paidB.length === 0, 'f: the PAID for one reaches that one only');
  P.mint().payQuote(b.hash);
  for (let i = 0; i < 40 && !paidB.length; i++) await wait(50);
  ok(paidB.length === 1 && P.claims.length === 2, 'f: and the other is seen by its own poll; one claim each', String(P.claims.length));
  sa(); sb();
});
cases.push(async () => {
  const P = page({});
  P.W.MINT_PUSH = true;
  await P.W.seedReady(); await P.W.connect(MINT);
  const a = await P.W.invoice(100, '');
  const paid = [];
  const s1 = P.W.watch(a.hash, (x) => paid.push(x), { early: true });
  const s2 = P.W.watch(a.hash, (x) => paid.push(x), { early: true });
  await wait(60);
  const before = await P.W.balanceSats();
  P.mint().payQuote(a.hash);
  P.W._quotePushed(a.hash, 'PAID', MINT);
  for (let i = 0; i < 60 && paid.length < 1; i++) await wait(50);
  await wait(1500);
  const got = (await P.W.balanceSats()) - before;
  ok(got === 100, 'f: one quote watched twice (two sockets asked for): credited once', String(got));
  ok(P.claims.length >= 1 && P.claims.length <= 2 && paid.length >= 1, 'f: and at most the one claim the mint signs (a second is refused as issued)',
    JSON.stringify({ claims: P.claims.length, paid: paid.length }));
  s1(); s2();
});
cases.push(async () => {
  const P = await watched({ on: true, slowQuote: 600 });
  await wait(200);
  // a poll is out now (each takes 600 ms); the mint is paid and the socket says so while it is out
  P.mint().payQuote(P.q);
  const t0 = Date.now();
  P.W._quotePushed(P.q, 'PAID', MINT);
  P.W._quotePushed(P.q, 'PAID', MINT);
  for (let i = 0; i < 60 && !P.paid.length; i++) await wait(50);
  await wait(800);
  ok(P.paid.length === 1 && P.claims.length === 1, 'f: a PAID push while a poll is out: one claim, one PAID', JSON.stringify({ paid: P.paid.length, claims: P.claims.length }));
  ok(P.paid.length && P.paid[0].at - t0 < 2500, 'f: and no later than the next poll would have seen it (' + (P.paid[0] ? P.paid[0].at - t0 : '-') + ' ms)');
  P.stop();
});

/* ---- g: nothing left running --------------------------------------------------------------------------------------- */
/* The watch's own timers still armed: its next pass (`poll`) and its hedge's clock. The bridge's own answer clocks are
 * not the watch's (each ends when its answer is in, or at its limit). */
async function idle(P) { await wait(200); return [...P.timers.values()].filter((t) => /^function poll\(|clock = null;/.test(t.src)).length; }
cases.push(async () => {
  // left: the receive screen closed (a mint switch closes it the same way, 09-melt-paste-switch.js)
  const P = await watched({ on: true });
  ok(P.open.has(P.q), 'g: open while waiting');
  ok(await idle(P) >= 1, 'g: (the count sees the watch\'s own timer while it waits)');
  P.stop();
  ok(await idle(P) === 0 && !P.open.has(P.q), 'g: the screen closed (or a mint switch): socket let go, no timer of the watch left',
    JSON.stringify([...P.timers.values()].filter((t) => /^function poll\(|clock = null;/.test(t.src))));
});
cases.push(async () => {
  const P = await watched({ on: true });
  await timeToPaid(P, true);
  await wait(300);
  ok(await idle(P) === 0 && !P.open.has(P.q) && !P.W._watches[P.q], 'g: paid: socket let go, no timer of the watch left', JSON.stringify([...P.timers.values()].filter((t) => /^function poll\(|clock = null;/.test(t.src))));
  P.stop();
});
cases.push(async () => {
  const P = await watched({ on: true, watch: { timeoutMs: 1500 } });
  for (let i = 0; i < 60 && P.W._watches[P.q]; i++) await wait(100);
  ok(await idle(P) === 0 && !P.open.has(P.q) && !P.W._watches[P.q], 'g: expired: socket let go, no timer of the watch left', JSON.stringify([...P.timers.values()].filter((t) => /^function poll\(|clock = null;/.test(t.src))));
  P.stop();
});
cases.push(async () => {
  // the subscribe's answer arrives after the screen closed: the socket it opened is let go at once
  const P = page({ sub: 'ok' });
  P.W.MINT_PUSH = true;
  await P.W.seedReady(); await P.W.connect(MINT);
  const a = await P.W.invoice(100, '');
  const s = P.W.watch(a.hash, () => {}, { early: true });
  s();
  await wait(100);
  ok(P.unsubs.some((m) => m.quote === a.hash && m.url === MINT) && !P.open.has(a.hash), 'g: closed before the socket opened: it is let go when it does');
  // put away: the phone ends every socket and says CLOSED (MintPushes.endAll); a watch left then polls as today
  const b = await P.W.invoice(100, '');
  const s2 = P.W.watch(b.hash, () => {}, { early: true });
  await wait(60);
  P.closeSocket(b.hash);
  s2();
  ok(await idle(P) === 0, 'g: put away then left: nothing of the watch running');
});

/* ---- the review of instant pay (2026-11-26): its fixes ------------------------------------------------------------- */
// fix 1 (probe P2): a throw inside the socket's start (here the switch's read) is only "no socket this time": the quote is
// still asked on schedule
cases.push(async () => {
  const P = await watched({ on: true, sub: 'refuse' });
  const before = P.quoteGets.length;
  let reads = 0;
  Object.defineProperty(P.W, 'MINT_PUSH', { configurable: true, get() { reads += 1; throw new Error('boom'); } });
  await wait(4000);
  const asked = P.quoteGets.length - before;
  ok(reads > 0 && asked >= 2, 'review 1: a throw in the socket\'s start ends nothing: the quote is still asked on schedule (' + asked + ' in 4 s)', 'asked ' + asked + ', reads ' + reads);
  Object.defineProperty(P.W, 'MINT_PUSH', { configurable: true, writable: true, value: true });
  const ms = await timeToPaid(P, false);
  ok(ms < 2600 && P.paid.length === 1, 'review 1: and the paid invoice shows within one poll (' + ms + ' ms)', String(ms));
  P.stop();
});
// fix 3 (probe P1): a subscribe never answered (the page gives up at 15 s) is let go all the same, so a socket the phone
// opened late is closed
cases.push(async () => {
  const P = await watched({ on: true, sub: 'never' });
  await wait(16000);
  P.stop();
  await wait(200);
  ok(P.subs.length === 1 && P.unsubs.some((m) => m.quote === P.q && m.url === MINT), 'review 3: a subscribe given up on is let go (an unsubscribe went out)', JSON.stringify({ subs: P.subs.length, unsubs: P.unsubs.length }));
});
// fix 5: the four places go to the invoice a person is waiting on: ten shares of a split bill open, then RECEIVE
cases.push(async () => {
  const P = page({ cap: true });
  P.W.MINT_PUSH = true;
  await P.W.seedReady(); await P.W.connect(MINT);
  const stops = [];
  for (let i = 0; i < 10; i++) {
    const inv = await P.W.invoice(100, '');
    stops.push(P.W.watch(inv.hash, () => {}, { timeoutMs: 3600000, jitter: true }));
  }
  await wait(100);
  const shares = P.subs.length;
  const r = await P.W.invoice(100, '');
  stops.push(P.W.watch(r.hash, () => {}, { early: true }));
  await wait(100);
  ok(shares === 0 && P.subs.length === 1 && P.open.has(r.hash), 'review 5: ten shares open ask for no socket, and RECEIVE then gets one', JSON.stringify({ shares, subs: P.subs.length, receive: P.open.has(r.hash) }));
  stops.forEach((s) => s());
});
// review note: a usd invoice at a mint that lists the subscription for sat only (Forge) asks for no socket, on the page's
// own path (the call site's unit); its sat invoice asks for one
cases.push(async () => {
  const P = page({ units: ['sat', 'usd'], info17: FORGE_17 });
  P.W.MINT_PUSH = true;
  await P.W.seedReady(); await P.W.connect(MINT);
  const u = await P.W.invoice(100, '', { unit: 'usd' });
  const su = P.W.watch(u.hash, () => {}, { early: true });
  await wait(300);
  const usdSubs = P.subs.length;
  const gets = P.quoteGets.length;
  const s = await P.W.invoice(100, '');
  const ss = P.W.watch(s.hash, () => {}, { early: true });
  await wait(300);
  ok(usdSubs === 0 && gets > 0, 'Forge: a usd invoice asks for no socket (sat only listed), and is polled', JSON.stringify({ usdSubs, gets }));
  ok(P.subs.length === 1 && P.subs[0].quote === s.hash, 'Forge: its sat invoice asks for one', JSON.stringify(P.subs));
  su(); ss();
});
// fix 7 (probe P3): one quote watched twice, the first let go: the second is told its socket closed, and tries again by its rule
cases.push(async () => {
  const P = await watched({ on: true });
  const s2 = P.W.watch(P.q, () => {}, { early: true });
  await wait(100);
  const subs0 = P.subs.length;
  P.stop();
  await wait(100);
  P.later(30000);
  for (let i = 0; i < 40 && P.subs.length === subs0; i++) await wait(100);
  ok(subs0 === 2 && P.subs.length === 3 && P.open.has(P.q), 'review 7: one quote watched twice, the first let go: the second opens its socket again', JSON.stringify({ subs0, subs: P.subs.length, open: P.open.has(P.q) }));
  s2();
});

// review note 7: the invoice's questions moved to another circuit (the hedge's `bindCircuit`): the socket on the old
// circuit is let go, and the next one opens on the new circuit
cases.push(async () => {
  let quiet = null;
  const P = await watched({ on: true, hold: (m, p) => quiet !== null && m.circuit === quiet && /\/v1\/mint\/quote\/bolt11\/./.test(p) });
  const first = P.subs[0] && P.subs[0].circuit;
  P.W._pollHedgeMs = 300;
  quiet = first;
  for (let i = 0; i < 60 && !P.unsubs.some((m) => m.quote === P.q); i++) await wait(100);
  const letGo = P.unsubs.filter((m) => m.quote === P.q).length;
  P.later(30000);
  for (let i = 0; i < 60 && P.subs.length < 2; i++) await wait(100);
  ok(letGo === 1 && P.subs.length === 2 && P.subs[1].circuit !== first,
    'note 7: questions moved to another circuit: the old circuit\u2019s socket is let go, and the next opens on the new one',
    JSON.stringify({ letGo, subs: P.subs.map((x) => x.circuit === first ? 'old' : 'new') }));
  P.stop();
});
// delta review low 1: a poll whose socket check throws in its first checks, while an open is still out, does not clear that
// open's mark, so no second subscribe starts beside the one still waiting
cases.push(async () => {
  const P = await watched({ on: true, sub: 'never' });
  const subs0 = P.subs.length;
  let armed = true;
  Object.defineProperty(P.W, 'MINT_PUSH', { configurable: true, get() { if (armed) { armed = false; throw new Error('a first check threw'); } return true; } });
  for (let i = 0; i < 30 && armed; i++) await wait(100);
  P.later(30000);
  await wait(3000);
  ok(!armed && subs0 === 1 && P.subs.length === 1, 'low 1: a throw in the socket\u2019s first checks while an open is out starts no second open beside it', JSON.stringify({ thrown: !armed, subs0, subs: P.subs.length }));
  P.stop();
});
// delta review low 2: the ask itself throwing at once, after the mark is set, is its refusal: the socket is let go and the
// mark cleared, so a later poll may try again by its rule
cases.push(async () => {
  const P = page({});
  P.W.MINT_PUSH = true;
  const mh = P.window.webkit.messageHandlers, handler = mh.foxy;
  let armed = false, threw = 0;
  Object.defineProperty(mh, 'foxy', { configurable: true, get() {
    if (armed) { const st = String(new Error().stack); if (/bridgeAsk/.test(st) && /pushStart/.test(st)) { armed = false; threw += 1; throw new Error('the bridge threw'); } }
    return handler;
  } });
  await P.W.seedReady(); await P.W.connect(MINT);
  const inv = await P.W.invoice(100, '');
  armed = true;
  const stop = P.W.watch(inv.hash, () => {}, { early: true });
  await wait(300);
  const unsubs0 = P.unsubs.filter((m) => m.quote === inv.hash).length;
  P.later(30000);
  for (let i = 0; i < 40 && !P.subs.length; i++) await wait(100);
  ok(threw === 1 && unsubs0 === 1 && P.subs.length === 1, 'low 2: a subscribe that throws at once is let go (an unsubscribe), and a later poll opens one', JSON.stringify({ threw, unsubs0, subs: P.subs.length }));
  stop();
});
/* ---- h: a held melt (build 30): the mint's socket for a payment it answered PENDING, a nudge only ----------------------
 * (`_meltPushWatch`, asked once a quote by `meltPushAt`, where the mint's info lists it, `meltPushes`; `_meltPushed`) 
 * A mint that lists `bolt11_melt_quote` (Forge, Minibits) is asked for a socket for a melt it answered PENDING, once, on the
 * melt's own circuit. What the socket says only starts the sweep, which asks the mint over HTTP: a PAID or UNPAID the mint
 * does not say settles nothing, nothing is ever paid again, and only the mint's own PAID drops the hold. */
const melting = (P) => JSON.parse(P.window.localStorage.getItem('foxy.cashu.melting') || '[]');
async function heldMelt(o) {
  const P = page(Object.assign({ info17: FORGE_17, mintOpts: { meltPending: true } }, o || {}));
  P.W.MINT_PUSH = o && o.off ? false : true;
  await P.W.seedReady(); await P.W.connect(MINT);
  const fund = await P.W.invoice(3000, '');
  P.mint().payQuote(fund.hash);
  await P.W.claim(fund.hash);
  // an invoice somebody else made: this mint's, with its record taken off this phone
  const theirs = await P.W.invoice(1000, '');
  const left = JSON.parse(P.window.localStorage.getItem('foxy.cashu.quotes') || '[]').filter((r) => r.quote !== theirs.hash);
  P.window.localStorage.setItem('foxy.cashu.quotes', JSON.stringify(left));
  P.settled = [];
  P.W.onMeltsSettled((s) => { P.settled.push(s); });
  P.paidNow = await P.W.pay(theirs.bolt11);
  await wait(60);
  P.mq = (melting(P)[0] || {}).quote;
  return P;
}
const meltSubs = (P) => P.subs.filter((x) => x.kind === 'melt');
cases.push(async () => {
  const P = await heldMelt();
  const subs = meltSubs(P);
  ok(P.paidNow && P.paidNow.pending && melting(P).length === 1, 'h: the payment is PENDING with its pieces held', JSON.stringify(P.paidNow));
  ok(subs.length === 1 && subs[0].quote === P.mq && subs[0].url === MINT && /^[0-9a-f]{32}$/.test(String(subs[0].circuit)),
     'h: a socket is asked for that melt quote, at its mint, on a circuit of its own', JSON.stringify(subs));
  // the socket says PAID while the mint still says PENDING (early, or forged): asked over HTTP, nothing settled
  const gets0 = P.meltGets.length, posts0 = P.meltPosts.length;
  ok(P.W._meltPushed(P.mq, 'PAID', MINT) === true, 'h: a PAID on the socket is taken as a reason to ask');
  for (let i = 0; i < 40 && P.meltGets.length < gets0 + 2; i++) await wait(50);
  await wait(200);
  ok(P.meltGets.length > gets0 && P.meltGets.slice(gets0).every((q) => q === P.mq), 'h: the PAID push asks the mint by GET', JSON.stringify(P.meltGets.slice(gets0)));
  ok(melting(P).length === 1 && P.settled.length === 0, 'h: the socket\'s PAID settles nothing while the mint says PENDING', JSON.stringify(melting(P).length));
  // UNPAID on the socket: the same, a question and nothing more
  const gets1 = P.meltGets.length;
  P.W._meltPushed(P.mq, 'UNPAID', MINT);
  for (let i = 0; i < 40 && P.meltGets.length === gets1; i++) await wait(50);
  await wait(200);
  ok(P.meltGets.length > gets1 && melting(P).length === 1, 'h: an UNPAID on the socket asks, and the young hold stays', JSON.stringify(melting(P).length));
  // the mint pays: its PAID on the socket asks, and the mint's own PAID settles it
  P.mint().settleMelt(P.mq, 'paid');
  const gets2 = P.meltGets.length;
  P.W._meltPushed(P.mq, 'PAID', MINT);
  for (let i = 0; i < 60 && melting(P).length; i++) await wait(50);
  ok(P.meltGets.length > gets2 && melting(P).length === 0, 'h: once the mint says PAID, the push\'s sweep settles it', JSON.stringify(melting(P)));
  // (told once what the settle wrote is on disk: the hook waits for the store, as every hook that says money moved does)
  for (let i = 0; i < 40 && !P.settled.length; i++) await wait(25);
  ok(P.settled.length === 1, 'h: the screen is told a melt settled', JSON.stringify(P.settled));
  ok(P.meltPosts.length === posts0 && posts0 === 1, 'h: one melt sent, never again on the socket\'s word', String(P.meltPosts.length));
  // after: the socket's words do nothing (nothing held)
  const gets3 = P.meltGets.length;
  ok(P.W._meltPushed(P.mq, 'PAID', MINT) === true, 'h: a late PAID is heard');
  await wait(300);
  ok(P.meltGets.length === gets3, 'h: ... and asks nothing once the hold is gone', String(P.meltGets.length - gets3));
});
cases.push(async () => {
  const P = await heldMelt();
  const gets0 = P.meltGets.length;
  ok(P.W._meltPushed(P.mq, 'PAID', 'https://other.test') === false, 'h: a push naming another mint is not this melt\'s');
  ok(P.W._meltPushed('someothermeltquote', 'PAID', MINT) === false, 'h: a push for a melt not followed does nothing');
  for (const junk of [{ x: 1 }, null, '', 'paid', 'ISSUED', 'P'.repeat(1 << 16), 42]) P.W._meltPushed(P.mq, junk, MINT);
  P.W._meltPushed(P.mq, 'PENDING', MINT);
  P.W._meltPushed(P.mq, 'CLOSED', MINT);
  await wait(300);
  ok(P.meltGets.length === gets0 && melting(P).length === 1, 'h: junk, PENDING and CLOSED ask nothing and settle nothing', String(P.meltGets.length - gets0));
  // the resume's sweep reads it PENDING again: no second socket (asked once a quote)
  await P.W.sweepMelts();
  ok(meltSubs(P).length === 1, 'h: a sweep that reads it PENDING again asks for no second socket', String(meltSubs(P).length));
  ok(P.W._meltPushWatch(P.mq, MINT, 'sat') === false && meltSubs(P).length === 1, 'h: nor does pay\'s own call again');
  ok(P.W._meltPushWatch('neverasked', 'https://other.test', 'sat') === false, 'h: a melt at a mint the phone is not connected to gets none');
});
cases.push(async () => {
  // a mint that lists NUT-17 for mint quotes only: no melt socket; instant pay off: none either
  const P = await heldMelt({ info17: { supported: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_mint_quote'] }] } });
  ok(melting(P).length === 1 && meltSubs(P).length === 0, 'h: a mint that does not list bolt11_melt_quote is asked for no melt socket', JSON.stringify(P.subs));
  const Q = await heldMelt({ off: true });
  ok(melting(Q).length === 1 && meltSubs(Q).length === 0, 'h: instant pay off: no melt socket', JSON.stringify(Q.subs));
});

(async () => {
  for (const c of cases) await c();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
