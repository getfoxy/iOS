'use strict';
/* lowsa-cashu-id.js — Ecash IDs after a restore, and taking in (red team 2026-11-22, build 3).
 *
 *     node tests/lowsa-cashu-id.js
 *
 *   EID-S1  a restore from the words lets go of what the seed before heard (`foxy.cid.heard`, `foxy.cid.any`), and of
 *           nothing about money
 *   M9.2    after a restore, an ID the words showed on the lost phone (ID 7, no row here) is read as this phone's own,
 *           and another seed's is not
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

function page(words) {
  const phone = nativePhone({ words });
  let mint = null;
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      if (m.action === 'nostrSend') return reply(w, m.id, '3');
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdRetryMs = 40;
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.phone = phone;
  return ctx;
}

(async () => {
  // the lost phone, on PHONE_WORDS, showed ID 7
  const L = page(PHONE_WORDS);
  await L.W.seedReady();
  const seven = await L.W.cashuIdMine(7);
  const O = page(OTHER_WORDS);
  await O.W.seedReady();
  const stranger = await O.W.cashuIdMine(3);

  // a phone on OTHER_WORDS that heard things, restored to PHONE_WORDS
  const R = page(OTHER_WORDS);
  noBooks(R, 'an entry written straight into the history, to see that it stays');
  await R.W.seedReady();
  R.storage.setItem('foxy.cid.heard', JSON.stringify(20400));
  R.storage.setItem('foxy.cid.any', JSON.stringify([{ id: 'abc', at: Date.now(), day: 20400 }]));
  R.storage.setItem('foxy.cashu.log', JSON.stringify([{ dir: 'in', sats: 5, settled: true, hash: 'keep-me', at: 1 }]));
  R.phone.hooks.enter = () => PHONE_WORDS;
  const candidate = await R.W.enterSeedNative();
  await R.W.adoptScan([], { candidate });
  await until(() => !!R.storage.getItem('foxy.cid.ids'), 3000);
  ok(R.storage.getItem('foxy.cid.heard') === null && R.storage.getItem('foxy.cid.any') === null,
    'EID-S1: a restore lets go of the day the seed before last heard and the ANY WALLET codes it showed',
    String(R.storage.getItem('foxy.cid.heard')) + ' / ' + String(R.storage.getItem('foxy.cid.any')));
  ok(/keep-me/.test(String(R.storage.getItem('foxy.cashu.log'))), 'EID-S1: and nothing about money');

  const t0 = Date.now();
  const mine = await R.W.cashuIdCheck(seven.text);
  const walk = Date.now() - t0;
  ok(mine && mine.own === true, 'M9.2: after a restore, an ID the words showed on the lost phone is this phone’s own', JSON.stringify(mine && mine.own) + ', ' + walk + ' ms');
  const st = JSON.parse(R.storage.getItem('foxy.cid.ids') || '{}');
  ok(st.rows && st.rows[7] && st.rows[7].i === seven.id, 'M9.2: and the match is noted on its row, so it is asked once');
  /* The walk of a thousand derives each ID in the harness's own arithmetic, minutes in node (a phone derives them
   * natively): the miss is checked on a restore that has shown forty. */
  R.storage.setItem('foxy.cid.ids', JSON.stringify(Object.assign({}, st, { next: 40 })));
  const t1 = Date.now();
  const theirs = await R.W.cashuIdCheck(stranger.text);
  ok(theirs && theirs.own === false, 'M9.2: another seed’s ID is not', (Date.now() - t1) + ' ms for the walk of forty');
  let refused = null;
  await R.W.cashuIdAdd(seven.text, 'me').catch((e) => { refused = e; });
  ok(!!refused && /your own/.test(refused.message), 'M9.2: and it cannot be added as a contact', refused && refused.message);
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
