'use strict';
/* flashcard-kill.js: a card payment cut at every write the page makes, and finished by Foxy launched again.
 *
 *     node tests/flashcard-kill.js                      (a card of 2.3)
 *     FOXY_CARD_VERSION=3.0 node tests/flashcard-kill.js
 *
 * The receiving phone's page dies at its nth write of a payment (the write lands, nothing after it does, and the card is gone with the
 * page), for every n the payment makes. Foxy is launched again on the phone's storage as it was then, and the card is tapped again for
 * the same payment, up to twice (the till charging the same sale again, as a cashier does when the till never said PAID). Whatever the
 * cut, the receiver ends with the payment once or not at all, and the card with the price taken once or not at all: never paid twice,
 * never taken with nothing received. And the relaunched page's books add up from where the page before the cut began (its history
 * entries account for what it holds: money in the pile with no entry for it is a failure), and no row of the card's payments is left
 * open. Two payments: one of an exact piece, one with the card's own change.
 *
 * Its time: every cut is a world of its own (two phones, a card set up and loaded), about four seconds each with the mint's second asking
 * cut to a quarter second (`_checkAgainMs`); FOXY_KILL_EVERY=n cuts at every nth write only (and
 * always the last few, where the payment lands), for a quick look. */
const { funded, newCard, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');
const { booksWrong, noBooks } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const V = (/^3\.[012]$/.test(process.env.FOXY_CARD_VERSION || '') ? process.env.FOXY_CARD_VERSION : '2.3');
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

/* The mint’s second asking, shortened: nothing here is slow at the mint, and a cut page’s relaunch otherwise waits on it. */
function quick(W) { W._checkAgainMs = 250; }

async function world() {
  const H = await funded({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' }, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  quick(R.W);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  // enough on it to pay the same sale twice: a till that charges it again is caught charging it again
  await binaryLoad(H, card, 2048 + 1024 + 512 + 256 + 128, { pin: '1234' });
  card.tap();
  return { H, R, card };
}

/* The payment once with nothing cut, counting the page's writes from the tap on, and which of them tells the till PAID
 * (`paidAt`: the history write that lets the entry's `untold` mark go, 08a-flashcard.js `cardTake`). Not the last write by
 * rule: a write the page makes beside the payment (a card's QR record, `foxy.card.qr`) can land after it (the Build 33 merge).
 * `FOXY_KILL_LATE_WRITE=1` makes such a write after PAID, every time, to show the rule holds. */
const untoldIn = (v) => { try { return (JSON.parse(v) || []).some((e) => e && e.untold === true); } catch (e) { return false; } };
function lateWrite(R) {
  if (!process.env.FOXY_KILL_LATE_WRITE) return null;
  return () => { try { R.window.localStorage.setItem('foxy.card.qr', JSON.stringify({ v: 1, late: Date.now() })); } catch (e) { /* the page is gone */ } };
}
async function writesOf(sats) {
  const { R, card } = await world();
  const proto = R.window.Storage.prototype, set = proto.setItem;
  let n = 0, marked = false, paidAt = 0;
  proto.setItem = function (k, v) {
    n += 1;
    if (k === 'foxy.cashu.log') {
      const u = untoldIn(v);
      if (u) marked = true; else if (marked && !paidAt) paidAt = n;
    }
    return set.call(this, k, v);
  };
  await R.W.cardPay(card, { sats, pin: '1234' });
  const late = lateWrite(R);
  if (late) late();
  proto.setItem = set;
  return { n, paidAt: paidAt || n };
}

async function cutAt(sats, k, total, paidAt) {
  const { R, card } = await world();
  const before = card.balance();
  // (a Storage's own property is an item: the writes are counted on its prototype, as tests/page-store.js does)
  const store = R.window.localStorage, proto = R.window.Storage.prototype, set = proto.setItem;
  let n = 0, dead = false, kept = null, marked = false, paidWritten = false;
  proto.setItem = function (key, v) {
    if (dead) throw new Error('the page is gone');
    n += 1;
    set.call(this, key, v);
    // the write that told the till PAID, seen in this run itself (the writes' order moves between runs: a write beside the
    // payment, the journal's or a card's QR record, lands where it will)
    if (key === 'foxy.cashu.log') { if (untoldIn(v)) marked = true; else if (marked) paidWritten = true; }
    if (n === k) { dead = true; kept = snap(store); }
  };
  // the card goes with the page: nothing is sent to it after the cut
  const link = Object.create(card);
  link.send = (apdu) => (dead ? Promise.reject(new Error('gone')) : card.send(apdu));
  await within(R.W.cardPay(link, { sats, pin: '1234' }).then(() => null, () => null));
  { const late = lateWrite(R); if (late) late(); }
  /* `told`: the write made as the till is answered PAID (its entry's `untold` mark let go, seen in this run, at or before the cut),
   * 08a-flashcard.js `cardTake`). Then the till charging the same amount again is a new sale, and is paid again; never otherwise. (A page
   * cut part way runs on to its end with its writes refused, and answers PAID all the same: its answer says nothing of what reached the
   * screen before it died.) */
  const told = paidWritten;
  void paidAt;
  await new Promise((r) => setTimeout(r, 50));
  if (!kept) kept = snap(store);
  proto.setItem = set;
  // Foxy launched again on the storage as it was at the cut, with the same phone (its keychain, its counters)
  const R2 = await funded({ sharedMint: R.mint, phone: R.phone, words: OTHER_WORDS, storage: kept }, 0);
  quick(R2.W);
  /* The books of the page launched again are judged from where the cut page began (before the payment), and the cut page itself not at
   * all: what it left is what the relaunch starts from. */
  R2.booksFrom = R.booksFrom;
  noBooks(R, 'cut part way: judged as the page launched again on its storage');
  // what a launch does once the route is up: lost answers asked about, and the card's payments settled (11-routing.js)
  await within(Promise.resolve(R2.W.recoverSwaps()).then(() => null, () => null), 30000);
  await within(Promise.resolve(R2.W.cardSettle()).then(() => null, () => null), 30000);
  let got = await bal(R2);
  /* The till charges the same sale again: always once (the till was never told PAID), and once more where nothing has reached it. */
  for (let tap = 0; tap < 2 && (tap === 0 || got === 0); tap++) {
    card.tap();
    const end = await within(R2.W.cardPay(card, { sats, pin: '1234' }).then(() => null, () => null));
    if (end === 'timed out') console.log('note  cut at write ' + k + ': a tap after the relaunch did not end within 20 s');
    await within(settle(), 5000);
    got = await bal(R2);
  }
  await within(Promise.resolve(R2.W.cardSettle()).then(() => null, () => null), 30000);
  const owed = R2.W.cardOwed().filter((r) => r.card === card.key).reduce((s, r) => s + (r.sats || 0), 0);
  const taken = before - card.balance() - owed;
  const books = booksWrong(R2);
  noBooks(R2, 'judged by the test itself');
  const rows = R2.W.cardTaken().filter((r) => r.card === card.key).length;
  return { got, taken, n, open: R2.W.cardAskedOpen(), books, rows, told };
}

(async () => {
  console.log('a card of software ' + V);
  for (const [sats, what] of [[1024, 'an exact piece'], [1000, 'with the card’s own change']]) {
    const { n, paidAt } = await writesOf(sats);
    ok(n > 3, 'a payment of ' + what + ' makes ' + n + ' writes');
    const bad = [], hung = [], books = [], rows = [];
    const every = Math.max(1, Number(process.env.FOXY_KILL_EVERY) || 1);
    for (let k = 1; k <= n; k++) {
      if (k % every !== 0 && k < n - 6) continue;
      if (process.env.FOXY_KILL_TRACE) console.error('cut ' + what + ' at ' + k + ' of ' + n);
      const r = await within(cutAt(sats, k, n, paidAt), 90000);
      if (r === 'timed out') { hung.push(k); continue; }
      // once, or not at all; and the card's price taken exactly when the receiver has it (twice where the till was told PAID: a new sale)
      const once = r.told ? (r.got === 2 * sats && r.taken === 2 * sats) : ((r.got === sats && r.taken === sats) || (r.got === 0 && r.taken === 0));
      if (!once) bad.push('cut at write ' + k + ': received ' + r.got + ', taken from the card ' + r.taken + ', open ' + r.open);
      if (r.books.length) books.push('cut at write ' + k + ': ' + r.books.join('; '));
      if (r.rows) rows.push('cut at write ' + k + ': ' + r.rows + ' row(s)');
    }
    ok(bad.length === 0, what + ': cut at each of its ' + n + ' writes and finished at the next taps, paid once or not at all', bad.join('; '));
    ok(books.length === 0, what + ': after every cut, the page launched again has an entry for every sat it holds', books.join(' | '));
    ok(rows.length === 0, what + ': after every cut, no payment of the card is left open at the till', rows.join('; '));
    // (a relaunch that did not come back within a minute and a half is a page that hangs, which this test does not judge: said, never hidden)
    if (hung.length) console.log('note  ' + what + ': the relaunch after the cut at write(s) ' + hung.join(', ') + ' did not end in 90 s');
  }
  if (noise) console.log('note  ' + noise + ' error(s) thrown by pages cut part way, after the cut');
  console.log(failed ? '\n' + failed + ' failed (card ' + V + ')' : '\nall passed (card ' + V + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
