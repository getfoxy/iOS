'use strict';
/* lnurl-fee-speed.js — Build 35: three speed-ups for a Lightning address's fee.
 *
 *     node tests/lnurl-fee-speed.js
 *
 *   1. Start sooner: well-known lookup starts once on SET AMOUNT while the amount is typed,
 *      never re-asked on every key, dropped when the address changes or on cancel, and reused
 *      by confirmation (including its warm circuit). docs/PRIVACY.md says so.
 *   2. Retry sooner: lookupLnurl retries well-known at ~2.5 s and callback at ~4 s (mints keep
 *      their 5 s floor), keeps the cap on askings and 45 s deadline, and pauses while a native
 *      host-approval alert is up (_hostPrompt).
 *   3. Remember addresses paid: stores last well-known answer in foxy.lnurl.paid after payment,
 *      goes straight to callback on repeat payments, keeps amount & description-hash checks,
 *      falls back once to fresh well-known on hash mismatch / error / limits refusal, enforces
 *      age limit & cap, clears on clearHistory & wipeDevice, and never logs the address.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0;
const lines = [];
const ok = (good, name, detail) => {
  lines.push((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const META1 = '[["text/plain","Pay alice"]]';
const META2 = '[["text/plain","Pay alice v2"]]';

/* Build a valid bech32 BOLT11 invoice carrying the given amount prefix and description hash of `meta`. */
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(vals) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of vals) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk ^= GEN[i];
  }
  return chk;
}
function hrpExpand(hrp) {
  const out = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >>> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}
function to5(bytes) {
  const out = [];
  let acc = 0, bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) { bits -= 5; out.push((acc >>> bits) & 31); }
  }
  if (bits > 0) out.push((acc << (5 - bits)) & 31);
  return out;
}
function invoiceFor(hrp, meta) {
  const h = crypto.createHash('sha256').update(Buffer.from(meta, 'utf8')).digest();
  const ts = [0, 0, 0, 0, 0, 0, 1];
  const hWords = to5(h);
  // tag 23 = description hash ('h'), length 52 (5-bit words)
  const data = ts.concat([23, 1, 20], hWords, new Array(104).fill(0));
  const pm = polymod(hrpExpand(hrp).concat(data, [0, 0, 0, 0, 0, 0])) ^ 1;
  const chk = [];
  for (let i = 0; i < 6; i++) chk.push((pm >>> (5 * (5 - i))) & 31);
  return hrp + '1' + data.concat(chk).map((x) => CHARSET[x]).join('');
}

const INV10_M1 = invoiceFor('lnbc100n', META1);
const INV10_M2 = invoiceFor('lnbc100n', META2);
const INV10_4_M1 = invoiceFor('lnbc104000p', META1);
const INV5_M1 = invoiceFor('lnbc50n', META1);

const reply200 = (obj) => '200\n' + JSON.stringify(obj);
const isWell = (u) => /\/\.well-known\/lnurlp\//.test(u);
const isCb = (u) => /\/cb(\?|$)/.test(u);

function addressCtx(respond, extraStorage) {
  const phone = nativePhone({ words: PHONE_WORDS });
  const asked = [];
  const counts = {};
  const t0 = Date.now();
  const ctx = loadReal({
    storage: extraStorage || {},
    before: (w) => phone.attach(w),
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const key = m.url.replace(/\?.*$/, '');
        const n = (counts[key] = (counts[key] || 0) + 1);
        const rec = { url: m.url, circuit: String(m.circuit || ''), n, at: Date.now() - t0 };
        asked.push(rec);
        const ans = respond(m.url, n, rec);
        if (ans === 'hang') return;
        if (ans && typeof ans === 'object' && typeof ans.delay === 'number') {
          setTimeout(() => {
            if (ans.err) w.FoxyWallet._scanResult(m.id, null, ans.err);
            else w.FoxyWallet._scanResult(m.id, ans.reply, null);
          }, ans.delay);
          return;
        }
        setTimeout(() => w.FoxyWallet._scanResult(m.id, ans, null), 0);
        return;
      }
      const got = phone.answer(w, m);
      if (got) return Promise.resolve(got).then((r) => setTimeout(() => w.FoxyWallet._scanResult(m.id, r[0], r[1]), 0));
      setTimeout(() => w.FoxyWallet._scanResult(m.id, 'ok', null), 0);
    },
  });
  return {
    ctx, W: ctx.W, asked, t0,
    of: (re) => asked.filter((a) => (typeof re === 'function' ? re(a.url) : re.test(a.url))),
  };
}

