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
    const said = { posts: [], webReads: 0, toasts: [], accepted: [], bank: [], card: [] };
    const win = {
      FoxyWallet: { clipboard: () => { said.posts.push('clipboard'); return Promise.resolve(clip); } },
      webkit: opt.browser ? undefined : { messageHandlers: { foxy: { postMessage: (m) => said.posts.push(m.action) } } },
    };
    // the web view's own clipboard, which never passes the phone's seed filter: it holds recovery words here
    const nav = { clipboard: { readText: () => { said.webReads += 1; return Promise.resolve(opt.webText !== undefined ? opt.webText : WORDS); } } };
    const Cls = new Function('window', 'navigator', 'return class {\n' + ['pasteRead(then, hint) {', 'bankPaste() {', 'fcOutPaste() {'].map(method).join('\n') + '\n};')(win, nav);
    const a = new Cls();
    Object.assign(a, {
      said,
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

  console.log('\n3. the sources');
  {
    const page = ['build/foxy-app.js', 'Web/foxy-wallet.js', 'build/markup.html'].map(read).join('\n');
    ok(!/pasteStart|pasteStop|startPasteButton|stopPasteButton|data-foxy-paste/.test(page), 'no page source asks for a paste control or marks a button for one');
    ok(!/clipboard\.readText/.test(app.replace(/\n  pasteRead\(then, hint\) \{[\s\S]*?\n  \}\n/, '')),
      'the web view’s clipboard is read nowhere else in the app (only `pasteRead`, with no phone)');
    const bridge = read('Foxy/Bridge/FoxyBridge.swift');
    ok(!/"pasteStart"|"pasteStop"|PasteHost|PasteAffordance|_pasteAgain/.test(bridge), 'the phone has no pasteStart or pasteStop, and no control');
    ok(!fs.existsSync(path.join(ROOT, 'Foxy/Bridge/PasteHost.swift')), 'PasteHost.swift is gone');
    ok(/"clipboard": FoxyBridge\.handleClipboard/.test(bridge) && /private func handleClipboard\(id: String, body: \[String: Any\]\) \{\s*readClipboard\(id: id\)/.test(bridge),
      'the page’s `clipboard` is the phone’s read');
    const rc = bridge.slice(bridge.indexOf('private func readClipboard('));
    ok(/let text = SeedPasteboard\.forPage\(UIPasteboard\.general\.string \?\? "", from: "clipboard"\)\s*\n[\s\S]*?resolve\(id: id, text: text, error: nil\)/.test(rc.slice(0, 1400)),
      'and that read passes the seed filter before the page has it (SeedPasteboard.forPage)');
    const gate = read('Foxy/WebStore/StoreGate.swift'), store = read('Web/foxy-store.js');
    ok(!/pasteStart|pasteStop/.test(gate) && !/pasteStart|pasteStop/.test(store), 'nor are they in the store gate’s free list, on either side');
  }

  console.log('\n' + (failed ? failed + ' of ' + (passed + failed) + ' FAILED' : 'all ' + passed + ' paste-prompt checks pass'));
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
