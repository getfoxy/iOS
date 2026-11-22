'use strict';
/* flashcard-seen-after.js — what MY CARDS and a card's screen as last seen say a card holds, after this phone's own taps, with no new read.
 *
 *     node tests/flashcard-seen-after.js
 *
 * The keeper's report of 2026-11-21: a card set up on his phone and given $21 showed $0.00 on MY CARDS until it was scanned again. Every
 * write reads a card of 128 places the short way (`card.bare`: every place and what it holds, no nonce), and the last-seen record
 * (`cardSeenNote`) took no short read; a payment from the phone's own card, and its change, wrote nothing to it at all. Now each tap where
 * this phone wrote or took money keeps the card as it is after it, from that tap's own read and what the card took or signed for:
 *
 *   1  set-up and its first deposit on the card's screen (DEPOSIT, the PIN, the tap), then home: MY CARDS' tile and the card's screen
 *      as last seen say $21.00, and this phone's history has the deposit; the same for a bitcoin card;
 *   2  a top-up, and SEND > FOXY CARD's load from this phone to a card it owns (the wallet's two-tap `cardAdd`): the figure is what is on
 *      the card;
 *   3  a payment from the card as its holder, then its change written back: the figure drops by what was paid, and is exact after
 *      the change; this phone's history has the payment;
 *   4  WITHDRAW of all of it: $0.00, the history has it, and the card's log is read in that tap (as before b30);
 *   5  a card that may have paid elsewhere since (another phone's till): MY CARDS says the figure as of its last read here, never more.
 */
