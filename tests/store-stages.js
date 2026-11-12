'use strict';
/* store-stages.js — the stage-1 build is Build 26, measured against Build 26 itself.
 *
 *     node tests/store-stages.js
 *
 * Stage 1 writes both stores and reads the old one; the wallet must behave exactly as Build 26 does. A fault in the
 * page object's pass-through (its key order, its hiding of the store's own keys, its schema mapping, a write it
 * swallowed or added) would be in any "mode 0" of the new page object as much as in mode 1, so the comparison is with
 * Build 26's own shipped wallet (Web/foxy-wallet.js at the Build 26 commit, `git show 34b338a6:Web/foxy-wallet.js`, or
 * the file FOXY_BUILD26_WALLET names), run on plain jsdom localStorage, beside the new wallet over the page object
 * and the native store's stand-in in mode 1.
 *
 * The same scenarios run on each, every one in a process of its own on a fresh test mint: a connect, an invoice
 * claimed, a token sent, a payment request made, a Lightning payment, the token taken back, a payment request paid
 * by a second wallet, and history read. Then:
 *   - the old store is the same, key for key and value for value (times and the random part of ids set aside, which
 *     differ between any two runs of Build 26 itself; the suite shows that first, on Build 26 against Build 26);
 *   - what reached native is the same messages in the same order and with the same content, once the store's own
 *     stamps (`w`, `wg`, `dl`) and batches (`storePut`) are set aside;
 *   - the file the stand-in kept is the old store, key for key (what the next launch's comparison will find), and
 *     no batch carried the words an old install kept.
 */
require('./page-store');   // the store under every page (tests/page-store.js)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BUILD26 = '34b338a6';
const MINT = 'https://m.test';

/* ---- one scenario, in this process (a child) ---- */

