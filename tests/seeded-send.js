'use strict';
/* seeded-send.js — cashu-ts's send() is only ever asked of a wallet built on the seed.
 *
 *     node tests/seeded-send.js
 *
 * cashu-ts's `send()` takes an offline exact-match path for a wallet whose
 * default outputs are random (one built with no seed), and 4.13.1 changed that
 * path: it now swaps locked inputs instead of forwarding them, and
 * `sendOffline()` keeps each proof's DLEQ. Foxy's sends are untouched by it
 * because every `send()` it makes is on the connected wallet, or its dollar
 * twin, which are built on the seed (deterministic outputs, so the path is
 * never taken). The wallets built with no seed (the till's, a move between
 * mints, a card's top-up, a swap's quote) never send. Nothing in the code said
 * so, and Web/VENDOR.md said every wallet was seeded, which is not true.
 *
 * Held two ways:
 *  - here, by reading the wallet's source: `sendOffline` is called nowhere, and
 *    no `send()` is made on a name that was given a wallet built with no seed
 *    (`newWallet` without `bip39seed`, or cashu-ts's `Wallet` itself); every
 *    wallet send() is listed, and a new one fails until it is looked at and
 *    added to SENDS;
 *  - at run time, by tests/harness.js's `loadReal`: cashu-ts's own `send` and
 *    `sendOffline` refuse on any wallet `newWallet` did not mark `foxySeeded`,
 *    in every suite, and the suite fails as it ends (`unseededSends`). */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { loadReal, unseededSends } = require('./harness');

const ROOT = path.join(__dirname, '..');
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail !== undefined && !good ? ' — ' + detail : ''));
  if (good) passed += 1; else failed += 1;
};

/* Every wallet send() in the wallet today, by part. A new one is looked at
 * (is its wallet the connected one, or one built on the seed?) and added. */
const SENDS = {
  /* tillRelock (POS-H1 part 3): an invoice's unlocked ecash locked to the sale's key, on the claim's own wallet (the connected
   * one, its dollar twin, or `awayWallet`'s, all built on the seed); the locked outputs are written on the quote's record before
   * the request leaves (`tillRelocked`), and what is over is change from the seed's counters. */
  '08d-till.js': 1,
  '16-sending.js': 1,
  '16a-onchain.js': 1,
  '16b-two-balances.js': 2,
  '19-bill-split.js': 4,
  /* _requestHeal (backlog 498): one of the phone's own pieces swapped to end a run of counters refused request payments left
   * unsigned, on the connected wallet (`need()`) or its dollar twin (`unitWalletNow`), both built on the seed; deterministic
   * outputs, as `tidyChange`'s.
   * _cardReseed (Build 30, card-money-fix3): a card's payments taken with no route (outputs with no counter) swapped into the seed's
   * own, on the same wallet as the heal (`need()` or `unitWalletNow`), deterministic outputs, under the heal's cap and the budget. */
  '20-helpers.js': 2,
};

const isFn = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

/* Does this function declare `name` itself (a parameter, or a var/let/const in
 * its own body, not a nested function's)? */
function declares(fn, name) {
  if ((fn.parameters || []).some((p) => ts.isIdentifier(p.name) && p.name.text === name)) return 'param';
  let found = null;
  const walk = (n) => {
    if (found || (n !== fn && isFn(n))) return;
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name) found = 'var';
    if (ts.isFunctionDeclaration(n) && n.name && n.name.text === name && n !== fn) found = 'var';
    ts.forEachChild(n, walk);
  };
  if (fn.body) ts.forEachChild(fn.body, walk);
  return found;
}

/* The options of a newWallet(url, opts) call carry a seed: an object literal
 * with bip39seed, both arms of a conditional doing so, or a name (read where it
 * is built, which this does not follow: the run-time guard covers it). */
function seededOpts(e) {
  if (!e) return false;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isObjectLiteralExpression(e)) return e.properties.some((p) => p.name && ts.isIdentifier(p.name) && p.name.text === 'bip39seed');
  if (ts.isConditionalExpression(e)) return seededOpts(e.whenTrue) && seededOpts(e.whenFalse);
  if (ts.isIdentifier(e)) return e.text !== 'undefined';
  return false;
}

/* Calls in `e` that build a wallet with no seed. */
function unseededBuilds(e) {
  const out = [];
  const walk = (n) => {
    if (n !== e && isFn(n)) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'newWallet' && !seededOpts(n.arguments[1])) out.push(n);
    if (ts.isNewExpression(n)) {
      const c = n.expression;
      if ((ts.isPropertyAccessExpression(c) && c.name.text === 'Wallet') || (ts.isIdentifier(c) && c.text === 'Wallet')) out.push(n);
    }
    ts.forEachChild(n, walk);
  };
  walk(e);
  return out;
}

/* Everything given to `name` in `scope`, its nested functions included unless
 * one declares the name again. */
function givenTo(scope, name) {
  const out = [];
  const walk = (n) => {
    if (n !== scope && isFn(n) && declares(n, name)) return;
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer) out.push(n.initializer);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && n.left.text === name) out.push(n.right);
    ts.forEachChild(n, walk);
  };
  walk(scope);
  return out;
}

