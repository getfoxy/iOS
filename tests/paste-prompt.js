'use strict';
/* paste-prompt.js — every PASTE reads the clipboard through the phone, where iOS asks "Allow Paste" (the keeper, 2026-11-24).
 *
 *     node tests/paste-prompt.js
 *
 * Foxy laid a near-invisible system paste control of its own over the page's PASTE so a paste took no prompt. Two red teams
 * and a WebKit-tested validation showed no check run in the page can keep such a control honest, and it broke after Face ID.
 * It is gone: home's PASTE, SEND's, BANK ACCOUNT's and the card's read through `FoxyWallet.clipboard` (the bridge's
 * `clipboard`, FoxyBridge.readClipboard), where iOS asks every time and a seed phrase on the clipboard is answered as nothing
 * (SeedPasteboard.forPage). Before this, home's, SEND's, BANK ACCOUNT's and the card's PASTE read with the web view's own
 * navigator.clipboard, which never passed through that filter.
 *
 *   1. the wallet: no paste-control door is left, `clipboard` posts the phone's read, and a slow ALLOW is waited for;
 *   2. the screens (lifted from build/foxy-app.js): each PASTE asks the phone once, never the web view's clipboard, hands
 *      on what it read, and says so when the answer is empty (a seed phrase, a refused prompt, nothing copied);
 *   3. the sources: no page posts pasteStart or pasteStop, the phone has no such actions, PasteHost.swift is gone,
 *      and the phone's read keeps its seed filter. */
const fs = require('fs');
const path = require('path');
const { load } = require('./harness');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const app = read('build/foxy-app.js');
function method(sig) {
  const at = app.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  let i = app.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < app.length; i++) { if (app[i] === '{') depth++; else if (app[i] === '}') { depth--; if (depth === 0) break; } }
  return app.slice(at + 3, i + 1);
}

const WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident';

