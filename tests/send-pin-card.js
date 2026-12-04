'use strict';
/* send-pin-card.js — a card PIN typed for one card never reaches another (re-review N1 and N2, 2026-11-24).
 *
 *   1. SEND > FOXY CARD (fcSendRun, fcSendAsk): card A ends its first tap asking for its PIN (TAP AGAIN); its PIN is typed and B is held up. B is
 *      refused (A DIFFERENT CARD), nothing is asked of B under the PIN (no VERIFY_PIN), its tries stay 3, and nothing is put on it.
 *   2. The wallet's cardAdd asked with A's key and B held up: refused before any VERIFY_PIN, B's tries unchanged.
 *   3. cardKeysAsk: a PIN with no card named, or named for another card, is refused before anything is sent.
 *   4. The amount, then the PIN, then the tap (the keeper, 2026-12-02, option B; this replaces 2026-11-24's "card first, then PIN",
 *      which this section pinned until Build 30): SEND > FOXY CARD from home, with a card this phone knows to want its PIN, opens the
 *      pad (TAP CARD) before any card is asked anything, and two taps put the money on A. The PIN is bound to whichever card is tapped:
 *      typed for A with B held up, it goes to B alone (B refuses it, WRONG PIN), A is asked nothing, and nothing goes on either card.
 *      The guards the PIN must pass first are tests/send-pin-first.js.
 *
 *     node tests/send-pin-card.js
 */