/* Read a joined source; answers the problems and the wallet send() sites. */
function scan(text, where) {
  const sf = ts.createSourceFile('w.js', text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.JS);
  const problems = [], sends = [];
  const at = (n) => where(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const method = n.expression.name.text, recv = n.expression.expression;
      if (method === 'sendOffline') problems.push(at(n) + ': sendOffline() is called (Foxy never calls it; a wallet with no seed keeps the DLEQ there since 4.13.1)');
      // a wallet's send is (amount, proofs, config?, outputs?); a card link's is send(apdu)
      if (method === 'send' && n.arguments.length >= 2) {
        sends.push(at(n));
        if (!ts.isIdentifier(recv)) {
          if (unseededBuilds(recv).length) problems.push(at(n) + ': send() on a wallet built with no seed');
        } else {
          let scope = n.parent;
          while (scope && !(isFn(scope) && declares(scope, recv.text))) scope = scope.parent;
          if (!scope) scope = sf;
          givenTo(scope, recv.text).forEach((e) => {
            if (unseededBuilds(e).length) problems.push(at(n) + ': send() on `' + recv.text + '`, which is given a wallet built with no seed at ' + at(e));
          });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { problems, sends };
}

// the wallet as it is joined (tools/join-sources.py: a GENERATED line, then the parts in name order)
const dir = path.join(ROOT, 'build', 'wallet');
const parts = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
const lineOf = [null, ['(header)', 1]];
let joined = '// header\n';
parts.forEach((f) => {
  let t = fs.readFileSync(path.join(dir, f), 'utf8');
  if (!t.endsWith('\n')) t += '\n';
  const n = t.split('\n').length - 1;
  for (let i = 1; i <= n; i++) lineOf.push([f, i]);
  joined += t;
});
const whereIs = (l) => (lineOf[l] ? lineOf[l][0] + ':' + lineOf[l][1] : 'line ' + l);
const got = scan(joined, whereIs);
ok(got.problems.length === 0, 'no send() or sendOffline() on a wallet built with no seed', '\n        ' + got.problems.join('\n        '));
const byPart = {};
got.sends.forEach((s) => { const f = s.split(':')[0]; byPart[f] = (byPart[f] || 0) + 1; });
ok(JSON.stringify(byPart) === JSON.stringify(SENDS), 'every wallet send() is one already looked at (SENDS)',
  'found ' + JSON.stringify(byPart) + ' at ' + got.sends.join(', '));
// the app makes no wallet of its own and sends through the wallet's functions only
const app = fs.readdirSync(path.join(ROOT, 'build', 'app')).filter((f) => f.endsWith('.js'))
  .map((f) => fs.readFileSync(path.join(ROOT, 'build', 'app', f), 'utf8')).join('\n');
ok(!/CashuTS\.Wallet\b|\.sendOffline\s*\(/.test(app), 'the app builds no cashu-ts wallet and calls no sendOffline');

// the reading itself catches what it is for
const bad = scan([
  'function a(m) { var w = newWallet(m, {}); return w.send(5, [], { includeFees: true }); }',
  'function b(m) { var src = newWallet(m, m ? undefined : { unit: "usd" }); src.send(1, []); }',
  'function c(m) { return newWallet(m).send(1, []); }',
  'function d(w) { return w.sendOffline(1, []); }',
  'function e(m) { var w = new window.CashuTS.Wallet(m); w.send(1, []); }',
].join('\n'), (l) => 'line ' + l);
ok(bad.problems.length === 5, 'and the reading finds a send on each kind of wallet with no seed', bad.problems.join(' | '));
const good = scan([
  'function a(m) { var w; try { w = needLocal(); } catch (e) {} return w.send(5, [], { includeFees: true }); }',
  'function b(m, seed) { var w = newWallet(m, { bip39seed: seed }); w.send(1, []); var x = newWallet(m, {}); return x.loadMint(); }',
  'function c(link) { return link.send("00a4"); }',
  'function d(m) { var w = newWallet(m, {}); return function (w) { return w.send(1, []); }; }',
].join('\n'), (l) => 'line ' + l);
ok(good.problems.length === 0 && good.sends.length === 3, 'and lets a seeded one, a card link and a name given again pass', good.problems.join(' | ') + ' ' + good.sends.length);

// at run time: the harness's page refuses a send on a wallet with no seed
(async () => {
  const c = loadReal();
  const before = unseededSends.length;
  const plain = new c.window.CashuTS.Wallet('https://m.test');
  const said = await plain.send(1, [], { includeFees: true }).then(() => '', (e) => e.message);
  const saidOff = await Promise.resolve().then(() => plain.sendOffline(1, [])).then(() => '', (e) => e.message);
  ok(/wallet built with no seed/.test(said) && /wallet built with no seed/.test(saidOff),
    'the test page refuses send() and sendOffline() on a wallet built with no seed', said + ' | ' + saidOff);
  ok(unseededSends.length === before + 2, 'and writes both down, for the suite to fail on as it ends', unseededSends.length - before);
  // this suite's own two were asked for
  unseededSends.length = before;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('THREW', e && e.stack || e); process.exit(1); });