async function scenario() {
  /* The same random bytes in every run (a circuit's label, a lock's nonce, an id): what they make is all that would
   * differ, and this process is the scenario's alone. */
  const nodeCrypto = require('crypto');
  let r = 0x9e3779b9;
  const next = () => { r ^= r << 13; r >>>= 0; r ^= r >>> 17; r ^= r << 5; r >>>= 0; return r & 0xff; };
  globalThis.crypto.getRandomValues = (a) => { const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < b.length; i++) b[i] = next(); return a; };
  nodeCrypto.randomBytes = (n, cb) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = next(); if (cb) { cb(null, b); return undefined; } return b; };
  nodeCrypto.randomUUID = () => { const h = nodeCrypto.randomBytes(16).toString('hex'); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32); };
  const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
  const seen = [];
  const pages = [];
  let mint = null;
  const page = (words, keep) => {
    const phone = nativePhone({ words });
    const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
    const ctx = loadReal({
      bridge: (w, m) => {
        if (keep) seen.push(JSON.parse(JSON.stringify(m)));
        if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
        if (m.action === 'inboxAnswer' || m.action === 'log') return m.id ? reply(w, m.id, 'ok') : undefined;
        const got = phone.answer(w, m);
        if (!got) return m.id ? reply(w, m.id, null, 'not in this test') : undefined;
        return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
      },
      before: (w) => {
        phone.attach(w);
        if (!mint) mint = fakeMint(w, { p2pk: true });
        // the same random numbers in every run: an id's random part is all they make here
        let x = 7;
        w.Math.random = () => { x = (x * 48271) % 2147483647; return x / 2147483647; };
        try { if (w.crypto && w.crypto !== globalThis.crypto) w.crypto.getRandomValues = globalThis.crypto.getRandomValues; } catch (e) {}
      },
    });
    ctx.W._nodeProbeDelay = [86400000, 86400000];
    pages.push(ctx);
    return ctx;
  };
  const settle = async () => { for (let i = 0; i < 300; i++) await new Promise((r) => setTimeout(r, 0)); };
  const rx = page(PHONE_WORDS, true);
  const W = rx.W;
  const steps = [];
  const step = async (name, f) => {
    try { const r = await f(); steps.push([name, 'ok', typeof r === 'number' ? r : null]); }
    catch (e) { steps.push([name, 'threw', String(e && e.message).slice(0, 80)]); }
    await settle();
  };
  await step('connect', () => W.connect(MINT, { remember: true }));
  await step('prime locks', () => W.primeLocks());
  await step('invoice claimed', async () => W.claim((await W.invoice(1000, '')).hash));
  let sent = null;
  await step('token sent', async () => { sent = await W.sendToken(100, { unit: 'sat' }); });
  let ask = null;
  await step('request made', async () => { ask = W.paymentRequest(50, { purpose: 'receive' }); });
  await step('lightning paid', async () => { const inv = await W.invoice(200, ''); return W.pay(inv.bolt11 || inv.invoice || inv.request, () => {}); });
  await step('token taken back', () => W.receiveToken(sent && sent.token));
  const payer = page('legal winner thank year wave sausage worth useful legal winner thank yellow', false);
  await step('payer funded', async () => { await payer.W.connect(MINT, { remember: true }); return payer.W.claim((await payer.W.invoice(500, '')).hash); });
  await step('request paid', async () => {
    const want = W.decodeRequest(ask) || {};
    const t = await payer.W.sendToken(50, { unit: 'sat', lockTo: want.lockTo });
    W._requestPaid(JSON.stringify({ id: want.id, mint: MINT, unit: 'sat', proofs: W.tokenInfo(t.token).proofs }), 'inbox-1');
  });
  await step('balance', () => W.balanceSats());
  await step('history', () => (W.history ? W.history() : []).length);
  await settle();
  // what WebKit holds for this page: jsdom's own store, under the page object in every mode
  const s = rx.window.Storage.prototype;
  const real = rx.window.localStorage;
  const old = {};
  const len = Object.getOwnPropertyDescriptor(rx.window.Storage.prototype, 'length').get.call(real);
  for (let i = 0; i < len; i++) { const k = s.key.call(real, i); old[k] = s.getItem.call(real, k); }
  const native = rx.window.__foxyNative ? rx.window.__foxyNative() : null;
  if (native) await native.settle(200);
  const file = native ? Object.fromEntries(native.file) : null;
  const violations = native ? native.violations.slice() : [];
  const batches = native ? native.batches.length : 0;
  const words = native ? native.batches.some((b) => b.ops.some((op) => op[0] === 'foxy.seed.v1' || op[0] === 'foxy.seed.v1.toPhone')) : false;
  fs.writeFileSync(process.env.FOXY_STAGE_OUT, JSON.stringify({ steps, old, msgs: seen, file, violations, batches, words }));
  process.exit(0);
}

/* ---- the comparison ---- */

/* Times and the random part of ids differ between any two runs, Build 26's own included. */
function normal(v) {
  if (typeof v === 'number') {
    if (v > 1.5e12 && v < 2.5e12) return 'T';          // milliseconds
    if (v > 1.5e9 && v < 2.5e9) return 'T';            // seconds
    return v;
  }
  if (typeof v === 'string') {
    if (v.length > 1 && (v[0] === '{' || v[0] === '[')) {
      try { return JSON.stringify(normal(JSON.parse(v))); } catch (e) {}
    }
    return v.replace(/1[5-9]\d{11}/g, 'T').replace(/\b1[5-9]\d{8}\b/g, 'T');
  }
  if (Array.isArray(v)) return v.map(normal);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[normal(k)] = normal(v[k]);
    return o;
  }
  return v;
}

function message(m) {
  const o = Object.assign({}, m);
  delete o.w; delete o.wg; delete o.dl;   // the store's stamps
  delete o.id;                       // a time and a random part
  return normal(o);
}

