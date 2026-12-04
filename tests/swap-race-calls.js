'use strict';
/* swap-race-calls.js: which of a phone's requests to its mint are raced on the spare and the twin, and which never are (Build 31).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/swap-race-calls.js
 *
 * The race is under the library (03-seed-counters-logs.js `racedAsk`, in `onLabel`'s request): a swap, a spent check (NUT-07) or a
 * restore (NUT-09) at the connected mint, on a view a person waits on (`viewNow`, `raceView`) or with a card held, where the twin is ready.
 * Each copy is the very same body; the first answer is the one the library, the swap's record and the books see.
 *   A  a token pasted (receive, `now`): its claim swap on two circuits, the same body, taken once
 *   B  a send's swap (the pieces a token is made of): on two circuits, the same body, sent once
 *   C  a card loaded from the owner's phone (Send to card / top-up): its swap raced, the card holds what was loaded
 *   D  PICKUP MONEY: a card's waiting change asked of the mint (NUT-09 restore) on two circuits, held for the card once
 *   E  a till's spent check with a card held: on two circuits; the same check with no card held and nobody waiting (background): one
 *   F  a Lightning payment: its melt sent once, never raced, with the twin ready; and an invoice's quote polls and claim never raced
 * Each with the books off by 0.
 */
const { funded, newCard, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');
const { booksWrong } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms) => { const end = Date.now() + (ms || 3000); while (Date.now() < end) { if (await cond()) return true; await wait(10); } return false; };
const booksGood = (name, ...pages) => {
  const wrong = [];
  pages.forEach((c) => booksWrong(c).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books are off by 0', wrong.join(' | '));
};
const quiet = console.log;
const hush = () => { if (!process.env.FOXY_RACE_TRACE) console.log = (...a) => { const s = a.join(' '); if (/^(ok|FAIL|note) /.test(s)) quiet(...a); }; };
const loud = () => { console.log = quiet; };

/* Every request a page sends, with its circuit and body (`fate`, which answers nothing itself). */
function watch(c) {
  const log = [];
  c.fate = (m) => { log.push({ path: new URL(m.url).pathname, method: m.method || 'GET', circuit: m.circuit || '', body: m.body || '' }); return null; };
  return log;
}
// a page that keeps the road open, at a screen where a tap or a payment may come: the spare and the twin ready
async function ready(c) {
  c.W._spareAfterMs = 0;
  await c.W.warm(undefined, { hold: true });
  await until(() => !!c.W._spare() && !!c.W._twin());
  return { spare: c.W._spare(), twin: c.W._twin() };
}
// the requests to `path` since `from`, grouped by body: each group's circuits
function copies(log, from, path) {
  const by = new Map();
  log.slice(from).filter((r) => r.path === path && r.method === 'POST').forEach((r) => { if (!by.has(r.body)) by.set(r.body, []); by.get(r.body).push(r.circuit); });
  return [...by.values()];
}
const racedOn = (groups, road) => groups.length >= 1 && groups.every((g) => g.length === 2 && new Set(g).size === 2) && groups.some((g) => g.indexOf(road.twin) >= 0);

(async () => {
  /* ---- A: a pasted token's claim ---------------------------------------------------------------------------------------------- */
  {
    hush();
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
    const sent = await H.W.sendToken(500);
    const road = await ready(R);
    const log = watch(R);
    const got = await R.W.receiveToken(sent.token, { now: true }).then((r) => r, (e) => ({ err: e.message }));
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/swap');
    ok(racedOn(g, road), 'A a pasted token’s claim: its swap on two circuits, the very same body', JSON.stringify(g.map((x) => x.length)));
    ok(!got.err && (await R.W.balanceSats()) === 500, 'A taken once: the phone holds 500', JSON.stringify({ err: got.err, bal: await R.W.balanceSats() }));
    booksGood('A', R, H);
  }

  /* ---- B: a send's swap -------------------------------------------------------------------------------------------------------- */
  {
    hush();
    const H = await funded({ spare: true }, 9000);
    const before = await H.W.balanceSats();
    const road = await ready(H);
    const log = watch(H);
    const sent = await H.W.sendToken(333).then((r) => r, (e) => ({ err: e.message }));
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/swap');
    ok(racedOn(g, road), 'B a send’s swap: on two circuits, the very same body', JSON.stringify(g.map((x) => x.length)));
    ok(!sent.err && (await H.W.balanceSats()) === before - 333, 'B sent once: 333 less, no more', JSON.stringify({ err: sent.err, before, after: await H.W.balanceSats() }));
    booksGood('B', H);
  }

  /* ---- C: a card loaded from the owner's phone --------------------------------------------------------------------------------- */
  {
    hush();
    const H = await funded({ spare: true }, 20000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    const road = await ready(H);
    const log = watch(H);
    const before = await H.W.balanceSats();
    await binaryLoad(H, card, 777, { pin: '1234' });
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/swap');
    ok(racedOn(g, road), 'C Send to card: the load’s swap on two circuits, the very same body', JSON.stringify(g.map((x) => x.length)));
    ok(card.balance() === 777 && (await H.W.balanceSats()) === before - 777, 'C the card holds 777, the phone 777 less, once', JSON.stringify({ card: card.balance(), before, after: await H.W.balanceSats() }));
    booksGood('C', H);
  }

  /* ---- D: PICKUP MONEY --------------------------------------------------------------------------------------------------------- */
  {
    hush();
    const { makeCard } = require('./flashcard-card');
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const T = await funded({ sharedMint: H.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above', spare: true }, 0);
    const card = makeCard({ window: H.window, version: '3.1' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await binaryLoad(H, card, 2000, { pin: '1234' });
    card.tap();
    await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then(() => null, () => null);
    R.storage.setItem('foxy.flashcard.owed', '[]');
    card.tap();
    const first = await T.W.cardPay(card, { sats: 990, pin: '1234' }).then(() => null, (e) => e);
    const road = await ready(T);
    const log = watch(T);
    const got = await T.W.cardPickupFetch(first.waiting);
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/restore');
    ok(racedOn(g, road), 'D PICKUP MONEY: the waiting change asked for on two circuits, the very same body', JSON.stringify(g.map((x) => x.length)));
    ok(got.amount === 24 && T.W.cardInHand(first.waiting.card.key) === 24, 'D held for the card once: 24', JSON.stringify(got));
  }

  /* ---- E: a spent check with a card held, and the same in the background ----------------------------------------------------- */
  {
    hush();
    const R = await funded({ spare: true }, 3000);
    const road = await ready(R);
    const log = watch(R);
    const release = R.W._cardHeldTest();
    await R.W.reconcile().then(() => null, () => null);
    release();
    const held = copies(log, 0, '/v1/checkstate');
    await until(() => !!R.W._twin());
    const n = log.length;
    await R.W.reconcile().then(() => null, () => null);
    const bg = copies(log, n, '/v1/checkstate');
    loud();
    ok(racedOn(held, road), 'E a spent check with a card held: on two circuits, the very same body', JSON.stringify(held.map((x) => x.length)));
    ok(bg.length >= 1 && bg.every((x) => x.length === 1), 'E the same check with no card held and nobody waiting (background): one circuit, never raced', JSON.stringify(bg.map((x) => x.length)));
    ok((await R.W.balanceSats()) === 3000, 'E nothing moved');
  }

  /* ---- F: Lightning: melts and quote polls never raced ------------------------------------------------------------------------- */
  {
    hush();
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 4000);
    const inv = await H.W.invoice(700, '');
    const road = await ready(R);
    const log = watch(R);
    const before = await R.W.balanceSats();
    const paid = await R.W.pay(inv.bolt11).then((r) => r, (e) => ({ err: e.message }));
    await wait(200); await settle();
    const melts = log.filter((r) => r.method === 'POST' && /\/v1\/melt\/bolt11$/.test(r.path));
    const n = log.length;
    await ready(R);
    const mine = await R.W.invoice(300, '');
    await R.W.claim(mine.hash).then(() => null, () => null);
    const twinAsked = log.slice(n).filter((r) => r.circuit === R.W._twin() && /\/v1\/mint/.test(r.path));
    loud();
    ok(!paid.err && melts.length === 1 && melts[0].circuit !== road.twin, 'F a Lightning payment: its melt sent once, on one circuit, never on the twin', JSON.stringify({ err: paid.err, melts: melts.length }));
    ok((await R.W.balanceSats()) < before, 'F and paid', JSON.stringify({ before, after: await R.W.balanceSats() }));
    ok(twinAsked.length === 0 && log.slice(n).filter((r) => /\/v1\/mint\//.test(r.path)).length >= 1, 'F an invoice’s quote polls and claim: never on the twin', String(twinAsked.length));
    booksGood('F', R, H);
  }

  console.log(failed ? failed + ' failed' : 'all pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { loud(); console.error(e); process.exit(1); });
