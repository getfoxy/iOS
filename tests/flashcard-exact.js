'use strict';
/* flashcard-exact.js — how a Cashu Card payment is cut: exact up to twenty pieces, and change of one piece where it can be.
 *
 *     node tests/flashcard-exact.js
 *
 * A card signs once for all the pieces of a payment, and each piece more adds about 30 ms to that signature; change costs half a
 * second of the card's own work for each piece it makes, and a second tap for what it does not. So:
 *
 *   1  an exact set (the price and the mint's fee on those very pieces) of up to twenty pieces (one named constant) is always
 *      taken over any set with change, on every road (a till's tap, the owner's own phone and SEND from the card, the fee a
 *      confirmation shows), with a mint that charges nothing and with one that charges for each piece;
 *   2  past twenty, a set with change of fewer pieces is taken where there is one; with no route, the exact set all the same;
 *   3  where change cannot be avoided, a set whose change is ONE piece wherever there is one, then the fewest pieces in; with no
 *      such set, the fewest pieces of change the card makes itself, then the fewest pieces in (every subset of random drawers is
 *      held to that rule in flashcard-fewer.js);
 *   4  a deep drawer (128 places) is answered within a bounded time, the worst of several hundred drawers said;
 *   5  through real taps: a till paid from a card where an exact set of twenty exists, and of twenty-one.
 */
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sum = (l) => l.reduce((a, b) => a + b, 0);
const bits = (n) => n.toString(2).split('').filter((c) => c === '1').length;
const says = (pick) => (pick ? pick.map((p) => p.amount).sort((a, b) => b - a).join('+') : 'nothing');
function rng(seed) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}
const asPool = (list) => list.map((n, i) => ({ amount: n, secret: 'p' + i + '-' + n, id: 'k' }));
// a mint that charges `ppk` thousandths of a sat a piece, rounded up (NUT-02)
const feeOf = (ppk) => (l) => Math.ceil(l.length * ppk / 1000);
const mintAt = (ppk) => ({ getFeesForProofs: feeOf(ppk) });
const shaped = { info: { shaped: true, ownChange: true, wide: true, many: true, empty: 100, spent: 0, slots: 128 } };
// eight each of the sizes given
const eights = (sizes) => { const out = []; sizes.forEach((a) => { for (let i = 0; i < 8; i++) out.push(a); }); return out; };
/* The fewest pieces of `list` that come to exactly `want` and the fee on them, worked out the long way (every count, every sum). */
function fewestExact(list, want, ppk) {
  const fee = (n) => Math.ceil(n * ppk / 1000);
  const top = want + fee(list.length);
  const reach = [new Uint8Array(top + 1)];
  reach[0][0] = 1;
  for (let k = 1; k <= list.length; k++) reach.push(new Uint8Array(top + 1));
  list.forEach((p, i) => { for (let k = Math.min(i, list.length - 1); k >= 0; k--) { const a = reach[k], b = reach[k + 1]; for (let t = top - p; t >= 0; t--) if (a[t]) b[t + p] = 1; } });
  for (let k = 1; k <= list.length; k++) if (reach[k][want + fee(k)]) return k;
  return -1;
}

