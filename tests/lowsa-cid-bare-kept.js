'use strict';
/* lowsa-cid-bare-kept.js — a payment straight to the Ecash ID key is never lost before its receiver answers (red team
 * 2026-11-22 review, build 3).
 *
 *     node tests/lowsa-cid-bare-kept.js
 *
 *   A1  at a mint this phone uses but has no keys of yet: the keys are fetched and the receiver is asked
 *   A2  the same with that mint not answering: kept, and asked about at the next listen once it answers
 *   B1  ten are kept at most (L3); more are still asked about now, up to twenty at once, but not kept
 *   B2  a page closed before the answer: the next page asks again
 *   B3  a card shut with neither button: asked again at the next listen, not left
 *   B4  LEAVE IT and TAKE IT ANYWAY take it out of the inbox
 *   B5  the card shut with neither button tells the wallet so (26o-cashu-id.js `cidBareCard`)
 *   C1  at the phone's own mint, in a keyset newer than its copy: the keysets are read again and the receiver is asked (L2)
 *   C2  the same with the mint not answering: kept, and asked about at the next listen once it answers (L2)
 *   C3  a keyset the mint does not list, after a fresh read: refused (L2)
 *   E1  a listen before the page set its hook asks nobody and keeps nothing as asked: the next listen asks (REL-CONN-32)
 *   D1  fifty and more paid to the ID key itself never leave a blinded delivery no room to be kept (L3)
 */
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const M2 = 'https://m2.test';
const M3 = 'https://m3.test';
const M4 = 'https://m4.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 600000).unref();

