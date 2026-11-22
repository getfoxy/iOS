'use strict';
/* restore-mint-spelling.js — a restore from the words at a mint address written another way.
 *
 *     node tests/restore-mint-spelling.js
 *
 * `scanSeed` took the mint's address as given (only its last slashes trimmed): "https://M.TEST:443" is the mint
 * "https://m.test", and what the scan found was written down under the other spelling, where no screen and no entry reads
 * it (the books did not add up). Now the scan and the adoption name each mint as `canonicalMint` does, and an address
 * that is no mint's is refused. */
const { funded } = require('./flashcard-kit');

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : '\n      ' + detail));
};

(async () => {
  const H = await funded({}, 5000);
  const W = H.W, ls = H.window.localStorage;
  ls.setItem('foxy.proofs.https://m.test', '[]');
  const rows = await W.scanSeed(null, ['https://M.TEST:443/']);
  check('the scan names the mint as it is filed', rows.length === 1 && rows[0].url === 'https://m.test' && rows[0].state === 'done',
    JSON.stringify(rows.map((r) => ({ url: r.url, state: r.state }))));
  // a row in another spelling, as an older scan made it
  const odd = rows.map((r) => Object.assign({}, r, { url: 'https://M.TEST:443' }));
  const res = await W.adoptScan(odd, { merge: true });
  check('adopted under the one name', !!res && (res.kept || []).length === 1, JSON.stringify(res && res.kept));
  const keys = Object.keys(ls).filter((k) => k.startsWith('foxy.proofs.'));
  check('the pile is the mint’s own', keys.every((k) => k.indexOf('M.TEST') < 0) && (await W.balanceSats()) === 5000,
    JSON.stringify(keys));
  const logged = (W.history ? await W.history() : []) || [];
  check('and its entry is at that mint', !JSON.stringify(logged).includes('M.TEST'), JSON.stringify(logged).slice(0, 300));
  const bad = await W.scanSeed(null, ['http://plain.example']);
  check('an address that is no mint’s is refused', bad.length === 1 && bad[0].state === 'failed', JSON.stringify(bad.map((r) => r.state)));

  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
