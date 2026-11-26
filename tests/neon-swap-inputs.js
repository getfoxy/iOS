'use strict';
/* neon-swap-inputs.js — a lost swap of any kind is ended by the mint's word on its inputs, never by its counters alone
 * (build/wallet/15-receiving.js `_recoverSwapsOnce`, 04-lost-answers.js `swapByInputs`; neon audit HIGH-01).
 *
 *     node tests/neon-swap-inputs.js
 *
 *   1  a send (a split of the pile) cut short on counters the mint signed before, for pieces spent since: the relaunch finds
 *      only spent pieces at its counters, asks the mint about its inputs, finds them unspent and gives every one back
 *   2  a send the mint did make, cut short the same way: its inputs are spent and stay gone, its outputs filed, as before
 *
 * tests/pile-merge-recovery.js holds the same for a pile merge (`mergeByInputs`), which was the only kind asked about its inputs. */
const { page, MINT } = require('./flashcard-kit');
const { noBooks, nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a case never finished'); process.exit(2); }, 120000).unref();
const settle = async () => { for (let i = 0; i < 300; i++) await new Promise((r) => setTimeout(r, 0)); };
const PILE = 'foxy.cashu.proofs.' + MINT;
const get = (c, k, d) => { try { const v = JSON.parse(c.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const pile = (c) => get(c, PILE, []);
const swaps = (c) => get(c, 'foxy.cashu.swaps', []);
const snapshot = (c) => {
  const all = {};
  for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); all[k] = c.storage.getItem(k); }
  return all;
};
async function relaunch(c, snap) {
  const phone = nativePhone({ words: PHONE_WORDS });
  phone.counters = c.phone.counters;
  phone.locks = c.phone.locks;
  const again = page({ storage: snap, phone, sharedMint: c.mint });
  again.booksFrom = {};
  await again.W.connect(MINT, null, null, { remember: true }).catch(() => {});
  return again;
}
const kill = (c) => { c.deaf = true; c.hang = null; noBooks(c, 'killed: its store was taken to a relaunch'); };

async function sendCutShort(made) {
  const c = page({});
  await c.W.connect(MINT, null, null, { remember: true });
  // the first pieces, at counters from 0, spent since (somewhere else): what a restore finds at those counters
  await c.W.claim((await c.W.invoice(65535, '')).hash);
  // sent away and taken by somebody: the pieces at the first counters are spent at the mint
  const away = await c.W.sendToken(65535);
  const other = page({ words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong', sharedMint: c.mint });
  noBooks(other, 'only the token it takes matters here');
  await other.W.connect(MINT, null, null, { remember: true });
  await other.W.receiveToken(away.token || away);
  await c.W.claim((await c.W.invoice(3000, '')).hash);
  const before = pile(c);
  // the phone's counters behind what the mint has signed for its words (a restore, a counter file older than the pile)
  if (!made) { const book = c.phone.counters.values().next().value; for (const k of book.keys()) book.set(k, 0); }
  /* the swap reaches the mint and its answer is lost on the wire; the page's own restore after it never answers, and the page
   * is killed with the inputs held */
  c.hang = () => ({ reach: true, failAfter: 20 });
  const mh = c.window.webkit.messageHandlers.foxy, post = mh.postMessage;
  mh.postMessage = function (m) {
    if (m && m.action === 'mintRequest' && /\/v1\/(restore|checkstate)$/.test(new URL(m.url).pathname)) return null;
    return post.call(this, m);
  };
  c.W.sendToken(1234).then(null, () => {});
  for (let i = 0; i < 200 && !(c.W.heldSats() > 0); i++) await settle();
  for (let i = 0; i < 5; i++) await settle();
  mh.postMessage = post;
  const rec = swaps(c)[0];
  const held = c.W.heldSats();
  const snap = snapshot(c);
  kill(c);
  const b = await relaunch(c, snap);
  for (let i = 0; i < 3; i++) { await b.W.recoverSwaps(); await settle(); }
  return { rec, held, before, after: pile(b), b };
}

async function run() {
  // 1
  {
    const { rec, held, before, after, b } = await sendCutShort(false);
    ok(held > 0, '1 the answer lost on the wire: its inputs are held out of the balance', String(held));
    const have = new Set(after.map((p) => p.secret));
    const ins = (rec && rec.inputs) || [];
    ok(!!rec && rec.kind !== 'merge' && ins.length > 0, '1 a send cut short leaves a record of its own kind, with its inputs', JSON.stringify(rec && { kind: rec.kind, ins: ins.length }));
    ok(ins.every((p) => have.has(p.secret)) && after.length === before.length,
      '1 its counters hold only spent pieces, and its inputs, unspent at the mint, are all back in the pile (neon HIGH-01)', after.length + ' of ' + before.length);
    ok(b.W.heldSats() === 0 && swaps(b).length === 0, '1 nothing held, and the record ended', JSON.stringify({ held: b.W.heldSats(), swaps: swaps(b).length }));
  }
  // 2
  {
    const { rec, after, b } = await sendCutShort(true);
    const ins = (rec && rec.inputs) || [];
    const have = new Set(after.map((p) => p.secret));
    ok(!!rec && ins.length > 0 && ins.every((p) => !have.has(p.secret)) && swaps(b).length === 0 && b.W.heldSats() === 0,
      '2 a send the mint made: its spent inputs stay gone and the record ends', JSON.stringify({ swaps: swaps(b).length, held: b.W.heldSats() }));
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.log('FAIL  ran — ' + (e && e.stack)); process.exit(1); });
