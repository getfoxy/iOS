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
/// - a paste, a drop or the input either makes (`beforeinput`, insertFromPaste / insertFromDrop) whose text looks like a
///   phrase (`SeedPhraseShape`, the same rule, carried here with the list), in its plain text or its rich text with the tags
///   taken out, is stopped before any of the page's listeners hears of it and before the field takes it (R2-3). Other pastes
///   and drops go through as they always did.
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
          var LIST = \(json), FEWEST = \(SeedPhraseShape.fewest), EXACT = \(SeedPhraseShape.fewestExact), WINDOW = \(SeedPhraseShape.window), OFF = \(SeedPhraseShape.longestOff);
          var words = {}, prefixes = {}, dropped = {}, ORD = { st: 1, nd: 1, rd: 1, th: 1 };
          function leftOut(w) { var o = []; for (var i = 0; i < w.length; i++) o.push(w.slice(0, i) + w.slice(i + 1)); return o; }
          LIST.forEach(function (w) {
            words[w] = 1;
            if (w.length >= 4) prefixes[w.slice(0, 4)] = 1;
            leftOut(w).forEach(function (d) { dropped[d] = 1; });
          });
          function kind(p) {
            if (words[p] === 1 || (p.length >= 4 && prefixes[p.slice(0, 4)] === 1)) return 1;
            if (p.length >= 4 && p.length <= OFF) {
              if (dropped[p] === 1) return 3;
              var d = leftOut(p);
              for (var i = 0; i < d.length; i++) if (words[d[i]] === 1 || dropped[d[i]] === 1) return 3;
            }
            if (p.length >= 3 || (p.length === 2 && ORD[p] !== 1)) return 2;
            return 0;
          }
          // SeedPhraseShape.looksLikeOne, the same rule (tests/paste-prompt.js holds the two together)
          function looksLikeOne(t) {
            if (LIST.length !== 2048) return true;
            var parts = String(t || '').normalize('NFKD').toLowerCase().split(/[^a-z]+/).filter(function (p) { return p; });
            if (parts.length < FEWEST) return false;
            var kinds = parts.map(kind);
            for (var s = 0; s < kinds.length; s++) {
              if (kinds[s] !== 1 && kinds[s] !== 3) continue;
              var exact = 0, listed = 0, other = 0;
              for (var j = s; j < Math.min(kinds.length, s + WINDOW); j++) {
                if (kinds[j] === 1) { exact += 1; listed += 1; } else if (kinds[j] === 3) listed += 1; else if (kinds[j] === 2) other += 1;
                if (listed >= FEWEST && exact >= EXACT && other * 4 <= listed) return true;
              }
            }
            return false;
          }
          // what a transfer carries: its plain text, and its rich text with the tags taken out (WebKit makes text of it in a field)
          function carried(dt, data) {
            var out = [];
            if (typeof data === 'string' && data) out.push(data);
            if (dt) {
              try { out.push(dt.getData('text/plain') || ''); } catch (x) {}
              try { out.push(String(dt.getData('text/html') || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')); } catch (x) {}
            }
            if (!out.join('').trim() && LIST.length !== 2048) out.push('?');
            return out;
          }
          function stop(e, dt, data) {
            if (!carried(dt, data).some(looksLikeOne)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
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
          // a paste, a drop (text dragged in from another app), and the input either makes: stopped before the page or the
          // field has a phrase in them
          window.addEventListener('paste', function (e) { stop(e, e.clipboardData, null); }, true);
          window.addEventListener('drop', function (e) { stop(e, e.dataTransfer, null); }, true);
          window.addEventListener('beforeinput', function (e) {
            if (e.inputType !== 'insertFromPaste' && e.inputType !== 'insertFromDrop' && e.inputType !== 'insertFromPasteAsQuotation') return;
            stop(e, e.dataTransfer, e.data);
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

    /* Not yet in front (the keeper's phone, build 3, 2026-11-26). Coming back through Face ID, the page has its yes and takes
     * the lock down a moment before iOS reports Foxy active again, so a PASTE tapped at once was refused as "not in front",
     * answered as an empty clipboard ("Nothing on the clipboard.") and only a second tap asked. Now an ask whose one reason
     * to refuse is "not in front" waits for Foxy to be (UIApplication.didBecomeActiveNotification), `frontWait` at most, and
     * then the whole guard is asked again before any read. Only a focus taken and given back waits: a return from the
     * background is answered at once, as before, because the page puts its lock up after that return and a read waiting
     * through it would be made before the lock went up. */

    /// How long an ask made while Foxy is not yet in front waits for it. Three seconds: Face ID's sheet goes and Foxy is
    /// active again well inside one (the keeper's log: the tap 1.7 s into the sheet, the second tap a second later found
    /// Foxy active), so three leaves room for a slow phone; any longer and Allow Paste could come up out of nowhere, long
    /// after the press it answers.
    static let frontWait: TimeInterval = 3

    /// What becomes of an ask.
    enum Step: Equatable {
        /// read now (`hasStrings` first)
        case read
        /// hold it until Foxy is in front (`onFront`), `frontWait` at most
        case wait
        /// answered as an empty clipboard, and why (for the log)
        case empty(String)
    }

    static let notInFront = "Foxy is not in front"

    /// An ask as it comes. `others` is `refusal(active: true, …)`: every reason but being in front. `waiting`: a read is
    /// already held for Foxy to be in front (at most one; a second is answered at once and changes nothing of the first).
    /// `background`: Foxy is in the background now; `awaySinceFront`: it has been there since it was last in front (the
    /// page's lock goes up on that return). `faceAsking`: a Face ID prompt of Foxy's is out (the lock's own, most often).
    static func onAsk(active: Bool, others: String?, waiting: Bool, background: Bool, awaySinceFront: Bool,
                      faceAsking: Bool) -> Step {
        if waiting { return .empty("a read is already waiting for Foxy to be in front") }
        if let others { return .empty(others) }
        if active { return .read }
        if background || awaySinceFront || faceAsking { return .empty(notInFront) }
        return .wait
    }

    /// A held ask, as Foxy comes to the front (or its time runs out). The whole guard again: in front, no native screen over
    /// the page, no read out, not in the quiet time (`others`), still in time, and not under Foxy's lock as far as the phone
    /// can tell: no trip to the background since it was held, no Face ID prompt of Foxy's out, and none answered other than
    /// yes since the ask was held (`faceRefusedSince`: the lock is still up).
    static func onFront(active: Bool, others: String?, heldAt: Date, now: Date, awaySinceFront: Bool, faceAsking: Bool,
                        faceRefusedSince: Bool) -> Step {
        let waited = now.timeIntervalSince(heldAt)
        if waited < 0 || waited > frontWait { return .empty("Foxy did not come to the front in time") }
        if !active { return .empty(notInFront) }
        if awaySinceFront { return .empty("Foxy went to the background") }
        if faceAsking || faceRefusedSince { return .empty("Foxy's lock is still up") }
        if let others { return .empty(others) }
        return .read
    }
}
