'use strict';
/* held-pin-runs.js — the printed code's and the card 3.3 calls take the PIN as the page gives it, held (Build 31's merge).
 *
 *     node tests/held-pin-runs.js
 *
 * Since Build 30 the page never hands the wallet a PIN's digits: the pad's PIN is held (08a-flashcard.js `cardPinHold`), and only the
 * wallet reads it (`cardPinRead`, through `cardPinHex`). qr/phone's suites were written with digits. Here, on the real wallet:
 *   1. a held PIN a lock came after (`cardPinsForget`) is refused by each of qr/phone's PIN calls before anything is sent to the card:
 *      no VERIFY_PIN, nothing written;
 *   2. a held PIN that is still good is the PIN the card is shown (VERIFY_PIN sent, the search reads the openings);
 *   3. qr/phone's real-wallet suites run again with every PIN held (tests/flashcard-kit.js, FOXY_HELD_PIN=1), each in a child. */
const { spawnSync } = require('child_process');
const path = require('path');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : '  (' + detail + ')'));
  if (!good) failed += 1;
};
const SUITES = ['card-change-pin-33.js', 'card-get-change-33.js', 'qr-claim-flows.js', 'qr-claim-attacks.js'];

(async () => {
  process.env.FOXY_CARD_VERSION = process.env.FOXY_CARD_VERSION || '3.2';
  const { funded, newCard } = require('./flashcard-kit');
  const H = await funded({}, 9000);
  const card = newCard(H, undefined, { version: '3.3' });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  // VERIFY_PIN (INS 40) and every command after the select, as the card saw them
  const verifies = () => card.sent.filter((a) => a.slice(2, 4) === '40').length;
  const why = (p) => Promise.resolve().then(() => p()).then(() => 'went on', (e) => (e && (e.card || e.message)) || String(e));

  // 1. a PIN held, then a lock: every one of qr/phone's PIN calls refuses it, the card shown nothing
  const calls = {
    cardQrTap: (pin) => H.W.cardQrTap(card, { pin, only: card.key }),
    cardQrSearch: (pin) => H.W.cardQrSearch(card, { pin, only: card.key }),
    cardQrLoadFast: (pin) => H.W.cardQrLoadFast(card, { pin, only: card.key }),
    cardQrAdd: (pin) => H.W.cardQrAdd(card, { pin, only: card.key, oneTap: true }),
    cardGuestLook: (pin) => H.W.cardGuestLook(card, { pin, only: card.key }),
    cardChangeFill: (pin) => H.W.cardChangeFill(card, { pin, only: card.key }),
    cardChangeLoad: (pin) => H.W.cardChangeLoad(card, { pin, only: card.key, rows: [] }),
  };
  for (const [name, call] of Object.entries(calls)) {
    if (typeof H.W[name] !== 'function') { ok(false, '1  ' + name + ' is a wallet call', 'missing'); continue; }
    const held = H.W.cardPinHold('1234');
    H.W.cardPinsForget();
    card.tap(); card.sent.length = 0;
    const said = await why(() => call(held));
    ok(said === 'bad-pin' && verifies() === 0, '1  ' + name + ': a PIN held before a lock is refused as bad-pin, and the card is shown no PIN',
      JSON.stringify({ said, verifies: verifies() }));
  }

  // 2. a held PIN still good is the PIN the card is shown
  {
    const held = H.W.cardPinHold('1234');
    card.tap(); card.sent.length = 0;
    const said = await why(() => H.W.cardQrSearch(card, { pin: held, only: card.key }));
    ok(verifies() >= 1 && !/bad-pin/.test(said), '2  cardQrSearch: a held PIN with no lock since is shown to the card', JSON.stringify({ said, verifies: verifies() }));
  }

  // 3. the suites, every PIN held
  for (const s of SUITES) {
    const r = spawnSync(process.execPath, [path.join(__dirname, s)], { encoding: 'utf8', env: Object.assign({}, process.env, { FOXY_HELD_PIN: '1' }),
      timeout: 1800000, maxBuffer: 1 << 28 });
    const lines = String(r.stdout || '').split('\n');
    const fails = lines.filter((l) => /^(FAIL|THREW)/.test(l));
    ok(!r.error && !r.signal && r.status === 0 && !fails.length, '3  ' + s + ' with every PIN held',
      JSON.stringify({ status: r.status, signal: r.signal, fails: fails.slice(0, 3) }));
  }
  console.log(failed ? failed + ' held-PIN checks failed' : 'all held-PIN checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + ((e && e.stack) || e)); process.exit(1); });