/* Lift the app's send methods from build/foxy-app.js onto a minimal state holder with real window.FoxyWallet. */
function liftSend(W, initialState) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
  const names = ['typedSats', 'sendSatsNow', 'sendAsk', 'sendToAsk', 'quoteSendFee',
                 'lnurlEarlyDrop', 'lnurlEarlyFor', 'syncLnurlEarly', 'syncSend'];
  const picked = {};
  for (const name of names) {
    const re = new RegExp('\\n  ' + name + '\\([^)]*\\) \\{');
    const m = re.exec(src);
    if (!m) continue;
    let i = m.index + m[0].length - 1, depth = 0;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (depth === 0) { i++; break; } }
    }
    picked[name] = src.slice(m.index, i).trim();
  }
  const body = 'return {\n' + Object.values(picked).join(',\n') + '\n};';
  const prevWin = global.window;
  global.window = { FoxyWallet: W };
  const methods = (new Function(body))();
  const app = Object.assign({
    state: Object.assign({
      screen: 'home', flow: '', recipient: '', recipientKind: '',
      unit: 'SATS', amount: '', sendSats: 0, quotingFee: false,
      quotedFee: null, quotedAmt: null, sendFee: null,
    }, initialState || {}),
    setState(patch) {
      const next = typeof patch === 'function' ? patch(this.state) : patch;
      this.state = Object.assign({}, this.state, next);
    },
    wantedSats() { return Math.round(Number(this.state.amount || 0)); },
    offlineNow() { return false; },
    connecting() { return false; },
    twoUnitsOn() { return false; },
    cardSendNow() { return false; },
    feeQuotesAgain() {},
    restore() { global.window = prevWin; },
  }, methods);
  return app;
}

/* ---- Part 1: Start sooner (early well-known lookup) ---- */
async function part1() {
  // 1A. Starts once on SET AMOUNT, not on every key, reused on confirmation with warm circuit
  const t = addressCtx((url) => (isWell(url)
    ? reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 })
    : reply200({ pr: INV10_M1 })));
  t.W.quoteFee = (pr) => Promise.resolve({ quote: { quote: 'q1' }, feeReserve: 2, amount: 10, bolt11: pr });
  const app = liftSend(t.W, { screen: 'amount', flow: 'send', recipientKind: 'email', recipient: 'alice@addr.test', unit: 'SATS', amount: '' });
  try {
    app.syncSend();
    await pause(30);
    const wellAfterOpen = t.of(isWell).length;
    const cbAfterOpen = t.of(isCb).length;
    // Simulate typing amount digits: must NOT re-ask well-known
    app.setState({ amount: '1' }); app.syncSend();
    app.setState({ amount: '10' }); app.syncSend();
    await pause(30);
    const wellAfterType = t.of(isWell).length;
    ok(wellAfterOpen === 1 && cbAfterOpen === 0 && wellAfterType === 1,
       '1A. early lookup starts once on SET AMOUNT, asks no callback, and does not repeat on typing',
       JSON.stringify({ wellAfterOpen, cbAfterOpen, wellAfterType }));

    // Confirm: reuses early well-known answer and goes straight to callback on the same warm circuit
    app.setState({ screen: 'sendConfirm' });
    app.syncSend();
    await pause(50);
    const wAsks = t.of(isWell);
    const cAsks = t.of(isCb);
    ok(wAsks.length === 1 && cAsks.length === 1 && cAsks[0].circuit === wAsks[0].circuit && app.state.quotedFee === 2,
       '1A. confirmation takes the early well-known answer (1 well-known total) and rides its warm circuit',
       JSON.stringify({ well: wAsks.length, cb: cAsks.length, sameCircuit: cAsks[0] && wAsks[0] && cAsks[0].circuit === wAsks[0].circuit, fee: app.state.quotedFee }));
  } finally {
    app.restore();
  }

  // 1B. Address changed while the early lookup is out
  const t2 = addressCtx((url) => {
    if (/\/alice$/.test(url)) return 'hang';
    if (/\/bob$/.test(url)) return reply200({ tag: 'payRequest', callback: 'https://addr.test/cb-bob', minSendable: 1000, maxSendable: 100000000, metadata: META1 });
    return reply200({ pr: INV10_M1 });
  });
  t2.W._askAgainMs = 40;
  t2.W.quoteFee = (pr) => Promise.resolve({ quote: { quote: 'q2' }, feeReserve: 3, amount: 10, bolt11: pr });
  const app2 = liftSend(t2.W, { screen: 'amount', flow: 'send', recipientKind: 'email', recipient: 'alice@addr.test', unit: 'SATS', amount: '10' });
  try {
    app2.syncSend();
    await pause(20);
    const aliceBefore = t2.of(/\/alice$/).length;
    // Switch address to bob while alice is hanging
    app2.setState({ recipient: 'bob@addr.test' });
    app2.syncSend();
    await pause(120);
    const aliceAfter = t2.of(/\/alice$/).length;
    const bobWell = t2.of(/\/bob$/).length;
    app2.setState({ screen: 'sendConfirm' });
    app2.syncSend();
    await pause(50);
    const bobCb = t2.of(/\/cb-bob/).length;
    ok(aliceBefore === 1 && aliceAfter === 1 && bobWell === 1 && bobCb === 1 && app2.state.quotedFee === 3,
       '1B. changing address while early lookup is out drops the old lookup (stops retrying) and uses the new address',
       JSON.stringify({ aliceBefore, aliceAfter, bobWell, bobCb, fee: app2.state.quotedFee }));
  } finally {
    app2.restore();
  }

  // 1C. Cancel while the early lookup is out
  const t3 = addressCtx(() => 'hang');
  t3.W._askAgainMs = 40;
  const app3 = liftSend(t3.W, { screen: 'amount', flow: 'send', recipientKind: 'email', recipient: 'alice@addr.test', unit: 'SATS', amount: '' });
  try {
    app3.syncSend();
    await pause(20);
    const beforeCancel = t3.of(/\/alice$/).length;
    app3.setState({ screen: 'home', flow: '' });
    app3.syncSend();
    await pause(120);
    const afterCancel = t3.of(/\/alice$/).length;
    ok(beforeCancel === 1 && afterCancel === 1 && app3._lnurlEarly === null,
       '1C. canceling out of SET AMOUNT drops the early lookup and stops further retries',
       JSON.stringify({ beforeCancel, afterCancel, early: app3._lnurlEarly }));
  } finally {
    app3.restore();
  }

  // 1D. docs/PRIVACY.md mentions that the server sees the lookup even if the person cancels
  const privacy = fs.readFileSync(path.join(__dirname, '..', 'docs', 'PRIVACY.md'), 'utf8');
  ok(/even if you cancel/i.test(privacy), '1D. docs/PRIVACY.md states that the server sees the lookup even if you cancel');
}

