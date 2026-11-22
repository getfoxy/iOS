'use strict';
/* flashcard-pickup.js — the pickup order (the keeper, 2026-11-21): the mint is never asked while a card is held.
 *
 *     node tests/flashcard-pickup.js
 *
 * A card owed change an earlier payment left (a till that paid from it and never handed the change back): a later till's paying tap
 * reads the card's openings (GET_CHANGE) and asks the mint for them only once the card is let go; what the mint signed is kept as owed
 * to the card (`fetched`), and the next tap writes it. A payment the card is short of where the waiting change would cover it: the first
 * tap reads and is refused, the phone fetches the change with no card held, and the second tap writes ALL of it (LOAD_CHANGE) and then
 * pays (BEGIN, SIGN) in the same tap. Change the mint has not signed yet is refused in words that say so. And the owner's read: no wait
 * for the mint while the card is held (CARD_FETCH_WAIT 0), an answer in hand written at once and a later one at the next tap. */
const { funded, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');
const { makeCard } = require('./flashcard-card');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.stack) || String(e)); } };
const WORDS3 = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const pending = (card) => card.state.openings.filter((x) => x.state === 'pending');
const count = (card, ins) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins).length;
const restores = (c) => c.mint.posted.filter((p) => p.path === '/v1/restore');
const dies = (c) => c.storage.setItem('foxy.flashcard.owed', '[]');

/* The owner (H), a till that paid from the card and kept its change (R), another till (T), and a card of `version` set up by H with
 * 2,000 on it (1024 512 256 128 64 16). R is paid 1,000: the card takes the 1024 and is owed 24 back, which R keeps (`posted`: R's swap
 * reaches the mint; otherwise it never does), and then R's phone dies. */
