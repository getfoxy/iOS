'use strict';
/* flashcard-sets.js — a Foxy Card's first load in whole sets, and the pieces a card pays with (the keeper's decisions, 2026-11-21).
 *
 *     node tests/flashcard-sets.js
 *
 * Exact payments only, never any give-or-take. This pins:
 *   1  the first load's cut: a dollar card three whole sets of 1 … 256 cents below $20.44 and four from $20.44, a bitcoin card three
 *      of 1 … 2,048 sats, as many as the money makes where it makes fewer; the rest in as few powers of two as it can be; never more
 *      than the first load's 45 pieces (the last set goes back into the rest first), nor than the card's free places;
 *   2  a keyset that lacks a size: the set made of the smaller sizes it has, still paying every price up to its sum; one with no 1:
 *      not cut in sets at all (the cut before stands);
 *   3  through a real card's first load: the pieces the phone writes are that cut;
 *   4  randomised, thousands of sequences: after a first load, 3 (dollars below $20.44), 4 (dollars from $20.44) or 3 (bitcoin)
 *      payments in a row, each any price up to a set's sum, are each paid exactly by the card's own choosing with no route;
 *   5  the pieces a card pays with, randomised drawers held to every subset: exact wherever a set is exact, otherwise the least
 *      change, and of the sets with that change the one that keeps the most whole sets (then the fewest pieces, then the most
 *      of the sets' pieces); with a mint that charges for each piece too; never more than 32 pieces where a set that few pays;
 *   6  top-ups and change fill the whole sets back first, the smallest first, to the same counts, within the tap's pieces.
 */
const { funded, newCard } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sum = (l) => l.reduce((a, b) => a + b, 0);
function rng(seed) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}
const SET_TOP = { usd: 256, sat: 2048 };
const setSum = (u) => SET_TOP[u] * 2 - 1;
// how many whole sets of 1 … SET_TOP[u] the amounts hold
const wholeSets = (amounts, u) => {
  const c = {};
  amounts.forEach((a) => { c[a] = (c[a] || 0) + 1; });
  let n = Infinity;
  for (let d = 1; d <= SET_TOP[u]; d *= 2) n = Math.min(n, c[d] || 0);
  return n;
};
const isPow2 = (n) => n > 0 && (n & (n - 1)) === 0;
const bits = (n) => { let b = 0; for (let x = n; x > 0; x = Math.floor(x / 2)) b += x % 2; return b; };
let serial = 0;
const asPool = (list) => list.map((n) => ({ amount: n, secret: 's' + (serial++) + '-' + n, id: 'k' }));
const feeOf = (ppk) => (l) => Math.ceil(l.length * ppk / 1000);
const mintAt = (ppk) => ({ getFeesForProofs: feeOf(ppk) });
const shapedIn = (unit) => ({ info: { shaped: true, ownChange: true, wide: true, many: true, empty: 100, spent: 0, slots: 128 }, record: { unit } });

