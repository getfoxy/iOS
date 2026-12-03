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
 *  13. The PIN holder (the design change after the third bypass, the review of b30/card-pin-till-fix): the page hands the wallet no PIN
 *      digits, only held PINs (watched on every card call the page makes in this file), and its source keeps them so: the pad's answer
 *      is held at once, and the one accessor is read only by the few helpers that never pass the digits on.
 *  14. A withdrawal's TAP TO RECEIVE after a lock and an unlock: the withdrawal's PIN is not sent; the card's own change goes on with
 *      none and the rest waits for its PIN, nothing lost (M1b).
 *  15. A card payment's change tap after a lock and an unlock while the mint answered (held tap and not): the payment's PIN is not sent
 *      (M1c).
 *  16. A put-away with no screen lock: NOT ON THE CARD YET keeps no PIN typed before it, TRY AGAIN asks for it (L-a: one PIN number,
 *      raised by the lock and a put-away); a fresh PIN after it is taken at once.
 *  17. A TRANSFER's write cut short after a PIN asked again past a lock: its TAP CARD uses the new flow and asks nothing more (L-b).
 *  18. CHANGE PIN after a lock, and any flow whose held PIN the wallet refuses as stale: the screen offers the pad again (TRY AGAIN), not
 *      "A card PIN is 4 to 8 digits." (review of b30/pin-holder, L1).
 *  19. The load at another mint keeps a held PIN as it is, never as text, and none after a lock; no PIN is made text in the page (L2).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/send-pin-first.js
 */
const { funded, newCard, OTHER_WORDS, MINT2, binaryLoad } = require('./flashcard-kit');
const fs = require('fs');
const path = require('path');
const { appOn, until, pad, card, settle, keyIn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const title = (app) => (card(app) ? card(app).title : '');
const verifies = (c) => c.sent.filter((a) => /^b040/i.test(a)).length;
/* The lock as 10-pin.js `pinLock` makes it, for the page's card PINs: what it forgets (`fcPinsForget`, which raises the PIN number every
 * held PIN is read under) and the lock's own number. (The tests before the PIN holder raised the lock's number alone.) */
const lockApp = (app) => { if (app.fcPinsForget) app.fcPinsForget(); app._lockGen = (app._lockGen || 0) + 1; };
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 900000).unref();

