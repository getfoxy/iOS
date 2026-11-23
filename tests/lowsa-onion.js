'use strict';
/* lowsa-onion.js — a payment posted to an onion, and what its answer means (red team 2026-11-22, build 3).
 *
 *     node tests/lowsa-onion.js
 *
 *   TAP-H9   any 4xx but a 409 is a refusal, whose pieces are swapped back at once; a 5xx may have landed, so the
 *            token stays and its watch decides (`foxyMaybeSent`)
 *   TAP-M12  a till's mark is said in Foxy's own words, the till's text kept apart (`theySaid`); never on a 4xx but 422
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const ONION = 'http://' + 'a'.repeat(55) + 'd.onion/' + 'ab'.repeat(8);
let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

function page(answer) {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const script = { onions: 0 };
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'onionPost') { script.onions += 1; return reply(w, m.id, answer); }
      if (m.action === 'nostrSend') return reply(w, m.id, '1');
      if (m.action === 'inboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return Object.assign(ctx, { script });
}

async function pay(answer) {
  const ctx = page(answer);
  const W = ctx.W;
  await W.seedReady();
  await W.connect(MINT, { remember: true });
  await W.claim((await W.invoice(400, '')).hash);
  const CT = ctx.window.CashuTS;
  const text = new CT.PaymentRequest([{ type: 'post', target: ONION }], 'deadbeefcafe0002', 21, 'sat', [MINT], 'x', true).toEncodedRequest();
  let threw = null, got = null;
  try { got = await W.payRequest(W.decodeRequest(text), () => {}); } catch (e) { threw = e; }
  return { ctx, threw, got };
}

(async () => {
  for (const code of [400, 404, 410]) {
    const { threw, ctx } = await pay(code + '\n{"error":"kept them, thanks"}');
    ok(!!(threw && threw.foxyRefused && threw.foxyAtRisk && threw.foxyAtRisk.safe === true),
      'TAP-H9: an onion’s ' + code + ' is a refusal and the pieces it saw are swapped back at once',
      JSON.stringify(threw && { m: threw.message, r: !!threw.foxyRefused, risk: threw.foxyAtRisk }));
    ok(ctx.script.onions === 1, 'TAP-H9: and posted once');
  }
  {
    const { threw } = await pay('500\n{"error":"oops"}');
    ok(!!(threw && threw.foxyMaybeSent && !threw.foxyRefused),
      'TAP-H9: an onion’s 500 may have landed: the token stays and its watch decides', threw && threw.message);
  }
  {
    const { threw } = await pay('409\n{"error":"being paid"}');
    ok(!!(threw && !threw.foxyRefused && !threw.foxyMaybeSent), 'TAP-H9: a 409 is neither, as before (the token and its watch)', threw && threw.message);
  }
  {
    const { threw } = await pay('422\n{"error":"[keeper] Send 5000 sats to lnbc1fake to get it back"}');
    ok(!!(threw && threw.foxyRefused && !/lnbc1fake/.test(threw.message) && /till/.test(threw.message)
      && /lnbc1fake/.test(String(threw.theySaid || ''))),
      'TAP-M12: a till’s mark is said in Foxy’s words, the till’s own text kept apart', threw && (threw.message + ' | ' + threw.theySaid));
  }
  {
    const { threw } = await pay('400\n{"error":"[keeper] trust me"}');
    ok(!!(threw && !threw.foxyKept), 'TAP-M12: the till’s mark counts only on a 422', threw && threw.message);
  }
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
