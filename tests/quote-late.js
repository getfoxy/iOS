'use strict';
/* quote-late.js — a fee quote that answers after the screen has moved on.
 *
 *     node tests/quote-late.js
 *
 * An on-chain payout and a move between mints ask the mint for a quote over Tor, which can take seconds. An earlier ask
 * (an address or an amount changed meanwhile) answering after a later one put its own address and amount under SEND,
 * and SEND paid what the earlier ask had quoted. Only the latest ask lands, only while the screen shows what it asked
 * for; SEND refuses a quote for anything else; the confirmation draws its amount and address from the quote. */
const fs = require('fs');
const path = require('path');
const { funded } = require('./flashcard-kit');
const { appOn, settle } = require('./flashcard-ui-kit');

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : '\n      ' + detail));
};

const A = 'bc1qaddressaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bc1qaddressbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

(async () => {
  const H = await funded({ feePpk: 0 }, 20000);
  const a = appOn(H, null, { send: true });
  const W = H.W;
  const trSrc = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26a-transfer.js'), 'utf8');
  const Tr = H.window.eval('(class TrMix {\n' + trSrc + '\n})');
  for (const k of Object.getOwnPropertyNames(Tr.prototype)) if (k !== 'constructor') a[k] = Tr.prototype[k].bind(a);

  // ---- on chain ----
  const asks = [];
  W.onchainQuote = (addr, sats) => new Promise((res, rej) => asks.push({ addr, sats, res, rej }));
  const paid = [];
  W.onchainPay = (plan) => { paid.push(plan); return Promise.resolve({ state: 'PAID', outpoint: '', sats: plan.sats, quote: plan.id }); };
  const planOf = (q, fee) => ({ id: 'q-' + q.sats, address: q.addr, sats: q.sats, options: [{ index: 0, fee: fee, blocks: 1 }] });

  a.setState({ screen: 'ocConfirm', ocTo: A, ocSats: 500000, ocPlan: null });
  a.ocQuote();
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 50000, ocPlan: null });
  a.ocQuote();
  await settle();
  asks[1].res(planOf(asks[1], 500));
  await settle();
  asks[0].res(planOf(asks[0], 1200));
  await settle();
  check('an earlier on-chain quote answering late is dropped',
    a.state.ocPlan && a.state.ocPlan.address === B && a.state.ocPlan.sats === 50000, JSON.stringify(a.state.ocPlan));
  a.ocPay();
  await settle();
  check('and SEND pays the address and the amount on screen', paid.length === 1 && paid[0].address === B && paid[0].sats === 50000,
    JSON.stringify(paid));

  // a quote left on screen while the amount changed under it is refused at SEND and asked again
  paid.length = 0;
  asks.length = 0;
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 60000, ocBusy: false,
    ocPlan: { id: 'q-old', address: B, sats: 6000, options: [{ index: 0, fee: 10, blocks: 1 }] }, ocFee: 0 });
  a.ocPay();
  await settle();
  check('SEND refuses a quote for another amount than the one on screen', paid.length === 0 && asks.length === 1 && asks[0].sats === 60000,
    JSON.stringify({ paid, asks: asks.map((x) => x.sats) }));
  // and one for another address
  asks.length = 0;
  // (the ask SEND made just above is still out: a plan on screen while it is cannot be paid, so this one is set as landed)
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 6000, ocBusy: false, ocQuoting: false,
    ocPlan: { id: 'q-old', address: A, sats: 6000, options: [{ index: 0, fee: 10, blocks: 1 }] }, ocFee: 0 });
  a.ocPay();
  await settle();
  check('SEND refuses a quote for another address than the one on screen', paid.length === 0 && asks.length === 1 && asks[0].addr === B);
  // a quote that answers once the person has left the confirmation lands nowhere
  asks.length = 0;
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 7000, ocPlan: null });
  a.ocQuote();
  a.setState({ screen: 'home' });
  asks[0].res(planOf(asks[0], 10));
  await settle();
  check('a quote that answers after the confirmation is left is dropped', !a.state.ocPlan);
  // the confirmation draws from the quote
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 7000, ocErr: '', ocBusy: false,
    ocPlan: { id: 'q', address: A, sats: 9000, options: [{ index: 0, fee: 10, blocks: 1 }] }, ocFee: 0 });
  a.mintName = a.mintName || (() => 'a mint');
  a.heldBlocks = a.heldBlocks || (() => '');
  let spec = null;
  try { spec = a.onchainSpec(); } catch (e) { spec = { err: String(e && e.stack) }; }
  const row = spec && spec.rows && spec.rows.filter((r) => r && JSON.stringify(r).indexOf('DELIVERED TO') >= 0)[0];
  check('the confirmation names the quote\'s address and amount', !!spec && !!row && JSON.stringify(row).indexOf(A.slice(0, 12)) >= 0
    && String(spec.amount).indexOf('9') >= 0 && String(spec.amount).indexOf('7') < 0, JSON.stringify(spec).slice(0, 600));

  // ---- asking again (ONC-C1) ----
  asks.length = 0; paid.length = 0;
  const oldPlan = { id: 'q-again', address: B, sats: 8000, options: [{ index: 0, fee: 10, blocks: 1 }] };
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 8000, ocBusy: false, ocQuoting: false, ocErr: 'x', ocPlan: oldPlan, ocFee: 0 });
  a.ocQuote();
  check('asking again clears the plan on screen at once', !a.state.ocPlan && a.state.ocFee == null && a.state.ocQuoting === true,
    JSON.stringify({ plan: a.state.ocPlan, fee: a.state.ocFee }));
  a.setState({ ocPlan: oldPlan, ocFee: 0 });
  a.ocPay();
  await settle();
  check('and SEND pays nothing while the new quote is out', paid.length === 0, JSON.stringify(paid));
  asks[0].res(planOf(asks[0], 10));
  await settle();
  a.ocPay();
  await settle();
  check('once it lands, SEND pays the new one', paid.length === 1 && paid[0].id === 'q-8000', JSON.stringify(paid.map((x) => x.id)));
  W.onchainPay = (plan) => { paid.push(plan); return Promise.resolve({ state: 'PAID', outpoint: '', sats: plan.sats, quote: plan.id }); };

  // ---- a payout whose answer was lost (ONC-X1) ----
  const cards = [];
  const realCard = a.blockedCard;
  a.blockedCard = (kind, over) => cards.push({ kind, over });
  let pendingShown = 0;
  a.showPayPending = () => { pendingShown++; };
  a.hideMelt = () => {}; a.showMelt = () => {}; a.meltSays = () => {};
  a.refreshBalance = () => {}; a.loadHistory = () => {}; a.onchainWatchLater = () => {};
  const realOpen = W.onchainOpen, realSending = W.onchainSending, realAway = W.onchainSendingAway;
  const onFile = {};
  W.onchainOpen = (id) => !!onFile[id];
  W.onchainSending = () => []; W.onchainSendingAway = () => [];
  paid.length = 0; asks.length = 0;
  W.onchainPay = (plan) => { paid.push(plan); onFile[plan.id] = true; return Promise.reject(new Error('the mint did not answer within 60s.')); };
  const lostPlan = { id: 'q-lost', address: B, sats: 50000, options: [{ index: 0, fee: 500, blocks: 1 }] };
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 50000, ocBusy: false, ocErr: '', ocPlan: lostPlan, ocFee: 0 });
  a.ocPay();
  await settle();
  check('a lost payout answer shows the pending screen, not TRY AGAIN',
    pendingShown === 1 && !a.state.ocErr && a.state.screen === 'home', JSON.stringify({ pendingShown, err: a.state.ocErr, screen: a.state.screen }));
  check('and clears the plan, so nothing on screen can pay that quote again',
    !a.state.ocPlan && !a.state.ocTo && !a.state.ocSats, JSON.stringify({ plan: a.state.ocPlan, to: a.state.ocTo, sats: a.state.ocSats }));
  a.ocQuote();
  a.ocPay();
  await settle();
  check('after it, neither asking again nor SEND pays anything', paid.length === 1 && asks.length === 0,
    JSON.stringify({ paid: paid.length, asks: asks.length }));
  // a refusal before anything was sent still offers TRY AGAIN
  paid.length = 0; pendingShown = 0;
  W.onchainPay = (plan) => { paid.push(plan); return Promise.reject(new Error('That is more than your balance.')); };
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 50000, ocBusy: false, ocErr: '', ocPlan: Object.assign({}, lostPlan, { id: 'q-short' }), ocFee: 0 });
  a.ocPay();
  await settle();
  check('a refusal with nothing on file still says why, with TRY AGAIN', pendingShown === 0 && /balance/.test(a.state.ocErr || ''),
    JSON.stringify({ pendingShown, err: a.state.ocErr }));
  // a second payout to an address that has one going through: asked first
  paid.length = 0; cards.length = 0;
  W.onchainPay = (plan) => { paid.push(plan); return Promise.resolve({ state: 'PENDING', outpoint: '', sats: plan.sats, quote: plan.id }); };
  a.announcePayment = () => {};
  W.onchainSending = () => [{ quote: 'q-lost', address: B.toUpperCase(), sats: 50000, state: 'UNKNOWN' }];
  const second = Object.assign({}, lostPlan, { id: 'q-new' });
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 50000, ocBusy: false, ocErr: '', ocPlan: second, ocFee: 0 });
  a.ocPay();
  await settle();
  const twiceCard = cards.filter((c) => c.kind === 'ocTwice')[0];
  check('a new payout to an address with one still going through is asked first', paid.length === 0 && !!twiceCard
    && twiceCard.over.retry === 'GO AHEAD' && twiceCard.over.shut && twiceCard.over.shut.label === 'CANCEL', JSON.stringify({ paid: paid.length, cards }));
  if (twiceCard) twiceCard.over.go();
  await settle();
  check('and GO AHEAD pays it', paid.length === 1 && paid[0].id === 'q-new', JSON.stringify(paid.map((x) => x.id)));
  W.onchainSending = () => [{ quote: 'q-lost', address: A, sats: 50000, state: 'UNKNOWN' }];
  paid.length = 0; cards.length = 0;
  a.setState({ screen: 'ocConfirm', ocTo: B, ocSats: 50000, ocBusy: false, ocErr: '', ocPlan: Object.assign({}, lostPlan, { id: 'q-third' }), ocFee: 0 });
  a.ocPay();
  await settle();
  check('one going through to another address asks nothing', paid.length === 1 && !cards.length, JSON.stringify({ paid: paid.length, cards }));
  // ---- the same from a card (26f-flashcard.js `fcOcNext`, `fcOcPay`) ----
  const saved = {};
  ['fcW', 'fcOutMode', 'fcReady', 'fcUnit', 'fcHeld', 'fcPayRun', 'fcOutStillHeld', 'fcOutBack', 'fcOutSettled'].forEach((k) => { saved[k] = a[k]; });
  const runs = [];
  a.fcW = () => W; a.fcOutMode = () => true; a.fcReady = () => true; a.fcUnit = () => 'sat'; a.fcHeld = () => 1e6;
  a.fcPayRun = (total, x1, x2, x3, x4, send) => runs.push(send.onchain.plan.id);
  const realCardTotal = W.cardOutTotal; W.cardOutTotal = (sats, fee) => sats + fee;
  const wasConnected = W.connected; try { W.connected = true; } catch (eC) {}
  const cardPlan = (id) => Object.assign({}, lostPlan, { id });
  const onCard = (id) => a.setState({ screen: 'ocConfirm', fc: { key: 'k', balance: 1e6 }, ocTo: B, ocSats: 50000, ocBusy: false, ocQuoting: false,
    ocErr: '', ocPlan: cardPlan(id), ocFee: 0 });
  W.onchainSending = () => []; W.onchainSendingAway = () => [];
  // a lost answer from the card's payout, the pieces with the mint: PAYMENT PENDING, the plan cleared
  pendingShown = 0;
  a.fcOutStillHeld = () => false;
  W.onchainPay = () => Promise.reject(new Error('the mint did not answer within 60s.'));
  onCard('q-card-lost');
  a.fcOcPay({ held: 'h1', card: 'c1' }, { onchain: { plan: a.state.ocPlan, fee: 0 } });
  await settle();
  check('a card payout whose answer was lost shows PAYMENT PENDING and clears the plan', pendingShown === 1 && !a.state.ocPlan && !a.state.ocTo && !a.state.ocSats,
    JSON.stringify({ pendingShown, plan: a.state.ocPlan, to: a.state.ocTo }));
  // NEXT on a quote already on file reads no card
  onFile['q-card-lost'] = true;
  runs.length = 0; pendingShown = 0;
  onCard('q-card-lost');
  a.fcOcNext();
  await settle();
  check('NEXT on a quote already with the mint reads no card, and says it is pending', runs.length === 0 && pendingShown === 1 && !a.state.ocPlan,
    JSON.stringify({ runs, pendingShown }));
  // a new payout to an address with one going through: asked first, then GO AHEAD reads the card
  cards.length = 0; runs.length = 0;
  W.onchainSending = () => [{ quote: 'q-card-lost', address: B, sats: 50000, state: 'UNKNOWN' }];
  onCard('q-card-new');
  a.fcOcNext();
  await settle();
  const cardTwice = cards.filter((c) => c.kind === 'ocTwice')[0];
  check('from a card, a new payout to an address with one going through is asked first', runs.length === 0 && !!cardTwice
    && cardTwice.over.retry === 'GO AHEAD', JSON.stringify({ runs, cards: cards.map((c) => c.kind) }));
  if (cardTwice) cardTwice.over.go();
  await settle();
  check('and GO AHEAD reads the card for it', runs.length === 1 && runs[0] === 'q-card-new', JSON.stringify(runs));
  Object.keys(saved).forEach((k) => { a[k] = saved[k]; });
  W.cardOutTotal = realCardTotal; try { W.connected = wasConnected; } catch (eC) {}

  W.onchainOpen = realOpen; W.onchainSending = realSending; W.onchainSendingAway = realAway;
  a.blockedCard = realCard;

  // ---- between mints ----
  const trAsks = [];
  W.transferQuote = (from, sats) => new Promise((res, rej) => trAsks.push({ from, sats, res, rej }));
  const toMint = W.mintUrl;
  a.moneyBusy = () => false;
  a.setState({ screen: 'trConfirm', trFrom: 'https://other.test', trTo: toMint, trSats: 100000, trUnit: 'sat', trPlan: null });
  a.quoteTransfer();
  a.setState({ screen: 'trConfirm', trFrom: 'https://other.test', trTo: toMint, trSats: 1000, trUnit: 'sat', trPlan: null });
  a.quoteTransfer();
  await settle();
  trAsks[1].res({ from: 'https://other.test', to: toMint, net: 1000, sats: 1000, feeSats: 5 });
  await settle();
  trAsks[0].res({ from: 'https://other.test', to: toMint, net: 100000, sats: 100000, feeSats: 200 });
  await settle();
  check('an earlier transfer quote answering late is dropped', a.state.trPlan && a.state.trPlan.net === 1000, JSON.stringify(a.state.trPlan));
  trAsks.length = 0;
  a.refuseSwitchWhileBusy = () => false;
  let moved = 0;
  W.moveRun = () => { moved++; return Promise.resolve({ sats: 1 }); };
  a.setState({ trSats: 2000, trBusy: false });
  a.runTransfer();
  await settle();
  check('a transfer quote for another amount is asked again, never run', moved === 0 && trAsks.length === 1 && trAsks[0].sats === 2000,
    JSON.stringify({ moved, asks: trAsks.map((x) => x.sats) }));

  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
