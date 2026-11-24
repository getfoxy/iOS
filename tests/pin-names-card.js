'use strict';
/* pin-names-card.js — a card PIN goes to one card, named (red team 2026-11-22/23 CRD-C3). Held twice:
 *
 *   1. At run time, by the wallet: every card function that takes a PIN refuses one with no card named (`no-card`, 08a-flashcard.js
 *      `cardPinUnbound`) before the card is asked anything: `only` (the card's key), `card` (a drop-off's card), or `anyCard: true`,
 *      which only a blank card's set-up says. Run here on the real wallet with FOXY_PIN_STRICT=1, so no call is excused.
 *   2. In the source, read with TypeScript's parser (a word in a comment or a string is never a call, a key or a name): every call into
 *      the wallet's card functions that may carry a PIN, however it is written (W.cardX, W['cardX'], (a ? W.cardX : W.cardY).call(W, ..),
 *      .apply), names its card: an object key `only` or the `{ only }` shorthand, `this.fcFlowOnly(flow)` (the card a flow was bound
 *      to by fcFlowStart), a `card:` key, or a card passed by place (cardKeysAsk); `anyCard: true` is accepted only for cardSetUp and
 *      cardSetUpFor. Options the reader cannot see (a parameter, a value made elsewhere) are read as carrying a PIN, and such a call
 *      must be a listed exception, keyed by its own line, with its reason; a listed exception that matches nothing fails.
 *   And the wallet function called reads the card it is given (its body, or the helper it hands its options to, reads o.only/o.card).
 *
 *     node tests/pin-names-card.js
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { join, byFolder } = require('./joined-parts');

const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (good, what, said) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) { failed += 1; if (said) console.log('     ' + String(said).split('\n').join('\n     ')); } };

/* the wallet's card functions that take a PIN in their options; cardKeysAsk takes the card and the PIN by place */
const PIN_FNS = ['cardSetUp', 'cardSetUpFor', 'cardGuestLook', 'cardMend', 'cardGiveUp', 'cardClaim', 'cardChangePin', 'cardReset', 'cardEmptyAndReset',
  'cardSetLimit', 'cardWrite', 'cardAdd', 'cardTransfer', 'cardPay', 'cardPickupPay', 'cardWithdraw', 'cardRenew', 'cardPickup'];
const BY_PLACE = { cardKeysAsk: { card: 1, pin: 2 } };
const ANY_CARD_OK = ['cardSetUp', 'cardSetUpFor'];
/* "<file>:<the call's line, trimmed>" → why that call need not show its card here */
const EXCEPTIONS = {
  'build/wallet/21a-flashcard.js:return FoxyWallet.cardReset(link, o);': "cardEmptyAndReset hands its caller's options on whole, `only` with them; the wallet's own check refuses them unnamed at both entries",
};

/* ---- the run-time refusal ---------------------------------------------------------------------------------------------------- */
async function runtime() {
  const was = process.env.FOXY_PIN_STRICT;
  process.env.FOXY_PIN_STRICT = '1';
  const { loadReal } = require('./harness');
  const ctx = loadReal({});
  if (was === undefined) delete process.env.FOXY_PIN_STRICT; else process.env.FOXY_PIN_STRICT = was;
  const W = ctx.W || ctx.FoxyWallet || (ctx.window && ctx.window.FoxyWallet) || ctx;
  let sent = 0;
  const link = { send: () => { sent += 1; return Promise.reject(Object.assign(new Error('no card here'), { card: 'gone' })); } };
  const KEY = '02' + '11'.repeat(32);
  const outcome = async (fn, opts) => { try { await W[fn](link, opts); return 'went on'; } catch (e) { return (e && e.card) || String(e && e.message); } };
  for (const fn of PIN_FNS) {
    if (typeof W[fn] !== 'function') { ok(false, fn + ' is a function of the wallet'); continue; }
    const before = sent;
    const got = await outcome(fn, { pin: '1234' });
    ok(got === 'no-card' && sent === before, fn + ': a PIN with no card named is refused (no-card), and nothing is sent to the card', got);
  }
  ok(await outcome('cardChangePin', { newPin: '4321' }) === 'no-card', 'cardChangePin: a new PIN with no card named is refused too');
  for (const fn of ['cardWrite', 'cardWithdraw', 'cardMend', 'cardChangePin']) {
    const got = await outcome(fn, fn === 'cardChangePin' ? { newPin: '4321', only: KEY } : { pin: '1234', only: KEY });
    ok(got !== 'no-card', fn + ': with its card named (only), the call goes past the check', got);
  }
  ok(await outcome('cardPickup', { pin: '1234', card: KEY }) !== 'no-card', 'cardPickup: a drop-off\'s card (card:) names it');
  ok(await outcome('cardSetUp', { pin: '1234', anyCard: true }) !== 'no-card', 'cardSetUp: a blank card\'s set-up says anyCard, and goes on');
  ok(await outcome('cardWrite', { owner: true }) !== 'no-card' && await outcome('cardPay', { amount: 1 }) !== 'no-card', 'a call with no PIN is not this check\'s to refuse');
}