const mints = {};
let m3Down = false;
let m4Down = false;
let relay = [];
function page(words, storage) {
  const phone = nativePhone({ words });
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        if (url.indexOf('m3.test') >= 0 && m3Down) return setTimeout(() => w.FoxyWallet._scanResult(m.id, null, 'did not answer'), 5);
        if (url.indexOf('m4.test') >= 0 && m4Down) return setTimeout(() => w.FoxyWallet._scanResult(m.id, null, 'did not answer'), 5);
        const at = url.indexOf('m2.test') >= 0 ? mints.m2 : url.indexOf('m3.test') >= 0 ? mints.m3 : url.indexOf('m4.test') >= 0 ? mints.m4 : mints.main;
        return reply(w, m.id, at.handle(m));
      }
      if (m.action === 'nostrSend') { relay.push({ target: m.target, body: m.body }); return reply(w, m.id, '3'); }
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
      if (!mints.m4) mints.m4 = fakeMint(w, { p2pk: true, fill: 13 });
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
const all = (P) => { const o = {}; for (let i = 0; i < P.storage.length; i++) { const k = P.storage.key(i); o[k] = P.storage.getItem(k); } return o; };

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

  // B: twenty-one waiting at MINT (two are waiting already from A1 and A2)
  cards = [];
  const keys = [];
  for (let i = 0; i < 18; i++) {
    await A.W._cashuIdArrived(await bareFrom(B, MINT, 2 + i));
    await settle();
  }
  keys.push(...cards.map((c) => c.key));
  const lastBody = await bareFrom(B, MINT, 40);
  const lastGot = await A.W._cashuIdArrived(lastBody);
    await settle();
  ok(cards.length === 18 && lastGot === 'unblinded' && inbox(A).length === 10 && inbox(A).every((r) => r.bare === true),
    'B1: ten paid to the ID key itself are kept at most; more are asked about now, up to twenty at once, but not kept (L3)', 'cards ' + cards.length + ', inbox ' + inbox(A).length);
  // B4 LEAVE IT takes it out of the inbox; the next listen asks about the one kept
  {
    const left = await A.W.cashuIdUnblinded(keys[0], false);
    ok(left.state === 'left' && !inbox(A).some((r) => r.key === keys[0]), 'B4: LEAVE IT takes it out of the inbox', left.state);
    const before = cards.length;
    await A.W.cashuIdListen();
    await settle();
    ok(cards.length === before, 'B1: the one past the twenty was not kept, so the next listen asks about nothing new', 'new cards ' + (cards.length - before));
  }
  // B3 shut with neither button: asked again, not left
  {
    const k = keys[1];
    const r = await A.W.cashuIdUnblinded(k, null);
    const stillKept = inbox(A).some((x) => x.key === k);
    const before = cards.length;
    await A.W.cashuIdListen();
    await settle();
    ok(stillKept && cards.slice(before).some((c) => c.key === k),
      'B3: a card shut with neither button is asked about again at the next listen', (r && r.state) + ', kept ' + stillKept);
  }
  // B4 TAKE IT ANYWAY takes it out of the inbox
  {
    const k = keys[2];
    const r = await A.W.cashuIdUnblinded(k, true);
    ok(r.state === 'taken' && !inbox(A).some((x) => x.key === k), 'B4: TAKE IT ANYWAY takes it out of the inbox', r.state + ' ' + (r.why || ''));
  }
  // B2 a page closed before the answer: the next asks again
  {
    const waiting = inbox(A).length;
    const A2 = page(PHONE_WORDS, all(A));
    await A2.W.connect(MINT, { remember: true });
    const again = [];
    A2.W._onCashuIdUnblinded = (v) => again.push(v);
    await A2.W.cashuIdListen();
    await settle();
    ok(waiting === 8 && again.length === waiting, 'B2: a page closed before the answers: the next page asks again', 'waiting ' + waiting + ', asked ' + again.length);
  }

  // E1 a cold start whose first listen runs before the page set its hook: nobody asked, and the next listen asks (neon audit REL-CONN-32)
  {
    const waiting = inbox(A).length;
    const A3 = page(PHONE_WORDS, all(A));
    await A3.W.connect(MINT, { remember: true });
    A3.W._onCashuIdUnblinded = null;
    await A3.W.cashuIdListen();
    await settle();
    const later = [];
    A3.W._onCashuIdUnblinded = (v) => later.push(v);
    await A3.W.cashuIdListen();
    await settle();
    ok(waiting > 0 && later.length === waiting,
      'E1: a listen with no page hook yet takes nothing as asked; the next listen, with the hook, asks about every one kept', 'waiting ' + waiting + ', asked ' + later.length);
  }

  // B5 the card: shut with neither button, the wallet is told to ask again later (not LEAVE IT)
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'build/app/26o-cashu-id.js'), 'utf8');
    const m = /^(\s*)cidBareCard\(v\) \{/m.exec(src);
    const end = src.indexOf('\n' + m[1] + '}', m.index);
    const body = src.slice(m.index, end + m[1].length + 2).replace(/^\s*cidBareCard\(v\) \{/, 'function cidBareCard(v) {');
    const calls = [];
    const window = { FoxyWallet: { cashuIdUnblinded: (k, t) => { calls.push([k, t]); return Promise.resolve({ state: 'later' }); } } };
    let spec = null;
    const self = { blockedCard: (kind, s) => { spec = s; }, showMelt() {}, hideMelt() {}, toast() {}, loadHistory() {} };
    const fn = new Function('window', 'return ' + body)(window);
    fn.call(self, { key: 'cid:x', name: 'Bob' });
    if (spec && spec.onClose) spec.onClose();
    await new Promise((r) => setTimeout(r, 20));
    const shut = calls.length === 1 && calls[0][0] === 'cid:x' && calls[0][1] == null;
    calls.length = 0;
    fn.call(self, { key: 'cid:y', name: 'Bob' });
    if (spec && spec.onClose) spec.onClose();
    if (spec && spec.go) spec.go();
    await new Promise((r) => setTimeout(r, 20));
    const leave = calls.length === 1 && calls[0][1] === false;
    ok(shut && leave, 'B5: the card shut with neither button asks again later; LEAVE IT is still LEAVE IT', JSON.stringify(calls));
  }
  /* D1: L3, the inbox's room for blinded deliveries is never taken by deliveries paid to the ID key itself */
  {
    for (let i = 0; i < 45; i++) await A.W._cashuIdArrived(await bareFrom(B, MINT, 1));
    await settle();
    const bareRows = inbox(A).filter((r) => r.bare === true).length;
    relay = [];
    await B.W.cashuIdPay(mine.text, 9);
    const body = relay[0].body;
    A.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
    const got = await A.W._cashuIdArrived(body);
    A.W._privacy({ tor: 'on', progress: 100, everUp: true });
    const kept = inbox(A).some((r) => r.body === body && r.bare !== true);
    ok(bareRows <= 10 && got === 'kept' && kept,
      'D1: forty-five more paid to the ID key itself, and a blinded delivery that must wait is still kept', 'bare rows ' + bareRows + ', ' + got + ', kept ' + kept);
  }

  /* C: L2, at the mint the phone is on, a keyset newer than the phone's copy */
  {
    const C = page(PHONE_WORDS);
    await C.W.connect(M4, { remember: true });
    const cmine = await C.W.cashuIdMine();
    C.storage.setItem('foxy.cid.shown', String(Date.now()));
    const ccards = [];
    C.W._onCashuIdUnblinded = (v) => ccards.push(v);
    const payer = async () => {
      const P = page(OTHER_WORDS);
      await P.W.connect(M4, { remember: true });
      await P.W.claim((await P.W.invoice(500, '')).hash);
      return P;
    };
    const bareAt = async (P, amount) => payload(M4, plain(P.W.tokenInfo((await P.W.sendToken(amount, { unit: 'sat', lockTo: cmine.id })).token).proofs));
    // C1
    const newId = mints.m4.rotate();
    const P1 = await payer();
    const body1 = await bareAt(P1, 7);
    const onNew = JSON.parse(body1).proofs.every((x) => x.id === newId);
    const got1 = await C.W._cashuIdArrived(body1);
    await settle();
    ok(onNew && got1 === 'unblinded' && ccards.length === 1 && ccards[0].amount === 7,
      'C1: at the phone’s own mint, in a keyset newer than its copy: the keysets are read again and the receiver is asked', got1 + ', cards ' + ccards.length);
    // C2
    const realNow = C.window.Date.now;
    let ahead = 2 * 60000;
    C.window.Date.now = () => realNow.call(C.window.Date) + ahead;
    try {
      mints.m4.rotate();
      const P2 = await payer();
      const body2 = await bareAt(P2, 6);
      m4Down = true;
      const before = ccards.length;
      const got2 = await C.W._cashuIdArrived(body2);
      await settle();
      m4Down = false;
      const row = inbox(C).filter((r) => r.mint === M4 && r.body === body2)[0];
      ok(got2 === 'kept' && !!row && ccards.length === before,
        'C2: with the mint not answering the read, it is kept in the inbox, not refused', got2 + ', row ' + !!row);
      ahead = 2 * 3600000;
      await C.W.cashuIdListen();
      await settle();
      ok(ccards.length === before + 1 && ccards[ccards.length - 1].amount === 6,
        'C2: and its receiver is asked at the next listen once the mint answers', 'cards ' + (ccards.length - before));
      // C3 a keyset the mint does not list, after a fresh read
      ahead = 3 * 3600000;
      const P3 = await payer();
      const ps = JSON.parse(await bareAt(P3, 5)).proofs.map((x) => Object.assign({}, x, { id: '00ffffffffffffff' }));
      const got3 = await C.W._cashuIdArrived(payload(M4, ps));
      await settle();
      ok(got3 === 'refused', 'C3: a keyset the mint does not list, after a fresh read of its keysets: refused', got3);
    } finally { C.window.Date.now = realNow; }
  }
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
process.on('unhandledRejection', (e) => console.log('unhandled: ' + ((e && e.stack) || e)));