const { funded, newCard } = require('./flashcard-kit');
const { appOn, until, pad, card, settle, keyIn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const verifies = (c) => c.sent.filter((a) => /^b040/i.test(a)).length;

(async () => {
  const H = await funded({}, 6000);
  const A = newCard(H);
  await H.W.cardSetUp(A, { pin: '1234' });
  const B = newCard(H);
  B.tap();
  await H.W.cardSetUp(B, { pin: '5678' });

  /* ---- 1: SEND > FOXY CARD, TAP AGAIN with another card ---------------------------------------------------------------------- */
  {
    const app = appOn(H);
    await app.refreshBalance();
    H.nfc = A;
    A.tap();
    app.fcSendRun(500, '', 'sat');
    await until('the PIN pad for card A', () => !!pad(app));
    ok(pad(app).title === 'CARD PIN' && pad(app).cta === 'TAP AGAIN', 'card A ends its tap asking for its PIN: CARD PIN, TAP AGAIN', pad(app).title + ' | ' + pad(app).cta);
    H.nfc = B;
    B.tap();
    B.sent.length = 0;
    const tries = B.state.tries, before = B.balance();
    pad(app).type('1234');
    await until('the refusal', () => !!card(app));
    await settle();
    ok(!!card(app) && /DIFFERENT CARD/.test(card(app).title), 'card B held up for A’s PIN is refused: A DIFFERENT CARD', card(app) && (card(app).title + ' | ' + card(app).reason));
    ok(verifies(B) === 0 && B.state.tries === tries, 'nothing is asked of B under A’s PIN: no VERIFY_PIN, its tries unchanged', verifies(B) + ' VERIFY, tries ' + B.state.tries);
    ok(B.balance() === before && H.W.cardOwed().every((r) => r.card !== B.key), 'and nothing is made or put on for B', String(B.balance()));
  }

  /* ---- 2: cardAdd named for A with B held ----------------------------------------------------------------------------------- */
  {
    H.nfc = B;
    B.tap();
    B.sent.length = 0;
    const tries = B.state.tries;
    const got = await H.W.cardAdd(B, { pin: '1234', only: A.key, sats: 100 }).then(() => 'added', (e) => (e && e.card) || String(e));
    ok(got === 'wrong-card' && verifies(B) === 0 && B.state.tries === tries, 'cardAdd for A with B held: wrong-card before any VERIFY_PIN, B’s tries unchanged', got + ', ' + verifies(B) + ' VERIFY, tries ' + B.state.tries);
  }

  /* ---- 3: cardKeysAsk ------------------------------------------------------------------------------------------------------- */
  {
    let sent = 0;
    const link = { send: () => { sent += 1; return Promise.reject(new Error('no card')); } };
    const fake = { key: B.key, record: { refundKey: '' }, info: { pinSet: true } };
    // (called as the page would, not from a test file: tests/harness.js names the card for a test's own call)
    const asPage = new Function('W', 'l', 'c', 'o', 'return W.cardKeysAsk(l, c, "1234", o);');
    const call = (opts) => asPage(H.W, link, fake, opts).then(() => 'went on', (e) => (e && e.card) || String(e));
    const none = await call({});
    const other = await call({ only: A.key });
    ok(none === 'no-card' && other === 'wrong-card' && sent === 0, 'cardKeysAsk: a PIN with no card named is no-card, one for another card wrong-card, nothing sent', none + ' / ' + other);
  }

  /* ---- 4: SEND > FOXY CARD from home: the amount, the PIN, then the card; two taps; the PIN bound to the card tapped ------------- */
  {
    const app = appOn(H);
    await app.refreshBalance();
    // (the card last read is A, this phone's own, which wants its PIN: the pad comes first)
    H.nfc = A;
    A.tap();
    await H.W.cardLook(A, { short: true });
    app.setState({ screen: 'home', stack: [], fc: null });
    const sentA = A.sent.length;
    let taps = 0;
    const tap0 = app.fcTap;
    app.fcTap = function () { taps += 1; return tap0.apply(this, arguments); };
    app.fcSendCard();
    keyIn(app, 300);
    await until('the PIN pad before any tap', () => !!pad(app));
    ok(pad(app).title === 'CARD PIN' && pad(app).cta === 'TAP CARD' && taps === 0 && A.sent.length === sentA,
      'SEND > FOXY CARD: the PIN pad comes before the tap (CARD PIN, TAP CARD), and no card is asked anything first', pad(app).title + ' | ' + pad(app).cta + ', taps ' + taps);
    const before = A.balance();
    pad(app).type('1234');
    await until('the money on A', () => A.balance() > before, 60000);
    await settle();
    ok(A.balance() - before === 300 && taps === 2, 'its PIN goes to A, and the 300 go on A in two taps', (A.balance() - before) + ' in ' + taps + ' taps');
    app.fcTap = tap0;
    // A's PIN typed, and B held up: bound to B, the card tapped, and to it alone; B refuses it, and nothing is made
    card(app) && card(app).press(card(app).has('DONE') ? 'DONE' : 'CLOSE');
    H.nfc = B;
    B.tap();
    B.sent.length = 0;
    A.sent.length = 0;
    const triesB = B.state.tries, owed0 = H.W.cardOwed().length, haveB = B.balance();
    app.setState({ screen: 'home', stack: [], fc: null });
    app.fcSendCard();
    keyIn(app, 300);
    await until('the PIN pad', () => !!pad(app));
    pad(app).type('1234');
    await until('the refusal', () => !!card(app) && /WRONG PIN/.test(card(app).title), 60000);
    await settle();
    ok(verifies(B) === 1 && B.state.tries === triesB - 1 && A.sent.length === 0,
      'held up instead, B is the card the PIN goes to: one VERIFY_PIN to B, which refuses it; A is asked nothing', verifies(B) + ' VERIFY to B, tries ' + B.state.tries + ', A asked ' + A.sent.length);
    /* (this phone is B's holder, so B's keys come from this phone and the PIN is first shown to B in the write: the pieces made are
     * owed to B, the card the PIN was bound to, and to no other card) */
    const newOwed = H.W.cardOwed().slice(owed0);
    ok(B.balance() === haveB && newOwed.every((r) => r.card === B.key), 'and nothing goes on B; anything made is owed to B alone, never to A',
      B.balance() + ' / ' + JSON.stringify(newOwed.map((r) => String(r.card).slice(0, 8))));
    // B's tries back for what follows
    card(app).press(card(app).has('CANCEL') ? 'CANCEL' : 'CLOSE');
    H.nfc = B;
    B.tap();
    await H.W.cardLook(B, { short: true });
  }

  /* ---- 5: money waiting for two cards, off any card's screen: the card first, then its PIN, held to that card ------------------- */
  {
    const app = appOn(H);
    const owed0 = H.W.cardOwed, write0 = H.W.cardWrite;
    H.W.cardOwed = () => [{ card: A.key, amount: 10, sats: 10, unit: 'sat', kind: 'load' }, { card: B.key, amount: 20, sats: 20, unit: 'sat', kind: 'load' }];
    let wrote = null;
    H.W.cardWrite = function (link, o) { wrote = o || {}; return Promise.reject(Object.assign(new Error('stopped here'), { card: 'gone' })); };
    let padAtRead = null;
    const send0 = B.send;
    B.send = function () { if (padAtRead === null) padAtRead = !!pad(app); return send0.apply(B, arguments); };
    H.nfc = B;
    B.tap();
    app.setState({ screen: 'home', stack: [], fc: null });
    app.fcWriteAsk({});
    await until('the PIN pad after the read', () => !!pad(app));
    B.send = send0;
    ok(padAtRead === false, 'money waiting for two cards: the card is read before any PIN pad', String(padAtRead));
    pad(app).type('5678');
    await until('the write', () => !!wrote, 20000);
    ok(!!wrote && wrote.only === B.key, 'and the write after the PIN is held to the card read first', wrote && String(wrote.only).slice(0, 12));
    H.W.cardOwed = owed0; H.W.cardWrite = write0;
    await settle();
  }

  /* ---- 6: the card's keys not known after all (keys-needed, nothing made): TRY AGAIN asks the PIN for the same card, and it goes on --- */
  {
    const app = appOn(H);
    await app.refreshBalance();
    const prep0 = app.fcSendPrepare;
    let once = true;
    app.fcSendPrepare = function () {
      if (once) { once = false; return Promise.reject(Object.assign(new Error('The card\u2019s keys are needed.'), { card: 'keys-needed' })); }
      return prep0.apply(this, arguments);
    };
    const before = A.balance();
    H.nfc = A;
    A.tap();
    app.setState({ screen: 'home', stack: [], fc: null });
    app.fcSendCard();
    keyIn(app, 200);
    await until('the PIN pad for A', () => !!pad(app));
    pad(app).type('1234');
    await until('the keys-needed card', () => !!card(app) && card(app).has('TRY AGAIN'));
    card(app).press('TRY AGAIN');
    await until('the PIN pad again', () => !!pad(app));
    pad(app).type('1234');
    await until('the money on A, or a refusal', () => A.balance() > before || (!!card(app) && /DIFFERENT CARD/.test(card(app).title)), 60000);
    await settle();
    ok(A.balance() - before === 200 && !(card(app) && /DIFFERENT CARD/.test(card(app).title)),
      'keys-needed, then TRY AGAIN: the PIN asked again is for the same card, which is not refused as another, and the money goes on (re-review R2)', String(A.balance() - before) + ' ' + (card(app) ? card(app).title : ''));
    app.fcSendPrepare = prep0;
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
