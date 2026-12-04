'use strict';
/* counter-ledger-kit.js — the run of counters reserved and not yet signed, as a page holds it on its store (build 30, card-money-fix3:
 * build/wallet/03-seed-counters-logs.js `counterOutRun`, the ledger `foxy.counter.out`). Read here off the store's text, per mint and
 * keyset, the longest, with any count carried from before with no keyset added: every keyset counts, active or not (counted high,
 * never low). A store an older page wrote (`foxy.req.run`, a number per mint and unit) is read as that number, so a suite can be run
 * against an older wallet (FOXY_WALLET_JS) to see it fail first. */
function ledgerRun(text, mint) {
  let v = null;
  try { v = JSON.parse(text || 'null'); } catch (e) { v = null; }
  const per = {};
  let carried = 0;
  for (const x of (v && Array.isArray(v.e) ? v.e : [])) {
    if (!x || !(Number(x.n) > 0)) continue;
    if (mint && x.m !== String(mint).replace(/\/+$/, '')) continue;
    if (!x.k) carried += Number(x.n);
    else per[x.m + '|' + x.k] = (per[x.m + '|' + x.k] || 0) + Number(x.n);
  }
  return Math.max(0, ...Object.values(per)) + carried;
}
function oldRun(text) {
  let n = 0;
  try { Object.values(JSON.parse(text || '{}') || {}).forEach((r) => { n = Math.max(n, Number(r && r.n) || 0); }); } catch (e) { n = 0; }
  return n;
}
// a page's (`c.storage`) or a snapshot's (an object of the store's keys) run
function runOf(c) {
  const get = (k) => (c && c.storage ? c.storage.getItem(k) : (c ? c[k] : null));
  return Math.max(ledgerRun(get('foxy.counter.out')), oldRun(get('foxy.req.run')));
}
// the ledger's ranges, for a check that reads their kinds
function ledgerOf(c) {
  const t = c && c.storage ? c.storage.getItem('foxy.counter.out') : (c ? c['foxy.counter.out'] : null);
  try { const v = JSON.parse(t || 'null'); return v && Array.isArray(v.e) ? v.e : []; } catch (e) { return []; }
}
module.exports = { ledgerRun, runOf, ledgerOf };
