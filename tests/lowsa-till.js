'use strict';
/* lowsa-till.js — the point of sale's LOW findings of the red team of 2026-11-22, fixed in build 3.
 *
 *     node tests/lowsa-till.js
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

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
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
const W = {};
const wallet = (f) => W[f] || (W[f] = read('build/wallet/' + f));
const app = (f) => read('build/app/' + f);

const cases = [];
const test = (name, fn) => cases.push([name, fn]);

/* ---- POS-H1 part 3: ecash a mint did not lock to the keeper is not sent ----------------------------------------- */
test('POS-H1 part 3', () => {
  const sent = [], dropped = [];
  const lockPub = '02' + 'a'.repeat(64);
  const mk = (locked) => lift(wallet('08d-till.js'), ['tillQuoteLanded'], {
    sumProofs: (ps) => ps.reduce((n, p) => n + p.amount, 0), mintOf: () => 'https://m.test',
    onlyLockedTo: (pr) => locked, tillHold: () => () => {}, tillOutboxHolds: () => false,
    tillOutboxAdd: (o) => sent.push(o), noteClaimed: () => {}, tillLogIn: () => {}, formatAmount: String,
    tillDeliverSoon: () => {}, TILL_IN_FLIGHT: 'busy.', console: { log() {}, warn() {}, error() {} },
  }).tillQuoteLanded;
  const entry = { lockPub, tillTo: 'npub', tillPass: 'p' };
  let threw = false;
  try { mk(false)(null, entry, 'q1', 'sat', [{ amount: 8, secret: 's' }], () => dropped.push('q1')); } catch (e) { threw = true; }
  ok(threw && sent.length === 0 && dropped.length === 0, 'POS-H1 a mint that ignored the lock: nothing to the outbox, the quote kept',
    JSON.stringify({ threw, sent: sent.length, dropped }));
  mk(true)(null, entry, 'q2', 'sat', [{ amount: 8, secret: 's' }], () => dropped.push('q2'));
  ok(sent.length === 1 && dropped[0] === 'q2', 'POS-H1 ecash locked to the keeper still goes as before');
});

(async () => {
  for (const [name, fn] of cases) {
    try { await fn(); } catch (e) { ok(false, name + ' ran', (e && e.stack) || e); }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