/* ---- Part 2: Retry sooner & alert pause ---- */
async function part2() {
  // 2A. Well-known: first asking never answers -> second asking at ~2.5 s (not 5 s)
  const wellHang = async () => {
    const t = addressCtx((url, n) => {
      if (isWell(url)) return n === 1 ? 'hang' : reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 });
      return reply200({ pr: INV10_M1 });
    });
    const t0 = Date.now();
    const found = await t.W.lookupLnurl('alice@addr.test', 10);
    const wAsks = t.of(isWell);
    const gap = wAsks.length >= 2 ? (wAsks[1].at - wAsks[0].at) : -1;
    ok(found && found.pr === INV10_M1 && wAsks.length === 2 && gap >= 2300 && gap <= 3500,
       '2A. well-known with first asking hung retries at ~2.5 s (not 5 s)',
       'gap=' + gap + ' ms, total=' + (Date.now() - t0) + ' ms');
    ok(t.W._askAgainWait('https://m.test') === 5000,
       '2C. mints keep their 5 s ask-again floor', String(t.W._askAgainWait('https://m.test')));
  };

  // 2B. Callback: first asking never answers -> second asking at ~4 s (slower than well-known, faster than 5 s)
  const cbHang = async () => {
    const t = addressCtx((url, n) => {
      if (isWell(url)) return reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 });
      return n === 1 ? 'hang' : reply200({ pr: INV10_M1 });
    });
    const found = await t.W.lookupLnurl('alice@addr.test', 10);
    const cAsks = t.of(isCb);
    const gap = cAsks.length >= 2 ? (cAsks[1].at - cAsks[0].at) : -1;
    ok(found && found.pr === INV10_M1 && cAsks.length === 2 && gap >= 3800 && gap <= 4700,
       '2B. callback with first asking hung retries at ~4 s (gentler than well-known, faster than 5 s)',
       'gap=' + gap + ' ms');
  };

  // 2D. Alert pause: time the host-approval alert is up is NOT counted in the retry wait
  const alertPause = async () => {
    const t = addressCtx((url, n) => {
      if (isWell(url)) return n === 1 ? 'hang' : reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 });
      return reply200({ pr: INV10_M1 });
    });
    const p = t.W.lookupLnurl('alice@addr.test', 10);
    await pause(30);
    const hasPrompt = typeof t.W._hostPrompt === 'function';
    if (hasPrompt) t.W._hostPrompt(true);
    await pause(3100); // > 2.5 s while alert is up
    const duringAlert = t.of(isWell).length;
    const alertDownAt = Date.now() - t.t0;
    if (hasPrompt) t.W._hostPrompt(false);
    const found = await p;
    const wAsks = t.of(isWell);
    const afterAlertGap = wAsks.length >= 2 ? (wAsks[1].at - alertDownAt) : -1;
    ok(hasPrompt && found && found.pr === INV10_M1 && duringAlert === 1 && wAsks.length === 2 && afterAlertGap >= 2200 && afterAlertGap <= 3400,
       '2D. wait does not count time the host-approval alert is up',
       JSON.stringify({ hasPrompt, duringAlert, afterAlertGap, asks: wAsks.map((a) => a.at) }));
  };

  await Promise.all([wellHang(), cbHang(), alertPause()]);
}

