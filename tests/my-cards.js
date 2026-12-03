'use strict';
/* my-cards.js — MY CARDS: the list of the cards this phone owns, and a card's screen as last seen.
 *
 *     node tests/my-cards.js
 *
 * Against the real wallet, a test mint and the model of the card (flashcard-kit.js), with the app's parts driven as a person drives them
 * (flashcard-ui-kit.js, build/app/26u-my-cards.js, the mint list's tiles in 27-render-mints-restore-backup.js):
 *
 *   what is kept     the last-seen record, written at every full read of a card on file and of no other; a card another phone owns now
 *                    keeps its figures and says when it was found so; reset drops it;
 *   the list         `cardsMine` and what is tied to a card; taking a card off (`cardTakeOff`) and what stays;
 *   CARD on home     MY CARDS once the phone owns a card, today's CARD with none, an unreadable list said so;
 *   the tiles        their words, their order, the warning lines, the picture's design, the bin, SCAN A CARD;
 *   the card's screen as last seen: the "as of" line, back to the list, what needs the card asks for it first, a card handed over. */
const fs = require('fs');
const path = require('path');
const { funded, newCard, OTHER_WORDS } = require('./flashcard-kit');
const { appOn, until, vals, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

// one of the app's methods, out of the text of its file, by its first line (as flashcard-ui-kit.js lifts them)
const lift = (file, sig) => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', file), 'utf8');
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('my-cards: no method ' + sig);
  let i = src.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(at + 3, i + 1);
};
const MINTS = lift('27-render-mints-restore-backup.js', 'renderMints(c) {');
const SWITCH = lift('01-ui-basics.js', 'goSwitchMint(extra) {');

const NOW = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const SEEN = 'foxy.flashcard.seen';
const store = (ctx, key) => { try { return JSON.parse(ctx.storage.getItem(key) || '{}') || {}; } catch (e) { return {}; } };

/* The app of `ctx` with the mint list's tiles and the real way into that list, and a price. */
function app(ctx, start) {
  const a = appOn(ctx, start);
  a.renderMints = new Function('return function ' + MINTS.replace(/^renderMints/, 'renderMints'))().bind(a);
  a.goSwitchMint = new Function('return function ' + SWITCH.replace(/^goSwitchMint/, 'goSwitchMint'))().bind(a);
  a.satUsd = () => 0.00064;
  a.usd = (v) => v.toFixed(2);
  a.cardFlowBusy = () => false;
  a.cardTapOver = () => '';
  a.mintHost = () => 'm.test';
  a.allMints = () => [];
  a.onMint = () => false;
  return a;
}
const list = (a) => a.renderMints({ s: a.state, sc: a.state.screen });
const tiles = (a) => list(a).mintRows;
const named = (a, name) => tiles(a).filter((m) => m.name === name)[0];