async function world(version, posted) {
  const H = await funded({}, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const T = await funded({ sharedMint: H.mint, words: WORDS3 }, 0);
  const card = makeCard(Object.assign({ window: H.window }, version ? { version } : {}));
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await binaryLoad(H, card, 2000, { pin: '1234' });
  card.tap();
  if (!posted) R.fate = (m) => (/\/v1\/swap$/.test(String(m.url || '')) ? '0\n' : null);
  await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then(() => null, () => null);
  R.fate = null;
  dies(R);
  return { H, R, T, card };
}

(async () => {
  for (const version of ['3.0', '3.1']) {
    await section('short balance covered by the waiting change, a ' + version + ' card', async () => {
      const { T, card } = await world(version, true);
      ok(card.balance() === 976 && pending(card).length === 2, 'the card holds 976 and is owed 24 in two openings', card.balance() + ', ' + pending(card).length);
      card.tap();
      const n0 = restores(T).length;
      let askedHeld = false;
      T.fate = (m) => { if (/\/v1\/restore$/.test(String(m.url || ''))) askedHeld = true; return null; };
      const first = await T.W.cardPay(card, { sats: 990, pin: '1234' }).then(() => null, (e) => e);
      T.fate = null;
      ok(first && first.card === 'not-enough' && first.waiting && first.waiting.ask.length === 2 && first.waiting.amount === 24 && restores(T).length === n0 && !askedHeld,
         'tap 1: 990 is more than the 976 on the card: refused, its openings read in the tap, and the mint not asked', first && (first.card + ' ' + JSON.stringify(first.waiting && { n: first.waiting.ask.length, amount: first.waiting.amount })));
      const got = await T.W.cardPickupFetch(first.waiting);
      ok(got.amount === 24 && got.unmade === 0 && restores(T).length === n0 + 1 && T.W.cardInHand(first.waiting.card.key) === 24,
         'with the card gone, the phone fetches the 24 from the mint and holds it for the card', JSON.stringify(got));
      card.tap();
      card.sent.length = 0;
      const paid = await T.W.cardPickupPay(card, { sats: 990, pin: '1234' }).then((r) => r, (e) => ({ no: e }));
      const cmds = card.sent.map((a) => a.slice(2, 4));
      const lastLoad = cmds.lastIndexOf('27'), firstBegin = cmds.indexOf('22'), sign = cmds.lastIndexOf('24');
      ok(!paid.no && paid.sats === 990 && paid.picked && paid.picked.amount === 24 && count(card, '27') === 2 && lastLoad >= 0 && firstBegin > lastLoad && sign > firstBegin,
         'tap 2: all the waiting change written (LOAD_CHANGE twice), then the payment (BEGIN, SIGN) in the same tap', (paid.no ? String(paid.no.message) + ' ' : '') + cmds.join(' '));
      const fetchedLeft = JSON.parse(T.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.fetched);
      ok(fetchedLeft.length === 0, 'nothing of the 24 is still held for the card', fetchedLeft.length + ' fetched row(s) left');
      await settle();
    });
  }

  await section('change the till has not posted: refused in words that say so', async () => {
    const { T, card } = await world('3.1', false);
    card.tap();
    const first = await T.W.cardPay(card, { sats: 990, pin: '1234' }).then(() => null, (e) => e);
    ok(first && first.card === 'not-enough' && first.waiting, 'refused for want of money, with the change waiting named', first && first.card);
    const got = await T.W.cardPickupFetch(first.waiting);
    ok(got.amount === 0 && got.unmade === 2 && got.unmadeAmount === 24, 'the mint has signed none of it: nothing in hand, 24 not made yet', JSON.stringify(got));
    const { appOn } = require('./flashcard-ui-kit');
    const a = appOn(T, { screen: 'flashcard', stack: ['home'] });
    const words = a.fcPickupLater(2400, 'usd');
    ok(words === 'Not enough on this card. $24.00 of change is still waiting from an earlier payment. It can be added once that payment’s phone is back online.',
       'the refusal says what is waiting and when it can be added', words);
    ok(a.FC_PICKUP_WORDS === 'Picking up your waiting change.' && a.FC_CHANGE_WAITING_TILE === 'Change waiting for your card. Tap it to add.', 'and the words while it is fetched, and on MY CARDS');
    await settle();
  });

  await section('a paying tap that covers itself picks the waiting change up after the card is gone', async () => {
    const { T, card } = await world('3.1', true);
    card.tap();
    const paid = await T.W.cardPay(card, { sats: 100, pin: '1234' }).then((r) => r, (e) => ({ no: e }));
    ok(!paid.no && paid.sats === 100 && paid.pickup && typeof paid.pickup.then === 'function', 'paid, with the waiting change asked of the mint after the tap', paid.no ? String(paid.no.message) : '');
    const p = await paid.pickup;
    ok(p.amount === 24, 'the mint’s answer is in hand for the card: 24', JSON.stringify(p));
    const before = card.balance();
    card.tap();
    const wrote = await T.W.cardWrite(card, { change: true }).then((r) => r, (e) => ({ no: e }));
    ok(!wrote.no && card.balance() >= before + 24, 'the change tap writes it, with the payment’s own change where it has some', (wrote.no ? String(wrote.no.message) + ' ' : '') + before + ' -> ' + card.balance());
    await settle();
  });

  await section('the owner’s read never waits for the mint with the card held', async () => {
    const { H, card } = await world('3.1', true);
    H.W._cardFetchWait = -1;   // the default, CARD_FETCH_WAIT, which is 0
    const real = H.W._scanResult.bind(H.W);
    const held = [];
    H.fate = (m) => { if (/\/v1\/restore$/.test(String(m.url || ''))) held.push(m.id); return null; };
    H.W._scanResult = (id, text, err) => { if (held.indexOf(id) >= 0) { held.push([id, text, err]); return undefined; } return real(id, text, err); };
    card.tap();
    const t0 = Date.now();
    const seen = await H.W.cardLook(card, { mine: true, change: true });
    const took = Date.now() - t0;
    H.W._scanResult = real; H.fate = null;
    held.filter((x) => Array.isArray(x)).forEach((x) => real(x[0], x[1], x[2]));
    ok(seen.owes && seen.owes.wrote === 0 && seen.owes.later && took < 2000, 'a mint that has not answered: the tap ends at once, nothing written, the answer kept for later', took + ' ms');
    await seen.owes.later;
    await settle();
    card.tap();
    const next = await H.W.cardLook(card, { mine: true, change: true });
    ok(next.owes && next.owes.wrote === 24 && card.balance() === 1000, 'and the next tap writes it from what is in hand', JSON.stringify(next.owes && next.owes.parts));
    await settle();
  });

  await section('one row for each output owed to a card: a payment’s own change and an earlier payment’s, the swap slow, the mint asked ahead mid-flight', async () => {
    const { T, card } = await world('3.1', true);
    const before = pending(card).map((x) => x.nonce);
    card.tap();
    // the swap's answer late: the mint does what it asks, and the phone hears it after the change has been asked for ahead
    T.hang = (m) => ({ reach: true, answerAfter: 300 });
    const paid = await T.W.cardPay(card, { sats: 100, pin: '1234' }).then((r) => r, (e) => ({ no: e }));
    T.hang = null;
    const own = pending(card).filter((x) => before.indexOf(x.nonce) < 0);
    const ownSats = own.reduce((n, x) => n + x.amount, 0);
    ok(!paid.no && paid.sats === 100 && ownSats === 28, 'paid 100 from a 128, the card making 28 of change of its own', (paid.no ? String(paid.no.message) + ' ' : '') + ownSats);
    const p = await paid.pickup;
    ok(p && p.amount === 24 && p.unmade === 0 && p.unmadeAmount === 0, 'what was asked of the mint is the earlier payment’s 24 alone, and this payment’s own is never counted as not made', JSON.stringify(p));
    await T.W.cardChangeAhead();
    await new Promise((r) => setTimeout(r, 500));
    await settle();
    const rows = JSON.parse(T.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card && Array.isArray(r.blind));
    const outs = rows.reduce((all, r) => all.concat(r.blind.map((b) => String(b.B_).toLowerCase())), []);
    ok(outs.length === new Set(outs).size && outs.length === 2 + own.length, 'exactly one row for each output owed to the card, by its blinded message (the 24’s two and the 28’s own)', outs.length + ' outputs, ' + new Set(outs).size + ' distinct');
    ok(T.W.cardInHand(rows[0] && rows[0].card) === 52, 'and the phone holds 52 for the card’s next tap', String(T.W.cardInHand(rows[0] && rows[0].card)));
    await settle();
  });

  await section('a payment whose swap answer was lost, picked up at the card\u2019s next tap, then settled: still one row for each output', async () => {
    const H = await funded({}, 9000);
    const P = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const card = makeCard({ window: H.window, version: '3.1' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await binaryLoad(H, card, 2000, { pin: '1234' });
    card.tap();
    // P's swap reaches the mint and its answer is lost, and the mint cannot be asked again for now
    P.hang = () => ({ reach: true, failAfter: 50 });
    P.fate = (m) => (/\/v1\/(restore|checkstate)$/.test(String(m.url || '')) ? '500\n{"detail":"down"}' : null);
    const first = await P.W.cardPay(card, { sats: 1000, pin: '1234' }).then(() => null, (e) => e);
    P.hang = null;
    await settle();
    ok(first && first.card === 'waiting', 'the first payment waits for the mint’s answer', first && first.card);
    // the card taps P again: its 24 of change is picked up with the card gone and filed under the pickup's own name
    P.fate = (m) => (/\/v1\/checkstate$/.test(String(m.url || '')) ? '500\n{"detail":"down"}' : null);
    card.tap();
    const second = await P.W.cardPay(card, { sats: 50, pin: '1234' }).then((r) => r, (e) => ({ no: e }));
    const p = second.pickup ? await second.pickup : null;
    await settle();
    const owed = () => JSON.parse(P.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && Array.isArray(r.blind));
    ok(!second.no && p && p.amount === 24 && owed().some((r) => /^fetch-/.test(r.id)), 'paid 50, with the earlier 24 filed by the pickup', second.no ? String(second.no.message) : JSON.stringify(p));
    // the mint back: the lost swap is settled and the card's own change of it filed again from the mint (`cardChangeOwe`)
    P.fate = null;
    await P.W.cardSettle();
    await P.W.cardDueRetry();
    await settle();
    const outs = owed().reduce((all, r) => all.concat(r.blind.map((b) => String(b.B_).toLowerCase())), []);
    ok(outs.length === new Set(outs).size && outs.length === 5, 'one row for each output owed to the card: the 24’s two, filed once, and the 14’s three', outs.length + ' outputs, ' + new Set(outs).size + ' distinct: ' + owed().map((r) => r.id + ':' + r.blind.length).join(' '));
    ok(P.W.cardInHand(card.key) === 38, 'and the phone holds 38 for the card, not 62', String(P.W.cardInHand(card.key)));
    await settle();
  });

  await section('a paying tap held to another card asks it nothing more: no GET_CHANGE', async () => {
    const { T, card } = await world('3.1', true);
    card.tap();
    card.sent.length = 0;
    const e = await T.W.cardPay(card, { sats: 100, pin: '1234', only: '02' + '11'.repeat(32) }).then(() => null, (x) => x);
    ok(e && e.card === 'wrong-card' && count(card, '19') === 0 && count(card, '40') === 0, 'refused as another card, before GET_CHANGE or the PIN', (e && e.card) + ' ' + card.sent.map((a) => a.slice(2, 4)).join(' '));
    await settle();
  });

  await section('a wait for no card held is not for ever', async () => {
    const T = await funded({}, 0);
    const link = {};
    const let_go = T.W._cardHoldFor(link);
    let ran = false;
    const e = await T.W._cardWhenFree(() => { ran = true; }, 50).then(() => null, (x) => x);
    ok(e && e.card === 'busy' && !ran, 'a link held past the wait: refused as busy, and what waited never runs', e && e.card);
    let_go();
    await new Promise((r) => setTimeout(r, 20));
    ok(!ran, 'nor once the link is let go after');
    const v = await T.W._cardWhenFree(() => 7, 50);
    ok(v === 7, 'and with none held it runs at once');
  });

  await section('no loop: a pickup that put nothing on is followed by the not-enough words, and what cannot go on is not counted as in hand', async () => {
    const T = await funded({}, 0);
    const { appOn } = require('./flashcard-ui-kit');
    const a = appOn(T, { screen: 'flashcard', stack: ['home'] });
    const e = { card: 'not-enough', cardUnit: 'usd', waiting: { card: { key: 'k1' }, amount: 2400, here: 0, ask: [] } };
    let picks = 0, reruns = 0, answers = [];
    a.fcPickupShort = (err, again) => { picks += 1; again(); };
    const rerun = () => { reruns += 1; answers.push(a.fcPickupOnShort(e, rerun)); };
    answers.push(a.fcPickupOnShort(e, rerun));
    ok(picks === 1 && reruns === 1 && answers.join() === 'refused,picking' && a._fcPickupTried === null,
       'one pickup, one second tap, then the refusal: never a third', JSON.stringify({ picks, reruns, answers }));
    // a row of the card's change that needs the PIN (a till's key), or one answered written already: not in hand for a pickup
    T.storage.setItem('foxy.flashcard.owed', JSON.stringify([{ id: 'fetch-x', card: 'k2', kind: 'change', fetched: true, unit: 'sat', sats: 30, amount: 30,
      blind: [{ amount: 10, B_: '02' + 'aa'.repeat(32) }, { amount: 8, B_: '02' + 'bb'.repeat(32), why: 'key' }, { amount: 12, B_: '02' + 'cc'.repeat(32), written: 'ab' }] }]));
    ok(T.W.cardInHand('k2') === 10, 'cardInHand counts only what a pickup can put on: not a till’s key, not one answered written', String(T.W.cardInHand('k2')));
  });

  await section('asked ahead one card at a time, and not again at every screen', async () => {
    const { H, card } = await world('3.1', true);
    H.W._cardFetchWait = 0;
    H.W._cardAheadGap = 0;
    // a read whose mint has not answered: the openings are noted for the mint to be asked ahead of the next tap
    H.fate = (m) => (/\/v1\/restore$/.test(String(m.url || '')) ? '500\n{"detail":"down"}' : null);
    card.tap();
    const look = await H.W.cardLook(card, { mine: true, change: true });
    if (look.owes && look.owes.later) await look.owes.later.catch(() => null);
    await settle();
    H.fate = null;
    const n0 = restores(H).length;
    const first = await H.W.cardChangeAhead();
    const second = await H.W.cardChangeAhead();
    ok(first === 1 && second === 0 && restores(H).length === n0 + 1, 'asked ahead once for the card, and not again straight after (at most every ten minutes)', [first, second, restores(H).length - n0].join());
    await settle();
  });

  await section('the owner\u2019s read with change and a pickup it holds already: one row for each output across both stores (re-review LOW 3)', async () => {
    const { H, T, card } = await world('3.1', true);
    // the 24 picked up for the card as a phone away from its mint keeps it (`cardPickupAsk`): here another phone's, copied to the owner's
    card.tap();
    await T.W.cardLook(card);
    await T.W._cardPickupRun();
    await settle();
    const kept = JSON.parse(T.storage.getItem('foxy.flashcard.pickup') || '[]');
    H.storage.setItem('foxy.flashcard.pickup', JSON.stringify(kept));
    ok(H.W.cardPickupWaiting(card.key).amount === 24, 'the owner\u2019s phone holds the 24 as picked up for the card', JSON.stringify(H.W.cardPickupWaiting(card.key)));
    const n0 = restores(H).length;
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true, change: true });
    await settle();
    const owedB = JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => r && r.card === card.key && Array.isArray(r.blind))
      .reduce((all, r) => all.concat(r.blind.map((b) => String(b.B_).toLowerCase())), []);
    const pickB = JSON.parse(H.storage.getItem('foxy.flashcard.pickup') || '[]').filter((r) => r && r.card === card.key)
      .reduce((all, r) => all.concat(r.blind.map((b) => String(b.B_).toLowerCase())), []);
    const both = owedB.filter((b) => pickB.indexOf(b) >= 0);
    ok(restores(H).length === n0 && both.length === 0 && card.balance() === 1000 && H.W.cardPickupWaiting(card.key).amount === 0 && H.W.cardInHand(card.key) === 0,
       'the read asks the mint nothing more, files nothing twice, and the 24 goes on from the pickup',
       JSON.stringify({ asked: restores(H).length - n0, both: both.length, owed: owedB.length, pick: pickB.length, card: card.balance(), owes: seen.owes && seen.owes.parts }));
    await settle();
  });

  console.log('\n' + (failed ? failed + ' flashcard-pickup check(s) failed' : 'all flashcard-pickup checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
