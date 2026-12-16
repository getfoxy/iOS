'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* find-lost.js: FIND LOST MONEY and PROVE THIS PAYMENT (build/wallet/08r-find-lost.js, build/app/26zb-find-lost.js).
 *
 *     node tests/find-lost.js
 *
 * Fixed rules on fixed records, as Build 33's brief asks (Local/reports/build33/BRIEF-findlost.md):
 *   A  what a pasted text is: ecash, an invoice, 64 hex digits, a shared proof, an address, and hostile text of every kind
 *   B  a history row's rule, each answer and its button, on fixed facts
 *   C  a pasted text's rule, for the one who was to receive, each answer
 *   D  money sent and not in history (the worst case): every place it can be, and nothing, said exactly
 *   E  "my balance seems too low": each cause named, spent elsewhere counted once, a fall no record explains is a report
 *   F  the journal's door (08q-find-lost-journal.js): no journal is said as such; fixtures in JOURNAL-API.md's shapes feed
 *      the worst case and the balance path end to end
 *   G  what leaves the phone: each question goes to the payment's own mint and no other; a pasted text is never sent
 *   H  PROVE THIS PAYMENT shares public values only: nothing that can spend, whatever the record held
 *   I  every code the rules give has its own words, and none says "we don't know"
 *   J  the screens' own rules: the answer card and its buttons, the beta report of each case, the payer's side, and a
 *      prefilled REPORT A PROBLEM that never carries pasted ecash, and each flow through its wallet call to its card or door
 *
 * Runs: flPasteRead flPasteCase flRowCase flSentCase flBalanceCase flProofPublic flShareProof flJournal flAsk flYsStates
 * flMintQuoteState flMeltQuoteState flOnchainState flQuoteRecords flQuoteById flQuoteByPayHash flOnchainRecords flAuditYs flOpenFor
 * flRowCheck flPasteCheck flScan flSentCheck flBalanceCheck flProveCheck flSha flFix flAllSpent flNoneSpent, and in the app flAnswer
 * flWords flFixLabel flDiag flDiagPath flDiagAnswer flSentSide flPastedSafe flReport flEnd flPasteGo flFromRow flRowByHash flDo flSent
 * flNothing flBalance flBalanceSay flBalanceLine flProve flProveSay flProveWords flProofWithCheck flPickFromHistory flChecking
 * flCloseCard flTxOf flScanStart flFound flRescan flAskPaste flAskWords flChecksLine flQ1 openReportProblem, and since the review
 * flStepsFor flMintKnown flArchivedPick flHeldAt flRowLeft flStepOp FL_SCAN_INVOICES, the door's forRef running killed since
 * archived rows, and the app's flStep flAnswerChip flCappedInvoices flNothingLines; since the second review the door's
 * _rowStates (a killed step whose payment settled since) and rows' newest fee, and the app's flReportAnswers. */
process.env.TZ = 'UTC';
const crypto = require('crypto');
const { loadReal, noBooks } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const eq = (got, want, name) => ok(JSON.stringify(got) === JSON.stringify(want), name, 'got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want));
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 120000).unref();

const rnd = () => crypto.randomBytes(32).toString('hex');
const sha = (hex) => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const MB = 'https://mint.minibits.cash/Bitcoin';
const FORGE = 'https://forge.flashapp.me';

/* A BOLT11 invoice carrying `hash` as its payment hash, its checksum right (as tests/history-find.js makes them). */
const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i];
  }
  return chk;
}
function invoiceWith(hash, hrp) {
  const h = hrp || 'lnbc10u';
  const words = [];
  for (let i = 0; i < 7; i++) words.push((i * 5 + 3) % 32);
  words.push(1, 1, 20);
  let acc = 0, bits = 0;
  for (const byte of Buffer.from(hash, 'hex')) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; words.push((acc >> bits) & 31); }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  for (let i = 0; i < 104; i++) words.push((i * 7) % 32);
  const exp = [...h].map((c) => c.charCodeAt(0) >> 5).concat([0], [...h].map((c) => c.charCodeAt(0) & 31));
  const mod = polymod(exp.concat(words, [0, 0, 0, 0, 0, 0])) ^ 1;
  const chk = [];
  for (let i = 0; i < 6; i++) chk.push((mod >> (5 * (5 - i))) & 31);
  return h + '1' + words.concat(chk).map((x) => BECH[x]).join('');
}

function tokenOf(w, mint, amounts, secrets) {
  const proofs = amounts.map((a, i) => ({ id: '00ad268c4d1f5826', amount: a, secret: secrets ? secrets[i] : rnd(),
    C: '02' + crypto.randomBytes(32).toString('hex') }));
  return { text: w.CashuTS.getEncodedToken({ mint, proofs, unit: 'sat' }), proofs };
}
// a piece's Y as the mint knows it (NUT-00), from the wallet's own cashu-ts
const yOf = (w, secret) => String(w.CashuTS.hashToCurve(new TextEncoder().encode(secret)).toHex(true));

/* A page whose wallet also hands the tests b33/journal's own writers (`logTx`, `amendTx`, `archiveAdd`), so the journal's
 * entries are the ones it really writes, not fixtures shaped by hand. The wallet's text is the shipped one, with one line
 * added on a test page only. */
