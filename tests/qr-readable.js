'use strict';
/* qr-readable.js — every code Foxy draws survives the badge drawn on top of it.
 *
 *     node tests/qr-readable.js
 *
 * There is a logo in the middle of every QR box, and it is opaque. A reader
 * therefore gets a code with a hole in it, and whether that code still decodes
 * is arithmetic, not luck: the error correction level says what fraction of the
 * codewords may be lost, and the badge's size against the module count says
 * what fraction is being lost.
 *
 * Nobody had done that arithmetic. The badge was 84 points across a 240 point
 * box and took 12 to 16 per cent of the modules; a single invoice is written at
 * 'M' and could afford it, a bare address at 'M' could not, and the animated
 * frames were written at 'L' — 7 per cent — and could never be read at all.
 * Which is exactly what was seen on two phones: Lightning codes read where
 * Cashu and on-chain ones did not, and on one of them no code read at all.
 *
 * The margin here is half the nominal budget. A blot in one place is worse than
 * scattered damage of the same size, because it wipes out whole codewords in a
 * few blocks while the rest of the code loses nothing, and the spec's figure
 * assumes the damage is spread. Half is the usual working rule for a code with
 * something printed on it.
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

global.window = {};
new Function('window', fs.readFileSync(path.join(root, 'Web', 'qrcode.js'), 'utf8') +
  '\n;window.qrcode = (typeof qrcode !== "undefined") ? qrcode : window.qrcode;')(global.window);
const qrcode = global.window.qrcode;

const app = fs.readFileSync(path.join(root, 'build', 'foxy-app.js'), 'utf8');
const badge = (() => {
  const m = /QR_BADGE = ([\d.]+) \/ ([\d.]+);/.exec(app);
  if (!m) throw new Error('QR_BADGE is not in the app');
  return Number(m[1]) / Number(m[2]);
})();
/* The two kinds of animated code: a token's, with nothing drawn on it, and a
 * dense request's, with the TAP button in its middle. */
const setting = (name) => ({
  ecc: (new RegExp(name + " = \\{[^}]*ecc: '(\\w)'").exec(app) || [])[1],
  fragment: Number((new RegExp(name + ' = \\{[^}]*fragment: (\\d+)').exec(app) || [])[1]),
});
const TOKEN_QR = setting('TOKEN_QR');
const REQ_QR = setting('REQ_QR');

/* What the wallet itself would try, in its own order (20-helpers.js). */
const LEVELS = ['M', 'L'];
const BUDGET = { L: 7, M: 15, Q: 25, H: 30 };

/* The TAP disc the receive screen draws over a request's code, as drawn (build/markup.html, 21-render-values.js): REQ_TAP_DISC points
 * across, ring included, in the centre of a code that fills 228 points of its 240-point box (6 points of padding each side), quiet
 * zone inside those 228. Build 30 (BACKLOG item 524(c)): this file modelled it as the 50-of-240 badge every other code has, which
 * hides 4.3% where the disc, at 66, hid 8.2%, over the 7.5% this file holds the level to. */
/* The smallest box the receive screen draws a request in: the box is min(300, 34vh) wide, 6 points of padding each side, on the
 * shortest screen the app supports (667 points, the iPhone SE 2nd and 3rd generation). The code fills that less 12: 214.8, not the
 * 228 of a 240 box, which the 2.96 and the 6.4% were measured in. Build 30 (the keeper's 2026-12-03 decision 7, option A). */
const capVh = Number((/qrBoxCap: onchain \? '\d+vh' : '(\d+)vh'/.exec(fs.readFileSync(path.join(root, 'build', 'app', '24-render-receive-and-send.js'), 'utf8')) || [])[1]);
const SMALLEST_SCREEN = 667;
const SMALLEST_FILL = Math.min(300, capVh / 100 * SMALLEST_SCREEN) - 12;
const reqDisc = Number((/REQ_TAP_DISC = (\d+);/.exec(app) || [])[1]);
function discOver(text, ecc, disc) {
  // as the wallet draws it (20-helpers.js `qr`): Lightning and UR text upper-cased, then the compact mode where every character is one it has
  const up = /^(ln(bc|tb|bcrt)|lnurl1|ur:)/i.test(text) ? text.toUpperCase() : text;
  const t = qrcode(0, ecc);
  if (/^[0-9A-Z $%*+\-./:]+$/.test(up)) t.addData(up, 'Alphanumeric'); else t.addData(up);
  t.make();
  const n = t.getModuleCount(), size = n + 8, r = (disc / SMALLEST_FILL) * size / 2, mid = size / 2;
  let covered = 0;
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
    if ((col + 4.5 - mid) ** 2 + (row + 4.5 - mid) ** 2 <= r * r) covered++;
  }
  return { ecc, modules: n, size, pct: covered / (n * n) * 100, pt: 228 / size, ptSmallest: SMALLEST_FILL / size };
}

