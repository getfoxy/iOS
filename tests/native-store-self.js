'use strict';
/* native-store-self.js — the native store's stand-in (tests/native-store.js)
 * against the vectors FoxyTests runs the Swift against, and its fault model.
 *
 *     node tests/native-store-self.js
 *
 * The gate and the launch decisions are run from tests/fixtures/native-store.json,
 * exactly as StoreGateTests and StoreStagesTests run StoreGate and
 * StoreStages.decide, so the stand-in cannot drift from the code it stands in for.
 * Then the stand-in's own machinery: the batches with the real page object
 * (Web/foxy-store.js) in jsdom, every fault kind, the clock, the old store's
 * late flush, and its own three assertions (shown to fire when they should).
 */
const fs = require('fs');
const path = require('path');
const N = require('./native-store');

const ROOT = path.join(__dirname, '..');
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

/* A page: jsdom, the stand-in installed, then the real page object. */
function page(native, opts) {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'https://foxy.test/', storageQuota: 64 * 1024 * 1024 });
  const w = dom.window;
  const o = opts || {};
  if (o.old) for (const [k, v] of o.old) w.localStorage.setItem(k, v);
  const ran = [];
  native.install(w, Object.assign({ keepOld: true, inner: (win, m, reply) => { ran.push(m.action || ('haptic ' + m.haptic)); reply('ok', null); } }, o));
  // answers come back the way the wallet hears them
  const answers = {};
  w.FoxyWallet = { _scanResult: (id, text, error) => { answers[id] = error ? 'refused: ' + error : 'ok'; } };
  const s = w.document.createElement('script');
  s.textContent = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-store.js'), 'utf8');
  w.document.body.appendChild(s);
  return { w, S: w.FoxyStore, ran, answers };
}

/* n turns of the event loop, then a timer's worth, so answers sent on a timer have arrived. */
const turns = (n) => new Promise((r) => { let i = 0; const go = () => (++i >= n ? setTimeout(r, 5) : setImmediate(go)); setImmediate(go); });
const oneTurn = () => new Promise((r) => setImmediate(r));

