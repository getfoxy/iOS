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
    ok(c.reason === 'It will be ready once this phone is back online, and goes on your card the next time you tap it on any Foxy phone. You can’t spend this change until then.',
       '1  and the keeper’s lines under it', String(c.reason));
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
    const on = a.myCardTile(item(true)), off = a.myCardTile(item(false));
    ok(on.down === true && on.downText === 'Change waiting for your card. Tap it to add.' && off.down === false,
       '3  the owner’s tile says change is waiting while its last read says so', JSON.stringify({ on: on.down, text: on.downText, off: off.down }));
  }

  /* ---- 4: the maker's screen after its last tap was cancelled (build 3: dropped off for any Foxy phone) ----------------------- */
  {
    const a = appOn(R, { screen: 'home' });
    a.fcLeaveAsk({}, 500, 'sat');
    const c = card(a) || {};
    ok(c.title === 'NOT ON THE CARD YET' && c.reason === 'This money is waiting for the card. It goes on at the card\u2019s next tap on any Foxy phone, with its PIN.'
       && c.has && c.has('TRY AGAIN') && c.has('PUT ON CARD LATER'),
       '4  TRY AGAIN / PUT ON CARD LATER, in the keeper\u2019s words', c.all);
  }

  await settle();
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
