'use strict';
/* flashcard-offline-change-ui.js — the words of a card's change made with no route, as the till and a stranger's phone show them.
 *
 *     node tests/flashcard-offline-change-ui.js
 *
 *   1. the till's screen after a card paid it offline with change: the keeper's heading and lines, never the plain "paid offline" toast;
 *   2. a stranger's phone, the mint having signed change of a card read a moment ago: ADDING CHANGE with a tap; nothing for a card read long
 *      ago or another card; the tap puts it on and says whose money it is;
 *   3. MY CARDS on the owner's phone: "Change waiting for your card. Tap it to add." while its last read said change is owed;
 *   4. the maker of money for a card whose last tap was cancelled: TRY AGAIN / PUT ON CARD LATER (build 3, 08j `cdHandOffAll`).
 */
const { funded, newCard, settle, OTHER_WORDS } = require('./flashcard-kit');
const { appOn, card } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

(async () => {
  const H = await funded({}, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const k = newCard(H);
  await H.W.cardSetUp(k, { pin: '1234' });

  /* ---- 1: the till ------------------------------------------------------------------------------------------------------------- */
  {
    const a = appOn(R, { screen: 'confirm' });
    a.fcChangeOffline(24, 'sat');
    const c = card(a) || {};
    ok(/ is due in change\.$/.test(String(c.title)) && /24/.test(String(c.title)),
       '1  the heading says what is due in change', String(c.title));
    ok(c.reason === 'It will be ready once this phone is back online, and goes on your card the next time you tap it on any Foxy phone. You can’t spend this change until then. If this phone never gets back online, this change is lost.',
       '1  and the keeper’s lines under it; for undated pieces (a simple card), what happens if this phone never gets back online', String(c.reason));
    ok(String(c.all).indexOf('This phone holds the customer’s change until it’s online. Connect it soon.') >= 0, '1  and the line for the person at the till', c.all);
    const b = appOn(R, { screen: 'confirm' });
    const D1 = Math.floor(Date.now() / 1000) + 14 * 86400;
    b.fcChangeOffline(24, 'sat', D1);
    const cb = card(b) || {};
    ok(/If this phone never gets back online, the card’s owner can take the whole payment back after .+\.$/.test(String(cb.reason)),
       '1  for an owned card’s dated pieces: its owner can take the whole payment back after its date', String(cb.reason));
    ok(String(cb.reason).indexOf(b.fcDayShort(D1 + R.W.cardTakeBackAfterSecs()) + '.') >= 0 && R.W.cardTakeBackAfterSecs() > 0,
       '1  and the day said is the day it can be taken back: the pieces’ date and the one-day margin', String(cb.reason));
    const p0 = appOn(R, { screen: 'confirm' });
    p0._fcPayNote = { pays: 1024, back: 24, unit: 'sat' };
    const said = p0.fcPayNoteWords(true);
    ok(/^ This phone is offline\. The card pays .*1,024 and gets .*24 back once this phone is online\.$/.test(said) && p0.fcPayNoteWords(true) === '',
       '1  before the PIN: what the card pays, and what it gets back once this phone is online (said once)', said);
  }

  /* ---- 2: a stranger's phone --------------------------------------------------------------------------------------------------- */
  {
    const a = appOn(R, { screen: 'home' });
    k.tap();
    await R.W.cardLook(k);
    a.fcPickupHeard({ key: 'another', unit: 'sat', amount: 24, sats: 24 });
    ok(!card(a), '2  change of another card than the one read: nothing asked');
    a.fcPickupHeard({ key: k.key, unit: 'sat', amount: 24, sats: 24 });
    const c = card(a) || {};
    ok(c.title === 'ADDING CHANGE' && /owed .*24 from an earlier payment\. Hold it to the phone\.$/.test(String(c.reason)) && c.has && c.has('TAP CARD'),
       '2  the card read a moment ago: ADDING CHANGE, with a tap', c.all);
    const b = appOn(R, { screen: 'home' });
    b.FC_PICKUP_ASK_MS = -1;
    b.fcPickupHeard({ key: k.key, unit: 'sat', amount: 24, sats: 24 });
    ok(!card(b), '2  past the moment, nothing is asked: the card’s next tap here puts it on by itself');
  }

  /* ---- 3: MY CARDS --------------------------------------------------------------------------------------------------------------- */
  {
    const a = appOn(H, { screen: 'home' });
    const item = (change) => ({ r: { key: k.key, design: '', seen: { at: Date.now(), src: 'phone', usd: 0, sat: 0, unit: 'sat', units: ['sat'], change } }, w: null });
    const ready = a.myCardTile(item('ready')), coming = a.myCardTile(item('coming')), off = a.myCardTile(item(''));
    ok(ready.down === true && ready.downText === 'Change waiting for your card. Tap it to add.' && off.down === false,
       '3  the owner’s tile says change is waiting once the till has posted it (the mint signed it)', JSON.stringify({ on: ready.down, text: ready.downText, off: off.down }));
    ok(coming.down === true && coming.downText === 'Change on its way: it can be added once the till that owes it is back online.',
       '3  and on its way while the till that owes it has not posted', coming.downText);
  }

  /* ---- 2b: never over another card flow; MONEY MAY BE WAITING on a phone that cannot check, once a card a day -------------------- */
  {
    const a = appOn(R, { screen: 'home' });
    k.tap();
    await R.W.cardLook(k);
    a.cardFlowBusy = () => true;
    a.fcPickupHeard({ key: k.key, unit: 'sat', amount: 24, sats: 24 });
    ok(!card(a), '2b another card flow going: ADDING CHANGE is not put over it');
    const fs = require('fs'), path = require('path');
    const X = new Function('window', 'return class {\n' + fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26v-card-delivery.js'), 'utf8') + '\n};')(R.window);
    const b = appOn(R, { screen: 'home' });
    Object.getOwnPropertyNames(X.prototype).forEach((m) => { if (m !== 'constructor') b[m] = X.prototype[m].bind(b); });
    b.family = [];
    b.fcFamilyScreen = (kind, spec) => b.family.push(Object.assign({ kind }, spec));
    b.cardFlowBusy = () => false;
    b.fcPickupOffer({ card: k.key, amount: 1, unit: 'sat', handoff: true, checked: false });
    const f = b.family[0] || {};
    // (the one MONEY FOUND screen, the keeper 2026-12-02: it was MONEY MAY BE WAITING, CHECK)
    ok(f.title === 'MONEY FOUND' && f.amount === '' && f.words === 'Money may be waiting.' && f.solid && f.solid.label === 'ADD NOW',
       '2b on a phone that cannot check it: no amount promised, and the PIN tap checks it', JSON.stringify({ t: f.title, a: f.amount, w: f.words }));
    b.fcPickupOffer({ card: k.key, amount: 1, unit: 'sat', handoff: true, checked: false });
    b.fcPickupOffer({ card: k.key, amount: 5, unit: 'sat', handoff: true, checked: false });
    ok(b.family.length === 2, '2b asked once a card a day, unless what was found changed', String(b.family.length));
    b.fcPickupOffer({ card: k.key, amount: 500, unit: 'sat', handoff: true, checked: true });
    ok(b.family.length === 3 && b.family[2].title === 'MONEY FOUND' && b.family[2].amount !== '', '2b on the card owner phone, which checked it, the amount is said', JSON.stringify(b.family[2] && b.family[2].title));
  }

  /* ---- 4: the maker's screen after its last tap was cancelled (build 3: dropped off for any Foxy phone) ----------------------- */
  {
    // (one screen, `fcNotYet`: a send's money for a card, `dropOff`, owed here as a load; R.W's own store stands in with that one row)
    const owedRow = { id: 'o1', card: k.key, sats: 500, amount: 500, unit: 'sat', kind: 'load', own: false };
    let posted = 0;
    const fakeW = Object.assign(Object.create(R.W), { cardOwed: () => [owedRow], cardHandOff: () => true, cardHandOffPost: () => { posted += 1; return Promise.resolve(0); } });
    const a = appOn(R, { screen: 'home' });
    a.fcW = () => fakeW;
    a.fcNotYet({ only: k.key, dropOff: true }, '1234');
    const c = card(a) || {};
    ok(c.title === 'NOT ON THE CARD YET' && c.reason === 'This money is waiting for the card. It goes on at the card\u2019s next tap on any Foxy phone, with its PIN.'
       && c.has && c.has('TRY AGAIN') && c.has('PUT ON CARD LATER') && !c.has('LATER'),
       '4  TRY AGAIN / PUT ON CARD LATER, in the keeper\u2019s words', c.all);
    if (c.press) c.press('PUT ON CARD LATER');
    await settle();
    ok(posted === 1 && !card(a) && !a._fcNotYetHeld, '4  PUT ON CARD LATER posts the drop-off at once, closes, and lets the PIN go', String(posted));
    // ADD FUNDS, a SWAP, a change tap (no `dropOff`): the same screen with TRY AGAIN / LATER
    const b = appOn(R, { screen: 'home' });
    b.fcW = () => fakeW;
    b.fcNotYet({ only: k.key }, '1234');
    const cb = card(b) || {};
    ok(cb.title === 'NOT ON THE CARD YET' && cb.has && cb.has('TRY AGAIN') && cb.has('LATER') && !cb.has('PUT ON CARD LATER'),
       '4  where no drop-off applies (ADD FUNDS, SWAP): TRY AGAIN / LATER', cb.all);
    if (cb.press) cb.press('LATER');
    // with drop-offs off, a send's too
    const fakeOff = Object.assign(Object.create(fakeW), { cardHandOff: () => false });
    const d = appOn(R, { screen: 'home' });
    d.fcW = () => fakeOff;
    d.fcNotYet({ only: k.key, dropOff: true }, '1234');
    const cd = card(d) || {};
    ok(cd.has && cd.has('LATER') && !cd.has('PUT ON CARD LATER'), '4  drop-offs off: TRY AGAIN / LATER', cd.all);
    if (cd.press) cd.press('LATER');
  }

  await settle();
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
