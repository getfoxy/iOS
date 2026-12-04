'use strict';
/* card-change-pin-33.js — change a card 3.3 is owed is never put on by a tap with no PIN; PICKUP MONEY puts it on under the PIN, by the
 * fast load (the keeper, 2026-12-03).
 *
 *     node tests/card-change-pin-33.js
 *
 * A card 3.3 pays a till with no route and makes its own change (two openings owed), and the till posts. Then, at a stranger's phone:
 *   1. a tap with no PIN (a read, or "Tap again") reads no openings (card 3.3 candidate 4: GET_CHANGE is 6982 without the PIN, but to
 *      the paying till) and puts none of it on; the read says the card waits for change only its PIN puts on (`cardChangeWaits`, what
 *      lights PICKUP MONEY at the till, from GET_INFO byte 29; nothing more is read for it);
 *   2. "Tap to search" with the PIN reads the openings; the mint is asked once the card is let go;
 *   3. "Tap to load" (FINISH) with the PIN puts it on by the fast load: GET_CHANGE P2 = 01 (each opening's nonce and r), LOAD_CHANGE
 *      P2 = 12 with C ‖ e ‖ s, and no KEYSET_KEYS; the openings close and the card holds the 24;
 * A card before 3.3 keeps putting owed change on at any tap (tests/flashcard-offline-change.js); a payment's own change in its own tap
 * (the hold-through) is not owed change and is not touched (tests/flashcard-hold-through.js). */
const { funded, newCard, settle, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : '  (' + detail + ')'));
  if (!good) failed += 1;
};
const THIRD = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const count = (card, ins, p2) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins && (p2 === undefined || a.slice(6, 8) === p2)).length;
const pending = (card) => card.state.openings.filter((x) => x.state === 'pending');
const pickupRows = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.pickup') || '[]');
const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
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

