/* request-locks.js — a payment request's lock is made whole, or the request is refused whole.
 *
 * Red team FSV-H1 (2026-11-22): `decodeRequest` read a request's NUT-10 lock in part. A request
 * asking for an HTLC lock, or naming an x-only key, was paid with no lock at all; a 2-of-2
 * SIG_ALL request was paid locked to its first key, its other key, its count and its flag dropped.
 *
 * Now: the lock Foxy can make (one compressed key on the curve, with or without a date and one
 * refund key after it, with or without the one-signature flag) is made exactly as asked, and any
 * other lock is refused before a proof is touched, with the same words wherever it is met.
 *
 * Real cashu-ts and the harness's mint; the post delivery is answered here, so the proofs that
 * went to the payee are read back and their secrets checked.
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const MINT = 'https://m.test';
const SITE = 'https://payee.example/pay';
let failed = 0;
const ok = (good, what, more) => {
  console.log((good ? 'ok   ' : 'FAIL ') + what + (good || more == null ? '' : ' :: ' + more));
  if (!good) failed += 1;
};

function page() {
  const ph = nativePhone({ words: PHONE_WORDS });
  const posts = [];
  let mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'httpsPost') { posts.push({ url: m.url, body: m.body }); return reply(w, m.id, '200\n{}'); }
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      const got = ph.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { ph.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  noBooks(ctx, 'request locks: the payments are made here and posted to a stand-in site');
  return Object.assign(ctx, { posts });
}

async function run() {
  const ctx = page();
  const W = ctx.W;
  const CT = ctx.window.CashuTS;
  await W.connect(MINT, { remember: true });
  const inv = await W.invoice(2000, '');
  await W.claim(inv.hash);

  // keys on the curve: G and 2G
  const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const G2 = '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';   // 2G
  const OFF = '02' + 'ff'.repeat(32);                                                   // x above p: no point
  const creq = (nut10, id) => new CT.PaymentRequest([{ type: 'post', target: SITE }], id, 21, 'sat', [MINT],
    'locks', true, nut10).toEncodedRequest();

  const NO = 'That request asks for a lock Foxy can’t make. Nothing was sent.';
  const refusedCases = {
    'an HTLC lock': { kind: 'HTLC', data: 'c3'.repeat(32), tags: [['pubkeys', G]] },
    'an x-only key': { kind: 'P2PK', data: G.slice(2), tags: [] },
    'a key off the curve': { kind: 'P2PK', data: OFF, tags: [] },
    'a 2-of-2 SIG_ALL lock': { kind: 'P2PK', data: G, tags: [['n_sigs', '2'], ['pubkeys', G2], ['sigflag', 'SIG_ALL']] },
    'a second key, one signature': { kind: 'P2PK', data: G, tags: [['pubkeys', G2]] },
    'a tag Foxy does not know': { kind: 'P2PK', data: G, tags: [['spend_after', '5']] },
    'a tag said twice': { kind: 'P2PK', data: G, tags: [['sigflag', 'SIG_ALL'], ['sigflag', 'SIG_INPUTS']] },
    'a refund key with no date': { kind: 'P2PK', data: G, tags: [['refund', G2]] },
    'two refund keys': { kind: 'P2PK', data: G, tags: [['locktime', '1900000000'], ['refund', G2, G]] },
    'two refund signatures': { kind: 'P2PK', data: G, tags: [['locktime', '1900000000'], ['refund', G2], ['n_sigs_refund', '2']] },
    'a date that is not a number': { kind: 'P2PK', data: G, tags: [['locktime', 'soon']] },
  };
  let n = 0;
  for (const [name, n10] of Object.entries(refusedCases)) {
    n += 1;
    let text;
    try { text = creq(n10, 'beef000' + n); } catch (e) { ok(false, name + ': the request could be written', e.message); continue; }
    const r = W.decodeRequest(text);
    ok(!!r && r.lockRefused === NO && r.lockTo === '' && r.lock === null, name + ': read as a lock Foxy cannot make',
      JSON.stringify(r && { lockTo: r.lockTo, lockRefused: r.lockRefused }));
    const before = await W.balanceSats();
    const posted = ctx.posts.length;
    let threw = null;
    try { await W.payRequest(r, () => {}); } catch (e) { threw = e; }
    ok(threw && threw.message === NO, name + ': refused, in the words above', threw ? threw.message : 'it was paid');
    ok(ctx.posts.length === posted && (await W.balanceSats()) === before, name + ': nothing was made or sent');
  }

  const secretsOf = (post) => {
    try { return JSON.parse(post.body).proofs.map((p) => JSON.parse(p.secret)); } catch (e) { return []; }
  };
  const tag = (s, name) => { const t = (s[1].tags || []).find((x) => x[0] === name); return t ? t.slice(1) : null; };

  // ---- the locks Foxy makes, made as asked ----------------------------------------------------
  const madeCases = [
    { name: 'a plain lock', n10: { kind: 'P2PK', data: G, tags: [] },
      check: (s) => s[0] === 'P2PK' && s[1].data === G && !tag(s, 'sigflag') && !tag(s, 'locktime') },
    { name: 'a lock with the one-signature flag', n10: { kind: 'P2PK', data: G, tags: [['sigflag', 'SIG_ALL'], ['n_sigs', '1']] },
      check: (s) => s[1].data === G && String(tag(s, 'sigflag')) === 'SIG_ALL' },
    { name: 'a lock with a date and a refund key', n10: { kind: 'P2PK', data: G, tags: [['locktime', '1900000000'], ['refund', G2], ['n_sigs_refund', '1']] },
      check: (s) => s[1].data === G && String(tag(s, 'locktime')) === '1900000000' && String(tag(s, 'refund')) === G2 },
    { name: 'a lock with a date alone', n10: { kind: 'P2PK', data: G, tags: [['locktime', '1900000000']] },
      check: (s) => s[1].data === G && String(tag(s, 'locktime')) === '1900000000' && !tag(s, 'refund') },
  ];
  for (const c of madeCases) {
    n += 1;
    const r = W.decodeRequest(creq(c.n10, 'cafe000' + n));
    ok(!!r && !r.lockRefused && r.lockTo === G, c.name + ': read as a lock Foxy makes');
    const posted = ctx.posts.length;
    let threw = null;
    try { await W.payRequest(r, () => {}); } catch (e) { threw = e; }
    ok(!threw, c.name + ': paid', threw && threw.message);
    const secrets = ctx.posts.length > posted ? secretsOf(ctx.posts[ctx.posts.length - 1]) : [];
    ok(secrets.length > 0 && secrets.every((s) => Array.isArray(s) && c.check(s)),
      c.name + ': every proof posted carries exactly that lock', JSON.stringify(secrets[0]));
  }

  // ---- the screen that opens a request refuses it before anything, and tells a tap's other phone ----
  {
    const fs = require('fs');
    const src = fs.readFileSync(require('path').join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
    const at = src.indexOf('\n  openRequest(text, opts) {');
    let i = src.indexOf('{', at), depth = 0;
    for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
    const openRequest = new Function('window', 'return {' + src.slice(at + 3, i + 1) + '}')(ctx.window).openRequest;
    const seen = [];
    const quotes = [];
    const tapQuote0 = W.tapQuote;
    W.tapQuote = (t) => { quotes.push(JSON.parse(t)); return Promise.resolve(); };
    const app = { state: {}, setState(o) { seen.push({ state: o }); }, toast(m, bad) { seen.push({ toast: m, bad }); },
      reqRunLive() { return false; } };
    const text = creq({ kind: 'HTLC', data: 'c3'.repeat(32), tags: [] }, 'beef00ff');
    openRequest.call(app, text, { viaTap: true });
    ok(seen.some((x) => x.toast === NO && x.bad) && !seen.some((x) => x.state && x.state.req),
      'the screen says so in a toast and opens nothing', JSON.stringify(seen));
    ok(quotes.length === 1 && quotes[0].gaveUp === NO, 'and the other phone of a tap is told why', JSON.stringify(quotes));
    W.tapQuote = tapQuote0;
  }

  // ---- offline: a lock with more than a key is made as asked or not at all -------------------
  {
    W._privacy({ tor: 'connecting', progress: 0, everUp: false, unprotected: false, transport: 'direct', network: 'none' });
    W.setOffline(true);
    const r = W.decodeRequest(creq({ kind: 'P2PK', data: G, tags: [['sigflag', 'SIG_ALL']] }, 'dead0001'));
    const posted = ctx.posts.length;
    let threw = null;
    try { await W.payRequest(r, () => {}); } catch (e) { threw = e; }
    ok(threw && /needs the mint, and this phone is offline/.test(threw.message) && ctx.posts.length === posted,
      'offline, a lock with the one-signature flag is refused, not paid without it', threw ? threw.message : 'it was paid');
    // and the screen's own token path sends it to sendToken locked, which refuses with no route
    const opts = W.requestLockOpts(r.lockTo, r.lock, { unit: 'sat' });
    ok(opts.lockTo === G && opts.sigAll === true && !opts.lockUntil, 'the screen asks sendToken for the same lock', JSON.stringify(opts));
  }
}

run().then(() => {
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