const { funded, newCard, history, OTHER_WORDS } = require('./flashcard-kit');
const { appOn, until, pad, settle, keyIn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
async function fundUsd(c, cents) { return c.W.claim((await c.W.invoice(cents, '', { unit: 'usd' })).hash); }

function app(ctx) {
  const a = appOn(ctx);
  a.satUsd = () => 0.00064;
  a.usd = (v) => v.toFixed(2);
  a.cardFlowBusy = () => false;
  a.cardTapOver = () => '';
  return a;
}
const tile = (a, key) => {
  const name = String(a.fcName(key));
  return a.myCardsVals().rows.filter((r) => r.name === name)[0] || null;
};
// the card's screen as last seen, opened from MY CARDS with no card held (its sheet finds nothing)
const asSeen = (ctx, a, key) => {
  const row = ctx.W.cardsMine().filter((r) => r.key === key)[0];
  return row && row.seen ? a.myCardFc(row) : null;
};
const seen = (ctx, key) => ctx.W.cardSeen(key) || {};

(async () => {
  /* ---- 1: set-up and its first deposit, on the screens ------------------------------------------------------------------------- */
  for (const [label, units, unit, typed, shown] of [['dollars', ['sat', 'usd'], 'usd', '21', '$21.00'], ['bitcoin', undefined, 'sat', 2100, '2,100']]) {
    const H = await funded(units ? { units, feePpk: 0 } : { feePpk: 0 }, 20000);
    if (unit === 'usd') await fundUsd(H, 5000);
    const a = app(H);
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUp(c, Object.assign({ pin: '1234', recoverable: true }, unit === 'usd' ? { unit } : {}));
    H.W.cardSetName(c.key, 'LUNCH');
    H.nfc = c;
    c.tap();
    a.goFlashcard();
    await until('the card read', () => a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
    ok(seen(H, c.key).at > 0 && !(seen(H, c.key)[unit] > 0), '1  ' + label + ': the set-up read is kept with nothing on the card', JSON.stringify(seen(H, c.key)));
    const logFrom = history(H).length;
    await a.refreshBalance();
    a.state.balUsdCents = H.W.balanceOf ? H.W.balanceOf('usd') : 0;
    a.centsTyped = () => Math.round((parseFloat(a.state.amount) || 0) * 100);
    if (unit === 'usd') { a._fcFlowUnit = 'usd'; a.fcAmount('cardAdd'); a.state.amount = typed; a.state.unit = 'USD'; a.fcAmountNext(); } else { a.fcAdd(); keyIn(a, typed); }
    await until('the PIN pad', () => !!pad(a));
    pad(a).type('1234');
    c.tap();
    const want = unit === 'usd' ? 2100 : 2100;
    await until('the deposit on the card', () => c.balance() === want && !(a._fcTaps > 0));
    await settle();
    // nothing read since: home, then MY CARDS, the card out of reach
    H.nfc = null;
    a.fcGoHome();
    const rec = seen(H, c.key);
    ok(rec[unit] === want && rec.src === 'phone', '1  ' + label + ': the record after the deposit says ' + shown + ', with no new read', JSON.stringify(rec));
    const t = tile(a, c.key);
    ok(!!t && t.balMain === (unit === 'usd' ? '$21.00' : '2,100'), '1  ' + label + ': MY CARDS’ tile says ' + shown, t && t.balMain);
    ok(!!t && /^As of .*, at this phone$/.test(t.host), '1  ' + label + ': with when it was last known, at this phone', t && t.host);
    const fc = asSeen(H, a, c.key);
    ok(!!fc && fc.balance === want && !!fc.asOf, '1  ' + label + ': the card’s screen as last seen says the same', JSON.stringify(fc && { b: fc.balance, asOf: fc.asOf }));
    void logFrom;
    const load = history(H).filter((e) => e.card === c.key && e.dir === 'out' && (Number(unit === 'usd' ? e.amount : e.sats) || 0) >= want)[0];
    ok(!!load && (H.W.tagsFor(load.hash) || {}).to === 'card', '1  ' + label + ': this phone’s history has the deposit, as the card’s', JSON.stringify(history(H).map((e) => ({ d: e.dir, a: e.amount, s: e.sats, u: e.unit, c: !!e.card }))));
  }

  /* ---- 2 to 4: a bitcoin card through the wallet's own flows ------------------------------------------------------------------- */
  {
    const H = await funded({ feePpk: 0 }, 60000);
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
    c.tap();
    await H.W.cardAdd(c, { sats: 3000, pin: '1234' });
    ok(seen(H, c.key).sat === 3000, '2  SEND > FOXY CARD’s load (two taps, `cardAdd`) to a card this phone owns: 3,000 kept', JSON.stringify(seen(H, c.key)));
    // a top-up: the pieces made, then the write
    await H.W.cardPrepare(await (async () => { c.tap(); return H.W.cardLook(c, { short: true }); })(), 1500);
    c.tap();
    await H.W.cardWrite(c, { pin: '1234' });
    ok(c.balance() === 4500 && seen(H, c.key).sat === 4500, '2  a top-up: 4,500 kept, what is on the card', JSON.stringify({ card: c.balance(), seen: seen(H, c.key).sat }));

    // 3: a payment as the holder, out of this phone (card mode's SEND, `holdFor`), and its change written back
    const logFrom = history(H).length;
    c.tap();
    const paid = await H.W.cardPay(c, { sats: 700, pin: '1234', holdFor: true, only: c.key }).then((r) => r, (e) => ({ err: e && (e.card || e.message) }));
    const after = seen(H, c.key).sat;
    const owed = H.W.cardOwed().filter((r) => r.card === c.key).reduce((n, r) => n + (Number(r.amount) || 0), 0);
    ok(!paid.err && after === c.balance() && after < 4500, '3  a payment as the holder: the figure drops to what is on the card, with no new read', JSON.stringify({ err: paid.err, seen: after, card: c.balance(), owed }));
    if (owed > 0 || (paid.change && !paid.change.written)) {
      c.tap();
      await H.W.cardWrite(c, { change: true }).then(null, () => { c.tap(); return H.W.cardWrite(c, { pin: '1234' }); });
    }
    await settle();
    ok(seen(H, c.key).sat === c.balance() && c.balance() >= 4500 - 700 - 10, '3  and its change written back: exact again', JSON.stringify({ seen: seen(H, c.key).sat, card: c.balance() }));
    void logFrom;
    // (the card's 700 come into this phone, held for the payment out of it, which the send's own entry says: tests/flashcard-send.js)
    const payRow = history(H).filter((e) => e.card === c.key && e.dir === 'in' && Number(e.sats) === 700)[0];
    ok(!!payRow, '3  this phone’s history has the payment from the card, as the card’s', JSON.stringify(history(H).map((e) => ({ d: e.dir, s: e.sats, c: !!e.card, m: e.memo }))));

    // 4: WITHDRAW all of it
    const logAt = history(H).length;
    c.tap();
    c.sent.length = 0;
    const got = await H.W.cardWithdraw(c, { pin: '1234' }).then((r) => r, (e) => ({ err: e && (e.card || e.message) }));
    await settle();
    ok(!got.err && c.balance() === 0 && seen(H, c.key).sat === 0, '4  WITHDRAW of all: 0 kept', JSON.stringify({ err: got.err, card: c.balance(), seen: seen(H, c.key) }));
    ok(c.sent.some((x) => x.slice(2, 4) === '18'), '4  the card’s log read in that tap (GET_LOG)');
    void logAt;
    const wdRow = history(H).filter((e) => e.card === c.key && e.dir === 'in' && Number(e.sats) >= Number(got.amount || 1))[0];
    ok(!!wdRow, '4  this phone’s history has the withdrawal, as the card’s', JSON.stringify(history(H).map((e) => ({ d: e.dir, s: e.sats, c: !!e.card, m: e.memo }))));
  }

  /* ---- 5: paid elsewhere since ---------------------------------------------------------------------------------------------------- */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const T = await funded({ sharedMint: H.mint, words: OTHER_WORDS, feePpk: 0 }, 0);
    const a = app(H);
    const c = newCard(H);
    c.tap();
    await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
    c.tap();
    await H.W.cardAdd(c, { sats: 2000, pin: '1234' });
    const was = seen(H, c.key);
    c.tap();
    await T.W.cardPay(c, { sats: 500, pin: '1234' });
    await settle();
    const t = tile(a, c.key);
    ok(seen(H, c.key).sat === 2000 && seen(H, c.key).at === was.at && !!t && /^As of /.test(t.host) && t.balMain === '2,000',
       '5  paid at another phone since: this phone says 2,000 as of its last read here, not a figure it cannot know', JSON.stringify({ seen: seen(H, c.key), card: c.balance(), host: t && t.host }));
  }

  console.log(failed || until.failed ? '\n' + (failed + (until.failed || 0)) + ' flashcard-seen-after check(s) failed' : '\nflashcard-seen-after: all passed');
  process.exit(failed || until.failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
