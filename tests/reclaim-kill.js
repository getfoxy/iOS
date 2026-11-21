'use strict';
/* reclaim-kill.js — RECLAIM of a token nobody claimed, killed at every write to the store.
 *
 *     node tests/reclaim-kill.js
 *     FOXY_KILL=7 node tests/reclaim-kill.js      one kill, said in full
 *
 * A reclaim is a receive of this phone's own token (18-seed-phrase.js `reclaimToken`). Its entry is named before the swap and kept on
 * the swap's record (`entry`), and written before the record goes: killed between filing the money and writing the entry, the record is
 * still there, and the recovery writes the entry under that name, once (15-receiving.js `recoverSwaps`, `entryOwed`). Before
 * (review of b84eb130, L4), the record went first, and a kill between the two left the money in the pile with no entry and no record.
 *
 * Killed after each write in turn (the store as it stood then is the next launch's; nothing asked after it reaches the mint), the page
 * launched again and its recovery run, then RECLAIM pressed again where the token is still unspent: the token's money is back once,
 * with exactly one "reclaimed" entry, nothing left waiting, and the books right.
 */
const { page, funded, settle, history, MINT } = require('./flashcard-kit');
const { noBooks, books, booksWrong } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const res = (p) => p.then((r) => r, (e) => e);
const MIN = 60 * 1000;
const SWAPS = 'foxy.cashu.swaps';
const quiet = (c) => { c.window.console.log = () => {}; c.window.console.warn = () => {}; };
const stored = (H, k, d) => { try { const v = JSON.parse(H.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
function later(c, ms) {
  const real = c.window.Date.now.bind(c.window.Date);
  c.window.Date.now = () => real() + ms;
  return () => { c.window.Date.now = real; };
}
const reclaimed = (c) => history(c).filter((e) => e && e.dir === 'in' && e.memo === 'reclaimed');

async function killedAt(n) {
  const H = await funded({}, 5000); if (!process.env.FOXY_KILL) quiet(H);
  const sent = await H.W.sendToken(300);
  const token = sent.token;
  const b0 = await H.W.balanceSats();
  // the books as they stood before the reclaim: the page launched again is judged from there, not from a store cut part way
  const before = books(H);
  const P = H.window.Storage.prototype, set0 = P.setItem, rm0 = P.removeItem;
  let writes = 0, snap = null;
  const take = () => {
    writes += 1;
    if (writes !== n || snap) return;
    snap = {};
    for (let i = 0; i < H.storage.length; i++) snap[H.storage.key(i)] = H.storage.getItem(H.storage.key(i));
    H.deaf = true;
  };
  P.setItem = function (k, v) { const out = set0.call(this, k, v); take(); return out; };
  P.removeItem = function (k) { const out = rm0.call(this, k); take(); return out; };
  const r = await res(H.W.reclaimToken(token));
  await settle();
  P.setItem = set0; P.removeItem = rm0;
  noBooks(H, 'killed part way');
  if (!snap) return { n, writes, over: true, whole: r && r.amount === 300 && (await H.W.balanceSats()) === b0 + 300 && reclaimed(H).length === 1 };
  const K = page({ storage: snap, phone: H.phone, sharedMint: H.mint });
  K.booksFrom = before;
  if (!process.env.FOXY_KILL) quiet(K);
  if (process.env.FOXY_KILL) console.log('killed after write ' + n + '; swaps on disk: ' + (snap[SWAPS] || '[]'));
  for (const at of [3 * MIN, 20 * MIN, 2 * 3600 * 1000]) {
    const bk = later(K, at);
    if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
    await res(K.W.recoverSwaps()); await settle();
    bk();
  }
  // still unspent at the mint (killed before the swap went): RECLAIM again
  const again = await res(K.W.reclaimToken(token)); await settle();
  const gained = (await K.W.balanceSats()) - b0;
  const entries = reclaimed(K);
  const left = stored(K, SWAPS, []).length;
  const good = gained === 300 && entries.length === 1 && (entries[0].sats === 300) && left === 0 && !booksWrong(K).length;
  if (process.env.FOXY_KILL) console.log(JSON.stringify({ again: again && (again.message || again.amount), entries: entries.map((e) => [e.hash, e.sats]) }));
  return { n, writes, gained, entries: entries.length, left, again: again instanceof Error ? 'refused' : 'took', good };
}

(async () => {
  if (process.env.FOXY_KILL) { console.log(JSON.stringify(await killedAt(Number(process.env.FOXY_KILL)))); process.exit(0); }
  const bad = [];
  let n = 1, last = null;
  for (; n < 80; n++) {
    last = await killedAt(n);
    if (last.over) break;
    if (!last.good) bad.push(last);
  }
  ok(!!last && last.over && last.whole, 'a reclaim not killed: 300 back, with one "reclaimed" entry');
  ok(n > 3 && !bad.length, 'a reclaim killed at each of its ' + (n - 1) + ' writes to the store: launched again, the 300 back once, one "reclaimed" entry, nothing waiting, the books right',
     bad.map((b) => JSON.stringify(b)).join(' '));
  console.log('\n' + (failed ? failed + ' reclaim-kill check(s) failed' : 'all reclaim-kill checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