/* ---- Part 3: Remember addresses paid ---- */
async function part3() {
  // 3A. Remembered only after payment, straight to callback, checks still enforced, never logged
  const logs = [];
  const origLog = console.log, origWarn = console.warn;
  console.log = (...a) => { logs.push(a.join(' ')); };
  console.warn = (...a) => { logs.push(a.join(' ')); };
  try {
    let metaNow = META1, cbPath = '/cb', minMsat = 1000, maxMsat = 100000000, invNow = INV10_M1, cbFailOnce = false;
    const t = addressCtx((url) => {
      if (isWell(url)) return reply200({ tag: 'payRequest', callback: 'https://addr.test' + cbPath, minSendable: minMsat, maxSendable: maxMsat, metadata: metaNow, commentAllowed: 20 });
      if (cbFailOnce && /\/cb\?/.test(url)) { cbFailOnce = false; return '500\n{}'; }
      if (/\/cb2\?/.test(url) || /\/cb\?/.test(url)) return reply200({ pr: invNow });
      return '404\n{}';
    });
    t.W.pay = () => Promise.resolve({ hash: 'h1', feeSats: 0 });

    // lookupLnurl alone does NOT remember
    await t.W.lookupLnurl('alice@addr.test', 10);
    const storedAfterLookup = t.ctx.storage.getItem('foxy.lnurl.paid');
    await t.W.lookupLnurl('alice@addr.test', 10);
    ok(!storedAfterLookup && t.of(isWell).length === 2,
       '3A. lookupLnurl alone does not remember an unpaid address',
       JSON.stringify({ storedAfterLookup, wellAsks: t.of(isWell).length }));

    // payLnurl remembers it
    await t.W.payLnurl('alice@addr.test', 10);
    const wellBeforeRepeat = t.of(isWell).length;
    const cbBeforeRepeat = t.of(isCb).length;
    const f2 = await t.W.lookupLnurl('alice@addr.test', 10);
    ok(f2 && f2.pr === INV10_M1 && t.of(isWell).length === wellBeforeRepeat && t.of(isCb).length === cbBeforeRepeat + 1,
       '3A. after paying, next lookup goes straight to callback (0 well-known requests)',
       JSON.stringify({ wellDelta: t.of(isWell).length - wellBeforeRepeat, cbDelta: t.of(isCb).length - cbBeforeRepeat }));

    // prefetchLnurl on a remembered address makes 0 network requests
    const beforePre = t.asked.length;
    const pre = typeof t.W.prefetchLnurl === 'function' ? await t.W.prefetchLnurl('alice@addr.test') : null;
    ok(pre && pre.fromPaid === true && t.asked.length === beforePre,
       '3A. prefetchLnurl on a remembered paid address makes 0 network requests',
       JSON.stringify({ fromPaid: pre && pre.fromPaid, askedDelta: t.asked.length - beforePre }));

    // 3B. Changed metadata at a remembered address: hash mismatch triggers 1 fresh well-known retry and succeeds
    metaNow = META2;
    invNow = INV10_M2;
    const wellBeforeMeta = t.of(isWell).length;
    const f3 = await t.W.lookupLnurl('alice@addr.test', 10);
    ok(f3 && f3.pr === INV10_M2 && t.of(isWell).length === wellBeforeMeta + 1,
       '3B. changed metadata at remembered address asks well-known once and succeeds silently',
       JSON.stringify({ wellDelta: t.of(isWell).length - wellBeforeMeta }));
    // Subsequent lookup uses updated META2 straight to callback
    const wellAfterMeta = t.of(isWell).length;
    const f4 = await t.W.lookupLnurl('alice@addr.test', 10);
    ok(f4 && f4.pr === INV10_M2 && t.of(isWell).length === wellAfterMeta,
       '3B. updated metadata is kept so the next lookup skips well-known again',
       JSON.stringify({ wellDelta: t.of(isWell).length - wellAfterMeta }));

    // 3C-1. Remembered callback returns error -> asks well-known once -> gets new callback -> succeeds
    cbFailOnce = true;
    cbPath = '/cb2';
    const wellBeforeErr = t.of(isWell).length;
    const f5 = await t.W.lookupLnurl('alice@addr.test', 10);
    ok(f5 && f5.pr === INV10_M2 && t.of(isWell).length === wellBeforeErr + 1 && t.of(/\/cb2\?/).length === 1,
       '3C. error on remembered callback asks address again once and succeeds on new callback',
       JSON.stringify({ wellDelta: t.of(isWell).length - wellBeforeErr, cb2: t.of(/\/cb2\?/).length }));

    // 3C-2. Remembered limits refuse amount -> asks well-known once -> new limits allow -> succeeds
    metaNow = META1;
    cbPath = '/cb';
    invNow = INV5_M1;
    // Seed stored entry with minSendable = 10000 msat (10 sats), while server now allows 1000 msat
    t.ctx.storage.setItem('foxy.lnurl.paid', JSON.stringify({
      'alice@addr.test': { callback: 'https://addr.test/cb', minSendable: 10000, maxSendable: 100000000, metadata: META1, commentAllowed: 0, at: Date.now() },
    }));
    const wellBeforeLim = t.of(isWell).length;
    const f6 = await t.W.lookupLnurl('alice@addr.test', 5);
    ok(f6 && f6.pr === INV5_M1 && t.of(isWell).length === wellBeforeLim + 1,
       '3C. remembered limits refusing the amount asks address again once before telling the person',
       JSON.stringify({ wellDelta: t.of(isWell).length - wellBeforeLim }));

    // 3C-3. Amount check still refuses wrong amount even on remembered address
    invNow = INV10_4_M1;
    let wrongMsg = '';
    try { await t.W.lookupLnurl('alice@addr.test', 10); } catch (e) { wrongMsg = e.message; }
    ok(/Not paying it/.test(wrongMsg), '3A. amount check still refuses mismatched invoice on remembered address', wrongMsg);

    // 3D. Never logged
    const leaked = logs.filter((l) => /alice@addr\.test/i.test(l));
    ok(leaked.length === 0, '3D. remembered address is never written to logs', JSON.stringify(leaked));

    // 3D. Age limit
    invNow = INV10_M1;
    t.W._lnurlPaidMaxAgeMs = 1000;
    t.ctx.storage.setItem('foxy.lnurl.paid', JSON.stringify({
      'alice@addr.test': { callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1, commentAllowed: 0, at: Date.now() - 5000 },
    }));
    const wellBeforeExp = t.of(isWell).length;
    await t.W.lookupLnurl('alice@addr.test', 10);
    ok(t.of(isWell).length === wellBeforeExp + 1, '3D. expired remembered address is ignored and asked fresh',
       JSON.stringify({ wellDelta: t.of(isWell).length - wellBeforeExp }));
    t.W._lnurlPaidMaxAgeMs = 0;

    // 3D. Cap on how many are kept
    t.W._lnurlPaidCap = 3;
    t.ctx.storage.removeItem('foxy.lnurl.paid');
    for (const u of ['a1@addr.test', 'a2@addr.test', 'a3@addr.test', 'a4@addr.test']) {
      await t.W.payLnurl(u, 10);
      await pause(5);
    }
    const capped = JSON.parse(t.ctx.storage.getItem('foxy.lnurl.paid') || '{}');
    ok(Object.keys(capped).length === 3 && !capped['a1@addr.test'] && !!capped['a4@addr.test'],
       '3D. cap evicts oldest remembered address', JSON.stringify(Object.keys(capped)));
    t.W._lnurlPaidCap = 0;

    // 3D. Cleared by clearHistory and wipeDevice
    t.W.clearHistory();
    ok(!t.ctx.storage.getItem('foxy.lnurl.paid'), '3D. clearHistory clears remembered paid addresses');
    await t.W.payLnurl('a4@addr.test', 10);
    ok(!!t.ctx.storage.getItem('foxy.lnurl.paid'), '3D. repopulated after paying again');
    await t.W.wipeDevice();
    ok(!t.ctx.storage.getItem('foxy.lnurl.paid'), '3D. wipeDevice clears remembered paid addresses');
  } finally {
    console.log = origLog;
    console.warn = origWarn;
  }
}

