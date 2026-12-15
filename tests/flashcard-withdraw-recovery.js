'use strict';
/* flashcard-withdraw-recovery.js — card withdrawal interrupted as the card signs,
 * dedicated signature-recovery PIN tap, refund pieces on file for RESTORE LOST CARD,
 * and rebuilding a card's file on a phone restored from the twelve words.
 *
 *     FOXY_CARD_VERSION=3.2 node tests/flashcard-withdraw-recovery.js
 */
const { funded, newCard, settle, wordFirst, CARD_V, MINT } = require('./flashcard-kit');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const bal = (c) => c.W.balanceSats();
const swaps = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.swaps') || '[]');
const owed = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.owed') || '[]');

function later(ctxs, ms) {
  const list = Array.isArray(ctxs) ? ctxs : [ctxs];
  const reals = list.map((c) => [c, c.window.Date.now.bind(c.window.Date)]);
  const origNow = Date.now.bind(Date);
  reals.forEach(([c, real]) => { c.window.Date.now = () => real() + ms; });
  Date.now = () => origNow() + ms;
  return () => { reals.forEach(([c, real]) => { c.window.Date.now = real; }); Date.now = origNow; };
}

(async () => {
  console.log('# card version:', CARD_V);

  // ---- Part 1: Interrupted partial withdrawal is marked lift and swapped into phone on next withdrawal ----
  {
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    const phoneBefore = await bal(H);

    card.tap();
    card.loseSignature(1);
    const err = await H.W.cardWithdraw(card, { sats: 700, pin: '1234' }).then(() => null, (e) => e);
    ok(!!err && err.card === 'interrupted' && err.askBack === true && err.key === card.key,
       'Part 1: interrupted partial withdrawal throws askBack interrupted error',
       err ? JSON.stringify({ card: err.card, askBack: err.askBack, key: !!err.key }) : 'no error');
    const sw = swaps(H).filter((r) => r && r.asked && r.asked.card === card.key);
    ok(sw.length === 1 && sw[0].asked.lift === true,
       'Part 1: CARD_SWAPS marks the interrupted partial withdrawal with lift: true',
       JSON.stringify(sw.map((r) => ({ id: r.id, lift: r.asked.lift, all: r.asked.all }))));

    // Next withdrawal (partial) recovers the signature and swaps it directly into the phone (not held 3 min as refund)
    card.tap();
    const w2 = await H.W.cardWithdraw(card, { sats: 100, pin: '1234' });
    await settle();
    const phoneAfter = await bal(H);
    const taken = H.W.cardTaken();
    ok(phoneAfter - phoneBefore === 800,
       'Part 1: next withdrawal swaps both the lost 700 and new 100 into the phone immediately',
       'gained=' + (phoneAfter - phoneBefore) + ' card=' + card.balance());
    ok(taken.length === 0,
       'Part 1: no held/refund row left in CARD_TAKEN after recovery',
       JSON.stringify(taken));
    ok(w2 && w2.sats >= 100,
       'Part 1: withdrawal resolved cleanly',
       JSON.stringify({ sats: w2 && w2.sats }));
  }

  // ---- Part 1b: WITHDRAW ALL after interrupted partial withdrawal brings all money into phone ----
  {
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    const phoneBefore = await bal(H);

    card.tap();
    card.loseSignature(1);
    const err = await H.W.cardWithdraw(card, { sats: 700, pin: '1234' }).then(() => null, (e) => e);
    ok(!!err && err.card === 'interrupted', 'Part 1b: interrupted withdrawal before WITHDRAW ALL');

    card.tap();
    await H.W.cardWithdraw(card, { pin: '1234' });
    await settle();
    const phoneAfter = await bal(H);
    ok(phoneAfter - phoneBefore === 2000 && card.balance() === 0,
       'Part 1b: WITHDRAW ALL brings all 2000 sats (including lost 700) into the phone',
       'gained=' + (phoneAfter - phoneBefore) + ' card=' + card.balance());
  }

  // ---- Part 2: Dedicated cardAskBackTap PIN tap & truthful failure screen ----
  {
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    const phoneBefore = await bal(H);

    card.tap();
    card.loseSignature(1);
    const err = await H.W.cardWithdraw(card, { sats: 700, pin: '1234' }).then(() => null, (e) => e);
    ok(!!err && err.askBack === true, 'Part 2: interrupted withdrawal carries askBack flag');

    // Verify failure screen offers TAP CARD with PIN and truthful wording (not "next tap here puts it back")
    const app = await appOn(H);
    let shown = null;
    app.blockedCard = (k, opts) => { shown = opts; };
    app.fcFailed(err, { taken: true });
    ok(!!shown && shown.retry === 'TAP CARD' && shown.shut && shown.shut.label === 'LATER',
       'Part 2: failure screen offers TAP CARD and LATER',
       JSON.stringify(shown && { title: shown.title, retry: shown.retry, shut: shown.shut }));
    ok(!!shown && /PIN/i.test(shown.reason) && !/next tap here puts it back/i.test(shown.reason),
       'Part 2: failure screen wording mentions PIN and drops false next-tap promise',
       shown && shown.reason);

    // Dedicated PIN tap asks for the signature and nothing else, swaps into phone
    if (typeof H.W.cardAskBackTap !== 'function') {
      ok(false, 'Part 2: cardAskBackTap exists on FoxyWallet');
    } else {
      card.tap();
      const rec = await H.W.cardAskBackTap(card, { pin: '1234', only: card.key });
      await settle();
      const phoneAfter = await bal(H);
      ok(rec && rec.sats === 700 && rec.found === 1 && rec.lost === false,
         'Part 2: cardAskBackTap recovers signature and swaps 700 sats into phone',
         JSON.stringify({ sats: rec && rec.sats, found: rec && rec.found, lost: rec && rec.lost }));
      ok(phoneAfter - phoneBefore === 700 && card.balance() === 1300,
         'Part 2: phone holds 700 sats and card still holds untouched 1300 sats',
         'gained=' + (phoneAfter - phoneBefore) + ' card=' + card.balance());
      ok(H.W.cardTaken().length === 0, 'Part 2: CARD_TAKEN is empty after cardAskBackTap');

      // A second cardAskBackTap when nothing is pending returns 0 cleanly
      card.tap();
      const rec2 = await H.W.cardAskBackTap(card, { pin: '1234', only: card.key });
      ok(rec2 && rec2.sats === 0 && rec2.found === 0 && rec2.lost === false,
         'Part 2: cardAskBackTap with nothing pending returns 0 and lost=false',
         JSON.stringify({ sats: rec2 && rec2.sats, found: rec2 && rec2.found, lost: rec2 && rec2.lost }));
    }
  }

  // ---- Part 3: cardOweBack files refund pieces in card file so RESTORE LOST CARD finds them after 50 days ----
  {
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    const phoneBefore = await bal(H);

    // Simulate a payment (not lift) interrupted as card signs -> recovered as refund/resume -> released by cardSettle -> cardOweBack with card=null
    card.tap();
    card.loseSignature(1);
    const payErr = await H.W.cardPay(card, { sats: 700, pin: '1234' }).then(() => null, (e) => e);
    ok(!!payErr && payErr.card === 'interrupted', 'Part 3: payment interrupted as card signed');

    // Another tap recovers the signature as a held refund row (resume); advance 5 min and settle so cardOweBack runs with card=null
    card.tap();
    await H.W.cardWithdraw(card, { sats: 200, pin: '1234' });
    await settle();
    const undo5m = later(H, 5 * 60 * 1000);
    await H.W.cardSettle();
    await settle();
    undo5m();

    const owedRows = owed(H).filter((r) => r && r.card === card.key && r.kind === 'refund');
    ok(owedRows.length === 1, 'Part 3: cardSettle filed refund pieces in CARD_OWED (card=null path)', 'count=' + owedRows.length);
    const known = H.W.cardsKnown()[card.key];
    const tokInfo = H.W.tokenInfo(owedRows[0].token);
    const allFiled = (tokInfo.proofs || []).every((pr) => {
      const m = /"nonce":"([^"]+)"/.exec(pr.secret);
      const n = m ? m[1] : '';
      return n && known && known.pieces && known.pieces[n] && known.pieces[n].k && known.pieces[n].rk;
    });
    ok(allFiled, 'Part 3: cardOweBack filed refund pieces with k and rk in the card file');

    // Card is now lost (never tapped again). Advance 50 days and run RESTORE LOST CARD (cardTakeBack)
    const undo50d = later(H, 50 * 24 * 3600 * 1000);
    const back = await H.W.cardTakeBack(card.key);
    await settle();
    undo50d();

    const phoneAfter = await bal(H);
    ok(phoneAfter - phoneBefore === 2000,
       'Part 3: RESTORE LOST CARD at 50 days recovers all 2000 sats including un-tapped refund pieces',
       'gained=' + (phoneAfter - phoneBefore) + ' takeBack=' + JSON.stringify({ sats: back && back.sats }));
  }

  // ---- Part 4: New phone with same 12 words rebuilds card file on owner's first read; RESTORE at 22 days recovers ALL ----
  {
    const H1 = await funded({}, 2000);
    const card = newCard(H1);
    await H1.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H1.W.cardAdd(card, { sats: 2000, pin: '1234' });

    // Withdraw 700 sats, signature lost -> 700 sats burned on card (in used slots), 1300 sats still unspent on card
    card.tap();
    card.loseSignature(1);
    const err = await H1.W.cardWithdraw(card, { sats: 700, pin: '1234' }).then(() => null, (e) => e);
    ok(!!err && err.card === 'interrupted', 'Part 4: withdrawal interrupted on old phone');
    ok(card.balance() === 1300, 'Part 4: card shows 1300 unspent (700 in used slots)', 'card=' + card.balance());

    // New phone restored from the SAME 12 words, empty localStorage (no card file)
    const H2 = await funded({ sharedMint: H1.mint, words: H1.words }, 0);
    const scanned = await H2.W.scanSeed(null, [MINT]);
    await H2.W.adoptScan(scanned);
    const phone2Before = await bal(H2);
    ok(!H2.W.cardsKnown()[card.key], 'Part 4: new phone starts with no card file');

    // Owner reads card once on new phone
    card.tap();
    const seen = await H2.W.cardLook(card, { mine: true });
    ok(seen && seen.mine === true, 'Part 4: new phone recognizes ownership from 12 words');
    const rebuilt = H2.W.cardsKnown()[card.key];
    ok(!!rebuilt && rebuilt.refundIndex >= 0 && !!rebuilt.refundKey && rebuilt.ownerC > 0,
       'Part 4: new phone rebuilt card file with refundKey, refundIndex, and ownerC',
       JSON.stringify(rebuilt && { refundIndex: rebuilt.refundIndex, ownerC: rebuilt.ownerC, pieces: Object.keys(rebuilt.pieces || {}).length }));

    // Card is lost; advance 22 days on both mint (H1) and new phone (H2) and run RESTORE LOST CARD on new phone
    const undo22d = later([H1, H2], 22 * 24 * 3600 * 1000);
    const back = await H2.W.cardTakeBack(card.key).then((r) => r, (e) => ({ err: (e && e.card) || String(e), msg: e && e.message }));
    await settle();
    undo22d();

    const phone2After = await bal(H2);
    ok(phone2After - phone2Before === 2000,
       'Part 4: RESTORE LOST CARD on new phone at 22 days recovers ALL 2000 sats (1300 unspent + 700 lost-signature)',
       'gained=' + (phone2After - phone2Before) + ' takeBack=' + JSON.stringify(back && back.err ? back : { sats: back && back.sats }));
  }

  // ---- Regression 1 (Finding 1 & 6): fcAskBackStart calls fcFlowStart(pin, key) inside fcAskPin, binds pinGen/only, and handles found>0 ----
  {
    const H = await funded({}, 1000);
    const app = await appOn(H);
    const events = [];
    const origFlowStart = app.fcFlowStart.bind(app);
    let capturedFlow = null, capturedTapOpts = null, capturedCallOpts = null, shownCard = null;
    app.fcFlowStart = (p, k) => {
      events.push({ fn: 'fcFlowStart', pin: p, key: k });
      capturedFlow = origFlowStart(p, k);
      return capturedFlow;
    };
    app.fcAskPin = (opts, cb) => {
      events.push({ fn: 'fcAskPin' });
      cb('5678');
    };
    app.fcTap = (opts, run) => {
      capturedTapOpts = opts;
      return run({}, () => {}, () => {});
    };
    H.window.FoxyWallet.cardAskBackTap = (link, opts) => {
      capturedCallOpts = opts;
      return Promise.resolve({ unit: 'sat', amount: 0, sats: 0, found: 1, lost: false, hash: '', card: null, change: null });
    };
    app.blockedCard = (id, opts) => { shownCard = { id, opts }; };

    app.fcAskBackStart('02' + 'ab'.repeat(32), 'sat');
    await settle();

    ok(events.length >= 2 && events[0].fn === 'fcAskPin' && events[1].fn === 'fcFlowStart'
       && events[1].pin === '5678' && events[1].key === '02' + 'ab'.repeat(32),
       'Reg 1: fcAskBackStart calls fcFlowStart(pin, key) inside fcAskPin callback',
       JSON.stringify(events));
    ok(!!capturedFlow && capturedTapOpts && capturedTapOpts.pinGen === capturedFlow.lock && typeof capturedTapOpts.pinGen === 'number',
       'Reg 1: fcTap receives bound pinGen from f.lock',
       JSON.stringify({ tapPinGen: capturedTapOpts && capturedTapOpts.pinGen, flowLock: capturedFlow && capturedFlow.lock }));
    ok(!!capturedCallOpts && capturedCallOpts.only === '02' + 'ab'.repeat(32),
       'Reg 1: cardAskBackTap receives only from f.card',
       JSON.stringify(capturedCallOpts && { only: capturedCallOpts.only }));
    ok(!!shownCard && shownCard.id === 'fc-askback-found' && shownCard.opts.title === 'MONEY ON ITS WAY',
       'Reg 1: found>0 with 0 ownRows shows MONEY ON ITS WAY instead of did-not-finish-signing',
       JSON.stringify(shownCard));
  }

  // ---- Regression 2 (Finding 2): restored phone whose first tap is short:true before full cardLook still files used slots ----
  {
    const H1 = await funded({}, 2000);
    const card = newCard(H1);
    await H1.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H1.W.cardAdd(card, { sats: 2000, pin: '1234' });
    card.tap();
    card.loseSignature(1);
    await H1.W.cardWithdraw(card, { sats: 700, pin: '1234' }).then(() => null, () => null);

    const H2 = await funded({ sharedMint: H1.mint, words: H1.words }, 0);
    const scanned = await H2.W.scanSeed(null, [MINT]);
    await H2.W.adoptScan(scanned);
    const phone2Before = await bal(H2);

    // First tap on restored phone is short:true (upgrades once to full read so used slots + existing pieces are filed immediately)
    card.tap();
    await H2.W.cardLook(card, { mine: true, short: true });
    const afterShort = H2.W.cardsKnown()[card.key];
    ok(!!afterShort && !afterShort.usedPending && Object.keys(afterShort.pieces || {}).length === 43,
       'Reg 2: short:true first tap on restored phone rebuilds and files all 43 pieces (including used slots) and clears usedPending',
       JSON.stringify(afterShort && { usedPending: afterShort.usedPending, pieces: Object.keys(afterShort.pieces || {}).length }));

    const undo22d = later([H1, H2], 22 * 24 * 3600 * 1000);
    const back = await H2.W.cardTakeBack(card.key);
    await settle();
    undo22d();
    const phone2After = await bal(H2);
    ok(phone2After - phone2Before === 2000,
       'Reg 2: RESTORE LOST CARD at 22 days still recovers all 2000 sats after short-first tap',
       'gained=' + (phone2After - phone2Before) + ' takeBack=' + JSON.stringify({ sats: back && back.sats }));
  }

  // ---- Regression 3 (Finding 3): USD cardAskBackTap uses USD wallet and returns USD amount ----
  {
    const H = await funded({ units: ['sat', 'usd'] }, 0);
    await H.W.claim((await H.W.invoice(2000, '', { unit: 'usd' })).hash);
    const usdBal = () => JSON.parse(H.storage.getItem('foxy.cashu.proofs.' + MINT + '@usd') || '[]').reduce((n, p) => n + (Number(p && p.amount) || 0), 0);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true, unit: 'usd' });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, unit: 'usd', pin: '1234' });
    const usdBefore = usdBal();

    card.tap();
    card.loseSignature(1);
    const err = await H.W.cardWithdraw(card, { sats: 700, unit: 'usd', pin: '1234' }).then(() => null, (e) => e);
    ok(!!err && err.card === 'interrupted' && err.askBack === true && err.cardUnit === 'usd',
       'Reg 3: interrupted USD withdrawal carries askBack and cardUnit=usd',
       err ? JSON.stringify({ card: err.card, askBack: err.askBack, cardUnit: err.cardUnit }) : 'no error');

    // Call cardAskBackTap without explicit unit -> resolves USD wallet and returns USD cents (sats: 0)
    card.tap();
    const rec = await H.W.cardAskBackTap(card, { pin: '1234', only: card.key });
    await settle();
    const usdAfter = usdBal();
    ok(rec && rec.unit === 'usd' && rec.amount === 700 && rec.sats === 0 && rec.found === 1,
       'Reg 3: USD cardAskBackTap returns unit=usd, amount=700, sats=0',
       JSON.stringify(rec && { unit: rec.unit, amount: rec.amount, sats: rec.sats, found: rec.found }));
    ok(usdAfter - usdBefore === 700,
       'Reg 3: USD cardAskBackTap puts 700 cents into the phone USD pile',
       'gainedUsd=' + (usdAfter - usdBefore));
  }

  // ---- Regression 4 (cardPaidBefore path A & B): recovered withdrawal is NEVER taken for a sale ----
  {
    // Path A: withdraw 700, sig lost -> sale 700 -> second sale 700 must charge the card (not already: true)
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    const b0 = await bal(H);
    card.tap();
    card.loseSignature(1);
    await H.W.cardWithdraw(card, { sats: 700, pin: '1234' }).then(() => null, () => null);
    card.tap();
    const p1 = await H.W.cardPay(card, { sats: 700, pin: '1234' });
    const k1 = card.balance();
    card.tap();
    const p2 = await H.W.cardPay(card, { sats: 700, pin: '1234' }).then((r) => r, (e) => ({ err: e.card }));
    const k2 = card.balance();
    await settle();
    await H.W.cardSettle();
    await settle();
    ok(!p1.already && p1.sats === 700 && k1 === 600,
       'Reg 4a: first 700 sale charges card normally (card=600)',
       JSON.stringify({ already: p1.already, sats: p1.sats, k1 }));
    ok(!p2.already && p2.err === 'not-enough' && k2 === 600,
       'Reg 4a: second 700 sale does NOT treat recovered withdrawal as already paid',
       JSON.stringify({ p2, k2 }));
    ok((await bal(H)) - b0 === 1400,
       'Reg 4a: phone holds both 700 sale and 700 recovered withdrawal after settle',
       'gain=' + ((await bal(H)) - b0));
  }
  {
    // Path B: withdraw 700, sig lost -> cardAskBackTap while mint down -> mint up -> sale 700 must charge card
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    const b0 = await bal(H);
    card.tap();
    card.loseSignature(1);
    await H.W.cardWithdraw(card, { sats: 700, pin: '1234' }).then(() => null, () => null);
    H.fate = (m) => /\/v1\/(swap|restore|checkstate)$/.test(String(m.url || '')) ? '500\n{"detail":"down"}' : null;
    card.tap();
    await H.W.cardAskBackTap(card, { pin: '1234', only: card.key }).then(() => null, () => null);
    H.fate = null;
    const beforePay = card.balance();
    card.tap();
    const p = await H.W.cardPay(card, { sats: 700, pin: '1234' });
    const charged = beforePay - card.balance();
    await settle();
    await H.W.cardSettle();
    await settle();
    ok(!p.already && charged === 700 && (await bal(H)) - b0 === 1400,
       'Reg 4b: sale after mint-down cardAskBackTap charges card 700 (not already: true)',
       JSON.stringify({ already: p.already, charged, gain: (await bal(H)) - b0 }));
  }

  // ---- Regression 5 (LATER way back + Build 34 rows + RENEW wording + top-up-only restored phone) ----
  {
    const H = await funded({}, 9000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
    const b0 = await bal(H);
    card.tap();
    card.loseSignature(1);
    await H.W.cardWithdraw(card, { sats: 700, pin: '1234' }).then(() => null, () => null);
    // Simulate Build 34 row (no lift flag)
    const raw = JSON.parse(H.storage.getItem('foxy.flashcard.swaps') || '[]').map((r) => { if (r && r.asked) delete r.asked.lift; return r; });
    H.storage.setItem('foxy.flashcard.swaps', JSON.stringify(raw));

    const pend = H.W.cardAskedPending(card.key);
    ok(pend.length === 1 && pend[0].want === 700,
       'Reg 5: cardAskedPending surfaces Build 34 interrupted withdrawal after LATER',
       JSON.stringify(pend));
    const app = await appOn(H);
    const fc = { key: card.key, hasRecord: true, setUp: true, unit: 'sat', pin: 'set' };
    ok(app.fcAlert(fc) === 'amber', 'Reg 5: fcAlert turns amber for pending interrupted withdrawal');
    ok(app.fcHistNotes(fc).some((n) => n.kind === 'askback'), 'Reg 5: card HISTORY shows askback row');
    card.tap();
    const rec = await H.W.cardAskBackTap(card, { pin: '1234', only: card.key });
    await settle();
    ok(rec && rec.sats === 700 && (await bal(H)) - b0 === 700,
       'Reg 5: cardAskBackTap recovers Build 34 interrupted withdrawal into phone',
       JSON.stringify({ sats: rec && rec.sats, gain: (await bal(H)) - b0 }));

    // RENEW cut off mid-sign says renewing (not "finish the withdrawal")
    await wordFirst(H.W, card);
    card.tap();
    card.loseSignature(1);
    const re = await H.W.cardRenew(card, { pin: '1234' }).then(() => null, (e) => e);
    let renewShown = null;
    app.blockedCard = (k, o) => { renewShown = o; };
    app.fcFailed(re, { taken: true });
    ok(!!re && re.renewing === true && !!renewShown && /renewing/i.test(renewShown.reason) && !/finish the withdrawal/i.test(renewShown.reason),
       'Reg 5: RENEW interrupted mid-sign shows accurate renewing wording',
       renewShown && renewShown.reason);
  }

  console.log('\n' + (failed ? failed + ' FAILED' : 'ALL PASSED'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
