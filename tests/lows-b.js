'use strict';
/* lows-b.js — the build 3 LOW fixes from the red team of 2026-11-22 (REVIEWER-HANDOFF 4.9 to 4.17, HANDOFF-2 section 5),
 * each with the case that failed before its fix.
 *
 *     python3 tools/join-sources.py && node tests/lows-b.js
 *
 * Where the wallet shows the behaviour through FoxyWallet, the real page is loaded (harness `loadReal`). Where the rule
 * sits in a function of the wallet's own, that function is lifted out of Web/foxy-wallet.js by name and run with
 * stand-ins for what it calls, as tests/convert-on-return.js lifts the app's audits.
 *
 *   1  SWP-H5   a dollar swap at one mint does not shrink a later payment's share at another mint (convertSpent)
 *   2  SWP-M3   the swap's invoice is claimed with the swap's own wallet, not the one the phone is on now (swapClaim)
 *   3  ONC-M4   a confirmed payout that holds nothing more does not keep its mint on the list; one still open does
 *   4  ONC-M2   an "address" from the mint that is not one (a URI with fields of its own) is never kept or drawn
 *   5  ONC-M3   a bitcoin: URI with a token= field is the address it names, not the token; a link's token= still reads
 *   6  BKP-M4   a lost answer's outputs are asked back in the mint's own batch size where it is under a hundred
 *   7  SWP-H2   a sat invoice made out for more than the sats asked is refused before it is paid or shown
 *   8  NFC-L1   a card tap's log line is one line, with no long hex cut short in it
 *   9  FST-H1   a stage that arrives after the send overlay ended runs no hidden frame loop; a late complete() hands back
 *  10  FST-M2   a mint named with $' or $& in it is written on the wait screen as it is spelled
 *  11  QR-L3    PASTE with an empty clipboard, or a token from another mint, takes READING THE CLIPBOARD down at once
 *  12  NET-M3   an LNURL callback's answer keeps no row in the mint health record; a mint's still does
 *  13  FSU-H1   a shop sale left part done is restored inside a visit, under the proof lock, and only at its own mint
 *  14  ONC-M5   an old address the mint still owes money on is asked every quarter hour, not once a week
 *  15  ONC-L1   RECEIVE > ON-CHAIN asks the mint once a visit when the address fails, not at every redraw
 *  16  AUTH-M4  ERASE cancels the fifteen-day reminder, and a seed kept behind Face ID is the new wallet's FACE ID LOCK
 *  17  BKP-L2   clearHistory says false when its write was refused
 *  18  FST-M4   a second MOVE TO YOUR MINT tap while the fee is being asked asks no second quote
 */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

