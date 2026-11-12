'use strict';
/* page-store.js — the store under every page a suite makes.
 *
 * The page reads and writes through window.FoxyStore (Web/foxy-store.js), which
 * the app's shell loads before anything else. A suite makes its pages with
 * jsdom; requiring this file (tests/harness.js does, and every suite that makes
 * a JSDOM of its own does on its first line) makes every such window start with
 * the page object, and under it the native store's stand-in (tests/native-store.js),
 * in the mode FOXY_STORE_MODE names:
 *
 *   1 (the default, what ships)  the old store (jsdom's localStorage, WebKit's
 *       stand-in) is the truth; every write is copied to the file in batches,
 *       every gated action is stamped and measured, nothing is held.
 *   2  the file is the truth, the old store follows as the spare under the
 *       tombstone, and the doors are in force: a gated action runs only once
 *       every write made before it is durable.
 *   3  the file alone.
 *   0  the page object with no native store at all (a browser): plain localStorage.
 *
 * In modes 2 and 3 the page object starts when the page first asks for it, so a
 * store a suite lays down before the wallet runs (`o.storage`, a relaunch's
 * copy) is the file the page is given; from then on `window.localStorage` is
 * the page's view, so a suite that reads or seeds storage keeps working in
 * every mode.
 *
 * A suite's own bridge (`w.webkit = { messageHandlers: { foxy: { postMessage } } }`)
 * is kept behind the stand-in: every message reaches the stand-in first, which
 * swallows the store's own batches and passes every other message on when its
 * gate lets it. A page given no bridge has none, as a browser has.
 *
 * As the process ends, every stand-in is asked whether the file was always a
 * prefix of the batches and whether any gated action ran before the writes made
 * before it were durable; a violation fails the suite, whatever it printed.
 */
const fs = require('fs');
const path = require('path');
const N = require('./native-store');

const ROOT = path.join(__dirname, '..');
// FOXY_STORE_JS: another page object to run (a fault planted on purpose, to see a suite catch it)
const STORE_JS = fs.readFileSync(process.env.FOXY_STORE_JS || path.join(ROOT, 'Web', 'foxy-store.js'), 'utf8');
const MODE = process.env.FOXY_STORE_MODE === undefined || process.env.FOXY_STORE_MODE === '' ? 1 : Number(process.env.FOXY_STORE_MODE);
const SEED = process.env.FOXY_STORE_SEED ? Number(process.env.FOXY_STORE_SEED) : null;
const natives = [];
const MiB = 1024 * 1024;

/* The old store's own keys, as a hand-over leaves them (DESIGN 3.1). */
const TOMB_KEY = 'foxy.schema', TOMB = '1000', SCHEMA_KEPT = 'foxy.schema.kept', RESERVE = 'foxy.store.reserve',
  RESERVE_KEPT = 'foxy.store.reserve.kept', FOLLOW = 'foxy.follow';
const NEVER_COPIED = new Set(['foxy.seed.v1', 'foxy.seed.v1.toPhone']);

function snapshot(s) {
  const m = new Map();
  for (let i = 0; i < s.length; i++) { const k = s.key(i); m.set(k, s.getItem(k)); }
  return m;
}

/* A Storage-like face over the page object, for `window.localStorage` in modes 2 and 3; its prototype is Storage's, so a
 * suite that reaches WebKit's calls through it (`Object.getPrototypeOf(storage).setItem`) reaches the same ones. */
function viewOf(S, proto) {
  const face = {
    getItem: (k) => S.getItem(k),
    setItem: (k, v) => S.setItem(k, v),
    removeItem: (k) => S.removeItem(k),
    key: (i) => S.key(i),
    clear: () => S.clear(),
  };
  Object.defineProperty(face, 'length', { get: () => S.length, configurable: true });
  return new Proxy(face, {
    getPrototypeOf() { return proto; },
    get(t, p) {
      if (p in t) return t[p];
      if (typeof p === 'string') { const v = S.getItem(p); return v === null ? undefined : v; }
      return undefined;
    },
    ownKeys() { return S.keys(); },
    getOwnPropertyDescriptor(t, p) {
      if (p in t) return Object.getOwnPropertyDescriptor(t, p);
      const v = typeof p === 'string' ? S.getItem(p) : null;
      return v === null ? undefined : { value: v, enumerable: true, configurable: true, writable: true };
    },
  });
}

