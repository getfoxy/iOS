'use strict';
/* lowsa-cashu-id-bare.js — what an Ecash ID takes in is checked before anybody is asked or anything is signed (red team
 * 2026-11-22, EID-S5).
 *
 *     node tests/lowsa-cashu-id-bare.js
 *
 *   1  a delivery paid to the ID key itself whose signature from the mint does not check out raises no card
 *   2  no more than twenty such deliveries wait for the receiver's answer at once
 *   3  a blinded delivery whose lock is not this ID's alone (its time lock passed) is refused with nothing signed
 *   4  EID-P4: the copies to the recovery key carry filler, as a payment's envelope does
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 600000).unref();

const mints = {};
let relay = [];
function page(words) {
  const phone = nativePhone({ words });
  const said = { sign: 0, bare: 0 };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mints.main.handle(m));
      if (m.action === 'nostrSend') { relay.push({ target: m.target, body: m.body }); return reply(w, m.id, '3'); }
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'cashuIdSign') said.sign += 1;
      if (m.action === 'cashuIdSignUnblinded') said.bare += 1;
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!mints.main) mints.main = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.said = said;
  return ctx;
}
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x)
  : (x && typeof x === 'object' && typeof x.toNumber === 'function' && !Array.isArray(x) ? x.toNumber() : x))));
const payload = (mint, proofs) => JSON.stringify({ id: '', memo: 'x', mint, unit: 'sat', proofs });

(async () => {
  const A = page(PHONE_WORDS);
  const B = page(OTHER_WORDS);
  await A.W.connect(MINT, { remember: true });
  await B.W.connect(MINT, { remember: true });
  await B.W.claim((await B.W.invoice(5000, '')).hash);
  const mine = await A.W.cashuIdMine();
  const cards = [];
  A.W._onCashuIdUnblinded = (v) => cards.push(v);

  // 1 a forged signature: the mint's DLEQ on it does not check out
  {
    const bare = await B.W.sendToken(15, { unit: 'sat', lockTo: mine.id });
    const ps = plain(B.W.tokenInfo(bare.token).proofs);
    ps[0].dleq = Object.assign({}, ps[0].dleq, { s: (ps[0].dleq.s[0] === 'a' ? 'b' : 'a') + ps[0].dleq.s.slice(1) });
    const got = await A.W._cashuIdArrived(payload(MINT, ps));
    ok(got === 'refused' && cards.length === 0, '1: a delivery to the ID key whose mint signature does not check out raises no card', got + ', cards ' + cards.length);
  }
  // 2 twenty-one deliveries to the ID key: twenty asked about
  {
    for (let i = 0; i < 21; i++) {
      const t = await B.W.sendToken(2 + i, { unit: 'sat', lockTo: mine.id });
      await A.W._cashuIdArrived(payload(MINT, plain(B.W.tokenInfo(t.token).proofs)));
    }
    ok(cards.length === 20, '2: no more than twenty wait for the receiver’s answer at once', 'cards ' + cards.length);
  }
  // 3 a blinded payment whose time lock has passed: refused, nothing signed
  {
    await B.W.cashuIdAdd(mine.text, 'Alice');
    const realNow = B.window.Date.now;
    B.window.Date.now = () => realNow.call(B.window.Date) - 400 * 86400000;
    relay = [];
    try { await B.W.cashuIdPay(mine.text, 10); } finally { B.window.Date.now = realNow; }
    const signs = A.said.sign;
    const got = relay[0] ? await A.W._cashuIdArrived(relay[0].body) : 'nothing sent';
    ok(got === 'refused' && A.said.sign === signs, '3: a blinded delivery not locked to the ID alone is refused with nothing signed',
      got + ', signs ' + (A.said.sign - signs));
  }
  // 4 the copies to the recovery key: filler on each (EID-P4)
  {
    await B.W.cashuIdMine();
    B.storage.setItem('foxy.cid.shown', String(Date.now()));
    relay = [];
    await B.W.cashuIdPay(mine.text, 7);
    const st = JSON.parse(B.storage.getItem('foxy.cid.ids') || '{}');
    st.copyAt = Date.now() - 1;
    B.storage.setItem('foxy.cid.ids', JSON.stringify(st));
    relay = [];
    await B.W.cashuIdCopies();
    const bodies = relay.map((x) => { try { return JSON.parse(x.body); } catch (e) { return {}; } })
      .filter((j) => j.type === 'foxy-cashu-id-copy' || j.type === 'foxy-cashu-ids');
    ok(bodies.length >= 1 && bodies.some((j) => typeof j.pad === 'string' && j.pad.length > 0),
      '4: the copies to the recovery key carry filler', JSON.stringify(bodies.map((j) => [j.type, (j.pad || '').length])));
  }
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
