'use strict';
/* native-store.js — the native store's stand-in for the JavaScript suites.
 *
 * The native side of Web/foxy-store.js, in JavaScript: the durable file, the
 * queue with group commit, `gen` and `seq`, the gate with the free list read
 * from tests/fixtures/native-store.json (the same file FoxyTests runs against
 * the Swift: StoreGateTests, StoreStagesTests), store down, the three modes and
 * the launch decisions. tests/native-store-self.js runs it against the vectors.
 *
 *   const N = require('./native-store');
 *   const native = N.createNative({ mode: 2, seed: 7, file: new Map(...), inner: (w, m) => ... });
 *   native.install(window);            // before Web/foxy-store.js is loaded
 *   ...
 *   const found = native.kill();       // what a new launch would find
 *
 * The old store is jsdom's localStorage, with a model of WebKit's late flush:
 * `oldLag` writes behind (0: every write flushed), so a kill loses what WebKit
 * could lose. Writes are seen through the window's Storage.prototype, so a seam
 * a suite lays over it later (tests/interleave.js, tests/store-full.js) refuses
 * before the stand-in sees the write, as WebKit's refusal would.
 *
 * Time is the stand-in's own clock (`advance(ms)`), so 2 s and 10 s cost
 * nothing. A commit is never instant by default: each takes a delay drawn from
 * a seeded spread (0 to 3 turns of the event loop, sometimes a timer), so
 * settled(), _durable and the held actions really interleave with the wallet's
 * promises. The seed is in `native.seed`; a failure should print it. A suite may
 * ask for `instant: 'why'` and must say why.
 *
 * Every bridge call is numbered (storePut, every action, every reply), and a
 * fault can be laid on any number (`faults: [{ at, kind }]`):
 *   drop               the call never arrives (a reply: the answer is lost)
 *   delay  (turns)     it arrives that many turns of the event loop later
 *   reorder            it arrives after the next call
 *   killBefore         the app dies before it arrives
 *   killAfter          it is carried out (a batch: committed), then the app dies before any answer
 *   failWrite (times)  a batch's commit fails, `times` commits in a row (stalled; retried every 2 s)
 *
 * And a kill at a batch (`killAt: { n, lose }`, tests/store-prefix.js): the app dies with the file holding exactly the
 * first n batches, whole. With `lose: false` it dies as batch n + 1 arrives, so whatever was released by batch n has
 * been carried out and answered; with `lose: true` it dies as the first gated action released at n is carried out,
 * before its answer reaches the page (the mint acted; the page never heard).
 *
 * The stand-in asserts on its own, in every suite that loads it, and lists
 * what it found in `violations` (check() throws on any):
 *   - no gated action ran before the writes the page had made before it were
 *     durable (modes 2 and 3), the page's true write number read from the page
 *     object as the message arrives, not from `w`;
 *   - the file is always the first N batches, whole;
 *   - nothing gated ran after store down.
 */
const fs = require('fs');
const path = require('path');

const VECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'native-store.json'), 'utf8'));
const FREE = VECTORS.free;
const NEVER_WAIT = new Set(VECTORS.neverWait);
const REFUSAL = VECTORS.refusal;
const MARGIN = VECTORS.deadlineMarginMs;
const NEVER_COPIED = new Set(['foxy.seed.v1', 'foxy.seed.v1.toPhone']);
const SLOW_MS = 2000;
const STALLED_MS = 10000;
const RETRY_MS = 2000;
const MiB = 1024 * 1024;
const ENV = process.env;   // createNative has a `process` of its own (a message)

const isFree = (action) => Object.prototype.hasOwnProperty.call(FREE, action);

/* ---- the gate: StoreGate.swift, line for line --------------------------- */

class Gate {
  constructor(mode) {
    this.mode = mode;
    this.gen = 0;
    this.received = 0;
    this.durable = 0;
    this.down = null;            // { kind: 'stalled' | 'broken', why }
    this.copyingStopped = null;
    this.stats = {};
    this.held = [];
    this.measuring = [];
  }

