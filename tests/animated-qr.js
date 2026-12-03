'use strict';
/* animated-qr.js — the ECASH TOKEN screen's animated QR code, frame for frame.
 *
 *     node tests/animated-qr.js
 *
 * Foxy writes its frames itself (build/wallet/06-animated-qr.js). Each must be
 * exactly the frame cashu.me's library, @gandlaf21/bc-ur 1.1.12, makes for the
 * same token and fragment size: tests/fixtures/animated-qr.json, made by that
 * library (its generator is beside it). The same frames are what Foxy's
 * scanner is tested on (FoxyTests/AnimatedQRTests.swift). */
const { load } = require('./harness');
const fixture = require('./fixtures/animated-qr.json');

const results = [];
const check = (name, ok, detail) => results.push((ok ? 'ok    ' : 'FAIL  ') + name + (ok ? '' : '  — ' + detail));

const { W } = load({});
for (const c of fixture.cases) {
  const enc = W.animatedQr(c.token, c.fragmentLength);
  const made = c.frames.map(() => enc.next());
  const first = made.findIndex((f, i) => f !== c.frames[i]);
  check(c.name + ': ' + c.frames.length + ' frames as cashu.me makes them',
    first < 0 && enc.count === c.seqLength,
    first < 0 ? 'fragments ' + enc.count + ', wanted ' + c.seqLength
      : 'frame ' + (first + 1) + ':\n        got    ' + made[first].slice(0, 90) + '\n        wanted ' + c.frames[first].slice(0, 90));
}

// the page as it ships, with its QR library, for drawing frames and reading tokens
const fs = require('fs'), path = require('path');
const real = require('./harness').loadReal({
  before: (w) => {
    const q = w.document.createElement('script');
    q.textContent = fs.readFileSync(path.join(__dirname, '..', 'Web', 'qrcode.js'), 'utf8');
    w.document.body.appendChild(q);
  },
});
const R = real.W, CT = real.window.CashuTS;
const long = fixture.cases.find(c => c.seqLength > 10);
const src = R.qr(R.animatedQr(long.token, 100).next());
check('a frame draws as a QR code', typeof src === 'string' && src.length > 100, String(src).slice(0, 60));

// which tokens animate: more than two proofs, as cashu.me decides
const hex = (n) => n.toString(16).padStart(64, '0');
const proofOf = (amount, k) => ({ id: '009a1f293253e41e', amount, secret: hex(1000 + k), C: '02' + hex(2000 + k) });
const tokenOf = (amounts) => CT.getEncodedToken({ mint: 'https://m.test', unit: 'sat', proofs: amounts.map(proofOf) });
check('a token of three proofs animates; one of two does not',
  R.tokenQrAnimates(tokenOf([16, 4, 1])) === true && R.tokenQrAnimates(tokenOf([16, 4])) === false,
  JSON.stringify({ three: R.tokenQrAnimates(tokenOf([16, 4, 1])), two: R.tokenQrAnimates(tokenOf([16, 4])) }));

/* The request's animated code as the receive screen runs it (REQ_QR, build/app/07-history-tokens-mints.js; the keeper's 2026-12-03
 * decision 7 made the fragment smaller so each module is bigger): a request too long for one code, its frames taken in order and
 * put back together by a reader written here from the spec (minimal bytewords, CBOR, the CRC-32), as Foxy's scanner does
 * (Foxy/Scanner/AnimatedQR.swift, tested in FoxyTests/AnimatedQRTests.swift). */
{
  const app = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
  const frag = Number(/REQ_QR = \{ fragment: (\d+)/.exec(app)[1]);
  const words = /UR_BYTEWORDS = '([a-z]+)'/.exec(fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '06-animated-qr.js'), 'utf8'))[1];
  const byteOf = {};
  for (let i = 0; i < 256; i++) byteOf[words[i * 4] + words[i * 4 + 3]] = i;
  const unwords = (s) => { const out = []; for (let i = 0; i < s.length; i += 2) out.push(byteOf[s.slice(i, i + 2)]); return out; };
  const request = 'creqA' + 'pWF0gaNhdGVub3N0cmFheKlucHViMXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxYWloYWlk'.repeat(7);
  const enc = W.animatedQr(request, frag);
  const cbor = (b, at) => { const t = b[at] & 31; if (t < 24) return [t, 1]; if (t === 24) return [b[at + 1], 2]; if (t === 25) return [b[at + 1] * 256 + b[at + 2], 3]; return [((b[at + 1] * 256 + b[at + 2]) * 256 + b[at + 3]) * 256 + b[at + 4], 5]; };
  const got = [];
  let len = 0, ok = true, why = '';
  for (let i = 1; i <= enc.count; i++) {
    const f = enc.next();
    const m = /^ur:bytes\/(\d+)-(\d+)\/([a-z]+)$/.exec(f);
    if (!m || Number(m[1]) !== i || Number(m[2]) !== enc.count) { ok = false; why = 'frame ' + i + ' reads ' + f.slice(0, 30); break; }
    const b = unwords(m[3]); b.length -= 4;
    // [0x85, seq, count, message length, checksum, bytes]
    let at = 1;
    const fields = [];
    for (let k = 0; k < 4; k++) { const [x, n] = cbor(b, at); fields.push(x); at += n; }
    len = fields[2];
    const [, hn] = cbor(b, at);
    const body = b.slice(at + hn);
    got.push(...body);
  }
  // the message is the request as a CBOR string: a head of 1 to 3 bytes, then the characters
  const msg = got.slice(0, len), headLen = (msg[0] & 31) === 25 ? 3 : (msg[0] & 31) === 24 ? 2 : 1;
  const text = ok ? String.fromCharCode(...msg.slice(headLen)) : '';
  check('the request’s frames (a fragment of ' + frag + ') taken in order read back as the request', ok && text === request,
    why || 'got ' + text.length + ' characters, wanted ' + request.length);
}

results.forEach(r => console.log(r));
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(failed ? failed + ' animated QR check(s) failed' : 'all animated QR checks pass');
process.exit(failed ? 1 : 0);
