'use strict';
/* store-page.js — the page's store object (Web/foxy-store.js) alone.
 *
 *     node tests/store-page.js
 *
 * Its five calls against localStorage's own contract; the batches (one per run
 * of script, cut only at a gated send, never at a log line); post() stamping
 * `w` and `dl`; settled() never rejecting; the counted size; the wall and the
 * per-value limit thrown as WebKit throws; the exact round trip of every kind
 * of string through the file and back; WebKit's store never read or written;
 * and a page given no store. The native side is tests/native-store.js.
 */
const fs = require('fs');
const path = require('path');
const N = require('./native-store');

const ROOT = path.join(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-store.js'), 'utf8');
let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    const problem = await fn();
    if (problem) { failures.push(name + ': ' + problem); console.log('FAIL  ' + name + '\n      ' + problem); }
    else { passed += 1; console.log('ok    ' + name); }
  } catch (e) {
    failures.push(name + ': threw ' + (e && e.stack || e));
    console.log('THREW ' + name + '\n      ' + (e && e.stack || e));
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const turns = (n) => new Promise((r) => { let i = 0; const go = () => (++i >= n ? setTimeout(r, 5) : setImmediate(go)); setImmediate(go); });

function dom() {
  const { JSDOM } = require('jsdom');
  return new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'https://foxy.test/', storageQuota: 64 * 1024 * 1024 }).window;
}

function loadObject(w) {
  const s = w.document.createElement('script');
  s.textContent = SOURCE;
  w.document.body.appendChild(s);
  return w.FoxyStore;
}

/* A page on the stand-in. `posted` is every message in the order posted. */
function page(opts) {
  const o = opts || {};
  const w = dom();
  if (o.old) for (const [k, v] of o.old) w.localStorage.setItem(k, v);
  const native = N.createNative(Object.assign({ seed: 5 }, o));
  const posted = [];
  native.install(w, { keepOld: true, noStore: o.noStore, inner: (win, m, reply) => reply('ok', null) });
  const real = w.webkit.messageHandlers.foxy.postMessage;
  w.webkit.messageHandlers.foxy.postMessage = (m) => { posted.push(JSON.parse(JSON.stringify(m))); real(m); };
  w.FoxyWallet = { _scanResult: () => {} };
  if (o.before) o.before(w);          // WebKit as it is when the page loads (a quota that will refuse, say)
  const S = loadObject(w);
  return { w, S, native, posted };
}

/* A plain page with no native store at all: a browser, a test. */
function plain() {
  const w = dom();
  const S = loadObject(w);
  const posted = [];
  w.webkit = { messageHandlers: { foxy: { postMessage: (m) => posted.push(JSON.parse(JSON.stringify(m))) } } };
  return { w, S, posted };
}

/* The same script of calls on localStorage and on the object: every answer and every throw equal. */
function contract(S, L) {
  const out = [];
  const run = (what, f) => { try { out.push([what, f()]); } catch (e) { out.push([what, 'threw ' + e.name]); } };
  run('get missing', () => [S.getItem('nope'), L.getItem('nope')]);
  run('set number', () => { S.setItem('n', 5); L.setItem('n', 5); return [S.getItem('n'), L.getItem('n')]; });
  run('set object', () => { S.setItem('o', { a: 1 }); L.setItem('o', { a: 1 }); return [S.getItem('o'), L.getItem('o')]; });
  run('set null', () => { S.setItem('z', null); L.setItem('z', null); return [S.getItem('z'), L.getItem('z')]; });
  run('key coerced', () => { S.setItem(7, 'seven'); L.setItem(7, 'seven'); return [S.getItem('7'), L.getItem('7')]; });
  run('overwrite', () => { S.setItem('n', '6'); L.setItem('n', '6'); return [S.getItem('n'), L.getItem('n')]; });
  run('remove missing', () => { S.removeItem('nope'); L.removeItem('nope'); return [S.length, L.length]; });
  run('remove', () => { S.removeItem('o'); L.removeItem('o'); return [S.getItem('o'), L.getItem('o'), S.length, L.length]; });
  run('key out of range', () => [S.key(99), L.key(99), S.key(-1), L.key(-1)]);
  run('empty string', () => { S.setItem('', ''); L.setItem('', ''); return [S.getItem(''), L.getItem('')]; });
  run('keys as a set', () => {
    const a = [], b = [];
    for (let i = 0; i < S.length; i++) a.push(S.key(i));
    for (let i = 0; i < L.length; i++) b.push(L.key(i));
    return [a.sort(), b.sort(), S.keys().sort()];
  });
  return out;
}

