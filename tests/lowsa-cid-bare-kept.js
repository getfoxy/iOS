'use strict';
/* lowsa-cid-bare-kept.js — a payment straight to the Ecash ID key is never lost before its receiver answers (red team
 * 2026-11-22 review, build 3).
 *
 *     node tests/lowsa-cid-bare-kept.js
 *
 *   A1  at a mint this phone uses but has no keys of yet: the keys are fetched and the receiver is asked
 *   A2  the same with that mint not answering: kept, and asked about at the next listen once it answers
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const M2 = 'https://m2.test';
const M3 = 'https://m3.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 600000).unref();

const mints = {};
let m3Down = false;
function page(words, storage) {
  const phone = nativePhone({ words });
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        if (url.indexOf('m3.test') >= 0 && m3Down) return setTimeout(() => w.FoxyWallet._scanResult(m.id, null, 'did not answer'), 5);
        const at = url.indexOf('m2.test') >= 0 ? mints.m2 : url.indexOf('m3.test') >= 0 ? mints.m3 : mints.main;
        return reply(w, m.id, at.handle(m));
      }
      if (m.action === 'nostrSend') return reply(w, m.id, '3');
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mints.main) mints.main = fakeMint(w, { p2pk: true });
      if (!mints.m2) mints.m2 = fakeMint(w, { p2pk: true, fill: 9 });
      if (!mints.m3) mints.m3 = fakeMint(w, { p2pk: true, fill: 11 });
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdAheadMs = 3600000;
  return ctx;
}
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x)
  : (x && typeof x === 'object' && typeof x.toNumber === 'function' && !Array.isArray(x) ? x.toNumber() : x))));
const payload = (mint, proofs) => JSON.stringify({ id: '', memo: 'x', mint, unit: 'sat', proofs });
// the app's hooks are called once the store has saved (98z-store-doors.js)
const settle = () => new Promise((r) => setTimeout(r, 100));
const inbox = (P) => { try { return JSON.parse(P.storage.getItem('foxy.cid.inbox') || '[]'); } catch (e) { return []; } };

(async () => {
  const A = page(PHONE_WORDS);
  const B = page(OTHER_WORDS);
  const B2 = page(OTHER_WORDS);
  const B3 = page(OTHER_WORDS);
  await A.W.connect(MINT, { remember: true });
  await B.W.connect(MINT, { remember: true });
  await B2.W.connect(M2, { remember: true });
  await B3.W.connect(M3, { remember: true });
  await B.W.claim((await B.W.invoice(5000, '')).hash);
  await B2.W.claim((await B2.W.invoice(500, '')).hash);
  await B3.W.claim((await B3.W.invoice(500, '')).hash);
  // A uses m2 and m3 as well, and has never fetched their keys
  A.storage.setItem('foxy.cashu.mints', JSON.stringify([MINT, M2, M3]));
  const mine = await A.W.cashuIdMine();
  // MY ECASH ID shown once: the phone listens
  A.storage.setItem('foxy.cid.shown', String(Date.now()));
  let cards = [];
  A.W._onCashuIdUnblinded = (v) => cards.push(v);
  const bareFrom = async (P, mint, amount) => payload(mint, plain(P.W.tokenInfo((await P.W.sendToken(amount, { unit: 'sat', lockTo: mine.id })).token).proofs));

  // A1 keys fetched, then asked
  {
    const got = await A.W._cashuIdArrived(await bareFrom(B2, M2, 9));
    await settle();
    ok(got === 'unblinded' && cards.length === 1 && cards[0].host === 'm2.test',
      'A1: a payment to the ID key at a mint whose keys this phone lacks: its keys are fetched and the receiver is asked', got + ', cards ' + cards.length);
  }
  // A2 that mint not answering: kept, asked about once it answers
  {
    const body = await bareFrom(B3, M3, 8);
    m3Down = true;
    const before = cards.length;
    const got = await A.W._cashuIdArrived(body);
    await settle();
    const row = inbox(A).filter((r) => r.mint === M3)[0];
    ok(got === 'kept' && !!row && cards.length === before,
      'A2: with that mint not answering it is kept in the inbox, not refused', got + ', row ' + !!row);
    m3Down = false;
    const realNow = A.window.Date.now;
    A.window.Date.now = () => realNow.call(A.window.Date) + 2 * 3600000;
    try { await A.W.cashuIdListen(); } finally { A.window.Date.now = realNow; }
    await settle();
    ok(cards.length === before + 1 && cards[cards.length - 1].host === 'm3.test',
      'A2: and its receiver is asked at the next listen once the mint answers', 'cards ' + (cards.length - before));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
process.on('unhandledRejection', (e) => console.log('unhandled: ' + ((e && e.stack) || e)));
