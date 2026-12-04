'use strict';
/* qr-kit.js: what the printed-QR suites share (Cashu Card 3.3, card33-qr SPEC.md). A payer that does what the mint's page does (3.2,
 * 3.3: a fresh e, the deposit's keys, pieces in the deposit form minted or swapped at the test's mint, the notes Q and P sealed and
 * wrapped to the day's box with 20 bits of work on its fixed-size commitment), the relays that hold the notes (the phone's `qrBoxAsk`, FoxyBridge+QrBox.swift), and
 * the keychain's viewing keys (`cardViewKey`). Written apart from the wallet's own code (08m-qr-claim.js), on node's crypto, so that
 * the two agree only where both follow the spec; tests/qr-claim-vectors.js holds both to the shared vectors. */
const crypto = require('crypto');
const { nativePhone, PHONE_WORDS } = require('./harness');

const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const DAY = 86400;
const sha = (...b) => crypto.createHash('sha256').update(Buffer.concat(b.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))))).digest();
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const big = (b) => BigInt('0x' + Buffer.from(b).toString('hex'));
const h64 = (n) => n.toString(16).padStart(64, '0');
const scalar = (x) => { let v = big(sha(x)); for (let c = 0; (v === 0n || v >= N) && c < 256; c++) v = big(sha(x, Buffer.from([c]))); return v; };
const hmac = (k, m) => crypto.createHmac('sha256', k).update(m).digest();
const hkdfExpand = (prk, info, len) => { let out = Buffer.alloc(0), prev = Buffer.alloc(0); for (let i = 1; out.length < len; i++) { prev = hmac(prk, Buffer.concat([prev, info, Buffer.from([i])])); out = Buffer.concat([out, prev]); } return out.subarray(0, len); };
const padLen = (n) => { if (n <= 32) return 32; const next = 1 << (Math.floor(Math.log2(n - 1)) + 1); const chunk = next <= 256 ? 32 : next / 8; return chunk * (Math.floor((n - 1) / chunk) + 1); };