(async () => {
  const H = await funded({}, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const B = await funded({ sharedMint: H.mint, words: THIRD }, 0);
  const card = newCard(H, undefined, { version: '3.3' });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 1024);
  // the card pays 1,000 with no route: its own change, 16 + 8, owed
  offline(R);
  card.tap();
  const paid = await R.W.cardPay(card, { sats: 1000, pin: '1234', offline: true }).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message) }));
  ok(paid.kept === true && pending(card).length === 2, 'a card 3.3 pays offline and owes itself two pieces of change', JSON.stringify({ kept: paid.kept, refused: paid.refused, owed: pending(card).length }));
  online(R);
  await R.W.claimUnclaimed();
  await settle();
  // 1. a stranger's phone, no PIN: the card says only that change is owed; nothing read, nothing put on
  online(B);
  card.tap(); card.sent.length = 0;
  const seen = await B.W.cardLook(card);
  await settle();
  ok(card.balance() === 0 && pending(card).length === 2 && count(card, '27') === 0 && count(card, '19') === 0,
    '1  a read with no PIN reads no openings (GET_CHANGE is refused without the PIN) and puts none of the owed change on', JSON.stringify({ bal: card.balance(), owed: pending(card).length, get: count(card, '19') }));
  ok(B.W.cardChangeWaits(seen) === true, '1b the read says the card waits for change only its PIN puts on (PICKUP MONEY lit)');
  card.tap();
  ok((await card.send('00a404000bf04341534855434152440100')).slice(-4) === '9000' && (await card.send('b019000000')).slice(-4) === '6982', '1c the card: GET_CHANGE with no PIN from a reader that did not pay is 6982');
  card.tap(); card.sent.length = 0;
  const tapAgain = await B.W.cardChangePickup(card);
  ok(tapAgain.amount === 0 && card.balance() === 0 && pending(card).length === 2, '1d nor does "Tap again" with no PIN', JSON.stringify({ put: tapAgain.amount }));

  // 2. PICKUP MONEY: "Tap to search" with the PIN reads the openings; the mint is asked once the card is let go
  card.tap(); card.sent.length = 0;
  let t0 = Date.now();
  const r = await B.W.cardQrSearch(card, { pin: '1234', only: card.key });
  const heldSearch = Date.now() - t0;
  ok(r.changeNoted === 2 && count(card, '19', '00') >= 1 && card.balance() === 0, '2  "Tap to search" reads the two openings under the PIN', JSON.stringify({ noted: r.changeNoted }));
  await settle(); await B.W._cardPickupRun(); await settle();
  ok(B.W.cardPickupWaiting(card.key).amount === 24, '2b the mint asked with no card held: 24 signed, kept for the next PIN tap', JSON.stringify(B.W.cardPickupWaiting(card.key)));
  // 2c. D267: a fast entry whose tag is not of the opening's r (a reader that was never given r) is refused 6982, nothing written
  {
    const crypto = require('crypto');
    card.tap();
    await card.send('00a404000bf04341534855434152440100');
    await card.send('b04000000431323334');
    const g = (await card.send('b019000100')).slice(0, -4);
    const n = parseInt(g.substr(2, 2), 16), r0 = g.substr(68, 64);
    const C = '02' + crypto.createHash('sha256').update('not a piece').digest('hex');
    const es = crypto.randomBytes(64).toString('hex');
    const tagOf = (r) => crypto.createHash('sha256').update(Buffer.from(r + C + es, 'hex')).digest('hex').slice(0, 16);
    const hexN = (x) => x.toString(16).padStart(2, '0');
    const bad = await card.send('b027' + hexN(n) + '12' + '69' + C + es + tagOf(crypto.randomBytes(32).toString('hex')) + '53');
    const badShort = await card.send('b027' + hexN(n) + '12' + '61' + C + es + '53');
    const badMany = await card.send('b027ff12' + '6a' + hexN(n) + C + es + tagOf('00'.repeat(32)) + '00');
    ok(bad.slice(-4) === '6982' && badShort.slice(-4) === '6700' && badMany.slice(-4) === '6982' && card.balance() === 0 && pending(card).length === 2 && r0.length === 64,
      '2c the card refuses a fast entry whose tag is not of its opening\u2019s r (6982), and the old 97-byte form (6700): nothing written',
      JSON.stringify({ bad: bad.slice(-4), badShort: badShort.slice(-4), badMany: badMany.slice(-4), bal: card.balance(), owed: pending(card).length }));
  }
  // 3. "Tap to load" (FINISH), with the PIN: the fast load
  card.tap(); card.sent.length = 0;
  t0 = Date.now();
  const l = await B.W.cardQrLoadFast(card, { pin: '1234', only: card.key });
  const heldLoad = Date.now() - t0;
  ok(l.change && l.change.amount === 24 && l.added.sat === 24 && card.balance() === 24 && pending(card).length === 0, '3  "Tap to load" puts the 24 on', JSON.stringify({ change: l.change, added: l.added, bal: card.balance() }));
  const multi = card.sent.filter((a) => a.slice(0, 8) === 'b027ff12');
  ok(count(card, '19', '01') >= 1 && count(card, '27', '12') === 1 && multi.length === 1 && multi[0].slice(8, 10) === 'd4' && count(card, '38') === 0,
    '3b by the fast load of several (candidate 5; D267: 106 bytes an entry with its tag): GET_CHANGE P2 = 01, one LOAD_CHANGE P2 = 12, P1 = FF with both entries, no KEYSET_KEYS', JSON.stringify({ fastGet: count(card, '19', '01'), fastLoad: count(card, '27', '12'), multi: multi.map((a) => a.slice(0, 10)), keys: count(card, '38') }));
  ok(pickupRows(B).length === 0, '3c and the kept answers are let go');
  console.log('      held in the stand-in: search ' + heldSearch + ' ms, load ' + heldLoad + ' ms (two pieces of change)');

  // 4. the phone keeps its own pick of a 3.3 card's pieces to 32 (candidate 3: the card refuses a 33rd, 6A92)
  {
    let n = 0;
    const pool = (list) => list.map((a) => ({ amount: a, secret: 'p' + (n++) + '-' + a, id: 'k' }));
    const stub = { getFeesForProofs: () => 0 };
    const info = (v) => ({ info: { shaped: true, ownChange: true, wide: true, many: true, empty: 60, spent: 0, slots: 128, version: v }, record: { unit: 'sat' } });
    const ones = Array(40).fill(1);
    const p32 = H.W.cardPickAll(stub, pool(ones), 40, null, info('3.2'), null, false, true);
    const p33 = H.W.cardPickAll(stub, pool(ones), 40, null, info('3.3'), null, false, true);
    const p33b = H.W.cardPickAll(stub, pool(ones.concat([64])), 40, null, info('3.3'), null, false, true);
    ok(p32 && p32.length === 40 && !p33 && p33b && p33b.length <= 32,
      '4  a 3.3 card is asked for 32 pieces at the most (40 ones: none on 3.3, all 40 on 3.2; with a 64 too, at most 32)', JSON.stringify({ p32: p32 && p32.length, p33: p33 && p33.length, p33b: p33b && p33b.length }));
  }
  // 5. SPEND_ALL_BEGIN's 6A92 on a 3.3 card is "too many pieces", not "no time"
  {
    const send0 = card.send.bind(card);
    card.send = (a) => (String(a).toLowerCase().slice(0, 4) === 'b022' ? Promise.resolve('6a92') : send0(a));
    online(R);
    card.tap();
    const e = await R.W.cardPay(card, { sats: 5, pin: '1234' }).then(() => null, (x) => x);
    card.send = send0;
    ok(e && e.card === 'too-many-pieces' && /too many of the card/.test(e.message), '5  BEGIN 6A92 is said as too many pieces', JSON.stringify(e && { card: e.card, message: e.message }));
  }
  // 5b. D267: BEGIN's 6AA0 on a 3.3 card (the change would not fit a payment's 16 outputs) is said plainly, as too many pieces
  {
    const send0 = card.send.bind(card);
    card.send = (a) => (String(a).toLowerCase().slice(0, 4) === 'b022' ? Promise.resolve('6aa0') : send0(a));
    online(R);
    card.tap();
    const e = await R.W.cardPay(card, { sats: 5, pin: '1234' }).then(() => null, (x) => x);
    card.send = send0;
    ok(e && e.card === 'too-much-change' && /too many of the card/.test(e.message), '5b BEGIN 6AA0 (D267: the change would not fit) is said as too many pieces, not a broken card', JSON.stringify(e && { card: e.card, message: e.message }));
  }

  // 6. whether a payment left the drawer short, judged from that payment alone (GET CHANGE lit at the till)
  {
    online(R);
    card.tap();
    const p1 = await R.W.cardPay(card, { sats: 1, pin: '1234' }).then((r) => r, (e) => ({ refused: e && e.card }));
    const s1 = R.W.cardDrawerShort(card.key);
    await settle();
    card.tap();
    const left = card.balance();
    const p2 = await R.W.cardPay(card, { sats: left, pin: '1234', all: true }).then((r) => r, (e) => ({ refused: e && e.card }));
    const s2 = R.W.cardDrawerShort(card.key);
    ok(!p1.refused && s1 === true && !p2.refused && s2 === false, '6  a big piece broken for 1 leaves the drawer short; the whole of it paid does not', JSON.stringify({ p1: p1.refused || 'paid', s1, p2: p2.refused || 'paid', s2, left }));
  }
  // 7. the fast load of several when the card refuses a pair (P1 = FF): what went on is counted, what did not stays owed
  {
    /* a stand-in for the card's fast form alone: openings by number, 'owed' or 'on' (its piece on the card already); `room` places free.
     * Each entry is loaded in its own transaction, in order, and the pair stops at the first refusal, as card 3.3 does */
    const fake = (state, room) => {
      const one = (n) => {
        if (state[n] !== 'owed' && state[n] !== 'on') return '6a88';
        if (state[n] === 'on') { state[n] = 'done'; return '6a94'; }
        if (room <= 0) return '6a84';
        room -= 1; state[n] = 'done'; return 'ok';
      };
      const sent = [];
      return { sent, ask: (a) => {
        sent.push(a);
        const p1 = parseInt(a.slice(4, 6), 16), lc = parseInt(a.slice(8, 10), 16), data = a.slice(10, 10 + lc * 2);
        if (p1 === 0xff) {
          let places = '';
          for (let k = 0; k < data.length; k += 196) { const r = one(parseInt(data.slice(k, k + 2), 16)); if (r !== 'ok') return Promise.resolve({ sw: r, data: '' }); places += '05'; }
          return Promise.resolve({ sw: '9000', data: places });
        }
        const r = one(p1);
        if (r !== 'ok') return Promise.resolve({ sw: r, data: '' });
        return Promise.resolve({ sw: '9000', data: '0501' + '00'.repeat(8) + '00000008' + 'ab'.repeat(32) + '02' + '11'.repeat(32) + '00000000' });
      } };
    };
    const entry = (n, amount) => ({ n, data: '02' + '22'.repeat(32) + '33'.repeat(64), piece: { keyset: '00'.repeat(8), amount, nonce: String(n).repeat(64).slice(0, 64), C: '02' + '22'.repeat(32), date: 0 } });
    const added = (out) => out.reduce((s, x) => s + (x && !x.gone && x.piece ? x.piece.amount : 0), 0);
    // 7a the second of a pair refused for want of room (6A84): the first counted as on, the second left owed
    const a = fake({ 1: 'owed', 2: 'owed' }, 1);
    const outA = await H.W._cardFastMany(a, [entry(1, 16), entry(2, 8)]);
    ok(outA[0] && outA[0].piece && !outA[0].gone && outA[1] === null && added(outA) === 16,
      '7a a pair whose second entry is refused 6A84: the first is counted on (16), the second left owed', JSON.stringify({ out: outA.map((x) => x && (x.gone ? 'gone' : x.place)), added: added(outA) }));
    // 7b the second refused 6A94 (its piece on the card already): the first went on and is counted, not taken as done with
    const b = fake({ 1: 'owed', 2: 'on' }, 5);
    const outB = await H.W._cardFastMany(b, [entry(1, 16), entry(2, 8)]);
    ok(outB[0] && outB[0].piece && !outB[0].gone && outB[1] && outB[1].gone && added(outB) === 16,
      '7b a pair refused 6A94 at its second entry: the first is counted on (16)', JSON.stringify({ out: outB.map((x) => x && (x.gone ? 'gone' : x.place)), added: added(outB) }));
    // 7c the second refused 6A88 (done with already): the same
    const c7 = fake({ 1: 'owed', 2: 'done' }, 5);
    const outC = await H.W._cardFastMany(c7, [entry(1, 16), entry(2, 8)]);
    ok(outC[0] && outC[0].piece && !outC[0].gone && outC[1] && outC[1].gone && added(outC) === 16,
      '7c a pair refused 6A88 at its second entry: the first is counted on (16)', JSON.stringify({ out: outC.map((x) => x && (x.gone ? 'gone' : x.place)), added: added(outC) }));
    // 7d the first refused 6A94: the second, never reached, goes on alone and is counted; the first is done with
    const d = fake({ 1: 'on', 2: 'owed' }, 5);
    const outD = await H.W._cardFastMany(d, [entry(1, 16), entry(2, 8)]);
    ok(outD[0] && outD[0].gone && outD[1] && outD[1].piece && added(outD) === 8,
      '7d a pair refused 6A94 at its first entry: the second goes on alone (8), the first is done with', JSON.stringify({ out: outD.map((x) => x && (x.gone ? 'gone' : x.place)), added: added(outD) }));
  }
  console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
