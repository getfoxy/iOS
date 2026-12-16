'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* report-problem.js — REPORT A PROBLEM (Build 33): the details bundle (build/wallet/08q-problem.js, its one door to the
 * journal 08q-problem-journal.js), the screen (build/app/26x-report-problem.js) and the lists docs/PROBLEM-REPORTS.md
 * and the phone (Foxy/Debug/ProblemReports.swift) hold.
 *
 *     node tests/report-problem.js
 *
 *   1  the bundle from realistic fixtures (piles, an unclaimed receive, a paid Lightning send with its invoice and
 *      preimage, an ecash send with its token, a "did not go" row, a journal that lets through what it must not): every
 *      field on the allowlist, and none of the words' stand-ins, keys, secrets, signatures, tokens, invoices, preimages,
 *      unclaimed quote ids, balances, contacts or notes anywhere in it; what was pasted goes as references only
 *   2  the size cap (the journal cut nearest the payment first), the proof of work, and the collector's own check
 *      (`problemCheck`): an extra field, a secret's shape, a text not canonical are refused
 *   3  SEND sends the text built, byte for byte, and only that; the case code is kept with its date on the collector's yes,
 *      and not on a refusal
 *   4  the screen: HELP in MENU (MY SUPPORT REPORTS), the payment's REPORT A PROBLEM, FIND LOST MONEY's `openReportProblem`, recovery words
 *      refused before anything is made, WHAT'S SENT shows exactly the text SEND sends, the case code after
 *   5  docs/PROBLEM-REPORTS.md lists exactly the page's fields, and the phone's lists agree
 *
 * What runs here, through the public calls and the screen (so tools/affected-suites.js knows): the wallet's
 * problemSend, problemSendOnce (Build 34 audit H7: its wait), problemForbidden (audit H8: K.onchain), problemJournalWindow (PROBLEM_JOURNAL_AROUND_MS), problemRow, problemKind, problemJournalEntry (PROBLEM_JOURNAL_SNAP),
 * problemPasted, problemPath, problemAnswers, problemApp, problemCode (PROBLEM_CODE_CHARS, PROBLEM_CODE_RE), problemPow,
 * problemPowHolds, problemZeroBits (PROBLEM_POW_BITS), problemCanon, problemCheck (PROBLEM_FROM, PROBLEM_KINDS,
 * PROBLEM_PASTE_KINDS, PROBLEM_NOTES, PROBLEM_NEVER, PROBLEM_TEXT_MAX, PROBLEM_MAX_BYTES), problemQuoteRef, problemForbidden,
 * problemDirty, problemScrub, problemWalk, problemPieceWorth, problemDigits, problemPowSlice, problemSizeNow, problemYs, problemHex, problemInt, problemShort, problemOwn, problemInfo, problemLast,
 * problemCases (PROBLEM_KEY, PROBLEM_KEEP); the screen's openReportProblem, rpNow, rpSet, rpPreview, rpSend, rpBackStep,
 * rpFromTx, rpCaseList, rpAboutLine, rpNoteText, rpMenuRows, renderReportProblem (isReportProblem, rpView, rpTitle, rpSub,
 * rpAboutShown, rpAbout, rpDraft, rpBody, rpSize, rpCasesShown, rpCasesHead, rpCodeHead, rpPreviewCta, rpSendCta,
 * rpGoOpacity, rpBack, rpDone, txReportShown, txReport, txReportCta) and rpRefused (RP_REFUSED before the fix round).
 * The keeper's layout (2026-12-10): step 1 and NEXT, the review (rpReviewing, rpNoteHead, rpNoteShown, rpNoteNoneShown,
 * rpNotesShown, rpSeeSent, rpSeeSentCta), SEND from the review, and the main buttons at the bottom (data-rp-foot); MY SUPPORT
 * REPORTS (rpOpenList, rpListShown, rpCasesNone, rpCasesEmpty) runs in tests/report-replies.js.
 * The fix round (review M3, L2, L3): problemPrepare and problemReady; the free-text rules, the one recovery-words
 * detector wordsHeld (PROBLEM_WORDS, wordsReady, wordsPlain, wordsApart, WORDS_WINDOW, WORDS_DISTINCT, WORDS_TOTAL,
 * WORDS_NEAR, WORDS_NEAR_IN, WORDS_RUN, WORDS_FILLERS, WORDS_COMMON, WORDS_INVISIBLE, WORDS_LOOKALIKE, wordsSet, wordsPre,
 * wordsFill, wordsCommon; review R1; it replaced problemWordRun, problemWordSet, problemWordPre, PROBLEM_WORDS_MOST), the broken-up key search
 * problemKeyHidden (PROBLEM_KEY_SHAPES, PROBLEM_WIF; review R2), problemListed (review L-a), problemHexOut (PROBLEM_HEX_OUT), problemOwnHex (problemHexAdd,
 * problemTxWalk); the page's keys problemPageKeys (PROBLEM_KEY_FIELD, problemKeyWalk); problemClean; and problemCheck's
 * port of the collector, problemShortOk, problemNum, problemIsObj, problemOnly, problemHexLc, problemRowOk,
 * problemPastedOk, problemEntryValueOk, problemJournalOk, run over tests/fixtures/problem-vectors.json.
 *
 * Run `python3 tools/pack-index.py` first: this reads build/foxy-app.js and Web/foxy-wallet.js. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { loadReal, noBooks, openMenuSection } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 600000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (e) { return ''; } };

// ---- fixtures: what a real phone holds -------------------------------------------------------------------------------
const MINT = 'https://mint.minibits.cash/Bitcoin';
const KEYSET = '009a1f293253e41e';
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const SECRETS = ['407915bc212be61a77e3e6d2aeb4c727980bda51cd06a6afc29e2861768a7837', 'fe15109314e61d7756b0f8ee0f23a624acaa3f4e042f61433c728c7057b931be'];
const SIGS = ['02bc9097997d81afb2cc7346b5e4345a9346bd2a506eb7958598a72f0cf85163ea', '029e8e5050b890a7d6c0968db16bc1d5d5fa040ea1de284f6ec69d61299f671059'];
const PILE = SECRETS.map((s, i) => ({ id: KEYSET, amount: i ? 64 : 32, secret: s, C: SIGS[i] }));
const UNCLAIMED_Q = 'Q7xUnclaimedQuote0000aZ9kL2mN4pR';
const PAID_MELT_Q = 'MeltQuote9f3ca71e00000000000001';
const INVOICE = 'lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpuaztrnwngzn3kdzw5hydlzf03qdgm2hdq27cqv3agm2awhz5se903vruatfhq77w3ls4evs3ch9zw97j25emudupq63nyw24cg27h2rspfj9srp';
const INVOICE_HASH = '0001020304050607080900010203040506070809000102030405060708090102';
const PREIMAGE = 'a3f1'.repeat(16);
const CONTACT = 'Alice Wonderland';
const NOTE = 'rent for the flat';
const BALANCE = 777123;
const YS = ['02' + 'ab'.repeat(32), '03' + 'cd'.repeat(32)];
const STRANGE_WORDS = 'zoo zone zero youth young yellow year yard wrong write wrist wreck';
const OWN_TXID = 'c0ffee'.repeat(10) + 'c0ff';
const LOCK_KEY = '5c1d0b7e'.repeat(8);
const QUOTE_KEY = '9a7e3f21'.repeat(8);

const now = Math.floor(Date.now() / 1000);
const HISTORY = [
  // a receive made and not yet claimed: filed under its quote id
  { at: now - 60, dir: 'in', sats: 2100, feeSats: 0, settled: false, state: 'pending', hash: UNCLAIMED_Q, quote: UNCLAIMED_Q,
    bolt11: INVOICE, mint: MINT, memo: NOTE },
  // a Lightning payment, paid, with its invoice and proof
  { at: now - 3600, dir: 'out', sats: 250000, feeSats: 12, settled: true, state: 'success', hash: 'ln-out-1', quote: PAID_MELT_Q,
    bolt11: INVOICE, preimage: PREIMAGE, mint: MINT, memo: NOTE, to: CONTACT, contact: CONTACT, note: NOTE, balanceAfter: BALANCE },
  // ecash sent, with the token itself on the row (rows that can take it back keep it)
  { at: now - 7200, dir: 'out', sats: 96, feeSats: 0, settled: true, state: 'success', hash: 'ecash-out-1', fp: 'abcdefghij0123',
    token: 'TOKEN_PLACEHOLDER', mint: MINT, to: CONTACT },
  // a Lightning payment that did not go
  { at: now - 9000, dir: 'out', sats: 500, feeSats: 0, settled: false, state: 'failed', failed: true, didNotGo: true,
    hash: 'dng-' + PAID_MELT_Q, quote: PAID_MELT_Q, ys: YS, why: 'the mint said no', whyCode: 'refused', mint: MINT, bolt11: INVOICE },
];
// a journal that lets through what it must not (a balance, a rate, a secret, a token, an unclaimed quote id)
const journalOf = (token) => (opts) => ({
  v: 1, from: Date.now() - 1800000, to: Date.now(), b: 'be2bd8de', entries: [
    { i: 1, t: Date.now() - 5000, k: 'step', b: 'be2bd8de', op: 'melt', m: MINT, ys: YS, yn: 2, ks: [KEYSET], q: PAID_MELT_Q,
      rng: [{ k: KEYSET, s: 10, n: 3 }], bal: { sat: BALANCE }, rate: 91000, secret: SECRETS[0] },
    { i: 2, t: Date.now() - 4000, k: 'done', of: 1, ok: true, st: 200, ms: 812, state: 'PAID', pre: true, det: 'fine ' + token },
    { i: 3, t: Date.now() - 3000, k: 'tx', h: UNCLAIMED_Q, dir: 'in', amt: 2100, u: 'sat', m: MINT, set: false },
    { i: 4, t: Date.now() - 2000, k: 'snap', m: MINT, bal: { sat: BALANCE }, why: 'after', off: 0, whole: true, n: BALANCE },
    { i: 5, t: Date.now() - 1000, k: 'note', words: STRANGE_WORDS, C: SIGS[1] },
  ], asked: opts,
});