/* The store under one window: a stand-in in `mode`, the suite's bridge behind it. */
/* Options for the stand-in of the next page made (a kill at a batch, faults, instant commits): `next({ killAt })`. */
const pending = [];
function next(o) { pending.push(o || {}); }
let nextMode = null;
/* The mode of the pages made from now on (a suite that runs itself in several modes); null for FOXY_STORE_MODE. */
function setMode(m) { nextMode = m; }

function installStore(w, opts) {
  const o = opts || {};
  let mode = o.mode != null ? o.mode : (nextMode != null ? nextMode : MODE);
  // a page with no store of its own (an opaque origin: jsdom with no url) gets the page object and nothing under it
  let opaque = false;
  try { void w.localStorage.length; } catch (e) { opaque = true; }
  if (mode === 0 || opaque) { w.eval(STORE_JS); return null; }
  /* The suite's handlers, newest last. A suite that wraps the bridge (`const post = mh.postMessage; mh.postMessage =
   * (m) => { ...; post(m) }`) gets the stand-in's door as `post`; called again with the message being delivered, the
   * door hands it to the handler below instead, so the wrapper sees every message once, after the stand-in. */
  let chain = [];
  const depthOf = new Map();
  const front = (m) => {
    if (m && typeof m === 'object' && depthOf.has(m)) {
      const d = depthOf.get(m) - 1;
      if (d < 0) return undefined;
      depthOf.set(m, d);
      return chain[d](m);
    }
    // a page that started as a browser has no native store: its messages go straight to the suite's bridge
    if (!native) return inner(w, m);
    return native.receive(m);
  };
  const foxy = {};
  Object.defineProperty(foxy, 'postMessage', {
    enumerable: true,
    get: () => front,
    set: (f) => {
      if (f === front) { chain.pop(); return; }
      if (typeof f === 'function') chain.push(f);
    },
  });
  const face = { messageHandlers: { foxy } };
  const inner = (win, m) => {
    if (!chain.length) return undefined;
    const top = chain.length - 1;
    depthOf.set(m, top);
    try { return chain[top](m); } finally { depthOf.delete(m); }
  };
  let native = null;

  /* Once the file is the truth, a write reaches the store through whatever a suite has laid over Storage.prototype's
   * setItem and removeItem (a seam that refuses as WebKit's quota would, or that watches what lands, or that changes the
   * value on its way): each write is put to the calls as they are now, on `probe`, an object that is no store, and when
   * the call underneath every seam is reached with it, the write is made there. So a seam refuses before the write, and
   * one that looks after its own call sees the write already made, as each does over WebKit's store; one that reads
   * `this` reads the file. Laid under every
   * seam, as the page is made; in mode 1 nothing ever calls it with `probe`, and it is WebKit's own calls. */
  const proto0 = w.Storage.prototype;
  const probe = Object.create(proto0);
  const landing = { set: null, remove: null };
  let face0 = null;
  if (mode !== 1) {
    const set0 = proto0.setItem, remove0 = proto0.removeItem;
    proto0.setItem = function (k, v) {
      if (this === probe && landing.set) return landing.set(String(k), String(v));
      if (face0 && this === face0.is) return face0.setItem(k, v);
      return set0.call(this, k, v);
    };
    proto0.removeItem = function (k) {
      if (this === probe && landing.remove) return landing.remove(String(k));
      if (face0 && this === face0.is) return face0.removeItem(k);
      return remove0.call(this, k);
    };
  }

  function start() {
    let file, old;
    /* A page given no bridge in modes 2 and 3 is a browser's: there is no native store under it, as there is none in
     * Safari, and the page object is plain localStorage (mode 0). Only the app gives a page the file. */
    if (mode !== 1 && !chain.length) { w.eval(STORE_JS); return w.FoxyStore; }
    const real = snapshot(w.localStorage);
    /* A store that still holds the words an old install kept is never offered (STORAGE.md): such a phone stays in mode
     * 1 whatever the build, and so does this page. */
    if (mode !== 1 && [...real.keys()].some((k) => NEVER_COPIED.has(k))) mode = 1;
    if (mode === 1) {
      file = new Map();
      for (const [k, v] of real) if (!NEVER_COPIED.has(k)) file.set(k, v);
      old = null;
    } else {
      // the file holds what the old store held (the hand-over made them equal), the old store is left as each mode leaves it
      file = new Map();
      for (const [k, v] of real) if (!NEVER_COPIED.has(k)) file.set(k, v);
      old = new Map();
      for (const [k, v] of real) if (NEVER_COPIED.has(k)) old.set(k, v);
      if (mode === 2) {
        for (const [k, v] of real) {
          if (k === TOMB_KEY) old.set(SCHEMA_KEPT, v);
          else if (k === RESERVE) old.set(RESERVE_KEPT, v);
          else old.set(k, v);
        }
        if (!old.has(SCHEMA_KEPT)) old.set(SCHEMA_KEPT, real.get(TOMB_KEY) || '0');
        old.set(FOLLOW, 'live ');
      } else {
        old.set(FOLLOW, 'gone ');
      }
      old.set(TOMB_KEY, TOMB);
    }
    const extra = pending.shift() || {};
    native = N.createNative(Object.assign({ mode, seed: SEED != null ? SEED : undefined, file, old: old ? [...old] : undefined,
      inner, meta: { reached: mode === 1 ? 1 : mode } }, extra));
    natives.push(native);
    native.install(w, { noBridge: true });
    w.eval(STORE_JS);
    if (mode !== 1) {
      const S = w.FoxyStore;
      /* A suite that makes WebKit refuse a write (a seam laid over Storage.prototype.setItem, as WebKit's quota would
       * refuse, set before the page loaded or after) means the store refusing it. Once the file is the truth, the
       * refusal is the page object's: each write is first put to Storage.prototype's setItem as it now is, on an object
       * that is no store, so whatever a seam throws is thrown here, and jsdom's own refusal of that object (it is not a
       * Storage) means no seam refused. */
      const proto = w.Storage.prototype;
      const illegal = (e) => (e instanceof w.TypeError || e instanceof TypeError) && /Illegal invocation|not.*Storage|incompatible|implement/i.test(String(e.message));
      /* `which` is 'set' or 'remove'; `write` makes the write. The write is made where the seams' own call reaches the
       * call under them; a seam that never calls through and does not throw still has the write made after it. */
      const through = (which, f, args, write) => {
        const before = landing[which];
        let made = false, result;
        landing[which] = function () { made = true; result = write.apply(null, arguments); return result; };
        try { f.apply(probe, args); }
        catch (e) { if (made || !illegal(e)) throw e; }
        finally { landing[which] = before; }
        return made ? result : write.apply(null, args);
      };
      const set = S.setItem, remove = S.removeItem;
      S.setItem = function (k, v) { return through('set', proto.setItem, [String(k), String(v)], set); };
      S.removeItem = function (k) { return through('remove', proto.removeItem, [String(k)], remove); };
      const view = viewOf(S, proto);
      face0 = { setItem: (k, v) => S.setItem(k, v), removeItem: (k) => S.removeItem(k), is: view };
      // and a seam that reads the store it is laid over (`this.getItem`, `this.length`, `this.key`) reads the file
      Object.defineProperty(probe, 'getItem', { value: (k) => S.getItem(k) });
      Object.defineProperty(probe, 'key', { value: (i) => S.key(i) });
      Object.defineProperty(probe, 'length', { get: () => S.length });
      Object.defineProperty(w, 'localStorage', { configurable: true, get: () => view });
    }
    return w.FoxyStore;
  }

  Object.defineProperty(w, 'webkit', {
    configurable: true,
    get: () => (chain.length ? face : undefined),
    set: (v) => {
      const f = v && v.messageHandlers && v.messageHandlers.foxy;
      chain = f && typeof f.postMessage === 'function' ? [(m) => f.postMessage(m)] : [];
    },
  });
  /* FOXY_STORE_SYNCWRITES=file: every public wallet call that answered at once (no promise) and wrote to the store on
   * the way, by name, collected over the run (the screen door cannot hold those: the call's caller has the answer). */
  if (process.env.FOXY_STORE_SYNCWRITES) {
    let held;
    Object.defineProperty(w, 'FoxyWallet', {
      configurable: true,
      get: () => held,
      set: (FW) => {
        held = FW;
        if (!FW || typeof FW !== 'object') return;
        Object.keys(FW).forEach((name) => {
          const d = Object.getOwnPropertyDescriptor(FW, name);
          if (name[0] === '_' || !d || typeof d.value !== 'function') return;
          const f = d.value;
          FW[name] = function () {
            const S = w.FoxyStore, st = S && S._state ? S._state() : null;
            const before = st ? st.seq * 1e6 + st.open : 0;
            const r = f.apply(this, arguments);
            const after = S && S._state ? (S._state().seq * 1e6 + S._state().open) : 0;
            if (!(r && typeof r.then === 'function') && after !== before) syncWrites.add(name);
            return r;
          };
          Object.keys(f).forEach((k) => { FW[name][k] = f[k]; });
        });
      },
    });
  }
  if (mode === 1) { start(); }
  else {
    Object.defineProperty(w, 'FoxyStore', {
      configurable: true,
      get: () => { delete w.FoxyStore; return start(); },
    });
  }
  w.__foxyNative = () => native;
  return { native: () => native };
}

