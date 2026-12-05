'use strict';
/* lowsa-till.js — the point of sale's LOW findings of the red team of 2026-11-22, fixed in build 3.
 *
 *     node tests/lowsa-till.js
 *
 * Each case lifts the functions it is about out of the sources (build/wallet, build/app) and runs them against stubs,
 * so a case names exactly what it holds the code to. The finding's ID is at the head of each case. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

// LOWSA_AT=<commit>: the sources as they were at that commit, to see a case fail before its fix
const read = (rel) => (process.env.LOWSA_AT
  ? require('child_process').execFileSync('git', ['show', process.env.LOWSA_AT + ':' + rel], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 })
  : fs.readFileSync(path.join(ROOT, rel), 'utf8'));
/* A function's source by its name: from `function name(` to the closing brace at the same indent. */
function fnSrc(text, name) {
  const re = new RegExp('^([ \\t]*)function ' + name + '\\s*\\(', 'm');
  const m = re.exec(text);
  if (!m) throw new Error('no function ' + name);
  const ind = m[1];
  const from = m.index;
  const end = text.indexOf('\n' + ind + '}', from);
  if (end < 0) throw new Error('no end of ' + name);
  return text.slice(from, end + ind.length + 2);
}
/* A method's source in an app file (`  name(args) {` … `  }`). */
function methodSrc(text, name) {
  const re = new RegExp('^([ \\t]*)(async )?' + name + '\\s*\\([^)]*\\)\\s*\\{', 'm');
  const m = re.exec(text);
  if (!m) throw new Error('no method ' + name);
  const ind = m[1];
  const end = text.indexOf('\n' + ind + '}', m.index);
  return text.slice(m.index, end + ind.length + 2);
}
/* The functions `names` of `text`, made with `deps` in scope; answers an object of them. */
function lift(text, names, deps) {
  const d = deps || {};
  const body = names.map((n) => fnSrc(text, n)).join('\n') + '\nreturn {' + names.join(',') + '};';
  return new Function(...Object.keys(d), body)(...Object.values(d));
}
/* As `lift`, with every name the functions use and `deps` does not give answered by a do-nothing function (globals
 * stay globals), for a function with more helpers around it than a case cares about. */
function liftAuto(text, names, deps) {
  const d = deps || {};
  const own = new Set(names);
  const scope = new Proxy(d, {
    has: (t, k) => typeof k === 'string' && !own.has(k) && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : (k in globalThis ? globalThis[k] : () => undefined)),
  });
  const body = 'with (scope) {\n' + names.map((n) => fnSrc(text, n)).join('\n') + '\nreturn {' + names.join(',') + '};\n}';
  return new Function('scope', body)(scope);
}
/* The one-line `var NAME = …;` constants of a wallet file whose names start with `prefix`, as an object. */
function consts(text, prefix) {
  const lines = text.split('\n').filter((l) => new RegExp('^  var ' + prefix + '[A-Z_]* = .*;$').test(l));
  const names = lines.map((l) => l.match(/var ([A-Z_]+)/)[1]);
  return new Function(lines.join('\n') + '\nreturn {' + names.join(',') + '};')();
}
const W = {};
const wallet = (f) => W[f] || (W[f] = read('build/wallet/' + f));
const app = (f) => read('build/app/' + f);

const cases = [];
const test = (name, fn) => cases.push([name, fn]);

/* ---- POS-H1 part 3: ecash a mint did not lock to the keeper is locked to it by a swap, never sent unlocked -------- */
/* (end to end, with the swap and its lost answer, in tests/till-wallet.js "POS-H1 ...") */
test('POS-H1 part 3', async () => {
  const sent = [], dropped = [], relocked = [];
  const lockPub = '02' + 'a'.repeat(64);
  const mk = (relock) => lift(wallet('08d-till.js'), ['tillQuoteLanded'], {
    sumProofs: (ps) => ps.reduce((n, p) => n + p.amount, 0), mintOf: () => 'https://m.test',
    onlyLockedTo: (pr) => pr.secret === 'locked', tillHold: () => () => {}, tillOutboxHolds: () => false,
    tillOutboxAdd: (o) => sent.push(o), noteClaimed: () => {}, tillLogIn: () => {}, formatAmount: String,
    tillDeliverSoon: () => {}, TILL_IN_FLIGHT: 'busy.', console: { log() {}, warn() {}, error() {} },
    tillRelock: relock,
  }).tillQuoteLanded;
  const entry = { lockPub, tillTo: 'npub', tillPass: 'p' };
  const no = mk((w, e, q, fresh) => { relocked.push(fresh); return Promise.reject(new Error('cannot')); });
  const r1 = await Promise.resolve().then(() => no(null, entry, 'q1', 'sat', [{ amount: 8, secret: 's' }], () => dropped.push('q1'))).then(() => 'landed', (e) => e.message);
  ok(r1 === 'cannot' && relocked.length === 1 && sent.length === 0 && dropped.length === 0,
    'POS-H1 unlocked ecash is not sent: it is locked again first, and the quote kept while that fails', JSON.stringify({ r1, sent: sent.length, dropped }));
  const yes = mk(() => Promise.resolve([{ amount: 7, secret: 'locked' }]));
  const r2 = await Promise.resolve(yes(null, entry, 'q3', 'sat', [{ amount: 8, secret: 's' }], () => dropped.push('q3')));
  ok(r2 === 7 && sent.length === 1 && sent[0].proofs[0].secret === 'locked' && dropped[0] === 'q3',
    'POS-H1 once locked to the keeper (less the swap fee) it goes to the outbox and the quote goes', JSON.stringify({ r2, sent }));
  mk(() => { throw new Error('not asked'); })(null, entry, 'q2', 'sat', [{ amount: 8, secret: 'locked' }], () => dropped.push('q2'));
  ok(sent.length === 2 && dropped[1] === 'q2', 'POS-H1 ecash locked to the keeper still goes as before');
});