  newPage() {
    this.gen += 1;
    this.received = 0;
    this.durable = 0;
    this.held = [];
    this.measuring = [];
    if (this.down && this.down.kind === 'broken') this.down = null;
    return this.gen;
  }

  pageGone() { this.held = []; this.measuring = []; }

  put(g, seq) {
    if (g < this.gen) return 'stale';
    if (this.copyingStopped !== null) return 'ignored';
    if (this.down && this.down.kind === 'broken') return 'ignored';
    if (g !== this.gen) { this.broke('a batch of a page this store never started (' + g + ', now ' + this.gen + ')'); return 'broken'; }
    if (seq !== this.received + 1) { this.broke('batch ' + seq + ' arrived after ' + this.received); return 'broken'; }
    this.received = seq;
    return 'accept';
  }

  arrive(m, now, run, refuse) {
    const action = m.action;
    if (action === null || action === undefined) { run(); return; }
    if (NEVER_WAIT.has(action)) { run(); return; }
    const free = isFree(action);
    if (this.mode === 1) {
      if (!free && this.copyingStopped === null && typeof m.w === 'number' && m.w > this.durable) {
        this.measuring.push({ action, w: m.w, since: now });
      }
      run();
      return;
    }
    if (this.down) { if (free) run(); else refuse(); return; }
    if (!free && (typeof m.w !== 'number' || m.wg !== this.gen)) { refuse(); return; }
    if (this.held.length || (!free && m.w > this.durable)) {
      this.held.push({ m, arrived: now, run, refuse });
      return;
    }
    run();
  }

  /* A commit landed, whichever page its batches came from: a stall ends (StoreGate.landed). */
  landed() {
    if (this.mode === 1 || !(this.down && this.down.kind === 'stalled')) return;
    this.down = null;
    this.release();
  }

  setDurable(g, seq, now) {
    if (g !== this.gen || seq <= this.durable) return;
    this.durable = seq;
    if (this.mode === 1) { this.measure(now); return; }
    if (this.down && this.down.kind === 'stalled') this.down = null;
    this.release();
  }

  measure(now) {
    const left = [];
    for (const m of this.measuring) {
      if (m.w > this.durable) { left.push(m); continue; }
      const ms = now - m.since;
      const s = this.stats[m.action] || { count: 0, longestMs: 0, over50: 0, over250: 0 };
      s.count += 1;
      s.longestMs = Math.max(s.longestMs, ms);
      if (ms > 50) s.over50 += 1;
      if (ms > 250) s.over250 += 1;
      this.stats[m.action] = s;
    }
    this.measuring = left;
  }

  release() {
    while (this.held.length) {
      const first = this.held[0];
      const free = first.m.action == null || isFree(first.m.action);
      if (!(free || (typeof first.m.w === 'number' && first.m.w <= this.durable))) return;
      this.held.shift();
      first.run();
    }
  }

  tick(now) {
    if (!this.held.length) return;
    const kept = [], late = [];
    for (const h of this.held) {
      if (typeof h.m.dl === 'number' && now >= h.m.dl - MARGIN) late.push(h); else kept.push(h);
    }
    if (!late.length) return;
    this.held = kept;
    for (const h of late) h.refuse();
    this.release();
  }

  stall(why) {
    if (this.mode === 1) { this.stopCopying(why); return; }
    if (this.down && this.down.kind === 'broken') return;
    this.down = { kind: 'stalled', why };
    this.refuseAll();
  }

  broke(why) {
    if (this.mode === 1) { this.stopCopying(why); return; }
    this.down = { kind: 'broken', why };
    this.refuseAll();
  }

  stopCopying(why) {
    if (this.copyingStopped === null) this.copyingStopped = why;
    this.measuring = [];
  }

  refuseAll() {
    const all = this.held;
    this.held = [];
    for (const h of all) h.refuse();
  }
}