function kit(w) {
  const CT = w.CashuTS;
  const P = (h) => CT.pointFromHex(h);
  const mulG = (k) => P(G).multiply(((k % N) + N) % N);
  const c33 = (p) => p.toHex(true).toLowerCase();
  const x = (p) => c33(p).slice(2);
  const own = (b) => w.Uint8Array.from(b);
  /* NIP-44 v2 to a box (x hex) from a throwaway key */
  const nip44 = (sk, toX, text) => {
    const shared = Buffer.from(x(P('02' + toX).multiply(sk)), 'hex');
    const conv = hmac(Buffer.from('nip44-v2'), shared);
    const nonce = crypto.randomBytes(32);
    const keys = hkdfExpand(conv, nonce, 76);
    const plain = Buffer.from(text, 'utf8');
    const padded = Buffer.alloc(2 + padLen(plain.length));
    padded.writeUInt16BE(plain.length, 0); plain.copy(padded, 2);
    const c = crypto.createCipheriv('chacha20', keys.subarray(0, 32), Buffer.concat([Buffer.alloc(4), keys.subarray(32, 44)]));
    const ct = Buffer.concat([c.update(padded), c.final()]);
    const mac = hmac(keys.subarray(44, 76), Buffer.concat([nonce, ct]));
    return Buffer.concat([Buffer.from([2]), nonce, ct, mac]).toString('base64');
  };
  const zeros = (hex) => { let n = 0; for (const ch of hex) { const v = parseInt(ch, 16); if (v === 0) { n += 4; continue; } n += v < 2 ? 3 : v < 4 ? 2 : v < 8 ? 1 : 0; break; } return n; };
  /* the outer kind-1059 event to the day's box, its work (4.1 of 2026-12-03: H(c ‖ u64(n)), c = H("CashuCard/qr-work" ‖ x(pubkey) ‖ box ‖
   * u64(created_at) ‖ H(content)), tags [["p", box], ["work", n as 16 hex]]) ground to `bits` (20 where not said; 0 for none, n = 0).
   * `o.tags(box, workHex)`: other tags to post instead (a test of what the reader counts) */
  const wrap = (V, day, inner, o) => {
    const opts = o || {};
    const b = scalar(Buffer.concat([Buffer.from('CashuCard/qr-box'), Buffer.from(V, 'hex'), u32(day)]));
    const box = x(mulG(b));
    const sk = scalar(crypto.randomBytes(32));
    const pub = x(mulG(sk));
    const content = nip44(sk, box, inner);
    const at = opts.at !== undefined ? opts.at : Math.floor(Date.now() / 1000);
    const want = opts.bits === undefined ? 20 : opts.bits;
    const at8 = Buffer.alloc(8); at8.writeBigUInt64BE(BigInt(at));
    const c = sha('CashuCard/qr-work', Buffer.from(pub, 'hex'), Buffer.from(box, 'hex'), at8, sha(content));
    const n8 = Buffer.alloc(8);
    for (let n = 0; ; n++) {
      n8.writeBigUInt64BE(BigInt(n));
      if (zeros(sha(c, n8).toString('hex')) < want) continue;
      const tags = opts.tags ? opts.tags(box, n8.toString('hex')) : [['p', box], ['work', n8.toString('hex')]];
      return resign({ pubkey: pub, created_at: at, kind: 1059, tags, content }, sk);
    }
  };
  /* the event's id worked out again and signed (BIP-340) by its throwaway key: after a test changes a field (a reader checks both) */
  const keys = new Map();
  const resign = (ev, sk) => {
    if (sk !== undefined) keys.set(ev.pubkey, sk);
    const id = sha(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content])).toString('hex');
    const sig = String(CT.schnorrSignDigest(own(Buffer.from(id, 'hex')), h64(keys.get(ev.pubkey)))).toLowerCase();
    return Object.assign(ev, { id, sig });
  };
  /* A deposit to a card's printed keys { W, V } at `mint` (the test's fake mint): pieces of `amounts` in `unit`, a P note (and a Q note
   * where `quote`), posted on `day` (today where not said). `o.lockTo`: another W the pieces are locked to (junk for this card).
   * `o.L`: a return date of its own. Resolves { events, E, s, pieces, L, R, Kp, Ys, note }. */
  async function deposit(ctx, keys, amounts, o) {
    const opts = o || {};
    const unit = opts.unit || 'sat';
    const e = scalar(crypto.randomBytes(32));
    const E = mulG(e);
    const Ehex = c33(E);
    const Wp = P('02' + keys.W), Vp = P('02' + keys.V);
    const Zv = Buffer.from(x(Vp.multiply(e)), 'hex'), Zw = Buffer.from(x(Wp.multiply(e)), 'hex');
    const s = sha('CashuCard/qr-note', Zv), z = sha('CashuCard/qr-spend', Zw);
    const kEnc = sha('CashuCard/qr-enc', s);
    const rp = scalar(Buffer.concat([Buffer.from('CashuCard/qr-tweak'), s]));
    const lockW = opts.lockTo ? P('02' + opts.lockTo) : Wp;
    const Kp = c33(lockW.add(mulG(rp)));
    const day = opts.day !== undefined ? opts.day : Math.floor(Date.now() / 1000 / DAY);
    const L = opts.L || (day + 15) * DAY;
    const R = c33(mulG(scalar(Buffer.concat([Buffer.from('CashuCard/qr-refund'), z]))));
    const rPay = scalar(Buffer.concat([Buffer.from('CashuCard/qr-refund'), z]));
    const ks = keysetOf(ctx, unit);
    const outs = amounts.map((a, j) => {
      const nonce = sha('CashuCard/qr-dep-nonce', s, u16(j)).toString('hex');
      const rho = scalar(Buffer.concat([Buffer.from('CashuCard/qr-dep-blind'), s, u16(j)]));
      const secret = '["P2PK",{"nonce":"' + nonce + '","data":"' + Kp + '","tags":[["locktime","' + L + '"],["refund","' + R + '"],["sigflag","SIG_ALL"]]}]';
      const B = CT.blindMessage(own(Buffer.from(secret, 'utf8')), rho).B_.toHex(true).toLowerCase();
      return { j, a, nonce, rho, secret, B };
    });
    // minted by a quote of the mint's (its invoices are paid as they are made), as the page does at PAID
    const ask = (path, method, body) => {
      const got = ctx.mint.handle({ action: 'mintRequest', url: ctx.mintUrl + path, method, body: body ? JSON.stringify(body) : undefined, requestBody: body });
      const t = String(got);
      const nl = t.indexOf('\n');
      return { status: Number(t.slice(0, nl)), body: JSON.parse(t.slice(nl + 1)) };
    };
    const total = amounts.reduce((a, b) => a + b, 0);
    const q = ask('/v1/mint/quote/bolt11', 'POST', { amount: total, unit });
    if (q.status !== 200) throw new Error('quote: ' + JSON.stringify(q.body));
    const m = ask('/v1/mint/bolt11', 'POST', { quote: q.body.quote, outputs: outs.map((y) => ({ amount: y.a, id: ks.id, B_: y.B })) });
    if (m.status !== 200) throw new Error('mint: ' + JSON.stringify(m.body));
    const pieces = outs.map((y, i) => {
      const sig = m.body.signatures[i];
      const K = ks.keys[String(y.a)];
      const C = c33(P(sig.C_).subtract(P(K).multiply(y.rho)));
      const Y = CT.hashToCurve(own(Buffer.from(y.secret, 'utf8'))).toHex(true).toLowerCase();
      return { j: y.j, id: ks.id, a: y.a, C, e: sig.dleq ? sig.dleq.e : '00'.repeat(32), s: sig.dleq ? sig.dleq.s : '00'.repeat(32), secret: y.secret, Y };
    });
    const plain = JSON.stringify({ k: 'p', mint: ctx.mintUrl, unit, L, R, ...(opts.quote ? { quote: opts.quote } : {}),
      proofs: pieces.map((p) => ({ j: p.j, id: p.id, a: p.a, C: p.C, e: p.e, s: p.s })) });
    const events = [wrap(keys.V, day, seal(kEnc, Ehex, day, plain), { bits: opts.bits, at: opts.at })];
    return { events, E: Ehex, s: s.toString('hex'), pieces, L, R, Kp, rPay: h64(rPay), Ys: pieces.map((p) => p.Y), day, keyset: ks.id };
  }
  /* A Lightning deposit whose page closed after the invoice was paid and before it minted (3.2 step 6 never ran): a quote locked to
   * K_q (NUT-20) at the test's mint, paid there, and its Q note posted. Resolves { events, E, quote, amount, L }. */
  async function quoteDeposit(ctx, keys, amount, o) {
    const opts = o || {};
    const unit = opts.unit || 'sat';
    const e = scalar(crypto.randomBytes(32));
    const E = mulG(e);
    const Ehex = c33(E);
    const Vp = P('02' + keys.V), Wp = P('02' + keys.W);
    const Zv = Buffer.from(x(Vp.multiply(e)), 'hex'), Zw = Buffer.from(x(Wp.multiply(e)), 'hex');
    const s = sha('CashuCard/qr-note', Zv), z = sha('CashuCard/qr-spend', Zw);
    const kEnc = sha('CashuCard/qr-enc', s);
    const day = Math.floor(Date.now() / 1000 / DAY);
    const L = (day + 15) * DAY;
    const q = scalar(Buffer.concat([Buffer.from('CashuCard/qr-quote'), z, u32(L), Buffer.from([unit === 'usd' ? 1 : 0])]));
    const Kq = c33(mulG(q));
    const got = ctx.mint.handle({ action: 'mintRequest', url: ctx.mintUrl + '/v1/mint/quote/bolt11', method: 'POST', body: JSON.stringify({ amount, unit, pubkey: Kq }) });
    const t = String(got);
    const quote = JSON.parse(t.slice(t.indexOf('\n') + 1)).quote;
    const plain = JSON.stringify({ k: 'q', mint: ctx.mintUrl, unit, amount, quote, L, day });
    return { events: [wrap(keys.V, day, seal(kEnc, Ehex, day, plain), {})], E: Ehex, quote, amount, L, Kq };
  }
  /* the inner layer: { v: 1, E, n, c } with c ChaCha20-Poly1305 under k_enc, AAD E (33) ‖ u32(day) */
  function seal(kEnc, Ehex, day, plain) {
    const n = crypto.randomBytes(12);
    const c = crypto.createCipheriv('chacha20-poly1305', kEnc, n, { authTagLength: 16 });
    c.setAAD(Buffer.concat([Buffer.from(Ehex, 'hex'), u32(day)]), { plaintextLength: Buffer.byteLength(plain) });
    const ct = Buffer.concat([c.update(Buffer.from(plain, 'utf8')), c.final(), c.getAuthTag()]);
    return JSON.stringify({ v: 1, E: Ehex, n: n.toString('hex'), c: ct.toString('base64url') });
  }
  function keysetOf(ctx, unit) {
    const got = ctx.mint.handle({ action: 'mintRequest', url: ctx.mintUrl + '/v1/keys', method: 'GET' });
    const t = String(got);
    const j = JSON.parse(t.slice(t.indexOf('\n') + 1));
    const ks = j.keysets.filter((k) => (k.unit || 'sat') === unit)[0];
    return { id: ks.id, keys: ks.keys };
  }
  /* A note posted under any E with any content (junk a flooder posts), with `bits` of work */
  const junk = (V, day, o) => {
    const e = scalar(crypto.randomBytes(32));
    return wrap(V, day, JSON.stringify({ v: 1, E: c33(mulG(e)), n: crypto.randomBytes(12).toString('hex'), c: crypto.randomBytes(40).toString('base64url') }), o);
  };
  return { deposit, quoteDeposit, wrap, junk, seal, keysetOf, mulG, c33, x, scalar, resign: (ev) => resign(ev) };
}