(async () => {
  const H = await funded({}, 200000);
  const W = H.W;
  const B = W.cardTapBudget();
  const P = W.cardSetPlan();
  ok(P.top.usd === 256 && P.top.sat === 2048 && P.sets.usd === 4 && P.sets.sat === 3 && P.usdFrom === 2044 && P.usdLow === 3 && B.firstLoad === 45,
     'the plan: sets of 1 to 256 cents and 1 to 2,048 sats; four dollar sets from $20.44, three below; three bitcoin sets; 45 pieces a first load', JSON.stringify(P));

  /* ---- 1: the first load's cut ------------------------------------------------------------------------------------------------- */
  const cut = (u, n, most) => W.cardFirstSets(u, n, most || B.firstLoad, 0, null);
  const named = [['usd', 1000], ['usd', 2000], ['usd', 2043], ['usd', 2044], ['usd', 2500], ['usd', 4000], ['usd', 10000], ['sat', 10000], ['sat', 20000], ['sat', 50000]];
  const table = named.map(([u, n]) => { const c = cut(u, n); return { u, n, sets: c && c.sets, pieces: c && c.denominations.length, s: c ? (0.95 + 0.157 * c.denominations.length).toFixed(2) : '' }; });
  console.log('      ' + table.map((x) => x.u + ' ' + x.n + ': ' + x.sets + ' sets, ' + x.pieces + ' pieces, ' + x.s + ' s').join('; '));
  const at = (u, n) => cut(u, n);
  ok(at('usd', 2000).sets === 3 && wholeSets(at('usd', 2000).denominations, 'usd') >= 3, '$20.00: three whole sets', at('usd', 2000).denominations.join(' '));
  ok(at('usd', 2043).sets === 3, '$20.43: three whole sets');
  ok(at('usd', 2044).sets === 4 && at('usd', 2044).denominations.length === 36, '$20.44: four whole sets and nothing else, 36 pieces', at('usd', 2044).denominations.join(' '));
  ok(at('usd', 2500).sets === 4 && at('usd', 2500).denominations.length === 40, '$25.00: four whole sets and the rest, 40 pieces', at('usd', 2500).denominations.join(' '));
  ok(at('sat', 20000).sets === 3 && at('sat', 20000).denominations.length === 43, '20,000 sats: three whole sets and the rest, 43 pieces', at('sat', 20000).denominations.join(' '));
  ok(at('usd', 1000).sets === 1 && at('sat', 10000).sets === 2, 'as many whole sets as the money makes where it makes fewer ($10.00 one, 10,000 sats two)');
  ok(at('usd', 510) === null && at('sat', 4094) === null, 'too little for one whole set: not cut in sets (the cut before stands)');
  {
    const r = rng(7);
    let bad = '', n = 0;
    for (let i = 0; i < 4000 && !bad; i++) {
      const u = r() < 0.5 ? 'usd' : 'sat';
      const amt = setSum(u) + Math.floor(Math.exp(r() * Math.log(u === 'usd' ? 2e7 : 2e9)));
      const c = cut(u, amt);
      if (!c) { bad = u + ' ' + amt + ': no cut'; break; }
      const d = c.denominations;
      const want = u === 'usd' ? (amt >= 2044 ? 4 : 3) : 3;
      const k = Math.min(want, Math.floor(amt / setSum(u)));
      const rest = d.slice();
      for (let s = 0; s < c.sets; s++) for (let x = 1; x <= SET_TOP[u]; x *= 2) rest.splice(rest.indexOf(x), 1);
      if (sum(d) !== amt || !d.every(isPow2) || d.length > 45 || wholeSets(d, u) < c.sets || c.sets > k || c.sets < 1
          || rest.length !== bits(amt - c.sets * setSum(u))) bad = u + ' ' + amt + ': ' + JSON.stringify({ sets: c.sets, k, pieces: d.length });
      // a set dropped only where the plan would be more than 45
      if (!bad && c.sets < k && k * (SET_TOP[u] === 256 ? 9 : 12) + bits(amt - k * setSum(u)) <= 45) bad = u + ' ' + amt + ': a set dropped that fit';
      n++;
    }
    ok(!bad, n + ' random first loads: all the money, powers of two, never more than 45 pieces, the sets whole, the rest the fewest pieces, a set dropped only to stay in 45', bad);
  }
  {
    // the card's free places: fewer than 45, and the last set goes back into the rest
    const small = cut('usd', 2500, 30);
    // (four sets are 36 pieces; three and the rest, 967 in seven, are 34; two and the rest, 1,478 in six, are 24)
    ok(small && small.denominations.length <= 30 && small.sets === 2 && sum(small.denominations) === 2500, 'thirty free places: the last sets go back into the rest until it fits (two sets and the rest)', small && small.denominations.length + ' pieces');
    const tiny = cut('usd', 2500, 8);
    ok(tiny === null, 'too few places for one whole set: not cut in sets');
  }

  /* ---- 2: a keyset that lacks a size --------------------------------------------------------------------------------------------- */
  {
    const no2048 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 4096, 8192, 16384];
    const c = W.cardFirstSets('sat', 20000, 45, 0, no2048);
    const ok2 = c && c.denominations.every((d) => no2048.indexOf(d) >= 0) && sum(c.denominations) === 20000 && c.denominations.length <= 45;
    ok(ok2 && W.cardReach(c.denominations) >= c.sets * 4095, 'a keyset with no 2,048: every piece one it makes, each set paying every price to 4,095 (2,048 made of two 1,024s)', c && (c.sets + ' sets, ' + c.denominations.length + ' pieces'));
    const top = W.cardFirstSets('usd', 2500, 45, 128, null);
    ok(top && top.denominations.every((d) => d <= 128) && sum(top.denominations) === 2500 && top.denominations.length <= 45,
       'no piece above the largest a card may take (128 cents): the 256 made of two 128s', top && (top.sets + ' sets, ' + top.denominations.length + ' pieces'));
    ok(W.cardFirstSets('usd', 2500, 45, 0, [2, 4, 8, 16, 32, 64, 128, 256, 512]) === null, 'a keyset with no 1: not cut in sets');
  }

  /* ---- 3: a real card's first load --------------------------------------------------------------------------------------------- */
  {
    const card = newCard(H);
    await W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    const seen = await W.cardLook(card, { mine: true, short: true });
    const made = await W.cardPrepare(seen, 20000);
    const want = W.cardFirstSets('sat', 20000, 45, W.cardMaxPiece('sat'), null);
    ok(made && want && made.pieces === want.denominations.length, 'a real card’s first load of 20,000 sats is the cut: ' + (made && made.pieces) + ' pieces', JSON.stringify(made && { pieces: made.pieces, extra: made.extra }));
  }

  /* ---- 4: payments in a row, each paid exactly from the card's pieces with no route -------------------------------------------- */
  {
    const r = rng(2026);
    const stub = mintAt(0);
    let bad = '', seqs = 0, pays = 0, dropped = 0;
    for (let i = 0; i < 3000 && !bad; i++) {
      const kind = i % 3;
      const u = kind === 2 ? 'sat' : 'usd';
      // a dollar load below $20.44 (three sets), one from it (four), a bitcoin load (three)
      const amt = kind === 0 ? 1533 + Math.floor(r() * (2044 - 1533)) : kind === 1 ? 2044 + Math.floor(r() * 20000) : 12285 + Math.floor(r() * 60000);
      const c = W.cardFirstSets(u, amt, 45, 0, null);
      // the sets the rule gives: four or three, one fewer for each the 45 pieces cannot hold with the rest
      let n = kind === 1 ? 4 : 3;
      while (n > 1 && n * (u === 'usd' ? 9 : 12) + bits(amt - n * setSum(u)) > 45) n--;
      if (n < (kind === 1 ? 4 : 3)) dropped++;
      if (!c || c.sets !== n) { bad = u + ' ' + amt + ': ' + (c && c.sets) + ' sets, ' + n + ' by the rule'; break; }
      let pool = asPool(c.denominations);
      const card = shapedIn(u);
      for (let p = 0; p < n; p++) {
        // (the largest price a set pays, now and then, and any price up to it)
        const want = r() < 0.15 ? setSum(u) : 1 + Math.floor(r() * setSum(u));
        const got = W.cardPickAll(stub, pool, want, null, card, null, true, true);
        if (!got || sum(got.map((x) => x.amount)) !== want) { bad = u + ' ' + amt + ', payment ' + (p + 1) + ' of ' + want + ': ' + (got ? 'inexact' : 'nothing'); break; }
        const gone = new Set(got.map((x) => x.secret));
        pool = pool.filter((x) => !gone.has(x.secret));
        pays++;
      }
      seqs++;
    }
    ok(!bad, seqs + ' sequences, ' + pays + ' payments: 3 (dollars below $20.44), 4 (from $20.44) and 3 (bitcoin) prices in a row, each up to a set’s sum, every one exact with no route (' + dropped + ' loads one set short, the 45 pieces too few for the rest)', bad);
  }

  /* ---- 5: which pieces pay: exact, least change (the fewest change pieces only past the free openings), sets kept ----------------------------------------------------------------------- */
  {
    /* every subset of `list` (amounts): the best by the rule, as [pieces of change where they count, change, whole sets kept, pieces, set
     * pieces kept]. (2026-11-26, review of b4/card-change-8: the least change, as the keeper's rule of 2026-11-21, where the card makes all
     * of it itself with its `free` openings; past them, where the rest would need the PIN, the change in the fewest pieces first.) */
    const brute = (list, want, ppk, u, free) => {
      const held = {};
      list.forEach((a) => { held[a] = (held[a] || 0) + 1; });
      const plan = [];
      for (let d = 1; d <= SET_TOP[u]; d *= 2) plan.push(d);
      const count = u === 'usd' ? 4 : 3;
      const all = [];
      const n = list.length;
      for (let m = 1; m < (1 << n); m++) {
        let s = 0, k = 0;
        const used = {};
        for (let j = 0; j < n; j++) if (m & (1 << j)) { s += list[j]; k++; used[list[j]] = (used[list[j]] || 0) + 1; }
        if (k > 32) continue;
        const ch = s - Math.ceil(k * ppk / 1000) - want;
        if (ch < 0) continue;
        let wh = Infinity, pc = 0;
        plan.forEach((d) => { const left = Math.min(count, (held[d] || 0) - (used[d] || 0)); wh = Math.min(wh, left); pc += left; });
        all.push([ch, -wh, k, -pc]);
      }
      if (!all.length) return null;
      const least = Math.min(...all.map((x) => x[0]));
      const few = bits(least) > free;
      let best = null;
      all.forEach((x) => {
        const key = [few && x[0] > 0 ? bits(x[0]) : 0].concat(x);
        const at = best ? key.findIndex((v, i) => v !== best[i]) : -1;
        if (!best || (at >= 0 && key[at] < best[at])) best = key;
      });
      best.few = few;
      return best;
    };
    const keyOf = (got, list, want, ppk, u, few) => {
      const held = {}, used = {};
      list.forEach((a) => { held[a] = (held[a] || 0) + 1; });
      got.forEach((p) => { used[p.amount] = (used[p.amount] || 0) + 1; });
      const count = u === 'usd' ? 4 : 3;
      let wh = Infinity, pc = 0;
      for (let d = 1; d <= SET_TOP[u]; d *= 2) { const left = Math.min(count, (held[d] || 0) - (used[d] || 0)); wh = Math.min(wh, left); pc += left; }
      const ch = sum(got.map((p) => p.amount)) - Math.ceil(got.length * ppk / 1000) - want;
      return [few && ch > 0 ? bits(ch) : 0, ch, -wh, got.length, -pc];
    };
    // (`free`: the card's free openings, eight, or two with six owed from a payment before: past them the fewest pieces of change count)
    // (eight again on purpose: the keeper set six on 2026-11-27 00:05 and changed it back to eight at about 12:35, CARD_CHANGE_PIECES)
    for (const free of [8, 2]) for (const ppk of [0, 100, 1000]) {
      for (const u of ['usd', 'sat']) {
        const r = rng(ppk * 7 + (u === 'usd' ? 1 : 2) + free * 1000);
        let bad = '', exact = 0, change = 0, fewN = 0, n = 0;
        const sizes = u === 'usd' ? [1, 2, 4, 8, 16, 32, 64, 128, 256, 512] : [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
        const card = Object.assign(shapedIn(u), free < 8 ? { openingsN: 8 - free } : {});
        if (free < 8) card.info.changeOwed = true;
        for (let i = 0; i < 700 && !bad; i++) {
          const len = 4 + Math.floor(r() * 9);
          const list = [];
          for (let j = 0; j < len; j++) list.push(sizes[Math.floor(Math.pow(r(), 1.6) * sizes.length)]);
          const total = sum(list);
          const want = 1 + Math.floor(r() * Math.max(1, total - 2));
          const best = brute(list, want, ppk, u, free);
          const got = W.cardPickAll(mintAt(ppk), asPool(list), want, null, card, null, false, true);
          if (!best) { if (got) bad = 'paid what nothing pays: ' + list.join(' ') + ' for ' + want; continue; }
          if (!got) { bad = list.join(' ') + ' for ' + want + ': nothing, where ' + JSON.stringify(best); break; }
          const k = keyOf(got, list, want, ppk, u, best.few);
          if (k.join() !== best.join()) { bad = list.join(' ') + ' for ' + want + ' (fee ' + ppk + ', ' + free + ' free): ' + JSON.stringify(k) + ', best ' + JSON.stringify(best); break; }
          n++;
          if (best[1] === 0) exact++; else change++;
          if (best.few) fewN++;
        }
        ok(!bad, (ppk ? 'a mint that charges ' + ppk + ' ppk, ' : 'a mint that charges nothing, ') + (u === 'usd' ? 'a dollar card' : 'a bitcoin card') + ', ' + free + ' openings free: '
           + n + ' random drawers held to every subset: exact where one is (' + exact + '), else the least change (' + change + '), and only where that is more pieces than the free openings the fewest pieces of change first (' + fewN + '), then the sets kept, then the fewest pieces, then the sets’ pieces kept', bad);
        if (free < 8 && !bad) ok(fewN > 20, '  and the fewest-pieces road is taken often enough to be held (' + fewN + ')');
      }
    }
    // a tie kept: two ways to pay 3 cents exactly, one that breaks a whole set and one that uses a spare
    const card = shapedIn('usd');
    const drawer = [];
    for (let s = 0; s < 4; s++) for (let d = 1; d <= 256; d *= 2) drawer.push(d);
    drawer.push(2, 1);
    const got = W.cardPickAll(mintAt(0), asPool(drawer), 3, null, card, null, true, true);
    ok(got && got.map((p) => p.amount).sort().join() === '1,2' && wholeSets(drawer, 'usd') === 4,
       'four dollar sets and a spare 2 and 1: 3 cents paid with the spares, the four sets kept whole', got && got.map((p) => p.amount).join('+'));
    // 32 pieces at the most where a set that few pays: 40 ones and a 64 for 40 is the 64 and change, not forty pieces
    const ones = Array(40).fill(1).concat([64]);
    const g2 = W.cardPickAll(mintAt(0), asPool(ones), 40, null, shapedIn('sat'), null, false, true);
    ok(g2 && g2.length <= 32, 'never more than 32 pieces where a set that few pays (forty 1s and a 64, for 40)', g2 && g2.map((p) => p.amount).join('+'));
    const g3 = W.cardPickAll(mintAt(0), asPool(Array(40).fill(1)), 40, null, shapedIn('sat'), null, true, true);
    ok(g3 && g3.length === 40, 'and the forty where nothing fewer pays at all, with no route', g3 && String(g3.length));
    // bounded: a full drawer of 128 places, answered quickly
    const big = [];
    for (let s = 0; s < 8; s++) for (let d = 1; d <= 1024; d *= 2) big.push(d);
    for (let j = 0; j < 40; j++) big.push(1 << (j % 14));
    const t0 = Date.now();
    let worst = 0;
    const r = rng(99);
    for (let i = 0; i < 60; i++) {
      const s = Date.now();
      W.cardPickAll(mintAt(i % 2 ? 100 : 0), asPool(big), 1 + Math.floor(r() * 30000), null, shapedIn('sat'), null, false, true);
      worst = Math.max(worst, Date.now() - s);
    }
    ok(worst < 1500, 'a drawer of 128 pieces answered within bounds: the slowest of sixty payments ' + worst + ' ms', (Date.now() - t0) + ' ms in all');
  }

  /* ---- 6: top-ups and change fill the whole sets back ---------------------------------------------------------------------------- */
  {
    // four dollar sets, three payments taken from them
    const drawer = [];
    for (let s = 0; s < 4; s++) for (let d = 1; d <= 256; d *= 2) drawer.push(d);
    const spent = [256, 128, 64, 32, 16, 8, 4, 2, 1, 256, 128, 1];
    const held = drawer.slice();
    spent.forEach((a) => held.splice(held.indexOf(a), 1));
    ok(wholeSets(held, 'usd') === 2, 'four dollar sets, two payments taken from them: two whole sets left');
    const fill = W.cardSetFill('usd', 2500, 29, 0, held, 8);
    ok(wholeSets(held.concat(fill), 'usd') === 4 && fill.length === spent.length, 'a top-up fills the sets back to four, the spent pieces only', fill.join(' '));
    const top = W.cardStockCut('usd', 2500, 29, 0, held, 8, false, true).denominations;
    ok(wholeSets(held.concat(top), 'usd') >= 4 && sum(top) === 2500 && top.length <= 29, 'a dollar top-up of $25.00: the four sets whole again, all the money, within the tap’s pieces', top.length + ' pieces');
    const change = W.cardChangeFor(700, 15, 0, held, 8, 'usd');
    ok(sum(change) === 700 && change.length <= 15 && wholeSets(held.concat(change), 'usd') >= 3, 'change of $7.00 fills the sets back first, the smallest first', change.join(' '));
    const satHeld = [];
    for (let s = 0; s < 3; s++) for (let d = 1; d <= 2048; d *= 2) satHeld.push(d);
    [2048, 1024, 1].forEach((a) => satHeld.splice(satHeld.indexOf(a), 1));
    const satTop = W.cardStockCut('sat', 5000, 18, 0, satHeld, 8, false, true).denominations;
    ok(wholeSets(satHeld.concat(satTop), 'sat') === 3 && sum(satTop) === 5000, 'a bitcoin top-up fills its three sets back (the 2,048 too, above the deep drawer’s 1,024)', satTop.join(' '));
    ok(W.cardSetFill('usd', 2500, 29, 0, drawer, 8).length === 0 && W.cardSetFill('usd', 2500, 29, 0, held, 2).length === 0,
       'nothing more where the sets are whole, nor past a drawer cut shallower than the sets (a card of both units, cut four deep, keeps four)');
  }

  /* ---- 7: a change tap holds the card four seconds at the most (the keeper's rule, 2026-11-21) ----------------------------------- */
  {
    ok(B.changeTapMs === 4000 && B.tapMs === 5000 && B.change === Math.floor((4000 - B.payOwnMs) / B.pieceMs)
       && W.cardTapEstimate('change', B.change) <= 4000 && W.cardTapEstimate('change', B.change + 1) > 4000,
       'a change tap writes what fits four seconds (' + B.change + ' pieces, ' + W.cardTapEstimate('change', B.change) + ' ms), a load still five (' + B.load + ')');
    const card = { info: { wide: true, many: true, empty: 120, spent: 0 }, keysets: [] };
    const capChange = W.cardTapCap(card, 'change'), capLoad = W.cardTapCap(card, 'load');
    ok(capChange === B.change && capLoad === B.load, 'the per-card caps agree: change ' + capChange + ', a load ' + capLoad);
    // change of 16,000 onto an empty drawer, cut for the change tap: no more pieces than the four seconds hold, all of the money
    const back = W.cardChangeFor(16000, B.change, 0, [], 8, 'sat');
    ok(back.length <= B.change && sum(back) === 16000, 'change too large for one change tap is cut within its pieces (the rest of the drawer waits for the next tap)', back.length + ' pieces');
  }

  /* ---- 8: the review of 2bcc1e78 ------------------------------------------------------------------------------------------------ */
  {
    // M1: a mint that charges for each piece keeps the lean cut on a top-up and on change: no whole sets filled back
    const F = await funded({ feePpk: 100 }, 60000);
    const fc = newCard(F);
    await F.W.cardSetUp(fc, { pin: '1234', recoverable: true });
    fc.tap();
    await F.W.cardAdd(fc, { sats: 3000, pin: '1234' });
    fc.tap();
    const fseen = await F.W.cardLook(fc, { mine: true, short: true });
    const fheld = F.W.cardHeld(fseen);
    const fmade = await F.W.cardPrepare(fseen, 9000);
    // (the load is the price and what the mint charges for its pieces)
    const lean = F.W.cardStockCut('sat', fmade.sats, fmade.pieces, F.W.cardMaxPiece('sat'), fheld, 8, false).denominations;
    const filled = F.W.cardStockCut('sat', fmade.sats, fmade.pieces, F.W.cardMaxPiece('sat'), fheld, 8, false, true).denominations;
    // (what the load put on: what the card is owed now, less what it held)
    const owedNow = F.W.cardHeld(fseen).slice();
    fheld.forEach((x) => owedNow.splice(owedNow.indexOf(x), 1));
    const wrote = owedNow.sort((x, y) => y - x).join(' ');
    // (the card holds no 2,048, so a fill of the sets would bring two; the lean cut brings none)
    ok(fmade && owedNow.reduce((x, y) => x + y, 0) === fmade.sats && owedNow.indexOf(2048) < 0 && filled.filter((d) => d === 2048).length >= 2,
       'M1 a top-up at a mint that charges for each piece is cut lean, as before: no whole sets filled back', wrote + ' (lean ' + lean.join(' ') + '; with sets it would be ' + filled.join(' ') + ') ' + JSON.stringify(fmade));
    const feeStub = { getFeesForProofs: (l) => Math.ceil(l.length * 100 / 1000), keysetId: 'k' };
    const deepCard = { info: { wide: true, many: true, shaped: true }, record: { unit: 'sat' } };
    ok(typeof W.cardFillPlan === 'function' && W.cardFillPlan(feeStub, deepCard, 20000) === null && W.cardFillPlan({ getFeesForProofs: () => 0, keysetId: 'k' }, deepCard, 20000) !== null,
       'M1 and change at such a mint fills no sets either (no plan for it); at a mint that charges nothing, a plan');

    // L2: refills aim at the card's own rule: a dollar card that will hold less than $20.44 is filled to three sets, not four
    const three = [];
    for (let s = 0; s < 3; s++) for (let d = 1; d <= 256; d *= 2) three.push(d);
    const two = three.slice();
    for (let d = 1; d <= 256; d *= 2) two.splice(two.indexOf(d), 1);
    const toThree = W.cardSetFill('usd', 1000, 29, 0, two, 8);
    ok(wholeSets(two.concat(toThree), 'usd') === 3 && toThree.length === 9 && sum(two) + 1000 < 2044, 'L2 a dollar card that will hold $20.22: filled back to three sets and no further toward a fourth', toThree.join(' '));
    const toFour = W.cardSetFill('usd', 1200, 29, 0, two, 8);
    ok(wholeSets(two.concat(toFour), 'usd') === 4 && sum(two) + 1200 >= 2044, 'L2 one that will hold $22.22: four', toFour.join(' '));
    const kp = W.cardKeepPlan && W.cardKeepPlan({ getFeesForProofs: () => 0 }, shapedIn('usd'), asPool(three));
    const kp4 = W.cardKeepPlan && W.cardKeepPlan({ getFeesForProofs: () => 0 }, shapedIn('usd'), asPool(three.concat(three.slice(0, 9))));
    ok(kp && kp.count === 3 && kp4 && kp4.count === 4, 'L2 and a payment keeps the sets by the same rule: three on a card of $15.33, four on one of $20.44', JSON.stringify([kp && kp.count, kp4 && kp4.count]));

    // L3: a keyset with no 2,048: a refill never asks for one, and makes the set's 2,048 of two 1,024s
    const no2048 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 4096, 8192, 16384];
    const satTwo = [];
    for (let s = 0; s < 2; s++) { for (let d = 1; d <= 1024; d *= 2) satTwo.push(d); satTwo.push(1024, 1024); }
    const fill3 = W.cardSetFill('sat', 6000, 29, 0, satTwo, 8, no2048);
    const held3 = satTwo.concat(fill3);
    ok(fill3.length && fill3.every((d) => no2048.indexOf(d) >= 0) && held3.filter((d) => d === 1024).length >= 9 && W.cardReach(held3) >= 3 * 4095,
       'L3 a keyset with no 2,048: the refill asks only sizes it makes, the third set’s 2,048 as two 1,024s', fill3.join(' '));
    const cut3 = W.cardStockCut('sat', 6000, 29, 0, satTwo, 8, false, true, no2048).denominations;
    ok(cut3.every((d) => no2048.indexOf(d) >= 0 || d > 2048) && cut3.indexOf(2048) < 0 && sum(cut3) === 6000, 'L3 and the whole top-up has no 2,048 in it', cut3.join(' '));

    // L4: an exact set found is never lost to a later search running out of steps (offline: 64 exact pieces on the last date)
    const groups = [];
    let date = 1;
    const rr = rng(4);
    for (let g = 0; g < 6; g++, date++) for (let j = 0; j < 40; j++) groups.push({ amount: 2 * (1 + Math.floor(rr() * 100)), secret: 'b' + g + '-' + j, id: 'k', date });
    for (let j = 0; j < 62; j++) groups.push({ amount: 16, secret: 'x' + j, id: 'k', date });
    groups.push({ amount: 8, secret: 'x8', id: 'k', date }, { amount: 1, secret: 'x1', id: 'k', date });
    const t4 = Date.now();
    const g4 = W.cardPickAll(mintAt(0), groups, 1001, null, shapedIn('sat'), null, true, true);
    ok(g4 && sum(g4.map((p) => p.amount)) === 1001 && g4.length === 64, 'L4 six dates whose search finds nothing, then a date that pays 1,001 exactly in 64 pieces: paid with no route', (g4 ? g4.length + ' pieces' : 'refused') + ', ' + (Date.now() - t4) + ' ms');

    // L5: the least change first, and of dates with the same change the earliest
    const two5 = [{ amount: 64, secret: 'late', id: 'k', date: 9 }, { amount: 64, secret: 'early', id: 'k', date: 3 }];
    const g5 = W.cardPickAll(mintAt(0), two5, 50, null, shapedIn('sat'), null, false, true);
    const three5 = [{ amount: 64, secret: 'early', id: 'k', date: 3 }, { amount: 32, secret: 'late32', id: 'k', date: 9 }, { amount: 32, secret: 'late32b', id: 'k', date: 9 }];
    const g6 = W.cardPickAll(mintAt(0), three5, 50, null, shapedIn('sat'), null, false, true);
    ok(g5 && g5.length === 1 && g5[0].secret === 'early' && g6 && g6.length === 1 && g6[0].secret === 'early',
       'L5 two dates with the same least change: the earlier date’s pieces (the oldest money first)', JSON.stringify([g5 && g5.map((p) => p.secret), g6 && g6.map((p) => p.secret)]));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
