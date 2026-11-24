'use strict';
/* pin-names-card.js — a rule written twice: every call into the wallet's card API that sends a card PIN names the card it is for
 * (red team 2026-11-22/23 CRD-C3: a PIN sent with no card named went to the next card held up). Read as source, no card.
 *
 *   - every `W.card...(` / `FoxyWallet.card...(` call in build/app and build/wallet whose options carry a PIN (`pin`, `newPin`, or an
 *     options object built a few lines up that does) also names its card: `only` (a key, `{ only }`, or `this.fcFlowOnly(flow)`, the
 *     card a flow was bound to by fcFlowStart), `card:` (the card a drop-off is for), or a card passed where the wallet function takes
 *     one (`cardKeysAsk(link, card, pin)`);
 *   - and the wallet function called reads what it was given: its body (or the one it hands to) reads `only` or `card`, so an `only:`
 *     the wallet ignores is caught too;
 *   - the exceptions are listed below with their reasons, and each must still match a call, so the list cannot go stale.
 *
 *     node tests/pin-names-card.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (good, what, said) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) { failed += 1; if (said) console.log('     ' + String(said).split('\n').join('\n     ')); } };

/* Reviewed exceptions: "<file>:<function called>" → why the call need not name a card. */
const EXCEPTIONS = {
  'build/app/26f-flashcard.js:cardSetUp': 'set-up of a card with no owner and no PIN yet: the PIN is the new one this flow gives it, and there is no earlier key to name',
  'build/app/26j-card-wheel.js:cardSetUp': 'the same set-up, from the set-up wheel',
  'build/app/26f-flashcard.js:cardSetUpFor': "a holder's card set up for its holder: blank as above; the PIN is the one being set",
  'build/app/26f-flashcard.js:cardChangePin': "a NEW PIN, sealed under this phone's owner proof, so only a card this phone owns takes it; names no card, so with two cards of one owner the one held up takes it (low: noted for the keeper, 2026-11-24)",
};

