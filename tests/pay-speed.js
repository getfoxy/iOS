'use strict';
/* pay-speed.js — build 4's payment-speed items, each held to what it must not change.
 *
 *     node tests/pay-speed.js
 *
 * PERF-APP-12: a piece's DLEQ is worked out once (`dleqAudit` keeps its verdicts by everything a verdict is made of), and
 * a piece that differs in any of those, or whose fields only run into each other, is worked out again.
 * PERF-APP-06: a sweep that asked no mint anything is followed by no pause.
 * SPD-09: a history load reads the entries' tags once (`allTags`), not once a row (1.45 s at 500 rows).
 * Q4 and item 3: a card that signed to pay the receive screen directly holds that screen's invoice watch (`watchHold`), and the
 * invoice, kept, is asked once a launch until it expires (`quoteByCard`, `quoteSidelined`), not on every return.
 * Crossings: every one a person waits on warms the far mint (moveRun's warm), a payment brought home too (`carryGo`).
 * SPD-02: a write to a pile checks the DLEQ of the pieces new to it only, not the whole pile again after a launch.
 * More cases are added below as the items land. The wallet's functions are lifted from build/wallet with their world
 * stubbed, as lowsa-till.js does.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
// PAY_SPEED_AT=<commit>: the sources as they were at that commit, to see a case fail before its fix
const read = (rel) => (process.env.PAY_SPEED_AT
  ? require('child_process').execFileSync('git', ['show', process.env.PAY_SPEED_AT + ':' + rel], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 })
  : fs.readFileSync(path.join(ROOT, rel), 'utf8'));
function fnSrc(text, name) {
  const m = new RegExp('^([ \\t]*)function ' + name + '\\s*\\(', 'm').exec(text);
  if (!m) throw new Error('no function ' + name);
  const end = text.indexOf('\n' + m[1] + '}', m.index);
  if (end < 0) throw new Error('no end of ' + name);
  return text.slice(m.index, end + m[1].length + 2);
}
/* The functions `names` of `text`, the `var` lines `vars` before them, with `deps` in scope. */
function lift(text, names, deps, vars) {
  const d = deps || {};
  const pre = (vars || []).map((v) => {
    const m = new RegExp('^  var ' + v + ' = .*;$', 'm').exec(text);
    if (!m) throw new Error('no var ' + v);
    return m[0];
  }).join('\n');
  const body = pre + '\n' + names.map((n) => fnSrc(text, n)).join('\n') + '\nreturn {' + names.join(',') + '};';
  return new Function(...Object.keys(d), body)(...Object.values(d));
}
const wallet = (f) => read('build/wallet/' + f);
const cases = [];

