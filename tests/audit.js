'use strict';
/* audit.js — the history audit's arithmetic.
 *
 *     node tests/audit.js
 *
 * The card on the history screen walks back from the balance through every
 * payment and says whether they account for it. It was wrong three times in a
 * week, each found on a phone: change that came back counted twice (off by one
 * sat for the life of the wallet), a payment whose answer never came left out
 * (off by exactly that payment), and change not yet collected read as a
 * mismatch. Each of those is pinned here, with the cases around them.
 */
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
function block(start) {
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}
function method(sig) {
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  return block(at + 3);
}
const methods = new Function('return {' + ['histStale() {', 'histAudit(src) {', 'txTotalOut(t) {', 'txTotalUnit(t) {', 'heldNote() {', 'heldBlocks(shortBy) {', 'arrivingBucket(unit, mint) {', 'histAuditUsd(src) {', 'meltingIn(unit, mint) {'].map(method).join(',') + '}')();

global.window = { FoxyWallet: { heldSats: () => 0 } };
const quiet = console.log;
function audit(balance, rows, extra) {
  const a = Object.assign({
    state: Object.assign({ balSats: balance, history: [{ items: rows }], historyComplete: true, fresh: false }, extra || {}),
  }, methods);
  console.log = () => {};
  try { return a.histAudit(); } finally { console.log = quiet; }
}
const inn = (sats, o) => Object.assign({ dir: 'in', sats, hash: 'in-' + Math.random() }, o || {});
const out = (sats, o) => Object.assign({ dir: 'out', sats, hash: 'out-' + Math.random() }, o || {});

// newest first, as the list is kept
{
  const r = audit(70, [out(30), inn(100)]);
  ok(r.whole && r.off === 0, 'a receive and a payment that explain the balance add up', 'off ' + r.off);
  const short = audit(60, [out(30), inn(100)]);
  ok(short.off === -10, 'ten sats fewer than they explain is off by -10', String(short.off));
  const more = audit(90, [out(30), inn(100)]);
  ok(more.off === 20, 'and twenty more is off by 20', String(more.off));
}
{
  const r = audit(69, [out(30, { fee: 1 }), inn(100)]);
  ok(r.off === 0, 'a payment costs its fee as well', String(r.off));
}
{
  // 2,366 paid, 1 sat of change came back over the link: one payment at its net, and the change's own row
  const rows = [inn(1, { hash: 'req-change-1790', changeRow: true }),
                out(2365, { grossSats: 2366, changeSats: 1, changeState: 'came back' }), inn(3000)];
  ok(audit(635, rows).off === 0, 'change that came back is counted once, on its payment', String(audit(635, rows).off));
  const byHash = [inn(1, { hash: 'tap-change-1790' }), rows[1], rows[2]];
  ok(audit(635, byHash).off === 0, 'whether the row is known by its tag or by its name');
  const plain = [inn(1, { hash: 'token-1790' }), rows[1], rows[2]];
  ok(audit(635, plain).off !== 0, 'and a separate receive of one sat is still a receive', String(audit(635, plain).off));
}
{
  // handed over and never answered: the pieces left, the row says pending
  const rows = [out(5916, { pending: true }), inn(5916)];
  ok(audit(0, rows).off === 0, 'a payment still waiting to be confirmed has left the balance', String(audit(0, rows).off));
  const waiting = [inn(500, { pending: true }), inn(100)];
  ok(audit(100, waiting).off === 0, 'a receive still waiting has not arrived', String(audit(100, waiting).off));
}
{
  const rows = [inn(40, { failed: true }), out(10, { failed: true }), inn(25, { atRisk: true }),
                inn(9, { split: true }), inn(7, { unit: 'usd' }), inn(100)];
  ok(audit(100, rows).off === 0, 'failed, at risk, a bill being collected and another unit move nothing', String(audit(100, rows).off));
}
{
  // paid 1,180 with a 23,606 piece; the change has not come back
  const owed = out(1180, { grossSats: 23606, changeSats: 22426, changeState: 'owed' });
  const r = audit(0, [owed, inn(23606)]);
  ok(r.off === 0, 'a payment whose change is owed cost its gross so far', String(r.off));
  ok(r.dueChange === 22426 && r.dueCount === 1, 'and the change is named as due', r.dueChange + ' / ' + r.dueCount);
  ok(r.flagged.has(owed) && r.flagged.get(owed) === 'Change not collected', 'on the payment it belongs to');
}
{
  // a confirmed on-chain payout whose change restore never worked (16a-onchain.js `changeStuck`): flagged, not counted as owed
  const chain = out(51000, { hash: 'onchain-q1', onchainChangeStuck: true });
  const r = audit(0, [chain, inn(51000)]);
  ok(r.flagged.has(chain) && r.flagged.get(chain) === 'Change not collected', 'an on-chain payout whose change was not collected is flagged');
  ok(r.off === 0 && r.dueChange === 0 && r.dueCount === 0, 'and moves the books by nothing more', r.off + ' / ' + r.dueChange);
  // collected later by scanning: the payment at its gross, the change as its own row
  const done = [inn(22426), out(23606, { grossSats: 23606, changeSats: 22426, changeState: 'collected' }), inn(23606)];
  const c = audit(22426, done);
  ok(c.off === 0 && c.dueChange === 0 && c.flagged.size === 0, 'once collected it adds up and nothing is due', 'off ' + c.off);
  const never = out(23606, { grossSats: 23606, changeSats: 22426, changeState: 'never came' });
  const n = audit(0, [never, inn(23606)]);
  ok(n.off === 0 && n.dueChange === 22426, 'change that never came is still due, and still adds up', n.off + ' / ' + n.dueChange);
}
{
  // the receiver's side: change made and not handed over
  const held = inn(1180, { grossSats: 23606, changeSats: 22426, changeState: 'not handed', token: 'cashuB…' });
  const r = audit(1180, [held]);
  ok(r.off === 0, 'the receiver keeps the net and the audit agrees', String(r.off));
  ok(r.toShowCount === 1 && r.toShowSats === 22426 && r.toShow === held, 'the change to hand over is named, with its payment');
  ok(r.flagged.get(held) === 'Change to hand over', 'and that payment is marked');
  const gone = audit(1180, [inn(1180, { grossSats: 23606, changeSats: 22426, changeState: 'given back' })]);
  ok(gone.toShowCount === 0 && gone.flagged.size === 0, 'handed over, nothing is marked');
  const noCode = audit(1180, [inn(1180, { changeSats: 22426, changeState: 'not handed', token: '' })]);
  ok(noCode.toShowCount === 0, 'with no code to show there is no button to show it');
}
{
  // a top-up swap the mint has not answered: its input is held back, out of the balance, and named
  global.window = { FoxyWallet: { heldSats: () => 32768 } };
  const r = audit(2613, [inn(35381)]);
  ok(r.off === 0 && r.held === 32768, 'sats held back for an unanswered swap are accounted for, not missing', r.off + ' / ' + r.held);
  const really = audit(2000, [inn(35381)]);
  ok(really.off === -613, 'and anything short beyond what is held is still short', String(really.off));
  global.window = { FoxyWallet: { heldSats: () => 0 } };
}
{
  const part = audit(50, [inn(100)], { historyComplete: false });
  ok(!part.whole && part.off === 0, 'a list that is not the whole ledger is not judged', part.whole + ' / ' + part.off);
  const fresh = audit(0, [], { fresh: true });
  ok(!fresh.whole && fresh.off === 0, 'nor is an empty wallet');
}
{
  // the running balance beside each row, newest first
  const a = inn(100), b = out(30), c = inn(5);
  const r = audit(75, [c, b, a]);
  ok(r.balOf.get(c) === 75 && r.balOf.get(b) === 70 && r.balOf.get(a) === 100,
     'each row carries the balance as it stood after it', [r.balOf.get(c), r.balOf.get(b), r.balOf.get(a)].join(', '));
}

