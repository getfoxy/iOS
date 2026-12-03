'use strict';
/* flashcard-setup-holds.js: a card is held only as long as its own work needs, and never while the mint is asked (the keeper's rule of
 * 2026-11-21).
 *
 *     node tests/flashcard-setup-holds.js
 *
 *   1  the owner's set-up: the read after it asks the card its grant, GET_INFO once, its record and its secret (`cardSetUpAfter`), and
 *      gives the card as the whole read of the next tap gives it (dollars and bitcoin, with and without the holder's numbers);
 *   2  a holder's set-up (`cardSetUpFor`): taught its mint's keys, and its state from one GET_INFO, no second SELECT or VERIFY, the card
 *      as the short read of the next tap gives it; with `only` (the send's first tap proved it) no AUTH, and another card refused;
 *   3  SEND > FOXY CARD to a new card is three taps: the read, the set-up alone, and the first deposit alone; the mint is asked between
 *      the second and the third, never while a sheet is up; the deposit's tap takes the first tap's proof (no AUTH);
 *   4  left after the set-up's tap (the deposit's sheet cancelled): the card is set up with nothing on it, the pieces are owed to it on
 *      this phone (NOT ON THE CARD YET, TRY AGAIN or LATER), and its next tap with the PIN puts them on;
 *   5  the mint not reached after the set-up's tap: nothing made, nothing owed, the card set up and empty; TRY AGAIN makes the pieces with
 *      no card held, then the deposit's tap;
 *   6  a payment from a card with no owner, within its limit and its no-PIN allowance: its commands, pinned (no AUTH, no PIN, no wait, no
 *      mint asked while the sheet is up), and the screens' estimate of it is the tap's own work, about a second and a half, not a floor of
 *      three seconds the card no longer waits;
 *   7  SEND > FOXY CARD from a stranger's phone to an owned card: the PIN asked before any tap, even with no card on file (a); two taps,
 *      the first reading, proving (AUTH), showing the PIN and asking the keys of the load's date, the mint asked between them with no
 *      sheet up, the second showing the PIN once and writing, with no AUTH (b, c); no grant asked by a phone that is not the card's
 *      holder (d); a load's tap budgeted at 170 ms a piece, the five seconds and the four of change standing (e);
 *   8  a card of 3.0 takes no load by its owner's grant alone: its owner's load without the PIN is refused before anything is written
 *      (`pin-needed`), and with it the PIN is shown and the grant given; a card of 2.3 as it was (f);
 *   9  a pretend card that says the real card's key and replays its PIN key's signature, at the writing tap or the set-up's: refused at its
 *      AUTH, before anything is written (review M1);
 *   10 a load's tap budgeted at this card's own time a piece where this phone has timed it (the slowest of its last writes and a tenth),
 *      else 230 ms; the five seconds hold at a full drawer's 257 ms (review M3);
 *   11 between the taps the screen says the money is made for this card next and that it is tapped once more; once it is made the last
 *      tap's sheet comes up with nothing pressed; that sheet cancelled, NOT ON THE CARD YET with TRY AGAIN and LATER alone (the keeper's
 *      rule, `fcNotYet`); TRY AGAIN is the sheet again with no PIN pad (the PIN typed for the flow kept while that screen is up, and
 *      nowhere else), held to this card (another card held up: nothing sent to it, the PIN never);
 *      LATER leaves it owed here, and its row in the history keeps TAP CARD (review M2);
 *   12 the wallet's cardAdd and a card's SWAP: the first tap reads and learns the keys, the mint is asked with the card away, the write is
 *      a tap of its own; the PIN once a tap; an owner's write with a stale PIN on a card of 2.3 sends no PIN (3.x: it is refused, nothing
 *      written, and costs one try, said).
 */
const { funded, newCard, OTHER_WORDS, CARD_V } = require('./flashcard-kit');
const { appOn, until, pad, card: cardUp, settle, keyIn, welcome, named } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
// SEND > FOXY CARD asks the card's PIN before any tap (every card needs its PIN to be loaded, 26f-flashcard.js `fcSendPinFirst`): typed
// here, and dropped where the card turns out to be new (its set-up asks for a PIN of its own)
const pinAhead = (a) => { const p = pad(a); if (p && p.title === 'CARD PIN') p.type('8642'); };
const insOf = (sent) => sent.map((a) => (a.slice(0, 4) === '00a4' ? 'a4' : a.substr(2, 2)));
// what a read says of a card that matters to its screen and to what is made for it next
const view = (c) => ({
  key: c.key, mine: !!c.mine, balance: c.balance, pieces: (c.pieces || []).length, slots: (c.slots || []).length, design: c.design || '',
  record: (({ set, unit, limit, refundKey, mint, design, budget, windowOff, rolls, noPinStart, headerBits, headerHash }) =>
    ({ set, unit, limit, refundKey, mint, design, budget, windowOff, rolls, noPinStart, headerBits, headerHash }))(c.record || {}),
  info: (({ owner, pinSet, pin, hasRecord, recordSet, setUp, locked, unspent, spent, changeOwed, format, version, limit, tapLimit, tapSaid,
            noPin, rate, rateSaid, windowStart, spentToday, loadsLeft, twoUnits, guests, sealed }) =>
    ({ owner, pinSet, pin, hasRecord, recordSet, setUp, locked, unspent, spent, changeOwed, format, version, limit, tapLimit, tapSaid,
       noPin, rate, rateSaid, windowStart, spentToday, loadsLeft, twoUnits, guests, sealed }))(c.info || {}),
  keysets: (c.keysets || []).map((x) => x.keyset + ':' + (x.keys ? 'keys' : '-')).sort().join(),
  day: c.day, tap: c.tap, noPinLeft: c.noPin, units: c.units ? { sat: c.units.sat.balance, usd: c.units.usd.balance } : null,
});
const diff = (a, b, at) => {
  const out = [];
  const walk = (x, y, p) => {
    if (x && y && typeof x === 'object' && typeof y === 'object') {
      for (const k of new Set(Object.keys(x).concat(Object.keys(y)))) walk(x[k], y[k], p + '.' + k);
      return;
    }
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push(p + ': ' + JSON.stringify(x) + ' / ' + JSON.stringify(y));
  };
  walk(a, b, at || '');
  return out;
};

