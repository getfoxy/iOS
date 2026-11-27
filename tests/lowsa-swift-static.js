'use strict';
/* lowsa-swift-static.js — checks of app-only Swift (not in tools/nativetests) for build 3's lows.
 *
 *     node tests/lowsa-swift-static.js
 *
 * These files need the app (UIKit screens, the web view), so the Swift package cannot run them. What can be held from
 * here is held from here: the shape of the few lines each fix is. (The paste button check's own script went with the paste
 * control, the keeper 2026-11-24: tests/paste-prompt.js.)
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let failed = 0;
const ok = (good, what) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) failed += 1; };

// ---- STR-M5: a phrase pasted is cleared from the pasteboard by the words pasted, not the cells filled -----------------
{
  const src = read('Foxy/Bridge/SeedScreens.swift');
  ok(/SeedPasteboard\.clearAfterPaste\(filled: typed,/.test(src), 'STR-M5: the clear is asked with the words pasted');
  ok(!/let filled = min\(typed, SeedEntry\.cells - index\)/.test(src), 'STR-M5: never the cells a paste into the last cell filled');
}

// ---- STR-L3: the app-switcher cover is never skipped over a seed screen (the paste control's own half went with it, the
// keeper 2026-11-24: tests/paste-prompt.js) -------------------------------------------------------------------------------
{
  const host = read('Foxy/FoxyWebView.swift');
  const resign = (host.match(/@objc private func resigningActive\(\) \{([\s\S]*?)\n    \}\n/) || [])[1] || '';
  ok(/FoxyBridge\.pastePromptExpected, !Self\.seedScreenUp\(from: self\)/.test(resign), 'STR-L3: the paste window skips the cover only with no seed screen up');
  ok(/if c is SeedScreenController \{ return true \}/.test(host), 'STR-L3: a seed screen is any SeedScreenController presented');
}

// ---- M5 part 3: the card sheet's link lets go of the cover when Foxy ends it; a sheet that never opened ends its session --
{
  const link = read('Foxy/Flashcard/CardLink.swift');
  const end = (link.match(/func end\(error: String\?, text: String\?, reason: CardLinkError\) \{([\s\S]*?)\n    \}\n/) || [])[1] || '';
  const clear = end.indexOf('if Self.openLink === self { Self.openLink = nil }');
  ok(clear >= 0 && clear < end.indexOf('guard let session else'), 'M5: an end clears the open sheet first, on every way through');
  const bridge = read('Foxy/Bridge/FoxyBridge+Flashcard.swift');
  const failedBegin = (bridge.match(/link\.begin\(text:[\s\S]*?if let why \{([\s\S]*?)return\n\s*\}/) || [])[1] || '';
  // (REL-CONN-42 put one early way out in front: a wait that a later look took the place of answers and leaves that look's
  // session alone. It is checked by itself and left out of the order check, which it broke without any fault in the code.)
  const superseded = /if why == \.superseded \{ self\.resolve\([^\n]*\); return \}\n/;
  ok(superseded.test(failedBegin), 'M5: a wait a later look took the place of answers and ends no session');
  const rest = failedBegin.replace(superseded, '');
  ok(/self\.cardSessionEnded\(\)/.test(rest) && rest.indexOf('cardSessionEnded') < rest.indexOf('self.resolve('),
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
