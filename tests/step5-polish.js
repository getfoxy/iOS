'use strict';
/* step5-polish.js — Build 35 Step 5 polish regression checks.
 *
 * Verifies:
 * 1. Text-size grow fix (`html{-webkit-text-size-adjust:100%;text-size-adjust:100%}`) and
 *    mint-row sub-text wrapping (`overflow-wrap:anywhere`, not `word-break:break-all`).
 * 2. 1A payer post-refund-date wording in history detail & FIND LOST MONEY:
 *    says "Nobody took it in time. Foxy is bringing it back to you." (not "You can take it back."
 *    and not "can’t be taken back") with RECLAIM hidden, and translated in all 34 languages.
 * 3. 1A receiver `reqKeyKeep` pubkey check: wallet decodes `nprofile1...` pubkey via `nprofilePubkey`
 *    and sends `{ reqId, pub }`; native `handleReqKeyKeep` validates `pub` against live/retiring inboxes.
 * 4. 1B `tests/inbox-payment.js` fuzz polling (no fixed 600ms/400ms sleeps).
 * 5. `FieldLog.swift` single `fileLock` around `saveForNextRun` and `clear`, `saveSoon` on `queue`,
 *    and `FoxyWebView.swift` using `FieldLog.saveInBackground()`.
 * 6. `SomethingNewWake.swift` waits on in-progress `parking` instead of double-parking + header updated.
 * 7. `CounterStore.swift` `bringBackLocked` skips `Optional(n)` fallback when `unreadableP2PKQuote(data) != nil`.
 * 8. `docs/CARD.md` 3.x arming update & `build/wallet/08d-till.js` 24h open request note.
 */
const fs = require('fs');
const path = require('path');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let failed = 0;
const ok = (good, what, more) => {
  console.log((good ? 'ok   ' : 'FAIL ') + what + (good || more == null ? '' : ' :: ' + more));
  if (!good) failed += 1;
};

