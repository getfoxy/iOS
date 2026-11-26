'use strict';
/* flashcard-old-card-lift.js — a card set up before the phone kept its record (unit, mint, budget and switch) withdraws in one go.
 *
 *     node tests/flashcard-old-card-lift.js
 *
 * Review of b32/ios-native, R2. The phone believes a tap's own budget and switch only from a card that proved its key in that tap
 * (CardOwner.trusted, FOXY-HIGH-16), and a withdrawal's read leaves the proof out to save its second (`noAuth`). A card whose peg was
 * kept before this build has no record, budget or switch in it, so anything in that tap that carries them (a limit of 17 or 18 bytes,
 * written unasked) would ask the keeper. Now the read asks the phone (`cardOwnerNeedsProof`) and proves the key where nothing is kept:
 * the withdrawal goes through in one go, the record is kept, and the next withdrawal asks no proof. (The lift and its put-back are
 * written as 8 bytes, `cardLimitTo`, which carry no budget: with no such step the withdrawal goes through as well, and the record stays
 * unkept, which is the control.) Run on a card of 3.1. */
process.env.FOXY_CARD_VERSION = process.env.FOXY_CARD_VERSION || '3.1';
const { funded, newCard } = require('./flashcard-kit');
const { cardGate } = require('./harness');
const { appOn, until, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const PRICE = 100000;

(async () => {
  const H = await funded({ feePpk: 0, units: ['sat', 'usd'] }, 40000);
  const a = appOn(H, { screen: 'home' });
  a.price = PRICE;
  a.offlineNow = () => false;
  const raised = [];
  a.blockedCard = (kind, over) => { raised.push(kind + ': ' + ((over && (over.title + ' ' + (over.reason || ''))) || '')); };

  const read = async (c) => {
    H.nfc = c;
    c.tap();
    a.setState({ fc: null, screen: 'flashcard', stack: ['home'] });
    a.fcRead();
    await until('the card to be read', () => a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
    await settle();
  };
  // a card of this phone's with a limit on one payment, as one set up before the phone kept its record: its peg has figures and a rate only
  const oldCard = async () => {
    const c = newCard(H);
    H.nfc = c;
    // a dollar card with a rate and a limit on one payment, set up as the page sets one up: its limits carry the budget (17 or 18 bytes)
    await H.W.cardSession('Hold the card.', (link) => H.W.cardSetUp(link, { pin: '1234', recoverable: true, unit: 'usd', tapLimit: 500, noPin: 200, price: PRICE }));
    c.tap(); await H.W.cardAdd(c, { amount: 3000, unit: 'sat', pin: '1234', price: PRICE });
    await read(c);
    const peg = H.phone.gate.pegs.find((p) => p.card === c.key);
    if (peg) { delete peg.unit; delete peg.mint; delete peg.budget; delete peg.window; }
    return { c, peg };
  };
  const withdraw = async (c) => {
    H.phone.cardApprovals = [];
    const gate = H.phone.gate;
    const from = gate.trace.length, declined = gate.declined.length;
    const was = c.balance(), tapWas = c.state.tapLimit;
    H.nfc = c;
    c.tap();
    a.fcWithdrawRun(300, '1234', undefined, undefined, 'sat');
    await until('the withdrawal to end', () => !(a._fcTaps > 0) && (c.balance() < was || gate.declined.length > declined), 20000);
    await settle();
    const steps = gate.trace.slice(from);
    return {
      came: was - c.balance(), back: c.state.tapLimit === tapWas,
      refused: gate.declined.slice(declined),
      proved: steps.some((x) => x.step === 'saw' && /^b015/.test(x.apdu)),
      lifted: steps.some((x) => x.step === 'sign' && x.allowed && x.body.label === 'set-limit' && /^00000000/.test(x.body.value)),
      value: (steps.find((x) => x.step === 'sign' && x.body.label === 'set-limit') || { body: { value: '' } }).body.value,
    };
  };

  // the phone before this fix: the withdrawal read asks no proof, and the lift is refused
  {
    H.phone.gate = cardGate();
    H.noNeedsProof = true;
    const { c, peg } = await oldCard();
    ok(!!peg && peg.budget == null && (peg.rate > 0 || Object.keys(peg.figures || {}).length > 0), 'control: an old card’s peg, figures and rate but no budget', JSON.stringify(peg));
    const r = await withdraw(c);
    ok(r.value === '0000000000000000', 'control: its lift is the 8-byte form, which carries no budget (cardLimitTo)', r.value);
    ok(!r.proved && r.refused.length === 0 && r.came >= 300, 'control: a phone with no such step asks no proof, and the withdrawal still goes through', JSON.stringify(r));
    const kept = H.phone.gate.pegs.find((p) => p.card === c.key) || {};
    ok(kept.budget == null && kept.unit == null, 'control: and nothing of its record is kept, tap after tap', JSON.stringify(kept));
    H.noNeedsProof = false;
  }
  // now: the read proves the key where nothing is kept, and the withdrawal goes through in one go
  {
    H.phone.gate = cardGate();
    const { c } = await oldCard();
    const r = await withdraw(c);
    ok(r.proved, 'the withdrawal’s read proves the card’s key, the phone keeping nothing of its record', JSON.stringify(r));
    ok(r.lifted && r.refused.length === 0 && r.came >= 300 && r.back, 'the lift signs, the money comes off, and the limit is back, in one go', JSON.stringify(r));
    const peg = H.phone.gate.pegs.find((p) => p.card === c.key) || {};
    ok(peg.budget != null && peg.window != null && peg.unit != null && peg.mint != null, 'and its record is kept now', JSON.stringify(peg));
    const again = await withdraw(c);
    ok(!again.proved && again.lifted && again.refused.length === 0 && again.came >= 300, 'the next withdrawal asks no proof, and goes through', JSON.stringify(again));
  }
  console.log('\n' + (failed ? failed + ' failed' : 'all flashcard-old-card-lift checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
