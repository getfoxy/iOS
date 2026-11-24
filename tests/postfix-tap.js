'use strict';
/* postfix-tap.js — the money items of the 2026-11-23 post-fix audit's tap validation (build 3).
 *
 *     node tests/postfix-tap.js
 *
 *   6   a refund whose pieces carry a blinded lock's key or a witness the sender wrote is refused by `checkRefund`, as
 *       change already is; and such a refund or change kept before this fix is swapped in online, the extras taken off
 *   7a  `checkChange` takes only ecash locked to a `change-` key, never pieces this phone took or holds already
 *   7b  with both phones offline (the switch on), pieces this phone took before are refused before the trusted path
 *   8   (external audit 2026-11-23) a short refund for a refused payment, sent again over the link after the wait, is
 *       refused by `checkRefund` as change already is (pieces taken or held before): what came back is counted once
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, rebook } = require('./harness');

const MINT = 'https://m.test';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };

function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: opts.words || PHONE_WORDS });
  let mint = null, ctx = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  ctx = loadReal({
    storage: opts.storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        if (ctx.deaf) return reply(w, m.id, null, 'The Internet connection appears to be offline');
        return reply(w, m.id, mint.handle(m));
      }
      if (m.action === 'tapChangeKept') { ctx.m8.push(!!m.kept); return reply(w, m.id, 'ok'); }
      if (m.action === 'inboxAnswer') { ctx.answers.push({ status: Number(m.status), text: String(m.text || '') }); return reply(w, m.id, 'ok'); }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, 'ok');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = opts.sharedMint || fakeMint(w, { p2pk: true }); },
  });
  ctx.mint = mint; ctx.m8 = []; ctx.answers = []; ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}
const pubOf = (ctx, priv) => Buffer.from(ctx.window.CashuTS.getPubKeyFromPrivKey(
  new ctx.window.Uint8Array(Buffer.from(priv, 'hex')))).toString('hex');
const addRow = (ctx, id, priv) => {
  const rows = JSON.parse(ctx.storage.getItem('foxy.req.lockkeys') || '{}');
  rows[id] = { key: priv };
  ctx.storage.setItem('foxy.req.lockkeys', JSON.stringify(rows));
};
const poisoned = (ctx, token, how) => {
  const C = ctx.window.CashuTS;
  const info = ctx.W.tokenInfo(token);
  const proofs = info.proofs.map((p) => Object.assign({}, p, { amount: Number(p.amount) },
    how === 'p2pk_e' ? { p2pk_e: '02' + '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798' }
      : { witness: JSON.stringify({ signatures: Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(2, '0').repeat(64)) }) }));
  return C.getEncodedToken({ mint: MINT, unit: 'sat', proofs });
};

async function run() {
  const rx = page({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
  await rx.W.connect(MINT, null, null, { remember: true });
  const ai = await rx.W.invoice(2000, ''); await rx.W.claim(ai.hash);

  // ---- 6: a refund with something added is refused, and one already kept is claimable ----
  for (const how of ['p2pk_e', 'witness64']) {
    const payer = page({ sharedMint: rx.mint });
    await payer.W.connect(MINT, null, null, { remember: true });
    const priv = '6b'.repeat(32);
    addRow(payer, 'change-R1', priv);
    const sent = await rx.W.sendToken(128, { unit: 'sat', lockTo: pubOf(payer, priv) });
    const bad = poisoned(payer, sent.token, how);
    payer.deaf = true; payer.W.setOffline(true);
    let got = 'none';
    payer.W._refundWait = { req: 'R1', hash: 'h-R1', token: 'cashuBold', paid: 128, unit: 'sat', done: (v) => { got = v; } };
    payer.W._tapChange(bad);
    await settle(300);
    ok(!(got && got.net === 128) && !payer.m8.includes(true),
       '6 (' + how + '): a refund carrying it is not taken as YOUR PAYMENT CAME BACK', JSON.stringify({ got, m8: payer.m8 }));

    // a row kept by a build before this fix: swapped in online with the extras taken off
    payer.W.keepChange(bad, 128, 'old-' + how);
    payer.deaf = false; payer.W.setOffline(false);
    const before = await payer.W.balanceSats();
    await payer.W.claimUnclaimed().catch(() => {});
    await settle(1500);
    const rows = JSON.parse(payer.storage.getItem('foxy.req.unclaimed') || '{}');
    ok(!Object.keys(rows).length, '6 (' + how + '): such a row kept before is claimed online', Object.keys(rows).join(','));
    // (the row was put in by hand, with no payment of the page's behind it: its 128 sats have no entry of their own to explain them)
    rebook(payer);
    ok((await payer.W.balanceSats()) >= 120 && (await payer.W.balanceSats()) <= before,
       '6 (' + how + '): and the balance counts it once', String(await payer.W.balanceSats()));
  }

  // ---- 7a: change only to a change key, never pieces taken or held ----
  {
    const payer = page({ sharedMint: rx.mint });
    await payer.W.connect(MINT, null, null, { remember: true });
    const pi = await payer.W.invoice(500, ''); await payer.W.claim(pi.hash);
    const anyPriv = '5a'.repeat(32);
    addRow(payer, 'cid-any-demo', anyPriv);
    const T = (await rx.W.sendToken(64, { unit: 'sat', lockTo: pubOf(payer, anyPriv) })).token;
    ok(payer.W.checkChange(T, 64, 'sat').ok === false, '7a: ecash locked to an ANY WALLET key is not change',
       payer.W.checkChange(T, 64, 'sat').why);
    await payer.W.receiveToken(T, {}).catch(() => {});
    await settle(300);
    ok(payer.W.checkChange(T, 64, 'sat').ok === false, '7a: nor once it is taken');

    const chPriv = '4c'.repeat(32);
    addRow(payer, 'change-P1', chPriv);
    const U = (await rx.W.sendToken(32, { unit: 'sat', lockTo: pubOf(payer, chPriv) })).token;
    const first = payer.W.checkChange(U, 32, 'sat');
    ok(first.ok === true, '7a: change locked to this payment\'s change key is taken', first.why);
    payer.deaf = true; payer.W.setOffline(true);
    payer.W.keepChange(U, 32, 'P1');
    const again = payer.W.checkChange(U, 32, 'sat');
    ok(again.ok === false && /already holds/.test(again.why), '7a: the same change offered again is refused', again.why);
    payer.deaf = false; payer.W.setOffline(false);

    // pieces this phone already swapped in, offered as change
    const chPriv2 = '3d'.repeat(32);
    addRow(payer, 'change-P2', chPriv2);
    const V = (await rx.W.sendToken(16, { unit: 'sat', lockTo: pubOf(payer, chPriv2) })).token;
    const vInfo = payer.W.tokenInfo(V);
    const fp = payer.W.piecesFingerprint(vInfo.proofs);
    const each = vInfo.proofs.map((p) => payer.W.piecesFingerprint([p]));
    payer.storage.setItem('foxy.cashu.taken', JSON.stringify([{ f: fp, at: Date.now(), sats: 16, p: each }]));
    const taken = payer.W.checkChange(V, 16, 'sat');
    ok(taken.ok === false && /already taken/.test(taken.why), '7a: pieces already taken are not change', taken.why);
  }

  // ---- 7b: both offline, pieces taken before are refused first ----
  {
    const seed = page({});
    await seed.W.connect(MINT, null, null, { remember: true });
    const inv = await seed.W.invoice(3000, ''); await seed.W.claim(inv.hash);
    const carried = {};
    for (let i = 0; i < seed.storage.length; i++) carried[seed.storage.key(i)] = seed.storage.getItem(seed.storage.key(i));
    const payer = page({ sharedMint: seed.mint, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
    await payer.W.connect(MINT, null, null, { remember: true });
    const pinv = await payer.W.invoice(2000, ''); await payer.W.claim(pinv.hash);
    const r = page({ storage: carried, sharedMint: seed.mint });
    r.deaf = true;
    r.W._offlineToOffline(true); payer.W._offlineToOffline(true);
    r.W._privacy({ tor: 'connecting', progress: 0, everUp: false, unprotected: false, transport: 'direct', network: 'none' });
    r.W.setOffline(true);
    await r.W.connect(MINT, null, null, { remember: true });
    const cards = [];
    r.W.onOfflineOffer((info) => { cards.push(info); return Promise.resolve(true); });
    await r.W.primeLocks();
    const ask = r.W.decodeRequest(r.W.paymentRequest(64, { purpose: 'receive' })) || {};
    const pay = await payer.W.sendToken(64, { unit: 'sat' });
    const bits = r.W.tokenInfo(pay.token);
    const fp = r.W.piecesFingerprint(bits.proofs);
    const each = bits.proofs.map((p) => r.W.piecesFingerprint([p]));
    r.storage.setItem('foxy.cashu.taken', JSON.stringify([{ f: fp + 'x', at: Date.now(), sats: 64, p: each.slice(0, 1) }]));
    const body = JSON.stringify({ id: ask.id, mint: MINT, unit: 'sat',
      proofs: bits.proofs.map((pr) => Object.assign({ id: pr.id, amount: pr.amount, secret: pr.secret, C: pr.C }, pr.dleq ? { dleq: pr.dleq } : {})) });
    const before = await r.W.balanceSats();
    r.W._requestPaid(body, 'taken-before', 'tap');
    await settle(500);
    ok(cards.length === 0, '7b: no card is asked for pieces taken before', JSON.stringify(cards));
    ok(r.answers.length === 1 && r.answers[0].status === 409, '7b: and the payer is told this phone has them', JSON.stringify(r.answers));
    ok((await r.W.balanceSats()) === before, '7b: with nothing taken');
  }

  // ---- 8: a short refund sent again after the wait is not counted again ----
  {
    const payer = page({ sharedMint: rx.mint });
    await payer.W.connect(MINT, null, null, { remember: true });
    const priv = '2e'.repeat(32);
    addRow(payer, 'change-R9', priv);
    payer.storage.setItem('foxy.cashu.atrisk', JSON.stringify({
      'h-R9': { req: 'R9', mint: MINT, unit: 'sat', amount: 128, sats: 128, secrets: ['not-a-piece-here'], at: Date.now() } }));
    const short = (await rx.W.sendToken(64, { unit: 'sat', lockTo: pubOf(payer, priv) })).token;
    // no route at all, as a phone in a shop with no signal: the refund is kept as it is, signed by the mint
    payer.deaf = true;
    payer.W._privacy({ tor: 'connecting', progress: 0, everUp: false, unprotected: false, transport: 'direct', network: 'none' });
    payer.W.setOffline(true);
    const refundOf = () => (JSON.parse(payer.storage.getItem('foxy.cashu.atrisk') || '{}')['h-R9'] || {}).refund;
    payer.W._tapChange(short);
    await settle(400);
    ok(refundOf() === 64 && payer.m8[0] === true, '8: a short refund after the wait is kept and counted on its entry',
       JSON.stringify({ refund: refundOf(), m8: payer.m8 }));
    for (let i = 0; i < 3; i++) { payer.W._tapChange(short); await settle(400); }
    ok(refundOf() === 64, '8: the same refund sent again is not counted again', JSON.stringify({ refund: refundOf(), m8: payer.m8 }));
    ok(payer.m8.filter(Boolean).length === 1, '8: and is not said kept again', JSON.stringify(payer.m8));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e && e.stack); process.exit(1); });