const ROOT = path.join(__dirname, '..');
const walletSrc = fs.readFileSync(process.env.FOXY_WALLET_JS || path.join(ROOT, 'Web', 'foxy-wallet.js'), 'utf8');
const appSrc = fs.readFileSync(process.env.FOXY_APP || path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');

/* `function name(...) { ... }` out of a source, by brace depth (strings with braces in them are rare in these functions;
 * each lifted one is checked to compile). */
function fnText(src, name) {
  const m = new RegExp('\\n\\s*function ' + name + '\\s*\\(').exec(src);
  if (!m) throw new Error('missing function ' + name);
  let i = src.indexOf('{', m.index), depth = 0;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
  return src.slice(m.index, i + 1);
}
// a lifted function, its free names given by `deps`
function lift(src, name, deps) {
  const keys = Object.keys(deps || {});
  return new Function(...keys, fnText(src, name) + '\nreturn ' + name + ';')(...keys.map((k) => deps[k]));
}
const { loadReal, nativePhone, PHONE_WORDS } = require('./harness');
// a method of the app's, out of build/foxy-app.js, as tests/mint-remove.js lifts them
function appMethod(name) {
  const m = new RegExp('\\n  ' + name + '\\([^)]*\\) \\{').exec(appSrc);
  if (!m) throw new Error('missing app method ' + name);
  let i = appSrc.indexOf('{', m.index + 3), depth = 0;
  for (; i < appSrc.length; i++) { if (appSrc[i] === '{') depth++; else if (appSrc[i] === '}') { depth--; if (depth === 0) break; } }
  return appSrc.slice(m.index + 3, i + 1);
}
const appMethods = (names) => new Function('return {' + names.map(appMethod).join(',\n') + '}')();
const canonicalMint = (u) => String(u || '').trim().toLowerCase().replace(/\/+$/, '');

async function main() {
  // ---- 1. SWP-H5: convertSpent stays at its own mint ----------------------------------------------------------------
  {
    let saved = [];
    const log = [{ swap: 'sw1', dir: 'out', unit: 'sat', sats: 900, feeSats: 2, state: 'done' }];
    const recs = [
      { id: 'a', mint: 'https://one.test', seq: 1, swap: 'sw1', pileAt: 5000, state: 'done', from: 'sat' },
      { id: 'b', mint: 'https://two.test', seq: 2, pileAt: 3000, state: 'claimed', from: 'sat' },
      { id: 'c', mint: 'https://ONE.test/', seq: 3, pileAt: 4000, state: 'claimed', from: 'sat' },
    ];
    const convertSpent = lift(walletSrc, 'convertSpent', {
      convertUnits: (r) => ({ from: r.from || 'sat' }), load: () => log, K: { log: 'log' },
      recordUnit: (e) => e.unit || 'sat', satsOf: (n) => Number(n) || 0, converts: () => recs,
      putConvert: (r) => { saved.push(r.id + ':' + r.pileAt); }, canonicalMint,
    });
    convertSpent(recs[0]);
    ok(recs[1].pileAt === 3000, '1: a swap at one mint leaves a later claim at another mint as it was (SWP-H5)', JSON.stringify(saved));
    ok(recs[2].pileAt === 4000 - 902, '1: and still takes its cost off a later claim at the same mint, however spelled', JSON.stringify(saved));
  }

  // ---- 2. SWP-M3: swapClaim claims with the swap's own wallet --------------------------------------------------------
  {
    const claims = [];
    const tw = { tag: 'swap-wallet', checkMintQuoteBolt11: () => Promise.resolve({ state: 'PAID' }) };
    const FoxyWallet = {
      _swapClaimWaitMs: 0, _swapPollMs: 1, claim: (q, o) => { claims.push((o && o.w && o.w.tag) || 'connected'); return Promise.resolve([]); },
      recoverIssued: () => Promise.resolve(), reason: (e) => String(e),
    };
    const swapClaim = lift(walletSrc, 'swapClaim', {
      FoxyWallet, routeOpen: () => true, onCircuit: (w) => w, withTimeout: (p) => p, quoteRecord: () => null,
      mintBusy: () => false, mintUrl: 'https://other.test', quoteNotPaidYet: () => false,
    });
    await swapClaim(tw, 'q1', false);
    await swapClaim(tw, 'q2', true);
    ok(claims.length === 2 && claims.every((c) => c === 'swap-wallet'),
      '2: both claims (asked first, and at once after the melt) go with the swap’s wallet, not the connected one (SWP-M3)', JSON.stringify(claims));
  }

  // ---- 3. ONC-M4: a confirmed payout no longer holds the mint ------------------------------------------------------
  {
    const M = 'https://pay.test';
    const R = loadReal();
    const set = (rows) => R.storage.setItem('foxy.cashu.onchain.out', JSON.stringify(rows));
    set([{ quote: 'q1', mint: M, state: 'PAID', proofs: [], outputs: [], sats: 50000, at: Date.now() - 86400000 }]);
    const done = R.W.mintRemoveHolds(M);
    set([{ quote: 'q2', mint: M, state: 'UNKNOWN', proofs: [{ amount: 8, secret: 's', C: '02', id: '00' }], outputs: [], sats: 50000, at: Date.now() }]);
    const open = R.W.mintRemoveHolds(M);
    set([{ quote: 'q3', mint: M, state: 'PAID', proofs: [], outputs: [{ keysetId: '00', start: 1, count: 2 }], sats: 50000, at: Date.now() }]);
    const change = R.W.mintRemoveHolds(M);
    ok(done.length === 0, '3: a confirmed payout holding nothing does not keep its mint on the list (ONC-M4)', JSON.stringify(done));
    ok(open.length === 1 && change.length === 1, '3: one still with the mint, or with change to rebuild, does', JSON.stringify({ open, change }));
  }

  // ---- 4. ONC-M2: the mint's address is checked before it is kept and drawn ------------------------------------------
  {
    const R = loadReal();
    const good = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const mintW = (request) => ({ mint: { mintUrl: 'https://pay.test' }, mintUrl: 'https://pay.test',
      createLockedMintQuote: () => {}, getMintInfo: () => ({ isSupported: () => ({ supported: true }) }),
      createMintQuoteOnchain: () => Promise.resolve({ quote: 'q-' + request.length, request, pubkey: '02' + '11'.repeat(32) }) });
    let bad = '', made = null;
    try { await R.W._onchainAddressNew(mintW('bitcoin:' + good + '?amount=5')); } catch (e) { bad = String(e && e.message); }
    try { made = await R.W._onchainAddressNew(mintW(good)); } catch (e) { made = String(e && e.message); }
    const kept = JSON.parse(R.storage.getItem('foxy.cashu.onchain') || '[]');
    ok(/bitcoin address/.test(bad) && !kept.some((r) => /amount=/.test(r.address)),
      '4: a URI in place of the mint’s address is refused and never kept (ONC-M2)', JSON.stringify({ bad, kept: kept.map((r) => r.address) }));
    ok(made && made.address === good, '4: a real address is kept as before', JSON.stringify(made));
    ok(R.W.bip21('bitcoin:' + good + '?amount=5', 1000) === '' && R.W.bip21(good, 1000) === 'bitcoin:' + good + '?amount=0.00001',
      '4: BIP-21 is made for an address only', R.W.bip21('bitcoin:' + good + '?amount=5', 1000));
  }

  // ---- 5. ONC-M3 / QR-M3: token= only where it holds a token, never inside a bitcoin: URI ----------------------------
  {
    const R = loadReal();
    const tok = 'cashuB' + 'o2FteBhodHRwczovL21pbnQudGVzdC5leGFtcGxl'.repeat(2);
    const good = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const uri = 'bitcoin:' + good + '?amount=0.001&token=' + tok;
    const read = R.W.readAddress(uri);
    ok(R.W.unwrap(uri) === uri && R.W.classify(uri) === 'address' && read && read.address === good && read.sats === 100000,
      '5: a bitcoin: URI carrying token= is the address and its amount (ONC-M3)', JSON.stringify({ u: R.W.unwrap(uri).slice(0, 30), c: R.W.classify(uri), read }));
    ok(R.W.unwrap('https://wallet.example/?token=' + tok) === tok && R.W.unwrap('cashu:' + tok) === tok,
      '5: a web wallet link’s token= and a cashu: URI still give the token');
    ok(R.W.unwrap('https://x.example/?a=1&token=hello') !== 'hello', '5: a token= field holding something else is not taken as one');
  }

  // ---- 6. BKP-M4: restoreRanges keeps to the mint's cap -----------------------------------------------------------
  {
    const asked = [];
    const restoreRanges = lift(walletSrc, 'restoreRanges', {
      withTimeout: (p) => p, restoreFrom: (w, from, n) => { asked.push(n); return Promise.resolve({ proofs: [] }); },
      mintArrayCap: (w) => { const n = Number(w && w.maxArrayLength); return Number.isSafeInteger(n) && n > 0 ? n : 500; },
    });
    await restoreRanges({ restore: () => {}, maxArrayLength: 40 }, [{ keysetId: '00ab', start: 0, count: 130 }], 'test');
    ok(asked.length === 4 && asked.every((n) => n <= 40), '6: a mint capping at 40 is asked 40 at a time (BKP-M4)', JSON.stringify(asked));
    asked.length = 0;
    await restoreRanges({ restore: () => {} }, [{ keysetId: '00ab', start: 0, count: 130 }], 'test');
    ok(JSON.stringify(asked) === '[100,30]', '6: a mint with no cap is asked a hundred at a time, as before', JSON.stringify(asked));
  }

  // ---- 6b. BKP-M4 for restores by blinded message: a locked send's and a card's change (review of lows-b, 4) ----------
  try {
    const cap = (w) => { const n = Number(w && w.maxArrayLength); return Number.isSafeInteger(n) && n > 0 ? n : 500; };
    const sizes = [];
    const mintOf40 = { maxArrayLength: 40, mint: { restore: ({ outputs }) => {
      sizes.push(outputs.length);
      return Promise.resolve({ outputs: outputs.map((o) => ({ B_: o.B_ })), signatures: outputs.map((o) => ({ id: o.id, amount: o.amount, C_: 'c' + o.B_ })) });
    } } };
    const outs = Array.from({ length: 90 }, (_, i) => ({ amount: 1, B_: 'b' + i, id: '00ab' }));
    const restoreOutputs = lift(walletSrc, 'restoreOutputs', { withTimeout: (p) => p, mintArrayCap: cap });
    const res = await restoreOutputs(mintOf40, outs, 'test');
    ok(JSON.stringify(sizes) === '[40,40,10]' && res.outputs.length === 90 && res.signatures.length === 90
      && res.outputs.every((o, i) => res.signatures[i].C_ === 'c' + o.B_),
      '6b: outputs asked back by blinded message keep to a mint capping at 40, each answer beside its own output', JSON.stringify(sizes));
    sizes.length = 0;
    const cardRestoreSigsNow = lift(walletSrc, 'cardRestoreSigsNow', { cardHolding: [], cardHeldAsks: [], console,
      window: { CashuTS: { Amount: { from: (n) => n } } }, restoreOutputs, cardSigOf: (s) => s.C_ });
    const sigs = await cardRestoreSigsNow(mintOf40, outs, 'test');
    ok(JSON.stringify(sizes) === '[40,40,10]' && Object.keys(sigs).length === 90 && sigs.b89 === 'cb89',
      '6b: and a card’s change asked of the mint the same way', JSON.stringify(sizes));
    ok(/restoreOutputs\(w, outs, 'the locked restore'\)/.test(fnText(walletSrc, 'restoreLocked')),
      '6b: and a lost locked send’s outputs the same way');
  } catch (e) { ok(false, '6b: restores by blinded message keep to the mint’s cap (BKP-M4)', String(e && e.message)); }

  // ---- 7. SWP-H2: a sat invoice for another amount than asked is refused -----------------------------------------------
  {
    const msatOf = (b) => { const m = /^ln(?:bc|tb|bcrt)(\d+)([munp])1/i.exec(String(b || '')); if (!m) return null;
      return Number(m[1]) * ({ m: 1e8, u: 1e5, n: 100, p: 0.1 }[m[2]]); };
    const make = (request, unit) => lift(walletSrc, 'createQuote', {
      hostOf: () => 'mint.test', mintOf: () => 'https://mint.test', askedAgain: null, quoteLock: () => null,
      quoteAmountOf: (q) => Number(q.amount) || 0, QUOTE_ROUNDING: 1, FoxyWallet: { msatOf, _invoiceAgainOff: true },
      unitOf: (u) => u, learnMintNode: () => {}, noteMintRate: () => {}, console: { warn: () => {}, log: () => {} },
    })({ unit: unit || 'sat', createMintQuoteBolt11: (amount) => Promise.resolve({ quote: 'q', amount, request }) }, 1000, '', null, true);
    let big = '', right = null, usd = null;
    try { await make('lnbc15u1pvjluez'); } catch (e) { big = String(e.message); }
    try { right = await make('lnbc10u1pvjluez'); } catch (e) { right = String(e.message); }
    try { usd = await make('lnbc15u1pvjluez', 'usd'); } catch (e) { usd = String(e.message); }
    ok(/1500 sats, not the 1000/.test(big), '7: an invoice for 1,500 sats asked as 1,000 is refused (SWP-H2)', big);
    ok(right && right.quote === 'q' && usd && usd.quote === 'q', '7: the right amount, and a dollar quote (whose invoice is in sats at the mint’s rate), go on as before',
      JSON.stringify({ right, usd }));
  }

  // ---- 8. NFC-L1: the card tap's log line ---------------------------------------------------------------------------
  {
    const lines = [];
    const was = console.log;
    const a = Object.assign({ _fcLog: { t0: Date.now(), flow: 'pay', order: [], steps: {}, plan: 0, wrote: 0, waits: 0, lost: 0 } },
      appMethods(['fcTapLogEnd']));
    console.log = (l) => lines.push(String(l));
    try { a.fcTapLogEnd(null, new Error('the card said\nno ' + 'ab'.repeat(40))); } finally { console.log = was; }
    const line = lines[0] || '';
    ok(lines.length === 1 && !/\n/.test(line) && !/[0-9a-f]{16,}/.test(line) && /stopped \(the card said no …\)/.test(line),
      '8: a card tap’s log line is one line with no long hex in it (NFC-L1)', JSON.stringify(line));
  }

  // ---- 9. FST-H1: no frame loop for an overlay that has ended -------------------------------------------------------
  {
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('<body></body>', { runScripts: 'outside-only', pretendToBeVisual: false });
    const w = dom.window;
    let queued = [];
    w.requestAnimationFrame = (fn) => { queued.push(fn); return queued.length; };
    Object.defineProperty(w, 'console', { value: { log: () => {}, warn: () => {}, error: () => {} } });
    w.eval(fs.readFileSync(process.env.FOXY_PROGRESS_JS || path.join(ROOT, 'Web', 'foxy-send-progress.js'), 'utf8'));
    const P = w.FoxyProgress;
    const run = (n) => { let frames = 0; for (let i = 0; i < n && queued.length; i++) { const q = queued; queued = []; q.forEach((f) => { frames++; f(Date.now()); }); } return frames; };
    P.begin(); run(3); P.end(); run(5);
    queued = [];
    P.stage('inflight');
    const after = run(50);
    let handed = false;
    P.complete(() => { handed = true; });
    ok(after === 0 && !P.visible(), '9: a stage after end() starts no hidden frame loop (FST-H1)', String(after));
    ok(handed, '9: and complete() after end() hands back at once');
  }

  // ---- 10. FST-M2: the wait screen's template filled by functions --------------------------------------------------
  {
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('<body></body>');
    const had = { window: global.window, document: global.document };
    global.window = dom.window; global.document = dom.window.document;
    try {
      const a = Object.assign({ state: {}, group: (n) => String(n), _meltT: 0, setTimeoutish: null },
        appMethods(['showMelt', 'hideMelt', 'loaderVerifying']));
      a.showMelt('Verifying ecash', 1000, { mint: "Bob$'s $& mint", sats: 21 });
      const html = dom.window.document.getElementById('foxy-melt').innerHTML;
      ok(html.includes("BOB$'S $&amp;AMP; MINT") || html.includes("BOB$'S $&amp; MINT"),
        '10: a mint’s name with $\' and $& in it is shown as spelled (FST-M2)', html.slice(html.indexOf('right:16px'), html.indexOf('right:16px') + 160));
      ok((html.match(/\{\{|loaderVerifying/g) || []).length === 0 && (html.match(/<h1/g) || []).length === 1, '10: and nothing of the template is copied into it');
      a.hideMelt();
    } finally { global.window = had.window; global.document = had.document; }
  }

  // ---- 11. QR-L3: PASTE's wait comes down on every early return -----------------------------------------------------
  {
    const run = async (clip, offer) => {
      const ev = [];
      const a = Object.assign({
        state: { screen: 'amount', amount: '' }, toast: (t) => ev.push('toast:' + t), takingToken: (fn) => fn(),
        showMelt: () => ev.push('show'), hideMelt: () => ev.push('hide'), offerNewMint: () => offer, tokenSwitchRefused: () => false,
      }, appMethods(['pasteEcashToken', 'pasteTicket', 'pasteDone']));
      const had = global.window;
      global.window = { FoxyWallet: { clipboard: () => Promise.resolve(clip), classify: () => 'token', tokenInfo: () => ({}),
        receiveToken: () => new Promise(() => {}) } };
      const was = console.log; console.log = () => {};
      try { a.pasteEcashToken(); await new Promise((r) => setTimeout(r, 30)); } finally { console.log = was; global.window = had; }
      return ev;
    };
    const empty = await run('', false);
    const other = await run('cashuBxyz', true);
    ok(empty[empty.length - 1] !== 'show' && empty.lastIndexOf('hide') > empty.indexOf('show'),
      '11: an empty clipboard takes the wait down (QR-L3)', JSON.stringify(empty));
    ok(other.lastIndexOf('hide') > other.indexOf('show'), '11: and so does a token offered to move to this mint', JSON.stringify(other));
  }

  // ---- 12. NET-M3: only a mint's own address is kept in the health record ------------------------------------------
  {
    const R = loadReal();
    const cb = 'https://pay.example.com/lnurlp/alice/callback?amount=21000&comment=for%20lunch';
    R.W._noteMintAnswer(cb, 'ok', Date.now());
    R.W._noteMintAnswer(cb.replace('21000', '22000'), 'fail', Date.now());
    R.W._noteMintAnswer('https://m.test/v1/info', 'ok', Date.now());
    const rec = JSON.parse(R.storage.getItem('foxy.mint.health') || '{}');
    ok(Object.keys(rec).length === 1 && /m\.test/.test(Object.keys(rec)[0]),
      '12: an LNURL callback keeps no row in the mint health record, a mint does (NET-M3)', JSON.stringify(Object.keys(rec)));
  }

  // ---- 13. FSU-H1: a shop sale left part done, restored in a visit --------------------------------------------------
  try {
    const ev = [];
    const runs = { s1: { pend: { o1: { s: 'm', o: [{ keysetId: '00', start: 1, count: 2 }], g: 'https://shop.test|sat' } } } };
    let phoneAt = 'https://shop.test';
    const deps = {
      load: (k, d) => (k === 'foxy.shop.runs' ? JSON.parse(JSON.stringify(runs)) : d), K: { mint: 'mint' },
      shopRunsLeft: () => runs, unitOf: (u) => u, canonicalMint, mintOf: () => phoneAt,
      carryVisit: () => { ev.push('walk'); return Promise.resolve(); }, needLocal: () => ({}), unitWalletLocal: () => ({}),
      restoreRanges: () => Promise.resolve([{ proofs: [{ amount: 8, secret: 's1' }] }]),
      liveUnheld: (w, f) => { ev.push('read'); return Promise.resolve(f); }, sumProofs: (l) => l.reduce((a, p) => a + p.amount, 0),
      addProofs: () => ev.push('file'), logTx: () => {}, save: () => {}, SHOP_RUNS: 'foxy.shop.runs',
      withProofs: (l, fn) => { ev.push('lock'); return Promise.resolve().then(fn).then((r) => { ev.push('unlock'); return r; }); },
      carryGoHome: () => { ev.push('home'); return Promise.resolve(); }, console: { log: () => {}, warn: () => {} },
      visitTake: () => { ev.push('visit'); return Promise.resolve({}); }, visitEnd: () => ev.push('end'),
    };
    deps.shopLeftWalk = lift(walletSrc, 'shopLeftWalk', deps);
    const restore = lift(walletSrc, 'shopLeftRestore', deps);
    await restore();
    await new Promise((r) => setTimeout(r, 5));
    ok(ev[0] === 'visit' && ev.indexOf('end') > ev.indexOf('home') && ev.indexOf('lock') < ev.indexOf('read') && ev.indexOf('file') < ev.indexOf('unlock'),
      '13: a shop sale left part done is restored inside a visit, read and filed under the proof lock (FSU-H1)', JSON.stringify(ev));
    ev.length = 0; phoneAt = 'https://elsewhere.test'; delete runs.s1.pend.o1.done; delete runs.s1.pend.o1.back;
    await restore();
    ok(ev.includes('walk') && !ev.includes('file') && !runs.s1.pend.o1.done, '13: and nothing is filed when the phone is on another mint', JSON.stringify(ev));
    /* At the home mint no visit is taken and the phone is not walked anywhere (review of lows-b, 3); a sale at another
     * mint beside it still is, in a visit of its own. */
    ev.length = 0; phoneAt = 'https://shop.test'; delete runs.s1.pend.o1.done; delete runs.s1.pend.o1.back;
    deps.load = (k, d) => (k === 'mint' ? 'https://shop.test/' : k === 'foxy.shop.runs' ? JSON.parse(JSON.stringify(runs)) : d);
    deps.shopLeftWalk = lift(walletSrc, 'shopLeftWalk', deps);
    const restoreHome = lift(walletSrc, 'shopLeftRestore', deps);
    await restoreHome();
    await new Promise((r) => setTimeout(r, 5));
    ok(!ev.includes('visit') && !ev.includes('walk') && !ev.includes('home') && ev.includes('file') && runs.s1.pend.o1.done === true,
      '13: a sale at the home mint is restored with no visit and no walk', JSON.stringify(ev));
    // at the home mint with no visit, but the phone is elsewhere (another visit): the counters are asked of no mint
    ev.length = 0; delete runs.s1.pend.o1.done; delete runs.s1.pend.o1.back;
    let askedOf = 0;
    const restoreWas = deps.restoreRanges;
    deps.restoreRanges = (...a) => { askedOf += 1; return restoreWas(...a); };
    phoneAt = 'https://elsewhere.test';
    deps.shopLeftWalk = lift(walletSrc, 'shopLeftWalk', deps);
    await lift(walletSrc, 'shopLeftRestore', deps)();
    await new Promise((r) => setTimeout(r, 5));
    ok(askedOf === 0 && !ev.includes('file') && !runs.s1.pend.o1.done,
      '13: a home sale taken with no visit while the phone is at another mint asks that mint nothing', JSON.stringify({ askedOf, ev }));
    deps.restoreRanges = restoreWas; phoneAt = 'https://shop.test';
    deps.shopLeftWalk = lift(walletSrc, 'shopLeftWalk', deps);
    ev.length = 0; delete runs.s1.pend.o1.done; delete runs.s1.pend.o1.back;
    runs.s2 = { pend: { o2: { s: 'm', o: [{ keysetId: '01', start: 1, count: 2 }], g: 'https://other.test|sat' } } };
    await restoreHome();
    await new Promise((r) => setTimeout(r, 5));
    ok(ev.indexOf('visit') > ev.indexOf('file') && ev.filter((x) => x === 'walk').length === 1 && ev.indexOf('end') > ev.indexOf('home'),
      '13: and a sale at another mint beside it is walked to in a visit, after the home one', JSON.stringify(ev));
    delete runs.s2;
  } catch (e) { ok(false, '13: a shop sale left part done (FSU-H1)', String(e && e.message)); }

  // ---- 14. ONC-M5: an old address with money owed is asked often ------------------------------------------------------
  {
    const day = 86400000, now = Date.now();
    const owed = (r) => (Number(r.paid) || 0) > Math.max(Number(r.issued) || 0, Number(r.seenIssued) || 0);
    const every = lift(walletSrc, 'onchainEvery', { onchainSince: (r) => r.at, ONCHAIN_WATCH_DAYS: 7, ONCHAIN_DAILY_DAYS: 30,
      onchainOwed: owed, onchainClaimOpen: () => false });
    const old = { at: now - 60 * day, checked: now - 1000, seenAt: now - 1000 };
    ok(every(old, now) === 7 * day && every(Object.assign({ paid: 300000, issued: 100000 }, old), now) === 900000,
      '14: an old address the mint owes money on is asked every quarter hour; one with nothing owed weekly (ONC-M5)',
      JSON.stringify([every(old, now), every(Object.assign({ paid: 300000, issued: 100000 }, old), now)]));
  }

  // ---- 15. ONC-L1: one failed address a visit ---------------------------------------------------------------------
  {
    let asked = 0, toasts = 0;
    const a = Object.assign({ state: { screen: 'confirm', recvRail: 'ON-CHAIN' }, setState(o) { Object.assign(this.state, o); },
      toast: () => toasts++, onchainAsk: () => true, onchainWatchLater: () => {} }, appMethods(['ocReceiveAddress', 'syncOcAddr']));
    const had = global.window;
    global.window = { FoxyWallet: { mintUrl: 'https://m.test', reason: (e) => String(e.message), onchainAddress: () => { asked++; return Promise.reject(new Error('mint down')); } } };
    try {
      for (let i = 0; i < 5; i++) { a.ocReceiveAddress(); await new Promise((r) => setTimeout(r, 1)); }
      const once = asked;
      a.state.screen = 'home'; a.syncOcAddr(); a.state.screen = 'confirm';
      a.ocReceiveAddress(); await new Promise((r) => setTimeout(r, 1));
      ok(once === 1 && toasts === 2 && asked === 2, '15: a failed address is asked once a visit, and again on the next visit (ONC-L1)', JSON.stringify({ once, toasts, asked }));
    } finally { global.window = had; }
  }

  // ---- 16. AUTH-M4: what the phone keeps outside the store, in step after ERASE ------------------------------------------
  {
    const asked = [];
    const phone = nativePhone({ words: PHONE_WORDS });
    const R = loadReal({
      before: (w) => phone.attach(w),
      bridge: (w, m) => {
        const reply = (t, e) => setTimeout(() => w.FoxyWallet._scanResult(m.id, t, e), 0);
        if (m.action === 'reminder') { asked.push('reminder:' + (m.cancel ? 'cancel' : 'on')); return reply('ok'); }
        if (m.action === 'seedProtection') { asked.push('protection'); return reply(JSON.stringify({ mode: 'device', passcode: true })); }
        const got = phone.answer(w, m);
        if (!got) return reply(null, 'not in this test');
        return Promise.resolve(got).then((r) => reply(r[0], r[1]));
      },
    });
    R.storage.setItem('foxy.remind', JSON.stringify({ on: true, asked: true, owed: false }));
    R.storage.setItem('foxy.secure.choice', JSON.stringify('device'));
    const was = console.log; console.log = () => {};
    let done = null;
    try { done = await R.W.wipeDevice(); } finally { console.log = was; }
    ok(done && done.created && asked.includes('reminder:cancel'), '16: ERASE cancels the reminder after fifteen days (AUTH-M4)', JSON.stringify(asked));
    ok(R.W.secureChoice() === 'device' && R.W.faceLock(), '16: and a seed kept behind Face ID is the new wallet’s FACE ID LOCK, as the phone does',
      JSON.stringify(R.W.secureChoice()));
  }

  // ---- 17. BKP-L2: clearHistory says when its write was refused ---------------------------------------------------------
  {
    const R = loadReal();
    const S = R.window.FoxyStore || R.storage;
    const set = S.setItem.bind(S);
    S.setItem = (k, v) => { if (k === 'foxy.cashu.log') throw new Error('QuotaExceededError'); return set(k, v); };
    let said;
    try { said = R.W.clearHistory(); } finally { S.setItem = set; }
    ok(said === false, '17: a history clear whose write was refused says so (BKP-L2)', String(said));
    ok(R.W.clearHistory() === true, '17: and one that was written says true');
  }

  // ---- 18. FST-M4: one fee quote at a time -------------------------------------------------------------------------
  {
    let quotes = 0, release;
    const a = Object.assign({ state: { screen: 'newMint', nmInfo: { mint: 'https://other.test', sats: 500 } }, setState(o) { Object.assign(this.state, o); },
      foxUp: () => true, foxEnd: () => {}, MELT_PATIENCE_MS: 1000, meltSays: () => {} }, appMethods(['nmQuote']));
    const had = global.window;
    global.window = { FoxyWallet: { reason: String, sweepQuote: () => { quotes++; return new Promise((r) => { release = r; }); } } };
    try {
      a.nmQuote(); a.nmQuote(); a.nmQuote();
      const during = quotes;
      release({ fee: 1 }); await new Promise((r) => setTimeout(r, 5));
      a.nmQuote();
      ok(during === 1 && quotes === 2, '18: taps while the fee is asked ask no second quote; one after it has answered does (FST-M4)', JSON.stringify({ during, quotes }));
    } finally { global.window = had; }
  }

  // ---- 19. outside audit #3 (iOS LOW, 10-connection.js `wipeRunning`): one ERASE at a time, and the old seed's secrets let go as soon as the phone says ----
  {
    const asked = [];
    const phone = nativePhone({ words: PHONE_WORDS });
    const R = loadReal({
      before: (w) => phone.attach(w),
      bridge: (w, m) => {
        const reply = (t, e) => setTimeout(() => w.FoxyWallet._scanResult(m.id, t, e), 0);
        if (m.action === 'seedWipe') asked.push('seedWipe');
        if (m.action === 'reminder' || m.action === 'seedProtection') return reply(m.action === 'reminder' ? 'ok' : JSON.stringify({ mode: 'none' }));
        const got = phone.answer(w, m);
        if (!got) return reply(null, 'not in this test');
        return Promise.resolve(got).then((r) => reply(r[0], r[1]));
      },
    });
    const was = console.log; console.log = () => {};
    let first = null, second = null;
    try {
      [first, second] = await Promise.allSettled([R.W.wipeDevice(), R.W.wipeDevice()]);
    } finally { console.log = was; }
    ok(first.status === 'fulfilled' && second.status === 'fulfilled' && first.value === second.value && asked.filter((x) => x === 'seedWipe').length === 1,
      '19: a second ERASE while one runs is answered by the first, and the phone is asked to erase once',
      JSON.stringify({ first: first.status, second: second.status, asked }));
    let again = null;
    console.log = () => {};
    try { again = await R.W.wipeDevice(); } catch (e) { again = e; } finally { console.log = was; }
    ok(again && again.created !== undefined, '19: and once it is over, ERASE can run again', String(again && (again.message || JSON.stringify(again))));
    /* and the old seed's secrets are let go the moment the phone says it erased the seed, not only once the proof lock lets
     * the store be erased (up to WIPE_LOCK_WAIT_MS later): an answer for the old seed in between is not kept */
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'wallet', '10-connection.js'), 'utf8');
    const at = src.indexOf("if (j.wiped !== true) throw new Error('the phone did not say it erased the seed');");
    ok(at > 0 && /^\s*secretEpoch\+\+;\s*secretCache\.clear\(\);/.test(src.slice(at + 80, at + 400).replace(/^[^\n]*\n/, '').replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '')),
      '19: the old seed\'s secrets go as soon as the phone says it erased the seed');
  }

  console.log('\n' + passed + ' ok, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
