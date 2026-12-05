'use strict';
/* money-record-first.js — a rule written twice: no request that makes money at a mint (cashu-ts's send, receive, swap,
 * meltProofs..., mintProofs...) leaves without its record written first. Read as source with TypeScript's parser; the kill
 * suites (tests/store-prefix.js, tests/interleave.js) hold the same rule at run time for the paths they drive, and this holds
 * it for every call site, including the ones a new change adds.
 *
 * A call is recorded when it is made
 *   - inside the function handed to `<guard>.run(label, fn)`, the guard made by `swapGuard(...)` (04-lost-answers.js: the
 *     swap's record and its outputs are written as cashu-ts reserves them, before the request leaves);
 *   - inside the function handed to `<rec>.attempt(fn)`, `rec` made by `outputsRecorder(...)` (a claim's outputs on its record);
 *   - or after, in the same function, `watchReserved(w, write)` (a melt's change outputs on its hold) or
 *     `watchLockedOutputs(write)` (a till's locked outputs on its quote's record) has been set up.
 * A helper that only wraps such a call (WRAPPERS) is checked where it is called instead. Exceptions are listed with reasons
 * (there are none today); a listed wrapper or exception that matches nothing fails, so the lists cannot go stale.
 *
 * Since 2026-11-24 the wallet holds the same rule at run time (re-review N6): every wallet newWallet makes refuses its money calls
 * while no record is open on it (03-seed-counters-logs.js `moneyGuarded`), and the last part of this suite runs that refusal. This
 * reading of the source stays as a second layer. Its known gaps, which the run-time guard covers: a watch set up in a branch never
 * taken, or stopped through another name for it; a watch on another wallet than the one that pays; a money call reached through a
 * name computed at run time (w[nm](..)), a method taken off the wallet into a variable, or one destructured from it.
 *
 *     node tests/money-record-first.js
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { join } = require('./joined-parts');

const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (good, what, said) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) { failed += 1; if (said) console.log('     ' + String(said).split('\n').join('\n     ')); } };

/* cashu-ts's wallet calls that make money at a mint, v2 and v3 (the two-step complete* and the batch mints), and the Mint
 * class's own requests (mint, melt, swap): none is used today outside a wallet call, and a new one is held to the rule too */
const MONEY = /^(send|receive|swap|meltProofs\w*|mintProofs\w*|completeSwap|completeMelt|completeMint|completeBatchMint|mintBatch\w*|mint|melt)$/;
/* helpers whose only job is the money call: their callers are held to the rule */
const WRAPPERS = {
  mintQuoteProofs: "00-header-and-mint-errors.js: a claim's mintProofsBolt11, locked or not; both callers run it in rec.attempt",
  cardSwapFixedOn: "08a-flashcard.js: a card's fixed swap, its completeSwap; called by cardSwapFixed only",
  cardSwapHedged: "08a-flashcard.js: the card's fixed swap's completeSwap, and the same request again on another circuit's view of that wallet under the record the first is under (recordOpen, Build 29); called by cardSwapFixedOn only",
  cardSwapFixed: "08a-flashcard.js: cardSwapFixedOn on the card's keyset, and again on the mint's active one; its caller (19-bill-split.js) runs it in guard.run",
};
/* "<file>:<line text>" → why that money call needs no record first (keyed per call site, so a new call is never excused) */
const EXCEPTIONS = {
  'build/wallet/08a-flashcard.js:}).then(function (pre) { return w.completeSwap(pre); }).then(function (done) {':
    "cardOutLockMake (a cashier's give-back of a card's held pieces, locked to it): its outputs are P2PK with random secrets "
    + "(no counter), written with their secrets and r on the hold (`lockBack`, mustSave) before the request, and a lost answer is "
    + "found by those outputs (`restoreLocked`); recordOpen(w) opens the run-time record. None of swapGuard, outputsRecorder or the "
    + "two watches names that record",
};

const fnLike = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