function pageWith(answer) {
  const sent = [];
  const steps = [];
  const ctx = loadReal({
    bridge: (w, m) => {
      // (Build 33 merge) the beta report's steps, kept to check REPORT A PROBLEM's (08j-diagnostics.js diagReportProblem); never answered
      if (m.action === 'betaStep') { steps.push(JSON.parse(JSON.stringify(m))); return; }
      if (m.action !== 'problemReport') return;
      sent.push(JSON.parse(JSON.stringify(m)));
      setTimeout(() => {
        if (m.op === 'info') w.FoxyWallet._scanResult(m.id, JSON.stringify({ build: '33', ios: '26', phone: 'iPhone17,1' }), null);
        else if (typeof answer.status === 'number') w.FoxyWallet._scanResult(m.id, String(answer.status), null);
        else w.FoxyWallet._scanResult(m.id, null, answer.error || 'no Tor');
      }, 0);
    },
  });
  noBooks(ctx, 'a fixture wallet');
  const W = ctx.W;
  const token = ctx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: PILE.map((p) => Object.assign({}, p)) });
  const rows = HISTORY.map((r) => (r.token ? Object.assign({}, r, { token }) : r));
  ctx.storage.setItem('foxy.cashu.log', JSON.stringify(rows));
  ctx.storage.setItem('foxy.cashu.proofs.' + MINT, JSON.stringify(PILE));
  ctx.storage.setItem('foxy.cashu.quotes', JSON.stringify([{ quote: UNCLAIMED_Q, amount: 2100, request: INVOICE }]));
  ctx.storage.setItem('foxy.contacts', JSON.stringify([{ name: CONTACT, handle: 'alice@example.com' }]));
  W.journalHelp = journalOf(token);
  return { ctx, W, sent, token, steps };
}

// everything that must never be in a bundle, as text
const NEVER = (token) => [
  ['a piece\'s secret', SECRETS[0]], ['another piece\'s secret', SECRETS[1]], ['a piece\'s signature', SIGS[0]], ['a signature', SIGS[1]],
  ['the token', token], ['a token\'s start', 'cashuB'], ['the invoice', INVOICE], ['an invoice\'s start', 'lnbc'],
  ['the preimage', PREIMAGE], ['the unclaimed quote id', UNCLAIMED_Q], ['the balance', String(BALANCE)], ['a contact', CONTACT],
  ['a contact\'s handle', 'alice@example.com'], ['a note the person typed', NOTE], ['recovery-like words', 'zoo zone zero'],
  ['a rate', '91000'], ['a field named bal', '"bal"'], ['a field named secret', '"secret"'], ['a field named words', '"words"'],
];

