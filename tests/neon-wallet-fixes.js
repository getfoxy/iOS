'use strict';
/* neon-wallet-fixes.js — the shared wallet's neon audit highs and mediums fixed for build 3 that a whole payment does not reach
 * easily, each run against its own source pulled out of build/wallet (as tests/lowsa-till.js does) with small stand-ins, or on
 * the real joined wallet where the stand-ins would hide the point.
 *
 *     node tests/neon-wallet-fixes.js
 *     NEON_AT=<commit> node tests/neon-wallet-fixes.js     (the lifted cases against the sources at that commit: they fail there)
 *
 *   HIGH-04  a delivery to an ID locked to a key no ANY WALLET request names is not taken without the walk's hourly limit
 *   HIGH-07  a refund is judged short by what it comes to net of the mint's fee, and when it is in more pieces than one swap takes
 *   HIGH-08  a token's change note is answered only by the request made last, never an older smaller one left open
 *   HIGH-09  a tip job is written 'sending' before its payment; a kill inside it never sends it twice
 *   HIGH-12  a card delivery naming the same piece twice is refused
 *   MED-03   a waiting row whose piece's secret is "toString" does not make every later token read as held already
 *   MED-04   a held melt the mint reads UNPAID, its inputs spent, is not given back
 *   MED-05   a PIN the store would not write is not said to be set
 *   MED-08   a conversion quoted with no market price is marked to warn
 *   MED-16   a cleared history adds up with a locked payment still waiting
 *   MED-22   a random lock key from before keys came from the seed is never pushed out by newer rows
 * And the review of b32/wallet (2026-11-26):
 *   F1  a sale made before END and first read inside the code's listen week passes its tip; after that week, none
 *   F3  ANY WALLET rows are spared only while their listen lives, and spared rows do not count toward the 500: a year of
 *       them never pushes out a change row a minute old (P4)
 *   F4  change is answered only by the request made last over every unit and mint (P3); and, where the app says which
 *       requests its screen shows (`_requestsOnScreen`, 12-receive.js `requestsOnScreen`), only when that one is on screen:
 *       a stale request alone, its screen closed, makes none (backlog 492)
 *   F5  a tip job whose payment is still 'making' in the outbox stays 'sending' (P2)
 *   F7  a waiting row set aside (`row.aside`, b31/crit-fixes) is never handed on offline
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a case never finished'); process.exit(2); }, 240000).unref();

const read = (rel) => (process.env.NEON_AT
  ? require('child_process').execFileSync('git', ['show', process.env.NEON_AT + ':' + rel], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 })
  : fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const W = {};
const wallet = (f) => W[f] || (W[f] = read('build/wallet/' + f));
// a function's source by its name: from `function name(` to the closing brace at the same indent
function fnSrc(text, name) {
  const m = new RegExp('^([ \\t]*)function ' + name + '\\s*\\(', 'm').exec(text);
  if (!m) throw new Error('no function ' + name);
  const end = text.indexOf('\n' + m[1] + '}', m.index);
  return text.slice(m.index, end + m[1].length + 2);
}
// an object method `name: function (...) { ... }`, braces matched, as a function expression
function methodSrc(text, name) {
  const i = text.indexOf(name + ': function');
  if (i < 0) throw new Error('no method ' + name);
  let k = text.indexOf('{', i), d = 0;
  for (; k < text.length; k++) { if (text[k] === '{') d++; else if (text[k] === '}') { d--; if (!d) break; } }
  return text.slice(text.indexOf('function', i), k + 1);
}
/* The functions `names` of `text`, every name they use that `deps` does not give answered by a do-nothing function (globals
 * stay globals). */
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
const tick = async (n) => { for (let i = 0; i < (n || 50); i++) await new Promise((r) => setImmediate(r)); };

