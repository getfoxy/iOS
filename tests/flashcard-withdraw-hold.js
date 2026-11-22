'use strict';
/* flashcard-withdraw-hold.js — a holder's own WITHDRAW holds the card for less, with every money check as it was (2026-11-21).
 *
 *     node tests/flashcard-withdraw-hold.js
 *
 * Measured on an iPhone 17 and a 3.0 card, all 35 pieces taken off a minute after this phone loaded them held the card 4.32 s in 52
 * commands, eighteen of them GET_DLEQ for proofs this phone already had. This pins the command list of that withdrawal:
 *
 *   - no GET_DLEQ for a piece exactly as this phone put it on the card (`cardLoadedHas`, its keys at hand): it was made from the mint's
 *     answer to this phone's own swap, whose proof the library checked;
 *   - every other piece still proved before it is named: a phone with no record of the load reads every proof, and a piece that differs
 *     from the record in its point is read too;
 *   - the card's log (GET_LOG, its receipts) read in the withdrawal's own tap, as before b30 (the keeper's rule of 2026-11-21: deferring
 *     it to the owner's next look was not worth its tenth of a second), and no table of keysets for all of a card (no change is made in
 *     that tap);
 *   - six outputs at the most, one OUTPUTS command, for the same amount;
 *   - the lift and put-back of the limit, the PIN, BEGIN and SIGN as they were.
 */
const { funded, newCard, settle } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const NAMES = { a4: 'SELECT', '01': 'GET_INFO', '10': 'GET_PUBKEY', '16': 'GET_CARD', '17': 'GET_PIECES', '18': 'GET_LOG', '1a': 'GET_DLEQ',
  '22': 'BEGIN', '23': 'OUTPUTS', '24': 'SIGN', '34': 'SET_LIMIT_OWNER', '37': 'TELL_TIME', '40': 'VERIFY_PIN', '44': 'GET_NONCE', '45': 'ALLOW_LOAD' };
const name = (a) => (NAMES[a.slice(2, 4)] || a.slice(2, 4)) + (a.slice(2, 4) === '16' ? '/' + parseInt(a.slice(4, 6), 16) : '');
const counts = (card) => card.sent.reduce((o, a) => { const n = name(a); o[n] = (o[n] || 0) + 1; return o; }, {});
const placed = (card) => card.state.slots.filter((x) => x.status === 1);
const quiet = (c) => { const lines = []; c.window.console.log = (...a) => lines.push(a.join(' ')); c.window.console.warn = (...a) => lines.push('WARN ' + a.join(' ')); return lines; };

// a card set up by this phone, a daily limit of 600 on it, and 2,500 loaded by this phone
async function loadedHere() {
  const H = await funded({ feePpk: 0 }, 60000);
  const lines = quiet(H);
  H.window.console.error = () => {};
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardSetLimit(card, { sats: 600 });
  card.tap();
  await H.W.cardAdd(card, { sats: 2500, pin: '1234' });
  return { H, card, lines };
}

