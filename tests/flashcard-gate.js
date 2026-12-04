'use strict';
/* flashcard-gate.js — every flow that takes money off the keeper's own card, held to the keeper's yes as the phone holds it.
 *
 *     node tests/flashcard-gate.js            (--record writes tests/fixtures/card-gate-flows.json)
 *
 * The phone signs the card's limit lifted, and put back, only against a yes the keeper gave before the card was held up
 * (NativeSeedBridge.swift `cardOwnerAllows`). Here the screens (build/app/26f-flashcard.js) run against the real wallet and the
 * model of a card of 2.3, with the phone's rule modelled in tests/harness.js (`cardGate`) and fed the card's own answers as the
 * sheet carried them: WITHDRAW, RENEW, the backup's move to this phone, a per tap limit that recuts the money, the SWAP's first
 * tap, TRANSFER and RESET of a card with money. For each: one yes asked, naming the lift; no signature the rule refuses; the
 * money where it should be; and the card's limits as they were. With --record each flow's steps are written for FoxyTests to
 * replay through the Swift itself (CardGateReplayTests). */
const fs = require('fs');
const path = require('path');
const { funded, newCard, MINT, MINT2 } = require('./flashcard-kit');
const { cardGate, cardAuthFor } = require('./harness');
const { appOn, until, pad, settle, keyIn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const PRICE = 100000;
const flows = [];

(async () => {
  const H = await funded({ second: true }, 40000);
  const a = appOn(H, { screen: 'home' });
  a.price = PRICE;
  a.offlineNow = () => false;
  const raised = [];
  const overs = [];
  a.blockedCard = (kind, over) => { raised.push(kind + ': ' + ((over && (over.title + ' ' + (over.reason || ''))) || '')); overs.push({ kind, over: over || {} }); };
  const lastOver = (kind) => { const x = overs.filter((o) => o.kind === kind).slice(-1)[0]; return x ? x.over : null; };

  const setUp = async (c, sats) => {
    c.tap();
    await H.W.cardSetUp(c, { pin: '1234' });
    c.tap();
    await H.W.cardAdd(c, { amount: sats, unit: 'sat', pin: '1234', price: PRICE });
    // a limit on one payment of 1,000 sats ($1.00 at this price)
    c.tap();
    await H.W.cardSetLimit(c, { sats: 1000, tap: true, price: PRICE });
  };
  const read = async (c) => {
    H.nfc = c;
    c.tap();
    a.setState({ fc: null, screen: 'flashcard', stack: ['home'] });
    a.fcRead();
    const good = await until('the card to be read', () => a.state.fc && a.state.fc.key === c.key && !(a._fcTaps > 0));
    if (!good) console.log('fc: ' + JSON.stringify(a.state.fc && { key: a.state.fc.key, check: a.state.fc.check }) + ' taps ' + a._fcTaps + ' screen ' + a.state.screen + ' ' + JSON.stringify(a.toasts));
    await settle();
  };
  /* One flow under a fresh model of the rule: `run` starts it, `done` says when it has ended. */
  const flow = async (name, c, run, done, o) => {
    const lifting = !(o && o.noLift);
    const gate = cardGate();
    H.phone.gate = gate;
    H.phone.cardApprovals = [];
    const tapWas = c.state.tapLimit;
    H.nfc = c;
    c.tap();
    run();
    if (!(await until(name + ' to end', () => done() && !(a._fcTaps > 0)))) {
      console.log('  ' + name + ': screen ' + a.state.screen + ', toasts ' + JSON.stringify(a.toasts.slice(-3)) + ', cards ' + JSON.stringify(raised.slice(-2)));
    }
    await settle();
    const lifts = H.phone.cardApprovals.filter((m) => m.lift === true);
    if (lifting) ok(lifts.length === 1, name + ': one yes asked before the tap, naming the lift', JSON.stringify(H.phone.cardApprovals.map((m) => [m.label, m.lift])));
    else ok(H.phone.cardApprovals.length === 0, name + ': nothing asked: the card has no limit to lift', JSON.stringify(H.phone.cardApprovals.map((m) => [m.label, m.lift])));
    ok(gate.declined.length === 0, name + ': nothing it asked the phone to sign was refused', gate.declined.join(' / '));
    ok(!gate.unwatched, name + ': every signature was asked inside a session the phone carried', String(gate.unwatched || 0));
    const lifted = gate.trace.some((x) => x.step === 'sign' && x.allowed && x.body.label === 'set-limit' && /^00000000/.test(x.body.value));
    if (lifting) ok(lifted, name + ': the card’s limit was lifted under that yes');
    else ok(!gate.trace.some((x) => x.step === 'sign' && x.body.label === 'set-limit'), name + ': and no limit was signed');
    flows.push({ flow: name, lifts: lifting, steps: gate.trace });
    return { gate, tapWas };
  };

  const c = newCard(H);
  await setUp(c, 6000);
  await read(c);
  ok(a.state.fc.tap && a.state.fc.tap.limited, 'a card of this phone’s, with a limit on one payment', JSON.stringify(a.state.fc.tap));

  // WITHDRAW
  {
    const was = c.balance();
    const r = await flow('WITHDRAW', c, () => a.fcWithdrawRun(500, '1234'), () => c.balance() < was);
    ok(c.balance() <= was - 500 && c.state.tapLimit === r.tapWas, 'WITHDRAW: the money came off and the limit is back', c.balance() + ' / ' + c.state.tapLimit);
  }
  // RENEW
  {
    await read(c);
    const was = c.balance();
    let renewed = false;
    const r = await flow('RENEW', c, () => { a.fcRenew(); pad(a).type('1234'); }, () => (renewed = renewed || a.state.screen === 'paid'));
    ok(c.balance() === was && c.state.tapLimit === r.tapWas, 'RENEW: the same money on the card, and the limit back', c.balance() + ' / ' + c.state.tapLimit);
  }
  // the SWAP's first tap: what the swap spends, taken off the card (the swap itself is not this suite's)
  {
    await read(c);
    const was = c.balance();
    a._swapCard = { key: c.key };
    a.swapUnits = () => ({ from: 'sat', to: 'usd' });
    a.fcPinOr = (o, then) => then('1234');
    H.W.swapRun = () => Promise.resolve({ state: 'pending' });
    H.W.swapQuote = () => Promise.resolve({ total: 300, expiresAt: Date.now() + 600000 });
    a.fcSwapPending = () => { a._swapHalf = true; };
    await flow('SWAP', c, () => a.fcSwapGo({ total: 300, expiresAt: Date.now() + 600000 }), () => c.balance() < was && (!!a._swapHalf || raised.some((x) => /^fc-swap-back/.test(x))));
  }
  // RESET of a card with money on it
  {
    await read(c);
    await flow('RESET', c, () => a.fcResetRun('1234'), () => !c.state.owner);
    ok(!c.state.owner && c.balance() === 0, 'RESET: the money came off and the card is reset');
  }
  // TRANSFER, on a card of its own
  {
    const d = newCard(H);
    await setUp(d, 3000);
    await read(d);
    const quote = await H.W.cardTransferQuote(a._fcCard, MINT2);
    a.state.fcMove = { to: MINT2, have: d.balance(), unit: 'sat', quote };
    const r = await flow('TRANSFER', d, () => a.fcMoveRun('1234'), () => !!(a.state.fcMove && a.state.fcMove.busy === false) || a.state.fcMove === null || /n\.test/.test(d.state.record.mint || ''));
    ok(/n\.test/.test(d.state.record.mint || '') && d.balance() > 0 && d.state.tapLimit === r.tapWas, 'TRANSFER: the card at the other mint, its money on it, its limit as it was',
       (d.state.record.mint || '') + ' / ' + d.balance() + ' / ' + d.state.tapLimit);
  }

  // a per tap limit that recuts the money under it
  {
    // (a card of its own, which holds pieces larger than the new limit once a little is taken off it)
    const e = newCard(H);
    await setUp(e, 4000);
    await read(e);
    const was = e.balance();
    await flow('WITHDRAW BEFORE A RECUT', e, () => a.fcWithdrawRun(300, '1234'), () => e.balance() < was);
    await read(e);
    ok(a.fcAbove(a._fcCard, 100, a.fcLimitUnit(), true) > 0, 'the card holds pieces larger than a limit of 100', JSON.stringify(a._fcCard.pieces.map((x) => x.amount)));
    let said = false;
    await flow('RECUT', e, () => a.fcLimitRun(100, true, 0.1, '1234'), () => (said = said || a.toasts.some((t) => /limit set/.test(t))));
    ok(a.toasts.some((t) => /recut under it/.test(t)), 'RECUT: the money was recut under the new limit', a.toasts.slice(-1)[0]);
    ok(e.state.tapLimit === 100, 'RECUT: the new limit on one payment is on the card', String(e.state.tapLimit));
  }
  /* A limit on one payment set from the card's screen of a bitcoin card, typed in sats: the yes carries the number the card is written
   * with (sats, the card's own unit), the alert says it, and the phone signs that write and no other. */
  {
    const v = newCard(H);
    await setUp(v, 2000);
    await read(v);
    const gate = cardGate();
    H.phone.gate = gate;
    H.phone.cardApprovals = [];
    H.nfc = v;
    v.tap();
    a.fcLimitRun(3000, true, 0, undefined);
    await until('the limit to be set', () => a.toasts.some((t) => /limit set/.test(t)) && !(a._fcTaps > 0));
    await settle();
    const yes = H.phone.cardApprovals.filter((m) => m.label === 'set-limit' && m.figures);
    ok(yes.length === 1 && yes[0].unit === 'sat' && yes[0].numbers && yes[0].numbers.tap === 3000 && v.state.tapLimit === 3000 && gate.declined.length === 0,
       'LIMIT on a bitcoin card: 3,000 sats asked as 3,000 sats, the number written, and signed',
       JSON.stringify({ yes: yes.map((m) => [m.figures, m.numbers, m.unit]), written: v.state.tapLimit, declined: gate.declined }));
  }

  /* A move's record is signed against the yes kept for its card until the card takes it (SET_CARD answered 9000): a TRANSFER whose
   * card left before it was told its new mint is finished by TAP CARD, whose record is signed then. */
  {
    const g = newCard(H);
    await setUp(g, 2000);
    await read(g);
    const quote = await H.W.cardTransferQuote(a._fcCard, MINT2);
    a.state.fcMove = { to: MINT2, have: g.balance(), unit: 'sat', quote };
    const gate = cardGate();
    H.phone.gate = gate;
    H.phone.cardApprovals = [];
    H.nfc = g;
    // the card leaves just before it is told its new mint: armed by the tap the second sheet begins with (the first takes the money off, M3)
    const tap0 = g.tap.bind(g);
    let taps = 0;
    g.tap = () => { tap0(); taps += 1; if (taps === 2) { g.leaveBefore('32', 1); g.tap = tap0; } };
    a.fcMoveRun('1234');
    await until('the card to be asked for again', () => !!lastOver('fc-move-tap') && !(a._fcTaps > 0));
    ok(g.balance() === 0 && /m\.test/.test(g.state.record.mint), 'TRANSFER cut short: the money crossed, and the card was not told its new mint', g.state.record.mint);
    lastOver('fc-move-tap').go();
    await until('TRANSFER to be finished', () => /n\.test/.test(g.state.record.mint || '') && g.balance() > 0 && !(a._fcTaps > 0));
    await settle();
    ok(gate.declined.length === 0, 'TRANSFER FINISHED: nothing it asked the phone to sign was refused', gate.declined.join(' / '));
    ok(/n\.test/.test(g.state.record.mint || '') && g.balance() > 0, 'TRANSFER FINISHED: TAP CARD wrote the record and the money, under the move kept for it', g.state.record.mint + ' / ' + g.balance());
    ok(gate.moves.length === 0, 'and the move is done with once the card took it');
    flows.push({ flow: 'TRANSFER FINISHED', lifts: true, steps: gate.trace });
  }

  /* SWITCH TO under ADD FUNDS: an empty card at another mint is told this phone's mint in the tap that writes the funds, under the
   * keeper's set-card yes asked before it is held up. */
  {
    const f = newCard(H);
    H.nfc = f;
    f.tap();
    await H.W.cardSetUp(f, { pin: '1234' });
    await H.W.connect(MINT2, null, null, { remember: false });
    await H.W.claim((await H.W.invoice(3000, '')).hash);
    await a.refreshBalance();
    await read(f);
    const gate = cardGate();
    H.phone.gate = gate;
    H.phone.cardApprovals = [];
    a.fcAdd();
    const sw = lastOver('fc-other-mint');
    ok(!!sw && /^SWITCH TO/.test(sw.retry || ''), 'ADD FUNDS on an empty card at another mint offers SWITCH TO', sw && sw.retry);
    sw.go();
    f.tap();
    keyIn(a, 500);
    await until('the funds to be on the card at the new mint', () => /n\.test/.test(f.state.record.mint || '') && f.balance() === 500 && !(a._fcTaps > 0));
    await settle();
    const asked = H.phone.cardApprovals.map((m) => [m.label, m.mint, (m.units || []).join(), m.keep, m.card]);
    ok(JSON.stringify(asked) === JSON.stringify([['set-card', MINT2, '', true, f.key]]), 'SWITCH TO: one yes asked before the tap, for this card, at the new mint, in either currency (a card holds both)', JSON.stringify(asked));
    ok(gate.declined.length === 0, 'SWITCH TO: nothing it asked the phone to sign was refused', gate.declined.join(' / '));
    ok(/n\.test/.test(f.state.record.mint || '') && f.balance() === 500, 'SWITCH TO: the card is at the new mint with the funds', f.state.record.mint + ' / ' + f.balance());
    flows.push({ flow: 'SWITCH TO', lifts: false, steps: gate.trace });
    // (what follows is no part of SWITCH TO's trace: a gate of its own, kept nowhere)
    H.phone.gate = cardGate();
  }


  /* The ways round the rule, as refusals: the phone's rule refuses each (the model here, and the Swift through the replay). A page
   * asking for these is a page that has been got at; the honest flows above never do. */
  {
    let g = cardGate();
    const key = '02' + '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
    const hx = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
    /* a rate a keeper can agree to (100 to 20,000 sats a dollar, CardOwner.rateLowest...rateHighest): 9,700, about $10,300 for one bitcoin.
     * (It was 97,000, about $1,030, which no price check takes; since B3-H7 a card's rate outside them is never taken as agreed.) */
    const R = 9700;
    // the card's record (GET_CARD): its unit (1 dollars, 0 bitcoin), its mint, and its budget and no-PIN switch as a card says them unset
    const record = (unit) => { const b = Buffer.alloc(106 + 14); b[2] = unit; b[105] = 14; Buffer.from('https://m.test').copy(b, 106); g.saw('b016000000', b.toString('hex') + '9000'); };
    /* A card of 2.3 read as its owner's phone reads it: its record (`o.unit`, a dollar card by default), then GET_INFO P1 = 4 with these
     * figures (59 bytes; `len` 30 for P1 = 0's thirty, which says nothing of the limit on one payment) and the rate (`o.rate`, else R),
     * the limit on one payment and the rate said to its owner's grant alone, which the phone asks first (`o.owner`, unless `o.quick`:
     * a read before the grant). */
    const info = (len, day, tap, noPin, o) => {
      if (o && o.owner !== undefined ? o.owner : !(o && o.quick)) grant();
      record(o && o.unit !== undefined ? o.unit : 1);
      const n = len === 30 ? 30 : 59;
      const b = Buffer.alloc(n);
      b[0] = 2; b[1] = 3; b[6] = 0xff; b[16] = 1;
      b.writeUInt32BE(day, 12);
      if (n >= 42) { b.writeUInt32BE(tap, 30); b.writeUInt32BE(noPin, 34); }
      if (n >= 51) b.writeUInt32BE(o && o.rate !== undefined ? o.rate : R, 44);
      g.saw('b001' + (n === 30 ? '00' : '04') + '0000', b.toString('hex') + '9000');
    };
    /* its key, and its proof (AUTH, the generator's secret 1) over this tap's nonce from the phone, as the page's full read asks it: only a
     * card that proved its key has its rate, figures and record kept as the keeper's (CardOwner.trusted, FOXY-HIGH-16) */
    const sawKey = () => { g.saw('b010000000', key + '9000'); const a = cardAuthFor(1n, undefined, g.nonce()); g.saw(a.apdu, a.answer); };
    const grant = () => g.saw('b0450000033001009000'.slice(0, 16), '9000');
    // SET_LIMIT's value: the figures given, and with all four the card's budget (7) before the rate, as 2.3 takes them (17 bytes)
    const sign = (want, why, ...fig) => {
      const value = fig.length === 4 ? hx(fig[0]) + hx(fig[1]) + hx(fig[2]) + '07' + hx(fig[3]) : fig.map(hx).join('');
      const got = g.allows({ key, label: 'set-limit', nonce: '07'.repeat(16), value });
      ok(got === want, 'the rule ' + (want ? 'signs' : 'refuses') + ' ' + why, '[' + fig.join(', ') + ']');
    };
    // D and E: a quick card read before the grant says 0 for its limit on one payment
    g.begin(); sawKey(); info(59, 1000, 0, 50, { quick: true });
    sign(false, 'D: the limit on one payment written to 0 with nobody asked', 1000, 0, 50, R);
    g.end();
    g.approve({ label: 'set-limit', lift: true });
    g.begin(); sawKey(); info(59, 1000, 0, 50, { quick: true });
    sign(false, 'E: a lift from a figure read before the grant', 0, 0, 50, R);
    grant(); info(59, 1000, 200, 50, { quick: true });
    sign(true, 'the lift after the grant', 0, 0, 50, R);
    sign(false, 'E: the put-back without the limit on one payment', 1000, 0, 50, R);
    sign(true, 'the put-back as the card said it', 1000, 200, 50, R);
    g.end();
    // A, B: a part lift, a lift over a kept one, the day put back alone
    g.approve({ label: 'set-limit', lift: true });
    g.begin(); sawKey(); info(59, 1000, 200, 50);
    sign(false, 'A: a part lift, the day alone', 0);
    sign(true, 'the lift', 0, 0);
    sign(false, 'A: a second lift over the kept one', 0, 0);
    sign(false, 'B: the day put back alone', 1000);
    sign(false, 'B: the limit on one payment put back alone', 0, 200);
    sign(true, 'the put-back', 1000, 200);
    g.end();
    // C: P1 = 0's thirty bytes
    g.approve({ label: 'set-limit', lift: true });
    g.begin(); sawKey(); info(30, 1000, 0, 0);
    sign(false, 'C: a lift from an answer that says nothing of the limit on one payment', 0, 0);
    g.end();
    // F, G: a put-back signed and never sent is not taken as done by GET_KEY or a P1 = 0 answer
    g.approve({ label: 'set-limit', lift: true });
    g.begin(); sawKey(); info(59, 1000, 200, 50);
    sign(true, 'the lift', 0, 0, 50, R);
    sign(true, 'the put-back, never sent', 1000, 200, 50, R);
    sawKey(); info(30, 1000, 0, 0);
    g.end();
    g.begin(); sawKey(); info(59, 0, 0, 50);
    sign(true, 'F/G: the next tap that finds it lifted puts it back', 1000, 200, 50, R);
    info(59, 1000, 200, 50);
    g.end();
    g.begin(); sawKey(); info(59, 0, 0, 50);
    /* (AND-H10: the figures this card said to its owner's grant at its first read here are held as the keeper's; a card found lifted
     * with no lift kept is written back to them with nobody asked, and to nothing else) */
    sign(true, 'and once it is seen put back, only the keeper\u2019s figures, held at its first owner\u2019s read', 1000, 200, 50, R);
    sign(false, 'and nothing else', 0, 0, 50, R);
    g.end();
    // N2: no key said in the tap; another card's
    g.approve({ label: 'set-limit', lift: true });
    g.begin(); info(59, 1000, 200, 50);
    sign(false, 'a lift with no key said in the tap', 0, 0, 50, R);
    g.saw('b010000000', '03' + '22'.repeat(32) + '9000');
    sign(false, 'a lift for another card than the one held', 0, 0, 50, R);
    g.end();
    // H: a yes to a limit is no yes to none (0, no limit), and none is signed only where the yes named it (`off`)
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 500 }, unit: 'usd' });
    g.begin(); sawKey(); info(59, 0, 200, 50);
    sign(false, 'H: the limit on one payment taken off under a yes to a limit', 0, 0, 50, R);
    sign(true, 'the limit the yes was for', 0, 500, 50, R);
    g.end();
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 0 }, unit: 'usd', off: ['tap'] });
    g.begin(); sawKey(); info(59, 0, 500, 50);
    sign(false, 'H: a limit written under a yes to none', 0, 900, 50, R);
    sign(true, 'no limit, as the yes named it', 0, 0, 50, R);
    g.end();
    /* I: "no owner" signs nothing unasked, in the tap the card took its owner or later (red team 2026-11-19: a phone restored from the
     * words has no list of the cards it set up, so its own card relayed saying "no owner" was signed any limit). A card of 2.3 takes its
     * set-up's numbers under its PIN (SET_LIMIT_PIN) before the claim; nothing the owner key signs is needed for them. */
    const unowned = () => { const b = Buffer.alloc(59); b[0] = 2; b[1] = 3; b[6] = 0xff; g.saw('b001040000', b.toString('hex') + '9000'); };
    g.begin(); sawKey(); unowned(); g.saw('b043000041' + '04' + '55'.repeat(64), '9000');
    sign(false, 'I: the set-up\u2019s limits, in the tap the card took its owner: the card\u2019s "no owner" is not taken', 0, 500, 100);
    sign(false, 'I: nor any limit at all with a rate of 1', 0, 4294967295, 4294967295, 1);
    g.end();
    g.begin(); sawKey(); unowned();
    sign(false, 'I: the same card later, saying it has no owner', 0, 4294967295, 4294967295);
    g.end();
    /* J: a yes to a limit binds its number, and what it is counted in. A yes to $10 without a PIN never signs 0xFFFFFFFF cents (no
     * limit in all but name), nor a daily limit likewise; a yes in sats is no yes to the same number of cents. */
    g.approve({ label: 'set-limit', figures: ['noPin'], numbers: { noPin: 1000 }, unit: 'usd' });
    g.begin(); sawKey(); info(59, 2000, 1000, 500);
    sign(false, 'J: $42,949,672.95 without a PIN under a yes to $10', 2000, 1000, 4294967295, R);
    sign(false, 'J: a cent more than the yes was for', 2000, 1000, 1001, R);
    sign(true, 'the $10 the yes was for', 2000, 1000, 1000, R);
    g.end();
    g.approve({ label: 'set-limit', figures: ['day'], numbers: { day: 3000 }, unit: 'usd' });
    g.begin(); sawKey(); info(59, 2000, 1000, 500);
    sign(false, 'J: the daily limit likewise', 4294967295, 1000, 500, R);
    g.end();
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 5000 }, unit: 'sat' });
    g.begin(); sawKey(); info(59, 0, 1000, 500, { unit: 1 });
    sign(false, 'J: 5,000 sats said yes to, $50 written to a dollar card', 0, 5000, 500);
    sign(false, 'J: the same number with the rate, which the card counts in cents', 0, 5000, 500, R);
    g.end();
    /* the same key read as a bitcoin card: its record is kept as the dollar card's it proved itself in above, so its unit is that one,
     * whatever a later read says (Peg.unit, FOXY-HIGH-16); the record changes only by a SET_CARD this phone signed and the card took */
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 5000 }, unit: 'sat' });
    g.begin(); sawKey(); info(59, 0, 1000, 500, { unit: 0 });
    sign(false, 'K: 5,000 sats on a card kept as a dollar card, which now says bitcoin', 0, 5000, 500);
    g.end();
    /* a bitcoin card with nothing kept of its record yet: its own, as it proved itself in this tap (the card reset under this phone's
     * signature first, which lets go of all the phone kept for its key) */
    g.approve({ label: 'reset', value: '' });
    g.begin(); sawKey();
    ok(g.allows({ key, label: 'reset', nonce: '07'.repeat(16), value: '' }), 'the reset the yes was for');
    g.saw('b0510000', '9000');
    g.end();
    ok(!g.pegs.some((x) => x.card === key), 'and nothing is kept for its key after it', JSON.stringify(g.pegs));
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 5000 }, unit: 'sat' });
    g.begin(); sawKey(); info(59, 0, 1000, 500, { unit: 0 });
    sign(true, 'the 5,000 sats the yes was for, on a bitcoin card', 0, 5000, 500);
    g.end();
    /* M04 (backlog 551, Android's RECORD_KEPT_AT_INFO): the record a card proved itself with is kept at GET_INFO, where "has an owner" is
     * first known in a tap that reads GET_KEY, AUTH, the grant, GET_CARD and GET_INFO. It was kept nowhere, so a later read saying the
     * other unit was believed: here a yes in dollars for a card that proved itself a bitcoin card, which counts the number in sats */
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 5000 }, unit: 'usd' });
    g.begin(); sawKey(); info(59, 0, 1000, 500, { unit: 1 });
    sign(false, 'M04: $50 said yes to, 5,000 sats written to a card kept as a bitcoin card at its read, which now says dollars', 0, 5000, 500);
    g.end();
    /* K: a lift and a yes to the daily limit in one tap. After the lift the card is seen lifted; the daily limit's yes holds the limit on
     * one payment to what it was before the lift, never the 0 the lift left. And a card left lifted by an earlier tap, its lift kept. */
    /* (the bitcoin card it proved itself above: since M04 its record is kept, and a yes in dollars is no yes for it) */
    g.approve({ label: 'set-limit', lift: true });
    g.approve({ label: 'set-limit', figures: ['day'], numbers: { day: 3000 }, unit: 'sat' });
    g.begin(); sawKey(); info(59, 2000, 1000, 500, { unit: 0 });
    sign(true, 'the lift', 0, 0, 500, R);
    sign(false, 'K: the daily limit’s yes taking off the limit on one payment', 3000, 0, 500, R);
    sign(true, 'the daily limit chosen, the limit on one payment as it was before the lift', 3000, 1000, 500, R);
    g.end();
    g.approve({ label: 'set-limit', lift: true });
    g.begin(); sawKey(); info(59, 2000, 1000, 500, { unit: 0 });
    sign(true, 'a lift, and the card leaves lifted', 0, 0, 500, R);
    g.end();
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 700 }, unit: 'sat' });
    g.begin(); sawKey(); info(59, 0, 0, 500, { unit: 0 });
    sign(false, 'K: a card left lifted: a yes to the limit on one payment leaving the daily limit lifted', 0, 700, 500, R);
    sign(true, 'the daily limit as it was before the lift', 2000, 700, 500, R);
    g.end();
    /* L: a limit's rate is how the card weighs a payment in the other unit against its limits. The keeper's rule (2026-11-19, "10%
     * everywhere"): every rate signed without a yes that named it has a price within 10% of the agreed one for the card (taken at the first
     * owner's read where none was kept), the card's own included, and near what the card holds; further off, or a card's first, only
     * under a yes that named it, which becomes the rate agreed. A lift and its put-back are held the same. */
    /* (L is about the rate: a card this phone has kept nothing for, no lift and no figures, as at its first owner's read here; a gate of
     * its own, so the flow recorded for the phone's replay starts from nothing kept too) */
    flows.push({ flow: 'ATTACKS', lifts: false, steps: g.trace });
    g = cardGate();
    g.begin(); sawKey(); info(59, 1000, 200, 50, { owner: false });
    sign(false, 'L: a rate with nobody asked, the card having said none to its owner', 1000, 200, 50, R);
    info(59, 1000, 200, 50);
    sign(false, 'L: a rate that would make every limit nothing', 1000, 200, 50, 4294967295);
    sign(false, 'L: a rate that would make every payment too large', 1000, 200, 50, 1);
    sign(false, 'L: a rate twice the card\u2019s own and the agreed one', 1000, 200, 50, 2 * R);
    sign(false, 'L: a rate whose price is a sat more than 10% under the agreed one (the card\u2019s at this first read)', 1000, 200, 50, Math.floor(R * 10 / 9) + 1);
    sign(false, 'L: a rate whose price is a sat more than 10% over it', 1000, 200, 50, Math.ceil(R * 10 / 11) - 1);
    sign(true, 'a rate whose price is 10% under the agreed one, unasked', 1000, 200, 50, Math.floor(R * 10 / 9));
    sign(false, 'L: and 10% on top of that, a rate signed in the tap being no stepping stone', 1000, 200, 50, Math.floor(R * 1.21));
    sign(true, 'and the card\u2019s own rate written again', 1000, 200, 50, R);
    g.end();
    g.begin(); sawKey(); info(59, 1000, 200, 50, { rate: 0 });
    sign(false, 'L: a card\u2019s first rate, unasked', 1000, 200, 50, R);
    sign(false, 'L: and none written again, none not being within 10% of the agreed rate', 1000, 200, 50, 0);
    g.end();
    g.approve({ label: 'set-limit', rate: 1500 });
    g.begin(); sawKey(); info(59, 1000, 200, 50, { rate: 0 });
    sign(false, 'L: another rate than the one the keeper was shown', 1000, 200, 50, 1600);
    sign(false, 'L: the rate shown, with a figure changed', 1000, 9, 50, 1500);
    sign(true, 'the rate the keeper was shown, as the card\u2019s first, and the rate agreed from here', 1000, 200, 50, 1500);
    g.end();
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 700 }, unit: 'usd' });
    g.begin(); sawKey(); info(59, 1000, 200, 50, { rate: 1500 });
    sign(false, 'L: a yes to a limit, with a rate past 10% of the agreed one that it did not name', 1000, 700, 50, 2000);
    sign(true, 'a yes to a limit, with a rate within 10% of the agreed one', 1000, 700, 50, 1600);
    g.end();
    g.approve({ label: 'set-limit', figures: ['tap'], numbers: { tap: 800 }, unit: 'usd', rate: 2000 });
    g.begin(); sawKey(); info(59, 1000, 700, 50, { rate: 1600 });
    sign(true, 'the limit, at the rate the yes named, now the rate agreed', 1000, 800, 50, 2000);
    g.end();
    g.approve({ label: 'set-limit', lift: true });
    g.begin(); sawKey(); info(59, 1000, 800, 50, { rate: 2000 });
    sign(false, 'L: a lift with a rate far off', 0, 0, 50, 4294967295);
    sign(false, 'L: a lift at twice the agreed rate', 0, 0, 50, 4000);
    sign(true, 'the lift at the card\u2019s own rate', 0, 0, 50, 2000);
    sign(false, 'L: the put-back with a rate far off', 1000, 800, 50, 1);
    sign(false, 'L: the put-back at twice the agreed rate (F1: a lift\u2019s yes walked it so)', 1000, 800, 50, 4000);
    sign(true, 'the put-back at the card\u2019s own rate', 1000, 800, 50, 2000);
    g.end();
    g.approve({ label: 'set-limit', lift: true });
    g.begin(); sawKey(); info(59, 1000, 800, 50, { rate: R });
    sign(false, 'L: a lift at the card\u2019s own rate, more than 10% from the agreed one (a card walked before the rule, or a tap torn after a yes)', 0, 0, 50, R);
    g.end();
    flows.push({ flow: 'ATTACKS ON THE RATE', lifts: false, steps: g.trace });
  }

  /* What a flow's bytes say, without what changes from run to run (card keys, nonces, signatures, refund keys): each yes, each
   * session, the limits each GET_INFO said, each signature's label, figures and answer. */
  const print = (f) => f.flow + ': ' + f.steps.map((x) => {
    if (x.step === 'approve') return 'yes ' + [x.body.label, x.body.mint || '', (x.body.units || []).join('+'), (x.body.figures || []).join('+'), x.body.keep ? 'keep' : '', x.body.lift ? 'lift' : '', x.body.value || '', x.body.rate || ''].join('/');
    if (x.step === 'saw') {
      const ins = x.apdu.slice(2, 4), n = x.answer.length / 2 - 2;
      return 'saw ' + ins + ':' + n + (ins === '01' ? ':' + x.answer.slice(24, 32) + (n >= 42 ? x.answer.slice(60, 76) : '') + (n >= 51 ? ':' + x.answer.slice(88, 96) : '') : '');
    }
    if (x.step === 'sign') return 'sign ' + x.body.label + ':' + (x.body.label === 'set-limit' ? x.body.value : x.body.value.slice(0, 2) + x.body.value.slice(198)) + ':' + x.allowed;
    return x.step;
  }).join(' ');
  /* A withdraw from a card with a per-second limit alone (no daily limit), its screen last drawn from the read after
   * a load, which a quick card answers without its owner's grant: 0 for its limit on one payment. The screen took that 0 for no limit
   * and asked nothing; the tap's own read, with the owner's grant, said the limit, lifted it, and the phone refused the lift. The rule the screen asks by is the wallet's own (`cardLiftWanted`), and a figure not said is asked about. */
  await H.W.connect(MINT, null, null, { remember: false });
  await H.W.claim((await H.W.invoice(20000, '')).hash);
  await a.refreshBalance();
  {
    const w = newCard(H);
    await setUp(w, 3000);
    // read on its own screen with the owner's grant first, then drawn again from the read after a load
    await read(w);
    const heard = JSON.stringify(a.state.fc.tap);
    H.nfc = w;
    w.tap();
    const afterLoad = await H.W.cardLook(w);
    a.setState({ screen: 'flashcard', stack: ['home'] });
    a.fcShow(afterLoad);
    // (the screen keeps the limit its last read with the grant heard, never a 0 the card did not say; the wallet's rule asks)
    ok(JSON.stringify(a.state.fc.tap) === heard && !(Number(a.state.fc.limit) > 0) && H.W.cardLiftWanted(afterLoad) === 'unknown',
       'the screen drawn from a read without the grant keeps the limit the last read heard, and the wallet says that is not known', JSON.stringify(a.state.fc.tap));
    const was = w.balance();
    await flow('WITHDRAW AFTER A LOAD', w, () => a.fcWithdrawRun(300, '1234'), () => w.balance() < was);
    ok(w.state.tapLimit > 0, 'and the card’s per-second limit is back', String(w.state.tapLimit));
  }
  // a card with the no-PIN allowance alone: a taking-off is under the PIN, so nothing is lifted and nothing is asked
  {
    const np = newCard(H);
    H.nfc = np;
    np.tap();
    await H.W.cardSetUp(np, { pin: '1234' });
    np.tap();
    await H.W.cardAdd(np, { amount: 2000, unit: 'sat', pin: '1234', price: PRICE });
    np.tap();
    await H.W.cardSetLimit(np, { sats: 500, noPin: true, price: PRICE });
    await read(np);
    ok(H.W.cardLiftWanted(a._fcCard) === 'no' && a._fcCard.info.noPin && a._fcCard.info.noPin.limit > 0, 'a card with a no-PIN allowance and no other limit: nothing to lift', JSON.stringify(a._fcCard.info.noPin));
    const was = np.balance();
    await flow('WITHDRAW, NO-PIN ALLOWANCE ONLY', np, () => a.fcWithdrawRun(300, '1234'), () => np.balance() < was, { noLift: true });
  }
  // a card with no limit at all
  {
    const free = newCard(H);
    H.nfc = free;
    free.tap();
    await H.W.cardSetUp(free, { pin: '1234' });
    free.tap();
    await H.W.cardAdd(free, { amount: 2000, unit: 'sat', pin: '1234', price: PRICE });
    await read(free);
    ok(H.W.cardLiftWanted(a._fcCard) === 'no', 'a card with no limit: nothing to lift');
    const was = free.balance();
    await flow('WITHDRAW, NO LIMIT', free, () => a.fcWithdrawRun(300, '1234'), () => free.balance() < was, { noLift: true });
  }

  if (process.argv.includes('--record')) {
    const out = path.join(__dirname, 'fixtures', 'card-gate-flows.json');
    fs.writeFileSync(out, JSON.stringify(flows, null, 0).replace(/\},\{"step"/g, '},\n{"step"') + '\n');
    console.log('wrote ' + out);
  } else {
    // what is recorded is what the flows do now: FoxyTests replays it through the Swift
    const kept = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'card-gate-flows.json'), 'utf8'));
    const was = kept.map(print), now = flows.map(print);
    const off = now.map((x, i) => (x === was[i] ? '' : x.split(':')[0])).filter(Boolean);
    ok(kept.length === flows.length && off.length === 0, 'tests/fixtures/card-gate-flows.json holds these flows, byte for byte in what the rule reads (run with --record after a change)',
       off.join(', ') || kept.map((f) => f.flow).join());
  }
  console.log('\n' + (failed ? failed + ' failed' : 'all flashcard-gate checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
