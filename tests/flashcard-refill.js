'use strict';
/* flashcard-refill.js — a card's small pieces kept stocked at top-ups, and a payment that makes change only when it must.
 *
 *     node tests/flashcard-refill.js
 *
 * A payment is exact wherever any set of the card's pieces makes its price, and it needs a few of each small size on the card to
 * be. So:
 *
 *   1  a payment takes an exact set wherever one exists, however many pieces it is (more than a signature of thirty-two, up to the
 *      most one takes), and does not make change while one does;
 *   2  where none does, the set taken is the one whose change is the fewest pieces (a change of one piece, a power of two, is
 *      taken over a smaller change of three), and the change is never cut to stock the drawer: it is the powers of two it is made of;
 *   3  every top-up first brings each small size the card holds fewer than five of up to five, smallest first, then cuts the rest as
 *      it always was; a card already stocked gets nothing extra; a first load is the one binary set it was; a dollar card's small
 *      sizes are 1 to 64 cents; the pieces never pass the tap's, the money is kept whole, and a refill never rounds up;
 *   4  through real taps: a top-up of a card that holds one of each size stocks its small sizes first;
 *   5  a short simulation of a fresh card's first payments, in bitcoin and in dollars, over common prices, said as a table.
 */
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sum = (l) => l.reduce((a, b) => a + b, 0);
const bits = (n) => n.toString(2).split('').filter((c) => c === '1').length;
const countOf = (list, a) => list.filter((x) => x === a).length;
function rng(seed) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}

