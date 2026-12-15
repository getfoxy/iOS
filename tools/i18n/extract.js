'use strict';
/* tools/i18n/extract.js — every English string Foxy can put in front of a person, collected from the code and put in
 * the catalog (tools/i18n/catalog.json), so no screen is left in English because nobody picked its words.
 *
 *   node tools/i18n/extract.js            harvest, add what is missing to the catalog, write the generated patterns
 *                                         into Web/foxy-i18n.js, the native keys into Foxy/en.lproj/Localizable.strings,
 *                                         and the translators' list tools/i18n/todo/new-keys.json
 *   node tools/i18n/extract.js --check    harvest only; exit 1 and list what the catalog does not cover
 *   node tools/i18n/extract.js --list     harvest only; print every harvested string with where it is from
 *
 * What is harvested (build/app/*.js, build/wallet/*.js and the page's own overlays Web/foxy-tor-gate.js,
 * Web/foxy-receive-progress.js, Web/foxy-move-progress.js):
 *   - the app: every string literal that reads as words (a sentence, a Title Word, an ALL CAPS label) in a place a
 *     value can come from: a field, a return value, an argument, toast(), an Error, an aria-label or placeholder;
 *     never a comparison, a switch case, an object key, a log line (console.* and the field log), a style, a
 *     storage key, a selector or an attribute name;
 *   - the wallet: the words it hands to a person: thrown errors (reason(e) shows any message it does not
 *     rewrite, so every Error text counts), toasts, the lines a blocked card or a result shows (fields named for
 *     words: message, text, label, title, line, why, sub, ...), and the words of FoxyWallet.reason();
 *   - native: the words the page sends to iOS (the card-tap sheet's lines: cardSession, link.say/again/release,
 *     doneText and CARD_END_WORDS; the scanner's prompt; Face ID reasons) and the Swift texts that reach
 *     FoxyLang.t through a name (Reminder, the scanner and Face ID lists, NativePrompt, bars): into catalog.ios.
 * Joined strings ('Pay ' + x + ' from', `How much to send to ${n}?`) are never cut into loose pieces: each becomes
 * a pattern "Pay {0} from" (catalog.web.patterns plus a generated entry in Web/foxy-i18n.js, GEN_PATTERNS).
 * A choice inside a joined string (c ? 'all' : 'some', n === 1 ? '' : 's') becomes one pattern per choice when
 * there are four or fewer, so a translator always sees whole sentences.
 *
 * Coverage is decided by the real engine (Web/foxy-i18n.js) running a marked pseudo pack (tools/i18n/pseudo.js):
 * a string is covered when, translated, nothing of its English is left outside the marks. */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ts = require(require.resolve('typescript', { paths: [ROOT, path.join(ROOT, 'node_modules')] }));
const ALLOW = JSON.parse(fs.readFileSync(path.join(__dirname, 'allow.json'), 'utf8'));
const ALLOW_STRINGS = new Set(ALLOW.strings);
const ALLOW_WORDS = new Set(ALLOW.words.map((w) => w.toLowerCase()));

/* ---------- sources ---------- */
function partsOf(dir) {
  const abs = path.join(ROOT, dir);
  // ASK FOXY stored public answers (`26x-help-answers.js`) stay English only (keeper decision, Build 35).
  return fs.readdirSync(abs).filter((f) => f.endsWith('.js') && f !== '26x-help-answers.js').sort().map((f) => ({ file: dir + '/' + f, text: fs.readFileSync(path.join(abs, f), 'utf8') }));
}
/* The parts of build/app and build/wallet are pieces of one file (tools/join-sources.py joins them in name order):
 * they are parsed joined, and each line is mapped back to its part. */
function joinedSource(dir) {
  const parts = partsOf(dir);
  const map = [];
  let line = 0;
  for (const p of parts) { map.push({ file: p.file, from: line }); line += p.text.split('\n').length - 1; }
  return { text: parts.map((p) => p.text).join(''), where: (ln) => { let m = map[0]; for (const x of map) if (x.from <= ln) m = x; return m.file + ':' + (ln - m.from + 1); } };
}
const OVERLAYS = ['Web/foxy-tor-gate.js', 'Web/foxy-receive-progress.js', 'Web/foxy-move-progress.js'];