/* ---- POS-C8: a kill after a cashier payment's swap still marks its row and passes its tip on ------------------- */
test('POS-C8', () => {
  const g = liftAuto(wallet('04-lost-answers.js'), ['swapGuard'], {
    mintOf: () => 'https://m.test', unitOf: (u) => u, satsOf: (x) => Number(x) || 0, w: null,
  }).swapGuard(null, 'receive', { unit: 'sat', amount: 10, till: { pass: 'abcdef0123456789', tip: 2, base: 8, sum: 10, notSale: false, across: null, at: 1790000000 } });
  const t = g && g.record && g.record.till;
  ok(!!t && t.pass === 'abcdef0123456789' && t.tip === 2 && t.base === 8 && t.sum === 10, 'POS-C8 the swap record keeps what the cashier said of its sale', JSON.stringify(t));
  ok(!!t && t.at === 1790000000, 'DEP-T2 and when the cashier says the sale was made, for a late tip after END', JSON.stringify(t));
  const amended = [], tipped = [];
  const T = lift(wallet('08d-till.js'), ['tillSaleRec', 'tillSaleFiled', 'tillSaleMarks'], {
    sumProofs: (ps) => ps.reduce((n, p) => n + Number(p.amount), 0), amendTx: (h, m) => amended.push([h, m]),
    tillPassById: (id) => (id === 'abcdef0123456789' ? { id, tips: { on: true, to: 'one' } } : null),
    tillTipParts: (j, r) => ({ tip: Math.max(0, Math.min(j.tip, r.amount - j.base)), base: j.base }), tipNonceTake: (p, n, h, b, t) => t,
    TILL_LISTEN_AFTER_MS: 7 * 86400000, TILL_CLOCK_SKEW_MS: 300000, tillTipsOn: (p) => !!(p && p.tips && p.tips.on),
    tipForward: (o) => tipped.push(o), console: { log() {}, warn() {} },
  });
  const rec = T.tillSaleRec('abcdef0123456789', { tip: 2, base: 8, forUnit: 'usd', value: 5, rate: 2 }, 'sat', [{ amount: 10 }]);
  T.tillSaleFiled(rec, 'token-1', { amount: 10 }, 'sat', 'https://m.test');
  ok(amended.length === 1 && amended[0][1].tillFor === 'usd' && tipped.length === 1 && tipped[0].amount === 2 && tipped[0].hash === 'token-1',
    'POS-C8 filed: the row is marked and its tip passed on', JSON.stringify({ amended, tipped }));
  const recv = wallet('15-receiving.js');
  const at = recv.indexOf('var swapEntry = function');
  const se = recv.slice(at, recv.indexOf('\n      };', at));
  ok(/r\.till \? \{ till: true, who: 'cashier', memo: 'till' \}/.test(se) && /tillSaleFiled\(r\.till, name/.test(se),
    'POS-C8 a recovery writes the till row and files the sale (recoverSwaps swapEntry)');
  ok(/till: \(opts && opts\.till && opts\.tillRec\)/.test(wallet('19-bill-split.js')) && /tillRec: tillRec/.test(wallet('08d-till.js')),
    'POS-C8 receiveToken hands the till record to its swap guard');
});

/* ---- DEP-T8 part 1: a tip's sale is marked passed on only once its jobs are on disk --------------------------- */
test('DEP-T8 part 1', () => {
  const run = (refuse) => {
    const store = { 'k.sales': [], 'k.jobs': [], 'k.carry': {} }, amended = [];
    const F = lift(wallet('08f-till-tips.js'), ['tipForward'], {
      unitOf: (u) => u, canonicalMint: (m) => m, mintUrl: 'https://m.test', satsOf: (x) => Number(x) || 0,
      tipSaleRow: () => ({ dir: 'in', unit: 'sat', sats: 100, mint: 'https://m.test' }),
      K: { tillTipSales: 'k.sales', tillTipJobs: 'k.jobs', tillTipCarry: 'k.carry' },
      load: (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d), save: (k, v) => { store[k] = v; },
      mustSave: (k, v) => { if (refuse === k) throw new Error('store full'); store[k] = v; },
      amendTx: (h, m) => amended.push(h), tipsCheck: () => ({ on: true, to: 'one' }),
      tipSplit: (t, a) => [{ id: 'x', nostr: 'n', name: 'Bo', amount: a }], tipCarryRows: () => store['k.carry'],
      tipJobRows: () => store['k.jobs'], tipJobsTidy: (r) => r, tipCarryKey: (a, b, c) => a + b + c, TIP_MIN: { sat: 10, usd: 1 },
      TIP_SALES_MAX: 500, hexOf: () => 'abcdef0123', window: { CashuTS: { createRandomSecretKey: () => 0 } },
      tipSaid: String, tipChanged: () => {}, tipRunSoon: () => {}, console: { log() {}, warn() {} },
    });
    let threw = false;
    try { F.tipForward({ amount: 20, unit: 'sat', mint: 'https://m.test', hash: 'h1', from: 'cashier' }); } catch (e) { threw = true; }
    return { threw, store, amended };
  };
  const bad = run('k.jobs');
  ok(bad.threw && bad.store['k.sales'].length === 0 && bad.amended.length === 0, 'DEP-T8 the jobs refused by the store: the sale is not marked passed on',
    JSON.stringify({ sales: bad.store['k.sales'], amended: bad.amended }));
  const carryBad = run('k.carry');
  ok(!carryBad.threw && carryBad.store['k.jobs'].length === 1 && carryBad.store['k.sales'][0] === 'h1', 'DEP-T8 the carry refused: the jobs stand and the sale is marked once');
  const good = run('');
  ok(good.store['k.jobs'].length === 1 && good.store['k.sales'][0] === 'h1' && good.amended[0] === 'h1', 'DEP-T8 the usual road: one job, the sale marked');
});

/* ---- P2-M11: a cashier's payment on a keyset the phone has not read yet, at the mint it is on ------------------- */
/* tillArriveOne lifted, its world stubbed: one cashier code (an old one, with no sale keys), at the phone's own mint. */
function arriveWorld(o) {
  const calls = { reread: 0, kept: 0, taken: 0, mintLoad: [] };
  let fresh = false;
  const pass = Object.assign({ id: 'abcdef0123456789', lock: '02' + 'b'.repeat(64), exp: Math.floor(Date.now() / 1000) + 3600, mint: 'https://m.test', unit: 'sat' }, o && o.pass);
  const deps = Object.assign({}, consts(wallet('08d-till.js'), 'TILL_'), {
    tillPassById: (id) => (id === pass.id ? pass : null), canonicalMint: (m) => String(m || '').replace(/\/+$/, ''),
    tillHasMint: () => true, unitOf: (u) => u, tillTakesUnit: () => true, repeatedProof: () => false, satsOf: (x) => Number(x) || 0,
    onlyLockedTo: () => true, tillKeysAt: () => ({}), keysetsOf: () => ({}), keysetUnit: () => (fresh ? 'sat' : undefined),
    wallet: {}, mintUrl: (o && o.here) || 'https://m.test', routeOpen: () => true, claimAway: false, hostOf: (m) => m,
    keysReadAgain: () => { calls.reread += 1; fresh = true; return Promise.resolve(true); },
    tillMintLoad: (m, again) => { calls.mintLoad.push([m, again]); fresh = true; return Promise.resolve(); },
    unitWalletNow: () => null, tillInboxKeep: () => { calls.kept += 1; }, tillInboxDrop: () => {}, tillInboxKey: (id) => id, tillInboxRows: () => [],
    // (every keyset's keys here: a retired keyset's fetch, RT-JS2, is held in audit-wallet-2.js)
    keysMissingIds: () => [], keysFetchMissing: () => Promise.resolve(true),
    dleqAudit: () => ({ invalid: 0 }), mintSigned: () => true, tillSeenList: () => [], encodeToken: () => 'cashuB',
    tillSeenAdd: () => {}, tillSaleRec: () => ({}), tillSaleFiled: () => {}, tillKeysAsked: {},
    tillKeysAnswered: () => (got) => got,
    // the code's lock is this phone's words' (review 2 of b32/replace-override, P1: replace-write-off.js holds the rest)
    tillWordsKnown: () => true,
    // (the request rule, Build 30 card-money-fix3: a first take-in of a code goes on; its refusals are held in request-burn-run.js)
    requestTurned: (mint, unit, away, run) => run(),
    FoxyWallet: { receiveToken: () => { calls.taken += 1; return Promise.resolve({ hash: 'h' }); } },
    console: { log() {}, warn() {}, error() {} },
  }, o && o.deps);
  const T = liftAuto(wallet('08d-till.js'), ['tillArriveOne', 'tillListening'], deps);
  const body = { mint: 'https://m.test', unit: 'sat', proofs: [{ id: '00new', amount: 8, secret: 's1', C: 'c' }] };
  return { T, calls, pass, body };
}
test('P2-M11', async () => {
  const w = arriveWorld();
  const got = await w.T.tillArriveOne(w.pass.id, JSON.stringify(w.body));
  ok(got === 'taken' && w.calls.reread === 1, 'P2-M11 a new keyset at the phone’s own mint: its keys read again once, and the payment taken', JSON.stringify([got, w.calls]));
});

/* ---- B3-H3 (external audit 2026-11-23): a key read again that does not come keeps the payment, never drops it ------ */
test('B3-H3', async () => {
  let drops = 0;
  const w = arriveWorld({ deps: { keysReadAgain: () => Promise.resolve(false), tillInboxDrop: () => { drops += 1; } } });
  const got = await w.T.tillArriveOne(w.pass.id, JSON.stringify(w.body));
  ok(got === 'kept' && w.calls.kept === 1 && drops === 0, 'B3-H3 the mint’s keys not read again: the payment is kept unchecked, its inbox row not dropped', JSON.stringify([got, w.calls, drops]));
  let drops2 = 0;
  const w2 = arriveWorld({ deps: { keysReadAgain: () => Promise.resolve(true), unitOf: (u) => u, keysetUnit: () => undefined,
    unitWalletNow: () => ({ loadMint: () => Promise.reject(new Error('down')) }), tillInboxDrop: () => { drops2 += 1; } } });
  const body = Object.assign({}, w2.body, { unit: 'usd' });
  const got2 = await w2.T.tillArriveOne(w2.pass.id, JSON.stringify(body));
  ok(got2 === 'kept' && w2.calls.kept === 1 && drops2 === 0, 'B3-H3 the dollar wallet’s keys not read again: kept too', JSON.stringify([got2, w2.calls, drops2]));
});

/* ---- POS-H10: a dollar sale paid in sats that are swapped into dollars passes its tip on in dollars ------------- */
test('POS-H10', () => {
  const jobs = [];
  const mk = (row) => lift(wallet('08f-till-tips.js'), ['tipForward'], {
    unitOf: (u) => u, canonicalMint: (m) => m, mintUrl: 'https://m.test', satsOf: (x) => Number(x) || 0,
    tipSaleRow: () => row, K: {}, load: (k, d) => d, save: () => {}, mustSave: (k, v) => { if (Array.isArray(v)) jobs.push(...v); },
    amendTx: () => {}, tipsCheck: () => ({ on: true, to: 'one' }), tipSplit: (t, a) => [{ id: 'x', nostr: 'n', name: 'Bo', amount: a }],
    tipCarryRows: () => ({}), tipJobRows: () => [], tipJobsTidy: (r) => r, tipCarryKey: (a) => a, TIP_MIN: { sat: 10, usd: 1 },
    TIP_SALES_MAX: 500, hexOf: () => 'abcdef0123', window: { CashuTS: { createRandomSecretKey: () => 0 } },
    tipSaid: String, tipChanged: () => {}, tipRunSoon: () => {}, console: { log() {}, warn() {} },
  }).tipForward;
  const row = { dir: 'in', sats: 9876, usdAsked: 1000, convert: 'claimed', mint: 'https://m.test' };
  const out = mk(row)({ amount: 500, unit: 'usd', mint: 'https://m.test', hash: 'inv', from: 'till' });
  ok(out.jobs === 1 && jobs[0] && jobs[0].unit === 'usd' && jobs[0].amount === 500, 'POS-H10 a sale swapped into dollars takes its tip in dollars', JSON.stringify([out, jobs]));
  jobs.length = 0;
  const big = mk(row)({ amount: 5000, unit: 'usd', mint: 'https://m.test', hash: 'inv2', from: 'till' });
  ok(big.jobs === 1 && jobs[0].amount === 1000, 'POS-H10 never more than the dollars the sale asked', JSON.stringify(jobs));
  jobs.length = 0;
  const kept = mk(Object.assign({}, row, { convert: 'kept' }))({ amount: 500, unit: 'usd', mint: 'https://m.test', hash: 'inv3', from: 'till' });
  ok(kept.refused && jobs.length === 0, 'POS-H10 a sale whose sats were kept as sats takes no dollar tip');
});

/* ---- POS-H10 part 2: a dollar tip job waits for its sale's swap, and goes in sats if the swap did not happen -------- */
test('POS-H10 part 2', async () => {
  const paid = [], failed = [];
  let sale = null, convs = [];
  const job = () => ({ id: 'j1', cid: 'c', nostr: 'n', name: 'Bo', unit: 'usd', mint: 'https://m.test', amount: 200, sale: 'inv', at: Date.now(), tries: 0, state: 'due' });
  const T = liftAuto(wallet('08f-till-tips.js'), ['tipOne', 'tipUnitNow'], {
    TIP_GIVE_UP_MS: 7 * 86400000, TIP_TRIES_MAX: 10, wallet: {}, routeOpen: () => true, mintUrl: 'https://m.test',
    canonicalMint: (m) => m, unitOf: (u) => u, satsOf: (x) => Number(x) || 0, K: { log: 'log', convert: 'convert' },
    load: (k, d) => (k === 'log' ? [sale] : k === 'convert' ? convs : d), tipJobAmend: (id, f) => Object.assign(job(), f),
    tipFail: (r, why) => { failed.push([r, why]); return null; }, tipSaid: String, tipChanged: () => {}, amendTx: () => {},
    FoxyWallet: { cashuIdPay: (cid, amount, o) => { paid.push({ amount, unit: o.unit }); return Promise.resolve({ hash: 'h' }); } },
    console: { log() {}, warn() {} },
  });
  const base = { hash: 'inv', dir: 'in', sats: 9876, usdAsked: 1000 };
  sale = Object.assign({}, base, { convert: 'claimed' });
  await T.tipOne(job());
  ok(paid.length === 0 && failed.length === 0, 'POS-H10 a dollar tip waits while its sale’s swap is under way', JSON.stringify(paid));
  sale = Object.assign({}, base, { convert: 'done' });
  await T.tipOne(job());
  ok(paid.length === 1 && paid[0].unit === 'usd' && paid[0].amount === 200, 'POS-H10 and goes in dollars once the swap is done', JSON.stringify(paid));
  sale = Object.assign({}, base, { convert: 'failed' });
  await T.tipOne(job());
  ok(paid.length === 2 && paid[1].unit === 'sat' && paid[1].amount === Math.floor(200 * 9876 / 1000),
    'POS-H10 a sale not swapped after all: its tip goes in sats, its part of what landed', JSON.stringify(paid));
  // M1 (review 2026-11-23): the row says 'failed' after a try that is not the last; the record, still 'claimed', is tried
  // again. The tip waits, and once that later try swaps the sale it goes in dollars, never in the sale's sats.
  convs = [{ id: 'q1', hash: 'inv', state: 'claimed', tries: 1 }];
  sale = Object.assign({}, base, { convert: 'failed' });
  await T.tipOne(job());
  ok(paid.length === 2 && failed.length === 0, 'POS-H10 a failed try that will be made again: the tip waits, nothing paid in sats', JSON.stringify(paid));
  convs = [{ id: 'q1', hash: 'inv', state: 'done', tries: 2 }];
  sale = Object.assign({}, base, { convert: 'done' });
  await T.tipOne(job());
  ok(paid.length === 3 && paid[2].unit === 'usd' && paid[2].amount === 200, 'POS-H10 and once a later try swaps it, the tip goes in dollars', JSON.stringify(paid));
  convs = [{ id: 'q1', hash: 'inv', state: 'failed', tries: 3 }];
  sale = Object.assign({}, base, { convert: 'failed' });
  await T.tipOne(job());
  ok(paid.length === 4 && paid[3].unit === 'sat', 'POS-H10 the last try failed (the record says failed): the tip goes in sats', JSON.stringify(paid));
});

/* ---- L1 (review 2026-11-23): what a locking swap leaves over is put in this phone's pile, never dropped ---------- */
test('POS-H1 L1', async () => {
  const added = [];
  const pub = '02' + 'ab'.repeat(32);
  const locked = [{ amount: 8, secret: '["P2PK",{"data":"' + pub + '"}]' }];
  const T = liftAuto(wallet('08d-till.js'), ['tillRelock'], {
    onlyLockedTo: (pr, k) => String(pr.secret).indexOf(k) >= 0, quoteRecord: () => null, swapFeeFor: () => 2,
    sumProofs: (l) => (l || []).reduce((n, p) => n + p.amount, 0), watchLockedOutputs: () => () => {}, mintOf: () => 'https://m.test',
    addProofs: (l, url, w, unit) => added.push({ n: l.length, url, unit }), console: { log() {}, warn() {}, error() {} },
  });
  const w = { send: () => Promise.resolve({ send: locked, keep: [{ amount: 1, secret: 'k1' }] }) };
  const fresh = [{ amount: 8, secret: 'a' }, { amount: 2, secret: 'b' }];
  const got = await T.tillRelock(w, { lockPub: pub }, 'q1', fresh, 'usd').then((x) => x, (e) => 'refused: ' + e.message);
  ok(Array.isArray(got) && got === locked && added.length === 1 && added[0].n === 1 && added[0].url === 'https://m.test' && added[0].unit === 'usd',
    'POS-H1 L1 what a locking swap leaves over, unlocked, goes into this phone’s pile in the sale’s unit', JSON.stringify([got, added]));
});

/* ---- POS-H9: a tip on a request asked in dollars, and the code for the amount before a tip ---------------------- */
test('POS-H9', () => {
  const T = new Function('return class { ' + methodSrc(app('26p-till-tips.js'), 'tillTipOpt') + methodSrc(app('26p-till-tips.js'), 'tillTipPartOf') + ' }')();
  const a = new T();
  a.tillRole = () => 'cashier';
  a.tillTipNow = () => ({ num: 200, den: 1000 });
  const o = a.tillTipOpt(0, 1000);
  ok(o.tillTipCents === 200, 'POS-H9 a cashier’s request in dollars with no sats names its tip in cents', JSON.stringify(o));
  const rr = methodSrc(app('12-receive.js'), 'railRequest');
  ok(/this\.tillTipOpt\(inUsd \? [^;]*, inUsd \? 0 : cents\)/.test(rr), 'POS-H9 railRequest hands the dollars to tillTipOpt');
  // openReceive: the code before is over at once, not once Tor is quiet
  const R = new Function('return class { ' + methodSrc(app('12-receive.js'), 'openReceive') + ' }')();
  const r = new R();
  r.state = { screen: 'confirm', recvAmount: 500, recvExpiresAt: 1 };
  r.setState = function (x) { this.state = Object.assign({}, this.state, x); };
  r.stopReceive = () => {};
  r._invoiceRun = 4;
  global.window = { FoxyWallet: { connected: true }, FoxyGate: { quiet: () => new Promise(() => {}) } };
  r.openReceive();
  ok(r._invoiceRun === 5 && r.state.recvAmount == null, 'POS-H9 a new code asked: the old one’s run is over and its amount gone before Tor is asked', JSON.stringify([r._invoiceRun, r.state.recvAmount]));
});

/* ---- POS-H15: a cashier's own mint list, a stale way home, and a till a relaunch could not get back to ---------- */
test('POS-H15', async () => {
  const m26 = app('26m-till.js');
  ok(/this\.mintGate\(pass\.mint, \(\) => this\.tillJoinGo\(pass, true\), '[^']*', \{ choose: false \}\)/.test(methodSrc(m26, 'tillJoinGo')),
    'POS-H15 joining a till does not choose the keeper’s mint as one of the cashier’s own');
  // a stale way home, left by a code that ended, is not used by the next till
  const store = { 'k.home': { mint: 'https://stale.test' } };
  const J = liftAuto(wallet('08d-till.js'), ['tillJoinAt'], {
    tillOtherHeld: () => null, tillCashierRaw: () => null, K: { tillHome: 'k.home', tillCashier: 'k.cashier' },
    load: (k, d) => (k in store ? store[k] : d), mustSave: (k, v) => { store[k] = v; }, save: (k, v) => { store[k] = v; },
    tillClear: (k) => { delete store[k]; }, canonicalMint: (m) => m, mintUrl: 'https://mine.test', wallet: {},
    FoxyWallet: { connect: () => Promise.resolve() }, tillMintsOf: () => ['https://keeper.test'], hostOf: (m) => m, console: { log() {} },
  });
  await J.tillJoinAt({ id: 'abcdef0123456789', mint: 'https://keeper.test', unit: 'sat' });
  ok(store['k.home'] && store['k.home'].mint === 'https://mine.test', 'POS-H15 a till joined after a code ended goes home to the mint the phone is on, not a stale one', JSON.stringify(store['k.home']));
  // a relaunch that could not get back to the till asks again on the next return to the foreground, from home
  const C = new Function('return class { ' + methodSrc(m26, 'tillResume') + methodSrc(m26, 'tillWake') + ' }')();
  const c = new C();
  let joins = 0;
  global.window = { FoxyWallet: { tillCashier: () => ({ pass: { id: 'p', mint: 'https://keeper.test' }, since: 1 }),
    tillJoin: () => { joins += 1; return Promise.reject(new Error('no route')); } } };
  c.state = { till: null, screen: 'home' };
  c.onMint = () => false;
  c._tillResumed = true;
  await c.tillResume();
  c.tillWake();
  await new Promise((r) => setTimeout(r, 0));
  ok(joins === 2, 'POS-H15 a till a relaunch could not reach is tried again on the next wake', String(joins));
});

/* ---- POS-H13 part 4: a code is kept while the inbox still keeps what came by it, and that is taken --------------- */
test('POS-H13 part 4', async () => {
  const old = { id: 'abcdef0123456789', exp: Math.floor(Date.now() / 1000) - 9 * 86400 };
  const live = { id: '0123456789abcdef', exp: Math.floor(Date.now() / 1000) + 3600 };
  const gone = { id: 'fedcba9876543210', exp: Math.floor(Date.now() / 1000) - 9 * 86400 };
  let saved = null; const forgot = [];
  const P = lift(wallet('08d-till.js'), ['tillPrune', 'tillListening'], Object.assign(consts(wallet('08d-till.js'), 'TILL_'), {
    tillPassRows: () => [old, live, gone], tillInboxRows: () => [{ pass: old.id, body: '{}' }], save: (k, v) => { saved = v; return true; },
    K: { tillPasses: 'p' }, tillForget: (r) => forgot.push(r.id), console: { log() {} },
  }));
  const kept = P.tillPrune().map((r) => r.id);
  ok(kept.indexOf(old.id) >= 0 && kept.indexOf(gone.id) < 0 && forgot.join() === gone.id, 'POS-H13 an ended code whose payments wait in the inbox is kept; one with none goes', JSON.stringify(kept));
  const w = arriveWorld({ pass: { exp: old.exp }, deps: { keysetUnit: () => 'sat' } });
  const text = JSON.stringify(w.body);
  const w2 = arriveWorld({ pass: { exp: old.exp }, deps: { keysetUnit: () => 'sat', tillInboxRows: () => [{ pass: w.pass.id, body: text }] } });
  ok((await w2.T.tillArriveOne(w2.pass.id, text)) === 'taken', 'POS-H13 a payment kept in the inbox inside its week is taken after it');
  ok((await w.T.tillArriveOne(w.pass.id, text)) === 'refused', 'POS-H13 one that was not kept, after the week, is still refused');
});

/* ---- POS-H3: a keeper's receive SCAN takes a token at another till mint there, and refuses one at a mint it does not take */
test('POS-H3', async () => {
  const m07 = app('07-history-tokens-mints.js'), m26 = app('26m-till.js');
  const names = [];
  const has = (src, n) => { try { methodSrc(src, n); return true; } catch (e) { return false; } };
  const body = [[m07, 'scanTokenToReceive'], [m07, 'nmQuote'], [m26, 'tillAccept'], [m26, 'tillAwayToken'], [m26, 'tillTakesTokenMint']]
    .filter(([src, n]) => has(src, n)).map(([src, n]) => { names.push(n); return methodSrc(src, n); }).join('\n');
  const C = new Function('return class { ' + body + ' }')();
  const run = async (mint) => {
    const did = [];
    let scanned = '';
    global.window = { FoxyWallet: { mintUrl: 'https://a.test', scan: () => Promise.resolve(scanned), classify: () => 'token',
      tokenInfo: () => ({ mint }), receiveToken: () => { did.push('receiveToken'); return Promise.resolve({}); },
      sweepQuote: () => { did.push('sweepQuote'); return Promise.resolve({}); } } };
    const c = new C();
    c.state = { till: { role: 'keeper' }, screen: 'confirm' };
    c.tillRole = () => 'keeper'; c.tillMintsNow = () => ['https://a.test', 'https://b.test'];
    c.closeReceive = () => {}; c.showMelt = () => {}; c.hideMelt = () => {};
    c.offerNewMint = () => { did.push('offerNewMint'); return true; }; c.tokenSwitchRefused = () => false;
    c.tillTakeAway = () => did.push('tillTakeAway'); c.takeTokenFromPaste = () => did.push('paste');
    c.toast = (m) => did.push('toast:' + m); c.balNow = () => 0; c.claimFailed = () => {};
    scanned = 'cashuB' + mint;
    await c.scanTokenToReceive();
    await new Promise((r) => setTimeout(r, 0));
    return did;
  };
  const away = await run('https://b.test');
  ok(away.indexOf('tillTakeAway') >= 0 && away.indexOf('offerNewMint') < 0, 'POS-H3 a token at another of the till’s mints is taken there', JSON.stringify(away));
  const other = await run('https://c.test');
  ok(other.indexOf('offerNewMint') < 0 && other.indexOf('receiveToken') < 0 && other.some((x) => /^toast:/.test(x)),
    'POS-H3 a token at a mint the till does not take is refused, nothing asked of it', JSON.stringify(other));
  const n = new C();
  n.state = { nmInfo: { mint: 'https://evil.test', sats: 5, unit: 'sat' }, screen: 'home' };
  const asked = [];
  global.window = { FoxyWallet: { sweepQuote: () => { asked.push(1); return Promise.resolve({}); } } };
  n.setState = () => {}; n.foxUp = () => true; n.movingUp = () => true; n.MELT_PATIENCE_MS = 1;
  try { n.nmQuote(); } catch (e) {}
  ok(asked.length === 0, 'POS-H3 the fee is not asked of a new mint whose screen has closed');
});

/* ---- POS-H4, POS-H6: cards about the owner's own money wait until the till ends ------------------------------------- */
test('POS-H4 POS-H6', () => {
  const c11 = app('11-cards.js');
  const has = (n) => { try { methodSrc(c11, n); return true; } catch (e) { return false; } };
  const C = new Function('return class { ' + ['tillLaterCard', 'tillLater', 'blockedCard'].filter(has).map((n) => methodSrc(c11, n)).join('\n')
    + methodSrc(app('26m-till.js'), 'syncTill') + ' }')();
  const c = new C();
  const drawn = [];
  c.BLOCKED_INFO = () => null;
  c.state = { till: { role: 'keeper' }, screen: 'amount', flow: 'receive' };
  c.TILL_SCREENS = ['amount']; c.homeState = () => ({}); c.setState = () => {};
  const real = c.blockedCard.bind(c);
  c.blockedCard = function (kind, over) { if (!(this.state && this.state.till) || !(this.tillLaterCard && this.tillLaterCard(kind))) { drawn.push(kind); return; } return real(kind, over); };
  c.blockedCard('cidOffer-k1', { title: 'PAID AT ANOTHER MINT' });
  c.blockedCard('fc-money-waiting', { title: 'YOUR CARD HAS MONEY WAITING' });
  c.blockedCard('tillShort', { title: 'SHORT' });
  ok(drawn.join() === 'tillShort', 'POS-H4 over a till, an Ecash ID’s or a card’s own-money card is not drawn; the till’s own is', JSON.stringify(drawn));
  c.state = { till: null, screen: 'home' };
  c.syncTill({ till: { role: 'keeper' } });
  return new Promise((r) => setTimeout(r, 5)).then(() => {
    ok(drawn.indexOf('cidOffer-k1') >= 0 && drawn.indexOf('fc-money-waiting') >= 0, 'POS-H6 and they come up once the till ends', JSON.stringify(drawn));
  });
});

/* ---- POS-H8: unchecked deliveries are capped per code, and a mint's keys are not asked again and again ------------- */
test('POS-H8', async () => {
  const store = { rows: [] };
  const I = lift(wallet('08d-till.js'), ['tillInboxKeep', 'tillInboxKey', 'tillInboxRows', 'tillBodySecrets'], Object.assign(consts(wallet('08d-till.js'), 'TILL_'), {
    K: { tillInbox: 'i' }, load: () => store.rows, mustSave: (k, v) => { store.rows = v; }, piecesFingerprint: (ps) => ps.map((p) => p.secret).join(','),
  }));
  let refusedAt = -1;
  for (let i = 0; i < 20; i++) {
    try { I.tillInboxKeep('abcdef0123456789', { proofs: [{ secret: 's' + i }] }, JSON.stringify({ proofs: [{ secret: 's' + i }] }), true); }
    catch (e) { refusedAt = i; break; }
  }
  ok(refusedAt === 10, 'POS-H8 one code keeps at most ten unchecked deliveries', String(refusedAt));
  let other = true;
  try { I.tillInboxKeep('0123456789abcdef', { proofs: [{ secret: 'o1' }] }, JSON.stringify({ proofs: [{ secret: 'o1' }] }), true); } catch (e) { other = false; }
  ok(other, 'POS-H8 and another code still keeps its own');
  // a mint's keys asked once a minute at most by deliveries in keysets it does not name
  const asked = {};
  const w = arriveWorld({ here: 'https://home.test', deps: { tillKeysAsked: asked, keysetUnit: () => undefined, tillKeysAnswered: () => (g) => g } });
  await w.T.tillArriveOne(w.pass.id, JSON.stringify(w.body));
  await w.T.tillArriveOne(w.pass.id, JSON.stringify(Object.assign({}, w.body, { proofs: [{ id: '00bad', amount: 8, secret: 's2', C: 'c' }] })));
  ok(w.calls.mintLoad.length === 1 && w.calls.kept === 1, 'POS-H8 two forged deliveries in a minute: the mint is asked once, the second kept unchecked', JSON.stringify(w.calls));
});

/* ---- POS-L1: a till invoice claimed late, at another mint, is not raised as PAYMENT RECEIVED --------------------- */
test('POS-L1', () => {
  const r15 = wallet('15-receiving.js');
  const at = r15.indexOf('var said = function (got, more)');
  ok(at > 0 && /entry\.lockPub \? \{ till: true \} : \{\}/.test(r15.slice(at, at + 1500)), 'POS-L1 a till invoice’s claim says it is the till’s');
  ok(app('06-wallet-boot-and-restore.js').indexOf('c.away && c.awayAt && !(c.till && !this.state.till) &&') > 0, 'POS-L1 and the page raises no PAYMENT RECEIVED for it outside the till');
});

/* ---- NET-M1 (POS-M1): each till check of a token on a circuit of its own ------------------------------------------- */
test('NET-M1', () => {
  const t = wallet('08d-till.js');
  /* (a fresh label, or since b30/speed a label of that payment's own, named by its pieces: never one word for every customer) */
  ok(!/onCircuit\([^)]*'till:check'\s*\)/.test(t) && /onCircuit\(dw, (?:''|'till:check:' \+ FoxyWallet\.piecesFingerprint\(list\))\)/.test(fnSrc(t, 'tillAccept')),
     'NET-M1 a till’s check of a token asks on a circuit of its own');
  const labels = new Set();
  const C = lift(wallet('03-seed-counters-logs.js'), ['circuitFor', 'newCircuitLabel'], { circuitByKey: {}, circuitKeys: [], hexOf: (b) => Buffer.from(b).toString('hex'), window: { crypto: globalThis.crypto } });
  for (let i = 0; i < 5; i++) labels.add(C.circuitFor(''));
  ok(labels.size === 5, 'NET-M1 and an empty key is a new circuit each time');
});