(async () => {
  /* ---- 1: the owner's set-up, its read after it ------------------------------------------------------------------------------------ */
  for (const [name, units, opts] of [
    ['bitcoin, no numbers', undefined, { pin: '1234', recoverable: true }],
    ['bitcoin, both numbers at a price', undefined, { pin: '1234', recoverable: true, tapLimit: 3000, noPin: 800, price: 60000 }],
    ['dollars, both numbers', ['sat', 'usd'], { pin: '1234', recoverable: true, unit: 'usd', tapLimit: 1000, noPin: 300, price: 60000 }],
  ]) {
    const H = await funded(units ? { units } : {}, 5000);
    const c = newCard(H);
    c.tap();
    c.sent.length = 0;
    const set = await H.W.cardSetUp(c, opts);
    const list = insOf(c.sent);
    const after = list.slice(list.lastIndexOf('38') + 1).join(' ');
    ok(after === '44 45 01 16 1d 44 16', '1  ' + name + ': the read after the set-up is the grant, GET_INFO, the record and the secret, 7 commands (was 15)', after);
    ok(list.filter((x) => x === 'a4').length === 1 && list.filter((x) => x === '15').length === 1 && !list.includes('18'),
       '1  ' + name + ': one SELECT and one AUTH in the whole tap, and no log read', list.join(' '));
    c.tap();
    const whole = await H.W.cardLook(c, { mine: true, price: opts.price });
    const d = diff(view(set), view(whole));
    ok(d.length === 0, '1  ' + name + ': the card as the set-up gives it is the card as the next tap reads it whole', d.join('; '));
    ok(set.mine === true && (await H.W.cardLoadKeysKnown(set)) === true,
       '1  ' + name + ': this phone is its owner, and knows the keys its first load is locked to (its secret was kept)');
  }

  /* ---- 2: a holder's set-up -------------------------------------------------------------------------------------------------------- */
  {
    const H = await funded({}, 5000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 5000);
    const c = newCard(H);
    // the send's first tap, which proves it (AUTH)
    c.tap();
    const first = await R.W.cardLook(c, { short: true });
    ok(first.proved === true, '2  the send’s first read proves the card');
    c.tap();
    c.sent.length = 0;
    const set = await R.W.cardSetUpFor(c, { pin: '2468', tapLimit: 3000, noPin: 500, price: 60000, only: c.key });
    const list = insOf(c.sent);
    ok(list.filter((x) => x === 'a4').length === 1 && list.filter((x) => x === '15').length === 1 && list.filter((x) => x === '40').length === (/^3\.[12]$/.test(CARD_V) ? 0 : 1) && list.filter((x) => x === '38').length === 5
       && list[list.length - 1] === '01' && list.filter((x) => x === '01').length === 2 && !list.includes('30'),
       '2  the set-up’s tap: one SELECT, its own AUTH (a fresh proof, review M1), one VERIFY (3.1: none, its first SET_PIN stands as the PIN given, D235), its mint’s keys taught, and GET_INFO last; no piece', list.join(' '));
    c.tap();
    const short = await R.W.cardLook(c, { short: true });
    /* (what the card says only to the PIN given in its tap, the loads left today, and its table, which a short read does not ask, are the
     * set-up's own: the rest is what the next tap reads) */
    const v1 = view(set), v2 = view(short);
    ok(v1.keysets === c.state.book.table.filter((x) => x.state & 0x40).map((x) => x.keyset + ':keys').join() && v1.info.loadsLeft > 0,
       '2  its table as taught in the tap, and the loads left as the card said them to the PIN', JSON.stringify([v1.keysets, v1.info.loadsLeft]));
    v1.keysets = v2.keysets; v1.info.loadsLeft = v2.info.loadsLeft;
    const d = diff(v1, v2);
    ok(d.length === 0, '2  the card as the set-up gives it is the card as the next tap reads it', d.join('; '));
    // another card held to the phone for that set-up is refused before anything is written
    const other = newCard(H);
    other.tap();
    const no = await R.W.cardSetUpFor(other, { pin: '2468', only: c.key }).then(() => 'set up', (e) => e && e.card);
    ok(no === 'wrong-card' && other.state.pinState === 0, '2  another card held up for it is refused, nothing written', String(no));
    // made with no card held, and the deposit's tap takes the set-up's proof and writes the pieces alone
    await R.W.cardPrepare(set, 1200);
    c.tap();
    c.sent.length = 0;
    const wrote = await R.W.cardWrite(c, { pin: '2468', only: c.key });
    const dl = insOf(c.sent);
    // (GROUP_KEYS: the keys of the load's date held to the card before anything is written, as every load does, `cardWriteKeys`)
    ok(wrote.amount === 1200 && c.balance() === 1200 && dl.filter((x) => x === '15').length === 1 && !dl.includes('38') && dl.filter((x) => x === '40').length === 1,
       '2  its first deposit: its own AUTH, nothing taught, the PIN once, its pieces', dl.join(' '));
    other.tap();
    const no2 = await R.W.cardWrite(other, { pin: '2468', only: c.key }).then(() => 'written', (e) => e && e.card);
    ok(no2 === 'wrong-card', '2  and a deposit held to that card refuses another', String(no2));
  }

  /* ---- 3 to 5: SEND > FOXY CARD to a new card, on the screens -------------------------------------------------------------------- */
  const sendSetUp = async (R, payer, c, before) => {
    R.nfc = c;
    c.tap();
    payer.setState({ screen: 'home', stack: [], fc: null });
    payer.fcSendCard();
    keyIn(payer, 1500); pinAhead(payer);
    await until('the welcome', () => !!welcome(payer));
    welcome(payer).press('SET UP CARD');
    if (named(payer)) named(payer).skip();
    await until('the PIN pad', () => !!pad(payer));
    pad(payer).type('8642'); pad(payer).type('8642');
    // (SKIP up to NO PIN MAXIMUM, whose SKIP is the tap: the keeper, 2026-11-27, no MAX PER SECOND at set-up)
    while (payer.state.screen === 'amount' && payer.state.flow === 'cardSuNoPinTx') payer.fcSuSkip();
    const from = R.trace.length;
    if (before) before();
    payer.fcSuSkip();
    return from;
  };
  // no mint request while a sheet is up, from `from` on: [ok, the sheets, the mint requests between sheets]
  const sheetsOf = (R, from) => {
    let open = false, bad = [], sheets = 0, between = 0;
    R.trace.slice(from).forEach((x) => {
      if (x === 'begin') { open = true; sheets += 1; return; }
      if (x === 'end' || x === 'error') { open = false; return; }
      if (/^mint /.test(x)) { if (open) bad.push(x); else between += 1; }
    });
    return { good: bad.length === 0, sheets, between, bad };
  };
  {
    const H = await funded({}, 0);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 20000);
    const payer = appOn(R);
    payer.price = 60000;
    await payer.refreshBalance();

    // 3: the whole way
    const c = newCard(H);
    let sentFrom = 0;
    const from = await sendSetUp(R, payer, c, () => { sentFrom = c.sent.length; });
    await until('the money on the card', () => c.balance() === 1500 && payer.state.screen === 'paid');
    await settle();
    const s = sheetsOf(R, from);
    ok(s.good && s.sheets === 2 && s.between > 0, '3  the set-up’s tap and the deposit’s, the mint asked between them and never while a sheet was up',
       JSON.stringify(s) + ' ' + R.trace.slice(from).join(' | '));
    ok(!c.state.owner && c.state.pinState === 1 && c.balance() === 1500 && payer.toasts.indexOf('The card is set up for the person who holds it.') >= 0,
       '3  the card is the holder’s, with no owner, and holds the 1,500');
    ok(c.sent.slice(0, sentFrom).some((a) => a.slice(2, 4) === '15') && c.sent.slice(sentFrom).filter((a) => a.slice(2, 4) === '15').length === 2,
       '3  every tap proves the card afresh (AUTH): the read, the set-up and the deposit (review M1)', insOf(c.sent.slice(sentFrom)).join(' '));

    // 4: left after the set-up's tap: the deposit's sheet finds no card
    const c2 = newCard(H);
    const from2 = await sendSetUp(R, payer, c2, () => {
      R.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) R.nfc = null; return null; };
    });
    await until('the card left after its set-up', () => payer.state.screen !== 'amount' && R.W.cardOwed().some((r) => r.card === c2.key) && !(payer._fcTaps > 0));
    await settle();
    R.fate = null;
    const s2 = sheetsOf(R, from2);
    ok(s2.good && c2.state.pinState === 1 && c2.state.record.set && c2.balance() === 0 && !c2.state.owner,
       '4  left after the set-up’s tap: the card is set up, nothing on it', JSON.stringify(s2));
    const owed = R.W.cardOwed().filter((r) => r.card === c2.key);
    ok(owed.length === 1 && owed[0].sats === 1500, '4  the pieces made for it are owed to it, kept on this phone', JSON.stringify(owed.map((r) => r.sats)));
    R.nfc = c2;
    c2.tap();
    await R.W.cardWrite(c2, { pin: '8642' });
    ok(c2.balance() === 1500 && !R.W.cardOwed().some((r) => r.card === c2.key), '4  and its next tap with the PIN puts them on');
    const again = cardUp(payer);
    // (build 3: money made for the card, dropped off where it is left: LATER is PUT ON CARD LATER, tests/card-handback.js)
    ok(!!again && again.title === 'NOT ON THE CARD YET' && again.has('TRY AGAIN') && again.has('PUT ON CARD LATER'), '4  and the screen says NOT ON THE CARD YET, with TRY AGAIN and PUT ON CARD LATER', again && again.all);
    if (again) again.press('PUT ON CARD LATER');
    await settle();
    ok(!cardUp(payer), '4  PUT ON CARD LATER closes it, nothing asked after it', cardUp(payer) && cardUp(payer).all);

    // 5: the mint not reached after the set-up's tap
    const c3 = newCard(H);
    const from3 = await sendSetUp(R, payer, c3, () => { R.deaf = true; });
    await until('the failure card', () => !!payer._blockedEl && !!payer._blockedEl.parentNode && /TRY AGAIN/.test(cardUp(payer).all));
    ok(c3.state.pinState === 1 && c3.balance() === 0 && !R.W.cardOwed().some((r) => r.card === c3.key),
       '5  the mint not reached: the card set up, nothing made, nothing owed', cardUp(payer).all);
    R.deaf = false;
    const before = R.trace.length;
    cardUp(payer).press('TRY AGAIN');
    // (the PIN is not kept by the screen that said so: TRY AGAIN asks it again, review LOW)
    ok(!!pad(payer) && pad(payer).title === 'CARD PIN', '5  TRY AGAIN asks the PIN again: no screen keeps it');
    pad(payer).type('8642');
    await until('the money on the card after TRY AGAIN', () => c3.balance() === 1500);
    await settle();
    const t5 = R.trace.slice(before);
    ok(t5.indexOf('begin') > t5.findIndex((x) => /^mint \/v1\/swap/.test(x)) && t5.filter((x) => x === 'begin').length === 1 && sheetsOf(R, from3).good,
       '5  TRY AGAIN makes the pieces with no card held, then the deposit’s one tap', t5.join(' | '));
  }

  /* ---- 6: a payment from a card with no owner, within its limits ---------------------------------------------------------------- */
  {
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUpFor(c, { pin: '2468', tapLimit: 3000, noPin: 500 });
    c.tap();
    await H.W.cardPrepare(await H.W.cardLook(c, { short: true }), 4000);
    c.tap();
    await H.W.cardWrite(c, { pin: '2468' });
    c.tap();
    c.sent.length = 0;
    const paid = await R.W.cardPay(c, { sats: 200 }).then(() => 'paid', (e) => e && e.card);
    const list = insOf(c.sent).join(' ');
    // SELECT, what it is, the time, its key, its record, its pieces (short), the date's keys, the pieces chosen, their proofs, BEGIN, OUTPUTS, SIGN
    ok(paid === 'paid' && list === 'a4 01 37 10 16 17 22 17 1a 1a 22 23 23 24' && (c.state.waited || 0) === 0,
       '6  within its limit and its allowance: 14 commands, no AUTH, no PIN, signed at the first asking', paid + ': ' + list);
    const { appOn: on2 } = require('./flashcard-ui-kit');
    const a = on2(R);
    a._fcCard = { info: { version: '2.3', waitFloor: 0, waitOver: 10, waitMore: 4 } };
    const secs = [1, 2, 3].map((n) => a.fcHoldSecs(n));
    a._fcCard = { info: { version: '2.3', waitFloor: 3, waitOver: 10, waitMore: 4 } };
    const floor3 = a.fcHoldSecs(1);
    a._fcCard = null;
    ok(secs[0] === 1 && secs[1] === 8 && secs[2] === 10 && floor3 === 3,
       '6  the screens say a payment within the limit holds the card about 1 s (the tap’s own work), 8 s two limits’ worth, and a floor only where the card says one', JSON.stringify([secs, floor3]));
  }

  /* ---- 7: SEND > FOXY CARD from a stranger's phone, to an owned card --------------------------------------------------------- */
  {
    const H = await funded({}, 20000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 20000);
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUp(c, { pin: '1357', recoverable: true });
    c.tap();
    await H.W.cardAdd(c, { sats: 2000, pin: '1357' });
    const stranger = appOn(R);
    stranger.price = 60000;
    await stranger.refreshBalance();
    // (the keeper, 2026-12-02, option B, in place of 2026-11-24's card first, then PIN: the amount, the PIN, then two taps)
    ok(Object.keys(R.W.cardsKnown() || {}).length === 0 && stranger.fcSendPinFirst() === true, '7a a phone with no card on file asks the PIN before the card (the keeper, 2026-12-02, option B)');
    R.nfc = c;
    c.tap();
    const from = R.trace.length;
    const at0 = c.sent.length;
    stranger.fcSendCard();
    keyIn(stranger, 700);
    await until('the PIN pad before the tap', () => !!pad(stranger));
    const read = insOf(c.sent.slice(at0));
    ok(pad(stranger).title === 'CARD PIN' && pad(stranger).cta === 'TAP CARD' && R.trace.slice(from).indexOf('begin') < 0 && read.length === 0,
       '7a the PIN first: the pad, TAP CARD, with no sheet up and nothing asked of the card', pad(stranger).cta + ' | ' + read.join(' '));
    const at = c.sent.length;
    const marks = [];
    R.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) marks.push(c.sent.length); return null; };
    pad(stranger).type('1357');
    await until('the money on the owned card', () => c.balance() === 2700 && !(stranger._fcTaps > 0));
    await settle();
    R.fate = null;
    const sheets = sheetsOf(R, from);
    const tap1 = insOf(c.sent.slice(at, marks[0])), tap2 = insOf(c.sent.slice(marks[0]));
    ok(sheets.good && sheets.sheets === 2 && sheets.between > 0, '7b two taps under the PIN, the mint asked between them and never while a sheet was up', JSON.stringify(sheets));
    ok(tap1.includes('15') && tap1.filter((x) => x === '40').length === 1 && tap1[tap1.length - 1] === '1d' && !tap1.includes('30'),
       '7b the tap under the PIN: read, proved (AUTH), its PIN shown once, its keys for the date (GROUP_KEYS) last; nothing written', tap1.join(' '));
    ok(tap2.filter((x) => x === '15').length === 1 && tap2.filter((x) => x === '40').length === 1 && tap2.includes('30') && !tap2.includes('45'),
       '7b-d the last tap: its own AUTH (review M1), its PIN once, its pieces, and no grant asked', tap2.join(' '));
    // (d) a write by a phone that is not the card's holder asks no grant
    ok(!insOf(c.sent.slice(at)).includes('45'), '7d no ALLOW_LOAD from a phone that is not the card’s holder', insOf(c.sent.slice(at)).join(' '));
    // (e) the budget of a load's tap
    const B = (await funded({ realTapCosts: true }, 0)).W.cardTapBudget();
    ok(B.provedPieceMs === 230 && B.load === Math.floor((B.tapMs - B.loadOwnMs) / 230) && B.tapMs === 5000 && B.changeTapMs === 4000,
       '7e a card this phone has not timed: its load’s tap budgeted at 230 ms a piece, in its five seconds; a change tap keeps its four (review M3)', JSON.stringify([B.provedPieceMs, B.load, B.tapMs, B.changeTapMs]));
  }

  /* ---- 8: a card of 3.0, its owner's load ------------------------------------------------------------------------------------- */
  for (const version of ['3.0', '2.3']) {
    const H = await funded({}, 20000);
    const c = newCard(H, undefined, { version });
    c.tap();
    await H.W.cardSetUp(c, { pin: '2468', recoverable: true });
    c.tap();
    await H.W.cardPrepare(await H.W.cardLook(c, { short: true, mine: true }), 600);
    c.tap();
    c.sent.length = 0;
    const r = await H.W.cardWrite(c, { owner: true }).then((x) => 'written ' + x.amount, (e) => e && e.card);
    const wrote = insOf(c.sent).includes('30');
    if (version === '3.0') {
      ok(r === 'pin-needed' && !wrote && c.balance() === 0, '8  3.0: its owner’s load with no PIN is refused before anything is written', r + ' ' + insOf(c.sent).join(' '));
      c.tap();
      c.sent.length = 0;
      const r2 = await H.W.cardWrite(c, { owner: true, pin: '2468' }).then((x) => 'written ' + x.amount, (e) => e && e.card);
      const l2 = insOf(c.sent);
      ok(r2 === 'written 600' && c.balance() === 600 && l2.indexOf('40') >= 0 && l2.indexOf('45') > l2.indexOf('40'),
         '8  3.0: with its PIN, the PIN shown, then the grant, then the pieces', r2 + ' ' + l2.join(' '));
    } else {
      // (the phone asks the grant as it always did, and the card's own answer decides: the stand-in card of 2.3 wants the PIN for every load)
      const l = insOf(c.sent);
      ok(l.slice(-2).join(' ') === '44 45' && l.indexOf('45') >= 0, '8  2.3: its owner’s load is asked as it was, by the grant, the card’s answer deciding', r + ' ' + l.join(' '));
    }
  }

  /* ---- 9: a pretend card with the real card's key ------------------------------------------------------------------------------ */
  {
    const H = await funded({}, 20000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 20000);
    const real = newCard(H);
    real.tap();
    await H.W.cardSetUp(real, { pin: '1357', recoverable: true });
    real.tap();
    await H.W.cardAdd(real, { sats: 2000, pin: '1357' });
    // the real card's answers to GET_PUBKEY and to GET_NONCE P1 = 1 (its PIN key and that key's signature), as a reader in its tap saw them
    real.tap();
    await real.send('00a404000bf04341534855434152440100');
    const keyAns = await real.send('b010000000');
    const pinKeyAns = await real.send('b0440100' + '71');
    // a pretend: another card for everything else, the real card's key and PIN key, and every VERIFY 'taken'
    const other = newCard(H);
    other.tap();
    await H.W.cardSetUp(other, { pin: '1357', recoverable: true });
    const fakeOf = (inner) => {
      const f = Object.create(inner);
      f.sent = [];
      f.tap = () => inner.tap();
      f.send = (apdu) => {
        f.sent.push(apdu);
        const ins = apdu.slice(2, 4);
        if (apdu.slice(0, 4) === 'b010') return Promise.resolve(keyAns);
        if (apdu.slice(0, 6) === 'b04401') return Promise.resolve(pinKeyAns);
        if (ins === '40') return Promise.resolve('9000');
        return inner.send(apdu);
      };
      return f;
    };
    // the stranger's write to the real card, made for it, with the pretend at the writing tap
    R.nfc = real;
    real.tap();
    const read = await R.W.cardLook(real, { short: true });
    await R.W.cardKeysAsk(real, read, '1357');
    await R.W.cardPrepare(read, 500, { only: real.key });
    const fake = fakeOf(other);
    fake.tap();
    const r = await R.W.cardWrite(fake, { pin: '1357', only: real.key }).then(() => 'written', (e) => e && e.card);
    ok(r === 'not-a-card' && !fake.sent.some((a) => /^b030/.test(a)) && R.W.cardOwed().some((x) => x.card === real.key),
       '9  a pretend card with the real card’s key and its PIN key’s signature at the writing tap: refused at its AUTH, nothing written, the pieces still owed to the real card',
       r + ' ' + insOf(fake.sent).join(' '));
    real.tap();
    await R.W.cardWrite(real, { pin: '1357', only: real.key });
    ok(real.balance() === 2500 && !R.W.cardOwed().some((x) => x.card === real.key), '9  and the real card takes them at its next tap');
    // and at a holder's set-up tap
    const fresh = newCard(H);
    fresh.tap();
    await fresh.send('00a404000bf04341534855434152440100');
    const freshKey = await fresh.send('b010000000');
    const blank = newCard(H);
    const fake2 = (() => { const f = fakeOf(blank); f.send = (apdu) => { f.sent.push(apdu); if (apdu.slice(0, 4) === 'b010') return Promise.resolve(freshKey); return blank.send(apdu); }; return f; })();
    fake2.tap();
    const r2 = await R.W.cardSetUpFor(fake2, { pin: '2468', only: freshKey.slice(0, -4) }).then(() => 'set up', (e) => e && e.card);
    ok(r2 === 'not-a-card' && !fake2.sent.some((a) => /^b0(41|32|33)/.test(a)), '9  a pretend at a holder’s set-up tap: refused at its AUTH, nothing written', r2 + ' ' + insOf(fake2.sent).join(' '));
  }

  /* ---- 10: a load's budget, by this card's own time ------------------------------------------------------------------------------- */
  {
    const H = await funded({ realTapCosts: true }, 20000);
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUp(c, { pin: '1357', recoverable: true });
    c.tap();
    const seen = await H.W.cardLook(c, { short: true, mine: true });
    ok(H.W.cardPieceMs(seen) === 230 && H.W.cardLoadCap(seen) === Math.floor(4000 / 230), '10 not timed yet: 230 ms a piece, ' + Math.floor(4000 / 230) + ' pieces a tap', String(H.W.cardPieceMs(seen)));
    // timed: the slowest of its last writes and a tenth (a full drawer's 257 ms in the timing study)
    H.storage.setItem('foxy.flashcard.piecetimes', JSON.stringify({ [c.key]: [180, 257, 231] }));
    const each = H.W.cardPieceMs(seen), cap = H.W.cardLoadCap(seen);
    ok(each === Math.ceil(257 * 1.1) && cap === Math.floor(4000 / each) && 1000 + cap * 257 <= 5000,
       '10 timed: the slowest of its writes and a tenth, and the five seconds hold at a full drawer’s 257 ms a piece', JSON.stringify({ each, cap, ms: 1000 + cap * 257 }));
    H.storage.setItem('foxy.flashcard.piecetimes', JSON.stringify({ [c.key]: [40, 50, 60, 70] }));
    // (a 3.1 card's floor is its own, 115 ms: its pieces were written in 139 to 157 ms on a phone, neon audit PERF-CARD-14)
    const least = /^3\.[12]$/.test(CARD_V) ? 115 : 170;
    ok(H.W.cardPieceMs(seen) === least, '10 and never under ' + least + ' ms, however quick a stand-in was', String(H.W.cardPieceMs(seen)));
  }

  /* ---- 11: between the taps, what is said; leaving after the money is made ---------------------------------------------------- */
  {
    const H = await funded({}, 20000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 20000);
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUp(c, { pin: '1357', recoverable: true });
    const a = appOn(R);
    a.price = 60000;
    await a.refreshBalance();
    const melts = [];
    const showMelt = a.showMelt.bind(a);
    a.showMelt = (text, ...rest) => { melts.push(String(text)); return showMelt(text, ...rest); };
    R.nfc = c;
    c.tap();
    const from = R.trace.length;
    a.fcSendCard();
    keyIn(a, 600);
    R.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) R.nfc = null; return null; };
    // (the card first, then its PIN: the pad comes up once the card has been read)
    await until('the PIN pad after the read', () => !!pad(a));
    pad(a).type('1357');
    await until('the deposit’s sheet not answered', () => !(a._fcTaps > 0) && R.W.cardOwed().some((x) => x.card === c.key) && !!cardUp(a));
    await settle();
    R.fate = null;
    ok(melts.some((t) => /^Making ₿ ?600 .*for this card\. Tap the card once more to finish\.$/.test(t) || /for this card\. Tap the card once more to finish\.$/.test(t)),
       '11 before the swap the screen says the money is made for this card, and that it is tapped once more', JSON.stringify(melts));
    // once made, the last tap's sheet came up by itself: a sheet begun after the pieces were asked of the mint, nothing pressed
    {
      const t = R.trace.slice(from);
      const madeAt = t.map((x, k) => (/^mint \/v1\/swap/.test(x) ? k : -1)).filter((k) => k >= 0).pop();
      ok(madeAt >= 0 && t.slice(madeAt).indexOf('begin') >= 0 && sheetsOf(R, from).good,
         '11 once the money is made the last tap’s sheet opens by itself, with nothing to press, and no mint asked while it is up', t.join(' | '));
    }
    const again = cardUp(a);
    // (build 3: a send's money, dropped off for the card where it is left: LATER is PUT ON CARD LATER, tests/card-handback.js)
    ok(!!again && again.all === 'NOT ON THE CARD YET | This money is waiting for the card. It goes on at the card\u2019s next tap on any Foxy phone, with its PIN. | TRY AGAIN | PUT ON CARD LATER',
       '11 the sheet cancelled: NOT ON THE CARD YET, with TRY AGAIN and PUT ON CARD LATER alone', again && again.all);
    // TRY AGAIN: the sheet at once, no PIN pad (NOT ON THE CARD YET keeps the PIN while it is up); another card held up is refused, nothing written to it
    const c2 = newCard(H);
    c2.tap();
    await H.W.cardSetUp(c2, { pin: '1357', recoverable: true });
    R.nfc = c2;
    c2.tap();
    const sentAt = c2.sent.length;
    const tr = R.trace.length;
    again.press('TRY AGAIN');
    await settle();
    ok(!pad(a), '11 TRY AGAIN: no PIN pad, the PIN the screen kept taken into the tap', pad(a) && pad(a).title);
    await until('the sheet again, at another card', () => R.trace.slice(tr).indexOf('begin') >= 0 && !(a._fcTaps > 0) && !!cardUp(a));
    await settle();
    ok(c2.balance() === 0 && !c2.sent.slice(sentAt).some((x) => /^b030/.test(x)) && !R.W.cardOwed().some((x) => x.card === c2.key)
       && R.W.cardOwed().some((x) => x.card === c.key) && sheetsOf(R, tr).good,
       '11 TRY AGAIN opens the sheet; another card held up: nothing written to it or owed to it, the money still this card’s', cardUp(a) && cardUp(a).all);
    ok(!c2.sent.slice(sentAt).some((x) => x.slice(2, 4) === '40') && !!a._fcNotYetHeld && (a.fcPinRead ? a.fcPinRead(a._fcNotYetHeld.pin) : a._fcNotYetHeld.pin) === '1357',
       '11 no PIN sent to that card, and the PIN held again for A DIFFERENT CARD', c2.sent.slice(sentAt).map((x) => x.slice(2, 4)).join(' '));
    ok(!!cardUp(a) && cardUp(a).all === 'A DIFFERENT CARD | That is not the card the money is made for. Nothing was put on it. Tap the right card to put it on. | TRY AGAIN | PUT ON CARD LATER',
       '11 and the screen says so, with the same two choices', cardUp(a) && cardUp(a).all);
    // TRY AGAIN with the card away, and NOT ON THE CARD YET again
    R.nfc = null;
    if (cardUp(a) && cardUp(a).has('TRY AGAIN')) cardUp(a).press('TRY AGAIN');
    await settle();
    ok(!pad(a), '11 TRY AGAIN from A DIFFERENT CARD: no pad either');
    await until('the two choices again', () => !(a._fcTaps > 0) && !!cardUp(a) && cardUp(a).title === 'NOT ON THE CARD YET');
    await settle();
    const leave = cardUp(a);
    // (build 3: the money is dropped off for the card, and any Foxy phone puts it on at its next tap with the PIN: tests/card-handback.js)
    ok(!!leave && leave.title === 'NOT ON THE CARD YET' && leave.reason === 'This money is waiting for the card. It goes on at the card\u2019s next tap on any Foxy phone, with its PIN.'
       && leave.has('TRY AGAIN') && leave.has('PUT ON CARD LATER') && !leave.has('LEAVE IT'),
       '11 cancelled again: the same two choices, the money waiting for the card\u2019s next tap on any Foxy phone (TRY AGAIN, PUT ON CARD LATER)', leave && leave.all);
    leave.press('PUT ON CARD LATER');
    await settle();
    ok(!cardUp(a) && R.W.cardOwed().some((x) => x.card === c.key), '11 PUT ON CARD LATER: no question after it, and the money stays on this phone for this card', cardUp(a) && cardUp(a).all);
    ok(!a._fcNotYetHeld, '11 and PUT ON CARD LATER lets the PIN go');
    // its row in the history: the one the owed pieces are kept under (16-history-lists.js `loadWaits`), and its detail's line and TAP CARD
    const row = (await R.W.transactions(20)).find((t) => t.card === c.key && t.dir === 'out');
    const kept = !!row && R.W.cardOwed().some((x) => x.card === c.key && x.kind === 'load' && (x.forHash === row.hash || x.id === row.hash));
    const histSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'app', '16-history-lists.js'), 'utf8');
    const rendSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'app', '26-render-history-and-contacts.js'), 'utf8');
    const markup = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'markup.html'), 'utf8');
    ok(kept && /loadWaits: \(\(\) => \{[\s\S]{0,300}r\.kind === 'load'/.test(histSrc) && /txCardLine: tx\.loadWaits\s*\? 'This money is made for the card and waits on this phone/.test(rendSrc)
       && /txCardTapShow: !!tx\.loadWaits/.test(rendSrc) && /<sc-if value="\{\{ txCardTapShow \}\}"><div sc-camel-on-click="\{\{ txCardTap \}\}"[^>]*>TAP CARD<\/div><\/sc-if>/.test(markup),
       '11 its row in the history: the money waits on this phone for the card, with TAP CARD', JSON.stringify({ kept }));
    R.nfc = c;
    c.tap();
    await R.W.cardWrite(c, { pin: '1357' });
    ok(c.balance() === 600 && !R.W.cardOwed().some((x) => x.card === c.key), '11 and the card’s next tap here puts it on');
  }

  /* ---- 12: cardAdd and SWAP, the card away while the mint is asked ---------------------------------------------------------- */
  {
    const H = await funded({}, 20000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 20000);
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUp(c, { pin: '1357', recoverable: true });
    // a stranger's cardAdd, on the phone's sheets
    R.nfc = c;
    const from = R.trace.length;
    c.sent.length = 0;
    const r = await R.W.cardSession('Hold the card.', (link) => R.W.cardAdd(link, { sats: 700, pin: '1357' }));
    await settle();
    const sh = sheetsOf(R, from);
    const list = insOf(c.sent);
    ok(r.amount === 700 && c.balance() === 700 && sh.good && sh.sheets === 2 && sh.between > 0 && list.filter((x) => x === '40').length === 2 && list.filter((x) => x === '15').length === 2,
       '12 cardAdd: two sheets, the mint asked between them and never while one was up, the PIN once and AUTH once in each', JSON.stringify(sh) + ' ' + list.join(' '));
    // the owner's own cardAdd on a stand-in: two taps (the card tapped again), one VERIFY each
    c.tap();
    c.sent.length = 0;
    await H.W.cardAdd(c, { sats: 300, pin: '1357' });
    const l2 = insOf(c.sent);
    ok(c.balance() === 1000 && l2.filter((x) => x === 'a4').length === 2 && l2.filter((x) => x === '40').length <= 2,
       '12 the owner’s cardAdd: two taps, the PIN at most once in each', l2.join(' '));
    // (owner: true with a stale PIN on a 2.3 card: no PIN sent, the grant decides, as it was)
    /* (a card of 3.0 or 3.1 takes no load by its owner's grant alone: the PIN passed is shown, and a stale one is the card's own refusal.
     * It costs the card one try, and the phone says so: nothing is written, the money stays as it was. No screen of the app passes
     * `owner` with a PIN (26f-flashcard.js gives one or the other), so this is the wallet's own edge, pinned here so a change to it shows.) */
    c.tap();
    c.sent.length = 0;
    const was = { bal: c.balance(), tries: c.state.tries, owed: H.W.cardOwed().filter((x) => x.card === c.key).length };
    const stale = await H.W.cardWrite(c, { owner: true, pin: '0000' }).then((r) => ({ went: r }), (e) => ({ card: e && e.card, message: e && e.message }));
    const now = { bal: c.balance(), tries: c.state.tries, owed: H.W.cardOwed().filter((x) => x.card === c.key).length };
    const verifies = insOf(c.sent).filter((x) => x === '40').length;
    if (CARD_V === '2.3') {
      ok(verifies === 0, '12 an owner’s write with a stale PIN on a card of 2.3 sends no PIN', insOf(c.sent).join(' '));
    } else {
      ok(!stale.went && stale.card === 'wrong-pin' && verifies === 1,
         '12 an owner’s write with a stale PIN on a card of ' + CARD_V + ': the PIN is shown once and the card refuses it', JSON.stringify(stale) + ' ' + insOf(c.sent).join(' '));
      ok(now.bal === was.bal && now.owed === was.owed, '12 and nothing is written: the balance and what this phone holds for the card as they were', JSON.stringify({ was, now }));
      ok(was.tries === 3 && now.tries === 2 && /2 tries left/.test(String(stale.message)),
         '12 and it costs the card exactly one PIN try, which the phone says (a PIN it holds is shown, stale or not: the card counts it)', JSON.stringify([was.tries, now.tries, stale.message]));
    }
  }

  console.log(failed ? '\n' + failed + ' failed' : '\nall flashcard-setup-holds checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
