'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* quick-code-lib.js: the two-wallet stand-in tests/quick-code-cases.js runs on: pages over one stand-in mint each kind of
 * payment can be made at, real-shaped Lightning invoices with a payment hash of their own between page and mint, a Nostr
 * relay and a Bluetooth link between the pages, and a way to lose a mint's answer (`global.__lose`). The same as the top
 * of tests/quick-code.js, with a dollar mint beside it. Not a suite: required by one. */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.join(__dirname, '..');
const H = require('./harness');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = H;
const { storeSettled } = require('./page-store');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const eq = (got, want, name) => ok(JSON.stringify(got) === JSON.stringify(want), name,
  'got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };
const sha = (hex) => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const rnd = () => crypto.randomBytes(32).toString('hex');
const VEC = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'quick-code-vectors.json'), 'utf8'));
// the lists as they were first shown on 2026-11-12 (histfind): every code a person has seen was made with these
const LISTS_PIN = 'a957f86e9bb25ba9f2910f6d242f69a11431906f4fa2688ba6784bc5365c268f';
const THREE = /^[a-z]+ [a-z]+ [a-z]+$/;

/* A BOLT11 invoice that carries `hash` as its payment hash, its bech32 checksum right. The signature is not one: the code
 * reads the payment hash and nothing that needs a signature. */
const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i];
  }
  return chk;
}
function invoiceWith(hash, hrp) {
  const h = hrp || 'lnbc10u';
  const words = [];
  for (let i = 0; i < 7; i++) words.push((i * 5 + 3) % 32);
  words.push(1, 1, 20);                       // p, 52 words
  let acc = 0, bits = 0;
  for (const byte of Buffer.from(hash, 'hex')) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; words.push((acc >> bits) & 31); }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  for (let i = 0; i < 104; i++) words.push((i * 7) % 32);
  const exp = [...h].map((c) => c.charCodeAt(0) >> 5).concat([0], [...h].map((c) => c.charCodeAt(0) & 31));
  const mod = polymod(exp.concat(words, [0, 0, 0, 0, 0, 0])) ^ 1;
  const chk = [];
  for (let i = 0; i < 6; i++) chk.push((mod >> (5 * (5 - i))) & 31);
  return h + '1' + words.concat(chk).map((v) => BECH[v]).join('');
}

/* The stand-in mint's invoices are placeholders with no payment hash in them. Between the page and the mint, each is
 * swapped for a real-shaped invoice of the same amount that carries a payment hash of its own (and back again when a
 * payer asks the mint to pay one), so a Lightning payment between two wallets here has a payment hash on both sides, as
 * a real one does. */
const lnReal = {}, lnFake = {}, lnHash = {};
function lnSwap(text) {
  const t = String(text || '');
  if (lnReal[t]) return lnReal[t];
  const m = /^(lnbc\d+[munp]?)1/.exec(t);
  if (!m || lnFake[t]) return t;
  const hash = sha(rnd());
  const real = invoiceWith(hash, m[1]);
  lnReal[t] = real; lnFake[real] = t; lnHash[real] = hash;
  return real;
}
function mintAnswer(mint, m) {
  const url = String(m.url || '');
  let msg = m;
  if (/\/v1\/melt\/quote\/bolt11$/.test(url) && m.body) {
    try {
      const b = JSON.parse(m.body);
      if (b && lnFake[b.request]) msg = Object.assign({}, m, { body: JSON.stringify(Object.assign({}, b, { request: lnFake[b.request] })) });
    } catch (e) { /* as it came */ }
  }
  const out = mint.handle(msg);
  if (!/\/v1\/(mint|melt)\/quote\/bolt11/.test(url) || typeof out !== 'string') return out;
  const at = out.indexOf('\n');
  try {
    const j = JSON.parse(out.slice(at + 1));
    if (j && typeof j.request === 'string' && /^lnbc/.test(j.request)) j.request = lnSwap(j.request);
    return out.slice(0, at) + '\n' + JSON.stringify(j);
  } catch (e) { return out; }
}