/* every money call (and wrapper call) of one file: { file, line, what, recorded, why }. All read from the parsed source: a
 * name in a comment or a string is never a call, and never a record. */
function sites(parts) {
  // the parts joined as they ship (a part alone may start inside an object), each call placed back in its own part
  const j = join(parts);
  const sf = ts.createSourceFile('wallet.js', j.text, ts.ScriptTarget.ES2020, true);
  const out = [];
  const isCallTo = (n, names) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.includes(n.expression.text);
  const contains = (root, pred) => { let hit = false; const w = (n) => { if (hit) return; if (pred(n)) { hit = true; return; } ts.forEachChild(n, w); }; w(root); return hit; };
  // the calls in `fn`'s own body (not in a function nested in it) that `pred` picks, in order
  const ownCalls = (fn, pred) => { const got = []; const w = (n) => { if (n !== fn && fnLike(n)) return; if (pred(n)) got.push(n); ts.forEachChild(n, w); }; ts.forEachChild(fn.body, w); return got; };
  // `name` given a value that calls `maker` (`var g = swapGuard(..)`, `g = c ? x : swapGuard(..)`), in the function that declares it
  // (the innermost ancestor with that var, let, const or parameter), not in a function inside it that declares its own
  const declares = (f, name) => (f.parameters || []).some((p) => ts.isIdentifier(p.name) && p.name.text === name)
    || contains(f.body, (n) => ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && nearestFn(n) === f);
  const nearestFn = (n) => { let p = n.parent; while (p && !(fnLike(p) && p.body)) p = p.parent; return p; };
  const declaredFrom = (anc, name, maker) => {
    const home = anc.slice().reverse().find((a) => fnLike(a) && a.body && declares(a, name));
    if (!home) return false;
    let hit = false;
    const walk = (n) => {
      if (hit) return;
      if (n !== home && fnLike(n) && declares(n, name)) return; // shadowed
      const from = (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name) ? n.initializer
        : (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && n.left.text === name) ? n.right : null;
      if (from && contains(from, (c) => isCallTo(c, [maker]))) { hit = true; return; }
      ts.forEachChild(n, walk);
    };
    walk(home.body);
    return hit;
  };
  /* the money name a call reaches, however it is written: w.send(..), w['send'](..), w.send.call(w, ..), .apply, .bind(..)(..) */
  const moneyOf = (n) => {
    let e = n.expression;
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === 'bind') e = e.expression.expression;
    else if (ts.isPropertyAccessExpression(e) && ['call', 'apply'].includes(e.name.text)) e = e.expression;
    const name = ts.isPropertyAccessExpression(e) ? e.name.text
      : (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression)) ? e.argumentExpression.text : null;
    if (!name || !MONEY.test(name)) return null;
    const recv = e.expression;
    // a card's APDU (`link.send`), not a mint: only where `link` is the card link a function was given, not any name `link`
    if (ts.isIdentifier(recv) && recv.text === 'link' && isLinkParam(n, recv)) return null;
    return e.getText();
  };
  // whether `id` (named link) is a parameter of the function the call is in, or of one around it
  const isLinkParam = (n, id) => {
    for (let p = n.parent; p; p = p.parent) {
      if (fnLike(p) && (p.parameters || []).some((x) => ts.isIdentifier(x.name) && x.name.text === id.text)) return true;
      if (fnLike(p) && p.body && contains(p.body, (d) => ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && d.name.text === id.text && nearestFn(d) === p)) return false;
    }
    return false;
  };
  const visit = (n, anc) => {
    let what = null;
    if (ts.isCallExpression(n)) {
      what = moneyOf(n);
      if (!what && ts.isIdentifier(n.expression) && WRAPPERS[n.expression.text]) what = n.expression.text + '()';
    }
    if (what) {
      const at = j.where(n.getStart());
      const file = at.file, line = at.line;
      const inner = anc.filter((a) => fnLike(a) && a.body);
      const own = inner[inner.length - 1];
      let why = null;
      for (let i = anc.length - 1; i >= 0 && !why; i--) {
        const a = anc[i];
        if (!ts.isCallExpression(a) || !ts.isPropertyAccessExpression(a.expression)) continue;
        const m = a.expression.name.text, recv = a.expression.expression;
        const handed = (k) => a.arguments.length > k && a.arguments[k].pos <= n.pos && n.end <= a.arguments[k].end && fnLike(a.arguments[k]);
        const made = (maker) => isCallTo(recv, [maker]) || (ts.isIdentifier(recv) && declaredFrom(anc.slice(0, i), recv.text, maker));
        if (m === 'run' && handed(1) && made('swapGuard')) why = 'swapGuard ' + recv.getText() + '.run';
        else if (m === 'attempt' && handed(0) && made('outputsRecorder')) why = 'outputsRecorder ' + recv.getText() + '.attempt';
      }
      if (!why && own && ts.isBlock(own.body)) {
        // a watch set up earlier in the call's own function, at its own level, and not stopped before the call
        const watches = ownCalls(own, (c) => isCallTo(c, ['watchReserved', 'watchLockedOutputs']) && c.end <= n.getStart());
        for (const wc of watches) {
          const decl = wc.parent && ts.isVariableDeclaration(wc.parent) && ts.isIdentifier(wc.parent.name) ? wc.parent.name.text : null;
          const stopped = decl && ownCalls(own, (c) => isCallTo(c, [decl]) && c.getStart() >= wc.end && c.end <= n.getStart()).length > 0;
          if (!stopped) { why = wc.expression.getText(); break; }
        }
      }
      // a wrapper's own money call is checked where the wrapper is called
      const inWrapper = inner.find((f) => ts.isFunctionDeclaration(f) && f.name && WRAPPERS[f.name.text]);
      out.push({ file, line, what, recorded: !!why || !!inWrapper, why: why || (inWrapper ? 'wrapper ' + inWrapper.name.text + ', checked at its callers' : ''),
        key: file + ':' + at.lineText });
    }
    ts.forEachChild(n, (c) => visit(c, anc.concat([n])));
  };
  visit(sf, []);
  return out;
}