(async () => {
  // ---- 1: the bundle from realistic fixtures ----
  {
    const { ctx, W, sent, token } = pageWith({ status: 204 });
    ok(typeof W.problemBuild === 'function' && typeof W.problemSend === 'function' && typeof W.problemCheck === 'function',
      'the wallet has problemBuild, problemSend and problemCheck');
    // ASK FOXY's "Report a problem" chip (2026-12-10): from chat, no payment, and the collector's check takes it
    {
      const bc = await W.problemBuild({ text: 'the app froze', from: 'chat' });
      const oc = JSON.parse(bc.body);
      ok(oc.from === 'chat' && oc.payment === null && oc.path.length === 0 && Object.keys(oc.answers).length === 0 && W.problemCheck(bc.body) === '',
        'a report from the chat is marked from: chat, with no payment, and passes the collector\u2019s check', bc.body.slice(0, 200));
    }
    const all = [];
    for (const h of [UNCLAIMED_Q, 'ln-out-1', 'ecash-out-1', 'dng-' + PAID_MELT_Q, '']) {
      const b = await W.problemBuild({ text: 'it is stuck', from: h ? 'payment' : 'menu', historyRowId: h, pasted: token });
      all.push([h, b]);
      const o = JSON.parse(b.body);
      ok(W.problemCheck(b.body) === '', 'the bundle for "' + (h || 'menu') + '" passes the collector\'s check', W.problemCheck(b.body));
      for (const [what, s] of NEVER(token)) {
        ok(b.body.indexOf(s) < 0, 'no ' + what + ' in the bundle for "' + (h || 'menu') + '"');
      }
      ok(JSON.stringify(Object.keys(o).sort()) === JSON.stringify(['answers', 'app', 'case', 'from', 'journal', 'notes', 'pasted', 'path', 'payment', 'pow', 'rk', 'text', 'v']),
        'only the listed fields at the top', Object.keys(o).join(','));
      ok(/^FX-[0-9A-HJKMNP-TV-Z]{6}$/.test(o.case) && o.case === b.code, 'a case code of its one shape', o.case);
      ok(JSON.stringify(o.app) === '{"build":"33","ios":"26","lang":"en","page":"' + String(W.buildStamp).slice(0, 8) + '","phone":"iPhone17,1"}',
        'the app line: build, iOS, model, page, language', JSON.stringify(o.app));
    }
    const by = Object.fromEntries(all.map(([h, b]) => [h, JSON.parse(b.body)]));
    const un = by[UNCLAIMED_Q].payment;
    ok(un && !('h' in un) && !('q' in un) && /^[0-9a-f]{16}$/.test(un.qh), 'an unclaimed receive goes by its quote\'s reference, never its id', JSON.stringify(un));
    const ln = by['ln-out-1'].payment;
    ok(ln && ln.h === 'ln-out-1' && ln.q === PAID_MELT_Q && ln.ph === INVOICE_HASH && ln.pre === true && ln.k === 'ln'
      && ln.amt === 250000 && ln.fee === 12 && ln.m === MINT && ln.set === true,
    'a paid Lightning send: its hash, its quote, its payment hash, that a proof is held, amount, fee, mint', JSON.stringify(ln));
    ok(Object.keys(ln).every((k) => ['amt', 'dir', 'fail', 'fee', 'fp', 'h', 'k', 'ks', 'm', 'ph', 'pre', 'q', 'qh', 'set', 'st', 't', 'u', 'why', 'yn', 'ys'].indexOf(k) >= 0),
      'a payment holds only the listed fields', Object.keys(ln).join(','));
    const dng = by['dng-' + PAID_MELT_Q].payment;
    ok(dng && dng.k === 'dng' && JSON.stringify(dng.ys) === JSON.stringify(YS) && dng.why === 'refused' && dng.fail === true,
      'a "did not go" row: its kind, its pieces\' Ys, its fixed reason', JSON.stringify(dng));
    ok(by['ecash-out-1'].payment.fp === 'abcdefghij0123' && by['ecash-out-1'].payment.k === 'ecash', 'an ecash send: its fingerprint, never its token');
    ok(by[''].payment === null && by[''].from === 'menu', 'from MENU: no payment');
    // the journal, held to its help list again
    const j = by['ln-out-1'].journal;
    const fields = new Set([].concat(...j.entries.map((e) => Object.keys(e))));
    ok(['bal', 'rate', 'secret', 'words', 'C'].every((k) => !fields.has(k)), 'the journal\'s entries lose every field off the help list', [...fields].join(','));
    ok(!j.entries.some((e) => e.h === UNCLAIMED_Q), 'a journal entry naming an unclaimed quote id loses that field (this phone\'s own secrets are checked)');
    ok(j.entries.some((e) => e.k === 'step' && e.q === PAID_MELT_Q && JSON.stringify(e.ks) === JSON.stringify([KEYSET]) && JSON.stringify(e.rng) === JSON.stringify([{ k: KEYSET, n: 3, s: 10 }])),
      'the receipt\'s step keeps its quote, keysets and counter range');
    ok(by['ln-out-1'].notes.indexOf('removed') >= 0, 'and the bundle says something was left out', JSON.stringify(by['ln-out-1'].notes));
    ok(W.journalHelp && by['ln-out-1'].journal, 'the journal is asked through its help call');
    // pasted: references only
    const p = by[''].pasted;
    ok(p && p.kind === 'token' && p.m === MINT.replace(/\/+$/, '') && p.u === 'sat' && p.amt === 96 && p.yn === 2 && p.ys.length === 2
      && p.ys.every((y) => /^0[23][0-9a-f]{64}$/.test(y)), 'a pasted token goes as its mint, unit, amount and Ys', JSON.stringify(p));
    const pi = JSON.parse((await W.problemBuild({ pasted: INVOICE, from: 'findlost', path: ['q1.no', 'q2.receive', 'q3.lightning'], answers: { q1: 'no', how: 'lightning', 'Bad Key': 'x', long: 'y'.repeat(500) } })).body);
    ok(pi.pasted.kind === 'invoice' && pi.pasted.ph === INVOICE_HASH && pi.pasted.amt === 250000 && !('bolt11' in pi.pasted),
      'a pasted invoice goes as its payment hash and amount', JSON.stringify(pi.pasted));
    ok(JSON.stringify(pi.path) === '["q1.no","q2.receive","q3.lightning"]' && JSON.stringify(pi.answers) === '{"how":"lightning","q1":"no"}' && pi.from === 'findlost',
      'FIND LOST MONEY\'s path and answers, held to their shapes', JSON.stringify([pi.path, pi.answers]));
    // L3: 64 hex characters pasted go as a transaction id only when they are one of this phone's own; anything else could
    // be a private key, so its kind alone goes, and WHAT'S SENT says why
    const ptb = await W.problemBuild({ pasted: 'f'.repeat(64) });
    const pt = JSON.parse(ptb.body);
    ok(pt.pasted.kind === 'hex' && Object.keys(pt.pasted).length === 1 && ptb.body.indexOf('f'.repeat(64)) < 0 && pt.notes.indexOf('pasted.hex') >= 0,
      'pasted 64 hex characters that are no transaction of this phone: their kind alone, never the characters', JSON.stringify(pt.pasted));
    ctx.storage.setItem('foxy.txmeta', JSON.stringify({ 'chain-1': { txid: OWN_TXID + ':1' } }));
    const pown = JSON.parse((await W.problemBuild({ pasted: OWN_TXID })).body).pasted;
    ok(pown.kind === 'txid' && pown.txid === OWN_TXID, 'a pasted transaction id of this phone\'s own history goes as itself', JSON.stringify(pown));
    const pgiven = JSON.parse((await W.problemBuild({ pasted: { kind: 'hex', hex: LOCK_KEY } })).body);
    ok(pgiven.pasted.kind === 'hex' && JSON.stringify(pgiven).indexOf(LOCK_KEY) < 0, 'and FIND LOST MONEY\'s own reading of a key ({kind: hex}) never carries it', JSON.stringify(pgiven.pasted));
    const pgt = JSON.parse((await W.problemBuild({ pasted: { kind: 'txid', txid: LOCK_KEY } })).body);
    ok(pgt.pasted.kind === 'hex' && JSON.stringify(pgt).indexOf(LOCK_KEY) < 0, 'nor a caller\'s txid that is no transaction of this phone', JSON.stringify(pgt.pasted));
    // L3: the recovery-words check runs inside problemBuild, whatever screen called it: on the words and on every answer
    const ws = JSON.parse((await W.problemBuild({ text: 'my words: ' + STRANGE_WORDS })).body);
    ok(ws.text === '' && ws.notes.indexOf('removed') >= 0 && JSON.stringify(ws).indexOf('wrist') < 0, 'recovery words in the person\'s words are never sent, even past the screen', JSON.stringify(ws.text));
    const wa = JSON.parse((await W.problemBuild({ from: 'findlost', answers: { q1: 'no', what: STRANGE_WORDS } })).body);
    ok(!('what' in wa.answers) && wa.answers.q1 === 'no' && wa.notes.indexOf('removed') >= 0, 'nor in a FIND LOST MONEY answer', JSON.stringify(wa.answers));
    const half = STRANGE_WORDS.split(' ');
    const wsplit = JSON.parse((await W.problemBuild({ text: half.slice(0, 6).join(' '), from: 'findlost', answers: { rest: half.slice(6).join(' ') } })).body);
    ok(wsplit.text === '' && !('rest' in wsplit.answers), 'nor a phrase split between the words and an answer', JSON.stringify([wsplit.text, wsplit.answers]));
    const fine = JSON.parse((await W.problemBuild({ text: 'store recovery words on paper, steel, a password manager, never a photo' })).body);
    ok(/store recovery words/.test(fine.text), 'an ordinary sentence about words is kept');
    // L3: 64 hex characters typed in the words are taken out, unless this phone's own transaction or payment hash
    const hx = JSON.parse((await W.problemBuild({ text: 'key ' + LOCK_KEY + ' tx ' + OWN_TXID + ' hash ' + INVOICE_HASH, from: 'findlost', answers: { k: 'x' + LOCK_KEY.toUpperCase() } })).body);
    ok(hx.text.indexOf(LOCK_KEY) < 0 && hx.text.indexOf('(64 hex characters, not sent)') >= 0 && hx.text.indexOf(OWN_TXID) >= 0 && hx.text.indexOf(INVOICE_HASH) >= 0
      && JSON.stringify(hx.answers).toLowerCase().indexOf(LOCK_KEY) < 0, 'a key typed in the words or an answer is taken out; the phone\'s own transaction and payment hash stay', JSON.stringify([hx.text, hx.answers]));
    // R1 (review 2026-12-10): one detector (08q-problem-words.js `wordsHeld`) on the words, each answer and all of them
    // joined; the reviewer's attacks (scratchpad rv-attack.js), each one now kept out of the bundle
    {
      const S = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');
      const FW = (x) => [...x].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');
      const NUMS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
      const R1 = {
        'eleven of twelve (a word twice)': { text: S.slice(0, 11).join(' ') },
        'eleven of twelve different words': { text: STRANGE_WORDS.split(' ').slice(0, 11).join(' ') },
        'groups joined by "and" and "plus"': { text: S.slice(0, 4).join(' ') + ' and ' + S.slice(4, 8).join(' ') + ' plus ' + S.slice(8).join(' ') },
        'a grid, "Row 1:"': { text: [0, 4, 8].map((k, i) => 'Row ' + (i + 1) + ': ' + S.slice(k, k + 4).join(' ')).join('\n') },
        'numbers spelt out': { text: S.map((x, i) => NUMS[i] + ' ' + x).join(' ') },
        'numbered "1)"': { text: S.map((x, i) => (i + 1) + ') ' + x).join(' ') },
        'commas, no spaces': { text: S.join(',') },
        'run together': { text: 'my words ' + S.join('') },
        'CamelCase': { text: S.map((x) => x[0].toUpperCase() + x.slice(1)).join('') },
        'a zero-width space between': { text: S.join('​') },
        'a zero-width space inside each word': { text: S.map((x) => x[0] + '​' + x.slice(1)).join(' ') },
        'a soft hyphen inside each word': { text: S.map((x) => x.slice(0, 2) + '­' + x.slice(2)).join(' ') },
        'no-break spaces': { text: S.join(' ') },
        'full-width letters': { text: S.map(FW).join(' ') },
        'Cyrillic letters that look Latin': { text: S.map((x) => x.replace(/a/g, 'а').replace(/e/g, 'е').replace(/o/g, 'о')).join(' ') },
        'accents': { text: S.map((x) => x.replace(/e/g, 'é')).join(' ') },
        'split between the words and an answer': { text: S.slice(0, 6).join(' '), answers: { how: S.slice(6).join(' ') } },
        'split over three answers': { from: 'findlost', answers: { a1: S.slice(0, 4).join(' '), a2: S.slice(4, 8).join(' '), a3: S.slice(8).join(' ') } },
        'split over answers with other words at the joins': { text: 'hello', from: 'findlost', answers: { a: S.slice(0, 6).join(' ') + ' xq', b: 'zz ' + S.slice(6).join(' ') } },
      };
      // each the bundle's own detector refuses (fast); the ones that need the bundle's joining are built whole
      for (const [k, o] of Object.entries(R1)) {
        if (!o.answers && k !== 'eleven of twelve (a word twice)') { ok(W.wordsHeld(o.text) === true, 'R1: recovery words never sent: ' + k); continue; }
        const b = JSON.parse((await W.problemBuild(o)).body);
        const free = (b.text + ' ' + Object.values(b.answers).join(' ')).toLowerCase();
        const left = S.concat(STRANGE_WORDS.split(' ')).filter((x) => free.indexOf(x) >= 0);
        ok(left.length <= 1 && b.notes.indexOf('removed') >= 0, 'R1: recovery words never sent: ' + k, JSON.stringify([b.text, b.answers]));
      }
      // ordinary words are kept, and the chat's questions and the repo's own docs are not taken for words
      const kept = JSON.parse((await W.problemBuild({ text: 'I sent 2,000 sats to a friend and the payment never arrived. It said PAID, then my balance went down twice. What happened?', from: 'findlost', answers: { what: 'the money left my phone but never came back' } })).body);
      ok(kept.text === 'I sent 2,000 sats to a friend and the payment never arrived. It said PAID, then my balance went down twice. What happened?'
        && kept.answers.what === 'the money left my phone but never came back', 'R1: an ordinary report is sent whole', JSON.stringify([kept.text, kept.answers]));
      const CQ = JSON.parse(read('tests/fixtures/chat-questions.json')).questions;
      const cqHeld = CQ.filter((q) => W.wordsHeld(q));
      ok(CQ.length > 500 && cqHeld.length === 0, 'R1: none of the help chat\'s ' + CQ.length + ' questions is taken for recovery words', cqHeld.join(' | '));
      const sentences = [];
      for (const f of fs.readdirSync(path.join(ROOT, 'docs')).filter((x) => x.endsWith('.md'))) {
        for (const para of read('docs/' + f).split(/\n\s*\n/)) {
          for (const t of para.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)) if (t.length >= 20 && t.length <= 600 && /[a-z]{3}/.test(t)) sentences.push(t);
        }
      }
      const sHeld = sentences.filter((t) => W.wordsHeld(t));
      ok(sentences.length > 2000 && sHeld.length / sentences.length < 0.003, 'R1: fewer than 3 in 1,000 sentences of the docs are taken for words: ' + sHeld.length + ' of ' + sentences.length, sHeld.slice(0, 3).join(' | '));
    }
    // R2 (review 2026-12-10): a key broken up is found again over the free texts joined and made plain; none of them goes,
    // and WHAT'S SENT says it could be a key. The phone's own transaction id, broken up the same way, is kept.
    {
      const FW = (x) => [...x].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');
      const R2 = {
        'in groups of eight': { text: 'my key ' + LOCK_KEY.match(/.{8}/g).join(' ') },
        'over two lines': { text: 'my key ' + LOCK_KEY.slice(0, 32) + '\n' + LOCK_KEY.slice(32) },
        'with colons': { text: LOCK_KEY.match(/.{2}/g).join(':') },
        'with dashes and underscores': { text: LOCK_KEY.slice(0, 20) + '-' + LOCK_KEY.slice(20, 40) + '_' + LOCK_KEY.slice(40) },
        'a zero-width space inside': { text: LOCK_KEY.slice(0, 30) + '​' + LOCK_KEY.slice(30) },
        'full-width digits': { text: FW(LOCK_KEY) },
        '0x and groups': { text: '0x ' + LOCK_KEY.match(/.{16}/g).join(' ') },
        'split over two answers': { from: 'findlost', answers: { a: LOCK_KEY.slice(0, 32), b: LOCK_KEY.slice(32) } },
        'split between the words and an answer': { text: LOCK_KEY.slice(0, 40), answers: { a: LOCK_KEY.slice(40) } },
      };
      for (const [k, o] of Object.entries(R2)) {
        const built = await W.problemBuild(o);
        const b = JSON.parse(built.body);
        const flat = built.body.toLowerCase().replace(/[^0-9a-f]/g, '');
        ok(flat.indexOf(LOCK_KEY.slice(8, 56)) < 0 && b.text === '' && Object.keys(b.answers).length === 0 && b.notes.indexOf('pasted.hex') >= 0,
          'R2: a key broken up is not sent, and WHAT\'S SENT says it could be a key: ' + k, JSON.stringify([b.text, b.answers, b.notes]));
      }
      const shapes = {
        'a Nostr secret in groups': 'nsec1' + 'qy2s'.repeat(15).match(/.{6}/g).join(' '),
        'a WIF private key': 'is this mine 5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ ?',
        'a compressed WIF private key': 'KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn',
        'an extended private key over two lines': 'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2\nnRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi',
      };
      for (const [k, t] of Object.entries(shapes)) {
        const b = JSON.parse((await W.problemBuild({ text: t })).body);
        ok(b.text === '' && b.notes.indexOf('removed') >= 0, 'R2: not sent: ' + k, JSON.stringify([b.text, b.notes]));
      }
      const own = JSON.parse((await W.problemBuild({ text: 'my transaction ' + OWN_TXID.match(/.{16}/g).join(' ') + ' is stuck' })).body);
      ok(/is stuck/.test(own.text) && own.notes.indexOf('pasted.hex') < 0, 'R2: this phone\'s own transaction id, in groups, is kept', JSON.stringify(own.text));
    }
    // L3: problemForbidden holds the private keys the page keeps (an old lock key row, a NUT-20 quote key)
    ctx.storage.setItem('foxy.req.lockkeys', JSON.stringify({ 'req-1': { key: LOCK_KEY, at: 1 } }));
    ctx.storage.setItem('foxy.cashu.quotes', JSON.stringify([{ quote: UNCLAIMED_Q, amount: 2100, request: INVOICE, privkey: QUOTE_KEY, pubkey: '02' + 'ab'.repeat(32) }]));
    const keepJH = W.journalHelp;
    W.journalHelp = () => ({ v: 1, from: 0, to: 0, b: 'be2bd8de', entries: [{ i: 1, t: Date.now(), k: 'note', det: 'lock ' + LOCK_KEY }, { i: 2, t: Date.now(), k: 'note', det: 'quote ' + QUOTE_KEY }, { i: 3, t: Date.now(), k: 'net', det: 'fine' }] });
    const fk = await W.problemBuild({ historyRowId: 'ln-out-1' });
    W.journalHelp = keepJH;
    ok(fk.body.indexOf(LOCK_KEY) < 0 && fk.body.indexOf(QUOTE_KEY) < 0 && /"fine"/.test(fk.body), 'a private key the page holds is dropped wherever it shows up (problemForbidden)');
    // (outside audit #2, H8) an invoice made ready ahead (its outputs' secrets and blinding factors), the till's outbox and a
    // swap between the units: their secret values are dropped wherever they show up; a mint's address, a keyset id, a quote id
    // and the person's own payment hash are not (review of r2)
    {
      const PREP_SECRET = 'a1'.repeat(32), PREP_R = 'b2'.repeat(32), TILL_SECRET = 'e4'.repeat(32), SWAP_C = '02' + 'c3'.repeat(32);
      const KS = '009a1f293253e41e', QID = 'prepQuote_0123456789abcdef';
      ctx.storage.setItem('foxy.cashu.prep.0011223344556677', JSON.stringify({ v: 1, quote: QID, mint: 'https://mint.example.org', outs: [{ a: 2, s: PREP_SECRET, r: PREP_R }] }));
      ctx.storage.setItem('foxy.till.outbox', JSON.stringify([{ proofs: [{ id: KS, amount: 2, secret: TILL_SECRET, C: '02' + 'd'.repeat(64) }], amount: 2, passId: 'p1' }]));
      ctx.storage.setItem('foxy.cashu.unitswap', JSON.stringify([{ quote: 'swapQuote_00aa11bb22cc33dd', proofs: [{ id: KS, C: SWAP_C }] }]));
      const all = [PREP_SECRET, PREP_R, TILL_SECRET, SWAP_C];
      W.journalHelp = () => ({ v: 1, from: 0, to: 0, b: 'be2bd8de', entries: all.map((x, i) => ({ i: i + 1, t: Date.now(), k: 'note', det: 'saw ' + x }))
        .concat([{ i: 9, t: Date.now(), k: 'net', det: 'fine https://mint.example.org ' + QID }, { i: 10, t: Date.now(), k: 'step', b: 'be2bd8de', op: 'swap', ks: [KS], rng: [{ k: KS, s: 10, n: 3 }] }]) });
      const h8 = await W.problemBuild({ historyRowId: 'ln-out-1' });
      W.journalHelp = keepJH;
      const h8o = JSON.parse(h8.body);
      const step = h8o.journal && h8o.journal.entries.find((e) => e.k === 'step');
      ok(all.every((x) => h8.body.indexOf(x) < 0) && /fine https:\/\/mint\.example\.org/.test(h8.body) && h8.body.indexOf(QID) >= 0
        && !!step && JSON.stringify(step.ks) === JSON.stringify([KS]),
        'outside audit #2 H8: secrets and blinding factors of an invoice made ready, the till\'s outbox and a unit swap are dropped; a mint address, a quote id and keyset ids stay',
        JSON.stringify({ leaked: all.filter((x) => h8.body.indexOf(x) >= 0), step }));
      ['foxy.cashu.prep.0011223344556677', 'foxy.till.outbox', 'foxy.cashu.unitswap'].forEach((k) => ctx.storage.removeItem(k));
    }
    // (review of r2) a report about a till sale still waiting in the outbox keeps its payment hash and its journal's keyset ids
    {
      const MINT = 'https://mint.minibits.cash/Bitcoin', KS = '009a1f293253e41e', H = 'ab'.repeat(32);
      const keepLog = ctx.storage.getItem('foxy.cashu.log');
      const sale = (withOutbox) => {
        ctx.storage.setItem('foxy.cashu.log', JSON.stringify([{ at: Math.floor(Date.now() / 1000) - 60, dir: 'in', sats: 2100, settled: true, state: 'paid', hash: H, mint: MINT, till: true }]));
        if (withOutbox) ctx.storage.setItem('foxy.till.outbox', JSON.stringify([{ proofs: [{ id: KS, amount: 2, secret: 'c'.repeat(64), C: '02' + 'd'.repeat(64) }], mint: MINT, unit: 'sat', amount: 2, to: 'x', passId: 'p1', hash: H }]));
        else ctx.storage.removeItem('foxy.till.outbox');
        W.journalHelp = () => ({ v: 1, from: Date.now() - 1000000, to: Date.now(), b: 'be2bd8de', entries: [
          { i: 1, t: Date.now() - 5000, k: 'step', b: 'be2bd8de', op: 'swap', m: MINT, ks: [KS], q: 'q1', rng: [{ k: KS, s: 10, n: 3 }], g: 'abc', try: 1 },
          { i: 2, t: Date.now() - 4000, k: 'done', of: 1, ok: true, st: 200, ms: 812 }] });
        return W.problemBuild({ text: 'the till sale did not arrive', historyRowId: H }).then((b) => { W.journalHelp = keepJH; return JSON.parse(b.body); });
      };
      const plain = await sale(false), held = await sale(true);
      const view = (o) => { const j = o.journal && o.journal.entries[0]; return JSON.stringify({ h: o.payment && o.payment.h, ks: j && j.ks, rng: j && j.rng, n: o.notes }); };
      ok(view(held) === view(plain) && held.payment && held.payment.h === H && held.journal && JSON.stringify(held.journal.entries[0].ks) === JSON.stringify([KS]),
        'review of r2: a pending till outbox row leaves the report about that sale as it was (its hash, keyset ids, no "removed")', view(held) + ' vs ' + view(plain));
      ctx.storage.removeItem('foxy.till.outbox');
      if (keepLog === null) ctx.storage.removeItem('foxy.cashu.log'); else ctx.storage.setItem('foxy.cashu.log', keepLog);
    }
    // L2: U+FFFD and control characters are made to pass the collector's rules before anything is shown
    W.journalHelp = () => ({ v: 1, from: 0, to: 0, b: 'be2bd8de', entries: [{ i: 1, t: Date.now(), k: 'net', det: 'mint said \uFFFD\u0001', rng: [{ k: 'a\u0002b', s: 1, n: 1 }] }] });
    const ff = await W.problemBuild({ text: 'it said \uFFFD here\nand\tthere\u0003' });
    W.journalHelp = keepJH;
    const ffo = JSON.parse(ff.body);
    ok(W.problemCheck(ff.body) === '' && ff.body.indexOf('\uFFFD') < 0 && !/\\u000[0-9a-f]|\\u001/.test(ff.body.replace(/\\u000[9a]/g, '')),
      'U+FFFD and control characters are cleaned out of every string, so the collector takes it', ff.body.slice(0, 300));
    ok(ffo.text === 'it said   here\nand\tthere' || ffo.text === 'it said   here\nand\tthere ', 'the person\'s line breaks and tabs stay', JSON.stringify(ffo.text));
    const po = JSON.parse((await W.problemBuild({ pasted: 'my words are ' + STRANGE_WORDS })).body);
    ok(po.pasted.kind === 'other' && Object.keys(po.pasted).length === 1 && JSON.stringify(po).indexOf('zoo') < 0, 'anything else pasted: its kind alone');
    // the person's own words with a token in them: left out
    const tt = JSON.parse((await W.problemBuild({ text: 'here it is ' + token })).body);
    ok(tt.text === '' && tt.notes.indexOf('removed') >= 0, 'the person\'s words holding a token are left out, and the bundle says so');
    // no journal in this build: said
    delete W.journalHelp;
    const nj = JSON.parse((await W.problemBuild({ historyRowId: 'ln-out-1' })).body);
    ok(nj.journal === null && nj.notes.indexOf('journal.none') >= 0, 'no journal in the build: none sent, and the bundle says so');
    ok(sent.filter((m) => m.op === 'send').length === 0, 'nothing was sent while reports were only made');

    // ---- 2: the size cap, the proof of work, the collector's check ----
    W.journalHelp = () => ({ v: 1, from: 0, to: 0, b: 'be2bd8de', entries: Array.from({ length: 3000 }, (_, i) => ({ i, t: Date.now() - (3000 - i) * 1000, k: 'net', m: MINT, p: 'swap', st: 0, ms: 10001, err: 'x'.repeat(60) })) });
    const big = await W.problemBuild({ historyRowId: 'ln-out-1' });
    const bo = JSON.parse(big.body);
    ok(Buffer.byteLength(big.body) <= 65536 && bo.notes.indexOf('journal.cut') >= 0 && bo.journal.entries.length > 50,
      'a long journal is cut to fit 64 KB, and the bundle says so', Buffer.byteLength(big.body) + ' bytes, ' + bo.journal.entries.length + ' entries');
    ok(bo.journal.entries.every((e, i, a) => i === 0 || a[i - 1].i < e.i), 'what is kept is in the journal\'s own order');
    const crypto = require('crypto');
    const bits = (h) => { let n = 0; for (const b of h) { if (b === 0) { n += 8; continue; } let x = b; while (!(x & 0x80)) { n++; x <<= 1; } break; } return n; };
    ok(bits(crypto.createHash('sha256').update('foxy-problem-1:' + bo.case + ':' + bo.pow).digest()) >= 20, 'the proof of work holds over the case code, 20 bits');
    const edit = (f) => { const o = JSON.parse(big.body); f(o); return JSON.stringify(o, Object.keys(o).sort()); };
    const canon = (v) => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v);
    const with_ = (f) => { const o = JSON.parse(big.body); f(o); return canon(o); };
    ok(W.problemCheck(with_((o) => { o.balance = 5; })) === 'keys', 'the check refuses an extra field');
    ok(W.problemCheck(with_((o) => { o.payment.token = 'x'; })) === 'value', 'and an extra field in the payment');
    ok(W.problemCheck(with_((o) => { o.journal.entries[0].bal = 5; })) === 'value', 'and an extra field in a journal entry');
    ok(W.problemCheck(with_((o) => { o.text = 'see ' + token; })) === 'secret', 'and a token anywhere');
    ok(W.problemCheck(with_((o) => { o.pow = '0'; })) === 'pow', 'and a proof of work that does not hold');
    const keepJ = W.journalHelp; delete W.journalHelp;
    const small = (await W.problemBuild({ text: 'x' })).body;
    W.journalHelp = keepJ;
    ok(W.problemCheck(JSON.stringify(JSON.parse(small), null, 1)) === 'json', 'and a text that is not the canonical one');
    ok(W.problemCheck('x'.repeat(70000)) === 'size', 'and more than 64 KB');
    // L2: the collector's own vectors (FoxyBeta server/test/fixtures/problem-vectors.json, the same file): the same answers
    const VEC = JSON.parse(read('tests/fixtures/problem-vectors.json') || '[]');
    const wrong = VEC.filter((v) => W.problemCheck(v.body) !== v.reason).map((v) => v.name + ': ' + W.problemCheck(v.body) + ' not ' + JSON.stringify(v.reason));
    ok(VEC.length >= 20 && wrong.length === 0, 'the page answers every one of the collector\'s ' + VEC.length + ' test vectors as the collector does', wrong.join(' | '));
    // L-a: a list holding a listed word is no word, in the check (the vectors above) and in the build
    const fromList = JSON.parse((await W.problemBuild({ text: 'a', from: ['findlost'] })).body).from;
    ok(fromList === 'menu', 'a "from" that is a list is taken as MENU, never sent as a list', fromList);
    // the proof of work starts ahead (problemPrepare), and a build takes it once
    W.problemPrepare();
    const p1 = await W.problemBuild({ text: 'a' });
    const p2 = await W.problemBuild({ text: 'a' });
    ok(p1.code !== p2.code && W.problemCheck(p1.body) === '' && W.problemCheck(p2.body) === '', 'a prepared case code is used once, never twice');
    void edit;

    // ---- 3: SEND sends the text built, byte for byte ----
    const b = await W.problemBuild({ text: 'stuck', historyRowId: 'ln-out-1' });
    let threw = '';
    try { await W.problemSend(b.body.replace('stuck', 'STUCK')); } catch (e) { threw = String(e.message); }
    ok(/not the report shown/.test(threw), 'a text other than the one built is refused', threw);
    sent.length = 0;
    const got = await W.problemSend(b.body);
    const s = sent.filter((m) => m.op === 'send');
    ok(s.length === 1 && s[0].body === b.body, 'SEND hands the phone the exact text built', s.length + ' sends');
    ok(got.code === b.code && W.problemCases().some((c) => c.c === b.code && Math.abs(c.t - Date.now() / 1000) < 60),
      'the case code is kept with its date', JSON.stringify(W.problemCases()));
    threw = '';
    try { await W.problemSend(b.body); } catch (e) { threw = String(e.message); }
    ok(/not the report shown/.test(threw), 'and it is not sent twice');
  }
  // (Build 33 merge; b33/receive-keys review L4) an invoice's own row (NOT PAID YET) goes with its payment hash only: never its
  // inv- hash, nor its quote id, nor a reference made from either
  {
    const { W, ctx } = pageWith({ status: 201 });
    const PH = 'c4'.repeat(32), INV_Q = 'invquote' + 'z'.repeat(24), INV_H = 'inv-' + 'd7'.repeat(16);
    const log = JSON.parse(ctx.storage.getItem('foxy.cashu.log'));
    log.unshift({ at: now - 30, dir: 'in', sats: 0, amount: 0, asked: 3000, feeSats: 0, settled: false, state: 'pending', invoice: 'waiting',
      hash: INV_H, quote: INV_Q, payHash: PH, mint: MINT });
    ctx.storage.setItem('foxy.cashu.log', JSON.stringify(log));
    const b = await W.problemBuild({ text: 'not paid yet', historyRowId: INV_H });
    const pay = JSON.parse(b.body).payment || {};
    ok(pay.ph === PH && !('h' in pay) && !('q' in pay) && !('qh' in pay) && b.body.indexOf(INV_H) < 0 && b.body.indexOf(INV_Q) < 0,
      'an invoice\u2019s own row: its payment hash, and no inv- hash, quote or reference', JSON.stringify(pay));
  }
  // (review of b33/ux1, L3) SEND pressed again while the first send is out: the same send, one post
  {
    const { W, sent } = pageWith({ status: 201 });
    const b = await W.problemBuild({ text: 'twice' });
    sent.length = 0;
    const p1 = W.problemSend(b.body), p2 = W.problemSend(b.body);
    const [g1, g2] = await Promise.all([p1, p2]);
    ok(p1 === p2 && sent.filter((m) => m.op === 'send').length === 1 && g1.code === b.code && g2.code === b.code,
      'a second SEND while the first is out posts nothing more', sent.filter((m) => m.op === 'send').length + ' sends');
  }
  // (Build 33 merge) each send says how it ended to the beta reports (help.report: ok, or failed with the collector's status), and
  // nothing of the report: no case code, no words
  const helpSteps = (steps) => steps.filter((m) => m.step === 'help.report');
  const bareStep = (m) => Object.keys(m).filter((k) => ['action', 'id', 'w', 'wg', 'dl', 'step', 'ms', 'outcome', 'code'].indexOf(k) < 0).length === 0;
  {
    const { W, steps } = pageWith({ status: 201 });
    const b = await W.problemBuild({ text: 'beta ok' });
    await W.problemSend(b.body);
    const h = helpSteps(steps);
    ok(h.length === 1 && h[0].outcome === 'ok' && !h[0].code && bareStep(h[0]) && JSON.stringify(h[0]).indexOf(b.code) < 0,
      'a report sent: one help.report step, ok, and nothing of the report', JSON.stringify(steps));
  }
  {
    const { W, steps } = pageWith({ status: 400 });
    const b = await W.problemBuild({ text: 'refused' });
    let threw = '';
    try { await W.problemSend(b.body); } catch (e) { threw = String(e.message); }
    ok(/did not take/.test(threw) && W.problemCases().length === 0, 'a refusal: said, and no case code kept', threw);
    const h = helpSteps(steps);
    ok(h.length === 1 && h[0].outcome === 'failed' && h[0].code === 'http.400' && bareStep(h[0]), 'a refusal: help.report failed, http.400', JSON.stringify(steps));
  }
  {
    const { W, steps } = pageWith({ error: 'Tor is not running.' });
    const b = await W.problemBuild({ text: 'no tor' });
    let threw = '';
    try { await W.problemSend(b.body); } catch (e) { threw = String(e.message); }
    ok(/Tor/.test(threw) && W.problemCases().length === 0, 'no Tor: said, nothing kept', threw);
    const h = helpSteps(steps);
    ok(h.length === 1 && h[0].outcome === 'failed' && !h[0].code, 'no Tor: help.report failed, with no code', JSON.stringify(steps));
  }

  // ---- 4: the screen ----
  const page = buildPage();
  const { w, errors } = mount(page);
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  const initial = Object.assign({}, A.state);
  let toasts = [];
  A.toast = (msg) => { toasts.push(String(msg)); };
  const V = () => A.renderVals();
  const settle = async () => { for (let i = 0; i < 10; i++) await wait(15); };
  /* The report the stub builds carries the draft as its text, with a quoted word and markup after it (shown as text, never
   * drawn); `BODY` is the last one built. (Review of b33/ux1, M1: the review shows the note from the report, so the stub's
   * text follows the draft as the real wallet's does.) */
  let BODY = '';
  const bodyOf = (text) => JSON.stringify({ answers: {}, app: { build: '33' }, case: 'FX-7K3Q9M', text: text ? text + ' & a "quoted" word <b>x</b>' : '', v: 1 });
  const W = stubWallet();
  W.built = []; W.sentBodies = [];
  W.problemBuild = (o) => { W.built.push(o); BODY = bodyOf(o.text); return Promise.resolve({ body: BODY, code: 'FX-7K3Q9M', notes: ['journal.none'], bytes: BODY.length }); };
  W.problemSend = (body) => { W.sentBodies.push(body); return Promise.resolve({ code: 'FX-7K3Q9M' }); };
  W.problemCases = () => [{ c: 'FX-AB12CD', t: 1765238400 }];
  w.FoxyWallet = W;
  A.setState(Object.assign({}, initial, { walletLive: true, balSats: 50000, livePrice: 80000, satUsd: 80000 / 1e8,
    screen: 'home', stack: [], open0: true, till: null, history: [] }));
  await settle();
  await openMenuSection(A, 'HELP');
  // (Build 34, PLAN chat-help-2026-12-10) HELP holds FIND LOST MONEY and REPORT A PROBLEM, both into ASK FOXY; MY SUPPORT
  // REPORTS left the menu (the chat keeps the reports: tests/help-flows.js)
  ok(V().menuItems.some((m) => m.label === 'REPORT A PROBLEM') && !V().menuItems.some((m) => m.label === 'MY SUPPORT REPORTS'),
    'MENU\'s HELP has REPORT A PROBLEM, and no MY SUPPORT REPORTS', V().menuItems.map((m) => m.label).join(', '));
  /* (Build 34) Reports are made in ASK FOXY now (26x-help-flows.js `hxReportStart`, tests/help-flows.js). Build 33's own screen,
   * still in the code (where the chat is not), is driven here directly: the chat's door taken away on this instance. */
  A.hxReportStart = null;
  A.openReportProblem({ from: 'menu' });
  await settle();
  ok(A.state.screen === 'reportProblem' && V().rpTitle === 'REPORT A PROBLEM' && V().rpWriting, 'it opens REPORT A PROBLEM');
  // (the keeper's layout, 2026-12-10) step 1 is the note and NEXT; the reports sent are on MY SUPPORT REPORTS, not here
  ok(V().rpCases.length === 0 && V().rpPreviewCta === 'NEXT' && !w.document.querySelector('[data-rp-list]'), 'step 1: What happened? and NEXT, no list of reports', JSON.stringify(V().rpCases));
  const foot = () => w.document.querySelector('[data-rp-foot]');
  const inFoot = (text) => !!foot() && [...foot().querySelectorAll('[role="button"]')].some((b) => b.textContent.trim() === text);
  ok(inFoot('NEXT') && foot().parentNode.lastElementChild === foot(), 'NEXT sits at the bottom of the screen, under the scrolling part');
  V().rpType({ target: { value: 'my words are ' + STRANGE_WORDS } });
  await settle();
  V().rpPreview();
  await settle();
  ok(W.built.length === 0 && A.rpNow().view === 'write' && toasts.some((t) => /recovery words/.test(t)), 'recovery words are refused before anything is made', toasts.join(' | '));
  V().rpType({ target: { value: 'the payment never arrived' } });
  await settle();
  V().rpPreview();
  await settle();
  ok(W.built.length === 1 && W.built[0].text === 'the payment never arrived' && W.built[0].from === 'menu', 'NEXT makes the report from the words', JSON.stringify(W.built[0]));
  ok(V().rpReviewing && !V().rpPreviewing && V().rpTitle === 'REPORT A PROBLEM', 'step 2: one review screen');
  const noteShown = w.document.querySelector('[data-rp-note]');
  ok(noteShown && /the payment never arrived/.test(noteShown.textContent) && V().rpNotes.some((n) => /journal/.test(n.text))
    && !!w.document.querySelector('[data-rp-notes]'), 'the review shows the note and what was left out, all at once', noteShown ? noteShown.textContent : 'none');
  ok(inFoot('SEND') && inFoot('SEE WHAT IS SENT') && !w.document.querySelector('[data-rp-body]')
    && foot().querySelector('[data-rp-see-sent]').nextElementSibling.textContent.trim() === 'SEND',
    'SEND at the bottom, SEE WHAT IS SENT just above it; the full text not yet shown');
  V().rpSeeSent();
  await settle();
  ok(W.built.length === 1 && V().rpTitle === "WHAT'S SENT" && V().rpPreviewing, 'SEE WHAT IS SENT opens WHAT\'S SENT, the same report, not made again');
  const shown = w.document.querySelector('[data-rp-body]');
  ok(shown && shown.textContent === BODY, 'WHAT\'S SENT shows the exact text, every character', shown ? shown.textContent : 'nothing drawn');
  ok(V().rpNotes.some((n) => /journal/.test(n.text)), 'and what was left out, in words');
  V().rpBack();
  await settle();
  ok(A.rpNow().view === 'review' && W.sentBodies.length === 0, 'back from WHAT\'S SENT is the review, nothing sent');
  V().rpBack();
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().view === 'write' && W.sentBodies.length === 0, 'back from the review is the words again, nothing sent');
  V().rpType({ target: { value: '' } });
  await settle();
  V().rpPreview();
  await settle();
  ok(V().rpReviewing && W.built[W.built.length - 1].text === '' && V().rpNote === '' && V().rpNoteNoneShown && V().rpNoteNone === 'No note.', 'the note can be skipped: NEXT with no words, the review says No note.');
  // (review of b33/ux1, M1) the review's note is the one that goes, never the draft: the wallet took out a quote id and a
  // 64-hex string (its text '[removed] tail', or nothing at all), and the review says what was left out
  {
    const keep = W.problemBuild;
    const HEX = 'cd'.repeat(32), QID = 'q' + 'Zx9'.repeat(8);
    const drafts = [];
    const builtAs = (text, notes) => (o) => { drafts.push(o.text); W.built.push(o); BODY = JSON.stringify({ answers: {}, case: 'FX-7K3Q9M', text, v: 1 });
      return Promise.resolve({ body: BODY, code: 'FX-7K3Q9M', notes, bytes: BODY.length }); };
    for (const [text, notes, name] of [['[removed] tail', ['removed'], 'a 64-hex string taken out'], ['', ['removed'], 'the whole note taken out'],
      ['[removed] tail', [], 'taken out with no line from the wallet']]) {
      A.rpBackStep(); await settle();
      W.problemBuild = builtAs(text, notes);
      V().rpType({ target: { value: 'my quote ' + QID + ' and ' + HEX + ' tail' } });
      await settle();
      V().rpPreview();
      await settle();
      const drawn = w.document.querySelector('[data-rp-note]');
      ok(V().rpReviewing && V().rpNote === JSON.parse(BODY).text && V().rpNoteShown === !!text && V().rpNoteNoneShown === !text
        && drawn && drawn.textContent.indexOf(HEX) < 0 && drawn.textContent.indexOf(QID) < 0
        && V().rpNotes.filter((n) => /was left out/.test(n.text)).length === 1,
        'the review shows the note that is sent, and says something was left out: ' + name, JSON.stringify({ note: V().rpNote, notes: V().rpNotes }));
    }
    W.problemBuild = keep;
    A.rpBackStep(); await settle();
    V().rpType({ target: { value: '' } });
    await settle();
    V().rpPreview();
    await settle();
  }
  V().rpSeeSent();
  await settle();
  // (the stub's text follows the draft now: the text WHAT'S SENT shows at this moment)
  const shownNow = (w.document.querySelector('[data-rp-body]') || {}).textContent;
  V().rpSend();
  await settle();
  ok(W.sentBodies.length === 1 && W.sentBodies[0] === BODY && W.sentBodies[0] === shownNow, 'SEND sends the text WHAT\'S SENT showed, byte for byte');
  // SEND from the review sends the same text the full view would have shown
  A.setState({ screen: 'home', stack: [], rp: null });
  A.openReportProblem({ from: 'menu' });
  await settle();
  V().rpPreview();
  await settle();
  V().rpSend();
  await settle();
  ok(W.sentBodies.length === 2 && W.sentBodies[1] === BODY && V().rpSentShown, 'SEND on the review sends the text made at NEXT, byte for byte');
  ok(inFoot('DONE'), 'the case code\'s DONE sits at the bottom');
  ok(V().rpSentShown && V().rpCode === 'FX-7K3Q9M' && (w.document.querySelector('[data-rp-code]') || {}).textContent === 'FX-7K3Q9M', 'and the case code is shown');
  // from a payment's detail
  const tx = { hash: 'ln-out-1', dir: 'out', sats: 2100, at: 1765238400, unit: 'sat', settled: true, state: 'success' };
  A.setState({ screen: 'txDetail', stack: ['home', 'history'], tx, rp: null });
  await settle();
  ok(V().txReportShown === true, 'a payment\'s detail has REPORT A PROBLEM');
  V().txReport();
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().historyRowId === 'ln-out-1' && A.rpNow().from === 'payment' && /2,100 sat/.test(V().rpAbout),
    'it opens the report about that payment', V().rpAbout);
  // from FIND LOST MONEY
  A.setState({ screen: 'home', stack: [], rp: null });
  A.openReportProblem({ path: ['q1.no', 'q2.receive'], answers: { how: 'ecash' }, pasted: 'cashuBxyz', historyRowId: '' });
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().from === 'findlost' && V().rpAboutTitle === 'FIND LOST MONEY', 'openReportProblem: the report prefilled from FIND LOST MONEY');
  W.built.length = 0;
  V().rpPreview();
  await settle();
  ok(W.built.length === 1 && JSON.stringify(W.built[0].path) === '["q1.no","q2.receive"]' && W.built[0].pasted === 'cashuBxyz' && W.built[0].answers.how === 'ecash',
    'with its path, answers and what was pasted', JSON.stringify(W.built[0]));
  // from ASK FOXY's "Report a problem" chip: step 1 with no payment and nothing from FIND LOST MONEY, from: chat
  A.setState({ screen: 'home', stack: [], rp: null });
  A.openReportProblem({ from: 'chat' });
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().view === 'write' && A.rpNow().from === 'chat' && A.rpNow().historyRowId === ''
    && A.rpNow().pasted === null && A.rpNow().path.length === 0 && V().rpAboutShown === false,
    'openReportProblem from the chat: step 1, "What happened?", no payment attached', JSON.stringify(A.rpNow()));
  W.built.length = 0;
  V().rpPreview();
  await settle();
  ok(W.built.length === 1 && W.built[0].from === 'chat' && W.built[0].historyRowId === '' && W.built[0].pasted === null,
    'its NEXT builds the report from: chat with no payment', JSON.stringify(W.built[0]));
  // in another language too: the text is the report itself, never translated on its way to the screen (a sentence in it
  // that the language pack knows stays as it will be sent)
  w.eval(read('Web/foxy-i18n.js'));
  w.eval(read('Web/foxy-i18n-de.js'));
  w.FoxyI18n.setMode('de');
  const BODY_DE = '{"answers":{},"app":{"build":"33"},"case":"FX-7K3Q9N","text":"It broke. What happened? Our server did not take the report. Try again later.","v":1}';
  const buildEn = W.problemBuild;
  W.problemBuild = () => Promise.resolve({ body: BODY_DE, code: 'FX-7K3Q9N', notes: [], bytes: BODY_DE.length });
  A.setState({ screen: 'home', stack: [], rp: null });
  A.openReportProblem({ from: 'menu' });
  await settle();
  V().rpPreview();
  await settle();
  V().rpSeeSent();
  await settle();
  const shownDe = w.document.querySelector('[data-rp-body]');
  ok(w.FoxyI18n.lang() === 'de' && shownDe && shownDe.textContent === BODY_DE,
    'in German, WHAT\'S SENT still shows the exact text that is sent', shownDe ? shownDe.textContent : 'nothing drawn');
  w.FoxyI18n.setMode('en');
  W.problemBuild = buildEn;
  // no problem calls in the wallet: no row, no button
  delete W.problemBuild;
  A.setState({ screen: 'home', stack: [], open0: true, rp: null });
  await settle();
  // (Build 33 merge) HELP stays, for FIND LOST MONEY; only the REPORT A PROBLEM row goes
  ok(!V().menuItems.some((m) => m.label === 'MY SUPPORT REPORTS') && V().menuItems.some((m) => m.label === 'FIND LOST MONEY'),
    'a wallet with no reports: no MY SUPPORT REPORTS row, FIND LOST MONEY still in HELP');

  // ---- 5: the lists, in the doc and on the phone ----
  {
    const doc = read('docs/PROBLEM-REPORTS.md');
    const wallet = read('build/wallet/08q-problem.js');
    const listIn = (name) => { const m = new RegExp('var ' + name + ' = \\[([^\\]]*)\\]').exec(wallet); return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : []; };
    const docList = (head) => { const m = new RegExp(head + ': `([^`]*)`').exec(doc); return m ? m[1].split(' ') : []; };
    for (const [name, head] of [['PROBLEM_TOP', 'Top fields'], ['PROBLEM_APP', 'App fields'], ['PROBLEM_ROW', 'Payment fields'], ['PROBLEM_PASTED', 'Pasted fields']]) {
      const a = listIn(name), d = docList(head);
      ok(a.length > 3 && JSON.stringify(a) === JSON.stringify(d), 'docs/PROBLEM-REPORTS.md lists the page\'s ' + head.toLowerCase(), a.join(' ') + ' / ' + d.join(' '));
    }
    const jf = /PROBLEM_JOURNAL_FIELDS = \('([^']*)'\s*\+\s*'([^']*)'\)/.exec(wallet);
    const jl = jf ? (jf[1] + jf[2]).split(' ') : [];
    ok(jl.length > 40 && JSON.stringify(jl) === JSON.stringify(docList('Journal fields')), 'the doc lists the journal\'s help fields as the page holds them');
    const api = read('Local/reports/build33/JOURNAL-API.md') || '';
    const apiList = (/`(i t k b op[^`]*)`/.exec(api) || [])[1];
    if (apiList) ok(apiList.split(/\s+/).join(' ') === jl.join(' '), 'and they are JOURNAL-API.md\'s help list');
    const swift = read('Foxy/Debug/ProblemReports.swift');
    const top = (/static let topFields: Set<String> = \[([\s\S]*?)\]/.exec(swift) || [])[1] || '';
    ok(JSON.stringify([...top.matchAll(/"([^"]+)"/g)].map((x) => x[1]).sort()) === JSON.stringify(listIn('PROBLEM_TOP').slice().sort()),
      'the phone checks the same top fields');
    ok(/static let powBits = 20\b/.test(swift) && /var PROBLEM_POW_BITS = 20;/.test(wallet), 'the phone and the page hold the same 20-bit proof of work');
    ok(/static let allowOnAppStore = (true|false)\n/.test(swift) && /ProblemReports\.maySend\(isSandbox: Diagnostics\.isSandboxBuild\)/.test(read('Foxy/Bridge/FoxyBridge+Problem.swift')),
      'App Store builds are one named switch (ProblemReports.allowOnAppStore), asked before anything is sent');
    // the page's own copy of the recovery list is the phone's 2,048 words
    const bip = read('Foxy/Keychain/bip39-english.txt').split(/\s+/).filter(Boolean);
    const pw = (/var PROBLEM_WORDS = ([\s\S]*?);\n/.exec(read('build/wallet/08q-problem-words.js')) || [])[1] || '';
    const pwl = [...pw.matchAll(/'([^']*)'/g)].map((x) => x[1]).join('').split(' ').filter(Boolean);
    ok(bip.length === 2048 && JSON.stringify(pwl) === JSON.stringify(bip), 'the report\'s recovery list is the phone\'s 2,048 words');
    // M4: the privacy text in the app says what a report holds, and no longer that payment history never reaches us
    const legal = read('Web/foxy-legal.js');
    const priv = legal.slice(legal.indexOf('privacy: {'));
    ok(/"When you report a problem"/.test(priv) && /only when you press SEND/.test(priv) && /90 days/.test(priv) && /case code/.test(priv)
      && /not built to hold your recovery words, keys, ecash, balance or contacts/.test(priv) && /The check can miss/.test(priv), 'the in-app privacy text has "When you report a problem"');
    // L-d (review 2026-12-10): it lists every field a report carries: the app's language, the page's build, the path
    ok(/the app's language/.test(priv) && /build of the app's web page/.test(priv) && /steps you took through FIND LOST MONEY/.test(priv), 'and it names the app\'s language, the page build and the path a report carries');
    ok(!/"your payment history;"/.test(priv) && /reaches us only inside a report you choose to send/.test(priv), 'and payment history is no longer said never to reach us');
    ok(/problem report, quote its case code/.test(priv), 'and a report can be found by its case code');
    // and the diagnostics part says what they carry (b33/beta), and (the keeper, 2026-12-12) no tester or pairing code, no minute
    ok(/which screens you open/.test(priv) && /wrong PIN tries in a row, never the digits/.test(priv) && /low data mode/.test(priv)
      && /Diagnostics from the app \(on after a notice at first launch/.test(priv) && !/\bbeta\b|TestFlight/i.test(priv) && !/TESTER CODE|PAIR CODE|exact minute/.test(priv),
      'the diagnostics part says what they carry, on every build, and nothing of a code');
  }

  // ---- (Build 34 outside audit H8) an on-chain receive's NUT-30 quote id never leaves, settled or not ----
  {
    const ctx = loadReal({ bridge: (w, m) => {
      if (m.action !== 'problemReport') return;
      setTimeout(() => { if (m.op === 'info') w.FoxyWallet._scanResult(m.id, JSON.stringify({ build: '34', ios: '26', phone: 'iPhone17,1' }), null); }, 0);
    } });
    noBooks(ctx, 'none');
    const W = ctx.W;
    const QID = 'onchainQuote_9f8e7d6c5b4a39281706f5e4d3c2b1a0';
    const hash = 'onchain-' + QID + '-0';
    ctx.storage.setItem('foxy.cashu.log', JSON.stringify([{ dir: 'in', sats: 50000, feeSats: 0, settled: true, state: 'success', hash, quote: QID,
      to: 'on chain', network: 'ON-CHAIN', mint: MINT, at: Date.now() - 60000 }]));
    ctx.storage.setItem('foxy.cashu.onchain', JSON.stringify([{ quote: QID, address: 'bc1qexampleexampleexampleexampleexampl0', at: Date.now() - 86400000,
      mint: MINT, privkey: '11'.repeat(32), issued: 50000 }]));
    const b = await W.problemBuild({ text: 'deposit took long', from: 'payment', historyRowId: hash });
    const o = JSON.parse(b.body);
    ok(b.body.indexOf(QID) < 0, 'audit H8 the report never carries an on-chain quote id', JSON.stringify(o.payment).slice(0, 220));
    ok(o.payment && o.payment.k === 'onchain' && !('h' in o.payment) && !('q' in o.payment) && /^[0-9a-f]{16}$/.test(o.payment.qh),
      'audit H8 the on-chain row is filed by its reference alone', JSON.stringify(o.payment));
    const b2 = await W.problemBuild({ text: 'my deposit ' + QID + ' is late', from: 'menu' });
    ok(b2.body.indexOf(QID) < 0, 'audit H8 its quote id is on the never-list: not even in the person’s own words');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });

// ---- the page, as tests/diagnostics-reports.js mounts it ---------------------------------------------------------------------
function buildPage() {
  const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'page.json'), 'utf8'));
  const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
  const open = shell.open.replace(/data-props="([^"]*)"/, (m, v) => {
    const props = JSON.parse(v.replace(/&quot;/g, '"'));
    props.startStatic = { default: true };
    return 'data-props="' + JSON.stringify(props).replace(/"/g, '&quot;') + '"';
  });
  return markup.replace(/<script src="64b433ba-[^"]*"><\/script>/, '').replace(shell.marker, () => open + app + '</script>');
}

function mount(page) {
  const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'manifest.json'), 'utf8'));
  const unpack = (uuid) => fs.readFileSync(path.join(ROOT, assets.find((a) => a.uuid === uuid).file), 'utf8');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', (...a) => errors.push(a.map(String).join(' ').slice(0, 300)));
  vc.on('jsdomError', (e) => errors.push('jsdom: ' + String(e && e.message).slice(0, 300)));
  const dom = new JSDOM(page, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://foxy.test/index.html', virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.IntersectionObserver = w.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.scrollTo = () => {};
  const run = (text) => { const s = w.document.createElement('script'); s.textContent = text; w.document.head.appendChild(s); };
  run('(function(){var n=Number.prototype.toLocaleString;Number.prototype.toLocaleString=function(l,o){return n.call(this,l===undefined?"en-US":l,o);};})();');
  run(unpack('8d4aa6b2-16cb-4c42-a6f2-d85feb8c0047'));
  run(unpack('93c76fbd-259d-463c-a60d-5ed97ad7e690'));
  const dc = w.document.querySelector('script[type="text/x-dc"]');
  run('window.__foxyComponentFactory = function (DCLogic, StreamableLogic, React) {\n' + dc.textContent
    + '\n;return (typeof Component!=="undefined"&&Component)||undefined;\n};');
  run('(function(){var f=window.__foxyComponentFactory;window.__foxyComponentFactory=function(a,b,R){'
    + 'var C=f(a,b,R);return class extends C{constructor(p){super(p);window.__logic=this;}};};})();');
  run(fs.readFileSync(path.join(ROOT, 'build', 'foxy-render.js'), 'utf8'));
  return { dom, w, errors };
}

// ---- a stand-in wallet with what the home screen and the menu read (as tests/remind.js) -------------------------------
// the real wallet's recovery-words detector, for the stand-in (the report screen asks it before anything is made)
let realWordsHeld = null;
function stubWallet() {
  const MINT = 'https://forge.example.com';
  if (!realWordsHeld) { const RW = loadReal().W; realWordsHeld = (t) => RW.wordsHeld(t); }
  const W = {
    wordsHeld: (t) => realWordsHeld(t),
    connected: true, mintUrl: MINT,
    mintHost() { return String(W.mintUrl).replace(/^https?:\/\//, ''); },
    mints: () => [MINT],
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    tagsFor: () => ({}), tag() {}, backedUp: () => true,
    pinIsSet: () => false, faceLock: () => false, screenLocked: () => false, secureChoice: () => 'none',
    reason: (e) => String((e && e.message) || e),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 50000, mint: MINT }],
    balanceAt: () => 50000, balanceSats: () => Promise.resolve(50000), balanceOf: (u) => (u === 'usd' ? 0 : 50000),
    rate: () => Promise.resolve(80000), agreedRate: () => Promise.resolve(80000),
    transactions: () => Promise.resolve([]),
    book: () => [], remember() {},
    listen() { return () => {}; },
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: () => ['sat'], twoUnits: () => false, walletChoice: () => ({ hold: '' }), heldIn: () => 0, recoveringIn: () => 0,
    primeLocks: () => Promise.resolve(1), openInbox: () => Promise.reject(new Error('no inbox here')), closeInbox() {},
    watch: () => () => {}, warm: () => Promise.resolve(true), defaultRail: () => 'LIGHTNING',
    lastToken: () => ({}), clearLastToken() {}, pendingMelts: () => [], splitPending: () => null,
    stopPreview() {}, notify() {},
    share() { return true; },
    fieldLog: () => Promise.resolve([{ at: Date.now(), text: '[foxy] a line', bad: false }]),
  };
  return W;
}
