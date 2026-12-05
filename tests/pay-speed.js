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
 * invoice, kept, is asked at the next sweep and then once in ten minutes until it expires (`quoteByCard`, `quoteSidelined`), not on
 * every return; a payment to it after the card paid is claimed in this launch (review L5).
 * Crossings: every one a person waits on warms the far mint (moveRun's warm), a payment brought home too (`carryGo`).
 * SPD-02: a write to a pile checks the DLEQ of the pieces not marked as checked, not the whole pile again after a launch; and
 * (review M1) every stored piece is checked once: the unmarked at the next write, and every pile once a launch (`dleqSweep`).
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
  /* Item 3 (the XS log, 2026-11-29): an invoice whose screen a card paid instead is kept, but not asked on every return: at the
   * first sweep after the card paid, and then once in QUOTE_SIDELINED_AGAIN_MS; past its expiry it is asked once more and dropped
   * unpaid; an invoice no card paid is swept as before. Review of b30/speed5, L5: a payment made to its code after the card paid is
   * claimed in this launch, at the first return sweep after it (it was asked again only at the next launch). */
  cases.push(async () => {
    const P = page({ nut17: false });
    const W = P.window.FoxyWallet;
    W.MINT_PUSH = false;
    await W.seedReady(); await W.connect(MINT);
    const byCard = await W.invoice(100, '');
    const plain = await W.invoice(200, '');
    const late = await W.invoice(300, '');
    const quotes = () => JSON.parse(P.window.FoxyStore.getItem('foxy.cashu.quotes') || '[]') || [];
    ok(typeof W.quoteByCard === 'function' && W.quoteByCard(byCard.hash) === true, 'item 3 the invoice a card paid the screen of instead is marked');
    const asks = (h) => P.quoteGets.filter((u) => u.indexOf(h) >= 0).length;
    await W._sweepQuotesOnce();
    await W._sweepQuotesOnce();
    await W._sweepQuotesOnce();
    ok(asks(byCard.hash) === 1 && asks(plain.hash) === 3, 'item 3 the return sweeps ask it once, not on every return; an invoice no card paid is asked each sweep',
      JSON.stringify({ byCard: asks(byCard.hash), plain: asks(plain.hash) }));
    ok(quotes().some((q) => q.quote === byCard.hash && q.byCard > 0), 'item 3 and its record (and its key) stay');
    // L5: paid after the card paid, and claimed at the very next sweep
    ok(W.quoteByCard(late.hash) === true, 'L5 a second invoice a card paid the screen of');
    P.mint().payQuote(late.hash);
    const claimed = await W._sweepQuotesOnce();
    ok(asks(late.hash) >= 1 && (claimed || []).some((c) => c && c.quote === late.hash) && !quotes().some((q) => q.quote === late.hash && !q.paid && q.state !== 'ISSUED' && !q.claimed),
      'L5 a payment to its code made after the card paid is claimed at the next return sweep, in this launch', JSON.stringify({ asked: asks(late.hash), claimed }));
    // L5: paid after its first ask: asked again, and claimed, once QUOTE_SIDELINED_AGAIN_MS has gone
    P.mint().payQuote(byCard.hash);
    const real = P.window.Date.now.bind(P.window.Date);
    P.window.Date.now = () => real() + 9 * 60 * 1000;
    await W._sweepQuotesOnce();
    const within = asks(byCard.hash);
    P.window.Date.now = () => real() + 11 * 60 * 1000;
    const claimed2 = await W._sweepQuotesOnce();
    P.window.Date.now = real;
    ok(within === 1 && asks(byCard.hash) >= 2 && (claimed2 || []).some((c) => c && c.quote === byCard.hash),
      'L5 one paid after it was heard unpaid is asked again ten minutes on, not sooner, and claimed in this launch', JSON.stringify({ within, asked: asks(byCard.hash), claimed2 }));
    // past its expiry: asked once more, unpaid, and dropped
    const third = await W.invoice(400, '');
    W.quoteByCard(third.hash);
    await W._sweepQuotesOnce();
    const exp = Number((quotes().filter((q) => q.quote === third.hash)[0] || {}).expiry) || 0;
    P.window.Date.now = () => real() + Math.max(0, exp * 1000 - real()) + 400000;
    await W._sweepQuotesOnce();
    P.window.Date.now = real;
    ok(exp > 0 && asks(third.hash) === 2 && !quotes().some((q) => q.quote === third.hash), 'item 3 past its expiry it is asked once more and dropped unpaid',
      JSON.stringify({ exp, asked: asks(third.hash) }));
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

/* ---- SPD-02 and its review (M1): a write checks the pieces not marked as checked; every stored piece is checked once --------
 * The marks are kept beside each pile across launches (`dleqMarks`), so the first write after a launch checks the pieces new to
 * the pile and not the whole pile again; a piece that was never checked (its keys not loaded when it was stored, the old single
 * pile moved by `migrateProofs`, a restore at a mint the phone was not on) is checked at the next write, or by the once-a-launch
 * check of every pile (`dleqSweep`), and one whose DLEQ failed is never marked, so each launch reports it again.
 * A launch is a new lift of the functions (nothing in memory) on the same store. */
cases.push(async () => {
  const MINT = 'https://m.example', OTHER = 'https://other.example';
  const store = {};
  // a store that refuses a write past `wall` bytes (key and value), as WebKit's does, and counts itself (`FoxyStore.bytes`)
  const room = { wall: Infinity, cap: Infinity, swap: 0 };
  const bytesOf = () => Object.keys(store).reduce((n, k) => n + k.length + store[k].length, 0);
  const FoxyStore = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      const was = k in store ? k.length + store[k].length : 0;
      if (bytesOf() - was + k.length + String(v).length > room.wall) throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
      store[k] = String(v);
    },
    removeItem: (k) => { delete store[k]; },
    key: (i) => Object.keys(store)[i] || null,
    get length() { return Object.keys(store).length; },
    bytes: bytesOf,
  };
  const load = (k, d) => { const r = FoxyStore.getItem(k); try { return r ? JSON.parse(r) : d; } catch (e) { return d; } };
  const save = (k, v) => { try { FoxyStore.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const listOf = (url) => { const t = load('foxy.cashu.dleqok.' + url, null); return typeof t === 'string' ? t : null; };
  const K = { proofs: 'foxy.cashu.proofs' };
  const pileOf = (url, unit) => K.proofs + '.' + url + (unit && unit !== 'sat' ? '@' + unit : '');
  const KS = { id: '00aa', keys: { 1: '02' + 'k'.repeat(64) } };
  const nodeCrypto = require('crypto');
  const C = (s) => '02' + nodeCrypto.createHash('sha256').update(s).digest('hex');
  const piece = (secret, o) => Object.assign({ id: KS.id, amount: 1, secret, C: C(secret), dleq: { e: 'e', s: 's', r: 'r' } }, o);
  let asked = [], reported = [], keysLoaded = true, busy = false;
  const kept = {};                                               // the keys kept for mints the phone is not on (`tillKeysAt`)
  function launch() {
    const CashuTS = { hasValidDleq: (p) => { asked.push(p.secret); return !/^bad/.test(p.secret); } };
    const deps = {
      window: { CashuTS }, TextEncoder, console: { log() {}, warn() {}, error() {} },
      sha256: (bytes) => Array.from(nodeCrypto.createHash('sha256').update(Buffer.from(bytes)).digest()),
      hexOf: (bytes) => Buffer.from(Array.from(bytes)).toString('hex'),
      keysetFor: (w, id) => ((w && w.keys && (w.mint !== MINT || keysLoaded) && id === KS.id) ? KS : null),
      wallet: { keys: true, mint: MINT }, mintUrl: MINT, mintOf: (w) => w && w.mint, hostOf: (u) => String(u || ''),
      reportInvalidDleq: (host, n, where) => { reported.push(host + ':' + n + ':' + where); },
      load, save, FoxyStore, K, storageNewer: false, btoa,
      storeBytes: () => FoxyStore.bytes(), reserveBytes: () => 0, storeCap: () => room.cap, webkitBytes: (t) => String(t).length,
      fromReserve: () => false, reserveNow: () => 0, trimStore: () => 0, RESERVE_KEY: 'foxy.store.reserve', STORAGE_NEWER: 'newer',
      storeFullUnsent: () => 'full', storeFullWay: () => '', proofKey: (url, unit) => pileOf(url || MINT, unit),
      piles: () => Object.keys(store).filter((k) => k.indexOf(K.proofs + '.') === 0).map((k) => {
        const rest = k.slice(K.proofs.length + 1); const m = /^(.*)@([a-z]+)$/.exec(rest);
        return { key: k, mint: m ? m[1] : rest, unit: m ? m[2] : 'sat' };
      }),
      tillKeysAt: (mint) => (mint === MINT ? { keys: true, mint: MINT } : (kept[mint] ? { keys: true, mint } : null)),
      proofDepth: 0, cardIsFree: () => !busy, bridged: () => false, FoxyWallet: { _dleqSweepDelay: 0 },
    };
    // (mustSave is the wallet's own, lifted below; the functions here that call it are given it through `late`)
    const late = {};
    deps.mustSave = (k, v, a, b) => late.mustSave(k, v, a, b);
    deps.STORE_ROOM = { get swap() { return room.swap; } };
    const D = lift(wallet('02-dleq-lock-holds-imports.js'), ['dleqVerdictKey', 'dleqAudit', 'checkIssued', 'dleqSeenNow', 'dleqSeenKey', 'dleqOkKey',
      'dleqMarkOf', 'dleqMarks', 'dleqMarked', 'dleqListRoom', 'dleqListsDrop', 'dleqMarksKeep', 'migrateProofs', 'dleqSweepSoon',
      'dleqIdle', 'dleqSweep'], deps,
    ['dleqSeen', 'dleqQuiet', 'DLEQ_SEEN_MAX', 'dleqVerdicts', 'DLEQ_OK', 'DLEQ_MARK_LEN', 'DLEQ_MARK_MEMO_MAX', 'DLEQ_MARK_MEMO_TEXT', 'dleqMarkMemo',
      'DLEQ_SWEEP_MS', 'DLEQ_SWEEP_STEP', 'dleqSwept']);
    const F = lift(wallet('01-storage-and-piles.js'), ['mustSave', 'saveMoney', 'setProofs'], Object.assign({}, deps, D, {
      unitGuard: () => {}, keptOutAt: () => null, unitOf: (u) => u || 'sat', satsOf: (n) => n,
      // (08d-till.js: pieces locked to a cashier's sale key are filed for the keeper first; these plain pieces pass through)
      tillDivertLocked: (list) => list,
    }));
    late.mustSave = F.mustSave;
    return Object.assign({}, D, F);
  }
  const fresh = () => { asked = []; reported = []; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // a pile of 200 that a launch finds with its marks: a payment's write checks the two new pieces only
  {
    const L1 = launch();
    const pile = [];
    for (let i = 0; i < 200; i++) pile.push(piece('s' + i));
    L1.setProofs(pile, MINT);
    ok(asked.length === 200, 'SPD-02 a pile written the first time has every piece checked', String(asked.length));
    fresh();
    const L2 = launch();
    L2.setProofs(pile.slice(10).concat([piece('new1'), piece('new2')]), MINT);
    ok(asked.join() === 'new1,new2', 'SPD-02 the first write after a launch checks the two new pieces, not the 190 the pile already held and had checked',
      String(asked.length));
    fresh();
    L2.setProofs([piece('x1')], OTHER);
    ok(asked.join() === 'x1', 'SPD-02 a piece going into an empty pile is still checked', asked.join());
    const list = listOf(MINT) || '';
    const markOf = (sec) => nodeCrypto.createHash('sha256').update(JSON.stringify([KS.id, '1', sec, C(sec)])).digest().subarray(0, 10).toString('base64').replace(/=+$/, '');
    ok(list.length === 192 * 14 && list.indexOf(markOf('new1')) >= 0 && list.indexOf(markOf('s0')) < 0,
      'SPD-02 the list is the pieces in the pile now (the spent ones left out), 14 characters each: ten bytes of the SHA-256 of keyset, amount, secret and C',
      String(list.length / 14));
    ok(!/new1|s1\b/.test(store['foxy.cashu.dleqok.' + MINT]) && store['foxy.cashu.dleqok.' + MINT].indexOf(C('new1').slice(2, 12)) < 0,
      'compact: no secret and no C in it');
    // the same secret with another C is checked again
    fresh();
    const L3 = launch();
    L3.setProofs(pile.slice(10, 199).concat([piece('new1'), piece('new2'), piece('s199', { C: C('another') })]), MINT);
    ok(asked.join() === 's199', 'M1 a piece whose C is not the one marked is checked again', asked.join());
    L3.setProofs([], MINT);
    ok(load('foxy.cashu.dleqok.' + MINT, null) === null, 'M1 a pile emptied takes its marks away');
    L3.setProofs([], OTHER);
  }

  // M1: a piece stored while its keyset's keys were not loaded is checked at the first write after they are
  {
    fresh();
    keysLoaded = false;
    const L1 = launch();
    L1.setProofs([piece('u1'), piece('badu2')], MINT);
    ok(asked.length === 0, 'M1 a piece whose keys are not loaded is not worked out as it is stored (unknown)', asked.join());
    keysLoaded = true;
    const L2 = launch();
    L2.setProofs([piece('u1'), piece('badu2'), piece('n1')], MINT);
    ok(asked.slice().sort().join() === 'badu2,n1,u1' && reported.length === 1 && /:1:store$/.test(reported[0]),
      'M1 the next write with the keys loaded checks it, and reports the one that fails', JSON.stringify({ asked, reported }));
    fresh();
    const L3 = launch();
    L3.setProofs([piece('u1'), piece('badu2'), piece('n1'), piece('n2')], MINT);
    ok(asked.slice().sort().join() === 'badu2,n2' && reported.length === 1,
      'M1 a piece whose DLEQ failed is never marked: each launch reports it again, as before', JSON.stringify({ asked, reported }));
    L3.setProofs([], MINT);
  }

  // M1: the old single pile, moved under the mint by migrateProofs, is checked at the next write
  {
    fresh();
    save(K.proofs, [piece('m1'), piece('m2'), piece('badm3')]);
    const L1 = launch();
    L1.migrateProofs();
    ok(asked.length === 0 && load(pileOf(MINT), []).length === 3, 'M1 migrateProofs moves the old pile and checks nothing', asked.join());
    L1.setProofs(load(pileOf(MINT), []).concat([piece('m4')]), MINT);
    ok(asked.slice().sort().join() === 'badm3,m1,m2,m4' && reported.length === 1,
      'M1 the pieces it moved are checked at the next write, and the one that fails is reported', JSON.stringify({ asked, reported }));
    L1.setProofs([], MINT);
  }

  // M1: what a restore found at a mint the phone is not on (written by the restore, unchecked) is checked once a launch, off the payment path
  {
    fresh();
    kept[OTHER] = true;
    save(pileOf(OTHER), Array.from({ length: 20 }, (_, i) => piece('r' + i)).concat([piece('badr')]));
    save(pileOf(MINT), [piece('h1')]);
    const L1 = launch();
    busy = true;                                                  // a card is held: the check waits for it
    const going = L1.dleqSweepSoon();
    ok(L1.dleqSweepSoon() === going, 'M1 the check of every pile is made once a launch');
    await wait(150);
    ok(asked.length === 0, 'M1 and not while a card is held', asked.join());
    busy = false;
    const n = await going;
    ok(n === 22 && asked.length === 22 && reported.length === 1 && /^https:\/\/other\.example:1:stored$/.test(reported[0]),
      'M1 once free, it checks every unmarked piece of every pile, the restore\'s at a mint the phone is not on by the keys kept for it, and reports the one that fails',
      JSON.stringify({ n, asked: asked.length, reported }));
    ok((listOf(OTHER) || '').length === 20 * 14, 'M1 and marks what held', String((listOf(OTHER) || '').length / 14));
    fresh();
    const L2 = launch();
    const n2 = await L2.dleqSweep();
    L2.setProofs(load(pileOf(OTHER), []).concat([piece('r99')]), OTHER);
    ok(n2 === 1 && asked.join() === 'badr,r99', 'M1 at the next launch only the piece that failed is checked again, and a write checks only what is new',
      JSON.stringify({ n2, asked }));
    // keys not kept for a mint: its pile is left for a later launch, nothing is marked
    fresh();
    delete kept[OTHER];
    save(pileOf(OTHER), [piece('z1')]);
    const L3 = launch();
    const n3 = await L3.dleqSweep();
    const zMark = nodeCrypto.createHash('sha256').update(JSON.stringify([KS.id, '1', 'z1', C('z1')])).digest().subarray(0, 10).toString('base64').replace(/=+$/, '');
    ok(n3 === 0 && asked.length === 0 && (listOf(OTHER) || '').indexOf(zMark) < 0, 'M1 a pile whose mint\'s keys are not here is left as it is, nothing marked', JSON.stringify({ n3, asked }));
    L3.setProofs([], OTHER);
  }

  /* The lists never take room money needs: written only where a swap's room is left after them, the first thing let go when a
   * write money depends on is refused, and a list let go only means its pieces are checked again. */
  {
    fresh();
    const pile = Array.from({ length: 60 }, (_, i) => piece('f' + i));
    const L1 = launch();
    L1.setProofs(pile, MINT);
    ok((listOf(MINT) || '').length === 60 * 14, 'store: the list is kept in normal use', String((listOf(MINT) || '').length));
    // the store filled to just short of its wall, the list holding the last of the room: the next pile write needs that room
    const filler = 'x'.repeat(Math.max(0, 20000 - bytesOf()));
    store['foxy.filler'] = filler;
    room.wall = bytesOf() + 40;
    fresh();
    const L2 = launch();
    const bigger = pile.concat([piece('g1'), piece('g2')]);
    let threw = null;
    try { L2.setProofs(bigger, MINT); } catch (e) { threw = e; }
    ok(!threw && load(pileOf(MINT), []).length === 62, 'store full: the money write succeeds, made room for by letting the lists go',
      threw ? threw.message : String(load(pileOf(MINT), []).length));
    ok(listOf(MINT) === null, 'store full: and no list is written back into the room it freed', String((listOf(MINT) || '').length));
    // a dropped list only means a check again: the next launch's write checks every piece once more, and marks them where there is room
    room.wall = Infinity;
    delete store['foxy.filler'];
    fresh();
    const L3 = launch();
    L3.setProofs(bigger.concat([piece('g3')]), MINT);
    ok(asked.length === 63 && (listOf(MINT) || '').length === 63 * 14, 'store: a list let go just has its pieces checked again, and kept again', String(asked.length));
    // a store short of a swap's room after it: the list is not written (taken away), and the pile is
    fresh();
    room.cap = bytesOf() + 100;
    room.swap = 50;
    const L4 = launch();
    L4.setProofs(bigger.concat([piece('g3'), piece('g4')]), MINT);
    ok(load(pileOf(MINT), []).length === 64 && listOf(MINT) === null, 'store: a list is never written into the room a swap needs; the pile is',
      JSON.stringify({ pile: load(pileOf(MINT), []).length, list: (listOf(MINT) || '').length }));
    room.cap = Infinity; room.swap = 0;
    // a tight trim (a store short of room: `roomFor`, a launch, `mustSave`) lets the lists go first; an ordinary one keeps them
    L4.setProofs(bigger, MINT);
    const T = lift(wallet('01-storage-and-piles.js'), ['trimStore'], { storeBytes: () => FoxyStore.bytes(), trimPlan: () => ({}), save,
      dleqListsDrop: L4.dleqListsDrop, console: { warn() {} } });
    T.trimStore(false);
    const keptLoose = listOf(MINT) !== null;
    const freed = T.trimStore(true);
    ok(keptLoose && listOf(MINT) === null && freed > 0 && load(pileOf(MINT), []).length === 62,
      'store: a tight trim lets the lists go first (an ordinary one keeps them), and the pile stays', JSON.stringify({ keptLoose, freed }));
    L4.setProofs([], MINT);
  }

  /* Review 2 of b30/speed5-fix (its attacks, b30/rv2-speed5-fix/attack.js). F1: a pass of the sweep always ends, each piece tried at
   * most once (a piece with an empty secret; two pieces of one secret, both failing). F2: a piece re-filed with another amount is
   * checked again. F4: a money write that is never to throw lets the lists go before the reserve too. F5: a store brought in does not
   * bring its lists. */
  {
    const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('still running'), ms))]);
    fresh();
    save(pileOf(MINT), [piece('ok1'), Object.assign(piece('x'), { secret: '' })]);
    const La = launch();
    const ra = await within(La.dleqSweep(), 1500);
    ok(ra === 1 && asked.join() === 'ok1', 'F1 a piece with an empty secret does not keep the sweep going: the pass ends', JSON.stringify({ ra, asked: asked.length }));
    fresh();
    save(pileOf(MINT), [piece('bad1'), piece('bad1', { C: C('other') })]);
    const Lb = launch();
    const rb = await within(Lb.dleqSweep(), 1500);
    ok(rb === 2 && asked.length === 2 && reported.length === 1, 'F1 two failing pieces of one secret are each tried once, reported once, and the pass ends',
      JSON.stringify({ rb, asked: asked.length, reported: reported.length }));
    fresh();
    save(pileOf(MINT), [piece('d1'), piece('d1', { C: C('other2') })]);
    room.cap = bytesOf() + 10; room.swap = 0;                       // no room for a list: nothing can be marked
    const Lc = launch();
    const rc = await within(Lc.dleqSweep(), 1500);
    room.cap = Infinity;
    ok(rc === 2 && asked.length === 2, 'F1 and a pass whose list cannot be written ends too, each piece tried once', JSON.stringify({ rc, asked: asked.length }));
    Lc.setProofs([], MINT);
    // F2
    fresh();
    const Ld = launch();
    Ld.setProofs([piece('m1')], MINT);
    asked = []; reported = [];
    const Le = launch();
    Le.setProofs([piece('m1', { amount: 64 })], MINT);
    ok(asked.join() === 'm1', 'F2 a piece re-filed with the same secret and C and another amount is checked again', asked.join());
    Le.setProofs([], MINT);
    // F4
    fresh();
    const Lf = launch();
    Lf.setProofs([piece('q1'), piece('q2')], MINT);
    room.wall = bytesOf() + 10;
    const wrote = Lf.saveMoney('foxy.test.money', 'y'.repeat(40));
    room.wall = Infinity;
    ok(wrote === true && listOf(MINT) === null && load('foxy.test.money', '') === 'y'.repeat(40),
      'F4 a money write refused lets the lists go first (before the reserve), and lands', JSON.stringify({ wrote, list: !!listOf(MINT) }));
    delete store['foxy.test.money'];
    Lf.setProofs([], MINT);
    // F5
    const B = lift(wallet('09-bring-in.js'), ['bringSkipped'], { BRING_SKIP: {} });
    ok(B.bringSkipped('foxy.cashu.dleqok.https://m.example') && B.bringSkipped('foxy.cashu.dleqok') && !B.bringSkipped('foxy.cashu.proofs.https://m.example'),
      'F5 a store brought in does not bring its lists of pieces already checked (its piles it does)');
  }
});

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
  // (first thing: before the tap's screen is let go and anything is said; the beta report's two ends may come before it, Build 32)
  const letAt = failed.indexOf('this.fcLetInvoice()'), hideAt = failed.indexOf("this.hideStage('card')");
  ok(letAt > 0 && hideAt > letAt && !/this\.(toast|say|show|fcStage|setState)\(/.test(failed.slice(0, letAt)), 'Q4 a failed card payment lets the invoice be asked again, first thing');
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
