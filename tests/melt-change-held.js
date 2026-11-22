'use strict';
/* melt-change-held.js — a Lightning payment the mint paid, whose answer was lost and whose change could not be restored.
 *
 *     node tests/melt-change-held.js
 *
 * The melt's answer is lost on the way back; the mint, asked, says PAID and that it signed change; the restore of that
 * change then fails (a Tor blip). The hold was dropped there as if no change had come back, and with it the only note of
 * where the change's counters are. Now the hold stays, as the sweep keeps it (`_sweepMeltsOnce`), and the next sweep that
 * can restore brings the change home. */
const { funded, settle } = require('./flashcard-kit');

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : '\n      ' + detail));
};

(async () => {
  const H = await funded({ feePpk: 100 }, 20000);
  const W = H.W;
  const before = await W.balanceSats();
  H.fate = (m) => {
    if (m.url && m.url.endsWith('/v1/melt/bolt11')) { H.mint.handle(m); return '502\nbad gateway'; }
    if (m.url && m.url.endsWith('/v1/restore')) return '503\nservice unavailable';
    return null;
  };
  const inv = await W.invoice(1000);
  let res = null, err = null;
  try { res = await W.pay(inv.bolt11 || inv.request || inv.invoice); } catch (e) { err = e; }
  H.fate = null;
  check('the payment is said to be still going through, not paid with nothing back', !res && !!err && !!err.pending,
    JSON.stringify({ res, err: err && err.message }));
  check('and its hold is kept', W.pendingMelts().length === 1, JSON.stringify(W.pendingMelts().map((x) => x.quote)));
  await W.sweepMelts();
  await settle();
  const after = await W.balanceSats();
  check('the next sweep restores the change and drops the hold', W.pendingMelts().length === 0, String(W.pendingMelts().length));
  const spent = before - after;
  // the invoice and the mint's input fee, and no reserve lost
  check('only the amount and the mint’s own fee have left', spent >= 1000 && spent <= 1004, 'spent ' + spent);

  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
