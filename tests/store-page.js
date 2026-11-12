'use strict';
/* store-page.js — the page's store object (Web/foxy-store.js) alone.
 *
 *     node tests/store-page.js
 *
 * Its five calls against localStorage's own contract, in every mode; the
 * batches (one per run of script, cut only at a gated send, never at a log
 * line); post() stamping `w` and `dl`; settled() never rejecting; the counted
 * size; the wall and the per-value limit thrown as WebKit throws; the exact
 * round trip of every kind of string through the file and back; the old
 * store's own keys hidden and the tombstone's mapping; the spare in mode 2;
 * and a page given no store. The native side is tests/native-store.js.
 *
 * Nothing in the shipped page loads this file yet (part B wires it): this is
 * the object, tested on its own.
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

/* A plain page with no native store at all: a browser, a test, Build 26's shell. */
function plain() {
  const w = dom();
  const posted = [];
  w.webkit = { messageHandlers: { foxy: { postMessage: (m) => posted.push(JSON.parse(JSON.stringify(m))) } } };
  return { w, S: loadObject(w), posted };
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
    return !st.wired && !st.copying && st.seq === 0 ? null : JSON.stringify(st);
  });

  for (const mode of [1, 2, 3]) {
    await test('mode ' + mode + ': the five calls keep localStorage\'s contract', async () => {
      const { S } = page({ mode });
      const twin = dom();
      const a = contract(S, twin.localStorage);
      for (const [what, v] of a) {
        if (what === 'keys as a set') { if (!same(v[0], v[1]) || !same(v[0], v[2])) return what + ': ' + JSON.stringify(v); continue; }
        if (!same(v[0], v[1])) return what + ': ' + JSON.stringify(v);
      }
      return null;
    });
  }

  for (const mode of [1, 2, 3]) {
    await test('mode ' + mode + ': the writes of one run are one batch, with the last value of each key', async () => {
      const { S, posted, native } = page({ mode });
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

  await test('a gated post sends the open batch first and stamps w, wg and dl; the cut falls exactly at the send', async () => {
    const { S, posted } = page({ mode: 2 });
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
    const { w, S, posted } = page({ mode: 2 });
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

  await test('mode 1 stamps w too (for the measure), and holds nothing', async () => {
    const { S, posted, native } = page({ mode: 1 });
    S.setItem('a', '1');
    S.post({ action: 'mintRequest', id: 'm' });
    await native.settle(); await turns(3);
    const m = posted.find((x) => x.action === 'mintRequest');
    return m.w === 1 && native.outward.length === 1 ? null : JSON.stringify(posted);
  });

  await test('settled() resolves once the writes before it are durable, and never rejects: not stalled, not broken', async () => {
    const { S, native } = page({ mode: 2, faults: [{ at: 1, kind: 'failWrite', times: 1 }] });
    S.setItem('a', '1');
    let state = 'waiting';
    S.settled().then(() => { state = 'resolved'; }, () => { state = 'rejected'; });
    await turns(10);
    if (state !== 'waiting') return 'stalled: ' + state;
    native.advance(2000);
    await turns(10);
    if (state !== 'resolved') return 'after the retry: ' + state;
    // broken: still never a rejection
    const b = page({ mode: 3, faults: [{ at: 1, kind: 'drop' }] });
    b.S.setItem('x', '1');
    await turns(2);
    b.S.setItem('y', '1');
    let st2 = 'waiting';
    b.S.settled().then(() => { st2 = 'resolved'; }, () => { st2 = 'rejected'; });
    await turns(10);
    if (!b.S._state().down) return 'not broken';
    return st2 === 'waiting' ? null : 'broken: ' + st2;
  });

  await test('settled() in mode 1 resolves at once', async () => {
    const { S } = page({ mode: 1 });
    S.setItem('a', '1');
    let done = false;
    S.settled().then(() => { done = true; });
    await Promise.resolve();
    return done ? null : 'it waited';
  });

  await test('the counted size equals a scan as WebKit counts, on random stores, in every mode', async () => {
    const r = N.rng(99);
    const chars = ['a', 'Z', '0', '{', '"', 'é', 'ÿ', 'Ā', '€', '🦊', ' '];
    const word = (n) => { let s = ''; for (let i = 0; i < n; i++) s += chars[Math.floor(r() * chars.length)]; return s; };
    const WIDE = /[^\u0000-ÿ]/;
    const counted = (s) => s.length * (WIDE.test(s) ? 2 : 1);
    for (const mode of [1, 2, 3]) {
      const { w, S } = page({ mode });
      for (let i = 0; i < 300; i++) {
        const k = 'foxy.k' + Math.floor(r() * 40);
        if (r() < 0.2) S.removeItem(k); else S.setItem(k, word(Math.floor(r() * 30)));
        if (i % 50 === 0) {
          let scan = 0;
          if (mode === 1) { for (let j = 0; j < w.localStorage.length; j++) { const kk = w.localStorage.key(j); scan += counted(kk) + counted(w.localStorage.getItem(kk)); } }
          else for (const kk of S.keys()) scan += counted(kk) + counted(S.getItem(kk));
          if (scan !== S.bytes()) return 'mode ' + mode + ' at ' + i + ': ' + S.bytes() + ' counted, ' + scan + ' scanned';
        }
      }
    }
    return null;
  });

  await test('the wall: mode 2 throws as WebKit does past 5 MiB counted, and keeps the room between the cap and the wall', async () => {
    const { S } = page({ mode: 2 });
    if (S.cap() !== Math.round(4.5 * 1024 * 1024)) return 'cap ' + S.cap();
    const MiB = 1024 * 1024;
    S.setItem('big', 'x'.repeat(4.6 * MiB));            // past the cap, under the wall: a must-write after a card's signature still lands
    let threw = null;
    try { S.setItem('more', 'y'.repeat(0.5 * MiB)); } catch (e) { threw = e; }
    if (!threw || threw.name !== 'QuotaExceededError') return 'no QuotaExceededError past the wall: ' + threw;
    if (S.getItem('more') !== null) return 'a refused write is in the view';
    // two bytes a character when any character is wide, as WebKit counts
    let wide = null;
    try { S.setItem('w', '€'.repeat(0.25 * MiB)); } catch (e) { wide = e; }
    return wide ? null : 'a wide value was counted at one byte a character';
  });

  await test('the wall in mode 3: 32 MiB cap, 36 MiB wall, 10 MiB a value', async () => {
    const { S } = page({ mode: 3 });
    const MiB = 1024 * 1024;
    if (S.cap() !== 32 * MiB) return 'cap ' + S.cap();
    let one = null;
    try { S.setItem('v', 'x'.repeat(10 * MiB + 1)); } catch (e) { one = e; }
    if (!one || one.name !== 'QuotaExceededError') return 'a value over 10 MiB was taken';
    for (let i = 0; i < 3; i++) S.setItem('p' + i, 'x'.repeat(10 * MiB));
    S.setItem('q', 'x'.repeat(5 * MiB));
    let wall = null;
    try { S.setItem('r', 'x'.repeat(2 * MiB)); } catch (e) { wall = e; }
    return wall && wall.name === 'QuotaExceededError' ? null : 'past 36 MiB was taken';
  });

  await test('every kind of string comes back as its code units: through a batch, the file, and a new page', async () => {
    const values = ['', 'plain', 'nul\u0000inside', 'line para ', '🦊 fox', 'lone \ud800 high', 'lone \udc00 low',
      'reversed \udc00\ud800', '</script><script>', '"quotes" \\ back', '﻿bom', 'x'.repeat(100000)];
    const a = page({ mode: 2 });
    values.forEach((v, i) => a.S.setItem('foxy.v' + i, v));
    await a.native.settle(); await turns(3);
    a.native.check();
    const found = a.native.kill();
    const b = page({ mode: 2, file: found.file, seed: 6 });
    for (let i = 0; i < values.length; i++) {
      const got = b.S.getItem('foxy.v' + i);
      if (got !== values[i]) return 'value ' + i + ' came back changed';
    }
    return null;
  });

  await test('mode 1 with the tombstone: the wallet reads its schema and reserve from their kept names and never sees the store\'s keys', async () => {
    const old = [['foxy.schema', '1000'], ['foxy.schema.kept', '7'], ['foxy.store.reserve.kept', 'rrr'], ['foxy.follow', 'live '], ['foxy.a', '1']];
    const { w, S, posted } = page({ mode: 1, old });
    if (S.getItem('foxy.schema') !== '7') return 'schema ' + S.getItem('foxy.schema');
    if (S.getItem('foxy.store.reserve') !== 'rrr') return 'reserve ' + S.getItem('foxy.store.reserve');
    for (const k of ['foxy.schema.kept', 'foxy.store.reserve.kept', 'foxy.follow']) if (S.getItem(k) !== null) return k + ' is visible';
    const keys = S.keys().sort();
    if (!same(keys, ['foxy.a', 'foxy.schema', 'foxy.store.reserve'])) return 'keys ' + keys;
    if (S.length !== 3) return 'length ' + S.length;
    S.setItem('foxy.schema', '8');
    S.setItem('foxy.store.reserve', 'rr');
    if (w.localStorage.getItem('foxy.schema') !== '1000') return 'the tombstone was written over';
    if (w.localStorage.getItem('foxy.schema.kept') !== '8') return 'the schema did not go to its kept name';
    if (w.localStorage.getItem('foxy.store.reserve') !== null) return 'Build 26 would find a reserve';
    let threw = false;
    try { S.setItem('foxy.follow', 'x'); } catch (e) { threw = true; }
    if (!threw) return 'the wallet could write the store\'s own key';
    // the wallet's ERASE: every key it can see removed, and the tombstone stays
    for (const k of S.keys()) S.removeItem(k);
    if (w.localStorage.getItem('foxy.schema') !== '1000') return 'ERASE removed the tombstone';
    await turns(2);
    const ops = posted.filter((m) => m.action === 'storePut').flatMap((m) => m.ops.map((o) => o[0]));
    return ops.includes('foxy.schema.kept') || ops.includes('foxy.follow') ? 'the file was given the old store\'s own names: ' + ops : null;
  });

  await test('mode 2: the spare follows every write until WebKit refuses one, then is stale and never written again', async () => {
    const old = [['foxy.schema', '1000'], ['foxy.schema.kept', '7'], ['foxy.follow', 'live ']];
    const file = new Map([['foxy.schema', '7'], ['foxy.a', '1']]);
    // WebKit's quota, as it is when the page loads, refuses one write when the test says so
    let full = false;
    const before = (w) => {
      const real = w.Storage.prototype.setItem;
      w.Storage.prototype.setItem = function (k, v) { if (full && k === 'foxy.c') throw new w.DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); };
    };
    const { w, S } = page({ mode: 2, old, file, before });
    if (S.getItem('foxy.schema') !== '7' || S.getItem('foxy.a') !== '1') return 'the view is not the file';
    S.setItem('foxy.b', '2');
    S.setItem('foxy.schema', '8');
    if (w.localStorage.getItem('foxy.b') !== '2') return 'the spare did not follow';
    if (w.localStorage.getItem('foxy.schema.kept') !== '8' || w.localStorage.getItem('foxy.schema') !== '1000') return 'the spare\'s schema';
    full = true;
    S.setItem('foxy.c', '3');                       // the wallet is not told
    full = false;
    if (S.getItem('foxy.c') !== '3') return 'the view lost a write the spare refused';
    if (w.localStorage.getItem('foxy.follow') !== 'stale') return 'the spare was not marked stale';
    S.setItem('foxy.d', '4');
    return w.localStorage.getItem('foxy.d') === null ? null : 'a stale spare was written again';
  });

  await test('mode 2: a spare that does not follow says so in the report, and is never written', async () => {
    const cases = [
      [[['foxy.schema', '1000'], ['foxy.follow', 'stale']], /says "stale"/],
      [[['foxy.schema', '1000']], /says nothing/],
      [[['foxy.follow', 'live '], ['foxy.cashu.log', '[old]']], /no tombstone/],
    ];
    for (const [old, why] of cases) {
      const { w, S } = page({ mode: 2, old, file: new Map([['foxy.a', '1']]) });
      const st = S._state();
      if (st.spareLive) return 'a spare followed with ' + JSON.stringify(old);
      if (!st.report.some((l) => why.test(l))) return 'not in the report: ' + JSON.stringify(st.report);
      S.setItem('foxy.b', '2');
      if (w.localStorage.getItem('foxy.b') !== null) return 'a spare that does not follow was written';
    }
    return null;
  });

  await test('modes 2 and 3 never start on an empty view: no store given, the object throws at load', async () => {
    for (const mode of [2, 3]) {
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

  await test('mode 1 with no store given: plain localStorage, no copy, a report line', async () => {
    const { S, posted } = page({ mode: 1, noStore: true });
    S.setItem('a', '1');
    S.post({ action: 'mintRequest', id: 'm' });
    await turns(3);
    const st = S._state();
    if (st.copying) return 'it copied';
    if (posted.some((m) => m.action === 'storePut')) return 'it posted a batch';
    if (posted.find((m) => m.action === 'mintRequest').w !== undefined) return 'it stamped w with nothing to wait for';
    return st.report.length === 1 ? null : 'report ' + JSON.stringify(st.report);
  });

  await test('the given store is taken once and not left on window', async () => {
    const { w } = page({ mode: 2, file: new Map([['k', 'v']]) });
    return w.__foxyStore === undefined ? null : 'window.__foxyStore is still there';
  });

  await test('broken: every write throws the store\'s words, and the page hears why', async () => {
    const { S } = page({ mode: 2 });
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
    const { S } = page({ mode: 2, instant: 'the numbers are what is checked' });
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
      w.__foxyStoreMode = { mode: 2, gen: 4 };
      w.__foxyStore = Object.assign({ mode: 2, gen: 4, cap: 100, offered: false, report: [], data: [] }, given);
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