/* ---- the source reading ------------------------------------------------------------------------------------------------------ */
const fnLike = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);
const WALLET = (e) => ts.isIdentifier(e) && (e.text === 'W' || e.text === 'FoxyWallet');
/* the card function names a callee reaches: W.cardX, W['cardX'], (c ? W.cardX : W.cardY), and those with .call/.apply */
function calleeNames(e) {
  if (ts.isParenthesizedExpression(e)) return calleeNames(e.expression);
  if (ts.isConditionalExpression(e)) { const a = calleeNames(e.whenTrue), b = calleeNames(e.whenFalse); return a && b ? a.concat(b) : (a || b); }
  if (ts.isPropertyAccessExpression(e) && WALLET(e.expression)) return [e.name.text];
  if (ts.isElementAccessExpression(e) && WALLET(e.expression) && ts.isStringLiteralLike(e.argumentExpression)) return [e.argumentExpression.text];
  return null;
}
/* what an options expression says, as far as it can be read: { pin, names, anyCard, unknown } */
/* `names`: the card is named on every way through the options (an Object.assign with one argument that always names it; a choice
 * whose branches both do, or whose other branch is empty and whose condition is the very value named: `only ? { only } : {}`,
 * `x.key ? { only: x.key } : {}`, where a missing value means no card is known and the wallet refuses the PIN at run time).
 * `onlyText`: the value an object literal names its card with. `pin`: a PIN may be in it on some way through. */