/* ---- the launch decisions: StoreStages.decide, line for line ------------- */

function reachedFromOld(old) {
  if (!old.tombstone || old.follow == null) return 0;
  return old.follow === 'gone ' ? 3 : 2;
}

function modeOf(reached) { return reached >= 3 ? 3 : reached === 2 ? 2 : 1; }

function plan() {
  return { open: 'go', stop: null, setAside: false, newFile: false, newReached: 0, card: null, mode: 1, check: 'today',
    compare: false, handover: 'none', stage3: 'none', rewriteTombstone: false, spareStale: false, noteCleared: false,
    noFile: false, rollback: false, forgetCleared: false, keptMoney: false, broughtIn: false, genesis: false, oldUntouched: false, bringInNow: false };
}

function decide(found) {
  const f = Object.assign({ newProcess: true, unreadableStreak: 0, oldCleared: false, equal: null, reached: null,
    hint: null, unlocked: true, seedTag: 'none', fileFromSpare: false, startedEmpty: false, fileTagged: false,
    fileMoney: false, erased: false, bringIn: 'none', firstLaunch: false, seedKept: true, oldEmpty: false,
    startedNew: false }, found);
  const old = Object.assign({ tombstone: false, follow: null, schemaKept: false, reserveKept: false, legacyWords: false,
    money: false, cleared: false, holdsMore: false }, f.old || {});
  const p = plan();
  if (f.file === 'unreadable') {
    if (f.unreadableStreak >= 2 && f.unlocked && !old.tombstone && (f.hint == null ? 0 : f.hint) < 2) {
      p.noFile = true; p.mode = 1; p.check = 'today'; return p;
    }
    const fileMayBeTheTruth = old.tombstone || (f.hint == null ? 0 : f.hint) >= 2;
    p.open = f.unreadableStreak >= 3 && fileMayBeTheTruth ? 'cannotOpen' : 'wait';
    return p;
  }
  if ((f.reached == null ? 0 : f.reached) > 3 || (f.hint == null ? 0 : f.hint) > 3) { p.open = 'stop'; p.stop = 'newer'; return p; }
  if (f.file === 'good' && (f.reached == null ? 0 : f.reached) <= 1) {
    const oldSaysMore = old.tombstone && (old.follow === 'stale' || old.follow === 'gone ');
    const hintSaysMore = (f.hint == null ? 0 : f.hint) >= 2 && !f.fileFromSpare;
    if (oldSaysMore || hintSaysMore) { f.file = 'bad'; f.reached = Math.max(f.hint == null ? 0 : f.hint, reachedFromOld(old)); }
  }
  let reached;
  if (f.file === 'good') reached = f.reached == null ? 0 : f.reached;
  else if (f.file === 'bad') {
    p.setAside = true;
    reached = f.reached == null ? Math.max(f.hint == null ? 0 : f.hint, reachedFromOld(old)) : f.reached;
  } else reached = Math.max(f.hint == null ? 0 : f.hint, reachedFromOld(old));

  if (f.file !== 'good') {
    if (reached === 0 && f.file === 'missing' && f.hint == null && f.build >= 2 && f.build <= 3 && f.oldEmpty
        && !old.tombstone && !old.money && (f.firstLaunch || !f.seedKept)) {
      p.newFile = true; p.newReached = f.build; p.genesis = true; p.mode = f.build; p.check = 'none'; return p;
    }
    if (reached <= 1) { p.newFile = true; p.mode = 1; p.compare = true; return p; }
    if (reached === 2 && old.tombstone && old.follow === 'live ') {
      p.newFile = true; p.newReached = 1; p.card = 'damagedSpare'; p.mode = 1; p.compare = true; return p;
    }
    p.open = 'stop'; p.stop = 'damaged'; return p;
  }
  if (reached >= 2 && (f.seedTag === 'unknown' || (f.seedTag === 'none' && f.fileTagged && !old.tombstone && old.money))) {
    p.open = 'stop'; p.stop = 'seedUnknown'; return p;
  }
  if (reached >= 2 && !old.tombstone && old.money && f.seedTag !== 'same') { p.open = 'stop'; p.stop = 'twoWallets'; return p; }
  if (reached >= 2 && f.seedTag === 'different') { p.open = 'stop'; p.stop = 'seedChanged'; return p; }
  if (reached >= 2 && f.startedNew && f.oldEmpty && !old.tombstone && !old.money && !old.holdsMore) {
    p.oldUntouched = true; p.check = 'none';
    if (f.build >= 3 && reached === 2) { p.stage3 = 'advance'; p.mode = 3; } else p.mode = modeOf(reached);
    return p;
  }
  if (reached >= 2 && !old.tombstone) {
    let leaveOld = false;
    if (old.holdsMore || (old.money && f.seedTag !== 'same')) {
      if (!(f.seedTag === 'same' && !old.legacyWords)) { p.open = 'stop'; p.stop = 'twoWallets'; return p; }
      if (f.bringIn === 'pending') leaveOld = true;
      else if (f.bringIn === 'done') p.broughtIn = true;
      else { p.bringInNow = true; leaveOld = true; }
    }
    if (!leaveOld) {
      if (f.seedTag === 'same' && !p.broughtIn) p.rollback = old.money;
      p.rewriteTombstone = true;
      if (reached === 2) p.spareStale = true;
      if (reached >= 3 && f.oldCleared) p.forgetCleared = true;
    }
  }
  if (f.startedEmpty && reached >= 2 && old.tombstone && old.follow === 'live ') p.spareStale = true;
  if (f.build >= 3 && reached === 2 && (old.tombstone || p.rewriteTombstone) && !p.spareStale) {
    p.stage3 = 'advance'; p.mode = 3; p.check = 'spare'; return p;
  }
  p.mode = modeOf(reached);
  if (p.mode === 1) {
    p.check = 'today';
    p.compare = true;
    if (f.fileMoney && !old.money && !f.erased) { p.setAside = true; p.newFile = true; p.keptMoney = true; return p; }
    p.handover = handover(f, old, reached);
  } else if (p.mode === 2) {
    p.check = 'spare';
  } else if (f.oldCleared && !p.forgetCleared) {
    p.check = 'none';
  } else {
    p.check = 'spare';
    if (old.tombstone && !old.cleared) p.stage3 = 'clear';
    else if (old.tombstone && old.cleared && f.newProcess) p.noteCleared = true;
  }
  return p;
}