/* Every JSDOM made from here on runs its scripts over the store. */
const jsdom = require('jsdom');
if (!jsdom.JSDOM.__foxyStore) {
  const Plain = jsdom.JSDOM;
  class StoreDOM extends Plain {
    constructor(html, options) {
      super(html, options);
      const o = options || {};
      if (o.runScripts === 'dangerously' && !o.foxyNoStore) installStore(this.window, { mode: o.foxyStoreMode });
    }
  }
  StoreDOM.__foxyStore = true;
  StoreDOM.Plain = Plain;
  jsdom.JSDOM = StoreDOM;
}

const syncWrites = new Set();
process.on('exit', () => {
  if (process.env.FOXY_STORE_SYNCWRITES && syncWrites.size) {
    let had = [];
    try { had = fs.readFileSync(process.env.FOXY_STORE_SYNCWRITES, 'utf8').split('\n').filter(Boolean); } catch (e) {}
    fs.writeFileSync(process.env.FOXY_STORE_SYNCWRITES, [...new Set(had.concat([...syncWrites]))].sort().join('\n') + '\n');
  }
  const bad = [];
  for (const n of natives) {
    try { if (!n.killed) n.assertPrefix(); } catch (e) {}
    if (n.violations.length) bad.push('seed ' + n.seed + ': ' + n.violations.join('; '));
  }
  if (bad.length) {
    console.log('the store stand-in found ' + bad.length + ' page(s) breaking the rule (mode ' + MODE + '):\n  ' + bad.join('\n  '));
    process.exitCode = 1;
  }
});

/* Once the file is the truth an action leaves a commit after the writes before it: a suite that looks at what the page
 * sent straight after a call waits for this first (nothing to wait for in mode 1). */
async function storeSettled(ctx) {
  const w = ctx && (ctx.window || ctx);
  const n = w && w.__foxyNative ? w.__foxyNative() : null;
  if (!n || n.mode === 1) return;
  for (let i = 0; i < 400; i++) {
    const p = n.pending();
    if (!p.queue && !p.held) break;
    await new Promise((r) => setTimeout(r, 1));
  }
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

module.exports = { MODE, installStore, natives, MiB, next, setMode, storeSettled };