(async () => {
  const H = await funded({}, 20000);
  const W = H.W;
  const stub = { getFeesForProofs: () => 0 };
  const asPool = (list) => list.map((n, i) => ({ amount: n, secret: 'p' + i + '-' + n, id: 'k' }));
  const wide = { info: { shaped: true, ownChange: true, wide: true, many: true, empty: 100, spent: 0, slots: 128 } };
  const pick = (list, want) => W.cardPickAll(stub, asPool(list), want, null, wide, null, false, true);

  /* ---- 1: exact wherever one of twenty pieces or fewer exists ------------------------------------------------------------- */
  {
    const most = typeof W.cardExactMost === 'function' ? W.cardExactMost() : null;
    ok(most === 20, 'an exact set of up to twenty pieces is taken over any set with change', String(most));
    // forty small pieces come to 248 exactly, and one large piece covers it with change: forty is past twenty, so the large piece
    const smalls = [];
    [1, 2, 4, 8, 16].forEach((a) => { for (let i = 0; i < 8; i++) smalls.push(a); });
    const got = pick([1024].concat(smalls), 248);
    ok(got && got.length === 1 && got[0].amount === 1024,
       'a price only forty small pieces make exactly is paid with one large piece and change: past twenty pieces, change is quicker', got && got.map((p) => p.amount).join('+'));
    // and where nothing else pays it, the forty are taken all the same
    const only = pick(smalls, 248);
    ok(only && only.length === 40 && sum(only.map((p) => p.amount)) === 248, 'but where no set with change pays it in fewer pieces, the forty exact pieces are', only && String(only.length));
    const rand = rng(20261114);
    let cases = 0, missed = 0, shortHad = 0, longHad = 0, changed = 0;
    for (let n = 0; n < 80; n++) {
      const list = [];
      const size = 33 + Math.floor(rand() * 30);
      for (let i = 0; i < size; i++) list.push(1 << Math.floor(rand() * 5));
      if (rand() < 0.7) list.push(1024);
      const total = sum(list);
      // fewest[t]: the fewest pieces that come to exactly t
      const fewest = new Array(total + 1).fill(Infinity);
      fewest[0] = 0;
      list.forEach((p) => { for (let t = total; t >= p; t--) if (fewest[t - p] + 1 < fewest[t]) fewest[t] = fewest[t - p] + 1; });
      const want = 1 + Math.floor(rand() * (total - 1));
      if (!isFinite(fewest[want])) continue;
      cases += 1;
      const g = pick(list, want);
      const gs = g ? sum(g.map((p) => p.amount)) : -1;
      /* (the keeper's rule, 2026-11-21: an exact set wherever one of 32 pieces or fewer pays, which of them chosen to keep the card's whole
       * sets, flashcard-sets.js; past 32, a set with change of 32 or fewer where one pays, else the exact set) */
      if (fewest[want] <= 32) {
        shortHad += 1;
        if (gs !== want || g.length > 32) { missed += 1; if (missed < 4) console.log('  missed', JSON.stringify({ want, fewest: fewest[want], got: g && g.map((p) => p.amount) })); }
      } else {
        longHad += 1;
        // past twenty: a set with change, of fewer pieces than the fewest exact set (`cardChangePick` chooses which), or that exact set
        const good = g && ((gs === want && g.length === fewest[want]) || (gs > want && g.length <= 32));
        if (good && gs > want) changed += 1;
        if (!good) { missed += 1; if (missed < 4) console.log('  missed long', JSON.stringify({ want, fewest: fewest[want], got: g && g.map((p) => p.amount) })); }
      }
    }
    ok(cases > 30 && shortHad > 10 && longHad >= 3 && missed === 0, 'over random drawers of thirty-three pieces or more: an exact set of 32 or fewer whenever there is one; past 32, a set with change of 32 or fewer, else the fewest exact set', cases + ' cases (' + shortHad + ' within 32, ' + longHad + ' past it, ' + changed + ' of those with change), ' + missed + ' missed');
  }

  /* ---- 2: where none does, the change is the fewest pieces ---------------------------------------------------------------------- */
  {
    /* 128 alone brings back 28 (three pieces); 128 and 4 bring back 32 (one). The least change stands (the keeper's rule, 2026-11-21)
     * wherever the card makes all of it itself with its free openings; only past them, where the rest would need the PIN, the change in
     * the fewest pieces (the owner's of 2026-11-26, as the review of b4/card-change-8 narrowed it, `cardFewChange`). */
    const got = pick([128, 4], 100);
    ok(got && got.map((p) => p.amount).sort((a, b) => b - a).join('+') === '128',
       'a payment is paid with the set that leaves the least change, where the card makes all of it with its free openings (128 for 100: 28 back, three pieces)', got && got.map((p) => p.amount).join('+'));
    // (two openings free, six owed from a payment before: three pieces would be past them, so the one piece of 32)
    const two = W.cardPickAll(stub, asPool([128, 4]), 100, null, Object.assign({}, wide, { openingsN: 6, info: Object.assign({}, wide.info, { changeOwed: true }) }), null, false, true);
    ok(two && two.map((p) => p.amount).sort((a, b) => b - a).join('+') === '128+4',
       'and with two openings free, the set whose change is the fewest pieces (128 and 4: 32 back, one piece)', two && two.map((p) => p.amount).join('+'));
    // a change of as many pieces is not worth over-paying for: 128 brings back 28 (three pieces), and 128 with 16 brings back 44 (three too)
    const same = pick([128, 16], 100);
    ok(same && sum(same.map((p) => p.amount)) === 128, 'a set that brings back as many pieces of change is not taken for over-paying more', same && same.map((p) => p.amount).join('+'));
    // a change of one piece cannot be beaten: the least stands
    const one = pick([128, 64, 4], 96);
    ok(one && sum(one.map((p) => p.amount)) === 128, 'a change that is already one piece is left as it is', one && one.map((p) => p.amount).join('+'));
    const rand = rng(20261115);
    let cases = 0, worse = 0, cover = 0;
    for (let n = 0; n < 400; n++) {
      const size = 3 + Math.floor(rand() * 8);
      const list = [];
      for (let i = 0; i < size; i++) list.push(1 << Math.floor(rand() * 12));
      const total = sum(list);
      const want = 1 + Math.floor(rand() * total);
      let exact = false, leastSum = -1;
      for (let m = 1; m < (1 << size); m++) {
        let s = 0;
        for (let i = 0; i < size; i++) if (m & (1 << i)) s += list[i];
        if (s < want) continue;
        if (s === want) exact = true;
        if (leastSum < 0 || s < leastSum) leastSum = s;
      }
      if (exact || leastSum < 0) continue;
      cases += 1;
      const g = pick(list, want);
      const gs = g ? sum(g.map((p) => p.amount)) : 0;
      if (gs < want) { cover += 1; continue; }
      if (bits(gs - want) > bits(leastSum - want)) worse += 1;
    }
    ok(cases > 150 && cover === 0 && worse === 0, 'with no exact set, the change taken is never more pieces than the least-overpaying set’s, over ' + cases + ' random drawers', cover + ' did not cover, ' + worse + ' were worse');
  }

  /* ---- 3: a top-up stocks the small sizes first ------------------------------------------------------------------------------ */
  {
    const B = W.cardTapBudget();
    ok(W.cardSmallStock() === 8 && W.cardSmallTop('sat') === 1024 && W.cardSmallTop('usd') === 64,
       'eight of each small size; small is up to 1,024 sats with no price known, and 64 cents on a dollar card');
    // an empty card is given 4,000: five of each size from 1 to 1,024 first (55 pieces, 10,235 would be all of them), the rest after
    const cut = W.cardStockCut('sat', 4000, 112, 0, [], 8, false);
    const d = cut.denominations;
    ok(sum(d) === 4000 && cut.extra === 0 && d.length <= 112, 'the money is kept whole, never rounded, and inside the pieces', d.length + ' pieces');
    const lows = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512].map((a) => countOf(d, a));
    ok(lows.slice(0, 6).every((n) => n >= 5), 'a load of 4,000 onto an empty card gives each of 1 to 32 five pieces', lows.join(' '));
    // a card that holds one of each size 1 to 512 is given 70: the 1s, 2s and 4s come first
    const held = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
    const small = W.cardStockCut('sat', 70, 29, 0, held, 8, false).denominations;
    ok(sum(small) === 70 && countOf(small, 1) >= 2 && countOf(small, 2) >= 2 && !small.includes(64),
       'seventy more onto a card with one of each size: the small sizes first, not a 64 and a few', small.join(' '));
    // a stocked card gets nothing extra: the cut is what it was
    const full = [];
    for (let a = 1; a <= 1024; a *= 2) for (let i = 0; i < 8; i++) full.push(a);
    const asBefore = W.cardDeepLadder(3000, 112, 0, full, 8, true, false).denominations.join(',');
    ok(W.cardStockCut('sat', 3000, 112, 0, full, 8, false).denominations.join(',') === asBefore,
       'a card that holds eight of every small size is cut as it always was');
    // a first load is stocked too, within its pieces, and its rest stays exact for every price (the sizes already cut count towards the reach)
    const stockedFirst = W.cardStockCut('sat', 2500, 45, 0, [], 1, true).denominations;
    ok(sum(stockedFirst) === 2500 && stockedFirst.length > 16 && stockedFirst.length <= 45 && countOf(stockedFirst, 1) >= 3 && W.cardReach(stockedFirst) === 2500,
       'a first load is stocked with the small sizes within its 45 pieces, the money whole and every price up to it exact', stockedFirst.join(' '));
    ok(W.cardStockCut('sat', 2500, 20, 0, [], 1, true).denominations.length <= 20, 'and never past the pieces it has');
    // never past the pieces the tap writes
    const tight = W.cardStockCut('sat', 4000, 12, 0, [], 8, false).denominations;
    ok(tight.length <= 12 && sum(tight) === 4000 && countOf(tight, 1) >= 1, 'with room for twelve pieces, no more than twelve are cut, and the money is whole', tight.join(' '));
    // dollars: 1 to 64 cents are the small sizes; no 128 until each has five
    const usd = W.cardStockCut('usd', 635, 112, 0, [], 8, false).denominations;
    ok(sum(usd) === 635 && [1, 2, 4, 8, 16, 32, 64].every((a) => countOf(usd, a) === 5) && !usd.some((a) => a > 64),
       'a dollar card’s load of $6.35 is five of each of 1 to 64 cents', usd.join(' '));
    const usd2 = W.cardStockCut('usd', 2000, 112, 0, [], 8, false).denominations;
    ok(sum(usd2) === 2000 && [1, 2, 4, 8, 16, 32, 64].every((a) => countOf(usd2, a) >= 5), 'and with more money, the small sizes have five before anything else', usd2.join(' '));
    ok(B.load > 0, 'the tap budget still says how many pieces a load writes', String(B.load));
  }

  /* ---- 4: through real taps -------------------------------------------------------------------------------------------------------- */
  {
    const O = await funded({}, 3000);
    const k = newCard(O);
    await O.W.cardSetUp(k, { pin: '1234', recoverable: true });
    k.tap();
    await O.W.cardAdd(k, { sats: 1023, pin: '1234' });
    k.tap();
    const before = (await O.W.cardLook(k, { mine: true })).pieces.map((x) => x.amount);
    k.tap();
    await O.W.cardAdd(k, { sats: 70, pin: '1234' });
    k.tap();
    const after = (await O.W.cardLook(k, { mine: true })).pieces.map((x) => x.amount);
    ok(before.length === 10 && sum(after) === 1093 && countOf(after, 1) >= 3 && countOf(after, 2) >= 3 && countOf(after, 64) === countOf(before, 64),
       'a top-up of 70 onto a card with one of each size from 1 to 512 stocks its smallest sizes (the 1s and 2s), and is not one 64 and a few', after.sort((a, b) => a - b).join(' '));
  }

  /* ---- 5: a payment's change is not cut to stock the drawer ---------------------------------------------------------------------------- */
  {
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234' });
    await binaryLoad(H, card, 1024, { pin: '1234' });
    card.tap();
    const paid = await R.W.cardPay(card, { sats: 200, pin: '1234' });
    const made = card.state.openings.filter((x) => x.state === 'pending').map((x) => x.amount).sort((a, b) => b - a);
    // (2026-11-26: all five, up to its eight openings; four at the most before, and the 8 made by the phone)
    ok(paid.sats === 200 && made.join('+') === '512+256+32+16+8' && R.W.cardOwed().reduce((a, r) => a + r.sats, 0) === 824,
       // (eight again on purpose: the keeper set six on 2026-11-27 00:05 and changed it back to eight at about 12:35, CARD_CHANGE_PIECES)
       'a payment of 200 from one piece asks the card for the powers of two of the 824 it brings back, all five (eight at the most), and no more pieces', made.join('+'));
  }

  /* ---- 6: a fresh card's first payments, by simulation --------------------------------------------------------------------------------- */
  {
    // a payment is exact where some set of the card's pieces makes the price (the fewest pieces, by search); where none does, the smallest
    // single piece that covers it, else the largest pieces until covered, and the change goes back on the card as its powers of two
    const exactSet = (list, want) => {
      const sorted = list.map((a, i) => ({ a, i })).sort((x, y) => y.a - x.a);
      const dead = new Set();
      const go = (k, r, got) => {
        if (r === 0) return got;
        if (k >= sorted.length || dead.has(k * 1e7 + r)) return null;
        if (sorted[k].a <= r) { const x = go(k + 1, r - sorted[k].a, got.concat([sorted[k].i])); if (x) return x; }
        const y = go(k + 1, r, got);
        if (!y) dead.add(k * 1e7 + r);
        return y;
      };
      return go(0, want, []);
    };
    const pay = (card, price) => {
      const at = exactSet(card, price);
      if (at) return { card: card.filter((a, i) => at.indexOf(i) < 0), change: false };
      const asc = card.slice().sort((x, y) => x - y);
      const one = asc.filter((a) => a >= price)[0];
      let rest = card.slice(), took = 0;
      if (one !== undefined) { rest.splice(rest.indexOf(one), 1); took = one; }
      else { const desc = card.slice().sort((x, y) => y - x); rest = []; desc.forEach((a) => { if (took < price) took += a; else rest.push(a); }); if (took < price) return { card, change: false, broke: true }; }
      for (let r = took - price, d = 1 << 20; d >= 1; d /= 2) while (r >= d) { rest.push(d); r -= d; }
      return { card: rest, change: true };
    };
    const run = (unit, prices, loadSats, topups, stocked) => {
      let needed = 0, total = 0;
      prices.forEach((price) => {
        let card = [];
        const load = (first) => {
          // (a first load is the long tap's 45 pieces, a top-up the five seconds' 29)
          const most = first ? W.cardTapBudget().firstLoad : 29;
          const cut = stocked ? W.cardStockCut(unit, loadSats, most, 0, card, first ? 1 : 8, first) : W.cardDeepLadder(loadSats, most, 0, card, first ? 1 : 8, true, first);
          card = card.concat(cut.denominations);
        };
        load(true);
        for (let i = 0; i < topups; i++) load(false);
        for (let i = 0; i < 5; i++) {
          total += 1;
          const r = pay(card, price);
          if (r.change) needed += 1;
          card = r.card;
        }
      });
      return { needed, total };
    };
    // bitcoin at 90,000 dollars a bitcoin: a dollar is 1,111 sats; every load is twenty dollars' worth
    const dollars = [0.5, 1, 2, 3, 5, 8, 10, 12.5, 15, 20];
    const sats = dollars.map((d) => Math.round(d * 1111));
    const cents = dollars.map((d) => Math.round(d * 100));
    const rows = [];
    [0, 1, 2].forEach((t) => {
      [['bitcoin', 'sat', sats, 22222], ['dollars', 'usd', cents, 2000]].forEach(([name, unit, prices, load]) => {
        const a = run(unit, prices, load, t, false), b = run(unit, prices, load, t, true);
        rows.push({ name, t, before: a.needed, after: b.needed, total: a.total });
      });
    });
    console.log('\n| card | top-ups after the first load | payments needing change, as the top-up cut was | with the small sizes stocked | of |');
    rows.forEach((r) => console.log('| ' + r.name + ' | ' + r.t + ' | ' + r.before + ' | ' + r.after + ' | ' + r.total + ' |'));
    ok(rows.length === 6 && rows.every((r) => r.total === 50), 'the simulation ran over ten common prices, five payments each, for both kinds of card');
    ok(rows.every((r) => r.after <= r.before), 'with the small sizes stocked a fresh card never needs change more often than without', JSON.stringify(rows.map((r) => [r.before, r.after])));
  }

  /* ---- 7: the card is taught its mint's keys at its first deposit, an owner's card and a simple one alike --------------------------------- */
  {
    /* A card of an older file refuses to be taught a keyset it holds no entry of (KEYSET_KEYS P1 = 0: 6A88), and an entry is made only by
     * a piece of that keyset being loaded: so its set-up tap, with no money on the card, cannot teach it (no keys are sent), and the
     * first deposit does. (A card that takes the teaching before a piece teaches it at its set-up: tests/flashcard-setup-teach.js.) */
    const keyCmds = (card) => card.sent.filter((a) => /^b03801/.test(a)).length;
    const O = await funded({ realTapCosts: true }, 20000);
    const k = newCard(O, undefined, { teachNoEntry: false });
    k.tap();
    k.sent.length = 0;
    await O.W.cardSetUp(k, { pin: '1234', recoverable: true });
    const atSetUp = keyCmds(k);
    k.tap();
    await k.send('00a404000bf04341534855434152440100');
    await k.send('b040000004' + '31323334');
    const probe = await k.send('b038000008' + '0001020304050607');
    ok(/6a88$/.test(probe), 'a card of an older file with no pieces has no entry of its mint\u2019s keyset to teach: it refuses (6A88)', probe);
    k.tap();
    k.sent.length = 0;
    await O.W.cardAdd(k, { sats: 8000, pin: '1234' });
    ok(atSetUp === 0 && keyCmds(k) > 0, 'so its first deposit teaches it, and the set-up sends it no keys', atSetUp + ' key commands at set-up, ' + keyCmds(k) + ' at the deposit');
  }

  console.log('\n' + (failed ? failed + ' flashcard-refill check(s) failed' : 'all flashcard-refill checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
