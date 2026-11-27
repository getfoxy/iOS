'use strict';
/* onion-early.js — S4 (the keeper's 2026-11-26): the way to a request's onion opened when its pay screen comes up,
 * not only at PAY (S1, onion-warm.js).
 *
 *     node tests/onion-early.js
 *
 *   - `onionEarly` opens the way at once, the connection alone, for an onion only (never a relay or a web address)
 *   - PAY then posts on it by its name, with no second open
 *   - one at a time: a second pay screen lets the first go
 *   - not paid within its life: let go, and PAY opens a way of its own as S1 does
 *   - switched off (ONION_EARLY_AT_SCREEN = false): nothing at the pay screen, and PAY is exactly S1
 *   - the screen's ways off it are wired: every update, another request, Foxy put away (pay-from.js 5c runs them)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const ROOT = path.join(__dirname, '..');
const MINT = 'https://m.test';
const ONION = 'http://' + 'a'.repeat(55) + 'd.onion/' + 'ab'.repeat(8);
let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function page() {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const log = [];
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'onionOpen') { log.push({ a: 'open', url: m.url, warm: m.warm, keys: Object.keys(m).filter((k) => ['action', 'id', 'dl', 'w', 'wg'].indexOf(k) < 0).sort().join(',') }); return reply(w, m.id, 'connected'); }
      if (m.action === 'onionDrop') { log.push({ a: 'drop', warm: m.warm }); return reply(w, m.id, 'ok'); }
      if (m.action === 'onionPost') { log.push({ a: 'post', warm: m.warm }); return reply(w, m.id, '200\n{"ok":true}'); }
      if (m.action === 'nostrSend') { log.push({ a: 'nostr' }); return reply(w, m.id, '2'); }
      if (m.action === 'httpsPost') { log.push({ a: 'https' }); return reply(w, m.id, '200\n{}'); }
      if (m.action === 'inboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'mintRequest') {
        if (/\/v1\/swap$/.test(String(m.url || '')) && ctx.W && ctx.W._armed) log.push({ a: 'swap' });
        return reply(w, m.id, mint.handle(m));
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return Object.assign(ctx, { log });
}

async function ready(o) {
  const ctx = page();
  const W = ctx.W;
  await W.seedReady();
  await W.connect(MINT, { remember: true });
  await W.claim((await W.invoice(400, '')).hash);
  const CT = ctx.window.CashuTS;
  const make = (transports, id) => W.decodeRequest(new CT.PaymentRequest(transports, id || 'deadbeefcafe0005', 21, 'sat', [MINT], 'x', true).toEncodedRequest());
  ctx.log.length = 0;
  return Object.assign(ctx, { make, o: o || {} });
}
const POST = [{ type: 'post', target: ONION }];

async function run() {
  {
    // (the bridge's own envelope, `action`, `id`, `dl`, `w`, `wg`, is every ask's and says nothing of the payment)
    const { W, log, make } = await ready();
    const req = make(POST);
    const name = W.onionEarly(req);
    await wait(10);
    const open = log.find((x) => x.a === 'open');
    ok(/^[0-9a-f]{32}$/.test(name) && !!open && open.warm === name && open.url === ONION, 'the pay screen opens the way to their onion at once', JSON.stringify(log));
    ok(!!open && open.keys === 'url,warm', 'the connection alone: no body, no request, nothing of the wallet', open && open.keys);
    W._armed = true;
    let threw = null;
    try { await W.payRequest(req, () => {}); } catch (e) { threw = e; }
    await wait(20);
    const opens = log.filter((x) => x.a === 'open');
    const post = log.find((x) => x.a === 'post');
    ok(!threw && opens.length === 1 && !!post && post.warm === name, 'PAY posts on it, by its name, with no second open', JSON.stringify(log));
    ok(!log.some((x) => x.a === 'drop'), 'and it is not let go as well');
  }
  {
    const { W, log, make } = await ready();
    const NOSTR = { type: 'nostr', target: 'nprofile1' + 'q'.repeat(60), tags: [['n', '17']] };
    ok(W.onionEarly(make([NOSTR])) === '', 'nothing for a request to a relay');
    ok(W.onionEarly(make([{ type: 'post', target: 'https://shop.example/pay' }])) === '', 'nor to a web address');
    const tap = make(POST);
    tap.viaTap = true;
    ok(W.onionEarly(tap) === '', 'nor for one that came over a tap');
    await wait(10);
    ok(!log.some((x) => x.a === 'open'), 'and nothing was asked of the phone', JSON.stringify(log));
  }
  {
    const { W, log, make } = await ready();
    const one = W.onionEarly(make(POST, 'aaaa0001'));
    const two = W.onionEarly(make(POST, 'aaaa0002'));
    await wait(10);
    const drops = log.filter((x) => x.a === 'drop');
    ok(one && two && one !== two && drops.length === 1 && drops[0].warm === one, 'one at a time: a second pay screen lets the first go', JSON.stringify(log));
    W.onionCool('the pay screen was left', one);
    await wait(10);
    ok(log.filter((x) => x.a === 'drop').length === 1, 'a screen letting its own go by name never ends another', JSON.stringify(log));
    W.onionCool('the pay screen was left', two);
    await wait(10);
    ok(log.filter((x) => x.a === 'drop').length === 2, 'and its own is let go');
  }
  {
    const { W, log, make } = await ready();
    const req = make(POST);
    const name = W.onionEarly(req, 30);
    await wait(80);
    ok(log.some((x) => x.a === 'drop' && x.warm === name), 'no PAY within its life: let go, nothing sent', JSON.stringify(log));
    W._armed = true;
    await W.payRequest(req, () => {});
    await wait(20);
    const opens = log.filter((x) => x.a === 'open');
    const post = log.find((x) => x.a === 'post');
    ok(opens.length === 2 && !!post && post.warm === opens[1].warm && post.warm !== name, 'PAY after that opens its own way, as S1 does', JSON.stringify(log));
  }
  {
    // switched off: the same wallet with its one constant false
    const src = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-wallet.js'), 'utf8');
    ok(/var ONION_EARLY_AT_SCREEN = true;/.test(src), 'S4 is switched on in the shipped wallet');
    const offFile = path.join(os.tmpdir(), 'foxy-wallet-early-off-' + process.pid + '.js');
    fs.writeFileSync(offFile, src.replace('var ONION_EARLY_AT_SCREEN = true;', 'var ONION_EARLY_AT_SCREEN = false;'));
    process.env.FOXY_WALLET_JS = offFile;
    let ctx;
    try { ctx = await ready(); } finally { delete process.env.FOXY_WALLET_JS; fs.unlinkSync(offFile); }
    const { W, log, make } = ctx;
    const req = make(POST);
    ok(W.onionEarly(req) === '', 'switched off: the pay screen opens nothing');
    await wait(10);
    ok(!log.some((x) => x.a === 'open'), 'and nothing is asked of the phone before PAY');
    W._armed = true;
    await W.payRequest(req, () => {});
    await wait(20);
    const at = (a) => log.findIndex((x) => x.a === a);
    ok(at('open') >= 0 && at('open') < at('swap') && log[at('post')].warm === log[at('open')].warm,
      'and PAY is S1: the way opened at PAY, beside the mint, and the payment on it', log.map((x) => x.a).join(' > '));
  }
  {
    const app = (f) => fs.readFileSync(path.join(ROOT, 'build', 'app', f), 'utf8');
    ok(/componentDidUpdate\(prevProps, prevState\) \{\s*\n\s*\/\/[^\n]*\n\s*if \(this\.reqEarlyWatch\) this\.reqEarlyWatch\(\);/.test(app('19-update-keypad-balance.js')),
      'the screen is watched after every update');
    ok(/openRequest\(text, opts\) \{[\s\S]{0,200}this\.reqEarlyEnd\('another request'\)/.test(app('07-history-tokens-mints.js')), 'another request lets the last go first');
    ok(/this\._onWake = \(away\) => \{[\s\S]{0,400}this\.reqEarlyEnd\('Foxy was put away'\)/.test(app('15-paid-wake-keyboard.js')), 'Foxy put away: the page lets it go');
    const swift = fs.readFileSync(path.join(ROOT, 'Foxy', 'Bridge', 'FoxyBridge+Delivery.swift'), 'utf8');
    ok(/func closeInboxForBackground\(\) \{[\s\S]{0,200}dropWarmOnions\(\)/.test(swift), 'and the phone ends every way opened ahead as Foxy goes');
  }
}

run().then(() => {
  console.log(failed ? '\n' + failed + ' failed' : '\nall onion early checks pass');
  process.exit(failed ? 1 : 0);
}).catch((e) => { console.log('THREW', e && e.stack || e); process.exit(1); });
