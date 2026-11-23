'use strict';
/* lowsa-wallet.js — the wallet core’s LOW findings of the red team of 2026-11-22, fixed in build 3.
 *
 *     node tests/lowsa-wallet.js
 *
 * Each case lifts the functions it is about out of the sources (build/wallet, build/app) and runs them against stubs,
 * so a case names exactly what it holds the code to. The finding's ID is at the head of each case. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

// LOWSA_AT=<commit>: the sources as they were at that commit, to see a case fail before its fix
const read = (rel) => (process.env.LOWSA_AT
  ? require('child_process').execFileSync('git', ['show', process.env.LOWSA_AT + ':' + rel], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 })
  : fs.readFileSync(path.join(ROOT, rel), 'utf8'));
/* A function's source by its name: from `function name(` to the closing brace at the same indent. */
function fnSrc(text, name) {
  const re = new RegExp('^([ \\t]*)function ' + name + '\\s*\\(', 'm');
  const m = re.exec(text);
  if (!m) throw new Error('no function ' + name);
  const ind = m[1];
  const from = m.index;
  const end = text.indexOf('\n' + ind + '}', from);
  if (end < 0) throw new Error('no end of ' + name);
  return text.slice(from, end + ind.length + 2);
}
/* A method's source in an app file (`  name(args) {` … `  }`). */
function methodSrc(text, name) {
  const re = new RegExp('^([ \\t]*)(async )?' + name + '\\s*\\([^)]*\\)\\s*\\{', 'm');
  const m = re.exec(text);
  if (!m) throw new Error('no method ' + name);
  const ind = m[1];
  const end = text.indexOf('\n' + ind + '}', m.index);
  return text.slice(m.index, end + ind.length + 2);
}
/* The functions `names` of `text`, made with `deps` in scope; answers an object of them. */
function lift(text, names, deps) {
  const d = deps || {};
  const body = names.map((n) => fnSrc(text, n)).join('\n') + '\nreturn {' + names.join(',') + '};';
  return new Function(...Object.keys(d), body)(...Object.values(d));
}
/* As `lift`, with every name the functions use and `deps` does not give answered by a do-nothing function (globals
 * stay globals), for a function with more helpers around it than a case cares about. */
function liftAuto(text, names, deps) {
  const d = deps || {};
  const own = new Set(names);
  const scope = new Proxy(d, {
    has: (t, k) => typeof k === 'string' && !own.has(k) && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : (k in globalThis ? globalThis[k] : () => undefined)),
  });
  const body = 'with (scope) {\n' + names.map((n) => fnSrc(text, n)).join('\n') + '\nreturn {' + names.join(',') + '};\n}';
  return new Function('scope', body)(scope);
}
/* The one-line `var NAME = …;` constants of a wallet file whose names start with `prefix`, as an object. */
function consts(text, prefix) {
  const lines = text.split('\n').filter((l) => new RegExp('^  var ' + prefix + '[A-Z_]* = .*;$').test(l));
  const names = lines.map((l) => l.match(/var ([A-Z_]+)/)[1]);
  return new Function(lines.join('\n') + '\nreturn {' + names.join(',') + '};')();
}
const W = {};
const wallet = (f) => W[f] || (W[f] = read('build/wallet/' + f));
const app = (f) => read('build/app/' + f);

const cases = [];
const test = (name, fn) => cases.push([name, fn]);

/* ---- P2-M1 / TAP-H8: a NUT-10 secret with a space before its bracket is read as locked, as cashu-ts reads it ---- */
test('P2-M1', () => {
  const f = liftAuto(wallet('00-header-and-mint-errors.js'), ['lockedProofs', 'lockedTo'], {});
  const sec = ' ["P2PK",{"nonce":"00","data":"02' + 'b'.repeat(64) + '","tags":[]}]';
  ok(f.lockedProofs([{ secret: sec }]).length === 1, 'P2-M1 lockedProofs: a leading space is still a locked proof');
  ok(f.lockedTo({ secret: sec }) === '02' + 'b'.repeat(64), 'P2-M1 lockedTo: reads the key behind a leading space');
  ok(f.lockedProofs([{ secret: 'abc' }]).length === 0, 'P2-M1 a plain secret is still plain');
  ok(/p\.secret\.replace\(\/\^\\s\+\/, ''\)\.charAt\(0\) === '\['/.test(wallet('01-storage-and-piles.js'))
    && /p\.secret\.replace\(\/\^\\s\+\/, ''\)\.charAt\(0\) === '\['/.test(wallet('04-lost-answers.js')), 'P2-M1 the pile check and the token tidy trim too');
});