const R = { pass: 0, fail: 0 };
function check(name, ok, detail) {
  if (ok) { R.pass++; console.log('  OK    ' + name + (detail ? ' — ' + detail : '')); }
  else { R.fail++; console.log('  FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}

/* The modules the badge hides, as a percentage of all of them. The badge is
 * centred on the whole box, quiet zone included, which is how it is drawn. */
function hidden(text, ecc) {
  const raw = /^(ln(bc|tb|bcrt)|lnurl1|ur:)/i.test(text) ? text.toUpperCase() : text;
  let q = null;
  for (const level of (ecc ? [ecc] : LEVELS)) {
    // as the wallet draws it (20-helpers.js `qr`): the compact mode, where every character is one it has
    try {
      const t = qrcode(0, level);
      if (/^[0-9A-Z $%*+\-./:]+$/.test(raw)) t.addData(raw, 'Alphanumeric'); else t.addData(raw);
      t.make(); q = t; ecc = level; break;
    }
    catch (e) { q = null; }
  }
  if (!q) return null;
  const n = q.getModuleCount(), quiet = 4, size = n + quiet * 2;
  const r = badge / 2 * size, mid = size / 2;
  let covered = 0;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const y = row + quiet + 0.5, x = col + quiet + 0.5;
      if ((x - mid) ** 2 + (y - mid) ** 2 <= r * r) covered++;
    }
  }
  return { ecc, modules: n, pct: covered / (n * n) * 100, pt: 240 / size };
}

/* One of each rail, shaped like the real thing. */
const RAILS = {
  'a Lightning invoice': 'lnbc5u1p5xyzabcpp5' + 'q'.repeat(80) + 'sp5' + 'r'.repeat(60) + '9qyyssq' + 'z'.repeat(100),
  'a bare address': 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
  'an address with an amount': 'bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=0.00060000',
  'a Cashu request': 'creqApWF0gaNhdGVub3N0cmFheKlucHViMXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxYWloYWlkeCRhMWIyYzNkNC1lNWY2LTQ3ODgtOTlhYS1iYmNjZGRlZWZmMDBhYWFhYWFhbWh0dHBzOi8vbWludC5taW5pYml0cy5jYXNoL0JpdGNvaW5hdWNzYXQ=',
  'a short token': 'cashuBo2FteCJodHRwczovL21pbnQubWluaWJpdHMuY2FzaC9CaXRjb2luYXVjc2F0YXSBomFpSAD_' + 'x'.repeat(120),
};

console.log('qr-readable — the badge hides ' + (badge * 100).toFixed(1) + '% of the width of the box\n');
for (const [name, text] of Object.entries(RAILS)) {
  const h = name === 'a Cashu request' && reqDisc > 0 ? discOver(text, 'M', reqDisc) : hidden(text);
  if (!h) { check(name + ' fits in a code', false, text.length + ' chars fit at no level'); continue; }
  const margin = BUDGET[h.ecc] / 2;
  check(name + ' survives the badge',
    h.pct <= margin,
    'ecc ' + h.ecc + ', ' + h.modules + ' modules, badge hides ' +
    h.pct.toFixed(1) + '% of ' + BUDGET[h.ecc] + '% (safe under ' + margin + '%)');
}

/* And the animated frames, which are what a long token and a dense request
 * both become. Real ones, made by the wallet from something long: the frame
 * this measured was a made-up one of 200 characters, where a real frame of a
 * 200-byte fragment is 444, so it passed a code more than twice as dense as
 * the one it looked at. */
const { loadReal } = require('./harness');
const W = loadReal({ bridge: () => {} }).W;
const long = 'cashuB' + 'o2FteCJodHRwczovL21pbnQubWluaWJpdHMuY2FzaC9CaXRjb2luYXVjc2F0YXSB'.repeat(60);
const frameOf = (set) => String(W.animatedQr(long, set.fragment).next());

/* The request's: the TAP button is drawn on it, so it has to survive that,
 * in the 240-point box the receive screen has on the smallest phone. */
const rf = reqDisc > 0 ? discOver(frameOf(REQ_QR), REQ_QR.ecc, reqDisc) : null;
check('a request\u2019s animated frame survives the button in its middle',
  !!rf && rf.pct <= BUDGET[REQ_QR.ecc] / 2,
  rf ? 'ecc ' + REQ_QR.ecc + ', ' + rf.modules + ' modules, the ' + reqDisc + '-point disc hides ' + rf.pct.toFixed(1) +
      '% of ' + BUDGET[REQ_QR.ecc] + '%' : 'it does not fit');

/* A request shown as one still creqB code (S3, `reqStillCode`): level M, with the TAP disc over its middle, drawn at
 * REQ_STILL_DISC points (ring included) over the 228 points the code fills in the 240-point box (6 points of padding).
 * The longest creqB that passes the 80-module line is the case to hold: 483 characters, version 13 at M. The disc the
 * other codes get (66) is said beside it, as the reason for the smaller one. */
const stillDisc = Number((/REQ_STILL_DISC = (\d+);/.exec(app) || [])[1]);
function discHides(text, ecc, disc) {
  const t = qrcode(0, ecc); t.addData(text, 'Alphanumeric'); t.make();
  const n = t.getModuleCount(), size = n + 8, r = (disc / SMALLEST_FILL) * size / 2, mid = size / 2;
  let covered = 0;
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
    if ((col + 4.5 - mid) ** 2 + (row + 4.5 - mid) ** 2 <= r * r) covered++;
  }
  return { modules: n, size, pct: covered / (n * n) * 100, pt: 228 / size, ptSmallest: SMALLEST_FILL / size };
}
const B32UP = 'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L';
const creqB = (len) => 'CREQB1' + Array.from({ length: len - 6 }, (_, i) => B32UP[(i * 7 + 3) % 32]).join('');
for (const len of [406, 483]) {
  const h = discHides(creqB(len), 'M', stillDisc), wide = discHides(creqB(len), 'M', 66);
  check('a still creqB request of ' + len + ' characters survives its TAP disc', stillDisc > 0 && h.size <= 80 && h.pct <= BUDGET.M / 2,
    'ecc M, ' + h.modules + ' modules (' + h.size + ' with the quiet zone), a ' + stillDisc + '-point disc hides ' + h.pct.toFixed(1)
    + '% of 15% (safe under 7.5%); the 66-point disc would hide ' + wide.pct.toFixed(1) + '%');
  check('and is drawn large enough to see', h.pt >= 2.8, h.pt.toFixed(2) + ' points per module in 228');
}