(async () => {
  const V = N.VECTORS;

  await test('the gate, against every vector the Swift runs', () => {
    const bad = [];
    for (const s of V.gate) {
      const g = new N.Gate(s.mode);
      const events = [];
      let now = 0;
      for (const step of s.steps) {
        if (typeof step.at === 'number') now = step.at;
        switch (step.do) {
          case 'page': g.newPage(); break;
          case 'gone': g.pageGone(); break;
          case 'put': { const got = g.put(step.gen, step.seq); if (got !== step.expect) bad.push(s.name + ': put ' + step.seq + ' was ' + got); break; }
          case 'msg': case 'haptic':
            g.arrive({ action: step.do === 'haptic' ? null : step.action, id: step.id, w: step.w, wg: step.wg, dl: step.dl }, now,
              () => events.push('run ' + step.id), () => events.push('refuse ' + step.id));
            break;
          case 'durable': g.setDurable(step.gen, step.seq, now); break;
          case 'tick': g.tick(now); break;
          case 'landed': g.landed(); break;
          case 'stall': g.stall('test'); break;
          case 'broke': g.broke('test'); break;
          default: bad.push(s.name + ': unknown step ' + step.do);
        }
      }
      if (!same(events, s.events)) bad.push(s.name + ': ' + JSON.stringify(events) + ' not ' + JSON.stringify(s.events));
      if ('down' in s) { const d = g.down ? g.down.kind : null; if (d !== s.down) bad.push(s.name + ': down ' + d); }
      if ('held' in s && g.held.length !== s.held) bad.push(s.name + ': held ' + g.held.length);
      if (s.copying === 'stopped' && g.copyingStopped === null) bad.push(s.name + ': the copying did not stop');
      if (s.stats && !same(g.stats, s.stats)) bad.push(s.name + ': stats ' + JSON.stringify(g.stats));
    }
    return bad.length ? bad.join('\n      ') : (V.gate.length < 20 ? 'too few vectors' : null);
  });

  await test('the launch decisions, against every vector the Swift runs', () => {
    const bad = [];
    for (const c of V.launch) {
      const want = Object.assign({ open: 'go', stop: null, setAside: false, newFile: false, newReached: 0, card: null, mode: 1,
        check: 'today', compare: false, handover: 'none', stage3: 'none', rewriteTombstone: false, spareStale: false,
        noteCleared: false, noFile: false, rollback: false, forgetCleared: false, keptMoney: false, broughtIn: false, genesis: false,
        oldUntouched: false, bringInNow: false }, c.plan);
      const got = N.decide(c.found);
      if (!same(got, want)) bad.push(c.name + ':\n        got  ' + JSON.stringify(got) + '\n        want ' + JSON.stringify(want));
    }
    return bad.length ? bad.join('\n      ') : null;
  });

  await test('the page object\'s free list is the vectors\' (and so StoreGate.free and THREAT-MODEL.md\'s)', () => {
    const native = N.createNative({ mode: 1, seed: 1 });
    const { S } = page(native);
    const mine = S.FREE.slice().sort(), theirs = Object.keys(V.free).sort();
    return same(mine, theirs) ? null : 'foxy-store.js ' + mine.join(' ') + '\n      vectors ' + theirs.join(' ');
  });

  await test('mode 2: a gated action waits for the batch before it, released when it is durable', async () => {
    const native = N.createNative({ mode: 2, seed: 11 });
    const { S, ran, answers } = page(native);
    S.setItem('foxy.cashu.swaps', '[1]');
    S.post({ action: 'mintRequest', id: 'a' });
    if (ran.includes('mintRequest')) return 'it ran before its write was durable';
    await native.settle();
    await turns(5);
    native.check();
    if (!ran.includes('mintRequest')) return 'it never ran';
    if (answers.a !== 'ok') return 'answered ' + answers.a;
    return native.file.get('foxy.cashu.swaps') === '[1]' ? null : 'the file does not hold the write';
  });

  await test('mode 2: a write after the send is not needed by it', async () => {
    const native = N.createNative({ mode: 2, seed: 12, instant: 'the order of commit and run is what is checked' });
    const { S, ran } = page(native);
    S.setItem('a', '1');
    S.post({ action: 'tapSend', id: 't' });
    S.setItem('b', '2');                        // after the send: not waited for
    await turns(3);
    native.check();
    const sent = native.outward.find((x) => x.action === 'tapSend');
    return sent && sent.trueW === 1 && ran.includes('tapSend') ? null : 'outward ' + JSON.stringify(native.outward);
  });

  await test('the stand-in catches a page that sends before its write is posted', async () => {
    const native = N.createNative({ mode: 2, seed: 13 });
    const { w, S } = page(native);
    S.setItem('foxy.cashu.swaps', '[1]');
    // past the page object: a bare postMessage stamped with this page's number and a w that lies
    w.webkit.messageHandlers.foxy.postMessage({ action: 'mintRequest', id: 'x', w: 0, wg: S._state().gen });
    await native.settle();
    return native.violations.length === 1 && /ran with batch 1 made before it and 0 durable/.test(native.violations[0])
      ? null : 'violations ' + JSON.stringify(native.violations);
  });

  await test('drop a batch: the next is a gap, the store is broken, nothing gated is sent after it', async () => {
    const native = N.createNative({ mode: 2, seed: 14, faults: [{ at: 1, kind: 'drop' }] });
    const { S, ran, answers } = page(native);
    S.setItem('a', '1');
    await turns(2);                            // batch 1 posted (call 1), and lost
    S.setItem('b', '2');
    S.post({ action: 'nostrSend', id: 'n' });  // batch 2 (call 2) is a gap
    await native.settle();
    await turns(3);
    native.check();
    if (ran.includes('nostrSend')) return 'sent after the store broke';
    if (!/^refused: /.test(answers.n || '')) return 'not refused: ' + answers.n;
    if (!S._state().down) return 'the page was not told';
    let threw = false;
    try { S.setItem('c', '3'); } catch (e) { threw = e.storageRefused === true; }
    return threw ? null : 'the page took a write after the store broke';
  });

  await test('delay a batch past a later one: out of order is broken, never applied out of order', async () => {
    const native = N.createNative({ mode: 3, seed: 15, faults: [{ at: 1, kind: 'delay', turns: 6 }] });
    const { S } = page(native);
    S.setItem('a', '1');
    await oneTurn();                           // batch 1 posted, and on its way six turns late
    S.setItem('a', '2');
    await turns(12);
    native.check();
    return native.gate.down && native.gate.down.kind === 'broken' && !native.file.has('a') ? null
      : 'down ' + JSON.stringify(native.gate.down) + ' file ' + JSON.stringify([...native.file]);
  });

  await test('reorder two calls: an action ahead of its own batch waits for it (and the batch is not lost)', async () => {
    const native = N.createNative({ mode: 2, seed: 16, faults: [{ at: 1, kind: 'reorder' }] });
    const { S, ran } = page(native);
    S.setItem('k', 'v');
    S.post({ action: 'cardSend', id: 'c' });   // call 1 the batch (held back), call 2 the action
    await native.settle();
    await turns(5);
    native.check();
    return ran.includes('cardSend') && native.file.get('k') === 'v' ? null : 'ran ' + ran + ' file ' + JSON.stringify([...native.file]);
  });

  await test('kill before a batch: the file is the batches before it, and the send after it never left', async () => {
    const native = N.createNative({ mode: 2, seed: 17, faults: [{ at: 3, kind: 'killBefore' }] });
    const { S, ran } = page(native);
    S.setItem('a', '1');
    S.post({ action: 'mintRequest', id: 'm1' });   // call 1 batch, call 2 action
    await native.settle(); await turns(4);
    S.setItem('b', '2');
    S.post({ action: 'mintRequest', id: 'm2' });   // call 3 batch: killed here
    await turns(4);
    const found = native.kill();
    native.check();
    return ran.filter((a) => a === 'mintRequest').length === 1 && found.file.get('a') === '1' && !found.file.has('b')
      ? null : 'ran ' + ran + ' file ' + JSON.stringify([...found.file]);
  });

  await test('kill after a commit and before its answer: durable, nothing sent on it, nothing told', async () => {
    const native = N.createNative({ mode: 2, seed: 18, faults: [{ at: 1, kind: 'killAfter' }] });
    const { S, ran } = page(native);
    S.setItem('a', '1');
    S.post({ action: 'httpsPost', id: 'h' });
    await turns(10);
    const found = native.kill();
    native.check();
    return found.file.get('a') === '1' && !ran.includes('httpsPost') && S._state().durable === 0 ? null
      : 'file ' + JSON.stringify([...found.file]) + ' ran ' + ran + ' durable ' + S._state().durable;
  });

  await test('fail a write: stalled, the held send refused, the page kept, the batch lands at the retry', async () => {
    const native = N.createNative({ mode: 2, seed: 19, faults: [{ at: 1, kind: 'failWrite', times: 1 }] });
    const { S, ran, answers } = page(native);
    const changes = [];
    S.onChange((c) => changes.push(c));
    S.setItem('foxy.flashcard.taken', '[signed]');
    S.post({ action: 'mintRequest', id: 'm' });
    await turns(10);
    if (ran.includes('mintRequest')) return 'sent while stalled';
    if (!/^refused: /.test(answers.m || '')) return 'not refused: ' + answers.m;
    if (!changes.some((c) => c.stalled === true)) return 'the page was not told it is stalled';
    if (S.getItem('foxy.flashcard.taken') !== '[signed]') return 'the page lost the write';
    native.advance(2000);                     // the retry
    await turns(5);
    native.check();
    if (native.file.get('foxy.flashcard.taken') !== '[signed]') return 'the batch did not land at the retry';
    if (!changes.some((c) => c.stalled === false)) return 'the page was not told the stall ended';
    S.post({ action: 'mintRequest', id: 'm2' });
    await turns(3);
    return ran.includes('mintRequest') ? null : 'sending was not allowed again';
  });

  await test('ten seconds with no commit is a stall (the stand-in\'s own clock)', async () => {
    const native = N.createNative({ mode: 2, seed: 20, faults: [{ at: 1, kind: 'failWrite', times: 100 }] });
    const { S } = page(native);
    S.setItem('a', '1');
    await turns(6);
    native.advance(10000);
    return native.gate.down && native.gate.down.kind === 'stalled' ? null : 'down ' + JSON.stringify(native.gate.down);
  });

  await test('the page\'s deadline: a held action is refused half a second before it', async () => {
    const native = N.createNative({ mode: 2, seed: 21, faults: [{ at: 1, kind: 'failWrite', times: 100 }] });
    native.gate.stall = function () {};       // keep it held, not refused by the stall
    const { S, answers } = page(native);
    const t0 = Date.now();
    S.setItem('a', '1');
    S.post({ action: 'inboxAnswer', id: 'i' }, { timeoutMs: 5000 });
    const dl = native.gate.held[0] && native.gate.held[0].m.dl;
    if (!(dl >= t0 + 5000)) return 'no deadline stamped: ' + dl;
    native.advance(dl - native.clock - 501);
    if (answers.i) return 'refused too early';
    native.advance(1);
    await turns(2);
    return /^refused: /.test(answers.i || '') ? null : 'not refused at its deadline: ' + answers.i;
  });

  await test('mode 1: nothing is held, the copy follows, and a refused WebKit write reaches no batch', async () => {
    const native = N.createNative({ mode: 1, seed: 22 });
    const { w, S, ran } = page(native);
    S.setItem('foxy.a', '1');
    S.post({ action: 'mintRequest', id: 'm' });
    if (!ran.includes('mintRequest')) return 'mode 1 held an action';
    const real = w.Storage.prototype.setItem;
    w.Storage.prototype.setItem = function (k, v) { if (k === 'foxy.b') throw new w.DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); };
    let threw = false;
    try { S.setItem('foxy.b', '2'); } catch (e) { threw = true; }
    w.Storage.prototype.setItem = real;
    await native.settle(); await turns(4);
    native.check();
    if (!threw) return 'the refusal did not reach the wallet';
    if (native.file.has('foxy.b')) return 'a write WebKit refused reached the file';
    return native.file.get('foxy.a') === '1' && w.localStorage.getItem('foxy.a') === '1' ? null : 'the copy did not follow';
  });

  await test('mode 1: a stopped copy is the page\'s too, and the wallet is not told', async () => {
    const native = N.createNative({ mode: 1, seed: 23, faults: [{ at: 1, kind: 'drop' }] });
    const { S } = page(native);
    S.setItem('a', '1');
    await turns(2);
    S.setItem('b', '2');                       // a gap: the copy stops
    await turns(4);
    const st = S._state();
    let fine = true;
    try { S.setItem('c', '3'); } catch (e) { fine = false; }
    return !st.copying && fine && !st.down ? null : 'state ' + JSON.stringify(st);
  });

  await test('the old store\'s late flush: a kill loses the writes WebKit had not flushed', async () => {
    const native = N.createNative({ mode: 1, seed: 24, oldLag: 2 });
    const { S } = page(native);
    S.setItem('a', '1'); S.setItem('b', '2'); S.setItem('c', '3');
    const found = native.kill();
    return found.old.get('a') === '1' && !found.old.has('b') && !found.old.has('c') ? null : JSON.stringify([...found.old]);
  });

  await test('a commit is not instant: settled() resolves turns later, from a seeded spread', async () => {
    const delays = [];
    for (let seed = 1; seed <= 30; seed++) {
      const native = N.createNative({ mode: 2, seed });
      const { S } = page(native);
      S.setItem('a', String(seed));
      let n = 0, done = false;
      S.settled().then(() => { done = true; });
      const t0 = Date.now();
      while (!done && Date.now() - t0 < 2000) { await oneTurn(); n++; }
      if (!done) return 'settled() never resolved (seed ' + seed + ')';
      delays.push(n);
    }
    const spread = new Set(delays).size;
    return spread >= 3 && Math.min(...delays) >= 1 ? null : 'delays ' + delays.join(',');
  });

  await test('the words never cross the bridge in a batch', async () => {
    const native = N.createNative({ mode: 1, seed: 25 });
    const { S } = page(native);
    S.setItem('foxy.seed.v1', 'abandon abandon');
    S.setItem('foxy.seed.v1.toPhone', '{"answer":"migrated"}');
    S.removeItem('foxy.seed.v1');
    S.setItem('foxy.a', '1');
    await native.settle(); await turns(4);
    native.check();
    const ops = native.batches.flatMap((b) => b.ops.map((op) => op[0]));
    return ops.some((k) => k.indexOf('foxy.seed.v1') === 0) ? 'a batch named ' + ops : null;
  });

  /* A page loaded again on one live store (its process ended, or it was loaded from the file), as the real link
   * takes it: what the old page posted is still committed, and that commit is the old page's, never the new one's. */
  await test('a page loaded again with batches outstanding: the old page\'s commit is not the new page\'s', async () => {
    const native = N.createNative({ mode: 2, seed: 7 });
    const first = page(native);
    for (let i = 1; i <= 3; i++) first.S.setItem('foxy.k' + i, 'old page ' + i);
    await oneTurn();                                // three writes, one run: posted as batch 1, not yet committed
    for (let i = 4; i <= 5; i++) { first.S.setItem('foxy.k' + i, 'old page ' + i); await oneTurn(); }
    const posted = native.pending().received;
    const second = page(native);                    // loaded again before any of them landed
    if (second.S.getItem('foxy.k5') !== 'old page 5') return 'the new page was not given what the old page had posted';
    second.S.setItem('foxy.cashu.swaps', '[not yet on disk]');
    second.S.post({ action: 'mintRequest', id: 'm1' });
    const heldAtOnce = native.pending().held;
    const ranAtOnce = second.ran.slice();
    await native.settle(); await turns(6);
    native.check();
    if (posted < 2) return 'the old page posted ' + posted + ' batch(es); the case needs more than one';
    if (ranAtOnce.includes('mintRequest') || heldAtOnce !== 1) return 'the new page\'s send ran before its own write was on disk (held ' + heldAtOnce + ')';
    if (!second.ran.includes('mintRequest')) return 'the send never ran';
    if (native.file.get('foxy.cashu.swaps') !== '[not yet on disk]' || native.file.get('foxy.k5') !== 'old page 5') return 'the file lost a write: ' + JSON.stringify([...native.file]);
    return null;
  });

  await test('a send of the page before, posted after the next page was made, is refused and never runs on the next page\'s commits', async () => {
    const native = N.createNative({ mode: 2, seed: 21 });
    const first = page(native);
    first.S.setItem('foxy.cashu.proofs.m', '[8,100]');
    await native.settle(); await turns(3);
    const second = page(native);                    // made before the first page has gone (a reload from the file)
    first.S.setItem('foxy.cashu.melting', '{"proofs":[100]}');
    first.S.setItem('foxy.cashu.proofs.m', '[8]');
    first.S.post({ action: 'mintRequest', id: 'melt' }, { timeoutMs: 65000 });
    const heldAtOnce = native.pending().held;
    for (let i = 0; i < 3; i++) { second.S.setItem('foxy.price', String(i)); await oneTurn(); }
    second.S.post({ action: 'nostrSend', id: 'n' });
    await native.settle(); await turns(6);
    native.check();
    if (heldAtOnce !== 0) return 'the send of the page before was held (' + heldAtOnce + ')';
    if (first.ran.includes('mintRequest') || second.ran.includes('mintRequest')) return 'the send of the page before ran';
    if (!native.told.includes('refused mintRequest')) return 'it was not answered as refused: ' + JSON.stringify(native.told);
    if (!second.ran.includes('nostrSend')) return 'the next page\'s own send did not run';
    if (native.file.has('foxy.cashu.melting') || native.file.get('foxy.cashu.proofs.m') !== '[8,100]') return 'the file took a write of the page before: ' + JSON.stringify([...native.file]);
    return null;
  });

  await test('a page loaded again while the store is stalled starts stalled, and the first commit ends it for that page', async () => {
    const native = N.createNative({ mode: 2, seed: 8, instant: true, stallAt: { n: 1, times: 3 } });
    const first = page(native);
    first.S.setItem('foxy.cashu.swaps', '[1]');
    await oneTurn(); await turns(2);
    if (!first.S.status().stalled) return 'the first page was not told the store stalled';
    const second = page(native);
    if (!second.S.status().stalled) return 'the page loaded during the stall does not know it (its store script said ' + JSON.stringify(second.w.__foxyStore) + ')';
    // the new page writes nothing; the old page's batch lands at a retry
    for (let i = 0; i < 6 && native.stalled(); i++) { native.advance(2000); await turns(2); }
    if (native.stalled()) return 'the retry never landed';
    if (second.S.status().stalled) return 'the stall ended and the new page was not told';
    second.S.post({ action: 'mintRequest', id: 'm2' });
    await turns(4);
    native.check();
    if (!second.ran.includes('mintRequest')) return 'a send with nothing of its own unwritten was refused after the store could save: ' + JSON.stringify(second.answers);
    return native.file.get('foxy.cashu.swaps') === '[1]' ? null : 'the old page\'s write is not in the file';
  });

  await test('a page loaded again while the disk stays full: its sends are refused, and it was told from its first script', async () => {
    const native = N.createNative({ mode: 3, seed: 9, instant: true, stallAt: { n: 1, times: 50 } });
    const first = page(native);
    first.S.setItem('foxy.a', '1');
    await oneTurn(); await turns(2);
    const second = page(native);
    const toldAtOnce = second.S.status().stalled;
    second.S.setItem('foxy.b', '2');
    second.S.post({ action: 'mintRequest', id: 'm3' });
    await turns(4);
    native.check();
    if (!toldAtOnce) return 'the new page did not start stalled';
    if (second.ran.includes('mintRequest')) return 'sent while the store could not save';
    return second.answers.m3 === 'refused: ' + N.REFUSAL ? null : 'answered ' + JSON.stringify(second.answers);
  });

  console.log('');
  console.log(passed + ' passed, ' + failures.length + ' failed');
  process.exit(failures.length ? 1 : 0);
})();