/* A card this phone has set up as its own and loaded, read in full through the app (`goFlashcard`), so the app writes its record. */
async function owned(ctx, a, sats, name) {
  const c = newCard(ctx);
  c.tap();
  await ctx.W.cardSetUp(c, { pin: '1234', recoverable: true });
  if (sats) {
    c.tap();
    await ctx.W.cardAdd(c, { sats, pin: '1234' });
  }
  if (name) ctx.W.cardSetName(c.key, name);
  ctx.nfc = c;
  c.tap();
  a.goFlashcard();
  await until('the card read', () => a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
  a.fcGoHome();
  return c;
}
// the record of a card, as the wallet keeps it, with what a test sets
const setSeen = (ctx, key, o) => {
  const all = store(ctx, SEEN);
  all[key] = Object.assign({ at: Date.now(), src: 'phone', usd: 0, sat: 0, unit: 'sat', units: ['sat'], design: '001', blocked: false, locked: false, date: 0, v: '2.3' }, all[key] || {}, o);
  ctx.storage.setItem(SEEN, JSON.stringify(all));
};

(async () => {
  const H = await funded({}, 20000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 20000);
  const a = app(H);

  /* ======== what is kept ========================================================================================== */
  const c1 = await owned(H, a, 700, 'LUNCH');
  {
    const rec = H.W.cardSeen(c1.key);
    ok(!!rec && rec.sat === 700 && rec.usd === 0 && rec.unit === 'sat' && rec.src === 'phone' && !rec.handed && !rec.blocked && !rec.locked
       && Math.abs(rec.at - Date.now()) < 60000 && rec.date > NOW() && !!rec.v,
       'a card read in full is kept: when, what it held, where from, its date and software', JSON.stringify(rec));
    ok(!!store(H, SEEN)[c1.key], 'in a store of its own (foxy.flashcard.seen)');
    ok(H.storage.getItem('foxy.flashcard.reads') === null && H.storage.getItem('foxy.flashcard.last') === null, 'and not in the stores an earlier build kept for a swipe');
    const mine = H.W.cardsMine().filter((r) => r.key === c1.key)[0];
    ok(!!mine && mine.name === 'LUNCH' && !mine.handed && !mine.removable && mine.seen && mine.seen.sat === 700, 'MY CARDS has it, with its name, not handed over and not removable', JSON.stringify(mine));
  }
  {
    // a card another phone set up, read here, is nothing of this phone's: no record, not on the list
    const other = newCard(R);
    other.tap();
    await R.W.cardSetUp(other, { pin: '4321', recoverable: true });
    H.nfc = other;
    other.tap();
    const b = app(H);
    b.goFlashcard();
    await until('the other card read', () => b.state.fc && b.state.fc.key === other.key && !(b._fcTaps > 0));
    ok(H.W.cardSeen(other.key) === null && !H.W.cardsMine().some((r) => r.key === other.key), 'a card this phone does not own, read here, leaves no record and is not on the list');
    H.nfc = c1;
  }
  {
    // a short read, which lists no pieces, says nothing of what the card holds
    const before = H.W.cardSeen(c1.key);
    ok(H.W.cardSeenNote({ key: c1.key, bare: true, info: {}, record: {}, balance: 0 }) === false && JSON.stringify(H.W.cardSeen(c1.key)) === JSON.stringify(before),
       'a short read (no pieces listed) changes nothing');
  }

  /* ======== CARD on home ========================================================================================== */
  {
    H.sheet.length = 0;
    const b = app(H);
    b.cardButton();
    ok(b.state.screen === 'switchMint' && b.state.myCards === true && !b.state.fc && !H.sheet.some((x) => /^begin: /.test(x)),
       'CARD on a phone that owns a card opens MY CARDS, and no sheet comes up', b.state.screen + ' / ' + H.sheet.join(' / '));
    ok(b.state.stack.join() === 'home', 'with home under it');
    const v = list(b);
    ok(v.mintTitle === 'MY CARDS' && v.mintNowShown === false && v.mintPickers === false && v.tillAddShown === false
       && v.tillNextShown === true && v.tillNextLabel === 'SCAN A CARD' && v.tillNextBg === 'var(--acc)' && v.mintTilesShown === true,
       'the list: its title, no line under it, no ADD A MINT, SCAN A CARD at the foot in the orange of NEXT (the keeper, 2026-11-27)',
       [v.mintTitle, v.mintNowShown, v.mintPickers, v.tillNextLabel, v.tillNextBg].join(' / '));
    ok(v.mintEditShown === true && v.mintEditOff === true, 'and the pencil at the top right whenever there is a card');
    // the same list is SWITCH MINT again by its own way in
    b.goSwitchMint();
    ok(b.state.myCards === false && list(b).mintTitle === 'SWITCH MINT', 'SWITCH MINT, opened by its own ways in, is not MY CARDS');

    // a phone that owns no card: CARD is today's CARD
    const fresh = await funded({ sharedMint: H.mint, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' }, 0);
    const f = app(fresh);
    const blank = newCard(fresh);
    fresh.nfc = blank;
    blank.tap();
    fresh.sheet.length = 0;
    f.cardButton();
    ok(f.state.screen === 'flashcard' && !f.state.myCards && fresh.sheet.some((x) => /^begin: /.test(x)), 'with no card of its own CARD is as it was: the card’s screen and the sheet');
    await until('the blank card read', () => f.state.fc && f.state.fc.key === blank.key && !(f._fcTaps > 0));

    // a list that cannot be read is said, and goes nowhere
    const g = app(H);
    const W = g.fcW();
    g.fcW = () => Object.assign(Object.create(W), { cardsMine() { throw new Error('store'); } });
    g.cardButton();
    const up = g._blockedEl && g._blockedEl.textContent;
    ok(g.state.screen === 'home' && /MY CARDS/.test(up || '') && /could not read the cards on this phone/.test(up || ''), 'an unreadable list is said: Foxy could not read the cards on this phone', up);
    if (g._blockedEl) g._blockedEl.remove();
    g._blockedEl = null;
    // and in the till nothing changes: the till has no card screen
    const t = app(H, { till: true });
    t.cardButton();
    ok(t.state.screen === 'home' && !t.state.myCards, 'in the till CARD opens nothing');
  }

  /* ======== the tiles ============================================================================================= */
  const c2 = await owned(H, a, 0, 'MAYA');
  const c3 = await owned(H, a, 0, 'DAD');
  const c4 = await owned(H, a, 0, 'OLD');
  const c5 = await owned(H, a, 0, 'GONE');
  const c6 = await owned(H, a, 0, 'AWAY');
  const c7 = await owned(H, a, 0, 'EXTRA');
  const now = NOW();
  const ago = (h) => Date.now() - h * 3600 * 1000;
  setSeen(H, c1.key, { at: ago(2), sat: 42816, usd: 0, unit: 'sat', design: '001', date: now + 12 * DAY });
  setSeen(H, c2.key, { at: ago(5), usd: 3250, sat: 0, unit: 'usd', units: ['usd'], design: '002', date: now + 9 * DAY });
  setSeen(H, c3.key, { at: ago(72), usd: 1500, sat: 3000, unit: 'usd', units: ['usd', 'sat'], design: 'FL1', date: now + 8 * DAY });
  setSeen(H, c4.key, { at: ago(24 * 41), sat: 1000, date: now - 3 * DAY, design: '001' });
  setSeen(H, c5.key, { at: ago(30), sat: 500, blocked: true, date: now + 8 * DAY });
  setSeen(H, c6.key, { at: ago(10), sat: 900, date: now + 2 * DAY });
  setSeen(H, c7.key, { at: ago(1), sat: 100, locked: true, date: now + 11 * DAY });
  {
    const b = app(H);
    b.cardButton();
    const rows = tiles(b);
    const names = rows.map((m) => m.name).join();
    ok(names === 'GONE,OLD,AWAY,EXTRA,LUNCH,MAYA,DAD', 'the order: blocked, date passed, renew by, locked, then the rest with the newest first', names);
    const L = named(b, 'LUNCH'), M = named(b, 'MAYA'), D = named(b, 'DAD');
    ok(L.big === 'LUNCH' && L.host === 'As of 2 hours ago, at this phone' && L.balSym === true && L.balMain === '42,816' && L.balAbout === '≈ $27.40' && !L.warn,
       'a bitcoin card: its name, "As of 2 hours ago, at this phone", the sats and what they come to', JSON.stringify([L.host, L.balMain, L.balAbout]));
    ok(M.balSym === false && M.balMain === '$32.50' && M.balAbout === '' && !M.warn, 'a dollar card: its dollars', M.balMain);
    ok(D.balSym === false && D.balMain === '$15.00 + ₿ 3,000', 'a card of both: dollars first, then the bitcoin', D.balMain);
    ok(L.picDesign === '001' && M.picDesign === '002' && D.picDesign === 'FL1' && rows.every((m) => m.picShown), 'each tile has the card’s picture in its design');
    ok(rows.every((m) => m.lineFee === false && m.lineWait === false && m.nameSize === '32px' && m.hostSize === '16px' && m.radius === '26px'), 'at the size a card’s lists use; no pickup line (not built)');
    const O = named(b, 'OLD'), G = named(b, 'GONE'), A = named(b, 'AWAY'), X = named(b, 'EXTRA');
    ok(G.warnText === 'Blocked' && G.warnInk === '#FF5C5C', 'blocked: red', G.warnText + ' ' + G.warnInk);
    ok(O.warnText === 'Its date has passed' && O.warnInk === '#F7931A' && O.host === 'As of 41 days ago, at this phone', 'a date that has passed: amber', O.warnText);
    ok(A.warnText === 'Renew by ' + b.fcDayShort(now + 2 * DAY) && A.warnInk === '#F7931A', 'two days from its date: Renew by, the day with no year', A.warnText);
    ok(X.warnText === 'Locked' && X.warnInk === '#F7931A', 'locked: amber', X.warnText);
    ok(!L.warn && !M.warn && !D.warn, 'and a card whose date is more than three days away says nothing (renew by only in the last three days)');
    setSeen(H, c6.key, { date: now + 4 * DAY });
    ok(!named(b, 'AWAY').warn, 'four days from its date is not yet');
    setSeen(H, c6.key, { date: now + 2 * DAY });
    // a card with no money has no date to warn of
    setSeen(H, c6.key, { sat: 0, usd: 0, date: now + 2 * DAY });
    ok(!named(b, 'AWAY').warn, 'a card with nothing on it has no renewal to warn of');
    setSeen(H, c6.key, { sat: 900 });
    // no record: said so, and no balance
    const all = store(H, SEEN);
    delete all[c7.key];
    H.storage.setItem(SEEN, JSON.stringify(all));
    const N = named(b, 'EXTRA');
    ok(N.host === 'Not seen since this phone was restored' && N.lineBal === false && !N.warn, 'a card with no record: "Not seen since this phone was restored" and no balance');
    // tapping it asks for the card (the sheet), and tapping a tile with a record opens its screen at once
    H.sheet.length = 0;
    H.nfc = c7;
    c7.tap();
    N.tap();
    await until('the sheet', () => H.sheet.some((x) => /^begin: /.test(x)));
    ok(b.state.screen === 'flashcard' && H.sheet.some((x) => /^begin: /.test(x)), 'a tile with no record asks for the card', H.sheet.join(' / '));
    await until('the card read', () => b.state.fc && b.state.fc.key === c7.key && !(b._fcTaps > 0));
    ok(!!H.W.cardSeen(c7.key), 'and reading it writes its record');
    H.nfc = c1;
  }

  /* ======== a card's screen as last seen ========================================================================= */
  {
    const b = app(H);
    b.cardButton();
    H.sheet.length = 0;
    named(b, 'LUNCH').tap();
    const fc = b.state.fc;
    ok(b.state.screen === 'flashcard' && !!fc && fc.key === c1.key && !!fc.asOf && b._fcCard === null && !H.sheet.some((x) => /^begin: /.test(x)),
       'a tile opens that card’s screen as last seen, with no tap', b.state.screen);
    ok(b.state.stack.join() === 'home,switchMint' && b.fcFromList(), 'with MY CARDS under it');
    let v = vals(b);
    ok(v.fcAsOfShown && v.fcAsOfLine === 'As of 2 hours ago, at this phone. Press here, then tap it.' && v.fcBalance === '₿ 42,816',
       'the "as of" line under the balance, and the balance as last seen', v.fcAsOfLine + ' / ' + v.fcBalance);
    ok(v.fcBackGlyph === true && v.fcHomeGlyph === false, 'the round button at the top left is the back arrow');
    ok(v.fcUsable && !v.fcHanded && !v.fcRemoveShown && v.fcPill && v.fcPillRows.length === 1, 'DEPOSIT and WITHDRAW are there, the pill not dimmed');
    ok(v.fcMenuItems.map((k) => k.label).join() === 'HISTORY,RENAME CARD,LIMITS,CHANGE PIN,TRANSFER,RESET', 'the menu', v.fcMenuItems.map((k) => k.label).join());
    // everything else the screen draws from the card as last seen draws with nothing it cannot know
    let drew = '';
    try { b.fcHistNotes(b.state.fc); b.fcAlert(b.state.fc); b.fcOwedWords(b.state.fc); b.renderCardScreens({ s: b.state, sc: 'flashcard' }); b.fcLimitUnit(); b.fcWholeWords(b.state.fc); drew = 'drawn'; } catch (e) { drew = String(e && e.stack); }
    ok(drew === 'drawn', 'its history notes, alerts and the screens over it draw from it', drew.slice(0, 200));
    // HISTORY and RENAME CARD work with no tap
    v.fcMenuItems[0].tap();
    ok(b.state.screen === 'history' && b.state.histCard === c1.key, 'HISTORY works with no tap');
    b.back();
    v = vals(b);
    // the back arrow: MY CARDS again, the card let go
    v.fcHome();
    ok(b.state.screen === 'switchMint' && b.state.myCards === true && !b.state.fc && b.state.stack.join() === 'home' && b.state.fcFrom === '', 'the back arrow is MY CARDS again');
    named(b, 'LUNCH').tap();
    ok(b.fcSwipe('right') === true && b.state.screen === 'switchMint' && b.state.myCards === true, 'and a swipe to the right does the same');
    // CARD again is MY CARDS; a swipe to the left on home too
    b.setState({ screen: 'home', stack: [], myCards: false });
    ok(b.fcSwipe('left') === true && b.state.screen === 'switchMint' && b.state.myCards === true && !H.sheet.some((x) => /^begin: /.test(x)), 'a swipe to the left on home is CARD: MY CARDS');

    // what needs the card asks for it first: WITHDRAW on the screen as last seen reads the card, and goes on once it is read
    named(b, 'LUNCH').tap();
    const went = [];
    b.fcWithdraw = () => went.push('withdraw');
    b.fcAdd = () => went.push('deposit');
    H.nfc = c1;
    c1.tap();
    H.sheet.length = 0;
    vals(b).fcSend();
    await until('the sheet', () => H.sheet.some((x) => /^begin: /.test(x)) || went.length > 0);
    ok(went.length === 0 && H.sheet.some((x) => /^begin: /.test(x)), 'WITHDRAW on that screen asks for the card first', H.sheet.join(' / '));
    await until('the card read for WITHDRAW', () => b.state.fc && !b.state.fc.asOf && !(b._fcTaps > 0) && went.length === 1);
    ok(went.join() === 'withdraw' && !vals(b).fcAsOfShown && b.state.fc.balance === 700 && vals(b).fcBackGlyph === true,
       'and goes on once it is read; the "as of" line is gone and the back arrow stays', went.join() + ' ' + b.state.fc.balance);
    // the line is the refresh: pressed, it reads the card
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null });
    named(b, 'LUNCH').tap();
    c1.tap();
    H.sheet.length = 0;
    vals(b).fcAsOfTap();
    await until('the card read by the line', () => b.state.fc && !b.state.fc.asOf && !(b._fcTaps > 0));
    ok(H.sheet.some((x) => /^begin: /.test(x)) && !vals(b).fcAsOfShown && went.length === 1, 'pressing the "as of" line reads the card, and nothing else goes on');
    // another card on the sheet: that card's screen, and nothing pressed goes on
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null });
    named(b, 'LUNCH').tap();
    H.nfc = c3;
    c3.tap();
    vals(b).fcAdd();
    await until('another card read', () => b.state.fc && b.state.fc.key === c3.key && !b.state.fc.asOf && !(b._fcTaps > 0));
    ok(went.length === 1, 'the card on the sheet was another: its screen, and the DEPOSIT pressed on the first does not go on');
    H.nfc = c1;
    // SCAN A CARD: the sheet, and a card read comes to its screen with the back arrow to the list
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null, myCards: true, fcFrom: '' });
    H.sheet.length = 0;
    c1.tap();
    list(b).tillNext();
    await until('the sheet', () => H.sheet.some((x) => /^begin: /.test(x)));
    ok(b.state.screen === 'flashcard' && H.sheet.some((x) => /^begin: /.test(x)) && b.state.fcFrom === 'myCards', 'SCAN A CARD is CARD as it is with none: the sheet', H.sheet.join(' / '));
    await until('the card read', () => b.state.fc && b.state.fc.key === c1.key && !(b._fcTaps > 0));
    ok(vals(b).fcBackGlyph === true, 'and the card read comes to its screen with the back arrow');
    vals(b).fcHome();
    ok(b.state.screen === 'switchMint' && b.state.myCards, 'back on MY CARDS');
    // the sheet closed with no card: back on MY CARDS, nothing said
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null, myCards: true, fcFrom: '' });
    H.nfc = null;
    list(b).tillNext();
    await until('the sheet closed', () => b.state.screen === 'switchMint' && !(b._fcTaps > 0));
    ok(b.state.screen === 'switchMint' && b.state.myCards === true && !b._blockedEl, 'a sheet closed with no card leaves MY CARDS as it was, and says nothing', b.state.screen);
    H.nfc = c1;
  }

  /* ======== notes on the screen as last seen ====================================================================== */
  {
    const b = app(H);
    b.setState({ screen: 'switchMint', stack: ['home'], myCards: true });
    setSeen(H, c4.key, { sat: 1000, date: now - 3 * DAY });
    named(b, 'OLD').tap();
    let v = vals(b);
    ok(v.fcNotes.some((n) => n.text === 'Its date has passed. Tap it to renew it, or take its money back from RESTORE LOST CARD.'), 'past its date: the amber note says so', v.fcNotes.map((n) => n.text).join(' | '));
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null });
    named(b, 'GONE').tap();
    v = vals(b);
    ok(v.fcBlocked === true && v.fcUnblock === true && v.fcFaceLines && v.fcCheck === 'Blocked', 'blocked: the red box, UNBLOCK and BLOCKED on the face', [v.fcBlocked, v.fcUnblock, v.fcCheck].join());
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null });
    named(b, 'EXTRA');
    setSeen(H, c7.key, { locked: true });
    named(b, 'EXTRA').tap();
    ok(vals(b).fcCheck === 'Locked', 'locked: LOCKED on the face');
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null });
    named(b, 'AWAY').tap();
    ok(vals(b).fcNotes.some((n) => /^This card must be renewed by /.test(n.text)), 'near its date: the app’s own renewal note, unchanged');
    /* a card whose c the seed phrase does not give (the wallet's `cardNoWordsCMark`, `noWordsC` on its row): an amber line on its
     * tile, and the amber note on its screen; taken off again for the checks after this */
    const rows = store(H, 'foxy.flashcard.cards');
    rows[c2.key] = Object.assign({}, rows[c2.key], { noWordsC: Date.now() });
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(rows));
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null });
    const T = named(b, 'MAYA');
    ok(T.warnText === 'Seed phrase can’t bring it back' && T.warnInk === '#F7931A', 'a card whose c is not from the seed phrase: an amber line on its tile', T.warnText);
    T.tap();
    ok(vals(b).fcNotes.some((n) => n.text === 'If you lose this phone and this card, your seed phrase can’t bring back this card’s money. When it’s empty, reset it and set it up again.'),
       'and the amber note on its screen says what that means and how it ends', vals(b).fcNotes.map((n) => n.text).join(' | '));
    delete rows[c2.key].noWordsC;
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(rows));
    b.setState({ screen: 'switchMint', stack: ['home'], fc: null });
    ok(!named(b, 'MAYA').warn, 'a card with no mark says nothing of it');
  }

  /* ======== a card handed over and taking a card off the list ========================================================= */
  {
    const b = app(H);
    // a card with money on it that came from this phone: tied, so it cannot go
    setSeen(H, c3.key, { handed: Date.now() - 3 * 3600 * 1000 });
    const m3 = H.W.cardsMine().filter((r) => r.key === c3.key)[0];
    ok(m3.handed === true && m3.removable === true, 'a handed over card with nothing tied is marked, and can go', JSON.stringify(m3));
    // c5, c6 hold nothing on file for the take-back (set up, nothing loaded)
    setSeen(H, c5.key, { handed: new Date(2026, 10, 3, 12).getTime(), blocked: false });
    const m5 = H.W.cardsMine().filter((r) => r.key === c5.key)[0];
    ok(m5.handed === true && m5.removable === true, 'handed over with nothing tied: it can be taken off', JSON.stringify(m5));
    b.setState({ screen: 'switchMint', stack: ['home'], myCards: true });
    let rows = tiles(b);
    ok(rows[rows.length - 1].name === 'GONE' || rows.slice(-2).map((m) => m.name).indexOf('GONE') >= 0, 'handed over cards are last', rows.map((m) => m.name).join());
    const G = named(b, 'GONE');
    ok(G.warnText === 'Handed over on 3 Nov' && G.warnInk === 'rgba(var(--ink-rgb),.55)' && G.dim === '0.4', 'greyed, with the day it was handed over', G.warnText + ' ' + G.dim);
    ok(list(b).mintEditShown === true && list(b).mintEditOff === true, 'the pencil is there once a card can go');
    ok(G.trash === false, 'no bin outside edit mode');
    b.mrEditToggle = () => b.setState((p) => ({ mrEdit: !p.mrEdit }));
    b.setState({ mrEdit: true });
    rows = tiles(b);
    const can = new Set(H.W.cardsMine().filter((r) => r.removable).map((r) => r.key));
    ok(named(b, 'GONE').trash === true && rows.every((m) => m.trash === can.has(H.W.cardsMine().filter((r) => r.name === m.name)[0].key)),
       'in edit mode a bin only on the cards that can go', rows.filter((m) => m.trash).map((m) => m.name).join());
    ok(named(b, 'LUNCH').trash === false && named(b, 'LUNCH').dim === '0.4' && rows.filter((m) => !m.trash).every((m) => m.dim === '0.4'),
       'and a card with money of this phone’s on it (LUNCH) has none, greyed as every card that cannot go is', rows.map((m) => m.name + ':' + m.dim).join());
    b.setState({ mrEdit: false });
    // its screen: nothing that moves money, the grey line, REMOVE FROM MY CARDS
    named(b, 'GONE').tap();
    const v = vals(b);
    ok(!v.fcUsable && v.fcHanded && v.fcHandedLine === 'You handed this card over on 3 Nov. It belongs to another phone now.' && v.fcRemoveShown === true && v.fcAsOfShown,
       'its screen: no DEPOSIT or WITHDRAW, the grey line, and REMOVE FROM MY CARDS', v.fcHandedLine);
    ok(!v.fcMenuItems.some((k) => ['LIMITS', 'CHANGE PIN', 'TRANSFER', 'SWAP', 'RESET'].indexOf(k.label) >= 0), 'and no LIMITS, CHANGE PIN, TRANSFER, SWAP or RESET', v.fcMenuItems.map((k) => k.label).join());
    const files = store(H, 'foxy.flashcard.cards');
    const keepRow = JSON.stringify(files[c5.key]);
    v.fcRemove();
    ok(!H.W.cardsMine().some((r) => r.key === c5.key) && !store(H, SEEN)[c5.key] && b.state.screen === 'switchMint' && b.state.myCards && !b.state.fc,
       'REMOVE FROM MY CARDS takes it off with no question, and its last-seen record goes; back on the list');
    ok(H.W.cardKnownHere(c5.key) && H.W.cardsList().some((r) => r.key === c5.key), 'its row stays: its history and what could be taken back (RESTORE CARD) are as they were');
    ok(JSON.stringify(Object.assign({}, store(H, 'foxy.flashcard.cards')[c5.key], { removed: undefined })) === JSON.stringify(Object.assign(JSON.parse(keepRow), { removed: undefined })), 'and nothing else of the row changed');
    // refused: not handed over, or money tied
    ok(H.W.cardTakeOff(c1.key) === false && H.W.cardsMine().some((r) => r.key === c1.key), 'a card this phone owns, with money on it, cannot be taken off');
    /* the keeper, 2026-11-27: a card this phone owns with nothing of its money tied to it can go too (one reset elsewhere still reads as
     * this phone's), unless change is waiting for it (the wallet's `cardRemovable`, which `cardsMine` and `cardTakeOff` both ask) */
    ok(H.W.cardsMine().filter((r) => r.key === c7.key)[0].removable === true, 'one this phone owns with nothing tied to it can go now (a card reset elsewhere)');
    setSeen(H, c7.key, { change: 'ready' });
    ok(H.W.cardsMine().filter((r) => r.key === c7.key)[0].removable === false && H.W.cardTakeOff(c7.key) === false && H.W.cardsMine().some((r) => r.key === c7.key),
       'but not with change waiting for it (the mint signed it)');
    setSeen(H, c7.key, { change: 'coming' });
    ok(H.W.cardTakeOff(c7.key) === false && H.W.cardsMine().some((r) => r.key === c7.key), 'nor with change on its way from a till');
    setSeen(H, c7.key, { change: '' });
    ok(H.W.cardsMine().filter((r) => r.key === c7.key)[0].removable === true, 'with none, it can go again');
    /* red team, 2026-11-27: a card this phone owns may hold money that came by no file of this phone's (a tap, a pickup, a restore):
     * not while its last read showed money, nor with no last read at all, nor while a Drop Off ID for it is live */
    const canGo = () => H.W.cardsMine().filter((r) => r.key === c7.key)[0].removable;
    const stays = () => H.W.cardTakeOff(c7.key) === false && H.W.cardsMine().some((r) => r.key === c7.key);
    setSeen(H, c7.key, { sat: 250 });
    ok(canGo() === false && stays(), 'not while its last read showed sats on it');
    setSeen(H, c7.key, { sat: 0, usd: 125 });
    ok(canGo() === false && stays(), 'nor dollars');
    setSeen(H, c7.key, { usd: 0 });
    const seenAll = store(H, SEEN);
    const keep7 = seenAll[c7.key];
    delete seenAll[c7.key];
    H.storage.setItem(SEEN, JSON.stringify(seenAll));
    ok(canGo() === false && stays(), 'nor with no last read known (after a restore from the words)');
    seenAll[c7.key] = keep7;
    H.storage.setItem(SEEN, JSON.stringify(seenAll));
    const grants = (list) => H.storage.setItem('foxy.card.dropoff', JSON.stringify(list));
    grants([{ id: 'ab'.repeat(8), card: c7.key, j: 1, gen: 0, name: 'Sam', at: Date.now(), state: 'active', seq: 1, batchAt: Date.now(), lastWeek: 0 }]);
    ok(canGo() === false && stays(), 'nor while a Drop Off ID for it is live');
    grants([{ id: 'ab'.repeat(8), card: c7.key, j: 1, gen: 0, name: 'Sam', at: Date.now(), state: 'deleted', seq: 2, batchAt: Date.now(), lastWeek: 0 }]);
    ok(canGo() === true, 'a deleted Drop Off ID holds it no more, and with nothing on it it can go');
    grants([]);
    setSeen(H, c7.key, { sat: 250, handed: Date.now() });
    ok(canGo() === true, 'a card another phone owns now goes on what this phone is owed alone, whatever it held when last read here');
    setSeen(H, c7.key, { sat: 0 });
    const s7 = store(H, SEEN);
    delete s7[c7.key].handed;
    H.storage.setItem(SEEN, JSON.stringify(s7));
    ok(canGo() === true, 'and back as this phone’s with nothing on it, it can go');
    const loaded = H.W.cardsMine().filter((r) => r.key === c1.key)[0];
    setSeen(H, c1.key, { handed: Date.now() });
    ok(H.W.cardsMine().filter((r) => r.key === c1.key)[0].removable === false && H.W.cardTakeOff(c1.key) === false,
       'a handed over card with money of this phone’s tied to it (pieces it could take back) cannot', JSON.stringify(loaded));
    ok(b.myCardsRemove(c1.key) === false, 'and the app’s remove does nothing for it');
    setSeen(H, c1.key, { handed: 0 });
    const s1 = store(H, SEEN)[c1.key];
    delete s1.handed;
    // read again as this phone's, a handed card is its own again
    const back = H.W.cardSeen(c1.key);
    ok(!back.handed, 'a card that is this phone’s again carries no handed over mark');
  }

  /* ======== the last card gone, and a card read as another phone's =================================================== */
  {
    const b = app(H);
    // handed over by a read: the card says it is another phone's
    const fakeRead = { key: c4.key, bare: false, mine: false, info: { pin: 'set', locked: false, version: '2.3' }, record: { unit: 'sat', refundKey: 'x' }, pieces: [], balance: 0, design: '001' };
    const before = H.W.cardSeen(c4.key);
    ok(before.sat === 1000 && !before.handed, 'a card with a record, not yet handed over');
    ok(H.W.cardSeenNote(fakeRead) === true, 'a full read whose owner’s proof is refused is noted');
    const after = H.W.cardSeen(c4.key);
    ok(!!after.handed && after.usd === before.usd && after.sat === before.sat && after.at === before.at, 'the card is marked handed over, and what it held when last seen stands', JSON.stringify(after));
    const was = after.handed;
    H.W.cardSeenNote(fakeRead);
    ok(H.W.cardSeen(c4.key).handed === was, 'the day it was found stays the first');
    // and read as this phone's again
    const mineRead = Object.assign({}, fakeRead, { mine: true, pieces: [{ date: now + 5 * DAY, amount: 100 }], balance: 100 });
    H.W.cardSeenNote(mineRead);
    ok(!H.W.cardSeen(c4.key).handed && H.W.cardSeen(c4.key).sat === 100, 'read as this phone’s again, the mark goes and the figures are the read’s');
    // when the last card is removed CARD is today's CARD again
    const all = H.W.cardsMine();
    all.forEach((r) => setSeen(H, r.key, { handed: Date.now() }));
    // (the cards that hold money here are tied and stay: take off what can go)
    let guard = 0;
    while (H.W.cardsMine().some((r) => r.removable) && guard++ < 20) H.W.cardTakeOff(H.W.cardsMine().filter((r) => r.removable)[0].key);
    const left = H.W.cardsMine();
    ok(left.every((r) => !r.removable), 'cards with money of this phone’s tied to them are the ones left', left.map((r) => r.name).join());
  }

  /* ======== the last card taken off: CARD is today's CARD again ======================================================== */
  {
    const P = await funded({ sharedMint: H.mint, words: 'army van defense carry jealous true garbage claim echo media make crunch' }, 0);
    const p = app(P);
    const only = await owned(P, p, 0, 'ONLY');
    setSeen(P, only.key, { handed: Date.now() });
    p.cardButton();
    ok(p.state.screen === 'switchMint' && p.state.myCards, 'a phone with one card, handed over: CARD is MY CARDS still, so it can be taken off');
    p.setState({ mrEdit: true });
    ok(tiles(p)[0].trash === true, 'with its bin');
    tiles(p)[0].trashTap();
    ok(p.state.screen === 'home' && !p.state.myCards && !p.state.mrEdit && P.W.cardsMine().length === 0, 'the last card taken off goes home');
    P.sheet.length = 0;
    const blank = newCard(P);
    P.nfc = blank;
    blank.tap();
    p.cardButton();
    await until('the sheet', () => P.sheet.some((x) => /^begin: /.test(x)));
    ok(p.state.screen === 'flashcard' && !p.state.myCards && p.state.fcFrom === '' && P.sheet.some((x) => /^begin: /.test(x)),
       'and CARD is today’s CARD again: the sheet, and the card’s round button is HOME', p.state.screen);
    await until('the blank card read', () => p.state.fc && p.state.fc.key === blank.key && !(p._fcTaps > 0));
    ok(vals(p).fcHomeGlyph === true && vals(p).fcBackGlyph === false, 'HOME glyph, no back arrow');
  }

  /* ======== reset drops the record ================================================================================= */
  {
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
    setSeen(H, c.key, { sat: 5 });
    const old = c.key;
    ok(!!H.W.cardSeen(old), 'a card with a record');
    H.nfc = c;
    c.tap();
    await H.W.cardReset(c, { pin: '1234' }).then(() => {}, () => {});
    ok(c.key !== old && H.W.cardSeen(old) === null && H.W.cardSeen(c.key) === null, 'a card reset by its owner has no record, under its old key or its new: it is set up again and read again');
    // and it comes off MY CARDS (the keeper's rule of 2026-11-19); its row is kept, for what may still be taken back
    ok(!H.W.cardsMine().some((r) => r.key === old) && !!H.W.cardsKnown()[old], 'a card this phone reset is off MY CARDS, its row kept', JSON.stringify(H.W.cardsMine().map((r) => r.key.slice(0, 8))));
    // set up again on this phone, under its new key, it is on the list again
    c.tap();
    await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
    c.tap();
    await H.W.cardLook(c, { mine: true });
    ok(H.W.cardsMine().some((r) => r.key === c.key), 'and set up again, it is on MY CARDS again', c.key.slice(0, 8));
  }

  /* ======== a card that is nobody's now, or another phone's, off the list by itself (build 30) ============================== */
  /* Five ways a card that is not this phone's any more stayed on MY CARDS: a fixed key reset elsewhere read with no owner, a set-up
   * stopped before its claim, a card another phone owns now, one reset for a set-up, rows from before 1a7de815. A read in which the card
   * proved its key takes its row off the list (marked, never dropped) where nothing of this phone's money is tied to it, no change waits
   * for it and no Drop Off ID of it is live; a reset by this phone is held to the same rules (`cardResetOff`, which checked none). */
  {
    const rowOf = (key) => H.W.cardsKnown()[key] || null;
    const listed = (key) => H.W.cardsMine().some((r) => r.key === key);
    const noOwner = (key, o) => Object.assign({ key, proved: true, bare: false, info: { owner: false, pin: 'set', locked: false, version: '2.3', changeOwed: false },
                                                record: null, pieces: [], balance: 0 }, o || {});
    const n1 = await owned(H, a, 0, 'NOONE');
    ok(listed(n1.key), 'a card set up here and empty is on MY CARDS');
    H.W.cardSeenNote(noOwner(n1.key, { proved: false }));
    ok(listed(n1.key), 'a read with no proof of its key that says it has no owner moves nothing');
    H.W.cardSeenNote(noOwner(n1.key));
    const r1 = rowOf(n1.key);
    ok(!listed(n1.key) && !!r1 && r1.removed > 0 && r1.hiddenWhy === 'no-owner' && !!r1.refundKey,
       'a proved read with no owner: off MY CARDS, its row kept on file and marked, its refund key with it', JSON.stringify(r1 && { removed: r1.removed, why: r1.hiddenWhy }));
    // read as this phone's again, it is back
    n1.tap();
    H.W.cardSeenNote(await H.W.cardLook(n1, { mine: true }));
    ok(listed(n1.key), 'and read as this phone’s again, it is on the list again');

    // money of this phone's tied to it: the 700 on LUNCH, which could be taken back
    H.W.cardSeenNote(noOwner(c1.key));
    ok(listed(c1.key) && !(rowOf(c1.key).removed > 0), 'a card with money of this phone’s tied to it stays, whatever the read says');
    // change waiting for it, as the read says
    const n2 = await owned(H, a, 0, 'CHANGE');
    H.W.cardSeenNote(noOwner(n2.key, { info: { owner: false, pin: 'set', locked: false, version: '2.3', changeOwed: true } }));
    ok(listed(n2.key), 'a card with change waiting for it stays');
    // a Drop Off ID of it still live
    const g0 = H.storage.getItem('foxy.card.dropoff');
    H.storage.setItem('foxy.card.dropoff', JSON.stringify([{ id: 'g-test', card: n2.key, j: 1, state: 'active', seq: 1 }]));
    H.W.cardSeenNote(noOwner(n2.key));
    ok(listed(n2.key), 'a card with a live Drop Off ID stays');
    if (g0 === null) H.storage.removeItem('foxy.card.dropoff'); else H.storage.setItem('foxy.card.dropoff', g0);
    /* an offline payment's tail owed to it and not yet locked to it, or a payment's hold for it ('card out'): money of the card's, so it
     * stays (review of b30/card-money, L2) */
    const n2b = await owned(H, a, 0, 'TAILS');
    const t0 = H.storage.getItem('foxy.flashcard.tails'), h0 = H.storage.getItem('foxy.cashu.held');
    for (const st of ['owed', 'held', 'pile', 'making']) {
      H.storage.setItem('foxy.flashcard.tails', JSON.stringify([{ id: 'tail-test', card: n2b.key, mint: 'https://m.test', unit: 'sat', n: 40, state: st, at: Date.now() }]));
      H.W.cardSeenNote(noOwner(n2b.key));
      ok(listed(n2b.key) && !(rowOf(n2b.key).removed > 0), 'a card with an offline payment\u2019s tail ' + st + ' for it stays');
    }
    if (t0 === null) H.storage.removeItem('foxy.flashcard.tails'); else H.storage.setItem('foxy.flashcard.tails', t0);
    const heldNow = JSON.parse(h0 || '{}');
    heldNow['cardout-test'] = { mint: 'https://m.test', unit: 'sat', kind: 'card out', card: n2b.key, proofs: [{ id: '00', amount: 64, secret: 's', C: '02' }], at: Date.now() };
    H.storage.setItem('foxy.cashu.held', JSON.stringify(heldNow));
    H.W.cardSeenNote(noOwner(n2b.key));
    ok(listed(n2b.key) && !(rowOf(n2b.key).removed > 0), 'a card with a payment\u2019s hold for it (card out) stays');
    if (h0 === null) H.storage.removeItem('foxy.cashu.held'); else H.storage.setItem('foxy.cashu.held', h0);
    H.W.cardSeenNote(noOwner(n2b.key));
    ok(!listed(n2b.key), 'and with neither, the same read takes it off');
    // another phone's now, on the card's proved word
    const n3 = await owned(H, a, 0, 'OTHER');
    const handedRead = { key: n3.key, proved: true, grantSaid: 'refused', bare: false, mine: false, info: { owner: true, pin: 'set', locked: false, version: '2.3' },
                         record: { unit: 'sat', refundKey: '02' + '11'.repeat(32) }, pieces: [], balance: 0, design: '001' };
    H.W.cardSeenNote(handedRead);
    ok(!listed(n3.key) && rowOf(n3.key).hiddenWhy === 'handed', 'a card another phone owns now, proved: off the list, its row kept', JSON.stringify(rowOf(n3.key) && rowOf(n3.key).hiddenWhy));

    /* reset by this phone, with money sent to it for pickup still open: it came off MY CARDS all the same (`cardResetOff` checked nothing),
     * and the money tied to it went from the list with it */
    const n4 = await owned(H, a, 0, 'PICKUP');
    const d0 = H.storage.getItem('foxy.card.deliveries');
    H.storage.setItem('foxy.card.deliveries', JSON.stringify([{ id: 'cd-test', card: n4.key, state: 'out' }]));
    const old4 = n4.key;
    H.nfc = n4;
    n4.tap();
    const rr = await H.W.cardReset(n4, { pin: '1234' }).then((x) => x, (e) => e);
    ok(rr && rr.reset === true && listed(old4) && !(rowOf(old4).removed > 0), 'a card this phone reset with money for pickup still open stays on MY CARDS', JSON.stringify(rr && (rr.reset || rr.card)));
    if (d0 === null) H.storage.removeItem('foxy.card.deliveries'); else H.storage.setItem('foxy.card.deliveries', d0);
  }

  await settle();
  if (failed) { console.log('\n' + failed + ' FAILED'); process.exit(1); }
  console.log('\nall pass');
  process.exit(0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