function check(files) {
  const all = sites(files);
  const bad = all.filter((s) => !s.recorded && !EXCEPTIONS[s.key]);
  const staleExc = Object.keys(EXCEPTIONS).filter((k) => !all.some((s) => s.key === k));
  const staleWrap = Object.keys(WRAPPERS).filter((w) => !files.some(([, t]) => new RegExp('function ' + w + '\\(').test(t)));
  return { all, bad, staleExc, staleWrap };
}
const sources = () => fs.readdirSync(path.join(ROOT, 'build', 'wallet')).filter((f) => f.endsWith('.js')).sort()
  .map((f) => ['build/wallet/' + f, fs.readFileSync(path.join(ROOT, 'build', 'wallet', f), 'utf8')]);
const where = (list) => list.map((s) => s.file + ':' + s.line + ' ' + s.what).join('\n');

// 1. the wallet as it is
const real = sources();
const r = check(real);
const money = r.all.filter((s) => !/\(\)$/.test(s.what));
ok(money.length >= 20, 'the money calls are found (' + money.length + ', and ' + (r.all.length - money.length) + ' wrapper calls)');
ok(r.bad.length === 0, 'every one is made with its record written first', where(r.bad));
ok(r.staleExc.length === 0 && r.staleWrap.length === 0, 'every listed wrapper and exception still matches', r.staleExc.concat(r.staleWrap).join('\n'));
for (const kind of ['swapGuard', 'outputsRecorder', 'watchReserved', 'watchLockedOutputs']) {
  ok(r.all.some((s) => s.why.startsWith(kind)), 'the ' + kind + ' way is among them');
}
for (const m of ['send', 'receive', 'meltProofsBolt11', 'meltProofsOnchain', 'mintProofsBolt11', 'mintProofsOnchain']) {
  ok(money.some((s) => s.what.endsWith('.' + m)), 'a .' + m + '( is read here');
}

