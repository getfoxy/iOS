'use strict';
/* tap-xonly-lock.js — a payment locked to half a key (red team 2026-11-23, tap finding 1).
 *
 *     node tests/tap-xonly-lock.js
 *
 * A P2PK lock's `data` is a whole compressed key, 02 or 03 and 64 hex. cashu-ts reads a bare 64-hex x as 02 and that x, so
 * `onlyLockedTo` said "locked to this phone" while this phone's own rows (`lockRowFor`, `lockKeyMatching`) and every mint
 * read only the whole key. The receiver took the payment as held, sent the change for an over-payment before its claim,
 * and the claim then failed for good: the price and the change were both lost.
 *
 * Now a piece whose lock is not a whole key is not this phone's: the payment is swapped in first, the mint's refusal
 * answers the payer, and no change goes back. The same check keeps such pieces out of change this phone takes.
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const R = { pass: 0, fail: 0 };
const ok = (name, good, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  good ? R.pass++ : R.fail++;
};
const MINT = 'https://m.test';
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };
const hist = (c) => JSON.parse(c.storage.getItem('foxy.cashu.log') || '[]');

function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: opts.words || PHONE_WORDS });
  const answers = [], m7 = [];
  let mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      switch (m.action) {
        case 'mintRequest': return reply(w, m.id, mint.handle(m));
        case 'inboxAnswer': answers.push({ status: Number(m.status), text: String(m.text || '') }); return reply(w, m.id, 'ok');
        case 'tapChangeDue': case 'tapAsking': case 'tapChangeKept': return reply(w, m.id, 'ok');
        case 'tapChange': m7.push(String(m.body || '')); return reply(w, m.id, 'ok');
        default: {
          const got = phone.answer(w, m);
          if (!got) return reply(w, m.id, null, 'not in this test');
          return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
        }
      }
    },
    before: (w) => { phone.attach(w); mint = opts.sharedMint || fakeMint(w, { p2pk: true }); },
  });
  Object.assign(ctx, { mint, answers, m7 });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}

// One piece of `amount`, minted with a paid quote and the mint's own DLEQ, its P2PK `data` the 64-hex `x` alone.
function mintXOnly(ctx, x, amount) {
  const C = ctx.window.CashuTS;
  const mh = (method, p, body) => {
    const r = ctx.mint.handle({ method, url: MINT + p, body: body ? JSON.stringify(body) : '' });
    const i = r.indexOf('\n');
    return { status: Number(r.slice(0, i)), j: JSON.parse(r.slice(i + 1)) };
  };
  const keys = mh('GET', '/v1/keys').j.keysets.filter((k) => k.unit === 'sat')[0];
  const q = mh('POST', '/v1/mint/quote/bolt11', { amount, unit: 'sat' }).j;
  const secret = JSON.stringify(['P2PK', { nonce: require('crypto').randomBytes(32).toString('hex'), data: x, tags: [] }]);
  const bm = C.blindMessage(new ctx.window.TextEncoder().encode(secret));
  const minted = mh('POST', '/v1/mint/bolt11', { quote: q.quote, outputs: [{ amount, id: keys.id, B_: bm.B_.toHex(true) }] });
  const sig = minted.j.signatures[0];
  const Cpt = C.unblindSignature(C.pointFromHex(sig.C_), bm.r, C.pointFromHex(keys.keys[String(amount)]));
  return [{ id: keys.id, amount, secret, C: Cpt.toHex(true),
            dleq: { e: sig.dleq.e, s: sig.dleq.s, r: bm.r.toString(16).padStart(64, '0') } }];
}

(async () => {
  const atk = page({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
  await atk.W.connect(MINT, null, null, { remember: true });
  const rx = page({ sharedMint: atk.mint, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
  await rx.W.connect(MINT, null, null, { remember: true });
  const ri = await rx.W.invoice(2000, ''); await rx.W.claim(ri.hash);
  await rx.W.primeLocks();
  const ask = rx.W.decodeRequest(rx.W.paymentRequest(100, { purpose: 'receive' })) || {};
  const lock = String(ask.lockTo || '');
  ok('the request is locked to a whole key', /^0[23][0-9a-f]{64}$/.test(lock), lock);
  const X = lock.slice(2);

  /* 1. Change this phone would take, locked to the x of one of its keys: refused, as change locked to nobody is. */
  {
    const pieces = mintXOnly(atk, X, 64);
    const token = rx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: pieces });
    const chk = rx.W.checkChange(token, 64);
    ok('change locked to half of one of this phone’s keys is refused', chk.ok === false
       && /not locked to a key this phone asked for/.test(chk.why), JSON.stringify(chk));
  }

  /* 2. The tap payment: 1,024 sats for a 100-sat request, locked to the request key's x. */
  const proofs = mintXOnly(atk, X, 1024);
  const changeTo = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  rx.W._requestPaid(JSON.stringify({ id: ask.id, mint: MINT, unit: 'sat', proofs, changeTo }), 'wire', 'tap');
  await settle(3000);
  ok('no change goes back for a payment this phone cannot claim', rx.m7.length === 0, rx.m7.length + ' change bodies sent');
  ok('the payer is not told it was paid', rx.answers.length > 0 && rx.answers.every((a) => a.status !== 200),
     JSON.stringify(rx.answers));
  const row = hist(rx).filter((e) => e.hash === 'req-' + ask.id)[0] || null;
  ok('history does not show it as paid', !row || row.state !== 'success', JSON.stringify(row && { state: row.state, sats: row.sats }));
  const bal = await rx.W.balanceSats();
  ok('the balance is what it was', bal === 2000, String(bal));

  /* 3. The second guard, alone: with the whole-key check taken out of the bundle, a held payment whose lock has no row
   * on this phone still sends no change before its claim, and the claim fails, so none is sent at all. */
  {
    const fs = require('fs'), os = require('os'), path = require('path');
    const real = fs.readFileSync(path.join(__dirname, '..', 'Web', 'foxy-wallet.js'), 'utf8');
    const cut = 'if (!/^0[23][0-9a-f]{64}$/i.test(on)) {';
    ok('the whole-key check is in the bundle, to be taken out', real.split(cut).length === 2);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-xonly-'));
    const file = path.join(dir, 'foxy-wallet.js');
    fs.writeFileSync(file, real.replace(cut, 'if (false) {'));
    const was = process.env.FOXY_WALLET_JS;
    process.env.FOXY_WALLET_JS = file;
    try {
      const a2 = page({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
      await a2.W.connect(MINT, null, null, { remember: true });
      const r2 = page({ sharedMint: a2.mint, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
      await r2.W.connect(MINT, null, null, { remember: true });
      const i2 = await r2.W.invoice(2000, ''); await r2.W.claim(i2.hash);
      await r2.W.primeLocks();
      const ask2 = r2.W.decodeRequest(r2.W.paymentRequest(100, { purpose: 'receive' })) || {};
      const pieces = mintXOnly(a2, String(ask2.lockTo || '').slice(2), 1024);
      r2.W._requestPaid(JSON.stringify({ id: ask2.id, mint: MINT, unit: 'sat', proofs: pieces, changeTo }), 'wire', 'tap');
      await settle(3000);
      ok('without that check, no change goes back before a claim that cannot land', r2.m7.length === 0,
         r2.m7.length + ' change bodies sent');
    } finally {
      if (was === undefined) delete process.env.FOXY_WALLET_JS; else process.env.FOXY_WALLET_JS = was;
      try { fs.unlinkSync(file); fs.rmdirSync(dir); } catch (e) {}
    }
  }

  console.log(`\n${R.pass} passed, ${R.fail} failed`);
  process.exit(R.fail ? 1 : 0);
})().catch((e) => { console.error('ERR', e && e.stack); process.exit(1); });