/* ---- Part 4: Measure confirmation-to-fee timing ---- */
async function part4Measure() {
  // Realistic simulated network latencies: well-known 600ms, callback 400ms, melt quote 200ms (scaled 1:1)
  const WELL_MS = 600, CB_MS = 400, MELT_MS = 200, TYPE_MS = 700;
  const makeSlow = () => {
    const t = addressCtx((url) => (isWell(url)
      ? { delay: WELL_MS, reply: reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 }) }
      : { delay: CB_MS, reply: reply200({ pr: INV10_M1 }) }));
    t.W.quoteFee = (pr) => pause(MELT_MS).then(() => ({ quote: { quote: 'q' }, feeReserve: 2, amount: 10, bolt11: pr }));
    t.W.pay = () => Promise.resolve({ hash: 'h', feeSats: 0 });
    return t;
  };

  // Baseline (no early lookup, new address): confirmation does well-known + callback + melt quote
  const tBase = makeSlow();
  const b0 = Date.now();
  const fBase = await tBase.W.lookupLnurl('alice@addr.test', 10);
  await tBase.W.quoteFee(fBase.pr);
  const baselineMs = Date.now() - b0;

  // Speed-up 1 (early lookup while user types for TYPE_MS, then confirmation)
  const tEarly = makeSlow();
  const app = liftSend(tEarly.W, { screen: 'amount', flow: 'send', recipientKind: 'email', recipient: 'alice@addr.test', unit: 'SATS', amount: '10' });
  let earlyConfirmMs = 0;
  try {
    app.syncSend();
    await pause(TYPE_MS);
    const e0 = Date.now();
    app.setState({ screen: 'sendConfirm' });
    app.syncSend();
    while (app.state.quotingFee || app.state.quotedFee === null) await pause(10);
    earlyConfirmMs = Date.now() - e0;
  } finally {
    app.restore();
  }

  // Speed-up 3 (repeat paid address: straight to callback + melt quote, 0 well-known)
  await tBase.W.payLnurl('alice@addr.test', 10, '', null, { found: fBase });
  const r0 = Date.now();
  const fRep = await tBase.W.lookupLnurl('alice@addr.test', 10);
  await tBase.W.quoteFee(fRep.pr);
  const repeatConfirmMs = Date.now() - r0;

  ok(earlyConfirmMs < baselineMs - 400 && repeatConfirmMs < baselineMs - 400,
     '4. measured confirmation-to-fee speedup',
     'baseline=' + baselineMs + 'ms, early-lookup=' + earlyConfirmMs + 'ms, repeat-paid=' + repeatConfirmMs + 'ms');
}