/* ---- PERF-APP-12: one DLEQ verdict a piece ------------------------------------------------------------------------ */
{
  const calls = [];
  // a stand-in for cashu-ts's verdict: valid only for the one piece the "mint" signed, read field by field
  const SIGNED = { amount: 8, secret: 'a|b', C: '02' + 'c'.repeat(64), dleq: { e: 'e1', s: 's1', r: 'r1' } };
  const KEYS = { id: '00aa', keys: { 8: '02' + 'k'.repeat(64), 16: '02' + 'j'.repeat(64) } };
  const CashuTS = {
    hasValidDleq: (p, ks) => {
      calls.push(p.secret);
      return p.amount === SIGNED.amount && ks.keys[String(p.amount)] === KEYS.keys[8] && p.secret === SIGNED.secret
        && p.C === SIGNED.C && p.dleq.e === SIGNED.dleq.e && p.dleq.s === SIGNED.dleq.s && p.dleq.r === SIGNED.dleq.r;
    },
  };
  const nodeCrypto = require('crypto');
  const deps = { window: { CashuTS }, keysetFor: (w, id) => (id === KEYS.id ? KEYS : null), TextEncoder,
    sha256: (bytes) => Array.from(nodeCrypto.createHash('sha256').update(Buffer.from(bytes)).digest()),
    hexOf: (bytes) => Buffer.from(Array.from(bytes)).toString('hex') };
  const D = lift(wallet('02-dleq-lock-holds-imports.js'), ['dleqVerdictKey', 'dleqAudit', 'mintSigned'], deps,
    ['DLEQ_SEEN_MAX', 'dleqVerdicts']);
  const piece = (o) => Object.assign({ id: KEYS.id, amount: SIGNED.amount, secret: SIGNED.secret, C: SIGNED.C, dleq: Object.assign({}, SIGNED.dleq) }, o);
  const w = {};

  const a1 = D.dleqAudit(w, [piece()]);
  const s1 = D.mintSigned(w, [piece()]);
  ok(a1.valid === 1 && s1 === true && calls.length === 1, 'PERF-APP-12 the same piece audited, then asked mintSigned, is worked out once', JSON.stringify({ a1, s1, calls }));
  const before = calls.length;
  const a2 = D.dleqAudit(w, [piece()], []);
  ok(a2.valid === 1 && calls.length === before, 'PERF-APP-12 and a copy of it (a token decoded again) is not worked out again', String(calls.length - before));

  // every field a verdict reads makes another verdict: none answers from the signed piece's
  const changed = [
    ['amount', piece({ amount: 16 })],
    ['secret', piece({ secret: 'a|c' })],
    ['C', piece({ C: '03' + 'c'.repeat(64) })],
    ['e', piece({ dleq: Object.assign({}, SIGNED.dleq, { e: 'e2' }) })],
    ['s', piece({ dleq: Object.assign({}, SIGNED.dleq, { s: 's2' }) })],
    ['r', piece({ dleq: Object.assign({}, SIGNED.dleq, { r: 'r2' }) })],
    /* The fields run into each other: with the verdict's key joined by '|', the secret 'a' with C 'b|…' read as the
     * signed piece's 'a|b' and C, and a piece nobody signed was taken as signed. */
    ['the secret and C run together', piece({ secret: 'a', C: 'b|' + SIGNED.C })],
    ['C and e run together', piece({ C: SIGNED.C + '|e1', dleq: { e: '', s: 's1', r: 'r1' } })],
  ];
  for (const [what, p] of changed) {
    const n = calls.length;
    const r = D.dleqAudit(w, [p]);
    ok(r.invalid === 1 && r.valid === 0 && calls.length === n + 1, 'PERF-APP-12 a piece that differs in ' + what + ' is worked out on its own, and fails', JSON.stringify({ r, asked: calls.length - n }));
  }
  // a missing r, or keys not in hand, is never kept: asked every time, as before
  const noR = piece({ dleq: { e: 'e1', s: 's1' } });
  const n0 = calls.length;
  D.dleqAudit(w, [noR]); D.dleqAudit(w, [noR]);
  ok(calls.length === n0 + 2, 'PERF-APP-12 a DLEQ with no r is asked about each time, never kept', String(calls.length - n0));
  const unknown = D.dleqAudit(w, [piece({ id: '00bb' })]);
  ok(unknown.unknown === 1 && unknown.valid === 0, 'PERF-APP-12 a keyset with no keys in hand is unknown, as before', JSON.stringify(unknown));
  ok(D.mintSigned(w, [piece(), piece({ secret: 'x' })], D.dleqAudit(w, [piece(), piece({ secret: 'x' })])) === false,
    'PERF-APP-12 mintSigned given the audit says no when one piece fails');
  ok(D.mintSigned(w, [], { valid: 0 }) === false && D.mintSigned(null, [piece()], { valid: 1 }) === false,
    'PERF-APP-12 and no list, or no wallet, is never signed, whatever audit is passed');
  // review L3: the memo keeps a SHA-256 of a piece's fields, never the secret, whatever its length
  const longKey = D.dleqVerdictKey(piece({ secret: 'x'.repeat(100000) }), KEYS);
  ok(/^[0-9a-f]{64}$/.test(longKey) && longKey.indexOf('a|b') < 0, 'PERF-APP-12 a verdict is kept under a 64-hex hash, not the piece\'s secret', String(longKey).slice(0, 80));
  // the memory stays bounded
  for (let i = 0; i < 2100; i++) D.dleqAudit(w, [piece({ secret: 'x' + i })]);
  const m = calls.length;
  D.dleqAudit(w, [piece()]);
  ok(calls.length === m + 1, 'PERF-APP-12 past DLEQ_SEEN_MAX verdicts the oldest go (the signed piece is worked out again)', String(calls.length - m));
}

