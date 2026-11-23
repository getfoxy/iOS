'use strict';
/* lows-b.js — the build 3 LOW fixes from the red team of 2026-11-22 (REVIEWER-HANDOFF 4.9 to 4.17, HANDOFF-2 section 5),
 * each with the case that failed before its fix.
 *
 *     python3 tools/join-sources.py && node tests/lows-b.js
 *
 * Where the wallet shows the behaviour through FoxyWallet, the real page is loaded (harness `loadReal`). Where the rule
 * sits in a function of the wallet's own, that function is lifted out of Web/foxy-wallet.js by name and run with
 * stand-ins for what it calls, as tests/convert-on-return.js lifts the app's audits.
 *
 *   1  SWP-H5   a dollar swap at one mint does not shrink a later payment's share at another mint (convertSpent)
 *   2  SWP-M3   the swap's invoice is claimed with the swap's own wallet, not the one the phone is on now (swapClaim)
 */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

const ROOT = path.join(__dirname, '..');
const walletSrc = fs.readFileSync(process.env.FOXY_WALLET_JS || path.join(ROOT, 'Web', 'foxy-wallet.js'), 'utf8');
const appSrc = fs.readFileSync(process.env.FOXY_APP || path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');

/* `function name(...) { ... }` out of a source, by brace depth (strings with braces in them are rare in these functions;
 * each lifted one is checked to compile). */
function fnText(src, name) {
  const m = new RegExp('\\n\\s*function ' + name + '\\s*\\(').exec(src);
  if (!m) throw new Error('missing function ' + name);
  let i = src.indexOf('{', m.index), depth = 0;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
  return src.slice(m.index, i + 1);
}
// a lifted function, its free names given by `deps`
function lift(src, name, deps) {
  const keys = Object.keys(deps || {});
  return new Function(...keys, fnText(src, name) + '\nreturn ' + name + ';')(...keys.map((k) => deps[k]));
}
const canonicalMint = (u) => String(u || '').trim().toLowerCase().replace(/\/+$/, '');

async function main() {
  // ---- 1. SWP-H5: convertSpent stays at its own mint ----------------------------------------------------------------
  {
    let saved = [];
    const log = [{ swap: 'sw1', dir: 'out', unit: 'sat', sats: 900, feeSats: 2, state: 'done' }];
    const recs = [
      { id: 'a', mint: 'https://one.test', seq: 1, swap: 'sw1', pileAt: 5000, state: 'done', from: 'sat' },
      { id: 'b', mint: 'https://two.test', seq: 2, pileAt: 3000, state: 'claimed', from: 'sat' },
      { id: 'c', mint: 'https://ONE.test/', seq: 3, pileAt: 4000, state: 'claimed', from: 'sat' },
    ];
    const convertSpent = lift(walletSrc, 'convertSpent', {
      convertUnits: (r) => ({ from: r.from || 'sat' }), load: () => log, K: { log: 'log' },
      recordUnit: (e) => e.unit || 'sat', satsOf: (n) => Number(n) || 0, converts: () => recs,
      putConvert: (r) => { saved.push(r.id + ':' + r.pileAt); }, canonicalMint,
    });
    convertSpent(recs[0]);
    ok(recs[1].pileAt === 3000, '1: a swap at one mint leaves a later claim at another mint as it was (SWP-H5)', JSON.stringify(saved));
    ok(recs[2].pileAt === 4000 - 902, '1: and still takes its cost off a later claim at the same mint, however spelled', JSON.stringify(saved));
  }

  // ---- 2. SWP-M3: swapClaim claims with the swap's own wallet --------------------------------------------------------
  {
    const claims = [];
    const tw = { tag: 'swap-wallet', checkMintQuoteBolt11: () => Promise.resolve({ state: 'PAID' }) };
    const FoxyWallet = {
      _swapClaimWaitMs: 0, _swapPollMs: 1, claim: (q, o) => { claims.push((o && o.w && o.w.tag) || 'connected'); return Promise.resolve([]); },
      recoverIssued: () => Promise.resolve(), reason: (e) => String(e),
    };
    const swapClaim = lift(walletSrc, 'swapClaim', {
      FoxyWallet, routeOpen: () => true, onCircuit: (w) => w, withTimeout: (p) => p, quoteRecord: () => null,
      mintBusy: () => false, mintUrl: 'https://other.test', quoteNotPaidYet: () => false,
    });
    await swapClaim(tw, 'q1', false);
    await swapClaim(tw, 'q2', true);
    ok(claims.length === 2 && claims.every((c) => c === 'swap-wallet'),
      '2: both claims (asked first, and at once after the melt) go with the swap’s wallet, not the connected one (SWP-M3)', JSON.stringify(claims));
  }

  console.log('\n' + passed + ' ok, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