function patchedPage() {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const src = fs.readFileSync(process.env.FOXY_WALLET_JS || path.join(__dirname, '..', 'Web', 'foxy-wallet.js'), 'utf8');
  // (the merge: b33/journal c971c192 gave journalTx a third parameter, feeBefore)
  const at = src.indexOf('  function journalTx(row, settling');
  if (at < 0) throw new Error('journalTx not found in Web/foxy-wallet.js');
  const hook = '  if (window.__foxyTestHooks) window.__flJ = { logTx: function (e, a) { return logTx(e, a); }, amendTx: function (h, f) { return amendTx(h, f); },'
    + ' archiveAdd: function (r, w) { return archiveAdd(r, w, {}); } };\n';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'find-lost-'));
  const file = path.join(dir, 'foxy-wallet.js');
  fs.writeFileSync(file, src.slice(0, at) + hook + src.slice(at));
  const was = process.env.FOXY_WALLET_JS;
  process.env.FOXY_WALLET_JS = file;
  try {
    const ctx = loadReal();
    // (rows and piles are written behind the wallet's back here, to make the journal's entries: not a page to judge the books of)
    noBooks(ctx, 'find-lost writes rows and piles itself to make real journal entries');
    return ctx;
  } finally {
    if (was === undefined) delete process.env.FOXY_WALLET_JS; else process.env.FOXY_WALLET_JS = was;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  const ctx = loadReal();
  const { W, window: w } = ctx;
  const R = W.findLostRules;

  /* ---------------- A: reading a pasted text ---------------- */
  {
    const tk = tokenOf(w, MB, [8, 2]);
    const r = R.pasteRead(tk.text);
    eq([r.kind, r.mint, r.amount, r.n, r.locked], ['token', MB, 10, 2, false], 'A1 a token is read: its mint, amount and pieces');
    eq(r.ys, tk.proofs.map((p) => yOf(w, p.secret)), 'A1 its pieces are named by their public values (Y), never their secrets');
    ok(!JSON.stringify(r).includes(tk.proofs[0].secret) && !JSON.stringify(r).includes(tk.proofs[0].C) && !JSON.stringify(r).includes(tk.text),
      'A1 the reading holds no secret, no signature and not the token itself');
    const locked = tokenOf(w, MB, [4], ['["P2PK",{"nonce":"' + rnd() + '","data":"02' + rnd() + '"}]']);
    eq(R.pasteRead(locked.text).locked, true, 'A2 ecash locked to a key is said to be locked');
    eq(R.pasteRead('  cashu:' + tk.text + '\n').kind, 'token', 'A3 a cashu: prefix and spaces around it are taken off');
    const ph = rnd();
    const inv = invoiceWith(ph);
    eq([R.pasteRead(inv).kind, R.pasteRead(inv).payHash], ['invoice', ph], 'A4 an invoice is read by its payment hash');
    eq(R.pasteRead('lightning:' + inv.toUpperCase()).payHash, ph, 'A4 in capitals and with lightning: in front, the same');
    const pre = rnd();
    eq(R.pasteRead(pre), { kind: 'hex', hex: pre, hashed: sha(pre) }, 'A5 64 hex digits: a payment hash, a preimage (hashed too) or a transaction id');
    eq(R.pasteRead(pre.toUpperCase() + ':1').hex, pre, 'A5 a transaction id with its output number');
    const proof = R.pasteRead(JSON.stringify({ mint: MB, preimage: pre, paymentHash: ph, token: tk.text, secret: tk.proofs[0].secret,
      C: tk.proofs[0].C, ys: ['02' + 'ab'.repeat(32), 'not a y'], quote: 'q-secret', __proto__: { evil: 1 } }));
    eq(proof.kind, 'proof', 'A6 a shared PROOF OF PAYMENT is read as one');
    eq(Object.keys(proof.proof).sort(), ['mint', 'paymentHash', 'preimage', 'ys'], 'A6 only its public parts are kept: no token, secret, signature or quote');
    eq(R.pasteRead('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq').kind, 'address', 'A7 a Bitcoin address');
    eq(R.pasteRead('bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=0.1').address, 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'A7 from a bitcoin: link, the address alone');
    // hostile text
    eq(R.pasteRead('x'.repeat(20001)).kind, 'toolong', 'A8 a text past 20,000 characters is not read at all');
    eq(R.pasteRead(null).kind, 'empty', 'A8 nothing');
    eq(R.pasteRead('   ​\u0000\n').kind, 'empty', 'A8 only spaces, zero-width marks and control characters');
    eq(R.pasteRead('<script>alert(1)</script>').kind, 'unknown', 'A8 markup is nothing it knows');
    eq(R.pasteRead('{"__proto__":{"polluted":true},"constructor":{"prototype":{"x":1}}}').kind, 'unknown', 'A8 a JSON object with nothing of a proof');
    ok(({}).polluted === undefined && ({}).x === undefined, 'A8 and nothing was added to every object');
    eq(R.pasteRead('{"preimage":' + '['.repeat(5000) + ']'.repeat(5000) + '}').kind, 'unknown', 'A8 deeply nested JSON');
    eq(R.pasteRead('cashuB' + 'A'.repeat(300)).kind, 'unknown', 'A8 something shaped like ecash that does not decode');
    eq(R.pasteRead('lnbc1' + 'q'.repeat(60)).kind, 'unknown', 'A8 something shaped like an invoice with no payment hash');
    eq(R.pasteRead('g'.repeat(64)).kind, 'unknown', 'A8 64 characters that are not hex');
    eq(R.pasteRead(pre + '‮').kind, 'hex', 'A8 a right-to-left mark is not part of what is read');
    eq(R.pasteRead(12345).kind, 'unknown', 'A8 a number');
  }

  /* ---------------- B: a history row's rule ---------------- */
  {
    const row = (o) => Object.assign({ hash: 'h1', mint: MB, dir: 'in', sats: 25000, net: 'ln' }, o);
    const code = (tx, f) => { const v = R.rowCase(tx, f || {}); return [v.code, v.fix ? v.fix.op : null, !!v.report]; };
    eq(code(row({ pending: true }), { open: [{ k: 'killed', of: 4, op: 'mint', m: MB }] }), ['open-step', 'recover', false], 'B1 a step Foxy was stopped in (the journal\u2019s killed): ASK THE MINT');
    const run = R.rowCase(row({ pending: true }), { running: [{ k: 'step', i: 5, op: 'mint', m: MB }] });
    eq([run.code, run.fix, run.op, run.report], ['step-running', null, 'mint', false], 'B1 a step under way right now: STILL GOING, what it waits for, and no button');
    eq(code(row({ pending: true }), { unmatched: true }), ['ln-in-unmatched', null, true], 'B1 an issued invoice this phone could not account for: kept, and REPORT A PROBLEM');
    eq(code(row({ dir: 'out', spentElsewhere: true })), ['spent-elsewhere', null, false], 'B2 spent elsewhere');
    eq(code(row({ dir: 'out', didNotGo: true, failed: true })), ['out-back', null, false], 'B3 did not go: the money stayed');
    eq(code(row({ pending: true }), { stuck: { quote: 'q1' } }), ['ln-in-paid', 'collect', false], 'B4 paid, not collected: COLLECT IT');
    eq(R.rowCase(row({ pending: true }), { stuck: { quote: 'q1' } }).fix.ref, 'q1', 'B4 its button collects that invoice');
    eq(code(row({ pending: true }), { quote: { quote: 'q1' }, quoteState: 'PAID' }), ['ln-in-paid', 'collect', false], 'B5 the mint says PAID: COLLECT IT');
    eq(code(row({ pending: true }), { quote: { quote: 'q1' }, quoteState: 'ISSUED' }), ['ln-in-issued', 'recover', false], 'B5 ISSUED and still pending here: the answer was lost, ASK THE MINT (the recovery door), never a fresh claim');
    eq(code(row({ pending: true }), { quote: { quote: 'q1', expiry: 2e9 }, quoteState: 'UNPAID' }), ['ln-in-unpaid', null, false], 'B6 not paid yet');
    eq(code(row({ pending: true }), { quote: { quote: 'q1', expiry: 1000 }, quoteState: 'UNPAID' }), ['ln-in-expired', null, false], 'B6 never paid, expired');
    eq(code(row({ pending: true }), { quote: { quote: 'q1' }, quoteSilent: true }), ['mint-silent', 'again', false], 'B7 the mint did not answer: TRY AGAIN');
    eq(code(row({ pending: true }), { offline: true }), ['offline', 'again', false], 'B7 no connection: said so');
    eq(code(row({})), ['in-done', null, false], 'B8 a settled receive: in the balance');
    eq(code(row({ pending: true }), {}), ['no-record', null, true], 'B9 pending with no record left to ask about: a report, not "we don’t know"');
    eq(code(row({ dir: 'out', pending: true }), { melt: { quote: 'm1' }, meltState: 'PENDING' }), ['out-pending', 'settle', false], 'B10 a payment still with the mint');
    eq(code(row({ dir: 'out', pending: true }), { melt: { quote: 'm1' }, meltState: 'PAID' }), ['out-paid', 'settle', false], 'B10 paid, to be settled here');
    eq(code(row({ dir: 'out', pending: true }), { melt: { quote: 'm1' }, meltState: 'UNPAID' }), ['out-back', 'settle', false], 'B10 the mint gave up: it comes back');
    eq(code(row({ dir: 'out', pending: true }), { ys: { n: 2, spent: 0, unspent: 2, pending: 0 } }), ['held', 'recover', false], 'B11 pending, its pieces unspent: held, CHECK AGAIN');
    eq(code(row({ dir: 'out', pending: true }), { ys: { n: 2, spent: 2, unspent: 0, pending: 0 } }), ['out-paid', null, false], 'B11 pending, its pieces spent: paid');
    eq(code(row({ dir: 'out', preimage: rnd() })), ['out-paid', 'prove', false], 'B12 a settled payment: PROVE THIS PAYMENT');
    const ec = (o) => row(Object.assign({ net: 'cashu', dir: 'out' }, o));
    eq(code(ec({ token: 'cashuBxx' }), { token: 'waiting' }), ['ecash-out-waiting', 'takeBack', false], 'B13 ecash not picked up: TAKE IT BACK');
    eq(code(ec({ token: 'cashuBxx' }), { token: 'taken' }), ['ecash-out-taken', 'prove', false], 'B13 picked up');
    eq(code(ec({ token: 'cashuBxx' }), { tokenSilent: true }), ['mint-silent', 'again', false], 'B13 the mint not answering');
    eq(code(ec({}), { ys: { n: 3, spent: 3, unspent: 0, pending: 0 } }), ['ecash-out-taken', 'prove', false], 'B14 its pieces spent: picked up');
    eq(code(ec({}), { ys: { n: 3, spent: 1, unspent: 2, pending: 0 } }), ['no-record', null, true], 'B14 its pieces unspent with no token left here: a report');
    eq(code(row({ net: 'cashu', atRisk: true })), ['held', 'recover', false], 'B15 ecash taken offline, not swapped yet: CHECK AGAIN');
    const ch = (o) => row(Object.assign({ hash: 'onchain-q9', net: 'chain' }, o));
    eq(code(ch({ pending: true }), { onchain: { quote: 'q9', paid: 5000, issued: 0 } }), ['chain-in-claim', 'collectChain', false], 'B16 confirmed, not collected');
    eq(code(ch({ pending: true }), { onchain: { quote: 'q9', paid: 0, issued: 0 } }), ['chain-in-wait', 'again', false], 'B16 waiting for confirmations');
    eq(code(ch({})), ['in-done', null, false], 'B16 a deposit in the balance');
  }

  /* ---------------- C: a pasted text, for the one who was to receive ---------------- */
  {
    const tk = { kind: 'token', mint: MB, amount: 2100, unit: 'sat', n: 2, ys: [], locked: false };
    const code = (p, f) => { const v = R.pasteCase(p, f || {}); return [v.code, v.fix ? v.fix.op : null]; };
    eq(code(tk, { states: { n: 2, spent: 0, unspent: 2, pending: 0 } }), ['ecash-in-new', 'receive'], 'C1 nobody took it: RECEIVE IT');
    eq(code(Object.assign({}, tk, { locked: true }), { states: { n: 2, spent: 0, unspent: 2, pending: 0 } }), ['ecash-in-locked', 'receive'], 'C1 locked: RECEIVE IT if the key is ours');
    eq(code(tk, { states: { n: 2, spent: 2, unspent: 0, pending: 0 }, hits: [{ hash: 'r1', dir: 'in' }] }), ['ecash-in-ours', null], 'C2 a receive row names it: this phone took it');
    eq(code(tk, { states: { n: 2, spent: 2, unspent: 0, pending: 0 }, hits: [{ hash: 's1', dir: 'out' }] }), ['ecash-out-taken', 'prove'], 'C2 only a payment out names it: the other side took it (never "back in your balance")');
    eq(code(tk, { states: { n: 2, spent: 2, unspent: 0, pending: 0 }, hits: [{ hash: 's1', dir: 'out' }, { hash: 'r2', dir: 'in' }] }), ['ecash-out-back', null], 'C2 a payment out and a receive of it: it came back to this phone');
    eq(code(tk, { states: { n: 2, spent: 2, unspent: 0, pending: 0 }, hits: [{ hash: 's1', dir: 'out' }], taken: { at: 1 } }), ['ecash-out-back', null], 'C2 a payment out this phone swapped back in: back');
    eq(code(tk, { states: { n: 2, spent: 2, unspent: 0, pending: 0 }, taken: { at: 1 } }), ['ecash-in-ours', null], 'C2 taken before rows kept a fingerprint');
    eq(code(tk, { states: { n: 2, spent: 2, unspent: 0, pending: 0 } }), ['ecash-in-gone', null], 'C3 spent, not by this phone');
    eq(code(tk, { states: { n: 2, spent: 1, unspent: 0, pending: 1 } }), ['ecash-in-pending', 'again'], 'C4 being spent right now');
    eq(code(tk, { statesSilent: true }), ['mint-silent', 'again'], 'C5 its mint not answering');
    eq(code(tk, { offline: true }), ['offline', 'again'], 'C5 no connection');
    const inv = { kind: 'invoice', payHash: 'ab'.repeat(32), expired: false };
    const q = { quote: 'q1', mint: MB, amount: 25000, payHash: 'ab'.repeat(32), expiry: 2e9 };
    eq(code(inv, { quote: q, quoteState: 'PAID' }), ['ln-in-paid', 'collect'], 'C6 our invoice, paid: COLLECT IT');
    eq(code(inv, { quote: q, quoteState: 'ISSUED' }), ['ln-in-issued', 'recover'], 'C6 issued with no row here: ASK THE MINT brings it back (never a fresh claim)');
    eq(code(inv, { quote: q, unmatched: true }), ['ln-in-unmatched', null], 'C6 issued and not accounted for (receive-keys): kept, a report');
    eq(R.pasteCase(inv, { quote: q, unmatched: true }).report, true, 'C6 with REPORT A PROBLEM');
    eq(code(inv, { quote: q, quoteState: 'UNPAID' }), ['ln-in-unpaid', null], 'C7 our invoice, not paid');
    eq(code(Object.assign({}, inv, { expired: true }), { quote: q, quoteState: 'UNPAID' }), ['ln-in-expired', null], 'C7 not paid and expired');
    eq(code(inv, { hits: [{ hash: 'r1', dir: 'in' }] }), ['row', null], 'C8 a payment in history: its own row is checked');
    eq(code(inv, {}), ['ln-in-not-ours', null], 'C9 not made by this phone');
    const arch = R.pasteCase(inv, { archived: [{ t: 1700000000, dir: 'out', a: 4000, m: MB, s: 'ok', ph: 'ab'.repeat(32) }] });
    eq([arch.code, arch.dir, arch.amount, arch.at], ['archived', 'out', 4000, 1700000000000], 'C9 in Foxy\u2019s older records (the archive): this phone paid it, never "not sent from here"');
    eq(code(tk, { mintBad: true }), ['ecash-mint-bad', null], 'C14 a token naming a mint address Foxy does not contact: nothing asked');
    const nm = R.pasteCase(tk, { mintNew: true, unprotected: true });
    eq([nm.code, nm.fix && nm.fix.op, nm.unprotected, nm.mint], ['ecash-mint-new', 'askMint', true, MB], 'C14 a mint this phone does not use: asked first, and said when Tor is off');
    const big = R.pasteCase(Object.assign({}, tk, { n: 300 }), { states: { n: 256, spent: 0, unspent: 256, pending: 0 } });
    eq(big.capped, { asked: 256, of: 300 }, 'C15 a token of more than 256 pieces: says it checked the first 256');
    const hx = { kind: 'hex', hex: 'cd'.repeat(32), hashed: 'ab'.repeat(32) };
    const v = R.pasteCase(hx, { quote: q, quoteState: 'PAID' });
    eq([v.code, v.proof], ['ln-in-paid', true], 'C10 a preimage that hashes to our invoice: the receipt checks out, and the money is collected');
    eq(code(hx, {}), ['not-found', null], 'C11 64 hex digits nothing here matches');
    eq(code({ kind: 'address', address: 'bc1x' }, {}), ['chain-not-ours', null], 'C12 not one of this phone’s addresses');
    eq(code({ kind: 'address', address: 'bc1x' }, { onchain: { quote: 'q9', mint: MB, paid: 0, issued: 0 }, onchainState: { paid: 9000, issued: 0 } }), ['chain-in-claim', 'collectChain'], 'C12 ours, confirmed: COLLECT IT');
    eq(code({ kind: 'address', address: 'bc1x' }, { onchain: { quote: 'q9', mint: MB }, onchainState: { paid: 0, issued: 0 } }), ['chain-in-wait', 'again'], 'C12 ours, not confirmed yet');
    eq(code({ kind: 'unknown' }), ['unreadable', null], 'C13 nothing it knows');
    eq(code({ kind: 'toolong' }), ['unreadable', null], 'C13 too long');
  }

  /* ---------------- D: the worst case ---------------- */
  {
    const none = R.sentCase({ journal: true, since: 1000 });
    eq([none.code, none.items.length, none.report, none.since], ['nothing', 0, true, 1000], 'D1 nothing anywhere: said with the span checked, and REPORT A PROBLEM');
    const all = R.sentCase({
      open: [{ k: 'step', i: 1, m: MB }],
      melts: [{ mint: MB, amount: 500, unit: 'sat' }],
      held: [{ mint: MB, amount: 64, unit: 'sat' }, { mint: MB, amount: 0 }],
      unclaimed: [{ hash: 't1', mint: MB, amount: 21, unit: 'sat' }],
      drops: [{ t: 5, m: MB, u: 'sat', amt: 8, why: 'spent elsewhere' }, { t: 6, m: MB, u: 'sat', amt: 4, why: 'set aside' }],
      dng: [{ t: 7, h: 'dng-x', m: MB, u: 'sat', amt: 300 }],
      fall: { t: 9, m: MB, u: 'sat', by: 1234 },
      journal: true, since: 1,
    });
    eq(all.items.map((v) => v.code), ['open-step', 'out-pending', 'held', 'ecash-out-waiting', 'spent-elsewhere', 'set-aside', 'out-back', 'balance-fell'],
      'D2 every place money can be is named, held pieces of nothing left out');
    eq(all.items.map((v) => v.fix ? v.fix.op : null), ['recover', 'settle', 'recover', 'takeBack', null, null, null, null], 'D2 each with the button that fixes it');
    eq([all.items[7].amount, all.items[7].report], [1234, true], 'D3 a fall in a balance no record explains: a report, with how much and when');
  }

  /* ---------------- E: "my balance seems too low" ---------------- */
  {
    const r = R.balanceCase({ start: { t: 1, n: 30000, rate: 100000 }, now: 23000, unit: 'sat', rateNow: 90000, held: 500,
      rows: [{ dir: 'out', amt: 5000, fee: 12 }, { dir: 'out', amt: 1000, int: true }, { dir: 'in', amt: 200 },
        { dir: 'out', amt: 300, didNotGo: true, failed: true }, { dir: 'out', amt: 8, spentElsewhere: true }, { dir: 'in', amt: 999, pending: true }],
      drops: [{ amt: 8, why: 'spent elsewhere' }, { amt: 4, why: 'set aside' }] });
    const by = {};
    r.lines.forEach((l) => { if (l.code !== 'bal-unexplained') by[l.code] = l.amount; });
    eq(by, { 'bal-paid': 5000, 'bal-fees': 12, 'bal-moved': 1000, 'bal-spent-elsewhere': 8, 'bal-set-aside': 4, 'bal-held': 500, 'bal-received': 200,
      'bal-did-not-go': 300, 'bal-price': 230 }, 'E1 each change named: paid, fees, moved, spent elsewhere (once, though it is a row and a drop), set aside, held, received, did not go, price (the same sats worth $2.30 less)');
    // 30000 + 200 - 5000 - 12 - 1000 - 8 - 4 - 500 = 23676; now 23000: 676 no record explains
    eq([r.code, r.unexplained, r.report], ['unexplained', -676, true], 'E2 what no record explains is worked out to the sat');
    ok(r.lines.some((l) => l.code === 'bal-unexplained' && l.amount === 676), 'E2 named as such, and a report');
    const fine = R.balanceCase({ start: { t: 1, n: 10000 }, now: 4988, rows: [{ dir: 'out', amt: 5000, fee: 12 }] });
    eq([fine.code, fine.report, fine.unexplained], ['explained', false, 0], 'E3 every sat explained: no report');
    const nostart = R.balanceCase({ start: null, now: 100, rows: [], held: 50 });
    eq([nostart.code, nostart.report, nostart.lines.map((l) => l.code)], ['no-start', false, ['bal-held']], 'E4 no snapshot to start from: said, with what is known now');
    const silent = R.balanceCase({ start: { t: 1, n: 100 }, now: 100, silent: true });
    ok(silent.lines.some((l) => l.code === 'bal-mint-silent'), 'E5 a mint not answering is named');
    const hs = R.balanceCase({ start: { t: 1, n: 10000 }, now: 9900, held: 600, heldStart: 500 });
    eq([hs.code, hs.unexplained, hs.lines.map((l) => [l.code, l.amount])], ['explained', 0, [['bal-held', 100]]], 'E7 what was already held at the start is not taken off again: only the change in held');
    const usd = R.balanceCase({ start: { t: 1, n: 1000, rate: 1 }, now: 900, rateNow: 2, unit: 'usd', rows: [{ dir: 'out', amt: 100 }] });
    ok(!usd.lines.some((l) => l.code === 'bal-price') && usd.code === 'explained', 'E6 a dollar balance has no price move');
  }

  /* ---------------- F: the journal's door, on the real journal (b33/journal, merged) ---------------- */
  {
    const J = W.findLostJournal;
    // F1: a build with no journal
    const JF = ['journalRead', 'journalSnapshots', 'journalOpen', 'journalFor', 'journalStats', 'archiveFind'];
    const had = {};
    for (const k of JF) { had[k] = W[k]; W[k] = undefined; }
    eq([J.available(), J.read({}).length, J.running().length, J.killed(0).length, J.snapshots({}).length, J.stats(), J.since(), J.archived('x').length],
      [false, 0, 0, 0, 0, null, 0, 0], 'F1 no journal: said as none (available false), read as empty');
    const nojournal = W.findLostBalance({ mint: MB, unit: 'sat' });
    eq([nojournal.code, nojournal.journal], ['no-start', false], 'F1 the balance path says the journal could not be used');
    for (const k of JF) W[k] = had[k];
    W.journalRead = () => { throw new Error('a chunk would not parse'); };
    eq(J.read({}), [], 'F1 a journal whose read throws is read as empty, not as a crash');
    W.journalRead = had.journalRead;

    /* A page whose journal is written by b33/journal's own writers: history rows through `logTx` and `amendTx` (each change
     * a `tx` entry with `amend`), snapshots and steps through `journal` (`_journal`), the launch through `_journalRelaunch`,
     * the archive through `archiveAdd`. */
    const P = patchedPage();
    const W2 = P.W;
    const H = P.window.__flJ;
    const pile = (n) => { const out = []; for (let b = 1 << 20; b >= 1; b >>= 1) if (n & b) out.push({ id: '00ad268c4d1f5826', amount: b, secret: rnd(), C: '02' + rnd() }); return out; };
    const tick = (ms) => new Promise((r) => setTimeout(r, ms || 3));
    W2._rate = 100000; W2._rateAt = Date.now();
    const T0 = Date.now();
    W2._journal('snap', { m: MB, bal: { sat: 30000 }, why: 'launch', rate: 100000 });
    await tick();
    // a Lightning payment logged pending, then settled: the same row written twice
    H.logTx({ dir: 'out', sats: 5000, feeSats: 12, hash: 'mq1', mint: MB, settled: false, state: 'pending' });
    await tick();
    H.amendTx('mq1', { settled: true, state: 'success' });
    // a dollar payment in the same span: cents never count against a fall in sats
    H.logTx({ dir: 'out', unit: 'usd', amount: 2000, hash: 'mq-usd', mint: MB, settled: true, state: 'success' });
    await tick();
    W2._journal('snap', { m: MB, bal: { sat: 22988 }, why: 'after', rate: 100000 });
    P.window.localStorage.setItem('foxy.cashu.proofs.' + MB, JSON.stringify(pile(22988)));
    const txs = W2.journalRead({ kinds: ['tx'] }).filter((e) => e.h === 'mq1');
    eq(txs.map((e) => [e.st, !!e.amend]), [['pending', false], ['success', true]], 'F2 the real journal writes the row twice: pending, then settled with amend');
    W2._rate = 90000; W2._rateAt = Date.now();
    const bal = W2.findLostBalance({ mint: MB, unit: 'sat', from: T0 - 1 });
    const by = {};
    bal.lines.forEach((l) => { by[l.code] = l.amount; });
    // 30000 - 5000 - 12 = 24988; the pile holds 22988: 2000 no record explains
    eq([bal.code, bal.now, by['bal-paid'], by['bal-fees'], by['bal-unexplained']], ['unexplained', 22988, 5000, 12, 2000],
      'F3 M1: a payment logged pending and settled is counted once; the 2,000 sats gone are named, not "explained"');
    eq(bal.report, true, 'F3 and REPORT A PROBLEM is offered');
    eq(by['bal-price'], 230, 'F3 the price line from the snapshot’s own rate: the same sats worth $2.30 less');
    const sent = W2.findLostSent({ items: [], journal: true, since: T0 });
    const fell = sent.items.filter((v) => v.code === 'balance-fell');
    eq(fell.map((v) => [v.amount, v.unit, v.report]), [[2000, 'sat', true]], 'F4 M1 and L3: the worst case names the 2,000-sat fall, the dollar payment not counted against it');
    // a balance path with no price at the start says nothing of the price
    await tick(5);
    const tNoRate = Date.now();
    await tick(5);
    W2._journal('snap', { m: MB, bal: { sat: 22988 }, why: 'after' });
    const noRate = W2.findLostBalance({ mint: MB, unit: 'sat', from: tNoRate });
    ok(!noRate.lines.some((l) => l.code === 'bal-price'), 'F5 L1: a snapshot with no price: no price line, and no claim about it');
    // held: pieces held before the start are not taken off again (L4)
    const heldPieces = pile(64);
    P.window.localStorage.setItem('foxy.cashu.held', JSON.stringify({ s1: { mint: MB, unit: 'sat', proofs: heldPieces } }));
    const withHeld = W2.findLostBalance({ mint: MB, unit: 'sat', from: T0 - 1 });
    eq([withHeld.unexplained, withHeld.lines.some((l) => l.code === 'bal-held')], [-2000, false], 'F6 L4: pieces held since before the journal are outside the start’s balance too: not subtracted');
    P.window.localStorage.removeItem('foxy.cashu.held');

    /* M2: a step under way now is "still going"; one Foxy was stopped in (the next launch's `killed`) is "interrupted",
     * until the same request is sent again and answered */
    W2._privacy({ tor: 'up', progress: 100, everUp: true, network: 'none' });
    W2.findLostSentWaiting = () => Promise.resolve({ items: [], n: 0 });
    const stepId = W2._journal('step', { op: 'melt', m: MB, q: 'mq-run', amt: 700, g: 'g-run', ys: [], yn: 0 });
    let sc = await W2.findLostScan();
    eq(sc.items.map((v) => [v.code, v.op || null, v.fix ? v.fix.op : null]), [['step-running', 'melt', null]], 'F7 M2: a step under way right now: STILL GOING, a payment, no button');
    const rowRun = await W2.findLostRow({ hash: 'mq-run', mint: MB, dir: 'out', sats: 700, net: 'ln', pending: true });
    eq(rowRun.code, 'step-running', 'F7 FIND THIS MONEY on that payment: still going, not interrupted');
    // (a melt is never sent without its hold in K.melting: holdMelt writes it first)
    const holds = (qs) => P.window.localStorage.setItem('foxy.cashu.melting', JSON.stringify(qs.map((q) => ({ quote: q, unit: 'sat', amount: 700, proofs: [], mint: MB }))));
    holds(['mq-run']);
    W2._journalRelaunch();
    sc = await W2.findLostScan();
    eq(sc.items.map((v) => [v.code, v.fix ? v.fix.op : null]), [['open-step', 'recover'], ['out-pending', 'settle']],
      'F8 M2: after a launch, the step Foxy was stopped in: INTERRUPTED, ASK THE MINT (and its held payment, still with the mint)');
    eq((await W2.findLostRow({ hash: 'mq-run', mint: MB, dir: 'out', sats: 700, net: 'ln', pending: true })).code, 'open-step', 'F8 and on its payment');
    holds([]);   // (the answered melt's hold is dropped as it is settled)
    const again = W2._journal('step', { op: 'melt', m: MB, q: 'mq-run', amt: 700, g: 'g-run', ys: [], yn: 0 });
    W2._journal('done', { of: again, ok: true, st: 200, state: 'PAID' });
    sc = await W2.findLostScan();
    eq(sc.items.map((v) => v.code), [], 'F9 M2: once the same request was sent again and answered, it is interrupted no more');
    ok(stepId > 0 && sc.checks && sc.checks.invoices === 'offline' && sc.checks.sent === 0, 'F10 L2: offline, the checks say invoices were not asked and sent ecash was read from this phone');
    ok(sc.since > 1e12 && sc.since === W2.journalRead({})[0].t && sc.since <= T0 + 1000, 'F10 when the journal began is its oldest entry\u2019s time, not a chunk number', String(sc.since));

    /* N-M1: a step Foxy was killed in counts as recovered once its payment has settled since: a melt whose row now says paid
     * or failed, whose "did not go" row was written, or whose quote has left the held melts; a claim whose row settled.
     * (The relaunch's sweepMelts settles a melt with a quote GET, which is not a step, then writes the row.) */
    const kq = ['mqK', 'mqF', 'mqD', 'mqH', 'mqX'];
    kq.forEach((q) => W2._journal('step', { op: 'melt', m: MB, q, g: 'g-' + q, ys: [], yn: 0 }));
    const claimQh = W2.quoteRef('quote-k1');
    W2._journal('step', { op: 'mint', m: MB, qh: claimQh, g: 'g-k1', ys: [], yn: 0 });
    holds(kq);
    W2._journalRelaunch();
    const openCount = async () => { const v = (await W2.findLostScan()).items.find((x) => x.code === 'open-step'); return v ? v.count : 0; };
    eq(await openCount(), 6, 'N-M1 six steps Foxy was killed in: INTERRUPTED');
    W2._journal('net', { m: MB, p: 'meltq', st: 200, ms: 300 });
    H.logTx({ dir: 'out', sats: 700, feeSats: 2, hash: 'mqK', mint: MB, settled: true, state: 'success' });
    eq(await openCount(), 5, 'N-M1 a killed melt whose row now says paid is interrupted no more (probe p2)');
    eq((await W2.findLostRow({ hash: 'mqK', mint: MB, dir: 'out', sats: 700, net: 'ln', settled: true })).code === 'open-step', false,
      'N-M1 FIND THIS MONEY on that paid payment does not say INTERRUPTED');
    H.logTx({ dir: 'out', sats: 700, feeSats: 0, hash: 'mqF', mint: MB, settled: false, state: 'pending' });
    eq(await openCount(), 5, 'N-M1 a row still pending does not clear it');
    H.amendTx('mqF', { settled: true, state: 'failed', failed: true });
    eq(await openCount(), 4, 'N-M1 a killed melt whose row now says failed is interrupted no more');
    W2._journal('dng', { h: 'dng-mqD', q: 'mqD', m: MB, amt: 700, ys: [], why: 'refused' });
    eq(await openCount(), 3, 'N-M1 a killed melt with its "did not go" row is interrupted no more');
    holds(['mqX']);
    eq(await openCount(), 2, 'N-M1 a killed melt whose quote left the held melts is interrupted no more; one still held stays');
    H.logTx({ dir: 'in', sats: 300, hash: 'quote-k1', mint: MB, settled: true, state: 'success' });
    eq(await openCount(), 1, 'N-M1 a killed claim whose row settled is interrupted no more');
    const left = W2.findLostJournal.killed(0).map((k) => k.step && k.step.q);
    eq(left, ['mqX'], 'N-M1 only the melt still held and with no row stays INTERRUPTED');
    P.window.localStorage.removeItem('foxy.cashu.melting');
    W2._privacy({ tor: 'up', progress: 100, everUp: true, network: 'wifi' });

    // L6: a payment past HISTORY's 500 rows is found in the archive
    const oldPh = rnd();
    H.archiveAdd([{ at: Math.floor(Date.now() / 1000) - 86400 * 90, dir: 'out', sats: 4000, mint: MB, hash: 'old-1', payHash: oldPh, settled: true, state: 'success' }], 'cap');
    const oldV = await W2.findLostPaste(invoiceWith(oldPh));
    eq([oldV.code, oldV.dir, oldV.amount], ['archived', 'out', 4000], 'F11 L6: an invoice paid long ago: found in Foxy’s older records, not "not sent from here"');
    P.window.close();

    /* N-M2: a row's fee written again when it is set or changes (b33/journal: a `fee` entry each time): the newest is the
     * row's fee. An on-chain send is logged pending with its split fee and amended with the fee paid; a top-up fee is
     * charged to the row before it later. The `fee` entries are written here as b33/journal will write them. */
    {
      const P3 = patchedPage();
      const W3 = P3.W;
      const H3 = P3.window.__flJ;
      const T3 = Date.now();
      W3._journal('snap', { m: MB, bal: { sat: 30000 }, why: 'launch' });
      await tick();
      H3.logTx({ dir: 'out', sats: 5000, feeSats: 3, hash: 'oc1', mint: MB, settled: false, state: 'pending', network: 'chain' });
      await tick();
      H3.amendTx('oc1', { settled: true, state: 'success', feeSats: 412 });
      W3._journal('fee', { h: 'oc1', amt: 412, m: MB });
      await tick();
      P3.window.localStorage.setItem('foxy.cashu.proofs.' + MB, JSON.stringify(pile(30000 - 5000 - 412)));
      W3._journal('snap', { m: MB, bal: { sat: 30000 - 5000 - 412 }, why: 'after' });
      let b3 = W3.findLostBalance({ mint: MB, unit: 'sat', from: T3 - 1 });
      eq([b3.code, b3.unexplained, (b3.lines.find((l) => l.code === 'bal-fees') || {}).amount], ['explained', 0, 412],
        'N-M2 an on-chain send whose fee is known at settle: the fee paid is the row’s fee, nothing "not explained"');
      const fell3 = W3.findLostSent({ items: [], journal: true, since: T3 }).items.filter((v) => v.code === 'balance-fell');
      eq(fell3.length, 0, 'N-M2 and the worst case finds no fall in the on-chain send');
      await tick();
      H3.amendTx('oc1', { feeSats: 414, topUpFee: 2 });
      W3._journal('fee', { h: 'oc1', amt: 414, m: MB });
      await tick();
      P3.window.localStorage.setItem('foxy.cashu.proofs.' + MB, JSON.stringify(pile(30000 - 5000 - 414)));
      W3._journal('snap', { m: MB, bal: { sat: 30000 - 5000 - 414 }, why: 'after' });
      b3 = W3.findLostBalance({ mint: MB, unit: 'sat', from: T3 - 1 });
      eq([b3.code, b3.unexplained, (b3.lines.find((l) => l.code === 'bal-fees') || {}).amount], ['explained', 0, 414],
        'N-M2 a top-up fee charged to the row later: the newest fee, never the fees added up');
      /* (leftovers item 4: flSentCheck's `flFeeWithin`) and the worst case counts that late fee in the gap it was charged in, by its own `fee` entry, as the
       * balance path does: the 2 sats are no "balance fell" (REPORT-find-lost-fix round 2, "You should know") */
      const fellLate = W3.findLostSent({ items: [], journal: true, since: T3 }).items.filter((v) => v.code === 'balance-fell');
      eq(fellLate.map((v) => v.amount), [], 'leftovers 4: a top-up fee charged to an earlier payment later: no 2-sat fall "not explained"');
      // the same for a top-up fee charged to an earlier receive (`chargeTopUpFee` takes the newest row in or out)
      await tick();
      H3.logTx({ dir: 'in', sats: 1000, feeSats: 0, hash: 'rc1', mint: MB, settled: true, state: 'success' });
      await tick();
      W3._journal('snap', { m: MB, bal: { sat: 30000 - 5000 - 414 + 1000 }, why: 'after' });
      await tick();
      H3.amendTx('rc1', { sats: 997, feeSats: 3, topUpFee: 3 });
      await tick();
      W3._journal('snap', { m: MB, bal: { sat: 30000 - 5000 - 414 + 997 }, why: 'after' });
      const fellIn = W3.findLostSent({ items: [], journal: true, since: T3 }).items.filter((v) => v.code === 'balance-fell');
      eq(fellIn.map((v) => v.amount), [], 'leftovers 4: a top-up fee charged to an earlier receive later: no 3-sat fall "not explained"');
      // and a real fall beside a late fee is still said, less the fee
      await tick();
      H3.amendTx('rc1', { sats: 995, feeSats: 5, topUpFee: 5 });
      await tick();
      W3._journal('snap', { m: MB, bal: { sat: 30000 - 5000 - 414 + 997 - 2 - 700 }, why: 'after' });
      const fellReal = W3.findLostSent({ items: [], journal: true, since: T3 }).items.filter((v) => v.code === 'balance-fell');
      eq(fellReal.map((v) => v.amount), [700], 'leftovers 4: a 700-sat fall beside a 2-sat late fee: the 700 is still said');
      P3.window.close();
    }

    /* N-L2: a step out with no answer yet during a fall: a melt's amount (`amt`, JOURNAL-API.md) names it; a step with no
     * amount leaves the fall unjudged (still going, never "not explained"); a step answered within the gap, or one that only
     * begins at the gap's end, does not hide a real fall. */
    {
      const P4 = patchedPage();
      const W4 = P4.W;
      const T4 = Date.now();
      const fallOf = () => W4.findLostSent({ items: [], journal: true, since: T4 }).items.filter((v) => v.code === 'balance-fell').map((v) => v.amount);
      W4._journal('snap', { m: MB, bal: { sat: 10000 }, why: 'launch' });
      await tick();
      W4._journal('step', { op: 'melt', m: MB, q: 'slow-1', g: 'g-s1', ys: [], yn: 0, bal: { sat: 10000 } });
      await tick();
      W4._journal('snap', { m: MB, bal: { sat: 9300 }, why: 'after' });
      eq(fallOf(), [], 'N-L2 a fall while a slow melt is out with no answer: still going, not "not explained"');
      await tick();
      W4._journal('step', { op: 'melt', m: MB, q: 'slow-2', amt: 500, g: 'g-s2', ys: [], yn: 0, bal: { sat: 9300 } });
      await tick();
      W4._journal('snap', { m: MB, bal: { sat: 8700 }, why: 'after' });
      eq(fallOf(), [100], 'N-L2 a melt out with its amount: 500 of a 600 fall named, the other 100 said');
      await tick();
      const sid = W4._journal('step', { op: 'swap', m: MB, g: 'g-s3', ys: [], yn: 0, bal: { sat: 8700 } });
      await tick();
      W4._journal('done', { of: sid, ok: true, st: 200 });
      await tick();
      W4._journal('snap', { m: MB, bal: { sat: 7700 }, why: 'after' });
      eq(fallOf(), [1000], 'N-L2 a step answered within the gap does not hide a 1,000-sat fall');
      await tick();
      W4._journal('snap', { m: MB, bal: { sat: 5700 }, why: 'x' });
      await tick();
      W4._journal('step', { op: 'swap', m: MB, g: 'g-s4', ys: [], yn: 0, bal: { sat: 5700 } });
      eq(fallOf(), [2000], 'N-L2 nor does a step that begins only at the gap’s end');
      P4.window.close();
    }
  }

  /* ---------------- G: what leaves the phone ---------------- */
  {
    w.webkit = { messageHandlers: { foxy: { postMessage() {} } } };
    W._privacy({ tor: 'up', progress: 100, everUp: true });
    const asked = [];
    let answer = () => ({});
    W.nativeRequest = (o) => { asked.push(o); return Promise.resolve(answer(o)); };
    const tk = tokenOf(w, MB, [8, 4]);
    answer = (o) => ({ states: (o.requestBody.Ys || []).map((Y) => ({ Y, state: 'UNSPENT' })) });
    const first = await W.findLostPaste(tk.text);
    eq([first.code, first.fix && first.fix.op, first.unprotected, asked.length], ['ecash-mint-new', 'askMint', false, 0],
      'G1 M5: a token from a mint this phone does not use: the person is asked first, and nothing is asked of the mint yet');
    const v = await W.findLostPaste(tk.text, { askNew: true });
    eq([v.code, v.fix && v.fix.op], ['ecash-in-new', 'receive'], 'G1 once they say so, a pasted token nobody took: RECEIVE IT');
    ok(asked.length === 1 && asked[0].endpoint === MB + '/v1/checkstate', 'G1 one question, to the token’s own mint', JSON.stringify(asked.map((a) => a.endpoint)));
    const sent = JSON.stringify(asked);
    ok(!sent.includes(tk.text) && !tk.proofs.some((p) => sent.includes(p.secret) || sent.includes(p.C)), 'G1 the token, its secrets and signatures were not sent');
    asked.length = 0;
    answer = (o) => ({ states: (o.requestBody.Ys || []).slice(1).map((Y) => ({ Y, state: 'SPENT' })) });
    eq((await W.findLostPaste(tk.text, { askNew: true })).code, 'mint-silent', 'G2 a mint that answers for some pieces only is not read as an answer');
    // an invoice of this phone's own, at another mint than the phone is on: asked of that mint only
    const ph = rnd();
    w.localStorage.setItem('foxy.cashu.quotes', JSON.stringify([{ quote: 'quote-secret-1', amount: 2100, mint: FORGE, payHash: ph, at: Date.now(), expiry: Math.floor(Date.now() / 1000) + 3600 }]));
    asked.length = 0;
    answer = () => ({ state: 'PAID' });
    const pv = await W.findLostPaste(invoiceWith(ph));
    eq([pv.code, pv.fix && pv.fix.op, pv.fix && pv.fix.ref], ['ln-in-paid', 'collect', 'quote-secret-1'], 'G3 our invoice, paid: COLLECT IT');
    ok(asked.length === 1 && asked[0].endpoint === FORGE + '/v1/mint/quote/bolt11/quote-secret-1', 'G3 its quote id went to its own mint and no other',
      JSON.stringify(asked.map((a) => a.endpoint)));
    // a row with nothing to ask: no request at all
    asked.length = 0;
    const done = await W.findLostRow({ hash: 'settled-1', mint: MB, dir: 'in', sats: 5, net: 'ln' });
    eq([done.code, asked.length], ['in-done', 0], 'G4 a settled receive asks no mint');
    /* N-L1: the guard in the one function that contacts a mint (`flAsk`) refuses what the app would not take as a mint,
     * whatever record named it: a held melt whose mint has a sign-in part or a query is asked of no one */
    for (const bad of ['https://u:p@mint.example.com', 'https://mint.example.com/?q=1', 'https://mint.example.com/#f', 'http://mint.example.com']) {
      w.localStorage.setItem('foxy.cashu.melting', JSON.stringify([{ quote: 'mq-bad', unit: 'sat', amount: 5, proofs: [], mint: bad }]));
      asked.length = 0;
      const badV = await W.findLostRow({ hash: 'mq-bad', mint: bad, dir: 'out', sats: 5, net: 'ln', pending: true });
      eq([asked.length, badV.code], [0, 'mint-silent'], 'N-L1 a held melt at ' + bad + ': nothing is asked of it, and the mint is said as not answering');
    }
    w.localStorage.removeItem('foxy.cashu.melting');
    // a pasted text is never logged
    const logs = [];
    const was = w.console.log;
    w.console.log = (...a) => { logs.push(a.join(' ')); };
    w.console.warn = (...a) => { logs.push(a.join(' ')); };
    await W.findLostPaste(tk.text, { askNew: true });
    await W.findLostPaste(invoiceWith(ph));
    w.console.log = was;
    ok(!logs.some((l) => l.includes(tk.text.slice(0, 40)) || l.includes(ph)), 'G5 nothing pasted is written to the log');
    // no route: nothing asked, said as no connection
    W._privacy({ tor: 'up', progress: 100, everUp: true, network: 'none' });
    asked.length = 0;
    eq([(await W.findLostPaste(tk.text, { askNew: true })).code, asked.length], ['offline', 0], 'G6 with no route: nothing is asked, and it says no connection');
    W._privacy({ tor: 'up', progress: 100, everUp: true, network: 'wifi' });
    // a payment still with its mint, and an on-chain deposit: each asked of its own mint
    w.localStorage.setItem('foxy.cashu.melting', JSON.stringify([{ quote: 'melt-7', mint: FORGE, amount: 900, bolt11: 'lnbc1x', at: 1 }]));
    w.localStorage.setItem('foxy.cashu.onchain', JSON.stringify([{ quote: 'oq-1', mint: FORGE, address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', paid: 0, issued: 0, at: Date.now() }]));
    asked.length = 0;
    answer = (o) => (/melt\/quote/.test(o.endpoint) ? { state: 'PENDING' } : /quote\/onchain/.test(o.endpoint) ? { amount_paid: 7000, amount_issued: 0 } : {});
    const mv = await W.findLostRow({ hash: 'melt-7', mint: FORGE, dir: 'out', sats: 900, net: 'ln', pending: true });
    eq([mv.code, mv.fix.op, asked.map((a) => a.endpoint)], ['out-pending', 'settle', [FORGE + '/v1/melt/quote/bolt11/melt-7']], 'G8 a payment still with its mint: asked of that mint, CHECK AGAIN');
    asked.length = 0;
    const cv = await W.findLostRow({ hash: 'onchain-oq-1', mint: FORGE, dir: 'in', sats: 0, net: 'chain', pending: true });
    eq([cv.code, cv.fix.op, cv.fix.ref, asked.map((a) => a.endpoint)], ['chain-in-claim', 'collectChain', 'oq-1', [FORGE + '/v1/mint/quote/onchain/oq-1']], 'G9 a deposit confirmed and not collected: COLLECT IT');
    asked.length = 0;
    const av = await W.findLostPaste('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq');
    eq([av.code, asked.length], ['chain-in-claim', 1], 'G9 the same, by its address pasted');
    w.localStorage.removeItem('foxy.cashu.melting');
    w.localStorage.removeItem('foxy.cashu.onchain');
    // the background checks ask about each open invoice of this phone at its own mint
    asked.length = 0;
    answer = (o) => (/mint\/quote/.test(o.endpoint) ? { state: 'PAID' } : {});
    W.findLostSentWaiting = () => Promise.resolve({ items: [], n: 0 });
    const scan = await W.findLostScan();
    eq(scan.items.map((x) => [x.code, x.fix && x.fix.ref]), [['ln-in-paid', 'quote-secret-1']], 'G7 the background checks find an invoice paid and not collected');
    ok(asked.every((a) => a.endpoint.indexOf(FORGE + '/') === 0), 'G7 and asked only its own mint', JSON.stringify(asked.map((a) => a.endpoint)));
    answer = (o) => (/mint\/quote/.test(o.endpoint) ? { state: 'ISSUED' } : {});
    const issued = await W.findLostScan();
    eq(issued.items.map((x) => [x.code, x.fix && x.fix.op]), [['ln-in-issued', 'recover']], 'G7 M3: an invoice the mint says ISSUED: ASK THE MINT (the recovery door), never COLLECT IT');
    const pv2 = await W.findLostPaste(invoiceWith(ph));
    eq([pv2.code, pv2.fix && pv2.fix.op], ['ln-in-issued', 'recover'], 'G7 M3: the same invoice pasted');
    eq(issued.checks.invoices, { asked: 1, of: 1 }, 'G7 L5: the checks say how many open invoices were asked, of how many');
    // receive-keys' record of an issued invoice this phone could not account for: kept, a report, and never asked again
    w.localStorage.setItem('foxy.cashu.quotes', JSON.stringify([{ quote: 'quote-secret-1', amount: 2100, mint: FORGE, payHash: ph, at: Date.now(), expiry: Math.floor(Date.now() / 1000) + 3600,
      issuedUnmatched: { at: Date.now(), why: 'outputs', held: [] } }]));
    asked.length = 0;
    const um = await W.findLostScan();
    eq([um.items.map((x) => [x.code, x.report]), asked.length], [[['ln-in-unmatched', true]], 0], 'G7 M3: an issued invoice kept unmatched (receive-keys): named, a report, and its mint not asked again');
    w.localStorage.removeItem('foxy.cashu.quotes');
    // M5: a token naming an address Foxy would not take as a mint is never asked about, said or not
    for (const bad of ['http://plain.example.com', 'https://u:p@evil.example.com/x', 'https://evil.example.com/a?b=c#d']) {
      asked.length = 0;
      const t = tokenOf(w, bad, [8]);
      const bv = await W.findLostPaste(t.text, { askNew: true });
      eq([bv.code, asked.length], ['ecash-mint-bad', 0], 'G10 M5: ' + bad + ' is not contacted');
    }
    // M5: with Tor off, the question says the mint will see this phone's address
    W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: true, network: 'wifi' });
    asked.length = 0;
    const naked = await W.findLostPaste(tokenOf(w, 'https://other.example.com', [8]).text);
    eq([naked.code, naked.unprotected, asked.length], ['ecash-mint-new', true, 0], 'G11 M5: unprotected, the question says so before anything is asked');
    W._privacy({ tor: 'up', progress: 100, everUp: true, network: 'wifi' });
    // L2: offline, sent ecash not picked up is still listed from this phone's own records
    W._privacy({ tor: 'up', progress: 100, everUp: true, network: 'none' });
    W.findLostSentWaiting = (on) => { const v = { code: 'ecash-out-waiting', hash: 'tok-1', mint: MB, amount: 21, unit: 'sat', fix: { op: 'takeBack', ref: 'tok-1' } }; on(v); return Promise.resolve({ items: [v], n: 1 }); };
    const off = await W.findLostScan();
    ok(off.items.some((x) => x.code === 'ecash-out-waiting' && x.hash === 'tok-1') && off.checks.invoices === 'offline' && off.checks.sent === 1,
      'G12 L2: offline, ecash sent and not picked up is still listed, and the invoices are said as not asked', JSON.stringify(off.checks));
    W.findLostSentWaiting = () => Promise.reject(new Error('records'));
    eq((await W.findLostScan()).checks.sent, 'failed', 'G12 L2: a read that failed is said as not checked');
    W.findLostSentWaiting = () => Promise.resolve({ items: [], n: 0 });
    W._privacy({ tor: 'up', progress: 100, everUp: true, network: 'wifi' });
  }

  /* ---------------- H: PROVE THIS PAYMENT shares public values only ---------------- */
  {
    const tk = tokenOf(w, MB, [8]);
    const y = yOf(w, tk.proofs[0].secret);
    const pre = rnd();
    const hostile = { mint: MB, network: 'cashu', dir: 'out', amount: 8, unit: 'sat', at: '2026-12-01T10:00:00.000Z', status: 'paid',
      fingerprint: 'abcdefghij0123', ys: [y, tk.proofs[0].secret, 'Y' + y], token: tk.text, secret: tk.proofs[0].secret, C: tk.proofs[0].C,
      hash: 'quote-unclaimed', quote: 'quote-unclaimed', privkey: rnd(), preimage: pre, paymentHash: sha(pre), words: 'abandon abandon' };
    const shared = R.shareProof(hostile, { at: '2026-12-09T10:00:00.000Z', pieces: 1, spent: 1, unspent: 0, pending: 0, secret: 'x', token: tk.text });
    const text = JSON.stringify(shared);
    ok(!text.includes(tk.text) && !text.includes(tk.proofs[0].secret) && !text.includes(tk.proofs[0].C) && !text.includes('quote-unclaimed')
      && !text.includes(hostile.privkey) && !text.includes('abandon'), 'H1 no token, secret, signature, quote id, key or word, whatever the record held');
    eq(Object.keys(shared).sort(), ['amount', 'at', 'checked', 'dir', 'fingerprint', 'mint', 'network', 'paymentHash', 'preimage', 'status', 'unit', 'ys'], 'H1 only the listed public fields');
    eq(shared.ys, [y], 'H1 only real Ys among the pieces’ values');
    eq(shared.checked, { at: '2026-12-09T10:00:00.000Z', pieces: 1, spent: 1, unspent: 0, pending: 0 }, 'H2 the mint’s answer, counts only');
    const inRow = R.shareProof({ dir: 'in', preimage: pre, mint: MB }, null);
    ok(!('preimage' in inRow), 'H3 a receive never shares a preimage');
    eq(R.shareProof({ token: tk.text }, null), null, 'H4 a record with nothing public shares nothing');
    // the check itself: the pieces of a sent payment asked of its own mint
    const asked = [];
    W.nativeRequest = (o) => { asked.push(o); return Promise.resolve({ states: o.requestBody.Ys.map((Y) => ({ Y, state: 'SPENT' })) }); };
    W.auditTrail = () => [{ ys: [y] }];
    const r = await W.proveCheck({ hash: 'p1', mint: MB, dir: 'out', net: 'cashu' });
    eq([r.kind, r.states], ['pieces', { n: 1, spent: 1, unspent: 0, pending: 0 }], 'H5 PROVE asks the mint about the pieces again now');
    ok(asked.length === 1 && asked[0].endpoint === MB + '/v1/checkstate' && JSON.stringify(asked[0].requestBody) === JSON.stringify({ Ys: [y] }), 'H5 by their Ys, at their own mint');
  }


  /* ---------------- I: every answer has its words ---------------- */
  {
    const fs = require('fs');
    const path = require('path');
    const rules = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '08r-find-lost.js'), 'utf8');
    const app = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26zb-find-lost.js'), 'utf8');
    const codes = new Set([...rules.matchAll(/flVerdict\('([a-z-]+)'/g)].map((m) => m[1]).concat([...rules.matchAll(/\bv\('([a-z-]+)'/g)].map((m) => m[1])));
    for (const m of app.matchAll(/code: '([a-z-]+)'/g)) codes.add(m[1]);
    ['row', 'found', 'nothing', 'balance', 'no-start', 'fixed', 'left', 'explained', 'unexplained', 'report'].forEach((c) => codes.delete(c));
    const worded = new Set([...app.matchAll(/case '([a-z-]+)': return \{ title:/g)].map((m) => m[1]));
    const missing = [...codes].filter((c) => !worded.has(c) && c !== 'done');
    eq(missing, [], 'I1 every code the rules give has its own words (' + codes.size + ' codes)');
    const lineCodes = new Set([...rules.matchAll(/'(bal-[a-z-]+)'/g)].map((m) => m[1]));
    const lineWorded = new Set([...app.matchAll(/case '(bal-[a-z-]+)': return '/g)].map((m) => m[1]));
    eq([...lineCodes].filter((c) => !lineWorded.has(c)), [], 'I2 every balance line has its words');
    const words = [...app.matchAll(/'([^'\n]{12,})'/g)].map((m) => m[1]);
    ok(!words.some((t) => /we don.t know|do not know|don.t know what|unknown/i.test(t) && !/I DON.T KNOW/.test(t)),
      'I3 no answer says "we don\u2019t know" (only the question\u2019s own I DON\u2019T KNOW choice)');
  }


  /* ---------------- J: the screens' own rules (26zb-find-lost.js, lifted as tests/amount-entry.js lifts methods) ---------------- */
  {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26zb-find-lost.js'), 'utf8');
    const method = (sig) => {
      const start = src.indexOf('\n  ' + sig);
      if (start < 0) throw new Error('missing ' + sig);
      let i = src.indexOf('{', start), depth = 0;
      for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
      return src.slice(start + 3, i + 1);
    };
    const SIGS = ['flDiag(v) {', 'flDiagPath(fl) {', 'flDiagAnswer(v) {', 'flSentSide(v) {', 'flAnswer(v, ctx) {', 'flFixLabel(op, v) {',
      'flWords(v) {', 'flPastedSafe(text) {', 'flReport(v, ctx) {', 'flEnd(code) {', 'flCard(over) {', 'flStep(name) {', 'flAnswerChip(v) {',
      'flCappedInvoices(inv) {', 'flReportAnswers(given, v) {'];
    const said = [];
    const win = { FoxyWallet: { diagFindLost: (p, a, b) => said.push([p, a, b]), findLostRules: W.findLostRules } };
    const M = new Function('window', 'return {' + SIGS.map(method).join(',') + '}')(win);
    const cards = [];
    const reports = [];
    const a = Object.assign({
      blockedCard(kind, over) { cards.push(Object.assign({ kind }, over)); },
      flHost: () => 'Minibits', flMoney: (v) => (v && v.amount) + ' sats', agoWords: () => '5 minutes ago',
      openReportProblem(o) { reports.push(o); },
    }, M);
    a._fl = { path: 'receive', answers: { how: 'ecash' }, began: 42 };
    a.flAnswer({ code: 'ecash-in-new', amount: 2100, mint: MB, fix: { op: 'receive' } }, {});
    const c = cards.pop();
    eq([c.title, c.pills.map((p) => p.label), c.also && c.also.label], ['NOT TAKEN YET', ['RECEIVE IT'], 'STILL MISSING? REPORT A PROBLEM'], 'J1 an answer: its words, its button, and the quiet REPORT A PROBLEM');
    eq(said, [['receive.ecash', 'fixable', 42]], 'J2 the beta report: how they came, how it ended, from when it opened');
    a.flAnswer({ code: 'out-pending', fix: { op: 'settle' } }, {});
    eq(said.length, 1, 'J2 once a case');
    a.flDiag({ code: 'fixed' });
    eq(said[1], ['receive.ecash', 'fixed', 42], 'J2 and FIXED once a button fixed it');
    a._fl = { path: 'balance', answers: {}, began: 7 };
    a.flEnd('closed');
    eq(said[2], ['low', 'left', 7], 'J2 closed with no answer: left');
    a._fl = { path: 'history', answers: {}, began: 1 };
    a.flAnswer({ code: 'no-record', report: true }, {});
    const rc = cards.pop();
    eq([rc.tone, rc.pills.map((p) => p.label), rc.also], ['warn', ['REPORT A PROBLEM'], null], 'J3 a case the rules cannot settle: REPORT A PROBLEM is the button');
    eq(said[3], ['history', 'report', 1], 'J3 said as report');
    delete win.FoxyWallet.diagFindLost;
    a._fl = { path: 'sent', answers: { how: 'ln' }, began: 1 };
    a.flAnswer({ code: 'out-back' }, {});
    eq(said.length, 4, 'J4 with no beta event in this build, nothing is sent and nothing breaks');
    win.FoxyWallet.diagFindLost = (p, x, b) => said.push([p, x, b]);
    // (leftovers fix L2) SEARCH FURTHER is said as fixable; the claim with the words that then finds it, as fixed
    a._fl = { path: 'receive', answers: { how: 'ln' }, began: 5 };
    a.flAnswer({ code: 'ln-in-search-further', mint: MB, fix: { op: 'further', ref: '1' } }, {});
    a.flAnswer({ code: 'in-done', mint: MB, amount: 61, unit: 'sat', fixed: true }, {});
    eq(said.slice(4), [['receive.ln', 'fixable', 5], ['receive.ln', 'fixed', 5]], 'J4b L2: a claim with the words that succeeds is said as fixed, after SEARCH FURTHER\u2019s fixable');
    cards.length = 0;
    eq(['ecash-in-new', 'ecash-in-gone', 'ecash-in-ours', 'ecash-out-back', 'ecash-out-taken', 'archived', 'ln-in-not-ours', 'chain-not-ours', 'not-found', 'ln-in-paid']
      .map((code) => a.flSentSide({ code }).code), ['ecash-out-mine', 'ecash-out-taken', 'ecash-in-ours', 'ecash-out-back', 'ecash-out-taken', 'archived', 'sent-not-found', 'sent-not-found', 'sent-not-found', 'ln-in-paid'],
      'J5 M4: for the one who paid, the same answers in their own words; ecash this phone received stays ALREADY YOURS (never ALREADY BACK)');
    const tk = tokenOf(w, MB, [16]);
    const safe = a.flPastedSafe(tk.text);
    ok(safe.kind === 'token' && !JSON.stringify(safe).includes(tk.text) && !JSON.stringify(safe).includes(tk.proofs[0].secret)
      && JSON.stringify(Object.keys(safe)) === '["kind","ys"]' && safe.ys[0] === yOf(w, tk.proofs[0].secret), 'J6 a report carries a pasted token’s kind and pieces\u2019 public values only');
    a._fl = { path: 'receive', answers: { how: 'ecash', dir: 'receive' }, began: 1, pasted: tk.text, row: '' };
    a.flReport({ code: 'ecash-in-gone' }, { text: tk.text });
    const rp = reports.pop();
    eq([rp.from, rp.path, rp.answers.how, rp.answers.outcome, rp.pasted.kind, rp.historyRowId], ['findlost', ['receive'], 'ecash', 'ecash-in-gone', 'token', ''],
      'J7 REPORT A PROBLEM is prefilled as b33/report takes it: from findlost, the path as a list of steps, the answers, the pasted info');
    a._fl.trail = ['menu', 'not-history', 'receive', 'ecash', 'pasted'];
    a.flReport({ code: 'ecash-in-gone' }, { text: tk.text });
    const rp2 = reports.pop();
    ok(Array.isArray(rp2.path) && rp2.path.join('>') === 'menu>not-history>receive>ecash>pasted' && rp2.path.every((x) => /^[a-z0-9][a-z0-9_.:-]{0,59}$/.test(x)),
      'J7 the steps taken, each a fixed step name b33/report keeps', JSON.stringify(rp2.path));
    ok(!JSON.stringify(rp).includes(tk.text), 'J7 and never the pasted ecash itself');
    // the report's guards read only free text: what FIND LOST MONEY builds itself never carries what was pasted
    const hex64 = rnd();
    const seed = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    const invPh = rnd();
    for (const [what, text] of [['64 hex digits', hex64], ['recovery words', seed], ['an invoice', invoiceWith(invPh)], ['ecash', tk.text],
      ['a shared proof', JSON.stringify({ preimage: hex64, paymentHash: sha(hex64), mint: MB })], ['an address', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq']]) {
      a._fl = { path: 'sent', answers: { how: 'any', dir: 'sent' }, began: 1, pasted: text, trail: ['menu', 'not-history', 'sent', 'any', 'pasted', 'sent-not-found'] };
      a.flReport({ code: 'sent-not-found', report: true }, { text, side: 'sent' });
      const got = reports.pop();
      const fields = JSON.stringify({ path: got.path, answers: got.answers, pasted: got.pasted, historyRowId: got.historyRowId });
      ok(!fields.includes(hex64) && !fields.includes('abandon') && !fields.includes('bc1qar0') && !fields.includes(tk.text.slice(6, 40))
        && Object.keys(got.answers).every((k) => /^[a-z]+$/.test(k)) && got.path.every((x) => /^[a-z0-9][a-z0-9_.:-]{0,59}$/.test(x)),
      'J7 ' + what + ' pasted: nothing of it in the path, the answers, their keys or the pasted reference', fields);
      if (what === 'an invoice') eq(got.pasted, { kind: 'invoice', ph: invPh }, 'J7 an invoice gives only the payment hash decoded from it');
      if (what === 'recovery words') eq(got.pasted, { kind: 'other' }, 'J7 recovery words give no more than "other"');
    }
    /* N-L3: the balance path's figures reach a report as answers b33/report keeps (its `problemAnswers`: 12 keys at most,
     * each a string, number or yes/no): one fixed code per line with its number, the fall no record explains first */
    const keeps = (ans) => {   // b33/report's problemAnswers, as it is on that branch
      const out = {};
      Object.keys(ans).filter((k) => /^[a-z0-9_.-]{1,40}$/.test(k)).slice(0, 12).forEach((k) => {
        const v = ans[k];
        if (typeof v === 'boolean' || (typeof v === 'number' && isFinite(v)) || (typeof v === 'string' && v.length <= 120 && !/[\u0000-\u001f]/.test(v))) out[k] = v;
      });
      return out;
    };
    a._fl = { path: 'balance', answers: { history: 'balance', unit: 'sat' }, began: 1, trail: ['menu', 'balance'] };
    const allLines = ['bal-paid', 'bal-fees', 'bal-moved', 'bal-spent-elsewhere', 'bal-set-aside', 'bal-held', 'bal-received', 'bal-did-not-go', 'bal-mint-silent', 'bal-price']
      .map((code, i) => ({ code, amount: code === 'bal-mint-silent' ? 0 : 100 + i })).concat([{ code: 'bal-unexplained', amount: 676 }]);
    a.flReport({ code: 'unexplained', lines: allLines }, {});
    const br = reports.pop().answers;
    eq(keeps(br), br, 'N-L3 every answer is one b33/report keeps as it is: nothing dropped, no list');
    eq([br.outcome, br.history, br.unit, br['bal-unexplained'], br['bal-paid'], br['bal-fees']], ['unexplained', 'balance', 'sat', 676, 100, 101],
      'N-L3 the figures as fixed codes and numbers, the fall no record explains among them');
    ok(Object.keys(br).length === 12 && Object.keys(br).every((k) => /^[a-z]+$|^bal-[a-z-]+$/.test(k)) && Object.values(br).every((v) => typeof v === 'number' || /^[a-z-]{0,20}$/.test(v)),
      'N-L3 twelve at most, as many lines as fit; fixed codes and numbers only', JSON.stringify(br));
    a.flReport({ code: 'explained', lines: [{ code: 'bal-paid', amount: 5 }, { code: '<b>x</b>', amount: 1 }, { code: 'bal-fees', amount: 'cashuA..' }] }, {});
    eq(reports.pop().answers, { history: 'balance', unit: 'sat', outcome: 'explained', 'bal-paid': 5 }, 'N-L3 a line that is not a fixed code with a whole number is left out');
    a.flReport({ code: 'out-paid', hash: 'h-9' }, { tx: { hash: 'h-9' } });
    eq(reports.pop().historyRowId, 'h-9', 'J7 a payment’s report names its row');

    /* J8 the flows, each through its wallet call and onto its card or its fixing door: a paste, a row, money sent, a balance,
     * PROVE, and each button */
    const FLOW = ['flPasteGo(text, side, opts) {', 'flNothingLines(r) {', 'flChecking() {', 'flFromRow(tx, extra) {', 'flRowByHash(hash, extra) {', 'flSent(how) {',
      'flNothing(r, how) {', 'flFound() {', 'flRescan() {', 'flScanStart(onItem, onAnswer) {', 'flDo(fix, v, ctx) {', 'flCloseCard() {', 'flTxOf(hash) {',
      'flBalance(unit) {', 'flBalanceSay(r, mint, u) {', 'flBalanceLine(l, u) {', 'flProve(tx) {', 'flProveSay(tx, r) {', 'flProveWords(tx, r) {',
      'flProofWithCheck(tx, r) {', 'flPickFromHistory() {', 'flAskPaste(how, side) {', 'flAskWords(how, side) {', 'flChecksLine() {', 'flQ1() {', 'flQ2() {', 'flQ3(dir) {'];
    const calls = [];
    const fw = {
      findLostRules: W.findLostRules,
      findLostPaste: (t) => { calls.push(['paste', t.length]); return Promise.resolve({ code: 'ecash-in-new', amount: 5, mint: MB, fix: { op: 'receive' } }); },
      findLostRow: (tx) => { calls.push(['row', tx.hash]); return Promise.resolve({ code: 'ln-in-paid', amount: 9, mint: MB, fix: { op: 'collect', ref: 'q-9' } }); },
      findLostScan: () => Promise.resolve({ items: [] }),
      findLostSent: () => ({ code: 'nothing', items: [], journal: true, since: Date.now() - 1000 }),
      findLostBalance: (o) => { calls.push(['balance', o.unit, o.now]); return { code: 'unexplained', report: true, start: { t: Date.now() - 1000, n: 100 }, now: 50, lines: [{ code: 'bal-unexplained', amount: 50 }] }; },
      proveCheck: () => Promise.resolve({ at: Date.now(), kind: 'pieces', states: { n: 1, spent: 1, unspent: 0, pending: 0 } }),
      retryRefusedClaim: (q) => { calls.push(['claim', q]); return Promise.resolve(9); },
      recoverSwaps: () => { calls.push(['recoverSwaps']); return Promise.resolve([]); },
      sweepMelts: () => { calls.push(['sweepMelts']); return Promise.resolve(); },
      sweepQuotes: () => { calls.push(['sweepQuotes']); return Promise.resolve([]); },
      auditTrail: () => [], mintUrl: MB, share: (t) => { calls.push(['share', t]); return true; },
    };
    const F = new Function('window', 'return {' + SIGS.concat(FLOW).map(method).join(',') + '}')({ FoxyWallet: fw });
    const fc = [];
    const b = Object.assign({
      state: { stack: [], screen: 'home' },
      setState(u) { Object.assign(this.state, typeof u === 'function' ? u(this.state) : u); },
      blockedCard(kind, over) { fc.push(Object.assign({ kind }, over)); this._blockedKind = kind; },
      toast(m) { calls.push(['toast', m]); },
      flHost: () => 'Minibits', flMoney: (v) => (v && v.amount) + ' sats', agoWords: () => 'a moment ago', moneyIn: (n) => n + ' sats',
      takeTokenFromPaste: (t) => calls.push(['receive', t.length]), reclaimFromTx: (t, h) => calls.push(['reclaim', h]),
      stuckCollected: (hit, got) => calls.push(['collected', hit.quote, got]), claimFailed: () => calls.push(['claimFailed']),
      loadHistory() {}, refreshBalance() {}, histRowsAll: () => [{ items: [{ hash: 'h-tok', token: 'cashuBtok', dir: 'out' }] }],
      twoUnitsOn: () => false, unitBalance: () => 50, offlineNow: () => false, histAudit: () => ({ whole: true, off: 0 }),
      txProof: () => ({ mint: MB, network: 'cashu', dir: 'out', amount: 1, unit: 'sat', status: 'paid', fingerprint: 'abcdefghij0123' }),
      copyText: () => true,
    }, F);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    b._fl = { path: 'receive', answers: { how: 'ecash' }, began: 1 };
    const tk4 = tokenOf(w, MB, [4]);
    b.flPasteGo(tk4.text, 'receive');
    await tick(); await tick();
    eq([fc[fc.length - 2].title, fc[fc.length - 1].title], ['CHECKING', 'NOT TAKEN YET'], 'J8 a paste: checking, then its answer');
    fc[fc.length - 1].pills[0].tap();
    eq(calls.filter((c) => c[0] === 'receive').length, 1, 'J8 RECEIVE IT takes the pasted ecash through the app\u2019s own receive');
    b.flFromRow({ hash: 'h-1', mint: MB });
    await tick(); await tick();
    eq(fc[fc.length - 1].title, 'PAID, NOT COLLECTED', 'J8 FIND THIS MONEY: the row\u2019s answer');
    fc[fc.length - 1].pills[0].tap();
    await tick(); await tick();
    ok(calls.some((c) => c[0] === 'claim' && c[1] === 'q-9') && calls.some((c) => c[0] === 'collected' && c[2] === 9), 'J8 COLLECT IT claims that invoice', JSON.stringify(calls));
    b.flDo({ op: 'takeBack', ref: 'h-tok' }, {}, {});
    ok(calls.some((c) => c[0] === 'reclaim' && c[1] === 'h-tok'), 'J8 TAKE IT BACK takes back the row\u2019s own token');
    let again = 0;
    b.flDo({ op: 'recover' }, {}, { again: () => { again += 1; } });
    await tick(); await tick();
    ok(['recoverSwaps', 'sweepMelts', 'sweepQuotes'].every((k) => calls.some((c) => c[0] === k)) && again === 1, 'J8 ASK THE MINT runs the recoveries, then checks again');
    b.flSent('ln');
    await tick(); await tick();
    eq(fc[fc.length - 1].title, 'NOTHING FOUND', 'J8 money sent and nothing found: said, with what was checked');
    b.flBalance();
    eq([fc[fc.length - 1].title, fc[fc.length - 1].tone], ['WHERE YOUR BALANCE WENT', 'warn'], 'J8 the balance path: a fall no record explains is a warning');
    ok(/Not explained by any record: 50 sats/.test(fc[fc.length - 1].chip) && /History and balance add up\./.test(fc[fc.length - 1].chip), 'J8 each line named, and the books');
    b.flProve({ hash: 'p-1', mint: MB });
    await tick(); await tick();
    const pc = fc[fc.length - 1];
    eq([pc.title, pc.retry], ['PROVE THIS PAYMENT', 'SHARE PROOF'], 'J8 PROVE: the mint\u2019s answer and SHARE PROOF');
    pc.go();
    const shared = JSON.parse(calls.filter((c) => c[0] === 'share').pop()[1]);
    eq(shared.checked && shared.checked.spent, 1, 'J8 the proof shared carries the mint\u2019s answer');
    b.flPickFromHistory();
    eq([b.state.screen, b.state.histSearch], ['history', true], 'J8 YES opens HISTORY\u2019s search');

    /* J11 the keeper's layout (2026-12-10): the first question is YES (HISTORY, to pick the payment) or NO; MY BALANCE
     * SEEMS TOO LOW is a third choice on NO's question, beside sent and supposed to receive */
    b._fl = { path: 'menu', answers: {}, scan: { items: [{ code: 'held', amount: 1, mint: MB, fix: { op: 'settle' } }] }, began: 1, trail: ['menu'] };
    b.state.screen = 'home';
    b.flQ1();
    const q1 = fc[fc.length - 1];
    eq(q1.pills.map((p) => p.label), ['SEE WHAT WAS FOUND', 'YES', 'NO'], 'J11 the first question: YES or NO, and what the checks found; no balance choice');
    ok(/Found 1 to look at/.test(q1.chip), 'J11 the background checks\u2019 line stays', q1.chip);
    q1.pills[1].tap();
    eq([b.state.screen, b.state.histSearch, b._fl.trail.slice(-1)[0]], ['history', true, 'history'], 'J11 YES opens HISTORY to pick the payment');
    b.state.screen = 'home';
    b._fl = { path: 'menu', answers: {}, scan: { items: [] }, began: 1, trail: ['menu'] };
    b.flQ1();
    fc[fc.length - 1].pills.find((p) => p.label === 'NO').tap();
    const q2 = fc[fc.length - 1];
    eq(q2.pills.map((p) => p.label), ['I SENT MONEY', 'I WAS TO RECEIVE MONEY', 'MY BALANCE SEEMS TOO LOW'], 'J11 NO\u2019s question: sent, to receive, or the balance seems too low');
    q2.pills[2].tap();
    eq([fc[fc.length - 1].title, b._fl.path, b._fl.answers.history, b.flDiagPath(b._fl)], ['WHERE YOUR BALANCE WENT', 'balance', 'balance', 'low'],
      'J11 MY BALANCE SEEMS TOO LOW on NO\u2019s question runs the balance check, reported as before');

    // M5: ASK THE MINT on a token from a mint this phone does not use checks it again, now with the person's say
    const asks = [];
    fw.findLostPaste = (t, o) => { asks.push(o || null); return Promise.resolve(o && o.askNew ? { code: 'ecash-in-new', amount: 5, mint: 'https://other.example.com', fix: { op: 'receive' } }
      : { code: 'ecash-mint-new', amount: 5, mint: 'https://other.example.com', unprotected: true, fix: { op: 'askMint' } }); };
    b._fl = { path: 'receive', answers: { how: 'ecash' }, began: 1 };
    b.flPasteGo(tk4.text, 'receive');
    await tick(); await tick();
    const mq = fc[fc.length - 1];
    eq([mq.title, mq.pills.map((p) => p.label)], ['ANOTHER MINT', ['ASK THE MINT']], 'J9 M5: a token from another mint: the question first, and ASK THE MINT');
    ok(/will see your IP address/.test(mq.chip), 'J9 M5: with Tor off, it says the mint will see this phone\u2019s address', mq.chip);
    mq.pills[0].tap();
    await tick(); await tick();
    eq([asks.map((o) => !!(o && o.askNew)), fc[fc.length - 1].title], [[false, true], 'NOT TAKEN YET'], 'J9 M5: asked only after the tap, then its answer');
    // L2: NOTHING FOUND says exactly what was checked and what was not
    const offLines = b.flNothingLines({ journal: true, since: Date.now() - 3600000, checks: { invoices: 'offline', sent: 0, journalFrom: Date.now() - 86400000 } });
    ok(offLines.some((l) => /^Not checked: invoices and payments at the mints/.test(l)) && !offLines.some((l) => /no payment out/.test(l)),
      'J10 L2: offline, the invoices are said as not checked, and nothing says "no payment out"', JSON.stringify(offLines));
    const capLines = b.flNothingLines({ journal: true, since: 1, checks: { invoices: { asked: 10, of: 14 }, sent: 'failed' } });
    ok(capLines.includes('Checked the 10 newest open invoices of 14.') && capLines.includes('Not checked: ecash you sent. Its records could not be read.'),
      'J10 L2 and L5: a capped check says how many of how many; a failed read says so', JSON.stringify(capLines));
    eq(b.flNothingLines({ checks: { failed: true } })[0], 'Not checked: the background checks could not run.', 'J10 L2: checks that could not run are not said as clean');
    eq(b.flAnswerChip({ capped: { asked: 256, of: 300 } }), 'Checked the first 256 pieces of 300. The rest were not asked about.', 'J10 L5: a token checked in part says so');

    /* J11 (leftovers item 1; the wallet's side, `flFromWords`, runs in tests/receive-keys.js 20) a paid invoice's ID: ASK THE MINT claims it with the words; not found yet, SEARCH FURTHER walks the
     * next 50,000, each time the person presses it, with the pasted ID and the span the answer named */
    const qid = '0000000000000000000000000000002a';
    const fromWords = [];
    fw.findLostPaste = () => Promise.resolve({ code: 'ln-in-quote-id', mint: MB, fix: { op: 'fromWords', ref: '' } });
    fw.findLostFromWords = (t, k) => { fromWords.push([t, k]); return Promise.resolve(k < 2 ? { code: 'ln-in-search-further', mint: MB, fix: { op: 'further', ref: String(k + 1) } }
      : { code: 'in-done', mint: MB, amount: 61, unit: 'sat' }); };
    b._fl = { path: 'receive', answers: { how: 'ln' }, began: 1 };
    b.flPasteGo(qid, 'receive');
    await tick(); await tick();
    const qc = fc[fc.length - 1];
    eq([qc.title, qc.pills.map((p) => p.label), fromWords.length], ['INVOICE ID', ['ASK THE MINT'], 0], 'J11 a pasted invoice ID: the question first, ASK THE MINT, nothing asked yet');
    qc.pills[0].tap();
    await tick(); await tick();
    const sf = fc[fc.length - 1];
    eq([sf.title, sf.pills.map((p) => p.label), fromWords], ['NOT FOUND YET', ['SEARCH FURTHER'], [[qid, 0]]], 'J11 not among the keys walked: SEARCH FURTHER');
    sf.pills[0].tap();
    await tick(); await tick();
    eq([fc[fc.length - 2].title, fc[fc.length - 1].title, fromWords[1]], ['CHECKING', 'NOT FOUND YET', [qid, 1]], 'J11 SEARCH FURTHER walks the next span');
    fc[fc.length - 1].pills[0].tap();
    await tick(); await tick();
    eq([fc[fc.length - 1].title, fromWords[2]], ['RECEIVED', [qid, 2]], 'J11 and once found it is collected: RECEIVED');
    eq(b.flSentSide({ code: 'ln-in-quote-id' }).code, 'sent-not-found', 'J11 for one who paid, an ID that names nothing here is NOT SENT FROM HERE');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