/* ---- P2-M13 / CRD-C2: a used place whose secret cannot be made does not shift the mint's answers onto other places ---- */
test('P2-M13', async () => {
  const noted = [], filed = [];
  const card = { key: 'k'.repeat(64), record: { refundKey: 'R' } };
  const f = liftAuto(wallet('08a-flashcard.js'), ['cardSpentAsk'], {
    routeOpen: () => true, wallet: null, cardFullId: () => '',
    cardSecretOf: (c, nonce) => { if (nonce === 'n1') throw new Error('no date key'); return 'sec-' + nonce; },
    cardStatesAt: (m, proofs) => Promise.resolve(proofs.map((p) => (p.secret === 'sec-n2' ? 'UNSPENT' : 'SPENT'))),
    cardSpentSaidNote: (k, ys) => noted.push(...ys), cardsOnFile: () => ({ [card.key]: { refundKey: 'R' } }),
    cardFileUsed: (c, xs) => filed.push(...xs.map((x) => x.nonce)), console: { log() {}, warn() {} },
  });
  await f.cardSpentAsk(card, 'https://m.test', [
    { y: 'y1', x: { nonce: 'n1', keyset: '00', amount: 1, C: 'c1', date: 1 } },
    { y: 'y2', x: { nonce: 'n2', keyset: '00', amount: 2, C: 'c2', date: 1 } },
    { y: 'y3', x: { nonce: 'n3', keyset: '00', amount: 4, C: 'c3', date: 1 } },
  ]);
  ok(filed.join() === 'n2' && noted.join() === 'y3', 'P2-M13 the unspent place is n2 and the spent one y3, not shifted by the place left out',
    JSON.stringify({ filed, noted }));
});

/* ---- STR-H8: change rebuilt after a relaunch whose note the store refuses keeps its swap record ---------------------- */
test('STR-H8', () => {
  const calls = [];
  const f = liftAuto(wallet('04-lost-answers.js'), ['writeLockedSend'], {
    encodeToken: () => 'cashuBtoken', sumProofs: (ps) => ps.reduce((n, p) => n + p.amount, 0), swapFeeFor: () => 0,
    addProofs: () => calls.push('addProofs'), dropInputsOf: () => calls.push('dropInputs'), releaseHeld: () => calls.push('release'),
    dropSwap: () => calls.push('dropSwap'), owedChangeOnEntry: () => calls.push('owed'), settleChangeMade: () => calls.push('settle'),
    FoxyWallet: { tag: (h, m, must) => { if (must) throw new Error('store full'); } },
    console: { log() {}, warn() {} },
  });
  let threw = false;
  try { f.writeLockedSend(null, { id: 'send-1', mint: 'https://m.test', unit: 'sat', pay: { purpose: 'change', forHash: 'pay-1', owed: 5 } }, [{ amount: 4 }], []); }
  catch (e) { threw = true; }
  ok(threw && calls.indexOf('dropSwap') < 0, 'STR-H8 a refused write of the change token stops before the swap record goes', JSON.stringify({ threw, calls }));
});

/* ---- STR-H9: the held pieces go back before the swap record is dropped, at every "never made" site ------------------- */
test('STR-H9', () => {
  const lost = wallet('04-lost-answers.js'), recv = wallet('15-receiving.js');
  const bad = /dropSwap\((rec|r)\.id\);\s*\n\s*releaseHeld\(\1\.id, true\);/;
  ok(!bad.test(lost) && !bad.test(recv), 'STR-H9 no site drops a record before putting its held pieces back');
  ok((recv.match(/releaseHeld\(r\.id, true\);\s*\n\s*dropSwap\(r\.id\);/g) || []).length === 2
    && /releaseHeld\(rec\.id, true\);\s*\n\s*dropSwap\(rec\.id\);/.test(lost), 'STR-H9 the three sites put the pieces back first');
});

/* ---- STR-H10 / POS-H1 part 2: the archive cap never drops a cashier invoice's locked outputs ------------------------- */
test('STR-H10', () => {
  const f = liftAuto(wallet('08c-units.js'), ['archiveHolds'], { awayDown: {}, canonicalMint: String });
  ok(f.archiveHolds({ quote: 'q', state: 'UNPAID', tillLocked: [{ B_: 'x' }] }) === true, 'STR-H10 a record holding tillLocked outputs is held');
  ok(f.archiveHolds({ quote: 'q', state: 'UNPAID' }) === false, 'STR-H10 a plain unpaid one is not');
});