/* ---- PERF-APP-06: no pause after a sweep that asked nothing ------------------------------------------------------- */
{
  const text = wallet('03-seed-counters-logs.js');
  const world = { pauses: 0, asks: 0 };
  const S = new Function('world', 'var mintAsksLeft = 0;\n'
    + 'function sweepPause() { world.pauses++; return Promise.resolve(); }\n'
    + fnSrc(text, 'sweepStep') + '\nreturn { sweepStep: sweepStep, ask: function () { mintAsksLeft++; } };')(world);
  cases.push(async () => {
    world.pauses = 0;
    const v = await S.sweepStep(() => 'nothing to ask')();
    ok(v === 'nothing to ask' && world.pauses === 0, 'PERF-APP-06 a sweep that asked no mint anything is followed by no pause', JSON.stringify(world));
    await S.sweepStep(() => { S.ask(); return 1; })();
    ok(world.pauses === 1, 'PERF-APP-06 a sweep that asked a mint is followed by the pause, as before', JSON.stringify(world));
    await S.sweepStep(() => new Promise((r) => setTimeout(() => { S.ask(); r(); }, 5)))();
    ok(world.pauses === 2, 'PERF-APP-06 and one that asked late in its run, too', JSON.stringify(world));
    let threw = '';
    try { await S.sweepStep(() => { S.ask(); throw new Error('mint down'); })(); } catch (e) { threw = e.message; }
    ok(threw === 'mint down' && world.pauses === 2, 'PERF-APP-06 a sweep that fails ends the chain as before (no pause, the error passed on)', threw);
  });
  // the connect's and the return's chains go through it, and the pause is never taken bare between two sweeps
  const routing = wallet('11-routing.js'), capture = wallet('23-screen-capture.js');
  ok(/sweepStep\(function \(\) \{ return FoxyWallet\.sweepQuotes\(\{ awayLater: true \}\); \}\)\(\)/.test(routing)
    && /sweepStep\(function \(\) \{ return FoxyWallet\.sweepQuotes\(\{ awayLater: true \}\); \}\)\(\)/.test(capture),
    'PERF-APP-06 the connect and the return sweep through sweepStep');
  ok(!/\.then\(sweepPause\)/.test(routing) && !/\.then\(sweepPause\)/.test(capture), 'PERF-APP-06 and neither takes the pause unasked');
  const lock = wallet('22-screen-lock.js');
  ok(/var ask = function \(circuit\) \{ sentAt = Date\.now\(\); mintAsksLeft\+\+;/.test(lock), 'PERF-APP-06 every request to a mint is counted where it leaves (nativeRequest)');
}

/* ---- PERF-APP-06: the watch's first seconds, its hedge, and which mints push ------------------------------------------ */
{
  const text = wallet('03-seed-counters-logs.js');
  const W6 = lift(text, ['mintPushes'], {}, ['POLL_EARLY_MS', 'POLL_HEDGE_LEAST_MS']);
  const C6 = new Function(['POLL_EARLY_MS', 'POLL_HEDGE_LEAST_MS'].map((v) => new RegExp('^  var ' + v + ' = .*;$', 'm').exec(text)[0]).join('\n')
    + '\nreturn { POLL_EARLY_MS: POLL_EARLY_MS, POLL_HEDGE_LEAST_MS: POLL_HEDGE_LEAST_MS };')();
  ok(C6.POLL_EARLY_MS === 15000 && C6.POLL_HEDGE_LEAST_MS === 4500, 'PERF-APP-06 an invoice is asked about every second for 15 s, and asked again beside after 4.5 s at least', JSON.stringify(C6));
  const info = (n17) => ({ getMintInfo: () => ({ isSupported: (n) => (n === 17 ? n17 : { supported: false }) }) });
  ok(W6.mintPushes(info({ supported: true, params: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_mint_quote'] }] })) === true
    && W6.mintPushes(info({ supported: true, params: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_melt_quote'] }] })) === false
    && W6.mintPushes(info({ supported: false })) === false && W6.mintPushes(null) === false
    && W6.mintPushes({ getMintInfo: () => { throw new Error('no info'); } }) === false
    && W6.mintPushes(info({ supported: true, params: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_mint_quote'] }] }), 'usd') === false
    && W6.mintPushes(info({ supported: true, params: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_mint_quote'] }] }), 'sat') === true
    // Forge's /v1/info as published (2026-11-26): sat mint quotes pushed, usd not
    && W6.mintPushes(info({ supported: true, params: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_melt_quote', 'proof_state', 'bolt11_mint_quote'] },
      { method: 'bolt11', unit: 'usd', commands: ['bolt11_melt_quote', 'proof_state'] }] }), 'usd') === false
    && W6.mintPushes(info({ supported: true, params: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_melt_quote', 'proof_state', 'bolt11_mint_quote'] },
      { method: 'bolt11', unit: 'usd', commands: ['bolt11_melt_quote', 'proof_state'] }] }), 'sat') === true,
    'PERF-APP-06 mintPushes: only a mint listing bolt11_mint_quote under NUT-17, for the invoice\'s unit, is asked for a socket (Forge: sat only)');
  const recv = wallet('15-receiving.js');
  ok(/if \(o\.early && age < POLL_EARLY_MS\) return 1000;/.test(recv) && /askAgainWait\(askedMint\(\), POLL_HEDGE_LEAST_MS\)/.test(recv)
    && /if \(mintBusy\(askedMint\(\)\)\) return 5000;\n\s+if \(Date\.now\(\) < fastUntil\) return 1000;\n\s+var age/.test(recv),
    'PERF-APP-06 the early second is asked after the mint\'s "too many" pacing, never before it');
  const receive = read('build/app/12-receive.js'), split = read('build/app/17-split-bill-and-copy.js');
  ok((receive.match(/early: true,/g) || []).length === 2 && !/early:/.test(split),
    'review L1: only the receive screen\'s own invoices ask every second at first; a split bill\'s shares do not');
}

/* ---- PERF-APP-06: the phone's NUT-17 socket, on (instant pay); what it says is only a reason to ask ------------- */
{
  const { loadReal, fakeMint, nativePhone } = require('./harness');
  const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const MINT = 'https://m.test';
  function page(o) {
    const phone = nativePhone({ words: WORDS });
    let mint = null;
    const asked = [], quoteGets = [];
    const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
    const ctx = loadReal({
      bridge: (w, m) => {
        if (m.action === 'mintRequest') {
          if (/\/v1\/mint\/quote\/bolt11\/./.test(new URL(m.url).pathname)) quoteGets.push(m.url);
          return answer(w, m.id, mint.handle(m));
        }
        if (m.action === 'mintQuoteSubscribe' || m.action === 'mintQuoteUnsubscribe') { asked.push(m); return answer(w, m.id, 'ok'); }
        const got = phone.answer(w, m);
        if (!got) return answer(w, m.id, null, 'not in this test');
        return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
      },
      before: (w) => { phone.attach(w); mint = fakeMint(w, { quotesUnpaid: true, nut17: o.nut17 }); },
    });
    return Object.assign(ctx, { asked, quoteGets, mint: () => mint });
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  cases.push(async () => {
    const P = page({ nut17: true });
    const W = P.window.FoxyWallet;
    await W.seedReady(); await W.connect(MINT);
    ok(W.MINT_PUSH === true, 'instant pay: the phone\'s NUT-17 socket is on by default (build 4)');
    W.MINT_PUSH = false;
    const inv = await W.invoice(100, '');
    const stop = W.watch(inv.hash, () => {}, { pollMs: 60000 });
    await wait(50);
    ok(!P.asked.some((m) => m.action === 'mintQuoteSubscribe'), 'PERF-APP-06 and off, a watch at a mint that says NUT-17 never asks the phone for one',
      JSON.stringify(P.asked.map((m) => m.action)));
    stop();
  });
  cases.push(async () => {
    const P = page({ nut17: true });
    const W = P.window.FoxyWallet;
    W.MINT_PUSH = true;
    await W.seedReady(); await W.connect(MINT);
    const inv = await W.invoice(100, '');
    let paid = 0;
    const stop = W.watch(inv.hash, () => { paid += 1; }, { pollMs: 60000, early: true });
    await wait(50);
    const sub = P.asked.find((m) => m.action === 'mintQuoteSubscribe');
    ok(!!sub && sub.quote === inv.hash && sub.url === MINT && typeof sub.circuit === 'string' && sub.circuit.length > 0,
      'PERF-APP-06 switched on, the watch asks the phone for the quote\'s socket, to its mint, on the quote\'s own circuit', JSON.stringify(sub));
    // the socket says PAID, the mint (over HTTP) does not: asked, never claimed
    const gets = P.quoteGets.length;
    ok(W._quotePushed(inv.hash, 'PAID') === true, 'PERF-APP-06 a pushed state reaches the quote\'s watch');
    await wait(300);
    ok(P.quoteGets.length > gets && paid === 0, 'PERF-APP-06 a pushed PAID is a reason to ask the mint now, never taken as paid',
      JSON.stringify({ asked: P.quoteGets.length - gets, paid }));
    // now the mint has been paid, and says so
    P.mint().payQuote(inv.hash);
    W._quotePushed(inv.hash, 'PAID');
    await wait(1500);
    ok(paid === 1, 'PERF-APP-06 and once the mint says PAID itself, it is claimed', String(paid));
    ok(W._quotePushed('nosuchquote', 'PAID') === false, 'PERF-APP-06 a push for no quote watched does nothing');
    stop();
    await wait(50);
    ok(P.asked.some((m) => m.action === 'mintQuoteUnsubscribe' && m.quote === inv.hash), 'PERF-APP-06 and the socket is let go with the watch',
      JSON.stringify(P.asked.map((m) => m.action)));
  });
  cases.push(async () => {
    const P = page({ nut17: false });
    const W = P.window.FoxyWallet;
    W.MINT_PUSH = true;
    await W.seedReady(); await W.connect(MINT);
    const inv = await W.invoice(100, '');
    const stop = W.watch(inv.hash, () => {}, { pollMs: 60000, early: true });
    await wait(50);
    ok(!P.asked.some((m) => m.action === 'mintQuoteSubscribe'), 'PERF-APP-06 a mint that does not say NUT-17 for mint quotes is never asked for a socket');
    stop();
  });
  /* Q4 (the XS log, 2026-11-29): a card that has signed to pay the receive screen directly holds the screen's invoice watch:
   * no question to the mint while the card's swap is with it; the record stays; a kick or a let-go asks again at once. */
  cases.push(async () => {
    const P = page({ nut17: false });
    const W = P.window.FoxyWallet;
    W.MINT_PUSH = false;
    await W.seedReady(); await W.connect(MINT);
    const inv = await W.invoice(100, '');
    let paid = 0;
    const stop = W.watch(inv.hash, () => { paid += 1; }, { early: true });
    await wait(1200);
    const g0 = P.quoteGets.length;
    ok(g0 >= 1, 'Q4 the receive screen\'s watch asks every second at first', String(g0));
    ok(typeof W.watchHold === 'function' && W.watchHold(inv.hash, 30000) === true, 'Q4 a card that has signed holds the invoice\'s watch');
    await wait(2600);
    const g1 = P.quoteGets.length;
    ok(g1 - g0 <= 1, 'Q4 and while held the mint is asked nothing (at most the question already out)', String(g1 - g0));
    const kept = (JSON.parse(P.window.FoxyStore.getItem('foxy.cashu.quotes') || '[]') || []).some((q) => q && q.quote === inv.hash);
    ok(kept, 'Q4 the invoice\'s record stays for the sweep: the code was on screen and can still be paid');
    W.watchHold(inv.hash, 0);
    await wait(300);
    ok(P.quoteGets.length > g1, 'Q4 let go (the card\'s payment did not go), it is asked again at once', String(P.quoteGets.length - g1));
    W.watchHold(inv.hash, 30000);
    P.mint().payQuote(inv.hash);
    W.watchKick(inv.hash, 20000);
    await wait(1500);
    ok(paid === 1, 'Q4 and a kick (the socket\'s PAID, a payer\'s word) ends the hold: a payment to the code is still claimed', String(paid));
    stop();
  });
  /* Item 3 (the XS log, 2026-11-29): an invoice whose screen a card paid instead is kept, but asked once a launch, not on every
   * return; past its expiry it is asked once more and dropped unpaid; an invoice no card paid is swept as before. */
  cases.push(async () => {
    const P = page({ nut17: false });
    const W = P.window.FoxyWallet;
    W.MINT_PUSH = false;
    await W.seedReady(); await W.connect(MINT);
    const byCard = await W.invoice(100, '');
    const plain = await W.invoice(200, '');
    const quotes = () => JSON.parse(P.window.FoxyStore.getItem('foxy.cashu.quotes') || '[]') || [];
    ok(typeof W.quoteByCard === 'function' && W.quoteByCard(byCard.hash) === true, 'item 3 the invoice a card paid the screen of instead is marked');
    const asks = (h) => P.quoteGets.filter((u) => u.indexOf(h) >= 0).length;
    await W._sweepQuotesOnce();
    await W._sweepQuotesOnce();
    ok(asks(byCard.hash) === 0 && asks(plain.hash) === 2, 'item 3 the return sweeps leave it alone; an invoice no card paid is asked each sweep',
      JSON.stringify({ byCard: asks(byCard.hash), plain: asks(plain.hash) }));
    ok(quotes().some((q) => q.quote === byCard.hash && q.byCard > 0), 'item 3 and its record (and its key) stay');
    // past its expiry: asked once more, unpaid, and dropped
    const exp = Number((quotes().filter((q) => q.quote === byCard.hash)[0] || {}).expiry) || 0;
    const real = P.window.Date.now.bind(P.window.Date);
    P.window.Date.now = () => real() + Math.max(0, exp * 1000 - real()) + 400000;
    await W._sweepQuotesOnce();
    P.window.Date.now = real;
    ok(exp > 0 && asks(byCard.hash) === 1 && !quotes().some((q) => q.quote === byCard.hash), 'item 3 past its expiry it is asked once more and dropped unpaid',
      JSON.stringify({ exp, asked: asks(byCard.hash) }));
  });
  /* Before the switch (review of b4/pay, M3): only PAID or ISSUED proves the socket; its end (CLOSED, or any word but a
   * state) puts the poll back to its own pace at once; a push from another mint is not this watch's; the socket is let
   * go by mint and quote. The page's clock is moved by hand (`Date.now`), its timers are real. */
  function clocked(P) {
    const real = P.window.Date.now.bind(P.window.Date);
    let ahead = 0;
    P.window.Date.now = () => real() + ahead;
    return (ms) => { ahead += ms; };
  }
  cases.push(async () => {
    const P = page({ nut17: true });
    const W = P.window.FoxyWallet;
    W.MINT_PUSH = true;
    const later = clocked(P);
    await W.seedReady(); await W.connect(MINT);
    const inv = await W.invoice(100, '');
    // the receive screen's own invoice (`early`: only such a watch asks for a socket), past its first fifteen seconds
    const stop = W.watch(inv.hash, () => {}, { early: true });
    await wait(50);
    later(16000);
    const w = W._watches[inv.hash];
    ok(W._quotePushed(inv.hash, 'UNPAID', MINT) === true && w.works() === false && w.nextWait() === 2000,
      'M3 an UNPAID push does not prove the socket: the poll keeps its two seconds', JSON.stringify({ works: w.works(), next: w.nextWait() }));
    ok(W._quotePushed(inv.hash, 'PAID', 'https://other.test') === false && w.works() === false,
      'M3 a push that names another mint is not this watch\'s');
    ok(W._quotePushed(inv.hash, 'PAID', MINT) === true && w.works() === true, 'M3 a PAID push proves it');
    stop();
    await wait(50);
    const un = P.asked.find((m) => m.action === 'mintQuoteUnsubscribe');
    ok(!!un && un.quote === inv.hash && un.url === MINT, 'M3 the socket is let go by mint and quote', JSON.stringify(un));
  });
  cases.push(async () => {
    const P = page({ nut17: true });
    const W = P.window.FoxyWallet;
    W.MINT_PUSH = true;
    const later = clocked(P);
    await W.seedReady(); await W.connect(MINT);
    const inv = await W.invoice(100, '');
    const stop = W.watch(inv.hash, () => {}, { early: true });
    await wait(50);
    const w = W._watches[inv.hash];
    W._quotePushed(inv.hash, 'ISSUED', MINT);
    /* past the kick's twenty seconds: the socket has proved itself, and the watch still asks every two seconds (instant
     * pay: a socket never slows the poll; it was eight, then thirty, so a socket that then went quiet cost that much) */
    later(30000);
    await wait(1300);
    ok(w.works() === true && w.nextWait() === 2000, 'instant pay: an ISSUED push proves the socket, and the poll keeps its two seconds',
      JSON.stringify({ works: w.works(), next: w.nextWait() }));
    const gets = P.quoteGets.length;
    ok(W._quotePushed(inv.hash, 'CLOSED', MINT) === true && w.works() === false && w.nextWait() === 2000,
      'M3 the socket\'s end: two seconds still', JSON.stringify({ works: w.works(), next: w.nextWait() }));
    await wait(2600);
    ok(P.quoteGets.length > gets, 'M3 and polling goes on at its own pace',
      String(P.quoteGets.length - gets));
    stop();
  });
  cases.push(async () => {
    const P = page({ nut17: true });
    const W = P.window.FoxyWallet;
    W.MINT_PUSH = true;
    await W.seedReady(); await W.connect(MINT);
    const inv = await W.invoice(100, '');
    const stop = W.watch(inv.hash, () => {}, { early: true });
    await wait(50);
    const w = W._watches[inv.hash];
    W._quotePushed(inv.hash, 'PAID', MINT);
    W._quotePushed(inv.hash, 'gone?', MINT);
    ok(w.works() === false, 'M3 any word but a state is an end too');
    stop();
  });
}

/* ---- SPD-02: the first write after a launch checks only the pieces new to the pile -------------------------------- */
{
  const stored = {};
  const checked = [];
  const deps = {
    proofKey: (url, unit) => 'foxy.proofs:' + url + ':' + (unit || 'sat'),
    load: (k, d) => (k in stored ? stored[k].slice() : d),
    mustSave: (k, v) => { stored[k] = v.slice(); },
    checkIssued: (list) => { checked.push(list.map((p) => p.secret)); },
    unitGuard: () => {}, keptOutAt: () => null, unitOf: (u) => u || 'sat', satsOf: (n) => n, mintUrl: 'https://m.example',
  };
  const F = lift(wallet('01-storage-and-piles.js'), ['setProofs'], deps);
  const pile = [];
  for (let i = 0; i < 200; i++) pile.push({ id: '00aa', amount: 1, secret: 's' + i, C: '02' });
  stored['foxy.proofs:https://m.example:sat'] = pile;           // the pile as a launch finds it
  const kept = pile.slice(10);                                  // a payment: ten pieces go, two of change come
  F.setProofs(kept.concat([{ id: '00aa', amount: 1, secret: 'new1', C: '02' }, { id: '00aa', amount: 1, secret: 'new2', C: '02' }]), 'https://m.example');
  ok(checked.length === 1 && checked[0].length === 2 && checked[0].join() === 'new1,new2',
    'SPD-02 the first write after a launch checks the two new pieces, not the 192 the pile already held', JSON.stringify(checked.map((c) => c.length)));
  checked.length = 0;
  F.setProofs([{ id: '00aa', amount: 1, secret: 'x1', C: '02' }], 'https://other.example');
  ok(checked.length === 1 && checked[0].join() === 'x1', 'SPD-02 a piece going into an empty pile is still checked', JSON.stringify(checked));
}

/* ---- SPD-09: a history load reads the entries' tags from the store once, not once a row ---------------------------- */
cases.push(async () => {
  const src = read('build/app/16-history-lists.js');
  const method = (sig) => {
    const at = src.indexOf('\n  ' + sig);
    if (at < 0) throw new Error('missing ' + sig);
    let i = src.indexOf('{', at + 3 + sig.length - 1), depth = 0;
    for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
    return src.slice(at + 3, i + 1);
  };
  const hist = new Function('return {' + method('loadHistory() {') + '}')();
  const day = Math.floor(Date.now() / 1000);
  const tags = {};
  const rows = [];
  for (let i = 0; i < 300; i++) { rows.push({ hash: 'h' + i, dir: 'out', sats: 10, feeSats: 0, at: day, settled: true, mint: 'https://m.test' }); tags['h' + i] = { to: 'p' + i + '@example.com' }; }
  const reads = { one: 0, all: 0 };
  const saveWin = global.window, saveDoc = global.document;
  global.window = { FoxyWallet: {
    connected: true, mintUrl: 'https://m.test',
    transactions: () => Promise.resolve(rows.slice()),
    tagsFor: (h) => { reads.one++; return tags[h] || {}; },
    allTags: () => { reads.all++; return Object.assign({}, tags); },
    remember() {}, book: () => [],
  } };
  global.document = { hidden: false };
  Object.assign(hist, {
    state: { history: [] }, setState(x) { Object.assign(this.state, typeof x === 'function' ? x(this.state) : x); },
    txWhen: (t) => new Date(t.at * 1000), txLabel: () => '10:00', txStamp: () => 'Today, 10:00', txCardName: () => '', txWho: () => 'Sent',
    spSyncPaid() {}, refreshBalance() {}, hideStage() {}, txIsNew: () => false, splitCardEntries: () => [],
  });
  const app = new Proxy(hist, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' && /^[a-z]/.test(k) ? (() => []) : undefined)) });
  let threw = null;
  try { app.loadHistory.call(app); } catch (e) { threw = e; }
  await new Promise((r) => setTimeout(r, 20));
  const items = ((hist.state.history || [])[0] || { items: [] }).items;
  ok(!threw && items.length === 300 && items[0].name === 'p0@example.com' && items[299].name === 'p299@example.com',
    'SPD-09 a history of 300 rows still names each row from its tags', threw ? String(threw && threw.stack) : items.length + ' ' + (items[0] || {}).name);
  ok(reads.one === 0 && reads.all === 1, 'SPD-09 and reads the tags from the store once for the whole load, not once a row', JSON.stringify(reads));
  global.window = saveWin; global.document = saveDoc;
});

/* ---- Q4 on the card's side: a card that signed to pay the receive screen directly holds its invoice; a failure lets it go ------ */
{
  const src = read('build/app/26f-flashcard.js');
  const method = (sig) => {
    const at = src.indexOf('\n  ' + sig);
    if (at < 0) return null;
    let i = src.indexOf('{', at + 3 + sig.length - 1), depth = 0;
    for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
    return src.slice(at + 3, i + 1);
  };
  const hold = method('fcHoldInvoice() {'), let_ = method('fcLetInvoice() {');
  if (!hold || !let_) ok(false, 'Q4 the card flow holds and lets go of the receive screen\'s invoice watch', 'no fcHoldInvoice / fcLetInvoice');
  else {
    const holds = [];
    const W = { watchHold: (h, ms) => { holds.push([h, ms]); return true; } };
    const a = new Function('return {' + hold + ',\n' + let_ + '}')();
    Object.assign(a, { fcW: () => W, _watching: true, state: { screen: 'confirm', invoiceHash: 'q1' } });
    a.fcHoldInvoice();
    a.fcLetInvoice();
    ok(JSON.stringify(holds) === JSON.stringify([['q1', 60000], ['q1', 0]]), 'Q4 the card flow holds the receive screen\'s invoice watch for a minute at most, and lets it go', JSON.stringify(holds));
    const b = new Function('return {' + hold + '}')();
    Object.assign(b, { fcW: () => W, _watching: false, state: { screen: 'confirm', invoiceHash: 'q2' } });
    b.fcHoldInvoice();
    ok(holds.length === 2, 'Q4 and holds nothing where no invoice is watched');
  }
  const failed = method('fcFailed(e, o) {') || '', moved = method('fcMoved(o) {') || '';
  ok(/this\.fcHoldInvoice\(\)/.test(src) && /step === 'checking' \|\| step === 'mint'\) && !send && !share && !opt\.usd && !opt\.btc && !opt\.xm && !offline\) this\.fcHoldInvoice\(\)/.test(src),
    'Q4 held once the card has signed, only for a payment straight to this screen (not into the invoice itself, a send, a share, offline)');
  ok(/this\.fcLetInvoice\(\)/.test(failed.split('\n').slice(0, 6).join('\n')), 'Q4 a failed card payment lets the invoice be asked again, first thing');
  ok(/W\.quoteByCard\(this\._fcHeldWatch\)/.test(moved), 'Q4 a card payment that landed marks the invoice for the once-a-launch sweep (item 3)');
}

/* ---- every crossing a person waits on warms the far mint while the melt runs (2026-11-28: 3.3 s warmed, 12.9 and 18.6 s not) ---- */
{
  const runs = [
    ['build/app/26d-tap.js', 'a tap\'s crossing'],
    ['build/app/26a-transfer.js', 'TRANSFER'],
    ['build/app/26n-card-withdraw-to.js', 'a card\'s WITHDRAW TO'],
    ['build/app/07-history-tokens-mints.js', 'a token or change moved off a mint'],
    ['build/wallet/04-lost-answers.js', 'a payment brought home'],
  ];
  for (const [file, what] of runs) {
    const text = read(file);
    const calls = text.split(/moveRun\(/).slice(1).filter((c) => !/^\s*plan, onStage, opts/.test(c)).map((c) => c.split('\n')[0]);
    const cold = calls.filter((c) => !/warm: true/.test(c));
    ok(calls.length > 0 && cold.length === 0, 'crossings: ' + what + ' warms the far mint while the melt runs (moveRun\'s warm)', JSON.stringify(cold));
  }
}

(async () => {
  for (const c of cases) await c();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