(async () => {
  const H = await funded({}, 4000);
  const W = H.W;
  // a till's tap (`least`: the card waits, so the till chooses as for one that does), and the owner's own phone or SEND (`least` off)
  const pick = (ppk, list, want, least, offline) => W.cardPickAll(mintAt(ppk), asPool(list), want, null, shaped, null, !!offline, least !== false);
  const both = (ppk, list, want) => [pick(ppk, list, want, true), pick(ppk, list, want, false)];
  const MOST = typeof W.cardExactMost === 'function' ? W.cardExactMost() : null;

  /* ---- 1: exact up to twenty pieces ----------------------------------------------------------------------------------------- */
  {
    ok(MOST === 20, 'twenty pieces, in one named constant, is the most an exact set may be and always be taken', String(MOST));
    // eight each of 1, 2, 4 and 8, and a 256: 78 is twelve small pieces exactly (8x8, 3x4, 2), and the 256 (or it and a 1) covers it with change
    const drawer = [256].concat(eights([1, 2, 4, 8]));
    ok(fewestExact(drawer, 78, 0) === 12, 'a drawer where 78 is an exact set of twelve small pieces, and one or two pieces cover it with change');
    both(0, drawer, 78).forEach((got, i) => ok(got && got.length === 12 && sum(got.map((p) => p.amount)) === 78,
      'the twelve exact pieces are taken, not the 256 and change (' + (i ? 'the owner’s own phone, SEND from the card' : 'a till’s tap') + ')', says(got)));
    // with a fee for each piece, exact is the price and the fee the mint charges for the chosen pieces
    both(100, drawer, 78).forEach((got, i) => {
      const s = got ? sum(got.map((p) => p.amount)) : -1;
      ok(got && s === 78 + feeOf(100)(got) && got.length === fewestExact(drawer, 78, 100),
        'at a mint that charges a tenth of a sat a piece, the exact set is the price and the fee on its own pieces, the fewest such (' + (i ? 'own phone' : 'till') + ')', says(got) + ' = ' + s);
    });

    /* The boundary: eight each of 1, 2 and 4, and a 64. 52 is twenty small pieces exactly; 53 is twenty-one, and the 64, a 4 and
     * a 1 cover it with one piece of change (16). */
    const edge = [64].concat(eights([1, 2, 4]));
    ok(fewestExact(edge, 52, 0) === 20 && fewestExact(edge, 53, 0) === 21, 'a drawer where 52 is twenty pieces exactly and 53 is twenty-one');
    both(0, edge, 52).forEach((got, i) => ok(got && got.length === 20 && sum(got.map((p) => p.amount)) === 52,
      'twenty exact pieces are taken over the 64 and a 4 with one piece of change (' + (i ? 'own phone' : 'till') + ')', says(got)));
    both(0, edge, 53).forEach((got, i) => {
      const over = got ? sum(got.map((p) => p.amount)) - 53 : -1;
      ok(got && got.length <= 3 && over > 0 && bits(over) === 1,
        'twenty-one exact pieces are not: the 64 with a few small ones and ONE piece of change is (' + (i ? 'own phone' : 'till') + ')', says(got) + ', change ' + over);
    });
    // the same boundary at a mint that charges for each piece: 50 is twenty pieces and their fee (52), 51 is twenty-two (54)
    ok(fewestExact(edge, 50, 100) === 20 && fewestExact(edge, 51, 100) === 22, 'with a fee a piece, 50 is twenty pieces and their fee exactly, and 51 needs twenty-two');
    both(100, edge, 50).forEach((got, i) => ok(got && got.length === 20 && sum(got.map((p) => p.amount)) === 50 + feeOf(100)(got),
      'with the fee, twenty exact pieces are taken (' + (i ? 'own phone' : 'till') + ')', says(got)));
    both(100, edge, 51).forEach((got, i) => {
      const over = got ? sum(got.map((p) => p.amount)) - 51 - feeOf(100)(got) : -1;
      ok(got && got.length < 20 && over > 0, 'and past twenty, a set with change of fewer pieces (' + (i ? 'own phone' : 'till') + ')', says(got) + ', change ' + over);
    });
    // a set that comes to the price alone, the fee forgotten, is not exact: 52 at a mint that charges is never twenty pieces of 52
    const noFee = pick(100, edge, 52, true);
    ok(noFee && sum(noFee.map((p) => p.amount)) !== 52, 'a set that comes to the price but not the mint’s fee on it is never taken as exact', says(noFee));

    // random drawers, both roads, three mints: whenever an exact set of twenty or fewer exists, it is taken, the fewest such pieces
    const rand = rng(20261118);
    let cases = 0, had = 0, missed = 0;
    for (let n = 0; n < 150; n++) {
      const ppk = [0, 100, 1000][n % 3];
      const list = [];
      const size = 8 + Math.floor(rand() * 40);
      for (let i = 0; i < size; i++) list.push(1 << Math.floor(rand() * rand() * 11));
      const want = 1 + Math.floor(rand() * (sum(list) - 1));
      const k = fewestExact(list, want, ppk);
      cases += 1;
      if (k < 1 || k > 20) continue;
      had += 1;
      both(ppk, list, want).forEach((got) => {
        if (!got || got.length !== k || sum(got.map((p) => p.amount)) !== want + feeOf(ppk)(got)) { missed += 1; if (missed < 4) console.log('  missed', JSON.stringify({ ppk, want, k, list, got: got && got.map((p) => p.amount) })); }
      });
    }
    ok(had > 60 && missed === 0, 'over ' + cases + ' random drawers at mints that charge nothing, a tenth of a sat and a sat a piece, an exact set of twenty or fewer is always taken, on both roads', had + ' had one, ' + missed + ' missed');
  }

  /* ---- 2: with no route ---------------------------------------------------------------------------------------------------- */
  {
    const edge = [64].concat(eights([1, 2, 4]));
    const got = pick(0, edge, 53, true, true);
    ok(got && got.length === 21 && sum(got.map((p) => p.amount)) === 53, 'with no route, twenty-one exact pieces are taken: change cannot be made', says(got));
    ok(pick(0, [64, 32], 50, true, true) === null, 'and with no exact set, nothing');
  }

  /* ---- 3: when change cannot be avoided ------------------------------------------------------------------------------------- */
  {
    // 104 from a 128 and an 8: the 128 alone brings back 24 (16 and 8, two pieces); with the 8 it brings back 32, one piece
    both(0, [128, 8], 104).forEach((got, i) => ok(says(got) === '128+8',
      'change of ONE piece (32) is taken over fewer pieces in with change of two (24) (' + (i ? 'own phone, SEND from the card' : 'till') + ')', says(got)));
    /* No set in reach brings back one piece: 3,220 from [2048, 2048, 512, 256, 32, 8, 2, 1]. The set that overpays least brings back
     * 876 (six pieces: the card makes four and two wait for a second tap); 2048, 2048, 256 and 32 bring back 1,164, four pieces the
     * card makes itself. */
    both(0, [8, 32, 2048, 2048, 512, 2, 1, 256], 3220).forEach((got, i) => {
      const over = got ? sum(got.map((p) => p.amount)) - 3220 : -1;
      ok(got && over === 1164 && bits(over) === 4, 'with no change of one piece, the fewest pieces of change the card makes itself, not the least change in six (' + (i ? 'own phone' : 'till') + ')', says(got) + ', change ' + over);
    });
    // and of changes of as many pieces, the fewest pieces in: 65 from [128, 32, 32, 32] is the 128 (63, more than the card makes) and not three 32s (31, as many)
    both(0, [128, 32, 32, 32], 65).forEach((got, i) => ok(says(got) === '128',
      'of changes the card cannot make all of, the fewest pieces in (' + (i ? 'own phone' : 'till') + ')', says(got)));
    // the fee the confirmation shows is the fee on the pieces the tap will take (the same choice)
    const drawer = [256].concat(eights([1, 2, 4, 8]));
    ok(says(pick(0, [128, 8], 104, false)) === says(pick(0, [128, 8], 104, true)) && says(pick(100, drawer, 78, false)) === says(pick(100, drawer, 78, true))
       && says(pick(0, [8, 32, 2048, 2048, 512, 2, 1, 256], 3220, false)) === says(pick(0, [8, 32, 2048, 2048, 512, 2, 1, 256], 3220, true)),
       'the till and the owner’s own phone choose the same pieces, so the fee a confirmation shows is the fee the tap pays');
  }

  /* ---- 4: a deep drawer is answered at once --------------------------------------------------------------------------------- */
  {
    const rand = rng(4);
    let worst = 0, worstWhat = '', runs = 0;
    for (const kind of ['deep', 'even', 'sparse']) {
      for (const ppk of [0, 100, 1000]) {
        for (let n = 0; n < 25; n++) {
          const l = [];
          // 'deep': eight of each size 1 to 1,024 and large pieces; 'even': no odd piece, and an odd price (no exact set: every road to change); 'sparse': few small
          if (kind === 'deep') { for (let a = 1; a <= 1024; a *= 2) for (let i = 0; i < 8; i++) l.push(a); while (l.length < 128) l.push(1 << (11 + Math.floor(rand() * 4))); }
          if (kind === 'even') while (l.length < 128) l.push(2 << Math.floor(rand() * 12));
          if (kind === 'sparse') while (l.length < 128) l.push(1 << Math.floor(rand() * rand() * 15));
          let want = 1 + Math.floor(rand() * sum(l) * 0.9);
          if (kind === 'even') want |= 1;
          for (const least of [true, false]) {
            for (const off of [false, true]) {
              const t = process.hrtime.bigint();
              pick(ppk, l, want, least, off);
              const ms = Number(process.hrtime.bigint() - t) / 1e6;
              runs += 1;
              if (ms > worst) { worst = ms; worstWhat = kind + ', ' + ppk + ' ppk, ' + want + ' sats'; }
            }
          }
        }
      }
    }
    ok(worst < 250, 'a card of 128 pieces is answered in ' + worst.toFixed(1) + ' ms at the worst, over ' + runs + ' choices (deep drawers, drawers with no exact set, sparse ones; three mints; every road)', worstWhat);
  }

  /* ---- 5: through real taps ------------------------------------------------------------------------------------------------- */
  {
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    // a card holding a 64 and eight each of 1, 2 and 4, as the boundary above
    const drawerCard = async () => {
      const card = newCard(H);
      await H.W.cardSetUp(card, { pin: '1234' });
      await binaryLoad(H, card, 64, { pin: '1234' });
      for (let i = 0; i < 8; i++) await binaryLoad(H, card, 7, { pin: '1234' });
      return card;
    };
    const slotsSigned = (card) => {
      const begin = card.sent.filter((a) => /^b022/.test(a)).pop();
      return begin ? parseInt(begin.slice(8, 10), 16) : -1;
    };
    const c20 = await drawerCard();
    c20.tap();
    const held = (await H.W.cardLook(c20)).pieces.map((x) => x.amount).sort((a, b) => b - a);
    ok(sum(held) === 120 && held.length === 25, 'a card is loaded with a 64 and eight each of 1, 2 and 4', held.join(' '));
    c20.tap();
    c20.sent.length = 0;
    const p20 = await R.W.cardPay(c20, { sats: 52, pin: '1234' });
    ok(p20 && p20.sats === 52 && !(p20.change && p20.change.sats > 0) && slotsSigned(c20) === 20,
       'a till paid 52 from it: the card signs twenty pieces, exactly, and owes no change', JSON.stringify({ change: p20 && p20.change, signed: slotsSigned(c20) }));
    const c21 = await drawerCard();
    c21.tap();
    c21.sent.length = 0;
    const p21 = await R.W.cardPay(c21, { sats: 53, pin: '1234' });
    const ch = p21 && p21.change ? p21.change.sats : 0;
    ok(p21 && p21.sats === 53 && ch > 0 && bits(ch) === 1 && slotsSigned(c21) <= 3,
       'a till paid 53 from it: twenty-one exact pieces are passed over for a few pieces and ONE piece of change', JSON.stringify({ change: ch, signed: slotsSigned(c21) }));
  }

  console.log(failed ? '\n' + failed + ' flashcard-exact check(s) failed' : '\nall flashcard-exact checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
