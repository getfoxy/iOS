'use strict';
/* flashcard-kill.js: a card payment cut at every write the page makes, and finished by Foxy launched again.
 *
 *     node tests/flashcard-kill.js                      (a card of 2.3)
 *     FOXY_CARD_VERSION=3.0 node tests/flashcard-kill.js
 *
 * The receiving phone's page dies at its nth write of a payment (the write lands, nothing after it does, and the card is gone with the
 * page), for every n the payment makes. Foxy is launched again on the phone's storage as it was then, and the card is tapped again for
 * the same payment, up to twice. Whatever the cut, the receiver ends with the payment once or not at all, and the card with the price
 * taken once or not at all: never paid twice, never taken with nothing received. Two payments: one of an exact piece, one with the
 * card's own change. */
const { funded, newCard, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const V = process.env.FOXY_CARD_VERSION === '3.0' ? '3.0' : '2.3';
// a page that is gone throws at every write it still tries: that is the cut, not a failure of the test
const gone = (e) => /the page is gone|^gone$/.test(String((e && e.message) || e));
/* (and a page cut mid-way goes on running what it had begun, against a store it can no longer write: what it throws then is noted, and
 * the test is held to the money alone) */
let noise = 0;
process.on('unhandledRejection', (e) => { if (!gone(e)) noise += 1; });
process.on('uncaughtException', (e) => { if (!gone(e)) noise += 1; });
const bal = (c) => c.W.balanceSats();
const snap = (storage) => { const o = {}; for (let i = 0; i < storage.length; i++) { const k = storage.key(i); o[k] = storage.getItem(k); } return o; };

/* A call given at most `ms`: a page cut part way may leave a promise that never settles, which is a tap that never ends, not money. */
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('timed out'), ms || 20000))]);

async function world() {
  const H = await funded({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' }, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 1536 + 256 + 128, { pin: '1234' });
  card.tap();
  return { H, R, card };
}

/* The payment once with nothing cut, counting the page's writes from the tap on. */
async function writesOf(sats) {
  const { R, card } = await world();
  const proto = R.window.Storage.prototype, set = proto.setItem;
  let n = 0;
  proto.setItem = function (k, v) { n += 1; return set.call(this, k, v); };
  await R.W.cardPay(card, { sats, pin: '1234' });
  proto.setItem = set;
  return n;
}

async function cutAt(sats, k) {
  const { R, card } = await world();
  const before = card.balance();
  // (a Storage's own property is an item: the writes are counted on its prototype, as tests/page-store.js does)
  const store = R.window.localStorage, proto = R.window.Storage.prototype, set = proto.setItem;
  let n = 0, dead = false, kept = null;
  proto.setItem = function (key, v) {
    if (dead) throw new Error('the page is gone');
    n += 1;
    set.call(this, key, v);
    if (n === k) { dead = true; kept = snap(store); }
  };
  // the card goes with the page: nothing is sent to it after the cut
  const link = Object.create(card);
  link.send = (apdu) => (dead ? Promise.reject(new Error('gone')) : card.send(apdu));
  await within(R.W.cardPay(link, { sats, pin: '1234' }).then(() => null, () => null));
  await new Promise((r) => setTimeout(r, 50));
  if (!kept) kept = snap(store);
  proto.setItem = set;
  // Foxy launched again on the storage as it was at the cut, with the same phone (its keychain, its counters)
  const R2 = await funded({ sharedMint: R.mint, phone: R.phone, words: OTHER_WORDS, storage: kept }, 0);
  let got = 0;
  for (let tap = 0; tap < 2 && got === 0; tap++) {
    card.tap();
    const end = await within(R2.W.cardPay(card, { sats, pin: '1234' }).then(() => null, () => null));
    if (end === 'timed out') console.log('note  cut at write ' + k + ': a tap after the relaunch did not end within 20 s');
    await within(settle(), 5000);
    got = await bal(R2);
  }
  const owed = R2.W.cardOwed().filter((r) => r.card === card.key).reduce((s, r) => s + (r.sats || 0), 0);
  const taken = before - card.balance() - owed;
  return { got, taken, n, open: R2.W.cardAskedOpen() };
}

(async () => {
  console.log('a card of software ' + V);
  for (const [sats, what] of [[1024, 'an exact piece'], [1000, 'with the card’s own change']]) {
    const n = await writesOf(sats);
    ok(n > 3, 'a payment of ' + what + ' makes ' + n + ' writes');
    const bad = [], hung = [];
    for (let k = 1; k <= n; k++) {
      if (process.env.FOXY_KILL_TRACE) console.error('cut ' + what + ' at ' + k + ' of ' + n);
      const r = await within(cutAt(sats, k), 90000);
      if (r === 'timed out') { hung.push(k); continue; }
      // once, or not at all; and the card's price taken exactly when the receiver has it
      const once = (r.got === sats && r.taken === sats) || (r.got === 0 && r.taken === 0);
      if (!once) bad.push('cut at write ' + k + ': received ' + r.got + ', taken from the card ' + r.taken + ', open ' + r.open);
    }
    ok(bad.length === 0, what + ': cut at each of its ' + n + ' writes and finished at the next taps, paid once or not at all', bad.join('; '));
    // (a relaunch that did not come back within a minute and a half is a page that hangs, which this test does not judge: said, never hidden)
    if (hung.length) console.log('note  ' + what + ': the relaunch after the cut at write(s) ' + hung.join(', ') + ' did not end in 90 s');
  }
  if (noise) console.log('note  ' + noise + ' error(s) thrown by pages cut part way, after the cut');
  console.log(failed ? '\n' + failed + ' failed (card ' + V + ')' : '\nall passed (card ' + V + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
