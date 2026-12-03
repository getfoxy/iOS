'use strict';
/* send-pin-first.js — SEND > FOXY CARD asks the PIN before the tap (the keeper, 2026-12-02, option B: amount, PIN, tap, the PIN bound to
 * whichever card is tapped), and the checks the card must pass, in that tap, before VERIFY_PIN is sent to it (Build 30).
 *
 *   1. Bound at once: on a phone that is not the card's holder, the PIN typed first goes to the card tapped, named by its key (`only`) in
 *      the tap that asks its keys and in the write; two taps put the money on.
 *   2. AUTH: a card that did not prove itself in the tap is refused, and is sent no PIN (the page, and the wallet's cardKeysAsk).
 *   3. Set up, with a PIN: a card that is not set up is refused (or, new, goes to its set-up), and is sent no PIN (page and wallet).
 *   4. The unit: a card that holds the other currency is refused before the PIN.
 *   5. The mint: a card at another mint goes the other mint's way with no PIN sent in that tap, and none passed on to it.
 *   6. A lock after the PIN was typed and before the tap's VERIFY_PIN: nothing is sent, nothing made.
 *   7. A lock while the mint makes the pieces (fcSendLoad): the write's tap is not made, the PIN never reaches the card, and the pieces are
 *      owed to the card (the review of build 29's gap: fcTap refused only while locked at the moment of the tap).
 *   8. Which sends ask first: not for a card on file known to have no PIN, or to be at another mint (`fcSendPinFirst`).
 *   9. The write's sheet ended by a lock and an unlock (iOS ends it as the app leaves): NOT ON THE CARD YET keeps no PIN typed before
 *      the lock, and its TRY AGAIN asks for it on the pad (review of b30/card-pin-till, M1).
 *  10. A lock while the write's sheet is up: checked again as the card is found, right before the write; nothing sent (L1).
 *  11. A card failure screen's TRY AGAIN and NOT PAID YET's TAP CARD after a lock: the PIN pad, never the PIN typed before it.
 *  12. The other steps that hold a PIN across a lock (SWAP, money off and not back on, set-up, limits, WITHDRAW's and a TRANSFER's
 *      TAP CARD): the PIN asked again on the pad (set-up: started again), nothing tapped, no button left doing nothing.
 *
 *     FOXY_CARD_VERSION=3.2 node tests/send-pin-first.js
 */
const { funded, newCard, OTHER_WORDS, MINT2 } = require('./flashcard-kit');
const { appOn, until, pad, card, settle, keyIn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const title = (app) => (card(app) ? card(app).title : '');
const verifies = (c) => c.sent.filter((a) => /^b040/i.test(a)).length;
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 900000).unref();

