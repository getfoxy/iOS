  /* ---- money sent to a card's printed code: the bytes (Cashu Card 3.3, the printed-QR claim) ---------------------------------------
   *
   * The QR on a 3.3 card's back carries two of the card's keys: the claim key W and the viewing key V (spec, card33-qr SPEC.md 1, 2).
   * A payer's page (or a Foxy paying natively) picks a fresh e for each deposit, locks ordinary NUT-11 ecash to K_p = W + r_p·G with a
   * two-week return date L and a refund key only the payer's receipt holds, and posts a note about it to a mailbox whose name changes
   * every day (2.6). This part is the arithmetic every other part leans on, held to the shared vectors byte for byte
   * (spec/vectors/claim, ref.py the truth; tests/qr-claim-vectors.js):
   *
   *   - the keys of a deposit from Zv = x(v·E) (or from the note secret s the card gives a till under the PIN, QR_KEYS P1 = 2): s, k_enc,
   *     r_p, K_p, each piece's nonce_j and blinding ρ_j, its secret in the deposit form, its Y;
   *   - the day's mailbox b_day, box_day;
   *   - opening a note: the outer kind-1059 wrap (NIP-44 v2 to box_day), the inner layer (ChaCha20-Poly1305 under k_enc, AAD E ‖ day);
   *   - the mint's proof (NUT-12 DLEQ) checked offline with ρ_j;
   *   - the claim's SIG_ALL message and the convert's NUT-20 v1 message, which the card signs and this phone checks before any use;
   *   - the classes of 2.7 item 11 (verified, pending, the payer's window, late money) and the splits of item 10.
   *
   * Nothing here talks to a card, a relay or a mint: 08n-qr-taps.js does, on these. */

  var QR_DAY = 86400;
  // the labels of section 2, each ASCII with no separator; none a prefix of another
  var QR_L = {
    note: 'CashuCard/qr-note', spend: 'CashuCard/qr-spend', enc: 'CashuCard/qr-enc', tweak: 'CashuCard/qr-tweak',
    quote: 'CashuCard/qr-quote', refund: 'CashuCard/qr-refund', depNonce: 'CashuCard/qr-dep-nonce', depBlind: 'CashuCard/qr-dep-blind',
    box: 'CashuCard/qr-box', claim: 'CashuCard/qr-claim', outNonce: 'CashuCard/qr-out-nonce', outBlind: 'CashuCard/qr-out-blind',
    seal: 'CashuCard/qr-seal',
  };
  // the QR's version byte, the card protocol 3.3
  var QR_VERSION = 0x33;
  // the work a note must show (4.1 of 2026-12-03, qrWorkBits): counted here, never read from its tag; all of 20 bits or more counts as equal
  var QR_POW_BITS = 20;
  // the classes' edges (2.7 item 11): verified with at least 10 days left, pending with at least 2, late from L + 14 days
  var QR_VERIFIED_LEFT = 10 * QR_DAY, QR_PENDING_LEFT = 2 * QR_DAY, QR_LATE_AFTER = 14 * QR_DAY;
  // the unit's page piece caps (3.1): 1024 cents, 8192 sats
  var QR_PIECE_CAP = { usd: 1024, sat: 8192 };

  var qrN = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
  var qrP = BigInt('0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f');

  function qrBytes(hex) { return Array.prototype.slice.call(bytesOfHex(String(hex || '').toLowerCase())); }
  function qrHex(bytes) { return hexOf(bytes); }
  function qrText(text) { return Array.prototype.slice.call(new TextEncoder().encode(String(text))); }
  function qrH() {
    var all = [];
    for (var i = 0; i < arguments.length; i++) all = all.concat(arguments[i]);
    return sha256(all);
  }
  function qrU32(n) { var v = Number(n) >>> 0; return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
  function qrU16(n) { var v = Number(n) & 0xffff; return [(v >>> 8) & 255, v & 255]; }
  function qrBig(bytes) { return BigInt('0x' + (qrHex(bytes) || '0')); }
  function qr64(n) { return ('0'.repeat(64) + BigInt(n).toString(16)).slice(-64); }
  /* scalar(x): H(x) as a number; where it is 0 or not below n, H(x ‖ 00), H(x ‖ 01) and so on, the counter one byte (2.7 item 7) */
  function qrScalar(x) {
    var v = qrBig(sha256(x));
    for (var c = 0; (v === BigInt(0) || v >= qrN) && c < 256; c++) v = qrBig(sha256(x.concat([c])));
    if (v === BigInt(0) || v >= qrN) throw new Error('not hex');
    return v;
  }
  function qrPt(hex) { return window.CashuTS.pointFromHex(String(hex).toLowerCase()); }
  function qrGen() { return qrPt(CURVE_G); }
  function qrMulG(k) { return qrGen().multiply(((BigInt(k) % qrN) + qrN) % qrN); }
  function qrC(point) { return String(point.toHex(true)).toLowerCase(); }
  function qrX(point) { return qrC(point).slice(2); }
  // a 32-byte x with its even y (BIP-340): W, V, a Nostr key; null where x has no point
  function qrLift(xHex) {
    var x = String(xHex || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(x) || BigInt('0x' + x) >= qrP) return null;
    try { return qrPt('02' + x); } catch (e) { return null; }
  }
  // 33 bytes of a compressed point, lowercase, on the curve; null otherwise
  function qrPoint33(hex) {
    var h = String(hex || '');
    if (!/^0[23][0-9a-f]{64}$/.test(h)) return null;
    try { return qrPt(h); } catch (e) { return null; }
  }
  function qrE65(Ehex) { return String(qrPt(Ehex).toHex(false)).toLowerCase(); }

  /* ---- the QR and the card's keys --------------------------------------------------------------------------------------------- */

  /* The printed fragment's 65 bytes, 33 ‖ x(W) ‖ x(V), as QR_KEYS P1 = 0 answers them: { W, V } (x hex), or null where it is not that
   * (another version byte, a length other than 65, an x with no point: 3.1 step 1). */
  function qrKeysOf(hex) {
    var h = String(hex || '').toLowerCase();
    if (!/^[0-9a-f]{130}$/.test(h) || parseInt(h.slice(0, 2), 16) !== QR_VERSION) return null;
    var W = h.slice(2, 66), V = h.slice(66, 130);
    if (!qrLift(W) || !qrLift(V)) return null;
    return { W: W, V: V };
  }
  var QR_B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  // a fragment of the printed code, read case-blind, to the 65 bytes' { W, V }; null where it is not a card's deposit code
  function qrFragment(text) {
    var t = String(text || '').replace(/^.*#/, '').toUpperCase();
    if (!/^[A-Z2-7]+$/.test(t)) return null;
    var bits = 0, val = 0, out = [];
    for (var i = 0; i < t.length; i++) {
      val = (val << 5) | QR_B32.indexOf(t[i]);
      bits += 5;
      if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
    }
    if (out.length !== 65) return null;
    return qrKeysOf(qrHex(out));
  }

  /* ---- a deposit's keys (2.2) -------------------------------------------------------------------------------------------------- */

  // from the note secret s (32 bytes hex), what a viewer, a till under the PIN, and the card all work out alike
  function qrFromS(sHex, Wx) {
    var s = qrBytes(sHex);
    var r = qrScalar(qrText(QR_L.tweak).concat(s));
    var W = qrLift(Wx);
    var Kp = W ? qrC(W.add(qrMulG(r))) : '';
    return { s: qrHex(s), kEnc: qrHex(qrH(qrText(QR_L.enc), s)), rp: qr64(r), Kp: Kp };
  }
  // s from v and E: H("CashuCard/qr-note" ‖ x(v·E))
  function qrSOf(vHex, Ehex) {
    var Zv = qrX(qrPt(Ehex).multiply(BigInt('0x' + vHex) % qrN));
    return qrHex(qrH(qrText(QR_L.note), qrBytes(Zv)));
  }
  function qrNonceJ(sHex, j) { return qrHex(qrH(qrText(QR_L.depNonce), qrBytes(sHex), qrU16(j))); }
  function qrRhoJ(sHex, j) { return qrScalar(qrText(QR_L.depBlind).concat(qrBytes(sHex), qrU16(j))); }
  // the deposit form (2.3): byte for byte NUT-CCP's dated card proof
  function qrDepSecret(nonce, Kp, L, R) {
    return '["P2PK",{"nonce":"' + nonce + '","data":"' + Kp + '","tags":[["locktime","' + String(L) + '"],["refund","' + R + '"],["sigflag","SIG_ALL"]]}]';
  }
  function qrY(secret) { return String(window.CashuTS.hashToCurve(new TextEncoder().encode(String(secret))).toHex(true)).toLowerCase(); }
  // the day's mailbox (2.6): b_day = scalar("CashuCard/qr-box" ‖ x(V) ‖ u32(day)), box_day = x(b_day·G)
  function qrBoxOf(Vx, day) {
    var b = qrScalar(qrText(QR_L.box).concat(qrBytes(Vx), qrU32(day)));
    return { b: qr64(b), box: qrX(qrMulG(b)) };
  }

  /* NUT-12 offline, as the receiver of a blinded signature checks it: B_ = Y + ρ·G, C_ = C + ρ·K, R1 = s·G − e·K, R2 = s·B_ − e·C_,
   * e = H(R1 ‖ R2 ‖ K ‖ C_) over their uncompressed hex. True where it holds. e and s only as canonical scalars, 0 < x < n, at most 64
   * hex (outside review of Build 31, M15: s + n passed here, was kept as it came, and the card refused the piece while its honest copy was
   * skipped as already held). */
  function qrDleqOk(Y, C, K, rho, e, s) {
    try {
      if (!/^[0-9a-fA-F]{1,64}$/.test(String(e)) || !/^[0-9a-fA-F]{1,64}$/.test(String(s))) return false;
      var Kp = qrPt(K), Cp = qrPt(C), Yp = qrPt(Y);
      var B_ = Yp.add(qrMulG(rho)), C_ = Cp.add(Kp.multiply(((BigInt(rho) % qrN) + qrN) % qrN));
      var ev = BigInt('0x' + e), sv = BigInt('0x' + s);
      if (ev === BigInt(0) || ev >= qrN || sv === BigInt(0) || sv >= qrN) return false;
      var R1 = qrMulG(sv).subtract(Kp.multiply(ev)), R2 = B_.multiply(sv).subtract(C_.multiply(ev));
      var text = [R1, R2, Kp, C_].map(function (q) { return String(q.toHex(false)).toLowerCase(); }).join('');
      return qrHex(sha256(qrText(text))) === String(e).toLowerCase();
    } catch (err) { return false; }
  }

  /* ---- ChaCha20, Poly1305, HMAC-SHA256, HKDF, base64: the two layers of a note ------------------------------------------------------ */

  function qrRotl(v, c) { return ((v << c) | (v >>> (32 - c))) >>> 0; }
  function qrQuarter(x, a, b, c, d) {
    x[a] = (x[a] + x[b]) >>> 0; x[d] = qrRotl(x[d] ^ x[a], 16);
    x[c] = (x[c] + x[d]) >>> 0; x[b] = qrRotl(x[b] ^ x[c], 12);
    x[a] = (x[a] + x[b]) >>> 0; x[d] = qrRotl(x[d] ^ x[a], 8);
    x[c] = (x[c] + x[d]) >>> 0; x[b] = qrRotl(x[b] ^ x[c], 7);
  }
  function qrLe32(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; }
  // one 64-byte block of ChaCha20 (RFC 8439): key 32, counter, nonce 12
  function qrChachaBlock(key, counter, nonce) {
    var st = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];
    for (var i = 0; i < 8; i++) st.push(qrLe32(key, i * 4));
    st.push(counter >>> 0);
    for (var j = 0; j < 3; j++) st.push(qrLe32(nonce, j * 4));
    var x = st.slice();
    for (var r = 0; r < 10; r++) {
      qrQuarter(x, 0, 4, 8, 12); qrQuarter(x, 1, 5, 9, 13); qrQuarter(x, 2, 6, 10, 14); qrQuarter(x, 3, 7, 11, 15);
      qrQuarter(x, 0, 5, 10, 15); qrQuarter(x, 1, 6, 11, 12); qrQuarter(x, 2, 7, 8, 13); qrQuarter(x, 3, 4, 9, 14);
    }
    var out = [];
    for (var k = 0; k < 16; k++) { var v = (x[k] + st[k]) >>> 0; out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); }
    return out;
  }
  function qrChacha(key, counter, nonce, data) {
    var out = new Array(data.length);
    for (var at = 0, n = counter; at < data.length; at += 64, n++) {
      var ks = qrChachaBlock(key, n, nonce);
      for (var i = 0; i < 64 && at + i < data.length; i++) out[at + i] = data[at + i] ^ ks[i];
    }
    return out;
  }
  function qrLeBig(bytes) { var v = BigInt(0); for (var i = bytes.length - 1; i >= 0; i--) v = (v << BigInt(8)) | BigInt(bytes[i]); return v; }
  // Poly1305 (RFC 8439) of `msg` under the 32-byte one-time key
  function qrPoly(key, msg) {
    var r = qrLeBig(key.slice(0, 16)) & BigInt('0x0ffffffc0ffffffc0ffffffc0fffffff'), s = qrLeBig(key.slice(16, 32));
    var p = (BigInt(1) << BigInt(130)) - BigInt(5), acc = BigInt(0);
    for (var at = 0; at < msg.length; at += 16) {
      var block = msg.slice(at, at + 16).concat([1]);
      acc = ((acc + qrLeBig(block)) * r) % p;
    }
    acc = (acc + s) & ((BigInt(1) << BigInt(128)) - BigInt(1));
    var out = [];
    for (var i = 0; i < 16; i++) { out.push(Number(acc & BigInt(255))); acc >>= BigInt(8); }
    return out;
  }
  function qrPad16(a) { return a.length % 16 ? new Array(16 - (a.length % 16)).fill(0) : []; }
  function qrLe64(n) { var out = [], v = BigInt(n); for (var i = 0; i < 8; i++) { out.push(Number(v & BigInt(255))); v >>= BigInt(8); } return out; }
  function qrSame(a, b) { if (a.length !== b.length) return false; var d = 0; for (var i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }
  // ChaCha20-Poly1305 opened: the plaintext bytes, or null where the tag does not hold
  function qrAeadOpen(key, nonce, aad, sealed) {
    if (sealed.length < 16) return null;
    var ct = sealed.slice(0, sealed.length - 16), tag = sealed.slice(sealed.length - 16);
    var otk = qrChachaBlock(key, 0, nonce).slice(0, 32);
    var mac = qrPoly(otk, aad.concat(qrPad16(aad), ct, qrPad16(ct), qrLe64(aad.length), qrLe64(ct.length)));
    if (!qrSame(mac, tag)) return null;
    return qrChacha(key, 1, nonce, ct);
  }
  function qrHmac(key, msg) {
    var k = key.length > 64 ? sha256(key) : key.slice();
    while (k.length < 64) k.push(0);
    var ipad = k.map(function (x) { return x ^ 0x36; }), opad = k.map(function (x) { return x ^ 0x5c; });
    return sha256(opad.concat(sha256(ipad.concat(msg))));
  }
  function qrHkdfExpand(prk, info, len) {
    var out = [], prev = [];
    for (var i = 1; out.length < len; i++) { prev = qrHmac(prk, prev.concat(info, [i])); out = out.concat(prev); }
    return out.slice(0, len);
  }
  function qrB64(text, url) {
    var t = String(text || '');
    if (url) t = t.replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t)) return null;
    while (t.length % 4) t += '=';
    try { var raw = atob(t); var out = []; for (var i = 0; i < raw.length; i++) out.push(raw.charCodeAt(i)); return out; } catch (e) { return null; }
  }
  function qrUtf8(bytes) { try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); } catch (e) { return null; } }
  // NIP-44 v2's padded length for a plaintext of `n` bytes
  function qrNip44Len(n) {
    if (n <= 32) return 32;
    var next = 1 << (Math.floor(Math.log2(n - 1)) + 1);
    var chunk = next <= 256 ? 32 : next / 8;
    return chunk * (Math.floor((n - 1) / chunk) + 1);
  }
  /* NIP-44 v2 opened by the box's secret b (64 hex) from the sender's x-only key: the plaintext, or null (a wrong MAC, a bad
   * padding, another version) */
  function qrNip44Open(bHex, senderX, payload) {
    var sender = qrLift(senderX);
    if (!sender) return null;
    var raw = qrB64(payload, false);
    if (!raw || raw.length < 99 || raw[0] !== 2) return null;
    var nonce = raw.slice(1, 33), ct = raw.slice(33, raw.length - 32), mac = raw.slice(raw.length - 32);
    var shared = qrBytes(qrX(sender.multiply(BigInt('0x' + bHex) % qrN)));
    var conv = qrHmac(qrText('nip44-v2'), shared);
    var keys = qrHkdfExpand(conv, nonce, 76);
    if (!qrSame(qrHmac(keys.slice(44, 76), nonce.concat(ct)), mac)) return null;
    var padded = qrChacha(keys.slice(0, 32), 0, keys.slice(32, 44), ct);
    var len = (padded[0] << 8) | padded[1];
    if (len < 1 || len > 65535 || padded.length !== 2 + qrNip44Len(len)) return null;
    return qrUtf8(padded.slice(2, 2 + len));
  }

  /* ---- an event of a box ------------------------------------------------------------------------------------------------------- */

  // the event's id as NIP-01 hashes it (the compact form of 2.7 item 5); '' for an event that is not one
  function qrEventId(ev) {
    try {
      if (!ev || typeof ev.pubkey !== 'string' || !Number.isInteger(ev.created_at) || !Number.isInteger(ev.kind) || !Array.isArray(ev.tags) || typeof ev.content !== 'string') return '';
      return qrHex(sha256(qrText(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]))));
    } catch (e) { return ''; }
  }
  // the leading zero bits of a hash (hex), counted here
  function qrZeroBits(idHex) {
    var n = 0;
    for (var i = 0; i < idHex.length; i++) {
      var v = parseInt(idHex[i], 16);
      if (v === 0) { n += 4; continue; }
      n += v < 2 ? 3 : v < 4 ? 2 : v < 8 ? 1 : 0;
      break;
    }
    return n;
  }
  /* The note's work (4.1 of 2026-12-03; it was NIP-13 on the id before): the leading zero bits of H(c ‖ u64(n)), where
   * c = H("CashuCard/qr-work" ‖ x(pubkey) ‖ box ‖ u64(created_at) ‖ H(content)) and n is the 8 bytes of the tag ["work", 16 hex]. One
   * SHA-256 block a try whatever the note's size, bound to the key, the box, the time and the exact content. Counted only where the tags
   * are exactly [["p", 64 hex], ["work", 16 hex]] (lowercase), else 0: no other tag can make a second event id under one stamp. */
  /* (outside review of Build 31, H9: created_at at most 2^32 − 1, so its u64 never wraps and two times never share one stamp; the p tag's
   * value a string, never an array that prints as one: one stamp made four event ids) */
  var QR_AT_MOST = 4294967295;
  function qrWorkCommit(ev, boxHex) {
    var at = Number(ev.created_at);
    return qrH(qrText('CashuCard/qr-work'), qrBytes(ev.pubkey), qrBytes(boxHex), qrU32(Math.floor(at / 4294967296)), qrU32(at), sha256(qrText(ev.content)));
  }
  /* (outside review of Build 32, M2: the commit covers neither the kind nor a lone surrogate, which H(content) reads as U+FFFD, so one
   * stamp made any number of event ids. Counted only on a gift wrap, kind 1059, whose content is well-formed text.) */
  function qrWellFormed(s) {
    if (typeof s !== 'string') return false;
    var t = /** @type {any} */ (s);
    if (typeof t.isWellFormed === 'function') return t.isWellFormed();
    return !/[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/.test(s);
  }
  function qrNoteShape(ev) { return !!ev && ev.kind === 1059 && qrWellFormed(ev.content); }
  function qrWorkBits(ev) {
    if (!qrNoteShape(ev)) return 0;
    var t = ev && ev.tags;
    if (!Array.isArray(t) || t.length !== 2) return 0;
    var p = t[0], w = t[1];
    if (!Array.isArray(p) || p.length !== 2 || p[0] !== 'p' || typeof p[1] !== 'string' || !/^[0-9a-f]{64}$/.test(p[1])) return 0;
    if (!Array.isArray(w) || w.length !== 2 || w[0] !== 'work' || typeof w[1] !== 'string' || !/^[0-9a-f]{16}$/.test(w[1])) return 0;
    if (typeof ev.pubkey !== 'string' || !/^[0-9a-f]{64}$/.test(ev.pubkey) || !Number.isInteger(ev.created_at) || ev.created_at < 0 || ev.created_at > QR_AT_MOST || typeof ev.content !== 'string') return 0;
    return qrZeroBits(qrHex(qrH(qrWorkCommit(ev, p[1]), qrBytes(w[1]))));
  }
  // the event's BIP-340 signature by its own pubkey over `id` (worked out here, qrEventId), red team F1
  function qrEventSigOk(ev, id) {
    if (!ev || !/^[0-9a-f]{128}$/.test(String(ev.sig || '')) || !/^[0-9a-f]{64}$/.test(String(ev.pubkey || '')) || !/^[0-9a-f]{64}$/.test(String(id || ''))) return false;
    try { return window.CashuTS.schnorrVerifyDigest(String(ev.sig), new Uint8Array(qrBytes(id)), '02' + ev.pubkey) === true; } catch (e) { return false; }
  }
  /* The outer wrap of one event in the box of `day`, opened with that day's b: { id, bits, at, E, n, c } (the inner layer still sealed),
   * or null where it is no note of this box (another kind or p tag, a wrap that does not open, an inner layer that is not the v1 form). */
  function qrOuterOpen(ev, box, bHex) {
    if (!ev || ev.kind !== 1059 || !/^[0-9a-f]{64}$/.test(String(ev.pubkey || ''))) return null;
    var p = (ev.tags || []).filter(function (t) { return Array.isArray(t) && t[0] === 'p'; });
    if (p.length !== 1 || typeof p[0][1] !== 'string' || p[0][1].toLowerCase() !== box) return null;
    if (!Number.isInteger(ev.created_at) || ev.created_at < 0 || ev.created_at > QR_AT_MOST) return null;
    var id = qrEventId(ev);
    if (!id) return null;
    var text = qrNip44Open(bHex, ev.pubkey, ev.content);
    if (text === null) return null;
    var inner = null;
    try { inner = JSON.parse(text); } catch (e) { inner = null; }
    if (!inner || inner.v !== 1 || !qrPoint33(inner.E) || !/^[0-9a-f]{24}$/.test(String(inner.n || '')) || typeof inner.c !== 'string') return null;
    return { id: id, bits: qrWorkBits(ev), at: ev.created_at, E: inner.E, n: inner.n, c: inner.c };
  }
  /* The inner layer opened with s: the plaintext's JSON and its text, or null. AAD = E (33) ‖ u32(day): the day of the box it came from. */
  function qrInnerOpen(outer, sHex, day) {
    var k = qrBytes(qrFromS(sHex, null).kEnc);
    var sealed = qrB64(outer.c, true);
    if (!sealed) return null;
    var plain = qrAeadOpen(k, qrBytes(outer.n), qrBytes(outer.E).concat(qrU32(day)), sealed);
    if (!plain) return null;
    var text = qrUtf8(plain);
    if (text === null) return null;
    var j = null;
    try { j = JSON.parse(text); } catch (e) { j = null; }
    return j && typeof j === 'object' ? { j: j, text: text } : null;
  }

  /* ---- reading a note (6.3): only what the card would sign for, and nothing else ---------------------------------------------------- */

  /* L read only as a canonical decimal under 2^32: no sign, no leading zero, no exponent (the card holds L in 4 bytes). From the note's
   * own text, never from a parsed number alone (1.8e9 parses). */
  function qrLOk(text, L) {
    if (!Number.isInteger(L) || L <= 0 || L >= 4294967296) return false;
    return new RegExp('"L":' + String(L) + '[,}]').test(String(text));
  }
  function qrPow2(a) { return Number.isInteger(a) && a > 0 && (a & (a - 1)) === 0; }
  /* A note's plaintext as a deposit, or null for junk: { kind 'p'|'q', mint, unit, L, R, quote, amount, proofs[{ j, id, a, C, e, s }] }.
   * A P note: R a point, L canonical, at most 32 proofs, each with j, a full keyset id, a power of two, C a point, e and s 32 bytes. */
  function qrNoteOf(opened) {
    if (!opened) return null;
    var j = opened.j, text = opened.text;
    var unit = j.unit === 'usd' || j.unit === 'sat' ? j.unit : '';
    if (!unit || typeof j.mint !== 'string' || !qrLOk(text, j.L)) return null;
    if (j.k === 'q') {
      if (typeof j.quote !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(j.quote) || !Number.isInteger(j.amount) || j.amount <= 0) return null;
      return { kind: 'q', mint: j.mint, unit: unit, L: j.L, quote: j.quote, amount: j.amount, day: Number.isInteger(j.day) ? j.day : 0 };
    }
    /* An L note (the keeper, 2026-12-03): a till's pieces for the card that its holder left before "Tap to load", already locked to the
     * card's keys for their date, posted as they are: { k 'l', mint, unit, L, proofs[{ id, a, x (the secret), C, e, s, r }] }, each with
     * the mint's proof and its blinding r (the fast load's). Loaded at the next pickup by LOAD_PROOF: no claim, no swap. */
    if (j.k === 'l') {
      if (!Array.isArray(j.proofs) || !j.proofs.length || j.proofs.length > 32) return null;
      var lp = [];
      for (var li = 0; li < j.proofs.length; li++) {
        var q = j.proofs[li];
        if (!q || !qrPow2(q.a) || !/^(00[0-9a-f]{14}|01[0-9a-f]{64})$/.test(String(q.id)) || typeof q.x !== 'string' || !q.x || q.x.length > 1024
            || !qrPoint33(q.C) || !/^[0-9a-f]{64}$/.test(String(q.e)) || !/^[0-9a-f]{64}$/.test(String(q.s)) || !/^[0-9a-f]{64}$/.test(String(q.r))) return null;
        lp.push({ id: q.id, a: q.a, x: q.x, C: q.C, e: q.e, s: q.s, r: q.r });
      }
      return { kind: 'l', mint: j.mint, unit: unit, L: j.L, proofs: lp };
    }
    if (j.k !== 'p' || !qrPoint33(j.R)|| !Array.isArray(j.proofs) || !j.proofs.length || j.proofs.length > 32) return null;
    if (j.quote !== undefined && (typeof j.quote !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(j.quote))) return null;
    var proofs = [];
    for (var i = 0; i < j.proofs.length; i++) {
      var p = j.proofs[i];
      if (!p || !Number.isInteger(p.j) || p.j < 0 || p.j > 65535 || !qrPow2(p.a) || !/^(00[0-9a-f]{14}|01[0-9a-f]{64})$/.test(String(p.id))
          || !qrPoint33(p.C) || !/^[0-9a-f]{64}$/.test(String(p.e)) || !/^[0-9a-f]{64}$/.test(String(p.s))) return null;
      proofs.push({ j: p.j, id: p.id, a: p.a, C: p.C, e: p.e, s: p.s });
    }
    return { kind: 'p', mint: j.mint, unit: unit, L: j.L, R: j.R, quote: j.quote || '', proofs: proofs };
  }

  /* The pieces of a P note rebuilt from s and checked offline: each secret in the exact deposit form, its Y, the mint's DLEQ with ρ_j
   * under the key `keyOf(id, amount)` gives (the mint's, from its own keysets of the note's unit; '' for none). Resolves the pieces that
   * pass, each { j, id, a, C, Y, secret, nonce }; a piece that fails, is in another keyset or is a repeat (by Y) is left out. */
  function qrPiecesOf(note, sHex, Kp, keyOf) {
    var out = [], seen = {};
    note.proofs.forEach(function (p) {
      var nonce = qrNonceJ(sHex, p.j);
      var secret = qrDepSecret(nonce, Kp, note.L, note.R);
      var Y = qrY(secret);
      if (seen[Y]) return;
      var K = keyOf(p.id, p.a);
      if (!K || !qrDleqOk(Y, p.C, K, qrRhoJ(sHex, p.j), p.e, p.s)) return;
      seen[Y] = true;
      out.push({ j: p.j, id: String(p.id).toLowerCase(), a: p.a, C: p.C, Y: Y, secret: secret, nonce: nonce });
    });
    return out;
  }

  /* 2.7 item 11: with `now` the clock judged, 'late' from L + 14 days; else 'verified' with L at least 10 days on; else 'pending' with L at
   * least 2 days on; else 'window' (the last two days before L, and L to L + 14 days: the payer's alone, neither claimed nor converted). */
  function qrClassOf(L, now) {
    if (now >= L + QR_LATE_AFTER) return 'late';
    if (L >= now + QR_VERIFIED_LEFT) return 'verified';
    if (L >= now + QR_PENDING_LEFT) return 'pending';
    return 'window';
  }

  /* ---- splits (2.7 items 9 and 10) and the claim's two messages ---------------------------------------------------------------------- */

  // powers of two, none above `cap`, largest first: as many of the cap as fit, then each set bit of the rest from large to small
  function qrSplit(amount, cap) {
    var out = [], a = Math.max(0, Math.floor(Number(amount) || 0)), c = Math.max(1, Math.floor(Number(cap) || 1));
    var top = 1;
    while (top * 2 <= c) top *= 2;
    while (a >= top) { out.push(top); a -= top; }
    for (var b = top / 2; b >= 1; b /= 2) if (a >= b) { out.push(b); a -= b; }
    return out;
  }
  // the largest power of two at or under x (at least 1)
  function qrFloor2(x) { var v = 1; while (v * 2 <= Number(x)) v *= 2; return v; }
  // a swap's input fee (NUT-02): ceil(inputs × ppk / 1000)
  function qrFee(inputs, ppk) { return Math.ceil((Number(inputs) || 0) * (Number(ppk) || 0) / 1000); }
  // the claim's SIG_ALL message (2.5): every input's secret and C, then every output's amount (decimal) and B_ (lowercase hex)
  function qrClaimMessage(inputs, outputs) {
    return inputs.map(function (p) { return p.secret + String(p.C).toLowerCase(); }).join('')
      + outputs.map(function (o) { return String(o.amount) + String(o.B_).toLowerCase(); }).join('');
  }
  // h_in: SHA-256 of the inputs part exactly as signed
  function qrHin(inputs) { return qrHex(sha256(qrText(inputs.map(function (p) { return p.secret + String(p.C).toLowerCase(); }).join('')))); }
  // the claim's identity (2.4, 2.7 item 4): H("CashuCard/qr-claim" ‖ E (33) ‖ h_in ‖ u32(k_claim))
  function qrCid(Ehex, hin, k) { return qrHex(qrH(qrText(QR_L.claim), qrBytes(Ehex), qrBytes(hin), qrU32(k))); }
  // a number's minimal big-endian bytes (NUT-20 v1's amounts)
  function qrMinBE(a) {
    var v = BigInt(a), out = [];
    while (v > BigInt(0)) { out.unshift(Number(v & BigInt(255))); v >>= BigInt(8); }
    return out.length ? out : [0];
  }
  // the convert's NUT-20 v1 message (2.5), as bytes
  function qrConvertMessage(quoteId, outputs) {
    var q = qrText(quoteId), out = qrText('Cashu_MintQuoteSig_v1').concat(qrU32(q.length), q);
    outputs.forEach(function (o) { var a = qrMinBE(o.amount); out = out.concat(qrU32(a.length), a, qrU32(33), qrBytes(o.B_)); });
    return out;
  }
  // a BIP-340 signature checked under a compressed key's x (the card negates its key for an odd y: the x is what is checked)
  function qrSigOk(sigHex, msgBytes, keyHex) {
    try { return window.CashuTS.schnorrVerifyDigest(String(sigHex), new Uint8Array(sha256(msgBytes)), String(keyHex).toLowerCase()) === true; }
    catch (e) { return false; }
  }
  // q = scalar("CashuCard/qr-quote" ‖ z ‖ u32(L) ‖ unit) and the refund key are the card's and the payer's; a phone never has z

  // (tests: the pure parts, on a page that says it is a test's)
  var QR_TESTS = !!(typeof window !== 'undefined' && window.__foxyTestHooks === true);
