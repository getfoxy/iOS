'use strict';
/* receive-keys.js — an invoice's NUT-20 key from the words, and its row in history from the moment it is made (Build 33).
 *
 *     node tests/receive-keys.js
 *
 * A paid invoice not yet claimed was lost with the phone's data, words or no words: its NUT-20 key was random and kept in
 * its record alone. Now:
 *
 *   - the key comes from the seed, on the phone, at m/129373'/30'/0'/0'/{index} (P2PK.Use.quote): fixed vectors here, the
 *     same ones Swift's P2PKTests pins, from tests/harness.js's own second implementation;
 *   - a page with the words and nothing else (a new phone) claims a paid quote by its id: the mint names the key, the walk
 *     of the quote path finds it (`claimQuoteFromWords`);
 *   - a phone that does not derive quote keys (built before them) gets a random key, as before, and its quotes claim;
 *     an old record with a random key claims as it always did;
 *   - an invoice has a row the moment it is made, NOT PAID YET, that never counts: no sats on it, nothing in the balance;
 *     paid it is replaced by the claim's own row (with the quote and its pieces' Ys, T7); expired it says so;
 *   - a record written with no row (killed between the two writes) gets its row at the next sweep;
 *   - an ISSUED invoice whose outputs do not add up is kept, marked, and not dropped (T6).
 *
 * What it runs, by name: quoteLock, takeQuoteKey, primeQuoteKeys, fillQuoteKeys, quoteKeyPool, quoteKeyPoolOfThisSeed,
 * dropQuoteKeyPool and clearNativeSecrets, logTx's dropHash, logCapped and invoiceOwnRow, settlingHolds's claimOut
 * (03-seed-counters-logs.js); quoteKeyFind and claimQuoteFromWords; keepQuote, invoiceRowWanted, invoiceRowOf,
 * invoiceRowHash, invoiceRowWrite (and its replaces), invoiceRowsHold, invoiceRowsLetGo, invoiceRowSay,
 * invoiceRowsGonePrune, invoiceRowsOwed, markIssuedUnmatched, rowYs, quoteIdShort's form on the row (08c-units.js);
 * invoice, _claimOnce, sweepQuotes, _sweepAway, recoverIssued, quoteKeysReady (15-receiving.js); unitSwapsPending
 * (16b-two-balances.js); stuckInvoices (22-screen-lock.js); _onchainAddressNew and _onchainClaimWith (16a-onchain.js),
 * and the constants QUOTE_KEY_POOL, QUOTE_KEY_VERSION, QUOTE_KEY_WANT, QUOTE_WALK_SPAN, QUOTE_WALK_STEP, QUOTE_INDEX_LAST,
 * quoteKeyPoolChecked, quoteKeysPeeked, quoteKeysPriming, quoteKeysStale, quoteKeysUnknown, INVOICE_GONE_KEEP,
 * INVOICE_ROWS_KEEP, INVOICE_ROW, LOG_ROWS_MOST, ROW_YS_MOST and ECASH_ROW_YS_MOST behind them; and FIND LOST MONEY's flFromWords,
 * flFromWordsLocal, flHexQuoteShape and FL_NOT_QUOTE_ID (08r-find-lost.js, the leftovers fix round).
 *
 * Two pages on a mint of cashu-ts's own crypto that wants NUT-20 signatures, and the phone's seed actions as
 * tests/harness.js `nativePhone` answers them. No real mint, no real money.
 */
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, p2pkParent, p2pkAt } = require('./harness');

const MINT = 'https://m.test';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 200); i++) await new Promise((r) => setTimeout(r, 0)); };
const read = (c, key, dflt) => { try { const v = JSON.parse(c.storage.getItem(key)); return v === null ? dflt : v; } catch (e) { return dflt; } };
const seedOf = (words) => crypto.pbkdf2Sync(Buffer.from(words.normalize('NFKD')), Buffer.from('mnemonic'), 2048, 64, 'sha512');

let shared = null;
function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: opts.words || PHONE_WORDS });
  if (opts.noQuoteUse) phone.noQuoteUse = true;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  let ctx = null;
  ctx = loadReal({
    storage: opts.storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        if (ctx.deaf) return reply(w, m.id, null, 'The Internet connection appears to be offline');
        ctx.asked.push(m);
        return reply(w, m.id, ctx.mint.handle(m));
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      shared = opts.mint || fakeMint(w, Object.assign({ nut20: true, quotesUnpaid: true }, opts.mintOpts || {}));
    },
  });
  ctx.mint = shared;
  ctx.phone = phone;
  ctx.asked = [];
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}

const log = (c) => read(c, 'foxy.cashu.log', []);
const rowOf = (c, hash) => log(c).filter((e) => e && e.hash === hash)[0] || null;
// an invoice's own row is under a hash of its quote id, never the id (08c-units.js `invoiceRowHash`, review L4)
const invRow = (id) => 'inv-' + crypto.createHash('sha256').update('foxy invoice row\n' + id).digest('hex').slice(0, 32);
const quoteRec = (c, id) => read(c, 'foxy.cashu.quotes', []).concat(read(c, 'foxy.cashu.quotes.old', [])).filter((e) => e && e.quote === id)[0] || null;

