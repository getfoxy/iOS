'use strict';
/* flashcard-cashier.js — a card pays a cashier's till (the keeper, 2026-12-04).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/flashcard-cashier.js
 *
 * Three phones at one mint and a card: a keeper who makes a CASHIER CODE, a cashier who works the till by it, and a holder who
 * loads the card. The card pays the cashier's request; the swap of its pieces makes ecash locked to the sale's key and nothing
 * the cashier can spend (08a-flashcard.js `cardKeeperPrepare`), which goes into the cashier's outbox and to the keeper over a
 * relay (08d-till.js `tillKeeperFile`), as the till's other payments do. The keeper takes it in and spends it. The cashier's
 * pile stays at 0 throughout, and so it does where the mint's answer is lost and Foxy is launched again on the cashier's
 * storage: the swap's record finds the outputs by their blinded messages and files them for the keeper, once.
 *
 * The cashier's books are not judged by the harness: its till rows are the keeper's money (`forKeeper`), as in till-wallet.js.
 */
const { funded, newCard, binaryLoad, settle, page, MINT, MINT2 } = require('./flashcard-kit');
const { noBooks } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('timed out'), ms || 20000))]);
const snap = (storage) => { const o = {}; for (let i = 0; i < storage.length; i++) { const k = storage.key(i); o[k] = storage.getItem(k); } return o; };

const KEEPER = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const CASHIER = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const HOLDER = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';

/* The phone's side of a till: its Nostr keys and the relays (FoxyBridge+Till.swift), as tests/till-wallet.js stubs them. What goes
 * over a relay is kept (`relay`) and handed to the keeper as the phone would hand it (`_tillArrived`). */
let relay = [];
const tillBridge = (w, m, answer) => {
  if (m.action === 'tillKeyMake') {
    const tail = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.split('').sort(() => Math.random() - 0.5).join('');
    answer('nprofile1' + tail + tail);
    return null;
  }
  if (m.action === 'tillKeyDrop' || m.action === 'tillInboxClose') { answer('ok'); return null; }
  if (m.action === 'tillInboxOpen') { answer(String((m.ids || []).length)); return null; }
  if (m.action === 'nostrSend') { relay.push({ target: m.target, body: m.body }); answer('2'); return null; }
  return undefined;
};
const store = (c, k, d) => { try { const v = JSON.parse(c.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const outbox = (c) => store(c, 'foxy.till.outbox', []);
const lockOf = (pr) => { try { return JSON.parse(pr.secret)[1].data; } catch (e) { return ''; } };
const deliveriesOf = (passId) => relay.filter((r) => { try { return String(JSON.parse(r.body).id || '').indexOf('till:' + passId + ':') === 0; } catch (e) { return false; } });
/* Money onto a card as one piece (a made-up drawer, as tests/flashcard-change-tap.js loads it): a payment of 1 from it leaves 1,023 of
 * change, eight pieces of which the card makes itself and the rest (a tail of 3) the till makes. */
async function onePiece(ctx, card, sats, pin) {
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  const u = seen.record.unit === 'usd' ? 'usd' : 'sat';
  const units = Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) });
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, { pin });
}
const TILLNONCE = /^[0-9a-f]{32}$/;
const tokProofs = (W, t) => { try { return W.tokenInfo(t).proofs || []; } catch (e) { return []; } };

