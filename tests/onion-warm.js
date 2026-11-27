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
      if (m.action === 'onionPost') {
        log.push({ a: 'post', warm: m.warm, url: m.url });
        const posts = log.filter((x) => x.a === 'post').length;
        // `postFails`: what the phone says of the first `postFailsTimes` posts (all of them where not given)
        if (opts.postFails && posts <= (opts.postFailsTimes || 99)) return reply(w, m.id, null, opts.postFails);
        return reply(w, m.id, '200\n{"ok":true}');
      }
      if (m.action === 'nostrSend') { log.push({ a: 'nostr' }); return reply(w, m.id, '2'); }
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
  const NOSTR = { type: 'nostr', target: 'nprofile1' + 'q'.repeat(60), tags: [['n', '17']] };
  const transports = opts.noOnion ? [NOSTR] : opts.withNostr ? [{ type: 'post', target: ONION }, NOSTR] : [{ type: 'post', target: ONION }];
  const text = new CT.PaymentRequest(transports, 'deadbeefcafe0004', opts.amount || 21, 'sat', [MINT], 'x', true).toEncodedRequest();
  const req = W.decodeRequest(text);
  if (opts.viaTap) req.viaTap = true;
  await new Promise((r) => setTimeout(r, 20));
  // read, shown and not yet paid: nothing is opened (`beforePay`)
  const beforePay = ctx.log.filter((x) => x.a === 'open').length;
  W._armed = true;
  let threw = null, got = null;
  try { got = await W.payRequest(req, () => {}); } catch (e) { threw = e; }
  await new Promise((r) => setTimeout(r, 20));
  // a second PAY of the same request, after the first (`again`)
  let threw2 = null;
  if (opts.again) {
    opts.swapFails = false;
    try { await W.payRequest(req, () => {}); } catch (e) { threw2 = e; }
    await new Promise((r) => setTimeout(r, 20));
  }
  return { ctx, threw, threw2, got, log: ctx.log, beforePay };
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
    const { log, beforePay } = await pay();
    ok(beforePay === 0 && log.filter((x) => x.a === 'open').length === 1, 'a request read and not yet paid opens nothing; PAY opens it once',
      log.map((x) => x.a).join(' > '));
  }
  {
    const { log, threw, got } = await pay({ withNostr: true, postFails: 'Their phone cannot be reached.' });
    const open = log.find((x) => x.a === 'open');
    const posts = log.filter((x) => x.a === 'post');
    ok(!threw && !!got, 'their onion cannot be reached: the payment still goes', threw && threw.message);
    ok(posts.length === 1 && !!open && posts[0].warm === open.warm, 'its one post went on the way opened ahead', JSON.stringify(posts));
    ok(log.some((x) => x.a === 'nostr') && log.findIndex((x) => x.a === 'nostr') > log.findIndex((x) => x.a === 'post'),
      'and then to their Nostr inbox, as before', log.map((x) => x.a).join(' > '));
    ok(!!got && got.confirmed === false, 'a relay taking it is still no promise');
  }
  {
    const { log, threw } = await pay({ postFails: 'Their phone could not be reached.', postFailsTimes: 1 });
    const posts = log.filter((x) => x.a === 'post');
    ok(!threw && posts.length === 2, 'not reached on the first try: asked again, as before', threw && threw.message);
    ok(posts.length === 2 && !!posts[0].warm && !posts[1].warm, 'the way opened ahead goes with the first try only', JSON.stringify(posts));
  }
  {
    const { log, threw, threw2 } = await pay({ swapFails: true, again: true });
    const opens = log.filter((x) => x.a === 'open');
    const drops = log.filter((x) => x.a === 'drop');
    const posts = log.filter((x) => x.a === 'post');
    ok(!!threw && !threw2, 'a PAY that failed at the mint, and a second PAY that goes', (threw2 && threw2.message) || '');
    ok(opens.length === 2 && opens[0].warm !== opens[1].warm, 'the second PAY opens a way of its own', JSON.stringify(opens));
    ok(drops.length === 1 && drops[0].warm === opens[0].warm, 'the first one was let go, and only it', JSON.stringify(drops));
    ok(posts.length === 1 && posts[0].warm === (opens[1] && opens[1].warm), 'and the payment goes on the second', JSON.stringify(posts));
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
    const { log, threw } = await pay({ amount: 100000 });
    ok(!!threw && !log.some((x) => x.a === 'open' || x.a === 'post'), 'a payment refused before the mint is asked (not enough) opens nothing',
      log.map((x) => x.a).join(' > ') || (threw && threw.message));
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
  {
    /* N1: an inbox opens as fast as on e2866ee8. TorService.swift is not compiled off the phone, so this reads it: in
     * addOnion nothing is asked or waited on before ADD_ONION, the onion events are asked after its answer, and what
     * they bring never reaches circuitEvent (a first launch's link has no set-up for it to move). */
    const fs = require('fs');
    const path = require('path');
    const tor = fs.readFileSync(path.join(__dirname, '..', 'Foxy', 'Tor', 'TorService.swift'), 'utf8');
    const body = (sig) => { const i = tor.indexOf(sig); if (i < 0) return ''; const j = tor.indexOf('\n    }\n', i); return tor.slice(i, j); };
    const add = body('static func addOnion(localPort: UInt16');
    const askAt = add.indexOf('control(ctrl, "ADD_ONION"');
    const before = add.slice(0, askAt);
    ok(askAt > 0 && !/watchCircuits|watchOnions|SETEVENTS|return\s*\n\s*\}/.test(before.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '').replace(/else \{ done\(nil\); return \}/, '')),
      'an inbox’s ADD_ONION is sent at once, with nothing asked or waited on before it (N1)');
    ok(/done\(made\)[\s\S]*watchOnions\(ctrl\)/.test(add.slice(askAt)), 'the onion events are asked after the address is answered, waited on by nothing');
    const watch = body('private static func watchOnions(_ ctrl: TorController)');
    ok(!!watch && !/circuitEvent|noteLife|openLinks|askOnce/.test(watch) && /eventsAsked !== ctrl/.test(watch),
      'and what they bring goes to the onion lines only, never to circuitEvent, and stops once a set-up asks its own');
  }
  console.log(failed ? '\n' + failed + ' failed' : '\nall onion warm checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW', e && e.stack || e); process.exit(1); });
