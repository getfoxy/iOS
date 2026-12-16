/* request-key-24h.js — Cashu code receiver keeps open requests and Nostr inbox keys for 24 hours.
 *
 * Build 35 Step 1A (receiver side):
 * - A Cashu code shown with a Nostr delivery address asks the phone to keep its Nostr inbox key
 *   in the Keychain (`reqKeyKeep`) and keeps `foxy.req.open` for 24 hours (was 1 hour).
 * - On reopen/return within 24 hours, `reqListen()` asks the phone to listen on open request keys
 *   (`reqInboxOpen`), and a payment arriving via `_requestPaid` (or pasted via `receiveToken`)
 *   succeeds and credits the balance once.
 * - Single-land guarantee: re-delivering via `_requestPaid` or re-pasting via `receiveToken`
 *   (in either order) never double-credits.
 * - Past 24 hours: open requests expire and are purged; late deliveries are refused.
 * - DELETE ALL DATA (`wipeDevice`) and Replace Seed (`adoptScan`) erase `foxy.req.open`
 *   in both store and memory immediately.
 * - No Nostr inbox secret ever appears in FoxyStore / localStorage.
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, OTHER_WORDS, noBooks } = require('./harness');

const MINT = 'https://m.test';
const NPROFILE = 'nprofile1qqsrhuxx8l9ex335q7he0f09aej04zpazpl0ne2cgukyawd24mayt8gpp4mhxue69uhhytnc9e3k7mgpz4mhxue69uhkg6nzv9ejuumpv34kytnrdaksjlyr9p';
const ONION = 'http://' + 'a'.repeat(55) + 'd.onion/' + '0123456789abcdef';
const FAKE_SECRET = '42'.repeat(32);

let failed = 0;
const ok = (good, what, more) => {
  console.log((good ? 'ok   ' : 'FAIL ') + what + (good || more == null ? '' : ' :: ' + more));
  if (!good) failed += 1;
};

function makeEnv(opts) {
  const o = opts || {};
  const ph = o.phone || nativePhone({ words: o.words || PHONE_WORDS });
  const storage = o.storage || null;
  const calls = [];
  const keychain = o.keychain || new Map(); // id -> { secret, at }
  let mint = o.mint || null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    storage,
    bridge: (w, m) => {
      calls.push(m);
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      if (m.action === 'inboxOpen') return reply(w, m.id, JSON.stringify({ onion: ONION, nostr: NPROFILE }));
      if (m.action === 'inboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'inboxAnswer') return reply(w, m.id, 'ok');
      if (m.action === 'reqKeyKeep') {
        keychain.set(String(m.reqId || m.id || ''), { secret: FAKE_SECRET, at: Date.now() });
        return reply(w, m.id, 'ok');
      }
      if (m.action === 'reqKeyDrop') {
        keychain.delete(String(m.reqId || ''));
        return reply(w, m.id, 'ok');
      }
      if (m.action === 'reqInboxOpen') {
        const ids = Array.isArray(m.ids) ? m.ids : [];
        return reply(w, m.id, String(ids.length));
      }
      if (m.action === 'reqInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'reminder') return reply(w, m.id, 'ok');
      const got = ph.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test: ' + m.action);
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      ph.attach(w);
      if (!mint) mint = fakeMint(w, { p2pk: true });
      if (o.nowShift) {
        const realNow = w.Date.now;
        w.Date.now = () => realNow.call(w.Date) + o.nowShift;
      }
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  noBooks(ctx, 'request-key-24h test');
  return Object.assign(ctx, { calls, keychain, phone: ph, mint });
}

function storeDump(storage) {
  const out = {};
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k) out[k] = storage.getItem(k);
  }
  return out;
}

async function run() {
  // Shared mint between payer and receiver
  const payer = makeEnv({ words: OTHER_WORDS });
  await payer.W.connect(MINT, { remember: true });
  const inv = await payer.W.invoice(1000, '');
  await payer.W.claim(inv.hash);

  // 1. Receiver creates a Cashu code naming Nostr delivery
  const rx1 = makeEnv({ mint: payer.mint });
  await rx1.W.connect(MINT, { remember: true });
  await rx1.W.primeLocks();
  const ways = await rx1.W.openInbox();
  const creq = rx1.W.paymentRequest(100, { deliverTo: ways });
  const req = rx1.W.decodeRequest(creq);
  ok(!!req && !!req.id && !!req.lockTo, 'receiver made a locked Cashu code', JSON.stringify(req && { id: req.id, lockTo: req.lockTo }));
  // Give fire-and-forget reqKeyKeep a tick to dispatch
  await new Promise((r) => setTimeout(r, 20));
  const keepCall = rx1.calls.find((c) => c.action === 'reqKeyKeep');
  const NPROFILE_PUB = '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d';
  ok(!!keepCall && keepCall.reqId === req.id, 'showing a Nostr Cashu code asks native to keep its key (reqKeyKeep)', JSON.stringify(keepCall));
  ok(!!keepCall && keepCall.pub === NPROFILE_PUB, 'reqKeyKeep sends the 64-hex pubkey decoded from the code nprofile', JSON.stringify(keepCall));

  // Verify no secret ever appears in FoxyStore
  const dump1 = JSON.stringify(storeDump(rx1.storage));
  ok(!dump1.includes(FAKE_SECRET), 'no Nostr inbox secret appears in FoxyStore');

  // Payer makes a locked token for this Cashu code while receiver is closed
  const sent = await payer.W.sendToken(100, { lockTo: req.lockTo });
  const proofs = payer.W.tokenInfo(sent.token).proofs;
  const paymentBody = JSON.stringify({ id: req.id, mint: MINT, unit: 'sat', proofs });

  // 2. Receiver restarts 12 hours later (past old 1h expiry, within 24h)
  const TWELVE_H = 12 * 3600 * 1000;
  const rx2 = makeEnv({ storage: rx1.storage, phone: rx1.phone, mint: payer.mint, keychain: rx1.keychain, nowShift: TWELVE_H });
  await rx2.W.connect(MINT, { remember: true });
  // Wait for connect()'s post-connect sweep chain to trigger reqListen() automatically
  await new Promise((r) => setTimeout(r, 120));

  const openAfter12h = JSON.parse(rx2.storage.getItem('foxy.req.open') || '{}');
  ok(!!openAfter12h[req.id], 'foxy.req.open still holds the request 12 hours later after restart', JSON.stringify(Object.keys(openAfter12h)));

  ok(typeof rx2.W.reqListen === 'function', 'FoxyWallet.reqListen exists');
  const autoListenCall = rx2.calls.find((c) => c.action === 'reqInboxOpen');
  ok(!!autoListenCall && Array.isArray(autoListenCall.ids) && autoListenCall.ids.includes(req.id),
    'cold-launch connect() automatically triggers reqInboxOpen with the open request id', JSON.stringify(autoListenCall));

  // 2b. Offline cold launch does not call reqInboxOpen until route comes up (_privacy)
  const rxOffline = makeEnv({ storage: rx1.storage, phone: rx1.phone, mint: payer.mint, keychain: rx1.keychain, nowShift: TWELVE_H });
  rxOffline.W._privacy({ tor: 'connecting', offline: true });
  await new Promise((r) => setTimeout(r, 20));
  rxOffline.calls.length = 0;
  const offCount = await rxOffline.W.reqListen();
  ok(offCount === 0 && !rxOffline.calls.some((c) => c.action === 'reqInboxOpen'),
    'offline cold launch does not call reqInboxOpen while route is down', JSON.stringify(offCount));
  rxOffline.W._privacy({ tor: 'up', offline: false });
  await new Promise((r) => setTimeout(r, 40));
  const routeListenCall = rxOffline.calls.find((c) => c.action === 'reqInboxOpen');
  ok(!!routeListenCall && Array.isArray(routeListenCall.ids) && routeListenCall.ids.includes(req.id),
    'route-up via _privacy() automatically triggers reqInboxOpen with the open request id', JSON.stringify(routeListenCall));

  // Payment arrives from Nostr relay via _requestPaid 12 hours later
  const balBefore = await rx2.W.balanceSats();
  await rx2.W._requestPaid(paymentBody, '', '');
  await new Promise((r) => setTimeout(r, 80));
  const balAfter = await rx2.W.balanceSats();
  ok(balAfter === balBefore + 100, 'late payment at 12 hours lands and credits balance once', `${balBefore} -> ${balAfter}`);

  const dropCall = rx2.calls.find((c) => c.action === 'reqKeyDrop' && c.reqId === req.id);
  ok(!!dropCall, 'landing the payment asks native to drop its Keychain request key (reqKeyDrop)', JSON.stringify(dropCall));
  const openAfterPaid = JSON.parse(rx2.storage.getItem('foxy.req.open') || '{}');
  ok(!openAfterPaid[req.id], 'paid request is removed from foxy.req.open');

  // 3. Single-land guarantee: re-delivering via _requestPaid AND re-pasting via receiveToken never double-credit
  await rx2.W._requestPaid(paymentBody, '', '');
  await new Promise((r) => setTimeout(r, 40));
  ok((await rx2.W.balanceSats()) === balAfter, 're-delivering the same payment via _requestPaid does not double-credit');

  let pasteErr = '';
  try { await rx2.W.receiveToken(sent.token); } catch (e) { pasteErr = e.message || String(e); }
  ok(!!pasteErr && (await rx2.W.balanceSats()) === balAfter, 're-pasting the same token does not double-credit', pasteErr);

  // 3b. Single-land reverse order: user pastes token FIRST, then Nostr relay delivers the wrap later
  await rx2.W.primeLocks();
  const creq2 = rx2.W.paymentRequest(50, { deliverTo: ways });
  const req2 = rx2.W.decodeRequest(creq2);
  const sent2 = await payer.W.sendToken(50, { lockTo: req2.lockTo });
  const proofs2 = payer.W.tokenInfo(sent2.token).proofs;
  const body2 = JSON.stringify({ id: req2.id, mint: MINT, unit: 'sat', proofs: proofs2 });

  const balBefore2 = await rx2.W.balanceSats();
  await rx2.W.receiveToken(sent2.token);
  await new Promise((r) => setTimeout(r, 30));
  const balAfterPaste = await rx2.W.balanceSats();
  ok(balAfterPaste === balBefore2 + 50, 'pasting the locked token first credits balance once', `${balBefore2} -> ${balAfterPaste}`);
  const openAfterPaste = JSON.parse(rx2.storage.getItem('foxy.req.open') || '{}');
  ok(!openAfterPaste[req2.id] && rx2.calls.some((c) => c.action === 'reqKeyDrop' && c.reqId === req2.id),
    'pasting the locked token immediately drops foxy.req.open and calls reqKeyDrop');
  await rx2.W._requestPaid(body2, '', '');
  await new Promise((r) => setTimeout(r, 40));
  ok((await rx2.W.balanceSats()) === balAfterPaste, 'late Nostr delivery of already-pasted token does not double-credit');
  const openAfterReverse = JSON.parse(rx2.storage.getItem('foxy.req.open') || '{}');
  ok(!openAfterReverse[req2.id], 'late Nostr delivery of already-pasted token leaves open request closed');

  // 4. After 24 hours (25 hours later): request expires and is purged
  await rx2.W.primeLocks();
  const creq3 = rx2.W.paymentRequest(40, { deliverTo: ways });
  const req3 = rx2.W.decodeRequest(creq3);
  const sent3 = await payer.W.sendToken(40, { lockTo: req3.lockTo });
  const proofs3 = payer.W.tokenInfo(sent3.token).proofs;
  const body3 = JSON.stringify({ id: req3.id, mint: MINT, unit: 'sat', proofs: proofs3 });

  const TWENTY_FIVE_H = TWELVE_H + 25 * 3600 * 1000;
  const rx3 = makeEnv({ storage: rx2.storage, phone: rx2.phone, mint: payer.mint, keychain: rx2.keychain, nowShift: TWENTY_FIVE_H });
  await rx3.W.connect(MINT, { remember: true });
  const openAfter25h = JSON.parse(rx3.storage.getItem('foxy.req.open') || '{}');
  ok(!openAfter25h[req3.id], 'past 24 hours, expired request is purged on load/read');
  let readExpiredErr = '';
  try { rx3.W.readPayment(body3); } catch (e) { readExpiredErr = e.message || String(e); }
  ok(/no request open/i.test(readExpiredErr), 'past 24 hours, readPayment refuses the expired request', readExpiredErr);

  // 5a. Replace Seed clears foxy.req.open in store AND memory immediately
  await rx3.W.primeLocks();
  const creq4 = rx3.W.paymentRequest(30, { deliverTo: ways });
  const req4 = rx3.W.decodeRequest(creq4);
  ok(!!JSON.parse(rx3.storage.getItem('foxy.req.open') || '{}')[req4.id], '(set-up) open request exists before Replace Seed');
  const cand = 'cand-replace-1';
  rx3.phone.candidates.set(cand, { words: OTHER_WORDS, served: new Map() });
  await rx3.W.adoptScan([], { candidate: cand });
  const openAfterReplace = JSON.parse(rx3.storage.getItem('foxy.req.open') || '{}');
  ok(Object.keys(openAfterReplace).length === 0, 'Replace Seed clears foxy.req.open from store immediately', JSON.stringify(openAfterReplace));
  const sent4 = await payer.W.sendToken(30, { lockTo: req4.lockTo });
  const body4 = JSON.stringify({ id: req4.id, mint: MINT, unit: 'sat', proofs: payer.W.tokenInfo(sent4.token).proofs });
  let afterReplaceErr = '';
  try { rx3.W.readPayment(body4); } catch (e) { afterReplaceErr = e.message || String(e); }
  ok(/no request open/i.test(afterReplaceErr), 'Replace Seed clears openRequests in memory immediately', afterReplaceErr);

  // 5b. DELETE ALL DATA (wipeDevice) clears foxy.req.open in store AND memory immediately
  await rx3.W.primeLocks();
  const creq5 = rx3.W.paymentRequest(25, { deliverTo: ways });
  const req5 = rx3.W.decodeRequest(creq5);
  ok(!!JSON.parse(rx3.storage.getItem('foxy.req.open') || '{}')[req5.id], '(set-up) open request exists before DELETE ALL DATA');
  await rx3.W.wipeDevice();
  const openAfterWipe = JSON.parse(rx3.storage.getItem('foxy.req.open') || '{}');
  ok(Object.keys(openAfterWipe).length === 0, 'DELETE ALL DATA clears foxy.req.open from store immediately');
  const sent5 = await payer.W.sendToken(25, { lockTo: req5.lockTo });
  const body5 = JSON.stringify({ id: req5.id, mint: MINT, unit: 'sat', proofs: payer.W.tokenInfo(sent5.token).proofs });
  let afterWipeErr = '';
  try { rx3.W.readPayment(body5); } catch (e) { afterWipeErr = e.message || String(e); }
  ok(/no request open/i.test(afterWipeErr), 'DELETE ALL DATA clears openRequests in memory immediately', afterWipeErr);

  if (failed) {
    console.error(failed + ' failed');
    process.exit(1);
  }
  console.log('all request-key-24h checks pass');
  process.exit(0);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
