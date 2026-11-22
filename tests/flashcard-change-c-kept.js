'use strict';
/* flashcard-change-c-kept.js — a change piece the card wrote at one tap and proved at the next is filed with its C.
 *
 *     node tests/flashcard-change-c-kept.js
 *
 * The card answers LOAD_CHANGE with the piece it made (its nonce, date and the mint's C); the phone marks the owed output
 * written and proves the piece by its r. A tap cut short between the two left the mark without the C, and the next tap,
 * finishing it from the mark, filed the piece with no C — so RESTORE LOST CARD could not take that piece back. */
const { funded, newCard, binaryLoad } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
function relay(card, on) {
  const r = Object.create(card);
  r.send = async (apdu) => {
    const said = await on(String(apdu).toLowerCase(), card);
    return said === undefined ? card.send(apdu) : said;
  };
  return r;
}

(async () => {
  const H = await funded({}, 12000);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  await binaryLoad(H, card, 1024, { pin: '1234' });
  card.tap();
  const paid = await H.W.cardPay(card, { sats: 200, pin: '1234' });
  ok(paid.sats === 200 && paid.change && paid.change.sats > 0, 'a payment of 200 from one piece leaves change owed', JSON.stringify(paid.change));

  // the tap that writes the change is lost right after the card's 9000, before the piece is proved
  let wrote = 0;
  card.tap();
  await H.W.cardWrite(relay(card, async (apdu) => {
    if (/^b027/.test(apdu)) { wrote += 1; return undefined; }
    if (/^b01a/.test(apdu) && wrote) throw Object.assign(new Error('Tag connection lost'), { tagLost: true });
    return undefined;
  }), { pin: '1234' }).then(() => null, () => null);
  const marks = [].concat(...JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => Array.isArray(r.blind)).map((r) => r.blind)).filter((b) => b.written);
  ok(wrote > 0 && marks.length > 0, 'the card wrote the change and the phone marked it written', JSON.stringify({ wrote, marks: marks.length }));
  ok(marks.every((b) => /^0[23][0-9a-f]{64}$/.test(String(b.writtenC || ''))), 'the mark keeps the piece’s C', JSON.stringify(marks.map((b) => b.writtenC)));

  // the next tap finishes it from the mark
  card.tap();
  await H.W.cardWrite(card, { pin: '1234' }).then(() => null, () => null);
  const left = [].concat(...JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]').filter((r) => Array.isArray(r.blind)).map((r) => r.blind)).filter((b) => b.written);
  ok(left.length === 0, 'the next tap proves it and the mark goes', String(left.length));
  const filed = (JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}')[card.key] || {}).pieces || {};
  const nonces = marks.map((b) => String(b.written));
  const missing = nonces.filter((n) => !filed[n] || !/^0[23][0-9a-f]{64}$/.test(String(filed[n].C || '').toLowerCase()));
  ok(nonces.length > 0 && missing.length === 0, 'and the piece is filed with its C, for RESTORE LOST CARD', JSON.stringify(missing.map((n) => filed[n])));

  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