/* ---- DEP-T5, POS-M2 part 2: the Ecash ID's inbox and a till's tips are not opened or sent in the same moment --------- */
test('DEP-T5 POS-M2', async () => {
  const R = new Function('return class { ' + methodSrc(app('12-receive.js'), 'inboxWake') + (app('12-receive.js').indexOf('cidWakeWait()') > 0 ? methodSrc(app('12-receive.js'), 'cidWakeWait') : '')
    // (the wait is decided as Foxy comes back, before the unlock: `inboxWakeArm`, outside review of Build 31 M1)
    + methodSrc(app('12-receive.js'), 'inboxWakeArm') + methodSrc(app('12-receive.js'), 'inboxWakeStop')
    + (/^  inboxWakeEnd\(/m.test(app('12-receive.js')) ? methodSrc(app('12-receive.js'), 'inboxWakeEnd') : '') + ' }')();
  const r = new R();
  const order = [];
  global.window = { FoxyWallet: { tillPasses: () => [{ id: 'x' }] }, crypto: globalThis.crypto };
  /* Which inbox waits changed in Build 30 (the keeper): with a till's screen open the Ecash ID's waits, as before; with none,
   * the till's inbox waits and the Ecash ID's opens at once (tests/return-speed.js holds that half). The guard is the same:
   * never both in the same moment. */
  r.state = { till: { role: 'keeper' } };
  r.syncInbox = () => {}; r.tillWake = (after) => order.push('till' + (after ? ' later' : '')); r.cidWake = () => order.push('cid');
  r.inboxWake();
  ok(order.join() === 'till' && !!r._cidWakeT, 'DEP-T5 a phone with cashier codes and a till open opens its Ecash ID’s inbox later, not with the till’s', order.join());
  clearTimeout(r._cidWakeT);
  order.length = 0; r.state = { till: null }; r.inboxWake();
  ok(order.join() === 'till later,cid' && !r._cidWakeT && !!r._tillListenT, 'DEP-T5 with no till open, the till’s inbox waits instead', order.join());
  r.inboxWakeStop();
  const w = r.cidWakeWait ? (() => { const v = []; for (let i = 0; i < 50; i++) v.push(r.cidWakeWait()); return v; })() : [];
  ok(w.length && w.every((x) => x >= 5000 && x <= 60000) && new Set(w).size > 5, 'DEP-T5 between 5 and 60 seconds, at random');
  global.window.FoxyWallet.tillPasses = () => [];
  order.length = 0; r.inboxWake();
  ok(order.join() === 'till,cid', 'DEP-T5 with no till codes, the Ecash ID’s inbox opens at once as before', order.join());
  // tips: sent 5 to 60 seconds after they are due, not at once
  const T = lift(wallet('08f-till-tips.js'), ['tipRunSoon', 'tipSoonMs'].filter((n) => { try { fnSrc(wallet('08f-till-tips.js'), n); return true; } catch (e) { return false; } }),
    { CID_TESTS: false, tipSoonT: null, FoxyWallet: {}, window: { crypto: globalThis.crypto }, tipRun: () => Promise.resolve(), setTimeout: (f, ms) => { T_ms.push(ms); return 1; } });
  const T_ms = [];
  T.tipRunSoon();
  ok(T_ms.length === 1 && T_ms[0] >= 5000 && T_ms[0] <= 60000, 'POS-M2 a tip waits 5 to 60 seconds before it is sent', JSON.stringify(T_ms));
});

/* ---- POS-H14: WORK THE TILL? names every mint the code takes ------------------------------------------------------- */
test('POS-H14', () => {
  const C = new Function('return class { ' + methodSrc(app('26m-till.js'), 'tillJoinAsk') + ' }')();
  const c = new C();
  const cards = [];
  const pass = { id: 'abcdef0123456789', mint: 'https://a.test', mints: ['https://a.test', 'https://b.test/', 'https://c.test'], exp: Math.floor(Date.now() / 1000) + 3600 };
  global.window = { FoxyWallet: { tillDecode: () => pass, tillPasses: () => [], tillCashier: () => null } };
  c.blockedCard = (k, o) => cards.push([k, o]); c.tillExpiresText = () => 'soon'; c.state = {};
  c.tillJoinAsk('https://getfoxy.io/till#x');
  const card = (cards.find((x) => x[0] === 'tillJoin') || [])[1] || {};
  ok(/^a\.test, b\.test, c\.test\n/.test(String(card.reason)), 'POS-H14 WORK THE TILL? names every mint of the code', JSON.stringify(card.reason));
});

/* ---- POS-H11: a till sale's tip and give-it-back words on the keeper's own HISTORY ------------------------------------ */
test('POS-H11', () => {
  const m = app('26m-till.js');
  const has = (n) => { try { methodSrc(m, n); return true; } catch (e) { return false; } };
  const C = new Function('return class { ' + ['tillRowWords', 'tillSaleRowText'].filter(has).map((n) => methodSrc(m, n)).join('\n')
    + methodSrc(app('26p-till-tips.js'), 'tillTipRowText') + ' }')();
  const c = new C();
  c.tillRole = () => ''; c.unitFigure = (n, u) => (u === 'usd' ? '$' + (n / 100).toFixed(2) : n + ' sats');
  const words = c.tillRowWords ? c.tillRowWords({ till: true, sats: 1200, tillTip: 200, tillTipUnit: 'sat' }) : '';
  const back = c.tillRowWords ? c.tillRowWords({ till: true, sats: 500, tillNotSale: true }) : '';
  const theirs = c.tillRowWords ? c.tillRowWords({ till: true, forKeeper: true, sats: 500, tillNotSale: true }) : 'x';
  ok(words === 'sale 1000 sats \u00b7 tip 200 sats' && back === 'not a sale, give it back' && theirs === '',
    'POS-H11 out of the till, a keeper’s sale row says its tip and a no-sale says give it back', JSON.stringify([words, back, theirs]));
  ok(/this\.tillRowWords\(t\)\) \? this\.tillRowWords\(t\)/.test(app('26-render-history-and-contacts.js')), 'POS-H11 HISTORY’s row shows them');
});