/* ---------- what reads as words ---------- */
const CODEY = /[{}<>;=`\\|^]|^\s*[.#@\/[\]:]|^[a-z][\w-]*[:/]|\$\{|\.(?:js|json|html|css|png|svg|swift)\b|^\w+\.\w+\.|^[a-z]+[A-Z]\w*$/;
const CSSY = /cubic-bezier|\b\d*\.?\d+(?:px|ms|em|rem|vh|vw|deg)\b|\bvar\(--|^(?:rgba?|hsla?|linear-gradient|radial-gradient|url|calc|translate\w*|rotate|scale\w*|inset)\(|\b(?:ease-in|ease-out|infinite|forwards)\b|^#[0-9a-f]{3,8}$|^\d+(?:\.\d+)?s\b/i;
function looksLikeData(s) {
  if (!s || s.length > 900) return true;
  if (/^(?:cashu[AB]|creq[AB]|lnbc|lntb|lnbcrt|lnurl|bc1|tb1|npub1|nsec1|ecashid1|foxyid1|https?:\/\/|wss?:\/\/|mailto:)/i.test(s)) return true;
  if (/^[0-9a-f]{24,}$/i.test(s)) return true;
  if (/\.onion\b/i.test(s)) return true;
  if (/^[+\-−]?\s*(?:\$|₿|USD|BTC)?\s*[\d,.]+(?:\s*(?:sats?|USD|BTC))?$/i.test(s)) return true;
  if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(s)) return true;
  if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?$/i.test(s)) return true;
  return false;
}
/** The words of `s` a translator would change: letters, not a brand, not a unit. */
function wordsOf(s) {
  return (String(s).replace(/\{\d+\}/g, ' ').match(/[A-Za-zÀ-ɏ][A-Za-zÀ-ɏ'’-]*[A-Za-zÀ-ɏ]|[A-Za-z]/g) || [])
    .filter((w) => !ALLOW_WORDS.has(w.toLowerCase().replace(/[’']s$/, '')));
}
/** True for text a person reads: a sentence, a Title Word, an ALL CAPS label. */
function readsAsWords(raw) {
  const s = String(raw).trim();
  if (s.length < 2 || !/[A-Za-z]{2,}/.test(s)) return false;
  if (ALLOW_STRINGS.has(s) || looksLikeData(s)) return false;
  if (CODEY.test(s.replace(/<br>/g, ' ').replace(/^< /, '').replace(/ > /g, ' '))) return false;
  if (CSSY.test(s)) return false;
  // a value made only of numbers and style words ("0 0 auto", "none", "center top"): a style, never words
  if (/^(?:[-+]?\d*\.?\d+%?|auto|none|inherit|initial|unset|center|top|bottom|left|right|normal|bold|solid|dashed|hidden|visible|block|flex|grid|inline|nowrap|wrap|pre-line|ease|linear|both|forwards|row|column|absolute|relative|fixed|static|transparent|currentColor)(?:\s+(?:[-+]?\d*\.?\d+%?|auto|none|inherit|initial|unset|center|top|bottom|left|right|normal|bold|solid|dashed|hidden|visible|block|flex|grid|inline|nowrap|wrap|pre-line|ease|linear|both|forwards|row|column|absolute|relative|fixed|static|transparent|currentColor))*$/i.test(s)) return false;
  if (/^\[[\w -]+\]/.test(s)) return false;                       // a log prefix: [foxy] ...
  if (/^[Mm]\s?-?\d/.test(s) && /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/.test(s)) return false;   // an SVG path
  if (/^\([\w-]+:/.test(s)) return false;                         // a media query
  // words for the person who reads the code, not the one who uses the app: code names in them (seedEnter,
  // FoxyWallet.connect(), a_b)
  if (/\b[a-z]+[A-Z][A-Za-z]*\b|\w\(\)|\bFoxyWallet\b|\bFoxyStore\b|\b\w+_\w+\b/.test(s)) return false;
  const ws = wordsOf(s);
  if (!ws.length) return false;
  if (!/\s/.test(s)) {
    // one token: an ALL CAPS label, a Capitalised word, or a lower-case word that ends a sentence ("loading…")
    if (/^[A-Z][A-Z0-9'’&.-]+[?!…:]?$/.test(s) && /[A-Z]{2,}/.test(s)) return !/^[A-Z0-9_]+$/.test(s) || s.length <= 24 && !/_/.test(s);
    if (/^[A-Z][a-z'’]+[.?!…:]?$/.test(s)) return true;
    if (/^[a-z][a-z'’-]+[.?!…]$/.test(s)) return true;
    return false;
  }
  // more than one token: some real word, not an identifier list, not a lower-case code phrase like "foo bar_baz"
  if (/[_]/.test(s) && !/\s[_]{2,}/.test(s)) return false;
  if (/^[a-z]+(?: [a-z]+)*$/.test(s) && ws.length >= 1 && s.length < 40 && !/[.?!…]$/.test(s)) {
    // lower-case words with no end mark: a label like "last hour", or a class list like "on off". Kept when the
    // words are English words of three letters or more and there are at most five of them.
    return ws.length <= 5 && ws.some((w) => w.length >= 3) && !/^(?:on|off|true|false|none|auto|left|right|top|bottom|center|block|flex|grid|inline|hidden|visible|solid|dashed|normal|bold)(?: |$)/.test(s);
  }
  return true;
}

/* ---------- where a literal is used ---------- */
const SKIP_CALL = /^(?:console\.\w+|require|import|Symbol|RegExp|fetch|setTimeout|setInterval|parseInt|parseFloat|Number|Boolean|JSON\.\w+|Object\.\w+|Array\.\w+|encodeURIComponent|decodeURIComponent|btoa|atob)$|(?:^|\.)(?:querySelector(?:All)?|getElementById|getElementsBy\w+|getAttribute|setAttribute|hasAttribute|removeAttribute|toggleAttribute|addEventListener|removeEventListener|dispatchEvent|createElement|createElementNS|getItem|setItem|removeItem|includes|indexOf|lastIndexOf|startsWith|endsWith|split|replace|replaceAll|match|matchAll|test|search|has|get|delete|closest|matches|postMessage|getPropertyValue|setProperty|removeProperty|log|warn|info|debug|trace|error|fieldLog|flog|logLine|note|noteStep|betaStep|step|mark|track|time|timeEnd|count|assert|localeCompare|normalize|padStart|padEnd|charCodeAt|toFixed|bind|apply|call|emit|on|off|once|subscribe|bridgeAsk|post|send|ask|errorOf|gone|fcReleaseConfirm|releaseHeldConfirm|fcTailLetGo|reqEarlyEnd|onionWarm|onionCool)$/;
// (the last six take a reason only their log line says: "[foxy] confirmation: released (the change is back on the card)")
const SKIP_KEYS = new Set(['action', 'kind', 'type', 'state', 'screen', 'mode', 'flow', 'route', 'outcome', 'purpose',
  'tone', 'ink', 'id', 'key', 'event', 'phase', 'method', 'icon', 'role', 'dir', 'lang', 'style', 'font', 'card', 'code',
  'className', 'class', 'cls', 'css', 'color', 'bg', 'fg', 'url', 'href', 'src', 'host', 'testid', 'name_', 'status_', 'stage',
  'step', 'tag', 'which', 'why_', 'reasonCode', 'cause', 'errCode', 'scope', 'op', 'verb', 'sheet_', 'sound', 'haptic', 'anim',
  'transition', 'transform', 'animation', 'shadow', 'border', 'background', 'width', 'height', 'gap', 'pad', 'padding', 'margin',
  'fontFamily', 'fontWeight', 'letterSpacing', 'textTransform', 'cursor', 'position', 'display', 'align', 'justify', 'weight']);
const STYLE_ANCESTOR = new Set(['style', 'css', 'attrs', 'dataset']);
const ERROR_CTORS = /^(?:Error|TypeError|RangeError)$/;
const STOCK_TAIL = /\s+Nothing (?:was|is) (?:taken|sent|paid|moved|lost|spent|kept)(?: from (?:you|the card))?\.$/;
const NATIVE_CALL = /(?:^|\.)cardSession$|\blink\.(?:say|release|again)$|\.(?:scan|biometric)$/;
const NATIVE_KEYS = new Set(['doneText', 'sheet']);
// wallet fields that carry words to a screen
const WALLET_WORD_KEYS = /^(?:message|msg|text|label|title|line|lines|why|sub|subtitle|reason|note|hint|said|words|detail|details|headline|question|cta|body|warn|warning|explain|ask|toast|error|err|head|lead|blurb|tip|summary|caption|button|what|how|desc|description|short|long|plain|human|say|shown|show|display)$/i;

function propName(n) {
  if (!n) return '';
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n)) return n.text;
  return n.getText();
}
function calleeText(call, sf) { try { return call.expression.getText(sf).replace(/\s+/g, ''); } catch (e) { return ''; } }
function calleeName(call, sf) { const t = calleeText(call, sf); const m = /([A-Za-z_$][\w$]*)$/.exec(t); return m ? m[1] : t; }

/* Climb from a value node to what uses it. Returns null when the value goes nowhere a person can read it (a
 * comparison, a key, a log line, a style), or { sink, kind, prop, callee, viaJoin } otherwise. */
function useOf(node, sf) {
  let n = node, p = node.parent, viaChoice = false, viaJoin = false, prop = '', callee = '', kind = 'text';
  for (let d = 0; p && d < 60; d++, n = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression && ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isSpreadElement(p) || ts.isAwaitExpression(p)) continue;
    if (ts.isConditionalExpression(p)) { if (p.condition === n) return null; viaChoice = true; continue; }
    if (ts.isBinaryExpression(p)) {
      const k = p.operatorToken.kind;
      if (k === ts.SyntaxKind.PlusToken) { if (!viaChoice) return { piece: true }; viaJoin = true; continue; }
      if (k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken) { viaChoice = true; continue; }
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) { if (p.left === n) return null; continue; }
      if (k === ts.SyntaxKind.CommaToken) { if (p.left === n) return null; continue; }
      if (k === ts.SyntaxKind.EqualsToken || k === ts.SyntaxKind.BarBarEqualsToken || k === ts.SyntaxKind.QuestionQuestionEqualsToken || k === ts.SyntaxKind.PlusEqualsToken) {
        if (p.left === n) return null;
        const l = p.left;
        if (ts.isPropertyAccessExpression(l)) { prop = l.name.text; if (SKIP_KEYS.has(prop)) return null; if (/^(?:textContent|innerText|innerHTML|placeholder|title|ariaLabel|alt|value)$/.test(prop)) kind = prop === 'placeholder' ? 'placeholder' : (prop === 'ariaLabel' ? 'aria' : 'text'); }
        else if (ts.isElementAccessExpression(l)) return null;
        else if (ts.isIdentifier(l)) prop = l.text;
        return { sink: 'assign', kind, prop, callee, viaJoin, viaChoice };
      }
      return null;   // ===, !==, in, instanceof, arithmetic ...
    }
    if (ts.isCaseClause(p)) return null;
    if (ts.isElementAccessExpression(p)) return null;
    if (ts.isPropertyAccessExpression(p)) return null;             // 'abc'.length, [...].includes(x)
    if (ts.isTaggedTemplateExpression(p)) return null;
    if (ts.isTemplateSpan(p) || ts.isTemplateExpression(p)) { if (!viaChoice) return { piece: true }; viaJoin = true; continue; }
    if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
      if (p.name === n) return null;
      prop = propName(p.name);
      if (SKIP_KEYS.has(prop)) return null;
      if (/aria/i.test(prop)) kind = 'aria';
      else if (/placeholder/i.test(prop)) kind = 'placeholder';
      // inside a style object, or an attribute map
      for (let q = p.parent; q && d < 60; q = q.parent) {
        if (ts.isPropertyAssignment(q) && STYLE_ANCESTOR.has(propName(q.name))) return null;
        if (ts.isPropertyAssignment(q) || ts.isMethodDeclaration(q) || ts.isFunctionLike(q) || ts.isClassLike(q)) break;
      }
      // a bridge ask: { text: ... } goes to the native card sheet
      const obj = p.parent, call = obj && obj.parent;
      if (call && ts.isCallExpression(call) && /(?:^|\.)(?:bridgeAsk|post)$/.test(calleeText(call, sf))) {
        const a0 = call.arguments[0];
        const act = a0 && ts.isStringLiteral(a0) ? a0.text : (obj.properties || []).map((q) => (q.name && propName(q.name) === 'action' && q.initializer && ts.isStringLiteral(q.initializer) ? q.initializer.text : '')).join('');
        if (/^(?:text|prompt|reason)$/.test(prop) && /^(?:cardBegin|cardSay|cardAgain|cardEnd|scan|biometric)$/.test(act)) return { sink: 'native', kind: 'native', prop, callee: calleeText(call, sf), viaJoin, viaChoice };
        return null;
      }
      if (NATIVE_KEYS.has(prop)) return { sink: 'native', kind: 'native', prop, callee, viaJoin, viaChoice };
      return { sink: 'prop', kind, prop, callee, viaJoin, viaChoice };
    }
    if (ts.isArrayLiteralExpression(p)) {
      // [...].includes(x), new Set([...]) and the like are sets of codes, not words
      const up = p.parent;
      if (up && ts.isPropertyAccessExpression(up) && /^(?:includes|indexOf|lastIndexOf|some|every|find|findIndex|has|forEach)$/.test(up.name.text)) return null;
      if (up && ts.isPropertyAccessExpression(up)) {
        // [...].filter(Boolean).join(' '), [...].map(...): the words flow on to whatever takes the result
        let top = up;
        while (top.parent && (ts.isCallExpression(top.parent) || ts.isPropertyAccessExpression(top.parent))) top = top.parent;
        p = top;      // the loop goes on from the end of the chain: n = top, p = what holds it
        continue;
      }
      if (up && ts.isNewExpression(up) && /^(?:Set|Map|WeakSet|WeakMap)$/.test(calleeText(up, sf))) return null;
      continue;
    }
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      if (p.expression === n) return null;
      const ct = calleeText(p, sf), cn = calleeName(p, sf);
      // handed to the translator itself: a whole string, wherever it goes next (also an inline ((t) => FoxyI18n.tx(t))(...))
      if ((/^(?:_tx|tx|i18nTx)$/.test(cn) || /^\(\(\w+\)=>.*FoxyI18n\.tx\(/.test(ct)) && p.arguments[0] === n) return { sink: 'tx', kind: 'text', prop: '', callee: ct, viaJoin, viaChoice };
      if (/^(?:String|t)$|(?:^|\.)(?:trim|toUpperCase|toLocaleUpperCase|toLowerCase)$/.test(cn) && !/console/.test(ct)) continue;
      if ((ts.isNewExpression(p) && ERROR_CTORS.test(ct)) || /(?:^|\.)(?:cardError|failWith|refuse|tillError|cidError)$/.test(ct)) return { sink: 'error', kind: 'error', prop, callee: ct, viaJoin, viaChoice };
      if (/(?:^|\.)toast$/.test(ct)) return { sink: 'toast', kind: 'toast', prop, callee: ct, viaJoin, viaChoice };
      if (NATIVE_CALL.test(ct) && p.arguments[0] === n) return { sink: 'native', kind: 'native', prop, callee: ct, viaJoin, viaChoice };
      if (SKIP_CALL.test(ct) || SKIP_CALL.test(cn)) return null;
      return { sink: 'arg', kind, prop, callee: ct, viaJoin, viaChoice };
    }
    if (ts.isReturnStatement(p)) return { sink: 'return', kind, prop: fnNameOf(p), callee, viaJoin, viaChoice };
    if (ts.isArrowFunction(p)) return { sink: 'return', kind, prop: fnNameOf(p), callee, viaJoin, viaChoice };
    if (ts.isVariableDeclaration(p)) {
      const nm = ts.isIdentifier(p.name) ? p.name.text : '';
      if (/(?:^|_)(?:RE|KEY|SEL|URL|CSS|STYLE|CLS|ID)$|Key$|Re$|Sel$|Url$|Css$|Style$|Class$|Id$/.test(nm)) return null;
      return { sink: 'var', kind, prop: nm, callee, viaJoin, viaChoice };
    }
    if (ts.isThrowStatement(p)) return { sink: 'error', kind: 'error', prop, callee: 'throw', viaJoin, viaChoice };
    if (ts.isParameter(p) || ts.isBindingElement(p)) return { sink: 'default', kind, prop: propName(p.name), callee, viaJoin, viaChoice };
    if (ts.isExpressionStatement(p) || ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode && ts.isLiteralTypeNode(p)) return null;
    if (ts.isPrefixUnaryExpression(p) || ts.isTypeOfExpression(p) || ts.isVoidExpression(p) || ts.isDeleteExpression(p)) return null;
    if (ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p) || ts.isForStatement(p) || ts.isSwitchStatement(p)) return null;
    return null;
  }
  return null;
}
function fnNameOf(node) {
  for (let q = node.parent; q; q = q.parent) {
    if ((ts.isMethodDeclaration(q) || ts.isFunctionDeclaration(q) || ts.isGetAccessor(q)) && q.name) return propName(q.name) + '()';
    if ((ts.isFunctionExpression(q) || ts.isArrowFunction(q)) && q.parent && ts.isPropertyAssignment(q.parent)) return propName(q.parent.name) + '()';
    if ((ts.isFunctionExpression(q) || ts.isArrowFunction(q)) && q.parent && ts.isVariableDeclaration(q.parent) && ts.isIdentifier(q.parent.name)) return q.parent.name.text + '()';
  }
  return '';
}
/* Is this node inside a function the native card sheet reads its words from? (CARD_END_WORDS, CARD_TICK_LINE, an
 * `again:` option that returns the line to say) */
function nativeScope(node) {
  for (let q = node.parent; q; q = q.parent) {
    if (ts.isVariableDeclaration(q) && ts.isIdentifier(q.name) && /^CARD_(?:END_WORDS|TICK_LINE)$/.test(q.name.text)) return true;
    if (ts.isPropertyDeclaration(q) && q.name && propName(q.name) === 'FC_STEPS') return true;
    if (ts.isPropertyAssignment(q) && propName(q.name) === 'again' && q.initializer && ts.isFunctionLike(q.initializer)) return true;
    if (ts.isFunctionLike(q) && q.parent && ts.isPropertyAssignment(q.parent) && propName(q.parent.name) === 'again') return true;
    if (ts.isClassLike(q) || ts.isSourceFile(q)) return false;
  }
  return false;
}

/* ---------- joined strings ---------- */
function strip(e) { while (e && (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e))) e = e.expression; return e; }
function isStr(e) { e = strip(e); return !!e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)); }
function hasStr(e) { let found = false; const v = (x) => { if (found) return; if (isStr(x) || ts.isTemplateExpression(x)) { found = true; return; } ts.forEachChild(x, v); }; v(e); return found; }
/** The alternatives of a choice made only of literals (c ? 'a' : 'b', nested), or null. */
function choiceOf(e, depth) {
  e = strip(e);
  if (isStr(e)) return [e];
  if (ts.isConditionalExpression(e)) { const a = choiceOf(e.whenTrue, depth), b = choiceOf(e.whenFalse, depth); return a && b ? a.concat(b) : null; }
  // a const made only of words chosen in the code (const verb = paying ? 'pay' : 'receive'): the same choice, so the
  // sentence it goes into is written out once per word and never has an English word in a blank
  if (ts.isIdentifier(e) && (depth || 0) < 3) { const init = constInit(e); return init ? choiceOf(init, (depth || 0) + 1) : null; }
  return null;
}
/** The initializer of the const `id` names, from the nearest enclosing block that declares it, or null. */
function constInit(id) {
  const name = id.text;
  for (let q = id.parent; q; q = q.parent) {
    const stmts = ts.isBlock(q) || ts.isSourceFile(q) ? q.statements : null;
    if (!stmts) continue;
    for (const st of stmts) {
      if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const)) continue;
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return d.initializer;
    }
    if (ts.isFunctionLike(q) && !ts.isArrowFunction(q)) break;
  }
  return null;
}
/** The operands of a + chain, flattened (parenthesised + chains that hold a string are flattened too). */
function operands(e, out) {
  e = strip(e);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken && (hasStr(e.left) || hasStr(e.right))) { operands(e.left, out); operands(e.right, out); return out; }
  if (ts.isTemplateExpression(e)) {
    out.push(e.head);
    for (const sp of e.templateSpans) { out.push(sp.expression); out.push(sp.literal); }
    return out;
  }
  out.push(e);
  return out;
}
/* A value put into a joined sentence is translated first ('t': a sentence or word of Foxy's made elsewhere, which the
 * catalog or a pattern covers) unless it is a person's or a mint's data ('r': a name, a host, a note), which must
 * never be turned into a catalog word that happens to read the same. Amounts and codes come back unchanged either way.
 * A value that carries a name, a mint or a host is kept as it is even when the code has a word of its own to fall back
 * on (`name || 'the other mint'`): that word is translated where it is written, not through the blank. */
const RAW_ARG = /(?:name|Name|NAME|host|Host|handle|Handle|\bwho\b|payer|Payer|contact|Contact|party|Party|memo|Memo|note|Note|\burl\b|Url|addr|Addr|mint|Mint|MINT|label\b|nick|domain|Domain|account|Account|bill|Bill|initial|cashier|Cashier|[Tt]ipTo\b|[Pp]lace\.to\b)/;
function argFlag(o, sf) {
  // (a unit's name, unitName('usd'), is Foxy's own word: "dollar")
  return RAW_ARG.test(codeOnly(o, sf).replace(/\bunitName\b/g, 'unitWord')) ? 'r' : 't';
}
/** An expression's code with the words of its string literals taken out (what a name is called, not what a sentence says). */
function codeOnly(o, sf) {
  const start = o.getStart(sf);
  let text = o.getText(sf);
  const cuts = [];
  const v = (x) => { if (isStr(x) || ts.isTemplateHead(x) || ts.isTemplateMiddle(x) || ts.isTemplateTail(x)) cuts.push([x.getStart(sf) - start, x.getEnd() - start]); else ts.forEachChild(x, v); };
  v(o);
  for (const [a, b] of cuts.sort((x, y) => y[0] - x[0])) text = text.slice(0, a) + "''" + text.slice(b);
  return text;
}
function litText(x) { return ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x) || ts.isTemplateHead(x) || ts.isTemplateMiddle(x) || ts.isTemplateTail(x) ? x.text : null; }

/* ---------- the harvest ---------- */
function harvest() {
  const exact = new Map();     // text -> { kinds:Set, locs:[], sinks:Set, side }
  const joins = new Map();     // template -> { kinds, locs, sinks, args:[{flag, src}] , side }
  const ios = new Map();       // text -> { locs, kinds }
  const iosJoins = new Map();
  const add = (map, text, rec) => {
    let r = map.get(text);
    if (!r) { r = { kinds: new Set(), locs: [], sinks: new Set(), side: rec.side, args: rec.args || null }; map.set(text, r); }
    r.kinds.add(rec.kind); if (r.locs.length < 6) r.locs.push(rec.loc); if (rec.sink) r.sinks.add(rec.sink);
    if (rec.args && !r.args) r.args = rec.args;
    // two places with one template: a blank either keeps as it is ('r') stays kept, the safe way round
    if (rec.args && r.args) r.args.forEach((a, i) => { if (rec.args[i] && rec.args[i].flag === 'r') a.flag = 'r'; });
  };
  const sources = [
    Object.assign(joinedSource('build/app'), { side: 'app' }),
    Object.assign(joinedSource('build/wallet'), { side: 'wallet' }),
  ].concat(OVERLAYS.map((f) => { const text = fs.readFileSync(path.join(ROOT, f), 'utf8'); return { text, side: 'app', where: (ln) => f + ':' + (ln + 1) }; }));

  for (const src of sources) {
    const sf = ts.createSourceFile('x.js', src.text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const lineOf = (node) => src.where(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line);
    const pieceNodes = new Set();
    const wanted = (use, text, side) => {
      if (!use || use.piece) return false;
      if (side === 'app') return true;
      // the wallet: only what it hands to a person
      if (use.sink === 'error' || use.sink === 'toast' || use.sink === 'native') return true;
      if ((use.sink === 'prop' || use.sink === 'assign') && WALLET_WORD_KEYS.test(use.prop)) return true;
      if (use.sink === 'return' && /^(?:reason|cardEndLine|blockedWhy|why\w*|\w*Words|\w*Line|\w*Text|\w*Message|\w*Reason|explain\w*|say\w*)\(\)$/.test(use.prop)) return true;
      if (use.sink === 'var' && /^(?:CARD_TICK_LINE|msg|message|why|line|text|said|words)$/.test(use.prop)) return true;
      // a sentence (ends with . ? ! or …, starts with a capital) handed back from the wallet to a screen
      if ((use.sink === 'return' || use.sink === 'prop' || use.sink === 'arg' || use.sink === 'assign') && /^[A-Z][^]*\s[^]*[.?!…]$/.test(text.trim())) return true;
      return false;
    };
    const nativeOf = (node, use) => use && (use.sink === 'native' || nativeScope(node));

    const visitJoin = (node) => {
      const ops = operands(node, []);
      const textOf = (o) => (litText(o) != null ? [litText(o)] : (choiceOf(o) || []).map((c) => c.text));
      if (!ops.some((o) => textOf(o).some((t) => /[A-Za-z]{2,}/.test(t)))) return false;
      const use = useOf(node, sf);
      for (const o of ops) if (litText(o) != null) pieceNodes.add(o);
      if (!use || use.piece) return true;
      // the template, with choices of four or fewer expanded
      let variants = [{ parts: [], args: [] }];
      for (const o of ops) {
        const lt = litText(o);
        if (lt != null) { for (const v of variants) v.parts.push(lt); continue; }
        const ch = choiceOf(o);
        if (ch && variants.length * ch.length <= 8) {
          const next = [];
          for (const v of variants) for (const c of ch) { next.push({ parts: v.parts.concat([c.text]), args: v.args.slice() }); pieceNodes.add(c); }
          variants = next;
          continue;
        }
        for (const v of variants) { v.parts.push({ arg: v.args.length }); v.args.push({ flag: argFlag(o, sf), src: o.getText(sf).replace(/\s+/g, ' ').slice(0, 80) }); }
      }
      for (const v of variants) {
        let whole = '';
        for (const pc of v.parts) whole += typeof pc === 'string' ? pc : '{' + pc.arg + '}';
        /* A joined text of several lines or paragraphs is looked up a line at a time (tx splits on line breaks), so each
         * line is its own key or pattern, with its values numbered from {0} again. */
        for (const seg of whole.split(/\n+/)) {
          // two values side by side ("{0}{1}") cannot be told apart when matched: they are one value
          const groups = [];
          let tpl = seg.replace(/(?:\{\d+\})+/g, (run) => { groups.push([...run.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]))); return '{' + (groups.length - 1) + '}'; }).trim();
          const args = groups.map((g) => ({ flag: g.some((d) => v.args[d].flag === 'r') ? 'r' : 't', src: g.map((d) => v.args[d].src).join(' + ') }));
          if (!tpl || !wordsOf(tpl).length) continue;
          /* A piece that opens with a comma, a dot or a dash (", fee about {0}", "· THEIR PRICE {0}") is the end of a
           * sentence begun elsewhere: what comes before it is a value of its own. */
          if (/^[,;:·•—–-]/.test(tpl)) {
            tpl = '{0}' + (/^\s/.test(seg) ? ' ' : '') + tpl.replace(/\{(\d+)\}/g, (_, d) => '{' + (Number(d) + 1) + '}');
            args.unshift({ flag: 't', src: '(what comes before it)' });
          }
          if (!/\{\d+\}/.test(tpl)) {     // all choices: whole strings
            if (!readsAsWords(tpl)) continue;
            if (!wanted(use, tpl, src.side)) continue;
            add(exact, tpl, { kind: use.kind, loc: lineOf(node), sink: use.sink + (use.prop ? ':' + use.prop : ''), side: src.side });
            if (nativeOf(node, use)) add(ios, tpl, { kind: 'native', loc: lineOf(node), side: src.side });
            continue;
          }
          // a template with no words of its own to hold on to ("{0} or {1}", "{0} at {1}") would take any sentence apart
          const own = wordsOf(tpl.replace(/\{\d+\}/g, ' ')).filter((w) => w.length >= 3);
          if (/^\{\d+\}/.test(tpl) && /\{\d+\}[.?!…:]?$/.test(tpl) && own.length < 2) continue;
          if (!own.length) continue;
          const probe = tpl.replace(/\{\d+\}/g, 'Zq');
          if (!readsAsWords(probe) && !/[.?!…]$/.test(probe)) continue;
          if (!wanted(use, probe, src.side)) continue;
          add(joins, tpl, { kind: use.kind, loc: lineOf(node), sink: use.sink + (use.prop ? ':' + use.prop : ''), side: src.side, args });
          if (nativeOf(node, use)) add(iosJoins, tpl, { kind: 'native', loc: lineOf(node), side: src.side, args: args.map((x) => Object.assign({}, x)) });
        }
      }
      return true;
    };

    const visit = (node) => {
      if ((ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) || ts.isTemplateExpression(node)) {
        const par = node.parent;
        const inner = par && ((ts.isBinaryExpression(par) && par.operatorToken.kind === ts.SyntaxKind.PlusToken && (hasStr(par.left) || hasStr(par.right))) || (ts.isParenthesizedExpression(par) && par.parent && ts.isBinaryExpression(par.parent) && par.parent.operatorToken.kind === ts.SyntaxKind.PlusToken && hasStr(node)));
        if (!inner && (hasStr(node))) visitJoin(node);
      }
      if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && !pieceNodes.has(node)) {
        const text = node.text;
        if (readsAsWords(text)) {
          const use = useOf(node, sf);
          if (wanted(use, text, src.side)) {
            const t = text.trim();
            if (/^[,;:·•—–-]\s*[A-Za-z]/.test(t)) {
              // the end of a sentence begun elsewhere (", waiting for a connection"): a pattern, with what comes before as {0}
              add(joins, '{0}' + (/^\s/.test(text) ? ' ' : '') + t, { kind: use.kind, loc: lineOf(node), sink: use.sink + (use.prop ? ':' + use.prop : ''), side: src.side, args: [{ flag: 't', src: '(what comes before it)' }] });
              ts.forEachChild(node, visit);
              return;
            }
            add(exact, t, { kind: use.kind, loc: lineOf(node), sink: use.sink + (use.prop ? ':' + use.prop : ''), side: src.side });
            /* The screens add their own "Nothing was taken." to what a card or the wallet said (fcFailed's `safe`), and take
             * it off again: the sentence before such an ending is a string of its own too. */
            const head = t.replace(STOCK_TAIL, '');
            if (head !== t && /[.?!]$/.test(head) && readsAsWords(head)) add(exact, head, { kind: use.kind, loc: lineOf(node), sink: use.sink + (use.prop ? ':' + use.prop : ''), side: src.side });
            /* The melt loader takes the dots off its title before it translates it (09-melt-paste-switch.js `showMelt`:
             * 'Making it safe…' is looked up as "Making it safe"): its title is a string of its own without them. */
            const call = node.parent && ts.isCallExpression(node.parent) && node.parent.arguments[0] === node ? node.parent.expression.getText(sf) : '';
            const bare = t.replace(/[\u2026.]+\s*$/, '');
            if (/\bshowMelt$/.test(call) && bare !== t && readsAsWords(bare)) add(exact, bare, { kind: use.kind, loc: lineOf(node), sink: 'loader title', side: src.side });
            if (nativeOf(node, use)) add(ios, t, { kind: 'native', loc: lineOf(node), side: src.side });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  harvestSwift(ios);
  return { exact, joins, ios, iosJoins };
}

/* Swift texts that reach FoxyLang.t: literal arguments, and the named lists and constants the page's words are checked
 * against (biometricReasons, scannerPrompts, Reminder, NativePrompt, bars). */
function harvestSwift(ios) {
  const files = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (!/\.lproj$|Tests$/.test(f.name)) walk(p); } else if (f.name.endsWith('.swift')) files.push(p); } };
  walk(path.join(ROOT, 'Foxy'));
  const lit = /"((?:[^"\\\n]|\\.)*)"/g;
  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split('\n');
    const take = (s, ln, why) => {
      const t = s.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\');
      if (/\\\(/.test(s)) return;                       // interpolated: FoxyLang's own pat.* keys
      if (!readsAsWords(t)) return;
      let r = ios.get(t); if (!r) { r = { kinds: new Set(), locs: [], sinks: new Set(), side: 'swift' }; ios.set(t, r); }
      r.kinds.add('native'); if (r.locs.length < 6) r.locs.push(rel + ':' + (ln + 1)); r.sinks.add(why);
    };
    lines.forEach((line, ln) => {
      if (/^\s*\/\//.test(line)) return;
      // FoxyLang.t("..."), FoxyLang.t(cond ? "a" : "b")
      for (const m of line.matchAll(/FoxyLang\.t\(([^)]*)\)/g)) for (const s of m[1].matchAll(lit)) take(s[1], ln, 'FoxyLang.t');
      if (/static let (?:biometricReasons|scannerPrompts|nativeBarText|title|body)\b/.test(line) && /Reminder|SomethingNew|FoxyBridge|SeedScreens/.test(rel)) for (const s of line.matchAll(lit)) take(s[1], ln, 'list');
      // the words of an alert: NativePrompt(title:message:no:yes:), Question(...), (title:, message:, confirm:)
      if (/\b(?:title|message|yes|no|confirm):\s*"/.test(line) && !/(?:Refusal|Failure|Error|Fault)\(|\bthrow\b/.test(line)) {
        for (const s of line.matchAll(lit)) {
          // a piece of a joined line ("..." + hex) is FoxyLang's own pattern, not a key
          const before = line.slice(0, s.index), after = line.slice(s.index + s[0].length);
          if (/\+\s*$/.test(before) || /^\s*\+/.test(after)) continue;
          take(s[1].trim(), ln, 'alert');
        }
      }
    });
    // continuation lines of the two lists
    for (const name of ['biometricReasons', 'scannerPrompts']) {
      const at = text.indexOf('static let ' + name);
      if (at < 0) continue;
      const end = text.indexOf(']', at);
      const body = text.slice(at, end);
      const ln0 = text.slice(0, at).split('\n').length - 1;
      for (const s of body.matchAll(lit)) take(s[1], ln0, 'list');
    }
  }
}

/* ---------- coverage, decided by the engine itself ---------- */
function loadCatalog() { return JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/i18n/catalog.json'), 'utf8')); }
function engine(catalog, i18nSrc) {
  const pseudo = require('./pseudo');
  return pseudo.engine(catalog, { i18nSrc, root: ROOT });
}
/** Leftover English in a translated string: what is outside the marks and is a word. */
function leftover(out, fills) {
  let s = require('./pseudo').unmark(out);
  for (const f of fills || []) s = s.split(f).join(' ');
  return wordsOf(s);
}
function covered(I, text) { return leftover(I.tx(text)).length === 0; }
function joinCovered(I, tpl) {
  for (const fill of ['7', 'Zq']) {
    const sample = tpl.replace(/\{\d+\}/g, fill);
    if (leftover(I.tx(sample), [fill]).length === 0) return true;
  }
  return false;
}

/* ---------- pattern keys and generated specs ---------- */
function slug(tpl) {
  const w = tpl.replace(/\{(\d+)\}/g, ' $1 ').replace(/[’']/g, '').toLowerCase().match(/[a-z0-9]+/g) || ['p'];
  let s = w.slice(0, 7).join('_');
  if (s.length > 44) s = s.slice(0, 44).replace(/_[^_]*$/, '');
  let h = 0; for (const c of tpl) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return 'g_' + s + '_' + (h % 46656).toString(36).padStart(3, '0');
}
const GEN_BEGIN = '  /* BEGIN GENERATED PATTERNS (tools/i18n/extract.js; edit the catalog, not these lines) */';
const GEN_END = '  /* END GENERATED PATTERNS */';
function writeGenBlock(src, gen) {
  const a = src.indexOf(GEN_BEGIN), b = src.indexOf(GEN_END);
  if (a < 0 || b < 0) throw new Error('Web/foxy-i18n.js has no generated pattern block');
  const lines = gen.map((g) => '    ' + JSON.stringify([g.key, g.tpl, g.flags]) + ',');
  if (lines.length) lines[lines.length - 1] = lines[lines.length - 1].replace(/,$/, '');
  const body = '\n  var GEN_PATTERNS = [\n' + lines.join('\n') + '\n  ];\n';
  return src.slice(0, a + GEN_BEGIN.length) + body + src.slice(b);
}
function readGenBlock(src) {
  const a = src.indexOf(GEN_BEGIN), b = src.indexOf(GEN_END);
  if (a < 0 || b < 0) return [];
  const m = /var GEN_PATTERNS = (\[[\s\S]*\]);/.exec(src.slice(a, b));
  return m ? JSON.parse(m[1]).map(([key, tpl, flags]) => ({ key, tpl, flags })) : [];
}

/* ---------- native .strings ---------- */
function stringsEscape(s) { return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n'); }
function readStrings(file) {
  const out = new Map();
  if (!fs.existsSync(file)) return out;
  const txt = fs.readFileSync(file, 'utf8');
  for (const m of txt.matchAll(/^"((?:[^"\\]|\\.)*)"\s*=\s*"((?:[^"\\]|\\.)*)";\s*$/gm)) {
    const un = (s) => s.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    out.set(un(m[1]), un(m[2]));
  }
  return out;
}
function writeStrings(file, map) {
  const keys = [...map.keys()].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  fs.writeFileSync(file, keys.map((k) => '"' + stringsEscape(k) + '" = "' + stringsEscape(map.get(k)) + '";').join('\n') + '\n');
}

/* ---------- notes for translators ---------- */
function argMeaning(src) {
  const s = src || '';
  if (/amount|money|sats|fig|price|fee|total|main|usd|cent|balance|sendAmountText|unitFigure|fmt|value|rate|cost|paid|owed|sum|held|holds/i.test(s)) return 'an amount of money, as Foxy writes it ($ 10.00 or ₿ 1,000)';
  if (/mint|host/i.test(s)) return 'the name of a mint (a service that holds ecash)';
  if (/name|who|handle|contact|party|payer|label/i.test(s)) return 'a name (a person, a contact or a card)';
  if (/count|length|\bn\b|num|tries|left|idx|index|pct|percent|days|mins|secs|hours|digits/i.test(s)) return 'a number';
  if (/time|date|when|clock|ago|at\b/i.test(s)) return 'a time or a date';
  if (/unit|currency|word|kind|cur\b/i.test(s)) return 'a currency word (DOLLARS, BITCOIN, sats)';
  if (/reason|why|message|err|said|e\.message/i.test(s)) return 'a sentence that says what went wrong';
  return 'a value the app fills in (' + s.slice(0, 50) + ')';
}
function whereNote(rec, text) {
  const kinds = [...rec.kinds];
  const sinks = [...rec.sinks].join(' ');
  let where;
  if (kinds.includes('toast')) where = 'a short message at the bottom of the screen (toast)';
  else if (kinds.includes('error')) where = 'an error message shown on the screen';
  else if (kinds.includes('aria')) where = 'a label read aloud by the screen reader (not shown)';
  else if (kinds.includes('placeholder')) where = 'the grey hint inside an empty field';
  else if (kinds.includes('native')) where = 'an iOS system screen (alert, card-tap sheet, Face ID, scanner, reminder)';
  else if (/Title|title|head/i.test(sinks)) where = 'a title';
  else if (/[Cc]ta|button|Btn|Label\b/.test(sinks)) where = 'a button or a label';
  else if (/Sub|sub|question|Question|Foot|foot|hint|Hint|lede|Lede/.test(sinks)) where = 'a line under a title (a question or an explanation)';
  else where = 'text on a screen';
  const caps = /[A-Z]{2}/.test(text) && text === text.toUpperCase() ? ' ALL CAPS: a title or button.' : '';
  return where + '.' + caps;
}

/* ---------- main ---------- */
/* --batch <n>: the translators' lists already sent stay as they went out; what no language has yet goes to
 * tools/i18n/todo/new-keys-<n>.json, and GLOSSARY.md is not written again */
let BATCH = null;
function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--batch')) BATCH = Number(argv[argv.indexOf('--batch') + 1]);
  if (BATCH !== null && !(BATCH >= 3)) throw new Error('--batch takes the number of a batch not sent yet (3 or more)');
  const checkOnly = argv.includes('--check');
  const list = argv.includes('--list');
  const catalog = loadCatalog();
  const i18nPath = path.join(ROOT, 'Web/foxy-i18n.js');
  let i18nSrc = fs.readFileSync(i18nPath, 'utf8');
  const H = harvest();

  if (list) {
    for (const [t, r] of H.exact) console.log('exact\t' + [...r.kinds].join('+') + '\t' + r.locs[0] + '\t' + JSON.stringify(t));
    for (const [t, r] of H.joins) console.log('join\t' + [...r.kinds].join('+') + '\t' + r.locs[0] + '\t' + JSON.stringify(t) + '\t' + r.args.map((a) => a.flag).join(''));
    for (const [t, r] of H.ios) console.log('ios\t' + r.locs[0] + '\t' + JSON.stringify(t));
    for (const [t, r] of H.iosJoins) console.log('iosjoin\t' + r.locs[0] + '\t' + JSON.stringify(t));
    return;
  }

  const result = plan(catalog, i18nSrc, H);
  if (checkOnly) {
    const bad = result.missingExact.length + result.missingJoins.length + result.missingIos.length + result.missingIosJoins.length;
    console.log('harvested ' + H.exact.size + ' whole strings, ' + H.joins.size + ' joined strings, ' + H.ios.size + ' native strings');
    console.log('not covered: ' + result.missingExact.length + ' whole, ' + result.missingJoins.length + ' joined, ' + (result.missingIos.length + result.missingIosJoins.length) + ' native');
    for (const t of result.missingExact.slice(0, 40)) console.log('  exact  ' + JSON.stringify(t) + '  ' + H.exact.get(t).locs[0]);
    for (const t of result.missingJoins.slice(0, 40)) console.log('  joined ' + JSON.stringify(t) + '  ' + H.joins.get(t).locs[0]);
    for (const t of result.missingIos.slice(0, 40)) console.log('  native ' + JSON.stringify(t) + '  ' + H.ios.get(t).locs[0]);
    for (const t of result.missingIosJoins.slice(0, 40)) console.log('  native joined ' + JSON.stringify(t) + '  ' + H.iosJoins.get(t).locs[0]);
    process.exit(bad ? 1 : 0);
  }
  apply(catalog, i18nPath, i18nSrc, H, result);
  // taking out what the code no longer says can uncover a line an old pattern held: once more, until nothing changes
  for (let round = 0; round < 3; round++) {
    const cat = loadCatalog(), src = fs.readFileSync(i18nPath, 'utf8');
    const again = plan(cat, src, H);
    if (!again.missingExact.length && !again.missingJoins.length && !again.missingIos.length && !again.missingIosJoins.length) break;
    apply(cat, i18nPath, src, H, again);
  }
}

/** What the catalog lacks, and the pattern list it should have. */
function plan(catalog, i18nSrc, H) {
  const existingGen = readGenBlock(i18nSrc);
  const genByTpl = new Map(existingGen.map((g) => [g.tpl, g]));
  // 1. joined strings: what the hand patterns and the generated ones already cover
  let I = engine(catalog, i18nSrc);
  const missingJoins = [];
  for (const [tpl, r] of H.joins) if (!joinCovered(I, tpl)) missingJoins.push(tpl);
  // 2. whole strings, with every pattern in place (a whole string may be one of a joined string's choices)
  const missingExact = [];
  for (const [t] of H.exact) if (!covered(I, t)) missingExact.push(t);
  const iosHave = new Set(Object.keys(catalog.ios.exact));
  const missingIos = [...H.ios.keys()].filter((t) => !iosHave.has(t));
  // joined native lines: a generated native pattern, keyed by its own English ("pat.g.Hold to pay {0}", FoxyLang.swift)
  const missingIosJoins = [...H.iosJoins.keys()].filter((t) => !Object.prototype.hasOwnProperty.call(catalog.ios.patterns, 'pat.g.' + t));
  return { missingExact, missingJoins, missingIos, missingIosJoins, existingGen, genByTpl };
}

function apply(catalog, i18nPath, i18nSrc, H, result) {
  const added = { exact: [], patterns: [], ios: [], dropped: 0 };
  /* What the code no longer says (a sentence written out whole now, a line taken away) comes out of the catalog, as
   * long as no language has it yet: a key some pack already holds stays, harmless. */
  const T = require('./todo');
  const packs = T.codesOf(catalog).map((c) => T.loadPack(ROOT, c) || { exact: {}, patterns: {} });
  const inPack = (sec, k) => packs.some((p) => p[sec] && p[sec][k]);
  const stillSaid = new Set(H.joins.keys());
  const gen = result.existingGen.filter((g) => {
    if (stillSaid.has(g.tpl) || inPack('patterns', g.key)) return true;
    delete catalog.web.patterns[g.key]; added.dropped++; return false;
  });
  // a pattern the code still says takes its blanks' flags from the code as it is now (an early one stays early)
  for (const g of gen) {
    const r = H.joins.get(g.tpl);
    if (r) g.flags = r.args.map((a) => a.flag).join('') + (/e$/.test(g.flags) ? 'e' : '');
  }
  for (const k of Object.keys(catalog.web.exact)) {
    if (!H.exact.has(k) && !inPack('exact', k) && catalog.web.exact[k] === k) { delete catalog.web.exact[k]; added.dropped++; }
  }
  // generated patterns: the ones there were, plus one per joined string not covered
  const byKey = new Set(Object.keys(catalog.web.patterns).concat(gen.map((g) => g.key)));
  for (const tpl of result.missingJoins) {
    const r = H.joins.get(tpl);
    if (result.genByTpl.has(tpl)) continue;
    let key = slug(tpl);
    while (byKey.has(key)) key += 'x';
    byKey.add(key);
    gen.push({ key, tpl, flags: r.args.map((a) => a.flag).join('') });
    catalog.web.patterns[key] = tpl;
    added.patterns.push(key);
  }
  // an early spec runs before the hand patterns: a hand pattern that would take its sample first (and leave words)
  i18nSrc = writeGenBlock(i18nSrc, orderGen(gen));
  let I = engine(catalog, i18nSrc);
  for (const g of gen) {
    const sample = g.tpl.replace(/\{\d+\}/g, '7');
    if (leftover(I.tx(sample), ['7']).length) g.flags = g.flags.replace(/e/g, '') + 'e';
  }
  i18nSrc = writeGenBlock(i18nSrc, orderGen(gen));
  fs.writeFileSync(i18nPath, i18nSrc);
  I = engine(catalog, i18nSrc);
  // whole strings still not covered, with the patterns in place
  for (const t of result.missingExact) {
    if (covered(I, t)) continue;
    if (Object.prototype.hasOwnProperty.call(catalog.web.exact, t)) continue;
    catalog.web.exact[t] = t;
    added.exact.push(t);
  }
  catalog.web.exact = sortObj(catalog.web.exact);
  catalog.web.patterns = sortObj(catalog.web.patterns);
  // the counted words the engine's unit_count pattern knows ("2 taps"), each a singular and plural pair
  for (const [u, pair] of Object.entries(UNITS)) if (!catalog.web.units[u]) { catalog.web.units[u] = pair; added.patterns.push('unit:' + u); }
  for (const t of result.missingIos) { catalog.ios.exact[t] = t; added.ios.push(t); }
  for (const t of result.missingIosJoins) { catalog.ios.patterns['pat.g.' + t] = t; added.ios.push('pat.g.' + t); }
  catalog.ios.exact = sortObj(catalog.ios.exact);
  catalog.ios.patterns = sortObj(catalog.ios.patterns);
  fs.writeFileSync(path.join(ROOT, 'tools/i18n/catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
  // English .strings: every iOS key, English for English
  const enFile = path.join(ROOT, 'Foxy/en.lproj/Localizable.strings');
  const en = readStrings(enFile);
  let enChanged = false;
  for (const k of Object.keys(catalog.ios.exact)) if (!en.has(k)) { en.set(k, k); enChanged = true; }
  for (const [k, v] of Object.entries(catalog.ios.patterns)) if (!en.has(k)) { en.set(k, v); enChanged = true; }
  if (enChanged) writeStrings(enFile, en);
  require('./todo').write({ root: ROOT, catalog, harvest: H, gen, batch: BATCH });
  console.log('harvested ' + H.exact.size + ' whole strings, ' + H.joins.size + ' joined strings, ' + H.ios.size + ' native strings');
  console.log('added ' + added.exact.length + ' exact keys, ' + added.patterns.length + ' patterns, ' + added.ios.length + ' iOS keys' + (added.dropped ? '; took out ' + added.dropped + ' that are not words' : ''));
}
const UNITS = { tap: ['tap', 'taps'], piece: ['piece', 'pieces'], token: ['token', 'tokens'] };
function orderGen(gen) {
  const lit = (g) => g.tpl.replace(/\{\d+\}/g, '').length;
  return gen.slice().sort((a, b) => lit(b) - lit(a) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
function sortObj(o) { const out = {}; for (const k of Object.keys(o).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))) out[k] = o[k]; return out; }

module.exports = { harvest, plan, readsAsWords, wordsOf, leftover, covered, joinCovered, readGenBlock, readStrings, writeStrings, argMeaning, whereNote, loadCatalog, ROOT, ALLOW_STRINGS, ALLOW_WORDS };
if (require.main === module) main();