/* ---- STR-M4: a crossing's claim asks for store room first; a dollar carry's entry goes back in cents ----------------- */
test('STR-M4', () => {
  ok(/claimQuote: function[\s\S]{0,600}roomFor\('mint'\);[\s\S]{0,80}\} catch \(e\) \{ return Promise\.reject\(e\); \}/.test(wallet('12-reading-and-price.js')),
    'STR-M4 claimQuote asks roomFor(\'mint\') before anything leaves');
  ok(/amendTx\(job\.hash, amountFields\(job\.unit, Number\(job\.was\) \|\| 0,/.test(wallet('04-lost-answers.js')) && !/amendTx\(job\.hash, \{ sats: Number\(job\.was\)/.test(wallet('04-lost-answers.js')),
    'STR-M4 a carry put back writes its figure in the job’s own unit');
  const f = liftAuto(wallet('08c-units.js'), ['amountFields'], { unitOf: (u) => u || 'sat' });
  const usd = f.amountFields('usd', 350, { changeSats: 0 });
  ok(usd.amount === 350 && usd.sats === undefined, 'STR-M4 in dollars it is `amount`, cents', JSON.stringify(usd));
});

/* ---- ONC-M1: the block header's clearnet exits are asked only when no onion has answered in time ------------------- */
test('ONC-M1', async () => {
  const text = wallet('08b-block-headers.js');
  // the sources' lists are read by identity, so build them once and pass the same objects
  const mk = (onionsWork) => {
    const asked = [];
    const O = [{ name: 'o1' }, { name: 'o2' }], X = [{ name: 'x1' }, { name: 'x2' }];
    global.window = { __foxyTestHooks: true };
    const f = liftAuto(text, ['headerFetch'], {
      HEADER_SOURCES: O, HEADER_SOURCES_EXIT: X, HEADER_EXIT_AFTER_MS: 4000,
      FoxyWallet: { _headerExitAfterMs: 30 }, headerSkipped: {}, newCircuitLabel: () => 'c',
      headerAsk: (src) => { asked.push(src.name); return new Promise((ok, no) => setTimeout(() => (onionsWork || X.indexOf(src) >= 0)
        ? ok({ source: src.name, header: { hex: 'h', time: 1, hash: 'a' }, height: 1 }) : no(new Error('down')), 5)); },
      headerProblem: () => '', headerKept: () => null, headerShort: String, save: () => {}, console: { log() {}, warn() {} },
    });
    return { f, asked };
  };
  const a = mk(true);
  await a.f.headerFetch();
  await new Promise((r) => setTimeout(r, 60));
  ok(a.asked.join() === 'o1,o2', 'ONC-M1 an onion that answers: the exits are never asked', a.asked.join());
  const b = mk(false);
  await b.f.headerFetch();
  ok(b.asked.slice(0, 2).join() === 'o1,o2' && b.asked.slice(2).sort().join() === 'x1,x2', 'ONC-M1 the onions down: the exits are asked after them', b.asked.join());
});

/* ---- SWP-M2: a transfer's quote is counted as out until the quote itself is back, not only its connect --------------- */
test('SWP-M2', async () => {
  const src = methodSrc(app('26a-transfer.js'), 'quoteTransfer');
  const fn = new Function('return ({' + src + '}).quoteTransfer;')();
  let answer;
  global.window = { FoxyWallet: { mintUrl: 'https://to.test', transferQuote: () => new Promise((ok) => { answer = ok; }), reason: String } };
  const self = {
    state: { trFrom: 'https://from.test', trTo: 'https://to.test', trSats: 100, screen: 'trConfirm' },
    setState(o) { Object.assign(this.state, typeof o === 'function' ? o(this.state) : o); },
    moneyBusy() { return false; },
  };
  fn.call(self);
  await new Promise((r) => setTimeout(r, 5));
  ok(!!self._trQuoteGoing, 'SWP-M2 a quote asked at the mint the phone is on is counted while it is out (a way home waits for it)');
  answer({ feeSats: 1, net: 100 });
  await new Promise((r) => setTimeout(r, 5));
  ok(!self._trQuoteGoing && self.state.trPlan && self.state.trPlan.net === 100, 'SWP-M2 and no longer once it is back', JSON.stringify(self.state.trPlan));
});

//@@CASES@@

(async () => {
  for (const [name, fn] of cases) {
    if (process.env.ONLY && name.indexOf(process.env.ONLY) < 0) continue;
    try { await fn(); } catch (e) { ok(false, name + ' ran', (e && e.stack) || e); }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