function readOpts(e, scope, depth) {
  const r = { pin: false, names: false, anyCard: false, unknown: false, onlyText: '' };
  const add = (x) => { r.pin = r.pin || x.pin; r.names = r.names || x.names; r.anyCard = r.anyCard || x.anyCard; r.unknown = r.unknown || x.unknown; };
  if (!e || depth > 6) { r.unknown = true; return r; }
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || (ts.isTypeAssertionExpression && ts.isTypeAssertionExpression(e))) return readOpts(e.expression, scope, depth);
  if (ts.isObjectLiteralExpression(e)) {
    for (const p of e.properties) {
      const key = (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) ? p.name.text : null;
      if (ts.isSpreadAssignment(p)) { add(readOpts(p.expression, scope, depth + 1)); continue; }
      const value = ts.isPropertyAssignment(p) ? p.initializer : null;
      const literalOff = value && (value.kind === ts.SyntaxKind.FalseKeyword || value.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(value) && value.text === 'undefined'));
      if ((key === 'pin' || key === 'newPin') && !literalOff) r.pin = true;
      if ((key === 'only' || key === 'card') && !literalOff) { r.names = true; r.onlyText = value ? value.getText() : key; }
      if (key === 'anyCard' && value && value.kind === ts.SyntaxKind.TrueKeyword) r.anyCard = true;
    }
    return r;
  }
  if (ts.isConditionalExpression(e)) {
    const a = readOpts(e.whenTrue, scope, depth + 1), b = readOpts(e.whenFalse, scope, depth + 1);
    const empty = (x) => ts.isObjectLiteralExpression(x) && x.properties.length === 0;
    let cond = e.condition;
    while (ts.isParenthesizedExpression(cond)) cond = cond.expression;
    if (ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) cond = cond.right;
    const guarded = a.names && empty(e.whenFalse) && a.onlyText && cond.getText() === a.onlyText;
    r.pin = a.pin || b.pin; r.anyCard = a.anyCard || b.anyCard; r.unknown = a.unknown || b.unknown;
    r.names = (a.names && b.names) || guarded;
    return r;
  }
  if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
    const a = readOpts(e.left, scope, depth + 1), b = readOpts(e.right, scope, depth + 1);
    r.pin = a.pin || b.pin; r.anyCard = a.anyCard || b.anyCard; r.unknown = a.unknown || b.unknown; r.names = a.names && b.names;
    return r;
  }
  if (ts.isCallExpression(e)) {
    const c = e.expression;
    // Object.assign(a, b, ...): all of them
    if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === 'Object' && c.name.text === 'assign') { e.arguments.forEach((a) => add(readOpts(a, scope, depth + 1))); return r; }
    // this.fcFlowOnly(flow): the card a flow was bound to (fcFlowStart)
    if (ts.isPropertyAccessExpression(c) && c.name.text === 'fcFlowOnly') { r.names = true; return r; }
    r.unknown = true;
    return r;
  }
  if (ts.isIdentifier(e)) {
    if (e.text === 'undefined') return r;
    const d = declOf(e.text, scope);
    if (d === 'param' || !d) { r.unknown = true; return r; }
    add(readOpts(d, scope, depth + 1));
    // and what is set on it afterwards: how.onHold = ..., how.only = ...
    return r;
  }
  r.unknown = true;
  return r;
}
/* the initializer `name` was declared with in the innermost of `scope`'s functions that declares it ('param' for a parameter) */
function declOf(name, scope) {
  for (let i = scope.length - 1; i >= 0; i--) {
    const f = scope[i];
    if ((f.parameters || []).some((p) => ts.isIdentifier(p.name) && p.name.text === name)) return 'param';
    let found = null;
    const walk = (n) => { if (found || (n !== f && fnLike(n))) return; if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name) found = n.initializer || null; ts.forEachChild(n, walk); };
    if (f.body) walk(f.body);
    if (found) return found;
  }
  return null;
}
/* the calls of one folder's parts, read joined as they ship (a part alone starts inside an object or a class) */
function pinCalls(parts) {
  const j = join(parts);
  const sf = ts.createSourceFile('joined.js', j.text, ts.ScriptTarget.ES2020, true);
  const out = [];
  const visit = (n, scope) => {
    if (fnLike(n) && n.body) scope = scope.concat([n]);
    if (ts.isCallExpression(n)) {
      let callee = n.expression, args = n.arguments.slice();
      if (ts.isPropertyAccessExpression(callee) && ['call', 'apply'].includes(callee.name.text) && calleeNames(callee.expression)) {
        const viaApply = callee.name.text === 'apply';
        callee = callee.expression;
        args = viaApply ? (args[1] && ts.isArrayLiteralExpression(args[1]) ? args[1].elements.slice() : [null, null, null]) : args.slice(1);
      }
      const names = calleeNames(callee);
      const mine = names && names.filter((x) => PIN_FNS.includes(x) || BY_PLACE[x]);
      if (mine && mine.length) {
        const at = j.where(n.getStart());
        const file = at.file, line = at.line, key = file + ':' + at.lineText;
        for (const fn of mine) {
          let pin, named, any = false, unknown = false;
          if (BY_PLACE[fn]) {
            const p = args[BY_PLACE[fn].pin], c = args[BY_PLACE[fn].card];
            pin = !!p && !(ts.isStringLiteralLike(p) && p.text === '');
            named = !!c && !(c.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(c) && c.text === 'undefined'));
          } else {
            const o = readOpts(args[1], scope, 0);
            pin = o.pin || o.unknown; named = o.names; any = o.anyCard; unknown = o.unknown;
          }
          if (!pin) continue;
          out.push({ file, line, fn, key, named, any, unknown, text: n.getText().replace(/\s+/g, ' ').slice(0, 160) });
        }
      }
    }
    ts.forEachChild(n, (c) => visit(c, scope));
  };
  visit(sf, []);
  return out;
}
/* the wallet's card functions: does each read the card it is given (o.only / o.card, itself or in a helper handed its options)? */
function readsCard(files) {
  const bodies = {}, helpers = {};
  {
    const sf = ts.createSourceFile('wallet.js', join(files.filter(([f]) => f.startsWith('build/wallet/'))).text, ts.ScriptTarget.ES2020, true);
    const walk = (n) => {
      if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && /^card\w+$/.test(n.name.text) && ts.isFunctionExpression(n.initializer)) bodies[n.name.text] = n.initializer;
      if (ts.isFunctionDeclaration(n) && n.name) helpers[n.name.text] = n;
      ts.forEachChild(n, walk);
    };
    walk(sf);
  }
  const reads = (fn) => {
    const param = fn.parameters[1] && ts.isIdentifier(fn.parameters[1].name) ? fn.parameters[1].name.text : null;
    let hit = false;
    const aliases = new Set(['o', 'o0', 'opts'].concat(param ? [param] : []));
    const walk = (n) => {
      if (hit) return;
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && aliases.has(n.expression.text) && ['only', 'card'].includes(n.name.text)) { hit = true; return; }
      ts.forEachChild(n, walk);
    };
    walk(fn.body);
    return hit;
  };
  const handsOpts = (n) => n.arguments.some((a) => /(^|[^\w$.])(o|o0|opts)\b/.test(a.getText()));
  const honours = (fn, depth, seen) => {
    if (reads(fn)) return true;
    if (depth >= 3) return false;
    let hit = false;
    const walk = (n) => {
      if (hit) return;
      if (ts.isCallExpression(n) && handsOpts(n)) {
        // a helper (cardTake(link, opts || {}, ..)) or another card function of the wallet (self.cardPay(link, o)) handed these options
        const c = n.expression;
        const name = ts.isIdentifier(c) ? c.text : (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) && ['self', 'FoxyWallet', 'this'].includes(c.expression.text)) ? c.name.text : null;
        // (cardPinUnbound only asks whether a card is named: it never compares one with the card held up)
        const target = name && name !== 'cardPinUnbound' && !seen.has(name) ? (ts.isIdentifier(c) ? helpers[name] : bodies[name]) : null;
        if (target) {
          seen.add(name);
          if (honours(target, depth + 1, seen)) { hit = true; return; }
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(fn.body);
    return hit;
  };
  return (name) => (BY_PLACE[name] ? true : !!bodies[name] && honours(bodies[name], 0, new Set()));
}

function check(files) {
  const calls = Object.values(byFolder(files)).flatMap((parts) => pinCalls(parts));
  const reads = readsCard(files);
  const bad = [], deaf = [], wrongAny = [], used = new Set();
  for (const c of calls) {
    if (EXCEPTIONS[c.key]) { used.add(c.key); continue; }
    if (c.any && !ANY_CARD_OK.includes(c.fn)) wrongAny.push(c);
    else if (!c.named && !(c.any && ANY_CARD_OK.includes(c.fn))) bad.push(c);
    else if (c.named && !reads(c.fn)) deaf.push(c);
  }
  return { calls, bad, deaf, wrongAny, stale: Object.keys(EXCEPTIONS).filter((k) => !used.has(k)) };
}
const sources = () => ['build/app', 'build/wallet'].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).sort()
  .map((f) => [d + '/' + f, fs.readFileSync(path.join(ROOT, d, f), 'utf8')]));
