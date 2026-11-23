/* proof-shapes.js — the final sweep's small hardening of what Foxy reads (red team 2026-11-22, FSV-H2, FSV-M2, FSV-M3, FSV-M4).
 *
 *   H2/M4  a token's proofs are read only in the shape a mint signs: a secret of text, C a compressed point, a keyset id of
 *          8 or 33 bytes (or an old 12-character one), a DLEQ of three 32-byte numbers. A v3 token is decoded with no type
 *          checks, so `secret: null` read as an ordinary 5,000;
 *   M2     a proof locked by an HTLC and signed by its own key is not "signed for already": the verifier checks an HTLC's
 *          signature and not its preimage, so the phone swapped what a mint would refuse;
 *   M3     a mint's answer that says a key twice is refused, not read as whichever came last, and a 2xx answer that cannot be
 *          read is an error, not null.
 */
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const MINT = 'https://m.test';
let failed = 0;
const ok = (good, what, more) => {
  console.log((good ? 'ok   ' : 'FAIL ') + what + (good || more == null ? '' : ' :: ' + more));
  if (!good) failed += 1;
};
const b64u = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const v3 = (proofs) => 'cashuA' + b64u(JSON.stringify({ token: [{ mint: MINT, proofs }], unit: 'sat' }));
const N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';

function page() {
  const ph = nativePhone({ words: PHONE_WORDS });
  const said = { asked: [], override: null };
  let mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        said.asked.push(String(m.url || ''));
        if (said.override) { const o = said.override(m); if (o != null) return reply(w, m.id, o); }
        return reply(w, m.id, mint.handle(m));
      }
      const got = ph.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { ph.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  noBooks(ctx, 'proof shapes: tokens read, and one taken');
  return Object.assign(ctx, { said, mint: () => mint });
}