(async () => {
  const H = await funded({}, 8000);
  const A = newCard(H);
  await H.W.cardSetUp(A, { pin: '1234' });
  // a second phone, not the card's holder: it asks the card's keys under the PIN in the first tap
  const R = await funded({ words: OTHER_WORDS }, 8000);

  /* (13, at run time) Every card call the page makes, watched in every section here: a PIN in it (`pin`, `newPin`, `paidPin`, or
   * cardKeysAsk's third argument) must be a held PIN (the wallet's `cardPinIsHeld`), never digits. Only calls from the page's own code (the
   * class `appOn` builds) count: the tests' own calls into the wallet give digits, as the wallet's other callers do. */
  const rawFromPage = [];
  const watchWallet = (W, who) => {
    Object.keys(W).filter((k) => /^card/.test(k) && typeof W[k] === 'function' && !/^cardPin(Hold|Read|IsHeld|sForget|Gen)$/.test(k)).forEach((k) => {
      const f0 = W[k];
      W[k] = function () {
        const args = Array.prototype.slice.call(arguments);
        const pins = [];
        args.forEach((x) => { if (x && typeof x === 'object') ['pin', 'newPin', 'paidPin'].forEach((n) => { if (x[n] !== undefined) pins.push(x[n]); }); });
        if (k === 'cardKeysAsk') pins.push(args[2]);
        /* (a card's info, handed to cardTapBudget as a CHANGE PIN's tap screen asks it, has a `pin` that is the PIN's state, 'set' or
         * 'blocked', never digits: not a PIN, section 18) */
        const raw = pins.filter((v) => typeof v === 'string' && v !== '' && !/^(set|blocked|none)$/.test(v));
        if (raw.length && /eval at appOn/.test(String(new Error().stack))) rawFromPage.push(who + '.' + k);
        return f0.apply(this, arguments);
      };
    });
  };
  watchWallet(H.W, 'H');
  watchWallet(R.W, 'R');
  const held = (app, p) => (app.fcPinHold ? app.fcPinHold(p) : p);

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
    A.send = function () { if (once) { once = false; lockApp(app); } return send0.apply(A, arguments); };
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
    app.fcSendPrepare = function () { const p = prep0.apply(this, arguments); return Promise.resolve(p).then((m) => { lockApp(app); return m; }); };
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
    lockApp(app);
    card(app).press('TRY AGAIN');
    ok(before === '1/0' && again === 1 && pinAgain === 1, 'a failure screen’s TRY AGAIN: the flow again, and after a lock its PIN pad instead', before + ' then ' + again + '/' + pinAgain);
    const run0 = app.fcPayRun, ask0 = app.fcPayAsk;
    let ran = 0, asked = 0;
    app.fcPayRun = () => { ran += 1; };
    app.fcPayAsk = () => { asked += 1; };
    app.fcHeldCard(100, '1234', false, null, null, null, null, 'sat', A.key);
    await settle();
    lockApp(app);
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
    // (the PIN number a PIN typed now is kept under: the lock's alone before the PIN holder, `fcPinGen`)
    const gen0 = () => (app.fcPinGen ? app.fcPinGen() : (app._lockGen || 0));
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

  /* ---- 14: a withdrawal's TAP TO RECEIVE after a lock and an unlock (M1b) ---------------------------------------------------------- */
  {
    const H2 = await funded({ feePpk: 0 }, 60000);
    const c = newCard(H2);
    await H2.W.cardSetUp(c, { pin: '1234', recoverable: false });
    await binaryLoad(H2, c, 4160, { pin: '1234' });
    c.tap();
    await H2.W.cardSetLimit(c, { noPin: 0 });
    watchWallet(H2.W, 'H2');
    const app = appOn(H2);
    app.satUsd = () => 0;
    H2.nfc = c; c.tap();
    app.setState({ screen: 'home', stack: [], fc: null });
    app.goFlashcard();
    await until('the card read', () => app.state.fc && app.state.fc.key === c.key && !(app._fcTaps > 0));
    await settle();
    c.tap();
    app.fcWithdrawPin(65);
    await until('the withdrawal’s pad', () => !!pad(app));
    pad(app).type('1234');
    await until('TAP TO RECEIVE', () => !!card(app) && /TAP TO RECEIVE/.test(card(app).all), 30000);
    await settle();
    lockApp(app);
    app._pinLocked = true; await settle(); app._pinLocked = false;
    const w0 = H2.W.cardWrite; const pins = [];
    H2.W.cardWrite = function (link, o) { if (o && o.pin) pins.push(H2.W.cardPinRead ? H2.W.cardPinRead(o.pin) : o.pin); return w0.apply(this, arguments); };
    c.sent.length = 0; c.tap();
    const bal0 = c.balance(), owed0 = H2.W.cardOwed().reduce((n, r) => n + (Number(r.amount) || 0), 0);
    card(app).press('TAP CARD');
    await until('the change tap over', () => !(app._fcTaps > 0) && (!!pad(app) || pins.length > 0 || !card(app)), 30000);
    await settle();
    const owed1 = H2.W.cardOwed().reduce((n, r) => n + (Number(r.amount) || 0), 0);
    ok(verifies(c) === 0 && pins.every((x) => !x), 'a withdrawal’s TAP TO RECEIVE after a lock: the withdrawal’s PIN is not sent (M1b)',
      verifies(c) + ' VERIFY, PIN given ' + pins.filter((x) => !!x).length + ' time(s)');
    ok(c.balance() - bal0 + owed1 === owed0 && H2.W.cardOwed().every((r) => r.card === c.key), 'and nothing is lost: what did not go on with no PIN stays owed to that card',
      (c.balance() - bal0) + ' on, ' + owed1 + ' still owed of ' + owed0);
    H2.W.cardWrite = w0;
    shut(app);
  }

  /* ---- 15: a card payment's change tap after a lock and an unlock while the mint answered (M1c), the held tap's and the other ------ */
  for (const hold of [false, true]) {
    const P = await funded({ feePpk: 0 }, 60000);
    const T = await funded({ feePpk: 0, sharedMint: P.mint, words: OTHER_WORDS }, 0);
    const c = newCard(P);
    await P.W.cardSetUp(c, { pin: '1234', recoverable: false });
    await binaryLoad(P, c, 4160, { pin: '1234' });
    c.tap();
    await P.W.cardSetLimit(c, { noPin: 0 });
    watchWallet(T.W, 'T');
    const till = appOn(T, { screen: 'confirm' });
    till.satUsd = () => 0;
    if (!hold) till.fcHoldThrough = () => 0;
    till.releaseHeldConfirm = () => { till._holdConfirmUntil = 0; till._holdConfirmFor = ''; };
    const pay0 = T.W.cardPay;
    let locked = 0;
    T.W.cardPay = function (link) {
      return pay0.apply(this, arguments).then((r) => {
        // the app left (the sheet ends with it), was locked, and was unlocked before this answer was heard
        link.released = true;
        till._fcFlowGen = (till._fcFlowGen || 0) + 1;
        lockApp(till);
        locked += 1;
        return r;
      });
    };
    /* (any PIN handed to the write, held or digits, as the review's probe counts it, rv-b30-pin-holder zz-probe-pay.js: a held PIN read here
     * would read as none after the lock and hide it; and the writes made, so the tap that follows is seen to be made, L3) */
    const w0 = T.W.cardWrite; const pins = [];
    let writes = 0;
    T.W.cardWrite = function (link, o) { writes += 1; if (o && o.pin) pins.push(o.pin); return w0.apply(this, arguments); };
    till.state.screen = 'confirm';
    till.asking = 65;
    T.nfc = c; c.tap();
    till.payByCard();
    await until('the payment’s pad', () => !!pad(till), 20000);
    pad(till).type('1234');
    await until('paid, and the lock', () => locked > 0, 30000);
    await new Promise((res) => setTimeout(res, 50));
    c.sent.length = 0; c.tap();
    await until('the change tap settled', () => !(till._fcTaps > 0) && !till._fcReceiveT, 30000);
    await new Promise((res) => setTimeout(res, 3000));
    await settle();
    ok(locked === 1 && verifies(c) === 0 && pins.length === 0, 'a payment’s change tap after a lock while the mint answered' + (hold ? ' (the held tap)' : '') + ': the payment’s PIN is not sent (M1c)',
      verifies(c) + ' VERIFY, PIN given ' + pins.length + ' time(s)');
    /* (not by making no tap: with no held tap the change's own tap is made, and reads the card, after the lock; with the held tap the change
     * went on in the payment's own tap, and no second one is made, L3) */
    ok(hold ? (writes === 0 && c.sent.length === 0) : (writes >= 1 && c.sent.length > 0), hold ? 'and the change went on in the payment’s own tap: no second tap'
      : 'and the change’s own tap is made after the lock', writes + ' write(s), ' + c.sent.length + ' sent to the card');
    ok(T.W.cardOwed().every((r) => r.card === c.key), 'and what did not go on stays owed to that card', JSON.stringify(T.W.cardOwed().map((r) => r.amount)));
    T.W.cardPay = pay0; T.W.cardWrite = w0;
  }

  /* ---- 16: a put-away with no screen lock, as the write's sheet ends (L-a: the one PIN number) ------------------------------------- */
  {
    const app = await start(H, A, 200);
    /* (the app's own put-away, 07-history-tokens-mints.js `putAway`, lifted out of its file as it is: its top-up of change is not this
     * test's, and does nothing) */
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '07-history-tokens-mints.js'), 'utf8');
    const at = src.indexOf('\n  putAway(on) {') + '\n  putAway(on) '.length;
    let depth = 0, end = at;
    for (; end < src.length; end++) { if (src[end] === '{') depth++; else if (src[end] === '}') { depth--; if (depth === 0) break; } }
    const putAway = new Function('window', 'return function (on) ' + src.slice(at, end + 1) + ';')(H.window).bind(app);
    app.tidyChangeLater = () => {};
    const tap0 = app.fcTap;
    let n = 0;
    app.fcTap = function () {
      n += 1;
      if (n === 2) {
        return Promise.resolve().then(() => {
          // put away and back, no lock (none is set here): the sheet's end is heard after it
          putAway(true); putAway(false);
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
    const kept = app._fcNotYetHeld ? app._fcNotYetHeld.pin : '';
    ok(/NOT ON THE CARD YET/.test(title(app)) && !kept, 'a put-away with no lock: NOT ON THE CARD YET keeps no PIN typed before it (L-a)', title(app) + ', held ' + (kept ? 'a PIN' : 'none'));
    A.sent.length = 0;
    A.tap();
    const before = A.balance();
    card(app).press('TRY AGAIN');
    await until('TRY AGAIN settled', () => !app._fcTaps && (!!pad(app) || verifies(A) > 0 || A.balance() > before), 60000);
    await settle();
    ok(!!pad(app) && verifies(A) === 0, 'and TRY AGAIN asks for it on the pad: none sent', 'pad ' + !!pad(app) + ', ' + verifies(A) + ' VERIFY');
    if (pad(app)) {
      pad(app).type('1234');
      await until('the money on A', () => A.balance() > before, 60000);
      await settle();
    }
    ok(A.balance() - before >= 200 && !pad(app), 'a fresh PIN after it is taken at once, and puts the money on', String(A.balance() - before));
    shut(app);
  }

  /* ---- 17: a TRANSFER's write cut short after its PIN was asked again past a lock: TAP CARD runs with the new flow (L-b) ----------- */
  {
    const app = appOn(H);
    const real = { fcTap: app.fcTap, fcAskPin: app.fcAskPin };
    let asks = 0, taps = 0, got = null;
    app.fcTap = function () { taps += 1; return Promise.reject(Object.assign(new Error('The card was taken away.'), { card: 'gone' })); };
    app.fcAskPin = function (o, then) { asks += 1; then(held(app, '1234')); };
    const f0 = app.fcFlowStart(held(app, '1234'), A.key);
    lockApp(app);
    // the TRANSFER's TAP CARD after the lock: the pad, a fresh PIN, the write's tap, cut short
    app.fcMoveWrite(H.W.mintUrl, f0.pin, f0, (e, p, pf) => { got = { p, pf }; return true; });
    await settle();
    const asks1 = asks, taps1 = taps;
    // TAP THE CARD AGAIN's TAP CARD, as the TRANSFER's own failed callback makes it (26f `fcMoveRun`): its PIN and its flow
    if (got) app.fcMoveWrite(H.W.mintUrl, got.p, got.pf || f0);
    await settle();
    ok(asks1 === 1 && taps1 === 1 && !!(got && got.pf) && got.pf !== f0, 'a TRANSFER’s write cut short after the PIN was asked again: its flow is the new one (L-b)',
      JSON.stringify({ asks: asks1, taps: taps1, newFlow: !!(got && got.pf && got.pf !== f0) }));
    ok(asks === 1 && taps === 2, 'and its TAP CARD taps with the fresh PIN, asking nothing more', JSON.stringify({ asks, taps }));
    Object.assign(app, real);
    const k = card(app); if (k) { const l = ['CANCEL', 'CLOSE', 'LATER', 'OK'].filter((x) => k.has(x))[0]; if (l) k.press(l); }
    await settle();
  }

  /* ---- 18: CHANGE PIN with the new PIN typed twice, then a lock before the tap: the wallet refuses the held PIN, and the screen is the
   * pad again (TRY AGAIN), never "A card PIN is 4 to 8 digits." with CLOSE alone (review of b30/pin-holder, L1) ------------------------ */
  {
    const H3 = await funded({ feePpk: 0 }, 60000);
    const c = newCard(H3);
    await H3.W.cardSetUp(c, { pin: '1234', recoverable: false });
    watchWallet(H3.W, 'H3');
    const app = appOn(H3);
    H3.nfc = c; c.tap();
    app.setState({ screen: 'home', stack: [], fc: null });
    app.goFlashcard();
    await until('the card read', () => app.state.fc && app.state.fc.key === c.key && !(app._fcTaps > 0));
    await settle();
    // the owner's proof given, and then the app locked (and unlocked) before the tap: once
    const ap0 = app.fcApprove;
    let lockNext = true;
    app.fcApprove = function () {
      return ap0.apply(this, arguments).then((r) => { if (lockNext) { lockNext = false; app._fcFlowGen = (app._fcFlowGen || 0) + 1; lockApp(app); } return r; });
    };
    app.fcChangePin();
    pad(app).type('4321');
    c.tap(); c.sent.length = 0;
    pad(app).type('4321');
    await until('the change refused', () => !(app._fcTaps > 0) && !!card(app), 30000);
    await settle();
    const k = card(app);
    const pinNow = () => Buffer.from(c.state.pin, 'hex').toString();
    ok(pinNow() === '1234' && verifies(c) === 0 && !!k && k.has('TRY AGAIN') && !/4 to 8 digits/.test(k.all),
      'CHANGE PIN after a lock: nothing is sent, the card keeps its PIN, and the screen offers TRY AGAIN (not "4 to 8 digits") (L1)',
      'PIN ' + (pinNow() === '1234' ? 'kept' : 'changed') + ', ' + verifies(c) + ' VERIFY, ' + (k ? k.all : 'no screen'));
    if (k && k.has('TRY AGAIN')) k.press('TRY AGAIN');
    await settle();
    ok(!!pad(app) && pad(app).title === 'NEW PIN', 'and TRY AGAIN is the new PIN’s pad', pad(app) ? pad(app).title : 'no pad');
    if (pad(app)) {
      pad(app).type('5555');
      c.tap();
      pad(app).type('5555');
      await until('the PIN changed', () => !(app._fcTaps > 0) && !!card(app), 30000);
      await settle();
    }
    ok(pinNow() === '5555' && /PIN CHANGED/.test(title(app)), 'a fresh PIN typed after it changes the card’s PIN', title(app));
    app.fcApprove = ap0;
    shut(app);
    // the same refusal from any other flow that reaches the wallet with a held PIN a lock made stale: the flow's own pad, or its TRY AGAIN
    const stale = Object.assign(new Error('A card PIN is 4 to 8 digits.'), { card: 'bad-pin', gone: true });
    let pinAgain = 0, again = 0;
    app.fcFailed(stale, { pinAgain: () => { pinAgain += 1; }, again: () => { again += 1; } });
    const k2 = card(app);
    if (k2 && k2.has('TRY AGAIN')) k2.press('TRY AGAIN');
    app.fcFailed(stale, { again: () => { again += 1; } });
    const k3 = card(app);
    if (k3 && k3.has('TRY AGAIN')) k3.press('TRY AGAIN');
    ok(pinAgain === 1 && again === 1, 'a stale held PIN refused in any flow: TRY AGAIN is its pad (pinAgain), or the flow again where it has none', JSON.stringify({ pinAgain, again }));
    // and a PIN that is not 4 to 8 digits is still said as it was
    app.fcFailed(Object.assign(new Error('A card PIN is 4 to 8 digits.'), { card: 'bad-pin' }), { again: () => {} });
    ok(/4 to 8 digits/.test(card(app) ? card(app).all : '') && !card(app).has('TRY AGAIN'), 'a PIN that is not 4 to 8 digits is said as before', card(app) ? card(app).all : '');
    shut(app);
    await settle();
  }

  /* ---- 19: the load at another mint keeps a held PIN as it is: never turned into text ("[object Object]"), and one a lock made stale is
   * none (review of b30/pin-holder, L2) ---------------------------------------------------------------------------------------------- */
  {
    const app = appOn(H);
    const real = { fcXlOpen: app.fcXlOpen, offlineNow: app.offlineNow, fcW: app.fcW };
    let x = null;
    app.fcXlOpen = function (v) { x = v; };
    app.offlineNow = () => false;
    const fcW0 = app.fcW;
    app.fcW = () => Object.assign(Object.create(fcW0.call(app)), { cardOnline: () => true });
    const look = { key: A.key, info: { pinSet: true }, record: { mint: MINT2, unit: 'sat' } };
    const h = held(app, '1234');
    app.fcXlBegin({ from: 'send', card: look, pin: h, cardUnit: 'sat', payUnit: 'sat', amount: 100 });
    const keptLive = x && x.pin;
    ok(keptLive === h && app.fcPinRead(keptLive) === '1234', 'the load at another mint keeps the held PIN itself, not its text (L2)',
      typeof keptLive === 'string' ? JSON.stringify(keptLive) : (keptLive === h ? 'the holder' : 'another value'));
    lockApp(app);
    app.fcXlBegin({ from: 'send', card: look, pin: h, cardUnit: 'sat', payUnit: 'sat', amount: 100 });
    ok(x && x.pin === '', 'and one typed before a lock is kept as none, to be asked again', JSON.stringify(typeof (x && x.pin) === 'string' ? x.pin : 'a holder'));
    // the source: no PIN is turned into text anywhere in the page
    const dir = path.join(__dirname, '..', 'build', 'app');
    const texts = fs.readdirSync(dir).filter((f) => /\.js$/.test(f)).reduce((n, f) => n.concat((fs.readFileSync(path.join(dir, f), 'utf8').match(/String\(\s*(?:[A-Za-z_$][\w$]*\.)*(?:pin|newPin|paidPin)\b[^)]*\)/g) || []).map((m) => f + ': ' + m)), []);
    ok(texts.length === 0, 'no card PIN is turned into text in the page (String(pin …))', texts.join('; '));
    Object.assign(app, real);
  }

  /* ---- 13: the page gives the wallet no PIN digits (watched above), and its source keeps it so ------------------------------------- */
  {
    ok(rawFromPage.length === 0, 'every card call the page made in this file carried a held PIN, never digits',
      rawFromPage.length + ' with digits' + (rawFromPage.length ? ': ' + Array.from(new Set(rawFromPage)).join(', ') : ''));
    const dir = path.join(__dirname, '..', 'build', 'app');
    const files = fs.readdirSync(dir).filter((f) => /\.js$/.test(f)).map((f) => ({ f, t: fs.readFileSync(path.join(dir, f), 'utf8') }));
    const all = files.map((x) => x.t).join('\n');
    // a method's body in the app class, from its first line to the next method's
    const body = (name) => { const m = new RegExp('\n  ' + name + '\\([^)]*\\) \\{\n([\\s\\S]*?)\n  \\}\n').exec(all); return m ? m[1] : ''; };
    // (a) the card pad's answer is held at once, and only the holder goes on
    const ask = body('fcAskPin');
    const submit = /onSubmit: \(pin\) => \{([\s\S]*?)\n      \},/.exec(ask);
    ok(!!submit && /const held = this\.fcPinHold\(pin\);/.test(submit[1]) && /then\(held\)/.test(submit[1]) && (submit[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').match(/\bpin\b/g) || []).length === 1,
      'the card PIN pad holds the PIN as it answers, and passes on only the holder (fcAskPin)', submit ? 'found' : 'no onSubmit');
    // (b) the one accessor: the wallet's cardPinRead is called by fcPinRead alone, and fcPinRead only by helpers that never pass the digits on
    const reads = files.reduce((n, x) => n + (x.t.match(/\bcardPinRead\(/g) || []).length, 0);
    ok(reads === 1 && /W\.cardPinRead\(h\)/.test(body('fcPinRead')), 'the wallet’s cardPinRead is read by the page in one place, fcPinRead', reads + ' call(s)');
    const callers = [];
    const methodRe = /\n  ([A-Za-z_$][\w$]*)\([^)\n]*\) \{\n([\s\S]*?)\n  \}\n/g;
    let m;
    while ((m = methodRe.exec(all))) { if (/\bfcPinRead\(/.test(m[2])) callers.push(m[1]); methodRe.lastIndex -= 2; }
    ok(callers.length > 0 && callers.every((c) => /^(fcPinLive|fcPinSame)$/.test(c)), 'and fcPinRead is used only by fcPinLive (a holder or none) and fcPinSame (a yes or no)',
      callers.join(', '));
    // (c) no other pad in the page answers with a card PIN: the app lock's pads try the lock's own PIN and touch no card
    const others = [];
    files.forEach((x) => {
      const re = /onSubmit: \(([a-z]+)(?:, warn)?\) => \{([\s\S]*?)\n {6,10}\},?\n/g;
      let o;
      while ((o = re.exec(x.t))) { if (x.f === '26f-flashcard.js' && o[1] === 'pin' && /fcPinHold/.test(o[2])) continue; others.push({ f: x.f, b: o[2] }); }
    });
    ok(others.length >= 3 && others.every((o) => !/card|fcW\(|cardPin/i.test(o.b.replace(/\/\/.*$/gm, ''))), 'every other PIN pad in the page is the app lock’s, and gives its PIN to no card',
      others.length + ' other pad(s): ' + others.map((o) => o.f).join(', '));
    // (d) and the wallet: the one call that turns a PIN into what the card is sent reads a holder through the accessor
    const wallet = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '08a-flashcard.js'), 'utf8');
    const hex = /function cardPinHex\(pin\) \{([\s\S]*?)\n  \}/.exec(wallet);
    ok(!!hex && /cardPinIsHeld\(pin\)/.test(hex[1]) && /cardPinRead\(pin\)/.test(hex[1]), 'the wallet seals a held PIN only through its one accessor (cardPinHex → cardPinRead)', hex ? 'found' : 'missing');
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
