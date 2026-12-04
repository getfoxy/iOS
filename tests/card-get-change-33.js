'use strict';
/* card-get-change-33.js — GET CHANGE at a till fills a card 3.3 up to 45 pieces of small change (the keeper, 2026-12-03).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/card-get-change-33.js
 *
 * A card 3.3 holds one big piece (4,096 sats) and some small ones. At a stranger's till, under the PIN:
 *   1. the first tap signs over only the big piece; the small ones stay on the card;
 *   2. with no card held the till makes the pieces: up to 45, none above a whole set's top, within the card's places;
 *   3. the second tap puts them on by the fast PIN load: LOAD_PROOF three pieces a command, plain, held no longer than 8 s in the
 *      stand-in, to the card on the screen alone;
 *   4. where the mint takes few outputs a request, the pieces are made in two swaps, and what the second tap does not hold goes on at
 *      a third;
 *   5. a card of 3.2 is unchanged: all of its pieces come off, as RENEW. */
const { funded, newCard, settle, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : '  (' + detail + ')'));
  if (!good) failed += 1;
};
const loads = (card) => card.sent.filter((a) => a.slice(0, 4) === 'b030');
const online = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });

async function binaryLoad(ctx, card, sats) {
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  const u = seen.record.unit === 'usd' ? 'usd' : 'sat';
  const units = Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) });
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, { pin: '1234' });
}
const amounts = (card) => card.state.slots.filter((x) => x && x.status === 1).map((x) => parseInt(x.data.substr(16, 8), 16)).sort((a, b) => a - b);

async function run(version, slowOwn) {
  const H = await funded({}, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  // (a slow tap: the read and PIN taken to cost `slowOwn` ms, so the load tap holds fewer pieces in its 8 s)
  R.W._tapCosts = slowOwn ? { loadOwn: slowOwn } : undefined;
  const card = newCard(H, undefined, { version });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 6000);
  await settle();
  online(R);
  const before = amounts(card);
  // 1. the first tap: only the big piece is signed over
  card.tap(); card.sent.length = 0;
  let t0 = Date.now();
  const r = await R.W.cardChangeFill(card, { pin: '1234', only: card.key }).then((x) => x, (e) => ({ failed: (e && (e.card || e.message)) || String(e) }));
  const held1 = Date.now() - t0;
  await settle();
  return { H, R, card, before, r, held1 };
}

(async () => {
  // a card 3.3, the fake mint's own output cap
  {
    const { R, card, before, r, held1 } = await run('3.3');
    const after1 = amounts(card);
    ok(!r.failed && r.amount === 4096 && after1.indexOf(4096) < 0 && after1.length === before.length - 1,
      '1  the first tap signs over only the big piece (4,096); the small ones stay on the card', JSON.stringify({ failed: r.failed, amount: r.amount, before, after1 }));
    const made = (r.owed || []).reduce((n, x) => n + (x.pieces || 0), 0);
    ok(!r.failed && r.pieces > 8 && r.pieces <= 45 && r.tap2.length >= 1 && r.tap3.length === 0,
      '2  the till makes up to 45 pieces of small change for it, all for the second tap', JSON.stringify({ pieces: r.pieces, rows: r.rows, tap2: r.tap2, tap3: r.tap3, cap: r.cap, made }));
    card.tap(); card.sent.length = 0;
    const t0 = Date.now();
    const w = await R.W.cardChangeLoad(card, { pin: '1234', only: card.key, rows: r.tap2 }).then((x) => x, (e) => ({ failed: (e && (e.card || e.message)) || String(e) }));
    const held2 = Date.now() - t0;
    const after2 = amounts(card);
    const L = loads(card);
    const plain3 = L.filter((a) => a.slice(4, 6) === '00' && parseInt(a.slice(8, 10), 16) >= 3 * 81).length;
    const proved = L.filter((a) => a.slice(4, 6) === '01').length;
    ok(!w.failed && after2.reduce((a, b) => a + b, 0) === before.reduce((a, b) => a + b, 0) && after2.length === before.length - 1 + r.pieces && Math.max(...after2.filter((x) => before.indexOf(x) < 0 || true)) <= 2048,
      '3  the second tap puts them all on: the balance whole, no piece above a set’s top', JSON.stringify({ failed: w.failed, after: after2.length, sum: after2.reduce((a, b) => a + b, 0) }));
    ok(proved === 0 && plain3 >= Math.floor(r.pieces / 3) && L.length <= Math.ceil(r.pieces / 3) + 1,
      '3b by the fast PIN load: LOAD_PROOF three pieces a command, plain', JSON.stringify({ commands: L.length, plain3, proved, pieces: r.pieces }));
    ok(held2 < 8000, '3c held no longer than 8 s in the stand-in', String(held2));
    // a load tap to another card is refused before anything is written
    const other = newCard(R, undefined, { version: '3.3' });
    other.tap();
    const wrong = await R.W.cardChangeLoad(other, { pin: '1234', only: card.key, rows: r.tap2 }).then(() => null, (e) => e && e.card);
    ok(wrong === 'wrong-card', '3d the PIN stays bound to the card that asked: another card is refused', String(wrong));
    console.log('      held in the stand-in: first tap ' + held1 + ' ms, load tap ' + held2 + ' ms (' + r.pieces + ' pieces, ' + L.length + ' LOAD_PROOF commands)');
  }
  // a load tap that holds fewer than all of them (its read and PIN taken to cost 6 s of the 8): two swaps, the rest at a third tap
  {
    const kit = require('./flashcard-kit');
    const { R, card, r } = await run('3.3', 6000);
    const many = r.rows && r.rows.length;
    ok(!r.failed && r.cap < 22 && r.cap < r.pieces && many === Math.ceil(r.pieces / r.cap) && r.tap2.length === 1 && r.tap3.length === many - 1,
      '4  where the load tap holds fewer than all the pieces, they are made in swaps of what it holds, the first for the second tap', JSON.stringify({ failed: r.failed, rows: r.rows && r.rows.length, cap: r.cap, pieces: r.pieces }));
    card.tap();
    await R.W.cardChangeLoad(card, { pin: '1234', only: card.key, rows: r.tap2 });
    const left2 = R.W.cardOwed().filter((x) => x.card === card.key).length;
    if (r.tap3.length) {
      card.tap();
      await R.W.cardChangeLoad(card, { pin: '1234', only: card.key, rows: r.tap3 });
    }
    const left3 = R.W.cardOwed().filter((x) => x.card === card.key).length;
    ok(left2 === r.tap3.length && left3 === 0, '4b the second tap writes its rows, the third the rest', JSON.stringify({ tap2: r.tap2.length, tap3: r.tap3.length, left2, left3 }));
    R.W._tapCosts = undefined;
    void kit;
  }
  // a card of 3.2: as RENEW, all of it comes off
  {
    const { card, before, r } = await run('3.2');
    ok(!r.failed && r.amount === before.reduce((a, b) => a + b, 0), '5  a card of 3.2 has all of its pieces taken off, as RENEW', JSON.stringify({ failed: r.failed, amount: r.amount }));
    void card;
  }
  console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