function handover(f, old, reached) {
  if (!(f.build >= 2 && reached === 1)) return 'none';
  if (!old.tombstone) {
    if (old.legacyWords) return 'none';
    if (f.equal === null || f.equal === undefined) return 'compareFirst';
    return f.equal ? 'offer' : 'none';
  }
  if (!old.schemaKept || old.follow == null) return 'reoffer';
  if (!f.newProcess) return 'none';
  if (f.equal === null || f.equal === undefined) return 'compareFirst';
  return f.equal ? 'confirm' : 'none';
}

/* ---- a seeded spread ---------------------------------------------------- */

function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- the native side ---------------------------------------------------- */

/* As native counts a value for its ceilings: UTF-8 bytes, or two a code unit for
 * a string with a lone surrogate. */
function nativeBytes(s) {
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/.test(s)) return s.length * 2;
  return Buffer.byteLength(s, 'utf8');
}

function createNative(opts) {
  const o = opts || {};
  const mode = o.mode || Number(ENV.FOXY_STORE_MODE) || 1;
  const seed = o.seed != null ? o.seed : (Number(ENV.FOXY_STORE_SEED) || (Date.now() % 1000000));
  const random = rng(seed);
  const gate = new Gate(mode);
  const file = new Map(o.file || []);           // durable rows
  const rowBytes = new Map();
  let fileBytes = 0;
  for (const [k, v] of file) { const n = Buffer.byteLength(k, 'utf8') + nativeBytes(v); rowBytes.set(k, n); fileBytes += n; }
  const meta = Object.assign({ reached: mode === 1 ? 1 : mode }, o.meta || {});
  const batches = [];                            // every batch taken, of every page, in order: { gen, seq, ops }
  const filed = new Map(o.file || []);           // the file as it was when this page started
  let durableSeq = 0;                            // the page now loaded's last durable batch
  const durableBy = {};                          // gen -> its last durable batch (StoreWriter's commit is keyed by page)
  let queue = [];                                // batches taken, not committed: { gen, seq, ops }
  let commitScheduled = false;
  let failWrites = 0;
  let clock = o.clock || 1000000;
  let callNo = 0;
  let killed = false;
  let stalledSince = null;
  let retryAt = null;
  let outstandingSince = null;
  const faults = new Map();
  for (const f of o.faults || []) faults.set(f.at, f);
  const calls = [];                              // { n, kind, action, at }
  const outward = [];                            // gated actions that ran: { n, action, trueW, durable }
  const violations = [];
  const told = [];                               // what native told the page
  let win = null;
  let inner = o.inner || null;
  let reorderHeld = null;
  // the old store: what WebKit has flushed, and what it has not yet
  const oldLag = o.oldLag || 0;
  let oldFlushed = new Map(o.old || []);
  let oldPending = [];

  const native = {
    mode, seed, gate, file, meta, batches, calls, outward, violations, told,
    get durableSeq() { return durableSeq; },
    get clock() { return clock; },
    get killed() { return killed; },
  };

  function violation(what) {
    violations.push(what);
  }

  /* The page's true write number now: the batches it has posted, and one more
   * if its open batch holds writes it has not posted. */
  function trueW() {
    const s = win && win.FoxyStore && win.FoxyStore._state ? win.FoxyStore._state() : null;
    if (!s) return 0;
    return s.seq + (s.open > 0 ? 1 : 0);
  }

  function evaluate(fn) {
    if (killed || !win || !win.FoxyStore) return;
    fn(win.FoxyStore);
  }

  function reply(m, text, error) {
    if (killed) return;
    const n = ++callNo;
    calls.push({ n, kind: 'reply', action: m.action, id: m.id });
    const f = faults.get(n);
    const send = () => { if (!killed && win && win.FoxyWallet && win.FoxyWallet._scanResult) win.FoxyWallet._scanResult(m.id, text, error); };
    if (f && f.kind === 'drop') return;
    if (f && f.kind === 'killBefore') { native.kill(); return; }
    if (f && f.kind === 'delay') { later(f.turns || 3, send); return; }
    setTimeout(send, 0);
  }

  function later(turns, fn) {
    if (turns <= 0) { fn(); return; }
    setImmediate(() => later(turns - 1, fn));
  }

  function process(m) {
    if (killed) return;
    if (m && m.action === 'storePut') { storePut(m); return; }
    const action = m && typeof m.action === 'string' ? m.action : null;
    const id = m && m.id;
    const isHaptic = m && m.haptic != null && action === null;
    if (!isHaptic && (action === null || typeof id !== 'string')) return;
    const want = trueW();
    gate.arrive({ action, id, w: m.w, wg: m.wg, dl: m.dl }, clock, () => {
      if (killed) return;
      if (action !== null && !isFree(action) && gate.mode !== 1) {
        if (durableSeq < want) violation(action + ' ran with batch ' + want + ' made before it and ' + durableSeq + ' durable');
        if (gate.down) violation(action + ' ran while the store was down');
      }
      if (action !== null && !isFree(action)) outward.push({ n: calls.length, action, trueW: want, durable: durableSeq });
      if (o.killAt && o.killAt.lose && action !== null && !isFree(action) && durableSeq >= o.killAt.n && want >= o.killAt.n) {
        // carried out, and the app dies before the answer comes back
        if (inner) inner(win, m, () => {});
        native.kill();
        return;
      }
      if (inner) inner(win, m, (text, error) => reply(m, text, error));
    }, () => {
      told.push('refused ' + action);
      reply(m, null, REFUSAL);
    });
  }

  function storePut(m) {
    if (o.killAt && m.seq > o.killAt.n) {
      // the file at exactly the first n batches, then the app dies
      if (queue.length) commit(true);
      native.kill();
      return;
    }
    const verdict = gate.put(m.gen, m.seq);
    // a stall at a batch (`stallAt: { n, times }`): its commit fails that many times in a row, then lands
    if (verdict === 'accept' && o.stallAt && m.seq === o.stallAt.n && !o.stallAt.used) { o.stallAt.used = true; failWrites += o.stallAt.times || 2; }
    if (verdict === 'accept') {
      for (const op of m.ops) if (NEVER_COPIED.has(op[0]) && op[1] !== null) violation('the words crossed the bridge in a batch');
      batches.push({ gen: m.gen, seq: m.seq, ops: m.ops });
      queue.push({ gen: m.gen, seq: m.seq, ops: m.ops });
      if (outstandingSince === null) outstandingSince = clock;
      scheduleCommit();
      return;
    }
    if (verdict === 'broken') toldBroken(gate.down ? gate.down.why : (gate.copyingStopped || 'broken'));
  }

  function toldBroken(why) {
    if (gate.mode === 1) { stopCopying(why); return; }
    told.push('down ' + why);
    queue = [];
    evaluate((S) => S._down(gate.gen, why));
  }

  function toldStalled(why) {
    if (gate.mode === 1) { stopCopying(why); return; }
    const already = gate.down && gate.down.kind === 'stalled';
    gate.stall(why);
    if (!already && gate.down && gate.down.kind === 'stalled') {
      told.push('stalled ' + why);
      tellStalled(true);
    }
  }

  /* As StoreLink.tellStalled: the word left on the window as well, for a page whose store object has not run yet. */
  function tellStalled(on) {
    if (killed || !win) return;
    win.__foxyStoreStall = [gate.gen, on];
    evaluate((S) => S._stalled(gate.gen, on));
  }

  function stopCopying(why) {
    gate.stall(why);
    queue = [];
    outstandingSince = null;
    told.push('copy stopped ' + why);
    evaluate((S) => S._down(gate.gen, why));
  }

  function scheduleCommit() {
    if (commitScheduled || killed) return;
    commitScheduled = true;
    if (o.instant) { Promise.resolve().then(commit); return; }
    const r = random();
    if (r < 0.15) setTimeout(commit, Math.floor(random() * 4));
    else later(Math.floor(random() * 4), commit);
  }

  function commit(force) {
    commitScheduled = false;
    if (killed || !queue.length) return;
    if (gate.copyingStopped !== null || (gate.down && gate.down.kind === 'broken')) { queue = []; return; }
    const group = queue;
    // a fault on any batch in the group
    for (const b of group) {
      const f = faultForBatch(b.seq, b.gen);
      if (f && f.kind === 'failWrite' && !f.used) { f.used = true; failWrites += f.times || 1; }
    }
    if (failWrites > 0) {
      failWrites -= 1;
      retryAt = clock + RETRY_MS;
      toldStalled('database or disk is full');
      return;
    }
    // native's ceilings, as NativeStore.put counts them (each key's size kept, so a commit costs what it changes)
    const changed = new Map();
    for (const b of group) for (const [k, v] of b.ops) { if (NEVER_COPIED.has(k)) continue; changed.set(k, v); }
    let total = fileBytes;
    const sized = new Map();
    for (const [k, v] of changed) {
      total -= rowBytes.get(k) || 0;
      if (v === null) { sized.set(k, 0); continue; }
      const vb = nativeBytes(v);
      if (vb > 24 * MiB) { gate.broke('ceiling'); toldBroken('past a ceiling: a value of ' + vb + ' bytes'); return; }
      const n = Buffer.byteLength(k, 'utf8') + vb;
      sized.set(k, n);
      total += n;
    }
    if (total > 80 * MiB) { gate.broke('ceiling'); toldBroken('past a ceiling: a store of ' + total + ' bytes'); return; }
    queue = [];
    for (const [k, v] of changed) {
      if (v === null) { file.delete(k); rowBytes.delete(k); } else { file.set(k, v); rowBytes.set(k, sized.get(k)); }
    }
    fileBytes = total;
    // as StoreWriter: the last batch of each page in the group (a group can hold an earlier page's batches)
    const upTo = {};
    for (const b of group) upTo[b.gen] = Math.max(upTo[b.gen] || 0, b.seq);
    for (const g of Object.keys(upTo)) durableBy[g] = upTo[g];
    const mine = upTo[gate.gen];
    const killAfter = group.some((b) => { const f = faultForBatch(b.seq, b.gen); return f && f.kind === 'killAfter'; });
    if (killAfter) { if (mine) durableSeq = mine; native.kill(); return; }
    // as StoreLink.committed: the stall is the store's, and ends with any commit; the page hears only of its own batches
    const wasStalled = gate.down && gate.down.kind === 'stalled';
    outstandingSince = queue.length ? clock : null;
    retryAt = null;
    gate.landed();
    if (mine) { durableSeq = mine; gate.setDurable(gate.gen, mine, clock); }
    if (wasStalled && !(gate.down && gate.down.kind === 'stalled')) { told.push('stalled end'); tellStalled(false); }
    if (mine) evaluate((S) => S._durable(gate.gen, mine));
  }

  function faultForBatch(seq, gen) {
    for (const c of calls) {
      if (c.kind === 'put' && c.seq === seq && (gen === undefined || c.gen === undefined || c.gen === gen)) return faults.get(c.n) || null;
    }
    return null;
  }

  /* Every message the page posts. */
  function receive(m) {
    if (killed) return;
    const n = ++callNo;
    const c = { n, kind: m && m.action === 'storePut' ? 'put' : 'msg', action: m && m.action, seq: m && m.seq, gen: m && m.gen, at: clock };
    calls.push(c);
    if (reorderHeld) { const held = reorderHeld; reorderHeld = null; deliver(n, m); process(held); return; }
    deliver(n, m);
  }

  function deliver(n, m) {
    const f = faults.get(n);
    if (!f) { process(m); return; }
    switch (f.kind) {
      case 'drop': return;
      case 'delay': later(f.turns || 3, () => process(m)); return;
      case 'reorder': reorderHeld = m; return;
      case 'killBefore': native.kill(); return;
      case 'killAfter':
        if (m.action === 'storePut') { process(m); return; }    // killed once its commit lands (commit)
        process(m);
        native.kill();
        return;
      default: process(m);
    }
  }

  native.install = function (w, opts2) {
    const io = opts2 || {};
    win = w;
    if (io.inner) inner = io.inner;
    // a page loaded (again): as StoreLink.newPage, the old page's held actions are dropped and its clock forgotten;
    // what it posted and native took stays queued and is committed as before (StoreWriter)
    if (gate.gen > 0) { gate.pageGone(); outstandingSince = null; durableSeq = 0; }
    const gen = gate.newPage();
    w.__foxyStoreMode = { mode, gen };
    if (!io.noStore) {
      // as StoreWriter.view: the durable rows, then every batch taken and not yet committed
      const data = mode >= 2 ? Array.from(viewNow().entries()) : undefined;
      const stalledNow = mode >= 2 && !!(gate.down && gate.down.kind === 'stalled');
      w.__foxyStore = { mode, gen, cap: mode >= 3 ? 32 * MiB : Math.round(4.5 * MiB), offered: !!io.offered, stalled: stalledNow, report: [], data };
    }
    // the old store, as WebKit holds it: what it had flushed, and every write after it seen in order
    if (o.old && !io.keepOld) { w.localStorage.clear(); for (const [k, v] of o.old) w.localStorage.setItem(k, v); }
    oldFlushed = snapshot(w.localStorage);
    oldPending = [];
    const proto = w.Storage.prototype;
    const set = proto.setItem, remove = proto.removeItem, clr = proto.clear;
    const real = w.localStorage;                   // WebKit's store for this page (not sessionStorage, nor a later face over it)
    proto.setItem = function (k, v) { set.call(this, k, v); if (!killed && this === real) oldWrite(['set', String(k), String(v)]); };
    proto.removeItem = function (k) { remove.call(this, k); if (!killed && this === real) oldWrite(['remove', String(k)]); };
    proto.clear = function () { clr.call(this); if (!killed && this === real) oldWrite(['clear']); };
    native.receive = receive;
    if (!io.noBridge) w.webkit = { messageHandlers: { foxy: { postMessage: (m) => receive(m) } } };
    return gen;
  };

  function viewNow() {
    const v = new Map(file);
    for (const b of queue) for (const [k, val] of b.ops) { if (NEVER_COPIED.has(k)) continue; if (val === null) v.delete(k); else v.set(k, val); }
    return v;
  }

  function snapshot(s) {
    const m = new Map();
    for (let i = 0; i < s.length; i++) { const k = s.key(i); m.set(k, s.getItem(k)); }
    return m;
  }

  function oldWrite(op) {
    oldPending.push(op);
    while (oldPending.length > oldLag) {
      const [kind, k, v] = oldPending.shift();
      if (kind === 'set') oldFlushed.set(k, v);
      else if (kind === 'remove') oldFlushed.delete(k);
      else oldFlushed.clear();
    }
  }

  /* The clock: deadlines, the slow line, the stall at 10 s, the retry every 2 s. */
  native.advance = function (ms) {
    clock += ms;
    if (killed) return;
    gate.tick(clock);
    if (retryAt !== null && clock >= retryAt) { retryAt = null; commit(); }
    if (outstandingSince !== null && queue.length && clock - outstandingSince >= STALLED_MS) {
      toldStalled('no commit for ' + Math.floor((clock - outstandingSince) / 1000) + ' s');
    }
  };

  /* Batches taken and not yet durable, and actions held. */
  native.stalled = function () { return !!(gate.down && gate.down.kind === 'stalled') || retryAt !== null; };
  native.pending = function () { return { queue: queue.length, held: gate.held.length, durable: durableSeq, received: gate.received }; };

  /* Lets every scheduled commit land (each takes a few turns). */
  native.settle = async function (turns) {
    for (let i = 0; i < (turns || 40); i++) {
      if (!queue.length && !commitScheduled) return;
      // a commit may wait on a timer of a few milliseconds, which any number of turns of the loop can run ahead of
      await new Promise((r) => setTimeout(r, 1));
    }
  };

  /* The file must always be the first N batches whole. */
  native.assertPrefix = function () {
    const rebuilt = new Map(filed);
    for (const b of batches) {
      if (b.seq > (durableBy[b.gen] || 0)) break;
      for (const [k, v] of b.ops) { if (NEVER_COPIED.has(k)) continue; if (v === null) rebuilt.delete(k); else rebuilt.set(k, v); }
    }
    const a = JSON.stringify([...rebuilt].sort()), b = JSON.stringify([...file].sort());
    if (a !== b) violation('the file is not the batches taken up to the last durable one (' + JSON.stringify(durableBy) + ')');
  };

  /* The app dies: what a new launch finds. */
  native.kill = function () {
    if (!killed) {
      native.assertPrefix();
      killed = true;
    }
    return { file: new Map(file), old: new Map(oldFlushed), meta: Object.assign({}, meta), durableSeq, seed };
  };

  native.check = function () {
    native.assertPrefix();
    if (violations.length) throw new Error('the store stand-in (seed ' + seed + '): ' + violations.join('; '));
  };

  return native;
}

module.exports = { createNative, decide, Gate, VECTORS, FREE, REFUSAL, isFree, nativeBytes, rng };