(async () => {
  /* ---- all of it, a minute after this phone loaded it ---------------------------------------------------------------------------- */
  {
    const { H, card, lines } = await loadedHere();
    const n = placed(card).length;
    const was = await H.W.balanceSats();
    card.tap();
    card.sent.length = 0;
    lines.length = 0;
    const got = await H.W.cardWithdraw(card, { pin: '1234' }).then((r) => r, (e) => e);
    const c = counts(card);
    const list = card.sent.map(name).join(' ');
    console.log('      withdrawal of all ' + n + ' pieces after this phone’s own load: ' + card.sent.length + ' commands: ' + list);
    ok(got.amount === 2500 && (await H.W.balanceSats()) - was === 2500 && placed(card).length === 0 && card.state.record.limit === 600,
       'all ' + n + ' pieces come off, 2,500 into this phone, and the limit of 600 is back on the card', JSON.stringify({ amount: got.amount, left: placed(card).length, limit: card.state.record.limit }));
    ok(!c.GET_DLEQ && lines.some((l) => new RegExp('proved before they are named: ' + n + ' of ' + n + ' proven \\(' + n + ' by this phone’s own record of loading them, ' + n + ' not read\\).*\\(0 more command').test(l)),
       'no GET_DLEQ: every piece is exactly one this phone put on the card, and the log says so', lines.filter((l) => /proved before/.test(l)).join(' | '));
    ok(c.GET_LOG >= 1 && !!(got.card && got.card.log) && !c['GET_CARD/2'] && c['GET_CARD/0'] === 1,
       'the log read in the withdrawal’s own tap (GET_LOG), and no table of keysets; the record read once', JSON.stringify(c));
    ok(c.OUTPUTS === 1 && c.BEGIN === 1 && c.SIGN === 1 && c.VERIFY_PIN === 1 && c.SET_LIMIT_OWNER === 2 && c.ALLOW_LOAD === 1 && c.GET_INFO === 2,
       'one OUTPUTS command (six outputs at the most); the PIN, the lift and its put-back, the grant and the owner’s GET_INFO as ever', JSON.stringify(c));
    const swap = lines.filter((l) => /card: signed in/.test(l)).join(' | ');
    const outs = Number((/, (\d+) outputs /.exec(swap) || [])[1]);
    ok(outs > 0 && outs <= 6, 'the swap is set out with at most six outputs', swap);
    ok(card.sent.length <= 35, 'in no more than 35 commands (the measured tap was 52 for 35 pieces; this card holds ' + n + ')', String(card.sent.length));
    // the owner's next look reads the log too, as every look of the owner's does
    card.tap();
    card.sent.length = 0;
    const look = await H.W.cardLook(card, { mine: true });
    ok(counts(card).GET_LOG >= 1 && !!look.log, 'the owner’s next look reads the log as ever', JSON.stringify(counts(card)));
    await settle();
  }

  /* ---- pieces this phone does not know: still proved ------------------------------------------------------------------------------ */
  {
    const { H, card, lines } = await loadedHere();
    const n = placed(card).length;
    // the record of what this phone put on the card gone (a phone restored from its words), every proof is read and checked
    H.storage.removeItem('foxy.flashcard.loaded');
    card.tap();
    card.sent.length = 0;
    lines.length = 0;
    const got = await H.W.cardWithdraw(card, { pin: '1234' }).then((r) => r, (e) => e);
    const c = counts(card);
    console.log('      the same with no record of the load: ' + card.sent.length + ' commands: ' + card.sent.map(name).join(' '));
    ok(got.amount === 2500 && c.GET_DLEQ === Math.ceil(n / 2) && lines.some((l) => new RegExp('proved before they are named: ' + n + ' of ' + n + ' proven, ').test(l)),
       'with no record of the load every piece’s proof is read, two to a command, and checked', JSON.stringify({ amount: got.amount, dleq: c.GET_DLEQ, pieces: n }));
    await settle();
  }
  {
    const { H, card, lines } = await loadedHere();
    const n = placed(card).length;
    // a record that differs from the card in one piece's point: that piece is read (and the card's real proof proves it)
    const all = JSON.parse(H.storage.getItem('foxy.flashcard.loaded'));
    const row = all[card.key];
    const one = Object.keys(row.pieces)[0];
    row.pieces[one].C = '02' + 'ab'.repeat(32);
    H.storage.setItem('foxy.flashcard.loaded', JSON.stringify(all));
    card.tap();
    card.sent.length = 0;
    lines.length = 0;
    const got = await H.W.cardWithdraw(card, { pin: '1234' }).then((r) => r, (e) => e);
    const c = counts(card);
    ok(got.amount === 2500 && c.GET_DLEQ === 1 && lines.some((l) => new RegExp('proved before they are named: ' + n + ' of ' + n + ' proven \\(' + (n - 1) + ' by this phone’s own record of loading them, ' + (n - 1) + ' not read\\)').test(l)),
       'a piece whose point is not the one on the record is read and proved, the rest not', JSON.stringify({ amount: got.amount, dleq: c.GET_DLEQ }));
    await settle();
  }
  {
    // another phone's till, paid from a card this phone did not load: every piece it names is proved (nothing here changes a till)
    const { H, card, lines } = await loadedHere();
    const T = await funded({ sharedMint: H.mint, words: require('./flashcard-kit').OTHER_WORDS }, 0);
    quiet(T);
    card.tap();
    card.sent.length = 0;
    const paid = await T.W.cardPay(card, { sats: 500, pin: '1234' }).then((r) => r, (e) => e);
    const named = card.state.slots.filter((x) => x.status === 2).length;
    ok(paid.sats === 500 && named > 0 && counts(card).GET_DLEQ === Math.ceil(named / 2), 'a till with no record of the load reads the proof of every piece it names', JSON.stringify({ paid: paid.sats, refused: paid.card, dleq: counts(card).GET_DLEQ, named }));
    lines.length = 0;
    await settle();
  }

  console.log(failed ? '\n' + failed + ' flashcard-withdraw-hold check(s) failed' : '\nflashcard-withdraw-hold: all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