// 2. failing first: each way a record is made, taken out of one call
const swap = (file, from, to) => real.map(([f, t]) => [f, f === file ? t.replace(from, to) : t]);
const cases = [
  ['a send out of its swapGuard', 'build/wallet/16-sending.js', /splitGuard\.run\('payment split', function \(\) \{\n(\s*)return w\.send\(owed, cutFrom, \{ includeFees: true \}\)/,
    "splitGuard.run('payment split', function () { return null; }) && (function () {\n$1return w.send(owed, cutFrom, { includeFees: true })"],
  ['a melt with no watchReserved before it', 'build/wallet/16-sending.js', 'var stopWatching = watchReserved(w, function (r) {', 'var stopWatching = (function (w, f) { return function () {}; })(w, function (r) {'],
  ['a claim out of rec.attempt', 'build/wallet/15-receiving.js', 'return rec.attempt(function () { return mintQuoteProofs(w, entry.amount, quoteId, entry); });',
    'return Promise.resolve().then(function () { return mintQuoteProofs(w, entry.amount, quoteId, entry); });'],
  ['a run on a guard that is not a swapGuard', 'build/wallet/18-seed-phrase.js', "guard = swapGuard(w, 'reclaim',", "guard = notSwapGuard(w, 'reclaim',"],
];
for (const [what, file, from, to] of cases) {
  const t = real.find(([f]) => f === file)[1];
  ok(typeof from === 'string' ? t.includes(from) : from.test(t), 'the call to break is in ' + file + ' (' + what + ')');
  const b = check(swap(file, from, to));
  ok(b.bad.length >= 1 && b.bad.every((s) => s.file === file), 'caught: ' + what, where(b.bad) || '(nothing caught)');
}
// a till's locked send with its watchLockedOutputs taken out
{
  const file = 'build/wallet/08d-till.js';
  const b = check(swap(file, /var stop = watchLockedOutputs\(function \(made\) \{\n(\s*)var rows = made\.map\(lockedRow\);\n(\s*)if \(rows\.some\(function \(r\) \{ return !r; \}\)\) throw new Error\('a till output could not be written down'\);\n(\s*)tillQuoteNote\(quoteId, rows, 'tillRelocked'\);/,
    "var stop = function () {};"));
  ok(b.bad.some((s) => s.file === file && /w\.send/.test(s.what)), "caught: the till's relock send with its watch taken out", where(b.bad));
}
// new money calls with no record: the v3 names, the Mint class's own, and the ways a call can be written
{
  // (put where a function may stand in the joined wallet: before storeStep, in the wallet's own scope)
  const file = 'build/wallet/01-storage-and-piles.js';
  const at = '  function storeStep(what) {';
  for (const [what, call] of [['completeSwap', 'w.completeSwap(pre)'], ['completeMelt', 'w.completeMelt(q)'], ['completeMint', 'w.completeMint(q)'],
    ['completeBatchMint', 'w.completeBatchMint(q)'], ['mintBatch', 'w.mintBatch(q)'], ['Mint.melt', 'w.mint.melt(q)'], ['Mint.mint', 'w.mint.mint(q)'],
    ["w['send'](..)", "w['send'](1, pre)"], ['w.send.call(w, ..)', 'w.send.call(w, 1, pre)'], ['w.send.apply(w, ..)', 'w.send.apply(w, [1, pre])'],
    ['w.send.bind(w)(..)', 'w.send.bind(w)(1, pre)'], ['a wallet named link', '(function () { var link = w; return link.meltProofsBolt11(q); })()']]) {
    const b = check(swap(file, at, '  function zzNoRecord(w, pre, q) { return ' + call + '; }\n' + at));
    ok(b.bad.some((x) => x.file === file && x.line > 1), 'caught with no record: ' + what, where(b.bad) || '(nothing caught)');
  }
}
// a record that is only text, or a watch stopped before the call, is no record
{
  const file = 'build/wallet/16-sending.js';
  const t = real.find(([f]) => f === file)[1];
  const from = 'var stopWatching = watchReserved(w, function (r) {';
  ok(t.includes(from), 'the melt\'s watch is in ' + file);
  const asText = check(swap(file, from, '/* watchReserved( */ var note = "watchReserved(w)"; var stopWatching = (function (w, f) { return function () {}; })(w, function (r) {'));
  ok(asText.bad.some((x) => x.file === file && /meltProofsBolt11/.test(x.what)), 'caught: watchReserved( only in a comment and a string', where(asText.bad));
  const stopped = check(swap(file, "storeStep('melt');\n", "stopWatching();\n          storeStep('melt');\n"));
  ok(t.includes("storeStep('melt');\n") && stopped.bad.some((x) => x.file === file && /meltProofsBolt11/.test(x.what)), 'caught: a watch stopped before the melt', where(stopped.bad));
}
// the card's fixed swap: its wrapper called outside a guard
{
  const file = 'build/wallet/01-storage-and-piles.js';
  const b = check(swap(file, '  function storeStep(what) {', '  function zzFixed(w, text, fixed) { return cardSwapFixed(w, text, fixed, null); }\n  function storeStep(what) {'));
  ok(b.bad.some((x) => x.file === file && x.what === 'cardSwapFixed()'), "caught: the card's fixed swap called outside a guard", where(b.bad));
  // (since Build 29 it is sent by the hedge, `cardSwapHedged`, once on the job's view and once more on another circuit's: both read)
  ok(r.all.some((x) => x.what === 'first.completeSwap' && /wrapper cardSwapHedged/.test(x.why)) && r.all.some((x) => x.what === 'other.completeSwap' && /wrapper cardSwapHedged/.test(x.why))
     && r.all.some((x) => x.what === 'cardSwapHedged()' && /wrapper cardSwapFixedOn/.test(x.why)), "and its completeSwap is read, inside its listed wrapper");
}
// a wrapper called with no record around it
{
  const file = 'build/wallet/12-reading-and-price.js';
  const b = check(swap(file, 'return rec.attempt(function () { return mintQuoteProofs(w, want, quoteId, lock); });', 'return mintQuoteProofs(w, want, quoteId, lock);'));
  ok(b.bad.some((s) => s.file === file && s.what === 'mintQuoteProofs()'), 'caught: a wrapper called outside a record', where(b.bad));
}

// 3. at run time (the wallet's own guard): a money call with no record open is refused before anything is sent; with one, it goes on
(async () => {
  const { loadReal } = require('./harness');
  const ctx = loadReal({});
  const W = ctx.W;
  const g = W._moneyGuard;
  ok(!!g && typeof g.newWallet === 'function', 'the guard\u2019s parts are open to this suite (test hooks on)');
  if (!g) return;
  const w = g.newWallet('https://m.test', { bip39seed: new ctx.window.Uint8Array(64).fill(7) });
  const names = ['send', 'receive', 'swap', 'meltProofsBolt11', 'mintProofsBolt11', 'completeSwap', 'completeMelt', 'completeMint'].filter((n) => typeof w[n] === 'function');
  ok(names.length >= 5, 'the wallet has its money calls (' + names.join(', ') + ')');
  const outcome = (fn) => Promise.resolve().then(() => w[fn](1, [])).then(() => 'went', (e) => (e && e.noRecord ? 'refused' : 'went'));
  const none = await Promise.all(names.map(outcome));
  ok(none.every((x) => x === 'refused'), 'with no record open, every one is refused before it is sent (noRecord)', names.map((n, i) => n + '=' + none[i]).join(' '));
  const stop = g.watchReserved(w, () => {});
  const open = await Promise.all(names.map(outcome));
  stop();
  ok(open.every((x) => x === 'went'), 'with a watch on its reserved outputs open, none is refused by the guard', names.map((n, i) => n + '=' + open[i]).join(' '));
  const other = g.newWallet('https://m.test', { bip39seed: new ctx.window.Uint8Array(64).fill(8) });
  const stopOther = g.watchReserved(other, () => {});
  const wrongWallet = await outcome('send');
  stopOther();
  ok(wrongWallet === 'refused', 'a watch on another wallet opens nothing for this one');
  const stopLocked = g.watchLockedOutputs(() => {}, w);
  const locked = await outcome('send');
  const lockedOther = await Promise.resolve().then(() => other.send(1, [])).then(() => 'went', (e) => (e && e.noRecord ? 'refused' : 'went'));
  stopLocked();
  ok(locked === 'went' && lockedOther === 'refused' && (await outcome('send')) === 'refused', 'a locked send\u2019s watch opens its own wallet while it is up, no other, and no longer (re-review R3)', [locked, lockedOther].join(' '));
  // (R1) the call finds the method as it is now: a patch of the class after the wallet was made is reached
  {
    const proto = Object.getPrototypeOf(w);
    const real = proto.send;
    let reached = 0;
    proto.send = function () { reached += 1; return Promise.resolve({ keep: [], send: [] }); };
    const stop2 = g.watchReserved(w, () => {});
    await w.send(1, []).catch(() => null);
    stop2();
    proto.send = real;
    ok(reached === 1, 'a patch of the wallet class made after the wallet reaches its guarded call (re-review R1)', String(reached));
  }
  // (R3) a record opens the object it was set up for: a job's view opens that view, not the wallet's other views
  {
    const v1 = new Proxy(w, {}), v2 = new Proxy(w, {});
    const stop3 = g.watchReserved(v1, () => {});
    const viaV1 = await Promise.resolve().then(() => v1.send(1, [])).then(() => 'went', (e) => (e && e.noRecord ? 'refused' : 'went'));
    const viaV2 = await Promise.resolve().then(() => v2.send(1, [])).then(() => 'went', (e) => (e && e.noRecord ? 'refused' : 'went'));
    stop3();
    ok(viaV1 === 'went' && viaV2 === 'refused', 'a watch on one view opens that view alone, not another view of the same wallet', viaV1 + ' ' + viaV2);
  }
  // (R3) a record left open past its time (a melt that never answers) opens nothing after it
  {
    const now0 = Date.now;
    const stop4 = g.watchReserved(w, () => {});
    ctx.window.Date.now = () => now0() + 11 * 60 * 1000;
    const late = await outcome('send');
    ctx.window.Date.now = now0;
    stop4();
    ok(late === 'refused', 'a record open longer than ten minutes opens nothing (re-review R3)', late);
  }
  // (R5) the Mint's own requests: refused with no record open on any view of its wallet
  {
    const m = w.mint;
    const mNames = ['swap', 'melt', 'mint', 'mintBatch'].filter((n) => m && typeof m[n] === 'function');
    const mOut = (n) => Promise.resolve().then(() => m[n]({ inputs: [], outputs: [] }, {})).then(() => 'went', (e) => (e && e.noRecord ? 'refused' : 'went'));
    const shut = await Promise.all(mNames.map(mOut));
    // (a job's view as the wallet makes them, `onLabel`: it names the wallet it is a view of, `foxyBase`)
    const stop5 = g.watchReserved(new Proxy(w, { get: (t, k) => (k === 'foxyBase' ? t : Reflect.get(t, k)) }), () => {});
    const opened = await Promise.all(mNames.map(mOut));
    stop5();
    ok(mNames.length >= 3 && shut.every((x) => x === 'refused') && opened.every((x) => x === 'went'),
      'the Mint\u2019s swap, melt and mint are refused with no record open, and go with one open on a view of its wallet (re-review R5)', mNames.map((n, i) => n + '=' + shut[i] + '/' + opened[i]).join(' '));
  }
})().catch((e) => { failed += 1; console.log('THREW ' + (e && e.stack || e)); }).then(() => {
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
});
