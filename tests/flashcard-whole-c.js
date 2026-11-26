'use strict';
/* flashcard-whole-c.js: LOAD_PROOF's 04 form (3.0, D212), a piece's C sent whole and held to the curve by the chip's key agreement.
 *
 *     node tests/flashcard-whole-c.js
 *
 * Pins:
 *   the model, as the applet: P2 bit 3 on a 3.0 card takes one piece a command, 113 bytes or 209 with its proof, and stores it exactly
 *     as the same piece sent compressed; a point off the curve, a wrong y, or x or y of p or more is 6A80 with nothing written; another
 *     length 6700; a chip whose agreement did not hold at its set-up (`curveByAgreement: false`) 6B00 before the data; a 2.3 card 6B00;
 *   the page: a 3.0 card is sent every piece with the mint's proof in the 04 form (P2 0B), the pieces on it the ones the mint signed,
 *     their proofs kept; pieces sent plain stay in the 33-byte form; a 2.3 card is never sent bit 3; a chip that answers 6B00 is sent the
 *     33-byte form for the rest of that write, everything still goes on once, and its next write goes straight to the 33-byte form;
 *     the write's log line says which form was used;
 *   PERF-CARD-10 (neon audit): on a long load to a card not timed yet, the first piece in the 33-byte form and the second in the 04 form,
 *     each timed (`sendProved`, `cardProvedApdu`, CARD_FORM_PROBE, CARD_FORM_EDGE_MS), and the faster kept by the card's key
 *     (`cardFormPick`, `cardWholeC`).
 */
const crypto = require('crypto');
const { funded, newCard } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const SELECT = '00a404000bf04341534855434152440100';
const hx = (n) => ('0' + n.toString(16)).slice(-2);
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const h64 = (n) => n.toString(16).padStart(64, '0');
const loads = (card) => card.sent.filter((a) => a.slice(0, 4) === 'b030');
const placed = (card) => card.state.slots.filter((x) => x.status === 1).map((x) => x.data).sort();
const rowsOwed = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.owed') || '[]');
const logging = (c) => {
  const lines = [];
  const log0 = c.window.console.log;
  c.window.console.log = function () { lines.push(Array.prototype.join.call(arguments, ' ')); return log0.apply(this, arguments); };
  return { lines, done: () => { c.window.console.log = log0; return lines; } };
};
// the pieces' C, compressed, of every row this phone owes to cards: what the card should hold
const owedCs = (c) => {
  const out = [];
  rowsOwed(c).forEach((row) => { if (row.token) c.W.tokenInfo(row.token).proofs.forEach((p) => out.push(String(p.C).toLowerCase())); });
  return out.sort();
};

// a card set up by `c` (PIN 1234), `sats` made ready for it, and written under the PIN with the log caught
async function loadedCard(c, sats, o, existing) {
  const card = existing || newCard(c, undefined, o || {});
  if (!existing) await c.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  const seen = await c.W.cardLook(card, { mine: true, short: true });
  await c.W.cardPrepare(seen, sats);
  const want = owedCs(c);
  card.tap();
  card.sent.length = 0;
  const log = logging(c);
  let refused = null;
  try { await c.W.cardWrite(card, { pin: '1234' }); } catch (e) { refused = (e && e.card) || String(e); }
  const lines = log.done();
  return { card, want, lines, refused, wrote: lines.filter((l) => /card: wrote \d+ piece/.test(l)).join(' | ') };
}