function lifted() {
  // ---- HIGH-04 ----
  {
    const rows = { 'cid-any-ab12cd34': { pub: '02aa' }, 'card-refund-1': { pub: '02bb' }, 'req-9': { pub: '02cc' } };
    const T = liftAuto(wallet('08e-cashu-id.js'), ['cidPoolNamed'], { lockKeys: () => rows, lockPubOf: (r) => r.pub, CID_ANY: 'cid-any-' });
    ok(T.cidPoolNamed('02aa') === true, 'HIGH-04 a key an ANY WALLET request names is named');
    ok(T.cidPoolNamed('02bb') === false && T.cidPoolNamed('02cc') === false,
      'HIGH-04 a card refund key or an old request key is not: a delivery to it waits on the walk, five an hour');
  }
  // ---- HIGH-07 ----
  {
    const proofsOf = (n, each) => Array.from({ length: n }, (_, i) => ({ id: '00ab', amount: each, secret: 's' + i, C: '02' }));
    let list = [];
    const T = liftAuto(wallet('07-request-delivery.js'), ['checkRefund'], {
      FoxyWallet: { tokenInfo: () => ({ proofs: list, unit: 'sat', mint: 'https://m.test' }) },
      unitOf: (u) => u || 'sat', satsOf: (x) => Number(x) || 0, repeatedProof: () => false, addedToProof: () => false, wrongUnitPieces: () => [],
      wallet: { maxArrayLength: 100 }, mintOf: () => 'https://m.test', canonicalMint: (x) => x, lockKeys: () => ({ 'change-r1': { pub: '02k' } }),
      lockPubOf: (r) => r.pub, onlyLockedTo: () => true, takenAnyBefore: () => false, heldAlready: () => '', mintSigned: () => true,
      // 100 ppk, as a fee mint charges: a sat per ten pieces, rounded up
      swapFeeFor: (w, l) => Math.ceil(l.length * 100 / 1000), mintArrayCap: (w) => Number(w && w.maxArrayLength) || 500,
    });
    list = proofsOf(10, 100);
    const whole = T.checkRefund('t', 'r1', 1000, 'sat');
    ok(whole.ok && whole.short === false, 'HIGH-07 a refund of 1,000 in ten pieces for 1,000 paid is whole', JSON.stringify(whole));
    list = proofsOf(99, 10).concat(proofsOf(1, 10));
    const dust = T.checkRefund('t', 'r1', 1000, 'sat');
    ok(dust.ok && dust.short === false, 'HIGH-07 the same in 100 pieces of 10 costs 10 at a 100 ppk mint, within the allowance', JSON.stringify(dust));
    list = proofsOf(500, 2);
    const fine = T.checkRefund('t', 'r1', 1000, 'sat');
    ok(fine.ok && fine.short === true, 'HIGH-07 1,000 in 500 pieces of 2 is short: 50 of it is the mint’s fee, and it is more pieces than one swap', JSON.stringify(fine));
  }
  // ---- HIGH-08 ----
  {
    const M = 'https://m.test';
    const openRequests = {};
    const src = methodSrc(wallet('19-bill-split.js'), 'changeAskOpen');
    const f = new Function('openRequests', 'canonicalMint', 'recordUnit', 'amountOfRecord', 'tillPricedOf', 'tillNearPrice', 'OPEN_REQUEST_MS',
      'return (' + src + ');')(openRequests, (x) => x.replace(/\/+$/, ''), (o) => o.unit, (o) => o.amount, () => false, () => false, 3600e3);
    openRequests.old = { amount: 100, unit: 'sat', mint: M, at: Date.now() - 20 * 60e3, purpose: 'receive' };
    openRequests.now = { amount: 1000, unit: 'sat', mint: M, at: Date.now() - 30e3, purpose: 'receive' };
    ok(f(100, M) === '', 'HIGH-08 a full-price token naming an older, smaller request still open makes no change: the request on screen asks 1,000', f(100, M));
    ok(f(1000, M) === 'now', 'HIGH-08 one naming the request made last does');
    openRequests.s0 = { amount: 300, unit: 'sat', mint: M, at: Date.now() - 10e3, purpose: 'split:b7:0' };
    openRequests.s1 = { amount: 200, unit: 'sat', mint: M, at: Date.now() - 9e3, purpose: 'split:b7:1' };
    ok(f(300, M) === 's0' && f(200, M) === 's1', 'HIGH-08 every share of the bill made last answers for its own amount');
    // P3: the request on screen in dollars, a stale 100-sat one at the same mint
    Object.keys(openRequests).forEach((k) => delete openRequests[k]);
    openRequests.stale = { amount: 100, unit: 'sat', mint: M, at: Date.now() - 20 * 60e3, purpose: 'receive' };
    openRequests.usd = { amount: 500, unit: 'usd', mint: M, at: Date.now() - 10e3, purpose: 'receive' };
    ok(f(100, M) === '', 'F4 the screen asks in dollars: a stale sat request at the same mint makes no change');
    // P3: the request on screen at another mint
    delete openRequests.usd;
    openRequests.away = { amount: 1000, unit: 'sat', mint: 'https://other.test', at: Date.now() - 10e3, purpose: 'receive' };
    ok(f(100, M) === '', 'F4 the screen asks at another mint: a stale request at the token’s mint makes no change');
    // a till that takes both currencies: the screen's dollar request and its sat twin, made a moment before it
    Object.keys(openRequests).forEach((k) => delete openRequests[k]);
    openRequests.tSat = { amount: 2000, unit: 'sat', mint: M, at: Date.now() - 11e3, purpose: 'receive', twin: 'tUsd' };
    openRequests.tUsd = { amount: 150, unit: 'usd', mint: M, at: Date.now() - 10e3, purpose: 'receive', twin: 'tSat' };
    ok(f(2000, M) === 'tSat', 'F4 the sat twin of the request on screen still answers');
    // backlog 492: the app says what its screen shows
    globalThis.FoxyWallet = { _requestsOnScreen: () => ['tUsd'] };
    ok(f(2000, M) === 'tSat', '492 the screen shows the dollar request: its sat twin answers');
    Object.keys(openRequests).forEach((k) => delete openRequests[k]);
    openRequests.stale = { amount: 100, unit: 'sat', mint: M, at: Date.now() - 20 * 60e3, purpose: 'receive' };
    globalThis.FoxyWallet = { _requestsOnScreen: () => [] };
    ok(f(100, M) === '', '492 a stale request alone, with no request on screen: no change made', f(100, M));
    globalThis.FoxyWallet = { _requestsOnScreen: () => ['other'] };
    ok(f(100, M) === '', '492 a stale request alone, another on screen: no change made', f(100, M));
    globalThis.FoxyWallet = { _requestsOnScreen: () => ['stale'] };
    ok(f(100, M) === 'stale', '492 the same request on screen: it answers');
    // what the receive screen's SCAN saw as it scanned, before it closed (`receiveToken`'s `onScreen`): over what the hook says now
    globalThis.FoxyWallet = { _requestsOnScreen: () => [] };
    ok(f(100, M, ['stale']) === 'stale', '492 scanned on the screen that showed it (the screen closed since): it answers');
    ok(f(100, M, []) === '', '492 scanned with no request on screen: no change made');
    globalThis.FoxyWallet = { _requestsOnScreen: () => { throw new Error('no screen'); } };
    ok(f(100, M) === '', '492 an app that cannot say: no change made', f(100, M));
    delete globalThis.FoxyWallet;
    ok(f(100, M) === 'stale', '492 a page with no app hook (a browser, a test): as before');
    // and the app's side: the ids of the requests its receive screen holds (`_creqs`), none for one still being made
    const appSrc = read('build/foxy-app.js');
    const at = appSrc.indexOf('\n  requestsOnScreen() {');
    ok(at >= 0, '492 the app has requestsOnScreen');
    if (at >= 0) {
      let k = appSrc.indexOf('{', at), d = 0;
      for (; k < appSrc.length; k++) { if (appSrc[k] === '{') d++; else if (appSrc[k] === '}') { d--; if (!d) break; } }
      const m = new Function('window', 'return ({' + appSrc.slice(at + 3, k + 1) + '}).requestsOnScreen;')({
        FoxyWallet: { decodeRequest: (t) => (t === 'bad' ? null : { id: 'id-' + t }) },
      });
      const shown = m.call({ _creqs: { a: { text: 'x' }, b: { making: true }, c: { text: 'y' }, d: { text: 'bad' } } });
      ok(JSON.stringify(shown) === '["id-x","id-y"]', '492 the app names the requests on its screen', JSON.stringify(shown));
      ok(JSON.stringify(m.call({})) === '[]', '492 and none with no receive screen');
      ok(/_requestsOnScreen = \(\) => this\.requestsOnScreen\(\)/.test(appSrc), '492 the app hands the wallet its hook');
      const scanAt = appSrc.indexOf('\n  scanTokenToReceive() {');
      const scanSrc = appSrc.slice(scanAt, appSrc.indexOf('\n  }\n', scanAt));
      ok(/const onScreen = this\.requestsOnScreen \? this\.requestsOnScreen\(\) : undefined;\s*W\.scan\([\s\S]*this\.closeReceive\(\);[\s\S]*W\.receiveToken\(t, \{ now: true, onScreen \}\)/.test(scanSrc),
        '492 the receive screen\u2019s SCAN names its requests as it is pressed, before the camera and the close, and hands them to receiveToken');
      ok(/changeAskOpen\(noted\.asked, intoMint, opts && Array\.isArray\(opts\.onScreen\) \? opts\.onScreen : undefined\)/.test(wallet('19-bill-split.js')),
        '492 receiveToken passes them to changeAskOpen');
    }
  }
  // ---- HIGH-09 ----
  {
    const store = { jobs: [], outbox: [] };
    const sent = [];
    let answer = null;
    const T = liftAuto(wallet('08f-till-tips.js'), ['tipJobRows', 'tipJobAmend', 'tipSendingSettle', 'tipOne', 'tipFail'], {
      K: { tillTipJobs: 'jobs', log: 'log' }, CID_HEX33: /^0[23][0-9a-f]{64}$/,
      load: (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d),
      save: (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); return true; },
      mustSave: (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); },
      cidOutboxRows: () => store.outbox, wallet: {}, routeOpen: () => true, mintUrl: 'https://m.test', canonicalMint: (x) => x,
      tipUnitNow: (r) => ({ unit: r.unit }), tipSaid: (n) => String(n), tipChanged: () => {}, amendTx: () => {}, TIP_GIVE_UP_MS: 7 * 864e5,
      TIP_TRIES_MAX: 10, console: { log() {}, warn() {} }, tipSendingNow: {},
      FoxyWallet: { cashuIdPay: (cid, amount, o) => { sent.push(amount); return new Promise((r) => { answer = r; }); } },
    });
    const cid = '02' + 'ab'.repeat(32);
    store.jobs = [{ id: 'j1', cid, name: 'Ben', unit: 'sat', mint: 'https://m.test', amount: 40, sale: 'sale-1', at: Date.now(), tries: 0, state: 'due' }];
    const p = T.tipOne(store.jobs[0]);
    ok(store.jobs[0].state === 'sending' && sent.length === 1, 'HIGH-09 the job says sending before its payment goes', JSON.stringify(store.jobs[0]));
    // killed here: the payment began (the ID's outbox names it) and its answer never came
    store.outbox = [{ id: 'o1', contact: cid, tillTipTo: 'Ben', tillTipSale: 'sale-1', hash: 'token-o1', sentAt: null }];
    T.tipSendingSettle();
    ok(store.jobs[0].state === 'sending', 'HIGH-09 a job still being sent in this run is left alone');
    if (answer) answer({ hash: 'token-o1', sent: true });
    return Promise.resolve(p).then(() => tick()).then(() => {
      ok(store.jobs[0].state === 'sent' && sent.length === 1, 'HIGH-09 its answer marks it sent', JSON.stringify(store.jobs[0]));
      // a relaunch over a job left 'sending': one with its payment in the outbox is sent, one with none is due again
      const T2 = liftAuto(wallet('08f-till-tips.js'), ['tipJobRows', 'tipJobAmend', 'tipSendingSettle', 'tipFail'], {
        K: { tillTipJobs: 'jobs', log: 'log' }, CID_HEX33: /^0[23][0-9a-f]{64}$/,
        load: (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d),
        save: (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); return true; },
        mustSave: (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); }, cidOutboxRows: () => store.outbox,
        tipSaid: (n) => String(n), tipChanged: () => {}, amendTx: () => {}, console: { log() {}, warn() {} }, tipSendingNow: {},
      });
      store.jobs = [
        { id: 'j2', cid, name: 'Ben', unit: 'sat', mint: 'https://m.test', amount: 40, sale: 'sale-1', at: Date.now(), state: 'sending' },
        { id: 'j3', cid, name: 'Ben', unit: 'sat', mint: 'https://m.test', amount: 40, sale: 'sale-2', at: Date.now(), state: 'sending' },
      ];
      store.outbox = [{ id: 'o1', contact: cid, tillTipTo: 'Ben', tillTipSale: 'sale-1', hash: 'token-o1', sentAt: null, state: 'out' },
        { id: 'o3', contact: cid, tillTipTo: 'Ben', tillTipSale: 'sale-3', hash: 'token-o3', sentAt: null, state: 'making', token: '' }];
      store.jobs.push({ id: 'j4', cid, name: 'Ben', unit: 'sat', mint: 'https://m.test', amount: 40, sale: 'sale-3', at: Date.now(), state: 'sending' });
      T2.tipSendingSettle();
      ok(store.jobs[0].state === 'sent' && store.jobs[1].state === 'due',
        'HIGH-09 after a kill: the tip whose payment was made is not sent again, the one never made is due again', JSON.stringify(store.jobs.map((j) => j.state)));
      ok(store.jobs[2].state === 'sending', 'F5 one whose payment is still being made waits for the outbox’s own recovery, not marked sent', store.jobs[2].state);
      store.outbox = [];
      T2.tipSendingSettle();
      ok(store.jobs[2].state === 'due', 'F5 and once that payment is dropped as never made, it is due again', store.jobs[2].state);
    });
  }
}

