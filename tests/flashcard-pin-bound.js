'use strict';
/* flashcard-pin-bound.js — a PIN typed after a no-PIN change tap goes to the card that refused, and the card sheets' count comes back to 0
 * (outside audit, reviewer D: B4-H07 and B4-H06 with M23; the reviewer's probes zz-probe-h07.js and zz-probe-h06.js made tests).
 *
 *     node tests/flashcard-pin-bound.js
 *
 * H07 (26f-flashcard.js `fcWriteAsk`, `fcWriteRunNow`; 21a-flashcard.js `cardWrite`):
 *   1  card A viewed earlier and left with back(): `state.fc` is still A on the home screen;
 *   2  customer B's no-PIN change tap refused `pin-needed`: the wallet's refusal names the card that refused (`pinCard`), the PIN pad says
 *      B's change alone (not A's and B's added), and B's PIN is sent held to B's card; nothing is ever sent held to A;
 *   3  the same with a refusal that names no card (a caller with no card key): the card is read first, and the PIN asked for that card;
 *   4  the real wallet: a `pin-needed` from `cardWrite` names the card read in that tap.
 * H06 (21a-flashcard.js `cardSession`) and M23 (`fcWriteAgain`):
 *   5  a wait the phone answers "superseded" counts itself down: `cardSheetUp()` is false after it, and a `cardAfter` job runs;
 *   6  `fcWriteAgain`'s sheet, 2.5 s on, is not opened when another card flow began in the pause.
 * Each fails on d0deb8bb.
 */
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 50));

(async () => {
  const H = await funded({}, 3000);

  /* ---- 1 to 3: the PIN after a no-PIN change tap ----------------------------------------------------------------------------- */
  const run = async (namesCard) => {
    const a = appOn(H, { screen: 'flashcard', stack: ['home'] });
    a.state.fc = { key: 'kA', balance: 0, unit: 'sat', mint: '' };
    a._fcCard = { key: 'kA' };
    a.back();
    const stale = a.state.screen === 'home' && !!(a.state.fc && a.state.fc.key === 'kA');
    a.state.screen = 'home'; a.state.stack = [];
    // this phone owes change to A (left for later) and to B (this payment's)
    const rows = [{ card: 'kA', kind: 'change', unit: 'sat', amount: 50, sats: 50 }, { card: 'kB', kind: 'change', unit: 'sat', amount: 70, sats: 70, forHash: 'txB' }];
    const writes = [];
    const W = {
      mintUrl: '', cardOwed: () => rows.slice(), cardHandOff: () => false, cardHandOffCards: () => [],
      // the card held is B's
      cardLook: async () => ({ key: 'kB' }),
      cardWrite: async (link, o) => {
        writes.push({ change: !!o.change, pin: o.pin || '', only: o.only || '' });
        if (o.only && o.only !== 'kB') throw Object.assign(new Error('wrong'), { card: 'wrong-card' });
        if (o.change && !o.pin) throw Object.assign(new Error('Card needs PIN entered.'), Object.assign({ card: 'pin-needed' }, namesCard ? { pinCard: 'kB' } : {}));
        return { unit: 'sat', amount: 70, sats: 70, left: 0, card: { key: 'kB' } };
      },
    };
    a.fcW = () => W;
    a.fcTap = (o, fn) => Promise.resolve().then(() => fn({ released: false }, () => {}, () => {}));
    let pad = null;
    a.fcAskPin = (o, done) => { pad = { o, done }; };
    a.blockedCard = () => {};
    a.fcReleaseConfirm = () => {};
    a.fcFailed = () => {};
    a.fcWrote = () => {};
    // B's change tap with no PIN and no card named, as `fcReceiveNow` asks it
    a.fcWriteRunNow('', { change: true, receive: true, paid: 100, sats: 70, forHash: 'txB' });
    await tick();
    const sub = pad ? String(pad.o.subtitle || '') : '';
    if (pad) pad.done('4321');
    await tick();
    return { stale, sub, writes, pinTo: writes.filter((x) => x.pin).map((x) => x.only) };
  };
  {
    const r = await run(true);
    ok(r.stale, '1  card A viewed and left with back(): state.fc is still A on the home screen');
    ok(/70/.test(r.sub) && !/120/.test(r.sub), '2  the PIN pad says B’s change alone, ₿70, not A’s and B’s added', r.sub);
    ok(r.pinTo.length === 1 && r.pinTo[0] === 'kB', '2  B’s PIN is sent held to B’s card, and never to A', JSON.stringify(r.writes));
  }
  {
    const r = await run(false);
    ok(/70/.test(r.sub) && !/120/.test(r.sub) && r.pinTo.length === 1 && r.pinTo[0] === 'kB',
       '3  a refusal that names no card: the card is read first, and the PIN asked for it and its ₿70 alone', JSON.stringify({ sub: r.sub, writes: r.writes }));
  }
  /* ---- 4: the wallet names the card ---------------------------------------------------------------------------------------------- */
  {
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const c = newCard(H);
    await H.W.cardSetUp(c, { pin: '1234' });
    await binaryLoad(H, c, 512, { pin: '1234' });
    c.tap();
    // a change tap with no PIN on a card owed no change: refused for want of the PIN
    const e = await R.W.cardWrite(c, { change: true }).then(() => null, (x) => x);
    ok(e && e.card === 'pin-needed' && e.pinCard === c.key, '4  cardWrite’s pin-needed names the card read in that tap (pinCard)', JSON.stringify(e && { card: e.card, pinCard: e.pinCard }));
  }

  /* ---- 5: a superseded wait counts itself down ------------------------------------------------------------------------------------ */
  {
    const W = H.W;
    H.nfc = null;
    H.beginWhy = "a newer look for the card took this one's place";
    const s = await W.cardSession('x', () => 1).then(() => null, (e) => e);
    const upAfter = W.cardSheetUp();
    let ran = false;
    W.cardAfter(() => { ran = true; });
    H.beginWhy = 'the session was cancelled';
    await W.cardSession('x', () => 1).then(null, () => {});
    await tick(300);
    H.beginWhy = null;
    ok(s && s.superseded && !upAfter && !W.cardSheetUp() && ran, '5  a superseded wait counts itself down: no sheet up after it, and a job waiting for the card ran',
       JSON.stringify({ superseded: !!(s && s.superseded), upAfter, up: W.cardSheetUp(), ran }));
  }

  /* ---- 6: fcWriteAgain's sheet is not opened into a newer flow --------------------------------------------------------------------- */
  {
    const a = appOn(H, { screen: 'home' });
    const asked = [];
    a.fcWriteAsk = (o) => asked.push(o);
    a.fcStage = () => {};
    a._fcFlowGen = 5;
    a.fcWriteAgain({ change: true });
    a._fcFlowGen = 6;   // another card flow begun in the pause
    await tick(2700);
    const a2 = appOn(H, { screen: 'home' });
    const asked2 = [];
    a2.fcWriteAsk = (o) => asked2.push(o);
    a2.fcStage = () => {};
    a2._fcFlowGen = 5;
    a2.fcWriteAgain({ change: true });
    await tick(2700);
    ok(asked.length === 0 && asked2.length === 1, '6  the rest is asked for again 2.5 s on, but not into another card flow begun in the pause',
       JSON.stringify({ newer: asked.length, same: asked2.length }));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nflashcard-pin-bound: all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('THREW', e); process.exit(1); });