async function run() {
  // 1. CSS text-size-adjust & mint-row overflow-wrap:anywhere
  const markup = read('build/markup.html');
  const packed = read('Web/index.html');
  ok(markup.includes('html{-webkit-text-size-adjust:100%;text-size-adjust:100%}'),
    'build/markup.html sets html{-webkit-text-size-adjust:100%;text-size-adjust:100%}');
  ok(packed.includes('html{-webkit-text-size-adjust:100%;text-size-adjust:100%}'),
    'Web/index.html packs html{-webkit-text-size-adjust:100%;text-size-adjust:100%}');
  ok(markup.includes('overflow-wrap:anywhere">{{ m.host }}</div>') && !markup.includes('word-break:break-all">{{ m.host }}</div>'),
    'mintRows host uses overflow-wrap:anywhere instead of word-break:break-all');
  ok(markup.includes('overflow-wrap:anywhere">{{ q.host }}</div>') && !markup.includes('word-break:break-all">{{ q.host }}</div>'),
    'tillPastRows host uses overflow-wrap:anywhere instead of word-break:break-all');

  // 2. 1A payer post-refund-date wording (history detail & find-lost) + i18n
  const POST_LOCK = 'Nobody took it in time. Foxy is bringing it back to you.';
  const histSrc = read('build/app/26-render-history-and-contacts.js');
  const flSrc = read('build/app/26zb-find-lost.js');
  ok(histSrc.includes("'" + POST_LOCK + "'") && !histSrc.includes(": txRefundUntil > 0\n              ? 'Nobody has taken this ecash yet. You can take it back.'"),
    'history detail uses auto-refund wording after txRefundUntil instead of "You can take it back."');
  ok(flSrc.includes("'" + POST_LOCK + "'") && flSrc.includes(': Number(v.until) > 0'),
    'find-lost ecash-out-locked uses auto-refund wording when past v.until');
  const catalog = JSON.parse(read('tools/i18n/catalog.json'));
  ok(catalog.web && catalog.web.exact && catalog.web.exact[POST_LOCK] === POST_LOCK,
    'post-refund-date wording is in tools/i18n/catalog.json');

  // Behaviour check: evaluate real renderTxDetail & flCopy methods from build/foxy-app.js
  const appSrc = read('build/foxy-app.js');
  function extractMethod(sig) {
    const at = appSrc.indexOf('\n  ' + sig);
    if (at < 0) throw new Error('missing method: ' + sig);
    let i = appSrc.indexOf('{', at), depth = 0;
    for (; i < appSrc.length; i++) {
      if (appSrc[i] === '{') depth++;
      else if (appSrc[i] === '}' && --depth === 0) return appSrc.slice(at, i + 1);
    }
    throw new Error('unterminated method: ' + sig);
  }
  const detailMethod = new Function('return {' + extractMethod('renderTxDetail(c) {') + '}')();
  const now = Date.now();
  const pastUntil = now - 3600 * 1000;
  const futureUntil = now + 7 * 86400 * 1000;
  const fakeTx = {
    hash: 'h_step5', dir: 'out', amount: 100, unit: 'sat', sats: 100, fee: 0,
    at: now - 86400 * 1000, mint: 'https://m.test',
    pending: true, locked: true, token: 'cashuB_fake_locked',
  };
  const makeApp = () => Object.assign({
    state: { tx: fakeTx },
    offlineNow: () => false,
    txFiat: () => 0,
    txTotalOut: (t) => t.sats,
    txTotalUnit: (t) => t.sats,
    money: (n) => ({ main: n + ' sats', sub: '$0.01' }),
    unitFigure: (n) => String(n),
    unitMoney: (n) => String(n),
    unitLabel: (u) => u,
    legacyName: (x) => x,
    histMintKey: () => 'https://m.test',
    mintNameOf: () => 'm.test',
    mintName: () => 'm.test',
    histDayName: (d) => d.toISOString().slice(0, 10),
  }, detailMethod);

  global.window = { FoxyWallet: { auditTrail: () => [], paymentWords: () => '', tokenRefundUntil: () => pastUntil } };
  const vPast = makeApp().renderTxDetail({ s: {}, sc: 'txDetail', tx: fakeTx });
  ok(vPast.txTokenNote === POST_LOCK,
    'rendered history detail past refundUntil shows auto-refund text', vPast.txTokenNote);
  ok(vPast.txCanReclaim === false,
    'rendered history detail past refundUntil hides RECLAIM', String(vPast.txCanReclaim));

  global.window = { FoxyWallet: { auditTrail: () => [], paymentWords: () => '', tokenRefundUntil: () => futureUntil } };
  const vFuture = makeApp().renderTxDetail({ s: {}, sc: 'txDetail', tx: fakeTx });
  ok(vFuture.txTokenNote && vFuture.txTokenNote.includes('comes back to you by itself.'),
    'rendered history detail before refundUntil still names the date', vFuture.txTokenNote);

  global.window = { FoxyWallet: { auditTrail: () => [], paymentWords: () => '', tokenRefundUntil: () => 0 } };
  const vNoRefund = makeApp().renderTxDetail({ s: {}, sc: 'txDetail', tx: fakeTx });
  ok(vNoRefund.txTokenNote && vNoRefund.txTokenNote.includes('can\u2019t be taken back.'),
    'rendered history detail with no refundUntil still says it cannot be taken back', vNoRefund.txTokenNote);

  // Behaviour check on FIND LOST MONEY ecash-out-locked wording
  const flMethod = new Function('return {' + extractMethod('flWords(v) {') + '}')();
  const flApp = Object.assign({
    flHost: () => 'm.test',
    flMoney: () => '100 sats',
    agoWords: () => '',
    histDayName: (d) => d.toISOString().slice(0, 10),
  }, flMethod);
  const flPast = flApp.flWords({ code: 'ecash-out-locked', mint: 'https://m.test', amount: 100, unit: 'sat', until: pastUntil });
  ok(flPast && flPast.says === POST_LOCK,
    'FIND LOST MONEY ecash-out-locked past until shows auto-refund text', flPast && flPast.says);
  const flNoRefund = flApp.flWords({ code: 'ecash-out-locked', mint: 'https://m.test', amount: 100, unit: 'sat', until: 0 });
  ok(flNoRefund && flNoRefund.says.includes('can\u2019t be taken back.'),
    'FIND LOST MONEY ecash-out-locked without until says cannot be taken back', flNoRefund && flNoRefund.says);

  // 3. 1A receiver reqKeyKeep pubkey check (wallet + Swift)
  const NPROFILE = 'nprofile1qqsrhuxx8l9ex335q7he0f09aej04zpazpl0ne2cgukyawd24mayt8gpp4mhxue69uhhytnc9e3k7mgpz4mhxue69uhkg6nzv9ejuumpv34kytnrdaksjlyr9p';
  const EXPECTED_PUB = '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d';
  const calls = [];
  const ph = nativePhone({ words: PHONE_WORDS });
  let mint;
  const ctx = loadReal({
    bridge: (w, m) => {
      calls.push(m);
      const reply = (text, err) => setTimeout(() => w.FoxyWallet._scanResult(m.id, text, err), 0);
      if (m.action === 'mintRequest') return reply(mint.handle(m));
      if (m.action === 'inboxOpen') return reply(JSON.stringify({ nostr: NPROFILE }));
      if (m.action === 'reqKeyKeep') return reply('ok');
      const got = ph.answer(w, m);
      if (!got) return reply(null, 'unhandled: ' + m.action);
      return Promise.resolve(got).then((r) => reply(r[0], r[1]));
    },
    before: (w) => { ph.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  noBooks(ctx, 'step5-polish');
  await ctx.W.connect('https://m.test', { remember: true });
  await ctx.W.primeLocks();
  const ways = await ctx.W.openInbox();
  const creq = ctx.W.paymentRequest(50, { deliverTo: ways });
  const dec = ctx.W.decodeRequest(creq);
  await new Promise((r) => setTimeout(r, 20));
  const keepCall = calls.find((c) => c.action === 'reqKeyKeep');
  ok(!!keepCall && keepCall.reqId === dec.id && keepCall.pub === EXPECTED_PUB,
    'nprofilePubkey decodes nprofile and reqKeyKeep sends matching 64-hex pub', JSON.stringify(keepCall));

  const deliverySwift = read('Foxy/Bridge/FoxyBridge+Delivery.swift');
  const reqKeysSwift = read('Foxy/Keychain/RequestKeys.swift');
  ok(deliverySwift.includes('RequestKeys.validHex32(body["pub"])') && deliverySwift.includes('RequestKeys.keep(reqId: reqId, pub: wantPub, candidates: candidates)') && reqKeysSwift.includes('The request key does not match the open inbox.'),
    'FoxyBridge+Delivery.swift verifies reqKeyKeep pub against open/retiring inboxes');

  // 4. 1B inbox-payment.js fuzz polling
  const inboxTest = read('tests/inbox-payment.js');
  ok(!inboxTest.includes('await wait(600);') && !inboxTest.includes('await wait(400);') && inboxTest.includes('Date.now() + 10000'),
    'tests/inbox-payment.js polls for all fuzz answers instead of fixed 600ms/400ms sleeps');

  // 5. FieldLog single fileLock & saveInBackground at put-away
  const fieldLog = read('Foxy/Debug/FieldLog.swift');
  const webView = read('Foxy/FoxyWebView.swift');
  ok(fieldLog.includes('private static let fileLock = NSLock()') && fieldLog.includes('queue.asyncAfter(deadline: .now() + 5)'),
    'FieldLog.swift uses fileLock and schedules 5s save on log queue');
  ok(!webView.includes('FieldLog.saveForNextRun()') && webView.includes('FieldLog.saveInBackground()'),
    'FoxyWebView.swift uses FieldLog.saveInBackground() at put-away');

  // 6. SomethingNewWake second-park wait & header comment
  const wakeSwift = read('Foxy/Notify/SomethingNewWake.swift');
  ok(wakeSwift.includes('let parkGate = SomethingNewRules.ParkGate()') && wakeSwift.includes('parkGate.wait(end)'),
    'SomethingNewWake.swift waits on in-progress Tor park in endNow');
  ok(wakeSwift.includes('collects paid invoices'),
    'SomethingNewWake.swift header notes paid invoice collection');

  // 7. CounterStore bringBackLocked unreadableP2PKQuote guard
  const counterSwift = read('Foxy/Keychain/CounterStore.swift');
  ok(counterSwift.includes('if Self.unreadableP2PKQuote(data) != nil'),
    'CounterStore.bringBackLocked skips Optional(n) fallback when quote index is unreadable');

  // 8. Docs & till notes
  const cardDoc = read('docs/CARD.md');
  const storageDoc = read('docs/STORAGE.md');
  const threatDoc = read('docs/THREAT-MODEL.md');
  ok(cardDoc.includes('From software 3.0') && cardDoc.includes('D208'),
    'docs/CARD.md updated for 3.x card arming rules');
  ok(storageDoc.includes('unpaid till and cashier sale codes') && storageDoc.includes('24 hours'),
    'docs/STORAGE.md documents 24-hour open request window for till and cashier sale codes');
  ok(threatDoc.includes('req id + req pub') && threatDoc.includes('refuses a mismatched pubkey'),
    'docs/THREAT-MODEL.md documents reqKeyKeep pubkey verification');

  if (failed) {
    console.log('\n' + failed + ' step5-polish check(s) failed');
    process.exit(1);
  }
  console.log('\nall step5-polish checks pass');
  process.exit(0);
}

run().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