/* The usual request, measured (Build 30, item 524(a)): an onion, a Nostr profile and a lock. Named with ONE relay and a 16-hex
 * (64-bit) path it is about 120 characters shorter than with three relays and a 32-hex path (NostrInbox.nprofile, OnionInbox.newPath).
 * Measured here with the repo's own encoder, at level M, quiet zone counted, with one mint and with two. The still code (S3,
 * REQ_QR_STILL) may be on only if the usual request fits the 80-module line; it does not (73 modules, 81 with the quiet zone,
 * for one mint), so it is off and the animated code is shown. */
{
  const CT = loadReal({ bridge: () => {} }).window.CashuTS;
  const CS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const polymod = (v) => { let c = 1; const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    for (const x of v) { const b = c >> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((b >> i) & 1) c ^= G[i]; } return c; };
  const bech = (hrp, bytes) => { let acc = 0, bits = 0; const d = [];
    for (const b of bytes) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; d.push((acc >> bits) & 31); } }
    if (bits) d.push((acc << (5 - bits)) & 31);
    const he = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
    const m = polymod(he.concat(d, [0, 0, 0, 0, 0, 0])) ^ 1;
    for (let i = 0; i < 6; i++) d.push((m >> (5 * (5 - i))) & 31);
    return hrp + '1' + d.map((x) => CS[x]).join(''); };
  const bytes = (n, seed) => Array.from({ length: n }, (_, i) => (i * 37 + seed * 11 + 5) & 255);
  const nprofile = (relays) => { const t = [0, 32, ...bytes(32, 1)];
    for (const r of relays) { const b = [...Buffer.from(r)]; t.push(1, b.length, ...b); } return bech('nprofile', t); };
  const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
  const onion = (pathBytes) => 'http://' + Array.from({ length: 55 }, (_, i) => B32[(i * 7 + 3) % 32]).join('') + 'd.onion/' + Buffer.from(bytes(pathBytes, 2)).toString('hex');
  const RELAYS = ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.minibits.cash'];
  const make = (relays, pathBytes, mints, unit) => new CT.PaymentRequest(
    [{ type: CT.PaymentRequestTransportType.NOSTR, target: nprofile(relays), tags: [['n', '17']] },
     { type: CT.PaymentRequestTransportType.POST, target: onion(pathBytes), tags: [] }],
    Buffer.from(bytes(4, 3)).toString('hex'), 100, unit, mints, undefined, true,
    { kind: 'P2PK', data: '02' + Buffer.from(bytes(32, 4)).toString('hex'), tags: [] });
  const upModules = (t) => { const q = qrcode(0, 'M'); q.addData(t.toUpperCase(), 'Alphanumeric'); q.make(); return q.getModuleCount(); };
  const M1 = ['https://mint.minibits.cash/Bitcoin'], M2 = M1.concat(['https://mint.coinos.io']), USD = ['https://forge.flashapp.me'];
  const fits = (n) => n + 8 <= 80;
  let allFit = true;
  for (const [label, mints, unit] of [['one mint', M1, 'sat'], ['two mints', M2, 'sat'], ['a dollar request', USD, 'usd'], ['two mints in dollars', USD.concat(M1), 'usd']]) {
    const old = make(RELAYS, 16, mints, unit), now = make(RELAYS.slice(0, 1), 8, mints, unit);
    const oB = old.toEncodedCreqB(), nB = now.toEncodedCreqB(), nA = now.toEncodedRequest();
    const om = upModules(oB), nm = upModules(nB);
    allFit = allFit && fits(nm);
    check('the usual request, ' + label + ', one relay and a 16-hex path, is shorter than three relays and 32 hex',
      nB.length <= oB.length - 100 && nm < om,
      'creqB ' + oB.length + ' -> ' + nB.length + ' characters, ' + om + ' -> ' + nm + ' modules (' + (nm + 8) + ' with the quiet zone); creqA ' + nA.length + ' characters');
  }
  const stillOn = /REQ_QR_STILL = (true|false);/.exec(app)[1] === 'true';
  check('the still code (S3) is on only where the usual request fits 80 modules, quiet zone counted',
    !stillOn || allFit, 'REQ_QR_STILL is ' + stillOn + (allFit ? '' : ', and the usual request is over the line, so the animated code is shown'));
}