{
  /* Money arriving: a payment taken (PAID) and still being swapped in. In the
   * balance and in the list, and set aside together in a bucket of its own, by
   * the wallet's figure for it (`W.arriving`). */
  const coming = inn(1216, { hash: 'req-ab12' });
  global.window = { FoxyWallet: { heldSats: () => 0, arriving: (u) => (u === 'sat' ? [{ id: 'ab12', hash: 'req-ab12', amount: 1216, unit: 'sat' }] : []) } };
  const r = audit(1316, [coming, inn(100)]);
  ok(r.off === 0 && r.arriving === 1216, 'a payment being swapped in is in its arriving bucket, and the audit is off by 0', r.off + ' / ' + r.arriving);
  ok(r.balOf.get(coming) === 1316, 'its row carries the balance with it in', String(r.balOf.get(coming)));
  // the entry says what stays and the wallet a figure a sat apart (the mint's fee): the wallet's figure is the one set aside
  const fee = audit(1316, [inn(1215, { hash: 'req-ab12' }), inn(100)]);
  ok(fee.off === 0, 'by the figure the balance counts, whatever its entry says', String(fee.off));
  // arriving with no entry yet (a payment announced only once the mint has it): set aside all the same
  const bare = audit(1316, [inn(100)]);
  ok(bare.off === 0, 'money arriving whose entry is not written yet is set aside too', String(bare.off));
  // and nothing arriving: the same list is a payment missing, as ever
  global.window = { FoxyWallet: { heldSats: () => 0, arriving: () => [] } };
  ok(audit(100, [coming, inn(100)]).off === -1216, 'with nothing arriving, a payment that is not in the balance is still missing');
  global.window = { FoxyWallet: { heldSats: () => 0 } };
}