/* An app object with `methods` of the app's files, every other method it calls answering '' (or {} for `money`). */
function appWith(methods, own) {
  const src = methods.map(([f, n]) => methodSrc(app(f), n)).join('\n');
  const C = new Function('return class { ' + src + ' }')();
  const o = Object.assign(new C(), own || {});
  return new Proxy(o, { get: (t, k) => (k in t ? t[k] : (typeof k === 'string' ? (k === 'money' ? () => ({ main: '', sub: '' }) : () => '') : undefined)) });
}

/* ---- POS-M5: the keeper's till lists no personal receives, and a cashier's stranded row says so ------------------ */
// (THIS SESSION names a row as its HISTORY card does since 2026-11-27, `rowTitle`: each till below is given it)
test('POS-M5', () => {
  const now = Date.now();
  const row = (x) => Object.assign({ dir: 'in', atMs: now, sats: 10, time: 'now', name: 'x', hash: 'h' + Math.random() }, x);
  const keeper = appWith([['26m-till.js', 'tillHistory'], ['26m-till.js', 'tillSaleRowText'], ['16-history-lists.js', 'rowTitle']], { tillRole: () => 'keeper', tillMintsNow: () => [] });
  const k = keeper.tillHistory({ s: { till: { since: now - 1000 }, history: [{ label: 'TODAY', items: [row({ name: 'sale' }), row({ name: 'alice', ownWay: true })] }] }, sc: {} });
  const names = JSON.stringify(k).match(/"name":"[^"]*"/g) || [];
  ok(names.some((n) => /sale/.test(n)) && !names.some((n) => /alice/.test(n)), 'POS-M5 the keeper’s till lists its sales, not a payment to its own Ecash ID', JSON.stringify(names));
  ok(/ownWay: !!t\.cid \|\|/.test(app('16-history-lists.js')) && /tillStranded: !!t\.tillStranded/.test(app('16-history-lists.js')), 'POS-M5 HISTORY’s rows carry both marks');
  const cashier = appWith([['26m-till.js', 'tillHistory'], ['26m-till.js', 'tillSaleRowText'], ['16-history-lists.js', 'rowTitle']], { tillRole: () => 'cashier', tillMintsNow: () => [] });
  const c = cashier.tillHistory({ s: { till: { since: now - 1000 }, history: [{ label: 'TODAY', items: [row({ till: true, tillStranded: true })] }] }, sc: {} });
  ok(/NOT SENT · KEPT FOR THE KEEPER/.test(JSON.stringify(c)) && !/SENDING…/.test(JSON.stringify(c)), 'POS-M5 a cashier’s stranded row says it was not sent and is kept, not SENDING…');
  const cRow = (((c.groups || c.history || [])[0] || {}).items || [])[0] || JSON.parse((JSON.stringify(c).match(/\{"name"[^{}]*\}/) || ['{}'])[0]);
  ok(cRow.tileBg === 'var(--btc-ink)' && cRow.stroke === 'var(--btc-ink)', 'POS-M5 and its tile is amber, as a row still waiting, not green', JSON.stringify({ tile: cRow.tileBg, stroke: cRow.stroke }));
});

