'use strict';
/* flashcard-change-cleared.js: a PIN tap's CLEAR lets the card's keyset table go, and the keyset is taught again in that tap (Build 29).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/flashcard-change-cleared.js
 *
 * Build 28 on a real phone: a card spent to nothing, then topped up under the PIN on its owner's phone. CLEAR_SPENT freed the used
 * places and the card let go of every table entry no unspent piece names, the taught bit with it; the phone kept the table it had read
 * before the CLEAR, took the keyset as taught, and taught nothing. Every payment after that had no card-made change (with no PIN, all of
 * it dropped off). The suites missed it: only the owner's own phone sends CLEAR, and they paid on a second phone. Here the payments are
 * on the owner's phone. Pins:
 *   1  a first payment makes its change on the card (the keyset was taught at the set-up);
 *   2  a top-up's sizing counts the keyset the CLEAR will let go as one to teach (`cardTeachCount` with the clearing), so its tap keeps
 *      the teaching's time; without the clearing it is none, as before;
 *   3  after the card is paid to nothing and topped up under the PIN, the top-up teaches the keyset again and the next payment's change
 *      is all made by the card, nothing owed, and the log says the keyset was taught;
 *   4  the rarer shape: a full table of six entries, five no piece names, the card paid to nothing and topped up under the PIN; the
 *      next payment's change is made by the card;
 *   5  and the log line of a payment that asks no change of the card says why.
 */
const { funded, newCard, binaryLoad, CARD_V } = require('./flashcard-kit');
const { appOn, until, card, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};

(async () => {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(' ')); orig(...a); };

  // the owner's own phone is the till: it is the phone that sends CLEAR
  const setUp = async () => {
    const H = await funded({ feePpk: 0, mintOpts: { keyBits: 17 } }, 300000);
    const till = appOn(H, { screen: 'confirm' });
    till.satUsd = () => 0;
    const released = [];
    till.releaseHeldConfirm = (why) => { released.push(why); till._holdConfirmUntil = 0; till._holdConfirmFor = ''; };
    const pay = async (c, sats, label) => {
      released.length = 0;
      const from = lines.length;
      till.state.screen = 'confirm'; till.asking = sats; H.nfc = c; c.tap(); c.sent.length = 0;
      till.payByCard();
      await until(label, () => released.length >= 1 && !(till._fcTaps > 0), 30000).catch(() => {});
      await new Promise((r) => setTimeout(r, 200)); await settle();
      while (card(till)) { const k = card(till); till.dismissCard(till._blockedKind); await settle(); if (card(till) === k) break; }
      const owed = H.W.cardOwed().filter((r) => r.card === c.key).map((r) => r.amount || r.sats);
      return { owed, log: lines.slice(from) };
    };
    return { H, pay };
  };
  const made = (r) => r.log.filter((l) => /\[foxy\] card: (the card makes|no change is asked)/.test(l)).join(' | ');

  /* ---- 1 to 3: an emptied card topped up under the PIN ----------------------------------------------------------------------------- */
  {
    const { H, pay } = await setUp();
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234', recoverable: false });
    await binaryLoad(H, c, 4096, { pin: '1234' });
    c.tap(); await H.W.cardSetLimit(c, { noPin: 200000 });
    const a = await pay(c, 1000, 'first payment');
    ok(c.balance() === 3096 && !a.owed.length && /the card makes 3096 sats/.test(made(a)), '1  a first payment makes its change on the card', c.balance() + ' ' + made(a));
    await pay(c, c.balance(), 'the rest');
    ok(c.balance() === 0, '1  the rest paid exactly: the card holds nothing', String(c.balance()));

    c.tap();
    const seen = await H.W.cardLook(c, { mine: true });
    const plain = H.W.cardTeachCount(seen), clearing = H.W.cardTeachCount(seen, true);
    ok(plain === 0 && clearing === 1, '2  a top-up’s sizing counts the keyset its CLEAR lets go as one to teach', JSON.stringify({ plain, clearing, spent: seen.info && seen.info.spent }));

    const from = lines.length;
    await binaryLoad(H, c, 16384, { pin: '1234' });
    const topLog = lines.slice(from);
    ok(topLog.some((l) => /taught the keys of 1 keyset/.test(l)), '3  the top-up after the CLEAR teaches the keyset again', topLog.filter((l) => /taught|keysets/.test(l)).join(' | '));
    const b = await pay(c, 1262, 'after the top-up');
    ok(c.balance() === 15122 && !b.owed.length && /the card makes 15122 sats/.test(made(b)),
       '3  and the next payment’s change is all made by the card, nothing owed', JSON.stringify({ card: c.balance(), owed: b.owed, said: made(b) }));
  }

  /* ---- 4: a full table, five entries no piece names ------------------------------------------------------------------------------- */
  {
    const { H, pay } = await setUp();
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234', recoverable: false });
    await binaryLoad(H, c, 4096, { pin: '1234' });
    c.tap(); await H.W.cardSetLimit(c, { noPin: 200000 });
    const table = c.state.book && c.state.book.table;
    // (five more entries, taught and named by no piece, as a card that held other keysets once: the table is full)
    if (table) {
      let n = 1;
      table.forEach((x) => { if (x.state === 0) { x.keyset = '00ffee' + String(n++).padStart(10, '0'); x.state = 0x40 | 0x02; } });
    }
    ok(!!table && table.filter((x) => x.state !== 0).length === 6, '4  the card’s table is full: six entries', table ? String(table.filter((x) => x.state !== 0).length) : 'no table');
    await pay(c, c.balance(), 'all of it');
    await binaryLoad(H, c, 16384, { pin: '1234' });
    ok(table.filter((x) => x.state !== 0).length === 1, '4  the CLEAR and the load leave one entry, the keyset in use', String(table.filter((x) => x.state !== 0).length));
    const b = await pay(c, 1262, 'after the top-up');
    ok(c.balance() === 15122 && !b.owed.length && /the card makes 15122 sats/.test(made(b)),
       '4  and the next payment’s change is all made by the card', JSON.stringify({ card: c.balance(), owed: b.owed, said: made(b) }));
  }

  /* ---- 5: why no change is asked of the card --------------------------------------------------------------------------------------- */
  {
    const { H, pay } = await setUp();
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234', recoverable: false });
    await binaryLoad(H, c, 4096, { pin: '1234' });
    c.tap(); await H.W.cardSetLimit(c, { noPin: 200000 });
    // (the card forgets it was taught: its table entry keeps the keyset, without the taught bit)
    (c.state.book ? c.state.book.table : []).forEach((x) => { x.state &= ~2; });
    const r = await pay(c, 1000, 'untaught');
    ok(/no change is asked of the card \(the mint’s keyset in use is not taught to the card\)/.test(made(r)), '5  the log line says why no change is asked of the card', made(r));
  }

  console.log = orig;
  orig('card software ' + CARD_V);
  orig(failed ? failed + ' failed' : 'all pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
