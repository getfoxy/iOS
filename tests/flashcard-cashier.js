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
const { funded, newCard, binaryLoad, settle } = require('./flashcard-kit');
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
    const hist = store(C, 'foxy.cashu.log', []).filter((e) => e && e.hash === (paid && paid.hash));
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

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  the suite threw: ' + ((e && e.stack) || e)); process.exit(1); });
