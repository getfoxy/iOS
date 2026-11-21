'use strict';
/* flashcard-counts.js: what a tap says to a card, command by command, for the common flows; a card of 2.3 is said exactly what it
 * was said before the app learnt software 3.0, and a card of 3.0 the same commands in the same order wherever its wire is 2.3's.
 *
 *     node tests/flashcard-counts.js            (prints and checks both)
 *
 * The 2.3 lists are pinned (COUNTS_23): they are what the app sent at d65ee147, before 3.0, counted with this file against that
 * build's Web/foxy-wallet.js (FOXY_WALLET_JS). A change to them is a change to every card in the field, and is made here on purpose:
 * the one since is a lost signature asked for by its digest (SPEND_ALL_AGAIN P1 = 1, not 0), the same count of commands; and one more
 * command where the card's own change is written (GET_DLEQ, one for every two pieces of it, after its LOAD_CHANGEs): the change owed ends
 * only on the card's r rebuilding the blinded message it made (review 2026-11-20 item 3: a reader that answered LOAD_CHANGE 9000 with a
 * piece made up ended the change, and the holder was short by it). And the set-up's read after it (2026-11-21, `cardSetUpAfter`): its
 * grant, GET_INFO once, its record and its secret, 7 commands where the whole read was 15 (SELECT, what it is, the time, its key, its
 * proof, its record, its table, the grant, its keys, its secret, what it is again and its log). And no grant asked by a phone that is not
 * the card's holder (GET_NONCE and ALLOW_LOAD, which the card answers 6A91 to anybody else: the change written by a till). */
/*
 * Telling a 3.0 card from a 2.3 one costs no command: the answer to SELECT, which every tap sends first, says which. */
const { funded, newCard, binaryLoad, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const insOf = (sent) => sent.map((a) => (a.slice(0, 4) === '00a4' ? 'a4' : a.substr(2, 2) + (a.substr(2, 2) === '17' || a.substr(2, 2) === '25' || a.substr(2, 2) === '22' ? '.' + a.substr(4, 4) : ''))).join(' ');

/* The flows: a set-up, a first load, a read, a payment of an exact piece with the PIN, a payment with the card's own change, the change
 * written at the next tap, a payment with no PIN on a card that wants one, and a payment cut short as it signed and finished at the
 * next tap. Each answers the commands the card was sent, in order. */
async function flows(version) {
  const H = await funded({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' }, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H, undefined, { version });
  const out = {};
  const step = async (name, fn) => { if (process.env.FOXY_COUNTS_TRACE) console.error('step ' + name); card.sent.length = 0; card.tap(); try { await fn(); } catch (e) { out[name + ' (refused ' + (e && e.card) + ')'] = insOf(card.sent); return; } out[name] = insOf(card.sent); };
  await step('set-up', () => H.W.cardSetUp(card, { pin: '1234', recoverable: true }));
  card.sent.length = 0;
  await binaryLoad(H, card, 1536 + 256 + 128 + 64, { pin: '1234' });
  out['first load (prepare and write)'] = insOf(card.sent);
  await step('read', () => H.W.cardLook(card));
  await step('pay 1024 exactly, with the PIN', () => R.W.cardPay(card, { sats: 1024, pin: '1234' }));
  await step('pay 500 with the card’s own change', () => R.W.cardPay(card, { sats: 500, pin: '1234' }));
  await step('the change written at the next tap', () => R.W.cardWrite(card, { pin: '1234' }));
  await step('pay 64 with no PIN given', () => R.W.cardPay(card, { sats: 64 }));
  card.sent.length = 0; card.tap();
  card.loseSignature(1);
  await R.W.cardPay(card, { sats: 64, pin: '1234' }).then(() => null, () => null);
  out['pay 64, the answer lost'] = insOf(card.sent);
  await step('pay 64 again: the signature had again', () => R.W.cardPay(card, { sats: 64, pin: '1234' }));
  return out;
}

const COUNTS_23 = require('./fixtures/flashcard-counts-23.json');

(async () => {
  const two = await flows('2.3');
  if (process.env.FOXY_COUNTS_WRITE) { require('fs').writeFileSync(process.env.FOXY_COUNTS_WRITE, JSON.stringify(two, null, 1) + '\n'); console.log('written'); process.exit(0); }
  const three = await flows('3.0');
  for (const name of Object.keys(COUNTS_23)) {
    const was = COUNTS_23[name], now = two[name];
    ok(now === was, '2.3, ' + name + ': ' + (was ? was.split(' ').length : 0) + ' commands, as before 3.0', 'before: ' + was + '\nnow:    ' + now);
  }
  ok(Object.keys(two).join('|') === Object.keys(COUNTS_23).join('|'), '2.3: every flow ends as it did', Object.keys(two).join('|'));
  for (const name of Object.keys(two)) {
    const a = (two[name] || '').split(' ').length, b = (three[name] || '').split(' ').length;
    console.log('      ' + name + ': 2.3 ' + a + ', 3.0 ' + b + (two[name] === three[name] ? ' (the same commands)' : ''));
  }
  // the flows where 3.0's wire is 2.3's: the same commands, in the same order
  // (the set-up's claim: one asking on a 3.0 card right after its record, D221, where 2.3 holds it for four)
  const no43 = (l) => (l || '').split(' ').filter((x) => x !== '43').join(' ');
  ok(no43(three['set-up']) === no43(two['set-up']) && (three['set-up'].match(/\b43\b/g) || []).length === 2 && (two['set-up'].match(/\b43\b/g) || []).length === 5,
     '3.0, set-up: the same commands, the claim held for one asking after SET_OWNER P1 = 1 (D221) where 2.3 holds four', three['set-up']);
  // (a payment whose answer was lost: asked for again by its digest, SPEND_ALL_AGAIN P1 = 1, on a card held to the claim rules)
  for (const [v, l] of [['2.3', two], ['3.0', three]]) {
    ok(/\b25\.0100\b/.test(l['pay 64 again: the signature had again']) && !/\b25\.0000\b/.test(l['pay 64 again: the signature had again']),
       v + ', a lost answer: the signature asked for again by its digest, never as the card’s last', l['pay 64 again: the signature had again']);
  }
  for (const name of ['read', 'pay 1024 exactly, with the PIN', 'pay 500 with the card’s own change', 'the change written at the next tap']) {
    ok(three[name] === two[name], '3.0, ' + name + ': the same commands as 2.3', '2.3: ' + two[name] + '\n3.0: ' + three[name]);
  }
  console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
