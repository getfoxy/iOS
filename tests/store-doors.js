'use strict';
/* store-doors.js — the page has one way to the store and one way out, and the screen hears of money only once it is on disk.
 *
 *     node tests/store-doors.js
 *
 * Source:
 *   - no part of the wallet, the app or the Tor gate uses localStorage or posts to the native side itself: every read
 *     and write goes through FoxyStore, and every bridge message through FoxyStore.post (Web/foxy-store.js), which
 *     cuts the batch at a gated send and stamps it;
 *   - every `_on` hook the wallet or the app names is on exactly one of the two lists (98z-store-doors.js): those
 *     that wait for the store (STORE_WAIT_HOOKS), and those that stay synchronous, each with its reason; read as the
 *     wallet's `storeDoors` installs them (FoxyWallet._storeDoors). A method that merely starts with
 *     `_onchain` is no hook.
 * Behaviour, in mode 3 (the file, the doors in force) and mode 0 (no native store, a browser):
 *   - a waiting hook, set by assignment or by its `onX` call and called through an alias as the wallet does
 *     (`var fn = FoxyWallet._onX; fn(...)`), reaches the app only after every write made before it is durable;
 *   - a free hook is heard at once, `_onArm` included;
 *   - a public call's answer reaches its caller only after the writes made before it are durable; a refusal at once;
 *   - with no native store nothing is wrapped: a hook set is the very function.
 */
const store = require('./page-store');
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const ROOT = path.join(__dirname, '..');
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1; else passed += 1;
};
const turns = async (n) => { for (let i = 0; i < (n || 50); i++) await new Promise((r) => setImmediate(r)); };

/* Code, without its comments (a line comment, a block comment), for the source checks. */
function code(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|[^:'"\\])\/\/.*$/, '$1')).join('\n');
}
const parts = (dir) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f));
const SOURCES = parts('build/wallet').concat(parts('build/app'), ['Web/foxy-tor-gate.js']);

