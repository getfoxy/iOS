'use strict';
/* lowsa-lock-key-window.js — a lock key a scan found, asked for again after a relaunch (STR-H5).
 *
 *     node tests/lowsa-lock-key-window.js
 *
 * A restored phone's lock index starts at 0, so a card on file whose refund key is at index 1,500 is outside the
 * phone's lock-key window until a walk reaches it, and the walk's window is memory only: after a relaunch the owner's
 * key for that card was refused, and MY CARDS could no longer sign as its owner. The page now walks that one index
 * first (`p2pkKeyAt`), and the phone moves its index past a key a walk found, so a new request never reuses it; that
 * far a move only during a restore the person started (B4-H13, the keeper 2026-12-02, 6b).
 */
const { loadReal, nativePhone, PHONE_WORDS, p2pkParent, p2pkAt } = require('./harness');

let failed = 0;
const ok = (good, what) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) failed += 1; };
const CARD = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';

(async () => {
  const phone = nativePhone({ words: PHONE_WORDS });
  const asked = [];
  const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      asked.push(m.action);
      const got = phone.answer(w, m);
      if (!got) return answer(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
    },
    before: (w) => phone.attach(w),
  });
  const W = ctx.W;
  const seed = ctx.window.FoxyBip39.mnemonicToSeedSync(PHONE_WORDS);
  const at = p2pkAt(p2pkParent(seed), 1500);
  ctx.window.localStorage.setItem('foxy.flashcard.cards', JSON.stringify({ [CARD]: { refundKey: at.pub, refundIndex: 1500 } }));

  /* Outside a restore the person started (B4-H13, the keeper 2026-12-02, 6b), the key is answered and the lock index stays:
   * a page must not move it far. After a relaunch the one-index walk finds the key again. */
  phone.relaunch();
  asked.length = 0;
  const plain = await W._cardOwnerKey(CARD);
  ok(/^[0-9a-f]{64}$/.test(String(plain || '')), 'outside a restore the owner key far past the lock index is answered');
  ok((phone.locks.get(PHONE_WORDS) || 0) < 1500, 'and the lock index did not jump to it');
  phone.relaunch();
  asked.length = 0;
  ok(await W._cardOwnerKey(CARD) === plain, 'after a relaunch the same key, by its one-index walk again');
  ok(asked.indexOf('p2pkPubkeys') >= 0, 'which it walked');

  // a restored phone: the person typed the words on the phone's own screen (seedAdopt), so the restore's jump is allowed
  phone.relaunch();
  phone.restoreStarted();
  asked.length = 0;
  const key = await W._cardOwnerKey(CARD);
  ok(/^[0-9a-f]{64}$/.test(String(key || '')), 'the owner key for a card whose refund index is far past the lock index is answered');
  ok(asked.indexOf('p2pkPubkeys') >= 0, 'the page walked that one index first');
  ok((phone.locks.get(PHONE_WORDS) || 0) === 1501, 'the lock index moved past the key the walk found');

  phone.relaunch();
  asked.length = 0;
  const again = await W._cardOwnerKey(CARD);
  ok(again === key, 'after another relaunch the same key comes back');
  ok(asked.indexOf('p2pkPubkeys') < 0, 'with no walk needed now');

  if (failed) { console.log(failed + ' failed'); process.exit(1); }
  console.log('all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
