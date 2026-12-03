'use strict';
/* req-still.js — S3 (the keeper's 2026-11-26): a payment request too dense for one code as creqA is shown as one still
 * code in its creqB form (NUT-26) at level M, where that fits in 80 modules; animated as before where it does not.
 *
 *     node tests/req-still.js
 *
 *   - a request with an onion and a lock: one still creqB code at M, at most 80 modules (it is animated as creqA)
 *   - a long one (the Nostr profile with its three relays, a dollar note, two mints): no still code, animated as before
 *   - the still code reads back as the very same request: mints, amount, unit, id, lock, delivery and its fallback
 *   - only the code drawn changes: COPY, SHARE and the tap offer read `cashuRequest`, which is creqA
 *   - every way a request comes in reads both forms, in either case: camera and paste (`classify`, `unwrap`,
 *     `decodeRequest`), a link's token=, a cashu: address, and the tap's own shape check (TapProtocol.swift)
 *   - switched off (REQ_QR_STILL = false, as build 4 ships): the receive screen animates exactly as before
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal } = require('./harness');

const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

const ctx = loadReal({ bridge: () => {} });
const W = ctx.W, CT = ctx.window.CashuTS, win = ctx.window;
if (!win.qrcode) new Function('window', fs.readFileSync(path.join(ROOT, 'Web', 'qrcode.js'), 'utf8') + '\n;window.qrcode = (typeof qrcode !== "undefined") ? qrcode : window.qrcode;')(win);

const hex = (n) => crypto.randomBytes(n).toString('hex');
const b32 = 'abcdefghijklmnopqrstuvwxyz234567';
// a real version 3 address: its key, its checksum and its version, in base32 (rend-spec-v3)
function base32(buf) { let bits = 0, acc = 0, out = ''; for (const b of buf) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out += b32[(acc >> bits) & 31]; } } return out; }
const onion = () => {
  const key = crypto.randomBytes(32);
  const sum = crypto.createHash('sha3-256').update(Buffer.concat([Buffer.from('.onion checksum'), key, Buffer.from([3])])).digest().subarray(0, 2);
  return 'http://' + base32(Buffer.concat([key, sum, Buffer.from([3])])) + '.onion/' + hex(16);
};
function bech32(hrp, bytes) {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const pm = (v) => { const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; let c = 1; for (const x of v) { const b = c >> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((b >> i) & 1) c ^= G[i]; } return c; };
  const ex = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  let acc = 0, bits = 0; const d = [];
  for (const b of bytes) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; d.push((acc >> bits) & 31); } }
  if (bits) d.push((acc << (5 - bits)) & 31);
  const p = pm(ex.concat(d, [0, 0, 0, 0, 0, 0])) ^ 1; const ck = [0, 1, 2, 3, 4, 5].map((i) => (p >> (5 * (5 - i))) & 31);
  return hrp + '1' + d.concat(ck).map((x) => CH[x]).join('');
}
const tlv = (t, buf) => Buffer.concat([Buffer.from([t, buf.length]), buf]);
// the Nostr profile a Foxy inbox names: its key and the three relays it ships (NostrDelivery.fallbackRelays)
const nprofile = () => bech32('nprofile', Buffer.concat([tlv(0, crypto.randomBytes(32))].concat(
  ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.minibits.cash'].map((r) => tlv(1, Buffer.from(r))))));
const lock = () => { const e = crypto.createECDH('secp256k1'); e.generateKeys(); return { kind: 'P2PK', data: e.getPublicKey('hex', 'compressed'), tags: [] }; };
const make = (o) => new CT.PaymentRequest(o.t, hex(4), o.amount, 'sat', o.mints || ['https://forge.flashapp.me'], o.says, true, o.lock === false ? undefined : lock()).toEncodedRequest();
const modulesOf = (src) => Number((/viewBox="0 0 (\d+)/.exec(decodeURIComponent(String(src).replace(/^data:image\/svg\+xml;utf8,/, ''))) || [])[1] || 0);

if (typeof W.reqStillCode !== 'function') { ok(false, 'the wallet makes a still code for a request (reqStillCode)'); process.exit(1); }

// 1. a request with an onion and a lock: animated today, one still code now
const short = make({ t: [{ type: 'post', target: onion(), tags: [] }], amount: 1000 });
const still = W.reqStillCode(short);
ok(W.qrTooDense(short), 'an onion request with a lock is too dense for one code as creqA', modulesOf(W.qr(short)) + ' modules');
ok(!!still && /^CREQB1[0-9A-Z]+$/.test(still.text) && still.modules <= 80,
  'as creqB it is one still code of at most 80 modules', still ? still.text.length + ' chars, ' + still.modules + ' modules' : 'none');
ok(!!still && still.src === W.qr(still.text, { ecc: 'M' }), 'drawn at level M, from the creqB text');
// 2. the very same request, read back
const a = W.decodeRequest(short), b = still && W.decodeRequest(still.text);
ok(!!a && !!b && JSON.stringify(a) === JSON.stringify(b), 'and it reads back as the same request, field by field',
  b ? ['mints', 'sats', 'unit', 'id', 'lockTo', 'delivery'].map((k) => k + (JSON.stringify(a[k]) === JSON.stringify(b[k]) ? ' same' : ' DIFFERENT')).join(', ') : '');
ok(!!b && b.sats === 1000 && b.unit === 'sat' && b.mints.length === 1 && !!b.lockTo && !!b.delivery && b.delivery.kind === 'onion',
  'its amount, unit, mint, lock and onion are there', b ? JSON.stringify({ sats: b.sats, lock: !!b.lockTo, d: b.delivery && b.delivery.kind }) : '');
{
  // and the usual request's Nostr fallback, read back the same from its creqB
  const full = make({ t: [{ type: 'nostr', target: nprofile(), tags: [['n', '17']] }, { type: 'post', target: onion(), tags: [] }], amount: 1000 });
  const fb = W.decodeRequest(CT.decodePaymentRequest(full).toEncodedCreqB());
  const fa = W.decodeRequest(full);
  ok(!!fa.nostrFallback && JSON.stringify(fa) === JSON.stringify(fb), 'creqB carries the Nostr fallback as creqA does (the comparison reqStillCode makes)');
}
{
  // creqB that reads back as another request is never drawn: the comparison reqStillCode makes is what refuses it (F4)
  const other = make({ t: [{ type: 'post', target: onion(), tags: [] }], amount: 999 });
  const otherB = CT.decodePaymentRequest(other).toEncodedCreqB().toUpperCase();
  const proto = CT.PaymentRequest.prototype, real = proto.toEncodedCreqB;
  proto.toEncodedCreqB = function () { return this.id === a.id ? otherB : real.apply(this, arguments); };
  let wrong;
  try { wrong = W.reqStillCode(short); } finally { proto.toEncodedCreqB = real; }
  ok(wrong === null && !!W.reqStillCode(short), 'a creqB that reads back as a different request is not drawn (the same request, or none)',
    wrong ? wrong.text.slice(0, 20) : 'none');
}
// 3. a long one: the Foxy request as made with its Nostr inbox, two mints, a dollar note
for (const [name, o] of [
  ['the usual request: its onion and its Nostr profile with three relays', { t: [{ type: 'nostr', target: nprofile(), tags: [['n', '17']] }, { type: 'post', target: onion(), tags: [] }], amount: 1000 }],
  ['with two mints', { t: [{ type: 'nostr', target: nprofile(), tags: [['n', '17']] }, { type: 'post', target: onion(), tags: [] }], amount: 1000, mints: ['https://forge.flashapp.me', 'https://mint.minibits.cash/Bitcoin'] }],
  ['with a dollar note', { t: [{ type: 'post', target: onion(), tags: [] }], says: '$5.00 · foxy1 usd=500 rate=91234 at=1795700000 ' + 'x'.repeat(120) }],
]) {
  const text = make(o);
  const sc = W.reqStillCode(text);
  let up = '';
  try { up = CT.decodePaymentRequest(text).toEncodedCreqB(); } catch (e) {}
  ok(!sc && W.qrTooDense(text), 'too long even as creqB, so animated as before: ' + name,
    text.length + ' chars as creqA; ' + up.length + ' as creqB, ' + modulesOf(W.qr(up, { ecc: 'M' })) + ' modules at M');
}
// 4. every way in reads both forms
const lower = still.text.toLowerCase();
for (const [name, text] of [['creqA', short], ['creqB in upper case, as a camera reads it', still.text], ['creqB in lower case', lower],
  ['a link with token=', 'https://wallet.example/#/?token=' + still.text], ['a cashu: address', 'cashu:' + still.text],
  ['web+cashu://', 'web+cashu://' + still.text], ['inside a sentence', 'pay me please ' + still.text + ' thanks']]) {
  const kind = W.classify(text);
  const r = W.decodeRequest(W.unwrap(text));
  ok(kind === 'request' && !!r && r.id === a.id && r.sats === a.sats, 'read as the same request: ' + name, String(kind));
}
// 4b. R1: ordinary bech32 text of one case holds "creqa" (or "CREQA") by chance; it is never cut down to a request
{
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const PAT = [...'creqa'].map((c) => CH.indexOf(c));
  const words = (hrp, ws) => {
    const pm = (v) => { const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; let c = 1; for (const x of v) { const b = c >> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((b >> i) & 1) c ^= G[i]; } return c; };
    const ex = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
    const p = pm(ex.concat(ws, [0, 0, 0, 0, 0, 0])) ^ 1;
    return hrp + '1' + ws.concat([0, 1, 2, 3, 4, 5].map((i) => (p >> (5 * (5 - i))) & 31)).map((x) => CH[x]).join('');
  };
  const toWords = (bytes) => { let acc = 0, bits = 0; const d = []; for (const b of bytes) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; d.push((acc >> bits) & 31); } } if (bits) d.push((acc << (5 - bits)) & 31); return d; };
  // 32 bytes as 52 words with "creqa" at words 3 to 7 (the last word's 4 spare bits zero, as a real program's are)
  const program = () => { const w = [...crypto.randomBytes(52)].map((b) => b & 31); w.splice(3, 5, ...PAT); w[51] &= 16; return w; };
  /* an LNURL: an https address whose bytes put "creqa" in its bech32. No run of letters and digits can (only "`y", a byte
   * 0x07 and a letter do), so its path holds one control byte and a backquote, which an address parser takes (it escapes it) and so does
   * decodeLnurl: the reviewer's probe was such an LNURL. */
  const lnurl = () => {
    const alnum = 'abcdefghijklmnopqrstuvwxyz0123456789`' + [...Array(32).keys()].filter((c) => c > 0 && c !== 9 && c !== 10 && c !== 13).map((c) => String.fromCharCode(c)).join('');
    const bitsP = PAT.flatMap((v) => [4, 3, 2, 1, 0].map((i) => (v >> i) & 1));
    const head = 'https://example.com/lnurlp/';
    for (let s = 0; s < 8; s++) {
      let pad = 0;
      while ((8 * (head.length + pad) + s) % 5) pad++;
      const n = Math.ceil((s + 25) / 8), chunk = [];
      for (let j = 0; j < n; j++) {
        const c = [...alnum].find((ch) => { const v = ch.charCodeAt(0); for (let k = 0; k < 8; k++) { const at = 8 * j + k - s; if (at >= 0 && at < 25 && ((v >> (7 - k)) & 1) !== bitsP[at]) return false; } return true; });
        if (!c) { chunk.length = 0; break; }
        chunk.push(c);
      }
      if (chunk.length === n) return words('lnurl', toWords(Buffer.from(head + 'x'.repeat(pad) + chunk.join('') + 'abcdefghijklmnopqrstuvwx')));
    }
    return '';
  };
  const ln = lnurl();
  const look = [
    ['an LNURL', ln, 'lnurl'], ['the same LNURL in capitals', ln.toUpperCase(), 'lnurl'],
    ['an lnbc invoice', words('lnbc10u', [...crypto.randomBytes(80)].map((b) => b & 31).map((v, i) => (i >= 4 && i < 9 ? PAT[i - 4] : v))), 'invoice'],
    ['a bc1 address', words('bc', [0].concat(program())), 'address'],
    ['an npub', words('npub', program()), 'nostr'],
  ];
  let lnOk = false;
  try { lnOk = !!ln && /^https:\/\/example\.com\/lnurlp\//.test(W.decodeLnurl(ln)) && W.decodeLnurl(ln.toUpperCase()) === W.decodeLnurl(ln); } catch (e) { lnOk = false; }
  ok(lnOk, 'the LNURL made for this is a valid one (decodeLnurl)', ln);
  for (const [name, text, kind] of look) {
    ok(/creqa.{20,}/i.test(text), name + ' holds "creqa" with 20 more after it', text);
    ok(W.classify(text) === kind && W.unwrap(text) === text, name + ' is read as what it is, not as a request',
      W.classify(text) + ', ' + W.unwrap(text).slice(0, 24));
    ok(W.unwrap('https://wallet.example/#/?token=' + text) !== text.slice(text.search(/creqa/i)), name + ' behind token= is not cut to a request');
  }
}
const tapSrc = fs.readFileSync(path.join(ROOT, 'Foxy', 'Bluetooth', 'TapProtocol.swift'), 'utf8');
const tapPat = (/static func isRequest[\s\S]*?range\(of: "([^"]+)"/.exec(tapSrc) || [])[1];
ok(!!tapPat && [short, still.text, lower].every((t) => new RegExp(tapPat).test(t)), 'the tap’s shape check takes both, in either case', tapPat);
ok(!!tapPat && ['creqa' + 'q'.repeat(30), 'CREQA' + 'Q'.repeat(30), 'CrEqB1' + 'q'.repeat(30)].every((t) => !new RegExp(tapPat).test(t)),
  'and only creqA, creqB, CREQB1 and creqb1: not "creqa", "CREQA" or mixed case (R1)');