(async () => {
  const K = await funded({ words: KEEPER, bridge: tillBridge }, 0);
  const H = await funded({ sharedMint: K.mint, words: HOLDER, bridge: tillBridge }, 9000);
  const C = await funded({ sharedMint: K.mint, words: CASHIER, bridge: tillBridge }, 0);
  noBooks(C, 'a cashier’s till rows are the keeper’s money (forKeeper)');
  K.W._tillRetryMs = 40;
  C.W._tillRetryMs = 40;
  // (the second asking of a swap left for the suite's own lost answers: never sent behind them here)
  C.W._cardSwapAgainMs = 600000;

  const made = await K.W.tillPassMake();
  const pass = K.W.tillDecode(made.text);
  ok(!!pass && !!pass.lock, 'the keeper makes a cashier code', JSON.stringify(pass || {}).slice(0, 80));
  await C.W.tillJoin(made.text);
  ok(!!C.W.tillCashier() && C.W.tillCashier().pass.id === pass.id, 'the cashier works the till by it');

  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 4000, { pin: '1234' });
  const onCard0 = card.balance();
  ok(onCard0 === 4000, 'the holder’s card holds 4,000 sats', String(onCard0));

  /* ---- 1: a card pays the cashier's request, with change the card makes ------------------------------------------------------------- */
  {
    const req = C.W.decodeRequest(C.W.paymentRequest(1000, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const open = store(C, 'foxy.req.open', {})[req.id] || {};
    ok(!!req.id && !!open.tillLock, 'the cashier’s request is open, locked to a sale key of the keeper’s', JSON.stringify({ id: req.id, lock: open.tillLock }));
    card.tap();
    const steps = [];
    const paid = await C.W.cardPay(card, { sats: 1000, pin: '1234', tillReq: req.id, on: (s) => steps.push(s) }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(paid && paid.amount === 1000 && !paid.refused, 'a card pays the cashier’s till 1,000 sats', JSON.stringify(paid));
    ok((await C.W.balanceSats()) === 0, 'the cashier’s pile stays at 0', String(await C.W.balanceSats()));
    ok(card.balance() === onCard0 - 1000 - ((paid && paid.change && paid.change.sats) || 0), 'the card is charged the price, its change owed to it', String(card.balance()));
    const rows = outbox(C);
    const row = rows.find((r) => r.hash === (paid && paid.hash)) || {};
    ok(rows.length === 1 && row.amount === 1000 && row.unit === 'sat' && row.passId === pass.id && row.nonce === open.tillNonce && !row.notSale,
      'one outbox row for the keeper: 1,000 sats, the sale’s nonce, a sale', JSON.stringify(rows.map((r) => ({ a: r.amount, n: r.nonce, ns: r.notSale }))));
    ok((row.proofs || []).length > 0 && row.proofs.every((p) => lockOf(p).toLowerCase() === String(open.tillLock).toLowerCase()),
      'every piece of it locked to the sale’s key', JSON.stringify((row.proofs || []).map(lockOf)).slice(0, 120));
    const hist = (C.W.tillSession ? C.W.tillSession() : []).filter((e) => e && e.hash === (paid && paid.hash));
    ok(hist.length === 1 && hist[0].forKeeper === true && hist[0].till === true && hist[0].who === 'cashier' && hist[0].sats === 1000,
      'one history row, the till’s, the keeper’s money', JSON.stringify(hist));
    ok(!(req.id in store(C, 'foxy.req.open', {})), 'the request it paid is closed');
    const owed = C.W.cardOwed();
    ok(owed.every((r) => r.kind === 'change'), 'what the cashier holds of the card’s is its own change, owed to it', JSON.stringify(owed.map((r) => r.kind)));
    if (owed.length) {
      card.tap();
      await C.W.cardWrite(card, { pin: '1234' }).then(null, () => null);
      ok(card.balance() === onCard0 - 1000 && C.W.cardOwed().length === 0 && (await C.W.balanceSats()) === 0,
        'the next tap writes the card’s change; the cashier’s pile still 0', JSON.stringify({ card: card.balance(), owed: C.W.cardOwed().length }));
    }
    ok(await until(() => deliveriesOf(pass.id).length >= 1, 5000), 'it is sent to the keeper over a relay');
    const k0 = await K.W.balanceSats();
    const body = deliveriesOf(pass.id)[0].body;
    const took = await K.W._tillArrived(pass.id, body);
    ok(took === 'taken' && (await K.W.balanceSats()) === k0 + 1000, 'the keeper takes it into its own pile', took + ' ' + (await K.W.balanceSats()));
    ok((await K.W._tillArrived(pass.id, body)) === 'seen' && (await K.W.balanceSats()) === k0 + 1000, 'once');
    const spent = await K.W.sendToken(600, { unit: 'sat' }).then((x) => x, (e) => ({ refused: e && e.message }));
    ok(spent && spent.token && (await K.W.balanceSats()) === k0 + 400, 'and spends it', JSON.stringify(spent && spent.refused));
    await until(() => outbox(C).every((r) => r.sentAt), 3000);
    ok(outbox(C).every((r) => r.sentAt), 'the cashier’s outbox row is marked sent');
  }

  /* ---- 2: a card payment at a cashier's till that names no request of its code: the card is asked nothing ------------------------------- */
  {
    const before = card.balance();
    card.tap();
    const r = await C.W.cardPay(card, { sats: 500, pin: '1234' }).then((x) => ({ paid: x.amount }), (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(!!r.refused && card.balance() === before && (await C.W.balanceSats()) === 0, 'with no request named, nothing is asked of the card and nothing taken', JSON.stringify(r));
    const req = C.W.decodeRequest(C.W.paymentRequest(500, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    card.tap();
    const bad = await C.W.cardPay(card, { sats: 500, pin: '1234', tillReq: req.id, holdFor: true, only: card.key }).then((x) => ({ paid: x.amount }), (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(!!bad.refused && card.balance() === before && (await C.W.balanceSats()) === 0, 'nor a hold for a payment out of the cashier’s phone', JSON.stringify(bad));
  }

  /* ---- 3: the mint's answer lost mid-swap, Foxy killed and launched again on the cashier's storage ------------------------------------- */
  {
    relay = [];
    const req = C.W.decodeRequest(C.W.paymentRequest(700, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const before = card.balance();
    let reached = 0;
    // the swap reaches the mint and is made; its answer never comes (the page is killed with it out)
    C.hang = () => { reached += 1; return { reach: true }; };
    card.tap();
    const first = await Promise.race([C.W.cardPay(card, { sats: 700, pin: '1234', tillReq: req.id }).then((x) => ({ paid: x.amount }), (e) => ({ refused: e && e.card })),
      wait(1500).then(() => ({ out: true }))]);
    ok(first.out && reached >= 1 && card.balance() < before, 'the card signed, the swap reached the mint and its answer is out', JSON.stringify({ first, reached }));
    ok((await C.W.balanceSats()) === 0 && outbox(C).filter((r) => r.amount === 700).length === 0, 'nothing filed yet, and nothing in the cashier’s pile');
    const kept = snap(C.storage);
    // Foxy launched again on the storage as it was, the same phone (its keychain)
    const C2 = await funded({ sharedMint: K.mint, phone: C.phone, words: CASHIER, storage: kept, bridge: tillBridge }, 0);
    noBooks(C2, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    C2.W._tillRetryMs = 40;
    ok(!!C2.W.tillCashier(), 'the relaunched phone still works the till');
    await within(Promise.resolve(C2.W.recoverSwaps()).then(() => null, () => null), 30000);
    await within(Promise.resolve(C2.W.cardSettle()).then(() => null, () => null), 30000);
    await settle();
    const rows = outbox(C2).filter((r) => r.amount === 700);
    ok(rows.length === 1 && rows[0].proofs.every((p) => lockOf(p).toLowerCase() === String((store(C, 'foxy.req.open', {})[req.id] || {}).tillLock || lockOf(rows[0].proofs[0])).toLowerCase()),
      'the swap’s record finds the outputs by their blinded messages: filed for the keeper, once', JSON.stringify(outbox(C2).map((r) => r.amount)));
    ok((await C2.W.balanceSats()) === 0, 'the cashier’s pile stays at 0 after the recovery', String(await C2.W.balanceSats()));
    ok(C2.W.cardTaken().length === 0, 'and the card’s row is finished as paid', JSON.stringify(C2.W.cardTaken().map((r) => r.id)));
    // asked again: nothing more is filed
    await within(Promise.resolve(C2.W.recoverSwaps()).then(() => null, () => null), 30000);
    await within(Promise.resolve(C2.W.cardSettle()).then(() => null, () => null), 30000);
    ok(outbox(C2).filter((r) => r.amount === 700).length === 1 && (await C2.W.balanceSats()) === 0, 'asked again, nothing is filed twice');
    ok(await until(() => deliveriesOf(pass.id).length >= 1, 5000), 'it is sent to the keeper');
    const k0 = await K.W.balanceSats();
    const bodies = deliveriesOf(pass.id).map((d) => d.body);
    const said = [];
    for (const b of bodies) said.push(await K.W._tillArrived(pass.id, b));
    ok((await K.W.balanceSats()) === k0 + 700 && said.filter((x) => x === 'taken').length === 1, 'the keeper gets the 700 sats once', JSON.stringify({ said, k: (await K.W.balanceSats()) - k0 }));
    C.hang = null;
  }

  /* ---- 4: a pile write never takes pieces locked to a sale key this cashier issued ------------------------------------------------------ */
  {
    const req = C.W.decodeRequest(C.W.paymentRequest(64, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const lockTo = req.lockTo || (store(C, 'foxy.req.open', {})[req.id] || {}).tillLock;
    const tok = await H.W.sendToken(64, { unit: 'sat', lockTo });
    const proofs = H.W.tokenInfo(tok.token).proofs;
    const n0 = outbox(C).length;
    let threw = '';
    let hooked = null;
    try { hooked = C.W._tillPileAdd(proofs); } catch (e) { threw = e.message; }
    {
      ok(hooked === true && !threw && (await C.W.balanceSats()) === 0 && outbox(C).length === n0 + 1, 'pieces locked to the keeper on their way into the pile go to the outbox instead', JSON.stringify({ threw, n: outbox(C).length - n0 }));
    }
  }

  /* ---- 5: a brand-new card at the cashier's request: its holder sets it up at the till, it is loaded, and it pays the till ------------ */
  {
    relay = [];
    const fresh = newCard(H);
    const nOut5 = outbox(C).length;
    const req = C.W.decodeRequest(C.W.paymentRequest(300, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    fresh.tap();
    const first = await C.W.cardPay(fresh, { sats: 300, tillReq: req.id }).then((x) => ({ paid: x.amount }), (e) => ({ refused: e && e.card, fresh: !!(e && e.fresh) }));
    ok(!!first.refused && first.fresh && (await C.W.balanceSats()) === 0, 'a new card tapped to pay the cashier: nothing taken, and it is said to be new', JSON.stringify(first));
    fresh.tap();
    const set = await C.W.cardSetUpFor(fresh, { pin: '2468', noPin: 0 }).then((x) => x, (e) => ({ refused: e && e.card }));
    ok(set && !set.refused && !fresh.state.owner && fresh.state.pinState === 1, 'the cashier’s till sets it up for its holder: a PIN, no owner', JSON.stringify({ refused: set && set.refused, owner: fresh.state.owner }));
    ok((await C.W.balanceSats()) === 0 && outbox(C).length === nOut5, 'and the cashier’s phone holds nothing for it');
    // (the holder's phone learns the card's keys under its PIN first, as ADD FUNDS asks them of a card it is not the owner of)
    fresh.tap();
    const seen5 = await H.W.cardLook(fresh);
    await H.W.cardKeysAsk(fresh, seen5, '2468');
    await H.W.cardPrepare(seen5, 800);
    fresh.tap();
    await H.W.cardWrite(fresh, { pin: '2468' });
    ok(fresh.balance() === 800, 'money goes on it (here from the holder’s own phone)', String(fresh.balance()));
    fresh.tap();
    const paid = await C.W.cardPay(fresh, { sats: 300, pin: '2468', tillReq: req.id }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(paid && paid.amount === 300 && (await C.W.balanceSats()) === 0, 'and it pays the same request at the cashier’s till; the cashier’s pile 0', JSON.stringify(paid));
    const row = outbox(C).find((r) => r.hash === (paid && paid.hash)) || {};
    ok(row.amount === 300 && !row.notSale, 'into the outbox, for the keeper, as a sale', JSON.stringify({ a: row.amount, ns: row.notSale }));
    ok(await until(() => deliveriesOf(pass.id).length >= 1, 5000), 'sent to the keeper');
    const k0 = await K.W.balanceSats();
    const mine5 = new Set((row.proofs || []).map((p) => p.secret));
    for (const d of deliveriesOf(pass.id)) { if ((JSON.parse(d.body).proofs || []).some((p) => mine5.has(p.secret))) await K.W._tillArrived(pass.id, d.body); }
    ok((await K.W.balanceSats()) === k0 + 300, 'and the keeper has it', String((await K.W.balanceSats()) - k0));
  }

  /* ---- 6: a till in both, at a mint of two balances: a dollar card pays the sale's dollar half in cents, which stay cents ------------- */
  {
    relay = [];
    const PRICE = 100000;
    const K2 = await funded({ units: ['sat', 'usd'], words: KEEPER, bridge: tillBridge }, 0);
    const H2 = await funded({ units: ['sat', 'usd'], sharedMint: K2.mint, words: HOLDER, bridge: tillBridge }, 2000);
    await H2.W.claim((await H2.W.invoice(5000, '', { unit: 'usd' })).hash);
    const C2 = await funded({ units: ['sat', 'usd'], sharedMint: K2.mint, words: CASHIER, bridge: tillBridge }, 0);
    noBooks(C2, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    K2.W._tillRetryMs = 40; C2.W._tillRetryMs = 40;
    const made2 = await K2.W.tillPassMake({ unit: 'both' });
    const pass2 = K2.W.tillDecode(made2.text);
    await C2.W.tillJoin(made2.text);
    ok(pass2 && pass2.unit === 'both' && !!C2.W.tillCashier(), 'a cashier works a till in both', JSON.stringify(pass2 && pass2.unit));
    const dc = newCard(H2);
    await H2.W.cardSetUp(dc, { pin: '1234', unit: 'usd', price: PRICE });
    dc.tap();
    await H2.W.cardAdd(dc, { amount: 2000, unit: 'usd', pin: '1234', price: PRICE });
    ok(dc.balance() === 2000, 'a dollar card holds $20.00', String(dc.balance()));
    // the sale: 500 sats, and its other half, $0.50, paired with it as the app pairs them (12-receive.js `tillTwinRequest`)
    const mainText = C2.W.paymentRequest(500, { unit: 'sat', lockPub: pass2.lock, purpose: 'till' });
    const main = C2.W.decodeRequest(mainText) || {};
    const twin = C2.W.decodeRequest(C2.W.paymentRequest(50, { unit: 'usd', lockPub: pass2.lock, purpose: 'till', twin: String(mainText) })) || {};
    const twinLock = (store(C2, 'foxy.req.open', {})[twin.id] || {}).tillLock;
    dc.tap();
    const paid = await C2.W.cardPay(dc, { asks: [{ unit: 'usd', amount: 50 }, { unit: 'sat', amount: 500 }], pin: '1234', tillReq: main.id })
      .then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(paid && paid.unit === 'usd' && paid.amount === 50, 'the dollar card pays the sale in cents', JSON.stringify(paid));
    ok((await C2.W.balanceSats()) === 0 && (C2.W.balanceIn ? Number(C2.W.balanceIn('usd') || 0) === 0 : true), 'the cashier’s piles stay at 0, sats and dollars');
    const row = outbox(C2).find((r) => r.hash === (paid && paid.hash)) || {};
    ok(row.unit === 'usd' && row.amount === 50 && !row.notSale && (row.proofs || []).every((p) => lockOf(p).toLowerCase() === String(twinLock || '').toLowerCase()),
      'into the outbox as dollars, a sale, locked to the dollar half’s key', JSON.stringify({ u: row.unit, a: row.amount, ns: row.notSale }));
    const open2 = store(C2, 'foxy.req.open', {});
    const shut = (id) => !(id in open2) || !!(open2[id].closed || open2[id].twinPaid);
    ok(shut(main.id) && shut(twin.id), 'and both halves of the sale are closed', JSON.stringify(open2[main.id] ? { closed: open2[main.id].closed, twinPaid: open2[main.id].twinPaid } : 'gone'));
    ok(await until(() => deliveriesOf(pass2.id).length >= 1, 5000), 'sent to the keeper');
    for (const d of deliveriesOf(pass2.id)) await K2.W._tillArrived(pass2.id, d.body);
    const kRow = store(K2, 'foxy.cashu.log', []).find((e) => e && e.till === true && e.unit === 'usd') || {};
    ok(kRow.dir === 'in' && kRow.amount === 50, 'and the keeper has its cents', JSON.stringify(kRow));
  }


  /* ---- 7: change the till makes, at a cashier's till (the keeper, 2026-12-04: "a cashier till should work like a regular till"): the
   * card makes eight pieces of its change, and the till the rest in the same swap, locked to the card and owed to it; the price locked
   * to the keeper; nothing in the cashier's pile, before or after the change goes on. Fails on d19e85a2: the payment was not set out. ---- */
  {
    relay = [];
    const c7 = newCard(H);
    await H.W.cardSetUp(c7, { pin: '1234' });
    await onePiece(H, c7, 1024, '1234');
    ok(c7.balance() === 1024, 'a card of one 1,024 piece', String(c7.balance()));
    const req = C.W.decodeRequest(C.W.paymentRequest(1, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const lock7 = String((store(C, 'foxy.req.open', {})[req.id] || {}).tillLock || '').toLowerCase();
    const owed0 = C.W.cardOwed().length;
    c7.tap();
    const paid = await C.W.cardPay(c7, { sats: 1, pin: '1234', tillReq: req.id }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(paid && !paid.refused && paid.amount === 1 && paid.change && paid.change.sats === 1023,
      'the card pays 1 at the cashier’s till, and 1,023 of change is the card’s', JSON.stringify(paid));
    ok((await C.W.balanceSats()) === 0, 'the cashier’s pile stays at 0', String(await C.W.balanceSats()));
    const row = outbox(C).find((r) => r.hash === (paid && paid.hash)) || {};
    ok(row.amount === 1 && !row.notSale && (row.proofs || []).every((p) => lockOf(p).toLowerCase() === lock7),
      'the keeper’s: the price alone, locked to the sale’s key, a sale', JSON.stringify({ a: row.amount, ns: row.notSale }));
    const owed = C.W.cardOwed().filter((r) => r.card === c7.key);
    const tb = owed.filter((r) => r.tillBack);
    ok(owed.length > owed0 && owed.every((r) => r.kind === 'change') && owed.reduce((n, r) => n + r.sats, 0) === 1023,
      'owed to the card as change, all 1,023 of it', JSON.stringify(owed.map((r) => [r.kind, r.sats, !!r.tillBack])));
    ok(tb.length === 1 && tb[0].sats === 3 && tb[0].forHash === paid.hash
       && tokProofs(C.W, tb[0].token).every((p) => lockOf(p).toLowerCase() !== lock7 && lockOf(p).length === 66),
      'the till’s part (3) made in the same swap, locked to the card, never to the keeper', JSON.stringify(tb.map((r) => [r.sats, r.forHash])));
    c7.tap();
    const wrote = await C.W.cardWrite(c7, { pin: '1234' }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(c7.balance() === 1023 && C.W.cardOwed().filter((r) => r.card === c7.key).length === 0 && (await C.W.balanceSats()) === 0,
      'the next tap with the PIN puts all of it on; the cashier’s pile still 0', JSON.stringify({ card: c7.balance(), wrote: wrote && (wrote.sats || wrote.refused) }));
    ok(await until(() => deliveriesOf(pass.id).length >= 1, 5000), 'the price is sent to the keeper');
    const k0 = await K.W.balanceSats();
    for (const d of deliveriesOf(pass.id)) await K.W._tillArrived(pass.id, d.body);
    ok((await K.W.balanceSats()) === k0 + 1, 'and the keeper has the 1 sat, and nothing of the card’s change', String((await K.W.balanceSats()) - k0));
  }

  /* ---- 8: the same with the mint's answer lost and Foxy launched again: the recovery files the price for the keeper and the till's
   * part of the change for the card, once; the cashier's pile 0 throughout ------------------------------------------------------------ */
  {
    relay = [];
    const c8 = newCard(H);
    await H.W.cardSetUp(c8, { pin: '1234' });
    await onePiece(H, c8, 512, '1234');
    const req = C.W.decodeRequest(C.W.paymentRequest(1, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const lock8 = String((store(C, 'foxy.req.open', {})[req.id] || {}).tillLock || '').toLowerCase();
    let reached = 0;
    C.hang = () => { reached += 1; return { reach: true }; };
    c8.tap();
    const first = await Promise.race([C.W.cardPay(c8, { sats: 1, pin: '1234', tillReq: req.id }).then((x) => ({ paid: x.amount }), (e) => ({ refused: e && e.card })),
      wait(1500).then(() => ({ out: true }))]);
    ok(first.out && reached >= 1 && c8.balance() < 512, 'the card signed for 1 with 511 of change; the answer is out', JSON.stringify({ first, reached }));
    const kept = snap(C.storage);
    const C3 = await funded({ sharedMint: K.mint, phone: C.phone, words: CASHIER, storage: kept, bridge: tillBridge }, 0);
    noBooks(C3, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    C3.W._tillRetryMs = 40;
    C.hang = null;
    await within(Promise.resolve(C3.W.recoverSwaps()).then(() => null, () => null), 30000);
    await within(Promise.resolve(C3.W.cardSettle()).then(() => null, () => null), 30000);
    await settle();
    const rows = outbox(C3).filter((r) => (r.proofs || []).some((p) => lockOf(p).toLowerCase() === lock8));
    ok(rows.length === 1 && rows[0].amount === 1 && rows[0].proofs.every((p) => lockOf(p).toLowerCase() === lock8),
      'the recovery files the price for the keeper, once, and nothing else with it', JSON.stringify(rows.map((r) => r.amount)));
    const owed = C3.W.cardOwed().filter((r) => r.card === c8.key);
    ok(owed.filter((r) => r.tillBack).length === 1 && owed.reduce((n, r) => n + (r.sats || 0), 0) === 511,
      'and the till’s part of the change for the card, the card’s own beside it: 511 owed to it', JSON.stringify(owed.map((r) => [r.kind, r.sats, !!r.tillBack])));
    ok((await C3.W.balanceSats()) === 0, 'the cashier’s pile stays at 0 after the recovery', String(await C3.W.balanceSats()));
    await within(Promise.resolve(C3.W.recoverSwaps()).then(() => null, () => null), 30000);
    await within(Promise.resolve(C3.W.cardSettle()).then(() => null, () => null), 30000);
    ok(C3.W.cardOwed().filter((r) => r.card === c8.key && r.tillBack).length === 1 && (await C3.W.balanceSats()) === 0, 'asked again, nothing is owed twice');
    c8.tap();
    await C3.W.cardWrite(c8, { pin: '1234' }).then(null, () => null);
    /* (after a relaunch the change is dropped off for the card, as a keeper's till's is, and put on once the mint has said with no card
     * held that it is unspent: `cardHandOffFresh`, as the app asks it before the sheet) */
    await within(Promise.resolve(C3.W.cardHandOffFresh(c8.key)).then(() => null, () => null), 20000);
    if (C3.W.cardOwed().filter((r) => r.card === c8.key).length) { c8.tap(); await C3.W.cardWrite(c8, { pin: '1234' }).then(null, () => null); }
    ok(c8.balance() === 511 && C3.W.cardOwed().filter((r) => r.card === c8.key).length === 0 && (await C3.W.balanceSats()) === 0,
      'the next tap puts the 511 on the card; the cashier’s pile still 0', JSON.stringify({ card: c8.balance() }));
  }


  /* ---- 9: the red team of d19e85a2 (b32/REVIEW-cashier-card.md) -------------------------------------------------------------------- */
  {
    relay = [];
    const c9 = newCard(H);
    await H.W.cardSetUp(c9, { pin: '1234' });
    await binaryLoad(H, c9, 2000, { pin: '1234' });
    // M1 A: a figure that is not the request's price is never set out: the card asked nothing, nothing filed
    const reqA = C.W.decodeRequest(C.W.paymentRequest(300, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const n0 = outbox(C).length, b0 = c9.balance();
    c9.tap();
    const wrong = await C.W.cardPay(c9, { sats: 200, pin: '1234', tillReq: reqA.id }).then((x) => ({ paid: x.amount }), (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(!!wrong.refused && c9.balance() === b0 && outbox(C).length === n0 && (await C.W.balanceSats()) === 0,
      'M1: a card asked 200 for a sale of 300 is never set out: nothing taken, nothing filed', JSON.stringify(wrong));
    // M1 C: the request closed while the card's swap is with the mint: filed for the keeper as no sale, and said so (no PAID)
    const reqC = C.W.decodeRequest(C.W.paymentRequest(256, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    C.hang = () => ({ reach: true, answerAfter: 900 });
    c9.tap();
    const going = C.W.cardPay(c9, { sats: 256, pin: '1234', tillReq: reqC.id }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    await wait(300);
    C.W.closeRequests('till');
    const closedPaid = await within(going, 30000);
    C.hang = null;
    const rowC = outbox(C).find((r) => r.hash === (closedPaid && closedPaid.hash)) || {};
    ok(closedPaid && closedPaid.notSale === true && rowC.notSale === true && (await C.W.balanceSats()) === 0,
      'M1: a sale closed mid-swap: the keeper has it as no sale, and the result says not a sale', JSON.stringify({ ns: closedPaid && closedPaid.notSale, row: rowC.notSale }));
    // M2: the sale's other requests on screen (its QR, its other half) and its invoice close as the card pays it whole
    const reqM = C.W.decodeRequest(C.W.paymentRequest(128, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const reqQ = C.W.decodeRequest(C.W.paymentRequest(128, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    c9.tap();
    const paidM = await C.W.cardPay(c9, { sats: 128, pin: '1234', tillReq: reqM.id, tillSiblings: [reqM.id, reqQ.id] }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    const openQ = store(C, 'foxy.req.open', {})[reqQ.id] || {};
    ok(paidM && paidM.amount === 128 && !paidM.notSale && !!openQ.twinPaid, 'M2: the card pays the sale whole, and its QR’s request is closed as paid', JSON.stringify({ paid: paidM && paidM.amount, twinPaid: openQ.twinPaid }));
    const b1 = c9.balance();
    c9.tap();
    const twice = await C.W.cardPay(c9, { sats: 128, pin: '1234', tillReq: reqQ.id }).then((x) => ({ paid: x.amount }), (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(!!twice.refused && c9.balance() === b1 && (await C.W.balanceSats()) === 0, 'M2: and that request never takes a second payment for the sale', JSON.stringify(twice));
    // L1: the sale's note pruned before a lost answer is found: filed all the same, from the swap's row
    const reqL = C.W.decodeRequest(C.W.paymentRequest(64, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const lockL = String((store(C, 'foxy.req.open', {})[reqL.id] || {}).tillLock || '').toLowerCase();
    C.hang = () => ({ reach: true });
    c9.tap();
    const lost = await Promise.race([C.W.cardPay(c9, { sats: 64, pin: '1234', tillReq: reqL.id }).then(() => ({ paid: true }), () => ({ refused: true })), wait(1500).then(() => ({ out: true }))]);
    C.hang = null;
    const keptL = snap(C.storage);
    keptL['foxy.till.issued'] = JSON.stringify(JSON.parse(keptL['foxy.till.issued'] || '[]').filter((r) => String(r.k).toLowerCase() !== lockL));
    const CL = await funded({ sharedMint: K.mint, phone: C.phone, words: CASHIER, storage: keptL, bridge: tillBridge }, 0);
    noBooks(CL, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    await within(Promise.resolve(CL.W.recoverSwaps()).then(() => null, () => null), 30000);
    await within(Promise.resolve(CL.W.cardSettle()).then(() => null, () => null), 30000);
    const rowL = outbox(CL).filter((r) => (r.proofs || []).some((p) => lockOf(p).toLowerCase() === lockL));
    ok(lost.out && rowL.length === 1 && rowL[0].amount === 64 && TILLNONCE.test(String(rowL[0].nonce || '')) && (await CL.W.balanceSats()) === 0,
      'L1: a lost answer found after the sale’s note was pruned is filed for the keeper with its nonce', JSON.stringify(rowL.map((r) => [r.amount, !!r.nonce])));
  }


  /* ---- 10: a card from another of the keeper's mints (the keeper, 2026-12-04): the cashier's till at N, its code listing N and M; the
   * card's money at M. Its pieces are held at M for the till's own invoice at N and melted there, the fee quoted first (`cardCrossQuote`,
   * the confirmation's figures); what N mints is locked to the keeper; the cashier's piles at both mints stay at 0. Refused: a mint the
   * code does not list, and an invoice that is not the till's. Fails on d19e85a2: the card was refused at every mint but the till's. ---- */
  {
    relay = [];
    const bare = (u) => String(u || '').replace(/\/+$/, '');
    const H3 = page({ second: true, words: HOLDER, bridge: tillBridge, mintOpts2: { quotesUnpaid: true } });
    await H3.W.connect(MINT, null, null, { remember: true });
    await H3.W.claim((await H3.W.invoice(6000, '')).hash);
    await H3.W.primeLocks();
    const K3 = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, words: KEEPER, bridge: tillBridge });
    // (the keeper has been at both: a code lists only mints whose locks this phone has seen)
    await K3.W.connect(MINT, null, null, { remember: true });
    await K3.W.connect(MINT2, null, null, { remember: true });
    const C3x = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, words: CASHIER, bridge: tillBridge });
    await C3x.W.connect(MINT2, null, null, { remember: true });
    noBooks(C3x, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    K3.W._tillRetryMs = 40; C3x.W._tillRetryMs = 40;
    // what Lightning does between the two test mints: a melt at M that is PAID pays N's quote for that invoice
    C3x.fate = (m) => {
      const url = new URL(m.url);
      if (url.origin !== MINT || url.pathname !== '/v1/melt/bolt11' || m.method !== 'POST') return null;
      const said = H3.mint.handle(m);
      try {
        const body = JSON.parse(String(said).slice(String(said).indexOf('\n') + 1));
        if (body && body.state === 'PAID') { const id = Object.keys(H3.mint2.quotes).filter((k) => H3.mint2.quotes[k].request === body.request)[0]; if (id) H3.mint2.payQuote(id); }
      } catch (e) { /* refused */ }
      return said;
    };
    const made3 = await K3.W.tillPassMake({ mints: [MINT2, MINT] });
    const pass3 = K3.W.tillDecode(made3.text);
    await C3x.W.tillJoin(made3.text);
    ok(!!C3x.W.tillCashier() && (pass3.mints || []).map(bare).indexOf(MINT) >= 0, 'a cashier works a till at N whose code lists M as well', JSON.stringify(pass3.mints));
    const k3 = newCard(H3);
    await H3.W.cardSetUp(k3, { pin: '1234', noPin: 100000 });
    k3.tap();
    await H3.W.cardAdd(k3, { sats: 3000, pin: '1234' });
    const before = k3.balance();
    // the till's own invoice, at N, minting ecash locked to the keeper
    const q = await C3x.W.invoice(700, '', { lockPub: pass3.lock });
    const x = await C3x.W.cardCrossQuote(MINT, q.bolt11, 'sat');
    ok(x && x.total > 700 && bare(C3x.W.mintUrl) === MINT2, 'the fee to cross is quoted first, the phone still at N', JSON.stringify({ total: x && x.total, fee: x && x.fee }));
    const visit = await C3x.W.cardVisit(MINT);
    k3.tap();
    const r = await C3x.W.cardPay(k3, { sats: x.want || x.total, holdFor: true, only: k3.key, feeMost: x.cardFee || 0 }).then((v) => v, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(r && !r.refused && !!r.held && C3x.W.balanceAt(MINT) === 0, 'the card pays from M: its pieces held for the till’s invoice, never in the cashier’s pile', JSON.stringify({ held: r && r.held, refused: r && r.refused, a: C3x.W.balanceAt(MINT) }));
    const paid = await C3x.W.pay(q.bolt11, () => {}, { unit: 'sat', quote: x.quote, held: r.held, card: k3.key, changeToCard: true, cardVisit: true }).then((v) => v, (e) => ({ refused: e && e.message }));
    if (paid && paid.cardChange && paid.cardChange.id) await C3x.W.cardOutBack(paid.cardChange.id).then(null, () => null);
    await visit.end();
    ok(paid && !paid.refused && H3.mint2.quotes[q.hash].state === 'PAID', 'the melt at M pays the till’s invoice at N', JSON.stringify(paid && (paid.refused || paid.state)));
    await C3x.W.claim(q.hash).then(null, () => null);
    await settle();
    const rowQ = outbox(C3x).find((o) => o.hash === q.hash) || {};
    ok(rowQ.amount === 700 && !rowQ.notSale && (rowQ.proofs || []).every((p) => lockOf(p).length === 66),
      'what N mints is the keeper’s, locked to the sale’s key, in the outbox as a sale', JSON.stringify({ a: rowQ.amount, ns: rowQ.notSale }));
    ok(C3x.W.balanceAt(MINT) === 0 && C3x.W.balanceAt(MINT2) === 0 && bare(C3x.W.mintUrl) === MINT2, 'the cashier’s piles at both mints stay at 0, and it is home at N',
      JSON.stringify({ m: C3x.W.balanceAt(MINT), n: C3x.W.balanceAt(MINT2) }));
    const owed3 = C3x.W.cardOwed().filter((o) => o.card === k3.key).reduce((n, o) => n + o.amount, 0);
    ok(before - k3.balance() - owed3 <= x.total && before - k3.balance() >= 700, 'the card is charged no more than it was shown; what the fee did not use is owed back to it',
      JSON.stringify({ charged: before - k3.balance(), owed: owed3, shown: x.total }));
    ok(await until(() => deliveriesOf(pass3.id).length >= 1, 5000), 'it is sent to the keeper');
    const k0 = K3.W.balanceAt(MINT2);
    for (const d of deliveriesOf(pass3.id)) await K3.W._tillArrived(pass3.id, d.body);
    ok(K3.W.balanceAt(MINT2) === k0 + 700, 'and the keeper has the 700 at N', String(K3.W.balanceAt(MINT2) - k0));
    // held pieces pay the till's own invoice and nothing else
    const notTill = await C3x.W.pay('lnbc1notthetills', () => {}, { unit: 'sat', held: 'cardout-none', card: k3.key }).then(() => 'paid', (e) => (e && e.unsent) ? 'refused' : 'threw');
    ok(notTill === 'refused' && C3x.W.balanceAt(MINT2) === 0, 'held pieces pay the till’s own invoice and nothing else', notTill);
  }

  /* ---- 11: re-review N1. A card payment with the till's change, killed at every write after its swap reached the mint, and Foxy
   * launched again on the storage as it stood: the recovery files the price for the keeper once and the card's change once, whatever
   * point the kill came at, and the cashier's pile stays 0. And the reviewer's CH1: the answer lost and the card swap's row gone (a
   * later settle let it go): filed from the swap's record all the same. Fails on 7efe8a76: killed between the row's drop and the
   * keeper's filing (or with the row gone), every recovery threw "That ecash is not locked to the keeper" and nothing was filed. ---- */
  {
    relay = [];
    const c11 = newCard(H);
    await H.W.cardSetUp(c11, { pin: '1234' });
    await onePiece(H, c11, 512, '1234');
    const req = C.W.decodeRequest(C.W.paymentRequest(1, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const lock11 = String((store(C, 'foxy.req.open', {})[req.id] || {}).tillLock || '').toLowerCase();
    // a snapshot of the cashier's storage before every write from the moment the swap goes to the mint until the payment is over
    // (the page writes through its store object, `FoxyStore`: each write is seen there, before it is made)
    const Pr = C.window.FoxyStore, set0 = Pr.setItem, rm0 = Pr.removeItem;
    let armed = false;
    const snaps = [];
    Pr.setItem = function (k, v) { if (armed) snaps.push({ before: String(k), s: snap(C.storage) }); return set0.apply(this, arguments); };
    Pr.removeItem = function (k) { if (armed) snaps.push({ before: String(k), s: snap(C.storage) }); return rm0.apply(this, arguments); };
    C.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) armed = true; return null; };
    c11.tap();
    const paid = await C.W.cardPay(c11, { sats: 1, pin: '1234', tillReq: req.id }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    armed = false;
    Pr.setItem = set0; Pr.removeItem = rm0; C.fate = null;
    ok(paid && !paid.refused && paid.amount === 1 && paid.change && paid.change.sats === 511 && snaps.length > 3,
      'the card pays 1 with 511 of change, ' + snaps.length + ' writes after its swap reached the mint', JSON.stringify({ paid: paid && (paid.refused || paid.amount), n: snaps.length }));
    const judge = async (kept, name, owedWant) => {
      const R = await funded({ sharedMint: K.mint, phone: C.phone, words: CASHIER, storage: kept, bridge: tillBridge }, 0);
      noBooks(R, 'a cashier’s till rows are the keeper’s money (forKeeper)');
      for (let i = 0; i < 2; i++) {
        await within(Promise.resolve(R.W.recoverSwaps()).then(() => null, () => null), 30000);
        await within(Promise.resolve(R.W.cardSettle()).then(() => null, () => null), 30000);
      }
      await settle();
      const rows = outbox(R).filter((r) => (r.proofs || []).some((p) => lockOf(p).toLowerCase() === lock11));
      const owed = R.W.cardOwed().filter((r) => r.card === c11.key);
      const tb = owed.filter((r) => r.tillBack);
      const pile = await R.W.balanceSats();
      const left = (store(R, 'foxy.cashu.swaps', []) || []).filter((r) => r && r.forKeeper).length;
      return { good: rows.length === 1 && rows[0].amount === 1 && tb.length === 1 && tb[0].sats === 1 && owed.reduce((n, r) => n + (r.sats || 0), 0) === (owedWant || 511)
                     && pile === 0 && left === 0,
               said: { name, outbox: rows.map((r) => r.amount), tb: tb.map((r) => r.sats), owed: owed.reduce((n, r) => n + (r.sats || 0), 0), pile, records: left } };
    };
    const bad = [];
    for (let i = 0; i < snaps.length; i++) {
      const j = await judge(snaps[i].s, 'killed before write ' + (i + 1) + ' (' + snaps[i].before + ')');
      if (!j.good) bad.push(j.said);
    }
    ok(bad.length === 0, 'killed before any of the ' + snaps.length + ' writes and launched again: the price filed for the keeper once, the card’s 511 owed to it once, the pile 0, the record ended',
      JSON.stringify(bad.slice(0, 3)));
    /* CH1, as the reviewer built it: the answer lost (the first write after the swap went), and the card swap's row gone. (The card's
     * own 510, which that row alone names, goes with it in this made-up state; a real settle lets the row go only once that is owed,
     * 08a-flashcard.js `cardChangeOwe`. What is judged is the till's 1 for the card and the keeper's price.) */
    const ch1 = Object.assign({}, snaps[0].s);
    ch1['foxy.flashcard.swaps'] = JSON.stringify((JSON.parse(ch1['foxy.flashcard.swaps'] || '[]') || []).filter((r) => !(r && r.keeper)));
    const j1 = await judge(ch1, 'CH1', 1);
    ok(j1.good, 'CH1: the answer lost and the card swap’s row gone: the price filed once, the till’s change owed to the card once, the pile 0', JSON.stringify(j1.said));
  }

  /* ---- 12: re-review N2. A card crossing to a cashier's till from another of its code's mints, its melt refused: the card's pieces held at
   * M go back to it by a swap straight into pieces locked to it (`cardOutLockBack`), never through the cashier's pile at M. (a) The
   * give-back's answer lost after the mint made it, then taken up at the next connect's visit: owed once, found by its outputs.
   * (b) The give-back never reaching the mint: the pieces stay held, and the next visit gives them back. (c) Killed before each of its
   * writes and launched again: the pile at M is 0 in every state the store was left in, and the card is owed its money once. Fails on
   * 7efe8a76: the held pieces went into the cashier's pile at M (710 sats there after the failed give-back, and in the store between the
   * hold's release and the send). ---- */
  {
    relay = [];
    const bare = (u) => String(u || '').replace(/\/+$/, '');
    const H3 = page({ second: true, words: HOLDER, bridge: tillBridge, mintOpts2: { quotesUnpaid: true } });
    await H3.W.connect(MINT, null, null, { remember: true });
    await H3.W.claim((await H3.W.invoice(6000, '')).hash);
    await H3.W.primeLocks();
    const K3 = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, words: KEEPER, bridge: tillBridge });
    await K3.W.connect(MINT, null, null, { remember: true });
    await K3.W.connect(MINT2, null, null, { remember: true });
    const C3x = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, words: CASHIER, bridge: tillBridge });
    await C3x.W.connect(MINT2, null, null, { remember: true });
    noBooks(C3x, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    C3x.W._tillRetryMs = 40;
    const made3 = await K3.W.tillPassMake({ mints: [MINT2, MINT] });
    const pass3 = K3.W.tillDecode(made3.text);
    await C3x.W.tillJoin(made3.text);
    const k3 = newCard(H3);
    await H3.W.cardSetUp(k3, { pin: '1234', noPin: 100000 });
    k3.tap();
    await H3.W.cardAdd(k3, { sats: 4000, pin: '1234' });
    const refuseMelt = (m) => { const url = new URL(m.url); if (url.origin === MINT && url.pathname === '/v1/melt/bolt11' && m.method === 'POST') return '400\n{"detail":"refused","code":20000}'; return null; };
    // the card pays from M for the till's invoice at N, and the melt at M is refused: its pieces held for it at M
    const crossRefused = async (who) => {
      const q = await who.W.invoice(700, '', { lockPub: pass3.lock });
      const x = await who.W.cardCrossQuote(MINT, q.bolt11, 'sat');
      const visit = await who.W.cardVisit(MINT);
      k3.tap();
      const r = await who.W.cardPay(k3, { sats: x.want || x.total, holdFor: true, only: k3.key, feeMost: x.cardFee || 0 }).then((v) => v, (e) => ({ refused: (e && e.card) || (e && e.message) }));
      who.fate = refuseMelt;
      const paid = await who.W.pay(q.bolt11, () => {}, { unit: 'sat', quote: x.quote, held: r.held, card: k3.key, changeToCard: true, cardVisit: true }).then((v) => v, (e) => ({ refused: e && e.message }));
      who.fate = null;
      const h = store(who, 'foxy.cashu.held', {})[r.held] || {};
      return { q, x, r, paid, visit, held: r.held, sats: tokProofs(who.W, encodeHeld(who, r.held)).length ? 0 : 0, forHash: h.forHash, worth: (h.proofs || []).reduce((n, p) => n + Number(p.amount), 0) };
    };
    const encodeHeld = () => '';
    // (what goes back to the card of a payment that was not made: `outBack`; the card's own change of its payment is owed beside it)
    const owedFor = (who, forHash) => who.W.cardOwed().filter((o) => o.card === k3.key && o.forHash === forHash && o.out);
    const heldIds = (who) => Object.keys(store(who, 'foxy.cashu.held', {}));
    const dueN = (who) => (store(who, 'foxy.flashcard.due', []) || []).length;

    // (a) the give-back reaches the mint, which makes it; its answer is lost, and the mint will not say what it signed for now
    const a = await crossRefused(C3x);
    ok(!!a.held && !!a.paid.refused && a.worth > 700 && C3x.W.balanceAt(MINT) === 0, 'the melt at M refused: the card’s pieces still held for it there, the pile at M 0',
      JSON.stringify({ held: a.held, paid: a.paid.refused, worth: a.worth, m: C3x.W.balanceAt(MINT) }));
    C3x.hang = () => ({ reach: true, failAfter: 5 });
    C3x.fate = (m) => (/\/v1\/restore$/.test(new URL(m.url).pathname) ? '500\n{"detail":"down","code":0}' : null);
    const backA = await C3x.W.cardOutBack(a.held).then((v) => v, (e) => ({ threw: e && e.message }));
    C3x.hang = null; C3x.fate = null;
    ok(backA && !backA.made && C3x.W.balanceAt(MINT) === 0 && heldIds(C3x).indexOf(a.held) >= 0 && owedFor(C3x, a.forHash).length === 0 && dueN(C3x) === 0,
      '(a) the give-back’s answer lost: nothing in the pile at M, the pieces still held, nothing owed or due yet',
      JSON.stringify({ backA, m: C3x.W.balanceAt(MINT), held: heldIds(C3x), owed: owedFor(C3x, a.forHash).length, due: dueN(C3x) }));
    await within(a.visit.end(), 20000);
    await within(Promise.resolve(C3x.W.recoverSwaps()).then(() => null, () => null), 20000);
    await within(Promise.resolve(C3x.W.cardDueRetry()).then(() => null, () => null), 20000);
    ok(C3x.W.balanceAt(MINT) === 0 && C3x.W.balanceAt(MINT2) === 0, '(a) home at N, after its sweeps: the piles at both mints 0', JSON.stringify({ m: C3x.W.balanceAt(MINT), n: C3x.W.balanceAt(MINT2) }));
    await within(Promise.resolve(C3x.W.cardAwayLeft()).then(() => null, () => null), 30000);
    const owA = owedFor(C3x, a.forHash);
    ok(owA.length === 1 && owA[0].sats > 0 && owA[0].sats <= a.worth && heldIds(C3x).indexOf(a.held) < 0 && C3x.W.balanceAt(MINT) === 0 && C3x.W.balanceAt(MINT2) === 0,
      '(a) the next visit to M finds the give-back made, by its outputs: owed to the card once, locked to it, the piles 0',
      JSON.stringify({ owed: owA.map((o) => o.sats), held: heldIds(C3x), m: C3x.W.balanceAt(MINT) }));
    ok(owA.length === 1 && tokProofs(C3x.W, owA[0].token).every((p) => lockOf(p).length === 66), '(a) every piece of it locked to the card');
    await within(Promise.resolve(C3x.W.cardAwayLeft({})).then(() => null, () => null), 30000);
    ok(owedFor(C3x, a.forHash).length === 1, '(a) asked again, nothing is owed twice');

    // (b) the give-back never reaches the mint
    const b = await crossRefused(C3x);
    C3x.hang = () => ({ reach: false, failAfter: 5 });
    const backB = await C3x.W.cardOutBack(b.held).then((v) => v, (e) => ({ threw: e && e.message }));
    C3x.hang = null;
    ok(backB && !backB.made && C3x.W.balanceAt(MINT) === 0 && heldIds(C3x).indexOf(b.held) >= 0 && owedFor(C3x, b.forHash).length === 0,
      '(b) the give-back never reached the mint: nothing in the pile at M, the pieces still held', JSON.stringify({ backB, m: C3x.W.balanceAt(MINT) }));
    await within(b.visit.end(), 20000);
    await within(Promise.resolve(C3x.W.recoverSwaps()).then(() => null, () => null), 20000);
    // (the visit a connect makes, `cardAwayLeft`, asks a mint once a minute at most, and (a) asked M just now: its sweep at M, by hand)
    const vB = await C3x.W.cardVisit(MINT);
    await within(Promise.resolve(C3x.W.cardOutsLeft()).then(() => null, () => null), 30000);
    await within(vB.end(), 20000);
    const owB = owedFor(C3x, b.forHash);
    ok(owB.length === 1 && owB[0].sats > 0 && heldIds(C3x).indexOf(b.held) < 0 && C3x.W.balanceAt(MINT) === 0 && C3x.W.balanceAt(MINT2) === 0,
      '(b) the next sweep at M gives them back, at once: owed to the card once, the piles 0', JSON.stringify({ owed: owB.map((o) => o.sats), held: heldIds(C3x) }));

    // (c) killed before each write of a give-back, and launched again
    const c = await crossRefused(C3x);
    const Pr = C3x.window.FoxyStore, set0 = Pr.setItem, rm0 = Pr.removeItem;
    // every write, and whether the give-back's swap had gone to the mint before it (a state before that is judged by its pile and hold alone:
    // the mint here has made the swap since, which a phone killed before sending it never would have)
    const snaps = [];
    let sent = false;
    Pr.setItem = function (k, v) { snaps.push({ before: String(k), sent, s: snap(C3x.storage) }); return set0.apply(this, arguments); };
    Pr.removeItem = function (k) { snaps.push({ before: String(k), sent, s: snap(C3x.storage) }); return rm0.apply(this, arguments); };
    C3x.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) sent = true; return null; };
    const backC = await C3x.W.cardOutBack(c.held).then((v) => v, (e) => ({ threw: e && e.message }));
    Pr.setItem = set0; Pr.removeItem = rm0; C3x.fate = null;
    snaps.push({ before: '(the end)', sent: true, s: snap(C3x.storage) });
    await within(c.visit.end(), 20000);
    const want = owedFor(C3x, c.forHash).reduce((n, o) => n + o.sats, 0);
    ok(backC && backC.made && want > 0 && C3x.W.balanceAt(MINT) === 0, '(c) the give-back made: ' + want + ' owed to the card, the pile at M 0, ' + snaps.length + ' writes', JSON.stringify(backC));
    const bad = [];
    for (let i = 0; i < snaps.length; i++) {
      const R = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, phone: C3x.phone, words: CASHIER, bridge: tillBridge, storage: snaps[i].s });
      noBooks(R, 'a cashier’s till rows are the keeper’s money (forKeeper)');
      const pileAt = R.W.balanceAt(MINT);
      const heldAt = heldIds(R).indexOf(c.held) >= 0;
      if (!snaps[i].sent) {
        if (pileAt !== 0 || !heldAt) bad.push({ at: i + 1, before: snaps[i].before, pileAt, heldAt });
        continue;
      }
      await R.W.connect(MINT2, null, null, { remember: true }).then(() => null, () => null);
      await within(Promise.resolve(R.W.recoverSwaps()).then(() => null, () => null), 20000);
      const v = await R.W.cardVisit(MINT).then((x) => x, () => null);
      await within(Promise.resolve(R.W.recoverSwaps()).then(() => null, () => null), 20000);
      if (heldIds(R).indexOf(c.held) >= 0) await within(Promise.resolve(R.W.cardOutBack(c.held)).then(() => null, () => null), 20000);
      if (v) await within(v.end(), 20000);
      const ow = owedFor(R, c.forHash);
      const res = { at: i + 1, before: snaps[i].before, pileAt, m: R.W.balanceAt(MINT), n: R.W.balanceAt(MINT2), owed: ow.map((o) => o.sats), held: heldIds(R).indexOf(c.held) >= 0 };
      if (pileAt !== 0 || res.m !== 0 || res.n !== 0 || ow.length !== 1 || ow[0].sats !== want || res.held) bad.push(res);
    }
    ok(bad.length === 0, '(c) killed before any of its ' + snaps.length + ' writes: the pile at M 0 in every state the store was left in, and after the next try the card owed ' + want + ' once, nothing held',
      JSON.stringify(bad.slice(0, 3)));
    /* (d) re-review 3: two give-backs of one hold at once (the screen's and the sweep's), the mint slow to answer: one swap is sent, one
     * plan of outputs is kept, and the card is owed once. Fails on 15b069c0: each made a plan of its own over the other's and sent it. */
    const d = await crossRefused(C3x);
    let swapsSent = 0;
    C3x.fate = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname)) swapsSent += 1; return null; };
    C3x.late = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? 300 : 0);
    const both = await Promise.all([C3x.W.cardOutBack(d.held), C3x.W.cardOutBack(d.held)].map((p) => p.then((v) => v, (e) => ({ threw: e && e.message }))));
    C3x.fate = null; C3x.late = null;
    await within(d.visit.end(), 20000);
    const owD = owedFor(C3x, d.forHash);
    ok(swapsSent === 1 && owD.length === 1 && owD[0].sats > 0 && heldIds(C3x).indexOf(d.held) < 0 && C3x.W.balanceAt(MINT) === 0 && both.every((r) => r && r.made),
      '(d) two give-backs of one hold at once: one swap sent, the card owed once, the pile at M 0',
      JSON.stringify({ swapsSent, owed: owD.map((o) => o.sats), both, held: heldIds(C3x) }));
  }

  /* ---- 13: re-review L1. A card's payment at a cashier's till given up with its claim kept (a reader answered a nothing-burned word and
   * read the pieces unspent, as tests/flashcard-claims.js's forger does), and its signature had by its digest at the next tap: the
   * till's change for the card is owed under the payment's own name, so its change is said as made for the card and never as with the
   * keeper. (Passes on 7efe8a76 as well: the claim is put back under its pieces' fingerprint before it is swapped, `cardClaimsAsked`;
   * the change a claim row itself names is filed under that fingerprint now too, 08d-till.js `tillCardBackFile`.) ---- */
  {
    relay = [];
    const sw = (h) => String(h).slice(-4);
    const forger = (card0, word) => {
      let armed = false;
      const r = Object.create(card0);
      r.send = async (apdu0) => {
        const apdu = String(apdu0).toLowerCase();
        if (/^b024/.test(apdu)) { const real = await card0.send(apdu0); if (sw(real) === '9000' && real.length === 132) { armed = true; return word; } return real; }
        if (armed && /^b017..02/.test(apdu)) {
          const real = await card0.send(apdu0); armed = false;
          const d = real.slice(0, -4);
          let out = '';
          for (let i = 0; i < d.length; i += 164) out += '01' + d.slice(i + 2, i + 164);
          return out + '9000';
        }
        return card0.send(apdu0);
      };
      return r;
    };
    // (the holder's money topped up: the suites before have spent most of it)
    await H.W.claim((await H.W.invoice(3000, '')).hash);
    const c13 = newCard(H);
    await H.W.cardSetUp(c13, { pin: '1234' });
    await onePiece(H, c13, 1024, '1234');
    const req = C.W.decodeRequest(C.W.paymentRequest(1, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    c13.tap();
    const first = await C.W.cardPay(forger(c13, '6a97'), { sats: 1, pin: '1234', tillReq: req.id }).then((x) => ({ paid: x.amount }), (e) => ({ refused: (e && e.card) || (e && e.message) }));
    const claims = (store(C, 'foxy.flashcard.swaps', []) || []).filter((r) => r && /^claim-/.test(String(r.id)) && r.keeper);
    ok(!!first.refused && claims.length === 1 && c13.balance() === 0, 'the card signed, a reader said it did not and read its pieces unspent: given up, its claim kept', JSON.stringify({ first, claims: claims.length, card: c13.balance() }));
    c13.tap();
    const then = await C.W.cardPay(c13, { sats: 1, pin: '1234', tillReq: req.id }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    await settle();
    const tb = C.W.cardOwed().filter((r) => r.card === c13.key && r.tillBack);
    const rows = outbox(C).filter((r) => r && r.amount === 1 && tb.length && r.hash === tb[0].forHash);
    ok(tb.length === 1 && rows.length === 1 && !/claim-/.test(String(tb[0].forHash)) && (await C.W.balanceSats()) === 0,
      'the next tap has its signature by its digest: the till’s change owed to the card under the payment’s own name', JSON.stringify({ then: then && (then.refused || then.amount), tb: tb.map((r) => r.forHash), out: outbox(C).filter((r) => r.amount === 1).map((r) => r.hash) }));
  }

  /* ---- 14: re-review L2. The sale's invoice paid after a card paid the sale whole: a second payment, which goes to the keeper as no
   * sale (`tillSaleShut`), the trade-off the keeper took. Its history rows say so in the words the till has for it: the cashier's
   * "not a sale", the keeper's "not a sale, give it back" (26m-till.js `tillSaleRowText`, the existing strings). ---- */
  {
    relay = [];
    const c14 = newCard(H);
    await H.W.cardSetUp(c14, { pin: '1234' });
    await binaryLoad(H, c14, 512, { pin: '1234' });
    const req = C.W.decodeRequest(C.W.paymentRequest(256, { unit: 'sat', lockPub: pass.lock, purpose: 'till' })) || {};
    const q = await C.W.invoice(256, '', { lockPub: pass.lock });
    c14.tap();
    const paid = await C.W.cardPay(c14, { sats: 256, pin: '1234', tillReq: req.id, tillQuote: q.hash }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    ok(paid && paid.amount === 256 && !paid.notSale, 'a card pays the sale whole, its invoice on screen beside it', JSON.stringify(paid && (paid.refused || paid.amount)));
    await C.W.claim(q.hash).then(null, () => null);
    await settle();
    const rowQ = outbox(C).find((o) => o.hash === q.hash) || {};
    const histC = (C.W.tillSession ? C.W.tillSession() : []).filter((e) => e && e.hash === q.hash);
    ok(rowQ.amount === 256 && rowQ.notSale === true && histC.length === 1 && histC[0].tillNotSale === true && histC[0].forKeeper === true && (await C.W.balanceSats()) === 0,
      'the invoice paid after it is no sale: the keeper’s, its row on the till marked not a sale', JSON.stringify({ out: rowQ.amount, ns: rowQ.notSale, hist: histC.map((e) => e.tillNotSale) }));
    ok(await until(() => deliveriesOf(pass.id).length >= 1, 5000), 'it is sent to the keeper');
    for (const d of deliveriesOf(pass.id)) await K.W._tillArrived(pass.id, d.body);
    const histK = store(K, 'foxy.cashu.log', []).filter((e) => e && e.dir === 'in' && e.till && e.tillNotSale && Math.round(Number(e.sats) || 0) === 256);
    ok(histK.length === 1, 'and on the keeper’s phone its row is not a sale, to give back', JSON.stringify(store(K, 'foxy.cashu.log', []).filter((e) => e && e.till).slice(-3).map((e) => [e.sats, !!e.tillNotSale])));
  }

  /* ---- Build 32's outside review (ext-b32/VERIFY-A.md): H1, H2, M9, M10, L2. Each fails on 7305217c. ------------------------------------ */
  // a cashier at N whose code lists N and M, the keeper at both, and a card of 4,000 at M (as section 12)
  const crossSetup = async () => {
    const H3 = page({ second: true, words: HOLDER, bridge: tillBridge, mintOpts2: { quotesUnpaid: true } });
    await H3.W.connect(MINT, null, null, { remember: true });
    await H3.W.claim((await H3.W.invoice(6000, '')).hash);
    await H3.W.primeLocks();
    const K3 = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, words: KEEPER, bridge: tillBridge });
    await K3.W.connect(MINT, null, null, { remember: true });
    await K3.W.connect(MINT2, null, null, { remember: true });
    const C3x = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, words: CASHIER, bridge: tillBridge });
    await C3x.W.connect(MINT2, null, null, { remember: true });
    noBooks(C3x, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    C3x.W._tillRetryMs = 40;
    const made3 = await K3.W.tillPassMake({ mints: [MINT2, MINT] });
    const pass3 = K3.W.tillDecode(made3.text);
    await C3x.W.tillJoin(made3.text);
    const k3 = newCard(H3);
    await H3.W.cardSetUp(k3, { pin: '1234', noPin: 100000 });
    k3.tap();
    await H3.W.cardAdd(k3, { sats: 4000, pin: '1234' });
    return { H3, K3, C3x, pass3, k3 };
  };
  const heldOf = (who) => store(who, 'foxy.cashu.held', {});
  const takenOf = (who) => store(who, 'foxy.flashcard.taken', []);
  const refuseMelt = (m) => { const url = new URL(m.url); if (url.origin === MINT && url.pathname === '/v1/melt/bolt11' && m.method === 'POST') return '400\n{"detail":"refused","code":20000}'; return null; };
  // the card crosses from M to pay the till's 700 sat invoice at N, and the melt at M is refused: the card's pieces held at M
  const crossRefused = async (who, pass3, k3) => {
    const q = await who.W.invoice(700, '', { lockPub: pass3.lock });
    const x = await who.W.cardCrossQuote(MINT, q.bolt11, 'sat');
    const visit = await who.W.cardVisit(MINT);
    k3.tap();
    const r = await who.W.cardPay(k3, { sats: x.want || x.total, holdFor: true, only: k3.key, feeMost: x.cardFee || 0 }).then((v) => v, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    who.fate = refuseMelt;
    const paid = await who.W.pay(q.bolt11, () => {}, { unit: 'sat', quote: x.quote, held: r.held, card: k3.key, changeToCard: true, cardVisit: true }).then((v) => v, (e) => ({ refused: e && e.message }));
    who.fate = null;
    return { visit, held: r.held, paid };
  };

  /* ---- 15: H1. The till's change for the card filed (CARD_OWED tb-), then the keeper's price refused by a full store: the swap's record
   * stays. The card puts its change on and spends it all elsewhere. Once the store has room, the recovery files the keeper's price, matched
   * against the price alone (the change filed already is the card's, `keeperBackFiledCut`). And its log lines name no secret or blinding
   * factor. Fails on 7305217c: the record asked for price and change, matched nothing again, and the price was never filed. ---- */
  /* (15b, re-review F1: the same, with the full store refusing the "change filed" flags too, on the record and on the card swap's row; the
   * owed row goes when the card picks its change up, and nothing but the spent change outputs says it was filed. Fails on 21b15b98.) */
  const h1Run = async (flagsToo) => {
    const tag = flagsToo ? 'H1b' : 'H1';
    relay = [];
    const K5 = await funded({ words: KEEPER, bridge: tillBridge }, 0);
    const H5 = await funded({ sharedMint: K5.mint, words: HOLDER, bridge: tillBridge }, 9000);
    const C5 = await funded({ sharedMint: K5.mint, words: CASHIER, bridge: tillBridge }, 0);
    noBooks(C5, 'a cashier’s till rows are the keeper’s money (forKeeper)'); noBooks(H5, 'a card paying elsewhere'); noBooks(K5, 'a keeper');
    K5.W._tillRetryMs = 40; C5.W._tillRetryMs = 40; C5.W._cardSwapAgainMs = 600000;
    const made5 = await K5.W.tillPassMake();
    const pass5 = K5.W.tillDecode(made5.text);
    await C5.W.tillJoin(made5.text);
    const c15 = newCard(H5);
    await H5.W.cardSetUp(c15, { pin: '1234' });
    await onePiece(H5, c15, 1024, '1234');
    const req = C5.W.decodeRequest(C5.W.paymentRequest(1, { unit: 'sat', lockPub: pass5.lock, purpose: 'till' })) || {};
    const lock = String((store(C5, 'foxy.req.open', {})[req.id] || {}).tillLock || '').toLowerCase();
    // every line the page logs, for the secrets check
    const said = [];
    const log0 = console.log, warn0 = console.warn;
    console.log = function () { said.push(Array.from(arguments).map(String).join(' ')); return log0.apply(console, arguments); };
    console.warn = function () { said.push(Array.from(arguments).map(String).join(' ')); return warn0.apply(console, arguments); };
    const St = C5.window.FoxyStore, set0 = St.setItem;
    let refuse = true;
    St.setItem = function (k) {
      if (refuse && (String(k) === 'foxy.till.outbox' || (flagsToo && (String(k) === 'foxy.cashu.swaps' || String(k) === 'foxy.flashcard.swaps') && /"backFiled":true/.test(String(arguments[1]))))) throw new C5.window.DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return set0.apply(this, arguments);
    };
    try {
      c15.tap();
      await within(C5.W.cardPay(c15, { sats: 1, pin: '1234', tillReq: req.id }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) })), 30000);
      const tb = C5.W.cardOwed().filter((r) => r.card === c15.key && r.tillBack);
      const recs = (store(C5, 'foxy.cashu.swaps', []) || []).filter((r) => r && r.forKeeper);
      ok(tb.length === 1 && outbox(C5).length === 0 && recs.length === 1, tag + ': the outbox write refused, the till’s change for the card is filed and the keeper’s price is not; the swap’s record stays',
        JSON.stringify({ tb: tb.length, out: outbox(C5).length, recs: recs.length }));
      await within(Promise.resolve(C5.W.recoverSwaps()).then(() => null, () => null), 30000);
      ok(outbox(C5).length === 0, tag + ': a recovery while the store is still full files nothing', String(outbox(C5).length));
      // the card's change goes on, and the card spends all of it at the keeper's phone
      c15.tap();
      await C5.W.cardWrite(c15, { pin: '1234' }).then(null, () => null);
      if (C5.W.cardOwed().filter((r) => r.card === c15.key).length) { await within(Promise.resolve(C5.W.cardHandOffFresh(c15.key)).then(() => null, () => null), 20000); c15.tap(); await C5.W.cardWrite(c15, { pin: '1234' }).then(null, () => null); }
      ok(c15.balance() === 1023 && C5.W.cardOwed().filter((r) => r.card === c15.key).length === 0, tag + ': the card’s change is on it', String(c15.balance()));
      c15.tap();
      await within(K5.W.cardPay(c15, { sats: c15.balance(), pin: '1234' }).then((x) => x, (e) => ({ refused: (e && e.card) || (e && e.message) })), 30000);
      await settle();
      ok(c15.balance() === 0, tag + ': and spends all of it at another phone', String(c15.balance()));
      refuse = false;
      for (let i = 0; i < 2; i++) {
        await within(Promise.resolve(C5.W.recoverSwaps()).then(() => null, () => null), 30000);
        await within(Promise.resolve(C5.W.cardSettle()).then(() => null, () => null), 30000);
      }
      await settle();
    } finally { St.setItem = set0; console.log = log0; console.warn = warn0; }
    const rows = outbox(C5).filter((r) => (r.proofs || []).some((p) => lockOf(p).toLowerCase() === lock));
    const recs2 = (store(C5, 'foxy.cashu.swaps', []) || []).filter((r) => r && r.forKeeper);
    ok(rows.length === 1 && rows[0].amount === 1 && recs2.length === 0 && (await C5.W.balanceSats()) === 0,
      tag + ': once the store has room, the recovery files the keeper’s price (1 sat) and lets the record go; nothing in the cashier’s pile',
      JSON.stringify({ rows: rows.map((r) => r.amount), recs: recs2.length }));
    const secretsSaid = said.filter((l) => /"secret"\s*:|"r"\s*:\s*"[0-9a-f]{64}"|"B_"\s*:/.test(l));
    ok(secretsSaid.length === 0 && said.some((l) => /lost receive swap: .*counters \[\{"keysetId"/i.test(l)), tag + ': the recovery’s log lines name its counters, never an output’s secret or blinding factor',
      secretsSaid.map((l) => l.slice(0, 120)).join(' | '));
    };
  await h1Run(false);
  await h1Run(true);

  /* ---- 16: H2. A card crossing to a cashier's till from M: (a) its swap reaches the mint and the answer is lost, Foxy killed, the visit to
   * M settles it; (b) its swap never reaches the mint, and the settle asks again. On both roads what the swap gives is held for the card
   * (`cardout-<id>`, cashier) and goes back to it by a swap into its pieces (`ob-cardout-…`); the cashier's pile at M is 0 at every write.
   * Fails on 7305217c: 710 sats in the pile at M on both roads, the refund made from the pile. ---- */
  {
    relay = [];
    const { H3, C3x, pass3, k3 } = await crossSetup();
    const q = await C3x.W.invoice(700, '', { lockPub: pass3.lock });
    const x = await C3x.W.cardCrossQuote(MINT, q.bolt11, 'sat');
    const visit = await C3x.W.cardVisit(MINT);
    const before = k3.balance();
    C3x.hang = () => ({ reach: true });
    k3.tap();
    await Promise.race([C3x.W.cardPay(k3, { sats: x.want || x.total, holdFor: true, only: k3.key, feeMost: x.cardFee || 0 }).then((v) => v, (e) => ({ refused: (e && e.card) || (e && e.message) })), wait(1500)]);
    const kept = snap(C3x.storage);
    C3x.hang = null;
    const tk = JSON.parse(kept['foxy.flashcard.taken'] || '[]');
    const recs = JSON.parse(kept['foxy.cashu.swaps'] || '[]');
    ok(before - k3.balance() === 710 && tk.length === 1 && tk[0].cashier === true && recs.length === 1 && recs[0].cardOut && recs[0].cardOut.cashier === true && recs[0].cardOut.id === 'cardout-' + tk[0].id,
      'H2(a): the card has paid 710; its TAKEN row and its swap’s record say cashier, and the hold its outputs belong in',
      JSON.stringify({ charged: before - k3.balance(), tk: tk.map((t) => t.cashier), rec: recs.map((r) => r.cardOut) }));
    try { await visit.end(); } catch (e) {}
    const R = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, phone: C3x.phone, words: CASHIER, bridge: tillBridge, storage: kept });
    noBooks(R, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    await R.W.connect(MINT2, null, null, { remember: true }).then(() => null, () => null);
    let most = 0;
    const SR = R.window.FoxyStore, setR = SR.setItem;
    SR.setItem = function () { const r0 = setR.apply(this, arguments); try { most = Math.max(most, R.W.balanceAt(MINT)); } catch (e) {} return r0; };
    const v = await R.W.cardVisit(MINT).then((y) => y, () => null);
    await within(Promise.resolve(R.W.recoverSwaps()).then(() => null, () => null), 30000);
    const heldAfter = heldOf(R)['cardout-' + tk[0].id] || null;
    await within(Promise.resolve(R.W.cardSettle()).then(() => null, () => null), 30000);
    await within(Promise.resolve(R.W.cardOutsLeft()).then(() => null, () => null), 30000);
    if (v) await within(v.end(), 20000);
    SR.setItem = setR;
    const owedA = R.W.cardOwed().filter((o) => o.card === k3.key);
    ok(!!heldAfter && heldAfter.cashier === true && most === 0 && R.W.balanceAt(MINT) === 0 && Object.keys(heldOf(R)).length === 0
       && owedA.length === 1 && owedA[0].id === 'ob-cardout-' + tk[0].id && owedA[0].sats === 710 && takenOf(R).length === 0,
      'H2(a): the recovery holds the outputs for the card, the settle gives them back by a swap into its pieces; the pile at M never holds any',
      JSON.stringify({ held: !!heldAfter, most, end: R.W.balanceAt(MINT), owed: owedA.map((o) => [o.id, o.sats]), taken: takenOf(R).length }));
  }
  {
    relay = [];
    const { C3x, pass3, k3 } = await crossSetup();
    const q = await C3x.W.invoice(700, '', { lockPub: pass3.lock });
    const x = await C3x.W.cardCrossQuote(MINT, q.bolt11, 'sat');
    const visit = await C3x.W.cardVisit(MINT);
    C3x.hang = () => ({ reach: false, failAfter: 5 });
    k3.tap();
    const r = await within(C3x.W.cardPay(k3, { sats: x.want || x.total, holdFor: true, only: k3.key, feeMost: x.cardFee || 0 }).then((v) => v, (e) => ({ refused: (e && e.card) || (e && e.message) })), 30000);
    C3x.hang = null;
    const tk = takenOf(C3x);
    let most = 0;
    const S2 = C3x.window.FoxyStore, set2 = S2.setItem;
    S2.setItem = function () { const r0 = set2.apply(this, arguments); try { most = Math.max(most, C3x.W.balanceAt(MINT)); } catch (e) {} return r0; };
    const settled = await within(Promise.resolve(C3x.W.cardSettle()).then((o) => o, (e) => ({ threw: e && e.message })), 30000);
    S2.setItem = set2;
    try { await visit.end(); } catch (e) {}
    const owedB = C3x.W.cardOwed().filter((o) => o.card === k3.key);
    ok(r && r.refused === 'waiting' && tk.length === 1 && tk[0].cashier === true && most === 0 && C3x.W.balanceAt(MINT) === 0
       && owedB.length === 1 && owedB[0].id === 'ob-cardout-' + tk[0].id && owedB[0].sats === 710 && Object.keys(heldOf(C3x)).length === 0,
      'H2(b): the settle’s own asking holds what the swap gives for the card and gives it back by a swap into its pieces; the pile at M never holds any',
      JSON.stringify({ r, most, end: C3x.W.balanceAt(MINT), owed: owedB.map((o) => [o.id, o.sats]), settled }));
  }

  /* ---- 16c: re-review R1. The settle's asking where the swap gives more than the row keeps (its TAKEN row's price lowered to 512 of the
   * 710, so the cut is 512 and 198 after it): a cashier's hold takes all of it, and none of the 198 lands in the pile at M. Fails with
   * `cardOutHold`'s "a cashier's holds all" taken out. ---- */
  {
    relay = [];
    const { C3x, pass3, k3 } = await crossSetup();
    const q = await C3x.W.invoice(700, '', { lockPub: pass3.lock });
    const x = await C3x.W.cardCrossQuote(MINT, q.bolt11, 'sat');
    const visit = await C3x.W.cardVisit(MINT);
    C3x.hang = () => ({ reach: false, failAfter: 5 });
    k3.tap();
    await within(C3x.W.cardPay(k3, { sats: x.want || x.total, holdFor: true, only: k3.key, feeMost: x.cardFee || 0 }).then((v) => v, (e) => ({ refused: (e && e.card) || (e && e.message) })), 30000);
    C3x.hang = null;
    const tk = takenOf(C3x);
    C3x.storage.setItem('foxy.flashcard.taken', JSON.stringify(tk.map((t) => Object.assign({}, t, { sats: 512 }))));
    let most = 0;
    const S2 = C3x.window.FoxyStore, set2 = S2.setItem;
    S2.setItem = function () { const r0 = set2.apply(this, arguments); try { most = Math.max(most, C3x.W.balanceAt(MINT)); } catch (e) {} return r0; };
    const settled = await within(Promise.resolve(C3x.W.cardSettle()).then((o) => o, (e) => ({ threw: e && e.message })), 30000);
    S2.setItem = set2;
    try { await visit.end(); } catch (e) {}
    const owedC = C3x.W.cardOwed().filter((o) => o.card === k3.key);
    ok(tk.length === 1 && tk[0].cashier === true && most === 0 && C3x.W.balanceAt(MINT) === 0 && owedC.reduce((n, o) => n + o.sats, 0) === 710,
      'R1: a cashier’s hold on a later asking takes all the swap gives, more than the price as well; the pile at M never holds any',
      JSON.stringify({ most, end: C3x.W.balanceAt(MINT), owed: owedC.map((o) => [o.id, o.sats]), settled }));
  }

  /* ---- 17: M9. A held give-back whose plan (`lockBack`) was set out and never reached the mint; the mint then rotates its keyset, or its
   * fee changes. The replayed swap is refused, its outputs unsigned and every held piece UNSPENT: the plan is set aside, a new one made on
   * the keysets read again, and the card gets its money. And a hold worth nothing after the fee is retired, with no visit to its mint after.
   * Fails on 7305217c: the same refused plan at every try, the hold stuck for good. ---- */
  for (const kind of ['rotate', 'fee']) {
    relay = [];
    const { H3, C3x, pass3, k3 } = await crossSetup();
    const a = await crossRefused(C3x, pass3, k3);
    ok(!!a.held && !!a.paid.refused, 'M9 ' + kind + ': the melt refused, the card’s pieces held at M', JSON.stringify({ held: a.held }));
    C3x.hang = () => ({ reach: false, failAfter: 5 });
    await C3x.W.cardOutBack(a.held).then(null, () => null);
    C3x.hang = null;
    const plan = (heldOf(C3x)[a.held] || {}).lockBack;
    ok(!!(plan && plan.rows.length), 'M9 ' + kind + ': the give-back’s plan is written on the hold, its swap never reached the mint');
    if (kind === 'rotate') H3.mint.rotate(); else H3.mint.feeIs(1000);
    const b = await within(Promise.resolve(C3x.W.cardOutBack(a.held)).then((v) => v, (e) => ({ threw: e && e.message })), 30000);
    const owed = C3x.W.cardOwed().filter((o) => o.card === k3.key);
    ok(b && b.made === true && !heldOf(C3x)[a.held] && owed.length === 1 && owed[0].id === 'ob-' + a.held && owed[0].sats > 0 && owed[0].sats <= 710 && C3x.W.balanceAt(MINT) === 0,
      'M9 ' + kind + ': the refused plan is set out again and the card is owed its money, at the first try after',
      JSON.stringify({ b, held: !!heldOf(C3x)[a.held], owed: owed.map((o) => [o.id, o.sats]) }));
    try { await a.visit.end(); } catch (e) {}
  }
  {
    relay = [];
    const { H3, C3x, pass3, k3 } = await crossSetup();
    const a = await crossRefused(C3x, pass3, k3);
    const pieces = ((heldOf(C3x)[a.held] || {}).proofs || []).length;
    // a fee over the pieces' worth: each piece costs more than it holds
    H3.mint.feeIs(1000000);
    const b = await within(Promise.resolve(C3x.W.cardOutBack(a.held)).then((v) => v, (e) => ({ threw: e && e.message })), 30000);
    const h0 = heldOf(C3x)[a.held] || null;
    const left0 = await C3x.W.cardOutsLeft().then((l) => l.length, () => -1);
    ok(pieces > 0 && !!h0 && Number(h0.retired) > 0 && (h0.proofs || []).length === pieces && left0 === 0
       && C3x.W.cardOwed().filter((o) => o.card === k3.key).length === 0 && C3x.W.balanceAt(MINT) === 0,
      'M9 (F2): a hold worth nothing after the mint’s fee now is kept and rested, not deleted; the sweep leaves it alone',
      JSON.stringify({ b, pieces, retired: h0 && h0.retired, left0 }));
    // the fee comes down, and the rest is over: it goes back to the card
    H3.mint.feeIs(0);
    const all = heldOf(C3x);
    all[a.held].retired = Date.now() - 2 * 24 * 60 * 60 * 1000;
    C3x.storage.setItem('foxy.cashu.held', JSON.stringify(all));
    await within(Promise.resolve(C3x.W.cardOutsLeft()).then(() => null, () => null), 30000);
    try { await a.visit.end(); } catch (e) {}
    const owedD = C3x.W.cardOwed().filter((o) => o.card === k3.key);
    ok(!heldOf(C3x)[a.held] && owedD.length === 1 && owedD[0].sats === 710 && C3x.W.balanceAt(MINT) === 0,
      'M9 (F2): once the fee is down and the rest over, the sweep gives it back to the card whole', JSON.stringify({ owed: owedD.map((o) => [o.id, o.sats]) }));
  }

  /* ---- 18: M10. Killed after the give-back's row (`ob-<id>`) was written and before the hold went; the card picks its money up first, then
   * the sweep finds the hold. Its plan is found signed and its pieces are on the card already: the hold goes, and nothing is owed again.
   * Fails on 7305217c: a second `ob-<id>` row of 710, and a second drop-off, for money already on the card. ---- */
  {
    relay = [];
    const { H3, C3x, pass3, k3 } = await crossSetup();
    const a = await crossRefused(C3x, pass3, k3);
    const S = C3x.window.FoxyStore, set0 = S.setItem, rm0 = S.removeItem;
    const snaps = [];
    S.setItem = function (k) { snaps.push({ before: String(k), s: snap(C3x.storage) }); return set0.apply(this, arguments); };
    S.removeItem = function (k) { snaps.push({ before: String(k), s: snap(C3x.storage) }); return rm0.apply(this, arguments); };
    await C3x.W.cardOutBack(a.held).then(null, () => null);
    S.setItem = set0; S.removeItem = rm0;
    const at = snaps.findIndex((x) => x.before === 'foxy.cashu.held' && JSON.parse(x.s['foxy.flashcard.owed'] || '[]').some((r) => r && r.id === 'ob-' + a.held)
                                       && !!JSON.parse(x.s['foxy.cashu.held'] || '{}')[a.held]);
    ok(at >= 0, 'M10: a state with ob-<id> owed and the hold still there');
    try { await a.visit.end(); } catch (e) {}
    const R = page({ second: true, sharedMint: H3.mint, sharedMint2: H3.mint2, phone: C3x.phone, words: CASHIER, bridge: tillBridge, storage: snaps[at].s });
    noBooks(R, 'a cashier’s till rows are the keeper’s money (forKeeper)');
    await R.W.connect(MINT2, null, null, { remember: true }).then(() => null, () => null);
    const v = await R.W.cardVisit(MINT).then((y) => y, () => null);
    const c0 = k3.balance();
    await within(Promise.resolve(R.W.cardHandOffFresh(k3.key)).then(() => null, () => null), 20000);
    k3.tap();
    await R.W.cardWrite(k3, { pin: '1234' }).then(null, () => null);
    const c1 = k3.balance();
    const b2 = await within(Promise.resolve(R.W.cardOutBack(a.held)).then((x) => x, (e) => ({ threw: e && e.message })), 30000);
    const again = R.W.cardOwed().filter((o) => o.card === k3.key);
    ok(c1 - c0 === 710 && again.length === 0 && !heldOf(R)[a.held] && R.W.balanceAt(MINT) === 0,
      'M10: the card picks up its 710 first; the sweep’s give-back then lets the hold go and owes nothing again', JSON.stringify({ got: c1 - c0, b2, again: again.map((o) => [o.id, o.sats]) }));
    if (v) try { await v.end(); } catch (e) {}
  }

  /* ---- 19: L2. A card's pieces held at a cashier's till pay the till's own open invoice and nothing else: (b) not the invoice of a sale
   * already paid and shut by a card (`tillShut`); (a) not an invoice that is not the till's, after the cashier has left the till (the hold
   * says cashier). Fails on 7305217c: both paid. ---- */
  {
    relay = [];
    const { C3x, pass3, k3 } = await crossSetup();
    const q = await C3x.W.invoice(700, '', { lockPub: pass3.lock });
    const qs = store(C3x, 'foxy.cashu.quotes', []);
    qs.forEach((e) => { if (e && (e.hash === q.hash || e.quote === q.hash)) e.tillShut = 'card'; });
    C3x.storage.setItem('foxy.cashu.quotes', JSON.stringify(qs));
    const x = await C3x.W.cardCrossQuote(MINT, q.bolt11, 'sat');
    const visit = await C3x.W.cardVisit(MINT);
    k3.tap();
    const r = await C3x.W.cardPay(k3, { sats: x.want || x.total, holdFor: true, only: k3.key, feeMost: x.cardFee || 0 }).then((v) => v, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    const paid = await C3x.W.pay(q.bolt11, () => {}, { unit: 'sat', quote: x.quote, held: r.held, card: k3.key, changeToCard: true, cardVisit: true }).then((v) => ({ state: v && v.state }), (e) => ({ refused: e && e.message }));
    try { await visit.end(); } catch (e) {}
    ok(!!paid.refused && C3x.W.balanceAt(MINT) === 0, 'L2(b): a sale’s invoice already shut by a card is not paid from a card’s hold', JSON.stringify(paid));
  }
  {
    relay = [];
    const { K3, C3x, pass3, k3 } = await crossSetup();
    const q = await C3x.W.invoice(700, '', { lockPub: pass3.lock });
    const x = await C3x.W.cardCrossQuote(MINT, q.bolt11, 'sat');
    const visit = await C3x.W.cardVisit(MINT);
    k3.tap();
    const r = await C3x.W.cardPay(k3, { sats: x.want || x.total, holdFor: true, only: k3.key, feeMost: x.cardFee || 0 }).then((v) => v, (e) => ({ refused: (e && e.card) || (e && e.message) }));
    const hold = heldOf(C3x)[r.held] || {};
    // (the visit ended, the till left, and M visited again with the hold still there)
    try { await within(visit.end(), 20000); } catch (e) {}
    await within(Promise.resolve(C3x.W.tillLeave()).then(() => null, () => null), 20000);
    const v2 = await within(C3x.W.cardVisit(MINT), 20000);
    const other = await within(K3.W.invoice(600, ''), 20000);
    const paid = await within(C3x.W.pay(other.bolt11, () => {}, { unit: 'sat', held: r.held, card: k3.key, changeToCard: true, cardVisit: true }).then((v) => ({ state: v && v.state }), (e) => ({ refused: e && e.message })), 30000);
    try { await within(v2.end(), 20000); } catch (e) {}
    ok(hold.cashier === true && !C3x.W.tillCashier() && !!paid.refused && !!heldOf(C3x)[r.held],
      'L2(a): a hold made as a cashier never pays an invoice that is not the till’s, after the till is left; it stays held for the card', JSON.stringify({ cashier: hold.cashier, paid }));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  the suite threw: ' + ((e && e.stack) || e)); process.exit(1); });