async function run() {
  console.log('1. the wallet');
  {
    const posted = [];
    let answerAfter = 0, answer = 'lnbc1pfromtheclipboard';
    const { W, window: w } = load({ bridge: (win, m) => {
      posted.push(m.action);
      if (m.action !== 'clipboard') return;
      setTimeout(() => win.FoxyWallet._scanResult(m.id, answer, null), answerAfter);
    } });
    ok(['startPasteButton', 'stopPasteButton', '_pasted', '_pasteAgain', '_onPaste', '_onPasteAgain'].every((k) => W[k] === undefined),
      'no door of the paste control is left in the wallet');
    ok(W.CLIPBOARD_WAIT_MS >= 30000, 'a PASTE waits for the person to answer iOS’s prompt, not four seconds', String(W.CLIPBOARD_WAIT_MS));
    const got = await W.clipboard();
    ok(got === 'lnbc1pfromtheclipboard' && posted.filter((a) => /clip|paste/i.test(a)).join() === 'clipboard', 'clipboard() asks the phone (its read, iOS’s prompt) and hands back its text', posted.join());
    // ALLOW pressed after five seconds: four used to be the limit, and the paste came back empty
    answerAfter = 4500; answer = 'cashuBslowallow';
    const slow = await W.clipboard();
    ok(slow === 'cashuBslowallow', 'an ALLOW pressed after four and a half seconds still pastes', JSON.stringify(slow));
    ok(!w.document.querySelector('[data-foxy-paste]'), '(no page element is marked for a control)');
  }

  console.log('\n2. the screens');
  const make = (clip, o) => {
    const opt = o || {};
    const said = { posts: [], webReads: 0, toasts: [], accepted: [], bank: [], card: [], answer: [] };
    const win = {
      // `opt.later`: the phone answers when the test says (`said.answer.shift()(text)`), as it does once ALLOW is tapped
      FoxyWallet: { clipboard: () => { said.posts.push('clipboard'); return opt.later ? new Promise((r) => said.answer.push(r)) : Promise.resolve(clip); } },
      webkit: opt.browser ? undefined : { messageHandlers: { foxy: { postMessage: (m) => said.posts.push(m.action) } } },
    };
    // the web view's own clipboard, which never passes the phone's seed filter: it holds recovery words here
    const nav = { clipboard: { readText: () => { said.webReads += 1; return Promise.resolve(opt.webText !== undefined ? opt.webText : WORDS); } } };
    const Cls = new Function('window', 'navigator', 'return class {\n' + ['pasteRead(then, hint) {', 'pasteTicket() {', 'pasteDone(ticket) {', 'bankPaste() {', 'fcOutPaste() {'].map(method).join('\n') + '\n};')(win, nav);
    const a = new Cls();
    Object.assign(a, {
      said,
      state: { screen: opt.screen || 'home' },
      toast(m) { said.toasts.push(m); },
      acceptTarget(t) { said.accepted.push(t); return true; },
      bankPasted(t) { said.bank.push(t); },
      fcOutOpen(t) { said.card.push(t); },
    });
    return a;
  };
  {
    // home's PASTE and SEND's: the one handler both use
    const pick = /pickPaste: \(\) => this\.pasteRead\(\(t\) => this\.acceptTarget\(t\), 'Use scan\.'\)/.test(app);
    ok(pick, 'home’s and SEND’s PASTE (`pickPaste`) read through `pasteRead` into acceptTarget');
    const a = make('lnbc1pinvoice');
    a.pasteRead((t) => a.acceptTarget(t), 'Use scan.');
    await wait(0);
    ok(a.said.posts.join() === 'clipboard' && a.said.accepted.join() === 'lnbc1pinvoice' && a.said.webReads === 0,
      'PASTE asks the phone once, and what it read is taken; the web view’s clipboard is never read', JSON.stringify(a.said));
    ok(a.said.posts.indexOf('pasteStart') < 0 && a.said.posts.indexOf('pasteStop') < 0, 'and no control is asked for');
  }
  {
    // the phone answers '' for a seed phrase (SeedPasteboard.forPage), a refused prompt and an empty clipboard alike
    const a = make('');
    a.pasteRead((t) => a.acceptTarget(t), 'Use scan.');
    await wait(0);
    ok(!a.said.accepted.length && a.said.toasts.join() === 'Nothing on the clipboard.' && a.said.webReads === 0,
      'a seed phrase on the clipboard (answered as nothing) reaches no screen, and the web view’s copy of it is not read either',
      JSON.stringify(a.said));
  }
  {
    const a = make('$alice');
    a.bankPaste();
    await wait(0);
    ok(a.said.posts.join() === 'clipboard' && a.said.bank.join() === '$alice' && a.said.webReads === 0, 'BANK ACCOUNT’s PASTE reads through the phone', JSON.stringify(a.said));
    const b = make('');
    b.bankPaste();
    await wait(0);
    ok(!b.said.bank.length && b.said.webReads === 0, 'and nothing is handed to it on an empty answer', JSON.stringify(b.said));
  }
  {
    const a = make('  lnbc1pcard  ');
    a.fcOutPaste();
    await wait(0);
    ok(a.said.posts.join() === 'clipboard' && a.said.card.join() === 'lnbc1pcard' && a.said.webReads === 0, 'the card’s PASTE reads through the phone', JSON.stringify(a.said));
    const b = make('');
    b.fcOutPaste();
    await wait(0);
    ok(!b.said.card.length && b.said.webReads === 0, 'and pays nothing on an empty answer', JSON.stringify(b.said));
  }
  {
    // a browser with no phone behind it (a preview): its own clipboard, as before; there is no phone to filter anything
    const a = make('unused', { browser: true, webText: 'lnbc1pbrowser' });
    a.pasteRead((t) => a.acceptTarget(t));
    await wait(0);
    ok(a.said.webReads === 1 && a.said.accepted.join() === 'lnbc1pbrowser' && !a.said.posts.length, 'with no phone (a browser), the browser’s own clipboard', JSON.stringify(a.said));
  }

  {
    // F3: a second tap while the first read is out does nothing; the next tap after its answer reads again
    const a = make('', { later: true });
    a.pasteRead((t) => a.acceptTarget(t));
    a.pasteRead((t) => a.acceptTarget(t));
    ok(a.said.posts.length === 1, 'two quick taps on PASTE: one read, one Allow Paste', JSON.stringify(a.said.posts));
    a.said.answer.shift()('lnbc1ponce');
    await wait(0);
    ok(a.said.accepted.join() === 'lnbc1ponce', 'and its answer is taken once', JSON.stringify(a.said.accepted));
    a.pasteRead((t) => a.acceptTarget(t));
    ok(a.said.posts.length === 2, 'the next tap, after the answer, reads again');
    a.said.answer.shift()('');
    await wait(0);
  }
  {
    // F4: an answer that comes back to another screen, another visit to the same screen, or across the lock, is dropped
    const cases = [
      ['another screen', (a) => { a.state.screen = 'paid'; }],
      ['the same screen on another visit', (a) => { a._screenVisit = (a._screenVisit || 0) + 1; }],
      ['across the lock', (a) => { a._lockGen = (a._lockGen || 0) + 1; }],
      ['under the lock', (a) => { a._pinLocked = true; }],
    ];
    for (const [what, move] of cases) {
      const a = make('', { later: true });
      a.pasteRead((t) => a.acceptTarget(t));
      move(a);
      a.said.answer.shift()('lnbc1plate');
      await wait(0);
      ok(!a.said.accepted.length && !a.said.toasts.length, 'a late answer to ' + what + ' is dropped', JSON.stringify(a.said));
      a._pinLocked = false;
      a.pasteRead((t) => a.acceptTarget(t));
      ok(a.said.posts.length === 2, '(and the next PASTE reads)');
    }
    const b = make('', { later: true, screen: 'bankAsk' });
    b.bankPaste();
    b.state.screen = 'home';
    b.said.answer.shift()('$alice');
    await wait(0);
    ok(!b.said.bank.length, 'BANK ACCOUNT’s answer, late on home, is not handed to bankPasted (nothing saved)', JSON.stringify(b.said));
    const c = make('', { later: true, screen: 'home' });
    c.pasteRead((t) => c.acceptTarget(t));
    c.said.answer.shift()('lnbc1pstill');
    await wait(0);
    ok(c.said.accepted.join() === 'lnbc1pstill', 'on the same screen and visit, it is taken');
    // every other PASTE takes a ticket too, and each visit to a screen is counted
    ok(['histFindPaste() {', 'cidClipboardAdd() {', 'pasteEcashToken() {'].every((sig) => /const ticket = this\.pasteTicket\(\);\s*if \(!ticket\) return;/.test(method(sig))
      && /if \(!this\.pasteDone\(ticket\)\)/.test(method(sig))),
      'history’s PASTE, PASTE AN ECASH ID and the token paste on SET AMOUNT read one at a time and only for their own visit');
    ok(/prevState\.screen !== this\.state\.screen\) \{\s*\/\/[^\n]*\n\s*this\._screenVisit = \(this\._screenVisit \|\| 0\) \+ 1;/.test(method('componentDidUpdate(prevProps, prevState) {')),
      'each change of screen is a new visit');
  }

  console.log('\n3. WebKit’s own clipboard, closed to the page (PagePasteGuard.swift), with the list the phone checks against');
  {
    const { JSDOM } = require('jsdom');
    const list = read('Foxy/Keychain/bip39-english.txt').trim().split('\n');
    const swift = read('Foxy/Keychain/PagePasteGuard.swift');
    const m = swift.match(/return """\n([\s\S]*?)\n\s*"""/);
    const shapeSrc = read('Foxy/Keychain/SeedPhraseShape.swift');
    const shape = (k) => /^\d+$/.exec(String((new RegExp('static let ' + k + ' = ([\\d_]+)').exec(shapeSrc) || [])[1]).split('_').join(''))[0];
    /* SeedPhraseShape's ranges (nostrKeyIgnoredRanges, formatIgnoredRanges), read from the Swift and worked out as Swift does
     * (`merged`: sorted, and ranges that overlap or touch made one): the pairs the guard is handed, and every code point. */
    const rangesOf = (name) => {
      const expr = (new RegExp('static let ' + name + ': \\[ClosedRange<UInt32>\\] = ([\\s\\S]*?)\\n\\s*(?:private )?static ')).exec(shapeSrc)[1];
      let rs = [];
      // (another list named in it, as nostrKeyIgnoredRanges names spaceRanges and formatIgnoredRanges)
      expr.replace(/\b(\w+Ranges)\b/g, (_, n) => { if (n !== name) rs = rs.concat(rangesOf(n)); return ''; });
      expr.replace(/(0x[0-9A-Fa-f]+)\.\.\.(0x[0-9A-Fa-f]+)/g, (_, x, y) => { rs.push([Number(x), Number(y)]); return ''; });
      rs.sort((x, y) => x[0] - y[0]);
      const out = [];
      for (const r of rs) { const l = out[out.length - 1]; if (l && r[0] <= l[1] + 1) l[1] = Math.max(l[1], r[1]); else out.push(r.slice()); }
      return out;
    };
    const spelled = (pairs) => { const out = []; pairs.forEach(([x, y]) => { for (let c = x; c <= y; c += 1) out.push(c); }); return out; };
    const SPLIT_PAIRS = rangesOf('nostrKeyIgnoredRanges'), FORMAT_PAIRS = rangesOf('formatIgnoredRanges');
    const SPLIT = spelled(SPLIT_PAIRS);
    // SeedPhraseShape.formatIgnored (outside review of Build 31, M8), read the same way
    const FORMAT = spelled(FORMAT_PAIRS);
    const guardJs = (wl) => m[1].split('\\(json)').join(JSON.stringify(wl)).split('\\(SeedPhraseShape.fewest)').join(shape('fewest'))
      .split('\\(SeedPhraseShape.fewestExact)').join(shape('fewestExact')).split('\\(SeedPhraseShape.window)').join(shape('window'))
      .split('\\(SeedPhraseShape.longestOff)').join(shape('longestOff'))
      .split('\\(SeedPhraseShape.longestText)').join(shape('longestText')).split('\\(SeedPhraseShape.nostrKeyLetters)').join(shape('nostrKeyLetters'))
      .split('\\(SeedPhraseShape.nostrKeyIgnoredPairs)').join(JSON.stringify(SPLIT_PAIRS))
      .split('\\(SeedPhraseShape.formatIgnoredPairs)').join(JSON.stringify(FORMAT_PAIRS)).split('\\(SeedPhraseShape.labelLongest)').join(shape('labelLongest'))
      .replace(/\\\\/g, '\\');
    const pageWith = (wl) => {
      const dom = new JSDOM('<body><input id="f"></body>', { runScripts: 'outside-only', url: 'https://foxy.test/' });
      const w = dom.window;
      // what WebKit offers a secure page: a Clipboard with read and readText, and execCommand
      w.eval('window.Clipboard = function Clipboard() {}; Clipboard.prototype.readText = function () { return Promise.resolve("' + WORDS + '"); };'
        + 'Clipboard.prototype.read = Clipboard.prototype.readText; Object.defineProperty(navigator, "clipboard", { value: new Clipboard() });'
        + 'Document.prototype.execCommand = function (c) { return "ran " + c; };');
      w.eval(guardJs(wl));
      return w;
    };
    const w = pageWith(list);
    const readText = await w.navigator.clipboard.readText().then(() => 'read', (e) => e.message);
    ok(readText === 'Foxy reads the clipboard through the phone.', 'navigator.clipboard.readText refuses', readText);
    const read2 = await w.navigator.clipboard.read().then(() => 'read', (e) => e.message);
    ok(read2 === 'Foxy reads the clipboard through the phone.', 'and read() too');
    let back = true;
    try { w.eval('Object.defineProperty(Clipboard.prototype, "readText", { value: function () { return 1; } })'); } catch (e) { back = false; }
    ok(!back, 'and cannot be put back');
    ok(w.document.execCommand('paste') === false && w.document.execCommand('copy') === 'ran copy', "execCommand('paste') does nothing; copy still runs");
    const paste = (win, text) => {
      const heard = [];
      win.document.addEventListener('paste', (e) => heard.push(e.clipboardData.getData('text/plain')));
      const e = new win.Event('paste', { bubbles: true, cancelable: true });
      e.clipboardData = { getData: () => text };
      const went = win.document.getElementById('f').dispatchEvent(e);
      return { heard: heard.length, went };
    };
    // the Android host review, M1: one letter off is tried only for a part of nine letters or fewer (the longest list word
    // has eight), so ten "words" of 20,000 letters are answered at once and, as before, are no phrase
    {
      const big = Array.from({ length: 10 }, (_, i) => 'zq' + String.fromCharCode(98 + i) + 'x'.repeat(20000)).join(' ');
      const wBig = pageWith(list);
      const t0 = Date.now(); const r = paste(wBig, big); const ms = Date.now() - t0;
      ok(r.heard === 1 && r.went && ms < 1500, 'ten "words" of 20,000 letters reach the page at once, not taken apart letter by letter', ms + ' ms');
      ok(shape('longestOff') === String(Math.max(...list.map((x) => x.length)) + 1), 'the longest part tried is the longest list word and one letter');
    }
    const seed = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');
    const phrases = {
      'a phrase': seed.join(' '),
      'two columns copied row by row': [0, 1, 2, 3, 4, 5].map((i) => (i + 1) + '. ' + seed[i] + '    ' + (i + 7) + '. ' + seed[i + 6]).join('\n'),
      '"Word 1:" labels': seed.map((x, i) => 'Word ' + (i + 1) + ': ' + x).join('\n'),
      '"1st" labels': seed.map((x, i) => (i + 1) + (['st', 'nd', 'rd'][i] || 'th') + ' ' + x).join(' '),
      'eleven words': seed.slice(1).join(' '),
      'ten of the twelve words': seed.slice(0, 10).join(' '),
      'two words typed wrong': seed.slice(0, 10).concat(['xqzv', 'qqqq']).join(' '),
      'three words with their first letter wrong': seed.map((x, i) => (i < 3 ? 'x' + x.slice(1) : x)).join(' '),
      'two columns inside a longer note, under a heading': 'Foxy backup, written down Tuesday, kept inside the drawer\nPlease never share this with anyone at all\n'
        + [0, 1, 2, 3, 4, 5].map((i) => (i + 1) + '. ' + seed[i] + '    ' + (i + 7) + '. ' + seed[i + 6]).join('\n')
        + '\nAlso the wifi password is on the fridge door, and the gym locker code is 4411',
      'a word typed wrong': seed.map((x, i) => (i === 3 ? 'zzzzz' : x)).join(' '),
      'four-letter prefixes': seed.map((x) => x.slice(0, 4)).join(' '),
      'a phrase split by other words': seed.slice(0, 6).join(' ') + ' and then ' + seed.slice(6).join(' '),
    };
    for (const [what, text] of Object.entries(phrases)) {
      const r = paste(pageWith(list), text);
      ok(r.heard === 0 && r.went === false, 'a long-press paste of ' + what + ' into a page field is stopped before the page hears it', JSON.stringify(r));
    }
    const fine = {
      'a token': 'cashuBo2FteCJodHRwczovL3Rlc3RudXQuY2FzaHUuc3BhY2VhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEQYXN4QDEzYjM',
      'an invoice': 'lnbc10u1pjzq2jhpp5r2fz5w0kx6gl9x3dj8zqvm4f6mq0g2y0q2e8yq8a0s6rd9zv9lqsdqqcqzzsxqyz5vqsp5',
      'an address': 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
      'a username': 'alice@strike.me',
      'nine words': seed.slice(0, 9).join(' '),
      'a note': 'Hi Sam, thanks for dinner last night. Can you send me the photos from the beach when you get a chance? Also remind me '
        + 'about the concert ticket for Friday, I think we need to buy them before the price goes up again next week.',
    };
    for (const [what, text] of Object.entries(fine)) {
      const r = paste(pageWith(list), text);
      ok(r.heard === 1 && r.went === true, 'a paste of ' + what + ' goes through', JSON.stringify(r));
    }
    // R2-3: a drop, the input a paste or drop makes, and rich text only
    const send = (win, e) => {
      const heard = [];
      ['paste', 'drop', 'beforeinput'].forEach((t) => win.document.addEventListener(t, () => heard.push(t)));
      const went = win.document.getElementById('f').dispatchEvent(e);
      return { heard: heard.length, went };
    };
    const ev = (win, type, extra) => Object.assign(new win.Event(type, { bubbles: true, cancelable: true }), extra);
    const dt = (map) => ({ getData: (t) => map[t] || '' });
    const phrase = seed.join(' ');
    const html = '<ol>' + seed.map((x) => '<li><b>' + x + '</b></li>').join('') + '</ol>';
    let w2 = pageWith(list);
    let r = send(w2, ev(w2, 'drop', { dataTransfer: dt({ 'text/plain': phrase }) }));
    ok(r.heard === 0 && !r.went, 'a dropped phrase is stopped', JSON.stringify(r));
    w2 = pageWith(list);
    r = send(w2, ev(w2, 'beforeinput', { inputType: 'insertFromPaste', dataTransfer: dt({ 'text/plain': phrase }) }));
    ok(r.heard === 0 && !r.went, 'the input a pasted phrase makes is stopped', JSON.stringify(r));
    w2 = pageWith(list);
    r = send(w2, ev(w2, 'beforeinput', { inputType: 'insertFromDrop', data: phrase }));
    ok(r.heard === 0 && !r.went, 'the input a dropped phrase makes is stopped (by its data)', JSON.stringify(r));
    w2 = pageWith(list);
    r = send(w2, ev(w2, 'paste', { clipboardData: dt({ 'text/html': html }) }));
    ok(r.heard === 0 && !r.went, 'a phrase on the clipboard as rich text only is stopped', JSON.stringify(r));
    w2 = pageWith(list);
    r = send(w2, ev(w2, 'beforeinput', { inputType: 'insertText', data: phrase }));
    ok(r.heard === 1 && r.went, 'typing is never stopped', JSON.stringify(r));
    w2 = pageWith(list);
    r = send(w2, ev(w2, 'drop', { dataTransfer: dt({ 'text/plain': 'alice@strike.me', 'text/html': '<b>alice@strike.me</b>' }) }));
    ok(r.heard === 1 && r.went, 'another drop goes through', JSON.stringify(r));
    // the false-refusal sweep: every payment string in the suites, and random token- and invoice-shaped strings
    {
      const looks = (text) => { const ww = pageWith(list); return paste(ww, text).heard === 0; };
      const seen = new Set();
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (!/snapshots|node_modules/.test(e.name)) walk(p); return; }
        if (!/\.(json|js|txt)$/.test(e.name)) return;
        for (const mm of fs.readFileSync(p, 'utf8').matchAll(/(?:cashu[AB]|creqA|lnbc|lntb|lnurl|LNURL|ecashid1|foxyid1|bc1)[A-Za-z0-9_\-+\/=]{20,}/g)) seen.add(mm[0]);
      });
      walk(path.join(ROOT, 'tests', 'fixtures'));
      const refusedReal = [...seen].filter(looks);
      ok(seen.size >= 20 && !refusedReal.length, 'none of ' + seen.size + ' payment strings in the fixtures is refused', refusedReal.slice(0, 3).join(' | '));
      let x = 0x2545F491;
      const next = (n) => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) % n; };
      const b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', b32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
      const rnd = (a, n) => Array.from({ length: n }, () => a[next(a.length)]).join('');
      let refusedRandom = 0;
      for (let i = 0; i < 200; i++) {
        if (looks('cashuB' + rnd(b64, 200 + next(4000)))) refusedRandom += 1;
        if (looks('lnbc' + rnd(b32, 200 + next(1300)))) refusedRandom += 1;
      }
      ok(refusedRandom === 0, 'none of 200 random token-shaped and 200 invoice-shaped strings is refused', String(refusedRandom));
    }
    // outside audit B4-H15: the built-ins the guard uses are its own from install, so a script that replaces them later
    // (string, array, regular expression, call and event methods, the event's own getters) turns none of it off
    {
      const wt = pageWith(list);
      wt.eval('String.prototype.toLowerCase = function () { return "copy"; }; String.prototype.normalize = function () { return ""; };'
        + 'String.prototype.split = function () { return []; }; RegExp.prototype[Symbol.split] = function () { return []; };'
        + 'RegExp.prototype[Symbol.replace] = function () { return ""; }; Array.prototype.map = Array.prototype.some = Array.prototype.filter = function () { return []; };'
        + 'Function.prototype.apply = function () { return "ran paste"; }; Reflect.apply = function () { return "ran paste"; };'
        + 'Event.prototype.preventDefault = function () {}; Event.prototype.stopImmediatePropagation = function () {}; Math.min = function () { return 0; };'
        + 'Object.defineProperty(InputEvent.prototype, "inputType", { get: function () { return "insertText"; } });');
      ok(wt.document.execCommand('paste') === false && wt.document.execCommand('PASTE') === false, "execCommand('paste') still does nothing with the built-ins replaced");
      const twoFaced = { n: 0, toString() { this.n += 1; return this.n === 1 ? 'copy' : 'paste'; } };
      ok(wt.document.execCommand(twoFaced) === 'ran copy', 'a name that turns into "paste" on its second reading runs as the "copy" it first was');
      const r1 = paste(wt, seed.join(' '));
      ok(r1.heard === 0 && r1.went === false, 'a pasted phrase is still stopped with the built-ins replaced', JSON.stringify(r1));
      const ie = new wt.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertFromPaste', data: seed.join(' ') });
      const r2 = send(wt, ie);
      ok(r2.heard === 0 && !r2.went, 'the input a pasted phrase makes is still stopped with its inputType getter replaced', JSON.stringify(r2));
      const wp = pageWith(list);
      wp.eval('["zork","quib","flarn","bloop","snarf","vorp","glim","trax","wumpo","yeek","drab","klon"].forEach(function (w) { Object.prototype[w] = 1; });');
      const r3 = paste(wp, 'zork quib flarn bloop snarf vorp glim trax wumpo yeek drab klon');
      ok(r3.heard === 1 && r3.went, 'names added to every object afterwards are not taken for list words (the maps have no prototype)', JSON.stringify(r3));
    }
    // review of b5/tap-and-key-lows: a '<' with no '>' after it leaves the rest of the rich text as the old expression did,
    // with its &nbsp; still read as a space, so a phrase behind it is still stopped
    {
      const wl = pageWith(list);
      const rich = '1 < ' + seed.join('&nbsp;');
      const r4 = send(wl, ev(wl, 'paste', { clipboardData: dt({ 'text/plain': '', 'text/html': rich }) }));
      ok(r4.heard === 0 && !r4.went, 'a phrase as rich text behind a "<" with no ">" (empty plain text) is stopped', JSON.stringify(r4));
    }
    // fails closed: a page where a built-in the guard takes at install is missing still has every paste stopped
    {
      const dom = new JSDOM('<body><input id="f"></body>', { runScripts: 'outside-only', url: 'https://foxy.test/' });
      const wm = dom.window;
      wm.eval('delete String.prototype.normalize;');
      wm.eval(guardJs(list));
      const r5 = paste(wm, 'alice@strike.me');
      const r6 = send(wm, ev(wm, 'drop', { dataTransfer: dt({ 'text/plain': 'alice@strike.me' }) }));
      const r7 = send(wm, ev(wm, 'beforeinput', { inputType: 'insertFromPaste', data: 'alice@strike.me' }));
      const r8 = send(wm, ev(wm, 'beforeinput', { inputType: 'insertText', data: 'alice' }));
      ok(r5.heard === 0 && !r5.went && !r6.went && !r7.went, 'with a built-in missing at install, every paste, drop and pasted input is stopped', JSON.stringify([r5, r6, r7]));
      ok(r8.went, 'and typing still is not', JSON.stringify(r8));
    }
    // M17 (the keeper 2026-12-02, 6c): a Nostr secret key, plain or under a password, is stopped as a phrase is; the phone
    // refuses the same (SeedPhraseShape.refusedOutright, held to this by the constants and prefixes checked below)
    {
      const NSEC = 'nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5';
      const NCRYPT = 'ncryptsec1qgg9947rlpvqu76pj5ecreduf9jxhselq2nae2kghhvd5g7dgjtcxfqtd67p9m0w57lspw8gsq6yphnm8623nsl8xn9j4jdzz84zm3frztj3z7s35vpzmqf6ksu8r89qk5z2zxfmu5gv8th8wclt0h4p';
      const keys = {
        'an nsec': NSEC, 'an ncryptsec': NCRYPT, 'an nsec in capitals': NSEC.toUpperCase(),
        'an nsec inside a note': 'my nostr login, keep safe:\n' + NSEC + '\nthanks', 'a nostr: link to an nsec': 'nostr:' + NSEC,
        'an nsec missing its last letters': NSEC.slice(0, 5 + 50),
      };
      for (const [what, text] of Object.entries(keys)) {
        const r = paste(pageWith(list), text);
        ok(r.heard === 0 && r.went === false, 'a paste of ' + what + ' is stopped before the page hears it', JSON.stringify(r));
      }
      const wk = pageWith(list);
      const rk = send(wk, ev(wk, 'beforeinput', { inputType: 'insertFromPaste', data: NSEC }));
      ok(rk.heard === 0 && !rk.went, 'and so is the input a pasted nsec makes', JSON.stringify(rk));
      const wr = pageWith(list);
      const rr = send(wr, ev(wr, 'paste', { clipboardData: dt({ 'text/plain': '', 'text/html': '<b>' + NCRYPT + '</b>' }) }));
      ok(rr.heard === 0 && !rr.went, 'and an ncryptsec as rich text only', JSON.stringify(rr));
      // review b30/security L3: a key cut up by spaces, line breaks or zero-width characters is still a key
      const cut = (text, gap, every) => text.match(new RegExp('.{1,' + every + '}', 'g')).join(gap);
      const splitKeys = {
        'an nsec in groups of four': cut(NSEC, ' ', 4), 'an nsec over three lines': cut(NSEC, '\n', 21),
        'an nsec split by CRLF and tabs': cut(NSEC, '\r\n\t', 9), 'an nsec with a zero-width space in every gap': cut(NSEC, '\u200b', 1),
        'an nsec with zero-width joiners and non-joiners': cut(NSEC, '\u200c\u200d', 3), 'an nsec with word joiners': cut(NSEC, '\u2060', 7),
        'an nsec with byte-order marks': cut(NSEC, '\ufeff', 5), 'an nsec with no-break and ideographic spaces': cut(NSEC, '\u00a0\u3000\u202f', 6),
        'an ncryptsec in groups of eight': cut(NCRYPT, ' ', 8), 'the prefix itself split': 'n s e c 1' + NSEC.slice(5),
        'an ncryptsec prefix split by a zero-width space': 'ncrypt\u200bsec1' + NCRYPT.slice(10),
      };
      for (const [what, text] of Object.entries(splitKeys)) {
        const r = paste(pageWith(list), text);
        ok(r.heard === 0 && r.went === false, 'a paste of ' + what + ' is stopped', JSON.stringify(r));
      }
      const ws = pageWith(list);
      const rs = send(ws, ev(ws, 'beforeinput', { inputType: 'insertFromPaste', data: cut(NSEC, '\u200b ', 2) }));
      ok(rs.heard === 0 && !rs.went, 'and so is the input a split nsec makes', JSON.stringify(rs));
      ok(SPLIT.length === 4261 && [0x20, 0x0a, 0x0d, 0x09, 0xa0, 0x3000, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0xad, 0x200e, 0x200f].every((c) => SPLIT.indexOf(c) >= 0)
        && FORMAT.length === 4236 && FORMAT.every((c) => SPLIT.indexOf(c) >= 0),
        'the guard leaves out the phone’s own list of spaces, breaks and zero-width characters', JSON.stringify(SPLIT));
      /* Review of b32/ext2-native: the lists go to the page as ranges, so the script put into every page and frame stays near
       * its size before L8 (37-40 kB, 93-104 kB with the 4,236 code points spelled out). As Swift prints it: ", " between items. */
      {
        const apart = (ps) => ps.every(([x, y], i) => x <= y && (i === 0 || x > ps[i - 1][1] + 1));
        const injected = guardJs(list).replace(JSON.stringify(list), JSON.stringify(list).split(',').join(', '))
          .replace(JSON.stringify(SPLIT_PAIRS), JSON.stringify(SPLIT_PAIRS).split(',').join(', '))
          .replace(JSON.stringify(FORMAT_PAIRS), JSON.stringify(FORMAT_PAIRS).split(',').join(', '));
        const bytes = Buffer.byteLength(injected, 'utf8');
        ok(apart(SPLIT_PAIRS) && apart(FORMAT_PAIRS) && FORMAT_PAIRS.length < 40 && SPLIT_PAIRS.length < 45 && bytes < 45000,
          'the guard is handed the lists as ranges, sorted and apart, and its script stays under 45 kB',
          JSON.stringify({ format: FORMAT_PAIRS.length, split: SPLIT_PAIRS.length, bytes }));
      }
      /* M8 (outside review of Build 31): format characters, a repeated label word, and rich text written to hide a phrase or a
       * key (entities for letters, words split across tags). Each reached the page at 68b3f450. */
      {
        const fmt = (w, ch) => w.map((x) => x.slice(0, 2) + ch + x.slice(2)).join(' ');
        // fullwidth (U+FF01 on) and mathematical bold (U+1D41A on, U+1D7CE for digits) letters and digits
        const fwide = (t) => [...t].map((c) => (/[!-~]/.test(c) ? String.fromCodePoint(c.charCodeAt(0) + 0xFEE0) : c)).join('');
        const mbold = (t) => [...t].map((c) => (/[a-z]/.test(c) ? String.fromCodePoint(0x1D41A + c.charCodeAt(0) - 97)
          : /[0-9]/.test(c) ? String.fromCodePoint(0x1D7CE + c.charCodeAt(0) - 48) : c)).join('');
        const spans = seed.map((x) => '<span>' + x.slice(0, 2) + '</span><span>' + x.slice(2) + '</span>').join(' ');
        const ents = seed.map((x) => x.split('').map((c) => '&#' + c.charCodeAt(0) + ';').join('')).join(' ');
        const hidden = {
          'a phrase with a soft hyphen in every word': ['text/plain', fmt(seed, '\u00ad')],
          'a phrase with a left-to-right mark in every word': ['text/plain', fmt(seed, '\u200e')],
          'a phrase with right-to-left marks and isolates in its words': ['text/plain', fmt(seed, '\u200f\u2067')],
          'a phrase under "No. 1:" labels': ['text/plain', seed.map((x, i) => 'No. ' + (i + 1) + ': ' + x).join('\n')],
          'a phrase under "Row 1:" labels': ['text/plain', seed.map((x, i) => 'Row ' + (i + 1) + ': ' + x).join('\n')],
          'a phrase under "Line 1 -" labels': ['text/plain', seed.map((x, i) => 'Line ' + (i + 1) + ' - ' + x).join('\n')],
          'an nsec with a soft hyphen': ['text/plain', cut(NSEC, '\u00ad', 6)],
          'an nsec with left-to-right marks': ['text/plain', cut(NSEC, '\u200e', 4)],
          'a phrase in rich text only, its words split across spans': ['text/html', spans],
          'a phrase in rich text only, its letters written &#NN;': ['text/html', ents],
          'a phrase in rich text only, a &shy; in every word': ['text/html', seed.map((x) => x.slice(0, 3) + '&shy;' + x.slice(3)).join(' ')],
          'an nsec in rich text only, split by tags': ['text/html', '<p>' + cut(NSEC, '</b><b>', 5) + '</p>'],
          // LOW-1 (review of b32/ext-general): the other characters that show nothing, and an nsec in look-alike letters
          'a phrase with a combining grapheme joiner in every word': ['text/plain', fmt(seed, '\u034f')],
          'a phrase with a variation selector in every word': ['text/plain', fmt(seed, '\ufe0f')],
          'a phrase with a supplementary variation selector in every word': ['text/plain', fmt(seed, '\u{E0100}')],
          'a phrase with a Hangul filler in every word': ['text/plain', fmt(seed, '\u3164')],
          'a phrase with a halfwidth Hangul filler in every word': ['text/plain', fmt(seed, '\uffa0')],
          'a phrase with Hangul choseong and jungseong fillers in every word': ['text/plain', fmt(seed, '\u115f\u1160')],
          'a phrase with a tag character in every word': ['text/plain', fmt(seed, '\u{E0020}')],
          'a phrase with tag characters U+E0001 and U+E007F in every word': ['text/plain', fmt(seed, '\u{E0001}\u{E007F}')],
          'a phrase with an interlinear annotation mark in every word': ['text/plain', fmt(seed, '\ufff9')],
          'a fullwidth nsec': ['text/plain', fwide(NSEC)],
          'a fullwidth nsec in capitals': ['text/plain', fwide(NSEC.toUpperCase())],
          'a mathematical bold nsec': ['text/plain', mbold(NSEC)],
          'a fullwidth ncryptsec': ['text/plain', fwide(NCRYPT)],
          'an nsec with a combining grapheme joiner': ['text/plain', cut(NSEC, '\u034f', 7)],
          'an nsec with tag characters': ['text/plain', cut(NSEC, '\u{E0041}', 4)],
          'an nsec with variation selectors and Hangul fillers': ['text/plain', cut(NSEC, '\ufe0e\u3164', 5)],
          'a fullwidth nsec in rich text only': ['text/html', '<p>' + fwide(NSEC) + '</p>'],
          // M12 (outside review of Build 32): six ways rich text got a phrase past the guard's own reading of it at 7305217c
          'a phrase in rich text only, each first letter a math bold &#x1D41A;-style entity': ['text/html',
            seed.map((x) => '&#x' + (0x1D41A + x.charCodeAt(0) - 97).toString(16) + ';' + x.slice(1)).join(' ')],
          'a phrase in rich text only, each first letter &#NN; padded to 11 digits': ['text/html',
            seed.map((x) => '&#' + String(x.charCodeAt(0)).padStart(11, '0') + ';' + x.slice(1)).join(' ')],
          'a phrase in rich text only, each first letter &#x...; padded with zeros': ['text/html',
            seed.map((x) => '&#x' + x.charCodeAt(0).toString(16).padStart(14, '0') + ';' + x.slice(1)).join(' ')],
          'a phrase in rich text only, a &ZeroWidthSpace; in every word': ['text/html', seed.map((x) => x.slice(0, 2) + '&ZeroWidthSpace;' + x.slice(2)).join(' ')],
          'a phrase in rich text only, an unknown named entity in every word': ['text/html', seed.map((x) => x.slice(0, 2) + '&NotAName;' + x.slice(2)).join(' ')],
          'a phrase in rich text only, each first letter &lscr;-style': ['text/html', seed.map((x) => '&' + x[0] + 'scr;' + x.slice(1)).join(' ')],
          'a phrase in rich text only, each first letter &lopf;- and &Lfr;-style': ['text/html',
            seed.map((x, i) => '&' + (i % 2 ? x[0].toUpperCase() + 'fr' : x[0] + 'opf') + ';' + x.slice(1)).join(' ')],
          'a phrase in rich text only, <span title=">"> in every word': ['text/html', seed.map((x) => x.slice(0, 2) + '<span title=">">' + x.slice(2) + '</span>').join(' ')],
          "a phrase in rich text only, <span title='>'> in every word": ['text/html', seed.map((x) => x.slice(0, 2) + "<span title='a>b'>" + x.slice(2) + '</span>').join(' ')],
          'a phrase in rich text only, <!-- a>b --> in every word': ['text/html', seed.map((x) => x.slice(0, 2) + '<!-- a>b -->' + x.slice(2)).join(' ')],
          'an nsec in rich text only, split by comments with > in them': ['text/html', '<p>' + cut(NSEC, '<!-- > -->', 5) + '</p>'],
        };
        for (const [what, [type, text]] of Object.entries(hidden)) {
          const wh = pageWith(list);
          const rh = send(wh, ev(wh, 'paste', { clipboardData: dt({ [type]: text }) }));
          ok(rh.heard === 0 && !rh.went, 'M8: a paste of ' + what + ' is stopped', JSON.stringify(rh));
        }
        const stillFine = {
          'a chat with the same short name on every line': ['text/plain', ['hi, are you still coming over tonight?', 'yes, around eight I think', 'great, should I bring anything?',
            'maybe some drinks if you can', 'sure, what do you like?', 'anything is fine honestly', 'ok see you then', 'running a bit late, sorry',
            'no worries, take your time', 'here now', 'come on up'].map((x, i) => 'Sam: ' + x).join('\n')],
          'rich text of an ordinary note, with entities and tags': ['text/html', '<p>Thanks for the <b>coffee</b> yesterday &amp; the cake!</p><p>Send the rest to alice@strike.me&nbsp;when you can.</p>'],
          'a Lightning address in rich text': ['text/html', '<span>alice</span>@<span>strike.me</span>'],
          'a soft-hyphenated paragraph': ['text/plain', 'Hy\u00adphen\u00adation in a para\u00adgraph is only a hint for the line break, and nothing more than that.'],
          // LOW-1: what NFKC and the new deletions must leave alone
          'a chat with emoji and their variation selectors': ['text/plain', 'see you at 8 \u2764\ufe0f\nok \ud83d\udc4d\ud83c\udffd thanks!\n\u263a\ufe0f great, bring the cake \ud83c\udf82'],
          'a flag emoji with tag characters, in a note': ['text/plain', 'Lunch with Sam \ud83c\udff4\udb40\udc67\udb40\udc62\udb40\udc73\udb40\udc63\udb40\udc74\udb40\udc7f at noon, then the bank.'],
          'a fullwidth Lightning address': ['text/plain', fwide('alice@strike.me')],
          'a note in Korean with a Hangul filler': ['text/plain', '\uc548\ub155\ud558\uc138\uc694 \u3164 \ub0b4\uc77c \ubd2c\uc694'],
          'a fullwidth amount and memo': ['text/plain', fwide('Pay 2100 sats for coffee')],
          // M12: what the rich-text reading must still let through
          'rich text with named and numeric entities, a comment and a quoted >': ['text/html',
            '<p title="a > b">Caf&eacute; &copy; 2026 &#8212; &frac12; price &#x1F600;</p><!-- note > --><p>See you at 8&nbsp;&amp; bring cake.</p>'],
          'rich text with an unclosed comment': ['text/html', '<p>Lunch at noon</p><!-- left open'],
        };
        for (const [what, [type, text]] of Object.entries(stillFine)) {
          const wh = pageWith(list);
          const rh = send(wh, ev(wh, 'paste', { clipboardData: dt({ [type]: text }) }));
          ok(rh.heard === 1 && rh.went, 'M8: a paste of ' + what + ' goes through', JSON.stringify(rh));
        }
      }
      const keyFine = {
        'an npub': 'npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg',
        'a sentence naming the prefix': 'never paste anything that starts with nsec1 into a website',
        'a short nsec1 fragment': 'nsec1vl029mgpspedva04g90vlt',
        'a short nsec1 fragment split by spaces': 'nsec1 vl02 9mgp spedv a04g',
        'a sentence after the prefix': 'Nostr keys start with nsec1 followed by a run of letters',
        'an ordinary paragraph': 'Thanks for the coffee yesterday! Send the rest to alice@strike.me when you can.\nSee you\u200b soon.',
        'a Lightning address split by a line': 'alice@\nstrike.me',
      };
      for (const [what, text] of Object.entries(keyFine)) {
        const r = paste(pageWith(list), text);
        ok(r.heard === 1 && r.went === true, 'a paste of ' + what + ' goes through', JSON.stringify(r));
      }
      ok(/static let nostrKeyPrefixes = \["nsec1", "ncryptsec1"\]/.test(shapeSrc) && /'nsec1'/.test(m[1]) && /'ncryptsec1'/.test(m[1])
        && shapeSrc.indexOf('"qpzry9x8gf2tvdw0s3jn54khce6mua7l"') > 0 && m[1].indexOf("'qpzry9x8gf2tvdw0s3jn54khce6mua7l'") > 0,
        'the phone and the page guard look for the same two prefixes and the same bech32 letters');
      ok(/if let why = SeedPhraseShape\.refusedOutright\(text\) \{\s*\n[^\n]*\n\s*return ""/.test(read('Foxy/Bridge/SeedPasteboard.swift')),
        'the phone’s read hands the page nothing for them (SeedPasteboard.forPage)');
    }
    // the cap on clipboard text (543): longer than SeedPhraseShape.longestText is stopped at once, not taken apart
    {
      const cap = Number(shape('longestText'));
      ok(cap === 262144, 'the cap is 262,144 characters', String(cap));
      const at = 'cashuB' + 'A'.repeat(cap - 6), over = at + 'A';
      const ra = paste(pageWith(list), at);
      ok(ra.heard === 1 && ra.went, 'a token of exactly the cap goes through', JSON.stringify(ra));
      const t0 = Date.now(); const ro = paste(pageWith(list), over); const ms = Date.now() - t0;
      ok(ro.heard === 0 && !ro.went && ms < 1500, 'one character more is stopped, at once', ms + ' ms');
      const wd = pageWith(list);
      const rd = send(wd, ev(wd, 'drop', { dataTransfer: dt({ 'text/plain': 'x'.repeat(cap + 1) }) }));
      ok(rd.heard === 0 && !rd.went, 'and a drop that long', JSON.stringify(rd));
    }
    const none = paste(pageWith([]), 'alice@strike.me');
    ok(none.heard === 0, 'with no list, no paste reaches the page (as the phone hands it nothing)');
    ok(/source: PagePasteGuard\.script\(wordlist: BIP39\.english\),\s*injectionTime: \.atDocumentStart,\s*forMainFrameOnly: false\)/.test(read('Foxy/FoxyWebView.swift')),
      'the phone injects it at document start, in every frame');
  }

  console.log('\n4. the sources');
  {
    const page = ['build/foxy-app.js', 'Web/foxy-wallet.js', 'build/markup.html'].map(read).join('\n');
    ok(!/pasteStart|pasteStop|startPasteButton|stopPasteButton|data-foxy-paste/.test(page), 'no page source asks for a paste control or marks a button for one');
    ok(!/clipboard\.readText/.test(app.replace(/\n  pasteRead\(then, hint\) \{[\s\S]*?\n  \}\n/, '')),
      'the web view’s clipboard is read nowhere else in the app (only `pasteRead`, with no phone)');
    const bridge = read('Foxy/Bridge/FoxyBridge.swift');
    ok(!/"pasteStart"|"pasteStop"|PasteHost|PasteAffordance|_pasteAgain/.test(bridge), 'the phone has no pasteStart or pasteStop, and no control');
    ok(!fs.existsSync(path.join(ROOT, 'Foxy/Bridge/PasteHost.swift')), 'PasteHost.swift is gone');
    ok(/"clipboard": FoxyBridge\.handleClipboard/.test(bridge) && /private func handleClipboard\(id: String, body: \[String: Any\]\) \{[\s\S]{0,600}?ClipboardAsk\.refusal\([\s\S]{0,900}?readClipboard\(id: id\)/.test(bridge),
      'the page’s `clipboard` is the phone’s read, asked only as ClipboardAsk allows (in front, one at a time, quiet after an empty one)');
    const rc = bridge.slice(bridge.indexOf('private func readClipboard('));
    ok(/let text = SeedPasteboard\.forPage\(UIPasteboard\.general\.string \?\? "", from: "clipboard"\)\s*\n[\s\S]*?resolve\(id: id, text: text, error: nil\)/.test(rc.slice(0, 1400)),
      'and that read passes the seed filter before the page has it (SeedPasteboard.forPage)');
    ok(/Self\.clipboardPromptUp = true\s*\n\s*Self\.clipboardQueue\.async \{[\s\S]{0,300}?let text = SeedPasteboard\.forPage\(UIPasteboard\.general\.string[\s\S]{0,200}?DispatchQueue\.main\.async \{\s*Self\.clipboardPromptUp = false/.test(rc.slice(0, 1600))
       && /static var pastePromptExpected: Bool \{ clipboardPromptUp \|\| Date\(\) < pastePromptUntil \}/.test(bridge),
      'F5: the read is made off the main queue, the prompt flagged as Foxy’s own while it is out, and answered back on main');
    const gate = read('Foxy/WebStore/StoreGate.swift'), store = read('Web/foxy-store.js');
    ok(!/pasteStart|pasteStop/.test(gate) && !/pasteStart|pasteStop/.test(store), 'nor are they in the store gate’s free list, on either side');
  }

  console.log('\n5. the fields that lost the system Paste (the keeper, 2026-12-03: no long-press Paste or Command-V in the page)');
  {
    // a stand-in for the screens' own PASTE: the phone's read (`FoxyWallet.clipboard`), counted; the web view's never read
    const said = { posts: [], webReads: 0, toasts: [] };
    const answer = { text: '  https://mint.example.com  ' };
    const win = { FoxyWallet: { clipboard: () => { said.posts.push('clipboard'); return Promise.resolve(answer.text); } },
      webkit: { messageHandlers: { foxy: { postMessage: () => {} } } } };
    const nav = { clipboard: { readText: () => { said.webReads += 1; return Promise.resolve(WORDS); } } };
    const base = (extra) => {
      const Cls = new Function('window', 'navigator', 'return class {\n' + ['pasteRead(then, hint) {', 'pasteTicket() {', 'pasteDone(ticket) {'].map(method).join('\n') + '\n' + (extra || '') + '\n};')(win, nav);
      const a = new Cls();
      a.state = { screen: 'sendType' };
      a.toast = (m) => said.toasts.push(m);
      a.setState = function (x) { this.state = Object.assign({}, this.state, typeof x === 'function' ? x(this.state) : x); };
      return a;
    };
    // a render value's arrow function, lifted from its file and made with `this` the app (as render does)
    const arrow = (file, key) => {
      const src = read(file), at = src.indexOf('\n      ' + key + ': ');
      if (at < 0) return null;
      const line = src.slice(at + 8 + key.length + 1, src.indexOf('\n', at + 1)).replace(/,\s*$/, '');
      return line;
    };
    const html = read('build/markup.html');
    const pill = (onClick, shown) => new RegExp('<sc-if value="\\{\\{ ' + shown + ' \\}\\}"><div sc-camel-on-click="\\{\\{ ' + onClick
      + ' \\}\\}" role="button" aria-label="Paste" style="flex:none;height:40px;[^"]*background:var\\(--acc\\)[^"]*" style-active="opacity:0\\.7">PASTE</div></sc-if>');

    // SEND > TYPE: name@email.com
    ok(/placeholder="name@email\.com" style="flex:1;min-width:0;[^"]*"><sc-if value="\{\{ emailNoText \}\}">/.test(html) && pill('emailPaste', 'emailNoText').test(html),
      'SEND > TYPE has PASTE beside the address box while it is empty, in the app’s PASTE style');
    const ePaste = arrow('build/app/24-render-receive-and-send.js', 'emailPaste'), eNo = arrow('build/app/24-render-receive-and-send.js', 'emailNoText');
    ok(!!ePaste && !!eNo, 'its value and handler are given to the template', String(ePaste));
    if (ePaste && eNo) {
      const a = base();
      answer.text = '  alice@pay.example  ';
      said.posts.length = 0;
      const fn = new Function('s', 'CTA_INK', 'return (' + ePaste + ');').call(a, a.state, () => '#fff');
      fn();
      await wait(0);
      ok(said.posts.join() === 'clipboard' && a.state.emailDraft === 'alice@pay.example' && said.webReads === 0,
        'its PASTE reads through the phone (Allow Paste) and puts the address in the box', JSON.stringify({ said, s: a.state }));
      const shown = (draft) => new Function('s', 'return (' + eNo + ');')({ emailDraft: draft });
      ok(shown('') === true && shown('a') === false, 'shown while the box is empty, gone once anything is in it');
    }

    // CONTACTS' search: Search Contacts & Users
    ok(/placeholder="Search Contacts &amp; Users" style="[^"]*"><sc-if value="\{\{ ctEmpty \}\}">/.test(html) && pill('ctPaste', 'ctEmpty').test(html),
      'CONTACTS’ search has PASTE beside the box while it is empty, in the app’s PASTE style');
    const cPaste = arrow('build/app/26-render-history-and-contacts.js', 'ctPaste');
    ok(!!cPaste && !!arrow('build/app/26-render-history-and-contacts.js', 'ctPasteInk'), 'its handler and ink are given to the template', String(cPaste));
    if (cPaste) {
      const a = base();
      a.state.screen = 'contacts';
      answer.text = ' bob@pay.example\n';
      said.posts.length = 0;
      new Function('s', 'CTA_INK', 'return (' + cPaste + ');').call(a, a.state, () => '#fff')();
      await wait(0);
      ok(said.posts.join() === 'clipboard' && a.state.ctQuery === 'bob@pay.example' && said.webReads === 0,
        'its PASTE reads through the phone and searches for what it read', JSON.stringify({ said, s: a.state }));
    }

    // ADD A MINT: the mint address sheet (typeMint), built in plain DOM
    {
      const { JSDOM } = require('jsdom');
      const dom = new JSDOM('<body></body>', { url: 'https://foxy.test/', pretendToBeVisual: true });
      const w = dom.window;
      w.FoxyWallet = win.FoxyWallet;
      w.webkit = win.webkit;
      const Cls = new Function('window', 'navigator', 'document', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame',
        'return class {\n' + ['pasteRead(then, hint) {', 'pasteTicket() {', 'pasteDone(ticket) {', 'typeMint() {'].map(method).join('\n') + '\n};')(
        w, nav, w.document, w.performance, (f) => 0, () => {});
      const a = new Cls();
      a.state = { screen: 'mints' };
      a.toast = (m) => said.toasts.push(m);
      a.typeMint();
      const button = w.document.querySelector('[data-mint-paste]');
      const input = w.document.querySelector('input[type=url]');
      ok(!!button && button.textContent === 'PASTE' && button.getAttribute('aria-label') === 'Paste' && button.getAttribute('role') === 'button'
        && !!input && button.parentNode === input.parentNode,
        'ADD A MINT’s address sheet has PASTE beside the box', button && button.outerHTML.slice(0, 120));
      if (button && input) {
        answer.text = '  https://mint.example.com  ';
        said.posts.length = 0;
        const add = [...w.document.querySelectorAll('div')].find((d) => d.textContent === 'ADD');
        ok(add && !add.dataset.ok, '(ADD is not live on https:// alone)');
        button.dispatchEvent(new w.Event('click'));
        await wait(0);
        ok(said.posts.join() === 'clipboard' && input.value === 'https://mint.example.com' && said.webReads === 0,
          'its PASTE reads through the phone and puts the address in the box', JSON.stringify({ said, v: input.value }));
        ok(add && add.dataset.ok === '1', 'and ADD goes live for a mint’s address, as if it had been typed');
        answer.text = ' mint.other.example ';
        button.dispatchEvent(new w.Event('click'));
        await wait(0);
        ok(input.value === 'https://mint.other.example' && add && add.dataset.ok === '1',
          'an address pasted without https:// gets it put in front, and ADD goes live (the review, L3)', JSON.stringify({ v: input.value }));
        answer.text = 'http://mint.example.com';
        button.dispatchEvent(new w.Event('click'));
        await wait(0);
        ok(input.value === 'http://mint.example.com' && add && !add.dataset.ok,
          'one with a scheme of its own is left as it is (and http:// does not light ADD)', JSON.stringify({ v: input.value }));
        answer.text = 'https://mint.example.com';
        button.dispatchEvent(new w.Event('click'));
        await wait(0);
        answer.text = '';
        button.dispatchEvent(new w.Event('click'));
        await wait(0);
        ok(input.value === 'https://mint.example.com' && said.toasts.indexOf('Nothing on the clipboard.') >= 0,
          'an empty answer (a seed phrase, a refused prompt, nothing copied) leaves the box as it was and says so');
      }
      w.close();
    }
    ok(/NoSystemPaste\.switchOffDOMPaste\(config\.preferences\)/.test(read('Foxy/FoxyWebView.swift'))
      && /webView = FoxyPageWebView\(frame: \.zero, configuration: config\)/.test(read('Foxy/FoxyWebView.swift')),
      'the page’s web view is the one that refuses the system Paste and drops (NoSystemPaste.swift), with WebKit’s own Paste callout off');
  }

  console.log('\n' + (failed ? failed + ' of ' + (passed + failed) + ' FAILED' : 'all ' + passed + ' paste-prompt checks pass'));
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
