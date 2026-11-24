'use strict';
/* send-pin-card.js — a card PIN typed for one card never reaches another (re-review N1 and N2, 2026-11-24).
 *
 *   1. SEND > FOXY CARD: card A ends its first tap asking for its PIN (TAP AGAIN); its PIN is typed and card B is held up. B is
 *      refused (A DIFFERENT CARD), nothing is asked of B under the PIN (no VERIFY_PIN), its tries stay 3, and nothing is put on it.
 *   2. The wallet's cardAdd asked with A's key and B held up: refused before any VERIFY_PIN, B's tries unchanged.
 *   3. cardKeysAsk: a PIN with no card named, or named for another card, is refused before anything is sent.
 *   PENDING (the keeper's decision, asked 2026-11-24): SEND > FOXY CARD's PIN typed before any card is read (PIN-first) goes to the
 *   card that answers. Kept as it was; said here, not tested as right or wrong.
 *
 *     node tests/send-pin-card.js
 */
const { funded, newCard } = require('./flashcard-kit');
const { appOn, until, pad, card, settle } = require('./flashcard-ui-kit');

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

  console.log('PENDING  SEND > FOXY CARD with its PIN typed before any card is read (PIN-first) goes to the card that answers: the keeper’s decision, asked 2026-11-24');
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