(async () => {
  /* ---- 1. the derivation, by fixed vectors ---- */
  {
    const vec = {
      'legal winner thank year wave sausage worth useful legal winner thank yellow': [
        [0, '9be0db7f9944c488be225b49b4a4d29a901ae18a6f24bb9e29f6de2aa0ce8a43', '037448a89570b977d26b869845b46f002c30f0aa625dc09f939fc1dab79710dd9d'],
        [300, 'b8bfe144667bcc34d544a3c9ee2811e9fd17a0cc2a6d5e3ffa3c823c3d5f45dc', '03c32f2d1ad194193584863675a3d93308a9ab650b36b1ed9b955f9b2afcefca4f'],
      ],
      [PHONE_WORDS]: [
        [0, 'c7ed296ff6155e63e8c944596e503f39837dc65141ec812c9f8ee60413950347', '029cf69c4057615b3cbde025b5e4dae2e4d7ae35b8879d1c39dd3379a016dd8644'],
        [1, '3a46dfaae6d3a843f2fc16e7aa1448668cdc029e9c821f8c3207f889e874515c', '035dcb73989818122722cdabff491f0e721566840f78c9f20cb07711db3fd957c6'],
        [20000, '94b22d9c1d1ee5752ad8dc417c471011fcd1e77b3ad9487a33407eda53bb6550', '025cf3191ee2f9cbcec25633481c6476f36f560c4f06bb058ed95158fbff1e9353'],
      ],
    };
    let bad = '';
    for (const [words, rows] of Object.entries(vec)) {
      const parent = p2pkParent(seedOf(words), 30);
      const lockParent = p2pkParent(seedOf(words));
      for (const [i, priv, pub] of rows) {
        const k = p2pkAt(parent, i);
        if (k.priv !== priv || k.pub !== pub) bad += ' index ' + i + ' gave ' + k.pub;
        if (p2pkAt(lockParent, i).pub === pub) bad += ' index ' + i + ' is a lock key too';
      }
    }
    ok(!bad, 'a quote key is m/129373\'/30\'/0\'/0\'/{index} of the words: fixed vectors, and never the lock key of that index', bad);
  }

  /* ---- 2. an invoice takes a key of the words, and has a row from the moment it is made ---- */
  const A = page();
  await A.W.connect(MINT, null, null, { remember: true });
  await A.W.primeQuoteKeys();
  ok(A.W.quoteKeysReady() === 4, 'four quote keys are made ahead', 'ready: ' + A.W.quoteKeysReady());
  const balBefore = await A.W.balanceSats();
  const inv = await A.W.invoice(1000, 'lunch');
  const rec = quoteRec(A, inv.hash);
  const want = p2pkAt(p2pkParent(seedOf(PHONE_WORDS), 30), rec && Number.isInteger(rec.qk) ? rec.qk : -1);
  ok(!!rec && Number.isInteger(rec.qk) && rec.qkv === 1 && rec.pubkey === want.pub && rec.privkey === want.priv,
    'the invoice\'s NUT-20 key is the words\' quote key at the index its record names', JSON.stringify(rec && { qk: rec.qk, qkv: rec.qkv, pub: rec.pubkey }));
  ok(A.mint.quotes[inv.hash] && A.mint.quotes[inv.hash].pubkey === want.pub, 'the mint holds the quote locked to that key');
  const waiting = rowOf(A, invRow(inv.hash));
  ok(!!waiting && waiting.dir === 'in' && waiting.invoice === 'waiting' && waiting.settled === false && waiting.sats === 0
    && waiting.asked === 1000 && waiting.quote === undefined && waiting.qk === rec.qk && !JSON.stringify(waiting).includes(inv.hash),
    'the invoice has a row at once: waiting, 1,000 asked, 0 on it, unsettled, its quote id nowhere on it (L4)', JSON.stringify(waiting));
  ok(await A.W.balanceSats() === balBefore, 'a waiting row is not in the balance', String(await A.W.balanceSats()));
  await settle(50);
  ok(A.W.quoteKeysReady() === 4, 'the pool is filled again behind the invoice', 'ready: ' + A.W.quoteKeysReady());
  // the sweep sees it unpaid: the row stays waiting
  await A.W.sweepQuotes();
  ok((rowOf(A, invRow(inv.hash)) || {}).invoice === 'waiting', 'unpaid, the row still waits');

  /* ---- 3. paid and claimed: the claim's own row takes its place, with the quote and its pieces' Ys (T7) ---- */
  A.mint.payQuote(inv.hash);
  await A.W.sweepQuotes();
  await settle(50);
  const paidRow = rowOf(A, inv.hash);
  ok(!!paidRow && paidRow.settled === true && paidRow.sats === 1000 && paidRow.quote === inv.hash,
    'claimed: one settled row under the quote id, naming the quote', JSON.stringify(paidRow));
  ok(!rowOf(A, invRow(inv.hash)), 'and the waiting row is gone: one payment, one row');
  ok(!!paidRow && Array.isArray(paidRow.ys) && paidRow.ys.length > 0 && paidRow.ys.every((y) => /^0[23][0-9a-f]{64}$/.test(y)),
    'the claimed row carries its pieces\' Ys', JSON.stringify(paidRow && paidRow.ys));
  ok(await A.W.balanceSats() === balBefore + 1000, 'and the 1,000 is in the balance once, by the claim', String(await A.W.balanceSats()));
  ok(A.mint.nut20Checked() >= 1, 'the mint checked the claim\'s NUT-20 signature');

  /* ---- 4. a restore from the words claims a paid quote whose record is gone ---- */
  const inv2 = await A.W.invoice(500, '');
  const rec2 = quoteRec(A, inv2.hash);
  A.mint.payQuote(inv2.hash);
  // a new phone, the same words, nothing of A's store
  const B = page({ mint: A.mint });
  await B.W.connect(MINT, null, null, { remember: true });
  ok(!quoteRec(B, inv2.hash), 'the new phone has no record of the invoice');
  const got = await B.W.claimQuoteFromWords(MINT, inv2.hash);
  ok(got && got.state === 'claimed' && got.sats === 500, 'the words claim the paid quote by its id', JSON.stringify(got));
  ok(await B.W.balanceSats() === 500, 'and it is in the new phone\'s balance', String(await B.W.balanceSats()));
  const bRow = rowOf(B, inv2.hash);
  ok(!!bRow && bRow.settled === true && bRow.sats === 500, 'with its row in history', JSON.stringify(bRow));
  ok(!!rec2 && quoteRec(B, inv2.hash) === null, 'the record the walk wrote is let go once claimed');
  // asked again: the mint says it was given out, and nothing more comes
  const again = await B.W.claimQuoteFromWords(MINT, inv2.hash);
  ok(again && again.state === 'issued' && again.sats === 0, 'asked again, it is already given out', JSON.stringify(again));
  // the old phone's own record now reads ISSUED at the mint: its sweep must not count it again
  const aBal = await A.W.balanceSats();
  await A.W.sweepQuotes();
  ok(await A.W.balanceSats() === aBal, 'the first phone does not count it as well', String(await A.W.balanceSats()));

  /* ---- 5. a quote made with another key (a random one, another seed's) is not this seed's ---- */
  const C = page({ mint: A.mint, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
  await C.W.connect(MINT, null, null, { remember: true });
  const inv3 = await A.W.invoice(300, '');
  A.mint.payQuote(inv3.hash);
  const other = await C.W.claimQuoteFromWords(MINT, inv3.hash);
  ok(other && other.state === 'not-ours' && other.sats === 0, 'another seed\'s quote is not claimed by these words', JSON.stringify(other));
  ok(await C.W.balanceSats() === 0, 'and nothing is added');

  /* ---- 6. a phone that does not derive quote keys: random keys, as before, and they claim ---- */
  const D_WORDS = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
  const D = page({ mint: A.mint, noQuoteUse: true, words: D_WORDS });
  await D.W.connect(MINT, null, null, { remember: true });
  await settle(50);
  const dLocks = D.phone.locks.get(D_WORDS) || 0;
  await D.W.primeQuoteKeys();
  await D.W.primeQuoteKeys();
  // (review L2: it was asked for four quote keys every launch, and answered four lock indices, each spent for nothing)
  ok((D.phone.locks.get(D_WORDS) || 0) === dLocks, 'asked once with a peek, it spends no lock index', dLocks + ' → ' + D.phone.locks.get(D_WORDS));
  ok(D.W.quoteKeysReady() === 0, 'a phone that answers lock keys for quote keys: none are kept', 'ready: ' + D.W.quoteKeysReady());
  const inv4 = await D.W.invoice(200, '');
  const rec4 = quoteRec(D, inv4.hash);
  ok(!!rec4 && rec4.qk === undefined && /^0[23][0-9a-f]{64}$/.test(rec4.pubkey || '') && /^[0-9a-f]{64}$/.test(rec4.privkey || ''),
    'its invoice has a random key, no index', JSON.stringify(rec4 && { qk: rec4.qk, pub: rec4.pubkey }));
  D.mint.payQuote(inv4.hash);
  await D.W.sweepQuotes();
  ok(await D.W.balanceSats() === 200, 'and it claims', String(await D.W.balanceSats()));

  /* an old record with a random key (written by a build before this one) claims as it always did */
  const E = page({ mint: A.mint, words: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon agent' });
  await E.W.connect(MINT, null, null, { remember: true });
  {
    const C2 = E.window.CashuTS;
    const sk = C2.createRandomSecretKey();
    const hx = (b) => Buffer.from(Array.from(b)).toString('hex');
    const pub = hx(C2.getPubKeyFromPrivKey(sk));
    // the mint makes a quote locked to that key, as an older Foxy asked it to
    const made = JSON.parse(A.mint.handle({ method: 'POST', url: MINT + '/v1/mint/quote/bolt11', body: JSON.stringify({ amount: 64, unit: 'sat', pubkey: pub }) }).split('\n').slice(1).join('\n'));
    A.mint.payQuote(made.quote);
    E.storage.setItem('foxy.cashu.quotes', JSON.stringify([{ quote: made.quote, amount: 64, quoted: 64, memo: '', at: Date.now(), unit: 'sat',
      expiry: made.expiry, mint: MINT, pubkey: pub, privkey: hx(sk) }]));
    await E.W.sweepQuotes();
    ok(await E.W.balanceSats() === 64, 'an old record with a random key still claims', String(await E.W.balanceSats()));
  }

  /* ---- 7. killed after the record, before the row: the row is written at the next sweep ---- */
  const inv5 = await A.W.invoice(700, 'kill');
  // the row as if it had never been written
  A.storage.setItem('foxy.cashu.log', JSON.stringify(log(A).filter((e) => e.hash !== invRow(inv5.hash))));
  ok(!rowOf(A, invRow(inv5.hash)) && !!quoteRec(A, inv5.hash), 'the record is on file with no row (a kill between the writes)');
  await A.W.sweepQuotes();
  const owed = rowOf(A, invRow(inv5.hash));
  ok(!!owed && owed.invoice === 'waiting' && owed.sats === 0 && owed.asked === 700, 'the next sweep writes its row, waiting', JSON.stringify(owed));
  const n0 = log(A).filter((e) => e.hash === invRow(inv5.hash)).length;
  await A.W.sweepQuotes();
  ok(n0 === 1 && log(A).filter((e) => e.hash === invRow(inv5.hash)).length === 1, 'once, not on every sweep');

  /* ---- 8. expired: the row says so, and stays out of the balance ---- */
  {
    const realNow = Date.now;
    let skew = 0;
    A.window.Date.now = () => realNow() + skew;
    try {
      const inv6 = await A.W.invoice(900, 'late');
      const bal6 = await A.W.balanceSats();
      skew = 3 * 3600 * 1000;
      await A.W.sweepQuotes();
      const gone = rowOf(A, invRow(inv6.hash));
      ok(!!gone && gone.invoice === 'expired' && gone.settled === false && gone.sats === 0 && gone.state === 'failed',
        'an invoice that expired unpaid: its row says expired', JSON.stringify(gone));
      ok(!quoteRec(A, inv6.hash), 'and its record goes, as before');
      ok(await A.W.balanceSats() === bal6, 'nothing counted');
    } finally { A.window.Date.now = realNow; }
  }

  /* ---- 9. no expired row past the newest twenty ---- */
  {
    const realNow = Date.now;
    let skew = 0;
    A.window.Date.now = () => realNow() + skew;
    try {
      for (let i = 0; i < 24; i++) await A.W.invoice(10 + i, '');
      skew = 6 * 3600 * 1000;
      await A.W.sweepQuotes();
      const expired = log(A).filter((e) => e.invoice === 'expired');
      ok(expired.length === 20, 'expired invoices keep twenty rows at most', String(expired.length));
    } finally { A.window.Date.now = realNow; }
  }

  /* ---- 10. T6: an ISSUED invoice whose outputs do not add up is kept and marked, not dropped ---- */
  {
    const realNow = Date.now;
    let skew = 0;
    const F = page({ mint: A.mint, words: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon above' });
    await F.W.connect(MINT, null, null, { remember: true });
    F.window.Date.now = () => realNow() + skew;
    try {
      const inv7 = await F.W.invoice(128, '');
      // somebody else's claim: the mint reads ISSUED, and this phone's record names counters the mint never signed
      F.mint.quotes[inv7.hash].state = 'ISSUED';
      const list = read(F, 'foxy.cashu.quotes', []).map((e) => (e.quote === inv7.hash
        ? Object.assign({}, e, { outputs: [{ keysetId: F.mint.keysetId(), start: 900, count: 2 }], outputsMint: MINT }) : e));
      F.storage.setItem('foxy.cashu.quotes', JSON.stringify(list));
      for (let i = 0; i < 4; i++) { skew += 6 * 60 * 1000; await F.W.recoverIssued(inv7.hash); }
      const kept = quoteRec(F, inv7.hash);
      ok(!!kept && !!kept.issuedUnmatched && kept.issuedUnmatched.why === 'outputs do not add up',
        'after three misses the record is kept, marked', JSON.stringify(kept && kept.issuedUnmatched));
      ok((rowOf(F, invRow(inv7.hash)) || {}).invoice === 'unmatched', 'and its row says the mint gave it out and it was not found here');
      const asks = F.asked.length;
      await F.W.sweepQuotes();
      ok(!F.asked.slice(asks).some((m) => String(m.url).indexOf(inv7.hash) >= 0), 'and the sweep asks about it no more');
      ok(await F.W.balanceSats() === 0, 'nothing counted');
    } finally { F.window.Date.now = realNow; }
  }

  /* ---- 11. quote keys made ahead under another seed are not used (a store carried to another seed's phone) ---- */
  {
    const G_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    await A.W.primeQuoteKeys();
    const stale = read(A, 'foxy.quote.keypool', []);
    const G = page({ mint: A.mint, words: G_WORDS, storage: { 'foxy.quote.keypool': JSON.stringify(stale) } });
    await G.W.connect(MINT, null, null, { remember: true });
    await G.W.primeQuoteKeys();
    const pool = read(G, 'foxy.quote.keypool', []);
    const parent = p2pkParent(seedOf(G_WORDS), 30);
    ok(stale.length === 4 && pool.length === 4 && pool.every((k) => p2pkAt(parent, k.i).pub === k.pub)
      && !pool.some((k) => stale.some((s) => s.pub === k.pub)),
      'another seed\'s quote keys are dropped and this seed\'s made', JSON.stringify({ stale: stale.map((k) => k.i), pool: pool.map((k) => k.i) }));
  }

  /* ---- 11b. a pool not yet checked this launch is not taken from (review L1, as `takeLockKey` waits for its check) ---- */
  {
    const G_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    await A.W.primeQuoteKeys();
    const stale = read(A, 'foxy.quote.keypool', []);
    const G = page({ mint: A.mint, words: G_WORDS, storage: { 'foxy.quote.keypool': JSON.stringify(stale) } });
    await G.W.connect(MINT, null, null, { remember: true });
    const gi = await G.W.invoice(50, '');
    const gr = quoteRec(G, gi.hash);
    const parent = p2pkParent(seedOf(G_WORDS), 30);
    ok(!!gr && (gr.qk === undefined || p2pkAt(parent, gr.qk).pub === gr.pubkey) && !stale.some((k) => k.pub === gr.pubkey),
      'an invoice made before this launch\'s check takes no key of the pool on file', JSON.stringify(gr && { qk: gr.qk, pub: gr.pubkey }));
  }

  /* ---- 11d. another seed's pool whose drop could not be written is never taken from (outside audit #3, iOS LOW) ---- */
  {
    const G_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    await A.W.primeQuoteKeys();
    const stale = read(A, 'foxy.quote.keypool', []);
    const G = page({ mint: A.mint, words: G_WORDS, storage: { 'foxy.quote.keypool': JSON.stringify(stale) } });
    const S = G.window.FoxyStore || G.storage;
    const set = S.setItem.bind(S);
    let refused = 0;
    // the drop's one write refused (a full store a moment), every later write taken
    S.setItem = (k, v) => { if (k === 'foxy.quote.keypool' && v === '[]' && !refused) { refused += 1; throw new Error('QuotaExceededError'); } return set(k, v); };
    await G.W.connect(MINT, null, null, { remember: true });
    await G.W.primeQuoteKeys();
    const gi = await G.W.invoice(50, '');
    const gr = quoteRec(G, gi.hash);
    S.setItem = set;
    ok(refused === 1 && !!gr && !stale.some((k) => k.pub === gr.pubkey),
      'another seed\'s quote keys whose drop was refused are never handed to an invoice', JSON.stringify({ refused, pub: gr && gr.pubkey }));
  }

  /* ---- 11c. a check the phone answered with no key it can compare is no check (outside audit #2, M10): the pool on file
   * is not taken from this launch, so another seed's keys are never handed out on a malformed or failed answer ---- */
  {
    const G_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    await A.W.primeQuoteKeys();
    const stale = read(A, 'foxy.quote.keypool', []);
    for (const how of ['a malformed key', 'a refusal']) {
      const G = page({ mint: A.mint, words: G_WORDS, storage: { 'foxy.quote.keypool': JSON.stringify(stale) } });
      const answer0 = G.phone.answer;
      G.phone.answer = function (w, m) {
        if (m && m.action === 'p2pkPubkeys' && m.use === 'quote') {
          if (how === 'a refusal') return [null, 'The phone could not read its keys just now.'];
          return Promise.resolve(answer0.call(this, w, m)).then((r) => {
            const said = typeof r[0] === 'string' ? JSON.parse(r[0]) : r[0];
            if (said && Array.isArray(said.pubkeys)) said.pubkeys = ['not a key'];
            return [typeof r[0] === 'string' ? JSON.stringify(said) : said, r[1]];
          });
        }
        return answer0.call(this, w, m);
      };
      await G.W.connect(MINT, null, null, { remember: true });
      await G.W.primeQuoteKeys();
      const gi = await G.W.invoice(50, '');
      const gr = quoteRec(G, gi.hash);
      ok(!!gr && !stale.some((k) => k.pub === gr.pubkey), 'the pool\'s check answered with ' + how + ': an invoice takes no key of the pool on file',
         JSON.stringify(gr && { qk: gr.qk, pub: gr.pubkey }));
    }
  }

  /* ---- 12. a seed change (words typed on the phone and adopted) drops the pool at once (`clearNativeSecrets`) ---- */
  {
    const NEW_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const H = page({ mint: A.mint });
    await H.W.connect(MINT, { remember: true });
    const fund = await H.W.invoice(100, '');
    H.mint.payQuote(fund.hash);
    await H.W.claim(fund.hash);
    await H.W.primeQuoteKeys();
    const had = H.W.quoteKeysReady();
    H.phone.hooks.enter = () => NEW_WORDS;
    const candidate = await H.W.enterSeedNative();
    await H.W.adoptScan([], { candidate });
    ok(had === 4 && H.W.quoteKeysReady() === 0 && read(H, 'foxy.quote.keypool', []).length === 0,
      'a seed change drops the quote keys made ahead under the old seed', 'had ' + had + ', now ' + H.W.quoteKeysReady());
    await H.W.primeQuoteKeys();
    const parent = p2pkParent(seedOf(NEW_WORDS), 30);
    const pool = read(H, 'foxy.quote.keypool', []);
    ok(pool.length === 4 && pool.every((k) => p2pkAt(parent, k.i).pub === k.pub), 'and the next ones are the new words\'');
  }

  /* ---- 13. an on-chain address: a key of the words, a row at once, the row replaced by the payment's; and the words take it ---- */
  {
    const OC_WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const J = page({ words: OC_WORDS, mintOpts: { onchain: true } });
    await J.W.connect(MINT, { remember: true });
    await J.W.primeQuoteKeys();
    const addr = await J.W.onchainAddress();
    const oc = read(J, 'foxy.cashu.onchain', []).filter((r) => r.quote === addr.quote)[0];
    const want = p2pkAt(p2pkParent(seedOf(OC_WORDS), 30), oc && Number.isInteger(oc.qk) ? oc.qk : -1);
    ok(!!oc && oc.privkey === want.priv && oc.qkv === 1, 'an address\'s key is the words\' quote key at its index', JSON.stringify(oc && { qk: oc.qk }));
    const ocRow = rowOf(J, invRow(addr.quote));
    ok(!!ocRow && ocRow.invoice === 'waiting' && ocRow.network === 'ON-CHAIN' && ocRow.sats === 0 && ocRow.settled === false,
      'the address has a row at once, waiting, with nothing on it', JSON.stringify(ocRow));
    J.mint.onchainCredit(addr.quote, 20000);
    const took = await J.W.onchainClaim(addr.quote);
    await settle(50);
    const paid = rowOf(J, took && took.hash);
    ok(took && took.sats === 20000 && !!paid && paid.settled === true && Array.isArray(paid.ys) && paid.ys.length > 0,
      'paid and claimed: the payment\'s row, with its pieces\' Ys', JSON.stringify(took));
    ok(!rowOf(J, invRow(addr.quote)), 'and the address\'s waiting row is gone');
    // an address another phone of these words made and never claimed from, taken by a new phone with the words alone
    const L_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const L = page({ words: L_WORDS, mint: J.mint });
    await L.W.connect(MINT, { remember: true });
    await L.W.primeQuoteKeys();
    const addr2 = await L.W.onchainAddress();
    J.mint.onchainCredit(addr2.quote, 15000);
    const M = page({ words: L_WORDS, mint: J.mint });
    await M.W.connect(MINT, { remember: true });
    const back = await M.W.claimQuoteFromWords(MINT, addr2.quote, { method: 'onchain' });
    ok(back && back.state === 'claimed' && back.sats === 15000, 'the words take what was paid to an address whose record is gone', JSON.stringify(back));
    ok(await M.W.balanceSats() === 15000, 'in the new phone\'s balance', String(await M.W.balanceSats()));
  }

  /* ---- 14. a record kept and marked ISSUED-unmatched (T6) is in flight no longer (review H1, M1) ---- */
  {
    const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const marked = (extra) => Object.assign({ quote: 'qX', amount: 8, mint: MINT, inv: 1,
      outputs: [{ keysetId: '00aa', start: 900, count: 2 }], outputsMint: MINT,
      issuedUnmatched: { at: Date.now(), why: 'outputs do not add up', held: [0] } }, extra || {});
    // H1: Replace Seed is never held by one (the reviewer's t6-replace.js probe); a record still in flight holds it, as before
    for (const mark of [true, false]) {
      const P = page({ mint: A.mint });
      await P.W.connect(MINT, null, null, { remember: true });
      const f = await P.W.invoice(64, '');
      P.mint.payQuote(f.hash);
      await P.W.claim(f.hash);
      const rec = marked();
      if (!mark) delete rec.issuedUnmatched;
      P.storage.setItem('foxy.cashu.quotes', JSON.stringify(read(P, 'foxy.cashu.quotes', []).concat([rec])));
      P.phone.hooks.enter = () => OTHER_WORDS;
      const cand = await P.W.enterSeedNative();
      const rows = await P.W.scanSeed({ candidate: cand }, [MINT]);
      let err = null;
      try { await P.W.adoptScan(rows, { candidate: cand, overwrite: true }); } catch (e) { err = e; }
      if (mark) ok(!err, 'a marked ISSUED record does not hold Replace Seed', err && err.message);
      else ok(!!err && /settl/i.test(err.message), 'a record whose claim is still in flight holds it, as before', err ? err.message : 'adopted');
    }
    // M1: a swap leg marked is not "pending with the mint" (the reviewer's t6-swap.js probe), one not marked still is
    for (const mark of [true, false]) {
      const rec = marked({ quote: 'qS', unit: 'usd', swap: 's1' });
      if (!mark) delete rec.issuedUnmatched;
      const S = page({ mint: A.mint, storage: {
        'foxy.cashu.quotes': JSON.stringify([rec]),
        'foxy.cashu.unitswap': JSON.stringify([{ id: 's1', at: Date.now(), mint: MINT, from: 'sat', to: 'usd', total: 10, get: 8,
          mintQuote: 'qS', meltQuote: 'm1', state: 'paying', meltLeg: 'paid' }]),
      } });
      const pend = S.W.unitSwapsPending().map((x) => x.id);
      if (mark) ok(pend.length === 0, 'a swap whose invoice is marked ISSUED-unmatched is not pending with the mint', JSON.stringify(pend));
      else ok(pend.join() === 's1', 'one whose invoice is not marked still is', JSON.stringify(pend));
    }
    // M1: no paid-not-collected entry with a TRY AGAIN that can do nothing
    {
      const S = page({ mint: A.mint, storage: { 'foxy.cashu.quotes': JSON.stringify([
        marked({ quote: 'qU', unclaimed: { at: Date.now(), reason: 'Load failed' } }),
        { quote: 'qV', amount: 8, mint: MINT, unclaimed: { at: Date.now(), reason: 'Load failed' } }]) } });
      const stuck = S.W.stuckInvoices().map((x) => x.quote);
      ok(stuck.join() === 'qV', 'a marked record is not listed as paid and not collected; an unmarked one is', JSON.stringify(stuck));
    }
    // M1: the away sweep does not visit a mint for a marked record alone
    for (const mark of [true, false]) {
      const AWAY = 'https://away.test';
      const rec = marked({ quote: 'qW', mint: AWAY, outputsMint: AWAY });
      if (!mark) delete rec.issuedUnmatched;
      const S = page({ mint: A.mint, storage: { 'foxy.cashu.quotes': JSON.stringify([rec]) } });
      await S.W.connect(MINT, null, null, { remember: true });
      await settle(100);
      // (every request since the page began: connect's own sweeps walk the away mints too)
      await S.W._sweepAway();
      const went = S.asked.some((m) => String(m.url || '').indexOf(AWAY) === 0);
      if (mark) ok(!went, 'the away sweep does not visit a mint for a marked record');
      else ok(went, 'and still visits it for a record that is not marked');
    }
  }

  /* ---- 15. quote keys have their own index, with no 20,000 and no day's most, and a restore finds them where they are (review H2, L5) ---- */
  {
    // (words of their own for each phone that claims: two pages of the same words count from the same counters at one mint)
    const Q_WORDS = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
    const parent = p2pkParent(seedOf(Q_WORDS), 30);
    const P = page({ mint: A.mint, words: Q_WORDS });
    await P.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    // a receive screen open for years: the quote keys' index far past the lock keys' 20,000
    P.phone.quotes.set(Q_WORDS, 1000000);
    const lockBefore = P.phone.locks.get(Q_WORDS) || 0;
    await P.W.primeQuoteKeys();
    const far = await P.W.invoice(321, '');
    const farRec = quoteRec(P, far.hash);
    ok(!!farRec && farRec.qk >= 1000000 && farRec.pubkey === p2pkAt(parent, farRec.qk).pub,
      'an invoice past a million quote keys still takes a key of the words', JSON.stringify(farRec && { qk: farRec.qk }));
    await settle(50);
    ok((P.phone.locks.get(Q_WORDS) || 0) === lockBefore, 'and no quote key took a lock index',
      lockBefore + ' → ' + P.phone.locks.get(Q_WORDS));
    A.mint.payQuote(far.hash);

    // a new phone of the same words, its quote index at nought: the index known (a report's, a row's qk) is asked first
    const N = page({ mint: A.mint, words: Q_WORDS });
    await N.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    // (a restore the person started: typed words adopted on the phone, CounterStore.restoreStarted)
    N.phone.restoreStarted();
    const asked0 = N.phone.pubkeysAsked || 0;
    const byHint = await N.W.claimQuoteFromWords(MINT, far.hash, { index: farRec.qk });
    ok(byHint && byHint.state === 'claimed' && byHint.sats === 321 && (N.phone.pubkeysAsked || 0) - asked0 <= 2,
      'given the index it was made at, the words claim it in one or two questions', JSON.stringify(byHint) + ' asked ' + ((N.phone.pubkeysAsked || 0) - asked0));
    ok(N.phone.quotes.get(Q_WORDS) === farRec.qk + 1, 'and the new phone\'s next quote key is after the one it found (L5)',
      String(N.phone.quotes.get(Q_WORDS)));
    const after = await N.W.invoice(11, '');
    const afterRec = quoteRec(N, after.hash);
    await settle(50);
    ok(!!afterRec && (afterRec.qk === undefined || afterRec.qk > farRec.qk), 'its next invoice never reuses that key',
      JSON.stringify(afterRec && afterRec.qk));

    // outside a restore, a find that far on does not move the index (a page cannot run it out in one call)
    const W3 = 'ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic';
    const P3 = page({ mint: A.mint, words: W3 });
    await P3.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    P3.phone.quotes.set(W3, 2000000);
    await P3.W.primeQuoteKeys();
    const far2 = await P3.W.invoice(13, '');
    const far2Rec = quoteRec(P3, far2.hash);
    A.mint.payQuote(far2.hash);
    const P2 = page({ mint: A.mint, words: W3 });
    await P2.W.connect(MINT, null, null, { remember: true });
    const by2 = await P2.W.claimQuoteFromWords(MINT, far2.hash, { index: far2Rec.qk });
    ok(by2 && by2.state === 'claimed' && far2Rec.qk >= 2000000 && !(P2.phone.quotes.get(W3) > 0),
      'outside a restore it is claimed, and the index is not moved that far', JSON.stringify(by2) + ' ' + P2.phone.quotes.get(W3));

    // with no index known: back from the newest this phone knows, then on from it; one span at a time, and further when asked
    const W4 = 'scheme spot photo card baby mountain device kick cradle pact join borrow';
    const p4 = p2pkParent(seedOf(W4), 30);
    const R1 = page({ mint: A.mint, words: W4 });
    await R1.W.connect(MINT, null, null, { remember: true });
    const mk = (i, amt) => {
      const made = JSON.parse(A.mint.handle({ method: 'POST', url: MINT + '/v1/mint/quote/bolt11',
        body: JSON.stringify({ amount: amt, unit: 'sat', pubkey: p2pkAt(p4, i).pub }) }).split('\n').slice(1).join('\n'));
      A.mint.payQuote(made.quote);
      return made.quote;
    };
    const qDown = mk(5000, 41);
    R1.phone.quotes.set(W4, 5100);
    const down = await R1.W.claimQuoteFromWords(MINT, qDown, { span: 1000 });
    ok(down && down.state === 'claimed' && down.sats === 41, 'walked back from the newest index known, it finds the key', JSON.stringify(down));
    const qUp = mk(5700, 43);
    const up = await R1.W.claimQuoteFromWords(MINT, qUp, { span: 1000 });
    ok(up && up.state === 'claimed' && up.sats === 43, 'and on from it, for a phone that knows a lower index than its old one used', JSON.stringify(up));
    const qFar = mk(3100, 47);
    R1.phone.quotes.set(W4, 5100);
    // (leftovers fix L3) the quote keys each walk asks the phone for: SEARCH FURTHER is exactly one span a tap
    const walked = [];
    const answer0 = R1.phone.answer;
    R1.phone.answer = function (w, m) { if (m && m.action === 'p2pkPubkeys' && m.use === 'quote') walked.push([m.start, m.count]); return answer0.call(this, w, m); };
    const keysWalked = () => { const n = walked.reduce((a, r) => a + r[1], 0); const lo = Math.min(...walked.map((r) => r[0])); walked.length = 0; return [n, lo]; };
    const first = await R1.W.claimQuoteFromWords(MINT, qFar, { span: 1000 });
    ok(first && first.state === 'not-ours' && first.further === 1, 'past one span it says so, and how to search further', JSON.stringify(first));
    keysWalked();
    const second = await R1.W.claimQuoteFromWords(MINT, qFar, { span: 1000, further: 1 });
    const w2 = keysWalked();
    ok(second && second.state === 'not-ours' && second.further === 2, 'the next span, if still not there', JSON.stringify(second));
    ok(w2[0] === 1000 && w2[1] === 3600, 'L3: SEARCH FURTHER walks exactly one span (here 1,000), half below the first walk and half above', JSON.stringify(w2));
    const third = await R1.W.claimQuoteFromWords(MINT, qFar, { span: 1000, further: 2 });
    ok(third && third.state === 'claimed' && third.sats === 47, 'and the one after finds it', JSON.stringify(third));
    // a phone that knows a low index (restored): nothing below to walk, so a tap walks one span above, still exactly one
    R1.phone.quotes.set(W4, 200);
    const qNone = mk(900000, 5);
    keysWalked();
    const low = await R1.W.claimQuoteFromWords(MINT, qNone, { span: 1000, further: 1 });
    const wl = keysWalked();
    ok(low && low.state === 'not-ours' && low.further === 2 && wl[0] === 1000 && wl[1] === 1200,
      'L3: with nothing left below, SEARCH FURTHER walks one span above, exactly', JSON.stringify([low, wl]));
    R1.phone.answer = answer0;

    // a quote key of the first Build 33 candidates, taken from the lock keys' own index (below their next): still found
    const O_WORDS = 'hamster diagram private dutch cause delay private meat slide toddler razor book';
    const oParent = p2pkParent(seedOf(O_WORDS), 30);
    const made = JSON.parse(A.mint.handle({ method: 'POST', url: MINT + '/v1/mint/quote/bolt11',
      body: JSON.stringify({ amount: 53, unit: 'sat', pubkey: p2pkAt(oParent, 7).pub }) }).split('\n').slice(1).join('\n'));
    A.mint.payQuote(made.quote);
    const O = page({ mint: A.mint, words: O_WORDS });
    await O.W.connect(MINT, null, null, { remember: true });
    O.phone.quotes.delete(O_WORDS);
    O.phone.locks.set(O_WORDS, 9);
    const old = await O.W.claimQuoteFromWords(MINT, made.quote);
    ok(old && old.state === 'claimed' && old.sats === 53, 'a quote key made on the lock keys\' index still restores', JSON.stringify(old));
  }

  /* ---- 16. invoice rows never push payments out of history; one write a claim; Ys at most 16 (review M2, M3) ---- */
  {
    const W5 = 'jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge';
    // (0 sats each: the harness's books add up what the page holds since it was made, and these were before)
    const realRows = Array.from({ length: 500 }, (_, i) => ({ hash: 'real-' + i, dir: 'in', sats: 0, feeSats: 0, settled: true,
      state: 'success', at: 1700000000 - i, mint: MINT, memo: '' }));
    const P5 = page({ mint: A.mint, words: W5, storage: { 'foxy.cashu.log': JSON.stringify(realRows) } });
    await P5.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    const reals = () => log(P5).filter((e) => /^real-/.test(e.hash));
    const own = () => log(P5).filter((e) => e.invoice && /^inv-/.test(e.hash));
    const money = () => log(P5).filter((e) => !(e.invoice && /^inv-/.test(e.hash)));
    // a dollar receive screen asking a new code a minute, each taking the place of the last (12-receive.js `recvRequote`)
    let prev = '';
    const screen = [];
    for (let i = 0; i < 30; i++) { const v = await P5.W.invoice(100, '', { replaces: prev }); prev = v.hash; screen.push(v.hash); }
    ok(reals().length === 500 && own().length === 1 && own()[0].hash === invRow(prev),
      'a screen\'s thirty codes leave one NOT PAID YET row, and all 500 payments', reals().length + ' payments, ' + own().length + ' invoice rows');
    ok(screen.slice(0, -1).every((h) => !!quoteRec(P5, h) && quoteRec(P5, h).inv === 2),
      'the codes it replaced keep their records and keys, marked as having no row');
    // a code replaced, then paid in the gap: it still lands, with its own row
    A.mint.payQuote(screen[28]);
    await P5.W.sweepQuotes();
    await settle(50);
    ok(!!rowOf(P5, screen[28]) && rowOf(P5, screen[28]).settled === true, 'a replaced code paid in the gap still lands, with its row');
    // fifty invoices from separate screens: no payment pushed out, invoice rows held, none written again by the sweep
    const before50 = money().map((e) => e.hash).join();
    for (let i = 0; i < 50; i++) await P5.W.invoice(200 + i, '');
    const ownNow = own().map((e) => e.hash);
    ok(money().length === 500 && money().map((e) => e.hash).join() === before50 && ownNow.length === 40,
      'fifty more invoices push no payment out, and hold to forty rows', money().length + ' payments, ' + ownNow.length + ' invoice rows');
    await P5.W.sweepQuotes();
    await P5.W.sweepQuotes();
    const ownAfter = own().map((e) => e.hash);
    ok(ownAfter.length === ownNow.length && ownAfter.every((h) => ownNow.indexOf(h) >= 0),
      'and a row let go never comes back as a fresh NOT PAID YET', ownNow.length + ' → ' + ownAfter.length);

    // M3: a claim writes history once, and its row carries 16 Ys at most
    const big = await P5.W.invoice(131071, '');
    A.mint.payQuote(big.hash);
    let writes = 0;
    const proto = P5.window.Storage.prototype;
    const orig = proto.setItem;
    proto.setItem = function (k, v) { if (k === 'foxy.cashu.log') writes += 1; return orig.call(this, k, v); };
    let got;
    try { got = await P5.W.claim(big.hash); await settle(50); } finally { proto.setItem = orig; }
    const bigRow = rowOf(P5, big.hash);
    ok(got === 131071 && writes === 1, 'a claim writes history once, not three times', 'writes: ' + writes);
    ok(!!bigRow && Array.isArray(bigRow.ys) && bigRow.ys.length === 16 && !rowOf(P5, invRow(big.hash)),
      'its row carries 16 Ys (of 17 pieces), and the waiting row is gone in that same write', JSON.stringify(bigRow && bigRow.ys && bigRow.ys.length));
  }

  /* ---- 17. HISTORY reads every payment kept, beside the invoice rows (review round 2, N1: 459 of 499 shown) ---- */
  {
    const W6 = 'jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge';
    const realRows = Array.from({ length: 499 }, (_, i) => ({ hash: 'real-' + i, dir: 'in', sats: 0, feeSats: 0, settled: true,
      state: 'success', at: 1700000000 - i, mint: MINT, memo: '' }));
    const P6 = page({ mint: A.mint, words: W6, storage: { 'foxy.cashu.log': JSON.stringify(realRows) } });
    await P6.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    for (let i = 0; i < 50; i++) await P6.W.invoice(300 + i, '');
    const all = await P6.W.transactions(500);
    const reals = all.filter((e) => /^real-/.test(e.hash)).length;
    const ownN = all.filter((e) => e.invoice && /^inv-/.test(e.hash)).length;
    ok(reals === 499 && ownN === 40, 'HISTORY\'s read holds all 499 payments beside the 40 invoice rows',
      reals + ' of 499 payments, ' + ownN + ' invoice rows, ' + all.length + ' read');
    ok(typeof P6.W.moneyRows === 'function' && P6.W.moneyRows(all) === 499,
      'and counts 499 payments, so the books read complete (fewer than 500)', String(P6.W.moneyRows && P6.W.moneyRows(all)));
    ok((await P6.W.transactions(50)).length === 50, 'a short read is still cut where it asks');
  }

  /* ---- 18. a row let go: its record is marked before the row goes, so no kill brings it back (review round 2, N2) ---- */
  {
    // every state a kill could leave in the middle of one invoice: a copy of the store after each write of history or quotes
    const killPoints = async (P, run) => {
      const proto = P.window.Storage.prototype;
      const orig = proto.setItem;
      const snaps = [];
      proto.setItem = function (k, v) {
        const r = orig.call(this, k, v);
        if (k === 'foxy.cashu.log' || k === 'foxy.cashu.quotes' || k === 'foxy.cashu.quotes.old') {
          const st = {};
          for (const key of ['foxy.cashu.log', 'foxy.cashu.quotes', 'foxy.cashu.quotes.old']) st[key] = this.getItem(key);
          snaps.push(st);
        }
        return r;
      };
      try { await run(); await settle(20); } finally { proto.setItem = orig; }
      return snaps;
    };
    // the row gone and its record not marked: `invoiceRowsOwed` would write it again at the top as a fresh NOT PAID YET
    const unmarkedGone = (snaps, id) => snaps.filter((st) => {
      const rows = JSON.parse(st['foxy.cashu.log'] || '[]');
      const recs = JSON.parse(st['foxy.cashu.quotes'] || '[]').concat(JSON.parse(st['foxy.cashu.quotes.old'] || '[]'));
      const rec = recs.filter((r) => r && r.quote === id)[0];
      return rec && rec.inv === 1 && !rows.some((e) => e && e.hash === invRow(id));
    }).length;

    const W7 = 'jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge';
    const P7 = page({ mint: A.mint, words: W7 });
    await P7.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    // a code taken over by the next one on the same screen (`invoiceRowWrite` with `replaces`)
    const first = await P7.W.invoice(400, '');
    const s1 = await killPoints(P7, () => P7.W.invoice(401, '', { replaces: first.hash }));
    ok(s1.length > 0 && unmarkedGone(s1, first.hash) === 0,
      'a code taken over: at no point of the write is its row gone and its record unmarked', unmarkedGone(s1, first.hash) + ' of ' + s1.length + ' points');
    // the oldest of forty rows let go by the forty-first (`invoiceRowsHold`)
    const ids = [];
    for (let i = 0; i < 39; i++) ids.push((await P7.W.invoice(500 + i, '')).hash);
    const oldest = log(P7).filter((e) => e.invoice && /^inv-/.test(e.hash)).slice(-1)[0];
    const oldestId = read(P7, 'foxy.cashu.quotes', []).concat(read(P7, 'foxy.cashu.quotes.old', []))
      .filter((r) => r && invRow(r.quote) === (oldest && oldest.hash))[0];
    const s2 = await killPoints(P7, () => P7.W.invoice(600, ''));
    ok(!!oldestId && !rowOf(P7, oldest.hash) && unmarkedGone(s2, oldestId.quote) === 0,
      'the oldest row past forty: at no point of the write is it gone and its record unmarked',
      (oldestId ? unmarkedGone(s2, oldestId.quote) : 'no record') + ' of ' + s2.length + ' points');
  }

  /* ---- 19. an ecash receive's row carries its pieces' Ys too, as Lightning's and on-chain's do (T7, leftovers item 2) ---- */
  {
    const sent = await A.W.sendToken(255, { unit: 'sat' });
    const F = page({ mint: A.mint, words: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' });
    await F.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    const want = F.W.findLostRules.pasteRead(sent.token).ys;
    const got = await F.W.receiveToken(sent.token);
    const row = rowOf(F, got && got.hash);
    ok(want.length === 8 && !!row && row.dir === 'in' && Array.isArray(row.ys) && row.ys.length === want.length
      && row.ys.every((y, i) => y === want[i]),
      'an ecash receive\'s row names the pieces taken by their Ys (at most 8), the ones the sender\'s token has',
      JSON.stringify({ want: want.length, row: row && { hash: row.hash, ys: row.ys } }));

    /* (leftovers fix L4 and L5) more than 8 pieces: the row keeps the first 8 (HISTORY is saved whole at each money write), and the
     * swap's journal step has every one; on each ecash receive path: the plain sat swap, dollars, a payment kept offline, and a
     * request paid */
    const tenYs = (c, token) => c.W.findLostRules.pasteRead(token).ys;
    const rowKeeps8 = (c, row, all, name) => {
      ok(all.length === 10 && !!row && Array.isArray(row.ys) && row.ys.length === 8 && row.ys.every((y, i) => y === all[i]),
        name + ': its row keeps the first 8 Ys of 10 pieces', JSON.stringify({ all: all.length, row: row && { hash: row.hash, n: row.ys && row.ys.length } }));
    };
    const inJournal = (c, all) => { const j = JSON.stringify(c.W.journalRead()); return all.every((y) => j.includes(y)); };
    // the plain sat swap
    const big = await A.W.sendToken(1023, { unit: 'sat' });
    const allS = tenYs(F, big.token);
    const gotS = await F.W.receiveToken(big.token);
    rowKeeps8(F, rowOf(F, gotS && gotS.hash), allS, 'L4 an ecash receive in sats');
    ok(inJournal(F, allS), 'L4 and the swap\'s journal step names all 10');
    // dollars, the request paid and the payment kept offline, at a mint with dollars and locks
    const U = page({ mintOpts: { units: ['sat', 'usd'], p2pk: true } });
    await U.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    const fundU = async (c, amt, unit) => { const inv = await c.W.invoice(amt, '', { unit }); U.mint.payQuote(inv.hash); return c.W.claim(inv.hash); };
    await fundU(U, 3000, 'usd');
    await fundU(U, 5000, 'sat');
    const V = page({ mint: U.mint, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
    await V.W.connect(MINT, null, null, { remember: true });
    await V.W.primeLocks();
    await settle(50);
    const usd = await U.W.sendToken(1023, { unit: 'usd' });
    const allU = tenYs(V, usd.token);
    const gotU = await V.W.receiveToken(usd.token);
    const rowU = rowOf(V, gotU && gotU.hash);
    rowKeeps8(V, rowU, allU, 'L5 a dollar receive');
    ok(!!rowU && rowU.unit === 'usd', 'L5 (the dollar row is in dollars)', JSON.stringify(rowU && rowU.unit));
    // a request paid, with a route
    const ask = V.W.decodeRequest(V.W.paymentRequest(1023, { purpose: 'receive' })) || {};
    const payR = await U.W.sendToken(1023, { unit: 'sat', lockTo: ask.lockTo });
    const allR = tenYs(V, payR.token);
    V.W._requestPaid(JSON.stringify({ id: ask.id, mint: MINT, unit: 'sat', proofs: V.W.tokenInfo(payR.token).proofs }), 'inbox-1');
    await settle(400);
    rowKeeps8(V, rowOf(V, 'req-' + ask.id), allR, 'L5 a payment request paid');
    // a payment locked to this phone, kept with no route
    const ask2 = V.W.decodeRequest(V.W.paymentRequest(1023, { purpose: 'receive' })) || {};
    const payK = await U.W.sendToken(1023, { unit: 'sat', lockTo: ask2.lockTo });
    const allK = tenYs(V, payK.token);
    V.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
    const gotK = await V.W.receiveToken(payK.token).catch((e) => ({ e: e.message }));
    rowKeeps8(V, rowOf(V, gotK && gotK.hash), allK, 'L5 a locked payment kept offline');
    ok(!!gotK && gotK.kept === true, 'L5 (it was kept offline, not swapped)', JSON.stringify(gotK));
    V.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
  }

  /* ---- 20. FIND LOST MONEY: a paid invoice's ID pasted, claimed with the words; SEARCH FURTHER past the first walk (leftovers item 1:
   * 08r-find-lost.js `flPasteRead`'s quoteId, `flPasteCase`, `flPasteCheck` and `flFromWords`) ---- */
  {
    const W6 = 'cat swing flag economy stadium alone churn speed unique patch report train';
    const p6 = p2pkParent(seedOf(W6), 30);
    const S = page({ mint: A.mint, words: W6 });
    await S.W.connect(MINT, null, null, { remember: true });
    await settle(50);
    const mk = (i, amt) => {
      const made = JSON.parse(A.mint.handle({ method: 'POST', url: MINT + '/v1/mint/quote/bolt11',
        body: JSON.stringify({ amount: amt, unit: 'sat', pubkey: p2pkAt(p6, i).pub }) }).split('\n').slice(1).join('\n'));
      A.mint.payQuote(made.quote);
      return made.quote;
    };
    // (the walk in spans of 1,000 here, not 50,000: the suite's own time; what SEARCH FURTHER asks for is passed on as it is)
    const real = S.W.claimQuoteFromWords;
    const calls = [];
    S.W.claimQuoteFromWords = (m, id, o) => { calls.push(Object.assign({ m, id }, o)); return real.call(S.W, m, id, Object.assign({ span: 1000 }, o)); };
    const qFar = mk(3100, 61);
    S.phone.quotes.set(W6, 5100);
    ok(S.W.findLostRules.pasteRead(qFar).kind === 'quoteId', 'a pasted invoice ID is read as one', JSON.stringify(S.W.findLostRules.pasteRead(qFar)));
    const before = S.asked.length;
    const q1 = await S.W.findLostPaste(qFar);
    ok(q1.code === 'ln-in-quote-id' && q1.fix && q1.fix.op === 'fromWords' && q1.mint === MINT && S.asked.length === before && !JSON.stringify(q1).includes(qFar),
      'pasted, FIND LOST MONEY offers to ask the mint the phone is on, and asks nothing until the person says so; the ID is not on the answer',
      JSON.stringify(q1) + ' asked ' + (S.asked.length - before));
    const f1 = await S.W.findLostFromWords(qFar, 0);
    ok(f1.code === 'ln-in-search-further' && f1.fix && f1.fix.op === 'further' && f1.fix.ref === '1' && calls.length === 1 && !calls[0].further,
      'ASK THE MINT: not among the first keys walked, and more are left: SEARCH FURTHER, with the next span', JSON.stringify(f1));
    const f2 = await S.W.findLostFromWords(qFar, Number(f1.fix.ref));
    ok(f2.code === 'ln-in-search-further' && f2.fix.ref === '2' && calls[1].further === 1, 'SEARCH FURTHER walks the next span, and offers the one after', JSON.stringify(f2));
    const bal0 = await S.W.balanceSats();
    const f3 = await S.W.findLostFromWords(qFar, Number(f2.fix.ref));
    ok(f3.code === 'in-done' && f3.amount === 61 && calls[2].further === 2, 'and the one after finds it, and collects it', JSON.stringify(f3));
    ok(await S.W.balanceSats() === bal0 + 61 && !!rowOf(S, qFar), 'it is in the balance once, with its row in history', String(await S.W.balanceSats()));
    const f4 = await S.W.findLostFromWords(qFar, 0);
    ok(f4.code === 'ln-in-given-out', 'asked again: already collected', JSON.stringify(f4));
    // another seed's invoice, with nothing left to walk: not this Foxy's
    const other = JSON.parse(A.mint.handle({ method: 'POST', url: MINT + '/v1/mint/quote/bolt11',
      body: JSON.stringify({ amount: 9, unit: 'sat', pubkey: p2pkAt(p2pkParent(seedOf(PHONE_WORDS), 30), 3).pub }) }).split('\n').slice(1).join('\n'));
    A.mint.payQuote(other.quote);
    S.W.claimQuoteFromWords = (m, id, o) => Promise.resolve({ state: 'not-ours', sats: 0 });
    ok((await S.W.findLostFromWords(other.quote, 5)).code === 'ln-in-not-ours', 'no key left to walk: NOT FROM THIS FOXY, no SEARCH FURTHER');
    S.W.claimQuoteFromWords = real;
    const unpaid = JSON.parse(A.mint.handle({ method: 'POST', url: MINT + '/v1/mint/quote/bolt11',
      body: JSON.stringify({ amount: 9, unit: 'sat', pubkey: p2pkAt(p6, 1).pub }) }).split('\n').slice(1).join('\n'));
    ok((await S.W.findLostFromWords(unpaid.quote, 0)).code === 'ln-in-unpaid', 'an ID not paid yet: NOT PAID YET');
    const none = await S.W.findLostFromWords('0123456789abcdef0123456789abcdef', 0);
    ok(none.code === 'quote-not-here', 'an ID the mint has no invoice for: NOT AT THIS MINT', JSON.stringify(none));

    /* (leftovers fix M1) a claim that fails after the mint said PAID and the key was found: the record is written, so it is said
     * as paid and not collected, never NOT AT THIS MINT; asked again, it is collected */
    const realClaim = S.W.claim;
    const qNear = mk(5105, 33);
    S.W.claimQuoteFromWords = (m, id, o) => real.call(S.W, m, id, Object.assign({ span: 1000 }, o));
    S.W.claim = () => Promise.reject(Object.assign(new Error('unknown keyset'), { status: 400 }));
    const m1 = await S.W.findLostFromWords(qNear, 0);
    ok(m1.code === 'ln-in-paid' && m1.fix && m1.fix.op === 'collect' && m1.amount === 33 && !!quoteRec(S, qNear),
      'M1: a claim refused after the key was found and its record written is PAID, NOT COLLECTED (COLLECT IT), never NOT AT THIS MINT', JSON.stringify(m1));
    S.W.claim = realClaim;
    const bal1 = await S.W.balanceSats();
    const m1b = await S.W.findLostFromWords(qNear, 0);
    ok(m1b.code === 'in-done' && await S.W.balanceSats() === bal1 + 33, 'M1: asked again, the record here is collected, once', JSON.stringify(m1b));
    // a record still on this phone of an invoice not paid yet: its state asked first, and nothing claimed
    const inv9 = await S.W.invoice(9, '');
    const claimed = [];
    S.W.claim = (id) => { claimed.push(id); return Promise.reject(Object.assign(new Error('quote not paid'), { status: 400 })); };
    const m1c = await S.W.findLostFromWords(inv9.hash, 0);
    ok(m1c.code === 'ln-in-unpaid' && claimed.length === 0, 'M1: a record here not paid yet is NOT PAID YET, asked before any claim', JSON.stringify(m1c) + ' claims ' + claimed.length);
    S.W.claim = realClaim;
    S.W.claimQuoteFromWords = real;

    /* (leftovers fix L1) INVOICE ID only for text nothing else names, never a key: a secret key or another kind's code is never
     * offered to be sent to the mint */
    const R6 = S.W.findLostRules;
    const notIds = ['nsec1' + 'q'.repeat(40) + '7xkq', 'npub1' + 'q'.repeat(40) + '7xkq', 'xprv9s21ZrQH143K' + 'a1B2c3D4e5'.repeat(9) + 'xyzab',
      'tprv8ZgxMBicQKsP' + 'f6G7h8J9k1'.repeat(9) + 'mnpqr',
      'lnurl1dp68gurn8ghj7um9wfmxjcm99e3k7mf0v9cxj0m385ekvcenxc6r2c35xvukxefcv5mkvv34x5ekzd3ev56nyd3hxqurzepexejxxepnxscrvwfnv9nxzcn9xq6xyefhvgcxxcmyxymnserxfq5fns',
      'lno1' + 'q'.repeat(40) + '7xk'];
    ok(notIds.every((t) => R6.pasteRead(t).kind !== 'quoteId'), 'L1: a Nostr key, an extended private key, an LNURL or an offer is never read as an invoice ID',
      JSON.stringify(notIds.map((t) => R6.pasteRead(t).kind)));
    const hexKey = 'a'.repeat(63) + '1';
    ok(R6.pasteRead(hexKey).kind === 'hex' && (await S.W.findLostPaste(hexKey)).code === 'not-found' && (await S.W.findLostFromWords(hexKey, 0)).code === 'not-found',
      'L1: 64 hex digits (a hash, a preimage or a private key) at a mint whose quote ids are not hex are not offered, nor sent, as an invoice ID',
      JSON.stringify(await S.W.findLostPaste(hexKey)));
    const ids = ['0123456789abcdef0123456789abcdef', 'Yk3_xD9-fQ2mBn7wLp4sRt8v', '7e1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'];
    ok(ids.every((t) => R6.pasteRead(t).kind === 'quoteId'), 'L1: a mint\'s quote ids, hex, base64url or a UUID, are still read as one',
      JSON.stringify(ids.map((t) => R6.pasteRead(t).kind)));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