function liftedSync() {
  // ---- F1 ----
  {
    const tipped = [];
    const endedAt = Date.now() - 2 * 3600e3;
    const T = liftAuto(wallet('08d-till.js'), ['tillSaleFiled'], {
      tillPassById: () => ({ id: 'abcdef0123456789', tips: { on: true, to: 'one' }, endedAt, made: endedAt - 86400e3 }),
      tillTipParts: (j, r) => ({ tip: j.tip, base: j.base }), tipNonceTake: (p, n, h, b, t) => t, tillSaleMarks: () => ({}),
      TILL_LISTEN_AFTER_MS: 7 * 86400e3, TILL_CLOCK_SKEW_MS: 300e3, tillTipsOn: () => true, tipForward: (o) => tipped.push(o),
      amendTx: () => {}, console: { log() {}, warn() {} },
    });
    const sale = (arrived) => ({ pass: 'abcdef0123456789', tip: 20, base: 20, sum: 40, at: Math.floor((endedAt - 60e3) / 1000), arrived });
    T.tillSaleFiled(sale(endedAt + 3600e3), 'h1', { amount: 40 }, 'sat', 'https://m.test');
    ok(tipped.length === 1, 'F1 a sale made before END, first read an hour after it, passes its tip', JSON.stringify(tipped));
    T.tillSaleFiled(sale(endedAt + 8 * 86400e3), 'h2', { amount: 40 }, 'sat', 'https://m.test');
    ok(tipped.length === 1, 'F1 one first read after the code’s listen week passes none');
  }
  // ---- F3 (P4) ----
  {
    const rows = {};
    const live = [];
    for (let i = 0; i < 500; i++) { const id = i.toString(16).padStart(8, '0'); rows['cid-any-' + id] = { i, pub: '02aa', at: 1000 + i }; live.push({ id }); }
    rows['change-r1'] = { i: 9001, pub: '02bb', at: Date.now() - 60e3 };
    const store = { lk: rows };
    const T = liftAuto(wallet('07-request-delivery.js'), ['keepLockKey'], {
      lockKeys: () => JSON.parse(JSON.stringify(store.lk)), LOCK_KEYS_MAX: 500, LOCK_KEYS: 'lk', unclaimed: () => ({}),
      cidAnyKeys: () => live, lockPubOf: (r) => r.pub, mustSave: (k, v) => { store[k] = v; },
    });
    T.keepLockKey('change-r2', { i: 9002, pub: '02cc', at: Date.now() });
    ok('change-r1' in store.lk && 'change-r2' in store.lk, 'F3 500 ANY WALLET rows and a change row a minute old: a new row pushes nothing out', Object.keys(store.lk).length);
    // their listen gone (past its year): no longer spared, the oldest of them go first
    live.length = 0;
    T.keepLockKey('change-r3', { i: 9003, pub: '02dd', at: Date.now() });
    ok(Object.keys(store.lk).length === 500 && 'change-r1' in store.lk && 'change-r3' in store.lk && !('cid-any-00000000' in store.lk),
      'F3 rows whose listen has ended are held to the cap with the rest, oldest out first', Object.keys(store.lk).length);
  }
  // ---- F7 ----
  {
    const T = liftAuto(wallet('07-request-delivery.js'), ['lockedPieces', 'lockedProofsFlat'], {
      mintUrl: 'https://m.test', unitOf: (u) => u || 'sat', recordUnit: () => 'sat', amountOfRecord: (r) => r.amount, rowSwappedIn: () => false,
      unclaimed: () => ({ a1: { token: 't', amount: 64, aside: { at: 1, why: 'x' } } }),
      FoxyWallet: { tokenInfo: () => ({ mint: 'https://m.test', unit: 'sat', proofs: [{ amount: 64, secret: 's' }] }) },
      lockedProofs: (l) => l, handedOn: () => false, satsOf: (x) => Number(x) || 0, window: {},
    });
    ok(T.lockedPieces('sat').length === 0 && T.lockedProofsFlat('sat').length === 0, 'F7 a waiting row set aside is never offered to hand on offline');
  }
  // ---- HIGH-12 ----
  {
    const T = liftAuto(wallet('08j-card-delivery.js'), ['cdReadDrop'], {
      CD_BODY_MAX: 1e6, CD_TYPE: 'cd', CD_BOXES: 8, CD_ID: /^[0-9a-f]{8,64}$/, CD_SIG: /^[0-9a-f]{128}$/, CD_PIECES_MOST: 12,
      CD_HEX32: /^[0-9a-f]{64}$/, CD_HEX33: /^0[23][0-9a-f]{64}$/, cdNow: () => 1000000, cardDateMargin: () => 3600, cardHoldSecs: () => 86400 * 7,
      cdBox: () => ({ S: 'S' }), cdSigOk: () => true, canonicalMint: (x) => x, unitOf: (u) => u, sumProofs: (l) => l.reduce((n, p) => n + p.amount, 0),
      repeatedProof: (l) => new Set(l.map((p) => p.secret)).size !== l.length,
      cardSecretParts: () => ({ nonce: 'ab'.repeat(32), date: 1100000, all: true, key: '02' + 'cd'.repeat(32), refundKey: '03' + 'cd'.repeat(32) }),
      FoxyWallet: { tokenInfo: () => ({ mint: 'https://m.test', unit: 'sat', proofs: [{ amount: 64, secret: 'x' }, { amount: 64, secret: 'x' }] }) },
    });
    const body = JSON.stringify({ v: 1, type: 'cd', W: 3, j: 1, id: 'abcdef0123', D: 1100000, token: 't', sig: 'ab'.repeat(64) });
    const r = T.cdReadDrop(body, { 3: 'name' }, {});
    ok(!r.drop && /same piece/.test(String(r.why)), 'HIGH-12 a card delivery naming the same piece twice is refused, not counted as 128', JSON.stringify(r));
  }
  // ---- MED-03 ----
  {
    const T = liftAuto(wallet('07-request-delivery.js'), ['heldAlready'], {
      FoxyWallet: { tokenInfo: (t) => ({ proofs: [{ secret: t === 'row' ? 'toString' : 'fresh-1' }] }) },
      unclaimed: () => ({ r1: { token: 'row' } }),
    });
    ok(T.heldAlready('new') === '', 'MED-03 a row holding a piece whose secret is "toString" does not make a new token read as held', T.heldAlready('new'));
  }
  // ---- MED-08 ----
  {
    const src = wallet('16b-two-balances.js');
    ok(/spreadWarn: !\(market > 0\) \|\| !\(usdPerBtc > 0\) \|\| spread > 0\.02/.test(src),
      'MED-08 a conversion quoted with no market price, or no rate from the mint, is marked to warn, so an automatic one waits');
  }
  // ---- MED-16 ----
  {
    const t = wallet('20-helpers.js');
    const at = t.indexOf('_historyAfterClear: function () {');
    const body = t.slice(at + '_historyAfterClear: function () {'.length, t.indexOf('\n    },', at));
    const store = { 'foxy.txmeta': {}, 'k.log': [
      { hash: 'off-1', dir: 'in', sats: 50, settled: true, state: 'success', mint: 'https://m.test' },
      { hash: 'other', dir: 'in', sats: 107, settled: true, state: 'success', mint: 'https://m.test' }] };
    const deps = { load: (k, d) => (k in store ? store[k] : d),
      K: { outtok: 'k.outtok', log: 'k.log', held: 'k.held', melting: 'k.melting', topUpFees: 'k.fees', tillTipJobs: 'k.jobs', split: 'k.split' },
      unitOf: (u) => u, piles: () => [{ mint: 'https://m.test', unit: 'sat' }], proofs: () => [{ amount: 107 }], sumProofs: (ps) => ps.reduce((n, p) => n + p.amount, 0),
      recordUnit: () => 'sat', mintUrl: 'https://m.test', satsOf: (x) => Number(x) || 0, rateNow: () => 0,
      unclaimed: () => ({ x1: { amount: 50, hash: 'off-1' } }), arrivingNow: {}, rowSwappedIn: () => false, amountOfRecord: (r) => r.amount };
    const out = new Function(...Object.keys(deps), 'return function () {' + body + '\n};')(...Object.values(deps))();
    const sum = out.log.reduce((n, e) => n + (e.dir === 'in' ? e.sats : -e.sats), 0);
    ok(sum === 157, 'MED-16 after a clear the rows come to the balance (107 held and 50 waiting), not 50 short', JSON.stringify(out.log.map((e) => [e.hash, e.sats])));
  }
}

