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
 *     node tests/money-record-first.js
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (good, what, said) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) { failed += 1; if (said) console.log('     ' + String(said).split('\n').join('\n     ')); } };

const MONEY = /^(send|receive|swap|meltProofs\w*|mintProofs\w*)$/;
/* helpers whose only job is the money call: their callers are held to the rule */
const WRAPPERS = {
  mintQuoteProofs: "00-header-and-mint-errors.js: a claim's mintProofsBolt11, locked or not; both callers run it in rec.attempt",
};
/* "<file>:<line text>" → why that money call needs no record first */
const EXCEPTIONS = {};

const fnLike = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

/* every money call (and wrapper call) of one file: { file, line, what, recorded, why } */
function sites(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true);
  const out = [];
  const declaredFrom = (anc, name, maker) => anc.some((a) => fnLike(a) && a.body && new RegExp('\\b' + name + '\\s*=[^;]*\\b' + maker + '\\(').test(a.body.getText()));
  const visit = (n, anc) => {
    let what = null;
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      if (ts.isPropertyAccessExpression(e) && MONEY.test(e.name.text) && !(ts.isIdentifier(e.expression) && e.expression.text === 'link')) what = e.getText();
      else if (ts.isIdentifier(e) && WRAPPERS[e.text]) what = e.text + '()';
    }
    if (what) {
      const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
      const inner = anc.filter((a) => fnLike(a) && a.body);
      const own = inner[inner.length - 1];
      let why = null;
      for (let i = anc.length - 1; i >= 0 && !why; i--) {
        const a = anc[i];
        if (!ts.isCallExpression(a) || !ts.isPropertyAccessExpression(a.expression)) continue;
        const m = a.expression.name.text, recv = a.expression.expression;
        const handed = (k) => a.arguments.length > k && a.arguments[k].pos <= n.pos && n.end <= a.arguments[k].end && fnLike(a.arguments[k]);
        const made = (maker) => (ts.isCallExpression(recv) && ts.isIdentifier(recv.expression) && recv.expression.text === maker)
          || (ts.isIdentifier(recv) && declaredFrom(anc.slice(0, i), recv.text, maker));
        if (m === 'run' && handed(1) && made('swapGuard')) why = 'swapGuard ' + recv.getText() + '.run';
        else if (m === 'attempt' && handed(0) && made('outputsRecorder')) why = 'outputsRecorder ' + recv.getText() + '.attempt';
      }
      if (!why && own) {
        // set up earlier in the call's own function, at its own level (not in a nested function)
        const before = text.slice(own.body.getStart(), n.getStart());
        const w = /\b(watchReserved|watchLockedOutputs)\(/.exec(before);
        if (w) why = w[1];
      }
      // a wrapper's own money call is checked where the wrapper is called
      const inWrapper = inner.find((f) => ts.isFunctionDeclaration(f) && f.name && WRAPPERS[f.name.text]);
      out.push({ file, line, what, recorded: !!why || !!inWrapper, why: why || (inWrapper ? 'wrapper ' + inWrapper.name.text + ', checked at its callers' : ''),
        key: file + ':' + text.split('\n')[line - 1].trim() });
    }
    ts.forEachChild(n, (c) => visit(c, anc.concat([n])));
  };
  visit(sf, []);
  return out;
}

function check(files) {
  const all = files.flatMap(([f, t]) => sites(f, t));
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
  ['a run on a guard that is not a swapGuard', 'build/wallet/18-seed-phrase.js', /swapGuard\(/, 'notSwapGuard('],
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
// a wrapper called with no record around it
{
  const file = 'build/wallet/12-reading-and-price.js';
  const b = check(swap(file, 'return rec.attempt(function () { return mintQuoteProofs(w, want, quoteId, lock); });', 'return mintQuoteProofs(w, want, quoteId, lock);'));
  ok(b.bad.some((s) => s.file === file && s.what === 'mintQuoteProofs()'), 'caught: a wrapper called outside a record', where(b.bad));
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