ok(W.classify('CASHUB' + 'x'.repeat(40)) === null && W.unwrap('?token=CASHUBabcdefghijklmnopqrstuvwxyz') !== 'CASHUBabcdefghijklmnopqrstuvwxyz',
  'and a token’s own prefix is read as exactly as before');
// 5. only the code drawn: COPY, SHARE and a tap offer read the creqA text
const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
ok((app.match(/still\.src/g) || []).length === 1 && /: still \? still\.src\n/.test(app), 'the creqB code goes to the receive screen’s QR and nowhere else');
ok(/const creq = \(\) => \(sc === 'confirm'\s*\n\s*\? \(usdReq \? this\.cashuRequest\(\) : this\.railRequest\(/.test(app)
  && /const req = this\.cashuRequest\(\);/.test(app), 'COPY, SHARE and the tap offer still read the request as made (creqA)');
const made = fs.readFileSync(path.join(ROOT, 'build', 'wallet', '20-helpers.js'), 'utf8');
ok(/mints, says \|\| undefined, true, lock\)\.toEncodedRequest\(\);/.test(made), 'which is made creqA, as before');
// 6. the receive screen: animated off, still on (syncReqQr with the wallet's answers)
function method(sig) {
  const start = app.indexOf('\n  ' + sig);
  if (start < 0) throw new Error('missing ' + sig);
  let i = app.indexOf('{', start), depth = 0;
  for (; i < app.length; i++) { if (app[i] === '{') depth++; else if (app[i] === '}') { depth--; if (depth === 0) break; } }
  return app.slice(start + 3, i + 1);
}
const lifted = new Function('return {' + ['syncReqQr() {', 'qrDense(text) {', 'reqStill(text) {'].map(method).join(',\n') + '}')();
function screen(on) {
  const timers = [];
  const o = Object.assign({}, lifted, {
    REQ_QR_STILL: on, REQ_QR: { fragment: 100, everyMs: 200, ecc: 'Q' },
    state: { screen: 'confirm', flow: 'receive', recvRail: 'CASHU' },
    cashuRequest: () => short, setState() {},
  });
  global.window = { FoxyWallet: W };
  global.document = { querySelector: () => null };
  const si = global.setInterval;
  global.setInterval = (f) => { timers.push(f); return timers.length; };
  try { o.syncReqQr(); } finally { global.setInterval = si; }
  return { animating: !!o._reqQr, still: o.reqStill(short) };
}
const onS = screen(true), offS = screen(false);
ok(!onS.animating && !!onS.still, 'switched on: the receive screen shows the still code and does not animate');
ok(offS.animating && !offS.still, 'switched off: it animates the request exactly as before');
ok(/REQ_QR_STILL = false;/.test(app) && !/REQ_QR_STILL = true;/.test(app),
  'and S3 ships switched off in build 4 (the keeper’s decision): the on path is tested above by switching it on here');

console.log(failed ? '\n' + failed + ' failed' : '\nall still request code checks pass');
process.exit(failed ? 1 : 0);