const where = (list) => list.map((c) => c.file + ':' + c.line + ' ' + c.fn + ': ' + c.text).join('\n');

(async () => {
  // 1. the wallet refuses an unnamed PIN at run time
  await runtime();

  // 2. the source as it is
  const real = sources();
  const r = check(real);
  ok(r.calls.length >= 30, 'the calls that may send a card PIN are found (' + r.calls.length + ')');
  ok(r.bad.length === 0, 'every one names its card, or is a set-up saying anyCard, or a listed exception', where(r.bad));
  ok(r.wrongAny.length === 0, 'anyCard is said only by a set-up', where(r.wrongAny));
  ok(r.deaf.length === 0, 'and the wallet function each calls reads the card it is given', where(r.deaf));
  ok(r.stale.length === 0, 'every listed exception still matches a call', r.stale.join('\n'));
  for (const fn of ['cardWrite', 'cardWithdraw', 'cardMend', 'cardGiveUp', 'cardTransfer', 'cardRenew', 'cardEmptyAndReset', 'cardClaim', 'cardGuestLook',
    'cardPickup', 'cardKeysAsk', 'cardSetLimit', 'cardPay', 'cardPickupPay', 'cardChangePin', 'cardSetUp', 'cardSetUpFor']) {
    ok(r.calls.some((c) => c.fn === fn && c.file.startsWith('build/app/')), 'the page calls ' + fn + ' with a PIN, and it is read here');
  }

  // 3. failing first: a card taken out of a call, each way a card is named, and each way the old reading was fooled
  const swap = (file, from, to) => real.map(([f, t]) => [f, f === file ? t.replace(from, to) : t]);
  const app = 'build/app/26f-flashcard.js';
  const W7507 = 'return W.cardWrite(link, { pin: pin || undefined, progress, only: card.key });';
  const cases = [
    ['a key (only: card.key) taken out', app, W7507, 'return W.cardWrite(link, { pin: pin || undefined, progress });'],
    ['only in a comment', app, W7507, 'return W.cardWrite(link, { pin: pin || undefined, progress /* only */ });'],
    ['only in a string', app, W7507, "return W.cardWrite(link, { pin: pin || undefined, progress, note: 'only' });"],
    ['.only read off something', app, W7507, 'return W.cardWrite(link, { pin: pin || undefined, progress, why: card.only });'],
    ['only: undefined', app, W7507, 'return W.cardWrite(link, { pin: pin || undefined, progress, only: undefined });'],
    ['written W.cardWrite.call(W, ..)', app, W7507, 'return W.cardWrite.call(W, link, { pin: pin || undefined, progress });'],
    ["written W['cardWrite'](..)", app, W7507, "return W['cardWrite'](link, { pin: pin || undefined, progress });"],
    ['options from a closure', app, W7507, 'return W.cardWrite(link, mk());'],
    ['anyCard said outside a set-up', app, W7507, 'return W.cardWrite(link, { pin: pin || undefined, progress, anyCard: true });'],
    ['a flow (fcFlowOnly)', app, 'W.cardRenew(link, Object.assign({ pin, on, progress }, this.fcFlowOnly(f)))', 'W.cardRenew(link, Object.assign({ pin, on, progress }, {}))'],
    ['a drop-off (card: flow.card)', 'build/app/26v-card-delivery.js', 'W.cardPickup(link, { pin: flow.pin, card: flow.card })', 'W.cardPickup(link, { pin: flow.pin })'],
    ['an options object built above', app, 'const how = Object.assign(owner ? { owner: true } : { pin: pin || undefined }, x.key ? { only: x.key } : {});', 'const how = Object.assign(owner ? { owner: true } : { pin: pin || undefined }, {});'],
    ['a card passed by place', app, 'W.cardKeysAsk(link, c, pin)', 'W.cardKeysAsk(link, null, pin)'],
    ["the till's payment (.call on a choice of two)", app, 'pinCard ? { only: pinCard } : {},', '{},'],
    ['a new change of PIN', app, 'return W.cardChangePin(link, { newPin: a, only: key });', 'return W.cardChangePin(link, { newPin: a });'],
    ['in the wallet', 'build/wallet/08j-card-delivery.js', 'FoxyWallet.cardWrite(link, { pin: o.pin, only: key })', 'FoxyWallet.cardWrite(link, { pin: o.pin })'],
  ];
  for (const [what, file, from, to] of cases) {
    const t = real.find(([f]) => f === file)[1];
    ok(t.includes(from), 'the call to break is in ' + file + ' (' + what + ')');
    const b = check(swap(file, from, to));
    ok(b.bad.length + b.wrongAny.length >= 1 && b.bad.concat(b.wrongAny).every((c) => c.file === file), 'caught: ' + what, where(b.bad.concat(b.wrongAny)) || '(nothing caught)');
  }
  // a new call is never excused by an exception for another one (exceptions are per call, not per function)
  {
    const b = check(swap('build/wallet/21a-flashcard.js', '    cardMend: function (link, opts) {', '    cardZz: function (link, o) { return FoxyWallet.cardReset(link, o, 1); },\n    cardMend: function (link, opts) {'));
    ok(b.bad.some((c) => c.fn === 'cardReset' && /, 1\)/.test(c.text)), 'a new cardReset with options unseen is caught, though another cardReset is a listed exception', where(b.bad));
  }
  // a wallet function that stops reading `only`
  {
    const file = 'build/wallet/21a-flashcard.js';
    const t = real.find(([f]) => f === file)[1];
    const at = t.indexOf('    cardMend: function (link, opts) {');
    const end = t.indexOf('\n    },\n', at);
    const body = t.slice(at, end);
    ok(/\bo\.only\b/.test(body), 'cardMend reads o.only, to be taken out');
    const b = check(real.map(([f, s]) => [f, f === file ? s.replace(body, body.replace(/\bo\.only\b/g, 'o.onlyNot')) : s]));
    ok(b.deaf.some((c) => c.fn === 'cardMend'), 'a wallet function that no longer reads the card it is given is caught', where(b.deaf));
  }
  // an exception whose call is gone is stale
  {
    const b = check(swap('build/wallet/21a-flashcard.js', 'return FoxyWallet.cardReset(link, o);', 'return FoxyWallet.cardReset(link, Object.assign({}, o));'));
    ok(b.stale.length === 1, 'an exception that matches no call any more is caught', b.stale.join(', '));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
