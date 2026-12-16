'use strict';
const { storeSettled } = require('./page-store');
/* pending-guest-till.js — Build 35 Step 4:
 *   1. Unpaid invoices leave HISTORY for a PENDING screen (and card/tap-paid
 *      sales never leave a NOT PAID YET invoice in HISTORY or PENDING).
 *   2. Guest (cashier) phone shows sales only during the session, keeps none
 *      after, and erases its hidden outbox copy ONLY when the keeper's phone
 *      confirms (relay acceptance is not enough; older Build 34 keepers that
 *      send no confirmation keep the copy).
 *
 *     node tests/pending-guest-till.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const ROOT = path.join(__dirname, '..');
const MINT = 'https://m.test';
const HOME = 'https://home.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const PAYER_WORDS = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

/* ---- helper: load real FoxyApp from build/foxy-app.js in a minimal DOM ---- */
function makeApp(walletStub, initState) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url: 'https://foxy.test/' });
  global.window = dom.window;
  global.document = dom.window.document;
  dom.window.FoxyWallet = walletStub;
  dom.window.__foxyClock24 = false;
  const src = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
  class DCLogic { constructor() { this.props = {}; } setState() {} }
  const React = { createRef: () => ({ current: null }) };
  const FoxyApp = new Function('window', 'document', 'DCLogic', 'React', src + '\nreturn Component;')(dom.window, dom.window.document, DCLogic, React);
  const app = new FoxyApp();
  app.state = Object.assign(app.state || {}, {
    screen: 'history', stack: ['home'], fresh: false, hidden: false,
    history: [], histAll: null, histAllFor: null, historyAt: MINT, historyComplete: true,
    histFilter: 'all', histSearch: false, histFindText: '', histFilterOpen: false,
    unit: 'sat', sats: 5000, rate: 100000, mintUrl: MINT, mints: [MINT],
    till: null, fc: null,
  }, initState || {});
  app.setState = function (patch) {
    const p = typeof patch === 'function' ? patch(this.state) : patch;
    if (p && typeof p === 'object') Object.assign(this.state, p);
  };
  app.go = function (scr, extra) {
    this.setState((p) => Object.assign({ screen: scr, stack: (p.stack || []).concat([p.screen]) }, extra || {}));
  };
  app.openTx = function (t) { this._openedTx = t; };
  app.toast = function (m) { (this._toasts = this._toasts || []).push(m); };
  app.histRef = () => {};
  return { app, dom };
}

/* ---- helper: real wallet page on harness fakeMint ---- */
const mints = {};
let relay = [];
let relayDown = false;
function walletPage(words) {
  const phone = nativePhone({ words });
  const said = { keyMake: [], keyDrop: [], open: [], since: [], close: 0, answers: [] };
  const logs = [];
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        const mint = url.indexOf('home.test') >= 0 ? mints.home : mints.main;
        return reply(w, m.id, mint.handle(m));
      }
      if (m.action === 'tillKeyMake') {
        said.keyMake.push(String(m.id));
        const tail = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.split('').sort(() => Math.random() - 0.5).join('');
        return reply(w, m.id, /^[0-9a-f]{16}$/.test(String(m.id)) ? 'nprofile1' + tail + tail : null, /^[0-9a-f]{16}$/.test(String(m.id)) ? undefined : 'bad id');
      }
      if (m.action === 'tillKeyDrop') { said.keyDrop.push(String(m.id)); return reply(w, m.id, 'ok'); }
      if (m.action === 'tillInboxOpen') { said.open.push(m.ids); said.since.push(m.since); return reply(w, m.id, String((m.ids || []).length)); }
      if (m.action === 'tillInboxClose') { said.close += 1; return reply(w, m.id, 'ok'); }
      if (m.action === 'nostrSend') {
        if (relayDown) return reply(w, m.id, null, 'no relay answered');
        relay.push({ target: m.target, body: m.body });
        return reply(w, m.id, '2');
      }
      if (m.action === 'inboxAnswer') { said.answers.push({ answer: m.answer, status: m.status, text: m.text }); return reply(w, m.id, ''); }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      const origLog = w.console.log.bind(w.console);
      w.console.log = (...a) => { logs.push(a.join(' ')); origLog(...a); };
      if (!mints.main) mints.main = fakeMint(w, { p2pk: true });
      if (!mints.home) mints.home = fakeMint(w, { p2pk: true, fill: 9, quoteFrom: 50000 });
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._tillRetryMs = 40;
  ctx.said = said;
  ctx.logs = logs;
  ctx.store = (k, d) => { const v = ctx.storage.getItem(k); return v == null ? d : JSON.parse(v); };
  return ctx;
}

const bodyFor = (id, proofs, unit) => JSON.stringify({ id, mint: MINT, unit: unit || 'sat', proofs, memo: '' });
const proofsOf = (ctx, tok) => (ctx.W.tokenInfo(tok) || {}).proofs || [];