(async () => {
  const H = await funded({}, 60000);
  const CT = H.window.CashuTS;
  const wide = (C) => CT.pointFromHex(C).toHex(false);

  /* ---- the model, as the applet ---------------------------------------------------------------------------------------- */
  {
    const { card } = await loadedCard(H, 100, { version: '3.0' });
    const first = card.state.slots.filter((x) => x.status === 1)[0].data;
    const twin = card.copy();
    const say = async (k, apdu) => { const r = await k.send(apdu); return r.slice(-4); };
    for (const k of [card, twin]) { k.tap(); await k.send(SELECT); await k.send('b0400000' + '04' + '31323334'); }
    const nonce = crypto.randomBytes(32).toString('hex');
    const C = Buffer.from(CT.getPubKeyFromPrivKey(H.window.Uint8Array.from(crypto.randomBytes(32)))).toString('hex');
    const head = first.substr(0, 16) + u32(8) + nonce, tail = u32(0);
    const proof = crypto.randomBytes(96).toString('hex');
    const n0 = placed(card).length;
    ok((await say(card, 'b030010b' + hx(210) + '00' + head + wide(C) + tail + proof + '02')) === '9000'
       && (await say(twin, 'b0300103' + hx(178) + '00' + head + C + tail + proof + '02')) === '9000',
       'model: a piece with its proof in the 04 form goes on a 3.0 card, as the same piece in the 33-byte form goes on its twin');
    ok(JSON.stringify(placed(card)) === JSON.stringify(placed(twin)) && placed(card).length === n0 + 1 && JSON.stringify(card.state.dleq) === JSON.stringify(twin.state.dleq),
       'model: and it is stored exactly as the 33-byte form stores it, its proof too');
    const n1 = placed(card).length;
    const bad = (x, y) => '04' + h64(x) + h64(y);
    const g = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').toHex(false);
    const gx = BigInt('0x' + g.substr(2, 64)), gy = BigInt('0x' + g.substr(66, 64));
    const cases = [['a wrong y', bad(gx, gy + 1n)], ['y of p or more', bad(gx, gy + P)], ['x of p or more', bad(gx + P, gy)], ['zeros', '00'.repeat(65)], ['02 in place of 04', '02' + g.substr(2)]];
    for (const [what, point] of cases) {
      const sw = await say(card, 'b030000b' + hx(114) + '00' + first.substr(0, 16) + u32(4) + crypto.randomBytes(32).toString('hex') + (point.length === 130 ? point : point.padEnd(130, '0')) + tail);
      ok(sw === '6a80' && placed(card).length === n1, 'model: the 04 form with ' + what + ': 6A80, nothing written', sw);
    }
    ok((await say(card, 'b030000b' + hx(82) + '00' + head.replace(nonce, crypto.randomBytes(32).toString('hex')) + C + tail)) === '6700'
       && (await say(card, 'b030000b' + hx(227) + '00' + [0, 1].map(() => first.substr(0, 16) + u32(2) + crypto.randomBytes(32).toString('hex') + wide(C) + tail).join(''))) === '6700',
       'model: the 04 form with a 33-byte C, or two pieces in one command: 6700');
    const cold = await loadedCard(H, 100, { version: '3.0', curveByAgreement: false });
    cold.card.tap(); await cold.card.send(SELECT); await cold.card.send('b0400000' + '04' + '31323334');
    ok((await say(cold.card, 'b030010b' + hx(210) + '00' + head + wide(C) + tail + proof + '02')) === '6b00',
       'model: a chip whose key agreement did not hold at its set-up answers the 04 form 6B00');
    const old = await loadedCard(H, 100, { version: '2.3' });
    old.card.tap(); await old.card.send(SELECT); await old.card.send('b0400000' + '04' + '31323334');
    ok((await say(old.card, 'b030010b' + hx(210) + '00' + head + wide(C) + tail + proof + '02')) === '6b00', 'model: a 2.3 card answers P2 bit 3 6B00');
  }

  /* ---- the page ---------------------------------------------------------------------------------------------------------- */
  {
    // the 04 form timed faster on this card (`cardFormPicked`): its first piece goes in the 33-byte form to time it, every other in the 04 form
    H.W._cardFormPickFor = () => 'whole';
    const r = await loadedCard(H, 3000, { version: '3.0' });
    const L = loads(r.card);
    const proved = L.filter((a) => a.slice(4, 6) === '01');
    ok(r.refused === null && proved.length > 2 && proved[0].slice(6, 8) === '03' && proved.slice(1).every((a) => a.slice(6, 8) === '0b' && a.slice(8, 10) === hx(210)),
       'a 3.0 card the 04 form is faster on is sent every piece with the mint’s proof in the 04 form after the first: P2 0B, 210 bytes (the unit, 113, the proof)', r.refused + ' ' + proved.map((a) => a.slice(4, 10)).join(','));
    const onCard = placed(r.card).map((d) => d.substr(88, 66)).sort();
    ok(JSON.stringify(onCard) === JSON.stringify(r.want), 'and the card holds exactly the pieces the mint signed, C compressed as ever', onCard.length + ' of ' + r.want.length);
    ok(r.card.state.dleq.filter((x) => x.length === 192).length === r.want.length, 'and keeps every piece’s proof');
    ok(/C whole \(04 form\)/.test(r.wrote) && !/refused the 04 form/.test(r.wrote), 'the write’s log line says the 04 form was used', r.wrote);
    const ts = proved.slice(1).map((a) => a.substr(12, 2 * 113));
    ok(ts.every((p) => p.substr(88, 2) === '04'), 'each 04 form’s C starts 04 and carries y');
    // and its next write is not timed again: the 04 form from the first piece
    const again = await loadedCard(H, 2000, null, r.card);
    const P2 = loads(again.card).filter((a) => a.slice(4, 6) === '01');
    ok(again.refused === null && P2.length > 0 && P2.every((a) => a.slice(6, 8) === '0b'), 'and its next write is sent the 04 form from its first piece (remembered by the card’s key)',
       P2.map((a) => a.slice(4, 10)).join(','));
  }
  {
    // PERF-CARD-10: a card the 33-byte form is faster on (a chip with D214's fast test of x): the first two pieces timed, one in each form, then the 33-byte form
    let asked = null;
    H.W._cardFormPickFor = (small, wide) => { asked = [small, wide]; return 'compressed'; };
    const r = await loadedCard(H, 3000, { version: '3.0' });
    const proved = loads(r.card).filter((a) => a.slice(4, 6) === '01');
    ok(r.refused === null && asked && asked.every((n) => n >= 0) && proved.length > 3 && proved[0].slice(6, 8) === '03' && proved[1].slice(6, 8) === '0b'
       && proved.slice(2).every((a) => (parseInt(a.slice(6, 8), 16) & 8) === 0),
       'PERF-CARD-10: the first piece in the 33-byte form, the second in the 04 form, each timed; the rest in the faster, the 33-byte form', JSON.stringify(asked) + ' ' + proved.map((a) => a.slice(4, 8)).join(','));
    const onCard = placed(r.card).map((d) => d.substr(88, 66)).sort();
    ok(JSON.stringify(onCard) === JSON.stringify(r.want), 'PERF-CARD-10: and the card holds exactly the pieces the mint signed', onCard.length + ' of ' + r.want.length);
    ok(r.lines.some((l) => /this card is sent the 33-byte form from here on/.test(l)), 'PERF-CARD-10: the log says which form was picked');
    const again = await loadedCard(H, 2000, null, r.card);
    const P2 = loads(again.card).filter((a) => a.slice(4, 6) === '01');
    ok(again.refused === null && P2.length > 0 && P2.every((a) => (parseInt(a.slice(6, 8), 16) & 8) === 0), 'PERF-CARD-10: its next write is not timed again: the 33-byte form throughout',
       P2.map((a) => a.slice(4, 8)).join(','));
    H.W._cardFormPickFor = () => 'whole';
  }
  {
    const r = await loadedCard(H, 3000, { version: '2.3' });
    const L = loads(r.card);
    ok(r.refused === null && L.length > 0 && L.every((a) => (parseInt(a.slice(6, 8), 16) & 8) === 0) && /C compressed/.test(r.wrote),
       'a 2.3 card is never sent P2 bit 3, and the log says the 33-byte form', r.wrote);
  }
  {
    // a 3.0 chip whose key agreement failed its set-up's test: 6B00 to the 04 form, the 33-byte form from there, nothing twice
    const r = await loadedCard(H, 3000, { version: '3.0', curveByAgreement: false });
    const L = loads(r.card);
    const whole = L.filter((a) => (parseInt(a.slice(6, 8), 16) & 8) !== 0);
    ok(r.refused === null && whole.length === 1, 'a chip that takes only the 33-byte form is sent the 04 form once', r.refused + ' ' + whole.length);
    const onCard = placed(r.card).map((d) => d.substr(88, 66)).sort();
    ok(JSON.stringify(onCard) === JSON.stringify(r.want) && rowsOwed(H).filter((x) => x.token).length === 0,
       'and every piece still goes on, once, in the 33-byte form, nothing left owed', onCard.length + ' of ' + r.want.length);
    ok(/refused the 04 form/.test(r.wrote) && r.lines.some((l) => /takes only the 33-byte form/.test(l)), 'the log says the card refused the 04 form', r.wrote);
    const again = await loadedCard(H, 2000, null, r.card);
    const L2 = loads(again.card);
    ok(again.refused === null && L2.length > 0 && L2.every((a) => (parseInt(a.slice(6, 8), 16) & 8) === 0) && /C compressed/.test(again.wrote),
       'its next write goes straight to the 33-byte form (remembered by the card’s key)', again.wrote);
  }
  {
    // pieces sent plain (no proof: a card refused the room for proofs) stay in the 33-byte form, up to three to a command
    const r = await loadedCard(H, 3000, { version: '3.0', room: { dleq: false } });
    // (the first goes with its proof, as the phone does not know yet that the card has no room for it: its answer 00 says so)
    const plain = loads(r.card).filter((a) => a.slice(4, 6) === '00');
    ok(r.refused === null && plain.length > 1 && plain.every((a, i) => (parseInt(a.slice(6, 8), 16) & 8) === 0 && (i === plain.length - 1 || a.slice(8, 10) === hx(1 + 81 * 3))),
       'pieces sent plain stay in the 33-byte form, three to a command', r.refused + ' ' + plain.map((a) => a.slice(4, 10)).join(','));
  }

  console.log(failed ? failed + ' failed' : 'all pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