/* ---- POS-M7 part 2: no SET DEFAULT in a till's NETWORK sheet ------------------------------------------------------- */
test('POS-M7', () => {
  let rows = [];
  const a = appWith([['12-receive.js', 'chooseRail']], {
    state: { till: { role: 'keeper' }, invoice: '' }, ocCan: () => false, ocReceiveBlocked: () => false, walletNow: () => 'sat',
    chooseFrom: (t, f) => { rows = f(); }, toast: () => {},
  });
  global.window = { FoxyWallet: { amountOf: () => 0, defaultRail: () => 'LIGHTNING' } };
  a.chooseRail('LIGHTNING', () => {});
  ok(rows.length > 0 && rows.every((r) => !r.makeDefault && !r.isDefault), 'POS-M7 in a till, NETWORK offers no SET DEFAULT', JSON.stringify(rows.map((r) => [r.label, !!r.makeDefault, r.isDefault])));
});

/* ---- POS-M8: clearing history keeps the rows of payments still arriving and of tips still to send; dollar change owed */
test('POS-M8', () => {
  const t = wallet('20-helpers.js');
  const at = t.indexOf('_historyAfterClear: function () {');
  const end = t.indexOf('\n    },', at);
  const body = t.slice(at + '_historyAfterClear: function () {'.length, end);
  const store = {
    'foxy.txmeta': {}, 'k.log': [
      { hash: 'req-abc', dir: 'in', sats: 50, settled: false, state: 'pending', mint: 'https://m.test' },
      { hash: 'sale-1', dir: 'in', sats: 100, settled: true, state: 'success', mint: 'https://m.test' },
      { hash: 'other', dir: 'in', sats: 7, settled: true, state: 'success', mint: 'https://m.test' }],
    'k.jobs': [{ id: 'tip1', sale: 'sale-1', state: 'due' }],
  };
  const deps = { load: (k, d) => (k in store ? store[k] : d), K: { outtok: 'k.outtok', log: 'k.log', held: 'k.held', melting: 'k.melting', topUpFees: 'k.fees', tillTipJobs: 'k.jobs' },
    unitOf: (u) => u, piles: () => [{ mint: 'https://m.test', unit: 'sat' }], proofs: () => [{ amount: 107 }], sumProofs: (ps) => ps.reduce((n, p) => n + p.amount, 0),
    recordUnit: () => 'sat', mintUrl: 'https://m.test', satsOf: (x) => Number(x) || 0, rateNow: () => 0, unclaimed: () => ({ abc: { amount: 50 } }) };
  const f = new Function(...Object.keys(deps), 'return function () {' + body + '\n};')(...Object.values(deps));
  const out = f();
  const hashes = out.log.map((e) => e.hash);
  ok(hashes.indexOf('req-abc') >= 0 && hashes.indexOf('sale-1') >= 0 && hashes.indexOf('other') < 0,
    'POS-M8 a cleared history keeps the row of a payment still arriving and of a sale whose tip is still to send', JSON.stringify(hashes));
  const open = out.log.find((e) => e.memo === 'opening') || {};
  ok(open.sats === 7, 'POS-M8 and its opening row is what the kept rows leave of what is held', JSON.stringify(open));
  // the dollar books say change owed, as the bitcoin books do
  const a = appWith([['16-history-lists.js', 'histAuditUsd']], { state: { history: [{ items: [{ dir: 'out', unit: 'usd', amount: 500, changeState: 'owed', changeAmount: 75 }] }], balUsdCents: 0 },
    arrivingBucket: () => ({ byHash: new Map(), amount: 0, count: 0 }), meltingIn: () => 0 });
  global.window = { FoxyWallet: {} };
  const r = a.histAuditUsd();
  ok(r.dueChange === 75 && r.dueCount === 1 && r.flagged.size === 1, 'POS-M8 the dollar books say change still owed', JSON.stringify([r.dueChange, r.dueCount]));
});

