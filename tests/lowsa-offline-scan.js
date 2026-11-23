'use strict';
/* lowsa-offline-scan.js — ecash scanned with no route is counted net of the mint's fee (red team 2026-11-22, TAP-H10).
 *
 *     node tests/lowsa-offline-scan.js
 *
 * An offline phone shown plain ecash at its own mint asks the person (HIGH RISK) and keeps it to swap in later. It
 * counted the token at its face: at a mint that charges per piece, what was shown and written down was more than the
 * swap would bring. Now the figure asked about, kept and written is net of the fee, and a token worth nothing after the
 * fee is refused. The real wallet in jsdom against a fake mint that charges 1 sat a piece (tests/harness.js). */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

function page() {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      if (m.action === 'inboxAnswer') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true, feePpk: 1000 }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}

const settle = async () => { for (let i = 0; i < 400; i++) await new Promise((r) => setTimeout(r, 0)); };
const offline = (W) => W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (W) => W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });

(async () => {
  const ctx = page();
  const W = ctx.W;
  await W.connect(MINT, { remember: true });
  await W.claim((await W.invoice(3000, '')).hash);
  const plain = await W.sendToken(29, { unit: 'sat' });
  const info = W.tokenInfo(plain.token);
  const pieces = info.proofs.length;
  const gross = info.proofs.reduce((a, p) => a + Number(p.amount), 0);
  const asked = [];
  W.onOfflineOffer((x) => { asked.push(x); return Promise.resolve(true); });
  offline(W);
  const got = await W.receiveToken(plain.token).then((r) => r, (e) => ({ why: e && e.message }));
  const net = gross - pieces;
  ok(got && got.kept === true && got.amount === net && asked[0] && asked[0].amount === net,
    'TAP-H10: plain ecash taken on trust offline is asked about and kept net of the fee',
    JSON.stringify({ gross, pieces, got: got && (got.amount != null ? got.amount : got.why), asked: asked[0] && asked[0].amount }));
  const row = (await W.transactions(50)).filter((t) => t.hash === got.hash)[0];
  ok(row && row.sats === net, 'TAP-H10: and its history entry says the net', JSON.stringify(row && { sats: row.sats, fee: row.feeSats }));
  online(W);
  const before = await W.balanceSats();
  await W.claimUnclaimed();
  await settle();
  const after = await W.balanceSats();
  ok(after >= before - 1, 'TAP-H10: the swap on the next connect brings no less than was counted (give or take the swap’s own rounding)', before + ' then ' + after);

  // one sat in one piece is worth nothing after a 1-sat fee
  online(W);
  const tiny = await W.sendToken(3, { unit: 'sat' });
  const one = W.tokenInfo(tiny.token).proofs.filter((p) => Number(p.amount) === 1)[0];
  const oneText = one && ctx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: [one] });
  offline(W);
  const n = asked.length;
  const t = oneText ? await W.receiveToken(oneText).then((r) => r, (e) => ({ why: e && e.message })) : { why: 'no 1-sat piece' };
  ok(!t.kept && /worth nothing/.test(String(t.why)) && asked.length === n,
    'TAP-H10: a token worth nothing after the fee is refused before anyone is asked', JSON.stringify(t));

  /* a token locked to this phone that is refused is not "still theirs": only this phone can spend it */
  online(W);
  await W.primeLocks();
  const ask1 = W.decodeRequest(W.paymentRequest(1, { purpose: 'receive' })) || {};
  const lockedOne = ask1.lockTo ? await W.sendToken(1, { unit: 'sat', lockTo: ask1.lockTo }).then((r) => r, () => null) : null;
  // one 1-sat piece of it: worth nothing after the 1-sat fee
  const lockedPiece = lockedOne && W.tokenInfo(lockedOne.token).proofs.filter((p) => Number(p.amount) === 1)[0];
  const lockedText = lockedPiece && ctx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: [lockedPiece] });
  offline(W);
  const lt = lockedText ? await W.receiveToken(lockedText).then((r) => r, (e) => ({ why: e && e.message })) : { why: 'no locked token made' };
  ok(!lt.kept && /worth nothing/.test(String(lt.why)) && !/still theirs/.test(String(lt.why)) && /locked to this phone/.test(String(lt.why)),
    'TAP-H10: a token locked to this phone refused as worth nothing after the fee does not say it is still theirs', JSON.stringify(lt));
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
