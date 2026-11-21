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
 *      this phone (TAP AGAIN), and its next tap with the PIN puts them on;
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
 *      (`pin-needed`), and with it the PIN is shown and the grant given; a card of 2.3 as it was (f).
 */
const { funded, newCard, OTHER_WORDS } = require('./flashcard-kit');
const { appOn, until, pad, card: cardUp, settle, keyIn, welcome, speed, named } = require('./flashcard-ui-kit');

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
    ok(list.filter((x) => x === 'a4').length === 1 && !list.includes('15') && list.filter((x) => x === '40').length === 1 && list.filter((x) => x === '38').length === 5
       && list[list.length - 1] === '01' && list.filter((x) => x === '01').length === 2 && !list.includes('30'),
       '2  the set-up’s tap: one SELECT, no AUTH (the first tap’s proof), one VERIFY, its mint’s keys taught, and GET_INFO last; no piece', list.join(' '));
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
    ok(wrote.amount === 1200 && c.balance() === 1200 && !dl.includes('15') && !dl.includes('38') && dl.filter((x) => x === '40').length === 1,
       '2  its first deposit: no AUTH, nothing taught, the PIN once, its pieces', dl.join(' '));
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
    while (payer.state.screen === 'amount' && /^cardSuNoPin/.test(String(payer.state.flow))) payer.fcSuSkip();
    const from = R.trace.length;
    if (before) before();
    if (speed(payer)) speed(payer).skip(); else payer.fcSuSkip();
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
    ok(c.sent.slice(0, sentFrom).some((a) => a.slice(2, 4) === '15') && !c.sent.slice(sentFrom).some((a) => a.slice(2, 4) === '15'),
       '3  the first tap proved the card (AUTH), and neither tap after it asked again', insOf(c.sent.slice(sentFrom)).join(' '));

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
    ok(!!again && again.title === 'TAP AGAIN' && again.has('TAP CARD') && again.has('LATER'), '4  and the screen says TAP AGAIN, with LATER', again && again.all);
    if (again) again.press('LATER');
    await settle();

    // 5: the mint not reached after the set-up's tap
    const c3 = newCard(H);
    const from3 = await sendSetUp(R, payer, c3, () => { R.deaf = true; });
    await until('the failure card', () => !!payer._blockedEl && !!payer._blockedEl.parentNode && /TRY AGAIN/.test(cardUp(payer).all));
    ok(c3.state.pinState === 1 && c3.balance() === 0 && !R.W.cardOwed().some((r) => r.card === c3.key),
       '5  the mint not reached: the card set up, nothing made, nothing owed', cardUp(payer).all);
    R.deaf = false;
    const before = R.trace.length;
    cardUp(payer).press('TRY AGAIN');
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
    ok(Object.keys(R.W.cardsKnown() || {}).length === 0 && stranger.fcSendPinFirst() === true, '7a a phone with no card on file asks the PIN first');
    R.nfc = c;
    c.tap();
    const from = R.trace.length;
    stranger.fcSendCard();
    keyIn(stranger, 700);
    ok(!!pad(stranger) && pad(stranger).title === 'CARD PIN' && pad(stranger).cta === 'TAP CARD' && R.trace.slice(from).indexOf('begin') < 0,
       '7a the PIN pad comes up after the amount, before any tap', pad(stranger) && pad(stranger).title);
    const at = c.sent.length;
    const marks = [];
    R.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) marks.push(c.sent.length); return null; };
    pad(stranger).type('1357');
    await until('the money on the owned card', () => c.balance() === 2700 && !(stranger._fcTaps > 0));
    await settle();
    R.fate = null;
    const sheets = sheetsOf(R, from);
    const tap1 = insOf(c.sent.slice(at, marks[0])), tap2 = insOf(c.sent.slice(marks[0]));
    ok(sheets.good && sheets.sheets === 2 && sheets.between > 0, '7b two taps, the mint asked between them and never while a sheet was up', JSON.stringify(sheets));
    ok(tap1.includes('15') && tap1.filter((x) => x === '40').length === 1 && tap1[tap1.length - 1] === '1d' && !tap1.includes('30'),
       '7b the first tap: read, proved (AUTH), its PIN shown once, its keys for the date (GROUP_KEYS) last; nothing written', tap1.join(' '));
    ok(!tap2.includes('15') && tap2.filter((x) => x === '40').length === 1 && tap2.includes('30') && !tap2.includes('45'),
       '7b-d the second tap: no AUTH (the first tap’s proof, the PIN sealed to the card’s own key), its PIN once, its pieces, and no grant asked', tap2.join(' '));
    // (d) a write by a phone that is not the card's holder asks no grant
    ok(!insOf(c.sent.slice(at)).includes('45'), '7d no ALLOW_LOAD from a phone that is not the card’s holder', insOf(c.sent.slice(at)).join(' '));
    // (e) the budget of a load's tap
    const B = (await funded({ realTapCosts: true }, 0)).W.cardTapBudget();
    ok(B.provedPieceMs === 170 && B.load === Math.floor((B.tapMs - B.loadOwnMs) / 170) && B.tapMs === 5000 && B.changeTapMs === 4000,
       '7e a load’s tap is budgeted at 170 ms a piece (157 measured), in its five seconds; a change tap keeps its four', JSON.stringify([B.provedPieceMs, B.load, B.tapMs, B.changeTapMs]));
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

  console.log(failed ? '\n' + failed + ' failed' : '\nall flashcard-setup-holds checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