function sourceChecks() {
  const uses = [], posts = [];
  for (const f of SOURCES) {
    const c = code(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    c.split('\n').forEach((line, i) => {
      if (/\blocalStorage\b/.test(line)) uses.push(f + ':' + (i + 1));
      if (/\.postMessage\s*\(/.test(line) && !/\b(window\.parent|e\.source|cw)\.postMessage/.test(line)) posts.push(f + ':' + (i + 1));
    });
  }
  ok(uses.length === 0, 'no part reads or writes localStorage itself: everything goes through FoxyStore', uses.join(', '));
  ok(posts.length === 0, 'no part posts to the native side itself: every message leaves by FoxyStore.post', posts.join(', '));

  const W = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-wallet.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
  const named = new Set();
  for (const m of W.matchAll(/(?:FoxyWallet|\bW|wallet\(\))\._on([A-Z][A-Za-z0-9]*)/g)) named.add('_on' + m[1]);
  for (const m of W.matchAll(/^\s*(_on[A-Z][A-Za-z0-9]*)\s*:/gm)) named.add(m[1]);
  const lists = (() => { const ctx = loadReal({}); return ctx.W._storeDoors; })();
  const wait = new Set(lists.wait), free = new Set(lists.free);
  const neither = [...named].filter((n) => !wait.has(n) && !free.has(n)).sort();
  const both = [...named].filter((n) => wait.has(n) && free.has(n));
  const stale = [...wait, ...free].filter((n) => !named.has(n));
  ok(neither.length === 0 && both.length === 0, 'every hook the wallet or the app names (' + named.size + ') is on exactly one list: '
    + wait.size + ' wait for the store, ' + free.size + ' do not', (neither.length ? 'on neither: ' + neither.join(' ') : '') + (both.length ? ' on both: ' + both.join(' ') : ''));
  ok(stale.length === 0, 'and no list names a hook that is gone', stale.join(' '));
  return lists;
}

function pageIn(mode) {
  store.setMode(mode);
  store.next({});
  const ctx = loadReal({ bridge: () => {} });
  ctx.native = ctx.window.__foxyNative ? ctx.window.__foxyNative() : null;
  store.setMode(null);
  return ctx;
}

async function behaviour(lists) {
  // ---- mode 3 ----
  const c = pageIn(3);
  const W = c.W, S = c.window.FoxyStore;
  ok(S.MODE === 3 && S._state().wired, 'a page in mode 3 runs on the file');
  let hooked = 0;
  const waitedRight = [];
  for (const name of lists.wait) {
    let heard = 0;
    W[name] = function () { heard += 1; };
    S.setItem('foxy.doors.test', name);              // a write before the hook
    const fn = W[name];                              // the wallet's alias
    fn({});
    const early = heard;
    await c.native.settle(80);
    await turns(20);
    if (early === 0 && heard === 1) waitedRight.push(name);
    hooked += 1;
  }
  ok(waitedRight.length === lists.wait.length, 'every waiting hook (' + hooked + '), called through an alias after a write, is heard only once the write is durable',
    lists.wait.filter((n) => !waitedRight.includes(n)).join(' '));
  // set by its registration call, too
  let tap = 0;
  W.onTapPaid(() => { tap += 1; });
  S.setItem('foxy.doors.test', 'tap');
  W._onTapPaid({});
  const tapEarly = tap;
  await c.native.settle(80); await turns(20);
  ok(tapEarly === 0 && tap === 1, 'a hook set by its registration call (onTapPaid) waits as well');
  const freeRight = [];
  for (const name of lists.free) {
    let heard = 0;
    W[name] = function () { heard += 1; return 'answer'; };
    S.setItem('foxy.doors.test', name);
    const fn = W[name];
    const said = fn({});
    if (heard === 1 && said === 'answer') freeRight.push(name);
  }
  ok(freeRight.length === lists.free.length, 'every free hook (' + lists.free.length + ') is heard at once, with its answer, _onArm and _onOfflineOffer among them',
    lists.free.filter((n) => !freeRight.includes(n)).join(' '));
  // a public call's answer waits; a refusal does not
  S.setItem('foxy.doors.test', 'call');
  let answered = false;
  const p = W.balanceSats().then(() => { answered = true; }, () => { answered = true; });
  const durableAt = S._state().durable, madeAt = S._state().seq + (S._state().open ? 1 : 0);
  await Promise.resolve(); await Promise.resolve();
  const early = answered;
  await c.native.settle(80); await p;
  ok(!early && answered && madeAt > durableAt, 'a public call answers its caller only once the writes before it are durable');
  let refused = false;
  S.setItem('foxy.doors.test', 'refusal');
  const q = W.connect('not a mint').then(() => {}, () => { refused = true; });
  await turns(3);
  ok(refused, 'a public call that refuses is heard at once, before the store has settled', 'durable ' + S._state().durable + ' of ' + S._state().seq);
  await q;
  // the callbacks of a payment's stages wait too
  const cbs = lists.callbacks;
  ok(['onRequestPaid', 'watch', 'payRequest', 'pay'].every((n) => cbs.includes(n)), 'a payment request\'s PAID, an invoice\'s watcher and a payment\'s stages wait as hooks do', cbs.join(' '));
  c.native.check();

  // while the store cannot save: a read answers, a send is refused, nothing payable is shown
  await stalledReads(lists);

  // ---- no native store: nothing wrapped ----
  const b = pageIn(0);
  const f1 = () => {};
  b.W._onTapPaid = f1;
  ok(b.W._onTapPaid === f1 && b.window.FoxyStore.MODE === 0, 'with no native store a hook set is the very function: nothing waits');
  const desc = Object.getOwnPropertyDescriptor(b.W, 'balanceSats');
  ok(desc && !desc.value.__foxyStoreCall, 'and no public call is wrapped');
}

/* A phone whose disk is full from the launch's first batch: the reads on the list answer, at once and
 * after a write, and answer as before once the store can save; a send is refused with the store's words. Before, the
 * balance never answered, so the home screen showed no figure at all. */
async function stalledReads(lists) {
  ok(same(lists.reads, ['balanceSats', 'rate']), 'the calls that answer while the store cannot save are two plain reads', lists.reads.join(' '));
  for (const mode of [3]) {
    store.setMode(mode);
    store.next({ stallAt: { n: 1, times: 400 } });
    const phone = nativePhone({ words: PHONE_WORDS });
    let mint = null;
    const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet && w.FoxyWallet._scanResult(id, text, err), 0);
    const c = loadReal({
      bridge: (w, m) => {
        if (m.action === 'mintRequest') return answer(w, m.id, mint.handle(m));
        if (m.action === 'log') return undefined;
        const got = phone.answer(w, m);
        if (!got) return m.id ? answer(w, m.id, null, 'not in this test') : undefined;
        return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
      },
      before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
    });
    c.W._nodeProbeDelay = [86400000, 86400000];
    c.native = c.window.__foxyNative();
    store.setMode(null);
    const W = c.W, S = c.window.FoxyStore;
    S.setItem('foxy.doors.stall', '1');
    await turns(10);
    const within = async (p) => {
      let state = 'never answered';
      p.then(() => { state = 'answered'; }, (e) => { state = 'refused: ' + String(e && e.message).slice(0, 60); });
      for (let i = 0; i < 6 && state === 'never answered'; i++) { c.native.advance(2000); await turns(10); }
      return state;
    };
    ok(S.status().stalled === true, 'mode ' + mode + ': the store stalled at its first batch');
    const before = await within(W.balanceSats());
    S.setItem('foxy.doors.stall', '2');
    const after = await within(W.balanceSats());
    const told = c.native.told.length;
    S.post({ action: 'mintRequest', id: 'doors.stalled.' + mode });
    await turns(10);
    ok(before === 'answered' && after === 'answered', 'mode ' + mode + ': while stalled the balance answers, before and after a write', before + ' / ' + after);
    ok(c.native.told.slice(told).includes('refused mintRequest'), 'mode ' + mode + ': and a send is still refused', c.native.told.slice(told).join(', '));
    c.native.check();
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* The app's store watcher (11-cards.js, watchStore) on a page loaded while the store was already stalled: it hears no
 * change, so it must read the state as it starts, and show the card at once; and it takes the card down when told. */
function stalledAtStart() {
  const { appOn } = require('./flashcard-ui-kit');
  const { JSDOM } = require('jsdom');
  const window = new JSDOM('<body></body>', { url: 'https://foxy.test/' }).window;
  const heard = [];
  window.FoxyStore = { onChange: (fn) => heard.push(fn), status: () => ({ stalled: true, card: null, at: 0 }), REFUSED: 'refused' };
  const a = appOn({ window });
  const cards = [];
  a.blockedCard = (kind) => cards.push(kind);
  a.watchStore();
  ok(same(cards, ['storeStalled']), 'a page that starts with the store stalled shows CANNOT SAVE RIGHT NOW at once', JSON.stringify(cards));
  window.FoxyStore.status = () => ({ stalled: false, card: null, at: 0 });
  const quiet = appOn({ window });
  const none = [];
  quiet.blockedCard = (kind) => none.push(kind);
  quiet.watchStore();
  ok(none.length === 0, 'and one that starts able to save shows nothing', JSON.stringify(none));
}

/* The one changed wallet line: an on-chain address is shown only once its row (and the key a payment to it needs) is
 * written. A refused write used to be logged and the address shown anyway, with its key in memory alone. */
async function addressRow() {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const ctx = loadReal({
    bridge: (w, m) => {
      const reply = (text, err) => setTimeout(() => w.FoxyWallet._scanResult(m.id, text, err), 0);
      if (m.action === 'mintRequest') return reply(mint.handle(m));
      const got = phone.answer(w, m);
      if (!got) return m.id ? reply(null, 'not in this test') : undefined;
      return Promise.resolve(got).then((r) => reply(r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true, onchain: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  await ctx.W.connect('https://m.test', { remember: true });
  // the store refuses the address list, and only it, whatever the reserve offers
  const S = ctx.window.FoxyStore, set = S.setItem;
  const realProto = ctx.window.Storage.prototype.setItem;
  const refuse = (k) => String(k) === 'foxy.cashu.onchain';
  const quota = () => { throw new ctx.window.DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
  S.setItem = function (k, v) { if (refuse(k)) quota(); return set.call(S, k, v); };
  ctx.window.Storage.prototype.setItem = function (k, v) { if (refuse(k)) quota(); return realProto.call(this, k, v); };
  const got = await ctx.W.onchainAddress().then((a) => ({ a }), (e) => ({ e }));
  S.setItem = set; ctx.window.Storage.prototype.setItem = realProto;
  ok(!!got.e && !(got.a && got.a.address), 'an on-chain address whose row the store refused is not shown', got.e ? String(got.e.message).slice(0, 80) : JSON.stringify(got.a));
  ok(!!got.e && got.e.storageFull === true, 'and the refusal says the store is full');
}

/* The stand-in under the suites, once the file is the truth (tests/page-store.js): a seam a suite lays over WebKit's
 * setItem refuses before the write, sees it made when it looks after its own call, changes what is written when it
 * changes the value on its way, and reads the file through `this`; and a page given no bridge is a browser's, with no
 * native store under it. */
async function standIn() {
  const { JSDOM } = require('jsdom');
  for (const mode of [3]) {
    store.setMode(mode);
    const dom = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'https://foxy.test/' });
    const w = dom.window;
    w.webkit = { messageHandlers: { foxy: { postMessage: () => {} } } };
    w.localStorage.setItem('kept', 'a');
    const S = w.FoxyStore;
    const proto = w.Storage.prototype, set = proto.setItem;
    const seen = [];
    proto.setItem = function (k, v) {
      if (String(k) === 'refused') throw new w.DOMException('The quota has been exceeded.', 'QuotaExceededError');
      const r = set.call(this, k, String(k) === 'changed' ? 'x' + v : v);
      seen.push([String(k), this.getItem(String(k)), this.length]);
      return r;
    };
    S.setItem('watched', 'b');
    ok(same(seen, [['watched', 'b', 2]]), 'mode ' + mode + ': a seam that looks after its own call sees the write made, through `this`', JSON.stringify(seen));
    S.setItem('changed', 'c');
    ok(S.getItem('changed') === 'xc', 'mode ' + mode + ': a seam that changes the value on its way changes what is written', String(S.getItem('changed')));
    let threw = null;
    try { S.setItem('refused', 'd'); } catch (e) { threw = e; }
    ok(!!threw && threw.name === 'QuotaExceededError' && S.getItem('refused') === null, 'mode ' + mode + ': a seam that refuses refuses before the write',
      threw ? threw.name : 'not refused');
    w.localStorage.setItem('through', 'e');
    proto.setItem = set;
    ok(S.getItem('through') === 'e' && seen.length === 3, 'mode ' + mode + ': and the page’s localStorage goes the same way', JSON.stringify(seen.slice(2)));
    const remove = proto.removeItem, gone = [];
    proto.removeItem = function (k) { const r = remove.call(this, k); gone.push([String(k), this.getItem(String(k))]); return r; };
    S.removeItem('watched');
    proto.removeItem = remove;
    ok(same(gone, [['watched', null]]) && S.getItem('watched') === null, 'mode ' + mode + ': and a removal is made where the seams’ own call reaches', JSON.stringify(gone));
    await store.storeSettled(w);
    ok(S._state().durable === S._state().seq && S._state().seq > 0, 'mode ' + mode + ': every write is in the file', JSON.stringify(S._state()));

    const bare = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'https://foxy.test/' }).window;
    const B = bare.FoxyStore;
    B.setItem('k', 'v');
    let settled = false;
    B.settled().then(() => { settled = true; });
    await turns(5);
    ok(B.MODE === 0 && bare.localStorage.getItem('k') === 'v' && settled && !bare.__foxyNative(),
      'mode ' + mode + ': a page given no bridge is a browser’s: plain localStorage, nothing to wait for', JSON.stringify({ mode: B.MODE, settled }));
    // and a bridge given to it later carries its messages as given
    const later = [];
    bare.webkit = { messageHandlers: { foxy: { postMessage: (m) => later.push(m.action) } } };
    let sent = null;
    try { B.post({ action: 'mintRequest', id: 'x1' }); sent = later.join(); } catch (e) { sent = 'threw ' + e.message; }
    ok(sent === 'mintRequest', 'mode ' + mode + ': and a bridge given to it later carries its messages', String(sent));
    store.setMode(null);
  }
}

async function main() {
  const lists = sourceChecks();
  await behaviour(lists);
  await addressRow();
  stalledAtStart();
  await standIn();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