/* ---- POS-M9: offline on a run-out dollar invoice, a stale paid title, tips at a mint with no lock -------------------- */
test('POS-M9', () => {
  const a = appWith([['12-receive.js', 'recvRequote']], { state: { recvExpiresAt: 1, recvRail: 'LIGHTNING' }, offlineNow: () => true, _invoiceRun: 3, _requoting: false });
  a.setState = function (x) { this.state = Object.assign({}, this.state, x); };
  global.window = { FoxyWallet: {} };
  a.recvRequote(3);
  ok(a.state.recvRail === 'CASHU' && a.state.recvExpiresAt === null, 'POS-M9 a dollar invoice run out offline: the screen goes to the Cashu request', JSON.stringify(a.state));
  ok(/paidSays: '', paidPlace: null/.test(methodSrc(app('24-render-receive-and-send.js'), 'paidDismiss')), 'POS-M9 PAID dismissed forgets its title');
  const T = lift(wallet('08f-till-tips.js'), ['tillTipsSet'], {
    tipsCheck: (t) => t, tillKeeperNow: () => ({ mints: ['https://nolock.test'] }), mintUrl: 'https://nolock.test',
    tillMintLocks: () => false, hostOf: (m) => m.replace(/^https:\/\//, ''), mustSave: () => {}, K: {}, console: { log() {} },
  });
  let threw = '';
  try { T.tillTipsSet({ on: true, to: 'one', ids: [] }); } catch (e) { threw = e.message; }
  let self = true;
  try { T.tillTipsSet({ on: true, to: 'self' }); } catch (e) { self = false; }
  ok(/nolock\.test does not lock payments/.test(threw) && self, 'POS-M9 tips to an Ecash ID are refused at a mint with no lock; kept by the keeper they are not', threw);
});

/* ---- POS-M10: a sale found by its invoice's hash, its QUICK CODE in THIS SESSION, a late token held to the code's unit */
test('POS-M10', () => {
  const t = wallet('20-helpers.js');
  const at = t.indexOf('findPayment: function (text) {');
  const body = t.slice(at + 'findPayment: function (text) {'.length, t.indexOf('\n    },', at));
  const sale = 'ab'.repeat(32);
  const deps = { load: (k, d) => (k === 'k.log' ? [{ hash: 'till-1', dir: 'in', saleHash: sale }, { hash: 'x', dir: 'in' }] : d), K: { log: 'k.log' },
    hexOf: (b) => Buffer.from(b).toString('hex'), sha256: () => [0], bytesOfHex: () => [], invoicePaymentHash: () => '', wordsAsked: () => '',
    wordsOf: () => '', wordsInputOf: () => null, FoxyWallet: { classify: () => '' }, piecesOfText: () => [], piecesFingerprint: () => '' };
  const f = new Function(...Object.keys(deps), 'return function (text) {' + body + '\n};')(...Object.values(deps));
  const r = f(sale);
  ok(r.hits.length === 1 && r.hits[0].hash === 'till-1', 'POS-M10 a payment hash finds the keeper’s row of the sale its cashier says it paid', JSON.stringify(r.hits));
  const L = lift(wallet('08d-till.js'), ['tillLateFor'], { tillSaleAddress: () => 'nprofile1x', tillMintList: (m) => m });
  const late = L.tillLateFor({ pass: 'p', exp: 1, cm: ['https://m.test'], pu: 'usd' }, 'https://m.test', null, 0);
  const old = L.tillLateFor({ pass: 'p', exp: 1, cm: ['https://m.test'] }, 'https://m.test', null, 0);
  ok(late && late.unit === 'usd' && old && old.unit === 'both', 'POS-M10 a late token is held to the unit its code took', JSON.stringify([late && late.unit, old && old.unit]));
  ok(/row\.pu = pass\.unit/.test(fnSrc(wallet('08d-till.js'), 'tillIssuedKeep')), 'POS-M10 a sale’s note keeps what its code took');
  const keeper = appWith([['26m-till.js', 'tillHistory'], ['26m-till.js', 'tillSaleRowText'], ['16-history-lists.js', 'rowTitle'], ['16-history-lists.js', 'txWhoPlain']], { tillRole: () => 'cashier', tillMintsNow: () => [] });
  // (the row as `loadHistory` makes it: its `whoPlain` from `txWhoPlain`, which HISTORY's card reads too)
  const plain = keeper.txWhoPlain({ dir: 'in', till: true, memo: 'till' }, {});
  ok(plain === true, 'POS-M10 HISTORY too names a till’s own sale (memo "till") by its QUICK CODE', String(plain));
  const h = keeper.tillHistory({ s: { till: { since: 0 }, history: [{ label: 'TODAY', items: [{ dir: 'in', till: true, atMs: 1, name: 'till', whoPlain: plain, quick: 'apple bear cat', time: 'now' }] }] }, sc: {} });
  ok(/"name":"apple bear cat"/.test(JSON.stringify(h)), 'POS-M10 THIS SESSION names a till row by its QUICK CODE');
});

/* ---- POS-L3: working offline by choice draws the offline slash; the docs say eight in use, forty kept ---------------- */
test('POS-L3', () => {
  const h = app('23-render-home-and-amount.js');
  ok(/keptOffline \? 'kept'/.test(methodSrc(h, 'torBannerVals')) && /\(st === 'noNet' \|\| st === 'kept'\) \? 'offline'/.test(methodSrc(h, 'shieldVals')),
    'POS-L3 working offline by choice is the shield’s offline slash, not CANNOT CONNECT’s exclamation');
  const money = read('docs/MONEY.md');
  ok(money.indexOf('Eight codes at most, live or ended') < 0 && /forty kept at most \(`TILL_PASSES_MAX`\)/.test(money), 'POS-L3 MONEY.md says eight in use and forty kept');
  ok(read('build/wallet/21b-till.js').indexOf('this answers that one again, for every cashier') < 0, 'POS-L3 the till’s API words say every call makes a new code');
});

/* ---- SPL-H10: a split's share paid while the till is open is not the shop's, and does not take the till's screen ---- */
test('SPL-H10', () => {
  const k = appWith([['26m-till.js', 'tillHistory'], ['26m-till.js', 'tillSaleRowText'], ['16-history-lists.js', 'rowTitle']], { tillRole: () => 'keeper', tillMintsNow: () => [] });
  global.window = { FoxyWallet: { splitPending: () => ({ rows: [{ hash: 'req-sp1' }] }) } };
  const h = k.tillHistory({ s: { till: { since: 0 }, history: [{ label: 'TODAY', items: [
    { dir: 'in', atMs: 1, name: 'sale', hash: 'inv1', time: 'now' },
    { dir: 'in', atMs: 1, name: 'shareA', hash: 'req-sp1', time: 'now' },
    { dir: 'in', atMs: 1, name: 'shareB', hash: 'inv9', memo: 'Split 2 of 4', time: 'now' }] }] }, sc: {} });
  const j = JSON.stringify(h);
  ok(/"name":"sale"/.test(j) && !/shareA|shareB/.test(j), 'SPL-H10 the till’s THIS SESSION leaves out a bill split’s shares', j.match(/"name":"[^"]*"/g));
  ok(/this\.state\.spFromWaiting && !this\.state\.till\)/.test(app('12-receive.js')), 'SPL-H10 a share paid over the till does not open the split’s screen');
});

(async () => {
  for (const [name, fn] of cases) {
    try { await fn(); } catch (e) { ok(false, name + ' ran', (e && e.stack) || e); }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