(async () => {

  await test('with no native store the object is localStorage, exactly, and posts what it is given', async () => {
    const { w, S, posted } = plain();
    const twin = dom();
    for (const [what, v] of contract(S, twin.localStorage)) {
      if (what === 'keys as a set') { if (!same(v[0], v[1]) || !same(v[0], v[2])) return what + ': ' + JSON.stringify(v); continue; }
      if (!same(v[0], v[1])) return what + ': ' + JSON.stringify(v);
    }
    // and the store under it is the page's own localStorage, key for key in WebKit's order
    const order = [];
    for (let i = 0; i < w.localStorage.length; i++) order.push(w.localStorage.key(i));
    const mine = [];
    for (let i = 0; i < S.length; i++) mine.push(S.key(i));
    if (!same(order, mine)) return 'key order ' + mine + ' not ' + order;
    S.post({ action: 'mintRequest', id: '1', path: '/v1/swap' }, { timeoutMs: 5000 });
    S.post({ haptic: 'success' });
    await turns(3);
    if (!same(posted, [{ action: 'mintRequest', id: '1', path: '/v1/swap' }, { haptic: 'success' }])) return 'posted ' + JSON.stringify(posted);
    const st = S._state();
    return !st.wired && st.mode === 0 && S.MODE === 0 && st.seq === 0 ? null : JSON.stringify(st);
  });

  {
    await test('the five calls keep localStorage\'s contract', async () => {
      const { S } = page({});
      const twin = dom();
      const a = contract(S, twin.localStorage);
      for (const [what, v] of a) {
        if (what === 'keys as a set') { if (!same(v[0], v[1]) || !same(v[0], v[2])) return what + ': ' + JSON.stringify(v); continue; }
        if (!same(v[0], v[1])) return what + ': ' + JSON.stringify(v);
      }
      return null;
    });
  }

  {
    await test('the writes of one run are one batch, with the last value of each key', async () => {
      const { S, posted, native } = page({});
      S.setItem('a', '1'); S.setItem('b', '1'); S.setItem('a', '2'); S.removeItem('b'); S.setItem('c', '3');
      await turns(2);
      S.setItem('d', '4');
      await native.settle(); await turns(3);
      native.check();
      const puts = posted.filter((m) => m.action === 'storePut');
      if (puts.length !== 2) return puts.length + ' batches';
      if (!same(puts[0].ops, [['a', '2'], ['b', null], ['c', '3']])) return 'ops ' + JSON.stringify(puts[0].ops);
      if (puts[0].seq !== 1 || puts[1].seq !== 2 || puts[0].gen !== native.gate.gen) return 'numbers ' + JSON.stringify(puts.map((p) => [p.gen, p.seq]));
      return same([...native.file].sort(), [['a', '2'], ['c', '3'], ['d', '4']]) ? null : 'file ' + JSON.stringify([...native.file]);
    });
  }

  await test('the store\'s reserve is counted and spent in the page but never sent to the file, and a row an earlier build left is taken out (PERF-APP-03)', async () => {
    const R = 'foxy.store.reserve';
    const { S, posted, native } = page({ file: [[R, 'r'.repeat(4096)], ['keep', '1']] });
    if (S.getItem(R) !== null) return 'the file\'s reserve row reached the page';
    if (S.getItem('keep') !== '1') return 'the other row was lost';
    const before = S.bytes();
    S.setItem(R, 'r'.repeat(8192));
    if (S.bytes() !== before + R.length + 8192) return 'the reserve is not counted against the wall: ' + (S.bytes() - before);
    if (S.getItem(R).length !== 8192) return 'the reserve cannot be read back';
    S.setItem(R, 'r'.repeat(1024));
    S.setItem('after', '2');
    await native.settle(); await turns(3);
    native.check();
    const ops = posted.filter((m) => m.action === 'storePut').map((m) => m.ops).flat();
    if (ops.some((o) => o[0] === R && o[1] !== null)) return 'the reserve was sent: ' + JSON.stringify(ops.map((o) => [o[0], o[1] && o[1].length]));
    if (!ops.some((o) => o[0] === R && o[1] === null)) return 'the earlier build\'s row was not taken out';
    return native.file.has(R) ? 'the file still holds the reserve' : (native.file.get('after') === '2' ? null : 'the write after it was lost');
  });

  await test('a gated post sends the open batch first and stamps w, wg and dl; the cut falls exactly at the send', async () => {
    const { S, posted } = page({});
    S.setItem('before', '1');
    const t0 = Date.now();
    S.post({ action: 'tapSend', id: 't' }, { timeoutMs: 5000 });
    S.setItem('after', '1');
    await turns(2);
    const kinds = posted.map((m) => m.action);
    if (!same(kinds, ['storePut', 'tapSend', 'storePut'])) return 'order ' + kinds;
    const send = posted[1];
    if (send.w !== 1) return 'w is ' + send.w;
    if (send.wg !== S._state().gen || !(send.wg > 0)) return 'wg is ' + send.wg + ', the page is ' + S._state().gen;
    if (!(send.dl >= t0 + 5000 && send.dl <= Date.now() + 5000)) return 'dl ' + send.dl;
    return same(posted[0].ops, [['before', '1']]) && same(posted[2].ops, [['after', '1']]) ? null : 'ops ' + JSON.stringify(posted);
  });

  await test('a free action (a console line mirrored as log, a haptic) between two writes leaves them in one batch', async () => {
    const { w, S, posted } = page({});
    // the app's mirror of console.warn (build/app/13-console-and-qr.js), through the one door
    w.console.warn = (text) => S.post({ action: 'log', id: 'l', text: String(text) });
    S.setItem('foxy.cashu.proofs.https://m', '[keep]');
    w.console.warn('[foxy] storage refused a write; it was written from the store’s reserve');
    S.post({ haptic: 'warning' });
    S.post({ action: 'scan', id: 's' });
    S.setItem('foxy.cashu.outtoken', 'token');
    await turns(2);
    const puts = posted.filter((m) => m.action === 'storePut');
    if (puts.length !== 1) return puts.length + ' batches: the pile could be on disk without the token';
    const log = posted.find((m) => m.action === 'log');
    if (log.w !== undefined || log.dl !== undefined) return 'a free action was stamped';
    return same(puts[0].ops.map((o) => o[0]), ['foxy.cashu.proofs.https://m', 'foxy.cashu.outtoken']) ? null : JSON.stringify(puts[0].ops);
  });

  await test('settled() resolves once the writes before it are durable, and never rejects: not stalled, not broken', async () => {
    const { S, native } = page({ faults: [{ at: 1, kind: 'failWrite', times: 1 }] });
    S.setItem('a', '1');
    let state = 'waiting';
    S.settled().then(() => { state = 'resolved'; }, () => { state = 'rejected'; });
    await turns(10);
    if (state !== 'waiting') return 'stalled: ' + state;
    native.advance(2000);
    await turns(10);
    if (state !== 'resolved') return 'after the retry: ' + state;
    // broken: still never a rejection
    const b = page({ faults: [{ at: 1, kind: 'drop' }] });
    b.S.setItem('x', '1');
    await turns(2);
    b.S.setItem('y', '1');
    let st2 = 'waiting';
    b.S.settled().then(() => { st2 = 'resolved'; }, () => { st2 = 'rejected'; });
    await turns(10);
    if (!b.S._state().down) return 'not broken';
    return st2 === 'waiting' ? null : 'broken: ' + st2;
  });

  await test('the counted size equals a scan as WebKit counts, on random stores', async () => {
    const r = N.rng(99);
    const chars = ['a', 'Z', '0', '{', '"', 'é', 'ÿ', 'Ā', '€', '🦊', ' '];
    const word = (n) => { let s = ''; for (let i = 0; i < n; i++) s += chars[Math.floor(r() * chars.length)]; return s; };
    const WIDE = /[^\u0000-ÿ]/;
    const counted = (s) => s.length * (WIDE.test(s) ? 2 : 1);
    const { S } = page({});
    for (let i = 0; i < 300; i++) {
      const k = 'foxy.k' + Math.floor(r() * 40);
      if (r() < 0.2) S.removeItem(k); else S.setItem(k, word(Math.floor(r() * 30)));
      if (i % 50 === 0) {
        let scan = 0;
        for (const kk of S.keys()) scan += counted(kk) + counted(S.getItem(kk));
        if (scan !== S.bytes()) return 'at ' + i + ': ' + S.bytes() + ' counted, ' + scan + ' scanned';
      }
    }
    return null;
  });

  await test('WebKit\'s store is never read or written: what it holds is not the wallet\'s, and every write goes to the file', async () => {
    const old = [['foxy.cashu.proofs.https://m', '[{"secret":"s","C":"c"}]'], ['foxy.schema', '7']];
    const { w, S, native } = page({ old, file: new Map([['foxy.a', '1']]) });
    if (S.getItem('foxy.cashu.proofs.https://m') !== null || S.getItem('foxy.schema') !== null) return 'the old store was read';
    if (!same(S.keys(), ['foxy.a'])) return 'keys ' + S.keys();
    S.setItem('foxy.b', '2');
    S.removeItem('foxy.a');
    S.clear();
    await native.settle(); await turns(3);
    native.check();
    const now = [];
    for (let i = 0; i < w.localStorage.length; i++) now.push([w.localStorage.key(i), w.localStorage.getItem(w.localStorage.key(i))]);
    return same(now.sort(), old.slice().sort()) ? null : 'WebKit\'s store changed: ' + JSON.stringify(now);
  });

  await test('the wall: 32 MiB cap, 36 MiB wall, 10 MiB a value, wide characters counted twice', async () => {
    const { S } = page({});
    const MiB = 1024 * 1024;
    if (S.cap() !== 32 * MiB) return 'cap ' + S.cap();
    let one = null;
    try { S.setItem('v', 'x'.repeat(10 * MiB + 1)); } catch (e) { one = e; }
    if (!one || one.name !== 'QuotaExceededError') return 'a value over 10 MiB was taken';
    for (let i = 0; i < 3; i++) S.setItem('p' + i, 'x'.repeat(10 * MiB));
    S.setItem('q', 'x'.repeat(5 * MiB));
    let wall = null;
    try { S.setItem('r', 'x'.repeat(2 * MiB)); } catch (e) { wall = e; }
    if (!(wall && wall.name === 'QuotaExceededError')) return 'past 36 MiB was taken';
    if (S.getItem('r') !== null) return 'a refused write is in the view';
    // two bytes a character when any character is wide, as WebKit counts
    let wide = null;
    try { S.setItem('w', '\u20ac'.repeat(0.6 * MiB)); } catch (e) { wide = e; }
    return wide ? null : 'a wide value was counted at one byte a character';
  });

  await test('every kind of string comes back as its code units: through a batch, the file, and a new page', async () => {
    const values = ['', 'plain', 'nul\u0000inside', 'line para ', '🦊 fox', 'lone \ud800 high', 'lone \udc00 low',
      'reversed \udc00\ud800', '</script><script>', '"quotes" \\ back', '﻿bom', 'x'.repeat(100000)];
    const a = page({});
    values.forEach((v, i) => a.S.setItem('foxy.v' + i, v));
    await a.native.settle(); await turns(3);
    a.native.check();
    const found = a.native.kill();
    const b = page({ file: found.file, seed: 6 });
    for (let i = 0; i < values.length; i++) {
      const got = b.S.getItem('foxy.v' + i);
      if (got !== values[i]) return 'value ' + i + ' came back changed';
    }
    return null;
  });

  await test('the app\'s page never starts on an empty view: no store given, the object throws at load', async () => {
    for (const mode of [3, 2, 1]) {
      const w = dom();
      w.__foxyStoreMode = { mode, gen: 1 };
      w.webkit = { messageHandlers: { foxy: { postMessage: () => {} } } };
      const errors = [];
      w.addEventListener('error', (e) => errors.push(e.message));
      w.onerror = () => true;
      loadObject(w);
      if (w.FoxyStore) return 'mode ' + mode + ' started without its data';
      if (!w.__foxyStoreFailed) return 'mode ' + mode + ' did not say why';
    }
    return null;
  });

  await test('the given store is taken once and not left on window', async () => {
    const { w } = page({ file: new Map([['k', 'v']]) });
    return w.__foxyStore === undefined ? null : 'window.__foxyStore is still there';
  });

  await test('broken: every write throws the store\'s words, and the page hears why', async () => {
    const { S } = page({});
    const heard = [];
    S.onChange((c) => heard.push(c));
    S._down(S._state().gen, 'test');
    let e = null;
    try { S.setItem('a', '1'); } catch (x) { e = x; }
    if (!e || !e.storageRefused || e.message !== N.REFUSAL) return 'threw ' + e;
    try { S.removeItem('a'); e = null; } catch (x) { e = x; }
    if (!e) return 'a removal was taken';
    return heard.length === 1 && heard[0].down === 'test' ? null : JSON.stringify(heard);
  });

  await test('a durable of another page, or one beyond what was posted, changes nothing', async () => {
    const { S } = page({ instant: 'the numbers are what is checked' });
    S.setItem('a', '1');
    let done = false;
    S.settled().then(() => { done = true; });
    S._durable(S._state().gen + 1, 1);
    await Promise.resolve();
    if (done) return 'another page\'s durable resolved it';
    S._durable(S._state().gen, 5);
    return S._state().durable === 1 ? null : 'durable ' + S._state().durable;
  });

  await test('a page loaded while the store cannot save starts stalled: its script says so, and the later word on the window wins', async () => {
    const boot = (given, said) => {
      const w = dom();
      w.webkit = { messageHandlers: { foxy: { postMessage: () => {} } } };
      w.__foxyStoreMode = { mode: 3, gen: 4 };
      w.__foxyStore = Object.assign({ mode: 3, gen: 4, cap: 100, report: [], data: [] }, given);
      if (said) w.__foxyStoreStall = said;
      return loadObject(w).status().stalled;
    };
    const got = [boot({ stalled: true }), boot({}), boot({}, [4, true]), boot({ stalled: true }, [4, false]), boot({}, [3, true])];
    return same(got, [true, false, true, false, false]) ? null : JSON.stringify(got);
  });

  console.log('');
  console.log(passed + ' passed, ' + failures.length + ' failed');
  process.exit(failures.length ? 1 : 0);
})();