/* ---- on the real joined wallet ---- */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');
function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, opts.mint || {}); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.mint = () => mint;
  return ctx;
}

async function real() {
  // ---- MED-04 ----
  {
    const ctx = page({ mint: { meltPending: true } });
    noBooks(ctx, 'a mint that reads a melt UNPAID while it holds its inputs spent');
    const W = ctx.W;
    await W.connect('https://m.test', { remember: true });
    await W.claim((await W.invoice(3000, '', { unit: 'sat' })).hash);
    try { await W.pay('lnbc1000n1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq', () => {}); } catch (e) { /* PENDING */ }
    const after = await W.balanceSats();
    const held = JSON.parse(ctx.storage.getItem('foxy.cashu.melting') || '[]');
    const mint = ctx.mint();
    mint.melts[held[0].quote].state = 'UNPAID';
    held[0].at = Math.floor(Date.now() / 1000) - 200;
    ctx.storage.setItem('foxy.cashu.melting', JSON.stringify(held));
    await W.sweepMelts();
    const holds = JSON.parse(ctx.storage.getItem('foxy.cashu.melting') || '[]').length;
    ok(holds === 1 && (await W.balanceSats()) === after,
      'MED-04 a held melt read UNPAID while the mint holds its inputs spent is left held, not given back as balance',
      JSON.stringify({ holds, balance: await W.balanceSats(), was: after }));
  }
  // ---- MED-05 ----
  {
    const ctx = page({});
    await ctx.W.connect('https://m.test', { remember: true });
    const st = ctx.window.FoxyStore;
    const orig = st.setItem.bind(st);
    st.setItem = (k, v) => { if (k === 'foxy.pin.v1') { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } return orig(k, v); };
    let r; try { r = ctx.W.pinSet('4821'); } catch (e) { r = 'threw'; }
    st.setItem = orig;
    ok(r === 'threw' && ctx.W.pinIsSet() === false, 'MED-05 a PIN the store would not write is refused out loud, never said to be set', String(r));
  }
  // ---- MED-22 ----
  {
    const ctx = page({});
    await ctx.W.connect('https://m.test', { remember: true });
    const FS = ctx.window.FoxyStore;
    const rows = JSON.parse(FS.getItem('foxy.req.lockkeys') || '{}');
    rows['legacy-old'] = { key: 'ab'.repeat(32), at: 1 };
    rows['cid-any-0a0b0c0d'] = { i: 9998, pub: '02' + 'ce'.repeat(32), at: 2 };
    for (let i = 0; Object.keys(rows).length < 500; i++) rows['filler' + i] = { i: 10000 + i, pub: '03' + (i.toString(16).padStart(4, '0')).repeat(16), at: 1000 + i };
    FS.setItem('foxy.req.lockkeys', JSON.stringify(rows));
    ctx.W.paymentRequest(17, { purpose: 'receive' });
    const after = JSON.parse(FS.getItem('foxy.req.lockkeys') || '{}');
    ok('legacy-old' in after, 'MED-22 a random lock key from before is never pushed out by newer rows: nothing can rebuild it');
    ok('cid-any-0a0b0c0d' in after, 'HIGH-04 nor an ANY WALLET request’s key, kept for its year');
    ok(Object.keys(after).length <= 501, 'and the rows stay held to their cap', String(Object.keys(after).length));
  }
}

(async () => {
  await lifted();
  liftedSync();
  if (!process.env.NEON_AT) await real();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ran — ' + (e && e.stack)); process.exit(1); });