/* A kind-1059 wrap of `inner` to `box` (x hex) from a throwaway key, on node's crypto alone (ECDH on secp256k1 gives the x NIP-44 needs),
 * its work on the fixed-size commitment (4.1 of 2026-12-03: c = H("CashuCard/qr-work" ‖ x(pubkey) ‖ box ‖ u64(created_at) ‖ H(content)),
 * work = H(c ‖ u64(n)), tags exactly [["p", box], ["work", n as 16 hex]]) ground to `bits` (20 where not said), and signed (BIP-340) by
 * the throwaway key with `CT` (the page's CashuTS). The phone's stand-in for `QrNote.stamp`. */
function wrapTo(box, inner, o, CT) {
  const opts = o || {};
  const ecdh = crypto.createECDH('secp256k1');
  ecdh.generateKeys();
  const pub = ecdh.getPublicKey(null, 'compressed').subarray(1).toString('hex');
  const shared = ecdh.computeSecret(Buffer.from('02' + box, 'hex'));
  const conv = hmac(Buffer.from('nip44-v2'), shared);
  const nonce = crypto.randomBytes(32);
  const keys = hkdfExpand(conv, nonce, 76);
  const plain = Buffer.from(inner, 'utf8');
  const padded = Buffer.alloc(2 + padLen(plain.length));
  padded.writeUInt16BE(plain.length, 0); plain.copy(padded, 2);
  const c = crypto.createCipheriv('chacha20', keys.subarray(0, 32), Buffer.concat([Buffer.alloc(4), keys.subarray(32, 44)]));
  const ct = Buffer.concat([c.update(padded), c.final()]);
  const mac = hmac(keys.subarray(44, 76), Buffer.concat([nonce, ct]));
  const content = Buffer.concat([Buffer.from([2]), nonce, ct, mac]).toString('base64');
  const at = opts.at !== undefined ? opts.at : Math.floor(Date.now() / 1000);
  const want = opts.bits === undefined ? 20 : opts.bits;
  const zeros = (hex) => { let n = 0; for (const ch of hex) { const v = parseInt(ch, 16); if (v === 0) { n += 4; continue; } n += v < 2 ? 3 : v < 4 ? 2 : v < 8 ? 1 : 0; break; } return n; };
  const at8 = Buffer.alloc(8); at8.writeBigUInt64BE(BigInt(at));
  const commit = sha('CashuCard/qr-work', Buffer.from(pub, 'hex'), Buffer.from(box, 'hex'), at8, sha(content));
  const n8 = Buffer.alloc(8);
  for (let n = 0; ; n++) {
    n8.writeBigUInt64BE(BigInt(n));
    if (zeros(sha(commit, n8).toString('hex')) < want) continue;
    const tags = [['p', box], ['work', n8.toString('hex')]];
    const id = sha(JSON.stringify([0, pub, at, 1059, tags, content])).toString('hex');
    const sig = CT ? String(CT.schnorrSignDigest(Uint8Array.from(Buffer.from(id, 'hex')), ecdh.getPrivateKey('hex').padStart(64, '0'))).toLowerCase() : '00'.repeat(64);
    return { id, pubkey: pub, created_at: at, kind: 1059, tags, content, sig };
  }
}

