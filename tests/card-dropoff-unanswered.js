'use strict';
/* card-dropoff-unanswered.js — an honest drop-off filed while the mint did not answer is never stranded.
 *
 *     node tests/card-dropoff-unanswered.js
 *
 * A person drops off 100 sats five times on one day through their Drop Off ID: two of a date go on the card, the rest are filed 'kept'
 * and come back to the owner after their date (08k-card-dropoff.js `doFile`). The sweep: for each k of 1 to 5, the mint does not answer
 * the UNSPENT question at the owner's look that files the k-th, and answers at every other. Held each time:
 *   - every one of the five is filed, the k-th unchecked;
 *   - the unchecked one is asked about again later, with a pause that grows (not at the very next look, but after it), and a bounded
 *     number of times;
 *   - all five are copied to the recovery key, the unchecked one too;
 *   - a day after their date all 500 come back: by the connect's take-back (k even) or by RESTORE LOST CARD (k odd);
 *   - and, for the k-th left unchecked to the end (the mint never answers about it again before its date), the take-back still brings it.
 */
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS } = require('./flashcard-kit');
const { nativePhone, PHONE_WORDS } = require('./harness');
cardDeliveryOn();

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const relay = [];
const bech32Bytes = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const withRelays = (words) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') { relay.push({ to: bech32Bytes(m.target).slice(2, 34).toString('hex'), body: m.body }); return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') {
      const wanted = {};
      (m.asks || []).forEach((a) => (a.secrets || []).forEach((s) => { wanted[w.CashuTS.pointFromHex(G).multiply(BigInt('0x' + s)).toHex(true).slice(2).toLowerCase()] = true; }));
      relay.filter((e) => wanted[e.to]).forEach((e) => w.FoxyWallet._cardMail(e.body));
      return Promise.resolve(['1', null]);
    }
    return answer(w, m);
  };
  return phone;
};
// the wallet's clock moved on by `secs` (and back by the function it answers)
const shift = (ctx, secs) => { const real = ctx.window.Date.now.bind(ctx.window.Date); ctx.window.Date.now = () => real() + secs * 1000; return () => { ctx.window.Date.now = real; }; };
const asked = (ctx) => ctx.trace.filter((t) => t === 'mint /v1/checkstate').length;
const NO_ANSWER = (m) => (/\/v1\/checkstate$/.test(new URL(m.url).pathname) ? '500\nnot now' : null);

(async () => {
  const tip = now() - 600;
  const keepHeader = (ctx, time) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(time, CHEAP), at: Date.now(), height: 800000 + (time % 1000) }));
  for (let k = 1; k <= 5; k++) {
    relay.length = 0;
    const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 3000);
    const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 2000);
    [H, S].forEach((c) => { keepHeader(c, tip); c.window.__foxyTestHooks = true; c.W._cardProofMs = 0; });
    const card = newCard(H, undefined, { floorBits: CHEAP });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
    const shared = await H.W.dropOffShare(card.key, 'Grandma', 'MAYA');
    const tag = S.W.dropIdKeep(shared.code, 'Maya').tag;
    for (let i = 1; i <= 5; i++) {
      await S.W.dropIdSend(tag, 100);
      await S.W.dropSentPost();
      if (i === k) H.fate = NO_ANSWER;
      await H.W.cardDropOwnerLook();
      H.fate = null;
    }
    const rows = () => H.W.cardDropRows().filter((r) => r.incoming);
    const filed = rows();
    const kth = filed.filter((r) => r.checked !== true);
    ok(filed.length === 5 && kth.length <= 1, k + '  all five filed; the ' + k + '-th unchecked, or checked since', JSON.stringify(filed.map((r) => r.state + '/' + r.checked)));

    if (k === 3) {
      // asked again later, not at once: the next look leaves it, a look a while later asks
      const a0 = asked(H);
      await H.W.cardDropOwnerLook();
      const still = rows().filter((r) => r.checked !== true).length;
      const back1 = shift(H, 20 * 60);
      await H.W.cardDropOwnerLook();
      back1();
      const after = rows().filter((r) => r.checked !== true).length;
      ok(still === 1 && after === 0 && asked(H) - a0 === 1, k + '  the unchecked one is asked about again after a pause, not at once', JSON.stringify({ still, after, asked: asked(H) - a0 }));
    }
    if (k === 5) {
      // the mint never answers about it again: asked a bounded number of times, the pause growing, then left for the take-back
      H.fate = NO_ANSWER;
      const a0 = asked(H);
      let t = 0;
      for (let i = 0; i < 40; i++) { t += 6 * 3600; const b = shift(H, t); await H.W.cardDropOwnerLook(); b(); }
      H.fate = null;
      const n = asked(H) - a0;
      ok(n >= 3 && n <= 12, k + '  never answered: asked again a bounded number of times over ten days (' + n + ')', String(n));
    }

    // the copies to the recovery key, a while on
    const b2 = shift(H, 3600);
    await H.W.cardDropPost();
    b2();
    const copied = rows().filter((r) => r.copiedAt > 0).length;
    ok(copied === 5, k + '  all five are copied to the recovery key, the unchecked one too', String(copied));

    // a day after the date: everything comes back
    const D = filed[0].D;
    const later = D - now() + 3 * DAY;
    const b3 = shift(H, later);
    keepHeader(H, now() + later);
    const bal0 = await H.W.balanceSats();
    let got = 0;
    if (k % 2) {
      let r = null;
      try { r = await H.W.cardTakeBack(card.key); } catch (e) { r = { error: e.card || e.message }; }
      got = (r && r.amount) || 0;
    } else {
      got = (await H.W.cardDropTakeBack()).sat;
    }
    const more = (await H.W.cardDropTakeBack()).sat;
    b3();
    const bal = await H.W.balanceSats();
    ok(got === 500 && more === 0 && bal - bal0 === 500, k + '  a day after its date all 500 come back, by ' + (k % 2 ? 'RESTORE LOST CARD' : 'the take-back'),
       JSON.stringify({ got, more, balance: bal - bal0, rows: rows().map((r) => r.state + '/' + r.checked) }));
  }
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall card-dropoff-unanswered checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