{
  /* A melt still with the mint: its pieces out of the balance and on no row until it lands (`W.meltingIn`). Seen on a
   * phone as "off by -1482" through a swap into dollars and "-2449" through a card's payment, until the row was written,
   * and for as long as the mint said PENDING. On its way, as money arriving is. */
  const melts = { sat: 1010, usd: 0 };
  global.window = { FoxyWallet: { heldSats: () => 0, meltingIn: (u) => melts[u] || 0 } };
  const r = audit(1990, [inn(3000)]);
  ok(r.off === 0 && r.melting === 1010, 'a payment the mint has not settled is on its way, and the audit is off by 0', r.off + ' / ' + r.melting);
  ok(audit(1900, [inn(3000)]).off === -90, 'and anything short beyond it is still short', String(audit(1900, [inn(3000)]).off));
  // a card's payment: the card paid this phone (its pieces held for the payment, then in the melt)
  melts.sat = 2449;
  ok(audit(0, [inn(2449, { memo: 'from card' })]).off === 0, 'a card’s payment in its melt is on its way too');
  // landed: the row is written and the melt is gone; nothing is counted twice
  melts.sat = 0;
  ok(audit(1990, [out(1000, { fee: 0 }), inn(3000)]).off === -10 && audit(2000, [out(1000), inn(3000)]).off === 0,
     'once it lands its row carries it, and the melt counts nothing');
  // dollars: a melt in cents, counted in the dollar books only
  melts.usd = 2048;
  const u = Object.assign({ state: { balSats: 0, balUsdCents: 952, history: [{ items: [inn(0, { unit: 'usd', amount: 3000 })] }],
    historyComplete: true, fresh: false } }, methods);
  console.log = () => {};
  let du; try { du = u.histAuditUsd(); } finally { console.log = quiet; }
  ok(du.off === 0 && du.melting === 2048, 'a dollar melt is on its way in the dollar books', du.off + ' / ' + du.melting);
  ok(audit(0, [inn(0, { unit: 'usd', amount: 3000 })]).off === 0, 'and never in the bitcoin books');
  global.window = { FoxyWallet: { heldSats: () => 0 } };
  ok(audit(1990, [inn(3000)]).off === -1010, 'with no melt in flight the same balance is still 1010 short');
}

// ---- rows brought in from another version of Foxy (09-bring-in.js) -----------
{
  // what that wallet did is shown, marked, and never counted: the bring-in's own entry carries what joined the pile
  const rows = [inn(300, { hash: 'bring-in-ab-0' }), inn(100, { brought: true }), out(40, { brought: true }), inn(500)];
  ok(audit(800, rows).off === 0, 'rows brought in are shown and not counted; the entry that brought the money carries it', String(audit(800, rows).off));
  const counted = [inn(300, { hash: 'bring-in-ab-0' }), inn(100), out(40), inn(500)];
  ok(audit(800, counted).off !== 0, 'the same rows unmarked would count twice', String(audit(800, counted).off));
  const u = Object.assign({ state: { balUsdCents: 700, history: [{ items: [inn(0, { unit: 'usd', amount: 200, hash: 'bring-in-ab-1' }),
    inn(0, { unit: 'usd', amount: 900, brought: true }), inn(0, { unit: 'usd', amount: 500 })] }], historyComplete: true, fresh: false } }, methods);
  console.log = () => {};
  let du; try { du = u.histAuditUsd(); } finally { console.log = quiet; }
  ok(du.off === 0, 'and in the dollar books the same', String(du.off));
}

// ---- said where a person is about to pay -----------------------------------
{
  const a = Object.assign({ stageMoney: (n) => '$' + (n / 2340).toFixed(0) }, methods);
  global.window = { FoxyWallet: { heldSats: () => 32768 } };
  ok(a.heldNote() === '$14 of your balance is currently pending with the mint. Please wait a minute and try again.',
     'sats held back are said in dollars, with what to do', a.heldNote());
  global.window = { FoxyWallet: { heldSats: () => 0 } };
  ok(a.heldNote() === '', 'and nothing is said when nothing is held');
  // a block, and only when it is the reason
  global.window = { FoxyWallet: { heldSats: () => 32768 } };
  ok(a.heldBlocks(1000) === a.heldNote(), 'a payment short by less than what is held is blocked for that reason', a.heldBlocks(1000));
  ok(a.heldBlocks(32768) === a.heldNote(), 'up to exactly what is held');
  ok(a.heldBlocks(32769) === '', 'one more than that is simply more than the balance', a.heldBlocks(32769));
  ok(a.heldBlocks(0) === '' && a.heldBlocks(-5) === '', 'a payment that fits is not blocked at all');
  global.window = { FoxyWallet: { heldSats: () => 0 } };
  ok(a.heldBlocks(1000) === '', 'and with nothing held it is the ordinary block');
  ok(/priceWarn: sendHeld \? sendHeld/.test(src) && /sendOverLabel: sendHeld \? 'PENDING WITH THE MINT' : 'MORE THAN YOUR BALANCE'/.test(src),
     'on the amount screen it takes the place of MORE THAN YOUR BALANCE, with the amount red and NEXT off');
  ok((src.match(/warn: this\.heldBlocks\(/g) || []).length === 4,
     'and on the confirmations that are held or closed on a payment over the balance: an invoice before its fee, a quote the balance cannot cover, a request (judged here or at another mint, one confirmation since PAY FROM), and an on-chain payment', String((src.match(/warn: this\.heldBlocks\(/g) || []).length));
}

console.log('\n' + (failed ? failed + ' audit check(s) failed' : 'all audit checks pass'));
process.exit(failed ? 1 : 0);