/* The relays: every event posted, answered to `qrBoxAsk` as the phone answers (FoxyBridge+QrBox.swift): one box, `since` and each
 * relay's `until`, `limit`, newest first, a relay's page full where it has more. `count` relays alike (2); `asks` every ask made. */
function relays(count) {
  const r = { events: [], asks: [], count: count || 2, down: new Set() };
  r.answer = (m) => {
    r.asks.push({ box: m.box, since: m.since, untils: m.untils, limit: m.limit, most: m.most });
    const out = [];
    for (let i = 0; i < r.count; i++) {
      if (r.down.has(i)) { out.push({ ok: false, events: [], full: false }); continue; }
      const until = Array.isArray(m.untils) && m.untils[i] != null ? m.untils[i] : Infinity;
      const all = r.events.filter((ev) => ev.tags.some((t) => t[0] === 'p' && t[1] === m.box) && ev.created_at >= m.since && ev.created_at <= until)
        .sort((a, b) => b.created_at - a.created_at);
      const page = all.slice(0, m.limit || 500);
      out.push({ ok: true, events: page, full: all.length > page.length });
    }
    return JSON.stringify({ relays: out });
  };
  return r;
}

/* A phone with the relays and a keychain for viewing keys: `phone.qrRelays` the relays, `phone.viewKeys` the keychain's. */
function qrPhone(words, rel) {
  const phone = nativePhone({ words: words || PHONE_WORDS });
  const answer = phone.answer.bind(phone);
  phone.qrRelays = rel || relays(2);
  phone.viewKeys = new Map();
  phone.answer = (w, m) => {
    if (m.action === 'qrBoxAsk') return Promise.resolve([phone.qrRelays.answer(m), null]);
    /* a note this phone posts about money it sent to a card's printed code (FoxyBridge+QrBox.swift `QrNote`): checked as the phone checks
     * it, wrapped to the box from a throwaway key (NIP-44 v2), ground to 20 bits and kept by every relay that is up; answers how many took it */
    if (m.action === 'qrNotePost') {
      phone.qrPosts = (phone.qrPosts || []).concat([m]);
      let inner = null;
      try { inner = JSON.parse(m.inner); } catch (e) { inner = null; }
      if (typeof m.box !== 'string' || !/^[0-9a-f]{64}$/.test(m.box) || !inner || Object.keys(inner).join() !== 'v,E,n,c' || inner.v !== 1
          || !/^0[23][0-9a-f]{64}$/.test(inner.E) || !/^[0-9a-f]{24}$/.test(inner.n) || !/^[A-Za-z0-9_-]{22,}$/.test(inner.c) || Buffer.byteLength(m.inner) > 48 * 1024) {
        return Promise.resolve([null, 'That is not a note Foxy will post.']);
      }
      if (phone.qrPostFails) return Promise.resolve([null, 'The note could not be made.']);
      const ev = wrapTo(m.box, m.inner, {}, w && w.CashuTS);
      const up = [...Array(phone.qrRelays.count).keys()].filter((i) => !phone.qrRelays.down.has(i)).length;
      if (up > 0) phone.qrRelays.events.push(ev);
      return Promise.resolve([JSON.stringify({ took: up, relays: phone.qrRelays.count }), null]);
    }
    if (m.action === 'cardViewKey') {
      const key = typeof m.key === 'string' && /^0[23][0-9a-f]{64}$/.test(m.key) ? m.key : '';
      if (!key) return Promise.resolve([null, 'That is not a card.']);
      if (m.op === 'keep') {
        if (!/^[0-9a-f]{64}$/.test(String(m.v)) || !/^[0-9a-f]{64}$/.test(String(m.V))) return Promise.resolve([null, 'bad']);
        phone.viewKeys.set(key, { v: m.v, V: m.V });
        return Promise.resolve([JSON.stringify({ kept: true }), null]);
      }
      if (m.op === 'read') { const k = phone.viewKeys.get(key); return Promise.resolve([JSON.stringify(k ? { v: k.v } : {}), null]); }
      if (m.op === 'wipe') { phone.viewKeys.delete(key); return Promise.resolve([JSON.stringify({ wiped: true }), null]); }
      return Promise.resolve([null, 'bad']);
    }
    return answer(w, m);
  };
  return phone;
}

module.exports = { kit, relays, qrPhone, wrapTo, scalar, sha, u32, DAY, N, G };
