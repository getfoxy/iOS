'use strict';
/* same-mint-invoice.js — which invoice an offline phone pays with a token (QR-C1).
 *
 *     node tests/same-mint-invoice.js
 *
 * Offline, an invoice from this phone's own mint is paid with a token: the payee takes that mint's ecash. Whose invoice it
 * is was read from its `n` field as it stood, so any QR could name the mint's node (every invoice of the mint carries it)
 * over a signature by nobody. Now the signature must be that node's, and the invoice a bitcoin (lnbc) one that has not
 * expired. Invoices are made and signed here with a key of the test's own, on the real wallet. */
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};

// ---- BOLT11, written and signed here ----
const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(v) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; let c = 1;
  for (const x of v) { const b = c >> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((b >> i) & 1) c ^= G[i]; }
  return c;
}
const hrpExp = (h) => [...h].map((c) => c.charCodeAt(0) >> 5).concat([0], [...h].map((c) => c.charCodeAt(0) & 31));
const checksum = (h, d) => { const p = polymod(hrpExp(h).concat(d, [0, 0, 0, 0, 0, 0])) ^ 1; return [0, 1, 2, 3, 4, 5].map((i) => (p >> (5 * (5 - i))) & 31); };
function toWords(bytes) {
  let v = 0, b = 0; const o = [];
  for (const x of bytes) { v = (v << 8) | x; b += 8; while (b >= 5) { b -= 5; o.push((v >> b) & 31); } v &= (1 << b) - 1; }
  if (b) o.push((v << (5 - b)) & 31);
  return o;
}
function wordsToBytes(words) {
  let v = 0, b = 0; const o = [];
  for (const x of words) { v = (v << 5) | x; b += 5; while (b >= 8) { b -= 8; o.push((v >> b) & 255); } v &= (1 << b) - 1; }
  if (b) o.push((v << (8 - b)) & 255);
  return Buffer.from(o);
}
const tag = (type, words) => [type, words.length >> 5, words.length & 31].concat(words);
const numWords = (n, len) => { const w = []; for (let i = len - 1; i >= 0; i--) w.push(Math.floor(n / Math.pow(32, i)) % 32); return w; };

function keyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url'), y = Buffer.from(jwk.y, 'base64url');
  return { privateKey, node: ((y[31] & 1) ? '03' : '02') + x.toString('hex') };
}

/* An invoice for `hrp`, made `age` seconds ago with expiry `expiry` (none: BOLT11's hour), naming `named` in `n` (or no n),
 * signed by `by` (a key pair) or by nobody (random bytes), with `recid` as its recovery bit. */
function invoice(o, recid) { return invoices(o)[recid || 0]; }
/* The same invoice with each of the two recovery bits: one of them is its signer's. */
function invoices(o) {
  const ts = Math.floor(Date.now() / 1000) - (o.age || 0);
  let data = numWords(ts, 7).concat(tag(1, toWords(crypto.randomBytes(32))));
  if (o.expiry != null) data = data.concat(tag(6, numWords(o.expiry, 3)));
  if (o.named) data = data.concat(tag(19, toWords(Buffer.from(o.named, 'hex'))));
  const rs = o.by
    ? crypto.sign('sha256', Buffer.concat([Buffer.from(o.hrp, 'utf8'), wordsToBytes(data)]), { key: o.by.privateKey, dsaEncoding: 'ieee-p1363' })
    : crypto.randomBytes(64);
  return [0, 1].map((recid) => {
    const all = data.concat(toWords(Buffer.concat([rs, Buffer.from([recid])])));
    return o.hrp + '1' + all.concat(checksum(o.hrp, all)).map((x) => CH[x]).join('');
  });
}

(async () => {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, {}); },
  });
  const W = ctx.W;
  W._nodeProbeDelay = [86400000, 86400000];
  await W.connect(MINT, null, null, { remember: true });

  const mintKey = keyPair(), other = keyPair();
  ctx.storage.setItem('foxy.cashu.mint.nodes', JSON.stringify({ [MINT]: mintKey.node }));
  /* An invoice signed by the mint's key: of the two recovery bits, the one that gives the key back. */
  const mine = (o) => invoices(Object.assign({ hrp: 'lnbc500u', by: mintKey }, o)).find((inv) => W.invoiceSigner(inv) === mintKey.node) || null;

  const genuine = mine({});
  ok(!!genuine && W.invoiceSigner(genuine) === mintKey.node, '(an invoice signed by the mint’s key reads as signed by it)');
  ok(W.invoiceFromThisMint(genuine) === true, 'a fresh bitcoin invoice the mint’s node signed is from this mint');

  // n present and true: it must still be the signer
  const named = mine({ named: mintKey.node });
  ok(!!named && W.invoiceFromThisMint(named) === true, 'and so is one that names that node in n and is signed by it');

  const forged = invoice({ hrp: 'lnbc500u', named: mintKey.node });
  ok(W.amountOf(forged) === 50000 && W.classify(forged) === 'invoice', '(a forged invoice still reads as an invoice of 50,000 sats)');
  ok(W.invoiceSigner(forged) !== mintKey.node, 'an n naming the mint’s node over a signature by nobody is not the mint’s', W.invoiceSigner(forged));
  ok(W.invoiceFromThisMint(forged) === false, 'and is not paid with a token');

  const [otherSigned, otherSigned1] = invoices({ hrp: 'lnbc500u', by: other, named: mintKey.node });
  ok(W.invoiceFromThisMint(otherSigned) === false && W.invoiceFromThisMint(otherSigned1) === false,
    'nor is one naming the mint’s node and signed by another key');

  const old = mine({ age: 7200 });
  ok(!!old && W.invoiceSigner(old) === mintKey.node && W.invoiceFromThisMint(old) === false,
    'an invoice of the mint’s two hours old, past BOLT11’s hour, is not paid with a token');
  const shortLived = mine({ age: 120, expiry: 60 });
  ok(!!shortLived && W.invoiceFromThisMint(shortLived) === false, 'nor one past the expiry it names');
  const longLived = mine({ age: 7200, expiry: 86400 });
  ok(!!longLived && W.invoiceFromThisMint(longLived) === true, 'and one within the expiry it names is');

  const testnet = mine({ hrp: 'lntb500u' });
  ok(!!testnet && W.invoiceSigner(testnet) === mintKey.node && W.invoiceFromThisMint(testnet) === false,
    'a testnet invoice (lntb) the mint’s node signed is not paid with a token');
  const regtest = mine({ hrp: 'lnbcrt500u' });
  ok(!!regtest && W.invoiceFromThisMint(regtest) === false, 'nor a regtest one (lnbcrt)');

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall same-mint invoice checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