/* The token's: nothing is drawn on it, which is what lets it carry the
 * lightest correction. Held to the markup, since a badge put back over a
 * frame at this level is a code that cannot be read. */
const markup = fs.readFileSync(path.join(root, 'build', 'markup.html'), 'utf8');
const tokenLine = markup.split('\n').filter((l) => /data-token-qr="1"/.test(l))[0] || '';
check('nothing is drawn on a token\u2019s animated code',
  /data-token-qr="1"[^>]*>\s*<sc-if value="\{\{ tokenQrBadge \}\}">/.test(tokenLine)
  && /tokenQrBadge: \(\(\) => \{[\s\S]{0,400}tokenQrAnimates\(tk\)/.test(app),
  'its badge is drawn only while the code is a still one');
const tf = hidden(frameOf(TOKEN_QR), TOKEN_QR.ecc);
check('a token\u2019s animated frame fits at the correction it is given',
  !!tf, tf ? 'ecc ' + TOKEN_QR.ecc + ', ' + tf.modules + ' modules for a fragment of ' + TOKEN_QR.fragment : 'it does not fit');

/* Module size is the other half of it: correction does not help a camera that
 * cannot see the modules in the first place. */
for (const [name, text] of Object.entries(RAILS)) {
  const h = hidden(text);
  if (h) check(name + ' is drawn large enough to see', h.pt >= 3,
    h.pt.toFixed(2) + ' points per module (3 is the floor)');
}
/* Measured as drawn in the smallest box the app can draw (SMALLEST_FILL, 214.8 points), quiet zone counted: every module at least
 * 3.0 points. Not 240 and not 228, which the box is only on a bigger phone. At a fragment of 150 a frame was 69 modules, 2.79. */
if (rf) check('a request\u2019s animated frame is drawn large enough to see, in the smallest box', rf.ptSmallest >= 3 && rf.pt >= 3,
  rf.ptSmallest.toFixed(2) + ' points per module in ' + SMALLEST_FILL.toFixed(1) + ' (' + rf.pt.toFixed(2) + ' in 228), ' + rf.modules + ' modules, a fragment of ' + REQ_QR.fragment);
/* Not only the first frame: every frame the code cycles through, the mixed ones after the first lap too (their sequence numbers have
 * more digits), at the level the screen draws them, none over the module count the smallest box can show at 3 points. */
if (rf) {
  const enc = W.animatedQr(long, REQ_QR.fragment);
  const most = Math.floor(SMALLEST_FILL / 3) - 8;
  let widest = 0;
  for (let i = 0; i < enc.count * 3; i++) widest = Math.max(widest, discOver(String(enc.next()), REQ_QR.ecc, reqDisc).modules);
  check('every frame of a request\u2019s animated code, three laps, fits the modules the smallest box can show', widest <= most,
    enc.count + ' frames a lap, the widest ' + widest + ' modules, at most ' + most);
}
/* The token's code has the screen's width to itself: 300 points on the
 * smallest phone, where the request's box is 240. */
if (tf) check('a token\u2019s animated frame is drawn large enough to see', 300 / (tf.modules + 8) >= 3,
  (300 / (tf.modules + 8)).toFixed(2) + ' points per module in 300');

/* Nothing may be drawn on a code that moves, and the rings did. */
check('nothing sweeps across a code', !/qrRing/.test(markup),
  'the expanding rings are gone');

console.log('\n  ' + R.pass + ' passed, ' + R.fail + ' failed');
process.exit(R.fail ? 1 : 0);