async function run() {
  /* ==========================================================================
   * PART 1: Unpaid invoices leave HISTORY for a PENDING screen
   * ========================================================================== */
  console.log('\n1. Unpaid invoices leave HISTORY for a PENDING screen');
  {
    const now = Date.now();
    const row = (o) => Object.assign({
      name: 'Received', quick: '', whoPlain: false, party: 'Lightning', note: '',
      hash: 'h-' + Math.random().toString(16).slice(2, 8), card: '', fromCard: '', lost: false,
      memo: '', dir: 'in', sats: 1000, fee: 0, unit: '', amount: 0, invoice: '', quote: '',
      feeAmount: 0, mint: MINT, kind: '', swap: '', mintRate: null, rail: 'Lightning',
      time: '12:00 PM', stamp: '12/14 12:00 PM', atMs: now, till: false, tillSent: false,
      tillStranded: false, ownWay: false, forKeeper: false, brought: false,
      tillTip: 0, tillTipUnit: 'sat', tillTipFailed: [], tillTipTo: '',
      tillNotSale: false, tillFor: '', tillValue: 0, tillRate: 0,
      pending: false, failed: false, atRisk: false, cardWaits: false, split: false, cidWait: false,
      locked: false, bySite: false,
    }, o);

    const rows = [
      row({ hash: 'settled-1', name: 'Coffee', dir: 'in', sats: 5000 }),
      row({ hash: 'inv-w1', name: 'Waiting inv', dir: 'in', sats: 1000, invoice: 'waiting', pending: true }),
      row({ hash: 'inv-e1', name: 'Expired inv', dir: 'in', sats: 2000, invoice: 'expired', pending: true, failed: true }),
      row({ hash: 'inv-p1', name: 'Paid inv', dir: 'in', sats: 3000, invoice: 'paid', pending: true }),
      row({ hash: 'inv-r1', name: 'Refused inv', dir: 'in', sats: 4000, invoice: 'refused', pending: true }),
      row({ hash: 'inv-u1', name: 'Unmatched inv', dir: 'in', sats: 4500, invoice: 'unmatched', pending: true }),
      row({ hash: 'sent-unclaimed', name: 'To Alice', dir: 'out', sats: 600, pending: true }),
      row({ hash: 'sent-locked', name: 'Locked pay', dir: 'out', sats: 700, pending: true, locked: true }),
      row({ hash: 'offline-risk', name: 'Offline pay', dir: 'in', sats: 800, pending: true, atRisk: true }),
    ];
    const groups = [{ label: 'TODAY', items: rows }];
    const W = {
      mintHost: () => 'm.test', mintUrl: MINT, connected: true,
      balanceSats: () => 5000, balanceIn: () => 5000, twoUnits: () => false,
      heldSats: () => 0, recoveringSats: () => 0, mints: () => [MINT],
      tillPendingCount: () => 0,
    };
    const { app } = makeApp(W, { history: groups, histAll: groups, histAllFor: groups });
    const hVals = app.renderHistory({ s: app.state, sc: 'history' });
    const hNames = [].concat(...hVals.historyGroups.map((g) => g.items.map((x) => x.name)));

    ok(!hNames.includes('Waiting inv') && !hNames.includes('Expired inv'),
      'HISTORY excludes waiting and expired unpaid invoices', JSON.stringify(hNames));
    ok(hNames.includes('Coffee') && hNames.includes('Paid inv') && hNames.includes('Refused inv') && hNames.includes('Unmatched inv'),
      'HISTORY keeps settled receives and paid/refused/unmatched invoices', JSON.stringify(hNames));
    ok(hNames.includes('To Alice') && hNames.includes('Locked pay') && hNames.includes('Offline pay'),
      'HISTORY keeps sent-unclaimed, locked unconfirmed, and at-risk money rows', JSON.stringify(hNames));
    ok(hVals.histPendingShown === true && /2/.test(String(hVals.histPendingSub || '')),
      'HISTORY shows PENDING entry for the 2 unpaid invoices', JSON.stringify({ shown: hVals.histPendingShown, sub: hVals.histPendingSub }));

    // Clicking PENDING navigates to the PENDING screen
    if (typeof hVals.histPendingGo === 'function') hVals.histPendingGo();
    ok(app.state.screen === 'pending', 'clicking PENDING opens the pending screen', app.state.screen);
    const pVals = app.renderHistory({ s: app.state, sc: 'pending' });
    const pNames = [].concat(...pVals.historyGroups.map((g) => g.items.map((x) => x.name)));
    ok(pVals.isHistory === true && pVals.histTitle === 'PENDING' && pVals.histClearVis === 'hidden' && !pVals.histFabs && !pVals.histAuditShown,
      'PENDING screen renders with title PENDING, no clear button, no FABs, no books', JSON.stringify({ isH: pVals.isHistory, t: pVals.histTitle, c: pVals.histClearVis, f: pVals.histFabs, a: pVals.histAuditShown }));
    ok(pNames.length === 2 && pNames.includes('Waiting inv') && pNames.includes('Expired inv'),
      'PENDING screen lists ONLY the waiting and expired invoices', JSON.stringify(pNames));
    // Tapping a pending invoice row opens txDetail
    const pItems = [].concat(...pVals.historyGroups.map((g) => g.items));
    if (pItems[0] && typeof pItems[0].open === 'function') pItems[0].open();
    ok(app._openedTx && app._openedTx.hash === 'inv-w1', 'tapping a row in PENDING opens txDetail', app._openedTx && app._openedTx.hash);

    // Keeper till THIS SESSION also excludes waiting/expired invoices and sets mintText
    app.state.till = { role: 'keeper', since: now - 10000 };
    app.state.screen = 'history';
    const tVals = app.tillHistory({ s: app.state, sc: 'history' });
    const tItems = [].concat(...tVals.historyGroups.map((g) => g.items));
    ok(tItems.every((x) => x.name !== 'Waiting inv' && x.name !== 'Expired inv'),
      'keeper till THIS SESSION excludes waiting and expired invoices', JSON.stringify(tItems.map((x) => x.name)));
    ok(tItems.length > 0 && tItems.every((x) => typeof x.mintText === 'string'),
      'tillHistory sets mintText on every row (no unresolved template)', JSON.stringify(tItems.map((x) => x.mintText)));

    // HISTORY with ONLY unpaid invoices suppresses historyEmpty so "NOTHING TO SEE YET!" doesn't show under PENDING
    const onlyUnpaid = [{ label: 'TODAY', items: [rows[1]] }];
    const { app: uApp } = makeApp(W, { history: onlyUnpaid, histAll: onlyUnpaid, histAllFor: onlyUnpaid, till: null, screen: 'history' });
    const uVals = uApp.renderHistory({ s: uApp.state, sc: 'history' });
    ok(uVals.histPendingShown === true && uVals.historyEmpty === false,
      'HISTORY with only unpaid invoices shows PENDING card and suppresses historyEmpty', JSON.stringify({ shown: uVals.histPendingShown, empty: uVals.historyEmpty }));
  }

  /* ==========================================================================
   * PART 1D CHECK: Card-paid sale & tap-paid receive NEVER leave NOT PAID YET
   * ========================================================================== */
  console.log('\n2. Card-paid sale & tap-paid receive retire unused invoice rows');
  {
    const K = walletPage(PHONE_WORDS);
    await K.W.connect(MINT);
    const invCard = await K.W.invoice(5000, '');
    await storeSettled(K);
    let log = K.store('foxy.cashu.log', []);
    ok(log.some((e) => e && e.invoice === 'waiting' && e.asked === 5000),
      'creating a receive invoice writes a waiting inv- row initially');

    // Card pays the sale directly -> quoteByCard
    K.W.quoteByCard(invCard.hash);
    await storeSettled(K);
    log = K.store('foxy.cashu.log', []);
    ok(!log.some((e) => e && e.invoice === 'waiting' && e.asked === 5000),
      'card-paid sale retires the waiting NOT PAID YET invoice row from log', JSON.stringify(log.filter((e) => e.invoice)));
    // Quote record and its key stay, marked inv = 2 so invoiceRowsOwed never recreates it
    const qRec = K.store('foxy.cashu.quotes', []).find((q) => q && q.quote === invCard.hash) || {};
    ok(qRec.quote === invCard.hash && qRec.inv === 2,
      'card-paid sale keeps quote record with inv=2 (late Lightning payment still collectable)', JSON.stringify({ quote: qRec.quote, inv: qRec.inv }));

    // Tap/request-paid receive -> retireInvoiceRow
    const invTap = await K.W.invoice(3000, '');
    await storeSettled(K);
    ok(K.store('foxy.cashu.log', []).some((e) => e && e.invoice === 'waiting' && e.asked === 3000),
      'creating a second receive invoice writes a waiting inv- row');
    ok(typeof K.W.retireInvoiceRow === 'function', 'FoxyWallet exposes retireInvoiceRow');
    if (typeof K.W.retireInvoiceRow === 'function') K.W.retireInvoiceRow(invTap.hash);
    await storeSettled(K);
    ok(!K.store('foxy.cashu.log', []).some((e) => e && e.invoice === 'waiting' && e.asked === 3000),
      'retireInvoiceRow removes waiting invoice row from log');
    const qTap = K.store('foxy.cashu.quotes', []).find((q) => q && q.quote === invTap.hash) || {};
    ok(qTap.quote === invTap.hash && qTap.inv === 2,
      'retireInvoiceRow keeps quote record with inv=2', JSON.stringify({ quote: qTap.quote, inv: qTap.inv }));
  }

  /* ==========================================================================
   * PART 2: Guest (cashier) phone session-only sales + keeper confirmation
   * ========================================================================== */
  console.log('\n3. Guest phone session-only sales + keeper confirmation');
  {
    const K = walletPage(PHONE_WORDS);
    const C = walletPage(OTHER_WORDS);
    const P = walletPage(PAYER_WORDS);
    noBooks(C, 'guest phone outbox test');

    await K.W.connect(MINT);
    await C.W.connect(HOME);
    await P.W.connect(MINT);

    await K.W.primeLocks();
    await P.W.primeLocks();
    // Mint 1000 sats to payer P
    const pInv = await P.W.invoice(1000, '');
    await P.W.claim(pInv.hash);
    await storeSettled(P);

    // Keeper makes cashier code; guest joins
    const made = await K.W.tillPassMake({ unit: 'sat' });
    const pass = K.W.tillDecode(made.text);
    await C.W.tillJoin(pass);

    // Payer pays 25 sats to guest's request
    const reqText = C.W.paymentRequest(25, { unit: 'sat', lockPub: pass.lock });
    const req = C.W.decodeRequest(reqText);
    const send25 = await P.W.sendToken(25, { unit: 'sat', lockTo: req.lockTo });
    const proofs25 = proofsOf(P, send25.token);

    relay = [];
    C.logs.length = 0;
    await C.W._requestPaid(bodyFor(req.id, proofs25), 'g1', '');
    await storeSettled(C);
    await wait(80);

    // 2a: Guest sales NEVER enter foxy.cashu.log, no sale amount in guest log
    const guestLog = C.store('foxy.cashu.log', []);
    ok(!guestLog.some((e) => e && (e.forKeeper || e.hash === 'till-' + req.id)),
      'guest sale is NOT written to guest phone foxy.cashu.log', JSON.stringify(guestLog));
    ok(!C.logs.some((l) => /25\s*sat/i.test(l)),
      'guest console log does NOT contain the keeper sale amount', JSON.stringify(C.logs.filter((l) => /till:/i.test(l))));

    // 2a: During session, tillSession() holds the sale
    const sess1 = typeof C.W.tillSession === 'function' ? C.W.tillSession() : [];
    ok(sess1.length === 1 && sess1[0].sats === 25 && sess1[0].tillSent === true && !sess1[0].tillConfirmed,
      'during session, tillSession() holds the 25-sat sale marked sent, not yet confirmed', JSON.stringify(sess1));

    // 2c: Relay accepted it (sentAt > 0), but keeper has NOT confirmed -> copy MUST stay in outbox!
    let out = C.store('foxy.till.outbox', []);
    ok(out.length === 1 && out[0].sentAt > 0 && out[0].proofs.length === proofs25.length,
      'relay acceptance sets sentAt but keeps hidden copy + proofs in outbox', JSON.stringify(out.map((r) => ({ sentAt: r.sentAt, n: r.proofs.length }))));
    ok(relay.length === 1 && relay[0].target === pass.to, 'delivery went to keeper Nostr key');
    const delivered = JSON.parse(relay[0].body);
    ok(typeof delivered.ack === 'string' && /^nprofile1/.test(delivered.ack) && typeof delivered.ackTok === 'string' && /^[0-9a-f]{64}$/.test(delivered.ackTok),
      'delivery carries ack nprofile and 64-hex ackTok for keeper confirmation', JSON.stringify({ ack: delivered.ack, hasTok: !!delivered.ackTok }));

    // Even after code expires + >7 days, unconfirmed copy MUST stay (Build 34 keeper compat!)
    const dayS = 86400;
    const oldOut = C.store('foxy.till.outbox', []);
    oldOut[0].exp = Math.floor(Date.now() / 1000) - 10 * dayS;
    C.storage.setItem('foxy.till.outbox', JSON.stringify(oldOut));
    // Trigger tillOutboxTidy by adding and checking
    C.W._tillOutboxAdd({ proofs: [{ id: 'x', amount: 1, C: '02' + 'ab'.repeat(32), secret: 'keep-test' }], mint: MINT, unit: 'sat', amount: 1, to: pass.to, passId: pass.id, exp: Math.floor(Date.now() / 1000) + dayS, hash: 'keep-probe' });
    out = C.store('foxy.till.outbox', []);
    ok(out.some((r) => r.hash === 'till-' + req.id && r.proofs.length === proofs25.length),
      'unconfirmed copy stays in outbox even >7 days after code expires (Build 34 keeper compat)');
    // Remove probe row
    C.storage.setItem('foxy.till.outbox', JSON.stringify(out.filter((r) => r.hash !== 'keep-probe')));

    // 2b: Leaving the till clears tillSession, shows ONLY "1 payment still to send" on HISTORY
    await C.W.tillLeave();
    await storeSettled(C);
    const sessAfterLeave = typeof C.W.tillSession === 'function' ? C.W.tillSession() : ['missing'];
    ok(Array.isArray(sessAfterLeave) && sessAfterLeave.length === 0,
      'leaving the till clears guest session history', JSON.stringify(sessAfterLeave));
    const pendCount = typeof C.W.tillPendingCount === 'function' ? C.W.tillPendingCount() : -1;
    ok(pendCount === 1, 'tillPendingCount() is 1 while keeper has not confirmed', String(pendCount));

    // Check guest HISTORY UI after session: NO sale rows, ONLY "1 payment still to send" (no amount/details)
    const { app: gApp } = makeApp(C.W, { history: [], histAll: [], histAllFor: [], till: null, screen: 'history' });
    const gHist = gApp.renderHistory({ s: gApp.state, sc: 'history' });
    ok(gHist.histGuestBannerShown === true && gHist.histGuestBanner === '1 payment still to send',
      'after session, guest HISTORY shows ONLY "1 payment still to send" with no amount', JSON.stringify({ shown: gHist.histGuestBannerShown, text: gHist.histGuestBanner }));
    ok(gHist.historyGroups.length === 0, 'guest HISTORY has zero sale rows');

    // Rejoining even by the same code starts with an EMPTY session
    await C.W.tillJoin(pass);
    const sessRejoin = typeof C.W.tillSession === 'function' ? C.W.tillSession() : ['missing'];
    ok(Array.isArray(sessRejoin) && sessRejoin.length === 0,
      'rejoining by the same code starts with an empty session', JSON.stringify(sessRejoin));
    await C.W.tillLeave();

    // Forged ack with wrong token MUST NOT erase the hidden copy
    const ackId = (C.store('foxy.till.outbox', [])[0] || {}).ackId || '';
    const badAck = await C.W._tillArrived(ackId, JSON.stringify({ tillAck: 1, id: delivered.id, tok: '0'.repeat(64) }));
    ok(badAck !== 'ack' && C.store('foxy.till.outbox', []).length === 1,
      'forged confirmation with wrong token is refused and keeps hidden copy', JSON.stringify({ badAck, len: C.store('foxy.till.outbox', []).length }));

    // 2c: Keeper (Build 35) receives the delivery -> takes 25 sats AND sends confirmation back!
    relay = [];
    const kGot = await K.W._tillArrived(pass.id, JSON.stringify(delivered));
    await storeSettled(K);
    await wait(40);
    ok(kGot === 'taken', 'keeper takes the 25-sat payment', kGot);
    const ackMsg = relay.find((m) => m.target === delivered.ack);
    ok(!!ackMsg, 'keeper sends confirmation to guest ack nprofile', JSON.stringify(relay.map((m) => m.target)));

    // Guest receives keeper's confirmation -> hidden copy ERASED!
    if (ackMsg) {
      const ackRes = await C.W._tillArrived(ackId, ackMsg.body);
      await storeSettled(C);
      ok(ackRes === 'ack', 'guest accepts valid keeper confirmation', ackRes);
    }
    ok(C.store('foxy.till.outbox', []).length === 0,
      'hidden copy is ERASED from guest outbox once keeper confirms', JSON.stringify(C.store('foxy.till.outbox', []).length));
    ok((typeof C.W.tillPendingCount === 'function' ? C.W.tillPendingCount() : -1) === 0,
      'tillPendingCount() drops to 0 after keeper confirms');
    const gHistAfter = gApp.renderHistory({ s: gApp.state, sc: 'history' });
    ok(gHistAfter.histGuestBannerShown === false,
      'after keeper confirms, "1 payment still to send" disappears from guest HISTORY');

    // 2e: Duplicate ecash still prevented by fingerprint even after outbox row is erased
    await C.W.tillJoin(pass);
    let dupErr = '';
    try { await C.W.tillTakeToken(send25.token); } catch (e) { dupErr = String((e && e.message) || e); }
    ok(/already/i.test(dupErr), 'duplicate ecash is still refused by fingerprint after outbox copy is erased', dupErr);
    await C.W.tillLeave();

    // 2f: Upgrade migration clears legacy forKeeper rows from foxy.cashu.log, keeps guest's own tips
    const M = walletPage(OTHER_WORDS);
    noBooks(M, 'synthetic log row for upgrade migration test');
    M.storage.setItem('foxy.cashu.log', JSON.stringify([
      { dir: 'in', sats: 14571, settled: true, state: 'success', memo: 'till', hash: 'legacy-sale-1', mint: MINT, till: true, who: 'cashier', forKeeper: true, at: new Date().toISOString() },
      { dir: 'in', sats: 4163, settled: true, state: 'success', memo: 'Tip', hash: 'guest-tip-1', mint: MINT, cid: true, at: new Date().toISOString() },
    ]));
    await M.W.connect(MINT);
    await storeSettled(M);
    const migLog = M.store('foxy.cashu.log', []);
    ok(!migLog.some((e) => e && e.hash === 'legacy-sale-1') && migLog.some((e) => e && e.hash === 'guest-tip-1'),
      'upgrade clears legacy forKeeper guest sale rows while keeping guest own tip row', JSON.stringify(migLog.map((e) => e.hash)));
  }

  /* ==========================================================================
   * PART 4: Review regressions (multi-part ack race, tillSinceFor, DELETE ALL)
   * ========================================================================== */
  console.log('\n4. Review regressions (multi-part ack, tillSinceFor, DELETE ALL DATA)');
  {
    // 4a. Multi-part delivery: Part 0 acked BEFORE Part 1 finishes sending -> row MUST stay until Part 1 is also acked
    const Cmp = walletPage(OTHER_WORDS);
    noBooks(Cmp, 'multi-part ack regression test');
    await Cmp.W.connect(MINT);
    const bigProofs = [];
    for (let i = 0; i < 110; i++) {
      bigProofs.push({ id: '00' + 'a'.repeat(14), amount: 1, secret: 'mp-' + i + '-' + 'x'.repeat(280), C: '02' + 'b'.repeat(64) });
    }
    const mpPassId = '1122334455667788';
    const mpRow = Cmp.W._tillOutboxAdd({
      proofs: bigProofs, mint: MINT, unit: 'sat', amount: 110, to: 'nprofile1' + 'q'.repeat(60),
      passId: mpPassId, exp: Math.floor(Date.now() / 1000) + 86400, hash: 'till-mp-1',
    });
    // Simulate relay failing right after Part 0 is sent (so Part 1 is NOT sent yet!)
    let sentCount = 0;
    const origPush = relay.push.bind(relay);
    relay = [];
    relayDown = false;
    relay.push = (x) => { sentCount += 1; if (sentCount === 1) relayDown = true; return origPush(x); };
    await Cmp.W.tillDeliver();
    relay.push = origPush;
    relayDown = false;

    const midRow = Cmp.store('foxy.till.outbox', []).find((r) => r.hash === 'till-mp-1') || {};
    ok(midRow.partsCount >= 2 && midRow.partsSent === 1 && !midRow.sentAt,
      'multi-part delivery persists partsCount before Part 0 leaves', JSON.stringify({ partsCount: midRow.partsCount, partsSent: midRow.partsSent, sentAt: midRow.sentAt }));

    const baseId = 'till:' + mpPassId + ':' + midRow.n;
    // Non-indexed baseId ack MUST be refused for a multi-part row
    const baseRef = await Cmp.W._tillArrived(midRow.ackId, JSON.stringify({ tillAck: 1, id: baseId, tok: midRow.ackTok }));
    ok(baseRef === 'refused' && Cmp.store('foxy.till.outbox', []).some((r) => r.hash === 'till-mp-1'),
      'non-indexed baseId ack is refused for a multi-part row', baseRef);

    // Part 0 acked before Part 1 is even sent -> row MUST STAY!
    const ack0 = await Cmp.W._tillArrived(midRow.ackId, JSON.stringify({ tillAck: 1, id: baseId + '.0', tok: midRow.ackTok }));
    ok(ack0 === 'ack' && Cmp.store('foxy.till.outbox', []).some((r) => r.hash === 'till-mp-1'),
      'acking Part 0 before Part 1 finishes does NOT erase the multi-part outbox row', ack0);

    // Finish sending remaining parts, then ack Part 1 (and any further parts) -> row ERASED!
    await Cmp.W.tillDeliver();
    const afterRow = Cmp.store('foxy.till.outbox', []).find((r) => r.hash === 'till-mp-1') || {};
    const totalP = Number(afterRow.partsCount) || 2;
    for (let k = 1; k < totalP; k++) {
      await Cmp.W._tillArrived(afterRow.ackId, JSON.stringify({ tillAck: 1, id: baseId + '.' + k, tok: afterRow.ackTok }));
    }
    ok(!Cmp.store('foxy.till.outbox', []).some((r) => r.hash === 'till-mp-1'),
      'multi-part outbox row is erased only once all parts are confirmed');

    // 4b. tillSinceFor covers older unconfirmed guest outbox rows on a guest phone with no keeper passes
    await wait(30);
    const fourDaysMs = 4 * 86400 * 1000;
    const oldAtMs = Date.now() - fourDaysMs;
    Cmp.storage.setItem('foxy.till.outbox', JSON.stringify([{
      n: 1, passId: mpPassId, to: 'nprofile1' + 'q'.repeat(60), mint: MINT, unit: 'sat', amount: 10,
      proofs: [{ id: '00' + 'a'.repeat(14), amount: 10, secret: 'since-1', C: '02' + 'b'.repeat(64) }],
      hash: 'till-since-1', exp: Math.floor(Date.now() / 1000) + 86400, at: oldAtMs, sentAt: oldAtMs + 1000, tries: 1,
      ackId: 'aabbccddeeff0011', ackTo: 'nprofile1' + 'p'.repeat(60), ackTok: 'c'.repeat(64),
    }]));
    ok(Cmp.W.txSeen('till-since-1') === true && Cmp.W.txSeen('till-nope-99') === false,
      'txSeen finds guest till rows in tillOutbox/tillSession even when absent from foxy.cashu.log');
    Cmp.said.since.length = 0;
    await Cmp.W.tillListen();
    const askedSince = Cmp.said.since[Cmp.said.since.length - 1] || 0;
    const nowS = Math.floor(Date.now() / 1000);
    // Must reach back at least 4 days + 2 days NIP-59 backdating (i.e. <= nowS - 5.5 days), not just nowS - 2 days
    ok(askedSince > 0 && askedSince <= Math.floor(oldAtMs / 1000) - 86400,
      'tillListen covers older unconfirmed guest outbox rows in since', JSON.stringify({ askedSince, oldAtS: Math.floor(oldAtMs / 1000), nowS }));

    // 4c. DELETE ALL DATA warns when tillPendingCount() > 0 (no amounts/details) and omits when 0
    const { app: dApp1 } = makeApp({ tillPendingCount: () => 2, _sentTokens: () => [] });
    const w2 = dApp1.tillPendingWords();
    ok(/till payments.*confirmed by the keeper/i.test(w2) && !/\b2\b/.test(w2) && !/sat|\$/i.test(w2),
      'DELETE ALL DATA warns about unconfirmed till payments with no amounts or details', w2);
    const { app: dApp0 } = makeApp({ tillPendingCount: () => 0, _sentTokens: () => [] });
    ok(dApp0.tillPendingWords() === '', 'DELETE ALL DATA omits till warning when tillPendingCount is 0');

    // 4d. Internal helpers referenced for affected-suites map
    const w00 = fs.readFileSync(path.join(ROOT, 'build', 'wallet', '00-header-and-mint-errors.js'), 'utf8');
    const w08c = fs.readFileSync(path.join(ROOT, 'build', 'wallet', '08c-units.js'), 'utf8');
    const w08d = fs.readFileSync(path.join(ROOT, 'build', 'wallet', '08d-till.js'), 'utf8');
    const tillSyms = [
      'TILL_RESEND_EVERY_MS', 'TILL_RESEND_FIRST_MS', 'tillAckArrived', 'tillAckHex', 'tillArrived', 'tillCashierNow',
      'tillDeliverAll', 'tillFpAdd', 'tillFpRows', 'tillFpSeen', 'tillHasAckWait', 'tillLeaveOnce', 'tillLegacyLogPrune',
      'tillListenNow', 'tillNextResendAt', 'tillOnRoute', 'tillRetryArm', 'tillSendAck', 'tillSessionAmend',
      'tillSessionClear', 'tillSessionRows', 'tillTake',
    ];
    ok(w00.includes('tillSeenFp') && w08c.includes('invoiceRowRetire') && tillSyms.every((s) => w08d.includes(s)),
      'pending/guest-till wallet helpers present in 00/08c/08d');
  }

  /* ==========================================================================
   * PART 5: Unconfirmed resend loop, post-leave ack listen, and stranded stop
   * ========================================================================== */
  console.log('\n5. Unconfirmed resend, post-leave ack listen, and stranded stop');
  {
    const K5 = walletPage(PHONE_WORDS);
    const C5 = walletPage(OTHER_WORDS);
    const P5 = walletPage(PAYER_WORDS);
    noBooks(K5, 'resend test keeper');
    noBooks(C5, 'resend test guest');
    noBooks(P5, 'resend test payer');
    C5.W._tillResendFirstMs = 50;
    C5.W._tillResendEveryMs = 70;
    await K5.W.connect(MINT);
    await C5.W.connect(HOME);
    await P5.W.connect(MINT);
    await K5.W.primeLocks();
    await P5.W.primeLocks();

    const pInv = await P5.W.invoice(500, '');
    await P5.W.claim(pInv.hash);
    await storeSettled(P5);

    const made = await K5.W.tillPassMake({ unit: 'sat' });
    const pass = K5.W.tillDecode(made.text);
    await C5.W.tillJoin(pass);

    const reqText = C5.W.paymentRequest(40, { unit: 'sat', lockPub: pass.lock });
    const req = C5.W.decodeRequest(reqText);
    const send40 = await P5.W.sendToken(40, { unit: 'sat', lockTo: req.lockTo });
    const proofs40 = proofsOf(P5, send40.token);

    // 5a: Initial send accepted by relay, but relay drops it (keeper never gets it)
    relay = [];
    await C5.W._requestPaid(bodyFor(req.id, proofs40), 'r1', '');
    await storeSettled(C5);
    await wait(30);
    const firstMsgs = relay.filter((m) => m.target === pass.to);
    ok(firstMsgs.length === 1, 'initial delivery accepted by relay once', String(firstMsgs.length));
    const firstBody = JSON.parse(firstMsgs[0].body);

    // Guest leaves the till BEFORE keeper gets it or confirms
    C5.said.open.length = 0;
    await C5.W.tillLeave();
    await storeSettled(C5);
    const outAfterLeave = C5.store('foxy.till.outbox', []);
    const ackId5 = (outAfterLeave[0] || {}).ackId || '';
    ok(!!ackId5 && C5.said.open.some((ids) => Array.isArray(ids) && ids.indexOf(ackId5) >= 0),
      'after leaving the till, guest opens tillInboxOpen on its unconfirmed ackId', JSON.stringify({ ackId5, opens: C5.said.open }));

    // 5b: First resend fires after _tillResendFirstMs with the EXACT same id and ackTok
    await wait(80);
    const afterFirstResend = relay.filter((m) => m.target === pass.to);
    ok(afterFirstResend.length >= 2, 'unconfirmed delivery is resent after the first resend interval', String(afterFirstResend.length));
    const resentBody = JSON.parse(afterFirstResend[1].body);
    ok(resentBody.id === firstBody.id && resentBody.ackTok === firstBody.ackTok && resentBody.ack === firstBody.ack,
      'resend uses the exact same id, ack, and ackTok', JSON.stringify({ idSame: resentBody.id === firstBody.id, tokSame: resentBody.ackTok === firstBody.ackTok }));
    const boxMid = C5.W.tillOutbox();
    ok(boxMid.length === 1 && boxMid[0].resends >= 1 && boxMid[0].lastSentAt >= boxMid[0].sentAt,
      'tillOutbox tracks resends count and lastSentAt', JSON.stringify(boxMid[0]));

    // 5c: Keeper receives the resent copy -> takes it ONCE; a second copy hits "taken already" and STILL confirms
    relay = [];
    const kBalBefore = await K5.W.balanceSats();
    const take1 = await K5.W._tillArrived(pass.id, JSON.stringify(resentBody));
    await storeSettled(K5);
    await wait(30);
    const kBalAfter1 = await K5.W.balanceSats();
    const ack1 = relay.find((m) => m.target === resentBody.ack);
    ok(take1 === 'taken' && kBalAfter1 - kBalBefore === 40 && !!ack1,
      'keeper takes resent delivery once (+40 sats) and sends confirmation', JSON.stringify({ take1, delta: kBalAfter1 - kBalBefore, hasAck: !!ack1 }));

    relay = [];
    const take2 = await K5.W._tillArrived(pass.id, JSON.stringify(resentBody));
    await storeSettled(K5);
    await wait(30);
    const kBalAfter2 = await K5.W.balanceSats();
    const ack2 = relay.find((m) => m.target === resentBody.ack);
    ok(take2 === 'seen' && kBalAfter2 === kBalAfter1 && !!ack2,
      'keeper receiving duplicate resend reports seen, does NOT take twice, and still confirms', JSON.stringify({ take2, bal: kBalAfter2, hasAck: !!ack2 }));

    // 5d: Guest (already left the till) receives the confirmation -> copy erased, tillPendingCount -> 0
    const ackRes5 = await C5.W._tillArrived(ackId5, ack2.body);
    await storeSettled(C5);
    ok(ackRes5 === 'ack' && C5.store('foxy.till.outbox', []).length === 0 && C5.W.tillPendingCount() === 0,
      'confirmation arriving after cashier left the till is heard and erases the hidden copy', JSON.stringify({ ackRes5, left: C5.store('foxy.till.outbox', []).length }));

    // 5e: Build 34 keeper (never confirms) past TILL_LISTEN_AFTER_MS -> marked stranded and STOPS resending
    const dayS = 86400;
    C5.W._tillOutboxAdd({
      proofs: [{ id: '00' + 'a'.repeat(14), amount: 15, C: '02' + 'cd'.repeat(32), secret: 'b34-stranded-1' }],
      mint: MINT, unit: 'sat', amount: 15, to: pass.to, passId: pass.id,
      exp: Math.floor(Date.now() / 1000) - 8 * dayS, hash: 'till-b34-stranded',
    });
    // Simulate a row that was already sent once (sentAt set) to a Build 34 keeper
    const b34Rows = C5.store('foxy.till.outbox', []);
    b34Rows[0].sentAt = Date.now() - 9 * dayS * 1000;
    b34Rows[0].lastSentAt = b34Rows[0].sentAt;
    C5.storage.setItem('foxy.till.outbox', JSON.stringify(b34Rows));

    relay = [];
    await C5.W.tillDeliver();
    await wait(120);
    const afterStranded = C5.store('foxy.till.outbox', []);
    ok(afterStranded.length === 1 && afterStranded[0].stranded === true && relay.length === 0,
      'past TILL_LISTEN_AFTER_MS, unconfirmed row is marked stranded and stops resending (0 deliveries)',
      JSON.stringify({ len: afterStranded.length, stranded: afterStranded[0] && afterStranded[0].stranded, sends: relay.length }));
    ok(C5.W.tillPendingCount() === 1,
      'stranded Build 34 row stays in outbox and keeps tillPendingCount() === 1', String(C5.W.tillPendingCount()));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.error(e); process.exit(1); });
