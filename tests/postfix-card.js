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
 *   M3 + C3    RENEW, RESET, WITHDRAW ALL and TRANSFER (two taps, build 3 merge): second taps and TAP AGAIN go to the card the flow began on
 *   review 3   RESET, TRANSFER and its resume take their card as the PIN pad opens
 *   review 2   PUT ON CARD under the PIN for money owed to the card on the screen names that card, from every way in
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
  /* The TRANSFER is two taps (M3): the wallet's `cardTransfer` writes nothing and resolves `write: true`; the app's second tap
   * (`fcMoveRun`) writes under the TRANSFER's ActiveCardFlow, so it names the card the money came off (CRD-C3). */
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build/wallet/21a-flashcard.js'), 'utf8');
  const i = src.indexOf('    cardTransfer: function');
  ok(!/FoxyWallet\.cardWrite\(/.test(src.slice(i, src.indexOf('\n    },', i))) && /write: true/.test(src.slice(i, src.indexOf('\n    },', i))),
     'move: the TRANSFER\'s first tap writes nothing; the second tap is the caller\'s');
  const app = require('fs').readFileSync(require('path').join(__dirname, '..', 'build/app/26f-flashcard.js'), 'utf8');
  const j = app.indexOf('  fcMoveRun(pin, flow) {');
  const run = app.slice(j, app.indexOf('\n  }\n', j));
  ok(j > 0 && /const wf = f\.card \? f :/.test(run) && /this\.fcMoveWrite\(m\.to, pin, wf,/.test(run) && /this\.fcMoveWrite\(m\.to, p, pf \|\| wf\)/.test(run)
       && /this\.fcMoveRun\(pin, f\)/.test(run),
     'move: the TRANSFER\'s second tap, its TAP CARD and its TAP AGAIN carry the flow that named its card');

  // ---- the two-tap flows (M3) under the ActiveCardFlow: second taps and TAP AGAIN go to the card the flow began on ----
  const toOther = () => a.setState({ fc: Object.assign({}, a.state.fc || {}, { key: other.key }) });
  const pressOn = async (kind, label) => { if (a._blockedEl && kind.test(String(a._blockedKind))) { ui.card(a).press(label); await settle(); } };
  const checkFirst = () => Promise.reject(Object.assign(new Error('check first'), { card: 'check-first', checking: Promise.resolve() }));
  const twoTap = [
    ['RENEW', 'cardRenew', () => a.fcRenewRun(a.state.fc, '1234')],
    ['RESET', 'cardEmptyAndReset', () => a.fcResetRun('1234')],
    ['WITHDRAW ALL', 'cardWithdraw', () => a.fcWithdrawRun(0, '1234')],
  ];
  for (const [name, fn, go] of twoTap) {
    await clearCards(); unstub(); await open(); stub();
    const realFn = H.W[fn];
    const asked = [];
    H.W[fn] = (l, o) => { asked.push({ only: o && o.only, pin: o && o.pin }); return asked.length === 1 ? checkFirst() : Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
    go();
    await settle(); await settle();
    toOther();
    await pressOn(/fc-check-first/, 'TAP CARD');
    H.W[fn] = realFn;
    ok(asked.length === 2 && asked.every((x) => x.only === c.key && x.pin === '1234'),
       name + ': TAP AGAIN after check-first sends the PIN to the card the flow began on, not the one on the screen by then',
       JSON.stringify(asked.map((x) => x.only === c.key ? 'that card' : x.only === other.key ? 'the other' : String(x.only))));
  }
  // RENEW's second tap, with another card's screen up by then
  await clearCards(); unstub(); await open(); stub();
  {
    const realR = H.W.cardRenew, realW2 = H.W.cardWrite;
    const wr = [];
    H.W.cardRenew = () => { toOther(); return Promise.resolve({ write: true, card: { key: c.key }, owed: [{ amount: 100 }], amount: 100, unit: 'sat' }); };
    H.W.cardWrite = (l, o) => { wr.push(o && o.only); return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
    a.fcRenewRun(a.state.fc, '1234');
    await settle(); await settle();
    H.W.cardRenew = realR; H.W.cardWrite = realW2;
    ok(wr.length >= 1 && wr.every((k) => k === c.key), 'RENEW: its second tap writes to the card it began on', JSON.stringify(wr.map((k) => k === c.key ? 'that card' : String(k))));
  }
  // TRANSFER's own second tap cancelled, another card's screen up, then TAP CARD
  await clearCards(); unstub(); await open(); stub();
  {
    const realT = H.W.cardTransfer, realW2 = H.W.cardWrite, realV = H.W.cardVisit;
    const wr = [];
    H.W.cardTransfer = () => Promise.resolve({ write: true, card: { key: c.key }, visit: { end: () => Promise.resolve() }, owed: [], lands: 100, unit: 'sat', toUnit: 'sat' });
    H.W.cardWrite = (l, o) => { wr.push(o && o.only); return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
    H.W.cardVisit = () => Promise.resolve({ end: () => Promise.resolve() });
    a.setState({ fcMove: { to: 'https://m2.test', from: 'https://m.test', have: 100, sats: 100, unit: 'sat', quote: { fee: 0 }, resume: true } });
    a.fcMoveRun('1234');
    await settle(); await settle();
    toOther();
    await pressOn(/fc-move-tap/, 'TAP CARD');
    H.W.cardTransfer = realT; H.W.cardWrite = realW2; H.W.cardVisit = realV;
    ok(wr.length === 2 && wr.every((k) => k === c.key), 'TRANSFER: its second tap and TAP CARD after it write to the card it began on',
       JSON.stringify(wr.map((k) => k === c.key ? 'that card' : k === other.key ? 'the other' : String(k))));
    if (a._fcMoveHeld) a._fcMoveHeld.end();
  }
  // the TRANSFER's second tap with another card held: the wallet refuses it `wrong-card` and no VERIFY goes to it (review 2026-11-23, item 1)
  await clearCards(); unstub(); await open(); stub();
  {
    const realT = H.W.cardTransfer, realW2 = H.W.cardWrite, realV = H.W.cardVisit;
    const got = [];
    H.W.cardTransfer = () => Promise.resolve({ write: true, card: { key: c.key }, visit: { end: () => Promise.resolve() }, owed: [], lands: 100, unit: 'sat', toUnit: 'sat' });
    H.W.cardVisit = () => Promise.resolve({ end: () => Promise.resolve() });
    H.W.cardWrite = (l, o) => {
      // the card held for the second tap is the other one
      H.nfc = other; other.tap();
      const at = other.sent.length;
      return realW2(other, o).then(() => { got.push({ e: 'went on', v: verifies(other, at) }); throw Object.assign(new Error('stop'), { card: 'cancelled' }); },
        (x) => { got.push({ e: (x && (x.card || x.message)), v: verifies(other, at) }); throw Object.assign(new Error('stop'), { card: 'cancelled' }); });
    };
    a.setState({ fcMove: { to: 'https://m2.test', from: 'https://m.test', have: 100, sats: 100, unit: 'sat', quote: { fee: 0 }, resume: true } });
    a.fcMoveRun('1234');
    await settle(); await settle(); await settle();
    H.W.cardTransfer = realT; H.W.cardWrite = realW2; H.W.cardVisit = realV;
    ok(got.length >= 1 && got[0].e === 'wrong-card' && got[0].v === 0, 'TRANSFER: its second tap with another card held is refused wrong-card, and no VERIFY goes to it', JSON.stringify(got));
    if (a._fcMoveHeld) a._fcMoveHeld.end();
    H.nfc = c;
  }
  // FINISH THIS CHANGE and GIVE UP THIS CHANGE: TRY AGAIN goes to the card the flow began on (review 2026-11-23, item 2)
  for (const [name, fn, go] of [['FINISH THIS CHANGE', 'cardMend', () => a.fcMendRun('1234')],
                                ['GIVE UP THIS CHANGE', 'cardGiveUp', () => a.fcGiveUpRun({ number: 1, B_: '02' + '11'.repeat(32), amount: 30, unlisted: true }, '1234')]]) {
    await clearCards(); unstub(); await open(); stub();
    const realFn = H.W[fn];
    const asked = [];
    let again = null;
    a.fcFailed = (e, opt) => { again = opt && opt.again; };
    H.W[fn] = (l, o) => { asked.push(o && o.only); return Promise.reject(Object.assign(new Error('stop'), { card: 'gone' })); };
    go();
    await settle();
    toOther();
    if (again) { again(); await settle(); }
    H.W[fn] = realFn;
    ok(asked.length === 2 && asked.every((k) => k === c.key), name + ': TRY AGAIN sends the PIN to the card the flow began on',
       JSON.stringify(asked.map((k) => k === c.key ? 'that card' : k === other.key ? 'the other' : String(k))));
  }
  await clearCards(); unstub();

  /* ---- PUT ON CARD under the PIN, for money owed to the card on the screen (review of the post-fix follow-ups, 2): every way in
   * (the card's owed note, TAP CARD on NOT PAID, YOUR CARD HAS MONEY WAITING, HISTORY's row, the history detail's TAP CARD, the
   * refusals' TAP CARD) names that card (`only`), so the PIN typed for it never goes to another card held up ---- */
  await open();
  {
    const realOwed = H.W.cardOwed, realW2 = H.W.cardWrite, realAsk = a.fcAskPin, realPinFirst = a.fcCardPinFirst;
    const here = String(H.W.mintUrl || '').replace(/\/+$/, '');
    const rows = [{ card: c.key, key: c.key, kind: 'load', amount: 100, sats: 100, unit: 'sat', mint: here, out: true }];
    H.W.cardOwed = () => rows.slice();
    a.fcCardPinFirst = () => true;
    let pads = 0;
    a.fcAskPin = (o, then) => { pads += 1; then('1234'); };
    const got = [];
    H.W.cardWrite = (l, o) => { got.push({ only: o && o.only, pin: o && o.pin }); return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
    a.fcFailed = () => {};
    const ways = [
      ['the owed note on the card\'s screen', () => a.fcWriteAsk({})],
      ['TAP CARD on NOT PAID', () => a.fcOutWrite()],
      ['YOUR CARD HAS MONEY WAITING', () => { if (a.fcMoneyWaiting && a.fcMoneyWaiting()) ui.card(a).press('TAP CARD'); else a.fcWriteAsk({}); }],
      ['HISTORY\'s row', () => a.fcHistWrite()],
    ];
    for (const [name, go] of ways) {
      await clearCards();
      a.setState({ screen: 'flashcard' });
      got.length = 0; pads = 0;
      go();
      await settle(); await settle();
      ok(pads === 1 && got.length >= 1 && got.every((x) => x.only === c.key && x.pin === '1234'),
         'PUT ON CARD: ' + name + ' sends the PIN to the card on the screen alone',
         JSON.stringify(got.map((x) => x.only === c.key ? 'that card' : String(x.only))));
    }
    // with another card held up, the wallet refuses it before the PIN goes to it
    await clearCards();
    H.W.cardWrite = (l, o) => {
      H.nfc = other; other.tap();
      const at = other.sent.length;
      return realW2(other, o).then(() => { got.push({ e: 'went on', v: verifies(other, at) }); throw Object.assign(new Error('stop'), { card: 'cancelled' }); },
        (x) => { got.push({ e: (x && (x.card || x.message)), v: verifies(other, at) }); throw Object.assign(new Error('stop'), { card: 'cancelled' }); });
    };
    got.length = 0;
    a.setState({ screen: 'flashcard' });
    a.fcWriteAsk({});
    await settle(); await settle(); await settle();
    ok(got.length >= 1 && got[0].e === 'wrong-card' && got[0].v === 0, 'PUT ON CARD: another card held up is refused wrong-card, and no VERIFY goes to it', JSON.stringify(got));
    H.nfc = c;
    // the history detail's TAP CARD names the card its row is owed to, whatever card's screen was up last
    const hist = require('fs').readFileSync(require('path').join(__dirname, '..', 'build/app/26-render-history-and-contacts.js'), 'utf8');
    ok(/txCardTap: \(\) => \{ if \(this\.fcWriteAsk\) this\.fcWriteAsk\(tx\.card \? \{ only: tx\.card \} : \{\}\); \}/.test(hist),
       'PUT ON CARD: the history detail\'s TAP CARD names its row\'s card');
    got.length = 0;
    H.W.cardWrite = (l, o) => { got.push({ only: o && o.only }); return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
    await clearCards();
    a.setState({ screen: 'history' });
    a.fcWriteAsk({ only: other.key });
    await settle(); await settle();
    ok(got.length >= 1 && got.every((x) => x.only === other.key), 'PUT ON CARD: a card already named is kept, not the screen\'s', JSON.stringify(got.map((x) => x.only === other.key ? 'named' : String(x.only))));
    H.W.cardOwed = realOwed; H.W.cardWrite = realW2; a.fcAskPin = realAsk; a.fcCardPinFirst = realPinFirst; a.fcFailed = realFailed;
    await clearCards();
  }

  /* ---- RESET, TRANSFER and a TRANSFER taken up again take their card when the PIN is asked, not when it is typed (review of the post-fix
   * follow-ups, 3): another card's screen coming up while the pad is open does not move the PIN to that card ---- */
  for (const [name, fn, go] of [
    ['RESET', 'cardEmptyAndReset', () => { a.setState({ fc: Object.assign({}, a.state.fc, { locked: true }) }); a.fcResetGo(); }],
    ['TRANSFER', 'cardTransfer', () => { a.setState({ fcMove: { to: 'https://m2.test', from: 'https://m.test', have: 100, sats: 100, unit: 'sat', quote: { fee: 0 } } }); a.fcMoveGo(); }],
    ['TRANSFER taken up again', 'cardTransfer', () => {
      const realT = H.W.cardTransfers;
      H.W.cardTransfers = () => ({ [c.key]: { from: 'https://m.test', to: 'https://m2.test', unit: 'sat', amount: 100, stage: 'paid', land: 100 } });
      a.fcMoveResume();
      H.W.cardTransfers = realT;
    }],
  ]) {
    await clearCards(); unstub(); await open(); stub();
    const realFn = H.W[fn], realPinOr = a.fcPinOr, realOff = a.offlineNow, realBusy = a.refuseSwitchWhileBusy;
    a.offlineNow = () => false; a.refuseSwitchWhileBusy = () => false;
    let typed = null;
    a.fcPinOr = (o, then) => { typed = then; };
    const asked = [];
    H.W[fn] = (l, o) => { asked.push(o && o.only); return Promise.reject(Object.assign(new Error('stop'), { card: 'cancelled' })); };
    go();
    await settle();
    // the pad is up; another card's screen comes up behind it (`fcShow` from a read), and only then is the PIN typed
    toOther();
    if (typed) typed('1234');
    await settle(); await settle();
    H.W[fn] = realFn; a.fcPinOr = realPinOr; a.offlineNow = realOff; a.refuseSwitchWhileBusy = realBusy;
    ok(!!typed && asked.length >= 1 && asked.every((k) => k === c.key), name + ': the PIN goes to the card on the screen when it was asked for',
       JSON.stringify(asked.map((k) => k === c.key ? 'that card' : k === other.key ? 'the other' : String(k))));
    a.setState({ fcMove: null });
  }
  await clearCards(); unstub();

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
