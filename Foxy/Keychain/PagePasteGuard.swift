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
/// - `execCommand` runs only `copy`, the one command the page uses: `paste`, `insertHTML` and every other does nothing;
/// - a paste, a drop or the input either makes (`beforeinput`, insertFromPaste / insertFromDrop) whose text looks like a
///   phrase (`SeedPhraseShape`, the same rule, carried here with the list), in its plain text or its rich text with the tags
///   taken out, is stopped before any of the page's listeners hears of it and before the field takes it (R2-3); so is one
///   that holds a Nostr secret key or is too long to look at (`SeedPhraseShape.refusedOutright`, M17). Other pastes
///   and drops go through as they always did.
///
/// A frame the page makes, whose first window WebKit injects nothing into, is taken out as soon as it is added
/// (`WebHostController.noFrames`, the keeper 2026-12-02), so no window is left for a paste. Foundation only
/// (tools/nativetests, PagePasteGuardTests).
enum PagePasteGuard {
    /// The script, with the list it checks a paste against. Without the pinned list, every paste into the page is stopped,
    /// as `SeedPasteboard.forPage` hands the page nothing without it.
    static func script(wordlist: [String]?) -> String {
        let list = (wordlist?.count == 2048) ? wordlist! : []
        let json = (try? JSONSerialization.data(withJSONObject: list)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        return """
        (function () {
          try {
            var LIST = \(json), FEWEST = \(SeedPhraseShape.fewest), EXACT = \(SeedPhraseShape.fewestExact), WINDOW = \(SeedPhraseShape.window), OFF = \(SeedPhraseShape.longestOff),
                LONGEST = \(SeedPhraseShape.longestText), NOSTR = \(SeedPhraseShape.nostrKeyLetters),
                SPLIT = \(SeedPhraseShape.nostrKeyIgnoredPairs), FORMAT = \(SeedPhraseShape.formatIgnoredPairs), LABEL = \(SeedPhraseShape.labelLongest);
            // every built-in a paste or execCommand uses, taken now: a script in the page that replaces one later turns nothing
            // off (outside audit B4-H15). No regular expressions and no array methods after this point, for the same reason.
            var uncurry = Function.prototype.bind.bind(Function.prototype.call), apply = Reflect.apply, Str = String, Err = Error,
                min = Math.min, makeMap = Object.create, reject = Promise.reject.bind(Promise),
                lower = uncurry(String.prototype.toLowerCase), normalize = uncurry(String.prototype.normalize),
                slice = uncurry(String.prototype.slice), code = uncurry(String.prototype.charCodeAt), fromCode = String.fromCharCode,
                prevent = uncurry(Event.prototype.preventDefault), stopNow = uncurry(Event.prototype.stopImmediatePropagation);
            // a built-in missing now is a throw here, and the catch below stops every paste (fails closed)
            [Reflect.apply, String.prototype.toLowerCase, String.prototype.normalize, String.prototype.slice, String.prototype.charCodeAt,
             Event.prototype.preventDefault, Event.prototype.stopImmediatePropagation, Math.min, Object.create, String.fromCharCode].forEach(function (f) {
              if (typeof f !== 'function') throw new TypeError('a built-in the paste guard needs is missing');
            });
            function getter(type, name) { try { return Object.getOwnPropertyDescriptor(window[type].prototype, name).get || null; } catch (x) { return null; } }
            var getData = window.DataTransfer ? window.DataTransfer.prototype.getData : null, CLIP = getter('ClipboardEvent', 'clipboardData'),
                DRAG = getter('DragEvent', 'dataTransfer'), TYPE = getter('InputEvent', 'inputType'),
                INDT = getter('InputEvent', 'dataTransfer'), DATA = getter('InputEvent', 'data');
            // an event's field through the getter taken at install; an object that is not that kind of event has its own
            function field(e, g, name) { if (g) { try { return apply(g, e, []); } catch (x) {} } return e[name]; }
            var words = makeMap(null), prefixes = makeMap(null), dropped = makeMap(null), ORD = makeMap(null);
            ORD.st = 1; ORD.nd = 1; ORD.rd = 1; ORD.th = 1;
            function leftOut(w) { var o = []; for (var i = 0; i < w.length; i++) o.push(w.slice(0, i) + w.slice(i + 1)); return o; }
            LIST.forEach(function (w) {
              words[w] = 1;
              if (w.length >= 4) prefixes[w.slice(0, 4)] = 1;
              leftOut(w).forEach(function (d) { dropped[d] = 1; });
            });
            function kind(p) {
              if (words[p] === 1 || (p.length >= 4 && prefixes[slice(p, 0, 4)] === 1)) return 1;
              if (p.length >= 4 && p.length <= OFF) {
                if (dropped[p] === 1) return 3;
                for (var i = 0; i < p.length; i++) {
                  var d = slice(p, 0, i) + slice(p, i + 1);
                  if (words[d] === 1 || dropped[d] === 1) return 3;
                }
              }
              if (p.length >= 3 || (p.length === 2 && ORD[p] !== 1)) return 2;
              return 0;
            }
            // SeedPhraseShape.formatIgnored: format characters, deleted before the words are read. Both lists come as ranges,
            // [[first, last], ...], sorted and apart (SeedPhraseShape.formatIgnoredPairs, nostrKeyIgnoredPairs), looked up by
            // halving; '!' to '~' is in neither, and is answered at once
            function within(c, ranges) {
              if (c >= 0x21 && c <= 0x7E) return false;
              var lo = 0, hi = ranges.length - 1;
              while (lo <= hi) {
                var mid = (lo + hi) >> 1, r = ranges[mid];
                if (c < r[0]) hi = mid - 1; else if (c > r[1]) lo = mid + 1; else return true;
              }
              return false;
            }
            // SeedPhraseShape.cleaned: NFKC, then every character in `drop` deleted, read by code point (the tag characters
            // and the supplementary variation selectors are two UTF-16 units each; review of b32/ext-general, LOW-1). What is
            // kept is copied a run at a time.
            function cleaned(t, drop) {
              var raw = normalize(Str(t || ''), 'NFKC'), y = '', from = 0;
              for (var r = 0; r < raw.length;) {
                var c = code(raw, r), wide = 1;
                if (c >= 0xD800 && c <= 0xDBFF && r + 1 < raw.length) {
                  var lo = code(raw, r + 1);
                  if (lo >= 0xDC00 && lo <= 0xDFFF) { c = (c - 0xD800) * 0x400 + (lo - 0xDC00) + 0x10000; wide = 2; }
                }
                if (within(c, drop)) { if (r > from) y += slice(raw, from, r); from = r + wide; }
                r += wide;
              }
              return from === 0 ? raw : (from < raw.length ? y + slice(raw, from) : y);
            }
            // SeedPhraseShape.looksLikeOne, the same rule (tests/paste-prompt.js holds the two together): the parts are the runs of a to z
            function looksLikeOne(t) {
              if (LIST.length !== 2048) return true;
              var y = cleaned(t, FORMAT);
              var x = lower(normalize(y, 'NFKD')), kinds = makeMap(null), parts = makeMap(null), numbered = makeMap(null), n = 0, at = -1;
              for (var i = 0; i <= x.length; i++) {
                var c = i < x.length ? code(x, i) : 0;
                if (c >= 97 && c <= 122) { if (at < 0) at = i; continue; }
                if (at >= 0) { parts[n] = slice(x, at, i); kinds[n] = kind(parts[n]); n += 1; at = -1; }
                // a number after a part, before the next: the part is numbered (a label's "1")
                if (c >= 48 && c <= 57 && n > 0) numbered[n - 1] = 1;
              }
              if (n < FEWEST) return false;
              // one label word with a number before each word ("No. 1:"), read as a label (SeedPhraseShape.labelLongest)
              var seen = makeMap(null), label = '', most = 0;
              for (var q = 0; q < n; q++) {
                if (kinds[q] !== 2 || numbered[q] !== 1 || parts[q].length > LABEL) continue;
                var cnt = (seen[parts[q]] || 0) + 1;
                seen[parts[q]] = cnt;
                if (cnt > most) { most = cnt; label = parts[q]; }
              }
              if (most >= FEWEST) { for (var lq = 0; lq < n; lq++) { if (numbered[lq] === 1 && parts[lq] === label) kinds[lq] = 0; } }
              for (var s = 0; s < n; s++) {
                if (kinds[s] !== 1 && kinds[s] !== 3) continue;
                var exact = 0, listed = 0, other = 0;
                for (var j = s; j < min(n, s + WINDOW); j++) {
                  if (kinds[j] === 1) { exact += 1; listed += 1; } else if (kinds[j] === 3) listed += 1; else if (kinds[j] === 2) other += 1;
                  if (listed >= FEWEST && exact >= EXACT && other * 4 <= listed) return true;
                }
              }
              return false;
            }
            // SeedPhraseShape.refusedOutright, the same rule: text too long to look at, or a Nostr secret key (nsec1 or
            // ncryptsec1 and at least NOSTR bech32 letters, either case)
            var B32 = makeMap(null), B32S = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
            for (var b = 0; b < B32S.length; b++) B32[slice(B32S, b, b + 1)] = 1;
            // SeedPhraseShape.nostrKeyIgnored: spaces, breaks and zero-width characters, left out before the key is looked for
            function outright(t) {
              var x = Str(t || '');
              if (x.length > LONGEST) return true;
              x = lower(cleaned(x, SPLIT));
              for (var i = 0; i + 5 <= x.length; i++) {
                var at = slice(x, i, i + 5) === 'nsec1' ? i + 5 : (slice(x, i, i + 10) === 'ncryptsec1' ? i + 10 : -1);
                if (at < 0) continue;
                var n = 0;
                while (at + n < x.length && B32[slice(x, at + n, at + n + 1)] === 1) n += 1;
                if (n >= NOSTR) return true;
              }
              return false;
            }
            function read(dt, type) {
              try { return Str((getData ? apply(getData, dt, [type]) : dt.getData(type)) || ''); } catch (x) {}
              try { return Str(dt.getData(type) || ''); } catch (x) { return ''; }
            }
            // an entity at h[i] ('&'): [its text, its length], or null. Every numeric one (&#NN; &#xHH;), up to U+10FFFF and
            // with any number of leading zeros (outside review of Build 31, M8: letters written as &#97; hid a phrase; of
            // Build 32, M12: &#x1D41A; and &#0000000108; still did). A named one: those rich text uses for plain characters,
            // the letter families (&lscr; &lfr; &lopf;, a letter once NFKC has read it), and the invisible ones (deleted); any
            // other well-formed name is `unknown` (null: kept as it is written; '': deleted; both are looked at, M12)
            var NAMED = makeMap(null);
            NAMED.nbsp = ' '; NAMED.amp = '&'; NAMED.lt = '<'; NAMED.gt = '>'; NAMED.quot = '"'; NAMED.apos = "'"; NAMED.shy = fromCode(173);
            var HIDDEN = ['ZeroWidthSpace', 'NegativeVeryThinSpace', 'NegativeThinSpace', 'NegativeMediumSpace', 'NegativeThickSpace',
              'zwj', 'zwnj', 'lrm', 'rlm', 'NoBreak', 'InvisibleTimes', 'it', 'InvisibleComma', 'ic', 'ApplyFunction', 'af'];
            for (var hn = 0; hn < HIDDEN.length; hn++) NAMED[HIDDEN[hn]] = '';
            function letterOf(name) {
              var c = code(name, 0), tail = slice(name, 1);
              if (!((c >= 97 && c <= 122) || (c >= 65 && c <= 90))) return null;
              return tail === 'scr' || tail === 'fr' || tail === 'opf' ? slice(name, 0, 1) : null;
            }
            function fromPoint(v) {
              if (v <= 0xFFFF) return fromCode(v);
              v -= 0x10000;
              return fromCode(0xD800 + ((v - (v % 0x400)) / 0x400)) + fromCode(0xDC00 + (v % 0x400));
            }
            // set when a reading met an unknown named entity: only then is the text read again with them deleted
            var unknownSeen = false;
            function entity(h, i, unknown) {
              var j = i + 1, num = j < h.length && code(h, j) === 35, hex = false, v = 0, name = '', digits = 0;
              if (num) {
                j += 1;
                if (j < h.length && (code(h, j) === 120 || code(h, j) === 88)) { hex = true; j += 1; }
                if (j < h.length && code(h, j) === 59) return null;
                while (j < h.length && code(h, j) === 48) j += 1;      // leading zeros, however many
              }
              var from = j;
              while (j < h.length && j - from < 32) {
                var c = code(h, j);
                if (c === 59) break;
                if (num) {
                  var d = c >= 48 && c <= 57 ? c - 48 : (hex && c >= 97 && c <= 102 ? c - 87 : (hex && c >= 65 && c <= 70 ? c - 55 : -1));
                  // (outside audit #3, Android M11 parity) a numeric one ends at its first non-digit, ';' or not, as HTML reads it
                  if (d < 0) break;
                  v = v * (hex ? 16 : 10) + d;
                  digits += 1;
                  if (digits > 8) return null;
                } else {
                  var letter = (c >= 97 && c <= 122) || (c >= 65 && c <= 90);
                  if (!letter && !(c >= 48 && c <= 57 && j > from)) return null;
                  name += slice(h, j, j + 1);
                }
                j += 1;
              }
              if (num) {
                if (j === from && code(h, j - 1) !== 48) return null;
                var through = j < h.length && code(h, j) === 59 ? j + 1 : j;
                return v > 0 && v <= 0x10FFFF && !(v >= 0xD800 && v <= 0xDFFF) ? [fromPoint(v), through - i] : null;
              }
              if (j >= h.length || code(h, j) !== 59) return null;
              if (j === from) return null;
              var t = NAMED[name];
              if (typeof t === 'string') return [t, j + 1 - i];
              var l = letterOf(name);
              if (l !== null) return [l, j + 1 - i];
              unknownSeen = true;
              return typeof unknown === 'string' ? [unknown, j + 1 - i] : null;
            }
            // rich text with the tags taken out and its entities read, as WebKit makes text of it in a field: each tag as `gap`
            // (' ', as a block's end, or '', as an inline tag inside a word: both are looked at, M8). A comment is skipped
            // whole, and a quoted attribute value is read past, so a '>' in either does not end the tag (M12). `unknown`:
            // what an unknown named entity reads as (null: as it is written)
            function untag(h, gap, unknown) {
              var o = '', i = 0, shut = true;
              while (i < h.length) {
                var c = code(h, i);
                if (c === 60 && shut) {
                  var j = i + 1;
                  if (slice(h, i, i + 4) === '<!--') {
                    j = i + 4;
                    while (j < h.length && slice(h, j, j + 3) !== '-->') j += 1;
                    // a comment not closed runs to the end, as WebKit reads it
                    o += gap; i = j + 3; continue;
                  }
                  var quote = 0, eq = false;
                  while (j < h.length) {
                    var k = code(h, j);
                    if (quote) { if (k === quote) quote = 0; }
                    else if (k === 62) break;
                    else if ((k === 34 || k === 39) && eq) quote = k;
                    if (!quote && k !== 32 && k !== 9 && k !== 10 && k !== 13 && k !== 12) eq = k === 61;
                    j += 1;
                  }
                  // no '>' after it, and none after any later '<': kept as it is, as the old expression left it
                  if (j >= h.length) { shut = false; o += '<'; i += 1; continue; }
                  o += gap; i = j + 1; continue;
                }
                if (c === 38) { var en = entity(h, i, unknown); if (en) { o += en[0]; i += en[1]; continue; } }
                o += slice(h, i, i + 1); i += 1;
              }
              return o;
            }
            // what a transfer carries: its plain text, and its rich text with the tags taken out; with no list, everything stops
            function stop(e, dt, data) {
              var hit = LIST.length !== 2048 || (typeof data === 'string' && data !== '' && (outright(data) || looksLikeOne(data)));
              if (!hit && dt) {
                // text too long, or a key, is stopped before any reading of the tags (no reading is longer than the rich text)
                var plain = read(dt, 'text/plain'), rich = read(dt, 'text/html');
                hit = outright(plain) || outright(rich);
                if (!hit) {
                  unknownSeen = false;
                  var spaced = untag(rich, ' ', null), joined = untag(rich, '', null), unknownMet = unknownSeen;
                  hit = outright(spaced) || outright(joined) || looksLikeOne(plain) || looksLikeOne(spaced) || looksLikeOne(joined);
                  // the readings with unknown named entities deleted (M12), only where there was one
                  if (!hit && unknownMet) {
                    var spacedGone = untag(rich, ' ', ''), joinedGone = untag(rich, '', '');
                    hit = outright(spacedGone) || outright(joinedGone) || looksLikeOne(spacedGone) || looksLikeOne(joinedGone);
                  }
                }
              }
              if (!hit) return;
              prevent(e);
              stopNow(e);
            }
            try {
              if (window.Clipboard && window.Clipboard.prototype) {
                ['read', 'readText'].forEach(function (name) {
                  Object.defineProperty(window.Clipboard.prototype, name, {
                    value: function () { return reject(new Err('Foxy reads the clipboard through the phone.')); },
                    writable: false, configurable: false, enumerable: false
                  });
                });
              }
            } catch (e) {}
            try {
              var exec = Document.prototype.execCommand;
              Object.defineProperty(Document.prototype, 'execCommand', {
                value: function (command) {
                  // turned into text once, and that text is what runs: a name that reads "copy" here and "paste" later cannot.
                  // The page uses only "copy"; every other command does nothing (the third review of b30/security-fix2, F2:
                  // insertHTML parsed markup into an editable in a shadow root, out of every scrub's sight)
                  var c = Str(command), args = [c];
                  if (lower(c) !== 'copy') return false;
                  for (var i = 1; i < arguments.length; i++) args[i] = arguments[i];
                  return apply(exec, this, args);
                },
                writable: false, configurable: false, enumerable: false
              });
            } catch (e) {}
            // a paste, a drop (text dragged in from another app), and the input either makes: stopped before the page or the
            // field has a phrase in them
            window.addEventListener('paste', function (e) { stop(e, field(e, CLIP, 'clipboardData'), null); }, true);
            window.addEventListener('drop', function (e) { stop(e, field(e, DRAG, 'dataTransfer'), null); }, true);
            window.addEventListener('beforeinput', function (e) {
              var type = field(e, TYPE, 'inputType');
              if (type !== 'insertFromPaste' && type !== 'insertFromDrop' && type !== 'insertFromPasteAsQuotation') return;
              stop(e, field(e, INDT, 'dataTransfer'), field(e, DATA, 'data'));
            }, true);
          } catch (failed) {
            // the guard could not be put up: every paste, drop and input either makes is stopped instead of none
            var all = function (e) { try { e.preventDefault(); e.stopImmediatePropagation(); } catch (x) {} };
            try {
              window.addEventListener('paste', all, true);
              window.addEventListener('drop', all, true);
              window.addEventListener('beforeinput', function (e) {
                var t = e.inputType;
                if (t === 'insertFromPaste' || t === 'insertFromDrop' || t === 'insertFromPasteAsQuotation') all(e);
              }, true);
            } catch (x) {}
          }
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

/// What the phone knows of Foxy's lock, for ClipboardAsk: its own Face ID prompts (the bridge's `handleBiometric`) and their
/// answers, nothing more. A lock that is the page's PIN pad alone, with no Face ID, the phone does not see (the review of
/// b32/paste-active, L1): there `onAsk` and `onFront` know only "in front" and "away since", and it is the page that refuses
/// PASTE under its lock (`pasteRead`, `_pinLocked`). Main queue only, in the bridge.
struct FaceLockSeen: Equatable {
    /// Face ID prompts of Foxy's out now.
    private(set) var asking = 0
    /// When one was last answered other than yes.
    private(set) var refusedAt = Date.distantPast
    /// Whether the last answer was that: the lock may still be up, so no ask is held until a face says yes again.
    private(set) var lastNo = false

    mutating func began() { asking += 1 }

    mutating func answered(_ ok: Bool, at now: Date) {
        asking = max(0, asking - 1)
        if !ok { refusedAt = now }
        lastNo = !ok
    }

    /// A trip to the background (the bridge's `closeForBackground`): a no before it says nothing about the lock after it,
    /// which comes up afresh on the way back and is asked again. Before, the no held every ask off until a yes, past any
    /// number of trips away (the review of b32/paste-active, L2).
    mutating func wentToBackground() { lastNo = false }

    /// For `ClipboardAsk.onAsk`'s `faceAsking`: a prompt out, or the last one answered no.
    var holdsAsks: Bool { asking > 0 || lastNo }

    /// For `ClipboardAsk.onFront`'s `faceRefusedSince`: the last answer no, or a no since the ask was held.
    func refusedSince(_ heldAt: Date) -> Bool { lastNo || refusedAt >= heldAt }
}
