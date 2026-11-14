'use strict';
/* flashcard-cert.js — a Cashu Card 2.3's certificate: who made the card, read off it and checked by the phone.
 *
 *     node tests/flashcard-cert.js
 *
 * The check (08a-flashcard.js `cardCertVerdict`) parses the container exactly, holds its one line to the statement's grammar, folds a
 * batch card's leaf up its path, and checks the issuer's signature, the card's key, its applet and its build against the issuers the
 * phone trusts. A card with no certificate, or one from an issuer the phone does not trust, is a DIY card; one naming a trusted issuer
 * that does not check out is refused. The check runs behind a switch that is off in this build: set-up reads no certificate and
 * refuses no card. Held to the test vectors of the certificate profile (tests/fixtures/cashucard-cert-vectors.json).
 */
const V = require('./fixtures/cashucard-cert-vectors.json');
const { funded, newCard } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

(async () => {
  const P = await funded({ feePpk: 0 }, 0);
  const W = P.W;
  const build = V.card.statement.match(/build=([0-9a-f]{64})/)[1];
  const trusted = { 'test-issuer': { keys: [V.issuer.issuer_public_key], builds: { '0203': [build] } } };
  const verdict = (hex, key, applet, issuers) => W.cardCertVerdict(hex, key, applet, issuers === undefined ? trusted : issuers);

  /* ---- 1: one card (form 01) ------------------------------------------------------------------------------------------------ */
  {
    const v = verdict(V.card.container, V.card.card_key, '0203');
    ok(v.kind === 'certified' && v.issuer === 'test-issuer', '1  a card the trusted issuer signed for is certified', JSON.stringify(v));
    const other = verdict(V.card.container, V.batchCards[0].card_key, '0203');
    ok(other.kind === 'unsupported' && other.why === 'key', '1  the same certificate on a card with another key is refused', JSON.stringify(other));
    ok(verdict(V.card.container, V.card.card_key, '0204').why === 'applet', '1  on another applet it is refused');
    const noBuild = { 'test-issuer': { keys: [V.issuer.issuer_public_key], builds: { '0203': ['00'.repeat(32)] } } };
    ok(verdict(V.card.container, V.card.card_key, '0203', noBuild).why === 'build', '1  a build the phone does not know is refused');
    const otherKey = { 'test-issuer': { keys: [V.card.card_key.slice(2)], builds: { '0203': [build] } } };
    ok(verdict(V.card.container, V.card.card_key, '0203', otherKey).why === 'signature', '1  a signature by any other key is refused');
    // one byte of the signature changed
    const sigAt = V.card.container.indexOf(V.card.signature);
    const bent = V.card.container.slice(0, sigAt) + (V.card.signature[0] === '6' ? '7' : '6') + V.card.container.slice(sigAt + 1);
    ok(verdict(bent, V.card.card_key, '0203').why === 'signature', '1  a signature changed in one place is refused');
    ok(verdict(V.card.container, V.card.card_key, '0203', {}).kind === 'diy', '1  an issuer the phone does not trust makes it a DIY card');
  }

  /* ---- 2: a batch (form 02): the leaf of the card's own key folds up its path to the signed top --------------------------------- */
  {
    for (const c of V.batchCards) {
      const v = verdict(c.container, c.card_key, '0203');
      ok(v.kind === 'certified', '2  batch card ' + c.index + ' folds to the top and is certified', JSON.stringify(v));
    }
    const swapped = verdict(V.batchCards[0].container, V.batchCards[1].card_key, '0203');
    ok(swapped.kind === 'unsupported' && swapped.why === 'leaf', '2  card 1 holding card 0’s certificate does not fold to the top', JSON.stringify(swapped));
  }

  /* ---- 3: what is not a certificate -------------------------------------------------------------------------------------------- */
  {
    ok(verdict('', V.card.card_key, '0203').kind === 'diy', '3  no certificate at all is a DIY card');
    ok(verdict(V.card.container + '00', V.card.card_key, '0203').why === 'unread', '3  a byte past the chain: not a container');
    ok(verdict(V.card.container.slice(0, -2), V.card.card_key, '0203').why === 'unread', '3  a container cut short: not one');
    ok(verdict('00'.repeat(1025), V.card.card_key, '0203').why === 'unread', '3  more than 1,024 bytes: not one');
    // the line with two spaces where one goes: not a statement, whatever signs it
    const lineHex = Buffer.from(V.card.statement, 'latin1').toString('hex');
    const two = Buffer.from(V.card.statement.replace(' form=', '  form='), 'latin1').toString('hex');
    const lenHex = (h) => (h.length / 2).toString(16).padStart(4, '0');
    const loose = V.card.container.replace(lenHex(lineHex) + lineHex, lenHex(two) + two);
    ok(loose !== V.card.container && verdict(loose, V.card.card_key, '0203').why === 'unread', '3  a line out of its grammar is no statement');
  }

  /* ---- 4: the switch is off in this build: set-up reads no certificate and refuses no card -------------------------------------- */
  {
    ok(W.cardCertOn() === false, '4  the certificate check is off in this build');
    const card = newCard(P);
    card.sent.length = 0;
    const done = await W.cardSetUp(card, { pin: '1234', recoverable: true }).then((c) => c, (e) => e);
    ok(done && done.mine === true && !card.sent.some((a) => a.slice(0, 4) === 'b01c'), '4  a card with no certificate is set up, and CERT_READ is never sent',
       (done && (done.card || done.message)) || String(card.sent.filter((a) => a.slice(0, 4) === 'b01c').length));
  }

  console.log('\n' + (failed ? failed + ' flashcard-cert check(s) failed' : 'all flashcard-cert checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