// ==== the wallets ============================================================================================================
const MINT = 'https://m.test';
const HOME = 'https://home.test';
// a mint that settles on chain as well (NUT-30), for C6
const CHAIN = 'https://chain.test';
const WORDS2 = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const WORDS3 = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const WORDS4 = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const mints = {};
let relay = [];          // what went over Nostr: { target, body }
let link = null;         // the Bluetooth link between a payer and a receiver: { receiver }

function page(words, o) {
  const opts = o || {};
  const phone = nativePhone({ words: words || PHONE_WORDS });
  const said = { posts: [], answers: [], keyMake: [] };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      said.posts.push(m.action);
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        const ans = mintAnswer(url.indexOf('home.test') >= 0 ? mints.home : url.indexOf('chain.test') >= 0 ? mints.chain : url.indexOf('usd.test') >= 0 ? mints.usd : mints.main, m);
        if (global.__lose && global.__lose(w, url)) return reply(w, m.id, null, 'The connection was lost.');
        return reply(w, m.id, ans);
      }
      if (m.action === 'nostrSend') { relay.push({ target: m.target, body: m.body }); return reply(w, m.id, '3'); }
      if (m.action === 'inboxAnswer') { said.answers.push({ answer: m.answer, status: Number(m.status), text: m.text }); return reply(w, m.id, 'ok'); }
      if (m.action === 'tapSend') {
        // the payment over the link, answered as the receiver's phone seals its answer (TapLink.swift `sealResult`)
        const rx = link && link.receiver;
        if (!rx) return reply(w, m.id, null, 'That phone is no longer connected.');
        const began = rx.said.answers.length;
        setTimeout(() => rx.W._requestPaid(String(m.body || ''), 'wire', 'tap'), 0);
        const t = setInterval(() => {
          if (rx.said.answers.length <= began) return;
          clearInterval(t);
          const last = rx.said.answers[rx.said.answers.length - 1];
          reply(w, m.id, JSON.stringify(last.status === 200 ? { v: 2, ok: true, code: 200 }
            : { v: 2, ok: false, code: last.status, why: String(last.text || '').slice(0, 160) }));
        }, 2);
        return null;
      }
      if (/^(tapChangeDue|tapAsking|tapChange|tapChangeKept)$/.test(m.action)) return reply(w, m.id, 'ok');
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'tillKeyMake') {
        said.keyMake.push(String(m.id));
        const tail = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
        return reply(w, m.id, 'nprofile1' + tail + tail);
      }
      if (m.action === 'tillKeyDrop' || m.action === 'tillInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'tillInboxOpen') return reply(w, m.id, String((m.ids || []).length));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mints.main) mints.main = fakeMint(w, { p2pk: true });
      if (!mints.home) mints.home = fakeMint(w, { p2pk: true, fill: 9, quoteFrom: 50000 });
      if (!mints.usd) mints.usd = fakeMint(w, { p2pk: true, units: ['sat', 'usd'], fill: 44, quoteFrom: 90000 });
      if (!mints.chain) mints.chain = fakeMint(w, { p2pk: true, onchain: true, fill: 21, quoteFrom: 80000 });
    },
    storage: opts.storage || undefined,
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdRetryMs = 40;
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.W._tillRetryMs = 40;
  ctx.said = said;
  ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  ctx.rows = () => ctx.store('foxy.cashu.log', []) || [];
  ctx.row = (hash) => ctx.rows().find((e) => e && e.hash === hash) || null;
  // the code as the HISTORY screen asks for it: the entry, and the note kept beside it
  ctx.code = (r) => (r ? ctx.W.paymentWords(r, ctx.W.tagsFor(r.hash)) : '');
  return ctx;
}
const plainJson = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x)
  : (x && typeof x === 'object' && typeof x.toNumber === 'function' && !Array.isArray(x) ? x.toNumber() : x))));
module.exports = { VEC, page, mints, H, CT: null, MINT, HOME, CHAIN, WORDS2, WORDS3, WORDS4, PHONE_WORDS, ok, eq, wait, until, plainJson: (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : (x && typeof x === 'object' && typeof x.toNumber === 'function' && !Array.isArray(x) ? x.toNumber() : x)))), storeSettled, lnHash, invoiceWith, sha, rnd, THREE, get relay() { return relay; }, set relay(v) { relay = v; }, setLink: (l) => { link = l; }, stats: () => ({ passed, failed }) };