(async () => {
  const H = await funded({}, 8000);
  const A = newCard(H);
  await H.W.cardSetUp(A, { pin: '1234' });
  // a second phone, not the card's holder: it asks the card's keys under the PIN in the first tap
  const R = await funded({ words: OTHER_WORDS }, 8000);

  // SEND > FOXY CARD from home with `ctx`'s phone, card `c` held to it; the pad is up when this returns
  const start = async (ctx, c, sats) => {
    const app = appOn(ctx);
    await app.refreshBalance();
    ctx.nfc = c;
    c.tap();
    app.setState({ screen: 'home', stack: [], fc: null });
    const n0 = c.sent.length;
    app.fcSendCard();
    keyIn(app, sats);
    await until('the PIN pad before the tap', () => !!pad(app));
    // (what the card was asked before the pad was up: nothing, the PIN comes first)
    app.sentBeforePad = c.sent.length - n0;
    app.owed0 = ctx.W.cardOwed().length;
    c.sent.length = 0;
    return app;
  };
  const shut = (app) => { const k = card(app); const l = k ? ['CANCEL', 'CLOSE', 'DONE', 'OK'].filter((x) => k.has(x))[0] : ''; if (l) k.press(l); };

  /* ---- 1: bound at once ---------------------------------------------------------------------------------------------------------- */
  {
    const keys0 = R.W.cardKeysAsk, write0 = R.W.cardWrite;
    let keysOnly = null, writeOnly = null, verifyAtKeys = -1;
    R.W.cardKeysAsk = function (link, c, pin, o) { keysOnly = o && o.only; const p = keys0.apply(this, arguments); return p.then((x) => { verifyAtKeys = verifies(A); return x; }); };
    R.W.cardWrite = function (link, o) { writeOnly = o && o.only; return write0.apply(this, arguments); };
    const app = await start(R, A, 300);
    ok(pad(app).cta === 'TAP CARD' && app.sentBeforePad === 0, 'the pad comes first, TAP CARD, nothing asked of a card', pad(app).cta + ', ' + app.sentBeforePad + ' asked');
    let taps = 0;
    const tap0 = app.fcTap;
    app.fcTap = function () { taps += 1; return tap0.apply(this, arguments); };
    const before = A.balance();
    pad(app).type('1234');
    await until('the money on A', () => A.balance() > before, 90000);
    await settle();
    ok(A.balance() - before === 300 && taps === 2, 'two taps put the 300 on A', (A.balance() - before) + ' in ' + taps + ' taps');
    ok(keysOnly === A.key && verifyAtKeys === 1, 'the first tap binds the PIN to the card tapped (only: its key) and shows it to that card alone', String(keysOnly).slice(0, 10) + ', VERIFY ' + verifyAtKeys);
    ok(writeOnly === A.key, 'and the write is held to the same card', String(writeOnly).slice(0, 10));
    R.W.cardKeysAsk = keys0; R.W.cardWrite = write0;
    shut(app);
  }

  /* ---- 2: AUTH ------------------------------------------------------------------------------------------------------------------- */
  {
    const look0 = R.W.cardLook;
    R.W.cardLook = function () { return look0.apply(this, arguments).then((c) => Object.assign(c, { proved: false })); };
    const have = await R.W.balanceSats();
    const app = await start(R, A, 300);
    const tries = A.state.tries;
    pad(app).type('1234');
    await until('the refusal', () => !!card(app), 60000);
    await settle();
    ok(/NOT A FOXY CARD/.test(title(app)) && verifies(A) === 0 && A.state.tries === tries,
      'a card that did not prove itself (AUTH) is refused, and is sent no PIN', title(app) + ', ' + verifies(A) + ' VERIFY');
    ok((await R.W.balanceSats()) === have && R.W.cardOwed().length === app.owed0, 'and nothing is made for it', String(await R.W.balanceSats()));
    R.W.cardLook = look0;
    shut(app);
    // the wallet's own: cardKeysAsk with a PIN for a card that did not prove itself, or is not set up with one, sends nothing
    let sent = 0;
    const link = { send: () => { sent += 1; return Promise.reject(new Error('no card')); } };
    const asPage = new Function('W', 'l', 'c', 'o', 'return W.cardKeysAsk(l, c, "1234", o);');
    const ask = (c) => asPage(R.W, link, c, { only: A.key }).then(() => 'went on', (e) => (e && e.card) || String(e));
    const fake = (info, proved) => ({ key: A.key, proved: proved, record: { refundKey: '' }, info: Object.assign({ setUp: true, pinSet: true }, info) });
    const unproved = await ask(fake({}, false));
    const noPin = await ask(fake({ pinSet: false }, true));
    const notSetUp = await ask(fake({ setUp: false }, true));
    ok(unproved === 'not-a-card' && noPin === 'no-record' && notSetUp === 'no-record' && sent === 0,
      'cardKeysAsk: a PIN for a card not proved is not-a-card, for one not set up with a PIN no-record; nothing sent', [unproved, noPin, notSetUp, sent].join(' / '));
  }

  /* ---- 3: set up, with a PIN ----------------------------------------------------------------------------------------------------- */
  {
    const look0 = R.W.cardLook;
    R.W.cardLook = function () { return look0.apply(this, arguments).then((c) => { c.info = Object.assign({}, c.info, { setUp: false }); return c; }); };
    const app = await start(R, A, 300);
    pad(app).type('1234');
    await until('the refusal', () => !!card(app), 60000);
    await settle();
    ok(verifies(A) === 0 && R.W.cardOwed().length === app.owed0, 'a card that reads as not set up is sent no PIN, and nothing is made', (card(app) ? card(app).title : '') + ', ' + verifies(A) + ' VERIFY');
    R.W.cardLook = look0;
    shut(app);
    // a new card: its set-up's way, and the PIN typed before the tap is not sent to it
    const N = newCard(H);
    const app2 = await start(H, N, 300);
    pad(app2).type('1234');
    await until('the new card’s tap over', () => N.sent.length > 0 && !app2._fcTaps, 60000);
    await settle();
    ok(verifies(N) === 0, 'a new card held up after the PIN is sent no PIN', verifies(N) + ' VERIFY');
    shut(app2);
  }

  /* ---- 4: the unit --------------------------------------------------------------------------------------------------------------- */
  {
    const hold0 = R.W.cardHold;
    R.W.cardHold = (c) => (c && c.key === A.key ? 'usd' : (hold0 ? hold0(c) : ''));
    const app = await start(R, A, 300);
    pad(app).type('1234');
    await until('the refusal', () => !!card(app), 60000);
    await settle();
    ok(verifies(A) === 0 && R.W.cardOwed().length === app.owed0, 'a card that holds dollars, sent sats, is refused before the PIN: none sent, nothing made',
      (card(app) ? card(app).title : '') + ', ' + verifies(A) + ' VERIFY');
    R.W.cardHold = hold0;
    shut(app);
  }

  /* ---- 5: the mint --------------------------------------------------------------------------------------------------------------- */
  {
    const look0 = R.W.cardLook;
    R.W.cardLook = function () { return look0.apply(this, arguments).then((c) => { c.record = Object.assign({}, c.record, { mint: MINT2 }); return c; }); };
    const app = await start(R, A, 300);
    let xl = null;
    app.fcXlSend = function (c, pin) { xl = { key: c && c.key, pin: pin }; };
    pad(app).type('1234');
    await until('the other mint’s way', () => !!xl, 60000);
    await settle();
    ok(!!xl && xl.pin === '' && verifies(A) === 0, 'a card at another mint: sent no PIN in the tap, and none passed on to the other mint’s way', JSON.stringify({ pin: xl && xl.pin, verify: verifies(A) }));
    R.W.cardLook = look0;
    shut(app);
  }

  /* ---- 6: a lock after the PIN was typed, before VERIFY_PIN ------------------------------------------------------------------------ */
  {
    const app = await start(R, A, 300);
    // (the app locked and unlocked while the card's sheet was up: its first answer comes after a lock of a newer number)
    const send0 = A.send;
    let once = true;
    A.send = function () { if (once) { once = false; app._lockGen = (app._lockGen || 0) + 1; } return send0.apply(A, arguments); };
    const before = A.balance();
    pad(app).type('1234');
    await until('the tap over', () => !app._fcTaps, 60000);
    await settle();
    A.send = send0;
    ok(verifies(A) === 0 && A.balance() === before && R.W.cardOwed().length === app.owed0, 'a PIN typed before a lock is not sent to the card after it, and nothing is made',
      verifies(A) + ' VERIFY');
    shut(app);
  }

  /* ---- 7: a lock while the mint makes the pieces ----------------------------------------------------------------------------------- */
  {
    // the holder's phone: the card's keys are its own, so the PIN is first shown to the card in the write
    const app = await start(H, A, 200);
    const prep0 = app.fcSendPrepare;
    app.fcSendPrepare = function () { const p = prep0.apply(this, arguments); return Promise.resolve(p).then((m) => { app._lockGen = (app._lockGen || 0) + 1; return m; }); };
    const write0 = H.W.cardWrite;
    let writes = 0;
    H.W.cardWrite = function () { writes += 1; return write0.apply(this, arguments); };
    const owed0 = H.W.cardOwed().length, before = A.balance();
    pad(app).type('1234');
    await until('the pieces owed to the card', () => H.W.cardOwed().length > owed0, 60000);
    await settle();
    ok(writes === 0 && verifies(A) === 0 && A.balance() === before, 'the lock while the mint made the pieces: no write, the PIN never sent', writes + ' writes, ' + verifies(A) + ' VERIFY');
    ok(H.W.cardOwed().slice(owed0).every((r) => r.card === A.key), 'and the pieces are owed to that card, for its next tap with its PIN',
      JSON.stringify(H.W.cardOwed().slice(owed0).map((r) => String(r.card).slice(0, 8))));
    H.W.cardWrite = write0;
    app.fcSendPrepare = prep0;
  }

  /* ---- 9: the write's sheet ends after a lock and an unlock (iOS ends it as the app leaves; the page hears it on return) --------------
   * NOT ON THE CARD YET keeps no PIN typed before the lock, and its TRY AGAIN asks for it on the pad (review of b30/card-pin-till, M1). */
  {
    const app = await start(H, A, 200);
    const tap0 = app.fcTap;
    let n = 0;
    app.fcTap = function () {
      n += 1;
      if (n === 2) {
        return Promise.resolve().then(() => {
          app._lockGen = (app._lockGen || 0) + 1;
          if (app.fcPinsForget) app.fcPinsForget();
          throw Object.assign(new Error('No card was tapped.'), { card: 'cancelled' });
        });
      }
      return tap0.apply(this, arguments);
    };
    const owed0 = H.W.cardOwed().length;
    pad(app).type('1234');
    await until('NOT ON THE CARD YET', () => H.W.cardOwed().length > owed0 && !!card(app), 60000);
    await settle();
    app.fcTap = tap0;
    const held = app._fcNotYetHeld ? app._fcNotYetHeld.pin : '';
    ok(/NOT ON THE CARD YET/.test(title(app)) && held === '', 'a PIN typed before a lock is not kept by NOT ON THE CARD YET', title(app) + ', held ' + (held ? 'a PIN' : 'none'));
    A.sent.length = 0;
    A.tap();
    const before = A.balance();
    card(app).press('TRY AGAIN');
    await until('TRY AGAIN settled', () => !app._fcTaps && (!!pad(app) || verifies(A) > 0 || A.balance() > before), 60000);
    await settle();
    ok(!!pad(app) && verifies(A) === 0 && A.balance() === before, 'and TRY AGAIN asks for the PIN on the pad: none sent, nothing written', 'pad ' + !!pad(app) + ', ' + verifies(A) + ' VERIFY');
    if (pad(app)) {
      pad(app).type('1234');
      await until('the money on A', () => A.balance() > before, 60000);
      await settle();
    }
    ok(A.balance() - before >= 200 && !H.W.cardOwed().some((r) => r.card === A.key), 'the PIN typed again puts the money on', String(A.balance() - before));
    shut(app);
  }

  /* ---- 10: a lock while the write's sheet is up: asked again as the card is found, right before the write (L1) ------------------- */
  {
    const app = await start(H, A, 200);
    const sess0 = H.W.cardSession;
    let n = 0;
    H.W.cardSession = function (text, fn, opts) {
      n += 1;
      if (n !== 2) return sess0.apply(this, arguments);
      // (the second sheet: the app went away and came back locked, and was unlocked, before the card was found)
      return sess0.call(this, text, function (link) { app._lockGen = (app._lockGen || 0) + 1; if (app.fcPinsForget) app.fcPinsForget(); return fn.apply(this, arguments); }, opts);
    };
    const owed0 = H.W.cardOwed().length, before = A.balance();
    pad(app).type('1234');
    await until('the write’s tap over', () => n >= 2 && !app._fcTaps && H.W.cardOwed().length > owed0, 60000);
    await settle();
    H.W.cardSession = sess0;
    // (the first tap: this phone holds the card's keys, so no VERIFY there; the write's tap is the only one that would send it)
    ok(verifies(A) === 0 && A.balance() === before, 'a lock while the write’s sheet is up: the PIN is not sent, nothing written', verifies(A) + ' VERIFY, ' + (A.balance() - before) + ' on');
    ok(!(app._fcNotYetHeld && app._fcNotYetHeld.pin) && H.W.cardOwed().slice(owed0).every((r) => r.card === A.key), 'and the money is owed to the card, with no PIN kept for it',
      String(H.W.cardOwed().length - owed0) + ' rows');
    shut(app);
  }

  /* ---- 11: TRY AGAIN on a card's failure screen, or TAP CARD on NOT PAID YET, after a lock: the pad, never the earlier PIN ---------- */
  {
    const app = appOn(H);
    let again = 0, pinAgain = 0;
    const raise = () => app.fcFailed(Object.assign(new Error('The card did not answer.'), { card: 'keep-holding' }), { again: () => { again += 1; }, pinAgain: () => { pinAgain += 1; } });
    raise();
    await settle();
    card(app).press('TRY AGAIN');
    await settle();
    const before = [again, pinAgain].join('/');
    raise();
    await settle();
    app._lockGen = (app._lockGen || 0) + 1;
    card(app).press('TRY AGAIN');
    ok(before === '1/0' && again === 1 && pinAgain === 1, 'a failure screen’s TRY AGAIN: the flow again, and after a lock its PIN pad instead', before + ' then ' + again + '/' + pinAgain);
    const run0 = app.fcPayRun, ask0 = app.fcPayAsk;
    let ran = 0, asked = 0;
    app.fcPayRun = () => { ran += 1; };
    app.fcPayAsk = () => { asked += 1; };
    app.fcHeldCard(100, '1234', false, null, null, null, null, 'sat', A.key);
    await settle();
    app._lockGen = (app._lockGen || 0) + 1;
    card(app).press('TAP CARD');
    ok(ran === 0 && asked === 1, 'NOT PAID YET after a lock: TAP CARD asks for the PIN, the held one is not sent', ran + ' run, ' + asked + ' asked');
    app.fcPayRun = run0; app.fcPayAsk = ask0;
    clearTimeout(app._fcHeldT);
  }

  /* ---- 12: every other step that holds a PIN across a lock (limits, SWAP, set-up, a TRANSFER's write, WITHDRAW's TAP CARD): after the
   * lock it asks for the PIN again on its pad, or starts again, and sends nothing; no button is left doing nothing (the review's follow-up) */
  {
    const app = appOn(H);
    const taps = [], asked = [];
    let setUps = 0;
    const real = { fcTap: app.fcTap, fcPinOr: app.fcPinOr, fcAskPin: app.fcAskPin, fcSetUp: app.fcSetUp };
    app.fcTap = function (o) { taps.push(o && o.flow); return Promise.reject(Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true })); };
    app.fcPinOr = function (o) { asked.push(o && o.subtitle); };
    app.fcAskPin = function (o) { asked.push(o && (o.title + ' ' + o.subtitle)); };
    app.fcSetUp = function () { setUps += 1; };
    const lock = () => { app._lockGen = (app._lockGen || 0) + 1; if (app.fcPinsForget) app.fcPinsForget(); };
    const check = async (name, raise, press, want) => {
      taps.length = 0; asked.length = 0; setUps = 0;
      raise();
      await settle();
      lock();
      press();
      await settle();
      const got = { taps: taps.length, asked: asked.length, setUps };
      ok(got.taps === 0 && (want === 'setUp' ? got.setUps === 1 : got.asked === 1), name, JSON.stringify(got));
      const k = card(app);
      if (k) { const l = ['CANCEL', 'CLOSE', 'LATER', 'LEAVE IT'].filter((x) => k.has(x))[0]; if (l) k.press(l); }
      await settle();
    };
    const gen0 = () => app._lockGen || 0;
    // SWAP: NOT SWAPPED's PUT IT BACK, SWAPPED, NOT ON THE CARD's TAP CARD (fcSwapOn), A DIFFERENT CARD's TAP CARD (fcSwapWrite)
    await check('SWAP: PUT IT BACK after a lock asks for the PIN again, nothing tapped',
      () => app.fcSwapBack(100, 'sat', '1234', A.key, null, gen0()), () => card(app).press('PUT IT BACK'));
    await check('SWAP: the write after a lock (fcSwapWrite) asks for the PIN again, nothing tapped',
      () => { app._cptGen = gen0(); }, () => app.fcSwapWrite(100, 'sat', '1234', null, null, A.key, () => 0, app._cptGen));
    await check('SWAP: the pieces after a lock (fcSwapOn) ask for the PIN again, nothing made or tapped',
      () => { app._cptGen = gen0(); }, () => app.fcSwapOn(100, 'sat', '1234', null, null, A.key, null, app._cptGen));
    // money off the card and not put back (renew's, a limit's recut): TAP CARD
    await check('NOT ON THE CARD (money off, not back on): TAP CARD after a lock asks for the PIN again',
      () => app.fcOffNotOn({ withdrew: 100, unit: 'sat' }, '1234', A.key, gen0()), () => card(app).press('TAP CARD'));
    // set-up: IF THE CARD IS LOST's two choices hold the new PIN
    await check('set-up: RECOVERABLE after a lock starts the set-up again, its PIN asked afresh',
      () => app.fcSetUpKind('1234', 'sat'), () => card(app).press('RECOVERABLE'), 'setUp');
    // limits: TRY AGAIN of a recut that failed
    {
      const fcW0 = app.fcW;
      app.fcW = () => Object.assign(Object.create(fcW0.call(app)), { cardLimitFigure: () => { throw Object.assign(new Error('Hold it longer.'), { card: 'keep-holding' }); } });
      await check('limits: TRY AGAIN of a recut after a lock asks for the PIN again, nothing tapped',
        () => app.fcLimitRun(500, true, 0, '1234'), () => card(app).press('TRY AGAIN'));
      app.fcW = fcW0;
    }
    // flows: WITHDRAW's TAP CARD for the rest, a TRANSFER's TAP CARD (its write)
    await check('WITHDRAW: TAP CARD for the rest after a lock asks for the PIN again (not a dead button)',
      () => { app._cptFlow = app.fcFlowStart('1234', A.key); }, () => app.fcWithdrawRun(200, '1234', 100, undefined, 'sat', app._cptFlow));
    ok(/ENTER PIN TO WITHDRAW/.test(String(asked[0] || '')), 'and it is the withdrawal’s own pad', String(asked[0] || '').slice(0, 40));
    await check('TRANSFER: TAP CARD for its write after a lock asks for the PIN again',
      () => { app._cptFlow = app.fcFlowStart('1234', A.key); }, () => app.fcMoveWrite(H.W.mintUrl, '1234', app._cptFlow));
    Object.assign(app, real);
  }

  /* ---- 8: which sends ask the PIN first (`fcSendPinFirst`): not for a card on file known to have none, or to be at another mint ---- */
  {
    const app = appOn(H);
    const real = app.fcW;
    let last = null, file = {};
    app.fcW = () => ({ cardLastRead: () => last, cardsKnown: () => file, mintUrl: H.W.mintUrl });
    file = { k1: {} };
    last = { key: 'k1', info: { pinSet: true }, mint: H.W.mintUrl };
    const here = app.fcSendPinFirst();
    last = { key: 'k1', info: { pinSet: true }, mint: MINT2 };
    const away = app.fcSendPinFirst();
    last = { key: 'k1', info: { pinSet: false }, mint: H.W.mintUrl };
    const noPin = app.fcSendPinFirst();
    last = { key: 'k2', info: { pinSet: false }, mint: MINT2 };
    const unknown = app.fcSendPinFirst();
    ok(here === true && away === false && noPin === false && unknown === true,
      'the PIN first, except for a card on file known to have none or to be at another mint (read first; its own way asks it)', JSON.stringify([here, away, noPin, unknown]));
    app.fcW = real;
  }

  failed += Number(until.failed) || 0;
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
