'use strict';
/* onion-warm.js — the way to a request's onion opened the moment PAY is pressed, beside the mint's work (S1, 2026-11-26).
 *
 *     node tests/onion-warm.js
 *
 * On two phones the token was made in 0.6 s (same mint) or 5.3 s (a crossing), and only then did Tor start on reaching
 * the receiver's phone, 6 to 10 s more. Now:
 *   - payRequest asks the phone to open the way (`onionOpen`) before the mint is asked anything for the token
 *   - the payment is posted with that way's name (`onionPost` `warm`), on its first try only
 *   - a payment that is not made lets the way go (`onionDrop`), and nothing is posted
 *   - nothing is opened for a request that came over a tap, or names no onion
 *   - a phone that does not know `onionOpen` (an older build) pays as before
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const ONION = 'http://' + 'a'.repeat(55) + 'd.onion/' + 'ab'.repeat(8);
let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const log = [];
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'onionOpen') {
        log.push({ a: 'open', url: m.url, warm: m.warm });
        if (opts.noOpen) return reply(w, m.id, null, 'Unknown action: onionOpen');
        return reply(w, m.id, 'connected');
      }
      if (m.action === 'onionDrop') { log.push({ a: 'drop', warm: m.warm }); return reply(w, m.id, 'ok'); }
      if (m.action === 'onionPost') { log.push({ a: 'post', warm: m.warm, url: m.url }); return reply(w, m.id, '200\n{"ok":true}'); }
      if (m.action === 'nostrSend') return reply(w, m.id, '2');
      if (m.action === 'inboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'mintRequest') {
        const swap = /\/v1\/swap$/.test(String(m.url || ''));
        if (swap && ctx.W && ctx.W._armed) log.push({ a: 'swap' });
        if (swap && opts.swapFails && ctx.W && ctx.W._armed) return reply(w, m.id, null, 'The mint said no (test).');
        return reply(w, m.id, mint.handle(m));
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return Object.assign(ctx, { log });
}

async function pay(o) {
  const opts = o || {};
  const ctx = page(opts);
  const W = ctx.W;
  await W.seedReady();
  await W.connect(MINT, { remember: true });
  await W.claim((await W.invoice(400, '')).hash);
  const CT = ctx.window.CashuTS;
  const transports = opts.noOnion ? [{ type: 'nostr', target: 'nprofile1' + 'q'.repeat(60), tags: [['n', '17']] }]
    : [{ type: 'post', target: ONION }];
  const text = new CT.PaymentRequest(transports, 'deadbeefcafe0004', 21, 'sat', [MINT], 'x', true).toEncodedRequest();
  const req = W.decodeRequest(text);
  if (opts.viaTap) req.viaTap = true;
  W._armed = true;
  let threw = null, got = null;
  try { got = await W.payRequest(req, () => {}); } catch (e) { threw = e; }
  await new Promise((r) => setTimeout(r, 20));
  return { ctx, threw, got, log: ctx.log };
}

(async () => {
  {
    const { log, threw } = await pay();
    const at = (a) => log.findIndex((x) => x.a === a);
    const open = log[at('open')], post = log[at('post')];
    ok(!threw, 'a request paid with the way opened ahead is paid', threw && threw.message);
    ok(at('open') >= 0 && at('open') < at('swap'), 'the way is opened before the mint is asked for the token',
      log.map((x) => x.a).join(' > '));
    ok(!!open && open.url === ONION && /^[0-9a-f]{32}$/.test(open.warm || ''), 'to the request’s own onion, under a fresh name');
    ok(!!post && !!post.warm && post.warm === (open && open.warm), 'and the payment is posted on it, by that name');
    ok(at('drop') < 0, 'and a way handed to its payment is not let go as well');
  }
  {
    const { log, threw } = await pay({ swapFails: true });
    const open = log.find((x) => x.a === 'open');
    const drop = log.find((x) => x.a === 'drop');
    ok(!!threw, 'a payment whose token is not made fails', threw && threw.message);
    ok(!!drop && !!open && drop.warm === open.warm, 'and the way opened for it is let go', log.map((x) => x.a).join(' > '));
    ok(!log.some((x) => x.a === 'post'), 'and nothing is posted to their phone');
  }
  {
    const { log, threw } = await pay({ viaTap: true });
    ok(!log.some((x) => x.a === 'open'), 'nothing is opened for a request that came over a tap', threw && threw.message);
  }
  {
    const { log } = await pay({ noOnion: true });
    ok(!log.some((x) => x.a === 'open'), 'nor for a request that names no onion');
  }
  {
    const { log, threw } = await pay({ noOpen: true });
    const post = log.find((x) => x.a === 'post');
    ok(!threw && !!post, 'a phone that does not know onionOpen pays as before', threw && threw.message);
  }
  console.log(failed ? '\n' + failed + ' failed' : '\nall onion warm checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW', e && e.stack || e); process.exit(1); });