/* ---- reading the source -------------------------------------------------------------------------------------------------------- */
function closeOf(s, open) { // index just past the bracket that closes s[open]
  const pair = { '(': ')', '{': '}', '[': ']' };
  const stack = [];
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '/' && s[i + 1] === '/') { i = s.indexOf('\n', i); if (i < 0) break; continue; } // a line comment
    if (c === '/' && s[i + 1] === '*') { i = s.indexOf('*/', i + 2) + 1; if (i <= 0) break; continue; } // a block comment
    if (c === "'" || c === '"' || c === '`') { // skip a string (no nesting of templates needed here)
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++;
      continue;
    }
    if (pair[c]) stack.push(pair[c]);
    else if (c === ')' || c === '}' || c === ']') { stack.pop(); if (!stack.length) return i + 1; }
  }
  return s.length;
}
/* the statement that starts at s[at], to its `;` (or line end) outside any bracket */
function statement(s, at) {
  for (let i = at, depth = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'" || c === '"' || c === '`') { for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++; continue; }
    if ('({['.includes(c)) depth++;
    else if (')}]'.includes(c)) depth--;
    else if ((c === ';' || c === '\n') && depth <= 0) return s.slice(at, i);
  }
  return s.slice(at);
}
/* the wallet's card API: name → { params, body } */
function walletApi(files) {
  const api = {};
  const helpers = {};
  for (const [f, s] of files) {
    const re = /^\s{4}(card\w+): function \(([^)]*)\) \{/gm;
    let m;
    while ((m = re.exec(s))) api[m[1]] = { params: m[2].split(',').map((x) => x.trim()), body: s.slice(m.index, closeOf(s, s.indexOf('{', m.index + m[0].length - 1))), file: f };
    const hr = /^\s*function (\w+)\(([^)]*)\) \{/gm;
    while ((m = hr.exec(s))) helpers[m[1]] = s.slice(m.index, closeOf(s, s.indexOf('{', m.index + m[0].length - 1)));
  }
  return { api, helpers };
}
/* the PIN-sending calls of one file: { file, fn, line, args, seen } */
function pinCalls(file, s) {
  const out = [];
  const re = /\b(?:W|FoxyWallet)\.(card\w+)\s*\(/g;
  let m;
  while ((m = re.exec(s))) {
    const open = m.index + m[0].length - 1;
    const args = s.slice(open + 1, closeOf(s, open) - 1);
    // an options variable built just above (`const how = ...`): read with the call
    let seen = args;
    // the names the arguments use as values (not keys, not calls, not after a dot)
    const ids = [...new Set((args.match(/(?<![\w$.])[A-Za-z_$][\w$]*(?!\s*[:(\w$])/g) || []))].filter((x) => !/^(link|l|t|card|c|pin|on|progress|true|false|null|undefined|this|Object)$/.test(x));
    const before = s.slice(Math.max(0, m.index - 4000), m.index);
    for (const id of ids) {
      const d = new RegExp('(?:const|let|var)\\s+' + id + '\\s*=', 'g');
      let last = -1, dm;
      while ((dm = d.exec(before))) last = dm.index;
      const st = last >= 0 ? statement(before, last) : '';
      // (a function kept in a name is not options: the calls inside it are read where they are)
      if (st && !/=\s*(async\s*)?(function\b|\([^)]*\)\s*=>|\w+\s*=>)/.test(st)) seen += ' /* ' + id + ' = */ ' + st;
    }
    if (!/(^|[^\w$.'"])(pin|newPin)\b(?!\s*:\s*(true|false)\b)/.test(seen)) continue;
    out.push({ file, fn: m[1], line: s.slice(0, m.index).split('\n').length, args, seen });
  }
  return out;
}
const namesCard = (call, api) => {
  if (/(^|[^\w$])only\b/.test(call.seen) || /\.fcFlowOnly\(/.test(call.seen) || /(^|[{,\s])card\s*:/.test(call.seen)) return true;
  const def = api[call.fn];
  if (def) { // a card passed where the wallet takes one
    const at = def.params.indexOf('card');
    if (at > 0) {
      const parts = [];
      let depth = 0, cur = '';
      for (const ch of call.args) { if ('({['.includes(ch)) depth++; if (')}]'.includes(ch)) depth--; if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch; }
      parts.push(cur);
      if (parts[at] && parts[at].trim() && !/^(null|undefined|'')$/.test(parts[at].trim())) return true;
    }
  }
  return false;
};
/* whether a wallet body reads the card it is given, itself or in a helper it hands `link` and these options to (three deep) */
const READS = /\b(o|o0|opts)\.(only|card)\b/;
function bodyHonours(body, wallet, depth, seen) {
  if (READS.test(body)) return true;
  if (depth >= 3) return false;
  const re = /\b(\w+)\(\s*link\b/g;
  let m;
  while ((m = re.exec(body))) {
    const h = m[1];
    // only a helper handed this function's own options (not one given options of its own, `cardLook(link, { short: true })`)
    const args = body.slice(m.index + m[0].length, closeOf(body, body.indexOf('(', m.index)) - 1);
    if (!/(^|[^\w$.])(o|o0|opts)\b(?!\s*:)/.test(args)) continue;
    if (seen.has(h) || !wallet.helpers[h]) continue;
    seen.add(h);
    if (bodyHonours(wallet.helpers[h], wallet, depth + 1, seen)) return true;
  }
  return false;
}
const honours = (fn, wallet) => {
  const def = wallet.api[fn];
  if (!def) return false;
  if (def.params.includes('card')) return true;
  return bodyHonours(def.body, wallet, 0, new Set());
};

function check(files) {
  const wallet = walletApi(files.filter(([f]) => f.startsWith('build/wallet/')));
  const calls = files.flatMap(([f, s]) => pinCalls(f, s));
  const bad = [], deaf = [], used = new Set();
  for (const c of calls) {
    const key = c.file + ':' + c.fn;
    if (EXCEPTIONS[key]) { used.add(key); continue; }
    if (!namesCard(c, wallet.api)) bad.push(c);
    else if (!honours(c.fn, wallet)) deaf.push(c);
  }
  return { calls, bad, deaf, stale: Object.keys(EXCEPTIONS).filter((k) => !used.has(k)) };
}
const sources = () => ['build/app', 'build/wallet'].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).sort()
  .map((f) => [d + '/' + f, fs.readFileSync(path.join(ROOT, d, f), 'utf8')]));
const where = (list) => list.map((c) => c.file + ':' + c.line + ' ' + c.fn + '(' + c.args.replace(/\s+/g, ' ').slice(0, 140) + ')').join('\n');

// 1. the tree as it is
const real = sources();
const r = check(real);
ok(r.calls.length >= 25, 'the calls that send a card PIN are found (' + r.calls.length + ')');
ok(r.bad.length === 0, 'every one names its card, or is a reviewed exception', where(r.bad));
ok(r.deaf.length === 0, 'and the wallet function each calls reads the card it is given', where(r.deaf));
ok(r.stale.length === 0, 'every reviewed exception still matches a call', r.stale.join('\n'));
for (const fn of ['cardWrite', 'cardWithdraw', 'cardMend', 'cardGiveUp', 'cardTransfer', 'cardRenew', 'cardEmptyAndReset', 'cardClaim', 'cardGuestLook', 'cardPickup', 'cardKeysAsk', 'cardSetLimit']) {
  ok(r.calls.some((c) => c.fn === fn && c.file.startsWith('build/app/')), 'the page calls ' + fn + ' with a PIN, and it is read here');
}

// 2. failing first: the same tree with one card taken out of a call, each way a card is named
const swap = (file, from, to) => real.map(([f, s]) => [f, f === file ? s.replace(from, to) : s]);
const cases = [
  ['a key (only: card.key)', 'build/app/26f-flashcard.js', 'return W.cardWrite(link, { pin: pin || undefined, progress, only: card.key });', 'return W.cardWrite(link, { pin: pin || undefined, progress });'],
  ['a flow (fcFlowOnly)', 'build/app/26f-flashcard.js', 'W.cardRenew(link, Object.assign({ pin, on, progress }, this.fcFlowOnly(f)))', 'W.cardRenew(link, Object.assign({ pin, on, progress }, {}))'],
  ['a drop-off (card: flow.card)', 'build/app/26v-card-delivery.js', 'W.cardPickup(link, { pin: flow.pin, card: flow.card })', 'W.cardPickup(link, { pin: flow.pin })'],
  ['an options object built above', 'build/app/26f-flashcard.js', 'const how = Object.assign(owner ? { owner: true } : { pin: pin || undefined }, x.key ? { only: x.key } : {});', 'const how = Object.assign(owner ? { owner: true } : { pin: pin || undefined }, {});'],
  ['a card passed by place', 'build/app/26f-flashcard.js', 'W.cardKeysAsk(link, c, pin)', 'W.cardKeysAsk(link, null, pin)'],
  ['in the wallet', 'build/wallet/08j-card-delivery.js', 'FoxyWallet.cardWrite(link, { pin: o.pin, only: key })', 'FoxyWallet.cardWrite(link, { pin: o.pin })'],
];
for (const [what, file, from, to] of cases) {
  const src = real.find(([f]) => f === file)[1];
  ok(src.includes(from), 'the call to break is in ' + file + ' (' + what + ')');
  const b = check(swap(file, from, to));
  ok(b.bad.length === 1 && b.bad[0].file === file, 'a PIN call with its card taken out is caught: ' + what, where(b.bad));
}
// a wallet function that stops reading `only`
{
  const file = 'build/wallet/21a-flashcard.js';
  const src = real.find(([f]) => f === file)[1];
  const at = src.indexOf('    cardMend: function (link, opts) {');
  const body = src.slice(at, closeOf(src, src.indexOf('{', at + 30)));
  ok(/\bo\.only\b/.test(body), 'cardMend reads o.only, to be taken out');
  const b = check(real.map(([f, s]) => [f, f === file ? s.replace(body, body.replace(/\bo\.only\b/g, 'o.onlyNot')) : s]));
  ok(b.deaf.some((c) => c.fn === 'cardMend'), 'a wallet function that no longer reads the card it is given is caught', where(b.deaf));
}
// an exception whose call is gone is stale
{
  const b = check(swap('build/app/26f-flashcard.js', /W\.cardChangePin\(/g, 'W.cardChangePinX('));
  ok(b.stale.includes('build/app/26f-flashcard.js:cardChangePin'), 'an exception that matches no call any more is caught', b.stale.join(', '));
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
