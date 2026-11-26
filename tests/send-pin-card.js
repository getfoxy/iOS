'use strict';
/* send-pin-card.js — a card PIN typed for one card never reaches another (re-review N1 and N2, 2026-11-24).
 *
 *   1. SEND > FOXY CARD (fcSendRun, fcSendAsk): card A ends its first tap asking for its PIN (TAP AGAIN); its PIN is typed and B is held up. B is
 *      refused (A DIFFERENT CARD), nothing is asked of B under the PIN (no VERIFY_PIN), its tries stay 3, and nothing is put on it.
 *   2. The wallet's cardAdd asked with A's key and B held up: refused before any VERIFY_PIN, B's tries unchanged.
 *   3. cardKeysAsk: a PIN with no card named, or named for another card, is refused before anything is sent.
 *   4. The card first, then its PIN (the keeper, 2026-11-24, in place of PIN-first): SEND > FOXY CARD from home, with a card this phone
 *      knows to want its PIN, opens no pad before a card is read; the first tap reads card A and asks for its PIN (TAP AGAIN); with B
 *      held up the PIN is refused and B is asked nothing; with A held up again the money goes on A.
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

  /* ---- 4: SEND > FOXY CARD from home: the card first, then its PIN, and the PIN reaches the card read first alone ------------------- */
  {
    const app = appOn(H);
    await app.refreshBalance();
    // (the card last read is A, this phone's own, which wants its PIN: what used to open the PIN pad before any tap)
    H.nfc = A;
    A.tap();
    await H.W.cardLook(A, { short: true });
    app.setState({ screen: 'home', stack: [], fc: null });
    // (whether a PIN pad was up when the card was first asked anything: it must not be, the card is read first)
    let padAtRead = null;
    const send0 = A.send;
    A.send = function (apdu) { if (padAtRead === null) padAtRead = !!pad(app); return send0.apply(A, arguments); };
    app.fcSendCard();
    keyIn(app, 300);
    await until('the PIN pad after the read', () => !!pad(app));
    A.send = send0;
    ok(padAtRead === false, 'SEND > FOXY CARD opens no PIN pad before the card is read: the card is asked first', String(padAtRead));
    ok(pad(app).title === 'CARD PIN' && pad(app).cta === 'TAP AGAIN', 'the first tap reads card A and asks its PIN: CARD PIN, TAP AGAIN', pad(app).title + ' | ' + pad(app).cta);
    H.nfc = B;
    B.tap();
    B.sent.length = 0;
    const triesB = B.state.tries;
    pad(app).type('1234');
    await until('the refusal', () => !!card(app));
    ok(/DIFFERENT CARD/.test(card(app).title) && verifies(B) === 0 && B.state.tries === triesB, 'held up instead, B is refused and asked nothing under A’s PIN', card(app).title + ', ' + verifies(B) + ' VERIFY');
    // and with A held up again, from the start: its PIN goes to A, and the money goes on it
    card(app).press(card(app).has('TRY AGAIN') ? 'TRY AGAIN' : (card(app).has('CLOSE') ? 'CLOSE' : 'DONE'));
    const before = A.balance();
    H.nfc = A;
    A.tap();
    app.setState({ screen: 'home', stack: [], fc: null });
    app.fcSendCard();
    keyIn(app, 300);
    await until('the PIN pad for A', () => !!pad(app));
    pad(app).type('1234');
    await until('the money on A', () => A.balance() > before, 60000);
    await settle();
    ok(A.balance() - before === 300, 'with A held up, its PIN goes to it and the 300 go on A', String(A.balance() - before));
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
