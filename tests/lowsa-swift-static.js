'use strict';
/* lowsa-swift-static.js — checks of app-only Swift (not in tools/nativetests) for build 3's lows.
 *
 *     node tests/lowsa-swift-static.js
 *
 * These files need the app (UIKit screens, the web view), so the Swift package cannot run them. What can be held from
 * here is held from here: the paste button check's own script, run against a page made of plain objects, and the shape
 * of the few lines each fix is.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let failed = 0;
const ok = (good, what) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) failed += 1; };

// ---- P2-M9: the paste button check takes only the words a button shows --------------------------------------------
{
  const src = read('Foxy/Bridge/PasteHost.swift');
  const m = src.match(/static func script\(for rect: CGRect\) -> String \{[\s\S]*?return """\n([\s\S]*?)\n\s*"""/);
  ok(!!m, 'P2-M9: the paste check\'s script is found');
  const script = m ? m[1].replace(/\\\(x\)/g, '10').replace(/\\\(y\)/g, '10').replace(/\\\(mark\)/g, 'data-foxy-paste')
    .replace(/\\\(registered\)/g, '1').replace(/\\\(word\)/g, 'PASTE').replace(/\\\\/g, '\\') : '';
  const run = (button) => {
    const document = { elementFromPoint: () => ({ closest: () => button }) };
    const window = { getComputedStyle: () => ({ visibility: 'visible', display: 'flex', opacity: '1' }) };
    // eslint-disable-next-line no-new-func
    return new Function('document', 'window', 'return ' + script.trim())(document, window);
  };
  const button = (label, text) => ({
    getAttribute: (k) => (k === 'aria-label' ? label : null), innerText: text,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 20, height: 20 }),
  });
  ok(run(button('PASTE', 'CONFIRM')).word === false, 'P2-M9: a button named PASTE for a screen reader but showing CONFIRM is no paste button');
  ok(run(button('PASTE', '')).word === false, 'P2-M9: nor one that shows nothing');
  ok(run(button(null, 'PASTE')).word === true, 'P2-M9: the send screen\'s PASTE is one');
  ok(run(button('PASTE', '\n  PASTE \n')).word === true, 'P2-M9: the home screen\'s PASTE, its label and its words, is one');
  ok(run(button(null, 'PASTE AND SEND')).word === false, 'P2-M9: a button that shows more than PASTE is not');
  // and every button the markup marks shows PASTE
  const markup = read('build/markup.html');
  const firstWords = [];
  for (let at = markup.indexOf('data-foxy-paste="1"'); at >= 0; at = markup.indexOf('data-foxy-paste="1"', at + 1)) {
    firstWords.push(markup.slice(at, at + 3000).replace(/^[^>]*>/, '').replace(/<[^>]*>/g, ' ').trim().split(/\s+/)[0]);
  }
  ok(firstWords.length >= 2 && firstWords.every((w) => w === 'PASTE'), 'P2-M9: every button the markup marks shows the word PASTE: ' + firstWords.join(', '));
  ok(/label: 'PASTE', path: MENU_ICON\.paste, tap: v\.pickPaste, pasteHere: '1'/.test(read('build/app/21-render-values.js')),
    'P2-M9: the home screen\'s paste button shows PASTE as its label');
}

// ---- STR-M5: a phrase pasted is cleared from the pasteboard by the words pasted, not the cells filled -----------------
{
  const src = read('Foxy/Bridge/SeedScreens.swift');
  ok(/SeedPasteboard\.clearAfterPaste\(filled: typed,/.test(src), 'STR-M5: the clear is asked with the words pasted');
  ok(!/let filled = min\(typed, SeedEntry\.cells - index\)/.test(src), 'STR-M5: never the cells a paste into the last cell filled');
}

// ---- STR-L3: the app-switcher cover is never skipped over a seed screen, and a dead paste touch closes its window ----
{
  const host = read('Foxy/FoxyWebView.swift');
  const resign = (host.match(/@objc private func resigningActive\(\) \{([\s\S]*?)\n    \}\n/) || [])[1] || '';
  ok(/FoxyBridge\.pastePromptExpected, !Self\.seedScreenUp\(from: self\)/.test(resign), 'STR-L3: the paste window skips the cover only with no seed screen up');
  ok(/if c is SeedScreenController \{ return true \}/.test(host), 'STR-L3: a seed screen is any SeedScreenController presented');
  const paste = read('Foxy/Bridge/PasteHost.swift');
  const touched = (paste.match(/private func touched\(\) \{([\s\S]*?)\n    \}\n/) || [])[1] || '';
  ok(/guard self\.window != nil else \{ cut\(\); return \}/.test(touched), 'STR-L3: a control gone cuts the window');
  ok(/guard UIPasteboard\.general\.hasStrings else \{\s*cut\(\)/.test(touched), 'STR-L3: an empty pasteboard cuts the window');
  ok(/FoxyBridge\.pastePromptUntil = min\(FoxyBridge\.pastePromptUntil, Date\(\)\)/.test(touched), 'STR-L3: the cut ends the window now');
}

// ---- M5 part 3: the card sheet's link lets go of the cover when Foxy ends it; a sheet that never opened ends its session --
{
  const link = read('Foxy/Flashcard/CardLink.swift');
  const end = (link.match(/func end\(error: String\?, text: String\?, reason: CardLinkError\) \{([\s\S]*?)\n    \}\n/) || [])[1] || '';
  const clear = end.indexOf('if Self.openLink === self { Self.openLink = nil }');
  ok(clear >= 0 && clear < end.indexOf('guard let session else'), 'M5: an end clears the open sheet first, on every way through');
  const bridge = read('Foxy/Bridge/FoxyBridge+Flashcard.swift');
  const failedBegin = (bridge.match(/link\.begin\(text:[\s\S]*?if let why \{([\s\S]*?)return\n\s*\}/) || [])[1] || '';
  ok(/self\.cardSessionEnded\(\)/.test(failedBegin) && failedBegin.indexOf('cardSessionEnded') < failedBegin.indexOf('self.resolve('),
    'M5: a sheet that did not open (or met no card) ends the card session begun for it');
}

// ---- POS-M7 part 3: every reason the page puts in front of its lock is one the phone shows -----------------------------
{
  const bridge = read('Foxy/Bridge/FoxyBridge.swift');
  const list = (bridge.match(/static let biometricReasons = \[([\s\S]*?)\]/) || [])[1] || '';
  const allowed = new Set((list.match(/"[^"]*"/g) || []).map((q) => q.slice(1, -1)));
  const app = fs.readdirSync(path.join(ROOT, 'build', 'app')).filter((f) => f.endsWith('.js')).map((f) => read('build/app/' + f)).join('\n');
  const asked = new Set();
  const pats = [/tillGate\([^;]*?'([^']+)'\)/g, /mintGate\([^;]*?'(To [^']+)'/g, /lockAsk\([^;]*?'(To [^']+)'/g, /biometric\('([^']+)'/g];
  for (const re of pats) for (const m of app.matchAll(re)) asked.add(m[1].replace(/\.$/, ''));
  const missing = [...asked].filter((r) => !allowed.has(r));
  ok(asked.size >= 10 && missing.length === 0, 'POS-M7: every reason the page asks the lock with is the phone\'s own (' + asked.size + ' found; missing: ' + missing.join(', ') + ')');
  ok(asked.has('To close the till') && asked.has('To show the cashier codes') && asked.has('To open the till'), 'POS-M7: the till\'s three steps among them');
}

if (failed) { console.log(failed + ' failed'); process.exit(1); }
console.log('all lowsa-swift-static checks pass');
