import Foundation

/// WebKit's own ways into the clipboard, closed to the page (review of b31/paste-prompt, F1).
///
/// Every PASTE reads through the bridge's `clipboard`, past iOS's Allow Paste and `SeedPasteboard.forPage`. But the page is
/// a secure context, so WebKit also offers it `navigator.clipboard.read()` / `readText()` and `document.execCommand('paste')`:
/// a script running inside a tap could call them, and the person, who now expects a prompt after every PASTE, would tap
/// WebKit's Paste bubble and hand the page a recovery phrase with no filter. And a long-press Paste into any of the page's
/// own text fields (a search, a username, a note) puts the clipboard into the field, where any script reads it.
///
/// This script runs before any of the page's, in every frame WebKit injects into, as a WKUserScript at document start:
/// - `Clipboard.prototype.read` and `readText` become refusals that cannot be put back (not writable, not configurable);
/// - `execCommand('paste')` does nothing;
/// - a paste whose text looks like a phrase (`SeedPhraseShape`, the same rule, carried here with the list) is stopped before
///   any of the page's listeners hears of it and before the field takes it. Other pastes go through as they always did.
///
/// What it cannot close: a frame the page makes and reaches into before WebKit injects (about:blank). The page itself makes
/// none, and a script already in the page has other ways to do harm. Foundation only (tools/nativetests, PagePasteGuardTests).
enum PagePasteGuard {
    /// The script, with the list it checks a paste against. Without the pinned list, every paste into the page is stopped,
    /// as `SeedPasteboard.forPage` hands the page nothing without it.
    static func script(wordlist: [String]?) -> String {
        let list = (wordlist?.count == 2048) ? wordlist! : []
        let json = (try? JSONSerialization.data(withJSONObject: list)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        return """
        (function () {
          var LIST = \(json), FEWEST = \(SeedPhraseShape.fewest);
          var words = {}, prefixes = {};
          LIST.forEach(function (w) { words[w] = 1; if (w.length >= 4) prefixes[w.slice(0, 4)] = 1; });
          function looksLikeOne(t) {
            if (LIST.length !== 2048) return true;
            var parts = String(t || '').normalize('NFKD').toLowerCase().split(/[^a-z]+/).filter(function (p) { return p; });
            if (parts.length < FEWEST) return false;
            var listed = 0, other = 0;
            parts.forEach(function (p) {
              if (words[p] === 1 || (p.length >= 4 && prefixes[p.slice(0, 4)] === 1)) listed += 1;
              else if (p.length >= 3) other += 1;
            });
            return listed >= FEWEST && other * 4 <= listed;
          }
          try {
            if (window.Clipboard && window.Clipboard.prototype) {
              ['read', 'readText'].forEach(function (name) {
                Object.defineProperty(window.Clipboard.prototype, name, {
                  value: function () { return Promise.reject(new Error('Foxy reads the clipboard through the phone.')); },
                  writable: false, configurable: false, enumerable: false
                });
              });
            }
          } catch (e) {}
          try {
            var exec = Document.prototype.execCommand;
            Object.defineProperty(Document.prototype, 'execCommand', {
              value: function (command) {
                if (String(command).toLowerCase() === 'paste') return false;
                return exec.apply(this, arguments);
              },
              writable: false, configurable: false, enumerable: false
            });
          } catch (e) {}
          window.addEventListener('paste', function (e) {
            var text = '';
            try { text = (e.clipboardData && e.clipboardData.getData('text/plain')) || ''; } catch (x) { text = ''; }
            if (!looksLikeOne(text)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
          }, true);
        }());
        """
    }
}

/// When the bridge's `clipboard` may read the pasteboard (review of b31/paste-prompt, F6). The read is the one way into the
/// clipboard the page has, and iOS's Allow Paste is now an everyday question, so a script calling it in a loop would put the
/// question up again after every DON'T ALLOW, until the person taps ALLOW to make it stop. So: only with Foxy in front and no
/// native screen of Foxy's over the page, one read at a time, and for two seconds after a read that came back empty (nothing
/// copied, or DON'T ALLOW) every ask is answered as an empty clipboard without asking iOS. A refusal is an empty answer, as
/// the page already reads one: "Nothing on the clipboard."
enum ClipboardAsk {
    /// How long, after an empty read, the page is answered "" without asking.
    static let quiet: TimeInterval = 2

    /// Why this read is not made, or nil to make it.
    static func refusal(active: Bool, nativeScreenUp: Bool, reading: Bool, quietUntil: Date, now: Date) -> String? {
        if !active { return "Foxy is not in front" }
        if nativeScreenUp { return "a screen of Foxy's own is over the page" }
        if reading { return "a read is already out" }
        if now < quietUntil { return "the last read came back empty a moment ago" }
        return nil
    }
}
