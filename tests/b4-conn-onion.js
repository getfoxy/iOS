'use strict';
/* b4-conn-onion.js — a payment posted to an onion: what its failures mean, and how long the page waits (build 4,
 * connections that drop, neon audit REL-CONN-29).
 *
 *     node tests/b4-conn-onion.js
 *
 *   - a payment that went and was not answered ("has the payment and did not say") may have reached them: the token stays,
 *     its watch decides, and the same proofs never go to the request's Nostr inbox as well
 *   - an address Tor says will never be reached ("cannot be reached") is not asked again, and goes to Nostr at once
 *   - the bridge waits for reaching their phone, the answer's 105 s and its slack: 135 s at least
 */
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const ONION = 'http://' + 'a'.repeat(55) + 'd.onion/' + 'ab'.repeat(8);
const NPROFILE = 'nprofile1' + 'q'.repeat(60);
let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

function page(onionError) {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const script = { onions: [], nostr: 0 };
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'onionPost') { script.onions.push(Date.now()); return reply(w, m.id, null, onionError); }
      if (m.action === 'nostrSend') { script.nostr += 1; return reply(w, m.id, '2'); }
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

async function pay(onionError) {
  const ctx = page(onionError);
  const W = ctx.W;
  await W.seedReady();
  await W.connect(MINT, { remember: true });
  await W.claim((await W.invoice(400, '')).hash);
  const CT = ctx.window.CashuTS;
  const text = new CT.PaymentRequest([{ type: 'post', target: ONION }, { type: 'nostr', target: NPROFILE, tags: [['n', '17']] }],
    'deadbeefcafe0003', 21, 'sat', [MINT], 'x', true).toEncodedRequest();
  let threw = null, got = null;
  try { got = await W.payRequest(W.decodeRequest(text), () => {}); } catch (e) { threw = e; }
  return { ctx, threw, got };
}

(async () => {
  {
    const { threw, ctx } = await pay('Their phone has the payment and did not say whether it took it.');
    ok(!!(threw && threw.foxyMaybeSent && !threw.foxyRefused),
      'a payment that went with no answer may have reached them: the token stays and its watch decides', threw && threw.message);
    ok(ctx.script.onions.length === 1, 'and it is not posted again', String(ctx.script.onions.length));
    ok(ctx.script.nostr === 0, 'and the same proofs do not go to their Nostr inbox as well', String(ctx.script.nostr));
  }
  {
    const { threw, got, ctx } = await pay('Their phone\'s address cannot be reached over Tor.');
    ok(ctx.script.onions.length === 1, 'an address Tor says will never be reached is not asked again', String(ctx.script.onions.length));
    ok(ctx.script.nostr === 1 && !threw && !!got, 'and the payment goes to their Nostr inbox at once', threw && threw.message);
  }
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '07-request-delivery.js'), 'utf8');
    const least = Number((/var ONION_BRIDGE_LEAST_MS = (\d+);/.exec(src) || [])[1]);
    const answer = Number((/var ONION_ANSWER_MS = (\d+);/.exec(src) || [])[1]);
    ok(least >= 135000, 'the bridge waits 135 s at least for an onion post', String(least));
    ok(answer >= 105000, 'and the answer has 105 s once the payment went, more than the receiver gives itself (100 s)', String(answer));
    // (the ask is built first, the way opened at PAY added to it on the first try: onion-warm.js)
    ok(/var ask = \{ url: target, body: body, timeout: left \};/.test(src)
      && /bridgeAsk\('onionPost', ask,\s*Math\.max\(ONION_BRIDGE_LEAST_MS, left \+ ONION_ANSWER_MS \+ ONION_SLACK_MS\)\)/.test(src),
      'and that is the wait the post is asked with');
  }
  console.log(failed ? '\n' + failed + ' failed' : '\nall b4 onion checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW', e && e.stack || e); process.exit(1); });