async function run() {
  const ctx = page();
  const W = ctx.W;
  const CT = ctx.window.CashuTS;
  await W.connect(MINT, { remember: true });
  await W.claim((await W.invoice(500, '')).hash);

  // ---- H2 / M4: the shape of a proof ----------------------------------------------------------------------------------------
  const made = await W.sendToken(8, { unit: 'sat' });
  const good = W.tokenInfo(made.token).proofs.map((p) => ({ id: p.id, amount: Number(p.amount), secret: p.secret, C: p.C, dleq: p.dleq }));
  ok(!!W.tokenInfo(v3(good)) && W.tokenInfo(v3(good)).amount === 8, 'a well-formed v3 token reads (control)');
  const one = good[0];
  const cases = {
    'a secret that is null': { secret: null },
    'a secret that is a number': { secret: 5000 },
    'an empty secret': { secret: '' },
    'a C that is a number': { C: 123 },
    'a C that is not a point': { C: 'ab'.repeat(33) },
    'a keyset id that is null': { id: null },
    'a keyset id one byte long (a prefix of any 01 keyset)': { id: '01' },
    'a DLEQ of numbers': { dleq: { e: 1, s: 1, r: 1 } },
    'a DLEQ r that is short': { dleq: Object.assign({}, one.dleq || { e: 'aa'.repeat(32), s: 'bb'.repeat(32) }, { r: 'cc' }) },
    'a blinding key that is not a point': { p2pk_e: 'zz' },
  };
  for (const [name, change] of Object.entries(cases)) {
    const bad = [Object.assign({}, one, change)].concat(good.slice(1));
    ok(W.tokenInfo(v3(bad)) === null, 'a token with ' + name + ' is not read as a token', JSON.stringify(W.tokenInfo(v3(bad)) && W.tokenInfo(v3(bad)).amount));
  }
  ok(W.tokenInfo(v3([Object.assign({}, one, { secret: null, amount: 5000 })])) === null, 'the red team’s `secret: null` token no longer reads as 5,000');
  let refused = null;
  try { await W.receiveToken(v3([Object.assign({}, one, { secret: null })])); } catch (e) { refused = e; }
  ok(!!refused, 'and receiving it is refused', refused && refused.message);

  // ---- M2: an HTLC signed by its own key is not signed for -------------------------------------------------------------------
  {
    const k = crypto.randomBytes(32);
    const kHex = k.toString('hex');
    const P = CT.pointFromHex(G).multiply(BigInt('0x' + kHex) % N).toHex(true);
    const secret = JSON.stringify(['HTLC', { nonce: crypto.randomBytes(32).toString('hex'), data: crypto.randomBytes(32).toString('hex'), tags: [['pubkeys', P]] }]);
    // the mint signs that secret for 4 sats, paid from this wallet's own pieces (as tests/card-dropoff-redteam.js makes a twin)
    const pay = W.tokenInfo((await W.sendToken(4, { unit: 'sat' })).token).proofs;
    const r = (BigInt('0x' + crypto.randomBytes(32).toString('hex')) % (N - 1n)) + 1n;
    const Y = CT.hashToCurve(new ctx.window.Uint8Array(Buffer.from(secret, 'utf8')));
    const B_ = Y.add(CT.pointFromHex(G).multiply(r));
    const m = ctx.mint();
    const res = m.handle({ url: MINT + '/v1/swap', method: 'POST', body: JSON.stringify({ inputs: pay, outputs: [{ amount: 4, id: pay[0].id, B_: B_.toHex(true) }] }) });
    const sg = JSON.parse(res.slice(res.indexOf('\n') + 1)).signatures[0];
    const C = CT.pointFromHex(sg.C_).add(CT.pointFromHex(m.pubs['4']).multiply(r).negate()).toHex(true);
    const digest = crypto.createHash('sha256').update(secret, 'utf8').digest();
    const sig = String(CT.schnorrSignDigest(new Uint8Array(digest), kHex));
    const proof = { id: pay[0].id, amount: 4, secret, C, witness: JSON.stringify({ signatures: [sig] }) };
    let verified = false;
    try { verified = CT.isP2PKSpendAuthorised(proof) === true; } catch (e) { verified = false; }
    ok(verified, 'the verifier itself passes an HTLC proof signed by its own key, with no preimage (the red team’s point)');
    const swaps0 = ctx.said.asked.filter((u) => /\/v1\/swap$/.test(u)).length;
    const bal0 = await W.balanceSats();
    let threw = null;
    try { await W.receiveToken(CT.getEncodedToken({ mint: MINT, unit: 'sat', proofs: [proof] })); } catch (e) { threw = e; }
    const swaps1 = ctx.said.asked.filter((u) => /\/v1\/swap$/.test(u)).length;
    ok(!!threw && swaps1 === swaps0 && (await W.balanceSats()) === bal0,
      'Foxy does not take it as signed for: refused, with no swap asked of the mint', threw ? threw.message : 'it was taken');
  }

  // ---- M3: an answer with a key said twice, and a 2xx that cannot be read ----------------------------------------------------
  {
    ctx.said.override = (m) => (/\/v1\/info$/.test(String(m.url)) ? '200\n{"name":"m","name":"other"}' : null);
    let e1 = null, a1 = null;
    try { a1 = await W.nativeRequest({ endpoint: MINT + '/v1/info', method: 'GET', foxyFresh: true }); } catch (e) { e1 = e; }
    ok(!!e1 && a1 == null, 'a mint’s answer that names a key twice is refused, not read as the last', e1 ? e1.message : JSON.stringify(a1));
    ctx.said.override = (m) => (/\/v1\/info$/.test(String(m.url)) ? '200\n<html>not json</html>' : null);
    let e2 = null, a2 = 'unset';
    try { a2 = await W.nativeRequest({ endpoint: MINT + '/v1/info', method: 'GET', foxyFresh: true }); } catch (e) { e2 = e; }
    ok(!!e2 && /could not be read/.test(e2.message), 'a 2xx answer that cannot be read is an error, not null', e2 ? e2.message : JSON.stringify(a2));
    ctx.said.override = null;
    let a3 = null;
    try { a3 = await W.nativeRequest({ endpoint: MINT + '/v1/info', method: 'GET', foxyFresh: true }); } catch (e) { a3 = null; }
    ok(!!a3 && typeof a3 === 'object', 'an ordinary answer still reads (control)');
    // a delivery that says its amount twice is no payment
    const body = '{"id":"r1","mint":"' + MINT + '","unit":"sat","amount":1,"amount":999999,"proofs":[]}';
    let rp = null;
    try { rp = W.readPayment(body); } catch (e) { rp = null; }
    ok(!rp || rp.ok === false || !rp.amount || rp.amount !== 999999, 'a delivery that names its amount twice is not read as the last', JSON.stringify(rp));
  }
}

run().then(() => {
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