/* ---- Part 5: Regression tests for the 6 independent review findings ---- */
async function part5ReviewFixes() {
  // Finding 1: Lock-screen / background guard + drop on pinLock & putAway
  const t1 = addressCtx((url) => (isWell(url)
    ? reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 })
    : reply200({ pr: INV10_M1 })));
  const app1 = liftSend(t1.W, { screen: 'amount', flow: 'send', recipientKind: 'email', recipient: 'alice@addr.test', unit: 'SATS', amount: '' });
  try {
    app1._pinLocked = true;
    app1.syncSend();
    await pause(30);
    const whileLocked = t1.of(isWell).length;
    app1._pinLocked = false;
    app1._putAway = true;
    app1.syncSend();
    await pause(30);
    const whileAway = t1.of(isWell).length;
    ok(whileLocked === 0 && whileAway === 0,
       '5.1 syncLnurlEarly does nothing while _pinLocked or _putAway',
       JSON.stringify({ whileLocked, whileAway }));
  } finally {
    app1.restore();
  }
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
  ok(/pinLock\(\) \{[\s\S]*?if \(this\.lnurlEarlyDrop\) this\.lnurlEarlyDrop\(\);/.test(appSrc)
     && /putAway\(on\) \{[\s\S]*?if \(this\.lnurlEarlyDrop\) this\.lnurlEarlyDrop\(\);/.test(appSrc),
     '5.1 pinLock() and putAway(true) both drop any early Lightning address lookup');

  // Finding 2: Replace Seed (clearNativeSecrets(true, ...)) clears foxy.lnurl.paid and lnurlLastMeta
  const t2 = addressCtx((url) => (isWell(url)
    ? reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 })
    : reply200({ pr: INV10_M1 })));
  t2.W.pay = () => Promise.resolve({ hash: 'h', feeSats: 0 });
  await t2.W.payLnurl('alice@addr.test', 10);
  const hadBeforeSeedChange = !!t2.ctx.storage.getItem('foxy.lnurl.paid');
  await t2.W.seedForget();
  const hasAfterSeedChange = !!t2.ctx.storage.getItem('foxy.lnurl.paid');
  ok(hadBeforeSeedChange && !hasAfterSeedChange,
     '5.2 clearNativeSecrets(seedChanged=true) clears foxy.lnurl.paid',
     JSON.stringify({ hadBeforeSeedChange, hasAfterSeedChange }));
  const privDoc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'PRIVACY.md'), 'utf8');
  const storDoc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'STORAGE.md'), 'utf8');
  ok(/replace the recovery words/i.test(privDoc) && /REPLACE SEED/i.test(storDoc),
     '5.2 docs/PRIVACY.md and docs/STORAGE.md document clearing on Replace Seed');

  // Finding 3: Mint retry timer bug when paused mid-early-check (fullWait kept separate from remain)
  const mintPauseTest = async () => {
    const phone2 = nativePhone({ words: PHONE_WORDS });
    let mint2 = null, qn2 = 0, give429 = false;
    const asks2 = [];
    const t02 = Date.now();
    const ctx2 = loadReal({
      before: (w) => { phone2.attach(w); mint2 = fakeMint(w, { p2pk: true }); },
      bridge: (w, m) => {
        if (m.action === 'mintRequest') {
          const p = new URL(m.url).pathname;
          if (give429 && p === '/v1/info') {
            setTimeout(() => w.FoxyWallet._scanResult(m.id, '429\n{"detail":"busy"}', null), 0);
            return;
          }
          if (p === '/v1/mint/quote/bolt11') {
            qn2 += 1;
            asks2.push(Date.now() - t02);
            if (qn2 === 1) return; // first asking hangs
          }
          setTimeout(() => w.FoxyWallet._scanResult(m.id, mint2.handle(m), null), 0);
          return;
        }
        const got = phone2.answer(w, m);
        if (got) return Promise.resolve(got).then((r) => setTimeout(() => w.FoxyWallet._scanResult(m.id, r[0], r[1]), 0));
        setTimeout(() => w.FoxyWallet._scanResult(m.id, 'ok', null), 0);
      },
    });
    ctx2.W._nodeProbeDelay = [86400000, 86400000];
    ctx2.W._busyPauseMs = 0;
    await ctx2.W.connect('https://m.test', null, null, { remember: true });
    give429 = true;
    await ctx2.W.nativeRequest({ endpoint: 'https://m.test/v1/info', method: 'GET', foxyFresh: true }).catch(() => {});
    give429 = false;
    // Now askAgainWait('https://m.test', 0, true) === 5000 (not 3000), while ms === 5000 so sooner === true!
    const startAt = Date.now() - t02;
    const invP = ctx2.W.invoice(100, '');
    await pause(1000);
    ctx2.W._hostPrompt(true);
    await pause(1500);
    ctx2.W._hostPrompt(false);
    await invP;
    const elapsed = asks2.length >= 2 ? (asks2[1] - asks2[0]) : -1;
    // Non-alert wait should be ~5000 ms + 1500 ms alert = ~6500 ms (6100..7300 ms), NOT ~4500 ms (negative remainder bug)
    ok(asks2.length === 2 && elapsed >= 6100 && elapsed <= 7300,
       '5.3 paused mint early-check resumes with fullWait preserved (~5s non-alert + 1.5s alert)',
       'elapsed=' + elapsed + 'ms, asks=' + JSON.stringify(asks2.map((x) => x - startAt)));
  };

  // Finding 4: Two-unit mint 'currency' screen preserves _lnurlEarly (no double lookup)
  const t4 = addressCtx((url) => (isWell(url)
    ? reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 })
    : reply200({ pr: INV10_M1 })));
  t4.W.quoteFee = (pr) => Promise.resolve({ quote: { quote: 'q4' }, feeReserve: 2, amount: 10, bolt11: pr });
  const app4 = liftSend(t4.W, { screen: 'amount', flow: 'send', recipientKind: 'email', recipient: 'alice@addr.test', unit: 'SATS', amount: '10' });
  try {
    app4.syncSend();
    await pause(30);
    app4.setState({ screen: 'currency' });
    app4.syncSend();
    const keptOnCurrency = !!(app4._lnurlEarly && app4._lnurlEarly.addr === 'alice@addr.test');
    app4.setState({ screen: 'sendConfirm' });
    app4.syncSend();
    await pause(40);
    ok(keptOnCurrency && t4.of(isWell).length === 1 && t4.of(isCb).length === 1,
       '5.4 currency screen preserves early lookup without double-fetching well-known',
       JSON.stringify({ keptOnCurrency, well: t4.of(isWell).length, cb: t4.of(isCb).length }));
  } finally {
    app4.restore();
  }

  // Finding 5: Storage cap refuses oversized callback (>2048) and oversized metadata (>16384)
  const bigCb = 'https://addr.test/cb/' + 'x'.repeat(2050);
  const t5a = addressCtx((url) => (isWell(url)
    ? reply200({ tag: 'payRequest', callback: bigCb, minSendable: 1000, maxSendable: 100000000, metadata: META1 })
    : reply200({ pr: INV10_M1 })));
  t5a.W.pay = () => Promise.resolve({ hash: 'h', feeSats: 0 });
  await t5a.W.payLnurl('bigcb@addr.test', 10);
  const bigMeta = JSON.stringify([['text/plain', 'a'.repeat(16400)]]);
  const bigMetaInv = invoiceFor('lnbc100n', bigMeta);
  const t5b = addressCtx((url) => (isWell(url)
    ? reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: bigMeta })
    : reply200({ pr: bigMetaInv })));
  t5b.W.pay = () => Promise.resolve({ hash: 'h', feeSats: 0 });
  await t5b.W.payLnurl('bigmeta@addr.test', 10);
  ok(!t5a.ctx.storage.getItem('foxy.lnurl.paid') && !t5b.ctx.storage.getItem('foxy.lnurl.paid'),
     '5.5 oversized callback (>2048) and metadata (>16384) are not cached in foxy.lnurl.paid',
     JSON.stringify({ cbCached: !!t5a.ctx.storage.getItem('foxy.lnurl.paid'), metaCached: !!t5b.ctx.storage.getItem('foxy.lnurl.paid') }));

  // Finding 6: Explicit host denial or neverSent (offline/no-Tor) does NOT forget or retry remembered entry
  let cbErr = '';
  const t6 = addressCtx((url) => {
    if (isWell(url)) return reply200({ tag: 'payRequest', callback: 'https://addr.test/cb', minSendable: 1000, maxSendable: 100000000, metadata: META1 });
    if (cbErr) return { delay: 0, err: cbErr };
    return reply200({ pr: INV10_M1 });
  });
  t6.W.pay = () => Promise.resolve({ hash: 'h', feeSats: 0 });
  await t6.W.payLnurl('alice@addr.test', 10);
  const wellBefore6 = t6.of(isWell).length;
  cbErr = 'You did not allow Foxy to contact addr.test.';
  let msgDenied = '';
  try { await t6.W.lookupLnurl('alice@addr.test', 10); } catch (e) { msgDenied = e.message; }
  const afterDeniedWell = t6.of(isWell).length;
  const stillKeptDenied = !!JSON.parse(t6.ctx.storage.getItem('foxy.lnurl.paid') || '{}')['alice@addr.test'];
  cbErr = 'Foxy is not connected to Tor.';
  let msgOffline = '';
  try { await t6.W.lookupLnurl('alice@addr.test', 10); } catch (e) { msgOffline = e.message; }
  const afterOfflineWell = t6.of(isWell).length;
  const stillKeptOffline = !!JSON.parse(t6.ctx.storage.getItem('foxy.lnurl.paid') || '{}')['alice@addr.test'];
  ok(/did not allow Foxy/i.test(msgDenied) && afterDeniedWell === wellBefore6 && stillKeptDenied
     && /not connected to Tor/i.test(msgOffline) && afterOfflineWell === wellBefore6 && stillKeptOffline,
     '5.6 host denial and neverSent errors rethrow without forgetting or retrying well-known',
     JSON.stringify({ msgDenied, msgOffline, wellDelta: afterOfflineWell - wellBefore6, stillKeptDenied, stillKeptOffline }));

  await mintPauseTest();

  // Verify LNURL speed constants and internal helpers live in build/wallet/00-header-and-mint-errors.js
  const hdrSrc = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '00-header-and-mint-errors.js'), 'utf8');
  const expectedSyms = [
    'LNURL_CB_AGAIN_MS', 'LNURL_EARLY_MAX_AGE_MS', 'LNURL_PAID_CAP', 'LNURL_PAID_MAX_AGE_MS', 'LNURL_WELL_AGAIN_MS',
    'hostPromptUp', 'hostPromptWatchers', 'lnurlAddrKey', 'lnurlCommitPaid', 'lnurlMetaShape', 'lnurlNoteMeta',
    'lnurlPaid', 'lnurlPaidCap', 'lnurlPaidClear', 'lnurlPaidForget', 'lnurlPaidGet', 'lnurlPaidMaxAge',
    'lnurlPaidSave', 'lnurlWellUrl', 'setHostPrompt', 'watchHostPrompt', 'withPausableTimeout',
  ];
  const missingSyms = expectedSyms.filter((s) => !hdrSrc.includes(s));
  ok(missingSyms.length === 0, '5.7 LNURL speed helpers and constants present in 00-header-and-mint-errors.js', missingSyms.join(', '));
}

async function run() {
  const t0 = Date.now();
  await part1();
  await part2();
  await part3();
  await part4Measure();
  await part5ReviewFixes();
  lines.forEach((l) => console.log(l));
  console.log('(' + Math.round((Date.now() - t0) / 1000) + ' s)');
  console.log(failed ? '\n' + failed + ' lnurl-fee-speed check(s) failed' : '\nall lnurl-fee-speed checks pass');
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