let runs = 0;
function run(variant) {
  const env = Object.assign({}, process.env);
  if (variant.wallet) env.FOXY_WALLET_JS = variant.wallet; else delete env.FOXY_WALLET_JS;
  env.FOXY_STORE_MODE = String(variant.mode);
  env.FOXY_STAGE_OUT = path.join(require('os').tmpdir(), 'foxy-stage-' + process.pid + '-' + (++runs) + '.json');
  try {
    execFileSync(process.execPath, [__filename, '--scenario'], { env, cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'] });
    return JSON.parse(fs.readFileSync(env.FOXY_STAGE_OUT, 'utf8'));
  } catch (e) {
    throw new Error(variant.name + ': the scenario gave no result (' + (e && e.message) + ')');
  } finally {
    try { fs.unlinkSync(env.FOXY_STAGE_OUT); } catch (e) {}
  }
}

function diff(a, b, what) {
  const out = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of [...keys].sort()) {
    const x = a[k] === undefined ? undefined : JSON.stringify(normal(a[k]));
    const y = b[k] === undefined ? undefined : JSON.stringify(normal(b[k]));
    if (x !== y) out.push(what + ' ' + k + ': ' + (x === undefined ? 'absent' : x.length + ' chars') + ' / ' + (y === undefined ? 'absent' : y.length + ' chars'));
  }
  return out;
}

function msgDiff(a, b) {
  const x = a.filter((m) => m.action !== 'storePut').map(message);
  const y = b.filter((m) => m.action !== 'storePut').map(message);
  const out = [];
  if (x.length !== y.length) out.push('messages: ' + x.length + ' / ' + y.length);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = JSON.stringify(x[i]), q = JSON.stringify(y[i]);
    if (p !== q) { out.push('message ' + i + ' (' + (x[i].action || '?') + ' / ' + (y[i].action || '?') + ') differs'); if (out.length > 5) break; }
  }
  return out;
}

async function main() {
  let wallet26 = process.env.FOXY_BUILD26_WALLET || '';
  let made = '';
  if (!wallet26) {
    try {
      const text = execFileSync('git', ['show', BUILD26 + ':Web/foxy-wallet.js'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
      made = path.join(require('os').tmpdir(), 'foxy-build26-wallet-' + process.pid + '.js');
      fs.writeFileSync(made, text);
      wallet26 = made;
    } catch (e) {
      console.log('FAIL  Build 26\'s wallet is not here: set FOXY_BUILD26_WALLET, or run in a clone that has commit ' + BUILD26);
      process.exit(1);
    }
  }
  let failed = 0, passed = 0;
  const ok = (good, name, detail) => {
    console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
    if (!good) failed += 1; else passed += 1;
  };
  try {
    const a = run({ name: 'Build 26', wallet: wallet26, mode: 0 });
    const a2 = run({ name: 'Build 26 again', wallet: wallet26, mode: 0 });
    const b = run({ name: 'stage 1', wallet: null, mode: 1 });
    ok(a.steps.every((s) => s[1] === 'ok'), 'Build 26 ran every step of the scenario', JSON.stringify(a.steps.filter((s) => s[1] !== 'ok')));
    const same = diff(a.old, a2.old, 'key').concat(msgDiff(a.msgs, a2.msgs));
    ok(same.length === 0, 'Build 26 against itself: the comparison sets aside only what differs between any two runs', same.slice(0, 5).join('; '));
    ok(JSON.stringify(normal(a.steps)) === JSON.stringify(normal(b.steps)), 'every step ends the same way', JSON.stringify(b.steps));
    const store = diff(a.old, b.old, 'key');
    ok(store.length === 0, 'the old store is Build 26\'s, key for key and value for value (' + Object.keys(a.old).length + ' keys)', store.slice(0, 6).join('; '));
    const msgs = msgDiff(a.msgs, b.msgs);
    ok(msgs.length === 0, 'native heard the same ' + a.msgs.length + ' messages, in the same order, once the store\'s stamps and batches are set aside', msgs.join('; '));
    ok(b.batches > 0, 'the stage-1 page copied its writes to the file in batches (' + b.batches + ')');
    const filed = diff(Object.fromEntries(Object.entries(b.old).filter(([k]) => k !== 'foxy.seed.v1' && k !== 'foxy.seed.v1.toPhone')), b.file || {}, 'file');
    ok(filed.length === 0, 'the file holds what the old store holds, as the next launch will find it', filed.slice(0, 5).join('; '));
    ok(!b.words && b.violations.length === 0, 'no batch carried the words, and the stand-in saw no gated action run early', b.violations.join('; '));
  } finally {
    if (made) { try { fs.unlinkSync(made); } catch (e) {} }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

if (process.argv.includes('--scenario')) scenario().catch((e) => { console.error(e); process.exit(2); });
else main();
