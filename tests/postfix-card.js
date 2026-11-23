'use strict';
/* postfix-card.js — the card items of the 2026-11-23 post-fix audit (build 3).
 *
 *     node tests/postfix-card.js
 *
 *   CRD-C3 3a  a WITHDRAW cut short: the sheet that comes back by itself and TAP CARD send the PIN to the card it began on
 *              (`only`), through the flow's ActiveCardFlow, never with no card named
 *   CRD-C3 3b  VIEW AS GUEST and CONNECT TO PHONE name their card, and the wallet refuses another before its PIN goes to it
 *   CRD-C3     a TRANSFER's TAP CARD after a cut writes to the card it began on, even with another card's screen up by then
 *   7e315e1a   an owner's write with nothing owed after CLEAR_SPENT says the places it freed
 *   CRD-L3     the currency a card's flow chose is not left for another card shown next
 */
const { funded, newCard, binaryLoad } = require('./flashcard-kit');
const ui = require('./flashcard-ui-kit');
const { appOn, until, settle } = ui;

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const H = await funded({ feePpk: 0 }, 30000);
  const a = appOn(H);
  a.satUsd = () => 0.00064;
  a.cardFlowBusy = () => false;
  a.cardTapOver = () => '';
  const c = newCard(H); c.tap(); await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
  const other = newCard(H); other.tap(); await H.W.cardSetUp(other, { pin: '1234', recoverable: true });
  const open = async () => {
    H.nfc = c; c.tap();
    a.setState({ screen: 'home', stack: [], fc: null });
    a.goFlashcard();
    await until('the card read', () => a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
    await settle();
  };
  const realWd = H.W.cardWithdraw, realTap = a.fcTap, realApprove = a.fcApprove, realFailed = a.fcFailed;
  const stub = () => { a.fcTap = (opt, work) => Promise.resolve().then(() => work({ one: {} }, () => {}, () => {})); a.fcApprove = () => Promise.resolve(); a.fcFailed = () => {}; };
  const unstub = () => { a.fcTap = realTap; a.fcApprove = realApprove; a.fcFailed = realFailed; };
  const clearCards = async () => { while (a._blockedEl) { a.dismissCard(a._blockedKind); await settle(); } };

  // ---- 3a: a withdrawal cut short ----
  const calls = [];
  let mode = 'A';
  await open(); stub();
  H.W.cardWithdraw = function (link, o) {
    calls.push({ mode, only: o && o.only, pin: o && o.pin });
    if (calls.filter((x) => x.mode === mode).length === 1) {
      return Promise.reject(Object.assign(new Error('partial'), { card: 'partial', sats: 300, amount: 300, unit: 'sat', left: 200 }, mode === 'B' ? { sheetClosed: true } : {}));
    }
    return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' }));
  };
  a.fcWithdrawRun(500, '1234');
  await settle(); await wait(2700); await settle();
  const A = calls.filter((x) => x.mode === 'A');
  ok(A.length === 2 && A[0].only === c.key && A[1].only === c.key,
     '3a: the sheet that comes back by itself sends the PIN to the card the withdrawal began on', JSON.stringify(A.map((x) => !!x.only && x.only === c.key)));
  await clearCards();
  unstub(); await open(); stub();
  mode = 'B';
  a.fcWithdrawRun(500, '1234');
  await settle();
  if (a._blockedEl && /fc-part/.test(String(a._blockedKind))) { ui.card(a).press('TAP CARD'); await settle(); }
  const B = calls.filter((x) => x.mode === 'B');
  ok(B.length === 2 && B[0].only === c.key && B[1].only === c.key, '3a: TAP CARD after a cut sends the PIN to that card alone',
     JSON.stringify(B.map((x) => !!x.only && x.only === c.key)));
  // a newer card flow: the old one's sheet does not come back by itself
  await clearCards();
  unstub(); await open(); stub();
  mode = 'C';
  a.fcWithdrawRun(500, '1234');
  await settle();
  a.fcFlowStart('9999');
  await wait(2700); await settle();
  ok(calls.filter((x) => x.mode === 'C').length === 1, '3a: a withdrawal a newer card flow replaced does not tap again by itself');
  H.W.cardWithdraw = realWd;
  await clearCards();

  // ---- 3b: guest and tie name their card; the wallet refuses another ----
  unstub(); await open(); stub();
  const seen = {};
  const realG = H.W.cardGuestLook, realC = H.W.cardClaim;
  H.W.cardGuestLook = (l, o) => { seen.guest = o && o.only; return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
  H.W.cardClaim = (l, o) => { seen.tie = o && o.only; return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
  a.fcGuestRun('1234'); a.fcTieRun('1234');
  await settle();
  H.W.cardGuestLook = realG; H.W.cardClaim = realC;
  ok(seen.guest === c.key && seen.tie === c.key, '3b: VIEW AS GUEST and CONNECT TO PHONE name the card on the screen', JSON.stringify(seen).length + '');
  unstub();
  const verifies = (k, from) => k.sent.slice(from).filter((x) => x.slice(2, 4) === '40').length;
  for (const [name, fn] of [['cardGuestLook', (o) => H.W.cardGuestLook(other, o)], ['cardClaim', (o) => H.W.cardClaim(other, o)]]) {
    H.nfc = other; other.tap();
    const at = other.sent.length;
    const e = await fn({ pin: '1234', only: c.key }).then(() => 'went on', (x) => x && (x.card || x.message));
    ok(e === 'wrong-card' && verifies(other, at) === 0, '3b: ' + name + ' refuses another card before its PIN goes to it', e);
  }

  // ---- move: TAP CARD after a TRANSFER's cut writes to the card it began on ----
  await open();
  const writes = [];
  const realW = H.W.cardWrite, realVisit = H.W.cardVisit;
  H.W.cardWrite = (l, o) => { writes.push(o && o.only); return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
  H.W.cardVisit = () => Promise.resolve({ end: () => Promise.resolve() });
  stub();
  const flow = a.fcFlowStart('1234', c.key);
  a.fcMoveCut({ to: 'https://m2.test', from: 'https://m.test' }, Object.assign(new Error('owed'), { stage: 'owed' }), '1234', flow);
  await settle();
  // another card's screen comes up before TAP CARD
  a.setState({ fc: Object.assign({}, a.state.fc, { key: other.key }) });
  if (a._blockedEl && /fc-move-tap/.test(String(a._blockedKind))) { ui.card(a).press('TAP CARD'); await settle(); }
  ok(writes.length === 1 && writes[0] === c.key, 'move: TAP CARD writes to the card the TRANSFER began on, not the one on the screen',
     JSON.stringify(writes.map((k) => k === c.key ? 'that card' : k === other.key ? 'the other' : String(k))));
  H.W.cardWrite = realW; H.W.cardVisit = realVisit;
  unstub();
  await clearCards();
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build/wallet/21a-flashcard.js'), 'utf8');
  const i = src.indexOf('    cardTransfer: function');
  ok(/FoxyWallet\.cardWrite\(link, Object\.assign\([\s\S]{0,300}only: onlyKey/.test(src.slice(i, src.indexOf('\n    },', i))),
     'move: the TRANSFER\'s own write after the crossing names its card');

  // ---- CRD-L3: the currency a flow chose stays with its card ----
  await open();
  const raw = a._fcCard;
  a._fcFlowUnit = 'usd';
  a.fcShow(Object.assign({}, raw));
  ok(a._fcFlowUnit === 'usd', 'CRD-L3: the same card shown again keeps the currency its flow chose');
  a.fcShow(Object.assign({}, raw, { key: other.key }));
  ok(a._fcFlowUnit === null, 'CRD-L3: another card shown lets it go');
  a._fcFlowUnit = 'usd';
  a.fcGone();
  ok(a._fcFlowUnit === null, 'CRD-L3: and so does the card going');

  // ---- 7e315e1a: a write with nothing owed after CLEAR_SPENT ----
  for (const version of ['3.0', '3.1']) {
    const H2 = await funded({}, 120000);
    const k = newCard(H2, undefined, { version });
    await H2.W.cardSetUp(k, { pin: '1234', recoverable: true });
    k.tap(); await H2.W.cardAdd(k, { sats: 2000, owner: true, pin: '1234' });
    k.tap(); await H2.W.cardWithdraw(k, { sats: 512, pin: '1234' });
    k.tap(); k.sent.length = 0;
    const r = await H2.W.cardWrite(k, { owner: true, pin: '1234' }).then((x) => x, () => null);
    const clearSent = k.sent.some((x) => x.slice(2, 4) === '31');
    k.tap();
    const fresh = (await H2.W.cardLook(k, { mine: true, short: true })).info;
    const ans = r && r.card && r.card.info;
    ok(clearSent && ans && ans.spent === fresh.spent && ans.empty === fresh.empty,
       '7e315e1a (' + version + '): the write says the places CLEAR_SPENT freed',
       'answered spent ' + (ans && ans.spent) + ', card says ' + fresh.spent);
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e && e.stack); process.exit(1); });
