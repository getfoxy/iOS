'use strict';
/* flashcard-owner-after.js: an owner's write ends with no second read of the card (2026-11-22).
 *
 *     node tests/flashcard-owner-after.js
 *
 * An owner's deposit used to read the card again after its write, from SELECT (which drops the grant, so the grant was asked again):
 * about a third of a second on an iPhone 17. The card a load leaves is known from the read before it and what went on
 * (`cardAfterWrite`); what only the owner is told (its limit on one payment, its rate, its day, its no-PIN window, its log) is asked in
 * the same selection under the grant the write gave (`cardOwnerPart`). Pins:
 *   no SELECT and no second grant after the first load command, on a 3.0 and a 3.1 card loaded by their owner with the PIN (a 2.3
 *     card with a PIN takes no load by its owner's grant: its owner's phone loads it under the PIN, as anybody's, and never came here);
 *   the card the write answers is what a fresh owner's read of the card says: its balance, its pieces, its room, its limits, its rate, its
 *     day, its no-PIN window, its log's money counts, and that it is this phone's;
 *   where the write freed the card's used places (a payment before it), the same;
 *   where it taught the card a keyset, or this tap had no grant, the card is read again as before.
 */
const { funded, newCard } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const logging = (c) => {
  const lines = [];
  const log0 = c.window.console.log;
  c.window.console.log = function () { lines.push(Array.prototype.join.call(arguments, ' ')); return log0.apply(this, arguments); };
  return { lines, done: () => { c.window.console.log = log0; return lines; } };
};
// what the card's screen shows of a card, from a card as the wallet answers it
const view = (c) => ({
  balance: c.balance, pieces: (c.pieces || []).length, room: c.info.empty + c.info.spent, unspent: c.info.unspent, spent: c.info.spent,
  limit: (c.record && c.record.limit) || 0, tap: c.tap || null, tapSaid: !!c.info.tapSaid, day: c.day || null, noPin: c.noPin || null,
  rate: c.info.rateSaid ? Number(c.info.rate) || 0 : 0, rateSaid: !!c.info.rateSaid, mine: c.mine === true,
  log: c.log ? { sats: c.log.sats, refused: c.log.refused, tampers: c.log.tampers, last: JSON.stringify(c.log.last || null) } : null,
  units: c.units ? { sat: c.units.sat.balance, usd: c.units.usd.balance } : null,
});
const diff = (a, b) => Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => k + ': ' + JSON.stringify(a[k]) + ' / ' + JSON.stringify(b[k])).join('; ');

// the commands sent from the first LOAD_PROOF (or LOAD_CHANGE) on
const afterLoad = (card) => {
  const i = card.sent.findIndex((a) => a.slice(0, 4) === 'b030' || a.slice(0, 4) === 'b027');
  return i < 0 ? [] : card.sent.slice(i);
};

async function ownerLoad(H, card, sats) {
  card.tap();
  card.sent.length = 0;
  const log = logging(H);
  const r = await H.W.cardAdd(card, { sats, owner: true, pin: '1234' });
  const lines = log.done();
  const tail = afterLoad(card);
  // and the card as its owner's phone reads it afresh, in a new tap
  card.tap();
  const fresh = await H.W.cardLook(card, { mine: true, short: true });
  return { r, lines, tail, fresh };
}
const lightOk = (name, got) => {
  const { r, lines, tail, fresh } = got;
  ok(r.amount > 0 && r.left === 0, name + ': an owner’s load goes on', JSON.stringify({ amount: r.amount, left: r.left, why: r.why }));
  ok(tail.length > 0 && !tail.some((a) => a.slice(0, 4) === '00a4') && !tail.some((a) => a.slice(0, 4) === 'b045'),
     name + ': after the first load command, no SELECT and no second grant (ALLOW_LOAD)', tail.map((a) => a.slice(0, 6)).join(' '));
  ok(lines.some((l) => /after the write, as its owner, with no second read: \d+ ms/.test(l)), name + ': the log says there was no second read');
  if (process.env.SHOW) console.log(JSON.stringify(view(fresh)));
  ok(diff(view(r.card), view(fresh)) === '', name + ': the card the write answers is what its owner’s fresh read says (balance, pieces, room, limits, rate, day, no-PIN, log)', diff(view(r.card), view(fresh)));
};

(async () => {
  for (const version of ['3.0', '3.1']) {
    const H = await funded({}, 120000);
    const card = newCard(H, undefined, { version });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    await ownerLoad(H, card, 2000);
    // a limit on the day and on one tap, so that there are owner-only figures to carry
    card.tap();
    await H.W.cardSetLimit(card, { sats: 5000 });
    card.tap();
    await H.W.cardSetLimit(card, { sats: 1000, tap: true });
    card.tap();
    await H.W.cardSetLimit(card, { sats: 300, noPin: true });
    lightOk(version, await ownerLoad(H, card, 1500));
    // money taken off (used places on the card), then a load, which frees them first
    card.tap();
    const off = await H.W.cardWithdraw(card, { sats: 512, pin: '1234' }).then((x) => x, (e) => ({ refused: e && e.card }));
    ok(!off.refused, version + ': money taken off the card', JSON.stringify(off));
    card.tap();
    const spentBefore = (await H.W.cardLook(card, { mine: true, short: true })).info.spent;
    const got = await ownerLoad(H, card, 700);
    ok(spentBefore > 0 && got.r.card.info.spent === 0 && got.tail.concat(card.sent).some((a) => a.slice(0, 4) === 'b031') || spentBefore === 0,
       version + ': the load freed the used places it found', 'spent before ' + spentBefore + ', after ' + got.r.card.info.spent);
    lightOk(version + ' (used places freed)', got);
  }
  {
    // a card whose keysets are not taught yet, taught in the write's tap: read again as its owner
    const H = await funded({}, 40000);
    const card = newCard(H, undefined, { version: '3.0' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.state.book && card.state.book.table.forEach((x) => { x.state &= ~2; });
    const got = await ownerLoad(H, card, 800);
    const reread = got.lines.some((l) => /after the write, read again as its owner/.test(l));
    const light = got.lines.some((l) => /with no second read/.test(l));
    ok(reread && !light && got.tail.some((a) => a.slice(0, 4) === 'b038') && got.tail.some((a) => a.slice(0, 4) === '00a4'),
       'a write that taught the card keysets is read again as its owner, from SELECT, as before', got.lines.filter((l) => /after the write/.test(l)).join(' | '));
    ok(diff(view(got.r.card), view(got.fresh)) === '', 'and either way the card answered is what a fresh owner’s read says', diff(view(got.r.card), view(got.fresh)));
  }

  console.log(failed ? failed + ' failed' : 'all pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
